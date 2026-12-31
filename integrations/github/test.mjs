import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { fixture } from "../../testing/fixture.mjs";

test("search encodes qualifiers and returns the next GitHub page", async () => {
  const { call, requests } = await fixture(import.meta.url, () =>
    Response.json({ items: [{ number: 42, title: "Handle timeout" }] }, {
      headers: { link: '<https://api.github.com/search/issues?q=foo&page=3>; rel="next"' },
    }));
  const q = "repo:octo/core is:issue null+timeout";
  const result = await call("search_issues", { q, page: 2, limit: 10 });
  assert.equal(result.nextPage, 3);
  assert.equal(result.data.items[0].number, 42);
  assert.equal(requests[0].url.searchParams.get("q"), q);
  assert.equal(requests[0].url.searchParams.get("per_page"), "10");
  assert.equal(requests[0].headers["x-github-api-version"], "2022-11-28");
  await assert.rejects(call("search_issues", { q, limit: 101 }), /<= 100/);
  assert.equal(requests.length, 1);
});

test("gets a pull request and submits a scoped issue creation request with approval", async () => {
  const { app, call, requests } = await fixture(import.meta.url, ({ method }) =>
    Response.json(method === "GET" ? { number: 14, title: "Refactor observer" } : { number: 15, html_url: "https://github.com/acme/agent/issues/15" }));
  const repo = { owner: "acme", repo: "agent" };
  assert.equal((await call("get_pull_request", { ...repo, number: 14 })).title, "Refactor observer");
  assert.equal(requests[0].url.pathname, "/repos/acme/agent/pulls/14");
  const input = { ...repo, title: "Refactor observer follow-up", body: "Related to #14." };
  assert.equal((await call("create_issue", input)).number, 15);
  assert.equal(app.tools.create_issue.approval, true);
  assert.equal(requests[1].method, "POST");
  assert.equal(requests[1].url.pathname, "/repos/acme/agent/issues");
  assert.deepEqual(JSON.parse(requests[1].body), { title: input.title, body: input.body });
  await assert.rejects(call("get_repository", { owner: "..", repo: "other" }), /valid resource identifier/);
  assert.equal(requests.length, 2);
});

test("uses a signed GitHub payload and checks its configured repository", async () => {
  const { app } = await fixture(import.meta.url, () => { throw new Error("Unexpected request"); });
  const hook = app.webhooks.repository;
  const payload = JSON.stringify({ action: "opened", number: 42, repository: { full_name: "Acme/Repo" } });
  const secret = "test-secret";
  const hmac = createHmac("sha256", secret).update(payload).digest("hex");
  const request = new Request("https://runtap.invalid/hook", {
    method: "POST",
    body: payload,
    headers: { "x-hub-signature-256": "sha256=" + hmac, "x-github-delivery": "D1", "x-github-event": "pull_request" },
  });
  const input = { request, secret, config: { owner: "acme", repo: "repo" } };
  assert.equal(await hook.verify({ ...input, request: request.clone() }), true);
  assert.equal(await hook.verify({ ...input, secret: "different", request: request.clone() }), false);
  const emissions = [];
  const ctx = { async emit(...args) { emissions.push(args); } };
  assert.equal((await hook.handle(ctx, { ...input, request: request.clone(), config: { ...input.config, repo: "other" } })).status, 400);
  assert.equal((await hook.handle(ctx, input)).status, 204);
  assert.deepEqual(emissions, [["repository_event", { id: "D1", event: "pull_request", repository: "Acme/Repo", action: "opened", issueNumber: 42 }, { repository: "Acme/Repo", event: "pull_request" }]]);
});

test("uses the unauthenticated broker for a compact public repository lookup", async () => {
  const { app, call } = await fixture(import.meta.url, () => { throw new Error("Unexpected credentialed request"); });
  assert.deepEqual(app.publicOrigins, ["https://api.github.com"]);
  const result = await call("get_public_repository", { owner: "rust-lang", repo: "rust" }, {
    account() { throw new Error("Unexpected credential access"); },
    http: {
      async fetch(url, init) {
        assert.equal(url, "https://api.github.com/repos/rust-lang/rust");
        assert.equal(init.headers.authorization, undefined);
        return Response.json({ full_name: "rust-lang/rust", default_branch: "main", stargazers_count: 100, raw_provider_detail: "unneeded" });
      },
    },
  });
  assert.equal(result.fullName, "rust-lang/rust");
  assert.equal(result.defaultBranch, "main");
  assert.equal(result.stars, 100);
  assert.equal(Object.hasOwn(result, "raw_provider_detail"), false);
});

