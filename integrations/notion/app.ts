import { defineApp, type Broker, type FetchOptions } from "@runtap/sdk";
import { json, query, request, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://api.notion.com";
const base = origin + "/v1";
const notionVersion = "2025-09-03";
const pageId = text("Notion page ID");
const blockId = text("Notion block ID");
const dataSourceId = text("Notion data source ID; use get_database to look it up");
const cursor = text("Cursor from next_cursor", 4000);
const pageSize = integer("Number of results per page");
const paragraphs = { type: "array", minItems: 1, maxItems: 100, items: text("Paragraph text", 2000) } as const;

const richText = (content: string) => ({ type: "text", text: { content } });
const children = (lines: readonly string[]) => lines.map(line => ({
  object: "block", type: "paragraph", paragraph: { rich_text: [richText(line)] },
}));
const paging = (start_cursor?: string, page_size = 50) => ({ start_cursor, page_size });

function notion(account: Broker, url: string, init?: FetchOptions) {
  return request(account, url, {
    ...init, headers: { ...init?.headers, "notion-version": notionVersion },
  });
}

export default defineApp({
  name: "Notion",
  accounts: { notion: { scope: "personal", origin, oauth: {
    authorizationEndpoint: "https://api.notion.com/v1/oauth/authorize",
    clientAuthentication: "client_secret_basic",
    tokenEndpoint: "https://api.notion.com/v1/oauth/token",
    tokenRequestFormat: "json",
    tokenHeaders: { "Notion-Version": notionVersion },
    tokenIdentityField: "/bot_id",
    authorizationParameters: { owner: "user" },
  } } },
  skills: {
    notes: {
      instructions: "Search the shared workspace by title, then use get_page and list_blocks to inspect a page. For a database, get_database exposes its data source IDs. Inspect the chosen source with get_data_source before creating a row under it.",
      tools: ["search", "get_page", "list_blocks", "get_database", "get_data_source", "create_page"],
    },
  },
  tools: {
    search: {
      network: { accounts: ["notion"] },
      description: "Search shared pages and data sources by title. Returns next_cursor when another page is available. For rows in one data source use query_data_source.",
      readOnly: true,
      input: object({ title: text("Title or part of the title"), type: { enum: ["page", "data_source"] }, cursor, pageSize }, []),
      run: (ctx, input) => notion(ctx.account("notion"), base + "/search", json("POST", {
        query: input.title, filter: input.type ? { property: "object", value: input.type } : undefined,
        ...paging(input.cursor, input.pageSize),
      })),
    },
    get_page: {
      network: { accounts: ["notion"] },
      description: "Read a shared page's properties, URL and parent. Use list_blocks for the page body.",
      readOnly: true,
      input: object({ pageId }, ["pageId"]),
      run: (ctx, input) => notion(ctx.account("notion"), base + "/pages/" + segment(input.pageId)),
    },
    list_blocks: {
      network: { accounts: ["notion"] },
      description: "Read one level of page or block content. Call again for child blocks marked has_children, or continue with next_cursor.",
      readOnly: true,
      input: object({ blockId, cursor, pageSize }, ["blockId"]),
      run: (ctx, input) => notion(ctx.account("notion"), query(base + "/blocks/" + segment(input.blockId) + "/children", paging(input.cursor, input.pageSize))),
    },
    get_database: {
      network: { accounts: ["notion"] },
      description: "Read database metadata and discover the data source IDs it contains.",
      readOnly: true,
      input: object({ databaseId: text("Notion database ID") }, ["databaseId"]),
      run: (ctx, input) => notion(ctx.account("notion"), base + "/databases/" + segment(input.databaseId)),
    },
    get_data_source: {
      network: { accounts: ["notion"] },
      description: "Read a data source schema, including the names and types of its properties.",
      readOnly: true,
      input: object({ dataSourceId }, ["dataSourceId"]),
      run: (ctx, input) => notion(ctx.account("notion"), base + "/data_sources/" + segment(input.dataSourceId)),
    },
    query_data_source: {
      network: { accounts: ["notion"] },
      description: "List rows from a shared data source. Optionally filter by a title property and sort by last edit; pass next_cursor to continue.",
      readOnly: true,
      input: object({
        dataSourceId, cursor, pageSize,
        titleFilter: object({ property: text("Name or ID of a title property"), contains: text("Title substring") }, ["property", "contains"]),
        edited: { enum: ["ascending", "descending"], title: "Sort by last edited time" },
      }, ["dataSourceId"]),
      run: (ctx, input) => notion(ctx.account("notion"), base + "/data_sources/" + segment(input.dataSourceId) + "/query", json("POST", {
        ...paging(input.cursor, input.pageSize),
        filter: input.titleFilter ? {
          property: input.titleFilter.property, title: { contains: input.titleFilter.contains },
        } : undefined,
        sorts: input.edited ? [{ timestamp: "last_edited_time", direction: input.edited }] : undefined,
      })),
    },
    create_page: {
      network: { accounts: ["notion"] },
      approval: true,
      description: "Create a page below another page or as a row in a data source. For a data source, specify the name or ID of its title property. Returns the new page ID and URL.",
      input: object({
        parentId: text("Parent page ID or data source ID"),
        parentType: { enum: ["page", "data_source"] },
        title: text("Page title"),
        titleProperty: text("For a data source, the name or ID of its title property"),
        paragraphs,
      }, ["parentId", "parentType", "title"]),
      run: (ctx, input) => {
        if (input.parentType === "data_source" && !input.titleProperty) {
          throw new Error("Read the data source schema and supply its titleProperty.");
        }
        const key = input.parentType === "page" ? "page_id" : "data_source_id";
        return notion(ctx.account("notion"), base + "/pages", json("POST", {
          parent: { type: key, [key]: input.parentId },
          properties: { [input.parentType === "page" ? "title" : input.titleProperty!]: { title: [richText(input.title)] } },
          children: input.paragraphs ? children(input.paragraphs) : undefined,
        }));
      },
    },
    append_paragraphs: {
      network: { accounts: ["notion"] },
      approval: true,
      description: "Append plain-text paragraphs to a page or container block without replacing existing content.",
      input: object({ blockId, paragraphs }, ["blockId", "paragraphs"]),
      run: (ctx, input) => notion(ctx.account("notion"), base + "/blocks/" + segment(input.blockId) + "/children",
        json("PATCH", { children: children(input.paragraphs) })),
    },
    archive_page: {
      network: { accounts: ["notion"] },
      description: "Move a shared page to trash. The workspace owner can restore it later.",
      approval: true,
      input: object({ pageId }, ["pageId"]),
      run: (ctx, input) => notion(ctx.account("notion"), base + "/pages/" + segment(input.pageId), json("PATCH", { in_trash: true })),
    },
  },
});
