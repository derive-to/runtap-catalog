import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { publish } from "../scripts/build.mjs";
import gmail from "../integrations/gmail/integration.json" with { type: "json" };
import { feed as customFeed, providers } from "./provider.mjs";
import { browserJson, cleanup, daemon, mcp, until } from "./runtime.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const integrations = [
  ["github", "GitHub"], ["linear", "Linear"], ["slack", "Slack"], ["sentry", "Sentry"],
  ["google-calendar", "Google Calendar"], ["gmail", "Gmail"], ["notion", "Notion"], ["google-sheets", "Google Sheets"],
  ["microsoft-365", "Microsoft 365"],
];
const tools = [
  "github.get_issue", "linear.create_issue", "slack.post_message",
  "google-calendar.list_events", "gmail.create_draft", "gmail.send_draft", "notion.create_page",
  "sentry.get_issue", "github.create_issue", "google-sheets.read_report", "gmail.get_profile", "microsoft-365.send_message", "microsoft-365.get_profile", "slack.list_conversations", "linear.search_issues",
  "github.get_pull_request", "github.list_workflow_runs", "github.list_workflow_jobs",
];

async function install(page, origin, id, label, throughUi) {
  const feed = id === "gmail" ? "local" : customFeed;
  if (throughUi) {
    await page.goto(origin + "/catalog");
    await page.getByRole("button", { name: "Install Gmail", exact: true }).waitFor();
    await page.getByRole("button", { name: "Catalog sources", exact: true }).click();
    await page.getByLabel("Custom catalog URL").fill(feed);
    await page.getByRole("button", { name: "Load catalog", exact: true }).click();
    await page.getByText(feed, { exact: true }).waitFor();
    const inspect = page.waitForResponse(response =>
      new URL(response.url()).pathname === "/api/catalog/inspect" && response.request().method() === "POST",
      {timeout:30000});
    await page.getByRole("button", { name: "Install " + label, exact: true }).click();
    const manifestResponse = await inspect;
    assert.ok(manifestResponse.ok(),await manifestResponse.text());
    await page.getByRole("button", { name: "Install " + label, exact: true }).click();
    await page.waitForURL(address => address.pathname === "/apps" && address.searchParams.get("app") === id);
    await page.getByRole("heading", { name: label, exact: true }).waitFor();
    return;
  }
  const entries = await browserJson(page, origin, "/api/catalog?" + new URLSearchParams({ feed }));
  const entry = entries.find(entry => entry.id === id);
  assert.ok(entry?.index_digest, "Integration has a published catalog digest: " + id);
  const selection = {
    id, entry: id, index_digest: entry.index_digest, feed,
  };
  const { reviewed } = await browserJson(page, origin, "/api/catalog/inspect", "POST", selection);
  await browserJson(page, origin, "/api/catalog/install", "POST", { ...selection, reviewed });
}

function mockConsent(page, provider, user) {
  return page.route(url => provider.hosts.includes(url.hostname), async route => {
    try {
      await route.fulfill({ status: 302, headers: { location: provider.authorize(route.request().url(), user) } });
    } catch (error) {
      provider.problems.push(error);
      await route.abort();
    }
  });
}

