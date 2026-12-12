import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";

const directory = process.argv[2];
if (!directory) throw new Error("Provide the evidence directory from a passing npm run verify.");
const manifests = JSON.parse(await readFile(join(directory,"manifests.json"),"utf8"));
const calls = new Set((await readFile(join(directory,"contracts"),"utf8")).trim().split("\n"));
const integrations = await readdir("integrations", { withFileTypes: true });
assert.deepEqual(Object.keys(manifests).sort(), integrations.filter(d => d.isDirectory()).map(d => d.name).sort(),
  "Inspect every integration before generating the matrix.");
const summary = [], sections = [];
let tools = 0, reviewed = 0, exercised = 0;
for (const id of Object.keys(manifests).sort()) {
  const manifest = manifests[id];
  const meta = JSON.parse(await readFile("integrations/"+id+"/integration.json","utf8"));
  assert.deepEqual(meta.capabilities, manifest.tools.map(tool => tool.name).sort(), id + " must list its inspected tools");
  const writes = manifest.tools.filter(tool=>tool.approval).length;
  const direct = manifest.tools.filter(tool=>calls.has(id+"."+tool.name));
  assert.ok(direct.length,id+" needs a successful provider contract");
  const account = Object.entries(manifest.accounts).map(([name,a])=>
    name+" · "+a.scope+" · "+(a.oauth ? "OAuth" : a.authorization ?? "Bearer")).join(", ");
  const links = meta.docs.map((url,i)=>"[API "+(i+1)+"]("+url+")").join(" · ");
  summary.push("| ["+meta.title+"](#"+id+") | "+manifest.tools.length+" | "+writes+" | "+direct.length+" | "+account+" |");
  sections.push("## "+id,"",meta.description,"",meta.onboarding,"",links,"");
  for (const kind of ["skills","workflows","events","webhooks","schedules"]) {
    if (manifest[kind]) sections.push("**"+kind+"** "+Object.keys(manifest[kind]).join(", "),"");
  }
  sections.push("| Tool | Decision | Direct fixture | Purpose |","| --- | --- | --- | --- |");
  for (const tool of manifest.tools) {
    const ran = direct.includes(tool);
    const description = tool.description.replaceAll("|","\\|").replaceAll("\n"," ");
    sections.push("| `"+tool.name+"` | "+(tool.approval?"Approval":"Read")+" | "+(ran?"Passed":"—")+" | "+description+" |");
  }
  sections.push("");
  tools += manifest.tools.length;
  reviewed += writes;
  exercised += direct.length;
}
console.log([
  "# Integration verification", "",
  summary.length+" independently packaged apps · "+tools+" inspected tools · "+reviewed+" reviewed writes · "+exercised+" distinct handlers returning successfully through the direct fixture helper.", "",
  "The daemon inspected every published build. Direct fixture counts come from successful calls through the catalog test helper with synthetic API responses. A dash means no such receipt. It may have a separate journey or negative test. Inspected tools without handler evidence remain unverified at the provider boundary.", "",
  "The [workflow tests](../journeys/README.md) cover browser approvals, real MCP clients, signed-in accounts and scheduling against fixture services. [Broker checks](../journeys/provider-broker.test.mjs) cover Discord, GitHub, Telegram and PostgREST. The [live handoff](../journeys/repository-handoff.mjs) reads a public GitHub repository and saves it to Ledger. No other SaaS operation is marked live. PostgreSQL was also checked against a disposable PostgreSQL and PostgREST stack.", "",
  "| Integration | Tools | Approval | Direct fixture | Accounts |","| --- | ---: | ---: | ---: | --- |", ...summary,"", ...sections
].join("\n").trimEnd());
