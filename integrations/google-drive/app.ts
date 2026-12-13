import { defineApp } from "@runtap/sdk";
import { googleAccount } from "../../lib/google.ts";
import { json, query, request, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://www.googleapis.com";
const base = origin + "/drive/v3";
const fileId = text("Google Drive file ID");
const driveId = text("Shared drive ID; omit to use the user's Drive");
const pageToken = text("Token from nextPageToken", 4000);
const pageSize = integer("Number of results per page");
const metadata = "id,name,mimeType,parents,driveId,description,modifiedTime,webViewLink,size,trashed";
const file = (id: string) => base + "/files/" + segment(id);

function literal(value: string) {
  return "'" + value.replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'";
}

export default defineApp({
  name: "Google Drive",
  accounts: {
    google: googleAccount(origin, "Find files and export text", ["drive.readonly"]),
    google_write: googleAccount(origin, "Create folders, move files, or trash them", ["drive"]),
  },
  skills: {
    files: {
      instructions: "Search files by name, MIME type or parent folder. Use the resulting file IDs and web links when handing off to Google Docs or Sheets. Use list_shared_drives to select a specific shared drive.",
      tools: ["search_files", "list_shared_drives", "get_file", "export_text"],
    },
  },
  tools: {
    search_files: {
      network: { accounts: ["google"] },
      description: "Search non-trashed files by name, content, parent or MIME type. Supply a shared drive ID to search that drive. Continue with nextPageToken.",
      readOnly: true,
      input: object({
        name: text("Name prefix"), containsText: text("Text or phrase searchable by Drive"), mimeType: text("Exact MIME type"),
        folderId: text("Parent folder ID"), driveId, pageToken, pageSize,
      }, []),
      run: (ctx, input) => {
        const clauses = ["trashed = false"];
        if (input.name) clauses.push("name contains " + literal(input.name));
        if (input.containsText) clauses.push("fullText contains " + literal(input.containsText));
        if (input.mimeType) clauses.push("mimeType = " + literal(input.mimeType));
        if (input.folderId) clauses.push(literal(input.folderId) + " in parents");
        return request(ctx.account("google"), query(base + "/files", {
          q: clauses.join(" and "), corpora: input.driveId ? "drive" : "user", driveId: input.driveId,
          includeItemsFromAllDrives: true, supportsAllDrives: true, pageToken: input.pageToken, pageSize: input.pageSize ?? 50,
          orderBy: "modifiedTime desc", fields: "nextPageToken,incompleteSearch,files(" + metadata + ")",
        }));
      },
    },
    list_shared_drives: {
      network: { accounts: ["google"] },
      description: "List shared drives visible to the connected Google Workspace account.",
      readOnly: true,
      input: object({ pageToken, pageSize }, []),
      run: (ctx, input) => request(ctx.account("google"), query(base + "/drives", {
        pageToken: input.pageToken, pageSize: input.pageSize ?? 50,
      })),
    },
    get_file: {
      network: { accounts: ["google"] },
      description: "Read a file's name, MIME type, parent folder, web URL and other metadata. Supports shared drives.",
      readOnly: true,
      input: object({ fileId }, ["fileId"]),
      run: (ctx, input) => request(ctx.account("google"), query(file(input.fileId), {
        fields: metadata, supportsAllDrives: true,
      })),
    },
    export_text: {
      network: { accounts: ["google"] },
      description: "Export a Google Doc as plain text, or the first tab of a Google Sheet as CSV. Use the matching format for the file type.",
      readOnly: true,
      input: object({ fileId, format: { enum: ["text/plain", "text/csv"] } }, ["fileId", "format"]),
      run: async (ctx, input) => {
        const response = await ctx.account("google").fetch(query(file(input.fileId) + "/export", { mimeType: input.format }));
        if (!response.ok) throw new Error("Drive export returned HTTP " + response.status +
          ". Check the file type, export size limit and download permissions.");
        return { mimeType: input.format, text: await response.text() };
      },
    },
    create_folder: {
      network: { accounts: ["google_write"] },
      approval: true,
      description: "Create a folder under the given parent ID or at the user's Drive root.",
      input: object({ name: text("Folder name"), parentId: text("Parent folder ID") }, ["name"]),
      run: (ctx, input) => request(ctx.account("google_write"), query(base + "/files", {
        fields: metadata, supportsAllDrives: true,
      }), json("POST", {
        name: input.name, mimeType: "application/vnd.google-apps.folder",
        parents: input.parentId ? [input.parentId] : undefined,
      })),
    },
    move_file: {
      network: { accounts: ["google_write"] },
      description: "Move a file from its current parent to a destination folder. Read current metadata first to obtain the existing parent ID.",
      approval: true,
      input: object({ fileId, fromParentId: text("Current parent folder ID"), toParentId: text("Destination folder ID") },
        ["fileId", "fromParentId", "toParentId"]),
      run: (ctx, input) => request(ctx.account("google_write"), query(file(input.fileId), {
        removeParents: input.fromParentId, addParents: input.toParentId, supportsAllDrives: true, fields: metadata,
      }), json("PATCH", {})),
    },
    trash_file: {
      network: { accounts: ["google_write"] },
      description: "Move a Drive file into trash. This preserves the ability to restore it.",
      approval: true,
      input: object({ fileId }, ["fileId"]),
      run: (ctx, input) => request(ctx.account("google_write"), query(file(input.fileId), {
        supportsAllDrives: true, fields: metadata,
      }), json("PATCH", { trashed: true })),
    },
    get_changes_start_token: {
      network: { accounts: ["google"] },
      description: "Get the current cursor for future Drive changes. Save startPageToken and pass it to list_changes.",
      readOnly: true,
      input: object({ driveId }, []),
      run: (ctx, input) => request(ctx.account("google"), query(base + "/changes/startPageToken", { driveId: input.driveId, supportsAllDrives: true })),
    },
    list_changes: {
      network: { accounts: ["google"] },
      description: "Read changes to Drive files, including removals. Continue with nextPageToken, or save newStartPageToken when caught up.",
      readOnly: true,
      input: object({ driveId, pageToken, pageSize }, ["pageToken"]),
      run: (ctx, input) => request(ctx.account("google"), query(base + "/changes", {
        driveId: input.driveId, pageToken: input.pageToken, pageSize: input.pageSize ?? 50,
        includeItemsFromAllDrives: true, supportsAllDrives: true, includeRemoved: true,
        fields: "nextPageToken,newStartPageToken,changes(removed,fileId,driveId,time,file(" + metadata + "))",
      })),
    },
  },
});
