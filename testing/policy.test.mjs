import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFile, readdir, readFile } from "node:fs/promises";
import { fixture } from "./fixture.mjs";

const normalizeLabel = value => value.trim().toLowerCase().replace(/[_\s-]+/g, " ");

const directory = new URL("../integrations/",import.meta.url);
for (const entry of await readdir(directory,{withFileTypes:true})) {
  if (!entry.isDirectory()) continue;
  const root = new URL(entry.name+"/",directory);
  test(entry.name+" declares its tools, access boundary and approval policies", async () => {
    const meta = JSON.parse(await readFile(new URL("integration.json",root),"utf8"));
    assert.equal(meta.id,entry.name);
    assert.ok(meta.docs.length && meta.docs.every(url=>new URL(url).protocol==="https:"));
    const {app} = await fixture(new URL("test.mjs",root),()=>assert.fail("Unexpected provider request"));
    assert.ok(Object.keys(app.tools).length);
    assert.deepEqual(meta.capabilities, Object.keys(app.tools).sort());
    assert.ok(meta.icon?.paths.length);
    if (process.env.RUNTAP_TOOL_LIST) {
      await appendFile(process.env.RUNTAP_TOOL_LIST,Object.keys(app.tools).map(name=>entry.name+"."+name+"\n").join(""));
    }
    for (const [name,tool] of Object.entries(app.tools)) {
      const accounts = tool.network?.accounts ?? (tool.network ? [] : Object.keys(app.accounts));
      const origins = tool.network?.publicOrigins ?? (tool.network ? [] : app.publicOrigins ?? []);
      assert.ok(accounts.length + origins.length <= 1, name + " should not request unrelated accounts");
      for (const slot of accounts) assert.ok(Object.hasOwn(app.accounts, slot), name + " unknown account " + slot);
      for (const origin of origins) assert.ok(app.publicOrigins?.includes(origin), name + " unknown origin");
      assert.ok(tool.description?.trim(),name);
      assert.equal(tool.input.type,"object",name);
      assert.equal(tool.input.additionalProperties,false,name);
      assert.notEqual(!!tool.readOnly,!!tool.approval,name+" must declare a read or a reviewed write");
    }
    for (const skill of Object.values(app.skills ?? {})) {
      for (const name of skill.tools) assert.ok(Object.hasOwn(app.tools,name),name);
    }
    const slots = Object.entries(app.accounts);
    const purposes = new Set();
    for (const [slot, account] of slots) {
      assert.ok(["personal","app"].includes(account.scope));
      assert.equal(new URL(account.origin).origin,account.origin);
      assert.equal(new URL(account.origin).protocol,"https:");
      if (slots.length > 1) {
        const { purpose } = account;
        assert.ok(purpose?.trim() && purpose.length <= 96, slot + " needs a short account purpose");
        assert.doesNotMatch(purpose, /[\p{Cc}\p{Cf}]/u, slot + " needs a plain-text purpose");
        const label = normalizeLabel(purpose);
        assert.notEqual(label, normalizeLabel(slot), slot + " needs a task description");
        assert.ok(!purposes.has(label), "Duplicate account purpose: " + purpose);
        purposes.add(label);
      }
    }
  });
}
