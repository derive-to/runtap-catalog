import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import lock from "../package-lock.json" with { type: "json" };
import catalog from "../package.json" with { type: "json" };

const { "@runtap/sdk": sdkDependency, esbuild, typescript } = catalog.devDependencies;

const sdk = fileURLToPath(new URL("../" + sdkDependency.slice("file:".length), import.meta.url));
const publisherScripts = ["build.mjs", "release.mjs", "listings.mjs", "pack.py"];
const usage = "Usage: npm run create -- <integration-id> [directory]";

const readme = (id, title) => `# ${title}

This Runtap integration summarizes incident counts without connecting an account.
Use Node.js 24 and npm.

\`\`\`sh
npm ci
npm run check
npm test
npm run build
\`\`\`

Edit \`integrations/${id}/app.ts\` and update its test.
In \`integration.json\`, revise the setup text. List every tool in
\`capabilities\` and every read-only tool with no account access in \`without_account\`.
Sort both lists by tool name. Omit \`without_account\` if no reads qualify.
The build writes \`dist/index.json\` and the app file it references.

## Prepare a release

The publisher needs Python 3. Check that \`python3 --version\` works in your terminal.
The release command checks both lists against the bundle without running the app.
Use literal tool names, \`readOnly\` flags, and account lists if it cannot infer them.

\`\`\`sh
npm run release -- --initial --id first --output dist/first-release
\`\`\`

Extract \`dist/first-release/catalog-first.tar.gz\` and serve the extracted files
at a public HTTPS origin. In Runtap, open **Connections → Integrations** and
choose **Add integration** or **Browse catalog**. Open **Catalog sources** and
load the direct \`index.json\` URL without a query string. Review the
permissions and install the app. Run \`summarize_incidents\` with \`{"open":3,"resolved":8}\`
and expect a total of 11.

To publish changes, increase the version in \`integration.json\` and use the
previous release manifest as the baseline.

\`\`\`sh
npm run release -- --baseline dist/first-release/release-manifest.json --id second --output dist/second-release
\`\`\`

Upload the new app files before replacing the hosted index. Keep earlier app
files and the latest release manifest for future updates.
`;

const source = (title) => `import { defineApp } from "@runtap/sdk";

export default defineApp({
  name: ${JSON.stringify(title)},
  tools: {
    summarize_incidents: {
      description: "Summarize open and resolved incident counts for a status report.",
      readOnly: true,
      input: {
        type: "object",
        properties: {
          open: { type: "integer", minimum: 0 },
          resolved: { type: "integer", minimum: 0 },
        },
        required: ["open", "resolved"],
        additionalProperties: false,
      },
      run(_context, { open, resolved }) {
        return { total: open + resolved, text: open + " open, " + resolved + " resolved" };
      },
    },
  },
});
`;

const contract = `import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

test("summarizes incidents for a status report", async () => {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL("app.ts", import.meta.url))],
    bundle: true, write: false, format: "esm", platform: "browser",
  });
  const result = await import("data:text/javascript;base64," +
    Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
  assert.deepEqual(await result.default.tools.summarize_incidents.run({}, { open: 3, resolved: 8 }), {
    total: 11, text: "3 open, 8 resolved",
  });
});
`;

async function finish(operations) {
  const failure = (await Promise.allSettled(operations)).find(result => result.status === "rejected");
  if (failure) throw failure.reason;
}

export async function create(id, destination) {
  if (id === "ledger") throw new Error("Ledger is reserved for the bundled example.");
  if (!id || !/^[a-z][a-z0-9-]{0,63}$/.test(id)) throw new Error("Provide an integration ID using lowercase letters, digits and hyphens.");
  const root = resolve(destination ?? id);
  const integration = join(root, "integrations", id);
  await mkdir(root);
  const project = {
    name: id, version: "0.1.0", private: true, type: "module", engines: { node: ">=24" },
    scripts: {
      build: "node scripts/build.mjs",
      check: "tsc --noEmit",
      test: "node --test integrations/*/test.mjs",
      release: "node scripts/release.mjs",
    },
    devDependencies: { "@runtap/sdk": sdkDependency, esbuild, typescript },
  };
  const packages = { "": project };
  for (const name of Object.keys(project.devDependencies)) {
    const key = "node_modules/" + name;
    packages[key] = lock.packages[key];
    for (const binary of Object.keys(packages[key].optionalDependencies ?? {})) {
      const path = "node_modules/" + binary;
      packages[path] = lock.packages[path];
    }
  }
  const projectLock = { name: id, version: project.version, lockfileVersion: lock.lockfileVersion, requires: true, packages };
  const title = id.split("-").filter(Boolean).map(part => part[0].toUpperCase() + part.slice(1)).join(" ");
  const manifest = {
    id, title, version: "0.1.0",
    description: "Summarize incident counts for a status report.",
    onboarding: "Install the app and provide the current open and resolved incident counts.",
    capabilities: ["summarize_incidents"],
    without_account: ["summarize_incidents"],
    docs: [],
  };
  const config = {
    compilerOptions: {
      target: "ES2023", module: "NodeNext", strict: true, noEmit: true,
      allowImportingTsExtensions: true, lib: ["ES2023", "DOM", "DOM.Iterable"],
    },
    include: ["integrations/**/*.ts"],
  };
  const json = (value) => JSON.stringify(value, null, 2) + "\n";
  try {
    await finish([
      mkdir(integration, { recursive: true }), mkdir(join(root, "scripts")), mkdir(join(root, "vendor")),
    ]);
    await finish([
      writeFile(join(root, "package.json"), json(project)),
      writeFile(join(root, "package-lock.json"), json(projectLock)),
      writeFile(join(root, "tsconfig.json"), json(config)),
      writeFile(join(root, ".gitignore"), "node_modules/\ndist/\nselection/\n"),
      writeFile(join(root, "README.md"), readme(id, title)),
      writeFile(join(integration, "integration.json"), json(manifest)),
      writeFile(join(integration, "app.ts"), source(title)),
      writeFile(join(integration, "test.mjs"), contract),
      ...publisherScripts.map(file => copyFile(fileURLToPath(new URL(file, import.meta.url)), join(root, "scripts", file))),
      copyFile(sdk, join(root, "vendor", basename(sdk))),
    ]);
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
  return root;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const { values, positionals } = parseArgs({
      options: { help: { type: "boolean", short: "h" } },
      allowPositionals: true,
    });
    if (values.help) {
      console.log(usage);
    } else {
      if (positionals.length < 1 || positionals.length > 2) throw new Error(usage);
      const path = await create(...positionals);
      console.log("Created " + path + "\nOpen README.md there for test and release commands.");
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