test("posts the approved Markdown note to a repository-local issue", async () => {
  const body = "Tracked by #12.";
  const { app, call, requests } = await fixture(import.meta.url, () => Response.json({
    id: 501, body, html_url: "https://github.com/acme/agent/issues/4#issuecomment-501",
  }, { status: 201 }));
  const result = await call("comment_on_issue", { owner: "acme", repo: "agent", number: 4, body });
  assert.equal(result.html_url, "https://github.com/acme/agent/issues/4#issuecomment-501");
  assert.equal(app.tools.comment_on_issue.approval, true);
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].url.href, "https://api.github.com/repos/acme/agent/issues/4/comments");
  assert.deepEqual(JSON.parse(requests[0].body), { body });
});

test("browses a repository's issue discussions, pull request files, CI and releases", async () => {
  const root = "/repos/acme/app";
  const responses = {
    "/user/repos": [{ full_name: "acme/app" }],
    [root]: { full_name: "acme/app", default_branch: "main" },
    [root + "/issues/4"]: { number: 4, title: "Timeout" },
    [root + "/issues/4/comments"]: [{ id: 501, body: "Following up" }],
    [root + "/pulls"]: [{ number: 12, state: "open" }],
    [root + "/pulls/12/files"]: [{ filename: "worker.ts", status: "modified" }],
    [root + "/actions/runs"]: { workflow_runs: [{ id: 55, conclusion: "success" }] },
    [root + "/releases"]: [{ tag_name: "v1.4" }],
  };
  const { call, requests } = await fixture(import.meta.url, ({ url, method }) => {
    assert.equal(method, "GET");
    assert.ok(Object.hasOwn(responses, url.pathname), url.pathname);
    return Response.json(responses[url.pathname]);
  });
  const repos = await call("list_repositories");
  const [owner, repo] = repos.data[0].full_name.split("/");
  const repository = { owner, repo };
  const detail = await call("get_repository", repository);
  const issue = await call("get_issue", { ...repository, number: 4 });
  const comments = await call("list_issue_comments", { ...repository, number: issue.number });
  const pulls = await call("list_pull_requests", { ...repository, state: "open" });
  const files = await call("list_pull_request_files", { ...repository, number: pulls.data[0].number });
  const workflow = await call("list_workflow_runs", { ...repository, branch: detail.default_branch });
  const releases = await call("list_releases", repository);
  assert.equal(comments.data[0].body, "Following up");
  assert.equal(files.data[0].filename, "worker.ts");
  assert.equal(workflow.data.workflow_runs[0].conclusion, "success");
  assert.equal(releases.data[0].tag_name, "v1.4");
  assert.equal(requests[0].url.searchParams.get("sort"), "updated");
  assert.equal(requests[4].url.searchParams.get("state"), "open");
  assert.equal(requests[5].url.searchParams.get("per_page"), "15");
  assert.equal(requests[6].url.searchParams.get("branch"), "main");
});

test("traces a pull request commit to its failed Actions job and step", async () => {
  const root = "/repos/acme/app";
  const sha = "0123456789abcdef0123456789abcdef01234567";
  const responses = {
    [root + "/pulls/12"]: { number: 12, head: { sha } },
    [root + "/actions/runs"]: { workflow_runs: [{ id: 55, conclusion: "failure" }] },
    [root + "/actions/runs/55/jobs"]: { jobs: [{
      name: "CI", conclusion: "failure", html_url: "https://github.com/acme/app/actions/runs/55/job/23",
      steps: [{ name: "Check types", conclusion: "success" }, { name: "Run tests", conclusion: "failure" }],
    }] },
  };
  const { app, call, requests } = await fixture(import.meta.url, ({ url, method, slot }) => {
    assert.equal(method, "GET");
    assert.equal(slot, "github");
    assert.ok(Object.hasOwn(responses, url.pathname), url.pathname);
    return Response.json(responses[url.pathname], url.pathname.endsWith("/jobs") ? {
      headers: { link: '<https://api.github.com/repos/acme/app/actions/runs/55/jobs?page=2>; rel="next"' },
    } : undefined);
  });
  const repo = { owner: "acme", repo: "app" };
  const pull = await call("get_pull_request", { ...repo, number: 12 });
  const runs = await call("list_workflow_runs", { ...repo, headSha: pull.head.sha });
  const runId = runs.data.workflow_runs[0].id;
  const { data: { jobs }, nextPage } = await call("list_workflow_jobs", { ...repo, runId, filter: "all", limit: 1 });
  assert.equal(requests[1].url.searchParams.get("head_sha"), sha);
  assert.equal(requests[2].url.searchParams.get("filter"), "all");
  assert.equal(requests[2].url.searchParams.get("per_page"), "1");
  assert.equal(nextPage, 2);
  const [job] = jobs;
  assert.equal(job.conclusion, "failure");
  assert.equal(job.steps.find(step => step.conclusion === "failure").name, "Run tests");
  assert.equal(job.html_url, "https://github.com/acme/app/actions/runs/55/job/23");
  assert.equal(app.tools.list_workflow_jobs.readOnly, true);
  await assert.rejects(call("list_workflow_jobs", { ...repo, runId: 0 }), />= 1/);
  assert.equal(requests.length, 3);
});