async function memberWorkspace(browser, admin, origin, provider, name, width) {
  await admin.goto(origin + "/workspace");
  await admin.getByLabel("Name", { exact: true }).fill(name);
  await admin.getByRole("button", { name: "Create invitation" }).click();
  const link = await admin.locator("#invite-link").filter({ hasText: /^http:/ }).innerText();
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(12000);
  try {
    await mockConsent(page, provider, name);
    const click = label => page.getByRole("button", { name: label, exact: true }).click();
    await page.goto(link);
    for (const step of ["Accept invitation", "Continue to sign in", "Sign in"]) await click(step);
    await page.getByRole("link", { name: "Connections", exact: true }).waitFor();
    const { subject } = await browserJson(page, origin, "/api/session");
    await browserJson(admin, origin, "/api/apps/gmail/members/" + subject, "PUT", { role: "user" });
    await page.goto(origin + "/accounts");
    await page.getByRole("list", { name: "Installed integrations" }).getByRole("link", { name: /Gmail/i }).click();
    await page.getByRole("button", { name: "Connect Gmail", exact: true }).waitFor();
    const icon = page.locator(`#app-workspace svg[viewBox="0 0 ${gmail.icon.width} ${gmail.icon.height}"]`);
    await icon.waitFor();
    assert.deepEqual(await icon.locator("path").evaluateAll(paths => paths.map(path => ({
      d: path.getAttribute("d"), fill: path.getAttribute("fill"),
    }))), gmail.icon.paths);

    const purpose = page.getByLabel("Account purpose", { exact: true });
    assert.deepEqual(await purpose.locator("option").evaluateAll(options =>
      options.map(option => [option.value, option.label])), [
      ["google", "Read mail"],
      ["google_compose", "Draft and send mail"],
      ["google_organize", "Change message labels"],
    ]);
    assert.equal(await purpose.inputValue(), "google");
    async function checkMemberView(filename) {
      assert.doesNotMatch(await page.locator("body").innerText(), /oauth|client id|client secret|callback url|google web client|console|authentication method|set up for workspace/i);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      if (process.env.RUNTAP_EVIDENCE) {
        await page.screenshot({ path: join(process.env.RUNTAP_EVIDENCE, filename + "-" + width + ".png"), animations: "disabled", fullPage: true });
      }
    }
    await checkMemberView("gmail-member");
    await purpose.selectOption({ label: "Draft and send mail" });
    await page.getByRole("button", { name: "Copy setup link" }).waitFor();
    const setup = page.getByRole("link", { name: "this setup link" });
    assert.match(await setup.locator("..").innerText(), /Draft and send mail/);
    const setupUrl = origin + "/apps?app=gmail&view=access&purpose=google_compose";
    assert.equal(await setup.getAttribute("href"), setupUrl);
    assert.equal(await page.getByRole("button", { name: "Connect Gmail" }).count(), 0);
    await checkMemberView("gmail-member-private");
    await page.evaluate(() => {
      let copied;
      navigator.clipboard.writeText = async text => { copied = text; };
      navigator.clipboard.readText = async () => copied;
    });
    await click("Copy setup link");
    await page.getByRole("button", { name: "Copied", exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), setupUrl);
    await purpose.selectOption({ label: "Read mail" });
    await click("Connect Gmail");
    await page.getByText("Your account is connected.", { exact: true }).waitFor();
    await page.getByRole("link", { name: "Return to app access" }).click();
    await click("Tools");
    await page.getByLabel("Tool", {exact:true}).selectOption("get_profile");
    await click("Run tool");
    await page.getByText(name + "@example.com", { exact: true }).waitFor();
    const accounts = await browserJson(page, origin, "/api/accounts");
    assert.equal(accounts.length, 1);
    assert.equal(accounts[0].grants.length, 1);
    const compose = await browserJson(page, origin, "/api/apps/gmail/accounts/google_compose/authorize");
    assert.deepEqual(compose.clients, []);
    for (const app of ["github", "slack"]) {
      await browserJson(admin, origin, "/api/apps/" + app + "/members/" + subject, "PUT", { role: "user" });
    }
    await connectToken(page, origin, "github", "https://api.github.com", "fixture-github-" + name);
    return { mailbox: accounts[0].id, assignment: await readAssignment(page, origin, provider) };
  } finally { await page.close(); }
}

async function connectToken(page, origin, id, apiOrigin, token = "fixture-" + id) {
  const account = await browserJson(page, origin, "/api/accounts", "POST", {
    label: id + " fixture", origin: apiOrigin, token,
  });
  const app = "/api/apps/" + id + "/accounts/" + id;
  await browserJson(page, origin, app, "PUT", { account: account.id });
}

