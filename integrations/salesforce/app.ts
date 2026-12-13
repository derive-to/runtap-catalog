import { defineApp } from "@runtap/sdk";
import { json, query, request, segment } from "../../lib/http.ts";
import { object, text } from "../../lib/schema.ts";

const origin = "https://tenant.invalid";
const version = "v65.0";
const base = origin + "/services/data/" + version;
const name = (title: string) => ({ type: "string", title, pattern: "^[A-Za-z][A-Za-z0-9_]{0,127}$" } as const);
const objectName = name("Salesforce object API name, e.g. Account or Opportunity");
const recordId = text("Salesforce record ID");
const values = {
  type: "object", minProperties: 1, maxProperties: 60,
  additionalProperties: { type: ["string", "number", "boolean", "null"] },
} as const;
const records = (object: string) => base + "/sobjects/" + segment(object);

export default defineApp({
  name: "Salesforce",
  accounts: { salesforce: { scope: "personal", origin, oauth: {
    authorizationEndpoint: origin + "/services/oauth2/authorize",
    clientAuthentication: "client_secret_post",
    tokenEndpoint: origin + "/services/oauth2/token",
    scopes: ["api", "refresh_token"],
  } } },
  skills: {
    crm: {
      instructions: "Use describe_object for API field names, required fields and picklist values. Query records before writing. Use upsert_record with an external ID to synchronize repeatably.",
      tools: ["describe_object", "query_records", "get_record", "upsert_record"],
    },
  },
  tools: {
    list_objects: {
      network: { accounts: ["salesforce"] },
      description: "List standard and custom objects accessible to the connected Salesforce user.",
      readOnly: true,
      input: object({}, []),
      run: ctx => request(ctx.account("salesforce"), base + "/sobjects"),
    },
    describe_object: {
      network: { accounts: ["salesforce"] },
      description: "Discover the fields, picklists and relationships of a Salesforce object by API name.",
      readOnly: true,
      input: object({ objectName }, ["objectName"]),
      run: (ctx, input) => request(ctx.account("salesforce"), records(input.objectName) + "/describe"),
    },
    query_records: {
      network: { accounts: ["salesforce"] },
      description: "Run a SOQL SELECT query. Select only the fields you need and use LIMIT for a small result. For further pages pass nextRecordsUrl to continue_query.",
      readOnly: true,
      input: object({ soql: { type: "string", maxLength: 15000, pattern: "^\\s*[Ss][Ee][Ll][Ee][Cc][Tt]\\s+" } }, ["soql"]),
      run: (ctx, input) => request(ctx.account("salesforce"), query(base + "/query", { q: input.soql })),
    },
    continue_query: {
      network: { accounts: ["salesforce"] },
      description: "Read the next page of a Salesforce SOQL result using the returned nextRecordsUrl.",
      readOnly: true,
      input: object({ nextRecordsUrl: text("Relative nextRecordsUrl from query_records", 2000) }, ["nextRecordsUrl"]),
      run: (ctx, input) => {
        if (!/^\/services\/data\/v65\.0\/query\/[a-zA-Z0-9_-]+$/.test(input.nextRecordsUrl)) {
          throw new Error("Provide the relative nextRecordsUrl returned by this integration's query_records.");
        }
        return request(ctx.account("salesforce"), origin + input.nextRecordsUrl);
      },
    },
    get_record: {
      network: { accounts: ["salesforce"] },
      description: "Read a single Salesforce record; optionally select a small set of fields.",
      readOnly: true,
      input: object({ objectName, recordId, fields: { type: "array", minItems: 1, maxItems: 40, items: name("Field API name") } },
        ["objectName", "recordId"]),
      run: (ctx, input) => request(ctx.account("salesforce"), query(records(input.objectName) + "/" + segment(input.recordId), {
        fields: input.fields?.join(","),
      })),
    },
    create_record: {
      network: { accounts: ["salesforce"] },
      approval: true,
      description: "Create one record with Salesforce API field names and values. Returns the new record ID.",
      input: object({ objectName, values }, ["objectName", "values"]),
      run: (ctx, input) => request(ctx.account("salesforce"), records(input.objectName), json("POST", input.values)),
    },
    update_record: {
      network: { accounts: ["salesforce"] },
      description: "Update selected Salesforce fields on a known record without replacing other fields.",
      approval: true,
      input: object({ objectName, recordId, values }, ["objectName", "recordId", "values"]),
      run: async (ctx, input) => {
        await request(ctx.account("salesforce"), records(input.objectName) + "/" + segment(input.recordId), json("PATCH", input.values));
        return { id: input.recordId, updated: true };
      },
    },
    upsert_record: {
      network: { accounts: ["salesforce"] },
      description: "Create or update one Salesforce record by a unique external ID. Set updateOnly to prevent inserting a missing record.",
      approval: true,
      input: object({ objectName, field: name("External ID field API name"), externalId: text("External ID value"),
        values, updateOnly: { type: "boolean" } }, ["objectName", "field", "externalId", "values"]),
      run: async (ctx, input) => {
        const url = records(input.objectName) + "/" + segment(input.field) + "/" + segment(input.externalId);
        const result = await request(ctx.account("salesforce"), query(url, { updateOnly: input.updateOnly }), json("PATCH", input.values));
        return result ?? { updated: true, externalId: input.externalId };
      },
    },
  },
});
