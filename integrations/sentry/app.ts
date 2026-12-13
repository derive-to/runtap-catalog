import { defineApp, type Broker } from "@runtap/sdk";
import { json, request, query, responseJson, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://sentry.io";
const base = origin + "/api/0";
const organization = text("Sentry organization slug or ID", 100);
const issueId = text("Numeric issue ID from Sentry", 30);
const issue = { organization, issueId };
const page = { cursor: text("Cursor from the preceding page", 200), limit: integer("Page size", 1, 100) };
const period = text("Lookback window such as 24h or 14d", 20);

const orgPath = (org: string) => `/organizations/${segment(org)}`;
const issuePath = (org: string, id: string) => `${orgPath(org)}/issues/${segment(id)}/`;

async function paged(account: Broker, path: string, { cursor, limit = 20 }: { cursor?: string; limit?: number }, filters = {}) {
  const response = await account.fetch(query(base + path, { ...filters, cursor, per_page: limit }));
  const items = await responseJson<unknown[]>(response);
  let nextCursor: string | null = null;
  for (const match of (response.headers.link ?? "").matchAll(/<[^>]+>((?:\s*;[^,]+)*)/g)) {
    const attributes = match[1];
    if (/;\s*rel="next"/.test(attributes) && /;\s*results="true"/.test(attributes)) {
      nextCursor = /;\s*cursor="([^"]+)"/.exec(attributes)?.[1] ?? null;
      break;
    }
  }
  return { items, nextCursor };
}

export default defineApp({
  name: "Sentry",
  accounts: {
    sentry: {
      origin, scope: "personal",
      async health({ account }: { account: Broker }) {
        await request(account, base + "/organizations/?per_page=1");
      },
    },
  },
  skills: {
    error_triage: { description: "Investigate a production error in Sentry", tools: ["list_projects", "list_issues", "get_issue", "get_issue_event", "update_issue"], instructions: "Find the organization and project, then search issues with a query such as is:unresolved. Use the numeric issue ID from the results to inspect issue stats and retrieve its recommended event. Use the issue permalink when creating a linked tracker issue." },
  },
  tools: {
    list_organizations: {
      network: { accounts: ["sentry"] },
      description: "List Sentry organizations visible to the connected token.",
      readOnly: true, input: object(page, []),
      run: (ctx, input) => paged(ctx.account("sentry"), "/organizations/", input),
    },
    list_projects: {
      network: { accounts: ["sentry"] },
      description: "List projects and their IDs and slugs within a Sentry organization.",
      readOnly: true, input: object({ organization, ...page }, ["organization"]),
      run: (ctx, input) => paged(ctx.account("sentry"), orgPath(input.organization) + "/projects/", input),
    },
    list_issues: {
      network: { accounts: ["sentry"] },
      description: "Find Sentry issues by search expression such as is:unresolved, project, and lookback window.",
      readOnly: true,
      input: object({ organization, query: text("Sentry issue search expression", 1024), project: integer("Numeric project ID", 1, Number.MAX_SAFE_INTEGER), statsPeriod: period, ...page }, ["organization"]),
      run: (ctx, input) => paged(ctx.account("sentry"), orgPath(input.organization) + "/issues/", input, {
        query: input.query ?? "is:unresolved", project: input.project, statsPeriod: input.statsPeriod,
      }),
    },
    get_issue: {
      network: { accounts: ["sentry"] },
      description: "Read a Sentry issue's title, occurrence counts, status, assignee, and permalink.",
      readOnly: true, input: object(issue, ["organization", "issueId"]),
      run: (ctx, input) => request(ctx.account("sentry"), base + issuePath(input.organization, input.issueId)),
    },
    list_issue_events: {
      network: { accounts: ["sentry"] },
      description: "Read occurrence summaries for a Sentry issue. Use get_issue_event to inspect stack traces and event details.",
      readOnly: true, input: object({ ...issue, statsPeriod: period, ...page }, ["organization", "issueId"]),
      run: (ctx, input) => paged(ctx.account("sentry"), issuePath(input.organization, input.issueId) + "events/", input, { statsPeriod: input.statsPeriod }),
    },
    get_issue_event: {
      network: { accounts: ["sentry"] },
      description: "Read one event with its stack trace and context. Use latest, oldest, recommended, or an exact event ID.",
      readOnly: true, input: object({ ...issue, eventId: text("Event ID or latest, oldest, or recommended", 100) }, ["organization", "issueId", "eventId"]),
      run: (ctx, input) => request(ctx.account("sentry"), base + issuePath(input.organization, input.issueId) + `events/${segment(input.eventId)}/`),
    },
    list_releases: {
      network: { accounts: ["sentry"] },
      description: "List an organization's releases for regression triage.",
      readOnly: true, input: object({ organization, ...page }, ["organization"]),
      run: (ctx, input) => paged(ctx.account("sentry"), orgPath(input.organization) + "/releases/", input),
    },
    update_issue: {
      network: { accounts: ["sentry"] },
      description: "Change a Sentry issue's status, priority, or assignee. Requires approval.",
      approval: true,
      input: object({ ...issue, status: { type: "string", enum: ["resolved", "unresolved", "ignored", "resolvedInNextRelease"] }, priority: { type: "string", enum: ["low", "medium", "high"] }, assignedTo: text("Sentry user or team ID, such as team:123", 150) }, ["organization", "issueId"]),
      run: (ctx, { organization, issueId, ...body }) => {
        if (!Object.keys(body).length) throw new Error("Provide a status, priority or assignee.");
        return request(ctx.account("sentry"), base + issuePath(organization, issueId), json("PUT", body));
      },
    },
  },
});
