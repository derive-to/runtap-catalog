import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, writeFile, mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { publish } from "../scripts/build.mjs";
import { makeRelease } from "../scripts/release.mjs";

test("a standalone app release contains its helpers and has a stable content address", async t => {
  const root = await mkdtemp(join(tmpdir(), "catalog-"));
  t.after(() => rm(root,{recursive:true,force:true}));
  const output = join(root, "site");
  const dir = join(root, "sample");
  await mkdir(dir);
  const meta = {id:"sample",title:"Sample",description:"Read a number.",version:"1.0.0",onboarding:"Run read."};
  await writeFile(join(dir, "integration.json"),JSON.stringify(meta));
  await writeFile(join(dir,"app.ts"),'import {defineApp} from "@runtap/sdk";import {n} from "../shared.ts";export default defineApp({tools:{read:{input:{type:"object"},readOnly:true,run:()=>n}}});');
  const release = () => publish(root, output, ["sample"]);
  await writeFile(join(root,"shared.ts"),"export const n=42;");
  const first = await release();
  assert.deepEqual(await release(),first);
  const file = first[0].files[0];
  const bytes = await readFile(join(output,file.source));
  assert.equal(bytes.length,file.size);
  assert.equal(createHash("sha256").update(bytes).digest("hex"),file.sha256);
  assert.match(bytes.toString(),/from "@runtap\/sdk"/);
  assert.doesNotMatch(bytes.toString(),/from "\.\./);
  await writeFile(join(root,"shared.ts"),"export const n=43;");
  await writeFile(join(dir,"integration.json"),JSON.stringify({...meta,version:"1.0.1"}));
  const next = await release();
  assert.notEqual(next[0].files[0].sha256,file.sha256);
  assert.deepEqual(await readFile(join(output,file.source)),bytes);
  await assert.rejects(publish(root, output, ["../other"]), /Invalid integration/);
  assert.deepEqual(JSON.parse(await readFile(join(output,"index.json"))).apps,next);
});

const readListing = { capabilities: ["read"], without_account: ["read"] };
const readSource = `import { defineApp } from "@runtap/sdk";
  import { example } from "../../shared.ts";
  export default defineApp({ tools: {
    read: { readOnly: true, input: { type: "object" }, run: () => example },
  } });`;

async function sampleCatalog(t, listing = {}) {
  const temp = await mkdtemp(join(tmpdir(), "catalog-release-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, "integrations");
  const metadata = { title: "Test", description: "Test source", version: "1.0.0", onboarding: "Use the tool.", docs: ["https://example.com/docs"] };
  await writeFile(join(temp, "shared.ts"), "export const example = 7;");
  const meta = (id, changes) => writeFile(join(root, id, "integration.json"), JSON.stringify({ ...metadata, id, ...listing, ...changes }));
  const app = async (id, changes = {}, source = readSource) => {
    await mkdir(join(root, id), { recursive: true });
    await meta(id, changes);
    await writeFile(join(root, id, "app.ts"), source);
  };
  return { temp, root, meta, app };
}

test("compares explicit baselines and rejects shared-bundle, metadata and version changes", async t => {
  const { root, temp, meta, app } = await sampleCatalog(t);
  await app("sample");
  const previous = join(temp, "previous");
  await publish(root, previous);
  const baselines = [join(previous, "release-manifest.json")];
  const output = join(temp, "next");
  const compare = () => publish(root, output, [], { baselines });
  const first = await compare();
  await meta("sample", { docs: ["https://example.com/updated"] });
  await assert.rejects(compare, /must bump its version above 1.0.0/);
  await meta("sample", {});
  await writeFile(join(temp, "shared.ts"), "export const example = 8;");
  await assert.rejects(compare, /must bump its version above 1.0.0/);
  assert.deepEqual(JSON.parse(await readFile(join(output, "index.json"))).apps, first);
  await meta("sample", { version: "0.9.9" });
  await assert.rejects(compare, /must bump its version above 1.0.0/);
  await meta("sample", { version: "1.0.1" });
  assert.equal((await compare())[0].release, "1.0.1");
});

test("merges selected updates and preserves release history for removed app IDs", async t => {
  const { root, temp, meta, app } = await sampleCatalog(t, readListing);
  await app("alpha");
  await app("bravo");
  const previous = join(temp, "previous");
  const prior = await publish(root, previous);
  const next = join(temp, "next");
  const previousManifest = join(previous, "release-manifest.json");
  const merge = () => publish(root, next, ["alpha"], {
    baselines: [previousManifest], mergeFrom: join(previous, "index.json"),
  });
  await meta("alpha", { version: "1.0.1", capabilities: ["read", "removed"] });
  await assert.rejects(merge, /capabilities.*removed/);
  await assert.rejects(readFile(join(next, "index.json")), { code: "ENOENT" });
  await assert.rejects(readFile(join(next, "release-manifest.json")), { code: "ENOENT" });
  await meta("alpha", { version: "1.0.1" });
  const merged = await merge();
  assert.equal(merged[0].release, "1.0.1");
  assert.deepEqual(merged[1], prior[1]);
  assert.deepEqual(await readFile(join(next, prior[1].files[0].source)),
    await readFile(join(previous, prior[1].files[0].source)));
  await rm(join(root, "bravo"), { recursive: true });
  const removed = join(temp, "removed");
  assert.deepEqual((await publish(root, removed, [], { baselines: [previousManifest] })).map(app => app.id), ["alpha"]);
  await app("bravo", {}, readSource.replace("=> example", "=> example + 1"));
  await assert.rejects(publish(root, next, [], { baselines: [join(removed, "release-manifest.json")] }),
    /bravo must bump its version above 1.0.0/);
});

test("rejects reserved app IDs and invalid tenant configurations", async t => {
  const { root, temp, meta, app } = await sampleCatalog(t);
  const output = join(temp, "site");
  await app("ledger");
  await assert.rejects(publish(root, output, ["ledger"]), /Invalid integration ID/);
  await app("sample", { configuration: { label: "Tenant", choices: ["https://tenant.example/"] } },
    'export default "https://tenant.invalid";');
  for (const choices of [["https://tenant.example/"], ["https://127.0.0.1"], ["https://tenant.example:444"], ["http://tenant.example"]]) {
    await meta("sample", { configuration: { label: "Tenant", choices } });
    await assert.rejects(publish(root, output, ["sample"]), /invalid configuration/);
  }
  await meta("sample", { configuration: { label: "Tenant", choices: ["https://tenant.example"] } });
  assert.equal((await publish(root, output, ["sample"]))[0].configuration.choices[0], "https://tenant.example");
});

test("curation belongs to the catalog and leaves installed releases unchanged", async t => {
  const { root, temp, app } = await sampleCatalog(t, readListing);
  await app("alpha");
  await app("bravo");
  const output = join(temp, "site");
  const baselines = [join(output, "release-manifest.json")];
  const [alpha, bravo] = await publish(root, output);
  const index = async () => JSON.parse(await readFile(join(output, "index.json"), "utf8"));
  assert.equal((await index()).version, 1);
  const write = categories => writeFile(join(root, "catalog.json"), JSON.stringify({ featured: ["bravo"], categories }));
  const categories = { alpha: "Team chat", bravo: "Spreadsheets" };
  await write(categories);
  assert.deepEqual(await publish(root, output, [], { baselines }), [bravo, alpha]);
  assert.equal((await index()).version, 2);
  assert.deepEqual((await index()).categories, categories);
  const merged = join(temp, "merged");
  assert.deepEqual(await publish(root, merged, ["alpha"], { baselines, mergeFrom: join(output, "index.json") }), [bravo, alpha]);
  assert.deepEqual(JSON.parse(await readFile(join(merged, "index.json"), "utf8")), await index());
  for (const labels of [{}, "bad", { alpha: "  " }, { missing: "Chat" }]) {
    const invalid = join(temp, "invalid.json");
    await writeFile(invalid, JSON.stringify({ ...await index(), categories: labels }));
    await assert.rejects(publish(root, merged, ["alpha"], { baselines, mergeFrom: invalid }), /Invalid previous feed/);
  }
  await publish(root, output, ["bravo"]);
  assert.deepEqual((await index()).categories, { bravo: "Spreadsheets" });
  await write({ bravo: "Two\nlines" });
  await assert.rejects(publish(root, output), /category/);
  assert.deepEqual((await index()).categories, { bravo: "Spreadsheets" });
});

test("catalog archive bytes are portable across Python versions, platforms and source metadata", async t => {
  const temp = await mkdtemp(join(tmpdir(), "catalog-pack-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  await writeFile(join(temp, "index.json"), '{"version":1,"apps":[]}\n');
  await writeFile(join(temp, "app.ts"), "export const value = 42;\n", {mode:0o700});
  const archive = join(temp, "example.tar.gz");
  execFileSync("python3", ["-I", join(import.meta.dirname, "../scripts/pack.py"), temp, archive, "index.json", "app.ts"]);
  const hash = createHash("sha256").update(await readFile(archive)).digest("hex");
  assert.equal(hash, "e08c862c5590bd90130e29d837a1f0abcc89768e743e93ce11e6dbf88608cdf2");
});

for (const [field, tool, helper = ""] of [
  ["readOnly", "Object.assign({}, read, { readOnly: false })"],
  ["accounts", '{ ...read, network: Object.assign({}, { accounts: [] }, { accounts: ["api"] }) }'],
  ["read.readOnly", "make(false)", "function make(flag = true) { return { ...read, readOnly: flag }; }"],
  ["read.network.accounts", 'make(["api"])',
    "function make(slots: string[] = []) { return { ...read, network: { accounts: slots } }; }"],
]) {
  test("rejects ambiguous " + field + " overrides in an account-free listing", async t => {
    const { root, temp, app } = await sampleCatalog(t, readListing);
    await app("sample", {}, `import { defineApp } from "@runtap/sdk";
      const read = { readOnly: true, network: {}, input: { type: "object" }, run: () => 7 } as const;
      ${helper}
      export default defineApp({
        accounts: { api: { scope: "personal", origin: "https://api.example.com" } },
        tools: { read: ${tool} },
      });`);
    await assert.rejects(makeRelease(root, join(temp, "release"), { id: "first", initial: true }),
      new RegExp("cannot determine " + RegExp.escape(field)));
  });
}

test("publishes SDK-generated tools without inferring an account-free read", async t => {
  const { root, temp, app } = await sampleCatalog(t);
  await app("sample", { capabilities: ["status"] }, `import {defineApp,openApiTool} from "@runtap/sdk";
    const origin = "https://api.example.com";
    const spec = {openapi: "3.1.1", paths: {"/status": {get: {summary: "Get status"}}}};
    export default defineApp({
      publicOrigins: [origin],
      tools: { status: openApiTool(spec, {origin, path:"/status", method:"get"}) }
    });`);
  await makeRelease(root, join(temp, "release"), { id: "generated", initial: true });
});

test("checks previously released listings before carrying their bytes into a merge", async t => {
  const { root, temp, app } = await sampleCatalog(t, readListing);
  await app("alpha");
  await app("bravo", { capabilities: ["read", "removed"] });
  const previous = join(temp, "previous");
  await publish(root, previous);
  await rm(join(root, "bravo"), { recursive: true });
  const next = join(temp, "next");
  await assert.rejects(publish(root, next, ["alpha"], {
    baselines: [join(previous, "release-manifest.json")],
    mergeFrom: join(previous, "index.json"),
  }), /bravo.*capabilities.*removed/);
  await assert.rejects(readFile(join(next, "index.json")), { code: "ENOENT" });
});

test("requires complete declarations in release and merge paths", async t => {
  const { root, temp, app } = await sampleCatalog(t, readListing);
  const previous = join(temp, "previous");
  await app("sample");
  await publish(root, previous);
  const options = { baselines: [join(previous, "release-manifest.json")], mergeFrom: join(previous, "index.json") };
  const output = join(temp, "next");
  for (const [field, helper, value] of [
    ["tools", "function make(extra = {}) { return { read, ...extra }; }", "tools: make({write: read})"],
    ["read", "function make(extra = {}) { return { ...read, ...extra }; }", "tools: { read: make({readOnly: false}) }"],
    ["tools", "", 'tools: { read, ...["more"].reduce((acc, name) => ({...acc, [name]: read}), {}) }'],
    ["tools", "", 'tools: { read, [Number("12")]: read }'],
    ["accounts", "", 'accounts: {...["api"].reduce((acc, name) => ({...acc, [name]: api}), {})}, tools: { read }'],
    ["network", "function prepare(network = {}) { return { ...read, network }; }",
      'accounts: { api }, tools: { read: prepare({ accounts: ["api"] }) }'],
  ]) {
    await app("sample", { version: "1.0.1" }, `import {defineApp} from "@runtap/sdk";
      const read = {readOnly: true, input: {type:"object"}, run: () => 7};
      const api = {scope:"personal",origin:"https://api.example.com"};
      ${helper}
      export default defineApp({${value}});`);
    const problem = new RegExp("cannot determine .*" + field);
    await assert.rejects(makeRelease(root, output, { id: "test", initial: true }), problem, value);
    await assert.rejects(publish(root, output, ["sample"], options), problem, value);
    await assert.rejects(readFile(join(output, "index.json")), { code: "ENOENT" });
  }
});

test("archives an independent feed per app and a complete feed for the release", async t => {
  const { root, temp, app } = await sampleCatalog(t, readListing);
  await app("alpha");
  await app("bravo");
  const output = join(temp, "release");
  await assert.rejects(makeRelease(root, output, { id: "abcdef" }), /Provide release baseline/);
  const archives = await makeRelease(root, output, { id: "abcdef", initial: true });
  assert.deepEqual(archives, ["apps/alpha/1.0.0.tar.gz", "apps/bravo/1.0.0.tar.gz", "catalog-abcdef.tar.gz"]);
  const extract = (name, path) => execFileSync("tar", ["-xOzf", join(output, name), path]);
  for (const name of archives) {
    const { apps } = JSON.parse(extract(name, "index.json"));
    assert.deepEqual(apps.map(app => app.id), name.startsWith("catalog") ? ["alpha", "bravo"] : [name.split("/")[1]]);
    for (const app of apps) {
      for (const file of app.files) {
        const bytes = extract(name, file.source);
        assert.equal(bytes.length, file.size);
        assert.equal(createHash("sha256").update(bytes).digest("hex"), file.sha256);
      }
    }
  }
  const secondOutput = join(temp, "repeat");
  await makeRelease(root, secondOutput, { id: "abcdef", initial: true });
  for (const name of archives) {
    assert.deepEqual(await readFile(join(output, name)), await readFile(join(secondOutput, name)));
  }
  assert.match(await readFile(join(output, "SHA256SUMS"), "utf8"), /^[a-f0-9]{64}  release-manifest\.json$/m);
  await assert.rejects(makeRelease(root, output, { id: "abcdef", initial: true }), /already exists/);
});

test("uses a single release manifest format", async t => {
  const { root, temp, app } = await sampleCatalog(t);
  await app("sample");
  const previous = join(temp, "previous");
  await publish(root, previous);
  await assert.rejects(publish(root, join(temp, "output"), [], { baselines: [join(previous, "index.json")] }),
    /Invalid release baseline/);
});

test("rejects a partial merge that would leave a carried app older than its release history", async t => {
  const { root, temp, meta, app } = await sampleCatalog(t, readListing);
  await app("alpha");
  await app("bravo");
  const original = join(temp, "original");
  const newer = join(temp, "newer");
  const output = join(temp, "output");
  const firstManifest = join(original, "release-manifest.json");
  const newerManifest = join(newer, "release-manifest.json");
  await publish(root, original);
  await meta("bravo", { version: "1.1.0" });
  await publish(root, newer, [], { baselines: [firstManifest] });
  await meta("alpha", { version: "1.0.1" });
  const merge = { baselines: [firstManifest, newerManifest], mergeFrom: join(original, "index.json") };

  await assert.rejects(publish(root, output, ["alpha"], merge), /Carried app bravo must match its latest released version 1.1.0/);
  await assert.rejects(readFile(join(output, "index.json")), { code: "ENOENT" });

  const updated = await publish(root, output, ["alpha", "bravo"], merge);
  assert.deepEqual(updated.map(({ release }) => release), ["1.0.1", "1.1.0"]);
  const manifest = JSON.parse(await readFile(join(output, "release-manifest.json"), "utf8"));
  assert.deepEqual(manifest.releases.map(({ app }) => app), updated);
});

test("publishes only bounded path data and unique tool names for discovery", async t => {
  const { root, temp, meta, app } = await sampleCatalog(t);
  const path = { fill: "#1d5ccd", d: "M0 0L24 0L24 24Z" };
  const icon = { width: 24, height: 24, paths: [path] };
  await app("sample", { icon, capabilities: ["read"] });
  const publishSample = () => publish(root, join(temp, "out"));
  const [entry] = await publishSample();
  assert.deepEqual(entry.icon, icon);
  assert.deepEqual(entry.capabilities, ["read"]);
  const long = { ...path, d: "M0 0" + "L1 2".repeat(1500) };
  for (const invalid of [
    null, "<svg/>", { ...icon, width: 0 }, { ...icon, height: 513 }, { ...icon, width: 1.5 },
    { ...icon, style: "display:none" }, { ...icon, paths: [] }, { ...icon, paths: Array(9).fill(path) },
    { ...icon, paths: [{ ...path, d: 'M0 0"><script/>' }] },
    { ...icon, paths: [{ ...path, fill: "url(https://example.com)" }] },
    { ...icon, paths: [{ ...path, transform: "scale(2)" }] },
    { ...icon, paths: [{ ...path, d: long.d + long.d }] }, { ...icon, paths: [long, long, long] },
  ]) {
    await meta("sample", { icon: invalid });
    await assert.rejects(publishSample(), /invalid icon/);
  }
  for (const capabilities of [null, "read", [1], ["read","read"], ["read me"], [""], ["a".repeat(129)],
    Array.from({ length: 129 }, (_, i) => "read" + i)]) {
    await meta("sample", { capabilities });
    await assert.rejects(publishSample(), /invalid capabilities/);
  }
});
