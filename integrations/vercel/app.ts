import { defineApp, webhook } from "@runtap/sdk";
import { json, query, request, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://api.vercel.com";
const teamId = text("Vercel team ID, if required by the token");
const projectId = text("Vercel project ID");
const deploymentId = text("Vercel deployment ID");
const limit = integer("Number of results per page");
const timestamp = integer("Pagination cursor in milliseconds since Unix epoch", 1, Number.MAX_SAFE_INTEGER);
const target = { enum: ["preview", "production"] } as const;

const deploymentTypes = ["deployment.ready", "deployment.succeeded", "deployment.error", "deployment.canceled"] as const;
const deploymentType = { enum: deploymentTypes } as const;

export default defineApp({
  name: "Vercel",
  accounts: { vercel: { scope: "personal", origin } },
  events: {
    deployment_changed: {
      description: "A Vercel deployment finished building, failed or was canceled.",
      visibility: "caller",
      payload: object({ eventId: text("Vercel event ID"), type: deploymentType, deploymentId,
        projectId, url: text("Deployment URL", 2000) }, ["eventId", "type", "deploymentId"]),
      filters: { type: deploymentType, projectId },
    },
  },
  webhooks: {
    deployment_updates: webhook({
      account: "vercel",
      setup: {
        signingSecret: "provider",
        instructions: "Create a Vercel team webhook with the callback URL. Select deployment ready, succeeded, error and canceled as available. Enter its signing secret here.",
      },
      config: object({}, []),
      state: { type: "null" },
      async verify({ request, secret }) {
        const signature = request.headers.get("x-vercel-signature");
        if (request.method !== "POST" || !signature || !/^[a-f0-9]{40}$/i.test(signature)) return false;
        const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret),
          { name: "HMAC", hash: "SHA-1" }, false, ["verify"]);
        const bytes = Uint8Array.from(signature.match(/../g)!, pair => parseInt(pair, 16));
        return crypto.subtle.verify("HMAC", key, bytes, await request.arrayBuffer());
      },
      async handle(context, { request }) {
        const event = await request.json() as {
          id?: string;
          type?: typeof deploymentTypes[number];
          payload?: { project?: { id?: string }; projectId?: string; deployment?: { id?: string; url?: string } };
        } | null;
        if (!event?.type || !deploymentTypes.includes(event.type)) return new Response(null, { status: 204 });
        const deployment = event.payload?.deployment;
        if (!event.id || !deployment?.id) return new Response("Missing deployment event identifiers", { status: 400 });
        const projectId = event.payload?.project?.id ?? event.payload?.projectId;
        await context.emit("deployment_changed", {
          eventId: event.id, type: event.type, deploymentId: deployment.id,
          ...(projectId ? { projectId } : {}), ...(deployment.url ? { url: deployment.url } : {}),
        }, { type: event.type, ...(projectId ? { projectId } : {}) });
        return new Response(null, { status: 204 });
      },
    }),
  },
  skills: {
    releases: {
      instructions: "Find the project and deployment within the token's team. Inspect readyState and build events before requesting a redeploy or cancellation. Use the resulting deployment ID to check progress.",
      tools: ["list_projects", "list_deployments", "get_deployment", "get_build_events", "redeploy"],
    },
  },
  tools: {
    list_projects: {
      network: { accounts: ["vercel"] },
      description: "List projects in the selected Vercel team or token's default team. Pass pagination.next as until.",
      readOnly: true,
      input: object({ teamId, until: timestamp, limit }, []),
      run: (ctx, input) => request(ctx.account("vercel"), query(origin + "/v10/projects", {
        teamId: input.teamId, until: input.until, limit: input.limit ?? 25,
      })),
    },
    list_deployments: {
      network: { accounts: ["vercel"] },
      description: "Find Vercel deployments by project, environment or build state. Pass pagination.next as until.",
      readOnly: true,
      input: object({
        teamId, projectId, limit, until: timestamp, target,
        state: { enum: ["BUILDING", "ERROR", "INITIALIZING", "QUEUED", "READY", "CANCELED"] },
      }, []),
      run: (ctx, input) => request(ctx.account("vercel"), query(origin + "/v7/deployments", {
        teamId: input.teamId, projectId: input.projectId, limit: input.limit ?? 25,
        until: input.until, target: input.target, state: input.state,
      })),
    },
    get_deployment: {
      network: { accounts: ["vercel"] },
      description: "Read a deployment's URL, readyState, aliases and commit metadata.",
      readOnly: true,
      input: object({ teamId, deploymentId }, ["deploymentId"]),
      run: (ctx, input) => request(ctx.account("vercel"), query(origin + "/v13/deployments/" + segment(input.deploymentId), { teamId: input.teamId })),
    },
    get_build_events: {
      network: { accounts: ["vercel"] },
      description: "Read a bounded batch of build events and logs for a deployment. Use since and until to select a time window.",
      readOnly: true,
      input: object({ teamId, deploymentId, limit, since: timestamp, until: timestamp }, ["deploymentId"]),
      run: (ctx, input) => request(ctx.account("vercel"), query(origin + "/v3/deployments/" + segment(input.deploymentId) + "/events", {
        teamId: input.teamId, limit: input.limit ?? 50, since: input.since, until: input.until, follow: 0,
      })),
    },
    redeploy: {
      network: { accounts: ["vercel"] },
      description: "Create a new deployment from a previous deployment's source. Set production only when the production aliases should move.",
      approval: true,
      input: object({ teamId, deploymentId, projectName: text("Vercel project name"), target }, ["deploymentId", "projectName", "target"]),
      run: (ctx, input) => request(ctx.account("vercel"), query(origin + "/v13/deployments", { teamId: input.teamId }), json("POST", {
        name: input.projectName, deploymentId: input.deploymentId, target: input.target === "production" ? "production" : undefined,
      })),
    },
    cancel_deployment: {
      network: { accounts: ["vercel"] },
      description: "Cancel a queued or in-progress Vercel deployment. Use get_deployment to verify readyState afterward.",
      approval: true,
      input: object({ teamId, deploymentId }, ["deploymentId"]),
      run: (ctx, input) => request(ctx.account("vercel"), query(origin + "/v12/deployments/" + segment(input.deploymentId) + "/cancel", {
        teamId: input.teamId,
      }), { method: "PATCH" }),
    },
  },
});
