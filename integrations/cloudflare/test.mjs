import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../testing/fixture.mjs";

test("Cloudflare purges only explicitly provided URLs and surfaces envelope failures", async () => {
  const urls = ["https://example.com/assets/site.css"];
  const { call, app } = await fixture(import.meta.url, async ({ url, method, body }) => {
    assert.equal(url.pathname, "/client/v4/zones/zone-1/purge_cache");
    assert.equal(method, "POST");
    assert.deepEqual(JSON.parse(body), { files: urls });
    return Response.json({ success: false, errors: [{ code: 1003, message: "provider detail" }] });
  });
  assert.equal(app.tools.purge_cache_urls.approval, true);
  await assert.rejects(call("purge_cache_urls", { zoneId: "zone-1", urls }), /codes 1003/);
});

test("Cloudflare creates, edits, and deletes the intended DNS record within one zone", async () => {
  const path = "/client/v4/zones/zone-1/dns_records";
  const { call, app, requests } = await fixture(import.meta.url, async ({ url, method, body }) => {
    if (method === "POST") {
      assert.equal(url.pathname, path);
      assert.deepEqual(JSON.parse(body), { type: "A", name: "app.example.com", content: "192.0.2.1", ttl: 1 });
      return Response.json({ success: true, result: { id: "record-1" } });
    }
    assert.equal(url.pathname, path + "/record-1");
    if (method === "PATCH") {
      assert.deepEqual(JSON.parse(body), { type: "A", proxied: false, content: "192.0.2.2" });
      return Response.json({ success: true, result: { id: "record-1", content: "192.0.2.2" } });
    }
    assert.equal(method, "DELETE");
    assert.equal(body, undefined);
    return Response.json({ success: true, result: { id: "record-1" } });
  });
  for (const name of ["create_dns_record", "update_dns_record", "delete_dns_record"]) assert.equal(app.tools[name].approval, true);
  const record = { zoneId: "zone-1", type: "A", name: "app.example.com", content: "192.0.2.1" };
  await assert.rejects(call("create_dns_record", { ...record, ttl: 2 }), /must match a schema/);
  assert.equal(requests.length, 0);
  const { result } = await call("create_dns_record", { ...record, ttl: 1 });
  const target = { zoneId: record.zoneId, recordId: result.id };
  assert.equal((await call("update_dns_record", { ...target, type: "A", content: "192.0.2.2", proxied: false })).result.content, "192.0.2.2");
  assert.equal((await call("delete_dns_record", target)).result.id, "record-1");
});

test("Cloudflare lists exact DNS names with page metadata and actionable rate-limit errors", async () => {
  const { call } = await fixture(import.meta.url, async ({ method, url }) => {
    assert.equal(method, "GET");
    assert.equal(url.pathname, "/client/v4/zones/zone-1/dns_records");
    assert.equal(url.searchParams.get("name.exact"), "app.example.com");
    assert.equal(url.searchParams.get("type"), "AAAA");
    if (url.searchParams.get("page") === "2") return Response.json({}, { status: 429, headers: { "retry-after": "9" } });
    return Response.json({ success: true, result: [{ id: "a-record" }], result_info: { total_pages: 2 } });
  });
  const input = { zoneId: "zone-1", name: "app.example.com", type: "AAAA" };
  const first = await call("list_dns_records", input);
  assert.equal(first.result_info.total_pages, 2);
  assert.equal(first.result[0].id, "a-record");
  await assert.rejects(call("list_dns_records", { ...input, page: 2 }), /Retry after 9 seconds/);
});

test("discovers a zone, reads production Pages deployments and purges the selected asset", async () => {
  const accountId = "account-1";
  const urls = ["https://example.com/assets/site.css"];
  const { call, app, requests } = await fixture(import.meta.url, ({ url, method, body }) => {
    switch (url.pathname) {
      case "/client/v4/zones": return Response.json({ success: true, result: [{ id: "zone-1" }] });
      case "/client/v4/accounts/account-1/pages/projects/web/deployments":
        return Response.json({ success: true, result: [{ id: "deploy-1" }], result_info: { total_pages: 2 } });
      case "/client/v4/zones/zone-1/purge_cache":
        assert.equal(method, "POST");
        assert.deepEqual(JSON.parse(body), { files: urls });
        return Response.json({ success: true, result: { id: "purge-1" } });
      default: throw new Error("Unexpected Cloudflare path " + url.pathname);
    }
  });
  const { result: [zone] } = await call("list_zones", { accountId, name: "example.com" });
  const deployments = await call("list_pages_deployments", { accountId, projectName: "web", environment: "production" });
  assert.equal(deployments.result[0].id, "deploy-1");
  assert.equal(deployments.result_info.total_pages, 2);
  assert.equal(requests[0].url.search, "?name=example.com&account.id=account-1&per_page=25");
  assert.equal(requests[1].url.search, "?env=production&per_page=25");
  assert.equal((await call("purge_cache_urls", { zoneId: zone.id, urls })).result.id, "purge-1");
  assert.equal(app.tools.purge_cache_urls.approval, true);
});
