import { defineApp } from "@runtap/sdk";
import { googleAccount } from "../../lib/google.ts";
import { json, query, request, segment } from "../../lib/http.ts";
import { integer, object, text } from "../../lib/schema.ts";

const origin = "https://sheets.googleapis.com";
const base = origin + "/v4/spreadsheets";
const spreadsheetId = text("Spreadsheet ID from its Google Sheets URL");
const range = text("A1 range, e.g. 'Weekly Report'!A1:C100");
const mode = { enum: ["RAW", "USER_ENTERED"], title: "RAW stores literal values; USER_ENTERED interprets formulas and dates" } as const;
const valueRender = { enum: ["FORMATTED_VALUE", "UNFORMATTED_VALUE", "FORMULA"] } as const;
const rows = {
  type: "array", minItems: 1, maxItems: 1000,
  items: { type: "array", minItems: 1, maxItems: 100, items: { type: ["string", "number", "boolean", "null"] } },
} as const;
const spreadsheet = (id: string) => base + "/" + segment(id);
const values = (id: string, a1: string) => spreadsheet(id) + "/values/" + segment(a1);

export default defineApp({
  name: "Google Sheets",
  accounts: {
    google: googleAccount(origin, "Read spreadsheets", ["spreadsheets.readonly"]),
    google_write: googleAccount(origin, "Create and edit spreadsheets", ["spreadsheets"]),
  },
  skills: {
    reporting: {
      instructions: "Read workbook metadata and use explicit sheet names in A1 ranges. Use RAW values and append_rows for recurring reports. Each append adds rows, so verify the updatedRange before retrying an ambiguous failure.",
      tools: ["get_spreadsheet", "read_values", "batch_read_values", "read_report", "append_rows"],
    },
  },
  tools: {
    get_spreadsheet: {
      network: { accounts: ["google"] },
      description: "Read workbook metadata including tab names and IDs, locale and grid sizes.",
      readOnly: true,
      input: object({ spreadsheetId }, ["spreadsheetId"]),
      run: (ctx, input) => request(ctx.account("google"), query(spreadsheet(input.spreadsheetId), {
        fields: "spreadsheetId,spreadsheetUrl,properties(title,locale,timeZone),sheets(properties)",
      })),
    },
    read_values: {
      network: { accounts: ["google"] },
      description: "Read cells in one bounded A1 range as rows. Choose UNFORMATTED_VALUE for numeric processing or FORMULA to inspect formulas.",
      readOnly: true,
      input: object({ spreadsheetId, range, valueRender }, ["spreadsheetId", "range"]),
      run: (ctx, input) => request(ctx.account("google"), query(values(input.spreadsheetId, input.range), {
        valueRenderOption: input.valueRender ?? "UNFORMATTED_VALUE", majorDimension: "ROWS",
      })),
    },
    read_report: {
      network: { accounts: ["google"] },
      description: "Summarize a small A1 range as a plain-text report for workflow handoffs. Uses the first row as headers when present. Returns text, rowCount and the resolved range.",
      readOnly: true,
      input: object({ spreadsheetId, range, title: text("Report heading", 120), maxRows: integer("Maximum data rows to include", 1, 25) }, ["spreadsheetId", "range", "title"]),
      run: async (ctx, input) => {
        const result = await request<{ range: string; values?: readonly (readonly string[])[] }>(ctx.account("google"),
          query(values(input.spreadsheetId, input.range), { valueRenderOption: "FORMATTED_VALUE", majorDimension: "ROWS" }));
        const [headers = [], ...data] = result.values ?? [];
        const maxRows = input.maxRows ?? 10;
        const lines = data.slice(0, maxRows).map(row => row.slice(0, 8).map((cell, index) => {
          const label = headers[index] || "Column " + (index + 1);
          return label.replace(/\s+/g, " ").slice(0, 30) + ": " + cell.replace(/\s+/g, " ").slice(0, 100);
        }).join(" · "));
        const report = [input.title, ...lines, ...(data.length > maxRows ? ["Additional rows omitted: " + (data.length - maxRows)] : [])].join("\n");
        const safe = report.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        const text = safe.length > 3900 ? safe.slice(0, 3900) + "\n[Report truncated]" : safe;
        return { text, rowCount: data.length, range: result.range };
      },
    },
    batch_read_values: {
      network: { accounts: ["google"] },
      description: "Read multiple bounded ranges in one call. The valueRanges array follows the input range order.",
      readOnly: true,
      input: object({ spreadsheetId, ranges: { type: "array", minItems: 1, maxItems: 50, items: range }, valueRender }, ["spreadsheetId", "ranges"]),
      run: (ctx, input) => {
        const url = new URL(query(spreadsheet(input.spreadsheetId) + "/values:batchGet", {
          valueRenderOption: input.valueRender ?? "UNFORMATTED_VALUE", majorDimension: "ROWS",
        }));
        for (const range of input.ranges) url.searchParams.append("ranges", range);
        return request(ctx.account("google"), url.href);
      },
    },
    append_rows: {
      network: { accounts: ["google_write"] },
      approval: true,
      description: "Append rows below the logical table identified by an A1 range. Defaults to literal RAW values; returns updates.updatedRange. Check the sheet before retrying an uncertain result.",
      input: object({ spreadsheetId, range, rows, mode }, ["spreadsheetId", "range", "rows"]),
      run: (ctx, input) => request(ctx.account("google_write"), query(values(input.spreadsheetId, input.range) + ":append", {
        valueInputOption: input.mode ?? "RAW", insertDataOption: "INSERT_ROWS",
      }), json("POST", { majorDimension: "ROWS", values: input.rows })),
    },
    update_values: {
      network: { accounts: ["google_write"] },
      description: "Overwrite supplied cells in an explicit A1 range. Use empty strings to clear selected cells; null means skip the cell.",
      approval: true,
      input: object({ spreadsheetId, range, rows, mode }, ["spreadsheetId", "range", "rows"]),
      run: (ctx, input) => request(ctx.account("google_write"), query(values(input.spreadsheetId, input.range), {
        valueInputOption: input.mode ?? "RAW",
      }), json("PUT", { range: input.range, majorDimension: "ROWS", values: input.rows })),
    },
    clear_values: {
      network: { accounts: ["google_write"] },
      description: "Clear cell values in an A1 range while retaining formatting.",
      approval: true,
      input: object({ spreadsheetId, range }, ["spreadsheetId", "range"]),
      run: (ctx, input) => request(ctx.account("google_write"), values(input.spreadsheetId, input.range) + ":clear", json("POST", {})),
    },
    create_spreadsheet: {
      network: { accounts: ["google_write"] },
      approval: true,
      description: "Create a workbook and return its ID and URL.",
      input: object({ title: text("Spreadsheet title") }, ["title"]),
      run: (ctx, input) => request(ctx.account("google_write"), base, json("POST", { properties: { title: input.title } })),
    },
    add_sheet: {
      network: { accounts: ["google_write"] },
      approval: true,
      description: "Add a new tab to an existing workbook. Returns the new tab's properties and ID.",
      input: object({
        spreadsheetId, title: text("New tab name", 100), rowCount: integer("Rows", 1, 20000),
        columnCount: integer("Columns", 1, 500),
      }, ["spreadsheetId", "title"]),
      run: (ctx, { spreadsheetId, title, rowCount, columnCount }) => request(ctx.account("google_write"),
        spreadsheet(spreadsheetId) + ":batchUpdate", json("POST", {
          requests: [{ addSheet: { properties: { title, gridProperties: rowCount || columnCount ? { rowCount, columnCount } : undefined } } }],
        })),
    },
  },
});
