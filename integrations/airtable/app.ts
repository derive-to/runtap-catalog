import { defineApp, type Broker } from "@runtap/sdk";
import { json, request, query, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://api.airtable.com";
const base = origin + "/v0";
const table = { baseId: text("Airtable base ID", 40), tableId: text("Table ID or table name", 200) };
const recordId = text("Airtable record ID", 40);
const cursor = text("Offset from the preceding response", 500);
const fields = { type: "object", minProperties: 1, maxProperties: 100, description: "Map of Airtable field IDs or names to their values" } as const;
const tableUrl = (baseId: string, tableId: string) => `${base}/${segment(baseId)}/${segment(tableId)}`;

const reader = {
    origin, scope: "personal",
    oauth: {
      authorizationEndpoint: "https://airtable.com/oauth2/v1/authorize",
      clientAuthentication: "client_secret_basic",
      tokenEndpoint: "https://airtable.com/oauth2/v1/token",
      scopes: ["schema.bases:read", "data.records:read"],
      profileEndpoint: base + "/meta/whoami",
      identityField: "id",
    },
    async health({ account }: { account: Broker }) { await request(account, base + "/meta/whoami"); },
  } as const;

export default defineApp({
  name: "Airtable",
  accounts: {
    airtable: { ...reader, purpose: "Read bases and records" },
    publishing: {
      ...reader, purpose: "Create and edit records",
      oauth: { ...reader.oauth, scopes: [...reader.oauth.scopes, "data.records:write"] },
    },
  },
  skills: { manage_records: { description: "Discover Airtable field schemas and work with records", tools: ["list_bases", "list_tables", "list_records", "create_record", "update_record"], instructions: "Find the base and table IDs, then inspect field types via list_tables. Use exact field IDs or names and cell values matching the field type. Empty fields can be absent from provider responses." } },
  tools: {
    list_bases: {
      network: { accounts: ["airtable"] },
      readOnly: true, description: "List Airtable bases available to the linked account.",
      input: object({ cursor }, []),
      async run(ctx, { cursor }) {
        const result = await request<{ bases: unknown[]; offset?: string }>(ctx.account("airtable"), query(base + "/meta/bases", { offset: cursor }));
        return { items: result.bases, nextCursor: result.offset ?? null };
      },
    },
    list_tables: {
      network: { accounts: ["airtable"] },
      readOnly: true, description: "Inspect table field definitions, data types, and views within a base.",
      input: object({ baseId: table.baseId }, ["baseId"]),
      async run(ctx, { baseId }) {
        const result = await request<{ tables: unknown[] }>(ctx.account("airtable"), base + `/meta/bases/${segment(baseId)}/tables`);
        return result.tables;
      },
    },
    list_records: {
      network: { accounts: ["airtable"] },
      readOnly: true, description: "List records from a table with optional view and Airtable formula filtering.",
      input: object({ ...table, view: text("View ID or name", 200), filter: text("Airtable filter formula", 2000), limit: integer("Page size", 1, 100), cursor }, ["baseId", "tableId"]),
      async run(ctx, { baseId, tableId, view, filter, limit = 25, cursor }) {
        const result = await request<{ records: unknown[]; offset?: string }>(ctx.account("airtable"),
          query(tableUrl(baseId, tableId), { view, filterByFormula: filter, pageSize: limit, offset: cursor }));
        return { items: result.records, nextCursor: result.offset ?? null };
      },
    },
    get_record: {
      network: { accounts: ["airtable"] },
      readOnly: true, description: "Read a record and its populated field values by record ID.",
      input: object({ ...table, recordId }, ["baseId", "tableId", "recordId"]),
      run: (ctx, { baseId, tableId, recordId }) => request(ctx.account("airtable"), tableUrl(baseId, tableId) + "/" + segment(recordId)),
    },
    create_record: {
      network: { accounts: ["publishing"] },
      approval: true, description: "Create a single Airtable record using named fields. Requires approval.",
      input: object({ ...table, fields }, ["baseId", "tableId", "fields"]),
      run: (ctx, { baseId, tableId, fields }) => request(ctx.account("publishing"), tableUrl(baseId, tableId), json("POST", { fields })),
    },
    update_record: {
      network: { accounts: ["publishing"] },
      approval: true, description: "Change selected Airtable fields without replacing other values. Requires approval.",
      input: object({ ...table, recordId, fields }, ["baseId", "tableId", "recordId", "fields"]),
      run: (ctx, { baseId, tableId, recordId, fields }) => request(ctx.account("publishing"), tableUrl(baseId, tableId) + "/" + segment(recordId), json("PATCH", { fields })),
    },
    create_records: {
      network: { accounts: ["publishing"] },
      approval: true, description: "Create up to ten records in one table. Requires approval.",
      input: object({ ...table, records: { type: "array", minItems: 1, maxItems: 10, items: object({ fields }, ["fields"]) } }, ["baseId", "tableId", "records"]),
      async run(ctx, { baseId, tableId, records }) {
        const result = await request<{ records: unknown[] }>(ctx.account("publishing"), tableUrl(baseId, tableId), json("POST", { records }));
        return result.records;
      },
    },
  },
});
