import { defineApp } from "@runtap/sdk";
import { json, request, query, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

import { atlassianAccount, origin, resources } from "../../lib/atlassian.ts";

const cloudId = text("Site ID returned by list_sites", 100);
const pageId = text("Confluence page ID", 40);
const spaceId = text("Confluence space ID", 40);
const pagination = { limit: integer("Page size", 1, 100), cursor: text("Cursor from the preceding page", 3000) };
const path = (site: string) => `${origin}/ex/confluence/${segment(site)}/wiki`;

interface Page { results: unknown[]; _links?: { next?: string } }

function paged(result: Page) {
  const link = result._links?.next;
  return { items: result.results, nextCursor: link ? new URL(link, origin).searchParams.get("cursor") : null };
}

const representation = { type: "string", enum: ["storage", "atlas_doc_format"] } as const;

export default defineApp({
  name: "Confluence",
  accounts: {
    atlassian: atlassianAccount("Find and read pages", ["search:confluence", "read:page:confluence", "read:space:confluence"]),
    publishing: atlassianAccount("Create and edit pages", [
      "search:confluence", "read:page:confluence", "read:space:confluence", "write:page:confluence",
    ]),
  },
  skills: { documentation: { description: "Find and maintain Confluence pages", tools: ["list_sites", "search_content", "get_page", "create_page", "update_page"], instructions: "Resolve the site ID with list_sites. Search content using CQL such as type = page AND text ~ \"incident\". Read the current page and version before replacing its content." } },
  tools: {
    list_sites: {
      network: { accounts: ["atlassian"] },
      readOnly: true, description: "List Atlassian sites accessible through the linked account and their IDs.",
      input: object({}, []),
      run: ctx => request(ctx.account("atlassian"), resources),
    },
    list_spaces: {
      network: { accounts: ["atlassian"] },
      readOnly: true, description: "List Confluence spaces with their IDs and keys.",
      input: object({ cloudId, ...pagination }, ["cloudId"]),
      async run(ctx, { cloudId, cursor, limit = 25 }) {
        return paged(await request<Page>(ctx.account("atlassian"), query(path(cloudId) + "/api/v2/spaces", { cursor, limit })));
      },
    },
    list_pages: {
      network: { accounts: ["atlassian"] },
      readOnly: true, description: "List current pages in a space, returning IDs, titles and versions.",
      input: object({ cloudId, spaceId, ...pagination }, ["cloudId", "spaceId"]),
      async run(ctx, { cloudId, spaceId, cursor, limit = 25 }) {
        return paged(await request<Page>(ctx.account("atlassian"), query(path(cloudId) + `/api/v2/spaces/${segment(spaceId)}/pages`, { cursor, limit, status: "current" })));
      },
    },
    search_content: {
      network: { accounts: ["atlassian"] },
      readOnly: true, description: "Search Confluence using CQL and return results with a continuation cursor.",
      input: object({ cloudId, cql: text("Confluence Query Language expression", 3000), ...pagination }, ["cloudId", "cql"]),
      async run(ctx, { cloudId, cql, cursor, limit = 25 }) {
        return paged(await request<Page>(ctx.account("atlassian"), query(path(cloudId) + "/rest/api/search", { cql, cursor, limit })));
      },
    },
    get_page: {
      network: { accounts: ["atlassian"] },
      readOnly: true, description: "Read the current page body, title, version, and links.",
      input: object({ cloudId, pageId, format: representation }, ["cloudId", "pageId"]),
      run: (ctx, { cloudId, pageId, format = "storage" }) => request(ctx.account("atlassian"), query(path(cloudId) + `/api/v2/pages/${segment(pageId)}`, { "body-format": format })),
    },
    create_page: {
      network: { accounts: ["publishing"] },
      approval: true, description: "Publish a page in a Confluence space using storage-format XHTML or serialized Atlassian Document Format. Requires approval.",
      input: object({ cloudId, spaceId, title: text("Page title", 255), body: text("Full page body", 100000), format: representation, parentId: pageId }, ["cloudId", "spaceId", "title", "body"]),
      run: (ctx, { cloudId, spaceId, title, body, format = "storage", parentId }) => request(ctx.account("publishing"), path(cloudId) + "/api/v2/pages", json("POST", {
        spaceId, title, status: "current", parentId, body: { representation: format, value: body },
      })),
    },
    update_page: {
      network: { accounts: ["publishing"] },
      approval: true, description: "Replace a page's title and body using the current version from get_page. Requires approval.",
      input: object({ cloudId, pageId, title: text("Page title", 255), body: text("Full replacement page body", 100000), format: representation, version: integer("Current page version", 1, 1000000) }, ["cloudId", "pageId", "title", "body", "version"]),
      run: (ctx, { cloudId, pageId, title, body, format = "storage", version }) => request(ctx.account("publishing"), path(cloudId) + `/api/v2/pages/${segment(pageId)}`, json("PUT", {
        id: pageId, title, status: "current", body: { representation: format, value: body }, version: { number: version + 1 },
      })),
    },
  },
});
