import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../testing/fixture.mjs";

test("Gmail creates a UTF-8 draft addressed to the requested mailbox", async () => {
  const { call, app } = await fixture(import.meta.url, async ({ url, method, body }) => {
    assert.equal(url.pathname, "/gmail/v1/users/me/drafts");
    assert.equal(method, "POST");
    const mime = Buffer.from(JSON.parse(body).message.raw, "base64url").toString();
    const [headers, content] = mime.split("\r\n\r\n");
    assert.match(headers, /^To: agenda@example\.com\r\n/);
    const subject = headers.match(/Subject: =\?UTF-8\?B\?([^?]+)\?=/)[1];
    assert.equal(Buffer.from(subject, "base64").toString(), "Reunião 📅");
    assert.equal(Buffer.from(content, "base64").toString(), "Olá\r\nSee you soon.");
    return Response.json({ id: "draft-1", message: { id: "message-1" } });
  });
  assert.equal(app.tools.create_draft.approval, true);
  assert.equal((await call("create_draft", {
    to: ["agenda@example.com"], subject: "Reunião 📅", body: "Olá\nSee you soon.",
  })).id, "draft-1");
});

test("Gmail sends the approved MIME in the same request as the draft ID", async () => {
  const { call, app, requests } = await fixture(import.meta.url, async ({ url, method, body }) => {
    assert.equal(url.pathname, "/gmail/v1/users/me/drafts/send");
    assert.equal(method, "POST");
    const { id, message } = JSON.parse(body);
    assert.equal(id, "mutable-draft");
    const mime = Buffer.from(message.raw, "base64url").toString();
    const [headers, content] = mime.split("\r\n\r\n");
    assert.match(headers, /^To: agenda@example\.com\r\nCc: review@example\.com\r\nBcc: archive@example\.com\r\n/);
    const subject = headers.match(/Subject: =\?UTF-8\?B\?([^?]+)\?=/)[1];
    assert.equal(Buffer.from(subject, "base64").toString(), "Agenda");
    assert.equal(Buffer.from(content, "base64").toString(), "Read page 5.");
    assert.doesNotMatch(headers, /multipart|attachment/i);
    return Response.json({ id: "sent-1" });
  });
  assert.equal(app.tools.send_draft.approval, true);
  await assert.rejects(call("send_draft", { draftId: "mutable-draft" }), /required property/);
  assert.equal(requests.length, 0);
  assert.equal((await call("send_draft", {
    draftId: "mutable-draft", to: ["agenda@example.com"], cc: ["review@example.com"],
    bcc: ["archive@example.com"], subject: "Agenda", body: "Read page 5.",
  })).id, "sent-1");
});

test("Gmail archives a message with the organize grant and preserves other labels", async () => {
  const { call, app, requests } = await fixture(import.meta.url, async ({ slot, url, method, body }) => {
    assert.equal(slot, "google_organize");
    assert.equal(url.pathname, "/gmail/v1/users/me/messages/thread%2Fmessage/modify");
    assert.equal(method, "POST");
    assert.deepEqual(JSON.parse(body), { removeLabelIds: ["INBOX"] });
    return Response.json({ id: "thread/message", labelIds: ["IMPORTANT"] });
  });
  assert.equal(app.tools.modify_labels.approval, true);
  await assert.rejects(call("modify_labels", { messageId: "..", removeLabelIds: ["INBOX"] }), /valid resource identifier/);
  assert.equal(requests.length, 0);
  assert.deepEqual((await call("modify_labels", { messageId: "thread/message", removeLabelIds: ["INBOX"] })).labelIds, ["IMPORTANT"]);
});

