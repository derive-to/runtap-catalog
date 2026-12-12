import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../../testing/fixture.mjs";

test("looks up attendees by an encoded occurrence ID and returns a next token", async () => {
  const { call, requests } = await fixture(import.meta.url, () =>
    Response.json({ participants: [{ name: "Organizer" }], next_page_token: "page2==" }));
  assert.deepEqual(await call("list_past_participants", { meetingId: "/a//b==", cursor: "page1==" }), {
    items: [{ name: "Organizer" }], nextCursor: "page2==",
  });
  assert.equal(requests[0].url.pathname, "/v2/past_meetings/%252Fa%252F%252Fb%253D%253D/participants");
  assert.equal(requests[0].url.searchParams.get("next_page_token"), "page1==");
  await assert.rejects(call("list_past_participants", { meetingId: "123", limit: 101 }), /<= 100/);
});

test("schedules an approved meeting and returns the participant URL without the host login link", async () => {
  const { app, call, requests } = await fixture(import.meta.url, () =>
    Response.json({ id: 100, topic: "Planning", join_url: "https://zoom.us/j/100", start_url: "https://zoom.us/s/100?zak=private" }));
  const result = await call("create_meeting", { topic: "Planning", startTime: "2027-01-15T10:00:00Z", duration: 45 });
  assert.equal(result.joinUrl, "https://zoom.us/j/100");
  assert.doesNotMatch(JSON.stringify(result), /private/);
  assert.equal(app.tools.create_meeting.approval, true);
  assert.equal(requests[0].url.pathname, "/v2/users/me/meetings");
  assert.deepEqual(JSON.parse(requests[0].body), {
    topic: "Planning", type: 2, start_time: "2027-01-15T10:00:00Z", duration: 45,
    settings: { waiting_room: true, join_before_host: false },
  });
});

test("patches selected meeting fields and accepts Zoom's empty 204 response", async () => {
  const { app, call, requests } = await fixture(import.meta.url, () => new Response(null, { status: 204 }));
  const meetingId = "987654321";
  await assert.rejects(call("update_meeting", { meetingId }), /Provide a field to change/);
  assert.equal(requests.length, 0);
  const startTime = "2027-01-15T10:00:00Z";
  assert.deepEqual(await call("update_meeting", { meetingId, startTime, duration: 30 }), { meetingId });
  assert.equal(app.tools.update_meeting.approval, true);
  assert.equal(requests[0].method, "PATCH");
  assert.equal(requests[0].url.href, "https://api.zoom.us/v2/meetings/987654321");
  assert.deepEqual(JSON.parse(requests[0].body), { start_time: startTime, duration: 30 });
});

test("reads scheduled and past meetings and only returns participant-safe and recording-summary fields", async () => {
  const meeting = { id: 987, topic: "Planning", join_url: "https://zoom.us/j/987", start_url: "https://zoom.us/s/987?zak=private" };
  const responses = {
    "/v2/users/me/meetings": { meetings: [meeting], next_page_token: "more=" },
    "/v2/meetings/987": meeting,
    "/v2/past_meetings/987/instances": { meetings: [{ uuid: "past-instance" }] },
    "/v2/users/me/recordings": { meetings: [{ id: 987, recording_count: 2, download_access_token: "private" }] },
  };
  const { call, requests } = await fixture(import.meta.url, ({ url }) => {
    assert.ok(Object.hasOwn(responses, url.pathname), url.pathname);
    return Response.json(responses[url.pathname]);
  });
  const list = await call("list_meetings", { type: "scheduled", limit: 3, cursor: "first=" });
  const detail = await call("get_meeting", { meetingId: String(list.items[0].id) });
  const past = await call("list_past_instances", { meetingId: "987" });
  const recordings = await call("list_recordings", { from: "2027-01-01", to: "2027-01-15" });
  assert.equal(list.nextCursor, "more=");
  assert.equal(detail.joinUrl, meeting.join_url);
  assert.equal(past.meetings[0].uuid, "past-instance");
  assert.equal(recordings.items[0].recordingCount, 2);
  assert.doesNotMatch(JSON.stringify({ list, detail, recordings }), /private/);
  assert.equal(requests[0].url.search, "?type=scheduled&next_page_token=first%3D&page_size=3");
  assert.equal(requests[3].url.search, "?from=2027-01-01&to=2027-01-15&page_size=30");
});
