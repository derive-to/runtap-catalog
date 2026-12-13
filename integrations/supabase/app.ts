import { defineApp, type Broker } from "@runtap/sdk";
import { json, request, query, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://api.supabase.com";
const root = origin + "/v1";
const projectRef = { ...text("Supabase project reference", 20), pattern: "^[a-z]{20}$" } as const;
const slug = text("Supabase organization slug", 100);
const branchName = text("Database branch name", 100);
const services = ["auth", "db", "pooler", "realtime", "rest", "storage"] as const;
const project = (ref: string) => `${root}/projects/${segment(ref)}`;
type Data = Record<string, unknown>;

function projectSummary({ id, ref, name, organization_id, organization_slug, region, status, created_at }: Data) {
  return { ref: ref ?? id, name, organizationId: organization_id, organization: organization_slug, region, status, createdAt: created_at };
}

function branchSummary({ id, name, git_branch, project_ref, parent_project_ref, status, persistent, created_at, updated_at }: Data) {
  return { id, name, gitBranch: git_branch, ref: project_ref, parentRef: parent_project_ref, status, persistent, createdAt: created_at, updatedAt: updated_at };
}

export default defineApp({
  name: "Supabase",
  accounts: { supabase: {
    origin, scope: "personal",
    async health({ account }: { account: Broker }) { await request(account, root + "/organizations"); },
  } },
  skills: { project_operations: { description: "Inspect Supabase Cloud projects, database branches, and health", tools: ["list_organizations", "list_projects", "get_project_health", "list_branches", "list_edge_functions"], instructions: "Resolve the organization and project reference first. Inspect health for selected services to isolate an incident. Branches may be billable and their exact status can change after creation." } },
  tools: {
    list_organizations: {
      network: { accounts: ["supabase"] },
      readOnly: true, description: "List Supabase organizations accessible to the linked management token.",
      input: object({}, []),
      async run(ctx) {
        const response = await request<Data[]>(ctx.account("supabase"), root + "/organizations");
        return { items: response.map(({ id, slug, name }) => ({ id, slug, name })) };
      },
    },
    list_projects: {
      network: { accounts: ["supabase"] },
      readOnly: true, description: "List a Supabase organization's projects with optional name search.",
      input: object({ slug, search: text("Project name search", 200), offset: integer("Project offset", 0, 100000), limit: integer("Page size", 1, 100) }, ["slug"]),
      async run(ctx, { slug, search, offset = 0, limit = 30 }) {
        const result = await request<{ projects: Data[]; pagination: { offset: number; count: number } }>(ctx.account("supabase"),
          query(root + `/organizations/${segment(slug)}/projects`, { offset, limit, search }));
        const end = result.pagination.offset + result.projects.length;
        const items = result.projects.map(projectSummary);
        if (end < result.pagination.count && end > 100000) return { items, nextOffset:null, truncated:true };
        return { items, nextOffset: items.length && end < result.pagination.count ? end : null };
      },
    },
    get_project: {
      network: { accounts: ["supabase"] },
      readOnly: true, description: "Read a project's name, organization, region, and current lifecycle status.",
      input: object({ projectRef }, ["projectRef"]),
      async run(ctx, { projectRef }) {
        return projectSummary(await request(ctx.account("supabase"), project(projectRef)));
      },
    },
    get_project_health: {
      network: { accounts: ["supabase"] },
      readOnly: true, description: "Check status for database, Auth, REST, Storage, Realtime or connection pooler services.",
      input: object({ projectRef, services: { type: "array", items: { type: "string", enum: services }, minItems: 1, maxItems: 6, uniqueItems: true } }, ["projectRef"]),
      async run(ctx, { projectRef, services: selected = ["db", "rest", "auth"] }) {
        const result = await request<Data[]>(ctx.account("supabase"), query(project(projectRef) + "/health", { services: selected.join(","), timeout_ms: 5000 }));
        return { services: result.map(({ name, status, healthy }) => ({ name, status, healthy })) };
      },
    },
    list_branches: {
      network: { accounts: ["supabase"] },
      readOnly: true, description: "List database branches for a Supabase project, with their references and statuses.",
      input: object({ projectRef }, ["projectRef"]),
      async run(ctx, { projectRef }) {
        const result = await request<Data[]>(ctx.account("supabase"), project(projectRef) + "/branches");
        return { items: result.map(branchSummary) };
      },
    },
    get_branch: {
      network: { accounts: ["supabase"] },
      readOnly: true, description: "Read the current status of a specific database branch by name.",
      input: object({ projectRef, branchName }, ["projectRef", "branchName"]),
      async run(ctx, { projectRef, branchName }) {
        return branchSummary(await request(ctx.account("supabase"), project(projectRef) + "/branches/" + segment(branchName)));
      },
    },
    create_branch: {
      network: { accounts: ["supabase"] },
      approval: true, description: "Create a Supabase database branch, which may incur charges. Requires approval.",
      input: object({ projectRef, branchName, gitBranch: text("Optional linked Git branch", 200) }, ["projectRef", "branchName"]),
      async run(ctx, { projectRef, branchName, gitBranch }) {
        return branchSummary(await request(ctx.account("supabase"), project(projectRef) + "/branches", json("POST", {
          branch_name: branchName, git_branch: gitBranch,
        })));
      },
    },
    list_edge_functions: {
      network: { accounts: ["supabase"] },
      readOnly: true, description: "List metadata and deployment status for a project's Edge Functions.",
      input: object({ projectRef }, ["projectRef"]),
      async run(ctx, { projectRef }) {
        const result = await request<Data[]>(ctx.account("supabase"), project(projectRef) + "/functions");
        return { items: result.map(({ id, slug, name, status, version, updated_at }) => ({ id, slug, name, status, version, updatedAt: updated_at })) };
      },
    },
  },
});
