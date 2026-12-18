import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "./fixture.mjs";

test("follow a failure group to a file at the compared revision", async () => {
  const startTime = "2026-01-01T00:00:00Z";
  const endTime = "2026-01-02T00:00:00Z";
  const query = { dataset: "demo", environment: "staging", report: "operation_failures", startTime, endTime, limit: 1 };
  const logs = await fixture(new URL("../integrations/axiom/test.mjs", import.meta.url), req => {
    assert.equal(req.method, "POST");
    assert.equal(req.url.pathname, "/v1/query/_apl");
    assert.equal(JSON.parse(req.body).endTime, endTime);
    return Response.json({
      status: { isPartial: false, rowsExamined: 60, rowsMatched: 7 },
      tables: [{
        fields: [{ name: "occurrences" }, { name: "label" }, { name: "latest" }],
        columns: [[6, 1], ["checkout", "search"], [startTime, startTime]],
      }],
    });
  });
  const report = await logs.call("summarize_logs", query);
  assert.equal(report.truncated, true);
  assert.deepEqual(report.groups, [{ label: "checkout", occurrences: 6, latest: startTime }]);

  const repo = { owner: "example", repo: "store" };
  const base = "a".repeat(40), head = "b".repeat(40);
  const source = await fixture(new URL("../integrations/github-source/test.mjs", import.meta.url), req => {
    assert.equal(req.method, "GET");
    if (req.url.pathname === "/repos/example/store/compare/" + base + "..." + head) {
      return Response.json({ status: "ahead", merge_base_commit: { sha: base }, ahead_by: 1, behind_by: 0, commits: [{ sha: head }] });
    }
    assert.equal(req.url.pathname, "/repos/example/store/contents/src/checkout.ts");
    assert.equal(req.url.searchParams.get("ref"), head);
    return Response.json({ type: "file", encoding: "base64", content: Buffer.from("// © Store\nsubmit()\n").toString("base64") });
  });
  const diff = await source.call("compare_commits", { ...repo, base, head });
  const file = await source.call("read_file", {
    ...repo, sha: diff.commits[0], path: "src/" + report.groups[0].label + ".ts", limit: 1,
  });
  assert.equal(file.text, "// © Store");
  assert.equal(file.nextLine, 2);
});