async function connectOAuth(page, origin, app, slot, species, label, accountId) {
  const path = "/api/apps/" + app + "/accounts/" + slot + "/authorize";
  const { version, configuration } = await browserJson(page, origin, path);
  assert.match(version, /^[a-f0-9]{64}$/);
  assert.match(configuration, /^[a-f0-9]{64}$/);
  if (species === "google" || (app === "slack" && slot === "slack")) {
    const params = new URLSearchParams({ app, view: "access", purpose: slot });
    await page.goto(origin + "/apps?" + params);
    const button = name => page.getByRole("button", { name, exact: true });
    const field = name => page.getByLabel(name, { exact: true });
    let action = "Continue to provider";
    let setup;
    if (species === "google") {
      const expected = await browserJson(page, origin, path);
      assert.deepEqual(expected.clients, []);
      assert.equal(await field("Client authentication").inputValue(), "client_secret_post");
      await button("Set up for workspace").click();
      const form = page.locator("#provider-client-form");
      await form.waitFor();
      assert.equal(await field("Provider callback URL").inputValue(), expected.redirect_uri);
      assert.equal(await field("Who can connect").inputValue(), "private");
      if (accountId) {
        assert.equal(await form.getByLabel("Client secret", { exact: true }).count(), 0);
        assert.equal(await form.getByLabel("Client ID", { exact: true }).count(), 0);
        setup = await field("Provider setup").inputValue();
        assert.ok(setup);
      } else {
        assert.equal(await field("Client authentication").inputValue(), "client_secret_post");
        await field("Client ID").fill("journey-google");
        await field("Client secret").fill("fixture-secret");
      }
      if (slot !== "google_compose") await field("Who can connect").selectOption("everyone");
      await button("Save setup").click();
      action = "Connect " + integrations.find(([id]) => id === app)[1];
      await button(action).waitFor();
      const { clients } = await browserJson(page, origin, "/api/provider-oauth/clients");
      assert.equal(clients.length, 1);
      const permissions = clients[0].access;
      const row = permissions.at(-1);
      assert.equal(permissions.length, clients[0].revision);
      assert.equal(row.resource, expected.origin);
      assert.equal(row.profile_origin, new URL(expected.profile_endpoint).origin);
      assert.deepEqual(row.scopes, expected.scopes);
      for (const use of permissions) {
        const compose = use.scopes.some(scope => scope.endsWith("/gmail.compose"));
        assert.equal(use.audience.type, compose ? "private" : "everyone");
        assert.notEqual(use.resource, row.profile_origin);
      }
      if (setup) assert.equal(clients[0].id, setup);
      setup = { id: clients[0].id, revision: clients[0].revision };
      if (accountId) await field("Account").selectOption(accountId);
      else {
        await page.getByText("Connection options", { exact: true }).click();
        await field("New account name").fill(label);
      }
    } else {
      await field("Client ID").fill("journey-slack");
      assert.equal(await field("Client authentication").inputValue(), "client_secret_basic");
      await field("Client secret").fill("fixture-secret");
      await field("Connection name").fill(label);
    }
    const post = page.waitForRequest(r => new URL(r.url()).pathname === path && r.method() === "POST");
    await button(action).click();
    const submitted = (await post).postDataJSON();
    assert.equal(submitted.version, version);
    assert.equal(submitted.configuration, configuration);
    if (setup) assert.deepEqual(submitted.client, setup);
    if (app === "slack") assert.deepEqual(submitted.bot.enabled, [slot]);
  } else {
    const { authorization_url } = await browserJson(page, origin, path, "POST", {
      version, configuration,
      ...(accountId ? { account_id: accountId } : { label }),
      client: {
        client_id: "journey-" + species, client_secret: "fixture-secret",
        authentication: species === "notion" ? "client_secret_basic" : "client_secret_post",
      },
    });
    await page.goto(authorization_url);
  }
  await page.getByText("Your account is connected.", { exact: true }).waitFor();
  const accounts = await browserJson(page, origin, "/api/accounts");
  const account = accounts.find(account => account.label === label);
  assert.ok(account?.id, "OAuth callback saved " + label);
  if (accountId) assert.equal(account.id, accountId);
  return account;
}

async function connectAgent(page, origin, names, permissions) {
  const token = await browserJson(page, origin, "/api/mcp/http-tokens", "POST", {
    tools: names.map(tool => { const [app, name] = tool.split("."); return { app, tool: name }; }),
    permissions,
  });
  const client = new Client({ name: "runtap-catalog-journeys", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
    requestInit: { headers: { authorization: "Bearer " + token.token } },
  }));
  return client;
}

