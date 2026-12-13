import { defineApp } from "@runtap/sdk";
import { json, request, query, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

import { atlassianAccount, origin, resources } from "../../lib/atlassian.ts";

const cloudId = text("Site ID returned by list_sites", 100);
const issueId = text("Issue key or numeric ID", 50);
const fields = "summary,status,assignee,priority,issuetype,project,updated";
const limit = integer("Page size", 1, 100);
const path = (site: string) => `${origin}/ex/jira/${segment(site)}/rest/api/3`;

function document(text: string) {
  return {
    version: 1, type: "doc",
    content: text.split("\n").map(line => ({ type: "paragraph", content: line ? [{ type: "text", text: line }] : [] })),
  };
}

export default defineApp({
  name: "Jira",
  accounts: {
    atlassian: atlassianAccount("Read projects and issues", ["read:jira-work"]),
    publishing: atlassianAccount("Create issues, change status, or comment", ["read:jira-work", "write:jira-work"]),
  },
  skills: { issue_triage: { description: "Find and update Jira work items", tools: ["list_sites", "search_issues", "get_issue", "list_transitions", "transition_issue"], instructions: "Resolve the site ID with list_sites. Search work items with JQL such as project = ENG ORDER BY updated DESC. Use list_transitions to get the IDs of transitions available from the current status." } },
  tools: {
    list_sites: {
      network: { accounts: ["atlassian"] },
      readOnly: true, description: "List Atlassian sites accessible through this account, with the site ID to use in Jira requests.",
      input: object({}, []),
      run: ctx => request(ctx.account("atlassian"), resources),
    },
    list_projects: {
      network: { accounts: ["atlassian"] },
      readOnly: true, description: "Find Jira projects by optional name or key search.",
      input: object({ cloudId, search: text("Project name or key"), offset: integer("Starting offset", 0, 100000), limit }, ["cloudId"]),
      async run(ctx, { cloudId, search, offset = 0, limit = 30 }) {
        const response = await request<{ values: unknown[]; startAt: number; maxResults: number; isLast: boolean }>(ctx.account("atlassian"),
          query(path(cloudId) + "/project/search", { query: search, startAt: offset, maxResults: limit }));
        const next = response.startAt + response.maxResults;
        if (!response.isLast && next > 100000) return { items: response.values, nextOffset:null, truncated:true };
        return { items: response.values, nextOffset: response.isLast ? null : next };
      },
    },
    search_issues: {
      network: { accounts: ["atlassian"] },
      readOnly: true, description: "Search Jira using JQL and return matching issues and a next-page token.",
      input: object({ cloudId, jql: text("Jira Query Language expression", 3000), cursor: text("Next-page token", 4000), limit }, ["cloudId", "jql"]),
      async run(ctx, { cloudId, jql, cursor, limit = 30 }) {
        const response = await request<{ issues: unknown[]; nextPageToken?: string }>(ctx.account("atlassian"),
          query(path(cloudId) + "/search/jql", { jql, nextPageToken: cursor, maxResults: limit, fields }));
        return { items: response.issues, nextCursor: response.nextPageToken ?? null };
      },
    },
    get_issue: {
      network: { accounts: ["atlassian"] },
      readOnly: true, description: "Read a Jira issue including description, assignee, status, and due date.",
      input: object({ cloudId, issueId }, ["cloudId", "issueId"]),
      run: (ctx, input) => request(ctx.account("atlassian"), query(path(input.cloudId) + `/issue/${segment(input.issueId)}`, { fields: fields + ",description,duedate,parent,labels" })),
    },
    list_issue_types: {
      network: { accounts: ["atlassian"] },
      readOnly: true, description: "List issue types available in a project before creating a work item.",
      input: object({ cloudId, projectId: text("Numeric project ID", 30) }, ["cloudId", "projectId"]),
      run: (ctx, { cloudId, projectId }) => request(ctx.account("atlassian"), query(path(cloudId) + "/issuetype/project", { projectId })),
    },
    create_issue: {
      network: { accounts: ["publishing"] },
      approval: true, description: "Open a Jira issue with a summary and optional plain text description. Requires approval.",
      input: object({ cloudId, projectKey: text("Jira project key", 100), issueTypeId: text("Issue type ID", 30), summary: text("Issue summary", 255), description: text("Plain text description", 20000) }, ["cloudId", "projectKey", "issueTypeId", "summary"]),
      run: (ctx, { cloudId, projectKey, issueTypeId, summary, description }) => request(ctx.account("publishing"), path(cloudId) + "/issue", json("POST", {
        fields: { project: { key: projectKey }, issuetype: { id: issueTypeId }, summary, ...(description ? { description: document(description) } : {}) },
      })),
    },
    list_transitions: {
      network: { accounts: ["atlassian"] },
      readOnly: true, description: "List workflow transitions available for a particular issue and their IDs.",
      input: object({ cloudId, issueId }, ["cloudId", "issueId"]),
      run: (ctx, input) => request(ctx.account("atlassian"), path(input.cloudId) + `/issue/${segment(input.issueId)}/transitions`),
    },
    transition_issue: {
      network: { accounts: ["publishing"] },
      approval: true, description: "Move an issue using an available Jira transition ID. Requires approval.",
      input: object({ cloudId, issueId, transitionId: text("ID from list_transitions", 30) }, ["cloudId", "issueId", "transitionId"]),
      async run(ctx, { cloudId, issueId, transitionId }) {
        await request(ctx.account("publishing"), path(cloudId) + `/issue/${segment(issueId)}/transitions`, json("POST", { transition: { id: transitionId } }));
        return { issueId, transitionId };
      },
    },
    comment_on_issue: {
      network: { accounts: ["publishing"] },
      approval: true, description: "Post a plain text comment on a Jira issue. Requires approval.",
      input: object({ cloudId, issueId, text: text("Comment text", 20000) }, ["cloudId", "issueId", "text"]),
      run: (ctx, { cloudId, issueId, text }) => request(ctx.account("publishing"), path(cloudId) + `/issue/${segment(issueId)}/comment`, json("POST", { body: document(text) })),
    },
  },
});
