import { defineApp } from "@runtap/sdk";
import { json, query, request, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://api.hubapi.com";
const version = "2026-03";
const objectTypes = ["contacts", "companies", "deals"] as const;
const objectType = { enum: objectTypes, title: "CRM object type" } as const;
const id = text("HubSpot record ID");
const after = text("Cursor from paging.next.after", 2000);
const limit = integer("Number of records per page");
const properties = { type: "array", minItems: 1, maxItems: 30, items: text("Internal property name") } as const;
const recordValues = {
  type: "object", minProperties: 1, maxProperties: 40,
  additionalProperties: { type: "string", maxLength: 10000 },
} as const;
const records = (type: string) => origin + "/crm/objects/" + version + "/" + segment(type);
const defaultProperties = {
  contacts: ["firstname", "lastname", "email", "jobtitle"],
  companies: ["name", "domain", "industry"],
  deals: ["dealname", "amount", "dealstage", "pipeline", "closedate"],
};

const reader = { scope: "personal", origin, oauth: {
    authorizationEndpoint: "https://app.hubspot.com/oauth/authorize",
    clientAuthentication: "client_secret_post",
    tokenEndpoint: origin + "/oauth/" + version + "/token",
    scopes: objectTypes.map(type => "crm.objects." + type + ".read"),
  } } as const;

export default defineApp({
  name: "HubSpot",
  accounts: {
    hubspot: { ...reader, purpose: "Read CRM records" },
    publishing: {
      ...reader, purpose: "Create and edit CRM records",
      oauth: { ...reader.oauth, scopes: [...reader.oauth.scopes, ...objectTypes.map(type => "crm.objects." + type + ".write")] },
    },
  },
  skills: {
    crm: {
      instructions: "Search the relevant CRM object type first. Use internal property names and reuse matching record IDs. Look up deal pipeline stages before creating or moving a deal.",
      tools: ["search_records", "get_record", "list_deal_pipelines", "create_record", "update_record"],
    },
  },
  tools: {
    list_records: {
      network: { accounts: ["hubspot"] },
      description: "Page through accessible contacts, companies or deals. Pass paging.next.after to continue.",
      readOnly: true,
      input: object({ objectType, properties, after, limit }, ["objectType"]),
      run: (ctx, input) => request(ctx.account("hubspot"), query(records(input.objectType), {
        properties: (input.properties ?? defaultProperties[input.objectType]).join(","),
        after: input.after, limit: input.limit ?? 25, archived: false,
      })),
    },
    search_records: {
      network: { accounts: ["hubspot"] },
      description: "Search one CRM record type by HubSpot full-text query or exact property match. Use paging.next.after to continue.",
      readOnly: true,
      input: object({
        objectType, properties, after, limit,
        search: text("CRM text query", 500),
        exact: object({ property: text("Internal property name"), value: text("Exact filter value", 3000) }, ["property", "value"]),
      }, ["objectType"]),
      run: (ctx, input) => request(ctx.account("hubspot"), records(input.objectType) + "/search", json("POST", {
        query: input.search, after: input.after, limit: input.limit ?? 25,
        properties: input.properties ?? defaultProperties[input.objectType],
        filterGroups: input.exact ? [{ filters: [{ propertyName: input.exact.property, operator: "EQ", value: input.exact.value }] }] : undefined,
      })),
    },
    get_record: {
      network: { accounts: ["hubspot"] },
      description: "Read a contact, company or deal by HubSpot record ID with selected properties and optional associated record IDs.",
      readOnly: true,
      input: object({ objectType, id, properties, associations: { type: "array", minItems: 1, maxItems: 3, items: objectType } }, ["objectType", "id"]),
      run: (ctx, input) => request(ctx.account("hubspot"), query(records(input.objectType) + "/" + segment(input.id), {
        properties: (input.properties ?? defaultProperties[input.objectType]).join(","),
        associations: input.associations?.join(","),
      })),
    },
    create_record: {
      network: { accounts: ["publishing"] },
      approval: true,
      description: "Create a contact, company or deal. Provide internal property names and their encoded string values.",
      input: object({ objectType, values: recordValues }, ["objectType", "values"]),
      run: (ctx, input) => request(ctx.account("publishing"), records(input.objectType), json("POST", { properties: input.values })),
    },
    update_record: {
      network: { accounts: ["publishing"] },
      description: "Update specified properties on a contact, company or deal. Empty string clears a supported property.",
      approval: true,
      input: object({ objectType, id, values: recordValues }, ["objectType", "id", "values"]),
      run: (ctx, input) => request(ctx.account("publishing"), records(input.objectType) + "/" + segment(input.id), json("PATCH", { properties: input.values })),
    },
    list_deal_pipelines: {
      network: { accounts: ["hubspot"] },
      description: "Discover available deal pipeline and stage IDs for create_record and update_record.",
      readOnly: true,
      input: object({}, []),
      run: ctx => request(ctx.account("hubspot"), origin + "/crm/pipelines/" + version + "/deals"),
    },
  },
});
