import { build } from "esbuild";
import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";

const idPattern = /^[a-z][a-z0-9-]{0,63}$/;
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function displayText(value, max) {
  return typeof value === "string" && value.trim() && Buffer.byteLength(value) <= max && !/[\p{Cc}\p{Cf}]/u.test(value);
}

function httpsOrigin(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === value && !url.port
      && /^[a-z0-9.-]+$/.test(url.hostname) && !/^\d+(?:\.\d+){3}$/.test(url.hostname);
  } catch {
    return false;
  }
}

function validConfiguration(config) {
  if (!config || typeof config !== "object" || Array.isArray(config)
    || Object.keys(config).some(key => !["label", "suffix", "choices", "custom"].includes(key))) return false;
  const { label, suffix, choices = [], custom = false } = config;
  if (!displayText(label, 80) || !Array.isArray(choices) || typeof custom !== "boolean") return false;
  if (suffix !== undefined) return !custom && !choices.length && typeof suffix === "string"
    && suffix.startsWith(".") && httpsOrigin("https://example" + suffix);
  if (custom) return choices.length === 0;
  return choices.length >= 1 && choices.length <= 16 && choices.every(httpsOrigin);
}

function validIcon(icon) {
  const size = n => Number.isInteger(n) && n > 0 && n <= 512;
  if (!icon || !size(icon.width) || !size(icon.height) || Object.keys(icon).length !== 3
    || !Array.isArray(icon.paths) || !icon.paths.length || icon.paths.length > 8) return false;
  let bytes = 0;
  for (const path of icon.paths) {
    if (!path || Object.keys(path).length !== 2 || typeof path.fill !== "string"
      || !/^#[a-f0-9]{6}$/.test(path.fill) || typeof path.d !== "string" || path.d.length > 8192
      || !/^[Mm][MmZzLlHhVvCcSsQqTtAa0-9., +\-]+$/.test(path.d)) return false;
    bytes += path.d.length;
  }
  return bytes <= 16 * 1024;
}

function validateDiscovery({ id, icon, capabilities, without_account }) {
  if (without_account !== undefined && (!Array.isArray(without_account)
    || new Set(without_account).size !== without_account.length
    || without_account.some(name => !capabilities?.includes(name)))) {
    throw new Error(id + " must list account-free reads among its capabilities");
  }
  if (icon !== undefined && !validIcon(icon)) throw new Error(id + " has invalid icon");
  if (capabilities !== undefined && (!Array.isArray(capabilities) || capabilities.length > 128
    || new Set(capabilities).size !== capabilities.length
    || capabilities.some(name => typeof name !== "string" || !/^[a-zA-Z0-9._-]{1,128}$/.test(name)))) {
    throw new Error(id + " has invalid capabilities");
  }
}

function validCategories(categories) {
  return categories && typeof categories === "object" && !Array.isArray(categories)
    && Object.entries(categories).every(([id, name]) => idPattern.test(id) && displayText(name, 64));
}

async function previousFeed(path, replacementIds, baselines, history) {
  const index = JSON.parse(await readFile(path, "utf8"));
  const { categories = {} } = index;
  if (!Array.isArray(index.apps) || !validCategories(categories)
    || index.version !== (Object.keys(categories).length ? 2 : 1)
    || Object.keys(categories).some(id => !index.apps.some(app => app.id === id))) throw new Error("Invalid previous feed index.");
  const catalog = [];
  for (const app of index.apps) {
    if (!baselines.some(entries => entries.some(entry => isDeepStrictEqual(entry.app, app)))) {
      throw new Error("Previous feed entry has no matching released manifest: " + app.id);
    }
    if (replacementIds.includes(app.id)) continue;
    const latest = history.get(app.id).app;
    if (!isDeepStrictEqual(app, latest)) {
      throw new Error(`Carried app ${app.id} must match its latest released version ${latest.release}. Include it in the update.`);
    }
    if (!idPattern.test(app.id) || app.id === "ledger" || !versionPattern.test(app.release) || !Array.isArray(app.files)
      || app.files.length !== 1) throw new Error("Invalid previous feed entry.");
    const [file] = app.files;
    const source = `${app.id}/${app.release}/${file.sha256}/app.ts`;
    if (!/^[a-f0-9]{64}$/.test(file.sha256) || file.path !== "app.ts" || file.source !== source
      || !Number.isInteger(file.size) || file.size < 1 || file.size > 1024 * 1024) throw new Error("Invalid previous feed asset.");
    const asset = resolve(dirname(path), source);
    if ((await stat(asset)).size !== file.size) throw new Error("Previous feed asset size differs at " + source);
    const data = await readFile(asset);
    if (createHash("sha256").update(data).digest("hex") !== file.sha256) throw new Error("Previous feed asset checksum differs at " + source);
    catalog.push({ app, source, data });
  }
  return catalog;
}

