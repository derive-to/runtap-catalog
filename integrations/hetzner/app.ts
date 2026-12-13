import { defineApp } from "@runtap/sdk";
import { integer, object, text } from "../../lib/schema.ts";
import { json, query, request, segment } from "../../lib/http.ts";

const origin = "https://api.hetzner.cloud";
const base = origin + "/v1";
const resourceId = (name: string) => integer("Hetzner " + name + " ID", 1, Number.MAX_SAFE_INTEGER);
const serverId = resourceId("server");
const page = integer("Page number", 1, Number.MAX_SAFE_INTEGER);
const perPage = integer("Results per page", 1, 50);
const pageFields = { page, perPage };
const pagination = (input: { page?: number; perPage?: number }) => ({ page: input.page, per_page: input.perPage ?? 25 });
const server = (id: number) => base + "/servers/" + segment(id);

export default defineApp({
  name: "Hetzner Cloud",
  accounts: { hetzner: { scope: "personal", origin } },
  skills: {
    infrastructure: {
      instructions: "Resolve the server ID and inspect its state before requesting a power operation or snapshot. Record the returned action ID and check it with get_server_action before assuming a change completed.",
      tools: ["list_servers", "get_server", "list_volumes", "list_load_balancers", "create_snapshot", "get_server_action"],
    },
  },
  tools: {
    list_servers: {
      network: { accounts: ["hetzner"] },
      description: "Find servers in the connected Hetzner project, by name or label selector. Continue with meta.pagination.next_page.",
      readOnly: true,
      input: object({ ...pageFields, name: text("Exact server name"), selector: text("Label selector, e.g. environment=production") }, []),
      run: (ctx, input) => request(ctx.account("hetzner"), query(base + "/servers", {
        ...pagination(input), name: input.name, label_selector: input.selector,
      })),
    },
    get_server: {
      network: { accounts: ["hetzner"] },
      description: "Read a server's current status, network addresses, location and protection flags.",
      readOnly: true,
      input: object({ serverId }, ["serverId"]),
      run: (ctx, input) => request(ctx.account("hetzner"), server(input.serverId)),
    },
    list_volumes: {
      network: { accounts: ["hetzner"] },
      description: "List block storage volumes, attached servers and availability status. Continue with meta.pagination.next_page.",
      readOnly: true,
      input: object(pageFields, []),
      run: (ctx, input) => request(ctx.account("hetzner"), query(base + "/volumes", pagination(input))),
    },
    list_load_balancers: {
      network: { accounts: ["hetzner"] },
      description: "List load balancers, listener services and target health. Continue with meta.pagination.next_page.",
      readOnly: true,
      input: object(pageFields, []),
      run: (ctx, input) => request(ctx.account("hetzner"), query(base + "/load_balancers", pagination(input))),
    },
    list_snapshots: {
      network: { accounts: ["hetzner"] },
      description: "List saved server snapshots with descriptions and creation times. Continue with meta.pagination.next_page.",
      readOnly: true,
      input: object(pageFields, []),
      run: (ctx, input) => request(ctx.account("hetzner"), query(base + "/images", { ...pagination(input), type: "snapshot" })),
    },
    create_snapshot: {
      network: { accounts: ["hetzner"] },
      description: "Create a billable image snapshot of the server disk. Track completion via its returned action ID.",
      approval: true,
      input: object({ serverId, description: text("Snapshot description") }, ["serverId", "description"]),
      run: (ctx, input) => request(ctx.account("hetzner"), server(input.serverId) + "/actions/create_image", json("POST", {
        type: "snapshot", description: input.description,
      })),
    },
    change_server_power: {
      network: { accounts: ["hetzner"] },
      description: "Request power-on, graceful shutdown, or reboot. Shutdown and reboot can interrupt service; track the returned action ID.",
      approval: true,
      input: object({ serverId, action: { enum: ["poweron", "shutdown", "reboot"] } }, ["serverId", "action"]),
      run: (ctx, input) => request(ctx.account("hetzner"), server(input.serverId) + "/actions/" + segment(input.action), { method: "POST" }),
    },
    get_server_action: {
      network: { accounts: ["hetzner"] },
      description: "Check progress, status and errors for a previously returned server action ID.",
      readOnly: true,
      input: object({ actionId: resourceId("action") }, ["actionId"]),
      run: (ctx, input) => request(ctx.account("hetzner"), base + "/servers/actions/" + segment(input.actionId)),
    },
  },
});
