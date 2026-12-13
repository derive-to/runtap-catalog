import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { publish } from "../scripts/build.mjs";
import { feed, providers } from "./provider.mjs";
import { browserJson, cleanup, daemon, openCatalog as browse } from "./runtime.mjs";

test("the entire feed is searchable and every release can be inspected without installing", {timeout: 180000}, async t => {
  const directory = await mkdtemp(join(tmpdir(),"rt-feed-"));
  const catalog = join(directory,"catalog");
  let host, provider, browser;
  try {
    const apps = await publish(fileURLToPath(new URL("../integrations",import.meta.url)),catalog);
    provider = await providers(directory,catalog);
    host = await daemon(directory,provider);
    browser = await chromium.launch({executablePath:process.env.RUNTAP_BROWSER_EXECUTABLE});
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(host.pairing);
    await browse(page);
    await page.getByLabel("Custom catalog URL").fill(feed);
    await page.getByRole("button",{name:"Load catalog"}).click();
    await page.getByRole("button",{name:"Install GitHub",exact:true}).waitFor();
    assert.equal(await page.locator("#catalog-list li").count(),apps.length);
    const evidence = process.env.RUNTAP_EVIDENCE;
    if (evidence) await page.screenshot({path:join(evidence,"browse.png")});
    await page.getByLabel("Search catalog").fill("GitHub");
    const inspect = page.waitForResponse(response =>
      new URL(response.url()).pathname === "/api/catalog/inspect" && response.request().method() === "POST",
      {timeout:30000});
    await page.getByRole("button",{name:"Install GitHub",exact:true}).click();
    const manifestResponse = await inspect;
    assert.ok(manifestResponse.ok(),await manifestResponse.text());
    await page.getByRole("button",{name:"Install GitHub",exact:true}).waitFor();
    if (evidence) await page.screenshot({path:join(evidence,"permissions.png"),fullPage:true});
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (evidence) await page.screenshot({path:join(evidence,"mobile.png")});
    const entries = await browserJson(page,host.origin,"/api/catalog?"+new URLSearchParams({feed}));
    const checked = {};
    for (const {id,index_digest,configuration,icon,capabilities,without_account} of entries) {
      const published = apps.find(app => app.id === id);
      assert.deepEqual(icon, published.icon, id);
      assert.deepEqual(capabilities, published.capabilities, id);
      const origin = configuration && (configuration.choices?.[0] ?? "https://team"+(configuration.suffix ?? ".example.org"));
      const manifest = await browserJson(page,host.origin,"/api/catalog/inspect","POST",{feed,id,entry:id,index_digest,origin});
      assert.ok(manifest.tools.length, id);
      assert.deepEqual(capabilities, manifest.tools.map(tool => tool.name).sort(), id);
      assert.deepEqual(without_account, published.without_account, id);
      const publicReads = manifest.tools.filter(tool => tool.readOnly &&
        !(tool.network?.accounts ?? Object.keys(manifest.accounts)).length);
      assert.deepEqual(without_account ?? [], publicReads.map(tool => tool.name).sort(), id);
      checked[id] = manifest;
    }
    assert.deepEqual(Object.keys(checked).sort(),apps.map(app=>app.id).sort());
    assert.deepEqual(await browserJson(page,host.origin,"/api/apps"),[]);
    if (evidence) await writeFile(join(evidence,"manifests.json"),JSON.stringify(checked,null,2));
    t.diagnostic("Inspected "+entries.length+" releases without creating an app.");
  } finally {
    await cleanup(directory,{browser,host,provider});
  }
});

test("discover by task, install and connect GitHub from the catalog", { timeout: 90000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "rt-discover-"));
  const catalog = join(directory, "catalog");
  let host, provider, browser;
  try {
    await publish(fileURLToPath(new URL("../integrations", import.meta.url)), catalog);
    provider = await providers(directory, catalog);
    host = await daemon(directory, provider);
    browser = await chromium.launch({ executablePath: process.env.RUNTAP_BROWSER_EXECUTABLE });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(15000);
    const button = name => page.getByRole("button", { name, exact: true });
    const link = name => page.getByRole("link", { name, exact: true });
    await page.goto(host.pairing);
    await browse(page);
    await page.getByLabel("Custom catalog URL").fill(feed);
    await button("Load catalog").click();
    await button("Install GitHub").waitFor();
    const search = page.getByLabel("Search catalog");
    for (const [query, service] of [
      ["send email", "Gmail"], ["calendar", "Google Calendar"], ["post message", "Slack"],
      ["get_pull_request", "GitHub"], ["pull requests", "GitHub"],
    ]) {
      await search.fill(query);
      await button("Install " + service).waitFor();
    }
    await button("Install GitHub").click();
    await button("Install GitHub").click();
    await page.waitForURL(url => url.searchParams.get("app") === "github");
    const openCatalog = async () => {
      await browse(page);
      await button(new URL(feed).hostname).click();
      await link("Open github").waitFor();
      await search.fill("github");
    };
    await openCatalog();
    await link("Connect account").click();
    await page.getByLabel("Account name", { exact: true }).fill("Fixture");
    await page.getByLabel("Provider access token").fill("fixture-github");
    const writes = [];
    page.on("request", r => {
      if (r.method() !== "GET" && /\/api\/(accounts|apps\/github\/accounts\/github)$/.test(r.url()))
        writes.push([r.method(),new URL(r.url()).pathname]);
    });
    await button("Connect account").press("Enter");
    await page.getByText("Signed in as sam", { exact: true }).waitFor();
    assert.deepEqual(writes, [["POST","/api/apps/github/accounts/github"]]);
    const identity = await browserJson(page,host.origin,"/api/apps/github/accounts/github");
    assert.equal(identity.label, "Fixture");
    assert.equal((await browserJson(page,host.origin,"/api/accounts")).find(x => x.label === "Fixture").id, identity.id);
    await page.reload();
    await page.getByText("Signed in as sam", { exact: true }).waitFor();
    await openCatalog();
    await link("Connected").waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.env.RUNTAP_EVIDENCE) await page.screenshot({path:join(process.env.RUNTAP_EVIDENCE,"linked.png")});
    await link("Connected").click();
    await page.getByText("Signed in as sam", { exact: true }).waitFor();
    assert.deepEqual(provider.problems, []);
  } finally {
    await cleanup(directory, { browser, host, provider });
  }
});
