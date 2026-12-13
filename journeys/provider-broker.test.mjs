import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { publish } from "../scripts/build.mjs";
import { feed, providers } from "./provider.mjs";
import { browserJson, daemon, mcp, until } from "./runtime.mjs";

const integrations = ["github", "postgresql", "discord", "telegram"];
const tools = [
  "github.get_public_repository",
  "postgresql.list_rows",
  "postgresql.insert_row",
  "discord.get_channel",
];
const postgresOrigin = "https://postgres.runtap.test";
const fixtureSecrets = {
  postgres: "fixture-postgres-bearer",
  github: "fixture-github-personal-token",
  discord: "fixture-discord-bot",
  telegram: "741100100:fixture-telegram-bot",
};

const privateProviderDetail = "fixture provider diagnostics must remain private";
const providerFailures = [
  { id: "102", status: 429, header: "37", reason: "provider_rate_limited", retry: 37, message: /37 seconds/ },
  { id: "103", status: 410, header: "37", reason: "provider_gone", message: /full sync/i },
  { id: "104", status: 429, header: privateProviderDetail, reason: "provider_rate_limited", message: /retry later/i },
  { id: "105", status: 503, header: "11", reason: "provider_unavailable", retry: 11, message: /11 seconds/ },
  { id: "106", status: 429, header: "86401", reason: "provider_rate_limited", message: /retry later/i },
  { id: "107", status: 403, header: "19", dashboardStatus: 429, reason: "provider_rate_limited", retry: 19, message: /19 seconds/ },
  { id: "108", status: 403, header: privateProviderDetail, reason: "provider_denied", message: /denied/i },
  { id: "109", status: 403, header: "86401", dashboardStatus: 429, reason: "provider_rate_limited", message: /retry later/i },
];

async function link(page, origin, app, providerOrigin, token, pathPrefix, slot = app) {
  const account = await browserJson(page, origin, "/api/accounts", "POST", {
    label: app + " fixture",
    origin: providerOrigin,
    token,
    ...(pathPrefix ? { path_prefix: pathPrefix } : {}),
  });
  const endpoint = "/api/apps/" + app + "/accounts/" + slot;
  await browserJson(page, origin, endpoint, "PUT", { account: account.id });
  return endpoint + "/health/" + account.id;
}

