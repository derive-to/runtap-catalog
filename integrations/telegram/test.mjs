import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../../testing/fixture.mjs";

test("Telegram uses broker auth and preserves the exact destination and reply", async () => {
  const { call, app, requests } = await fixture(import.meta.url, ({ url }) => Response.json({
    ok: true, result: {
      "/getMe": {username:"fixture"}, "/getChat": {id:-101}, "/getChatMemberCount": 4,
      "/getChatAdministrators": [{status:"creator"}],
    }[url.pathname] ?? {chat:{id:-101}, message_id:15, text:"Ready"},
  }));
  assert.equal(app.accounts.bot.authorization, "path:bot");
  assert.equal((await call("get_bot")).username, "fixture");
  const chatId = "-101";
  assert.equal((await call("get_chat",{chatId})).id,-101);
  assert.deepEqual(await call("count_members",{chatId}),{count:4});
  assert.equal((await call("list_administrators",{chatId}))[0].status,"creator");
  assert.equal(app.tools.send_message.approval,true);
  assert.equal(app.tools.edit_message.approval,true);
  const sent = await call("send_message",{chatId,text:"Ready",replyTo:2,threadId:1});
  assert.deepEqual(sent,{chatId,text:"Ready",messageId:15});
  assert.deepEqual(JSON.parse(requests.at(-1).body),{chat_id:chatId,text:"Ready",message_thread_id:1,link_preview_options:{is_disabled:true},reply_parameters:{message_id:2,allow_sending_without_reply:false}});
  await call("edit_message",sent);
  assert.equal(requests.at(-1).url.pathname,"/editMessageText");
  assert.equal(JSON.parse(requests.at(-1).body).message_id,15);
  await assert.rejects(call("send_message",{chatId,text:"x".repeat(4097)}));
  assert.equal(requests.length,6);
});
