import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../testing/fixture.mjs";

test("PostHog submits a query against the chosen project and returns analytics rows", async () => {
  const sql = "SELECT event, count() FROM events GROUP BY event LIMIT 10";
  const { call } = await fixture(import.meta.url, async ({ url, method, body }) => {
    assert.equal(url.pathname, "/api/projects/42/query/");
    assert.equal(method, "POST");
    assert.deepEqual(JSON.parse(body), { query: { kind: "HogQLQuery", query: sql }, name: "Weekly report" });
    return Response.json({ columns: ["event", "count()"], results: [["activated", 12]] });
  });
  assert.deepEqual((await call("run_query", { projectId: 42, sql, name: "Weekly report" })).results, [["activated", 12]]);
});

test("PostHog disables only the approved flag and leaves targeting conditions unchanged", async () => {
  const filters = { groups: [{ rollout_percentage: 15 }] };
  const { call, app, requests } = await fixture(import.meta.url, async ({ url, method, body }) => {
    assert.equal(url.pathname, "/api/projects/42/feature_flags/73/");
    if (method === "GET") return Response.json({ id: 73, active: true, filters });
    assert.equal(method, "PATCH");
    assert.deepEqual(JSON.parse(body), { active: false });
    return Response.json({ id: 73, active: false, filters });
  });
  assert.equal(app.tools.set_feature_flag_active.approval, true);
  await assert.rejects(call("set_feature_flag_active", { projectId: 42, flagId: 73, active: "false" }), /must be boolean/);
  assert.equal(requests.length, 0);
  const flag = await call("get_feature_flag", { projectId: 42, flagId: 73 });
  const changed = await call("set_feature_flag_active", { projectId: 42, flagId: flag.id, active: false });
  assert.equal(changed.active, false);
  assert.deepEqual(changed.filters, flag.filters);
});

test("discovers a PostHog project and reads its insights, dashboards and feature flags", async () => {
  const responses = {
    "/api/projects/": { results: [{ id: 14 }], next: "https://tenant.invalid/api/projects/?offset=2" },
    "/api/projects/14/insights/": { results: [{ id: 22, name: "Signup" }] },
    "/api/projects/14/dashboards/": { results: [{ id: 33, name: "Activation" }] },
    "/api/projects/14/feature_flags/": { results: [{ id: 44, key: "checkout", active: true }] },
  };
  const { call, requests } = await fixture(import.meta.url, ({ url, method }) => {
    assert.equal(method, "GET");
    assert.ok(Object.hasOwn(responses, url.pathname), url.pathname);
    return Response.json(responses[url.pathname]);
  });
  const projects = await call("list_projects", { limit: 2 });
  const projectId = projects.results[0].id;
  assert.equal(new URL(projects.next).searchParams.get("offset"), "2");
  assert.equal((await call("list_insights", { projectId, search: "Signup" })).results[0].id, 22);
  assert.equal((await call("list_dashboards", { projectId, offset: 4 })).results[0].name, "Activation");
  assert.equal((await call("list_feature_flags", { projectId })).results[0].key, "checkout");
  assert.equal(requests[1].url.search, "?search=Signup&limit=25");
  assert.equal(requests[2].url.search, "?limit=25&offset=4");
});
