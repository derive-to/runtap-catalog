import { defineApp } from "@runtap/sdk";
import { query, request, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://api.github.com";
const headers = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "runtap-github-source" };
const repository = {
  owner: { ...text("Repository owner", 100), pattern: "^[A-Za-z0-9-]+$" },
  repo: { ...text("Repository name", 100), pattern: "^[A-Za-z0-9._-]+$" },
};
const commit = (title: string) => ({ ...text(title, 40), pattern: "^[a-fA-F0-9]{40}$" });
const root = (owner: string, repo: string) => origin + "/repos/" + segment(owner) + "/" + segment(repo);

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

export default defineApp({
  name: "GitHub Source",
  accounts: {
    source: {
      scope: "personal", origin,
      guide: "Use a fine-grained token with Contents read access on selected repositories only.",
      allowedRequests: [{ method: "GET", path: "/repos/*" }],
    },
  },
  tools: {
    read_file: {
      network: { accounts: ["source"] }, readOnly: true,
      description: "Read UTF-8 source lines at a full commit SHA. Pass nextLine as start to continue.",
      input: object({
        ...repository, sha: commit("Full commit SHA"), path: text("Repository-relative file path", 1024),
        start: integer("First line, starting at 1", 1, 1048576), limit: integer("Lines to read", 1, 200),
      }, ["owner", "repo", "sha", "path"]),
      async run(ctx, { owner, repo, sha, path, start = 1, limit = 80 }) {
        const encoded = path.split("/").map(segment).join("/");
        const url = query(root(owner, repo) + "/contents/" + encoded, { ref: sha });
        const file = await request<FileContent>(ctx.account("source"), url, { headers });
        const excerpted = excerpt(linesOf(file), start, limit);
        return { owner, repo, sha, path, ...excerpted, url: `https://github.com/${owner}/${repo}/blob/${sha}/${encoded}#L${start}` };
      },
    },
    compare_commits: {
      network: { accounts: ["source"] }, readOnly: true,
      description: "Compare full base and head SHAs. Return divergence, merge base and a page of commit IDs on head since the merge base. Keep limit fixed across pages.",
      input: object({
        ...repository, base: commit("Full base SHA"), head: commit("Full head SHA"),
        page: integer("Page number", 1, 1000000), limit: integer("Commit IDs per page", 1, 25),
      }, ["owner", "repo", "base", "head"]),
      async run(ctx, { owner, repo, base, head, page = 1, limit = 25 }) {
        const url = query(root(owner, repo) + "/compare/" + base + "..." + head, { page, per_page: limit });
        const result = await request<Comparison>(ctx.account("source"), url, { headers });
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
  },
});
