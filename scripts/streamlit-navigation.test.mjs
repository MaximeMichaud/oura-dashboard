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
