// Run against the demo app with STREAMLIT_URL=http://localhost:8501 node --test scripts/streamlit-navigation.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright";

const baseUrl = process.env.STREAMLIT_URL || "http://localhost:8501";
const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/opt/google/chrome/chrome";

async function openDashboard(t, route) {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  const picker = (name) => page.getByRole("combobox", { name, exact: true });
  const historyLength = () => page.evaluate(() => history.length);

  async function ready(title) {
    await page.getByRole("heading", { name: title, exact: true }).waitFor();
    await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
    assert.equal(await page.getByTestId("stException").count(), 0);
  }

  async function choose(name, value) {
    const control = picker(name);
    await control.scrollIntoViewIfNeeded();
    await control.click();
    await page.getByRole("listbox").waitFor();
    // Only the timezone list needs filtering to mount the requested option.
    if (name === "Timezone") await control.fill(value);
    // The input updates before the rerun starts. Observe its completion even
    // when a quick rerun finishes before the next Playwright poll.
    const rerun = await page.getByTestId("stApp").evaluateHandle((app) => {
      const state = { done: false };
      const observer = new MutationObserver((changes) => {
        if (changes.some((change) => change.oldValue === "running")) {
          state.done = true;
          observer.disconnect();
        }
      });
      observer.observe(app, { attributeFilter: ["data-test-script-state"], attributeOldValue: true });
      return state;
    });
    await page.getByRole("option", { name: value, exact: true }).click();
    await page.waitForFunction((state) => state.done, rerun);
    await rerun.dispose();
    assert.equal(await picker(name).inputValue(), value);
  }

  await page.goto(`${baseUrl}/${route}`);
  await ready(route);
  await page.locator(".js-plotly-plot").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  return { page, picker, historyLength, ready, choose };
}

test("Sleep keeps the chosen night when the date range grows", async (t) => {
  const { picker, ready, choose } = await openDashboard(t, "Sleep");
  const latest = await picker("Night").inputValue();
  const earlier = new Date(`${latest}T12:00:00Z`);
  earlier.setUTCDate(earlier.getUTCDate() - 4);
  const night = earlier.toISOString().slice(0, 10);

  await choose("Night", night);
  await ready("Sleep");
  assert.equal(await picker("Night").inputValue(), night);
  await choose("Time Range", "Last 90 days");
  await ready("Sleep");
  assert.equal(await picker("Night").inputValue(), night);
});

test("custom calendar dates persist across pages and All history restores the full range", async (t) => {
  const { page, ready, choose } = await openDashboard(t, "Overview");
  await choose("Time Range", "Custom dates");
  const calendar = page.getByTestId("stDateInput");
  const first = calendar.getByRole("group", { name: "Start and end dates start date" });
  const day = first.getByRole("spinbutton", { name: /^day,/ });
  const original = Number(await day.textContent());
  const updated = original === 1 ? 2 : original - 1;
  await day.click();
  await page.keyboard.press(original === 1 ? "ArrowUp" : "ArrowDown");
  // Leaving the whole range commits both dates. Tab alone moves inside the widget.
  await page.getByTestId("stMain").getByRole("heading", { name: "Overview", exact: true }).click();
  const [year, month] = await first.getByRole("spinbutton").allTextContents();
  const prefix = `Selected dates · ${year}-${month}-${String(updated).padStart(2, "0")} to`;
  await page.getByText(prefix).waitFor();
  await page.getByTestId("stSidebarNav").getByText("Sleep", { exact: true }).click();
  await ready("Sleep");
  await page.getByText(prefix).waitFor();
  assert.equal(Number(await day.textContent()), updated);
  await choose("Time Range", "All history");
  await ready("Sleep");
  assert.equal(await calendar.count(), 0);
  const csv = await downloadText(page, "Download sleep CSV", /^oura-demo-sleep\.csv$/);
  assert.ok(csv.trim().split("\n").length >= 91);
});

test("one Back after reloading Ring returns to Context with the selected timezone", async (t) => {
  const { page, picker, historyLength, ready, choose } = await openDashboard(t, "Overview");
  const initialLength = await historyLength();
  const timezone = (await picker("Timezone").inputValue()) === "Asia/Tokyo" ? "UTC" : "Asia/Tokyo";
  await choose("Time Range", "Last 7 days");
  await ready("Overview");
  await choose("Timezone", timezone);
  await page.waitForURL((url) => url.searchParams.get("tz") === timezone);
  await ready("Overview");

  for (const title of ["Context", "Ring"]) {
    const before = await historyLength();
    await page.getByTestId("stSidebarNav").getByText(title, { exact: true }).click();
    await ready(title);
    assert.equal(await picker("Time Range").inputValue(), "Last 7 days");
    assert.equal(await picker("Timezone").inputValue(), timezone);
    assert.deepEqual(new URL(page.url()).searchParams.getAll("tz"), [timezone]);
    assert.equal(await historyLength(), before + 1);
  }

  await page.reload();
  await ready("Ring");
  assert.equal(await picker("Timezone").inputValue(), timezone);
  assert.equal(await historyLength(), initialLength + 2);

  await page.goBack();
  assert.equal(new URL(page.url()).pathname, "/Context");
  await ready("Context");
  assert.equal(new URL(page.url()).searchParams.get("tz"), timezone);
  assert.equal(await picker("Timezone").inputValue(), timezone);
  assert.equal(await historyLength(), initialLength + 2);
});

