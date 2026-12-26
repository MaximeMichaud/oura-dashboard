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

test("a sample night opens from home in the chosen timezone and downloads only its summary", async (t) => {
  const { page, ready, picker } = await openDashboard(t, "Overview");
  await page.goto(`${baseUrl}/?tz=Europe%2FParis`);
  await page.getByText("Choose another night or switch to HRV").click();
  await ready("Sleep");
  assert.equal(await picker("Timezone").inputValue(), "Europe/Paris");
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

test("changing score day keeps the tag comparison visible", async (t) => {
  const { page } = await openDashboard(t, "Context");
  await page.getByRole("tab", { name: "Tags" }).click();
  await page.getByText("Explore scores around a tag", { exact: true }).click();
  await page.getByText("Next day", { exact: true }).click();
  await page.getByText(/paired with the next day's score/).waitFor();
  await page.getByText("Scores within 7 days of this entry", { exact: true }).waitFor();
  assert.equal(await page.getByTestId("stException").count(), 0);
});
