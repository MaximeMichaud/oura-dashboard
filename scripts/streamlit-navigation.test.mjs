// Run against the demo app with STREAMLIT_URL=http://localhost:8501 node --test scripts/streamlit-navigation.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright";

const baseUrl = process.env.STREAMLIT_URL || "http://localhost:8501";
const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/opt/google/chrome/chrome";

test("one Back after reloading Ring returns to Context with the selected timezone", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const picker = (name) => page.getByRole("combobox", { name, exact: true });
  const historyLength = () => page.evaluate(() => history.length);

  async function ready(title) {
    await page.getByRole("heading", { name: title, exact: true }).waitFor();
    await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
    assert.equal(await page.getByTestId("stException").count(), 0);
  }

  async function choose(name, value) {
    await picker(name).click();
    await picker(name).fill(value);
    await page.getByRole("option", { name: value, exact: true }).click();
  }

  await page.goto(`${baseUrl}/Overview`);
  await ready("Overview");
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
