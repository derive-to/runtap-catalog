import { defineApp, type Broker } from "@runtap/sdk";
import { json, request, query, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://discord.com";
const root = origin + "/api/v10";
const channelId = text("Discord channel ID", 32);
const messageId = text("Discord message ID", 32);
const guildId = text("Discord server ID", 32);
const messages = (channel: string) => `${root}/channels/${segment(channel)}/messages`;
const noMentions = { parse: [], replied_user: false };

export default defineApp({
  name: "Discord",
  accounts: { discord: {
    origin, scope: "app", authorization: "Bot",
    async health({ account }: { account: Broker }) {
      return { displayName: (await request<{ username: string }>(account, root + "/users/@me")).username };
    },
  } },
  skills: { discussion: { description: "Read a Discord conversation and post a message", tools: ["list_servers", "list_channels", "list_messages", "post_message"], instructions: "Use string IDs for servers, channels and messages. Browse history by passing the oldest returned message ID as before. Discord mentions are disabled in posted messages." } },
  tools: {
    list_servers: {
      network: { accounts: ["discord"] },
      readOnly: true, description: "List servers that the installed Discord bot belongs to.",
      input: object({ after: guildId, limit: integer("Page size", 1, 200) }, []),
      async run(ctx, { after, limit = 50 }) {
        const items = await request<{ id: string }[]>(ctx.account("discord"), query(root + "/users/@me/guilds", { after, limit }));
        return { items, nextAfter: items.length === limit ? items.at(-1)?.id ?? null : null };
      },
    },
    list_channels: {
      network: { accounts: ["discord"] },
      readOnly: true, description: "List channels and categories in a Discord server.",
      input: object({ guildId }, ["guildId"]),
      run: (ctx, { guildId }) => request(ctx.account("discord"), root + `/guilds/${segment(guildId)}/channels`),
    },
    get_channel: {
      network: { accounts: ["discord"] },
      readOnly: true, description: "Read a channel or thread's name, parent, and type.",
      input: object({ channelId }, ["channelId"]),
      run: (ctx, { channelId }) => request(ctx.account("discord"), root + `/channels/${segment(channelId)}`),
    },
    list_messages: {
      network: { accounts: ["discord"] },
      readOnly: true, description: "Read a recent page of Discord messages. Pass nextBefore to browse older history.",
      input: object({ channelId, before: messageId, limit: integer("Page size", 1, 100) }, ["channelId"]),
      async run(ctx, { channelId, before, limit = 25 }) {
        const items = await request<{ id: string }[]>(ctx.account("discord"), query(messages(channelId), { before, limit }));
        return { items, nextBefore: items.length === limit ? items.at(-1)?.id ?? null : null };
      },
    },
    get_message: {
      network: { accounts: ["discord"] },
      readOnly: true, description: "Read a Discord message by channel and message ID.",
      input: object({ channelId, messageId }, ["channelId", "messageId"]),
      run: (ctx, { channelId, messageId }) => request(ctx.account("discord"), messages(channelId) + "/" + segment(messageId)),
    },
    post_message: {
      network: { accounts: ["discord"] },
      approval: true, description: "Send a message or reply as the Discord bot. No mention notifications are sent. Requires approval.",
      input: object({ channelId, text: text("Discord message text", 2000), replyTo: messageId }, ["channelId", "text"]),
      run: (ctx, { channelId, text, replyTo }) => request(ctx.account("discord"), messages(channelId), json("POST", {
        content: text, allowed_mentions: noMentions, message_reference: replyTo ? { message_id: replyTo, fail_if_not_exists: true } : undefined,
      })),
    },
    edit_message: {
      network: { accounts: ["discord"] },
      approval: true, description: "Replace a message previously posted by the Discord bot. Requires approval.",
      input: object({ channelId, messageId, text: text("Replacement text", 2000) }, ["channelId", "messageId", "text"]),
      run: (ctx, { channelId, messageId, text }) => request(ctx.account("discord"), messages(channelId) + "/" + segment(messageId), json("PATCH", { content: text, allowed_mentions: noMentions })),
    },
  },
});
