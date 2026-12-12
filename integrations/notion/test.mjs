import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../testing/fixture.mjs";

test("Notion creates meeting notes as a row with a typed data source parent", async () => {
  const { call, app } = await fixture(import.meta.url, async ({ url, method, headers, body }) => {
    assert.equal(url.pathname, "/v1/pages");
    assert.equal(method, "POST");
    assert.equal(headers["notion-version"], "2025-09-03");
    const page = JSON.parse(body);
    assert.deepEqual(page.parent, { type: "data_source_id", data_source_id: "notes-source" });
    assert.equal(page.properties.Topic.title[0].text.content, "Planning");
    assert.equal(page.children[0].paragraph.rich_text[0].text.content, "Follow up next week.");
    return Response.json({ id: "page-1", url: "https://www.notion.so/page-1" });
  });
  assert.equal(app.tools.create_page.approval, true);
  assert.equal(app.tools.append_paragraphs.approval, true);
  const result = await call("create_page", {
    parentId: "notes-source", parentType: "data_source", titleProperty: "Topic",
    title: "Planning", paragraphs: ["Follow up next week."],
  });
  assert.equal(result.url, "https://www.notion.so/page-1");
});

test("Notion appends rich-text paragraph blocks and moves a page to trash with approval", async () => {
  const { call, app, requests } = await fixture(import.meta.url, async ({ url, method, headers, body }) => {
    assert.equal(method, "PATCH");
    assert.equal(headers["notion-version"], "2025-09-03");
    if (url.pathname === "/v1/blocks/page-1/children") {
      assert.deepEqual(JSON.parse(body), { children: [
        { object: "block", type: "paragraph", paragraph: { rich_text: [{ type: "text", text: { content: "Next steps" } }] } },
      ] });
      return Response.json({ results: [{ id: "paragraph" }] });
    }
    assert.equal(url.pathname, "/v1/pages/page-1");
    assert.deepEqual(JSON.parse(body), { in_trash: true });
    return Response.json({ id: "page-1", in_trash: true });
  });
  assert.equal(app.tools.append_paragraphs.approval, true);
  assert.equal(app.tools.archive_page.approval, true);
  await assert.rejects(call("create_page", { parentId: "source", parentType: "data_source", title: "No column" }), /supply its titleProperty/);
  assert.equal(requests.length, 0);
  assert.equal((await call("append_paragraphs", { blockId: "page-1", paragraphs: ["Next steps"] })).results[0].id, "paragraph");
  assert.equal((await call("archive_page", { pageId: "page-1" })).in_trash, true);
});

test("Notion preserves a cursor alongside property filtering and edited-time ordering", async () => {
  const { call, app } = await fixture(import.meta.url, async ({ url, method, headers, body }) => {
    assert.equal(method, "POST");
    assert.equal(url.pathname, "/v1/data_sources/tasks/query");
    assert.equal(headers["notion-version"], "2025-09-03");
    assert.deepEqual(JSON.parse(body), {
      start_cursor: "previous", page_size: 10,
      filter: { property: "Title", title: { contains: "Planning" } },
      sorts: [{ timestamp: "last_edited_time", direction: "descending" }],
    });
    return Response.json({ results: [{ id: "page-2" }], has_more: true, next_cursor: "next" });
  });
  assert.equal(app.tools.query_data_source.readOnly, true);
  const result = await call("query_data_source", {
    dataSourceId: "tasks", cursor: "previous", pageSize: 10, titleFilter: { property: "Title", contains: "Planning" }, edited: "descending",
  });
  assert.equal(result.next_cursor, "next");
  assert.equal(result.results[0].id, "page-2");
});

test("Notion searches for a shared page, reads metadata, and continues through its blocks", async () => {
  const { call } = await fixture(import.meta.url, async ({ url, method, headers, body }) => {
    assert.equal(headers["notion-version"], "2025-09-03");
    if (url.pathname === "/v1/search") {
      assert.equal(method, "POST");
      assert.deepEqual(JSON.parse(body), { query: "Planning", filter: { property: "object", value: "page" }, start_cursor: "old", page_size: 10 });
      return Response.json({ results: [{ id: "page/1" }], next_cursor: "next-search" });
    }
    assert.equal(method, "GET");
    if (url.pathname === "/v1/pages/page%2F1") return Response.json({ id: "page/1", url: "https://notion.so/planning" });
    assert.equal(url.pathname, "/v1/blocks/page%2F1/children");
    assert.equal(url.searchParams.get("start_cursor"), "block+/=");
    assert.equal(url.searchParams.get("page_size"), "3");
    return Response.json({ results: [{ id: "child", has_children: true }], next_cursor: "next-block" });
  });
  const search = await call("search", { title: "Planning", type: "page", cursor: "old", pageSize: 10 });
  assert.equal(search.next_cursor, "next-search");
  const page = await call("get_page", { pageId: search.results[0].id });
  assert.equal(page.url, "https://notion.so/planning");
  const blocks = await call("list_blocks", { blockId: page.id, cursor: "block+/=", pageSize: 3 });
  assert.equal(blocks.results[0].has_children, true);
  assert.equal(blocks.next_cursor, "next-block");
});

test("Notion follows a database's data source ID to its properties schema", async () => {
  const { call } = await fixture(import.meta.url, async ({ url, method, headers }) => {
    assert.equal(method, "GET");
    assert.equal(headers["notion-version"], "2025-09-03");
    if (url.pathname === "/v1/databases/database-1") return Response.json({ data_sources: [{ id: "source/1", name: "Issues" }] });
    assert.equal(url.pathname, "/v1/data_sources/source%2F1");
    return Response.json({ properties: { Ticket: { type: "title", id: "title" } } });
  });
  const { data_sources: [source] } = await call("get_database", { databaseId: "database-1" });
  assert.equal((await call("get_data_source", { dataSourceId: source.id })).properties.Ticket.type, "title");
});