async function readAssignment(page, origin, provider) {
  const names = [
    "github.get_public_repository", "github.list_repositories", "github.search_issues",
    "gmail.search_messages", "slack.list_conversations",
  ];
  const client = await connectAgent(page, origin, names);
  try {
    await assert.rejects(mcp(client, "github.list_repositories", { account: "another" }),
      error => error.data?.reason === "invalid_input");
    return await runProgram(client, page, provider, names, `
      const rust = await tools.call("github.get_public_repository", { owner: "rust-lang", repo: "rust" });
      const repos = await tools.call("github.list_repositories", {});
      const repo = repos.data.find(repo => repo.private);
      const q = "repo:" + repo.full_name + " is:issue is:open assignee:@me";
      const issue = (await tools.call("github.search_issues", { q })).data.items[0];
      const mail = await tools.call("gmail.search_messages", { query: 'subject:"' + issue.title + '"' });
      const name = issue.labels[0].name;
      let channels = await tools.call("slack.list_conversations", { name });
      while (!channels.items.length && channels.nextCursor) {
        channels = await tools.call("slack.list_conversations", { name, cursor: channels.nextCursor });
      }
      return { issue: issue.html_url, thread: mail.messages[0].threadId, channel: channels.items[0].id, stars: rust.stars };
    `, []);
  } finally { await client.close(); }
}

async function runProgram(client, page, provider, names, code, approvals) {
  const count = tool => provider.writes.filter(write => write.tool === tool).length;
  const expected = new Map(approvals.map(([tool]) => [tool, count(tool)]));
  let receipt = await mcp(client, "__runtap.execute", { tools: names, code });
  const id = receipt.program_id;
  assert.ok(id);
  for (const [tool, input, edit] of approvals) {
    assert.equal(receipt.status, "approval_required", JSON.stringify(receipt));
    const { approval_id, approval_url } = receipt.approval;
    const before = expected.get(tool);
    await page.goto(approval_url);
    const item = page.locator("#approval-" + approval_id);
    const proposal = item.getByRole("textbox", { name: "Input for " + tool, exact: true });
    const editor = item.getByText("Edit input as JSON", { exact: true });
    await editor.waitFor();
    if (!await proposal.isVisible()) await editor.click();
    const data = JSON.parse(await proposal.inputValue());
    for (const [key, expected] of Object.entries(input)) {
      if (typeof expected === "string" && !edit) assert.ok(data[key].includes(expected), JSON.stringify(data));
      else assert.deepEqual(data[key], expected);
    }
    if (edit) await proposal.fill(JSON.stringify({ ...data, ...edit }));
    assert.equal(count(tool), before, "Approval gates the provider write");
    await item.getByRole("button", { name: "Approve call", exact: true }).click();
    receipt = await until(async () => {
      await sleep(250);
      return mcp(client, "__runtap.resume", { id });
    }, value => value.status !== "running" && value.approval?.approval_id !== approval_id, "program continuation");
    assert.equal(count(tool), before + 1);
    expected.set(tool, before + 1);
  }
  assert.equal(receipt.status, "completed", JSON.stringify(receipt));
  return receipt.result;
}

