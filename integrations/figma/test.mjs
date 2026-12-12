import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../../testing/fixture.mjs";

test("renders selected design nodes and bounds the request", async () => {
  const images = { "12:34": "https://images.example/render", "18:0": null };
  const { call, requests } = await fixture(import.meta.url, () => Response.json({ images, err: null }));
  assert.deepEqual(await call("render_nodes", { fileKey: "file-key", nodeIds: ["12:34", "18:0"] }), { images });
  assert.equal(requests[0].url.pathname, "/v1/images/file-key");
  assert.equal(requests[0].url.searchParams.get("ids"), "12:34,18:0");
  assert.equal(requests[0].url.searchParams.get("format"), "png");
  await assert.rejects(call("render_nodes", { fileKey: "file-key", nodeIds: Array(11).fill("12:34") }), /more than 10 items/);
});

test("posts an approved reply in a file's comment thread", async () => {
  const { app, call, requests } = await fixture(import.meta.url, () => Response.json({ id: "42" }));
  assert.deepEqual(await call("post_comment", { fileKey: "f1", message: "Looks good", replyTo: "411" }), { id: "42" });
  assert.equal(app.tools.post_comment.approval, true);
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].url.pathname, "/v1/files/f1/comments");
  assert.deepEqual(JSON.parse(requests[0].body), { message: "Looks good", comment_id: "411" });
});

test("follows a Figma folder into files and reads the selected nodes, comments and older versions", async () => {
  const versions = [{ id: "300" }];
  const comments = [{ id: "12", message: "Looks good" }];
  const { app, call, requests } = await fixture(import.meta.url, ({ url }) => {
    switch (url.pathname) {
      case "/v2/teams/900/folders": return Response.json({ folders: [{ id: "45" }] });
      case "/v2/folders/45/files": return Response.json({ files: [{ key: "f1" }] });
      case "/v1/files/f1": return Response.json({ document: { id: "0:0" } });
      case "/v1/files/f1/nodes": return Response.json({ nodes: { "3:20": { document: { name: "Header" } } } });
      case "/v1/files/f1/comments": return Response.json({ comments });
      case "/v1/files/f1/versions": return Response.json({ versions, pagination: {
        next_page: "https://api.figma.com/v1/files/f1/versions?before=300",
      } });
      default: throw new Error("Unexpected Figma path " + url.pathname);
    }
  });
  const { folders } = await call("list_team_folders", { teamId: "900" });
  const { files } = await call("list_folder_files", { folderId: folders[0].id });
  const fileKey = files[0].key;
  assert.ok(app.accounts.figma.oauth.scopes.includes("folders:read"));
  assert.equal((await call("get_file", { fileKey })).document.id, "0:0");
  assert.equal((await call("get_nodes", { fileKey, nodeIds: ["3:20"], depth: 2 })).nodes["3:20"].document.name, "Header");
  assert.deepEqual(await call("list_comments", { fileKey }), comments);
  assert.deepEqual(await call("list_versions", { fileKey, cursor: "500", limit: 3 }), { items: versions, nextCursor: "300" });
  assert.equal(requests[2].url.search, "?depth=2");
  assert.equal(requests[3].url.search, "?ids=3%3A20&depth=2");
  assert.equal(requests[5].url.search, "?before=500&page_size=3");
});
