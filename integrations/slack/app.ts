import { defineApp, ProviderError, webhook, type AllowedRequest, type Broker } from "@runtap/sdk";
import { json, request, query } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://slack.com";
const channel = text("Slack conversation ID", 32);
const timestamp = text("Slack message timestamp, including its decimal part", 32);
const page = { limit: integer("Page size", 1, 200), cursor: text("Cursor from the preceding page", 2000) };
const historyPage = { ...page, limit: integer("Page size", 1, 15) };
const sent = " Requires approval.";

interface Envelope {
  ok: boolean;
  error?: string;
  needed?: string;
  response_metadata?: { next_cursor?: string };
}

async function slack<T>(account: Broker, method: string, values: Record<string, string | number | boolean | undefined> = {}, write = false) {
  const endpoint = `${origin}/api/${method}`;
  const result = await request<T & Envelope>(account, write ? endpoint : query(endpoint, values),
    write ? json("POST", values) : undefined);
  if (!result.ok) {
    const error = result.error && /^[a-z0-9_]{1,60}$/.test(result.error) ? result.error : "unknown_error";
    const hint = error === "missing_scope" ? "Grant the matching Slack app scope and reinstall the app."
      : error === "not_in_channel" || error === "channel_not_found" ? "Check the conversation ID and invite the Slack app."
      : error === "invalid_auth" || error === "token_revoked" ? "Reconnect the Slack account."
      : error === "ratelimited" ? "Wait for the method's quota to reset."
      : "Check the Slack workspace, arguments and token permissions.";
    const status = error === "ratelimited" ? 429 : error === "channel_not_found" ? 404
      : ["invalid_auth", "missing_scope", "token_revoked", "not_in_channel"].includes(error) ? 403 : 400;
    throw new ProviderError(status, `Slack ${method} failed (${error}). ${hint}`);
  }
  return result;
}

function paged<T>(items: T[], response: Envelope) {
  return { items, nextCursor: response.response_metadata?.next_cursor?.trim() || null };
}

const event = object({
  id: text("Slack event ID"),
  type: text("Slack event type"),
  channel,
  ts: timestamp,
  user: text("Sender ID", 32),
}, ["id", "type", "channel"]);

function bot(purpose: string, scopes: readonly string[], allowedRequests: readonly AllowedRequest[]) {
  return {
    origin, scope: "app", purpose,
    healthPath: "/api/auth.test",
    allowedRequests,
    oauth: {
      authorizationEndpoint: origin + "/oauth/v2/authorize",
      clientAuthentication: "client_secret_basic",
      tokenEndpoint: origin + "/api/oauth.v2.access",
      scopeSeparator: ",",
      tokenType: "bot",
      tokenIdentityField: "/team/id",
      tokenWorkspaceField: "/team/name",
      requireHttpsCallback: true,
      scopes,
    },
    async health({ account }: { account: Broker }) {
      const result = await slack<{ team: string; user: string }>(account, "auth.test");
      return { displayName: [result.team, result.user].filter(Boolean).join(" · ") };
    },
  } as const;
}

