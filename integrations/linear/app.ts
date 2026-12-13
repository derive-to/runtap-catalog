import { defineApp, ProviderError, type Broker } from "@runtap/sdk";
import { json, query, request, responseJson } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://api.linear.app";
const page = { limit: integer("Page size", 1, 100), cursor: text("Cursor from the previous page", 2000) };
const id = text("Linear issue UUID or identifier, such as ENG-123", 100);
const teamId = text("Linear team UUID", 100);
const fields = "id identifier title url priority updatedAt state { id name type } assignee { id name } team { id key }";
const pageInfo = "pageInfo { endCursor hasNextPage }";

interface Envelope<T> {
  data?: T;
  errors?: { extensions?: { code?: string } }[];
}
interface Page<T> {
  nodes: T[];
  pageInfo: { endCursor: string | null; hasNextPage: boolean };
}
type RecordData = Record<string, unknown>;

async function graphql<T>(account: Broker, document: string, variables = {}) {
  const url = origin + "/graphql";
  const response = await account.fetch(url, json("POST", { query: document, variables }));
  const result = await responseJson<Envelope<T>>(response);
  if (result.errors?.length) {
    const codes = result.errors.flatMap(error => {
      const code = error.extensions?.code;
      return code && /^[a-zA-Z0-9_]{1,60}$/.test(code) ? [code] : [];
    });
    if (codes.includes("RATELIMITED")) {
      throw new ProviderError(429, "Linear rate limit reached. Retry after the quota resets.");
    }
    throw new ProviderError(codes.includes("FORBIDDEN") ? 403 : 400, `Linear rejected the operation${codes.length ? ` (${codes.join(", ")})` : ""}. Check the identifiers and account permissions.`);
  }
  if (!result.data) throw new Error("Linear returned no operation data.");
  return result.data;
}

function paged<T>({ nodes, pageInfo }: Page<T>) {
  return { items: nodes, nextCursor: pageInfo.hasNextPage ? pageInfo.endCursor : null };
}

function changed(result: { success: boolean }, action: string) {
  if (!result.success) throw new Error(`Linear could not ${action}. Check that the selected team and issue are writable.`);
}

const reader = {
      origin, scope: "personal",
      oauth: {
        authorizationEndpoint: "https://linear.app/oauth/authorize",
        clientAuthentication: "client_secret_post",
        tokenEndpoint: origin + "/oauth/token",
        scopes: ["read"],
        scopeSeparator: ",",
      },
      async health({ account }: { account: Broker }) {
        const result = await request<Envelope<{ viewer: { name: string } }>>(account, query(origin + "/graphql", { query: "{ viewer { name } }" }));
        if (result.errors?.length || !result.data?.viewer) throw new Error("Linear could not read the connected profile.");
        return { displayName: result.data.viewer.name };
      },
    } as const;

