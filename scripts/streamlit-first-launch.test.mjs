// Run against an unconfigured Streamlit container. Never authorize a real account in this test.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright";

const baseUrl = process.env.STREAMLIT_URL || "http://localhost:8503";
const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/opt/google/chrome/chrome";
const file = (name, data) => ({ name, mimeType: "text/csv", buffer: Buffer.from(data) });

async function selectFiles(main, files) {
  await main.locator('input[type=file]').setInputFiles(files);
  for (const item of files) await main.getByTestId("stFileChipName").filter({ hasText: item.name }).waitFor();
  await main.getByRole("button", { name: "Open selected CSVs" }).click();
}

test("an unconfigured installation asks for Oura access and never displays sample readings", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  for (const [route, width] of [["", 1440], ["Sleep", 390], ["Overview", 390]]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const main = page.getByTestId("stMain");
    await page.goto(`${baseUrl}/${route}`);
    await main.getByRole("heading", { name: "Connect your Oura Ring", exact: true }).waitFor();
    await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
    assert.equal(await page.getByTestId("stException").count(), 0);
    assert.doesNotMatch(await main.innerText(), /synthetic|sample data|demo mode|latest night/i);
    await main.locator("code").filter({ hasText: "http://localhost:8765/callback" }).waitFor();
    assert.equal(await page.locator(".js-plotly-plot, [data-testid=stMetric], .oura-night").count(), 0);
    const portal = main.getByRole("link", { name: /Open Oura developer portal/ });
    assert.equal(await portal.getAttribute("href"), "https://developer.ouraring.com/");
    const existing = main.getByRole("link", { name: "edit it in the previous portal" });
    assert.equal(await existing.getAttribute("href"), "https://cloud.ouraring.com/oauth/applications");
    const client = main.getByRole("textbox", { name: "Client ID", exact: true });
    await client.fill("local-test-client");
    await client.press("Enter");
    await main.getByRole("button", { name: "Connect with OAuth" }).waitFor();
    if (route === "") {
      const authorize = main.getByRole("link", { name: "Authorize in Oura" });
      const url = await authorize.getAttribute("href");
      assert.equal(new URL(url).searchParams.get("client_id"), "local-test-client");
      await page.getByTestId("stSidebarNav").getByText("Sleep", { exact: true }).click();
      await page.waitForURL("**/Sleep*");
      await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
      await main.getByRole("button", { name: "Connect with OAuth" }).waitFor();
      assert.equal(await client.inputValue(), "local-test-client");
      assert.equal(await authorize.getAttribute("href"), url);
    }
    assert.equal(await page.locator(".js-plotly-plot").count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2), false);
    await page.close();
  }
});

test("an older Oura export opens in one session, survives navigation and can be cleared", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const main = page.getByTestId("stMain");
  const idle = () => page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
  const connected = main.getByRole("heading", { name: "Connect your Oura Ring", exact: true });

  await page.goto(baseUrl);
  await connected.waitFor();
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  await selectFiles(main, [file("sleepmodel.csv", "private;malformed\nsensitive-cell;1")]);
  await main.getByText(/Check the header of sleepmodel/).waitFor();
  await idle();
  assert.doesNotMatch(await main.innerText(), /sensitive-cell/);

  await selectFiles(main, [
    file("sleepmodel.csv", "day;type;total_sleep_duration;average_hrv\n2023-10-31;long_sleep;25200;43"),
    file("dailysleep.csv", "day;score\n2023-10-31;81"),
  ]);
  await main.getByText(/Latest night · Oct 31, 2023/).waitFor();
  await main.locator(".oura-night dt").first().waitFor();
  await idle();
  assert.match(await main.innerText(), /43 ms/);
  assert.match(await main.innerText(), /Scores for 2023-10-31/);
  assert.doesNotMatch(await main.innerText(), /Pending|So far today|Connected to the Oura API/);
  assert.equal(await page.getByTestId("stException").count(), 0);

  const other = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await other.goto(baseUrl);
  await other.getByRole("heading", { name: "Connect your Oura Ring", exact: true }).waitFor();
  assert.equal(await other.getByText(/43 ms|Oct 31, 2023/).count(), 0);
  await other.close();

  await page.getByTestId("stSidebarNav").getByText("Sleep", { exact: true }).click();
  await page.waitForURL("**/Sleep*");
  await main.getByRole("heading", { name: "Explore the Night" }).waitFor();
  await idle();
  await page.getByRole("button", { name: "Clear files" }).click();
  await connected.waitFor();
  await idle();
  assert.equal(await page.getByTestId("stException").count(), 0);
  assert.doesNotMatch(await page.locator("body").innerText(), /43 ms|2023-10-31|Oct 31, 2023/);
  assert.equal(await page.locator(".js-plotly-plot, [data-testid=stMetric], .oura-night").count(), 0);
});

