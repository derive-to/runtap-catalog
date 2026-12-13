import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { create } from "../scripts/create.mjs";
import { feed, providers } from "../journeys/provider.mjs";
import { browserJson, cleanup, daemon, mcp } from "../journeys/runtime.mjs";

const exec = promisify(execFile);
const id = "helpdesk-status";
const tool = id + ".summarize_incidents";
const upstream = "https://status.runtap.test";
const expected = { total: 11, text: "3 open, 8 resolved" };
const input = { open: 3, resolved: 8 };

async function scaffold(directory) {
  const root = await create(id, join(directory, "external project"));
  const npm = (args) => exec("npm", args, { cwd: root });
  await npm(["install", "--offline", "--no-audit", "--no-fund"]);
  await npm(["test"]);
  const catalog = join(root, "dist");
  const release = async () => {
    await npm(["run", "check"]);
    await npm(["run", "build"]);
    const index = JSON.parse(await readFile(join(catalog, "index.json"), "utf8"));
    assert.deepEqual(index.apps.map(entry => entry.id), [id]);
    const file = index.apps[0].files[0];
    const source = await readFile(join(catalog, file.source));
    assert.equal(file.sha256, createHash("sha256").update(source).digest("hex"));
    assert.equal(file.size, source.length);
    return index.apps[0];
  };
  return { root, release, catalog, npm, source: join(root, "integrations", id) };
}