function compareVersion(a, b) {
  const previous = b.split(".").map(BigInt);
  for (const [index, part] of a.split(".").map(BigInt).entries()) {
    if (part !== previous[index]) return part > previous[index] ? 1 : -1;
  }
  return 0;
}

export async function readBaseline(path) {
  const value = JSON.parse(await readFile(path, "utf8"));
  const entries = value?.releases;
  if (value?.version !== 1 || !Array.isArray(entries) || entries.some(entry =>
    typeof entry?.app?.id !== "string" || !idPattern.test(entry.app.id)
    || entry.app.id === "ledger" || typeof entry.app.release !== "string" || !versionPattern.test(entry.app.release)
    || entry.metadata?.id !== entry.app.id || entry.metadata.version !== entry.app.release)
    || new Set(entries.map(entry => entry.app.id)).size !== entries.length) {
    throw new Error("Invalid release baseline at " + path);
  }
  return entries;
}

export function checkReleases(current, previous) {
  const history = new Map(previous.map(entry => [entry.app.id, entry]));
  for (const entry of current) {
    const { app, metadata } = entry;
    const before = history.get(app.id);
    if (before) {
      const version = compareVersion(app.release, before.app.release);
      if (version < 0 || (version === 0 && (!isDeepStrictEqual(app, before.app)
        || !isDeepStrictEqual(metadata, before.metadata)))) {
        throw new Error(`${app.id} must bump its version above ${before.app.release} for changed release content.`);
      }
    }
  }
}

