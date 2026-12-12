import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const temp = await mkdtemp(join(tmpdir(),"runtap-contracts-"));
try {
  const calls = join(temp,"calls");
  const declarations = join(temp,"declarations");
  const result = spawnSync(process.execPath, ["--test","--test-concurrency=2",...process.argv.slice(2)], {
    env:{ ...process.env, RUNTAP_CONTRACT_LOG:calls, RUNTAP_TOOL_LIST:declarations }, stdio:"inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = 1;
  else {
    const read = async path => new Set((await readFile(path,"utf8")).trim().split("\n"));
    const [implemented, exercised] = await Promise.all([read(declarations), read(calls)]);
    const missing = [...implemented].filter(name => !exercised.has(name));
    if (missing.length) throw new Error("Missing successful tool contracts for "+missing.join(", "));
    if (process.env.RUNTAP_CONTRACT_LOG) {
      await writeFile(process.env.RUNTAP_CONTRACT_LOG,[...exercised].sort().join("\n")+"\n");
    }
    console.log("Passed direct fixture calls for all "+implemented.size+" declared tools.");
  }
} finally {
  await rm(temp,{recursive:true,force:true});
}
