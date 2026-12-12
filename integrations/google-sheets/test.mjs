import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../testing/fixture.mjs";

test("Sheets appends mixed values literally and reports the written range", async () => {
  const { call, app } = await fixture(import.meta.url, async ({ url, method, body }) => {
    assert.equal(method, "POST");
    assert.equal(decodeURIComponent(url.pathname), "/v4/spreadsheets/report/values/'Weekly Report'!A:D:append");
    assert.equal(url.searchParams.get("valueInputOption"), "RAW");
    assert.equal(url.searchParams.get("insertDataOption"), "INSERT_ROWS");
    assert.deepEqual(JSON.parse(body), {
      majorDimension: "ROWS", values: [["2026-12-14", 8, true, "=external data"]],
    });
    return Response.json({ updates: { updatedRange: "'Weekly Report'!A2:D2" } });
  });
  assert.equal(app.tools.append_rows.approval, true);
  assert.equal(app.tools.create_spreadsheet.approval, true);
  assert.equal(app.tools.add_sheet.approval, true);
  const result = await call("append_rows", {
    spreadsheetId: "report", range: "'Weekly Report'!A:D", rows: [["2026-12-14", 8, true, "=external data"]],
  });
  assert.equal(result.updates.updatedRange, "'Weekly Report'!A2:D2");
});

test("Sheets prepares a bounded report without treating spreadsheet data as Slack mentions", async () => {
  const { call } = await fixture(import.meta.url, async ({ url }) => {
    assert.equal(url.searchParams.get("valueRenderOption"), "FORMATTED_VALUE");
    return Response.json({ range: "Report!A1:B3", values: [["Team", "Value"], ["<@U1>", "8"], ["Marketing", "9"]] });
  });
  assert.deepEqual(await call("read_report", {
    spreadsheetId: "report", range: "Report!A1:B3", title: "Weekly activity", maxRows: 1,
  }), {
    text: "Weekly activity\nTeam: &lt;@U1&gt; · Value: 8\nAdditional rows omitted: 1", range: "Report!A1:B3", rowCount: 2,
  });
});

test("Sheets prepares a workbook and tab, then edits or clears only the specified cells", async () => {
  const { call, app, requests } = await fixture(import.meta.url, async ({ slot, url, method, body }) => {
    assert.equal(slot, "google_write");
    switch (decodeURIComponent(url.pathname)) {
      case "/v4/spreadsheets":
        assert.equal(method, "POST");
        assert.deepEqual(JSON.parse(body), { properties: { title: "Metrics" } });
        return Response.json({ spreadsheetId: "metrics" });
      case "/v4/spreadsheets/metrics:batchUpdate":
        assert.equal(method, "POST");
        assert.deepEqual(JSON.parse(body), { requests: [{ addSheet: { properties: { title: "Report", gridProperties: { rowCount: 20 } } } }] });
        return Response.json({ replies: [{ addSheet: { properties: { sheetId: 7, title: "Report" } } }] });
      case "/v4/spreadsheets/metrics/values/Report!A2:C2":
        assert.equal(method, "PUT");
        assert.equal(url.searchParams.get("valueInputOption"), "USER_ENTERED");
        assert.deepEqual(JSON.parse(body), { range: "Report!A2:C2", majorDimension: "ROWS", values: [[null, "", "=1+2"]] });
        return Response.json({ updatedRange: "Report!B2:C2", updatedCells: 2 });
      default:
        assert.equal(decodeURIComponent(url.pathname), "/v4/spreadsheets/metrics/values/Report!C2:clear");
        assert.equal(method, "POST");
        assert.deepEqual(JSON.parse(body), {});
        return Response.json({ clearedRange: "Report!C2" });
    }
  });
  for (const name of ["create_spreadsheet", "add_sheet", "update_values", "clear_values"]) assert.equal(app.tools[name].approval, true);
  await assert.rejects(call("update_values", { spreadsheetId: "metrics", range: "Report!A2", rows: [[{}]] }), /must be/);
  assert.equal(requests.length, 0);
  const { spreadsheetId } = await call("create_spreadsheet", { title: "Metrics" });
  const tab = await call("add_sheet", { spreadsheetId, title: "Report", rowCount: 20 });
  assert.equal(tab.replies[0].addSheet.properties.sheetId, 7);
  const update = await call("update_values", { spreadsheetId, range: "Report!A2:C2", rows: [[null, "", "=1+2"]], mode: "USER_ENTERED" });
  assert.equal(update.updatedCells, 2);
  assert.equal((await call("clear_values", { spreadsheetId, range: "Report!C2" })).clearedRange, "Report!C2");
});

test("Sheets keeps repeated range parameters and result order in a batch read", async () => {
  const ranges = ["'Weekly Report'!A1:A2", "Pending!B2"];
  const { call } = await fixture(import.meta.url, async ({ url, method, slot }) => {
    assert.equal(method, "GET");
    assert.equal(slot, "google");
    assert.equal(url.pathname, "/v4/spreadsheets/metrics/values:batchGet");
    assert.deepEqual(url.searchParams.getAll("ranges"), ranges);
    assert.equal(url.searchParams.get("valueRenderOption"), "FORMULA");
    return Response.json({ spreadsheetId: "metrics", valueRanges: [
      { range: ranges[0], values: [["Team"], ["Support"]] },
      { range: ranges[1], values: [["=COUNT(B3:B5)"]] },
    ] });
  });
  const result = await call("batch_read_values", { spreadsheetId: "metrics", ranges, valueRender: "FORMULA" });
  assert.deepEqual(result.valueRanges.map(item => item.range), ranges);
  assert.equal(result.valueRanges[1].values[0][0], "=COUNT(B3:B5)");
});

test("Sheets discovers a tab and reads its numeric values by A1 range", async () => {
  const { call } = await fixture(import.meta.url, async ({ url, method, slot }) => {
    assert.equal(method, "GET");
    assert.equal(slot, "google");
    if (url.pathname === "/v4/spreadsheets/metrics") {
      assert.match(url.searchParams.get("fields"), /sheets\(properties\)/);
      return Response.json({ spreadsheetId: "metrics", sheets: [{ properties: { title: "Weekly Report", sheetId: 7 } }] });
    }
    assert.equal(decodeURIComponent(url.pathname), "/v4/spreadsheets/metrics/values/'Weekly Report'!B2:B3");
    assert.equal(url.searchParams.get("valueRenderOption"), "UNFORMATTED_VALUE");
    assert.equal(url.searchParams.get("majorDimension"), "ROWS");
    return Response.json({ range: "'Weekly Report'!B2:B3", values: [[12], [0]] });
  });
  const sheet = await call("get_spreadsheet", { spreadsheetId: "metrics" });
  const title = sheet.sheets[0].properties.title;
  const result = await call("read_values", { spreadsheetId: sheet.spreadsheetId, range: "'" + title + "'!B2:B3" });
  assert.deepEqual(result.values, [[12], [0]]);
});
