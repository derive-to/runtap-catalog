import { defineApp, type AccountSlot } from "@runtap/sdk";
import { json, query, request, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://graph.microsoft.com";
const base = origin + "/v1.0/me";
const pageSize = integer("Number of results per page");
const nextLink = text("Full URL from @odata.nextLink", 8000);
const messageId = text("Microsoft Graph message ID");
const calendarId = text("Microsoft Graph calendar ID");
const folderId = text("OneDrive folder item ID");
const dateTime = { type: "string", format: "date-time", title: "RFC3339 timestamp with offset" } as const;
const eventDate = object({
  dateTime: text("Local ISO 8601 date and time, e.g. 2026-12-14T09:00:00"),
  timeZone: text("Time zone recognized by Outlook, e.g. UTC or Pacific Standard Time"),
}, ["dateTime", "timeZone"]);
const addresses = {
  type: "array", minItems: 1, maxItems: 100,
  items: { type: "string", format: "email", maxLength: 254 },
} as const;

function page(url: string, continuation: string | undefined, parameters: Record<string, string | number | undefined>) {
  if (!continuation) return query(url, parameters);
  const target = new URL(continuation);
  if (target.origin !== origin || target.pathname !== new URL(url).pathname ||
      target.username || target.password || target.hash) {
    throw new Error("Continue with the @odata.nextLink returned by this operation for the same resource.");
  }
  return target.href;
}

function recipients(addresses?: readonly string[]) {
  return addresses?.map(address => ({ emailAddress: { address } }));
}

const mail = object({ to: addresses, cc: addresses, bcc: addresses, subject: text("Email subject"), body: text("Plain-text body", 100000) },
  ["to", "subject", "body"]);

function message(input: { to: readonly string[]; cc?: readonly string[]; bcc?: readonly string[]; subject: string; body: string }) {
  return {
    subject: input.subject, body: { contentType: "Text", content: input.body },
    toRecipients: recipients(input.to), ccRecipients: recipients(input.cc), bccRecipients: recipients(input.bcc),
  };
}

function microsoftAccount(purpose: string, scopes: readonly string[]): AccountSlot {
  return { scope: "personal", origin, purpose, oauth: {
    authorizationEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    clientAuthentication: "client_secret_post",
    tokenEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    scopes: ["offline_access", "User.Read", ...scopes],
    optionalScopes: ["offline_access"],
    tokenRequestScopes: true,
    profileEndpoint: base,
    identityField: "id",
  } };
}

export default defineApp({
  name: "Microsoft 365",
  accounts: {
    microsoft: microsoftAccount("Read mail, calendars, and file details", ["Mail.Read", "Calendars.Read", "Files.Read"]),
    microsoft_draft: microsoftAccount("Save email drafts", ["Mail.ReadWrite"]),
    microsoft_send: microsoftAccount("Send mail", ["Mail.Send"]),
    microsoft_calendar_write: microsoftAccount("Create events and invite guests", ["Calendars.ReadWrite"]),
  },
  skills: {
    outlook: {
      instructions: "List calendar events in an explicit time window. Read message previews before fetching full messages. Create a draft to save a working copy. Use send_message with the complete reviewed recipients, subject, and body. Use list_drive_items to locate supporting files.",
      tools: ["list_events", "list_messages", "get_message", "create_draft", "send_message", "list_drive_items"],
    },
  },
  tools: {
    get_profile: {
      network: { accounts: ["microsoft"] },
      description: "Read the connected account's ID, name and email address.",
      readOnly: true,
      input: object({}, []),
      run: ctx => request(ctx.account("microsoft"), query(base, { $select: "id,displayName,mail,userPrincipalName" })),
    },
    list_messages: {
      network: { accounts: ["microsoft"] },
      description: "Read recent email previews from a selected mail folder, defaulting to Inbox. Continue with @odata.nextLink.",
      readOnly: true,
      input: object({ mailFolder: text("Mail folder ID or well-known name such as sentitems"), pageSize, nextLink }, []),
      run: (ctx, input) => request(ctx.account("microsoft"), page(
        base + "/mailFolders/" + segment(input.mailFolder ?? "inbox") + "/messages", input.nextLink, {
          $top: input.pageSize ?? 25, $orderby: "receivedDateTime desc",
          $select: "id,subject,from,receivedDateTime,bodyPreview,conversationId,webLink,hasAttachments,isRead",
        })),
    },
    get_message: {
      network: { accounts: ["microsoft"] },
      description: "Read an email with its body and content type, recipients and Outlook link.",
      readOnly: true,
      input: object({ messageId }, ["messageId"]),
      run: (ctx, input) => request(ctx.account("microsoft"), base + "/messages/" + segment(input.messageId)),
    },
    list_attachments: {
      network: { accounts: ["microsoft"] },
      description: "List attachment metadata for one Outlook message. Attachment bytes are excluded.",
      readOnly: true,
      input: object({ messageId, nextLink, pageSize }, ["messageId"]),
      run: (ctx, input) => request(ctx.account("microsoft"), page(
        base + "/messages/" + segment(input.messageId) + "/attachments", input.nextLink, {
          $top: input.pageSize ?? 25, $select: "id,name,contentType,size,isInline",
        })),
    },
    create_draft: {
      network: { accounts: ["microsoft_draft"] },
      approval: true,
      description: "Save a plain-text Outlook draft. Returns a message ID for locating the working copy.",
      input: mail,
      run: (ctx, input) => request(ctx.account("microsoft_draft"), base + "/messages", json("POST", message(input))),
    },
    send_message: {
      network: { accounts: ["microsoft_send"] },
      description: "Send a new plain-text Outlook message with the exact approved To, Cc, Bcc, subject and body. A successful response means Outlook accepted the request.",
      approval: true,
      input: mail,
      run: async (ctx, input) => {
        await request(ctx.account("microsoft_send"), base + "/sendMail", json("POST", { message: message(input) }));
        return { accepted: true };
      },
    },
    list_calendars: {
      network: { accounts: ["microsoft"] },
      description: "List Outlook calendars available to the connected account. Continue with @odata.nextLink.",
      readOnly: true,
      input: object({ nextLink, pageSize }, []),
      run: (ctx, input) => request(ctx.account("microsoft"), page(base + "/calendars", input.nextLink, { $top: input.pageSize ?? 25 })),
    },
    list_events: {
      network: { accounts: ["microsoft"] },
      description: "Read event instances, including recurring occurrences, in a time window. Supply start and end on the first request and continue with @odata.nextLink.",
      readOnly: true,
      input: object({ calendarId, start: dateTime, end: dateTime, nextLink, pageSize }, []),
      run: (ctx, input) => {
        if (!input.nextLink && (!input.start || !input.end)) throw new Error("Supply start and end timestamps with explicit offsets.");
        const path = input.calendarId ? "/calendars/" + segment(input.calendarId) + "/calendarView" : "/calendarView";
        return request(ctx.account("microsoft"), page(base + path, input.nextLink, {
          startDateTime: input.start, endDateTime: input.end, $top: input.pageSize ?? 50,
          $select: "id,subject,start,end,organizer,attendees,location,webLink,isCancelled,isAllDay",
        }));
      },
    },
    create_event: {
      network: { accounts: ["microsoft_calendar_write"] },
      description: "Create an Outlook event and invite any supplied attendees. Use a unique transactionId and reuse it when retrying the same creation.",
      approval: true,
      input: object({
        calendarId, subject: text("Event title"), start: eventDate, end: eventDate,
        body: text("Plain-text agenda", 20000), location: text("Location name"),
        attendees: addresses, transactionId: text("Unique event operation ID for safe retries"),
      }, ["subject", "start", "end", "transactionId"]),
      run: (ctx, input) => request(ctx.account("microsoft_calendar_write"),
        base + (input.calendarId ? "/calendars/" + segment(input.calendarId) : "") + "/events",
        json("POST", {
          subject: input.subject, start: input.start, end: input.end, transactionId: input.transactionId,
          body: input.body ? { contentType: "Text", content: input.body } : undefined,
          location: input.location ? { displayName: input.location } : undefined,
          attendees: input.attendees?.map(address => ({ emailAddress: { address }, type: "required" })),
        })),
    },
    list_drive_items: {
      network: { accounts: ["microsoft"] },
      description: "List files and folders in OneDrive root or a folder item. Returns file IDs and web links, with @odata.nextLink for pagination.",
      readOnly: true,
      input: object({ folderId, nextLink, pageSize }, []),
      run: (ctx, input) => request(ctx.account("microsoft"), page(
        base + "/drive/" + (input.folderId ? "items/" + segment(input.folderId) : "root") + "/children", input.nextLink, {
          $top: input.pageSize ?? 50, $select: "id,name,folder,file,webUrl,size,lastModifiedDateTime",
        })),
    },
    get_drive_item: {
      network: { accounts: ["microsoft"] },
      description: "Read a OneDrive item's file or folder metadata and web link.",
      readOnly: true,
      input: object({ itemId: text("OneDrive item ID") }, ["itemId"]),
      run: (ctx, input) => request(ctx.account("microsoft"), query(base + "/drive/items/" + segment(input.itemId), {
        $select: "id,name,folder,file,webUrl,size,lastModifiedDateTime,parentReference",
      })),
    },
  },
});
