import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../testing/fixture.mjs";

test("Hetzner creates an approved snapshot and checks the returned action", async () => {
  const { call, app } = await fixture(import.meta.url, async ({ method, url, body }) => {
    if (method === "POST") {
      assert.equal(url.pathname, "/v1/servers/42/actions/create_image");
      assert.deepEqual(JSON.parse(body), { type: "snapshot", description: "Before update" });
      return Response.json({ action: { id: 501, status: "running" }, image: { id: 71 } }, { status: 201 });
    }
    assert.equal(url.pathname, "/v1/servers/actions/501");
    return Response.json({ action: { id: 501, status: "success" } });
  });
  assert.equal(app.tools.create_snapshot.approval, true);
  const started = await call("create_snapshot", { serverId: 42, description: "Before update" });
  assert.equal(started.image.id, 71);
  assert.equal((await call("get_server_action", { actionId: started.action.id })).action.status, "success");
});

test("Hetzner powers down gracefully and rejects unsupported server actions locally", async () => {
  const { call, app, requests } = await fixture(import.meta.url, async ({ url, method, body }) => {
    assert.equal(url.pathname, "/v1/servers/42/actions/shutdown");
    assert.equal(method, "POST");
    assert.equal(body, undefined);
    return Response.json({ action: { id: 8, command: "shutdown", status: "running" } }, { status: 201 });
  });
  assert.equal(app.tools.change_server_power.approval, true);
  await assert.rejects(call("change_server_power", { serverId: 42, action: "reset" }), /allowed values/);
  assert.equal(requests.length, 0);
  const result = await call("change_server_power", { serverId: 42, action: "shutdown" });
  assert.deepEqual(result.action, { id: 8, command: "shutdown", status: "running" });
});

test("inspects a server and its storage, load balancer targets, and available snapshots", async () => {
  const responses = {
    "/v1/servers": { servers: [{ id: 7 }], meta: { pagination: { next_page: 2 } } },
    "/v1/servers/7": { server: { id: 7, status: "running" } },
    "/v1/volumes": { volumes: [{ id: 8, server: 7 }] },
    "/v1/load_balancers": { load_balancers: [{ id: 9, targets: [{ server: { id: 7 } }] }] },
    "/v1/images": { images: [{ id: 10, type: "snapshot" }] },
  };
  const { call, requests } = await fixture(import.meta.url, ({ url, method }) => {
    assert.equal(method, "GET");
    assert.ok(Object.hasOwn(responses, url.pathname), url.pathname);
    return Response.json(responses[url.pathname]);
  });
  const found = await call("list_servers", { selector: "env=preview", perPage: 5 });
  const serverId = found.servers[0].id;
  assert.equal(found.meta.pagination.next_page, 2);
  assert.equal((await call("get_server", { serverId })).server.status, "running");
  assert.equal((await call("list_volumes", { page: 2 })).volumes[0].server, serverId);
  assert.equal((await call("list_load_balancers")).load_balancers[0].targets[0].server.id, serverId);
  assert.equal((await call("list_snapshots")).images[0].type, "snapshot");
  assert.equal(requests[0].url.search, "?per_page=5&label_selector=env%3Dpreview");
  assert.equal(requests[2].url.search, "?page=2&per_page=25");
  assert.equal(requests[4].url.search, "?per_page=25&type=snapshot");
});
