import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { fixture } from "../../testing/fixture.mjs";

test("resolves exact channel names one page at a time without broadening the result", async () => {
  const other = [{ id: "C1", name: "ops-alerts" }, { id: "D2" }];
  const matches = [{ id: "C3", name: "Ops" }, { id: "C4", name_normalized: "ops" }];
  const { call, requests } = await fixture(import.meta.url, () =>
    Response.json(requests.at(-1).url.searchParams.has("cursor")
      ? { ok: true, channels: [...other, ...matches] }
      : { ok: true, channels: other, response_metadata: { next_cursor: " next= " } }));
  const name = " #OpS ";
  const first = await call("list_conversations", { name });
  assert.deepEqual(first, { items: [], nextCursor: "next=" });
  assert.deepEqual(await call("list_conversations", { name, cursor: first.nextCursor }), {
    items: matches, nextCursor: null,
  });
  assert.deepEqual(await call("list_conversations", {}), { items: other, nextCursor: "next=" });
  await assert.rejects(call("list_conversations", { name: " # " }), /channel name/);
  assert.equal(requests.length, 3);
  assert.ok(requests.every(request => !request.url.searchParams.has("name")));
});

test("handles paginated conversation history and provider rate limits", async () => {
  const { call, requests } = await fixture(import.meta.url, () => requests.length <= 1
    ? Response.json({ ok: true, messages: [{ ts: "1.01", text: "Update" }], response_metadata: { next_cursor: " next= " } })
    : Response.json({ ok: false }, { status: 429, headers: { "retry-after": "60" } }));
  assert.deepEqual(await call("list_messages", { channel: "C001", cursor: "start=" }), {
    items: [{ ts: "1.01", text: "Update" }], nextCursor: "next=",
  });
  assert.equal(requests[0].url.pathname, "/api/conversations.history");
  assert.equal(requests[0].url.searchParams.get("cursor"), "start=");
  assert.equal(requests[0].url.searchParams.get("limit"), "15");
  await assert.rejects(call("list_messages", { channel: "C001", limit: 16 }), /<= 15/);
  assert.equal(requests.length, 1);
  await assert.rejects(call("list_messages", { channel: "C001" }), /60 seconds/);
});

test("sends an approved thread reply with link previews disabled", async () => {
  const { app, call, requests } = await fixture(import.meta.url, () =>
    Response.json({ ok: true, channel: "C1", ts: "2.0" }));
  const result = await call("post_message", { channel: "C1", text: "Tracked in ENG-43", threadTs: "1.0" });
  assert.deepEqual(result, { channel: "C1", ts: "2.0" });
  assert.equal(app.tools.post_message.approval, true);
  assert.equal(requests[0].method, "POST");
  assert.deepEqual(JSON.parse(requests[0].body), {
    channel: "C1", text: "Tracked in ENG-43", thread_ts: "1.0", unfurl_links: false, unfurl_media: false,
  });
});

test("recognizes errors from HTTP 200 without surfacing arbitrary provider text", async () => {
  const { call } = await fixture(import.meta.url, () => Response.json({ ok: false, error: "not_in_channel", needed: "secret value" }));
  await assert.rejects(call("post_message", { channel: "C1", text: "Follow-up" }), error =>
    /invite the Slack app/.test(error.message) && !error.message.includes("secret value"));
});

test("verifies the Slack challenge against the raw body and rejects stale signatures", async () => {
  const { app } = await fixture(import.meta.url, () => { throw new Error("Unexpected request"); });
  const hook = app.webhooks.messages;
  const secret = "slack-fixture";
  const body = JSON.stringify({ type: "url_verification", challenge: "C" });
  function signedRequest(timestamp) {
    const signature = createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex");
    return new Request("https://runtap.invalid/hook", {
      method: "POST", body,
      headers: { "x-slack-signature": "v0=" + signature, "x-slack-request-timestamp": String(timestamp) },
    });
  }
  const now = Math.floor(Date.now() / 1000);
  const input = { secret, config: { channel: "C001" }, request: signedRequest(now) };
  assert.equal(await hook.verify({ ...input, request: input.request.clone() }), true);
  assert.equal(await hook.verify({ ...input, request: signedRequest(now - 301) }), false);
  assert.deepEqual(await (await hook.handle({}, input)).json(), { challenge: "C" });
});

test("uses a bot with direct-message scopes to read a direct-message thread", async () => {
  const { app, call, requests } = await fixture(import.meta.url, () =>
    Response.json({ ok: true, messages: [{ ts: "1.01" }] }));
  assert.ok(app.accounts.slack.oauth.scopes.includes("im:read"));
  assert.ok(app.accounts.slack.oauth.scopes.includes("im:history"));
  assert.deepEqual(await call("list_thread_replies", { channel: "D001", ts: "1.01" }),
    { items: [{ ts: "1.01" }], nextCursor: null });
  assert.equal(requests[0].url.pathname, "/api/conversations.replies");
  assert.equal(requests[0].url.searchParams.get("channel"), "D001");
});

