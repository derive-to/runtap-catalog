import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";
import { createGzip } from "node:zlib";
import { publish, readBaseline, writeJson } from "./build.mjs";

const exec = promisify(execFile);

async function pack(source, destination, entries, ownership) {
  await mkdir(dirname(destination), { recursive: true });
  for (const entry of entries) {
    await chmod(join(source, entry), 0o644);
    await utimes(join(source, entry), 0, 0);
  }
  const tarball = destination + ".tar";
  await exec("tar", ["-cf", tarball, "--format", "ustar", ...ownership, "-C", source, ...entries.sort()],
    { env: { ...process.env, COPYFILE_DISABLE: "1" } });
  await pipeline(createReadStream(tarball), createGzip(), createWriteStream(destination, { flags: "wx" }));
  await rm(tarball);
}

export async function makeRelease(root, output, { id, baselines = [], initial = false }) {
  if (!id || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,80}$/.test(id)) throw new Error("Provide a safe release ID.");
  if (initial === Boolean(baselines.length)) throw new Error("Provide release baseline files or explicitly mark the first release with --initial.");
  const found = await stat(output).catch(error => { if (error.code !== "ENOENT") throw error; });
  if (found) throw new Error("Release output already exists. Choose a fresh directory.");
  await mkdir(dirname(output), { recursive: true });
  const working = await mkdtemp(join(dirname(output), ".catalog-release-"));
  try {
    const feed = join(working, "feed");
    const artifacts = join(working, "artifacts");
    const { stdout } = await exec("tar", ["--version"]);
    const ownership = stdout.includes("GNU tar") ? ["--owner=0", "--group=0", "--numeric-owner"]
      : ["--uid", "0", "--gid", "0", "--uname", "", "--gname", ""];
    const apps = await publish(root, feed, [], { baselines });
    const manifest = "release-manifest.json";
    const published = await readBaseline(join(feed, manifest));
    const paths = apps.flatMap(app => app.files.map(file => file.source));
    const archives = [`catalog-${id}.tar.gz`];
    await pack(feed, join(artifacts, archives[0]), ["index.json", manifest, ...paths], ownership);
    for (const app of apps) {
      const standalone = join(working, "standalone", app.id);
      await mkdir(standalone, { recursive: true });
      await writeJson(join(standalone, "index.json"), { version: 1, apps: [app] });
      await writeJson(join(standalone, manifest), { version: 1, releases: published.filter(entry => entry.app.id === app.id) });
      const entries = ["index.json", manifest];
      for (const file of app.files) {
        const destination = join(standalone, file.source);
        await mkdir(dirname(destination), { recursive: true });
        await copyFile(join(feed, file.source), destination);
        entries.push(file.source);
      }
      const archive = `apps/${app.id}/${app.release}.tar.gz`;
      await pack(standalone, join(artifacts, archive), entries, ownership);
      archives.push(archive);
    }
    await copyFile(join(feed, manifest), join(artifacts, manifest));
    const checksums = [];
    for (const path of [...archives, manifest].sort()) {
      const hash = createHash("sha256").update(await readFile(join(artifacts, path))).digest("hex");
      checksums.push(hash + "  " + path);
    }
    await writeFile(join(artifacts, "SHA256SUMS"), checksums.join("\n") + "\n");
    await rename(artifacts, output);
    return archives.sort();
  } finally {
    await rm(working, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { values } = parseArgs({
    options: { output: { type: "string" }, id: { type: "string" }, baseline: { type: "string", multiple: true }, initial: { type: "boolean" } },
  });
  const archives = await makeRelease(resolve("integrations"), resolve(values.output ?? "dist/release-artifacts"), {
    id: values.id, baselines: values.baseline, initial: values.initial ?? false,
  });
  for (const archive of archives) console.log(archive);
}
