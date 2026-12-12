import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../testing/fixture.mjs";

test("HubSpot searches CRM by an exact property with a provider cursor", async () => {
  const { call, app } = await fixture(import.meta.url, async ({ method, url, body }) => {
    assert.equal(method, "POST");
    assert.equal(url.pathname, "/crm/objects/2026-03/contacts/search");
    assert.deepEqual(JSON.parse(body), {
      after: "75", limit: 25, properties: ["email"],
      filterGroups: [{ filters: [{ propertyName: "email", operator: "EQ", value: "lee@example.com" }] }],
    });
    return Response.json({ results: [{ id: "501" }], paging: { next: { after: "100" } } });
  });
  assert.equal(app.tools.create_record.approval, true);
  const result = await call("search_records", {
    objectType: "contacts", after: "75", exact: { property: "email", value: "lee@example.com" }, properties: ["email"],
  });
  assert.equal(result.results[0].id, "501");
  assert.equal(result.paging.next.after, "100");
});

test("HubSpot creates a CRM contact and clears one property using the returned record ID", async () => {
  const { call, app, requests } = await fixture(import.meta.url, async ({ method, url, body }) => {
    if (method === "POST") {
      assert.equal(url.pathname, "/crm/objects/2026-03/contacts");
      assert.deepEqual(JSON.parse(body), { properties: { email: "lee@example.com", jobtitle: "Engineer" } });
      return Response.json({ id: "record/one" }, { status: 201 });
    }
    assert.equal(method, "PATCH");
    assert.equal(url.pathname, "/crm/objects/2026-03/contacts/record%2Fone");
    assert.deepEqual(JSON.parse(body), { properties: { jobtitle: "" } });
    return Response.json({ id: "record/one", properties: { email: "lee@example.com", jobtitle: "" } });
  });
  assert.equal(app.tools.create_record.approval, true);
  assert.equal(app.tools.update_record.approval, true);
  await assert.rejects(call("create_record", { objectType: "contacts", values: { jobtitle: false } }), /must be string/);
  assert.equal(requests.length, 0);
  const created = await call("create_record", { objectType: "contacts", values: { email: "lee@example.com", jobtitle: "Engineer" } });
  const result = await call("update_record", { objectType: "contacts", id: created.id, values: { jobtitle: "" } });
  assert.deepEqual(result.properties, { email: "lee@example.com", jobtitle: "" });
});

test("HubSpot returns pipeline stage IDs as well as a deal's requested associations", async () => {
  const { call } = await fixture(import.meta.url, async ({ method, url }) => {
    assert.equal(method, "GET");
    if (url.pathname === "/crm/pipelines/2026-03/deals") {
      return Response.json({ results: [{ id: "pipeline-1", stages: [{ id: "won" }] }] });
    }
    assert.equal(url.pathname, "/crm/objects/2026-03/deals/deal-1");
    assert.equal(url.searchParams.get("associations"), "contacts,companies");
    assert.equal(url.searchParams.get("properties"), "dealstage");
    return Response.json({ id: "deal-1", properties: { dealstage: "won" }, associations: { contacts: { results: [{ id: "contact-1" }] } } });
  });
  const { results } = await call("list_deal_pipelines");
  const deal = await call("get_record", { objectType: "deals", id: "deal-1", associations: ["contacts", "companies"], properties: ["dealstage"] });
  assert.equal(deal.properties.dealstage, results[0].stages[0].id);
  assert.equal(deal.associations.contacts.results[0].id, "contact-1");
});

test("pages HubSpot records with an explicit property projection and excludes archived records", async () => {
  const { call, requests } = await fixture(import.meta.url, ({ url }) => Response.json({
    results: [{ id: "12", properties: { dealname: "Website" } }],
    ...(url.searchParams.has("after") ? {} : { paging: { next: { after: "known-cursor" } } }),
  }));
  const input = { objectType: "deals", properties: ["dealname", "dealstage"], limit: 10 };
  const first = await call("list_records", input);
  const second = await call("list_records", { ...input, after: first.paging.next.after });
  assert.equal(second.results[0].properties.dealname, "Website");
  assert.equal(second.paging, undefined);
  assert.deepEqual(requests.map(({ method, url }) => [method, url.href]), [
    ["GET", "https://api.hubapi.com/crm/objects/2026-03/deals?properties=dealname%2Cdealstage&limit=10&archived=false"],
    ["GET", "https://api.hubapi.com/crm/objects/2026-03/deals?properties=dealname%2Cdealstage&after=known-cursor&limit=10&archived=false"],
  ]);
});
