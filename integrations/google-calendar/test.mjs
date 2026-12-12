import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../testing/fixture.mjs";

test("Calendar lists events with a bounded window and resumes from a provider page token", async () => {
  const { call } = await fixture(import.meta.url, async ({ url, method }) => {
    assert.equal(method, "GET");
    assert.equal(url.pathname, "/calendar/v3/calendars/team%40example.com/events");
    assert.equal(url.searchParams.get("timeMin"), "2026-12-14T09:00:00+01:00");
    assert.equal(url.searchParams.get("pageToken"), "next+/=");
    assert.equal(url.searchParams.get("singleEvents"), "true");
    return Response.json({ items: [{ id: "evt-1", summary: "Planning" }], nextPageToken: "another" });
  });
  const result = await call("list_events", {
    calendarId: "team@example.com", timeMin: "2026-12-14T09:00:00+01:00", pageToken: "next+/=",
  });
  assert.equal(result.items[0].summary, "Planning");
  assert.equal(result.nextPageToken, "another");
});

test("Calendar creates, patches and cancels an event with explicit invitation settings", async () => {
  const date = { start: { date: "2026-12-14" }, end: { date: "2026-12-15" } };
  const path = "/calendar/v3/calendars/team%40example.com/events";
  const { call, app, requests } = await fixture(import.meta.url, async ({ slot, url, method, body }) => {
    assert.equal(slot, "google_write");
    if (method === "POST") {
      assert.equal(url.pathname, path);
      assert.equal(url.searchParams.get("sendUpdates"), "all");
      assert.deepEqual(JSON.parse(body), { summary: "Planning", ...date });
      return Response.json({ id: "evt/1", status: "confirmed" }, { status: 201 });
    }
    assert.equal(url.pathname, path + "/evt%2F1");
    assert.equal(url.searchParams.get("sendUpdates"), "externalOnly");
    if (method === "PATCH") {
      assert.deepEqual(JSON.parse(body), { summary: "Planning revised" });
      return Response.json({ id: "evt/1", summary: "Planning revised" });
    }
    assert.equal(method, "DELETE");
    assert.equal(body, undefined);
    return new Response(null, { status: 204 });
  });
  const calendarId = "team@example.com";
  for (const name of ["create_event", "update_event", "delete_event"]) assert.equal(app.tools[name].approval, true);
  await assert.rejects(call("create_event", { calendarId, summary: "Invalid", ...date, sendUpdates: true }), /allowed values/);
  assert.equal(requests.length, 0);
  const event = await call("create_event", { calendarId, summary: "Planning", ...date });
  const target = { calendarId, eventId: event.id, sendUpdates: "externalOnly" };
  assert.equal((await call("update_event", { ...target, summary: "Planning revised" })).summary, "Planning revised");
  assert.equal(await call("delete_event", target), undefined);
});

test("Calendar sync preserves deletions and returns the checkpoint for the next round", async () => {
  const { call } = await fixture(import.meta.url, async ({ url, method }) => {
    assert.equal(method, "GET");
    assert.equal(url.pathname, "/calendar/v3/calendars/primary/events");
    assert.deepEqual(Object.fromEntries(url.searchParams), { syncToken: "previous", pageToken: "+/=", maxResults: "100" });
    return Response.json({ items: [{ id: "removed", status: "cancelled" }], nextSyncToken: "saved" });
  });
  const result = await call("sync_events", { syncToken: "previous", pageToken: "+/=" });
  assert.equal(result.items[0].status, "cancelled");
  assert.equal(result.nextSyncToken, "saved");
});

test("Calendar free/busy uses the read grant and retains per-calendar errors", async () => {
  const request = { calendarIds: ["primary", "external@example.com"], timeMin: "2026-12-14T09:00:00Z", timeMax: "2026-12-14T10:00:00Z" };
  const { call, app } = await fixture(import.meta.url, async ({ slot, url, method, body }) => {
    assert.equal(slot, "google");
    assert.equal(method, "POST");
    assert.equal(url.pathname, "/calendar/v3/freeBusy");
    assert.deepEqual(JSON.parse(body), {
      timeMin: request.timeMin, timeMax: request.timeMax, items: [{ id: "primary" }, { id: "external@example.com" }],
    });
    return Response.json({ calendars: {
      primary: { busy: [{ start: request.timeMin, end: request.timeMax }] },
      "external@example.com": { errors: [{ reason: "notFound" }], busy: [] },
    } });
  });
  assert.equal(app.tools.free_busy.readOnly, true);
  const { calendars } = await call("free_busy", request);
  assert.equal(calendars.primary.busy.length, 1);
  assert.equal(calendars["external@example.com"].errors[0].reason, "notFound");
});

test("Calendar resolves a shared calendar ID from its paginated list and reads event details", async () => {
  const { call } = await fixture(import.meta.url, async ({ url, method, slot }) => {
    assert.equal(method, "GET");
    assert.equal(slot, "google");
    if (url.pathname === "/calendar/v3/users/me/calendarList") {
      assert.equal(url.searchParams.get("pageToken"), "page+/=");
      assert.equal(url.searchParams.get("maxResults"), "10");
      return Response.json({ items: [{ id: "team@example.com", accessRole: "reader" }], nextPageToken: "later" });
    }
    assert.equal(url.pathname, "/calendar/v3/calendars/team%40example.com/events/event%2F1");
    return Response.json({ id: "event/1", attendees: [{ email: "sam@example.com" }], hangoutLink: "https://meet.google.com/example" });
  });
  const result = await call("list_calendars", { pageToken: "page+/=", pageSize: 10 });
  assert.equal(result.nextPageToken, "later");
  assert.equal(result.items[0].accessRole, "reader");
  const event = await call("get_event", { calendarId: result.items[0].id, eventId: "event/1" });
  assert.equal(event.attendees[0].email, "sam@example.com");
  assert.equal(event.hangoutLink, "https://meet.google.com/example");
});
