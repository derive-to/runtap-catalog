import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../testing/fixture.mjs";

test("Drive scopes searches to the chosen shared drive and escapes query literals", async () => {
  const { call, app } = await fixture(import.meta.url, async ({ url }) => {
    assert.equal(url.pathname, "/drive/v3/files");
    assert.equal(url.searchParams.get("corpora"), "drive");
    assert.equal(url.searchParams.get("driveId"), "shared-1");
    assert.equal(url.searchParams.get("pageToken"), "opaque+/=");
    assert.equal(url.searchParams.get("q"), String.raw`trashed = false and name contains 'Q4\'s plan' and 'parent' in parents`);
    return Response.json({ files: [{ id: "file-1" }], nextPageToken: "page-two" });
  });
  assert.equal(app.tools.create_folder.approval, true);
  const result = await call("search_files", {
    name: "Q4's plan", folderId: "parent", driveId: "shared-1", pageToken: "opaque+/=",
  });
  assert.equal(result.files[0].id, "file-1");
  assert.equal(result.nextPageToken, "page-two");
});

test("Drive creates a folder, moves an existing file into it, and trashes the file without deleting it", async () => {
  const { call, app } = await fixture(import.meta.url, async ({ slot, method, url, body }) => {
    assert.equal(slot, "google_write");
    assert.equal(url.searchParams.get("supportsAllDrives"), "true");
    if (method === "POST") {
      assert.equal(url.pathname, "/drive/v3/files");
      assert.deepEqual(JSON.parse(body), { name: "Archive", mimeType: "application/vnd.google-apps.folder", parents: ["shared-root"] });
      return Response.json({ id: "archive-folder" }, { status: 201 });
    }
    assert.equal(method, "PATCH");
    assert.equal(url.pathname, "/drive/v3/files/quarter%2Freport");
    if (url.searchParams.has("addParents")) {
      assert.equal(url.searchParams.get("removeParents"), "old-folder");
      assert.equal(url.searchParams.get("addParents"), "archive-folder");
      assert.deepEqual(JSON.parse(body), {});
      return Response.json({ id: "quarter/report", parents: ["archive-folder"] });
    }
    assert.deepEqual(JSON.parse(body), { trashed: true });
    return Response.json({ id: "quarter/report", trashed: true });
  });
  for (const name of ["create_folder", "move_file", "trash_file"]) assert.equal(app.tools[name].approval, true);
  const folder = await call("create_folder", { name: "Archive", parentId: "shared-root" });
  const moved = await call("move_file", { fileId: "quarter/report", fromParentId: "old-folder", toParentId: folder.id });
  assert.deepEqual(moved.parents, [folder.id]);
  assert.equal((await call("trash_file", { fileId: moved.id })).trashed, true);
});

test("Drive feeds a saved shared-drive checkpoint into the changes collection", async () => {
  const { call } = await fixture(import.meta.url, async ({ slot, url, method }) => {
    assert.equal(method, "GET");
    assert.equal(slot, "google");
    assert.equal(url.searchParams.get("driveId"), "shared-1");
    if (url.pathname === "/drive/v3/changes/startPageToken") return Response.json({ startPageToken: "a+/=" });
    assert.equal(url.pathname, "/drive/v3/changes");
    assert.equal(url.searchParams.get("pageToken"), "a+/=");
    assert.equal(url.searchParams.get("includeRemoved"), "true");
    return Response.json({ changes: [{ fileId: "obsolete", removed: true }], newStartPageToken: "new" });
  });
  const { startPageToken } = await call("get_changes_start_token", { driveId: "shared-1" });
  const result = await call("list_changes", { driveId: "shared-1", pageToken: startPageToken });
  assert.equal(result.newStartPageToken, "new");
  assert.deepEqual(result.changes, [{ fileId: "obsolete", removed: true }]);
});

test("Drive exports text with the requested format and gives permission guidance for a blocked export", async () => {
  const { call } = await fixture(import.meta.url, async ({ slot, url, method }) => {
    assert.equal(slot, "google");
    assert.equal(method, "GET");
    assert.equal(url.pathname, "/drive/v3/files/sheet/export");
    if (url.searchParams.get("mimeType") === "text/csv") return new Response("name,count\nSupport,12\n");
    assert.equal(url.searchParams.get("mimeType"), "text/plain");
    return Response.json({}, { status: 403 });
  });
  assert.deepEqual(await call("export_text", { fileId: "sheet", format: "text/csv" }), {
    mimeType: "text/csv", text: "name,count\nSupport,12\n",
  });
  await assert.rejects(call("export_text", { fileId: "sheet", format: "text/plain" }), /HTTP 403.*download permissions/);
});

test("Drive lists shared drives with a cursor and reads file metadata with shared-drive support", async () => {
  const { call } = await fixture(import.meta.url, async ({ slot, url, method }) => {
    assert.equal(slot, "google");
    assert.equal(method, "GET");
    if (url.pathname === "/drive/v3/drives") {
      assert.equal(url.searchParams.get("pageToken"), "next+/=");
      assert.equal(url.searchParams.get("pageSize"), "5");
      return Response.json({ drives: [{ id: "drive-1", name: "Shared" }] });
    }
    assert.equal(url.pathname, "/drive/v3/files/file%2F1");
    assert.equal(url.searchParams.get("supportsAllDrives"), "true");
    assert.match(url.searchParams.get("fields"), /webViewLink/);
    return Response.json({ id: "file/1", driveId: "drive-1", name: "Agenda", webViewLink: "https://drive.google.com/open?id=file-1" });
  });
  const { drives } = await call("list_shared_drives", { pageToken: "next+/=", pageSize: 5 });
  const file = await call("get_file", { fileId: "file/1" });
  assert.equal(file.driveId, drives[0].id);
  assert.equal(file.webViewLink, "https://drive.google.com/open?id=file-1");
});
