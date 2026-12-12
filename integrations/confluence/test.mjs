import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../../testing/fixture.mjs";

test("searches the selected Confluence site and reuses only the returned cursor", async () => {
  const { call, requests } = await fixture(import.meta.url, () =>
    Response.json({ results: [{ title: "Operations handbook" }], _links: { next: "https://host.invalid/wiki/rest/api/search?cursor=abc%3D" } }));
  const cql = 'type = page AND text ~ "operations"';
  assert.deepEqual(await call("search_content", { cloudId: "cloud", cql }), { items: [{ title: "Operations handbook" }], nextCursor: "abc=" });
  assert.equal(requests[0].url.pathname, "/ex/confluence/cloud/wiki/rest/api/search");
  assert.equal(requests[0].url.searchParams.get("cql"), cql);
  await assert.rejects(call("search_content", { cloudId: "cloud", cql, limit: 101 }), /<= 100/);
});

test("sends the next expected page version and preserves write approval", async () => {
  const { app, call, requests } = await fixture(import.meta.url, () => Response.json({ id: "200", version: { number: 8 } }));
  const input = { cloudId: "cloud", pageId: "200", title: "Runbook", body: "<p>Escalation</p>", version: 7 };
  assert.equal((await call("update_page", input)).version.number, 8);
  assert.deepEqual(app.accounts.atlassian.oauth.scopes, ["offline_access", "read:me", "search:confluence", "read:page:confluence", "read:space:confluence"]);
  assert.deepEqual(app.accounts.publishing.oauth.scopes, [...app.accounts.atlassian.oauth.scopes, "write:page:confluence"]);
  assert.equal(requests[0].slot,"publishing");
  assert.equal(app.tools.update_page.approval, true);
  assert.equal(requests[0].slot, "publishing");
  assert.ok(!app.accounts.atlassian.oauth.scopes.includes("write:page:confluence"));
  assert.ok(app.accounts.publishing.oauth.scopes.includes("write:page:confluence"));
  assert.equal(requests[0].method, "PUT");
  assert.equal(requests[0].url.pathname, "/ex/confluence/cloud/wiki/api/v2/pages/200");
  assert.deepEqual(JSON.parse(requests[0].body), {
    id: "200", title: "Runbook", status: "current", version: { number: 8 }, body: { representation: "storage", value: "<p>Escalation</p>" },
  });
});

test("reads a page from the personal account and creates a child with the publishing account", async () => {
  const { app, call, requests } = await fixture(import.meta.url, ({ method }) =>
    Response.json(method === "GET" ? { id: "200", version: { number: 4 } } : { id: "201", parentId: "200" }));
  const cloudId = "cloud";
  assert.deepEqual(await call("get_page", { cloudId, pageId: "200", format: "atlas_doc_format" }), {
    id: "200", version: { number: 4 },
  });
  const serialized = JSON.stringify({ type: "doc", version: 1, content: [] });
  assert.deepEqual(await call("create_page", { cloudId, spaceId: "99", parentId: "200", format: "atlas_doc_format", title: "Runbook", body: serialized }), {
    id: "201", parentId: "200",
  });
  assert.deepEqual(requests.map(({ slot, method, url }) => [slot, method, url.href]), [
    ["atlassian", "GET", "https://api.atlassian.com/ex/confluence/cloud/wiki/api/v2/pages/200?body-format=atlas_doc_format"],
    ["publishing", "POST", "https://api.atlassian.com/ex/confluence/cloud/wiki/api/v2/pages"],
  ]);
  assert.deepEqual(JSON.parse(requests[1].body), {
    spaceId: "99", title: "Runbook", status: "current", parentId: "200",
    body: { representation: "atlas_doc_format", value: serialized },
  });
  assert.equal(app.tools.create_page.approval, true);
});

test("browses current Confluence pages through site and space discovery", async () => {
  const { call, requests } = await fixture(import.meta.url, ({ url, slot }) => {
    assert.equal(slot, "atlassian");
    switch (url.pathname) {
      case "/oauth/token/accessible-resources": return Response.json([{ id: "site" }]);
      case "/ex/confluence/site/wiki/api/v2/spaces": return Response.json({ results: [{ id: "100", key: "OPS" }] });
      case "/ex/confluence/site/wiki/api/v2/spaces/100/pages":
        return Response.json({ results: [{ id: "p1", title: "Checklist" }], _links: { next: "/wiki/api/v2/spaces/100/pages?cursor=p2" } });
      default: throw new Error("Unexpected Confluence path " + url.pathname);
    }
  });
  const [site] = await call("list_sites");
  const { items: [space] } = await call("list_spaces", { cloudId: site.id, limit: 3 });
  assert.equal(space.key, "OPS");
  assert.deepEqual(await call("list_pages", { cloudId: site.id, spaceId: space.id }),
    { items: [{ id: "p1", title: "Checklist" }], nextCursor: "p2" });
  assert.equal(requests[1].url.search, "?limit=3");
  assert.equal(requests[2].url.search, "?limit=25&status=current");
});
