import { defineApp, type Broker } from "@runtap/sdk";
import { json, request, responseJson, query, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://gitlab.com";
const base = origin + "/api/v4";
const project = text("Project ID or full namespace/project path", 500);
const iid = integer("Project-local issue or merge request IID", 1, Number.MAX_SAFE_INTEGER);
const scoped = { project, iid };
const paging = { page: integer("Page number", 1, Number.MAX_SAFE_INTEGER), limit: integer("Page size", 1, 100) };
const projectPath = (id: string) => `/projects/${segment(id)}`;

async function paged(account: Broker, path: string, { page = 1, limit = 20 }: { page?: number; limit?: number }, filters = {}) {
  const response = await account.fetch(query(base + path, { ...filters, page, per_page: limit }));
  const items = await responseJson<unknown[]>(response);
  const nextLink = /<([^>]+)>;\s*rel="next"/.exec(response.headers.link ?? "")?.[1];
  const next = response.headers["x-next-page"] ?? (nextLink ? new URL(nextLink).searchParams.get("page") : null);
  return { items, nextPage: next && /^\d+$/.test(next) ? Number(next) : null };
}

export default defineApp({
  name: "GitLab",
  accounts: {
    gitlab: {
      origin, scope: "personal",
      async health({ account }: { account: Broker }) {
        return { displayName: (await request<{ username: string }>(account, base + "/user")).username };
      },
    },
  },
  skills: {
    review: { description: "Inspect merge requests and CI results in GitLab", tools: ["list_projects", "list_merge_requests", "get_merge_request", "list_merge_request_diffs", "list_pipelines", "list_pipeline_jobs"], instructions: "Use the full project path or its numeric project ID. Merge requests and issues use a project-local IID. Pipelines use the pipeline ID returned by list_pipelines." },
  },
  tools: {
    list_projects: {
      network: { accounts: ["gitlab"] },
      description: "Find projects the signed-in user belongs to by optional name or path search.",
      readOnly: true, input: object({ search: text("Project search text"), ...paging }, []),
      run: (ctx, input) => paged(ctx.account("gitlab"), "/projects", input, { membership: true, search: input.search, order_by: "last_activity_at", simple: true }),
    },
    get_project: {
      network: { accounts: ["gitlab"] },
      description: "Read a project's visibility, default branch, description, and URLs.",
      readOnly: true, input: object({ project }, ["project"]),
      run: (ctx, input) => request(ctx.account("gitlab"), base + projectPath(input.project)),
    },
    list_issues: {
      network: { accounts: ["gitlab"] },
      description: "List project issues with an optional state filter and title or description search.",
      readOnly: true, input: object({ project, state: { type: "string", enum: ["opened", "closed", "all"] }, search: text("Issue search text"), ...paging }, ["project"]),
      run: (ctx, input) => paged(ctx.account("gitlab"), projectPath(input.project) + "/issues", input, { state: input.state, search: input.search }),
    },
    get_issue: {
      network: { accounts: ["gitlab"] },
      description: "Read a project issue's description, labels, and assignees by its project-local IID.",
      readOnly: true, input: object(scoped, ["project", "iid"]),
      run: (ctx, input) => request(ctx.account("gitlab"), base + projectPath(input.project) + `/issues/${input.iid}`),
    },
    create_issue: {
      network: { accounts: ["gitlab"] },
      description: "Open an issue with title and optional Markdown description. Requires approval.",
      approval: true, input: object({ project, title: text("Issue title", 255), description: text("Markdown description", 65536), labels: text("Comma-separated labels", 500) }, ["project", "title"]),
      run: (ctx, { project, ...body }) => request(ctx.account("gitlab"), base + projectPath(project) + "/issues", json("POST", body)),
    },
    comment_on_issue: {
      network: { accounts: ["gitlab"] },
      description: "Add a Markdown note to a GitLab issue. Requires approval.",
      approval: true, input: object({ ...scoped, body: text("Markdown note", 65536) }, ["project", "iid", "body"]),
      run: (ctx, input) => request(ctx.account("gitlab"), base + projectPath(input.project) + `/issues/${input.iid}/notes`, json("POST", { body: input.body })),
    },
    list_merge_requests: {
      network: { accounts: ["gitlab"] },
      description: "List merge requests in a project with an optional state filter.",
      readOnly: true, input: object({ project, state: { type: "string", enum: ["opened", "closed", "merged", "locked", "all"] }, ...paging }, ["project"]),
      run: (ctx, input) => paged(ctx.account("gitlab"), projectPath(input.project) + "/merge_requests", input, { state: input.state }),
    },
    get_merge_request: {
      network: { accounts: ["gitlab"] },
      description: "Inspect a merge request's description, branches, review, and merge state.",
      readOnly: true, input: object(scoped, ["project", "iid"]),
      run: (ctx, input) => request(ctx.account("gitlab"), base + projectPath(input.project) + `/merge_requests/${input.iid}`),
    },
    list_merge_request_diffs: {
      network: { accounts: ["gitlab"] },
      description: "Read a page of file diffs for a merge request.",
      readOnly: true, input: object({ ...scoped, ...paging, limit: integer("Page size", 1, 20) }, ["project", "iid"]),
      run: (ctx, input) => paged(ctx.account("gitlab"), projectPath(input.project) + `/merge_requests/${input.iid}/diffs`, input),
    },
    list_pipelines: {
      network: { accounts: ["gitlab"] },
      description: "List project CI pipelines with an optional branch or tag filter.",
      readOnly: true, input: object({ project, ref: text("Branch or tag"), ...paging }, ["project"]),
      run: (ctx, input) => paged(ctx.account("gitlab"), projectPath(input.project) + "/pipelines", input, { ref: input.ref }),
    },
    list_pipeline_jobs: {
      network: { accounts: ["gitlab"] },
      description: "List jobs and their statuses for a particular project pipeline.",
      readOnly: true, input: object({ project, pipelineId: integer("Pipeline ID", 1, Number.MAX_SAFE_INTEGER), ...paging }, ["project", "pipelineId"]),
      run: (ctx, input) => paged(ctx.account("gitlab"), projectPath(input.project) + `/pipelines/${input.pipelineId}/jobs`, input),
    },
    list_releases: {
      network: { accounts: ["gitlab"] },
      description: "List project releases with notes, tag references, and associated links.",
      readOnly: true, input: object({ project, ...paging }, ["project"]),
      run: (ctx, input) => paged(ctx.account("gitlab"), projectPath(input.project) + "/releases", input),
    },
  },
});
