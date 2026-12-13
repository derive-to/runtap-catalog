import { defineApp, type Broker } from "@runtap/sdk";
import { json, request, query, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://api.zoom.us";
const root = origin + "/v2";
const me = root + "/users/me";
const meetingId = text("Zoom meeting number or occurrence UUID", 100);
const pagination = { limit: integer("Page size", 1, 100), cursor: text("Continuation token, valid for 15 minutes", 1000) };
const access = {
  authorize: "https://zoom.us/oauth/authorize",
  token: "https://zoom.us/oauth/token",
};
const timing = {
  topic: text("Meeting topic", 200),
  startTime: { ...text("Start time in UTC, such as 2027-01-15T10:00:00Z", 35), pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$" } as const,
  duration: integer("Duration in minutes", 1, 1440),
  agenda: text("Meeting agenda", 2000),
};

type Page<K extends string> = { [name in K]: Record<string, unknown>[] } & { next_page_token?: string };

function occurrence(id: string) {
  const encoded = segment(id);
  return id.startsWith("/") || id.includes("//") ? segment(encoded) : encoded;
}

function meetingSummary(meeting: Record<string, unknown>) {
  const { id, uuid, topic, agenda, start_time, timezone, duration, status, join_url } = meeting;
  return { id, uuid, topic, agenda, startTime: start_time, timezone, duration, status, joinUrl: join_url };
}

export default defineApp({
  name: "Zoom",
  accounts: { zoom: {
    origin, scope: "personal",
    oauth: {
      authorizationEndpoint: access.authorize,
      clientAuthentication: "client_secret_basic",
      tokenEndpoint: access.token,
      profileEndpoint: me,
      identityField: "id",
      scopes: ["user:read:user", "meeting:read:list_meetings", "meeting:read:meeting", "meeting:write:meeting", "meeting:update:meeting", "meeting:read:list_past_instances", "meeting:read:list_past_participants", "cloud_recording:read:list_user_recordings"],
    },
    async health({ account }: { account: Broker }) {
      return { displayName: (await request<{ display_name: string }>(account, me)).display_name };
    },
  } },
  skills: { meetings: { description: "Schedule meetings and look up Zoom meeting details", tools: ["list_meetings", "get_meeting", "create_meeting", "list_past_instances", "list_recordings"], instructions: "Use the meeting number for scheduling details and an occurrence UUID when inspecting a specific past instance. Share the participant join link and consult the Zoom dashboard to start the meeting." } },
  tools: {
    list_meetings: {
      network: { accounts: ["zoom"] },
      readOnly: true, description: "List the signed-in user's meetings, optionally restricted to upcoming or previous meetings.",
      input: object({ ...pagination, type: { type: "string", enum: ["scheduled", "upcoming", "previous_meetings"] } }, []),
      async run(ctx, { cursor, limit = 30, type = "upcoming" }) {
        const result = await request<Page<"meetings">>(ctx.account("zoom"), query(me + "/meetings", { type, next_page_token: cursor, page_size: limit }));
        return { items: result.meetings.map(meetingSummary), nextCursor: result.next_page_token || null };
      },
    },
    get_meeting: {
      network: { accounts: ["zoom"] },
      readOnly: true, description: "Read a meeting's time, agenda, status, and participant join URL.",
      input: object({ meetingId }, ["meetingId"]),
      async run(ctx, { meetingId }) {
        return meetingSummary(await request(ctx.account("zoom"), root + "/meetings/" + occurrence(meetingId)));
      },
    },
    create_meeting: {
      network: { accounts: ["zoom"] },
      approval: true, description: "Schedule a new meeting as the connected Zoom user. Requires approval.",
      input: object(timing, ["topic", "startTime", "duration"]),
      async run(ctx, { topic, startTime, duration, agenda }) {
        return meetingSummary(await request(ctx.account("zoom"), me + "/meetings", json("POST", {
          topic, type: 2, start_time: startTime, duration, agenda, settings: { waiting_room: true, join_before_host: false },
        })));
      },
    },
    update_meeting: {
      network: { accounts: ["zoom"] },
      approval: true, description: "Reschedule a meeting or edit its topic, duration, or agenda. Requires approval.",
      input: object({ meetingId, ...timing }, ["meetingId"]),
      async run(ctx, { meetingId, topic, startTime, duration, agenda }) {
        if ([topic, startTime, duration, agenda].every(value => value === undefined)) throw new Error("Provide a field to change.");
        await request(ctx.account("zoom"), root + "/meetings/" + occurrence(meetingId), json("PATCH", {
          topic, start_time: startTime, duration, agenda,
        }));
        return { meetingId };
      },
    },
    list_past_instances: {
      network: { accounts: ["zoom"] },
      readOnly: true, description: "Find the occurrence UUIDs of an ended Zoom meeting.",
      input: object({ meetingId }, ["meetingId"]),
      run: (ctx, { meetingId }) => request(ctx.account("zoom"), root + "/past_meetings/" + occurrence(meetingId) + "/instances"),
    },
    list_past_participants: {
      network: { accounts: ["zoom"] },
      readOnly: true, description: "Read attendance for a past occurrence. Requires an eligible Zoom plan.",
      input: object({ meetingId, ...pagination }, ["meetingId"]),
      async run(ctx, { meetingId, cursor, limit = 30 }) {
        const result = await request<Page<"participants">>(ctx.account("zoom"), query(root + "/past_meetings/" + occurrence(meetingId) + "/participants", {
          next_page_token: cursor, page_size: limit,
        }));
        return { items: result.participants, nextCursor: result.next_page_token || null };
      },
    },
    list_recordings: {
      network: { accounts: ["zoom"] },
      readOnly: true, description: "List the connected user's cloud recordings in a date window of up to one month. Requires an eligible Zoom plan.",
      input: object({ ...pagination, from: text("Start date, YYYY-MM-DD", 10), to: text("End date, YYYY-MM-DD", 10) }, ["from", "to"]),
      async run(ctx, { from, to, cursor, limit = 30 }) {
        const result = await request<Page<"meetings">>(ctx.account("zoom"), query(me + "/recordings", { from, to, page_size: limit, next_page_token: cursor }));
        return {
          items: result.meetings.map(({ id, uuid, topic, start_time, duration, recording_count }) => ({ id, uuid, topic, startTime: start_time, duration, recordingCount: recording_count })),
          nextCursor: result.next_page_token || null,
        };
      },
    },
  },
});