test("a sleep file alone can compare HRV with earlier nights without an Oura connection", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const main = page.getByTestId("stMain");
  const idle = () => page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
  const rows = ["day;type;total_sleep_duration;average_hrv"];
  for (let age = 390; age >= 0; age--) {
    const day = new Date(Date.UTC(2024, 11, 31 - age)).toISOString().slice(0, 10);
    const hrv = age > 30 ? 50 + (age % 13) : age > 15 ? 50 : 60;
    rows.push(`${day};long_sleep;25200;${hrv}`);
  }
  await page.goto(baseUrl);
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  await selectFiles(main, [file("sleepmodel.csv", rows.join("\n"))]);
  await main.getByText("Overview", { exact: true }).click();
  await page.waitForURL("**/Overview*");
  await main.getByText("Check missing days or compare periods", { exact: true }).click();
  const section = main.locator(".st-key-period_review");
  await section.getByText("Compare periods", { exact: true }).click();
  const table = section.getByRole("table").filter({ hasText: "First period" });
  await table.getByText("+10.0 ms", { exact: true }).waitFor();
  assert.deepEqual(await table.locator("tbody th").allTextContents(), ["Time asleep", "HRV"]);
  await section.getByText("Compare HRV with earlier periods", { exact: true }).click();
  await section.getByText(/\+10.0 ms HRV difference is outside your usual variation/).waitFor();
  await idle();
  assert.equal(await page.getByTestId("stException").count(), 0);
  await page.getByRole("button", { name: "Clear files" }).click();
  await main.getByRole("heading", { name: "Connect your Oura Ring", exact: true }).waitFor();
  await idle();
  assert.doesNotMatch(await main.innerText(), /HRV difference|2024-12-31|Download printable report/);
});

test("the activity explorer uses the uploaded intervals and distinguishes equal totals", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const main = page.getByTestId("stMain");
  await page.goto(`${baseUrl}/Activity`);
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  const intervals = ["515251", "355512"].map((block, i) => {
    const day = `2024-04-0${i + 6}`;
    return `${day};7500;${day}T00:00:00Z;${"1".repeat(90)}${block}${"2430".repeat(48)}`;
  });
  await selectFiles(main, [
    file("sleepmodel.csv", "day;type;total_sleep_duration\n2024-04-07;long_sleep;25200"),
    file("dailyactivity.csv", ["day;steps;timestamp;class_5_min", ...intervals].join("\n")),
  ]);
  await main.getByText("Explore 5-minute activity", { exact: true }).click();
  await main.getByText(/15 min of high activity in a single block/).waitFor();
  await main.getByText("Activity Level Every 5 Minutes", { exact: true }).waitFor();
  assert.doesNotMatch(await main.innerText(), /Same Totals, Different Timing|Day A/);
  // The mobile dropdown closes on scroll. Finish bringing it into view before opening it.
  await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
  const day = main.getByRole("combobox", { name: "Activity day" });
  await day.scrollIntoViewIfNeeded();
  await day.tap();
  await page.getByRole("option", { name: "2024-04-06", exact: true }).tap();
  await main.getByText(/15 min of high activity in 3 separate blocks, the longest 5 min/).waitFor();
  assert.equal(await page.getByTestId("stException").count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2), false);
});
