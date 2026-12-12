import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../testing/fixture.mjs";

test("Docs edits a chosen tab and requires the version read by the caller", async () => {
  const { call, app } = await fixture(import.meta.url, async ({ url, body }) => {
    assert.equal(url.pathname, "/v1/documents/doc-1:batchUpdate");
    assert.deepEqual(JSON.parse(body), {
      writeControl: { requiredRevisionId: "rev-2" },
      requests: [{ insertText: { endOfSegmentLocation: { tabId: "tab-1" }, text: "\nNew agenda" } }],
    });
    return Response.json({ documentId: "doc-1", replies: [{}] });
  });
  assert.equal(app.tools.create_document.approval, true);
  assert.equal(app.tools.append_text.approval, true);
  assert.equal((await call("append_text", {
    documentId: "doc-1", revisionId: "rev-2", tabId: "tab-1", text: "\nNew agenda",
  })).documentId, "doc-1");
});

test("Docs creates a document and requires a revision for indexed edits and replacements", async () => {
  const { call, app, requests } = await fixture(import.meta.url, async ({ slot, method, url, body }) => {
    assert.equal(slot, "google_write");
    assert.equal(method, "POST");
    if (url.pathname === "/v1/documents") {
      assert.deepEqual(JSON.parse(body), { title: "Agenda" });
      return Response.json({ documentId: "doc-1", revisionId: "rev-1" });
    }
    assert.equal(url.pathname, "/v1/documents/doc-1:batchUpdate");
    const edit = JSON.parse(body);
    if (edit.requests[0].insertText) {
      assert.deepEqual(edit, {
        writeControl: { requiredRevisionId: "rev-1" },
        requests: [{ insertText: { location: { index: 3, tabId: "tab-1" }, text: "😀 Agenda" } }],
      });
      return Response.json({ writeControl: { requiredRevisionId: "rev-2" } });
    }
    assert.deepEqual(edit, {
      writeControl: { requiredRevisionId: "rev-2" },
      requests: [{ replaceAllText: { containsText: { text: "Agenda", matchCase: true }, replaceText: "", tabsCriteria: { tabIds: ["tab-1"] } } }],
    });
    return Response.json({ replies: [{ replaceAllText: { occurrencesChanged: 1 } }] });
  });
  for (const name of ["create_document", "insert_text", "replace_text"]) assert.equal(app.tools[name].approval, true);
  await assert.rejects(call("insert_text", { documentId: "doc-1", index: 3, text: "No revision" }), /revisionId/);
  assert.equal(requests.length, 0);
  const { documentId, revisionId } = await call("create_document", { title: "Agenda" });
  const inserted = await call("insert_text", { documentId, revisionId, index: 3, tabId: "tab-1", text: "😀 Agenda" });
  const replaced = await call("replace_text", { documentId, revisionId: inserted.writeControl.requiredRevisionId, tabId: "tab-1", find: "Agenda", replacement: "" });
  assert.equal(replaced.replies[0].replaceAllText.occurrencesChanged, 1);
});

test("Docs reads all tabs and retains revision and tab identifiers for later edits", async () => {
  const { call } = await fixture(import.meta.url, async ({ slot, url, method }) => {
    assert.equal(slot, "google");
    assert.equal(method, "GET");
    assert.equal(url.pathname, "/v1/documents/doc%2F1");
    assert.equal(url.searchParams.get("includeTabsContent"), "true");
    return Response.json({ revisionId: "rev-2", tabs: [{ tabProperties: { tabId: "tab-2", title: "Agenda" } }] });
  });
  const result = await call("get_document", { documentId: "doc/1", includeTabs: true });
  assert.equal(result.revisionId, "rev-2");
  assert.equal(result.tabs[0].tabProperties.tabId, "tab-2");
});
