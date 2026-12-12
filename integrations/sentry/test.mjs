import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../../testing/fixture.mjs";

test("uses the Sentry cursor only when the next link reports results", async () => {
  const issue = { id: "42", title: "Queue drained early", permalink: "https://sentry.io/org/errors/42" };
  const { call, requests } = await fixture(import.meta.url, ({ url }) => {
    const hasNext = url.searchParams.get("cursor") === "0:0:0";
    return Response.json([issue], { headers: {
      link: '<https://sentry.io/issues/?cursor=0:0:1>; rel="previous"; results="false"; cursor="0:0:1", ' +
        `<https://sentry.io/issues/?cursor=172:1:0>; rel="next"; results="${hasNext}"; cursor="172:1:0"`,
    } });
  });
  const input = { organization: "acme", query: "is:unresolved level:error", cursor: "0:0:0" };
  assert.deepEqual(await call("list_issues", input), { items: [issue], nextCursor: "172:1:0" });
  assert.equal(requests[0].url.pathname, "/api/0/organizations/acme/issues/");
  assert.equal(requests[0].url.searchParams.get("query"), input.query);
  assert.deepEqual(await call("list_issues", { ...input, cursor: "172:1:0" }), { items: [issue], nextCursor: null });
  await assert.rejects(call("list_issues", { ...input, limit: 101 }), /<= 100/);
  assert.equal(requests.length, 2);
});

test("reads a recommended event and updates issue state by numeric issue ID", async () => {
  const { app, call, requests } = await fixture(import.meta.url, ({ method }) => Response.json(method === "PUT" ? { status: "resolved" } : { eventID: "abcdef", entries: [] }));
  const issue = { organization: "acme", issueId: "42" };
  assert.equal((await call("get_issue_event", { ...issue, eventId: "recommended" })).eventID, "abcdef");
  assert.equal(requests[0].url.pathname, "/api/0/organizations/acme/issues/42/events/recommended/");
  assert.equal((await call("update_issue", { ...issue, status: "resolved" })).status, "resolved");
  assert.equal(app.tools.update_issue.approval, true);
  assert.equal(requests[1].method, "PUT");
  assert.equal(requests[1].url.href, "https://sentry.io/api/0/organizations/acme/issues/42/");
  assert.deepEqual(JSON.parse(requests[1].body), { status: "resolved" });
});

test("follows the organization path to recent projects, occurrences and releases", async () => {
  const organization = "acme";
  const issueId = "42";
  const root = "/api/0/organizations/acme";
  const { call, requests } = await fixture(import.meta.url, ({ url }) => {
    const responses = {
      "/api/0/organizations/": [{ slug: organization }],
      [root + "/projects/"]: [{ slug: "web" }],
      [root + "/issues/42/"]: { id: issueId, project: { slug: "web" } },
      [root + "/issues/42/events/"]: [{ eventID: "event1" }],
      [root + "/releases/"]: [{ version: "v1.4" }],
    };
    assert.ok(Object.hasOwn(responses, url.pathname), url.pathname);
    return Response.json(responses[url.pathname]);
  });
  assert.equal((await call("list_organizations")).items[0].slug, organization);
  assert.equal((await call("list_projects", { organization })).items[0].slug, "web");
  assert.equal((await call("get_issue", { organization, issueId })).project.slug, "web");
  assert.deepEqual(await call("list_issue_events", { organization, issueId, statsPeriod: "12h" }),
    { items: [{ eventID: "event1" }], nextCursor: null });
  assert.equal(requests[3].url.href, "https://sentry.io/api/0/organizations/acme/issues/42/events/?statsPeriod=12h&per_page=20");
  assert.equal((await call("list_releases", { organization })).items[0].version, "v1.4");
});
