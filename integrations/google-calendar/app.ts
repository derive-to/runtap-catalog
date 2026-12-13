import { defineApp, type Broker } from "@runtap/sdk";
import { googleAccount } from "../../lib/google.ts";
import { json, query, request, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://www.googleapis.com";
const base = origin + "/calendar/v3";
const calendarId = text("Calendar ID, or primary for the signed-in user");
const eventId = text("Calendar event ID");
const pageToken = text("Token from nextPageToken", 4000);
const pageSize = integer("Number of results per page");
const timestamp = { type: "string", format: "date-time", title: "RFC3339 timestamp with offset" } as const;
const eventDate = {
  anyOf: [
    object({ date: { type: "string", format: "date" } }, ["date"]),
    object({ dateTime: timestamp, timeZone: text("IANA time zone") }, ["dateTime"]),
  ],
} as const;
const attendees = {
  type: "array", maxItems: 100,
  items: object({ email: { type: "string", format: "email" } }, ["email"]),
} as const;
const notifications = { enum: ["all", "externalOnly", "none"], title: "Who receives calendar invitations" } as const;
const eventFields = {
  summary: text("Event title"),
  start: eventDate,
  end: eventDate,
  description: text("Event description", 16000),
  location: text("Event location"),
  attendees,
};
const events = (id = "primary") => base + "/calendars/" + segment(id) + "/events";

function availability(account: Broker, ids: readonly string[], timeMin: string, timeMax: string, timeZone?: string) {
  return request(account, base + "/freeBusy", json("POST", {
    timeMin, timeMax, timeZone, items: ids.map(id => ({ id })),
  }));
}

export default defineApp({
  name: "Google Calendar",
  accounts: {
    google: googleAccount(origin, "Read calendars and availability", [
      "calendar.events.readonly", "calendar.calendarlist.readonly", "calendar.freebusy",
    ]),
    google_write: googleAccount(origin, "Create, edit, or cancel events", ["calendar.events"]),
  },
  skills: {
    planning: {
      instructions: "Identify the relevant calendar with list_calendars. List events for an explicit time window or check free_busy before inviting people. Use the calendar ID and event ID from Google, and preserve the time zone or UTC offset when making changes.",
      tools: ["list_calendars", "list_events", "free_busy", "create_event"],
    },
  },
  tools: {
    list_calendars: {
      network: { accounts: ["google"] },
      description: "List calendars the connected user has added, with IDs, time zones, access roles and nextPageToken.",
      readOnly: true,
      input: object({ pageToken, pageSize }, []),
      run: (ctx, input) => request(ctx.account("google"), query(base + "/users/me/calendarList", {
        pageToken: input.pageToken, maxResults: input.pageSize ?? 50,
      })),
    },
    list_events: {
      network: { accounts: ["google"] },
      description: "List events or recurring instances in chronological order. Bounds use RFC3339 timestamps; continue with nextPageToken.",
      readOnly: true,
      input: object({ calendarId, timeMin: timestamp, timeMax: timestamp, query: text("Event text search"), pageToken, pageSize }, []),
      run: (ctx, input) => request(ctx.account("google"), query(events(input.calendarId), {
        timeMin: input.timeMin, timeMax: input.timeMax, q: input.query,
        pageToken: input.pageToken, maxResults: input.pageSize ?? 50, singleEvents: true, orderBy: "startTime",
      })),
    },
    sync_events: {
      network: { accounts: ["google"] },
      description: "Read a calendar change feed. Omit syncToken for a baseline, follow nextPageToken, and save nextSyncToken from the final page. If Google returns 410, rebuild the baseline.",
      readOnly: true,
      input: object({ calendarId, syncToken: text("Token from nextSyncToken", 4000), pageToken }, []),
      run: (ctx, input) => request(ctx.account("google"), query(events(input.calendarId), {
        syncToken: input.syncToken, pageToken: input.pageToken, maxResults: 100,
      })),
    },
    get_event: {
      network: { accounts: ["google"] },
      description: "Read a specific event by its Google event ID, including attendees and conference details.",
      readOnly: true,
      input: object({ calendarId, eventId }, ["eventId"]),
      run: (ctx, input) => request(ctx.account("google"), events(input.calendarId) + "/" + segment(input.eventId)),
    },
    free_busy: {
      network: { accounts: ["google"] },
      description: "Check busy intervals across selected calendars without reading their event details.",
      readOnly: true,
      input: object({
        calendarIds: { type: "array", minItems: 1, maxItems: 50, items: calendarId },
        timeMin: timestamp, timeMax: timestamp, timeZone: text("IANA response time zone"),
      }, ["calendarIds", "timeMin", "timeMax"]),
      run: (ctx, input) => availability(ctx.account("google"), input.calendarIds, input.timeMin, input.timeMax, input.timeZone),
    },
    create_event: {
      network: { accounts: ["google_write"] },
      description: "Create a timed or all-day event. Use matching start and end forms. All-day end dates are exclusive; invitations default to all attendees.",
      approval: true,
      input: object({ calendarId, ...eventFields, sendUpdates: notifications }, ["summary", "start", "end"]),
      run: (ctx, { calendarId, sendUpdates, ...event }) => request(ctx.account("google_write"),
        query(events(calendarId), { sendUpdates: sendUpdates ?? "all" }), json("POST", event)),
    },
    update_event: {
      network: { accounts: ["google_write"] },
      description: "Patch event details. Omitted fields are left as-is; providing attendees replaces the attendee list.",
      approval: true,
      input: object({ calendarId, eventId, ...eventFields, sendUpdates: notifications }, ["eventId"]),
      run: (ctx, { calendarId, eventId, sendUpdates, ...event }) => request(ctx.account("google_write"),
        query(events(calendarId) + "/" + segment(eventId), { sendUpdates: sendUpdates ?? "all" }), json("PATCH", event)),
    },
    delete_event: {
      network: { accounts: ["google_write"] },
      description: "Cancel an event and notify its attendees by default.",
      approval: true,
      input: object({ calendarId, eventId, sendUpdates: notifications }, ["eventId"]),
      run: (ctx, { calendarId, eventId, sendUpdates }) => request(ctx.account("google_write"),
        query(events(calendarId) + "/" + segment(eventId), { sendUpdates: sendUpdates ?? "all" }), { method: "DELETE" }),
    },
  },
});
