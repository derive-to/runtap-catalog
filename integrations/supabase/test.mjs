import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../../testing/fixture.mjs";

const projectRef = "abcdefghijklmnopqrst";

test("pages through projects and returns only operational metadata", async () => {
  const { call, requests } = await fixture(import.meta.url, () => Response.json({
    projects: [{ ref: projectRef, name: "Staging", status: "ACTIVE_HEALTHY", database: { credential: "hidden" } }],
    pagination: { offset: 2, count: 8, limit: 1 },
  }));
  const result = await call("list_projects", { slug: "demo", offset: 2, limit: 1 });
  assert.equal(result.items[0].ref, projectRef);
  assert.equal(result.nextOffset, 3);
  assert.doesNotMatch(JSON.stringify(result), /hidden/);
  assert.equal(requests[0].url.pathname, "/v1/organizations/demo/projects");
  assert.equal(requests[0].url.searchParams.get("limit"), "1");
  await assert.rejects(call("list_projects", { slug: "demo", limit: 101 }), /<= 100/);
});

test("checks selected services through the documented management endpoint", async () => {
  const { call, requests } = await fixture(import.meta.url, () => Response.json([{ name: "db", status: "ACTIVE_HEALTHY", healthy: true }]));
  assert.deepEqual(await call("get_project_health", { projectRef, services: ["db", "rest"] }), {
    services: [{ name: "db", status: "ACTIVE_HEALTHY", healthy: true }],
  });
  assert.equal(requests[0].url.pathname, `/v1/projects/${projectRef}/health`);
  assert.equal(requests[0].url.searchParams.get("services"), "db,rest");
});

test("branch creation requires approval and omits unrelated provider data", async () => {
  const { app, call, requests } = await fixture(import.meta.url, () => Response.json({ id: "branch", name: "preview", status: "CREATING_PROJECT", unneeded: "value" }, { status: 201 }));
  const result = await call("create_branch", { projectRef, branchName: "preview", gitBranch: "feature/preview" });
  assert.equal(result.id, "branch");
  assert.equal(result.status, "CREATING_PROJECT");
  assert.equal(Object.hasOwn(result, "unneeded"), false);
  assert.equal(app.tools.create_branch.approval, true);
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].url.href, `https://api.supabase.com/v1/projects/${projectRef}/branches`);
  assert.deepEqual(JSON.parse(requests[0].body), { branch_name: "preview", git_branch: "feature/preview" });
});

test("project paging stops at the schema limit", async () => {
  const { call } = await fixture(import.meta.url, () =>
    Response.json({projects:[{ref:projectRef}],pagination:{offset:100000,count:100002}}));
  assert.equal((await call("list_projects",{slug:"team",offset:100000,limit:1})).nextOffset,null);
});

test("discovers projects and inspects branch and deployment metadata without exposing secrets", async () => {
  const base = `/v1/projects/${projectRef}`;
  const branch = { id: "b-1", name: "preview/a", project_ref: "branch-reference", status: "ACTIVE_HEALTHY" };
  const responses = {
    "/v1/organizations": [{ id: "org-1", slug: "demo", name: "Demo", secret: "hidden" }],
    [base]: { ref: projectRef, region: "us-east-1", status: "ACTIVE_HEALTHY", database: { password: "hidden" } },
    [base + "/branches"]: [branch],
    [base + "/branches/preview%2Fa"]: branch,
    [base + "/functions"]: [{ slug: "notifier", status: "ACTIVE", secrets: ["hidden"] }],
  };
  const { call } = await fixture(import.meta.url, ({ url, method }) => {
    assert.equal(method, "GET");
    assert.ok(Object.hasOwn(responses, url.pathname), url.pathname);
    return Response.json(responses[url.pathname]);
  });
  const organizations = await call("list_organizations");
  const project = await call("get_project", { projectRef });
  const branches = await call("list_branches", { projectRef });
  const selected = await call("get_branch", { projectRef, branchName: branches.items[0].name });
  const functions = await call("list_edge_functions", { projectRef });
  assert.deepEqual(organizations.items, [{ id: "org-1", slug: "demo", name: "Demo" }]);
  assert.equal(project.region, "us-east-1");
  assert.equal(selected.ref, "branch-reference");
  assert.equal(functions.items[0].slug, "notifier");
  assert.doesNotMatch(JSON.stringify({ project, functions }), /hidden/);
});
