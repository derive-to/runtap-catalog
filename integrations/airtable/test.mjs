import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../../testing/fixture.mjs";

test("filters records with encoded target and formula, then returns the next offset", async () => {
  const { call, requests } = await fixture(import.meta.url, () =>
    Response.json({ records: [{ id: "rec1" }], offset: "itr1/rec1" }));
  const input = { baseId: "app1", tableId: "Work Items", filter: '{State} = "Open"', limit: 25 };
  assert.deepEqual(await call("list_records", input), { items: [{ id: "rec1" }], nextCursor: "itr1/rec1" });
  assert.equal(requests[0].url.pathname, "/v0/app1/Work%20Items");
  assert.equal(requests[0].url.searchParams.get("filterByFormula"), input.filter);
  await assert.rejects(call("list_records", { ...input, limit: 101 }), /<= 100/);
  assert.equal(requests.length, 1);
});

test("sends an approved partial record update and preserves structured cell values", async () => {
  const { app, call, requests } = await fixture(import.meta.url, () => Response.json({ id: "rec1" }));
  const fields = { Done: true, Owners: ["rec2"], Attachment: [{ url: "https://assets.example/screenshot.png" }] };
  assert.deepEqual(await call("update_record", { baseId: "app1", tableId: "tbl1", recordId: "rec1", fields }), { id: "rec1" });
  assert.equal(app.tools.update_record.approval, true);
  assert.equal(requests[0].method, "PATCH");
  assert.equal(requests[0].url.href, "https://api.airtable.com/v0/app1/tbl1/rec1");
  assert.deepEqual(JSON.parse(requests[0].body), { fields });
  await assert.rejects(call("create_records", { baseId: "app1", tableId: "tbl1", records: Array(11).fill({ fields }) }), /more than 10 items/);
});

test("uses distinct single and batch Airtable creation envelopes", async () => {
  const { app, call, requests } = await fixture(import.meta.url, ({ body }) => {
    const data = JSON.parse(body);
    return Response.json(data.records
      ? { records: data.records.map(({ fields }, index) => ({ id: "batch" + index, fields })) }
      : { id: "single", fields: data.fields });
  });
  const table = { baseId: "app1", tableId: "Work Items" };
  const fields = { Title: "Queued", Tags: ["Review"] };
  assert.deepEqual(await call("create_record", { ...table, fields }), { id: "single", fields });
  const records = [{ fields }, { fields: { Title: "Running" } }];
  assert.deepEqual(await call("create_records", { ...table, records }), [
    { id: "batch0", fields }, { id: "batch1", fields: { Title: "Running" } },
  ]);
  assert.deepEqual(requests.map(({ method, url }) => [method, url.href]),
    Array(2).fill(["POST", "https://api.airtable.com/v0/app1/Work%20Items"]));
  assert.deepEqual(requests.map(({ body }) => JSON.parse(body)), [{ fields }, { records }]);
  assert.equal(app.tools.create_record.approval, true);
  assert.equal(app.tools.create_records.approval, true);
});

test("discovers a base, its field schema and one record from a named table", async () => {
  const responses = {
    "/v0/meta/bases": { bases: [{ id: "app1" }], offset: "next" },
    "/v0/meta/bases/app1/tables": { tables: [{ name: "Work Items", fields: [{ id: "fld1", type: "singleLineText" }] }] },
    "/v0/app1/Work%20Items/rec10": { id: "rec10", fields: { fld1: "Example" } },
  };
  const { call, requests } = await fixture(import.meta.url, ({ url }) => {
    assert.ok(Object.hasOwn(responses, url.pathname));
    return Response.json(responses[url.pathname]);
  });
  const { items, nextCursor } = await call("list_bases", { cursor: "previous=" });
  assert.equal(nextCursor, "next");
  assert.equal(requests[0].url.search, "?offset=previous%3D");
  const baseId = items[0].id;
  const [table] = await call("list_tables", { baseId });
  const record = await call("get_record", { baseId, tableId: table.name, recordId: "rec10" });
  assert.equal(record.fields[table.fields[0].id], "Example");
});
