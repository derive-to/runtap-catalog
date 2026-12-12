import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../../testing/fixture.mjs";

test("uses a site-scoped JQL endpoint and continuation token", async () => {
  const { call, requests } = await fixture(import.meta.url, () =>
    Response.json({ issues: [{ key: "OPS-8" }], nextPageToken: "next==" }));
  const jql = 'project = OPS AND summary ~ "queue"';
  assert.deepEqual(await call("search_issues", { cloudId: "cloud-id", jql, cursor: "previous" }),
    { items: [{ key: "OPS-8" }], nextCursor: "next==" });
  assert.equal(requests[0].url.pathname, "/ex/jira/cloud-id/rest/api/3/search/jql");
  assert.equal(requests[0].url.searchParams.get("jql"), jql);
  assert.equal(requests[0].url.searchParams.get("nextPageToken"), "previous");
  await assert.rejects(call("search_issues", { cloudId: "cloud-id", jql, limit: 101 }), /<= 100/);
  assert.equal(requests.length, 1);
});

test("creates an issue with structured Jira document paragraphs and approval", async () => {
  const { app, call, requests } = await fixture(import.meta.url, () => Response.json({ key: "OPS-9" }, { status: 201 }));
  assert.deepEqual(await call("create_issue", { cloudId: "cloud-id", projectKey: "OPS", issueTypeId: "10001", summary: "Queue delay", description: "First\n\nLast" }), { key: "OPS-9" });
  assert.deepEqual(app.accounts.atlassian.oauth.scopes, ["offline_access", "read:me", "read:jira-work"]);
  assert.deepEqual(app.accounts.publishing.oauth.scopes, [...app.accounts.atlassian.oauth.scopes, "write:jira-work"]);
  assert.equal(requests[0].slot,"publishing");
  assert.equal(app.tools.create_issue.approval, true);
  assert.equal(requests[0].slot, "publishing");
  assert.equal(requests[0].url.href, "https://api.atlassian.com/ex/jira/cloud-id/rest/api/3/issue");
  assert.ok(!app.accounts.atlassian.oauth.scopes.includes("write:jira-work"));
  assert.ok(app.accounts.publishing.oauth.scopes.includes("write:jira-work"));
  assert.equal(app.accounts.atlassian.oauth.authorizationParameters.audience, "api.atlassian.com");
  assert.equal(app.accounts.atlassian.oauth.profileEndpoint, "https://api.atlassian.com/me");
  assert.ok(app.accounts.atlassian.oauth.scopes.includes("read:me"));
  assert.equal(requests[0].method, "POST");
  assert.deepEqual(JSON.parse(requests[0].body).fields.description, {
    type: "doc", version: 1, content: [
      { type: "paragraph", content: [{ type: "text", text: "First" }] },
      { type: "paragraph", content: [] },
      { type: "paragraph", content: [{ type: "text", text: "Last" }] },
    ],
  });
});

test("project paging stops at the schema limit", async () => {
  const { call } = await fixture(import.meta.url, () =>
    Response.json({ values: [{key:"OPS"}], startAt:100000, maxResults:1, isLast:false }));
  assert.equal((await call("list_projects",{cloudId:"site",offset:100000,limit:1})).nextOffset,null);
});

test("uses the read identity for transition discovery and the publishing identity for changes", async () => {
  const { app, call, requests } = await fixture(import.meta.url, ({ method, url }) => {
    if (method === "GET") return Response.json({ transitions: [{ id: "31", name: "Resolve" }] });
    if (url.pathname.endsWith("/transitions")) return new Response(null, { status: 204 });
    return Response.json({ id: "501" }, { status: 201 });
  });
  const issue = { cloudId: "cloud-id", issueId: "OPS-8" };
  const transitions = await call("list_transitions", issue);
  const transitionId = transitions.transitions.find(item => item.name === "Resolve").id;
  assert.deepEqual(await call("transition_issue", { ...issue, transitionId }), {
    issueId: "OPS-8", transitionId: "31",
  });
  assert.deepEqual(await call("comment_on_issue", { ...issue, text: "Reproduced after restart." }), { id: "501" });
  const endpoint = "https://api.atlassian.com/ex/jira/cloud-id/rest/api/3/issue/OPS-8";
  assert.deepEqual(requests.map(({ slot, method, url }) => [slot, method, url.href]), [
    ["atlassian", "GET", endpoint + "/transitions"],
    ["publishing", "POST", endpoint + "/transitions"],
    ["publishing", "POST", endpoint + "/comment"],
  ]);
  assert.deepEqual(JSON.parse(requests[1].body), { transition: { id: "31" } });
  assert.deepEqual(JSON.parse(requests[2].body), {
    body: { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: "Reproduced after restart." }] }] },
  });
  assert.equal(app.tools.transition_issue.approval, true);
  assert.equal(app.tools.comment_on_issue.approval, true);
});

test("discovers an accessible Jira site, the issue fields, and available issue types", async () => {
  const { call, requests } = await fixture(import.meta.url, ({ url, slot }) => {
    assert.equal(slot, "atlassian");
    switch (url.pathname) {
      case "/oauth/token/accessible-resources": return Response.json([{ id: "site" }]);
      case "/ex/jira/site/rest/api/3/issue/OPS-8": return Response.json({ key: "OPS-8", fields: { project: { id: "100" } } });
      case "/ex/jira/site/rest/api/3/issuetype/project": return Response.json([{ id: "10001", name: "Bug" }]);
      default: throw new Error("Unexpected Jira path " + url.pathname);
    }
  });
  const [{ id: cloudId }] = await call("list_sites");
  const issue = await call("get_issue", { cloudId, issueId: "OPS-8" });
  const types = await call("list_issue_types", { cloudId, projectId: issue.fields.project.id });
  assert.deepEqual(types, [{ id: "10001", name: "Bug" }]);
  assert.ok(requests[1].url.searchParams.get("fields").split(",").includes("description"));
  assert.equal(requests[2].url.href, "https://api.atlassian.com/ex/jira/site/rest/api/3/issuetype/project?projectId=100");
});
