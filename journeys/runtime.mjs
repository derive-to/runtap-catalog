import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export async function openCatalog(page) {
  const follow = name => page.getByRole("link", { name, exact: true }).click();
  await follow("Connections");
  await follow("Integrations");
  await follow("Browse catalog");
  await page.getByRole("button", { name: "Catalog sources", exact: true }).click();
}

export async function daemon(directory, provider, { localCatalog } = {}) {
  const vault = join(directory, "vault");
  await writeFile(vault, randomBytes(32).toString("hex"), { mode: 0o600 });
  const child = spawn(process.env.RUNTAP_FIXTURE_BIN,
    ["--ignored", "--nocapture", "--exact", "service::catalog_fixture::serve"], {
      env: {
        ...process.env, RUNTAP_FIXTURE_PORT: String(provider.port), RUNTAP_FIXTURE_CA: provider.ca,
        ...(localCatalog && { RUNTAP_CATALOG_DIR: localCatalog }),
        RUNTAP_FIXTURE_HOSTS: provider.hosts.join(","), RUNTAP_VAULT_KEY_FILE: vault,
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
  const closed = new Promise(resolve => child.once("close", resolve));
  child.stderr.setEncoding("utf8");
  child.stdout.setEncoding("utf8");
  let stderr = "";
  let stdout = "";
  child.stderr.on("data", data => stderr += data);
  try {
    const pairing = await new Promise((resolve, reject) => {
      const expiration = setTimeout(() => reject(new Error("Daemon startup timed out: " + stderr + stdout)), 15000);
      child.on("error", error => { clearTimeout(expiration); reject(error); });
      child.on("close", code => {
        clearTimeout(expiration);
        reject(new Error("Daemon closed with status " + code + ": " + stderr + stdout));
      });
      child.stdout.on("data", data => {
        stdout += data;
        const pairing = stdout.match(/^Pair (https?:\/\/127\.0\.0\.1:[0-9]+\/[^\s]*#pair=[a-f0-9]+)\r?\n/im)?.[1];
        if (pairing) { clearTimeout(expiration); resolve(pairing); }
      });
    });
    return {
      pairing, origin: new URL(pairing).origin,
      async close() {
        const force = setTimeout(() => child.kill("SIGKILL"), 3000);
        child.stdin.end();
        try { await closed; }
        finally { clearTimeout(force); }
      },
    };
  } catch (error) {
    child.kill();
    await closed;
    throw error;
  }
}

export async function browserJson(page, origin, path, method = "GET", data, status) {
  const response = await page.request.fetch(new URL(path, origin).href, { method, data, headers: { origin } });
  const raw = await response.text();
  assert.ok(status ? response.status() === status : response.ok(),
    method + " " + path + " returned " + response.status() + ": " + raw);
  return raw ? JSON.parse(raw) : undefined;
}

export async function mcp(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  assert.equal(result.isError ?? false, false, JSON.stringify(result));
  return result.structuredContent ?? JSON.parse(result.content[0].text);
}

export async function until(read, predicate, label) {
  const stop = Date.now() + 20000;
  let value;
  while (Date.now() < stop) {
    value = await read();
    if (predicate(value)) return value;
    await sleep(250);
  }
  throw new Error("Timed out waiting for " + label + ": " + JSON.stringify(value));
}


export async function cleanup(directory, { client, browser, host, provider }) {
  const errors = [];
  for (const resource of [client, browser, host, provider]) {
    try { await resource?.close(); }
    catch (error) { errors.push(error); }
  }
  await rm(directory, { recursive: true, force: true });
  if (errors.length) throw new AggregateError(errors, "Fixture cleanup failed");
}
