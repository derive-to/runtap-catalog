import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../../testing/fixture.mjs";

test("encodes full project paths and uses the next page exposed by GitLab", async () => {
  const { call, requests } = await fixture(import.meta.url, () => Response.json([{ iid: 42 }], {
    headers: { "x-next-page": "3" },
  }));
  const project = "engineering/nested/web-api";
  assert.deepEqual(await call("list_merge_requests", { project, state: "opened", page: 2 }), { items: [{ iid: 42 }], nextPage: 3 });
  assert.equal(requests[0].url.pathname, "/api/v4/projects/engineering%2Fnested%2Fweb-api/merge_requests");
  assert.equal(requests[0].url.searchParams.get("page"), "2");
  assert.equal(requests[0].url.searchParams.get("state"), "opened");
  await assert.rejects(call("list_merge_request_diffs", { project, iid: 42, limit: 21 }), /<= 20/);
  assert.equal(requests.length, 1);
});

test("creates GitLab issues with approval and keeps provider failures actionable", async () => {
  const { app, call, requests } = await fixture(import.meta.url, ({ method }) => method === "POST"
    ? Response.json({ iid: 8, web_url: "https://gitlab.com/group/api/-/issues/8" }, { status: 201 })
    : Response.json({ message: "secret value" }, { status: 403 }));
  const input = { project: "group/api", title: "Dispatch timeout", description: "Notes" };
  assert.equal((await call("create_issue", input)).iid, 8);
  assert.equal(app.tools.create_issue.approval, true);
  assert.equal(requests[0].url.pathname, "/api/v4/projects/group%2Fapi/issues");
  assert.deepEqual(JSON.parse(requests[0].body), { title: input.title, description: input.description });
  await assert.rejects(call("get_issue", { project: input.project, iid: 9 }), error =>
    /403.*permissions/.test(error.message) && !error.message.includes("secret value"));
});

test("posts an issue note using the issue IID and encoded project namespace", async () => {
  const body = "Observed on main.";
  const { app, call, requests } = await fixture(import.meta.url, () => Response.json({ id: 7, body }, { status: 201 }));
  assert.deepEqual(await call("comment_on_issue", { project: "team/sub/api", iid: 18, body }), { id: 7, body });
  assert.equal(app.tools.comment_on_issue.approval, true);
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].url.href, "https://gitlab.com/api/v4/projects/team%2Fsub%2Fapi/issues/18/notes");
  assert.deepEqual(JSON.parse(requests[0].body), { body });
});

test("connects project, issue, merge request and pipeline inspection using their correct ID types", async () => {
  const project = "team/app";
  const root = "/api/v4/projects/team%2Fapp";
  const responses = {
    "/api/v4/projects": [{ id: 123, path_with_namespace: project }],
    [root]: { id: 123, default_branch: "main" },
    [root + "/issues"]: [{ iid: 18 }],
    [root + "/issues/18"]: { iid: 18, labels: ["ops"] },
    [root + "/merge_requests/28"]: { iid: 28, source_branch: "fix/timeout" },
    [root + "/merge_requests/28/diffs"]: [{ new_path: "worker.ts", diff: "@@ -1 +1 @@" }],
    [root + "/pipelines"]: [{ id: 432, status: "failed" }],
    [root + "/pipelines/432/jobs"]: [{ id: 799, name: "test" }],
    [root + "/releases"]: [{ tag_name: "v1.1" }],
  };
  const { call, requests } = await fixture(import.meta.url, ({ url }) => {
    assert.ok(Object.hasOwn(responses, url.pathname), url.pathname);
    return Response.json(responses[url.pathname]);
  });
  const projects = await call("list_projects", { search: "app" });
  assert.equal(projects.items[0].path_with_namespace, project);
  assert.equal((await call("get_project", { project })).default_branch, "main");
  const issues = await call("list_issues", { project, state: "opened", search: "timeout" });
  assert.deepEqual((await call("get_issue", { project, iid: issues.items[0].iid })).labels, ["ops"]);
  const merge = await call("get_merge_request", { project, iid: 28 });
  assert.equal((await call("list_merge_request_diffs", { project, iid: merge.iid })).items[0].new_path, "worker.ts");
  const pipelines = await call("list_pipelines", { project, ref: merge.source_branch });
  assert.equal((await call("list_pipeline_jobs", { project, pipelineId: pipelines.items[0].id })).items[0].name, "test");
  assert.equal((await call("list_releases", { project })).items[0].tag_name, "v1.1");
  assert.equal(requests[0].url.searchParams.get("membership"), "true");
  assert.equal(requests[2].url.searchParams.get("state"), "opened");
  assert.equal(requests[6].url.searchParams.get("ref"), "fix/timeout");
});