test("Gmail resumes mailbox history with an opaque cursor and reports an expired checkpoint", async () => {
  const { call } = await fixture(import.meta.url, async ({ slot, url }) => {
    assert.equal(slot, "google");
    assert.equal(url.pathname, "/gmail/v1/users/me/history");
    assert.equal(url.searchParams.get("pageToken"), "+/next=");
    return url.searchParams.get("startHistoryId") === "1"
      ? Response.json({ error: "internal provider details" }, { status: 404 })
      : Response.json({ historyId: "100", history: [{ id: "99" }] });
  });
  const result = await call("list_history", { startHistoryId: "98", pageToken: "+/next=" });
  assert.equal(result.historyId, "100");
  assert.deepEqual(result.history, [{ id: "99" }]);
  await assert.rejects(call("list_history", { startHistoryId: "1", pageToken: "+/next=" }), { message: /^Provider returned HTTP 404\./ });
});

test("Gmail uses label IDs to find mail and decodes inline text without loading attachments", async () => {
  const { call } = await fixture(import.meta.url, async ({ slot, method, url }) => {
    assert.equal(slot, "google");
    assert.equal(method, "GET");
    switch (url.pathname) {
      case "/gmail/v1/users/me/labels":
        return Response.json({ labels: [{ id: "Label_1", name: "Planning" }] });
      case "/gmail/v1/users/me/messages":
        assert.equal(url.searchParams.get("q"), 'label:"Planning"');
        assert.equal(url.searchParams.get("includeSpamTrash"), "false");
        return Response.json({ messages: [{ id: "msg/1", threadId: "thread-1" }], nextPageToken: "page2" });
      case "/gmail/v1/users/me/messages/msg%2F1":
        assert.equal(url.searchParams.get("format"), "full");
        return Response.json({ id: "msg/1", payload: { mimeType: "multipart/mixed", parts: [
          { mimeType: "text/plain", body: { data: Buffer.from("Olá, team.").toString("base64url") } },
          { mimeType: "text/plain", filename: "notes.txt", body: { data: Buffer.from("Attachment text").toString("base64url") } },
        ] } });
      default:
        assert.equal(url.pathname, "/gmail/v1/users/me/threads/thread-1");
        assert.equal(url.searchParams.get("format"), "metadata");
        return Response.json({ messages: [{ id: "msg/1" }, { id: "msg-2" }] });
    }
  });
  const { labels } = await call("list_labels");
  assert.equal(labels[0].id, "Label_1");
  const results = await call("search_messages", { query: 'label:"' + labels[0].name + '"', includeSpamTrash: false });
  assert.equal(results.nextPageToken, "page2");
  const [{ id, threadId }] = results.messages;
  assert.equal((await call("get_message", { messageId: id })).text, "Olá, team.");
  assert.deepEqual((await call("get_thread", { threadId, format: "metadata" })).messages.map(message => message.id), ["msg/1", "msg-2"]);
});

test("Gmail follows draft pagination and reads the mailbox checkpoint using the read grant", async () => {
  const { call } = await fixture(import.meta.url, async ({ slot, method, url }) => {
    assert.equal(slot, "google");
    assert.equal(method, "GET");
    if (url.pathname === "/gmail/v1/users/me/drafts") {
      assert.equal(url.searchParams.get("pageToken"), "draft+/=");
      assert.equal(url.searchParams.get("maxResults"), "2");
      return Response.json({ drafts: [{ id: "draft/1", message: { id: "mail-1" } }] });
    }
    if (url.pathname === "/gmail/v1/users/me/profile") return Response.json({ emailAddress: "team@example.com", historyId: "987654321" });
    assert.equal(url.pathname, "/gmail/v1/users/me/drafts/draft%2F1");
    return Response.json({ id: "draft/1", message: { id: "mail-1", snippet: "Draft agenda" } });
  });
  const listed = await call("list_drafts", { pageToken: "draft+/=", pageSize: 2 });
  const draft = await call("get_draft", { draftId: listed.drafts[0].id });
  assert.equal(draft.message.snippet, "Draft agenda");
  assert.equal((await call("get_profile", {})).historyId, "987654321");
});