test("counts only open issues for public tracking and refuses incomplete search totals", async () => {
  const { call } = await fixture(import.meta.url, () => { throw new Error("Unexpected credentialed request"); });
  const input = { owner: "rust-lang", repo: "rust", includeIssueCount: true };
  const lookup = incomplete => call("get_public_repository", input, {
    account() { throw new Error("Unexpected credential access"); },
    http: {
      async fetch(url, init) {
        assert.equal(init.headers.authorization, undefined);
        if (url === "https://api.github.com/repos/rust-lang/rust") {
          return Response.json({ full_name: "rust-lang/rust", open_issues_count: 21, stargazers_count: 100 });
        }
        const target = new URL(url);
        assert.equal(target.origin + target.pathname, "https://api.github.com/search/issues");
        assert.equal(target.searchParams.get("q"), "repo:rust-lang/rust is:issue is:open");
        assert.equal(target.searchParams.get("per_page"), "1");
        return Response.json({ total_count: 13, incomplete_results: incomplete });
      },
    },
  });
  const result = await lookup(false);
  assert.equal(result.stars, 100);
  assert.equal(result.openIssues, 21);
  assert.equal(result.openIssueCount, 13);
  await assert.rejects(lookup(true), /incomplete/i);
});

test("posts one review with comments on the lines it is about", async () => {
  const { app, call, requests } = await fixture(import.meta.url, ({ method }) =>
    Response.json(method === "GET" ? [{ id: 9, path: "worker.ts", line: 12 }] : { id: 80, state: "COMMENTED" }));
  const pull = { owner: "acme", repo: "app", number: 12 }, sha = "c".repeat(40);
  const review = { ...pull, sha, body: "One question.", event: "COMMENT" };
  const comments = [
    { path: "worker.ts", line: 12, body: "Can this be null?" },
    { path: "worker.ts", line: 9, startLine: 7, side: "LEFT", body: "Why remove this?" },
  ];
  assert.equal((await call("review_pull_request", { ...review, comments })).id, 80);
  assert.equal(app.tools.review_pull_request.approval, true);
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].url.pathname, "/repos/acme/app/pulls/12/reviews");
  assert.deepEqual(JSON.parse(requests[0].body), {
    commit_id: sha, body: "One question.", event: "COMMENT", comments: [
      { path: "worker.ts", line: 12, side: "RIGHT", body: "Can this be null?" },
      { path: "worker.ts", line: 9, side: "LEFT", body: "Why remove this?", start_line: 7, start_side: "LEFT" },
    ],
  });
  await assert.rejects(call("review_pull_request", { ...review, sha: "main" }), /pattern/);
  assert.equal((await call("list_review_comments", pull)).data[0].line, 12);
  assert.equal(requests[1].url.pathname, "/repos/acme/app/pulls/12/comments");
});

test("opens a pull request and merges it at the commit that was read", async () => {
  const { app, call, requests } = await fixture(import.meta.url, ({ method }) =>
    Response.json(method === "POST" ? { number: 31, html_url: "https://github.com/acme/app/pull/31" } : { merged: true, sha: "d".repeat(40) }));
  const repo = { owner: "acme", repo: "app" }, sha = "c".repeat(40);
  const opened = await call("open_pull_request", { ...repo, head: "data/week-18", base: "main", title: "Week 18", body: "Elo after week 18." });
  assert.equal(opened.number, 31);
  assert.equal(app.tools.open_pull_request.approval, true);
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].url.pathname, "/repos/acme/app/pulls");
  assert.deepEqual(JSON.parse(requests[0].body), { head: "data/week-18", base: "main", title: "Week 18", body: "Elo after week 18." });
  await assert.rejects(call("open_pull_request", { ...repo, head: "data/week-18", title: "Week 18" }), /base/);
  await assert.rejects(call("open_pull_request", { ...repo, head: "someone:data/week-18", base: "main", title: "Week 18" }), /pattern/);
  assert.equal((await call("merge_pull_request", { ...repo, number: 31, sha, method: "squash" })).merged, true);
  assert.equal(app.tools.merge_pull_request.approval, true);
  assert.equal(requests[1].method, "PUT");
  assert.equal(requests[1].url.pathname, "/repos/acme/app/pulls/31/merge");
  assert.deepEqual(JSON.parse(requests[1].body), { sha, merge_method: "squash" });
  await assert.rejects(call("merge_pull_request", { ...repo, number: 31, sha: "main" }), /pattern/);
  assert.equal(requests.length, 2);
});