export default defineApp({
  name: "Slack",
  accounts: {
    slack: bot("Read conversations", [
      "channels:read", "channels:history", "groups:read", "groups:history", "im:read", "im:history", "users:read",
    ], [
      { method: "GET", path: "/api/conversations.list" },
      { method: "GET", path: "/api/conversations.info" },
      { method: "GET", path: "/api/conversations.history" },
      { method: "GET", path: "/api/conversations.replies" },
      { method: "GET", path: "/api/users.info" },
      { method: "GET", path: "/api/chat.getPermalink" },
    ]),
    publishing: bot("Post and edit messages", ["chat:write"], [
      { method: "POST", path: "/api/chat.postMessage", requireApproval: true, contentType: "application/json" },
      { method: "POST", path: "/api/chat.update", requireApproval: true, contentType: "application/json" },
    ]),
    reactions: bot("Add reactions", ["reactions:write"], [
      { method: "POST", path: "/api/reactions.add", requireApproval: true, contentType: "application/json" },
    ]),
  },
  events: {
    channel_message: { description: "A signed Slack message event from a configured conversation", payload: event, filters: { channel } },
  },
  webhooks: {
    messages: webhook({
      account: "slack",
      config: object({ channel }, ["channel"]),
      state: { type: "null" },
      setup: { signingSecret: "provider", instructions: "Copy the signing secret from the Slack app’s Basic Information. Confirm this subscription in Runtap, then use its callback URL as the Events API Request URL. Subscribe to the message event for the conversation’s type and invite the bot to the channel." },
      async verify({ request, secret }) {
        const signature = request.headers.get("x-slack-signature");
        const timestamp = request.headers.get("x-slack-request-timestamp");
        if (!secret || !signature || !/^v0=[a-f0-9]{64}$/.test(signature) || !timestamp || !/^\d+$/.test(timestamp)) return false;
        if (Math.abs(Date.now() - Number(timestamp) * 1000) > 5 * 60 * 1000) return false;
        const bytes = Uint8Array.from(signature.slice(3).match(/.{2}/g) ?? [], byte => Number.parseInt(byte, 16));
        const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
        const prefix = new TextEncoder().encode(`v0:${timestamp}:`);
        const body = new Uint8Array(await request.arrayBuffer());
        const message = new Uint8Array(prefix.length + body.length);
        message.set(prefix);
        message.set(body, prefix.length);
        return crypto.subtle.verify("HMAC", key, bytes, message);
      },
      async handle(ctx, { request, config }) {
        const raw = await request.json() as { type?: string; challenge?: string; event_id?: string; event?: { type?: string; channel?: string; ts?: string; user?: string; subtype?: string; bot_id?: string } };
        if (raw.type === "url_verification" && typeof raw.challenge === "string") return Response.json({ challenge: raw.challenge });
        const message = raw.event;
        if (raw.type === "event_callback" && raw.event_id && message?.type === "message" && message.channel === config.channel && !message.subtype && !message.bot_id) {
          await ctx.emit("channel_message", { id: raw.event_id, type: message.type, channel: config.channel, ...(message.ts ? { ts: message.ts } : {}), ...(message.user ? { user: message.user } : {}) }, { channel: config.channel });
        }
        return new Response(null, { status: 204 });
      },
    }),
  },
  skills: {
    coordination: { description: "Find a conversation and follow up in Slack", tools: ["list_conversations", "get_conversation", "list_messages", "get_message_permalink", "post_message"], instructions: "Post to a known conversation ID directly. Otherwise use list_conversations with the channel name. Follow nextCursor to the end and ask if multiple IDs match. Use the root message timestamp as threadTs to post a reply. Prefer explicit links and turn off previews when sharing incident and issue references." },
  },
  tools: {
    list_conversations: {
      network: { accounts: ["slack"] },
      readOnly: true, description: "Find Slack conversation IDs by exact channel name or list visible conversations. Follow nextCursor even on empty pages. Private channels require bot membership.",
      input: object({
        ...page, name: text("Exact channel name, e.g. #ops"),
        types: { type: "string", enum: ["public_channel", "private_channel", "im"] },
      }, []),
      async run(ctx, { cursor, limit = 100, types = "public_channel", name }) {
        const target = name?.trim().replace(/^#/, "").toLowerCase();
        if (target === "") throw new ProviderError(400, "Provide a channel name or omit it to list conversations.");
        const result = await slack<{ channels: { name?: string; name_normalized?: string }[] }>(
          ctx.account("slack"), "conversations.list", { cursor, limit, types, exclude_archived: true });
        const items = target ? result.channels.filter(c => (c.name_normalized ?? c.name)?.toLowerCase() === target) : result.channels;
        return paged(items, result);
      },
    },
    get_conversation: {
      network: { accounts: ["slack"] },
      readOnly: true, description: "Get the name, topic, purpose and access details for a conversation ID.",
      input: object({ channel }, ["channel"]),
      async run(ctx, input) {
        return (await slack<{ channel: unknown }>(ctx.account("slack"), "conversations.info", input)).channel;
      },
    },
    list_messages: {
      network: { accounts: ["slack"] },
      readOnly: true, description: "Read a page of recent top-level messages in a conversation the token can access.",
      input: object({ channel, ...historyPage, oldest: timestamp, latest: timestamp }, ["channel"]),
      async run(ctx, { limit = 15, ...input }) {
        const result = await slack<{ messages: unknown[] }>(ctx.account("slack"), "conversations.history", { ...input, limit });
        return paged(result.messages, result);
      },
    },
    list_thread_replies: {
      network: { accounts: ["slack"] },
      readOnly: true, description: "Read replies in a direct-message thread accessible to the installed Slack bot.",
      input: object({ channel, ts: timestamp, ...historyPage }, ["channel", "ts"]),
      async run(ctx, { limit = 15, ...input }) {
        const result = await slack<{ messages: unknown[] }>(ctx.account("slack"), "conversations.replies", { ...input, limit });
        return paged(result.messages, result);
      },
    },
    get_message_permalink: {
      network: { accounts: ["slack"] },
      readOnly: true, description: "Turn a conversation ID and message timestamp into a shareable Slack link.",
      input: object({ channel, ts: timestamp }, ["channel", "ts"]),
      async run(ctx, { channel, ts }) {
        return { url: (await slack<{ permalink: string }>(ctx.account("slack"), "chat.getPermalink", { channel, message_ts: ts })).permalink };
      },
    },
    get_user: {
      network: { accounts: ["slack"] },
      readOnly: true, description: "Look up a Slack member by user ID to resolve their name and mention.",
      input: object({ user: text("Slack user ID", 32) }, ["user"]),
      async run(ctx, input) {
        return (await slack<{ user: unknown }>(ctx.account("slack"), "users.info", input)).user;
      },
    },
    post_message: {
      network: { accounts: ["publishing"] },
      approval: true, description: "Send a Slack message to a conversation or reply in a thread." + sent,
      input: object({ channel, text: text("Message text in Slack mrkdwn", 4000), threadTs: timestamp }, ["channel", "text"]),
      async run(ctx, { channel, text, threadTs }) {
        const result = await slack<{ channel: string; ts: string }>(ctx.account("publishing"), "chat.postMessage", {
          channel, text, thread_ts: threadTs, unfurl_links: false, unfurl_media: false,
        }, true);
        return { channel: result.channel, ts: result.ts };
      },
    },
    update_message: {
      network: { accounts: ["publishing"] },
      approval: true, description: "Replace the text of a message posted by the connected Slack identity." + sent,
      input: object({ channel, ts: timestamp, text: text("Replacement text in Slack mrkdwn", 4000) }, ["channel", "ts", "text"]),
      async run(ctx, input) {
        const result = await slack<{ channel: string; ts: string }>(ctx.account("publishing"), "chat.update", input, true);
        return { channel: result.channel, ts: result.ts };
      },
    },
    add_reaction: {
      network: { accounts: ["reactions"] },
      approval: true, description: "Add an emoji reaction to a message." + sent,
      input: object({ channel, ts: timestamp, name: text("Emoji name without colons", 100) }, ["channel", "ts", "name"]),
      async run(ctx, { ts, ...input }) {
        await slack(ctx.account("reactions"), "reactions.add", { ...input, timestamp: ts }, true);
        return { added: true };
      },
    },
  },
});