test("installed catalog tools use the correct broker credential and metadata boundaries", { timeout: 120000 }, async t => {
  assert.ok(process.env.RUNTAP_FIXTURE_BIN, "Set RUNTAP_FIXTURE_BIN to the platform's catalog fixture test executable");
  assert.ok(process.env.RUNTAP_RUNNER_ASSETS, "Set RUNTAP_RUNNER_ASSETS to the verified runner asset directory");
  const directory = await mkdtemp(join(tmpdir(), "runtap-provider-broker-"));
  const catalog = join(directory, "catalog");
  const traffic = [];
  let provider, host, browser, client;
  try {
    await publish(fileURLToPath(new URL("../integrations", import.meta.url)), catalog, integrations);
    provider = await providers(directory, catalog, {
      "api.github.com": ({ url, method, headers }) => {
        assert.equal(method, "GET");
        assert.equal(url.pathname, "/repos/rust-lang/rust");
        assert.equal(headers.authorization, undefined);
        assert.equal(headers["x-github-api-version"], "2022-11-28");
        traffic.push("github");
        return { full_name: "rust-lang/rust", default_branch: "main", stargazers_count: 7 };
      },
      [new URL(postgresOrigin).hostname]: ({ url, method, headers, raw }) => {
        assert.equal(headers.authorization, "Bearer " + fixtureSecrets.postgres);
        assert.equal(url.pathname, "/work");
        assert.equal(url.searchParams.get("select"), "id,title");
        if (method === "GET") {
          traffic.push("postgres-read");
          assert.equal(url.searchParams.get("order"), "id.asc");
          return Response.json([{ id: 1, title: "Existing row" }], {
            headers: { "content-range": "0-0/1" },
          });
        }
        assert.equal(method, "POST");
        assert.equal(headers.prefer, "return=representation");
        assert.deepEqual(JSON.parse(raw), { title: "Approved row" });
        traffic.push("postgres-insert");
        return Response.json([{ id: 2, title: "Approved row" }], { status: 201 });
      },
      "discord.com": ({ url, method, headers }) => {
        assert.equal(method, "GET");
        assert.equal(headers.authorization, "Bot " + fixtureSecrets.discord);
        if (url.pathname === "/api/v10/channels/101") {
          traffic.push("discord-echo");
          return { id: "101", providerEcho: fixtureSecrets.discord };
        }
        const failure = providerFailures.find(item => url.pathname === "/api/v10/channels/" + item.id);
        if (failure) {
          return Response.json({ message: privateProviderDetail }, {
            status: failure.status, headers: { "Retry-After": failure.header },
          });
        }
        assert.equal(url.pathname, "/api/v10/channels/100");
        traffic.push("discord");
        return { id: "100", name: "general" };
      },
      "api.telegram.org": ({ url, method, headers }) => {
        assert.equal(method, "GET");
        assert.equal(url.pathname, "/bot" + fixtureSecrets.telegram + "/getMe");
        assert.equal(headers.authorization, undefined);
        traffic.push("telegram");
        return { ok: true, result: { id: 741100100, is_bot: true, first_name: "Fixture", username: "fixture_bot" } };
      },
    });
    host = await daemon(directory, provider);
    const { origin } = host;
    browser = await chromium.launch({ executablePath: process.env.RUNTAP_BROWSER_EXECUTABLE });
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    await page.goto(host.pairing);
    await page.getByRole("link", { name: "Connections", exact: true }).waitFor();
    const entries = await browserJson(page, origin, "/api/catalog?" + new URLSearchParams({ feed }));
    for (const id of integrations) {
      const entry = entries.find(entry => entry.id === id);
      assert.ok(entry?.index_digest);
      const selection = {
        id, entry: id, index_digest: entry.index_digest, feed,
        ...(id === "postgresql" ? { origin: postgresOrigin } : {}),
      };
      const { reviewed } = await browserJson(page, origin, "/api/catalog/inspect", "POST", selection);
      await browserJson(page, origin, "/api/catalog/install", "POST", { ...selection, reviewed });
    }
    await link(page, origin, "github", "https://api.github.com", fixtureSecrets.github);
    await link(page, origin, "postgresql", postgresOrigin, fixtureSecrets.postgres);
    await link(page, origin, "discord", "https://discord.com", fixtureSecrets.discord);
    const telegramHealth = await link(page, origin, "telegram", "https://api.telegram.org", fixtureSecrets.telegram, "bot", "bot");
    assert.equal((await browserJson(page, origin, telegramHealth, "POST")).state, "healthy");
    const token = await browserJson(page, origin, "/api/mcp/http-tokens", "POST", {
      tools: tools.map(tool => { const [app, name] = tool.split("."); return { app, tool: name }; }),
      permissions: { schedule: false, read: true, subscribe: false },
    });
    client = new Client({ name: "runtap-catalog-provider-broker", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
      requestInit: { headers: { authorization: "Bearer " + token.token } },
    }));
    const repo = await mcp(client, "github.get_public_repository", { owner: "rust-lang", repo: "rust" });
    assert.equal(repo.fullName, "rust-lang/rust");
    const channels = await mcp(client, "discord.get_channel", { channelId: "100" });
    assert.equal(channels.name, "general");
    await assert.rejects(mcp(client, "discord.get_channel", { channelId: "101" }), error =>
      error.data?.reason === "provider_unavailable" && !JSON.stringify(error).includes(fixtureSecrets.discord));
    for (const failure of providerFailures) {
      const input = { channelId: failure.id };
      await assert.rejects(mcp(client, "discord.get_channel", input), error => {
        assert.equal(error.data?.reason, failure.reason);
        assert.equal(error.data?.retry_after_seconds, failure.retry);
        assert.match(error.message, failure.message);
        assert.ok(!error.message.includes(privateProviderDetail));
        assert.ok(!JSON.stringify(error).includes(privateProviderDetail));
        return true;
      });
      const response = await page.request.post(origin + "/api/apps/discord/tools/get_channel", {
        headers: { origin }, data: input,
      });
      assert.equal(response.status(), failure.dashboardStatus ?? failure.status);
      assert.equal(response.headers()["retry-after"], failure.retry?.toString());
      const reply = await response.json();
      assert.match(reply.error, failure.message);
      assert.ok(!JSON.stringify(reply).includes(privateProviderDetail));
    }
    await page.goto(origin + "/apps?app=discord&view=tools");
    await page.getByLabel("Tool", { exact: true }).selectOption("get_channel");
    await page.getByLabel("Use JSON input").check();
    const toolError = page.locator("#tool-error");
    for (const [channelId, text] of [
      ["102", "The provider is rate limiting this tool. Retry after 37 seconds."],
      ["103", "The provider resource or cursor is gone. For incremental sync, start a full sync without the previous cursor."],
    ]) {
      await page.getByRole("textbox", { name: "Input JSON" }).fill(JSON.stringify({ channelId }));
      await page.getByRole("button", { name: "Run tool", exact: true }).click();
      await page.getByText(text, { exact: true }).waitFor();
      assert.equal(await toolError.textContent(), text);
    }
    const pageOfRows = await mcp(client, "postgresql.list_rows", {
      relation: "work", columns: ["id", "title"], orderBy: "id", limit: 1,
    });
    assert.deepEqual(pageOfRows, { items: [{ id: 1, title: "Existing row" }], nextOffset: null });

    const transfer = await mcp(client, "__runtap.execute", {
      tools: ["postgresql.insert_row"],
      code: 'return await tools.call("postgresql.insert_row", {relation:"work",columns:["id","title"],values:{title:"Approved row"}});',
    });
    assert.equal(transfer.status, "approval_required", JSON.stringify(transfer));
    assert.deepEqual(traffic, ["telegram", "github", "discord", "discord-echo", "postgres-read"]);
    await page.goto(transfer.approval.approval_url);
    await page.locator("#approval-" + transfer.approval.approval_id).getByRole("button", { name: "Approve call", exact: true }).click();
    const result = await until(() => mcp(client, "__runtap.resume", { id: transfer.program_id }),
      receipt => receipt.status === "completed", "approved PostgreSQL write");
    assert.deepEqual(result.result, { id: 2, title: "Approved row" });
    assert.deepEqual(traffic, ["telegram", "github", "discord", "discord-echo", "postgres-read", "postgres-insert"]);
    assert.deepEqual(provider.problems, []);
  } catch (error) {
    t.diagnostic("Provider operations observed: " + traffic.join(", "));
    throw error;
  } finally {
    for (const problem of provider?.problems ?? []) t.diagnostic(String(problem));
    await client?.close();
    await browser?.close();
    await host?.close();
    provider?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
