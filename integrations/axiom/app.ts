import { defineApp, type Input } from "@runtap/sdk";
import { json, request } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://tenant.invalid";
const path = "/v1/query/_apl";
const input = object({
  dataset: { ...text("Dataset", 128), pattern: "^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$" },
  environment: { ...text("Deployment environment", 40), pattern: "^[a-zA-Z0-9_-]+$" },
  report: { type: "string", enum: ["service_health", "events", "operation_failures", "slow_requests", "feedback"] },
  startTime: text("Start in UTC, such as 2026-01-01T00:00:00Z", 24),
  endTime: text("End in UTC, up to 24 hours after start", 24),
  limit: integer("Maximum groups", 1, 25),
}, ["dataset", "environment", "report"]);

type Query = Input<typeof input>;

function utc(value: string) {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value.replace(/(\d\d:\d\d:\d\d)Z$/, "$1.000Z")) {
    throw new Error("Use a UTC timestamp with seconds and an optional three-digit millisecond part.");
  }
  return ms;
}

// Only these aggregate expressions can reach the provider. Never return message bodies or user IDs.
const reports = {
  events: {
    group: "event.name", id: "span_id",
    where: "isnotempty(tostring(e['event.name']))",
  },
  operation_failures: {
    group: "operationId", id: "errorId",
    where: "isnotempty(tostring(e.operationId)) and isnotempty(tostring(e.stage))",
  },
  slow_requests: {
    group: "trpc.slowest", id: "span_id",
    where: "tostring(e['event.name']) == 'http.request' and toint(e['trpc.durations'][tostring(e['trpc.slowest'])]) > 2000",
  },
  feedback: {
    group: "mcp.feedback_kind", id: "mcp.feedback_id",
    where: "isnotempty(tostring(e['mcp.feedback_kind']))",
  },
};

function windowOf(q: Query) {
  if (q.report === "service_health" && q.startTime === undefined && q.endTime === undefined) {
    const now = Date.now();
    return { startTime: new Date(now - 900000).toISOString(), endTime: new Date(now).toISOString() };
  }
  if (!q.startTime || !q.endTime) throw new Error("Supply both startTime and endTime.");
  const duration = utc(q.endTime) - utc(q.startTime);
  if (duration <= 0 || duration > 86400000) throw new Error("Choose a positive time range up to 24 hours.");
  return { startTime: q.startTime, endTime: q.endTime };
}

function aggregate(q: Query) {
  if (q.report === "service_health") {
    return `['${q.dataset}']
| where isnotnull(level) and environment == '${q.environment}'
| where isnotempty(tostring(['data.dd.service']))
| summarize lines=count(), occurrences=countif(level in ('error','fatal')), latest=max(_time) by label=tostring(['data.dd.service'])
| order by occurrences desc, lines desc, label asc
| limit ${(q.limit ?? 25) + 1}`;
  }
  const { group, id, where } = reports[q.report];
  const audience = q.report === "feedback" ? "" : "| where e['user.is_staff'] == false and e['org.internal'] == false";
  return `['${q.dataset}']
| where message has_cs '"${group}"'
| extend e = parse_json(message)
| where tostring(e['deployment.environment']) == '${q.environment}'
${audience}
| where ${where}
| extend identifier = tostring(e['${id}']), label = tostring(e['${group}'])
| where isnotempty(identifier) and isnotempty(label)
| summarize lastSeen = max(_time) by label, identifier
| summarize occurrences = count(), latest = max(lastSeen) by label
| order by occurrences desc, label asc
| limit ${(q.limit ?? 25) + 1}`;
}

type Result = {
  status: { isPartial: boolean; isEstimate?: boolean; rowsExamined: number; rowsMatched: number; messages?: unknown[] };
  tables: { fields: { name: string }[]; columns?: unknown[][] }[];
};

function groupsOf({ status, tables }: Result, service: boolean) {
  if (status?.isPartial !== false || status.isEstimate || status.messages?.length
    || ![status.rowsExamined, status.rowsMatched].every(n => Number.isSafeInteger(n) && n >= 0)
    || !Array.isArray(tables) || tables.length !== 1) {
    throw new Error("Axiom returned incomplete results. Check the window and log schema.");
  }
  const [{ fields, columns }] = tables;
  const expected = ["label", "occurrences", "latest"];
  if (service) expected.push("lines");
  if (!Array.isArray(fields) || fields.length !== expected.length || !expected.every(key => fields.some(f => f?.name === key))) {
    throw new Error("Unexpected Axiom result fields.");
  }
  if (columns === undefined && status.rowsMatched === 0) return [];
  if (!Array.isArray(columns) || columns.length !== expected.length
    || !columns.every(c => Array.isArray(c) && c.length === columns[0].length)
    || (columns[0].length === 0 && status.rowsMatched > 0)) {
    throw new Error("Incomplete Axiom columns.");
  }
  const column = (name: string) => columns[fields.findIndex(f => f.name === name)];
  return column("label").map((label, i) => {
    const occurrences = column("occurrences")[i];
    const time = column("latest")[i];
    // APL max(_time) can return floating-point Unix nanoseconds instead of a datetime.
    const latest = typeof time === "number" && time >= 1e17 && time < 1e19
      ? new Date(Math.round(time / 1e6)).toISOString() : time;
    if (typeof label !== "string" || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(label)
      || typeof occurrences !== "number" || !Number.isSafeInteger(occurrences) || occurrences < (service ? 0 : 1)
      || typeof latest !== "string" || !Number.isFinite(Date.parse(latest))) {
      throw new Error("Unexpected Axiom aggregate value.");
    }
    if (!service) return { label, occurrences, latest };
    const lines = column("lines")[i];
    if (typeof lines !== "number" || !Number.isSafeInteger(lines) || lines < 1 || occurrences > lines) {
      throw new Error("Unexpected Axiom line count.");
    }
    return { label, lines, errorLines: occurrences, latest };
  });
}

export default defineApp({
  name: "Axiom",
  accounts: {
    axiom: {
      scope: "personal", origin,
      guide: "Use a query-only API token limited to the selected datasets in this edge deployment.",
      allowedRequests: [{ method: "POST", path, contentType: "application/json" }],
    },
  },
  tools: {
    summarize_logs: {
      network: { accounts: ["axiom"] }, readOnly: true, input,
      description: "Use service_health for total and error/fatal log lines by data.dd.service across all audiences. Omit both times for the last 15 minutes. Other reports require a UTC window and count distinct IDs in JSON messages. Only feedback includes staff, internal and unknown audiences among those reports. Empty groups do not establish coverage.",
      async run(ctx, q) {
        const window = windowOf(q);
        const body = { apl: aggregate(q), ...window };
        const result = await request<Result>(ctx.account("axiom"), origin + path + "?format=tabular", json("POST", body));
        const groups = groupsOf(result, q.report === "service_health");
        const limit = q.limit ?? 25;
        return { ...q, ...window, rowsExamined: result.status.rowsExamined, rowsMatched: result.status.rowsMatched, truncated: groups.length > limit, groups: groups.slice(0, limit) };
      },
    },
  },
});
