import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../testing/fixture.mjs";

test("Salesforce reuses a relative query cursor and rejects a different endpoint", async () => {
  const { call, app, requests } = await fixture(import.meta.url, async ({ method, url }) => {
    assert.equal(method, "GET");
    assert.equal(url.pathname, "/services/data/v65.0/query/01g-cursor-200");
    return Response.json({ done: true, records: [{ Id: "001" }] });
  });
  assert.equal(app.tools.create_record.approval, true);
  const result = await call("continue_query", { nextRecordsUrl: "/services/data/v65.0/query/01g-cursor-200" });
  assert.equal(result.records[0].Id, "001");
  await assert.rejects(call("continue_query", { nextRecordsUrl: "/services/data/v65.0/sobjects/Account" }), /nextRecordsUrl/);
  assert.equal(requests.length, 1);
});

test("Salesforce uses the broker-supported query request and returns its continuation", async () => {
  const soql = "SELECT Id, Name FROM Account LIMIT 250";
  const { call } = await fixture(import.meta.url, async ({ url, method, headers }) => {
    assert.equal(url.pathname, "/services/data/v65.0/query");
    assert.equal(url.searchParams.get("q"), soql);
    assert.equal(method, "GET");
    assert.deepEqual(headers, {});
    return Response.json({ done: false, records: [{ Id: "001" }], nextRecordsUrl: "/services/data/v65.0/query/01g-cursor-200" });
  });
  const result = await call("query_records", { soql });
  assert.equal(result.nextRecordsUrl, "/services/data/v65.0/query/01g-cursor-200");
});

test("Salesforce mutates the selected record, and update-only upsert preserves the external ID", async () => {
  const base = "/services/data/v65.0/sobjects/Account";
  const { call, app, requests } = await fixture(import.meta.url, async ({ method, url, body }) => {
    if (method === "POST") {
      assert.equal(url.pathname, base);
      assert.deepEqual(JSON.parse(body), { Name: "Acme", NumberOfEmployees: 12 });
      return Response.json({ id: "001", success: true }, { status: 201 });
    }
    assert.equal(method, "PATCH");
    if (url.pathname === base + "/001") {
      assert.deepEqual(JSON.parse(body), { Phone: null });
    } else {
      assert.equal(url.pathname, base + "/Reference__c/source%2F123");
      assert.equal(url.searchParams.get("updateOnly"), "true");
      assert.deepEqual(JSON.parse(body), { Name: "Acme revised" });
    }
    return new Response(null, { status: 204 });
  });
  for (const name of ["create_record", "update_record", "upsert_record"]) assert.equal(app.tools[name].approval, true);
  await assert.rejects(call("upsert_record", { objectName: "Account", field: "invalid/field", externalId: "source/123", values: { Name: "Acme revised" } }), /match pattern/);
  assert.equal(requests.length, 0);
  const { id } = await call("create_record", { objectName: "Account", values: { Name: "Acme", NumberOfEmployees: 12 } });
  assert.deepEqual(await call("update_record", { objectName: "Account", recordId: id, values: { Phone: null } }), { id: "001", updated: true });
  assert.deepEqual(await call("upsert_record", {
    objectName: "Account", field: "Reference__c", externalId: "source/123", values: { Name: "Acme revised" }, updateOnly: true,
  }), { updated: true, externalId: "source/123" });
});

test("looks up Salesforce object fields and reads a record with an explicit projection", async () => {
  const { call, requests } = await fixture(import.meta.url, ({ url }) => {
    switch (url.pathname) {
      case "/services/data/v65.0/sobjects": return Response.json({ sobjects: [{ name: "Account" }] });
      case "/services/data/v65.0/sobjects/Account/describe":
        return Response.json({ fields: [{ name: "Name", type: "string" }] });
      case "/services/data/v65.0/sobjects/Account/001": return Response.json({ Name: "Example" });
      default: throw new Error("Unexpected Salesforce path " + url.pathname);
    }
  });
  const { sobjects: [{ name: objectName }] } = await call("list_objects");
  const description = await call("describe_object", { objectName });
  assert.equal(description.fields[0].type, "string");
  const result = await call("get_record", { objectName, recordId: "001", fields: description.fields.map(({ name }) => name) });
  assert.deepEqual(result, { Name: "Example" });
  assert.equal(requests[2].url.href, "https://tenant.invalid/services/data/v65.0/sobjects/Account/001?fields=Name");
  assert.ok(requests.every(({ method }) => method === "GET"));
});
