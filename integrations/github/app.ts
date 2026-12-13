import { defineApp, webhook, type Broker } from "@runtap/sdk";
import { json, request, responseJson, query, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://api.github.com";
const headers = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" };
const repository = { owner: text("Repository owner", 100), repo: text("Repository name", 100) };
const item = { ...repository, number: integer("Issue or pull request number", 1, Number.MAX_SAFE_INTEGER) };
const pagination = { page: integer("Page number", 1, Number.MAX_SAFE_INTEGER), limit: integer("Results per page", 1, 100) };
const state = { type: "string", enum: ["open", "closed", "all"] } as const;

const repoPath = ({ owner, repo }: { owner: string; repo: string }) => `/repos/${segment(owner)}/${segment(repo)}`;

function github<T>(account: Broker, path: string, method?: string, body?: unknown) {
  const options = method ? json(method, body) : {};
  return request<T>(account, origin + path, { ...options, headers: { ...options.headers, ...headers } });
}

async function paged(account: Broker, path: string, page = 1, limit = 30, params = {}) {
  const url = query(origin + path, { ...params, page, per_page: limit });
  const result = await account.fetch(url, { headers });
  const value = await responseJson<unknown>(result);
  const next = /<([^>]+)>;\s*rel="next"/.exec(result.headers.link ?? "");
  return { data: value, nextPage: next ? Number(new URL(next[1]).searchParams.get("page")) || null : null };
}

const delivery = object({
  id: text("GitHub delivery ID"),
  event: text("GitHub event name"),
  action: text("Action"),
  repository: text("Repository full name"),
  issueNumber: integer("Issue or pull request number", 1, Number.MAX_SAFE_INTEGER),
}, ["id", "event", "repository"]);

export default defineApp({
  name: "GitHub",
  publicOrigins: [origin],
  accounts: {
    github: {
      scope: "personal",
      origin,
      async health({ account }: { account: Broker }) {
        const profile = await github<{ login: string }>(account, "/user");
        return { displayName: profile.login };
      },
    },
  },
  events: {
    repository_event: { description: "A signed GitHub issue or pull request delivery", payload: delivery, filters: { repository: text("Repository full name"), event: text("Event name") } },
  },
  webhooks: {
    repository: webhook({
      account: "github",
      config: object(repository, ["owner", "repo"]),
      state: { type: "null" },
      setup: { signingSecret: "runtap", instructions: "Add the Runtap callback URL and secret in the repository’s Settings → Webhooks. Select application/json and subscribe to Issues and Pull requests." },
      async verify({ request, secret }) {
        const signature = request.headers.get("x-hub-signature-256");
        if (!secret || !signature || !/^sha256=[a-f0-9]{64}$/.test(signature)) return false;
        const bytes = Uint8Array.from(signature.slice(7).match(/.{2}/g) ?? [], byte => Number.parseInt(byte, 16));
        const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
        return crypto.subtle.verify("HMAC", key, bytes, await request.arrayBuffer());
      },
      async handle(ctx, { request, config }) {
        const event = request.headers.get("x-github-event");
        if (event === "ping") return new Response(null, { status: 204 });
        if (event !== "issues" && event !== "pull_request") return new Response(null, { status: 204 });
        const id = request.headers.get("x-github-delivery");
        const payload = await request.json() as { action?: string; number?: number; issue?: { number?: number }; repository?: { full_name?: string } };
        const fullName = payload.repository?.full_name;
        if (!id || fullName?.toLowerCase() !== `${config.owner}/${config.repo}`.toLowerCase()) return new Response(null, { status: 400 });
        const issueNumber = payload.number ?? payload.issue?.number;
        await ctx.emit("repository_event", { id, event, repository: fullName, ...(payload.action ? { action: payload.action } : {}), ...(issueNumber ? { issueNumber } : {}) }, { repository: fullName, event });
        return new Response(null, { status: 204 });
      },
    }),
  },
  skills: {
    issue_triage: { description: "Find and track work in a GitHub repository", tools: ["search_issues", "get_issue", "get_pull_request", "create_issue", "comment_on_issue"], instructions: "Search with repo:OWNER/REPO and is:issue or is:pr. Use the repository-local issue or pull request number for lookups and comments. Inspect the search results for duplicates before creating an issue." },
    ci_triage: {
      description: "Find the GitHub Actions job and step that failed for a pull request",
      tools: ["get_pull_request", "list_workflow_runs", "list_workflow_jobs"],
      instructions: "Use the pull request's head SHA to find matching workflow runs. Pass the workflow run's id as runId. Use nextPage to continue if the first page of runs or jobs lacks the failure. Report the failed job and step and link to the job's html_url.",
    },
  },
  tools: {
    list_repositories: {
      network: { accounts: ["github"] },
      description: "List repositories accessible to the signed-in user and return the next page number.",
      input: object(pagination, []), readOnly: true,
      run: (ctx, input) => paged(ctx.account("github"), "/user/repos", input.page, input.limit, { sort: "updated" }),
    },
    get_public_repository: {
      network: { publicOrigins: [origin] },
      description: "Get public repository stars, defaultBranch and openIssues (includes pull requests) without an account. Set includeIssueCount to return openIssueCount excluding pull requests.",
      input: object({ ...repository, includeIssueCount: { type: "boolean", title: "Count open issues separately from pull requests" } }, ["owner", "repo"]), readOnly: true,
      async run(ctx, input) {
        const { full_name, description, default_branch, html_url, language, stargazers_count, open_issues_count, archived } =
          await github<Record<string, unknown>>(ctx.http, repoPath(input));
        const summary = { fullName: full_name, description, defaultBranch: default_branch, url: html_url, language, stars: stargazers_count, openIssues: open_issues_count, archived };
        if (!input.includeIssueCount) return summary;
        const endpoint = query(origin + "/search/issues", { q: `repo:${full_name} is:issue is:open`, per_page: 1 });
        const result = await request<{ total_count: number; incomplete_results: boolean }>(ctx.http, endpoint, { headers });
        if (result.incomplete_results !== false || !Number.isSafeInteger(result.total_count) || result.total_count < 0) {
          throw new Error("GitHub returned an incomplete issue count. Try again later.");
        }
        return { ...summary, openIssueCount: result.total_count };
      },
    },
    get_repository: {
      network: { accounts: ["github"] },
      description: "Get a repository's default branch, visibility, description and URLs.",
      input: object(repository, ["owner", "repo"]), readOnly: true,
      run: (ctx, input) => github(ctx.account("github"), repoPath(input)),
    },
    search_issues: {
      network: { accounts: ["github"] },
      description: "Search issues and pull requests using GitHub qualifiers such as repo:OWNER/REPO, is:issue, is:pr and is:open.",
      input: object({ q: text("GitHub issue search query"), ...pagination }, ["q"]), readOnly: true,
      run: (ctx, { q, page, limit }) => paged(ctx.account("github"), "/search/issues", page, limit, { q }),
    },
    get_issue: {
      network: { accounts: ["github"] },
      description: "Retrieve an issue by its repository-local number, including its body, labels and assignees.",
      input: object(item, ["owner", "repo", "number"]), readOnly: true,
      run: (ctx, input) => github(ctx.account("github"), `${repoPath(input)}/issues/${input.number}`),
    },
    list_issue_comments: {
      network: { accounts: ["github"] },
      description: "Read a page of comments on an issue or the conversation of a pull request.",
      input: object({ ...item, ...pagination }, ["owner", "repo", "number"]), readOnly: true,
      run: (ctx, input) => paged(ctx.account("github"), `${repoPath(input)}/issues/${input.number}/comments`, input.page, input.limit),
    },
    create_issue: {
      network: { accounts: ["github"] },
      description: "Open an issue with a title and optional Markdown body. Requires approval.",
      input: object({ ...repository, title: text("Issue title", 256), body: text("Issue Markdown body", 65536), labels: { type: "array", items: text("Existing label name", 100), maxItems: 25 } }, ["owner", "repo", "title"]), approval: true,
      run: (ctx, input) => github(ctx.account("github"), `${repoPath(input)}/issues`, "POST", { title: input.title, body: input.body, labels: input.labels }),
    },
    comment_on_issue: {
      network: { accounts: ["github"] },
      description: "Post a Markdown comment to an issue or pull request conversation. Requires approval.",
      input: object({ ...item, body: text("Comment Markdown body", 65536) }, ["owner", "repo", "number", "body"]), approval: true,
      run: (ctx, input) => github(ctx.account("github"), `${repoPath(input)}/issues/${input.number}/comments`, "POST", { body: input.body }),
    },
    list_pull_requests: {
      network: { accounts: ["github"] },
      description: "List pull requests in a repository with an optional state filter.",
      input: object({ ...repository, state, ...pagination }, ["owner", "repo"]), readOnly: true,
      run: (ctx, input) => paged(ctx.account("github"), `${repoPath(input)}/pulls`, input.page, input.limit, { state: input.state }),
    },
    get_pull_request: {
      network: { accounts: ["github"] },
      description: "Read a pull request's description, branches, review metadata and merge state.",
      input: object(item, ["owner", "repo", "number"]), readOnly: true,
      run: (ctx, input) => github(ctx.account("github"), `${repoPath(input)}/pulls/${input.number}`),
    },
    list_pull_request_files: {
      network: { accounts: ["github"] },
      description: "Inspect changed files in a pull request with per-file status and available patch text.",
      input: object({ ...item, ...pagination }, ["owner", "repo", "number"]), readOnly: true,
      run: (ctx, input) => paged(ctx.account("github"), `${repoPath(input)}/pulls/${input.number}/files`, input.page, input.limit ?? 15),
    },
    list_workflow_runs: {
      network: { accounts: ["github"] },
      description: "List recent GitHub Actions runs by repository, with optional branch or commit SHA filters.",
      input: object({ ...repository, branch: text("Branch name"), headSha: text("Full commit SHA, such as a pull request's head.sha", 64), ...pagination }, ["owner", "repo"]), readOnly: true,
      run: (ctx, input) => paged(ctx.account("github"), `${repoPath(input)}/actions/runs`, input.page, input.limit, { branch: input.branch, head_sha: input.headSha }),
    },
    list_workflow_jobs: {
      network: { accounts: ["github"] },
      description: "Read GitHub Actions jobs and individual step conclusions for a workflow run. Defaults to its latest attempt.",
      input: object({
        ...repository,
        runId: integer("Workflow run ID from list_workflow_runs", 1, Number.MAX_SAFE_INTEGER),
        filter: { type: "string", enum: ["latest", "all"] },
        ...pagination,
      }, ["owner", "repo", "runId"]), readOnly: true,
      run: (ctx, input) => paged(ctx.account("github"), `${repoPath(input)}/actions/runs/${input.runId}/jobs`, input.page, input.limit, { filter: input.filter }),
    },
    list_releases: {
      network: { accounts: ["github"] },
      description: "List repository releases and their published notes and artifacts.",
      input: object({ ...repository, ...pagination }, ["owner", "repo"]), readOnly: true,
      run: (ctx, input) => paged(ctx.account("github"), `${repoPath(input)}/releases`, input.page, input.limit),
    },
  },
});
