import { defineApp } from "@runtap/sdk";
import { googleAccount } from "../../lib/google.ts";
import { json, query, request, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://docs.googleapis.com";
const base = origin + "/v1/documents";
const documentId = text("Document ID from its Google Docs URL");
const revisionId = text("Current revisionId from get_document");
const tabId = text("Tab ID from get_document");
const content = text("Text to insert", 50000);
const document = (id: string) => base + "/" + segment(id);
const edit = (requests: readonly unknown[], revision?: string) => json("POST", {
  requests, writeControl: revision ? { requiredRevisionId: revision } : undefined,
});

export default defineApp({
  name: "Google Docs",
  accounts: {
    google: googleAccount(origin, "Read documents", ["documents.readonly"]),
    google_write: googleAccount(origin, "Create and edit documents", ["documents"]),
  },
  skills: {
    writing: {
      instructions: "Read the document first to discover tab IDs and the current revision. Supply revisionId to prevent overwriting concurrent edits. Document indexes count UTF-16 code units.",
      tools: ["get_document", "create_document", "append_text", "replace_text"],
    },
  },
  tools: {
    get_document: {
      network: { accounts: ["google"] },
      description: "Read document contents, title, structure and current revision. Set includeTabs to retrieve all tab content; otherwise Google returns the first tab.",
      readOnly: true,
      input: object({ documentId, includeTabs: { type: "boolean" } }, ["documentId"]),
      run: (ctx, input) => request(ctx.account("google"), query(document(input.documentId), { includeTabsContent: input.includeTabs })),
    },
    create_document: {
      network: { accounts: ["google_write"] },
      approval: true,
      description: "Create a blank Google document and return its documentId.",
      input: object({ title: text("Document title") }, ["title"]),
      run: (ctx, input) => request(ctx.account("google_write"), base, json("POST", { title: input.title })),
    },
    append_text: {
      network: { accounts: ["google_write"] },
      approval: true,
      description: "Append text to a selected document tab, or the first tab by default. Insert a leading newline if the text should start a new paragraph.",
      input: object({ documentId, revisionId, tabId, text: content }, ["documentId", "text"]),
      run: (ctx, input) => request(ctx.account("google_write"), document(input.documentId) + ":batchUpdate",
        edit([{ insertText: { endOfSegmentLocation: { tabId: input.tabId }, text: input.text } }], input.revisionId)),
    },
    insert_text: {
      network: { accounts: ["google_write"] },
      description: "Insert text at a UTF-16 document index from get_document. Use the same tab, index and revision from the read.",
      approval: true,
      input: object({ documentId, revisionId, tabId, index: integer("UTF-16 document index", 1, 100000000), text: content }, ["documentId", "revisionId", "index", "text"]),
      run: (ctx, input) => request(ctx.account("google_write"), document(input.documentId) + ":batchUpdate",
        edit([{ insertText: { location: { index: input.index, tabId: input.tabId }, text: input.text } }], input.revisionId)),
    },
    replace_text: {
      network: { accounts: ["google_write"] },
      description: "Replace all occurrences of exact text in the chosen tab. Without tabId, replacement applies across all tabs. Returns occurrencesChanged.",
      approval: true,
      input: object({
        documentId, revisionId, tabId, find: text("Literal text to find", 10000),
        replacement: { type: "string", maxLength: 50000 }, matchCase: { type: "boolean" },
      }, ["documentId", "revisionId", "find", "replacement"]),
      run: (ctx, input) => request(ctx.account("google_write"), document(input.documentId) + ":batchUpdate",
        edit([{ replaceAllText: {
          containsText: { text: input.find, matchCase: input.matchCase ?? true }, replaceText: input.replacement,
          tabsCriteria: input.tabId ? { tabIds: [input.tabId] } : undefined,
        } }], input.revisionId)),
    },
  },
});
