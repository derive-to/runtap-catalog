import { defineApp } from "@runtap/sdk";
import { googleAccount } from "../../lib/google.ts";
import { json, query, request, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://gmail.googleapis.com";
const base = origin + "/gmail/v1/users/me";
const pageToken = text("Token from nextPageToken", 4000);
const pageSize = integer("Number of results per page");
const messageId = text("Gmail message ID");
const draftId = text("Gmail draft ID");
const addressList = {
  type: "array", minItems: 1, maxItems: 25,
  items: { type: "string", format: "email", maxLength: 254 },
} as const;
const draft = {
  to: addressList, cc: addressList, bcc: addressList,
  subject: text("Email subject", 500),
  body: text("Plain-text email body", 100000),
};
const format = { enum: ["full", "metadata", "minimal"] } as const;

function base64(value: string) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function subjectHeader(subject: string) {
  const words: string[] = [];
  let chunk = "";
  for (const character of subject) {
    if (chunk.length >= 13) {
      words.push(base64(chunk));
      chunk = "";
    }
    chunk += character;
  }
  if (chunk) words.push(base64(chunk));
  return words.map(word => "=?UTF-8?B?" + word + "?=").join("\r\n ");
}

function mime({ to, cc, bcc, subject, body }: {
  to: readonly string[];
  cc?: readonly string[];
  bcc?: readonly string[];
  subject: string;
  body: string;
}) {
  const headers = [(["To", to] as const), (["Cc", cc] as const), (["Bcc", bcc] as const)]
    .flatMap(([name, addresses]) => {
      if (!addresses?.length) return [];
      for (const address of addresses) {
        if (!/^[\x21-\x3f\x41-\x7e]+@[\x21-\x3f\x41-\x7e]+$/.test(address) || /[<>,;:"()\\]/.test(address)) {
          throw new Error("Provide plain ASCII email addresses without display names.");
        }
      }
      return [name + ": " + addresses.join(",\r\n ")];
    });
  const encoded = base64(body.replace(/\r\n|\r|\n/g, "\r\n"));
  headers.push("Subject: " + subjectHeader(subject), "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64");
  return base64(headers.join("\r\n") + "\r\n\r\n" + (encoded.match(/.{1,76}/g) ?? []).join("\r\n"))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

type MessagePart = {
  mimeType?: string;
  filename?: string;
  body?: { data?: string };
  parts?: readonly MessagePart[];
};
type Message = {
  id: string;
  payload?: MessagePart;
};

function plainTextParts(part?: MessagePart): string[] {
  if (!part) return [];
  const data = part.body?.data;
  if (part.mimeType === "text/plain" && !part.filename && data) {
    const binary = atob(data.replace(/-/g, "+").replace(/_/g, "/"));
    return [new TextDecoder().decode(Uint8Array.from(binary, byte => byte.charCodeAt(0)))];
  }
  return (part.parts ?? []).flatMap(plainTextParts);
}

export default defineApp({
  name: "Gmail",
  accounts: {
    google: googleAccount(origin, "Read mail", ["gmail.readonly"]),
    google_compose: googleAccount(origin, "Draft and send mail", ["gmail.compose"]),
    google_organize: googleAccount(origin, "Change message labels", ["gmail.modify"]),
  },
  skills: {
    correspondence: {
      instructions: "Use Gmail search operators to find messages, then get_message or get_thread to read them. Use create_draft to save a working copy. When requesting send_draft, supply the complete message for approval. Use Gmail IDs, rather than RFC Message-ID headers, for lookups.",
      tools: ["search_messages", "get_message", "get_thread", "create_draft", "send_draft"],
    },
  },
  tools: {
    search_messages: {
      network: { accounts: ["google"] },
      description: "Search Gmail using inbox syntax such as from:, subject:, after: or label:. Returns message and thread IDs; use get_message to read a result.",
      readOnly: true,
      input: object({ query: text("Gmail query", 2000), pageToken, pageSize,
        includeSpamTrash: { type: "boolean" } }, ["query"]),
      run: (ctx, input) => request(ctx.account("google"), query(base + "/messages", {
        q: input.query, pageToken: input.pageToken, maxResults: input.pageSize ?? 25, includeSpamTrash: input.includeSpamTrash,
      })),
    },
    get_message: {
      network: { accounts: ["google"] },
      description: "Read a Gmail message and its headers. Full format includes decoded inline plain-text parts when present and MIME attachment references.",
      readOnly: true,
      input: object({ messageId, format }, ["messageId"]),
      run: async (ctx, input) => {
        const message = await request<Message>(ctx.account("google"), query(base + "/messages/" + segment(input.messageId), {
          format: input.format ?? "full",
        }));
        return { ...message, text: plainTextParts(message.payload).join("\n\n") };
      },
    },
    get_thread: {
      network: { accounts: ["google"] },
      description: "Get the conversation and its collected messages by Gmail thread ID. Choose metadata to reduce response size.",
      readOnly: true,
      input: object({ threadId: text("Gmail thread ID"), format }, ["threadId"]),
      run: (ctx, input) => request(ctx.account("google"), query(base + "/threads/" + segment(input.threadId), {
        format: input.format ?? "full",
      })),
    },
    list_labels: {
      network: { accounts: ["google"] },
      description: "List system and user labels with IDs for organizing mail.",
      readOnly: true,
      input: object({}, []),
      run: ctx => request(ctx.account("google"), base + "/labels"),
    },
    modify_labels: {
      network: { accounts: ["google_organize"] },
      description: "Add or remove labels on a message. Remove INBOX to archive or UNREAD to mark as read.",
      approval: true,
      input: object({ messageId,
        addLabelIds: { type: "array", maxItems: 100, items: text("Label ID") },
        removeLabelIds: { type: "array", maxItems: 100, items: text("Label ID") },
      }, ["messageId"]),
      run: (ctx, { messageId, ...labels }) => request(ctx.account("google_organize"),
        base + "/messages/" + segment(messageId) + "/modify", json("POST", labels)),
    },
    list_drafts: {
      network: { accounts: ["google"] },
      description: "List existing drafts and their IDs. Continue with nextPageToken.",
      readOnly: true,
      input: object({ pageToken, pageSize }, []),
      run: (ctx, input) => request(ctx.account("google"), query(base + "/drafts", {
        pageToken: input.pageToken, maxResults: input.pageSize ?? 25,
      })),
    },
    get_draft: {
      network: { accounts: ["google"] },
      description: "Review the saved draft and its message before sending.",
      readOnly: true,
      input: object({ draftId }, ["draftId"]),
      run: (ctx, input) => request(ctx.account("google"), base + "/drafts/" + segment(input.draftId)),
    },
    create_draft: {
      network: { accounts: ["google_compose"] },
      approval: true,
      description: "Save a plain-text email draft for review. Returns a draft ID and sends no email.",
      input: object(draft, ["to", "subject", "body"]),
      run: (ctx, input) => request(ctx.account("google_compose"), base + "/drafts", json("POST", {
        message: { raw: mime(input) },
      })),
    },
    send_draft: {
      network: { accounts: ["google_compose"] },
      description: "Replace a draft with the exact approved To, Cc, Bcc, subject and plain-text body and send it in one Gmail request. Existing draft content and attachments are replaced.",
      approval: true,
      input: object({ draftId, ...draft }, ["draftId", "to", "subject", "body"]),
      run: (ctx, { draftId, ...message }) => request(ctx.account("google_compose"), base + "/drafts/send", json("POST", {
        id: draftId, message: { raw: mime(message) },
      })),
    },
    list_history: {
      network: { accounts: ["google"] },
      description: "Read mailbox changes after a stored Gmail history ID. Use get_profile for a new baseline if the starting ID has expired (404).",
      readOnly: true,
      input: object({ startHistoryId: text("Last stored history ID"), pageToken, pageSize }, ["startHistoryId"]),
      run: (ctx, input) => request(ctx.account("google"), query(base + "/history", {
        startHistoryId: input.startHistoryId, pageToken: input.pageToken, maxResults: input.pageSize ?? 100,
      })),
    },
    get_profile: {
      network: { accounts: ["google"] },
      description: "Read the mailbox address and current history ID.",
      readOnly: true,
      input: object({}, []),
      run: ctx => request(ctx.account("google"), base + "/profile"),
    },
  },
});
