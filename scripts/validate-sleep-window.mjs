// Run after seeding tests/fixtures/sleep-window.sql in a disposable database.
// Inspect the real Grafana request bounds, rather than reimplementing its date parser.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { phaseResponse } from "./sleep-window-response.mjs";

const baseUrl = process.env.GRAFANA_URL || "http://localhost:3000";
const outputRoot = path.join(os.tmpdir(), "sleep-window");
const systemChrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/opt/google/chrome/chrome";
const cases = [
  // The default night must already be visible before midnight in Toronto.
  ["early-utc", `${new Date().toISOString().slice(0, 10)}T02:00:00Z`, null, null, "UTC"],
  ["morning", "2026-11-13T07:30:00-05:00", "2026-11-01", "2026-11-01T12:10:00-05:00"],
  ["evening", "2026-11-13T22:15:00-05:00", "2026-11-01", "2026-11-01T12:10:00-05:00"],
  ["spring", "2026-03-09T07:30:00-04:00", "2026-03-07", "2026-03-07T08:10:00-05:00"],
  ["spring-same-day", "2026-03-08T10:00:00-04:00", "2026-03-07", "2026-03-07T08:10:00-05:00"],
  ["fall", "2026-11-02T07:30:00-05:00", "2026-10-31", "2026-10-31T08:10:00-04:00"],
  ["long-history", "2026-11-13T07:30:00-05:00", "2015-06-16", "2015-06-16T08:10:00-04:00"],
  ["today", "2026-11-13T07:30:00-05:00", "2026-11-13", "2026-11-13T07:10:00-05:00"],
  ["just-awake", "2026-11-13T07:02:00-05:00", "2026-11-13", "2026-11-13T07:02:00-05:00"],
  // A run can seed the demo before midnight UTC and open this panel after
  // midnight. Let Yesterday pick the fixed November night without a URL hint.
  ["yesterday", "2026-11-02T00:12:00Z", null, "2026-11-01T12:10:00-05:00", "UTC", "now-1d/d", "now-1d/d"],
  // Keep the wider relative ranges on the real clock and unmodified queries.
  ["previous-month", null, null, null, "UTC", "now-1M/M", "now-1M/M"],
  ["past-week", null, null, null, "UTC", "now-14d", "now-7d"],
  ["absolute", null, "2026-11-01", null, "UTC",
    String(Date.parse("2026-10-31T21:00:00Z")), String(Date.parse("2026-11-01T18:00:00Z"))],
];
const browser = await chromium.launch({
  headless: true,
  ...(existsSync(systemChrome) ? { executablePath: systemChrome } : {}),
});
let failures = 0;
try {
  await fs.mkdir(outputRoot, { recursive: true });
  for (const [name, clock, night, expectedEnd, timezone = "America/Toronto", from = "now-20y", to = "now"] of cases) {
    const context = await browser.newContext({
      viewport: name === "early-utc" || name === "evening" ? { width: 390, height: 350 } : { width: 1440, height: 700 },
      timezoneId: timezone,
    });
    try {
      const page = await context.newPage();
      if (clock) {
        // Keep Grafana and PostgreSQL on the same simulated date for the historical cases.
        const now = Date.parse(clock);
        await page.clock.setFixedTime(new Date(now));
        await page.route("**/api/ds/query*", async (route) => {
          const data = route.request().postDataJSON();
          for (const query of data.queries) {
            if (!query.rawSql?.includes("statement_timestamp()")) continue;
            query.rawSql = query.rawSql.replace("statement_timestamp()", `to_timestamp(${now} / 1000.0)`);
          }
          await route.continue({ postData: JSON.stringify(data) });
        });
      }
      const timelines = [];
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (request) => {
        if (!request.url().includes("/api/ds/query")) return;
        const body = request.postDataJSON();
        if (body.queries?.some((query) => query.rawSql?.includes('AS "Phase"'))) timelines.push(request);
      });
      const params = new URLSearchParams({
        orgId: "1", panelId: "9", from, to,
        timezone,
      });
      if (night) params.set("var-night", night);
      await page.goto(`${baseUrl}/d-solo/oura-sleep/sleep?${params}`, { waitUntil: "networkidle" });
      const title = night ? `Stages · ${night}` : /^Stages · \d{4}-\d{2}-\d{2}$/;
      const heading = page.getByRole("heading", { name: title });
      await heading.waitFor();
      await page.waitForTimeout(750);
      await page.screenshot({ path: path.join(outputRoot, `${name}.png`) });
      assert.deepEqual(errors, [], "Browser errors");
      const response = await phaseResponse(timelines);
      const lastQuery = response.request().postDataJSON();
      const { results } = await response.json();
      const phases = results?.A;
      assert.ok(phases && !phases.error && phases.frames?.length, phases?.error || "Missing phase data");
      const frame = phases.frames[0];
      const timestamps = frame.data.values[frame.schema.fields.findIndex(field => field.type === "time")];
      assert.ok(timestamps.length >= 2, "Missing first or last sleep phase");
      const before = timestamps[0] - Number(lastQuery.from);
      const after = Number(lastQuery.to) - timestamps.at(-1);
      const selected = night ?? (await heading.innerText()).match(/\d{4}-\d{2}-\d{2}/)[0];
      if (name === "yesterday") assert.equal(selected, "2026-11-01", "Wrong UTC day for Yesterday");
      if (name === "absolute") {
        assert.equal(Number(lastQuery.from), Number(from), "A fixed start cannot be shifted");
        assert.equal(Number(lastQuery.to), Number(to), "A fixed end cannot be shifted");
      } else {
        // The span rounds up to whole minutes. Live requests also include network latency.
        const padding = 10 * 60 * 1000;
        const tolerance = clock ? 0 : 15_000;
        assert.ok(before >= padding - tolerance && before < 2 * padding + 60_000, `Unexpected leading margin: ${before} ms`);
        assert.ok(after >= 0 && after <= padding + tolerance, `Unexpected trailing margin: ${after} ms`);
        const end = expectedEnd ? Date.parse(expectedEnd) : timestamps.at(-1) + padding;
        assert.ok(Math.abs(Number(lastQuery.to) - end) <= tolerance, "Incorrect timeline end");
      }
      if (night === "2026-11-01") {
        assert.ok(Number(lastQuery.from) <= Date.parse("2026-10-31T18:00:00-04:00"), "Bedtime is clipped");
        assert.ok(Number(lastQuery.to) >= Date.parse("2026-11-01T12:00:00-05:00"), "Late wake is clipped");
      }
      const body = await page.locator("body").innerText();
      assert.doesNotMatch(body, /No data|Data outside time range|Data does not have a time field|Query error|An unexpected error/i);
      console.log(`${name}: ${selected}, end=${new Date(Number(lastQuery.to)).toISOString()}`);
    } catch (error) {
      failures += 1;
      console.error(`${name}: ${error.message}`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
assert.equal(failures, 0, `${failures} sleep window regression(s)`);
console.log(`Sleep window validation passed (${cases.length} cases). Screenshots: ${outputRoot}`);