test("published catalog workflows cross providers through MCP, Chromium and scheduled runs", { timeout: 240000 }, async t => {
  assert.ok(process.env.RUNTAP_FIXTURE_BIN, "Set RUNTAP_FIXTURE_BIN to the platform's catalog fixture test executable");
  assert.ok(process.env.RUNTAP_RUNNER_ASSETS, "Set RUNTAP_RUNNER_ASSETS to the verified runner asset directory");
  const directory = await mkdtemp(join(tmpdir(), "runtap-catalog-journey-"));
  const localCatalog = join(directory, "catalog");
  const remoteCatalog = join(directory, "custom-feed");
  let provider, host, browser, client;
  try {
    const source = join(root, "integrations");
    await publish(source, localCatalog, ["gmail"]);
    await publish(source, remoteCatalog, integrations.map(([id]) => id).filter(id => id !== "gmail"));
    provider = await providers(directory, remoteCatalog);
    host = await daemon(directory, provider, { localCatalog });
    const { origin } = host;
    browser = await chromium.launch({ executablePath: process.env.RUNTAP_BROWSER_EXECUTABLE });
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    await mockConsent(page, provider);
    await page.goto(host.pairing);
    await page.getByRole("link", { name: "Connections", exact: true }).waitFor();
    for (const [id, label] of integrations) await install(page, origin, id, label, id === "github");
    await connectToken(page, origin, "github", "https://api.github.com");
    await connectToken(page, origin, "sentry", "https://sentry.io");
    await connectOAuth(page, origin, "linear", "linear", "linear", "Linear fixture");
    await connectOAuth(page, origin, "linear", "publishing", "linear", "Linear publishing");
    const slack = await connectOAuth(page, origin, "slack", "slack", "slack", "Slack fixture");
    const publishing = await connectOAuth(page, origin, "slack", "publishing", "slack", slack.label, slack.id);
    assert.equal(publishing.grants.length, 2);
    const google = await connectOAuth(page, origin, "gmail", "google", "google", "Google fixture");
    await connectOAuth(page, origin, "google-calendar", "google", "google", google.label, google.id);
    await connectOAuth(page, origin, "gmail", "google_compose", "google", google.label, google.id);
    await connectOAuth(page, origin, "google-sheets", "google", "google", google.label, google.id);
    const accounts = await browserJson(page, origin, "/api/accounts");
    assert.equal(accounts.filter(account => account.label === google.label).length, 1);
    assert.equal(accounts.find(account => account.id === google.id).grants.length, 4);
    t.diagnostic("One provider registration, four Google grants, one personal account across Gmail, Calendar and Sheets.");
    await t.test("two members connect Gmail without provider setup and read their own GitHub issues and mail alongside shared Slack", async () => {
      const first = await memberWorkspace(browser, page, origin, provider, "marin", 390);
      const second = await memberWorkspace(browser, page, origin, provider, "drew", 1366);
      assert.equal(new Set([first.mailbox, second.mailbox, google.id]).size, 3);
      assert.deepEqual(first.assignment, {
        issue: "https://github.com/acme/billing/issues/31", thread: "thread-marin", channel: "C123", stars: 77,
      });
      assert.deepEqual(second.assignment, {
        issue: "https://github.com/acme/maps/issues/64", thread: "thread-drew", channel: "C123", stars: 77,
      });
      assert.deepEqual(provider.writes, []);
    });
    await connectOAuth(page, origin, "notion", "notion", "notion", "Notion fixture");

    const microsoft = await connectOAuth(page, origin, "microsoft-365", "microsoft", "microsoft", "Microsoft fixture");
    const microsoftSend = await connectOAuth(page, origin, "microsoft-365", "microsoft_send", "microsoft", microsoft.label, microsoft.id);
    assert.equal(microsoftSend.grants.length, 2);

    client = await connectAgent(page, origin, tools, { schedule: true, read: true, subscribe: false });
    const listed = await client.listTools();
    for (const name of tools) assert.ok(listed.tools.some(tool => tool.name === name), "Published MCP tool " + name);

    await t.test("GitHub CI triage identifies the failed job and step for the pull request commit", async () => {
      const repo = { owner: "acme", repo: "app" };
      const pull = await mcp(client, "github.get_pull_request", { ...repo, number: 12 });
      const runs = await mcp(client, "github.list_workflow_runs", { ...repo, headSha: pull.head.sha });
      const runId = runs.data.workflow_runs.find(run => run.conclusion === "failure")?.id;
      assert.equal(runId, 55);
      const { data: { jobs } } = await mcp(client, "github.list_workflow_jobs", { ...repo, runId });
      const failed = jobs.find(job => job.conclusion === "failure");
      assert.equal(failed?.html_url, "https://github.com/acme/app/actions/runs/55/job/23");
      assert.equal(failed.steps.find(step => step.conclusion === "failure")?.name, "Run tests");
      assert.equal(listed.tools.find(tool => tool.name === "github.list_workflow_jobs").annotations?.readOnlyHint, true);
    });

    await t.test("HTTP 200 application errors reach MCP as safe actionable categories", async () => {
      for (const [tool, input, reason] of [
        ["slack.list_conversations", {cursor:"denied"}, "provider_denied"],
        ["linear.search_issues", {term:"limited"}, "provider_rate_limited"],
      ]) {
        await assert.rejects(mcp(client,tool,input), error => {
          assert.equal(error.data?.reason,reason);
          assert.doesNotMatch(JSON.stringify(error),/private-diagnostic/);
          return true;
        });
      }
    });

    await t.test("provider input and rate errors retain their category without diagnostic text", async () => {
      await assert.rejects(mcp(client,"linear.search_issues",{term:"throttled"}), error => {
        assert.equal(error.data?.reason,"provider_rate_limited");
        assert.equal(error.data.retry_after_seconds,17);
        assert.doesNotMatch(JSON.stringify(error),/private-diagnostic/);
        return true;
      });
      const response = await page.request.post(origin + "/api/apps/slack/tools/list_conversations", {
        headers:{origin}, data:{cursor:"invalid"},
      });
      assert.equal(response.status(),400);
      const reply = await response.json();
      assert.match(reply.error,/input/);
      assert.doesNotMatch(JSON.stringify(reply),/private-diagnostic/);
    });

    await t.test("GitHub → Linear → Slack transfers issue identifiers through approvals", async () => {
      const name = "#Ops";
      const first = await mcp(client, "slack.list_conversations", { name });
      assert.deepEqual(first, { items: [], nextCursor: "next=" });
      const last = await mcp(client, "slack.list_conversations", { name, cursor: first.nextCursor });
      assert.deepEqual(last, { items: [{ id: "C123", name: "ops" }], nextCursor: null });
      const channel = last.items[0].id;
      const result = await runProgram(client, page, provider, tools.slice(0, 3), `
        const issue = await tools.call("github.get_issue", {owner:"acme",repo:"app",number:5});
        const tracked = await tools.call("linear.create_issue", {teamId:"team-1",title:issue.title,description:"Source: " + issue.html_url});
        const message = await tools.call("slack.post_message", {channel:${JSON.stringify(channel)},text:tracked.identifier + " " + tracked.url});
        return {source:issue.number, tracked:tracked.identifier, channel:message.channel};
      `, [
        ["linear.create_issue", { description: "github.com/acme/app/issues/5" }],
        ["slack.post_message", { channel, text: "ENG-5" }],
      ]);
      const sent = provider.writes.at(-1);
      assert.equal(sent.channel, channel);
      assert.equal(sent.text, "ENG-5 https://linear.app/acme/issue/ENG-5");
      assert.deepEqual(result, { source: 5, tracked: "ENG-5", channel: "C123" });
    });

    await t.test("Calendar → Gmail → Notion prepares a draft and records the approved send", async () => {
      const result = await runProgram(client, page, provider, tools.slice(3, 7), `
        const events = await tools.call("google-calendar.list_events", {timeMin:"2026-12-14T08:00:00Z",timeMax:"2026-12-14T18:00:00Z"});
        const event = events.items[0];
        const message = {to:["team@example.com"],cc:["owner@example.com"],bcc:["audit@example.com"],subject:event.summary,body:"Agenda for " + event.id};
        const draft = await tools.call("gmail.create_draft", message);
        const sent = await tools.call("gmail.send_draft", {draftId:draft.id,...message});
        const page = await tools.call("notion.create_page", {parentId:"notes",parentType:"page",title:event.summary,paragraphs:["Sent Gmail message " + sent.id]});
        return {event:event.id,draft:draft.id,sent:sent.id,page:page.id};
      `, [
        ["gmail.create_draft", { to: ["team@example.com"], subject: "Planning review" }],
        ["gmail.send_draft", {
          draftId: "draft-1", to: ["team@example.com"], cc: ["owner@example.com"], bcc: ["audit@example.com"],
          subject: "Planning review", body: "Agenda for planning-1",
        }, { body: "Agenda approved by the reviewer.", to: ["revised@example.com"] }],
        ["notion.create_page", { paragraphs: ["Sent Gmail message sent-1"] }],
      ]);
      assert.deepEqual(result, { event: "planning-1", draft: "draft-1", sent: "sent-1", page: "page-1" });
      assert.equal((await mcp(client, "gmail.get_profile", {})).historyId, "mailbox-history");
      assert.match(provider.writes.find(write => write.tool === "gmail.create_draft").mime, /To: team@example.com/);
      const mail = provider.writes.find(write => write.tool === "gmail.send_draft");
      assert.equal(mail.id, "draft-1");
      const [headers, content] = mail.mime.split("\r\n\r\n");
      assert.match(headers, /^To: revised@example\.com\r\nCc: owner@example\.com\r\nBcc: audit@example\.com\r\n/);
      const subject = [...headers.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map(([, word]) => Buffer.from(word, "base64").toString()).join("");
      assert.equal(subject, "Planning review");
      assert.equal(Buffer.from(content, "base64").toString(), "Agenda approved by the reviewer.");
      const note = provider.writes.find(write => write.tool === "notion.create_page");
      assert.equal(note.children[0].paragraph.rich_text[0].text.content, "Sent Gmail message sent-1");
    });

    await t.test("Sentry → GitHub → Linear carries the incident permalink through both issues", async () => {
      const result = await runProgram(client, page, provider, [tools[7], tools[8], tools[1]], `
        const incident = await tools.call("sentry.get_issue", {organization:"acme",issueId:"101"});
        const issue = await tools.call("github.create_issue", {owner:"acme",repo:"app",title:incident.title,body:"Incident: " + incident.permalink});
        const tracked = await tools.call("linear.create_issue", {teamId:"team-1",title:issue.title,description:issue.html_url + " / " + incident.permalink});
        return {incident:incident.id, github:issue.number, linear:tracked.identifier};
      `, [
        ["github.create_issue", { body: "sentry.io/organizations/acme/issues/101/" }],
        ["linear.create_issue", { description: "github.com/acme/app/issues/6" }],
      ]);
      assert.deepEqual(result, { incident: "101", github: 6, linear: "ENG-6" });
    });

    await t.test("scheduled Sheets → Slack uses the prior result in a browser-reviewed run", async () => {
      const path = "/api/apps/google-sheets/workflows";
      const scheduled = await browserJson(page, origin, path, "POST", {
        due_at: Date.now() + 2000, run_as: "personal",
        steps: [
          { tool: "read_report", input: { spreadsheetId: "metrics", range: "Week!A1:B3", title: "Weekly activity" } },
          { app_id: "slack", tool: "post_message", input: { channel: "C123" }, from_previous: { text: "/text" } },
        ],
      }, 201);
      const run = path + "/" + scheduled.id;
      const before = provider.writes.filter(write => write.tool === "slack.post_message").length;
      await until(() => browserJson(page, origin, run), workflow => workflow.steps[1]?.state === "awaiting_approval", "scheduled Slack proposal");
      assert.equal(provider.writes.filter(write => write.tool === "slack.post_message").length, before);
      await page.goto(origin + "/apps?app=google-sheets&view=runs");
      const section = page.getByRole("region", { name: "Workflows and webhooks" });
      await section.getByRole("button", { name: "Review input", exact: true }).click();
      await section.getByText("Prepared input", { exact: true }).waitFor();
      const prepared = section.locator(".approval-proposal");
      await prepared.getByText("Channel", { exact: true }).waitFor();
      await prepared.getByText("C123", { exact: true }).waitFor();
      await prepared.getByText("Exact JSON", { exact: true }).click();
      const proposal = JSON.parse(await section.locator(".approval-proposal pre").innerText());
      assert.deepEqual(await prepared.locator("dd").allTextContents(), [proposal.channel, proposal.text]);
      assert.equal(proposal.text, "Weekly activity\nTeam: Support · Tickets: 12\nTeam: Engineering · Tickets: 8");
      assert.equal(await section.getByRole("button", { name: "Approve", exact: true }).count(), 0);
      await section.getByRole("button", { name: "Approve step", exact: true }).click();
      await until(() => browserJson(page, origin, run), workflow => workflow.state === "completed", "scheduled workflow completion");
      const posts = provider.writes.filter(write => write.tool === "slack.post_message");
      assert.equal(posts.length, before + 1);
      assert.equal(posts.at(-1).text, proposal.text);
      const job = await browserJson(page, origin, "/api/apps/slack/jobs/" + scheduled.steps[1].id);
      assert.equal(job.result.channel, "C123");
    });

    await t.test("Microsoft 365 uses a separate send grant and submits only the reviewed message", async () => {
      const message = {
        to: ["team@example.com"], cc: ["owner@example.com"], bcc: ["audit@example.com"],
        subject: "Planning review", body: "Read the initial agenda.",
      };
      const approved = { body: "Read the revised agenda.", to: ["revised@example.com"] };
      const tool = "microsoft-365.send_message";
      const result = await runProgram(client, page, provider, [tool],
        `return await tools.call("${tool}", ${JSON.stringify(message)});`,
        [[tool, message, approved]]);
      assert.deepEqual(result, { accepted: true });
      const sent = provider.writes.find(write => write.tool === tool);
      assert.deepEqual(sent.message, {
        subject: message.subject, body: { contentType: "Text", content: approved.body },
        toRecipients: [{ emailAddress: { address: approved.to[0] } }],
        ccRecipients: [{ emailAddress: { address: message.cc[0] } }],
        bccRecipients: [{ emailAddress: { address: message.bcc[0] } }],
      });
      assert.equal((await mcp(client, "microsoft-365.get_profile", {})).id, "microsoft-identity");
    });

    await t.test("weekly digest outlives the agent and posts only the approved report", async () => {
      const base = "/api/apps/google-sheets";
      const posts = () => provider.writes.filter(write => write.tool === "slack.post_message");
      const before = posts().length;
      const series = await browserJson(page, origin, base + "/workflows", "POST", {
        due_at: Date.now() + 3000, every_seconds: 604800, run_as: "personal",
        steps: [
          { tool: "read_report", input: { spreadsheetId: "metrics", range: "Week!A1:B3", title: "Team digest" } },
          { app_id: "slack", tool: "post_message", input: { channel: "C123" }, from_previous: { text: "/text" } },
        ],
      }, 201);
      await client.close();
      client = undefined;
      const current = async () => (await browserJson(page, origin, base + "/schedules")).find(row => row.id === series.id);
      const waiting = await until(current, row => row.last_state === "awaiting_approval", "weekly digest");
      assert.equal(posts().length, before);
      await page.goto(origin + "/apps?app=google-sheets&view=runs");
      const plan = page.locator(".workflow-plan");
      await plan.getByRole("button", { name: "Review run input", exact: true }).click();
      const prepared = plan.locator(".approval-proposal");
      await prepared.getByText("Channel", { exact: true }).waitFor();
      await prepared.getByText("C123", { exact: true }).waitFor();
      await prepared.getByText("Exact JSON", { exact: true }).click();
      const proposal = JSON.parse(await plan.locator(".approval-proposal pre").innerText());
      assert.deepEqual(await prepared.locator("dd").allTextContents(), [proposal.channel, proposal.text]);
      assert.deepEqual(proposal, { channel: "C123", text: "Team digest\nTeam: Support · Tickets: 12\nTeam: Engineering · Tickets: 8" });
      assert.equal(await plan.getByRole("button", { name: "Approve run", exact: true }).count(), 0);
      await plan.getByRole("button", { name: "Approve step", exact: true }).click();
      const finished = await until(current, row => row.last_state === "completed", "weekly digest completion");
      assert.equal(finished.last_workflow, waiting.last_workflow);
      assert.equal(posts().length, before + 1);
      assert.equal(posts().at(-1).text, proposal.text);
      assert.equal(posts().at(-1).channel, proposal.channel);
      await browserJson(page, origin, base + "/schedules/" + series.id, "DELETE", undefined, 204);
    });

    await t.test("unlinking Gmail reading keeps the saved account and its other links", async () => {
      await page.goto(origin + "/apps?app=gmail&view=access&purpose=google");
      const picker = page.getByLabel("Connected account", { exact: true });
      await picker.locator("option:checked").filter({ hasText: google.label }).waitFor({ state: "attached" });
      await picker.selectOption({ label: "No account" });
      await page.getByText("Other account links stay in place.", { exact: false }).waitFor();
      await page.getByRole("button", { name: "Unlink account", exact: true }).click();
      await page.getByText("Account unlinked for “Read mail”. It’s still saved in Runtap.", { exact: true }).waitFor();
      const linked = (app, purpose) => browserJson(page, origin, "/api/apps/" + app + "/accounts/" + purpose);
      assert.equal(await linked("gmail", "google"), null);
      assert.equal((await linked("gmail", "google_compose")).id, google.id);
      assert.equal((await linked("google-calendar", "google")).id, google.id);
      assert.equal((await linked("google-sheets", "google")).id, google.id);
      assert.deepEqual((await browserJson(page, origin, "/api/accounts")).find(a => a.id === google.id),
        accounts.find(a => a.id === google.id));
    });

    assert.deepEqual(provider.problems, []);
  } finally {
    for (const problem of provider?.problems ?? []) t.diagnostic(String(problem));
    await cleanup(directory, { client, browser, host, provider });
  }
});
