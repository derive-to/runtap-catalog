import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../testing/fixture.mjs";

test("Vercel deploys a preview from a known deployment without assigning production aliases", async () => {
  const { call, app } = await fixture(import.meta.url, async ({ method, url, body }) => {
    assert.equal(method, "POST");
    assert.equal(url.pathname, "/v13/deployments");
    assert.equal(url.searchParams.get("teamId"), "team_1");
    assert.deepEqual(JSON.parse(body), { name: "my-project", deploymentId: "dpl_1" });
    return Response.json({ id: "dpl_2", readyState: "QUEUED" });
  });
  assert.equal(app.tools.redeploy.approval, true);
  assert.equal((await call("redeploy", {
    teamId: "team_1", projectName: "my-project", deploymentId: "dpl_1", target: "preview",
  })).readyState, "QUEUED");
});

test("Vercel verifies the raw signed body and publishes a scoped deployment event", async () => {
  const { createHmac } = await import("node:crypto");
  const { app } = await fixture(import.meta.url, async () => {
    throw new Error("Webhook verification must not call Vercel");
  });
  const hook = app.webhooks.deployment_updates;
  const secret = "fixture-secret";
  const body = JSON.stringify({
    id: "evt-1", type: "deployment.error", payload: {
      project: { id: "prj_1" }, deployment: { id: "dpl_1", url: "preview.example.com" },
    },
  });
  const signature = createHmac("sha1", secret).update(body).digest("hex");
  const makeRequest = (body) => new Request("https://runtap.example/hooks/vercel", {
    method: "POST", headers: { "x-vercel-signature": signature }, body,
  });
  assert.equal(await hook.verify({ request: makeRequest(body), secret }), true);
  assert.equal(await hook.verify({ request: makeRequest(body + " "), secret }), false);
  const emitted = [];
  const response = await hook.handle({ emit: async (...args) => emitted.push(args) }, { request: makeRequest(body) });
  assert.equal(response.status, 204);
  assert.deepEqual(emitted, [[
    "deployment_changed",
    { eventId: "evt-1", type: "deployment.error", deploymentId: "dpl_1", projectId: "prj_1", url: "preview.example.com" },
    { type: "deployment.error", projectId: "prj_1" },
  ]]);
});

test("Vercel cancels a team deployment and exposes an already-finished rejection", async () => {
  const { call, app } = await fixture(import.meta.url, async ({ url, method, body }) => {
    assert.equal(method, "PATCH");
    assert.equal(body, undefined);
    assert.equal(url.searchParams.get("teamId"), "team_1");
    if (url.pathname === "/v12/deployments/dpl_queued/cancel") {
      return Response.json({ id: "dpl_queued", readyState: "CANCELED" });
    }
    assert.equal(url.pathname, "/v12/deployments/dpl_finished/cancel");
    return Response.json({ error: "provider detail" }, { status: 400 });
  });
  assert.equal(app.tools.cancel_deployment.approval, true);
  assert.equal((await call("cancel_deployment", { deploymentId: "dpl_queued", teamId: "team_1" })).readyState, "CANCELED");
  await assert.rejects(call("cancel_deployment", { deploymentId: "dpl_finished", teamId: "team_1" }), /Provider returned HTTP 400/);
});

test("Vercel forwards deployment creation cursors and reads bounded non-streaming logs", async () => {
  const next = 1766000000123;
  const { call } = await fixture(import.meta.url, async ({ url, method }) => {
    assert.equal(method, "GET");
    if (url.pathname === "/v7/deployments") {
      assert.equal(url.searchParams.get("projectId"), "prj_1");
      assert.equal(url.searchParams.get("until"), String(next));
      assert.equal(url.searchParams.get("state"), "ERROR");
      return Response.json({ deployments: [{ uid: "dpl_failed" }], pagination: { next: null } });
    }
    assert.equal(url.pathname, "/v3/deployments/dpl_failed/events");
    assert.equal(url.searchParams.get("follow"), "0");
    assert.equal(url.searchParams.get("limit"), "2");
    return Response.json([{ type: "stderr", text: "Build failed" }]);
  });
  const result = await call("list_deployments", { projectId: "prj_1", until: next, state: "ERROR" });
  assert.equal(result.pagination.next, null);
  const events = await call("get_build_events", { deploymentId: result.deployments[0].uid, limit: 2 });
  assert.equal(events[0].text, "Build failed");
});

test("finds Vercel projects and checks a specific deployment in the same team", async () => {
  const teamId = "team_12";
  const { call, requests } = await fixture(import.meta.url, ({ url }) => {
    switch (url.pathname) {
      case "/v10/projects":
        return Response.json({ projects: [{ id: "prj_4", name: "web", latestDeployments: [{ id: "dpl_9" }] }], pagination: { next: 1710000000000 } });
      case "/v13/deployments/dpl_9":
        return Response.json({ id: "dpl_9", projectId: "prj_4", readyState: "READY", aliases: ["web.example.com"] });
      default: throw new Error("Unexpected Vercel path " + url.pathname);
    }
  });
  const projects = await call("list_projects", { teamId, until: 1720000000000, limit: 3 });
  assert.equal(projects.pagination.next, 1710000000000);
  const project = projects.projects[0];
  const deployment = await call("get_deployment", { teamId, deploymentId: project.latestDeployments[0].id });
  assert.equal(deployment.projectId, project.id);
  assert.deepEqual(deployment.aliases, ["web.example.com"]);
  assert.deepEqual(requests.map(({ method, url }) => [method, url.href]), [
    ["GET", "https://api.vercel.com/v10/projects?teamId=team_12&until=1720000000000&limit=3"],
    ["GET", "https://api.vercel.com/v13/deployments/dpl_9?teamId=team_12"],
  ]);
});