async function downloadText(page, label, expectedName) {
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: label, exact: true }).click();
  const download = await pending;
  assert.match(download.suggestedFilename(), expectedName);
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

test("the home page compares measured nights and exports dates behind the workout split", async (t) => {
  const { page, choose } = await openDashboard(t, "Overview");
  await page.goto(`${baseUrl}/`);
  const main = page.getByTestId("stMain");
  await main.getByRole("heading", { name: "Sleep patterns" }).waitFor();
  await main.locator(".oura-night dt").first().waitFor();
  assert.equal(await main.locator(".oura-night dt").count(), 3);
  const cards = await main.locator(".oura-night").innerText();
  await choose("Time Range", "Last 7 days");
  assert.equal(await main.locator(".oura-night").innerText(), cards);
  await choose("Measure", "Temperature deviation");
  await main.getByText(/reported in Readiness/).waitFor();
  await choose("Time Range", "Last 30 days");
  await main.getByText("Workouts", { exact: true }).click();
  await main.getByText(/No workout logged/).first().waitFor();
  await choose("Measure", "HRV");
  await main.getByText("See dates and download readings", { exact: true }).click();
  const csv = await downloadText(page, "Download nightly readings CSV", /^oura-demo-nightly-readings\.csv$/);
  const [header, ...rows] = csv.trim().split("\n");
  assert.equal(header, "day,sleep_minutes,deep_minutes,hrv_ms,workout_previous_day");
  assert.ok(rows.some((row) => row.endsWith(",1")));
  assert.ok(rows.some((row) => row.endsWith(",0")));
  assert.ok(rows[0].endsWith(","));
  await main.getByText("Weekends", { exact: true }).click();
  await main.getByText(/Saturday and Sunday/).waitFor();
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("a night opens from home in the chosen timezone and downloads only its summary", async (t) => {
  const { page, ready, picker } = await openDashboard(t, "Overview");
  await page.goto(`${baseUrl}/?tz=Europe%2FParis`);
  await page.getByText("Explore sleep stages and HRV").click();
  await ready("Sleep");
  assert.equal(await picker("Timezone").inputValue(), "Europe/Paris");
  assert.deepEqual(new URL(page.url()).searchParams.getAll("tz"), ["Europe/Paris"]);
  const night = await picker("Night").inputValue();
  await page.getByText("HRV", { exact: true }).click();
  await page.getByText("HRV (ms) by Sleep Phase", { exact: true }).waitFor();
  await page.getByText("Separate charts", { exact: true }).click();
  await page.getByText("HRV During Sleep", { exact: false }).first().waitFor();
  const summary = JSON.parse(await downloadText(page, "Download selected night JSON", /^oura-demo-night-.*\.json$/));
  assert.equal(summary.day, night);
  assert.ok(summary.primary_sleep.total_sleep_seconds > 0);
  assert.deepEqual(Object.keys(summary), ["day", "sleep_score", "primary_sleep"]);
});

test("the filtered overview CSV uses consecutive dates and leaves out other fields", async (t) => {
  const { page, choose } = await openDashboard(t, "Overview");
  await choose("Time Range", "Last 7 days");
  const csv = await downloadText(page, "Download overview CSV", /^oura-demo-overview\.csv$/);
  const [header, ...rows] = csv.trim().split("\n");
  assert.equal(header, "day,sleep_score,readiness_score,steps");
  // Seven completed days plus today if it has already synced in the chosen zone.
  assert.ok(rows.length >= 6 && rows.length <= 8);
  const days = rows.map((row) => row.split(",")[0]);
  assert.deepEqual(days, [...new Set(days)].sort());
  for (let i = 1; i < days.length; i++) assert.equal(Date.parse(days[i]) - Date.parse(days[i - 1]), 86400000);
  await page.getByText("Compare next-day scores", { exact: true }).click();
  await page.getByText(/complete pairs\./).first().waitFor();
  await page.getByText("HRV and next-day readiness", { exact: true }).click();
  await page.getByText("HRV (ms)", { exact: true }).last().waitFor();
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("Sleep exports a calendar of local times, actual durations and clock assumptions", async (t) => {
  const { page } = await openDashboard(t, "Sleep");
  await page.getByText("See every bedtime and wake-up", { exact: true }).click();
  const csv = await downloadText(page, "Download sleep schedule CSV", /^oura-demo-sleep-schedule\.csv$/);
  const [header, ...days] = csv.trim().split("\n");
  assert.equal(header, "day,bedtime,wake_time,midpoint,minutes_in_bed,clock,clock_assumed");
  assert.ok(days.length >= 30);
  assert.equal(new Set(days.map((row) => row.split(",")[0])).size, days.length);
  assert.ok(days.some((day) => /,\d\d:\d\d,\d\d:\d\d,\d\d:\d\d,\d+,.+,(True|False)$/.test(day)));
});

test("changing score day keeps the tag comparison visible", async (t) => {
  const { page } = await openDashboard(t, "Context");
  await page.getByRole("tab", { name: "Tags" }).click();
  await page.getByText("Explore scores around a tag", { exact: true }).click();
  await page.getByText("Next day", { exact: true }).click();
  await page.getByText(/paired with the next day's score/).waitFor();
  await page.getByText("Scores within 7 days of this entry", { exact: true }).waitFor();
  const averages = page.getByTestId("stMain").getByRole("table").filter({ hasText: "Sleep latency" });
  for (const label of ["Sleep score", "Readiness score", "HRV", "Lowest heart rate", "Time asleep", "Sleep latency"]) {
    await averages.getByText(label, { exact: true }).waitFor();
  }
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("home separates today's scores and opens Body with the selected time zone", async (t) => {
  const { page, ready, picker } = await openDashboard(t, "Overview");
  await page.goto(`${baseUrl}/?tz=America%2FToronto`);
  await page.getByText("Which scores are available today?", { exact: true }).click();
  await page.getByText(/^Scores for .*America\/Toronto/).waitFor();
  await page.getByTestId("stMetricValue").nth(2).waitFor();
  assert.equal(await page.getByTestId("stMetricValue").count(), 3);
  await page.getByTestId("stMain").getByText("Body", { exact: true }).click();
  await ready("Body");
  assert.equal(await picker("Timezone").inputValue(), "America/Toronto");
  await page.getByText(/Observed algorithm version changes/).first().waitFor();
  await page.getByText("Export nightly SpO₂", { exact: true }).click();
  const file = JSON.parse(await downloadText(page, "Download demo SpO₂ JSON", /^oura-demo-spo2\.json$/));
  assert.equal(file.source, "demo");
  assert.equal(file.schema, "oura-spo2-v1");
  assert.equal(file.timezone, "America/Toronto");
  assert.equal(file.nights.length, 7);
  const days = file.nights.map((night) => night.day);
  assert.deepEqual(days, [...new Set(days)].sort());
  for (const { day, sleep_end, spo2_percent } of file.nights) {
    assert.equal(sleep_end.slice(0, 10), day);
    assert.match(sleep_end, /-0[45]:00$/);
    assert.ok(Date.parse(sleep_end) <= Date.now());
    assert.ok(spo2_percent > 0 && spo2_percent <= 100);
  }
});

test("a sleep comparison accepts a second CSV after an error and can be cleared", async (t) => {
  const { page, picker } = await openDashboard(t, "Sleep");
  await page.getByText("Compare with another device", { exact: true }).click();
  const template = await downloadText(page, "Download template", /^sleep-comparison-template\.csv$/);
  const night = await picker("Night").inputValue();
  assert.equal(template.split("\n")[0], "day,sleep_minutes");
  assert.ok(template.includes(`\n${night},\n`));
  const upload = (data) =>
    page.locator("input[type=file]").setInputFiles({ name: "watch.csv", mimeType: "text/csv", buffer: Buffer.from(data) });
  await upload("bad_header\nprivate_text\n");
  await page.getByText(/The first line must name/).waitFor();
  await page.getByText("watch.csv", { exact: true }).waitFor({ state: "detached" });
  assert.equal(await page.getByText(/private_text/).count(), 0);
  await upload(`day,sleep_minutes\n${night},405\n`);
  await page.getByText(/1 night on both devices/).waitFor();
  await page.getByText(/The first line must name/).waitFor({ state: "detached" });
  const clear = page.getByRole("button", { name: "Clear comparison" });
  await clear.click();
  await page.getByRole("button", { name: "Try a sample watch" }).click();
  await page.getByText(/The watch and the Oura nights are both synthetic/).waitFor();
  await clear.click();
  await page.getByRole("button", { name: "Download template" }).waitFor();
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("the step calendar follows the date range and the demo compares activity blocks", async (t) => {
  const { page, choose } = await openDashboard(t, "Activity");
  await page.getByText("Calendar", { exact: true }).click();
  await page.getByText("Steps Calendar", { exact: true }).waitFor();
  await choose("Time Range", "Last 7 days");
  const calendar = page.getByText(/Days at 0 steps/);
  await calendar.waitFor();
  const counts = (await calendar.innerText()).match(/: (\d+)/g).map((s) => Number(s.slice(2)));
  assert.equal(counts.reduce((a, b) => a + b), 8);
  await page.getByText("Show each 5-minute period", { exact: true }).click();
  await page.getByRole("cell", { name: "Data unavailable", exact: true }).first().waitFor();
  await page.getByText("Compare with the following night", { exact: true }).click();
  await page.getByText(/Dates are matched/).waitFor();
  assert.equal(await page.getByTestId("stException").count(), 0);
});
