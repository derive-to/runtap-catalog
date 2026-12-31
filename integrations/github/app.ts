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

const commit = (title: string) => ({ ...text(title, 40), pattern: "^[a-fA-F0-9]{40}$" });

type FileContent = { type: string; encoding: string; content: string };

function linesOf(file: FileContent) {
  if (file?.type !== "file" || file.encoding !== "base64" || typeof file.content !== "string") {
    throw new Error("Choose a UTF-8 text file up to 1 MB.");
  }
  const bytes = Uint8Array.from(atob(file.content), c => c.charCodeAt(0));
  if (bytes.includes(0)) throw new Error("Binary files are not supported.");
  const lines = new TextDecoder("utf-8", { fatal: true }).decode(bytes).split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

function excerpt(lines: string[], start: number, limit: number) {
  if (start > Math.max(1, lines.length)) throw new Error("Start line is past the end of the file.");
  const selected = lines.slice(start - 1, start - 1 + limit);
  while (new TextEncoder().encode(JSON.stringify(selected)).length > 10000) {
    selected.pop();
    if (!selected.length) throw new Error("This line exceeds the excerpt size limit.");
  }
  const end = start - 1 + selected.length;
  return { start, end, totalLines: lines.length, text: selected.join("\n"), nextLine: end < lines.length ? end + 1 : null };
}

type Comparison = {
  status: string;
  ahead_by: number;
  behind_by: number;
  merge_base_commit: { sha: string };
  commits: { sha: string }[];
};

const reviewComment = object({
  path: text("Changed file path", 1024),
  line: integer("Line in the file that the comment is about", 1, 1048576),
  startLine: integer("First line, for a comment on several lines", 1, 1048576),
  side: { type: "string", enum: ["LEFT", "RIGHT"], description: "RIGHT for the new version, LEFT for removed lines" },
  body: text("Comment Markdown body", 65536),
}, ["path", "line", "body"]);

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
    read_file: {
      network: { accounts: ["github"] }, readOnly: true,
      description: "Read UTF-8 source lines at a full commit SHA. Pass nextLine as start to continue.",
      input: object({
        ...repository, sha: commit("Full commit SHA"), path: text("Repository-relative file path", 1024),
        start: integer("First line, starting at 1", 1, 1048576), limit: integer("Lines to read", 1, 200),
      }, ["owner", "repo", "sha", "path"]),
      async run(ctx, { owner, repo, sha, path, start = 1, limit = 80 }) {
        const encoded = path.split("/").map(segment).join("/");
        const url = query(origin + repoPath({ owner, repo }) + "/contents/" + encoded, { ref: sha });
        const file = await request<FileContent>(ctx.account("github"), url, { headers });
        const excerpted = excerpt(linesOf(file), start, limit);
        return { owner, repo, sha, path, ...excerpted, url: `https://github.com/${owner}/${repo}/blob/${sha}/${encoded}#L${start}` };
      },
    },
    compare_commits: {
      network: { accounts: ["github"] }, readOnly: true,
      description: "Compare full base and head SHAs. Return divergence, merge base and a page of commit IDs on head since the merge base. Keep limit fixed across pages.",
      input: object({
        ...repository, base: commit("Full base SHA"), head: commit("Full head SHA"),
        page: integer("Page number", 1, 1000000), limit: integer("Commit IDs per page", 1, 25),
      }, ["owner", "repo", "base", "head"]),
      async run(ctx, { owner, repo, base, head, page = 1, limit = 25 }) {
        const url = query(origin + repoPath({ owner, repo }) + "/compare/" + base + "..." + head, { page, per_page: limit });
        const result = await request<Comparison>(ctx.account("github"), url, { headers });
        if (!result) throw new Error("GitHub returned an incomplete comparison.");
        const { status, ahead_by: ahead, behind_by: behind, merge_base_commit, commits } = result;
        if (!Array.isArray(commits) || !merge_base_commit) throw new Error("GitHub returned an incomplete comparison.");
        const ids = commits.map(c => c?.sha);
        if (![ahead, behind].every(n => Number.isSafeInteger(n) && n >= 0)
          || !["identical", "ahead", "behind", "diverged"].includes(status)
          || ![merge_base_commit.sha, ...ids].every(id => typeof id === "string" && /^[a-f0-9]{40}$/.test(id))
          || ids.length !== Math.min(limit, Math.max(0, ahead - (page - 1) * limit))) {
          throw new Error("GitHub returned an incomplete comparison.");
        }
        return { owner, repo, base, head, status, ahead, behind, mergeBase: merge_base_commit.sha,
          commits: ids, nextPage: page * limit < ahead ? page + 1 : null };
      },
    },
    list_review_comments: {
      network: { accounts: ["github"] },
      description: "Read a page of review comments on a pull request's code, with their files and lines.",
      input: object({ ...item, ...pagination }, ["owner", "repo", "number"]), readOnly: true,
      run: (ctx, input) => paged(ctx.account("github"), `${repoPath(input)}/pulls/${input.number}/comments`, input.page, input.limit),
    },
    review_pull_request: {
      network: { accounts: ["github"] },
      description: "Post one review on a pull request, with optional comments on lines of its diff. Pass the head commit you read. Requires approval.",
      input: object({
        ...item, sha: commit("Full head SHA the review is about"), body: text("Review Markdown body", 65536),
        event: { type: "string", enum: ["COMMENT", "REQUEST_CHANGES", "APPROVE"] },
        comments: { type: "array", items: reviewComment, maxItems: 50 },
      }, ["owner", "repo", "number", "sha", "body", "event"]), approval: true,
      run: (ctx, input) => github(ctx.account("github"), `${repoPath(input)}/pulls/${input.number}/reviews`, "POST", {
        commit_id: input.sha, body: input.body, event: input.event,
        comments: input.comments?.map(({ startLine, side = "RIGHT", ...comment }) => ({
          ...comment, side, ...(startLine === undefined ? {} : { start_line: startLine, start_side: side }),
        })),
      }),
    },
    open_pull_request: {
      network: { accounts: ["github"] },
      description: "Open a pull request from one branch into another in the same repository. Requires approval.",
      input: object({
        ...repository, head: { ...text("Branch the changes are on", 255), pattern: "^[^:]+$" }, base: text("Branch to merge into", 255),
        title: text("Title", 256), body: text("Description Markdown body", 65536), draft: { type: "boolean" },
      }, ["owner", "repo", "head", "base", "title"]), approval: true,
      run: (ctx, { head, base, title, body, draft, ...input }) =>
        github(ctx.account("github"), `${repoPath(input)}/pulls`, "POST", { head, base, title, body, draft }),
    },
    merge_pull_request: {
      network: { accounts: ["github"] },
      description: "Merge a pull request. Pass the head commit you read: the merge is refused if the branch has moved since. Requires approval.",
      input: object({
        ...item, sha: commit("Full head SHA the pull request must be at"),
        method: { type: "string", enum: ["merge", "squash", "rebase"], description: "Defaults to merge. Use one the repository allows." },
      }, ["owner", "repo", "number", "sha"]), approval: true,
      run: (ctx, input) => github(ctx.account("github"), `${repoPath(input)}/pulls/${input.number}/merge`, "PUT", {
        sha: input.sha, merge_method: input.method,
      }),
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