test("an external project scaffolds, tests and publishes independently", { timeout: 45000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "rt-author-"));
  try {
    await assert.rejects(create("ledger", join(directory,"reserved")), /reserved/);
    const { root, release, npm, source } = await scaffold(directory);
    const entry = await release();
    assert.equal(entry.release, "0.1.0");
    assert.deepEqual(entry.capabilities, ["summarize_incidents"]);
    assert.deepEqual(entry.without_account, entry.capabilities);
    await assert.rejects(create(id, root), { code: "EEXIST" });
    const first = join(directory, "first");
    const second = join(directory, "second");
    await npm(["run", "release", "--", "--initial", "--id", "first", "--output", first]);
    const firstArchive = join(first, "catalog-first.tar.gz");
    const { stdout } = await exec("tar", ["-xOzf", firstArchive, "index.json"]);
    assert.deepEqual(JSON.parse(stdout).apps, [entry]);

    const metadataPath = join(source, "integration.json");
    const metadata = JSON.parse(await readFile(metadataPath, "utf8"));
    metadata.description = "Prepare incident counts for a team update.";
    await writeFile(metadataPath, JSON.stringify(metadata));
    const next = () => npm(["run", "release", "--", "--baseline", join(first, "release-manifest.json"),
      "--id", "second", "--output", second]);
    await assert.rejects(next, { stderr: /must bump its version above 0\.1\.0/ });
    metadata.version = "0.1.1";
    await writeFile(metadataPath, JSON.stringify(metadata));
    await next();
    const updated = await exec("tar", ["-xOzf", join(second, "catalog-second.tar.gz"), "index.json"]);
    const [app] = JSON.parse(updated.stdout).apps;
    assert.equal(app.release, "0.1.1");
    assert.equal(app.description, metadata.description);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Runtap installs, reviews a new network permission, and removes an external release", {
  timeout: 90000,
  skip: !process.env.RUNTAP_FIXTURE_BIN && "Platform fixture executable is required",
}, async t => {
  const directory = await mkdtemp(join(tmpdir(), "rt-publish-"));
  let host, browser, provider, client;
  try {
    const { release, catalog, source } = await scaffold(directory);
    assert.equal((await release()).release, "0.1.0");
    const seen = [];
    provider = await providers(directory, catalog, {
      "status.runtap.test": ({ url, method, headers }) => {
        assert.equal(method, "GET");
        assert.equal(url.pathname, "/api/status");
        assert.equal(headers.authorization, undefined);
        seen.push(url.href);
        return { service: "Helpdesk" };
      },
    });
    host = await daemon(directory, provider);
    const { origin } = host;
    browser = await chromium.launch({ executablePath: process.env.RUNTAP_BROWSER_EXECUTABLE });
    const page = await browser.newPage();
    await page.goto(host.pairing);
    await page.getByRole("link", { name: "Connections", exact: true }).waitFor();
    const api = (path, method, data, status) => browserJson(page, origin, path, method, data, status);
    const app = "/api/apps/" + id;
    const listed = async () => {
      const [entry] = await api("/api/catalog?" + new URLSearchParams({ feed }));
      const selection = { id, entry: id, index_digest: entry.index_digest, feed };
      const { reviewed } = await api("/api/catalog/inspect","POST",selection);
      assert.match(reviewed,/^[a-f0-9]{64}$/);
      return {...selection,reviewed};
    };
    const first = await listed();
    await api("/api/catalog/install", "POST", {...first, reviewed:"0".repeat(64)},409);
    assert.deepEqual(await api("/api/apps"),[]);
    const installed = await api("/api/catalog/install", "POST", first);
    await api("/api/catalog/update","POST",{...first,active:installed.version.digest},409);
    const token = await api("/api/mcp/http-tokens", "POST", {
      tools: [{ app: id, tool: "summarize_incidents" }],
    });
    client = new Client({ name: "external-app-proof", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
      requestInit: { headers: { authorization: "Bearer " + token.token } },
    }));
    assert.deepEqual(await mcp(client, tool, input), expected);

    const appSource = join(source, "app.ts");
    const edited = (await readFile(appSource, "utf8"))
      .replace('  tools: {', `  publicOrigins: ["${upstream}"],\n  tools: {`)
      .replace('run(_context, { open, resolved }) {', `async run(context, { open, resolved }) {
        const response = await context.http.fetch("${upstream}/api/status");
        if (!response.ok) throw new Error("Status API returned HTTP " + response.status);
        const status = await response.json() as { service: string };`)
      .replace('text: open + " open', 'text: status.service + ": " + open + " open');
    await writeFile(appSource, edited);
    const path = join(source, "integration.json");
    const metadata = JSON.parse(await readFile(path, "utf8"));
    await writeFile(path, JSON.stringify({ ...metadata, version: "0.2.0" }));
    assert.equal((await release()).release, "0.2.0");

    const candidate = await listed();
    await api("/api/catalog/update","POST",{...candidate,active:"0".repeat(64)},409);
    await api("/api/catalog/update","POST",{...first,active:installed.version.digest},409);
    await api("/api/catalog/update","POST",{...candidate,active:installed.version.digest,reviewed:first.reviewed},409);
    assert.deepEqual(await mcp(client, tool, input), expected);
    const { review: staged } = await api("/api/catalog/update", "POST", {
      ...await listed(), active: installed.version.digest,
    }, 202);
    assert.ok(staged?.token, "The added HTTPS origin requires activation approval");
    assert.ok(staged.changes.some(change => change.action === "added" && change.name === upstream), JSON.stringify(staged.changes));
    assert.deepEqual(await mcp(client, tool, input), expected);
    assert.deepEqual(seen, [], "Staging the release grants no outbound access");
    const active = await api(app + "/activation-review", "POST", { token: staged.token });
    assert.equal(active.digest, staged.version.digest);
    assert.deepEqual(await mcp(client, tool, input), { total: 11, text: "Helpdesk: 3 open, 8 resolved" });
    assert.deepEqual(seen, [upstream + "/api/status"]);

    const indexPath = join(catalog, "index.json");
    const sameBytes = JSON.parse(await readFile(indexPath, "utf8"));
    sameBytes.apps[0].release = "0.2.1";
    await writeFile(indexPath, JSON.stringify(sameBytes));
    await page.goto(origin+"/catalog");
    await page.getByRole("button", { name: "Catalog sources", exact: true }).click();
    await page.getByRole("button",{name:"catalog.runtap.test",exact:true}).click();
    await page.getByRole("button",{name:"Review update"}).click();
    await page.getByRole("button",{name:"Update Helpdesk Status",exact:true}).click();
    await page.waitForURL(address => address.pathname === "/apps" && address.searchParams.get("app") === id);
    const [updated] = await api("/api/apps");
    assert.equal(updated.catalog.release,"0.2.1");
    assert.notEqual(updated.active.digest,active.digest);
    assert.equal(updated.active.source_revision,active.source_revision);
    await api(app, "DELETE");
    const remaining = await client.listTools();
    assert.ok(remaining.tools.every(item => item.name !== tool));
    await assert.rejects(client.callTool({ name: tool, arguments: input }), {
      code: -32602, message: /Tool is outside the agent grant/,
    });
    assert.equal(seen.length, 1, "Removed app cannot reach the provider");
    assert.deepEqual(provider.problems, []);
  } finally {
    for (const problem of provider?.problems ?? []) t.diagnostic(String(problem));
    await cleanup(directory, { client, browser, host, provider });
  }
});
