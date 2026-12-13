import { defineApp, type Broker } from "@runtap/sdk";
import { json, request, query, responseJson, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://tenant.invalid";
const identifier = (title: string) => ({ ...text(title, 63), pattern: "^[a-z_][a-z0-9_]*$" } as const);
const relation = identifier("Table or view name exposed through PostgREST");
const column = identifier("Column name");
const columns = { type: "array", items: column, minItems: 1, maxItems: 20, uniqueItems: true } as const;
const value = { type: ["string", "boolean", "number"], maxLength: 1000 } as const;
const operator = { type: "string", enum: ["eq", "neq", "gt", "gte", "lt", "lte"] } as const;
const paging = { limit: integer("Page size", 1, 100), offset: integer("Starting row offset", 0, 1000000) };
const reserved = new Set(["select", "order", "limit", "offset", "or", "and", "columns", "on_conflict"]);
const relationUrl = (relation: string) => `${origin}/${segment(relation)}`;

function filterColumn(column: string) {
  if (reserved.has(column)) throw new Error("Use a view to alias the filter column. Its name is reserved in PostgREST URLs.");
  return column;
}

type Row = Record<string, unknown>;

export default defineApp({
  name: "PostgreSQL",
  accounts: { postgresql: {
    origin, scope: "personal",
    async health({ account }: { account: Broker }) { await request(account, origin + "/", { headers: { accept: "application/openapi+json" } }); },
  } },
  skills: { data_access: { description: "Read approved PostgreSQL tables and views through PostgREST", tools: ["list_relations", "get_row", "list_rows", "insert_row"], instructions: "Discover relations available to the connected database role. Use a unique column to order stable pages and select only the columns you need. Database grants and row-level security control access." } },
  tools: {
    list_relations: {
      network: { accounts: ["postgresql"] },
      readOnly: true, description: "List table and view endpoints visible to the linked PostgREST role.",
      input: object({}, []),
      async run(ctx) {
        const spec = await request<{ paths?: Record<string, { get?: unknown; post?: unknown }> }>(ctx.account("postgresql"),
          origin + "/", { headers: { accept: "application/openapi+json" } });
        const items = Object.entries(spec.paths ?? {}).flatMap(([path, operations]) =>
          /^\/[a-z_][a-z0-9_]*$/.test(path) && (operations.get || operations.post)
            ? [{ name: path.slice(1), readable: Boolean(operations.get), insertable: Boolean(operations.post) }] : []);
        return { items };
      },
    },
    list_rows: {
      network: { accounts: ["postgresql"] },
      readOnly: true, description: "Page through a table or view using a stable sort column and optional typed comparison.",
      input: object({
        relation, columns, orderBy: column, descending: { type: "boolean" },
        filter: object({ column, operator, value }, ["column", "operator", "value"]), ...paging,
      }, ["relation", "columns", "orderBy"]),
      async run(ctx, { relation, columns, orderBy, descending = false, filter, offset = 0, limit = 20 }) {
        const params: Record<string, string | number> = {
          select: columns.join(","), order: `${orderBy}.${descending ? "desc" : "asc"}`, limit, offset,
        };
        if (filter) params[filterColumn(filter.column)] = `${filter.operator}.${filter.value}`;
        const response = await ctx.account("postgresql").fetch(query(relationUrl(relation), params), { headers: { prefer: "count=exact" } });
        const items = await responseJson<Row[]>(response);
        const total = /\/(\d+)$/.exec(response.headers["content-range"] ?? "")?.[1];
        const end = offset + items.length;
        const more = items.length > 0 && (total === undefined || end < Number(total));
        if (more && end > paging.offset.maximum) return { items, nextOffset: null, truncated: true };
        return { items, nextOffset: more ? end : null };
      },
    },
    get_row: {
      network: { accounts: ["postgresql"] },
      readOnly: true, description: "Find a single row by its primary or unique key. Returns null when no row matches.",
      input: object({ relation, columns, key: column, value }, ["relation", "columns", "key", "value"]),
      async run(ctx, { relation, columns, key, value }) {
        const items = await request<Row[]>(ctx.account("postgresql"), query(relationUrl(relation), {
          select: columns.join(","), limit: 2, [filterColumn(key)]: `eq.${value}`,
        }));
        if (items.length > 1) throw new Error("Multiple rows matched. Use a primary key or a unique column.");
        return items[0] ?? null;
      },
    },
    insert_row: {
      network: { accounts: ["postgresql"] },
      approval: true, description: "Insert one row and return its selected columns. Requires approval.",
      input: object({
        relation, columns, values: { type: "object", minProperties: 1, maxProperties: 50, propertyNames: column },
      }, ["relation", "columns", "values"]),
      async run(ctx, { relation, columns, values }) {
        const options = json("POST", values);
        const items = await request<Row[]>(ctx.account("postgresql"), query(relationUrl(relation), {
          select: columns.join(","),
        }), { ...options, headers: { ...options.headers, prefer: "return=representation" } });
        return items[0];
      },
    },
  },
});
