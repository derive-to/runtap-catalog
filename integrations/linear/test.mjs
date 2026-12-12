import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../../testing/fixture.mjs";

test("search passes variables separately and returns the next cursor", async () => {
  const issue = { identifier: "ENG-42", title: "Fix queue processing" };
  const { call, requests } = await fixture(import.meta.url, () => Response.json({
    data: { searchIssues: { nodes: [issue], pageInfo: { hasNextPage: true, endCursor: "page2" } } },
  }));
  const input = { term: 'queue "retry"', teamId: "team", cursor: "page1", limit: 10 };
  assert.deepEqual(await call("search_issues", input), { items: [issue], nextCursor: "page2" });
  assert.equal(requests[0].url.href, "https://api.linear.app/graphql");
  assert.equal(requests[0].method, "POST");
  const { query, variables } = JSON.parse(requests[0].body);
  assert.match(query, /searchIssues\(term: \$term/);
  assert.deepEqual(variables, { term: input.term, teamId: input.teamId, first: 10, after: "page1" });
  await assert.rejects(call("search_issues", { ...input, limit: 101 }), /<= 100/);
  assert.equal(requests.length, 1);
});

test("creates a Linear issue and omits provider errors that might contain credentials", async () => {
  const issue = { identifier: "ENG-43", url: "https://linear.app/acme/issue/ENG-43/queue" };
  const { app, call, requests } = await fixture(import.meta.url, () => requests.length <= 1
    ? Response.json({ data: { issueCreate: { success: true, issue } } })
    : Response.json({ errors: [{ message: "Internal token abcdef", extensions: { code: "FORBIDDEN" } }] }));
  const input = { teamId: "team", title: "Queue timeout", description: "See GitHub #1" };
  assert.deepEqual(await call("create_issue", input), issue);
  assert.equal(app.tools.create_issue.approval, true);
  assert.deepEqual(JSON.parse(requests[0].body).variables.input, input);
  await assert.rejects(call("create_issue", input), error => /FORBIDDEN/.test(error.message) && !error.message.includes("abcdef"));
});

test("routes approved update and comment operations through distinct GraphQL variables", async () => {
  const issue = { id: "issue-1", identifier: "ENG-12", state: { id: "done" } };
  const comment = { id: "comment-1", body: "Resolved after deployment." };
  const { app, call, requests } = await fixture(import.meta.url, ({ body }) => {
    const { query } = JSON.parse(body);
    if (query.includes("issueUpdate")) return Response.json({ data: { issueUpdate: { success: true, issue } } });
    return Response.json({ data: { commentCreate: { success: true, comment } } });
  });
  await assert.rejects(call("update_issue", { id: issue.identifier }), /at least one issue field/);
  assert.equal(requests.length, 0);
  assert.deepEqual(await call("update_issue", { id: issue.identifier, stateId: "done", priority: 0 }), issue);
  assert.deepEqual(await call("comment_on_issue", { issueId: issue.id, body: comment.body }), comment);
  assert.deepEqual(requests.map(({ url, method }) => [url.href, method]),
    Array(2).fill(["https://api.linear.app/graphql", "POST"]));
  assert.deepEqual(requests.map(({ body }) => JSON.parse(body).variables), [
    { id: "ENG-12", input: { stateId: "done", priority: 0 } },
    { input: { issueId: "issue-1", body: comment.body } },
  ]);
  assert.equal(app.tools.update_issue.approval, true);
  assert.equal(app.tools.comment_on_issue.approval, true);
});

test("reads team configuration and issue comments with scoped GraphQL variables", async () => {
  const page = (nodes, endCursor) => ({ nodes, pageInfo: { hasNextPage: Boolean(endCursor), endCursor } });
  const { call, requests } = await fixture(import.meta.url, ({ url, body }) => {
    assert.equal(url.href, "https://api.linear.app/graphql");
    const { query } = JSON.parse(body);
    const operation = /^query (\w+)/.exec(query)?.[1];
    const responses = {
      Teams: { teams: page([{ id: "team-1", key: "OPS" }], "more-teams") },
      Projects: { projects: page([{ id: "project-1", name: "Data" }]) },
      States: { workflowStates: page([{ id: "resolved", name: "Resolved" }]) },
      Issue: { issue: { id: "issue-1", description: "An outage" } },
      Comments: { issue: { comments: page([{ id: "c1", body: "Working on it" }], "comment-next") } },
    };
    assert.ok(Object.hasOwn(responses, operation), query);
    return Response.json({ data: responses[operation] });
  });
  const teams = await call("list_teams", { limit: 10, cursor: "previous" });
  assert.equal(teams.nextCursor, "more-teams");
  const states = await call("list_workflow_states", { teamId: teams.items[0].id });
  assert.equal(states.items[0].id, "resolved");
  assert.equal((await call("list_projects")).items[0].name, "Data");
  const issue = await call("get_issue", { id: "OPS-8" });
  assert.equal(issue.description, "An outage");
  assert.deepEqual(await call("list_issue_comments", { id: issue.id }), {
    items: [{ id: "c1", body: "Working on it" }], nextCursor: "comment-next",
  });
  assert.deepEqual(requests.map(({ body }) => JSON.parse(body).variables), [
    { first: 10, after: "previous" }, { first: 30, teamId: "team-1" }, { first: 30 }, { id: "OPS-8" }, { id: "issue-1", first: 20 },
  ]);
});
