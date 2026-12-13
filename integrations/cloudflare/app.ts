import { defineApp, type Broker, type FetchOptions } from "@runtap/sdk";
import { json, query, request, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://api.cloudflare.com";
const base = origin + "/client/v4";
const zoneId = text("Cloudflare zone ID", 32);
const recordId = text("Cloudflare DNS record ID", 32);
const accountId = text("Cloudflare account ID", 32);
const page = integer("Page number", 1, 100000);
const perPage = integer("Results per page", 5, 50);
const recordType = { enum: ["A", "AAAA", "CNAME", "TXT"] } as const;
const recordFields = {
  type: recordType,
  name: text("Fully qualified DNS record name", 253),
  content: text("IP address, CNAME target or TXT value", 4096),
  ttl: { anyOf: [{ const: 1 }, integer("TTL in seconds", 60, 86400)], title: "Use 1 for automatic TTL" },
  proxied: { type: "boolean" },
} as const;
const records = (zone: string) => base + "/zones/" + segment(zone) + "/dns_records";

async function cloudflare(account: Broker, url: string, init?: FetchOptions) {
  const envelope = await request<{
    success?: boolean;
    errors?: readonly { code?: number }[];
  }>(account, url, init);
  if (!envelope?.success) {
    const codes = envelope?.errors?.flatMap(error => typeof error.code === "number" ? [error.code] : []) ?? [];
    throw new Error("Cloudflare rejected the operation" + (codes.length ? " (codes " + codes.join(", ") + ")" : "") +
      ". Check the token scope and resource settings.");
  }
  return envelope;
}

export default defineApp({
  name: "Cloudflare",
  accounts: { cloudflare: { scope: "personal", origin } },
  skills: {
    delivery: {
      instructions: "Find the zone ID before inspecting DNS. Read the current record before requesting a DNS change. Purge specific asset URLs when possible.",
      tools: ["list_zones", "list_dns_records", "create_dns_record", "update_dns_record", "purge_cache_urls"],
    },
  },
  tools: {
    list_zones: {
      network: { accounts: ["cloudflare"] },
      description: "List Cloudflare zones, optionally by exact domain or account ID. Use result_info to advance pages.",
      readOnly: true,
      input: object({ name: text("Zone domain name", 253), accountId, page, perPage }, []),
      run: (ctx, input) => cloudflare(ctx.account("cloudflare"), query(base + "/zones", {
        name: input.name, "account.id": input.accountId, page: input.page, per_page: input.perPage ?? 25,
      })),
    },
    list_dns_records: {
      network: { accounts: ["cloudflare"] },
      description: "List DNS records in a zone, with filters for an exact name and common record types. Use result_info to advance pages.",
      readOnly: true,
      input: object({ zoneId, name: text("Exact fully qualified record name", 253), type: recordType, page, perPage }, ["zoneId"]),
      run: (ctx, input) => cloudflare(ctx.account("cloudflare"), query(records(input.zoneId), {
        "name.exact": input.name, type: input.type, page: input.page, per_page: input.perPage ?? 25,
      })),
    },
    create_dns_record: {
      network: { accounts: ["cloudflare"] },
      description: "Create an A, AAAA, CNAME or TXT record in the selected zone. TXT records must omit proxied.",
      approval: true,
      input: object({ zoneId, ...recordFields }, ["zoneId", "type", "name", "content"]),
      run: (ctx, { zoneId, ...record }) => cloudflare(ctx.account("cloudflare"), records(zoneId), json("POST", record)),
    },
    update_dns_record: {
      network: { accounts: ["cloudflare"] },
      description: "Patch a DNS record by ID. Supply the record's current type and only the fields to change.",
      approval: true,
      input: object({ zoneId, recordId, ...recordFields }, ["zoneId", "recordId", "type"]),
      run: (ctx, { zoneId, recordId, ...record }) => cloudflare(ctx.account("cloudflare"),
        records(zoneId) + "/" + segment(recordId), json("PATCH", record)),
    },
    delete_dns_record: {
      network: { accounts: ["cloudflare"] },
      description: "Delete the identified DNS record. Verify its current name, value and ID before approval.",
      approval: true,
      input: object({ zoneId, recordId }, ["zoneId", "recordId"]),
      run: (ctx, input) => cloudflare(ctx.account("cloudflare"), records(input.zoneId) + "/" + segment(input.recordId), { method: "DELETE" }),
    },
    purge_cache_urls: {
      network: { accounts: ["cloudflare"] },
      description: "Purge specific cached URLs in a zone so future requests fetch fresh content from the origin.",
      approval: true,
      input: object({ zoneId, urls: { type: "array", minItems: 1, maxItems: 30,
        items: { type: "string", format: "uri", pattern: "^https?://", maxLength: 2000 } } }, ["zoneId", "urls"]),
      run: (ctx, input) => cloudflare(ctx.account("cloudflare"), base + "/zones/" + segment(input.zoneId) + "/purge_cache", json("POST", {
        files: input.urls,
      })),
    },
    list_pages_deployments: {
      network: { accounts: ["cloudflare"] },
      description: "List build and deployment history for a Cloudflare Pages project. Read result_info for page details.",
      readOnly: true,
      input: object({ accountId, projectName: text("Cloudflare Pages project name"), page, perPage,
        environment: { enum: ["preview", "production"] } }, ["accountId", "projectName"]),
      run: (ctx, input) => cloudflare(ctx.account("cloudflare"), query(
        base + "/accounts/" + segment(input.accountId) + "/pages/projects/" + segment(input.projectName) + "/deployments", {
          env: input.environment, page: input.page, per_page: input.perPage ?? 25,
        })),
    },
  },
});
