import { appendFileSync } from "node:fs";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import Ajv from "ajv";

export async function fixture(testUrl, respond) {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("app.ts", testUrl))],
    bundle: true, write: false, format: "esm", platform: "browser",
  });
  const { default: app } = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));
  const requests = [];
  const validator = new Ajv({ strict: false, validateFormats: false });
  const context = {
    caller: { kind: "user", id: "fixture" },
    account(slot) {
      const account = app.accounts?.[slot];
      if (!account) throw new Error("Undeclared account " + slot);
      return {
        async fetch(input, init = {}) {
          const url = new URL(input);
          if (url.origin !== account.origin || url.username || url.password) throw new Error("Unapproved origin");
          const request = { url, method: init.method ?? "GET", headers: init.headers ?? {}, body: init.body, slot };
          requests.push(request);
          const response = await respond(request);
          return {
            status: response.status, ok: response.ok, headers: Object.fromEntries(response.headers),
            text: () => response.text(), json: () => response.json(),
          };
        },
      };
    },
  };
  async function call(name, input = {}, caller = context) {
    const tool = app.tools[name];
    if (!tool) throw new Error("Unknown tool " + name);
    if (!validator.validate(tool.input, input)) throw new Error(validator.errorsText());
    const start = requests.length;
    const result = await tool.run(caller, input);
    if (tool.network && requests.slice(start).some(request => !tool.network.accounts?.includes(request.slot))) {
      throw new Error(name + " used an account outside its tool permissions");
    }
    if (process.env.RUNTAP_CONTRACT_LOG) {
      appendFileSync(process.env.RUNTAP_CONTRACT_LOG, new URL(".",testUrl).pathname.split("/").at(-2)+"."+name+"\n");
    }
    return result;
  }
  return { app, context, call, requests };
}
