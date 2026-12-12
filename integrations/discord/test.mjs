import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../../testing/fixture.mjs";

test("reads Discord messages in reverse chronology with snowflake cursors", async () => {
  const { call, requests } = await fixture(import.meta.url, () =>
    Response.json([{ id: "100000000000000001" }, { id: "100000000000000000" }]));
  const result = await call("list_messages", { channelId: "200000000000000000", before: "100000000000000003", limit: 2 });
  assert.equal(result.nextBefore, "100000000000000000");
  assert.equal(requests[0].url.pathname, "/api/v10/channels/200000000000000000/messages");
  assert.equal(requests[0].url.searchParams.get("before"), "100000000000000003");
  await assert.rejects(call("list_messages", { channelId: "200000000000000000", limit: 101 }), /<= 100/);
});

test("publishes an approved bot reply without parsing mentions", async () => {
  const { app, call, requests } = await fixture(import.meta.url, () => Response.json({ id: "100000000000000001" }));
  await call("post_message", { channelId: "200000000000000000", text: "@everyone Follow-up", replyTo: "100000000000000000" });
  assert.equal(app.accounts.discord.authorization, "Bot");
  assert.equal(app.tools.post_message.approval, true);
  assert.deepEqual(JSON.parse(requests[0].body), {
    content: "@everyone Follow-up",
    allowed_mentions: { parse: [], replied_user: false },
    message_reference: { message_id: "100000000000000000", fail_if_not_exists: true },
  });
});

test("edits a specific bot message with mention suppression intact", async () => {
  const { app, call, requests } = await fixture(import.meta.url, () =>
    Response.json({ id: "100000000000000001", content: "@here review complete" }));
  const input = { channelId: "200000000000000000", messageId: "100000000000000001", text: "@here review complete" };
  assert.equal((await call("edit_message", input)).content, input.text);
  assert.equal(app.tools.edit_message.approval, true);
  assert.equal(requests[0].method, "PATCH");
  assert.equal(requests[0].url.href, "https://discord.com/api/v10/channels/200000000000000000/messages/100000000000000001");
  assert.deepEqual(JSON.parse(requests[0].body), {
    content: input.text, allowed_mentions: { parse: [], replied_user: false },
  });
});

test("discovers a server, its channels, and an individual message by string snowflakes", async () => {
  const id = "120000000000000000";
  const channelId = "120000000000000001";
  const messageId = "120000000000000002";
  const responses = {
    "/api/v10/users/@me/guilds": [{ id }],
    [`/api/v10/guilds/${id}/channels`]: [{ id: channelId }],
    [`/api/v10/channels/${channelId}`]: { id: channelId, type: 0 },
    [`/api/v10/channels/${channelId}/messages/${messageId}`]: { id: messageId, content: "Meeting notes" },
  };
  const { call, requests } = await fixture(import.meta.url, ({ url }) => {
    assert.ok(Object.hasOwn(responses, url.pathname), url.pathname);
    return Response.json(responses[url.pathname]);
  });
  const servers = await call("list_servers", { limit: 1 });
  assert.deepEqual(servers, { items: [{ id }], nextAfter: id });
  assert.equal(requests[0].url.search, "?limit=1");
  const [channel] = await call("list_channels", { guildId: servers.items[0].id });
  assert.equal((await call("get_channel", { channelId: channel.id })).type, 0);
  assert.equal((await call("get_message", { channelId: channel.id, messageId })).content, "Meeting notes");
});