test("updates a message and adds a reaction using Slack's distinct timestamp fields", async () => {
  const channel = "C1";
  const ts = "2.0";
  const { app, call, requests } = await fixture(import.meta.url, () => Response.json({ ok: true, channel, ts }));
  assert.deepEqual(await call("update_message", { channel, ts, text: "Follow-up complete" }), { channel, ts });
  assert.deepEqual(await call("add_reaction", { channel, ts, name: "white_check_mark" }), { added: true });
  assert.deepEqual(requests.map(({ url, method, body }) => [url.href, method, JSON.parse(body)]), [
    ["https://slack.com/api/chat.update", "POST", { channel, ts, text: "Follow-up complete" }],
    ["https://slack.com/api/reactions.add", "POST", { channel, timestamp: ts, name: "white_check_mark" }],
  ]);
  assert.deepEqual(requests.map(request => request.slot), ["publishing", "reactions"]);
  assert.deepEqual(app.accounts.publishing.oauth.scopes, ["chat:write"]);
  assert.deepEqual(app.accounts.reactions.oauth.scopes, ["reactions:write"]);
  assert.equal(app.tools.update_message.approval, true);
  assert.equal(app.tools.add_reaction.approval, true);
});

test("resolves Slack conversation metadata, author and permalink from their exact IDs", async () => {
  const channel = "C1";
  const permalink = "https://acme.slack.com/archives/C1/p2000";
  const responses = {
    "/api/conversations.list": { channels: [{ id: channel }], response_metadata: { next_cursor: "more=" } },
    "/api/conversations.info": { channel: { id: channel, name: "ops" } },
    "/api/chat.getPermalink": { permalink },
    "/api/users.info": { user: { id: "U1", name: "owner" } },
  };
  const { call, requests } = await fixture(import.meta.url, ({ url, method }) => {
    assert.equal(method, "GET");
    assert.ok(Object.hasOwn(responses, url.pathname), url.pathname);
    return Response.json({ ok: true, ...responses[url.pathname] });
  });
  const channels = await call("list_conversations", { types: "private_channel", cursor: "previous=" });
  assert.equal(channels.nextCursor, "more=");
  const selected = await call("get_conversation", { channel: channels.items[0].id });
  assert.equal(selected.name, "ops");
  assert.deepEqual(await call("get_message_permalink", { channel: selected.id, ts: "2.0" }), { url: permalink });
  assert.deepEqual(await call("get_user", { user: "U1" }), { id: "U1", name: "owner" });
  assert.equal(requests[0].url.searchParams.get("exclude_archived"), "true");
  assert.equal(requests[0].url.searchParams.get("types"), "private_channel");
  assert.equal(requests[0].url.searchParams.get("cursor"), "previous=");
  assert.equal(requests[1].url.search, "?channel=C1");
  assert.equal(requests[2].url.search, "?channel=C1&message_ts=2.0");
  assert.equal(requests[3].url.search, "?user=U1");
});

test("emits channel messages only for the configured conversation and human sender", async () => {
  const { app } = await fixture(import.meta.url, () => { throw new Error("Unexpected request"); });
  const emitted = [];
  const ctx = { async emit(...args) { emitted.push(args); } };
  const hook = app.webhooks.messages;
  const deliver = event => hook.handle(ctx, {
    config: { channel: "C1" },
    request: new Request("https://runtap.invalid/hook", {
      method: "POST",
      body: JSON.stringify({ type: "event_callback", event_id: "E1", event }),
    }),
  });
  const message = { type: "message", channel: "C1", ts: "2.0", user: "U1" };
  assert.equal((await deliver({ ...message, channel: "C2" })).status, 204);
  assert.equal((await deliver({ ...message, bot_id: "B1" })).status, 204);
  assert.equal(emitted.length, 0);
  assert.equal((await deliver(message)).status, 204);
  assert.deepEqual(emitted, [["channel_message", { id: "E1", ...message }, { channel: "C1" }]]);
});

test("a posting-only connection identifies itself without reading conversations", async () => {
  const { app, context, requests } = await fixture(import.meta.url, () =>
    Response.json({ ok: true, team: "Demo", user: "Updates" }));
  const result = await app.accounts.publishing.health({ account: context.account("publishing") });
  assert.equal(result.displayName, "Demo · Updates");
  assert.deepEqual(requests.map(request => request.url.pathname), ["/api/auth.test"]);
});
