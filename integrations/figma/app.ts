import { defineApp, type Broker } from "@runtap/sdk";
import { json, request, query, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://api.figma.com";
const root = origin + "/v1";
const fileKey = text("File key from the Figma URL", 200);
const depth = integer("Maximum nesting depth", 1, 4);
const nodeIds = { type: "array", minItems: 1, maxItems: 10, items: text("Figma node ID, such as 12:34", 100) } as const;
const file = (key: string) => `${root}/files/${segment(key)}`;

export default defineApp({
  name: "Figma",
  accounts: { figma: {
    origin, scope: "personal",
    oauth: {
      authorizationEndpoint: "https://www.figma.com/oauth",
      clientAuthentication: "client_secret_basic",
      tokenEndpoint: root + "/oauth/token",
      scopes: ["current_user:read", "file_content:read", "file_comments:read", "file_comments:write", "file_versions:read", "folders:read"],
      profileEndpoint: root + "/me", identityField: "id",
    },
    async health({ account }: { account: Broker }) {
      return { displayName: (await request<{ handle: string }>(account, root + "/me")).handle };
    },
  } },
  skills: { design_review: { description: "Inspect and review a specific Figma design", tools: ["get_file", "get_nodes", "render_nodes", "list_comments", "post_comment"], instructions: "Use the file key from the design URL. Read the file at shallow depth, then inspect selected nodes or generate previews. Comments can reply to an existing comment by ID." } },
  tools: {
    get_file: {
      network: { accounts: ["figma"] },
      readOnly: true, description: "Read a Figma file's page and layer tree at a bounded nesting depth.",
      input: object({ fileKey, depth }, ["fileKey"]),
      run: (ctx, { fileKey, depth = 2 }) => request(ctx.account("figma"), query(file(fileKey), { depth })),
    },
    get_nodes: {
      network: { accounts: ["figma"] },
      readOnly: true, description: "Inspect selected Figma layers without reading the full document.",
      input: object({ fileKey, nodeIds, depth }, ["fileKey", "nodeIds"]),
      run: (ctx, { fileKey, nodeIds, depth = 1 }) => request(ctx.account("figma"), query(file(fileKey) + "/nodes", { ids: nodeIds.join(","), depth })),
    },
    render_nodes: {
      network: { accounts: ["figma"] },
      readOnly: true, description: "Render selected design layers and return the temporary preview URL for each node.",
      input: object({ fileKey, nodeIds, format: { type: "string", enum: ["png", "jpg", "svg", "pdf"] } }, ["fileKey", "nodeIds"]),
      async run(ctx, { fileKey, nodeIds, format = "png" }) {
        const result = await request<{ err?: string; images: Record<string, string | null> }>(ctx.account("figma"),
          query(root + "/images/" + segment(fileKey), { ids: nodeIds.join(","), format }));
        if (result.err) throw new Error("Figma could not render the selected layers. Check their node IDs and access.");
        return { images: result.images };
      },
    },
    list_comments: {
      network: { accounts: ["figma"] },
      readOnly: true, description: "Read comments on a Figma file with author and thread references.",
      input: object({ fileKey }, ["fileKey"]),
      async run(ctx, { fileKey }) {
        return (await request<{ comments: unknown[] }>(ctx.account("figma"), file(fileKey) + "/comments")).comments;
      },
    },
    post_comment: {
      network: { accounts: ["figma"] },
      approval: true, description: "Post a comment or reply to a Figma file. Requires approval.",
      input: object({ fileKey, message: text("Comment text", 2000), replyTo: text("Parent comment ID", 100) }, ["fileKey", "message"]),
      run: (ctx, { fileKey, message, replyTo }) => request(ctx.account("figma"), file(fileKey) + "/comments", json("POST", { message, comment_id: replyTo })),
    },
    list_versions: {
      network: { accounts: ["figma"] },
      readOnly: true, description: "Read Figma version history and follow the cursor when more entries exist.",
      input: object({ fileKey, cursor: text("Cursor from the preceding page", 300), limit: integer("Page size", 1, 50) }, ["fileKey"]),
      async run(ctx, { fileKey, cursor, limit = 20 }) {
        const result = await request<{ versions: unknown[]; pagination?: { next_page?: string } }>(ctx.account("figma"),
          query(file(fileKey) + "/versions", { before: cursor, page_size: limit }));
        const link = result.pagination?.next_page;
        return { items: result.versions, nextCursor: link ? new URL(link, origin).searchParams.get("before") : null };
      },
    },
    list_team_folders: {
      network: { accounts: ["figma"] },
      readOnly: true, description: "List top-level folders visible to the signed-in user for a Figma team ID.",
      input: object({ teamId: text("Figma team ID", 80) }, ["teamId"]),
      run: (ctx, { teamId }) => request(ctx.account("figma"), origin + `/v2/teams/${segment(teamId)}/folders`),
    },
    list_folder_files: {
      network: { accounts: ["figma"] },
      readOnly: true, description: "List files in a Figma folder, including each file key.",
      input: object({ folderId: text("Figma folder ID", 80) }, ["folderId"]),
      run: (ctx, { folderId }) => request(ctx.account("figma"), origin + `/v2/folders/${segment(folderId)}/files`),
    },
  },
});