export default defineApp({
  name: "Linear",
  accounts: {
    linear: { ...reader, purpose: "Read teams, projects, and issues" },
    publishing: {
      ...reader, purpose: "Create, edit, or comment on issues",
      oauth: { ...reader.oauth, scopes: [...reader.oauth.scopes, "write"] },
    },
  },
  skills: {
    triage: { description: "Find, create and route issues to a Linear team", tools: ["list_teams", "search_issues", "get_issue", "list_workflow_states", "create_issue", "update_issue"], instructions: "Find the team UUID with list_teams and search for duplicates. Use list_workflow_states for valid state IDs. Open issues with the team UUID and use issue identifiers such as ENG-123 for follow-up." },
  },
  tools: {
    list_teams: {
      network: { accounts: ["linear"] },
      readOnly: true, description: "List accessible teams and their UUIDs and keys.",
      input: object(page, []),
      async run(ctx, { limit = 30, cursor }) {
        const { teams } = await graphql<{ teams: Page<RecordData> }>(ctx.account("linear"),
          `query Teams($first: Int!, $after: String) { teams(first: $first, after: $after) { nodes { id key name description } ${pageInfo} } }`, { first: limit, after: cursor });
        return paged(teams);
      },
    },
    list_projects: {
      network: { accounts: ["linear"] },
      readOnly: true, description: "List accessible projects with their URLs and lifecycle summaries.",
      input: object(page, []),
      async run(ctx, { limit = 30, cursor }) {
        const { projects } = await graphql<{ projects: Page<RecordData> }>(ctx.account("linear"),
          `query Projects($first: Int!, $after: String) { projects(first: $first, after: $after) { nodes { id name url description status { id name } } ${pageInfo} } }`, { first: limit, after: cursor });
        return paged(projects);
      },
    },
    list_workflow_states: {
      network: { accounts: ["linear"] },
      readOnly: true, description: "Find the status UUIDs for a team before moving issues.",
      input: object({ teamId, ...page }, ["teamId"]),
      async run(ctx, { teamId, limit = 30, cursor }) {
        const { workflowStates } = await graphql<{ workflowStates: Page<RecordData> }>(ctx.account("linear"),
          `query States($first: Int!, $after: String, $teamId: ID!) { workflowStates(first: $first, after: $after, filter: {team: {id: {eq: $teamId}}}) { nodes { id name type position } ${pageInfo} } }`, { first: limit, after: cursor, teamId });
        return paged(workflowStates);
      },
    },
    search_issues: {
      network: { accounts: ["linear"] },
      readOnly: true, description: "Search accessible issues by text, optionally restricting search to one Linear team.",
      input: object({ term: text("Issue search text", 1024), teamId, ...page }, ["term"]),
      async run(ctx, { term, teamId, limit = 20, cursor }) {
        const { searchIssues } = await graphql<{ searchIssues: Page<RecordData> }>(ctx.account("linear"),
          `query Search($term: String!, $teamId: String, $first: Int!, $after: String) { searchIssues(term: $term, teamId: $teamId, first: $first, after: $after) { nodes { ${fields} } ${pageInfo} } }`,
          { term, teamId, first: limit, after: cursor });
        return paged(searchIssues);
      },
    },
    get_issue: {
      network: { accounts: ["linear"] },
      readOnly: true, description: "Read a specific issue's description, status and assignment. Accepts an issue identifier or UUID.",
      input: object({ id }, ["id"]),
      async run(ctx, { id }) {
        const { issue } = await graphql<{ issue: RecordData }>(ctx.account("linear"),
          `query Issue($id: String!) { issue(id: $id) { ${fields} description createdAt } }`, { id });
        return issue;
      },
    },
    list_issue_comments: {
      network: { accounts: ["linear"] },
      readOnly: true, description: "Read a page of comments on a specific issue.",
      input: object({ id, ...page }, ["id"]),
      async run(ctx, { id, limit = 20, cursor }) {
        const { issue } = await graphql<{ issue: { comments: Page<RecordData> } }>(ctx.account("linear"),
          `query Comments($id: String!, $first: Int!, $after: String) { issue(id: $id) { comments(first: $first, after: $after) { nodes { id body url createdAt user { name } } ${pageInfo} } } }`,
          { id, first: limit, after: cursor });
        return paged(issue.comments);
      },
    },
    create_issue: {
      network: { accounts: ["publishing"] },
      approval: true, description: "Create an issue in a team and return its identifier and URL. Requires approval.",
      input: object({ teamId, title: text("Issue title", 255), description: text("Issue Markdown description", 65536), projectId: text("Project UUID", 100), assigneeId: text("Assignee UUID", 100), priority: integer("Priority from 0 (none) to 4 (low)", 0, 4) }, ["teamId", "title"]),
      async run(ctx, input) {
        const { issueCreate } = await graphql<{ issueCreate: { success: boolean; issue: RecordData } }>(ctx.account("publishing"),
          `mutation Create($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { ${fields} } } }`, { input });
        changed(issueCreate, "create the issue");
        return issueCreate.issue;
      },
    },
    update_issue: {
      network: { accounts: ["publishing"] },
      approval: true, description: "Change an issue's title, priority, workflow state or assignee. Requires approval.",
      input: object({ id, title: text("New title", 255), stateId: text("Team workflow state UUID", 100), assigneeId: text("New assignee UUID", 100), priority: integer("Priority from 0 (none) to 4 (low)", 0, 4) }, ["id"]),
      async run(ctx, { id, ...input }) {
        if (!Object.keys(input).length) throw new Error("Provide at least one issue field to change.");
        const { issueUpdate } = await graphql<{ issueUpdate: { success: boolean; issue: RecordData } }>(ctx.account("publishing"),
          `mutation Update($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success issue { ${fields} } } }`, { id, input });
        changed(issueUpdate, "update the issue");
        return issueUpdate.issue;
      },
    },
    comment_on_issue: {
      network: { accounts: ["publishing"] },
      approval: true, description: "Post a Markdown comment. Use the issue UUID from get_issue. Requires approval.",
      input: object({ issueId: text("Issue UUID", 100), body: text("Comment Markdown body", 65536) }, ["issueId", "body"]),
      async run(ctx, input) {
        const { commentCreate } = await graphql<{ commentCreate: { success: boolean; comment: RecordData } }>(ctx.account("publishing"),
          "mutation Comment($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { id url body } } }", { input });
        changed(commentCreate, "post the comment");
        return commentCreate.comment;
      },
    },
  },
});
