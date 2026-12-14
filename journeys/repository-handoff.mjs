import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import { publish } from "../scripts/build.mjs";

const exec = promisify(execFile);
const binaryPath = process.argv[2];
if (!binaryPath) throw new Error("Run node journeys/repository-handoff.mjs /path/to/runtap");
const binary = resolve(binaryPath);
const directory = await mkdtemp(join(tmpdir(), "runtap-handoff-"));
const profile = join(directory, "profile");
const catalog = join(directory, "catalog");
const slackProof = process.env.RUNTAP_SLACK_APPROVAL_PROOF === "1";
const runsProof = process.env.RUNTAP_JOB_PROOF === "1";
const run = (...args) => exec(binary, ["--profile", profile, ...args], { timeout: 30_000 });
const daemon = spawn(binary, ["--profile", profile, "serve"], { stdio: ["ignore", "pipe", "inherit"] });
const closed = once(daemon, "close");
closed.catch(() => {});
const output = createInterface({ input: daemon.stdout });
const client = new Client({ name: "Runtap repository handoff", version: "1.0.0" });

async function call(name, args) {
  const reply = await client.callTool({ name, arguments: args });
  assert.equal(reply.isError ?? false, false, name);
  return reply.structuredContent;
}

try {
  let pair;
  const startup = setTimeout(() => daemon.kill("SIGTERM"), 20_000);
  for await (const line of output) {
    if (line.startsWith("Pair ")) {
      pair = new URL(line.slice(5));
      break;
    }
  }
  clearTimeout(startup);
  assert.ok(pair, "Daemon did not print a pairing link");
  const origin = pair.origin;
  const auth = await fetch(origin + "/api/pair", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ token: new URLSearchParams(pair.hash.slice(1)).get("pair") }),
    signal: AbortSignal.timeout(6000),
  });
  assert.equal(auth.status, 204);
  const cookie = auth.headers.get("set-cookie").split(";")[0];
  const apps = await publish(fileURLToPath(new URL("../integrations", import.meta.url)), catalog,
    slackProof ? ["github", "slack"] : ["github"]);
  for (const app of apps) {
    await run("app", "create", app.id);
    const { stdout } = await run("app", "stage", app.id, join(catalog, app.files[0].source));
    const { revision } = JSON.parse(stdout);
    assert.ok(revision);
    await run("app", "publish", app.id, revision);
  }
  await run("app", "install", "ledger", "ledger");
  const issue = async (target, runs) => {
    const grants = await fetch(origin + "/api/mcp/stdio-grants", {
      method: "POST",
      headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        tools: [
          { app: "github", tool: "get_public_repository" },
          { app: "ledger", tool: "record" },
          { app: "ledger", tool: "list" },
          ...(slackProof ? [{ app: "slack", tool: "post_message" }] : []),
        ],
        ...(runs ? { permissions: runs } : {}),
      }),
      signal: AbortSignal.timeout(6000),
    });
    assert.equal(grants.status, 201);
    const grant = await grants.json();
    await target.connect(new StdioClientTransport({
      command: binary,
      args: ["--profile", profile, "stdio"],
      env: { RUNTAP_MCP_STDIO_TOKEN: grant.token },
    }));
    return grant.id;
  };
  await issue(client, runsProof ? { schedule: true, read: true } : undefined);
  const names = (await client.listTools()).tools.map(tool => tool.name);
  for (const name of ["github.get_public_repository", "ledger.record", "ledger.list"]) assert.ok(names.includes(name));

  const repository = await call("github.get_public_repository", { owner: "rust-lang", repo: "rust" });
  assert.equal(repository.fullName, "rust-lang/rust");
  assert.equal(repository.url, "https://github.com/rust-lang/rust");
  assert.ok(repository.defaultBranch);
  const note = { message: repository.fullName + " (" + repository.defaultBranch + ")" };
  const entry = await call("ledger.record", note);
  assert.equal(entry.saved, note.message);
  assert.deepEqual((await call("ledger.list", {})).notes, [{ id: entry.id, message: note.message }]);
  console.log("PASS live GitHub REST result saved to native Ledger through official MCP SDK stdio and read back");

  if (process.env.RUNTAP_TRACE_PROOF === "1") {
    const readActivity = path => fetch(origin + path, { headers: { Cookie: cookie }, signal: AbortSignal.timeout(6000) });
    const runs = await readActivity("/api/activity").then(res => res.json());
    const recorded = runs.find(run => run.app === "ledger" && run.tool === "record");
    const lookup = runs.find(run => run.app === "github" && run.tool === "get_public_repository");
    assert.ok(recorded && lookup);
    const ledgerTrace = await readActivity("/api/activity/" + recorded.id).then(res => res.json());
    const githubTrace = await readActivity("/api/activity/" + lookup.id).then(res => res.json());
    assert.match(ledgerTrace.trace.version, /^[a-f0-9]{64}$/);
    assert.equal(ledgerTrace.run.source, "mcp");
    assert.ok(ledgerTrace.trace.capabilities.some(span => span.operation === "database write" && span.completed));
    assert.ok(githubTrace.trace.capabilities.some(span => span.operation === "public HTTP" && span.completed));
    assert.ok(!JSON.stringify(ledgerTrace).includes(note.message));
    assert.ok(!JSON.stringify(githubTrace).includes(repository.url));
    assert.equal((await fetch(origin + "/api/activity/" + lookup.id)).status, 401);
    console.log("PASS trace inspection for live GitHub egress and Ledger storage without raw parameters or results");
  }

  const handoff = `
const repository = await tools.github.get_public_repository({owner:"rust-lang", repo:"rust"});
const entry = await tools.ledger.record({message:repository.fullName});
`;
  if (process.env.RUNTAP_COMPOSITION_PROOF === "1") {
    const reply = await call("__runtap.execute", {
      tools: ["github.get_public_repository", "ledger.record"],
      code: handoff + "return entry;",
    });
    assert.equal(reply.status, "completed");
    assert.equal(reply.result.saved, "rust-lang/rust");
    const notes = await call("ledger.list", {});
    assert.equal(notes.notes.length, 2);
    await assert.rejects(call("__runtap.execute", {
      tools: ["ledger.record", "ledger.not_granted"],
      code: 'await tools.ledger.record({message:"Must not run"});',
    }), /outside the agent grant/);
    assert.deepEqual(await call("ledger.list", {}), notes);
    console.log("PASS bounded code forwarded the live GitHub result and rejected the ungranted program before its first write");
  }
  if (slackProof) {
    const reply = await call("__runtap.execute", {
      tools: ["github.get_public_repository", "ledger.record", "slack.post_message"],
      code: handoff + 'return await tools.slack.post_message({channel:"C00000000", text:entry.saved});',
    });
    assert.equal(reply.status, "approval_required");
    assert.deepEqual(reply.calls, [
      { tool: "github.get_public_repository", status: "succeeded" },
      { tool: "ledger.record", status: "succeeded" },
      { tool: "slack.post_message", status: "outcome_unknown" },
    ]);
    const approvalId = reply.approval.approval_id;
    const pending = await fetch(origin + "/api/mcp/approvals", {
      headers: { Cookie: cookie }, signal: AbortSignal.timeout(6000),
    });
    const match = (await pending.json()).find(entry => entry.id === approvalId);
    assert.deepEqual(match.input, { channel: "C00000000", text: "rust-lang/rust" });
    assert.equal(match.state, "waiting");
    const denied = await fetch(origin + `/api/mcp/approvals/${approvalId}/deny`, {
      method: "POST", headers: { Origin: origin, Cookie: cookie }, signal: AbortSignal.timeout(6000),
    });
    assert.equal(denied.status, 204);
    assert.equal((await call("__runtap.approval", { approval_id: approvalId })).status, "denied");
    const stopped = await client.callTool({ name: "__runtap.resume", arguments: { id: reply.program_id } });
    assert.equal(stopped.isError, true);
    assert.match(stopped.structuredContent.error, /not approved/);
    console.log("PASS live GitHub to Ledger to native Slack approval with bound input and denied delivery");
  }

  if (runsProof) {
    assert.ok(names.includes("__runtap.schedule"));
    assert.ok(names.includes("__runtap.run"));
    const request = {
      tool: "ledger.record",
      arguments: { message: "Scheduled from the official MCP SDK" },
      due_at: Date.now() + 1000,
      approval_required: true,
    };
    const toolOnly = new Client({ name: "Tool-only grant", version: "1.0.0" });
    const anotherRunGrant = new Client({ name: "Separate run grant", version: "1.0.0" });
    try {
      await issue(toolOnly);
      await issue(anotherRunGrant, { schedule: true, read: true });
      const names = (await toolOnly.listTools()).tools.map(tool => tool.name);
      assert.ok(!names.includes("__runtap.schedule"));
      assert.ok(!names.includes("__runtap.run"));
      await assert.rejects(toolOnly.callTool({ name: "__runtap.schedule", arguments: request }), /outside the agent grant/);
      const schedule = await call("__runtap.schedule", request);
      const { id } = schedule.run;
      assert.equal(schedule.run.state, "awaiting_approval");
      assert.equal(schedule.approval_url, `${origin}/apps?app=ledger&view=runs&run=${id}`);
      const waiting = await call("__runtap.run", { id });
      assert.equal(waiting.approval_url, schedule.approval_url);
      assert.equal(waiting.run.state, "awaiting_approval");
      assert.equal(waiting.result, null);
      await assert.rejects(anotherRunGrant.callTool({ name: "__runtap.run", arguments: { id } }), /Run unavailable for this grant/);
      assert.ok(!(await call("ledger.list", {})).notes.some(({ message }) => message === request.arguments.message));

      const approvalPath = origin + `/api/apps/ledger/jobs/${id}`;
      const preview = await fetch(approvalPath + "/approval", {
        headers: { Origin: origin, Cookie: cookie }, signal: AbortSignal.timeout(6000),
      });
      assert.equal(preview.status, 200);
      const { token, input } = await preview.json();
      assert.deepEqual(input, request.arguments);
      const response = await fetch(approvalPath + "/approve", {
        method: "POST", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ token }), signal: AbortSignal.timeout(6000),
      });
      assert.equal(response.status, 204);
      let result;
      for (let attempt = 0; attempt < 30; attempt += 1) {
        result = await call("__runtap.run", { id });
        if (result.run.state === "completed") break;
        assert.ok(["pending", "claimed", "dispatched"].includes(result.run.state), JSON.stringify(result));
        await delay(250);
      }
      assert.equal(result.run.state, "completed");
      assert.ok(!Object.hasOwn(result, "approval_url"));
      assert.equal(result.result.saved, request.arguments.message);
      assert.ok((await call("ledger.list", {})).notes.some(entry => entry.id === result.result.id));
      console.log("PASS explicit run grants, exact-grant privacy, browser-authenticated approval, and scheduled result retrieval through the official MCP SDK");
    } finally {
      await Promise.all([toolOnly.close(), anotherRunGrant.close()]);
    }
  }

} finally {
  try {
    await client.close();
  } finally {
    daemon.kill("SIGTERM");
    try {
      await closed;
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}