export async function writeJson(path, value) {
  const pending = path + "." + randomUUID();
  await writeFile(pending, JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
  try {
    await rename(pending, path);
  } finally {
    await unlink(pending).catch(error => { if (error.code !== "ENOENT") throw error; });
  }
}

async function writeAsset(path, data) {
  await mkdir(dirname(path), { recursive: true });
  const pending = path + "." + randomUUID();
  await writeFile(pending, data, { flag: "wx" });
  try {
    await link(pending, path);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    if (!Buffer.from(data).equals(await readFile(path))) throw new Error("Immutable asset differs at " + path);
  } finally {
    await unlink(pending);
  }
}

async function catalogIndex(root, apps) {
  const index = { version: 1, apps };
  const source = await readFile(resolve(root, "catalog.json"), "utf8").catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  if (source === undefined) return index;
  const { featured = [], categories = {} } = JSON.parse(source);
  if (!Array.isArray(featured) || featured.some(id => typeof id !== "string" || !idPattern.test(id))
    || featured.length !== new Set(featured).size) throw new Error("Invalid featured integrations.");
  if (!validCategories(categories)) throw new Error("Invalid catalog category.");
  const rank = new Map(featured.map((id, i) => [id, i]));
  apps.sort((a, b) => (rank.get(a.id) ?? featured.length) - (rank.get(b.id) ?? featured.length));
  const tags = apps.filter(app => Object.hasOwn(categories, app.id));
  if (tags.length) {
    index.version = 2;
    index.categories = Object.fromEntries(tags.map(app => [app.id, categories[app.id]]));
  }
  return index;
}

export async function publish(root, output, selected = [], { baselines = [], mergeFrom, release = false } = {}) {
  const ids = selected.length ? selected : (await readdir(root,{withFileTypes:true})).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  if (!ids.length || ids.length > 512 || new Set(ids).size !== ids.length) {
    throw new Error("Provide between 1 and 512 distinct integrations.");
  }
  if (mergeFrom && (!selected.length || !baselines.length)) {
    throw new Error("A feed merge needs selected integration IDs and a previous release manifest.");
  }
  const releases = [];
  const assets = [];
  for (const id of ids) {
    if (!idPattern.test(id) || id === "ledger") throw new Error("Invalid integration ID");
    const dir = resolve(root, id);
    const meta = JSON.parse(await readFile(resolve(dir, "integration.json"), "utf8"));
    const { title, description, version, onboarding, configuration, icon, capabilities } = meta;
    if (meta.id !== id || typeof version !== "string" || !versionPattern.test(version)) {
      throw new Error(id + " needs a matching id and a release version.");
    }
    for (const [field, max] of [["title", 80], ["description", 400], ["onboarding", 400]]) {
      const value = meta[field];
      if (!displayText(value, max)) {
        throw new Error(id + " has invalid " + field);
      }
    }
    if (configuration !== undefined && !validConfiguration(configuration)) throw new Error(id + " has invalid configuration");
    const result = await build({
      absWorkingDir: dir, entryPoints: ["app.ts"], bundle: true, write: false,
      external: ["@runtap/sdk"], format: "esm", platform: "browser", target: "es2022",
      legalComments: "inline", banner: { js: "// " + id + " " + version },
    });
    const data = result.outputFiles[0].contents;
    if (Boolean(configuration) !== result.outputFiles[0].text.includes("https://tenant.invalid")) {
      throw new Error(id + " must declare its tenant origin configuration and use it in the app.");
    }
    if (data.length > 1024 * 1024) throw new Error(id + " exceeds 1 MiB");
    const sha256 = createHash("sha256").update(data).digest("hex");
    const source = id + "/" + version + "/" + sha256 + "/app.ts";
    assets.push({ source, data });
    const files = [{ path: "app.ts", source, sha256, size: data.length }];
    const app = { id, title, description, release: version, setup: onboarding, native_format: 1, files };
    if (configuration) app.configuration = configuration;
    if (icon !== undefined) app.icon = icon;
    if (capabilities !== undefined) app.capabilities = capabilities;
    if (meta.without_account !== undefined) app.without_account = meta.without_account;
    releases.push({ app, metadata: meta });
  }
  const priorManifests = await Promise.all(baselines.map(readBaseline));
  const history = new Map();
  for (const previous of priorManifests) {
    checkReleases(releases, previous);
    for (const entry of previous) {
      const known = history.get(entry.app.id);
      if (!known || compareVersion(entry.app.release, known.app.release) > 0) history.set(entry.app.id, entry);
    }
  }
  const unchanged = mergeFrom ? await previousFeed(mergeFrom, selected, priorManifests, history) : [];
  const apps = [...releases, ...unchanged].map(({ app }) => app).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  if (apps.length > 512 || new Set(apps.map(app => app.id)).size !== apps.length) throw new Error("Invalid merged feed app count.");
  apps.forEach(validateDiscovery);
  const files = [...assets, ...unchanged];
  if (release || mergeFrom) {
    const { checkListings } = await import("./listings.mjs");
    checkListings(apps, files);
  }
  const index = await catalogIndex(root, apps);
  if (Buffer.byteLength(JSON.stringify(index, null, 2) + "\n") > 512 * 1024) throw new Error("Catalog index exceeds 512 KiB");
  for (const entry of releases) history.set(entry.app.id, entry);
  const knownReleases = [...history.values()].sort((a, b) => a.app.id < b.app.id ? -1 : a.app.id > b.app.id ? 1 : 0);
  for (const { source, data } of files) await writeAsset(resolve(output, source), data);
  await writeJson(resolve(output, "release-manifest.json"), { version: 1, releases: knownReleases });
  await writeJson(resolve(output, "index.json"), index);
  return apps;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { values, positionals } = parseArgs({
    options: { output: { type: "string" }, baseline: { type: "string", multiple: true }, "merge-from": { type: "string" } },
    allowPositionals: true,
  });
  const apps = await publish(resolve("integrations"), resolve(values.output ?? (positionals.length ? "selection" : "dist")), positionals,
    { baselines: values.baseline, mergeFrom: values["merge-from"] });
  for (const app of apps) console.log(app.id, app.release, app.files[0].size, app.files[0].sha256);
}
