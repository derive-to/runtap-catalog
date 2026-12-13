import { defineApp, type Broker } from "@runtap/sdk";
import { json, request } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://api.telegram.org";
const chatId = text("Chat ID or @channelusername", 64);
const messageId = integer("Message ID", 1, 2147483647);
const content = text("Plain text", 4096);

async function call<T>(account: Broker, method: string, params?: object) {
  const reply = await request<{ ok: boolean; result: T }>(account, origin + "/" + method, params && json("POST", params));
  if (!reply.ok) throw new Error("Telegram rejected the request. Check the chat ID and bot permissions.");
  return reply.result;
}

type Bot = { username: string; id: number };
type Message = { message_id: number; chat: { id: number }; text: string };
async function message(account: Broker, method: string, params: object) {
  const result = await call<Message>(account, method, params);
  return { chatId: String(result.chat.id), messageId: result.message_id, text: result.text };
}

export default defineApp({
  name: "Telegram",
  accounts: { bot: {
    origin, scope: "app", authorization: "path:bot",
    async health({ account }: { account: Broker }) {
      return { displayName: "@" + (await call<Bot>(account, "getMe")).username };
    },
  } },
  skills: { publish: {
    description: "Publish or correct a Telegram announcement",
    tools: ["get_bot", "get_chat", "send_message", "edit_message"],
    instructions: "Confirm the chat identity before posting. Keep the returned chatId and messageId to reply or correct the post. Never retry a send with an unknown outcome automatically.",
  } },
  tools: {
    get_bot: {
      network: { accounts: ["bot"] },
      readOnly: true, description: "Identify the connected bot and its messaging capabilities.",
      input: object({}, []), run: ctx => call<Bot>(ctx.account("bot"), "getMe"),
    },
    get_chat: {
      network: { accounts: ["bot"] },
      readOnly: true, description: "Inspect chat details, type and permissions before sending.",
      input: object({ chatId }, ["chatId"]),
      run: (ctx, { chatId }) => call(ctx.account("bot"), "getChat", { chat_id: chatId }),
    },
    count_members: {
      network: { accounts: ["bot"] },
      readOnly: true, description: "Count the members of a Telegram chat.",
      input: object({ chatId }, ["chatId"]),
      async run(ctx, { chatId }) {
        return { count: await call<number>(ctx.account("bot"), "getChatMemberCount", { chat_id: chatId }) };
      },
    },
    list_administrators: {
      network: { accounts: ["bot"] },
      readOnly: true, description: "List chat administrators and their moderation permissions.",
      input: object({ chatId }, ["chatId"]),
      run: (ctx, { chatId }) => call(ctx.account("bot"), "getChatAdministrators", { chat_id: chatId }),
    },
    send_message: {
      network: { accounts: ["bot"] },
      approval: true, description: "Post plain text to a chat or reply to a specific message, without a link preview.",
      input: object({ chatId, text: content, replyTo: messageId, threadId: integer("Forum topic ID", 1, 2147483647) }, ["chatId", "text"]),
      run: (ctx, { chatId, text, replyTo, threadId }) => message(ctx.account("bot"), "sendMessage", {
        chat_id: chatId, text, message_thread_id: threadId, link_preview_options: { is_disabled: true },
        reply_parameters: replyTo ? { message_id: replyTo, allow_sending_without_reply: false } : undefined,
      }),
    },
    edit_message: {
      network: { accounts: ["bot"] },
      approval: true, description: "Replace the text of a message sent by this bot.",
      input: object({ chatId, messageId, text: content }, ["chatId", "messageId", "text"]),
      run: (ctx, { chatId, messageId, text }) => message(ctx.account("bot"), "editMessageText", {
        chat_id: chatId, message_id: messageId, text, link_preview_options: { is_disabled: true },
      }),
    },
  },
});
