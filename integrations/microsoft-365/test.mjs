import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../testing/fixture.mjs";

test("Microsoft 365 follows Graph continuation links only for the same collection", async () => {
  const { call, requests } = await fixture(import.meta.url, async ({ url }) => {
    assert.equal(url.pathname, "/v1.0/me/mailFolders/inbox/messages");
    assert.equal(url.searchParams.get("$skiptoken"), "opaque+/=");
    return Response.json({ value: [{ id: "mail-1", subject: "Planning" }] });
  });
  const result = await call("list_messages", {
    nextLink: "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$skiptoken=opaque%2B%2F%3D",
  });
  assert.equal(result.value[0].subject, "Planning");
  await assert.rejects(call("list_messages", {
    nextLink: "https://graph.microsoft.com/v1.0/me/drive/root/children",
  }), /same resource/);
  assert.equal(requests.length, 1);
});

test("Microsoft 365 submits exactly the approved message and reports acceptance", async () => {
  const { call, app, requests } = await fixture(import.meta.url, async ({ url, method, body, slot }) => {
    assert.equal(url.pathname, "/v1.0/me/sendMail");
    assert.equal(slot, "microsoft_send");
    assert.equal(method, "POST");
    assert.deepEqual(JSON.parse(body), { message: {
      subject: "Agenda", body: { contentType: "Text", content: "Read page 5." },
      toRecipients: [{ emailAddress: { address: "team@example.com" } }],
      ccRecipients: [{ emailAddress: { address: "review@example.com" } }],
      bccRecipients: [{ emailAddress: { address: "archive@example.com" } }],
    } });
    return new Response(null, { status: 202 });
  });
  assert.equal(app.tools.send_message.approval, true);
  assert.deepEqual(app.accounts.microsoft_send.oauth.scopes, ["offline_access", "User.Read", "Mail.Send"]);
  assert.equal(app.tools.create_draft.approval, true);
  assert.equal(app.tools.send_draft, undefined);
  await assert.rejects(call("send_message", { messageId: "draft+1" }), /required property/);
  assert.equal(requests.length, 0);
  assert.deepEqual(await call("send_message", {
    to: ["team@example.com"], cc: ["review@example.com"], bcc: ["archive@example.com"], subject: "Agenda", body: "Read page 5.",
  }), { accepted: true });
});

test("Microsoft 365 reads the Graph message body with its content type", async () => {
  const { call } = await fixture(import.meta.url, async ({ url, method, headers }) => {
    assert.equal(url.pathname, "/v1.0/me/messages/mail-1");
    assert.equal(method, "GET");
    assert.deepEqual(headers, {});
    return Response.json({ id: "mail-1", body: { contentType: "html", content: "<p>Agenda</p>" } });
  });
  assert.deepEqual((await call("get_message", { messageId: "mail-1" })).body, {
    contentType: "html", content: "<p>Agenda</p>",
  });
});

test("Microsoft 365 saves a draft and creates an event with distinct approved grants", async () => {
  const start = { dateTime: "2026-12-14T09:00:00", timeZone: "UTC" };
  const end = { dateTime: "2026-12-14T10:00:00", timeZone: "UTC" };
  const { call, app, requests } = await fixture(import.meta.url, async ({ url, method, body, slot }) => {
    assert.equal(method, "POST");
    if (url.pathname === "/v1.0/me/messages") {
      assert.equal(slot, "microsoft_draft");
      assert.deepEqual(JSON.parse(body), {
        toRecipients: [{ emailAddress: { address: "team@example.com" } }],
        subject: "Agenda", body: { contentType: "Text", content: "Read the notes." },
      });
      return Response.json({ id: "draft-1", isDraft: true }, { status: 201 });
    }
    assert.equal(url.pathname, "/v1.0/me/calendars/team%2Bcal/events");
    assert.equal(slot, "microsoft_calendar_write");
    assert.deepEqual(JSON.parse(body), {
      subject: "Planning", start, end, transactionId: "operation-42",
      attendees: [{ emailAddress: { address: "team@example.com" }, type: "required" }],
    });
    return Response.json({ id: "evt-1" }, { status: 201 });
  });
  assert.equal(app.tools.create_draft.approval, true);
  assert.equal(app.tools.create_event.approval, true);
  await assert.rejects(call("create_event", { subject: "Planning", start, end }), /transactionId/);
  assert.equal(requests.length, 0);
  assert.equal((await call("create_draft", { to: ["team@example.com"], subject: "Agenda", body: "Read the notes." })).isDraft, true);
  const event = await call("create_event", {
    calendarId: "team+cal", subject: "Planning", start, end, transactionId: "operation-42", attendees: ["team@example.com"],
  });
  assert.equal(event.id, "evt-1");
});

