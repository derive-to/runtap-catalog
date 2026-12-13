import { defineApp } from "@runtap/sdk";
import { json, query, request, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://tenant.invalid";
const base = origin + "/api/projects/";
const projectId = integer("PostHog project ID", 1, Number.MAX_SAFE_INTEGER);
const flagId = integer("Numeric feature flag ID", 1, Number.MAX_SAFE_INTEGER);
const limit = integer("Number of results per page");
const offset = integer("Offset from the next link", 0, Number.MAX_SAFE_INTEGER);
const path = (id: number, resource: string) => base + segment(id) + "/" + resource + "/";

export default defineApp({
  name: "PostHog",
  accounts: { posthog: { scope: "personal", origin } },
  skills: {
    analytics: {
      instructions: "Find the explicit project ID first. Use a time bound and aggregate HogQL results before producing reports. Read feature flag conditions before changing a rollout.",
      tools: ["list_projects", "run_query", "list_insights", "list_feature_flags", "get_feature_flag"],
    },
  },
  tools: {
    list_projects: {
      network: { accounts: ["posthog"] },
      description: "List projects visible to the connected key. Extract offset from the next URL to continue.",
      readOnly: true,
      input: object({ limit, offset }, []),
      run: (ctx, input) => request(ctx.account("posthog"), query(base, { limit: input.limit ?? 25, offset: input.offset })),
    },
    run_query: {
      network: { accounts: ["posthog"] },
      description: "Run a bounded read-only HogQL SELECT on a project. Use aggregation and LIMIT to keep responses small.",
      readOnly: true,
      input: object({
        projectId, name: text("Query label for reporting"),
        sql: { type: "string", maxLength: 16000, pattern: "^\\s*([Ss][Ee][Ll][Ee][Cc][Tt]|[Ww][Ii][Tt][Hh])\\s+" },
      }, ["projectId", "sql"]),
      run: (ctx, input) => request(ctx.account("posthog"), path(input.projectId, "query"), json("POST", {
        query: { kind: "HogQLQuery", query: input.sql }, name: input.name,
      })),
    },
    list_insights: {
      network: { accounts: ["posthog"] },
      description: "List saved product analytics insights. Filter by title search and use the next URL's offset to continue.",
      readOnly: true,
      input: object({ projectId, search: text("Insight title search"), limit, offset }, ["projectId"]),
      run: (ctx, input) => request(ctx.account("posthog"), query(path(input.projectId, "insights"), {
        search: input.search, limit: input.limit ?? 25, offset: input.offset,
      })),
    },
    list_dashboards: {
      network: { accounts: ["posthog"] },
      description: "List analytics dashboards in a project. Use the next URL's offset to continue.",
      readOnly: true,
      input: object({ projectId, limit, offset }, ["projectId"]),
      run: (ctx, input) => request(ctx.account("posthog"), query(path(input.projectId, "dashboards"), {
        limit: input.limit ?? 25, offset: input.offset,
      })),
    },
    list_feature_flags: {
      network: { accounts: ["posthog"] },
      description: "List feature flags and their rollout definitions for a project. Use the next URL's offset to continue.",
      readOnly: true,
      input: object({ projectId, limit, offset }, ["projectId"]),
      run: (ctx, input) => request(ctx.account("posthog"), query(path(input.projectId, "feature_flags"), {
        limit: input.limit ?? 25, offset: input.offset,
      })),
    },
    get_feature_flag: {
      network: { accounts: ["posthog"] },
      description: "Read a feature flag's active state, variants and targeting conditions by its numeric ID.",
      readOnly: true,
      input: object({ projectId, flagId }, ["projectId", "flagId"]),
      run: (ctx, input) => request(ctx.account("posthog"), path(input.projectId, "feature_flags") + segment(input.flagId) + "/"),
    },
    set_feature_flag_active: {
      network: { accounts: ["posthog"] },
      description: "Enable or disable an existing feature flag without changing its rollout conditions. This can affect production traffic.",
      approval: true,
      input: object({ projectId, flagId, active: { type: "boolean" } }, ["projectId", "flagId", "active"]),
      run: (ctx, input) => request(ctx.account("posthog"), path(input.projectId, "feature_flags") + segment(input.flagId) + "/",
        json("PATCH", { active: input.active })),
    },
  },
});
