import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../../testing/fixture.mjs";

test("discovers exposed relations while excluding PostgREST RPC endpoints", async () => {
  const { call, requests } = await fixture(import.meta.url, () =>
    Response.json({ paths: { "/": { get: {} }, "/notes": { get: {}, post: {} }, "/reports": { get: {} }, "/rpc/hidden": { post: {} } } }));
  assert.deepEqual(await call("list_relations"), { items: [
    { name: "notes", readable: true, insertable: true }, { name: "reports", readable: true, insertable: false },
  ] });
  assert.equal(requests[0].url.origin, "https://tenant.invalid");
  assert.equal(requests[0].headers.accept, "application/openapi+json");
});

test("bounds queries and preserves page offsets under PostgREST server limits", async () => {
  const { call, requests } = await fixture(import.meta.url, () =>
    Response.json([{ id: 4 }], { headers: { "content-range": "3-3/4" } }));
  const input = {
    relation: "public_report", columns: ["id"], orderBy: "id", descending: true,
    filter: { column: "ready", operator: "eq", value: false }, limit: 3, offset: 3,
  };
  assert.deepEqual(await call("list_rows", input), { items: [{ id: 4 }], nextOffset: null });
  assert.equal(requests[0].url.pathname, "/public_report");
  assert.equal(requests[0].url.searchParams.get("select"), "id");
  assert.equal(requests[0].url.searchParams.get("order"), "id.desc");
  assert.equal(requests[0].url.searchParams.get("ready"), "eq.false");
  await assert.rejects(call("list_rows", { ...input, limit: 101 }), /<= 100/);
  await assert.rejects(call("list_rows", { ...input, columns: ["id,private_column"] }), /pattern/);
  await assert.rejects(call("list_rows", { ...input, filter: { ...input.filter, column: "order" } }), /reserved/);
  assert.equal(requests.length, 1);
});

test("requires approval to insert one row and selects explicit output columns", async () => {
  const { app, call, requests } = await fixture(import.meta.url, () =>
    Response.json([{ id: 3, title: "Queued" }], { status: 201 }));
  assert.deepEqual(await call("insert_row", { relation: "job", columns: ["id", "title"], values: { title: "Queued", detail: { healthy: true } } }), { id: 3, title: "Queued" });
  assert.equal(app.tools.insert_row.approval, true);
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].headers.prefer, "return=representation");
  assert.equal(requests[0].url.searchParams.get("select"), "id,title");
  assert.deepEqual(JSON.parse(requests[0].body), { title: "Queued", detail: { healthy: true } });
});

test("the last reachable PostgreSQL page never returns an unusable offset", async () => {
  const { call, requests } = await fixture(import.meta.url, () =>
    Response.json([{ id: 1 }], { headers: { "content-range": "1000000-1000000/1000100" } }));
  const result = await call("list_rows", {relation:"notes", columns:["id"], orderBy:"id", offset:1000000, limit:1});
  assert.equal(result.nextOffset,null);
  assert.equal(result.truncated,true);
  assert.equal(requests[0].headers.prefer,"count=exact");
});

test("returns null for an absent primary key and rejects ambiguous matches", async () => {
  const { call, requests } = await fixture(import.meta.url, ({ url }) => {
    assert.equal(url.pathname, "/records");
    if (url.searchParams.get("id") === "eq.0") return Response.json([]);
    return Response.json([{ id: 1 }, { id: 2 }]);
  });
  assert.equal(await call("get_row", { relation: "records", columns: ["id"], key: "id", value: 0 }), null);
  await assert.rejects(call("get_row", { relation: "records", columns: ["id"], key: "note", value: "A, B" }),
    /Multiple rows matched/);
  assert.equal(requests[1].url.href, "https://tenant.invalid/records?select=id&limit=2&note=eq.A%2C+B");
});

test("a server-capped page with an unknown total keeps a usable continuation", async () => {
  const {call} = await fixture(import.meta.url,()=>Response.json([{id:1}],{headers:{"content-range":"0-0/*"}}));
  const result = await call("list_rows",{relation:"notes",columns:["id"],orderBy:"id",limit:3});
  assert.equal(result.nextOffset,1);
});