test("Microsoft 365 binds Graph calendar view windows and rejects an incomplete first page", async () => {
  const start = "2026-12-14T09:00:00+01:00";
  const end = "2026-12-14T10:00:00+01:00";
  const { call, requests } = await fixture(import.meta.url, async ({ url, slot }) => {
    assert.equal(slot, "microsoft");
    assert.equal(url.pathname, "/v1.0/me/calendars/team%2Bcal/calendarView");
    assert.equal(url.searchParams.get("startDateTime"), start);
    assert.equal(url.searchParams.get("endDateTime"), end);
    return Response.json({ value: [{ id: "event-occurrence", subject: "Planning" }] });
  });
  await assert.rejects(call("list_events", { calendarId: "team+cal", start }), /Supply start and end/);
  assert.equal(requests.length, 0);
  assert.equal((await call("list_events", { calendarId: "team+cal", start, end })).value[0].id, "event-occurrence");
});

test("Microsoft 365 reads the connected profile, calendar IDs and attachment metadata", async () => {
  const { call } = await fixture(import.meta.url, async ({ slot, url, method }) => {
    assert.equal(slot, "microsoft");
    assert.equal(method, "GET");
    switch (url.pathname) {
      case "/v1.0/me":
        assert.equal(url.searchParams.get("$select"), "id,displayName,mail,userPrincipalName");
        return Response.json({ id: "user-1", displayName: "Sam", mail: "sam@example.com" });
      case "/v1.0/me/calendars":
        assert.equal(url.searchParams.get("$top"), "3");
        return Response.json({ value: [{ id: "team-cal", owner: { address: "sam@example.com" } }] });
      default:
        assert.equal(url.pathname, "/v1.0/me/messages/mail%2F1/attachments");
        assert.equal(url.searchParams.get("$top"), "2");
        assert.equal(url.searchParams.get("$select"), "id,name,contentType,size,isInline");
        return Response.json({ value: [{ id: "attachment-1", name: "agenda.pdf", size: 1024 }] });
    }
  });
  const profile = await call("get_profile", {});
  const calendars = await call("list_calendars", { pageSize: 3 });
  assert.equal(calendars.value[0].owner.address, profile.mail);
  const { value } = await call("list_attachments", { messageId: "mail/1", pageSize: 2 });
  assert.equal(value[0].name, "agenda.pdf");
  assert.equal(value[0].contentBytes, undefined);
});

test("Microsoft 365 resolves an item from a folder-scoped OneDrive continuation", async () => {
  const nextLink = "https://graph.microsoft.com/v1.0/me/drive/items/folder%2B1/children?$skiptoken=next%2B";
  const { call } = await fixture(import.meta.url, async ({ slot, url, method }) => {
    assert.equal(slot, "microsoft");
    assert.equal(method, "GET");
    if (url.pathname === "/v1.0/me/drive/items/folder%2B1/children") {
      assert.equal(url.searchParams.get("$skiptoken"), "next+");
      return Response.json({ value: [{ id: "report/1", name: "Report.xlsx" }] });
    }
    assert.equal(url.pathname, "/v1.0/me/drive/items/report%2F1");
    assert.match(url.searchParams.get("$select"), /parentReference/);
    return Response.json({ id: "report/1", parentReference: { id: "folder+1" }, webUrl: "https://onedrive.live.com/report" });
  });
  const { value: [file] } = await call("list_drive_items", { folderId: "folder+1", nextLink });
  const detail = await call("get_drive_item", { itemId: file.id });
  assert.equal(detail.parentReference.id, "folder+1");
  assert.equal(detail.webUrl, "https://onedrive.live.com/report");
});
