// Run against an unconfigured Streamlit container. Never authorize a real account in this test.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { text } from "node:stream/consumers";
import test from "node:test";
import axe from "axe-core";
import { ouraZip } from "./year-fixtures.mjs";
import { chromium } from "playwright";
import { waitForExpandedContent } from "./streamlit-expander.mjs";

const baseUrl = process.env.STREAMLIT_URL || "http://localhost:8503";
const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/opt/google/chrome/chrome";
const file = (name, data) => ({ name, mimeType: "text/csv", buffer: Buffer.from(data) });

async function selectFiles(main, files) {
  await main.locator('input[type=file]').setInputFiles(files);
  // Streamlit abbreviates long names on the chip. Its title keeps both dates.
  for (const item of files) {
    await main.getByTestId("stFileChipName").and(main.getByTitle(item.name, { exact: true })).waitFor();
  }
  await main.getByRole("button", { name: "Open selected CSVs" }).click();
}

test("an unconfigured installation asks for Oura access and never displays sample readings", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  for (const [route, width] of [["", 1440], ["Sleep", 390], ["Overview", 320]]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const main = page.getByTestId("stMain");
    await page.goto(`${baseUrl}/${route}`);
    await main.getByRole("heading", { name: "Connect your Oura Ring", exact: true }).waitFor();
    await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
    assert.equal(await page.getByTestId("stException").count(), 0);
    const tabs = main.getByRole("tablist");
    await tabs.getByRole("tab", { name: "Open an Oura export (beta)" }).waitFor();
    assert.ok(await tabs.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "both import options fit on screen");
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

test("the setup links stay readable and a keyboard user can open a sleep file", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1366, height: 950 } });
  const main = page.getByTestId("stMain");
  await page.addInitScript({ content: axe.source });
  await page.goto(baseUrl);

  async function checkContrast() {
    await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
    const result = await main.evaluate(async (element) => {
      await document.fonts.ready;
      const { violations, passes } = await window.axe.run(element, { runOnly: ["color-contrast"] });
      return { targets: violations.flatMap((v) => v.nodes.map((n) => n.target)), checked: passes.length };
    });
    assert.deepEqual(result.targets, []);
    assert.ok(result.checked > 0);
  }

  // A locator can press a button that Tab skips. Follow the actual focus order.
  async function tabTo(control) {
    await control.waitFor();
    for (let i = 0; i < 24; i++) {
      if (await control.evaluate((el) => el === document.activeElement)) return;
      await page.keyboard.press("Tab");
    }
    assert.fail(`Could not reach ${control} with Tab`);
  }

  await main.getByRole("link", { name: "edit it in the previous portal" }).waitFor();
  const setup = main.getByRole("link", { name: "Set up automatic sync and local storage" });
  await setup.waitFor();
  assert.match(await setup.getAttribute("href"), /\/docs\/setup\.md#guided-setup$/);
  await checkContrast();
  await tabTo(main.getByRole("tab", { name: "Live connection" }));
  await page.keyboard.press("ArrowRight");
  const upload = main.getByRole("button", { name: /Upload/ });
  await upload.waitFor();
  await checkContrast();

  // Give the browser time to enable file chooser interception while we tab to the button.
  const pendingChooser = page.waitForEvent("filechooser");
  await tabTo(upload);
  await page.keyboard.press("Enter");
  const chooser = await pendingChooser;
  await chooser.setFiles(file("sleepmodel.csv", "day;type;total_sleep_duration\n2026-10-12;long_sleep;24000"));
  await main.getByTestId("stFileChipDeleteBtn").waitFor();
  await tabTo(main.getByRole("button", { name: "Open selected CSVs", disabled: false }));
  await page.keyboard.press("Enter");
  await main.getByText(/Latest night · Oct 12, 2026/).waitFor();
  await checkContrast();
});

test("a slow font cannot move the import button out from under a click", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 980 } });
    const main = page.getByTestId("stMain");
    let release;
    const wait = new Promise((resolve) => { release = resolve; });
    await page.route("**/*", async (route) => {
      if (route.request().resourceType() === "font") await wait;
      await route.continue();
    });
    try {
      await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
      await main.getByText("Open an Oura export (beta)", { exact: true }).click();
      await main.locator('input[type=file]').setInputFiles([
        file("sleepmodel.csv", "day;type;total_sleep_duration\n2026-01-21;long_sleep;25200"),
      ]);
      await main.getByTestId("stFileChipName").waitFor();
      const button = main.getByRole("button", { name: "Open selected CSVs" });
      await button.click({ trial: true });
      const box = await button.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      release();
      await main.evaluate(() => document.fonts.ready);
      await page.mouse.up();
      await main.getByText(/Latest night · Jan 21, 2026/).waitFor();
      assert.equal(await page.getByTestId("stException").count(), 0);
    } finally {
      release();
      await page.close();
    }
  }
});

test("a late width measurement cannot move the file button during a click", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1340, height: 920 } });
  const main = page.getByTestId("stMain");
  await page.addInitScript(() => {
    // Keep reporting the initial hidden tab width until the pointer is down.
    const bounds = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
      const rect = bounds.call(this);
      if (this.getAttribute("data-testid") === "stFileUploader") rect.width = 0;
      return rect;
    };
    window.reportPickerWidth = () => { Element.prototype.getBoundingClientRect = bounds; };
  });
  await page.goto(baseUrl);
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  await main.locator('input[type=file]').setInputFiles([
    file("sleepmodel.csv", "day;type;total_sleep_duration\n2026-01-21;long_sleep;25200"),
    file("dailysleep.csv", "day;score\n2026-01-21;78"),
    file("dailyreadiness.csv", "day;score\n2026-01-21;82"),
  ]);
  await main.getByRole("button", { name: "Remove dailyreadiness.csv" }).waitFor();
  const button = main.getByRole("button", { name: "Open selected CSVs" });
  await button.click({ trial: true });
  const before = await button.boundingBox();
  const dropzone = main.getByTestId("stFileUploaderDropzone");
  assert.equal(await dropzone.evaluate((el) => getComputedStyle(el).flexDirection), "column");
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await main.getByTestId("stFileUploader").evaluate((el) => {
    window.reportPickerWidth();
    el.style.paddingInlineEnd = "1px"; // Trigger a new ResizeObserver measurement.
  });
  await page.waitForFunction(() =>
    getComputedStyle(document.querySelector('[data-testid="stFileUploaderDropzone"]')).flexDirection === "row"
  );
  await page.mouse.up();
  await main.getByText(/Latest night · Jan 21, 2026/).waitFor();
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("checking the live connection instructions keeps an unsubmitted file selection", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const main = page.getByTestId("stMain");
  const files = main.getByText("Open an Oura export (beta)", { exact: true });
  await page.goto(baseUrl);
  await files.click();
  await main.locator('input[type=file]').setInputFiles([
    file("sleepmodel.csv", "day;type;total_sleep_duration\n2026-10-12;long_sleep;24000"),
  ]);
  const selected = main.getByTestId("stFileChipName").filter({ hasText: "sleepmodel.csv" });
  await selected.waitFor();
  const picker = main.getByTestId("stFileUploader");
  const pickerWidth = () => picker.evaluate(el => el.clientWidth);
  const width = await pickerWidth();
  assert.ok(width > 0);
  await main.getByText("Live connection", { exact: true }).click();
  await main.getByRole("textbox", { name: "Client ID", exact: true }).waitFor();
  // A hidden picker measuring zero makes the file name wrap for a frame on
  // return. The submit button can then move between mouse down and mouse up.
  assert.equal(await selected.isVisible(), false);
  assert.equal(await pickerWidth(), width);
  await files.click();
  await selected.waitFor();
  await main.getByRole("button", { name: "Open selected CSVs" }).click();
  await main.getByText(/Latest night · Oct 12, 2026/).waitFor();
});

test("the standalone viewer stays empty after Clear files and opens an Oura ZIP offline", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 740 } });
  const main = page.getByTestId("stMain");
  const files = main.getByText("Open an Oura export (beta)", { exact: true });
  const empty = readFileSync(new URL("../streamlit/year/index.html", import.meta.url), "utf8");
  await page.goto(baseUrl);
  await files.click();
  const toggle = main.getByText("Open a ZIP on this device", { exact: true });
  const getViewer = async () => {
    await toggle.click();
    const button = main.getByRole("button", { name: "Download offline viewer" });
    await waitForExpandedContent(button);
    const pending = page.waitForEvent("download");
    await button.click();
    const download = await pending;
    assert.equal(download.suggestedFilename(), "oura-sleep-viewer.html");
    const html = await text(await download.createReadStream());
    assert.equal(html === empty, true, "the downloaded file must be the original empty page");
    return html;
  };
  await getViewer();
  await toggle.click();
  await main.getByRole("button", { name: "Download offline viewer" }).waitFor({ state: "hidden" });
  await selectFiles(main, [file("sleep.csv", "day;type;total_sleep_duration\n2026-10-12;long_sleep;25200")]);
  await main.locator(".oura-night dt").first().waitFor();
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await page.getByRole("button", { name: "Clear files" }).click();
  await files.waitFor();
  const collapse = page.getByRole("button", { name: "Collapse sidebar" });
  if (await collapse.isVisible()) await collapse.click();
  await files.click();
  const html = await getViewer();
  const offline = await browser.newPage({ offline: true, locale: "en-US" });
  const requests = [];
  offline.on("request", (r) => requests.push(r.url()));
  await offline.setContent(html);
  await offline.waitForSelector("#welcome");
  assert.equal(await offline.isVisible("#results"), false);
  await offline.locator("#picker").setInputFiles(ouraZip({
    "sleepmodel.csv": "day;type;total_sleep_duration\n2026-12-28;long_sleep;27000",
  }));
  await offline.waitForSelector("#results");
  assert.equal(await offline.inputValue("#date"), "2026-12-28");
  assert.match(await offline.innerText("#selected"), /7 h 30/);
  assert.deepEqual(requests, []);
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
    file("sleep_2023-01-01_2023-12-31.csv", "day\ttype\ttotal_sleep_duration\taverage_hrv\n2023-10-31\tlong_sleep\t25200\t43"),
    file("dailysleep_2023-01-01_2023-12-31.csv", "day;score\n2023-10-31;81"),
  ]);
  await main.getByText(/Latest night · Oct 31, 2023/).waitFor();
  await main.locator(".oura-night dt").first().waitFor();
  await idle();
  assert.match(await main.innerText(), /43 ms/);
  assert.match(await main.innerText(), /Scores for 2023-10-31/);
  const history = main.locator(".js-plotly-plot").first();
  await history.locator(".xtick").first().waitFor();
  assert.deepEqual(await history.locator(".xtick text").allTextContents(), ["2023-10-31"]);
  assert.doesNotMatch(await main.innerText(), /Pending|So far today|Connected to the Oura API/);
  assert.equal(await page.getByTestId("stException").count(), 0);

  const other = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await other.goto(baseUrl);
  await other.getByRole("heading", { name: "Connect your Oura Ring", exact: true }).waitFor();
  assert.equal(await other.getByText(/43 ms|Oct 31, 2023/).count(), 0);
  await other.close();

  await main.getByRole("button", { name: /Explore sleep stages and HRV/ }).click();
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

async function openFileComparison(page, rows) {
  const main = page.getByTestId("stMain");
  await page.goto(baseUrl);
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  await selectFiles(main, [file("sleepmodel.csv", rows.join("\n"))]);
  await main.getByText(/Latest night · /).waitFor();
  await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
  // The browser can still be rendering the history above this link when the script stops.
  await main.locator(".js-plotly-plot").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  const overview = main.getByText("Overview", { exact: true });
  await overview.scrollIntoViewIfNeeded();
  await overview.click();
  await page.waitForURL("**/Overview*");
  await main.getByText("Check missing days or compare periods", { exact: true }).click();
  const section = main.locator(".st-key-period_review");
  const compare = section.getByText("Compare periods", { exact: true });
  await waitForExpandedContent(compare);
  await compare.click();
  const table = section.getByRole("table").filter({ hasText: "First period" });
  // WebKit can paint the results before the toggle below them stops moving.
  await waitForExpandedContent(table);
  return { section, table };
}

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
  const { section, table } = await openFileComparison(page, rows);
  await table.getByText("+10.0 ms", { exact: true }).waitFor();
  assert.deepEqual(await table.locator("tbody th").allTextContents(), ["Time asleep", "HRV"]);
  await idle();
  await section.getByText("Compare HRV with earlier periods", { exact: true }).click();
  await section.getByText(/\+10.0 ms HRV difference is outside your usual variation/).waitFor();
  await idle();
  assert.equal(await page.getByTestId("stException").count(), 0);
  await page.getByRole("button", { name: "Clear files" }).click();
  await main.getByRole("heading", { name: "Connect your Oura Ring", exact: true }).waitFor();
  await idle();
  assert.doesNotMatch(await main.innerText(), /HRV difference|2024-12-31|Download printable report/);
});

test("a sparse HRV reference and a narrow sleep range survive the printable download", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const rows = ["day;type;total_sleep_duration;average_hrv"];
  // There are 123 complete window pairs in the first 329 days and 160 when extended to 366.
  for (let age = 396; age >= 0; age--) {
    if (age > 30 && age < 208) continue;
    const day = new Date(Date.UTC(2026, 0, 16 - age)).toISOString().slice(0, 10);
    const high = age > 30 ? age % 30 < 11 : age > 15 ? age <= 17 : age <= 13;
    rows.push(`${day};long_sleep;${age <= 8 ? 25290 : 25289};${high ? 51 : 50}`);
  }
  const { section, table } = await openFileComparison(page, rows);
  assert.equal(await table.getByText("7 h 01 min", { exact: true }).count(), 2);
  await table.getByText("+0.7 ms", { exact: true }).waitFor();
  await section.getByText("Compare HRV with earlier periods", { exact: true }).click();
  const result = section.getByText(/\+0\.7 ms HRV difference is within your usual variation/);
  await result.waitFor();
  await section.getByText(/Earlier comparisons: 160 \(at least 150 needed\)/).waitFor();
  const pending = page.waitForEvent("download");
  await section.getByRole("button", { name: "Download printable report" }).click();
  const html = await text(await (await pending).createReadStream());
  assert.ok(html.includes(await result.innerText()));
  assert.equal(html.match(/<strong>7 h 01 min<\/strong>/g)?.length, 2);
  assert.doesNotMatch(html, /<circle cx="-/);
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("Overview keeps the actual dates and the high point accessible on a phone", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const main = page.getByTestId("stMain");
  await page.goto(baseUrl + "/Overview");
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  await selectFiles(main, [
    file("sleepmodel.csv", [
      "day;type;total_sleep_duration;average_hrv",
      "2025-12-30;long_sleep;25200;50",
      "2025-12-31;long_sleep;24000;30",
      "2026-01-02;long_sleep;24400;40",
      "2026-01-03;long_sleep;25000;",
    ].join("\n")),
    file("dailyreadiness.csv", "day;score\n2025-12-31;65\n2026-01-01;70\n2026-01-02;82\n2026-01-03;73"),
    file("dailysleep.csv", "day;score\n2025-12-31;60\n2026-01-01;80"),
    file("dailyactivity.csv", "day;steps\n2025-12-30;1000\n2025-12-31;12000"),
  ]);
  const line = main.locator(".js-plotly-plot").filter({ hasText: "HRV vs Next-Day Readiness" });
  await line.waitFor();
  await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
  await page.evaluate(() => document.fonts.ready);

  async function hover(chart, series, index, text) {
    await chart.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
    const position = await chart.evaluate((plot, [series, index]) => {
      const point = plot.calcdata[series][index];
      const { xaxis, yaxis, yaxis2 } = plot._fullLayout;
      const axis = plot._fullData[series].yaxis === "y2" ? yaxis2 : yaxis;
      return { x: xaxis.l2p(point.x), y: axis.l2p(point.y) };
    }, [series, index]);
    // If the toolbar covers a point the drag layer won't receive the pointer.
    await chart.locator(".nsewdrag").hover({ position, timeout: 5000 });
    const tooltip = chart.locator(".hoverlayer");
    for (const value of text) await tooltip.getByText(value, { exact: true }).waitFor({ timeout: 5000 });
  }

  await hover(line, 0, 0, ["2025-12-30 · HRV 50 ms", "Readiness date 2025-12-31"]);
  await hover(line, 1, 2, ["2026-01-02 · Readiness 82"]);
  await main.getByText("Compare next-day scores", { exact: true }).click();
  const scatter = main.locator(".st-key-next_day_scores .js-plotly-plot");
  await waitForExpandedContent(scatter);
  await hover(scatter, 0, 1, ["2025-12-31 · Steps 12000", "2026-01-01 · Sleep score 80"]);
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("weekly axes label Mondays and a single bar agrees with its seven-day card", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const main = page.getByTestId("stMain");
  await page.goto(`${baseUrl}/Overview`);
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  await selectFiles(main, [
    file("sleepmodel.csv", "day;type;total_sleep_duration\n2026-12-21;long_sleep;25200"),
    file("dailysleep.csv", "day;score\n2026-12-14;82\n2026-12-15;82\n2026-12-16;82\n2026-12-17;83"),
    file("dailyactivity.csv", "day;steps\n2026-12-14;5000\n2026-12-15;5001"),
    file("dailyreadiness.csv", "day;score\n2026-11-30;80\n2026-12-07;86\n2026-12-14;82"),
  ]);
  await main.getByText("Weekly Trends", { exact: true }).waitFor();
  const plot = (title) => main.locator(".js-plotly-plot").filter({ hasText: title });
  const ticks = plot("Avg Readiness").locator(".xtick text");
  await ticks.first().waitFor();
  const dates = await ticks.allTextContents();
  assert.ok(dates.length >= 2);
  for (const date of dates) assert.equal(new Date(date).getUTCDay(), 1, date);
  for (const [title, formatted] of [["Avg Steps", "5,000"], ["Avg Sleep Score", "82.2"]]) {
    const card = main.getByTestId("stMetric").filter({ hasText: title });
    assert.equal(await card.getByTestId("stMetricValue").innerText(), formatted);
    const chart = plot(title);
    await chart.scrollIntoViewIfNeeded();
    assert.deepEqual(await chart.locator(".xtick text").allTextContents(), ["2026-12-14"]);
    // Plotly receives pointer input on the interaction layer above the bar.
    await chart.locator(".nsewdrag").hover();
    await chart.locator(".hovertext").getByText(formatted, { exact: true }).waitFor();
  }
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
  await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
  // A tap at the exact center of a text input can also trigger the
  // combobox's synthesized touch toggle in Firefox. Tap the menu arrow.
  const day = main.getByTestId("stSelectbox").filter({
    has: page.getByRole("combobox", { name: "Activity day", exact: true }),
  });
  const open = day.getByRole("button", { name: "Open", exact: true });
  await open.scrollIntoViewIfNeeded();
  await open.tap();
  await page.getByRole("listbox").waitFor();
  await page.getByRole("option", { name: "2024-04-06", exact: true }).tap();
  await main.getByText(/15 min of high activity in 3 separate blocks, the longest 5 min/).waitFor();
  assert.equal(await page.getByTestId("stException").count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2), false);
});

test("an activity block can fall on the local evening before its Oura day", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ timezoneId: "Europe/Paris", viewport: { width: 1280, height: 900 } });
  const main = page.getByTestId("stMain");
  await page.goto(`${baseUrl}/Activity?tz=America%2FToronto`);
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  const series = "1".repeat(12) + "5".repeat(6) + "1".repeat(270);
  await selectFiles(main, [
    file("sleepmodel.csv", "day;type;total_sleep_duration\n2026-11-02;long_sleep;25200"),
    file("dailyactivity.csv", `day;steps;timestamp;class_5_min\n2026-11-02;6000;2026-11-02T04:00:00+01:00;${series}`),
    file("workout.csv", [
      "day;activity;start_datetime;end_datetime",
      "2026-11-01;running;2026-11-02T04:30:00Z;2026-11-02T05:15:00Z",
      "2026-11-01;;2026-11-02T05:00:00Z;2026-11-02T05:30:00Z",
    ].join("\n")),
  ]);
  await main.getByText("Explore 5-minute activity", { exact: true }).click();
  const chart = main.locator(".js-plotly-plot").filter({ hasText: "Activity Level Every 5 Minutes" });
  await chart.getByText("2026-11-02", { exact: true }).waitFor();
  await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
  // Streamlit displays the cells on a canvas and exposes their contents in a hidden grid.
  const tables = main.getByTestId("stDataFrame");
  const period = "2026-11-01, 23:00 EST to 23:30 EST";
  await tables.first().scrollIntoViewIfNeeded();
  await tables.first().getByText(period, { exact: true }).waitFor({ state: "attached" });
  await waitForExpandedContent(chart);
  await chart.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
  // Plotly handles pointer events on an overlay above the bars.
  const overlay = chart.locator(".nsewdrag");
  const plot = await overlay.boundingBox();
  const bar = await chart.locator(".barlayer .point path").first().boundingBox();
  await overlay.hover({ position: { x: bar.x - plot.x + bar.width / 2, y: bar.y - plot.y + bar.height / 2 } });
  const tooltip = chart.locator(".hoverlayer .hovertext");
  await tooltip.getByText("High, 30 min", { exact: true }).waitFor();
  await tooltip.getByText("Oura day 2026-11-02", { exact: true }).waitFor();
  await tooltip.getByText(period, { exact: true }).waitFor();
  await tables.nth(1).scrollIntoViewIfNeeded();
  await tables.nth(1).getByText("2026-11-01 23:30:00-05:00", { exact: true }).waitFor({ state: "attached" });
  await tables.nth(1).getByText("2026-11-01", { exact: true }).first().waitFor({ state: "attached" });
  await tables.nth(1).getByText("Unknown", { exact: true }).waitFor({ state: "attached" });
  const types = main.locator(".js-plotly-plot").filter({ hasText: "Workout Types" });
  await types.scrollIntoViewIfNeeded();
  for (const label of ["Running · 1", "Unknown · 1"]) {
    await types.getByText(label, { exact: true }).waitFor();
  }
  await main.getByText("Compare with the following night", { exact: true }).click();
  await tables.nth(2).scrollIntoViewIfNeeded();
  await tables.nth(2).getByText("2026-11-02", { exact: true }).waitFor({ state: "attached" });
  for (const value of ["2026-11-01", "60", "7"]) {
    await tables.nth(2).getByText(value, { exact: true }).waitFor({ state: "attached" });
  }
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("file sessions start on the browser clock and clearing removes their prepared downloads", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const fileZone = async (timezoneId, query, hrv, deepSeconds = "") => {
    const page = await browser.newPage({ timezoneId, viewport: { width: 1340, height: 920 } });
    const main = page.getByTestId("stMain");
    const waitForIdle = () => page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
    await page.goto(baseUrl + "/" + query);
    await main.getByText("Open an Oura export (beta)", { exact: true }).click();
    const rows = ["day;type;total_sleep_duration;average_hrv;bedtime_start;bedtime_end;deep_sleep_duration"];
    rows.push(`2026-03-29;long_sleep;24600;${hrv};2026-03-28T22:19:00+01:00;2026-03-29T06:45:00+02:00;${deepSeconds}`);
    await selectFiles(main, [file("sleepmodel.csv", rows.join("\n"))]);
    await main.getByText(/Latest night · Mar 29, 2026/).waitFor();
    await waitForIdle();
    const zone = await page.getByRole("combobox", { name: "Timezone", exact: true }).inputValue();
    await main.getByText("See dates and download readings", { exact: true }).click();
    const pending = page.waitForEvent("download");
    await main.getByRole("button", { name: "Download nightly readings CSV" }).click();
    const download = await pending;
    const link = download.url();
    const csv = await text(await download.createReadStream());
    assert.deepEqual(csv.trimEnd().split("\n"), [
      "day,sleep_minutes,deep_minutes,hrv_ms",
      `2026-03-29,410,${deepSeconds === "" ? "" : deepSeconds / 60},${hrv}`,
    ]);
    const status = async () => {
      const response = await page.request.get(link);
      const code = response.status();
      await response.dispose();
      return code;
    };
    assert.equal(await status(), 200);
    async function clear() {
      await page.getByRole("button", { name: "Clear files" }).click();
      await main.getByRole("heading", { name: "Connect your Oura Ring", exact: true }).waitFor();
      await waitForIdle();
      assert.equal(await page.getByTestId("stException").count(), 0);
      assert.doesNotMatch(await main.innerText(), /Mar 29, 2026|nightly readings CSV/);
    }
    return { zone, clear, status };
  };

  const local = await fileZone("Europe/Paris", "", 49, 1860);
  const explicit = await fileZone("Asia/Tokyo", "?tz=Pacific%2FAuckland", 54);
  await local.clear();
  assert.deepEqual({ zone: local.zone, download: await local.status() }, { zone: "Europe/Paris", download: 404 });
  assert.equal(explicit.zone, "Pacific/Auckland");
  assert.equal(await explicit.status(), 200);
  await explicit.clear();
  assert.equal(await explicit.status(), 404);
});

test("a phone shows one measured night as a stack under its date, even with a damaged row", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ timezoneId: "Asia/Tokyo", viewport: { width: 390, height: 844 }, hasTouch: true });
  const main = page.getByTestId("stMain");
  const external = [];
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (!["http:", "https:"].includes(url.protocol) || url.origin === new URL(baseUrl).origin) return route.continue();
    external.push(url.hostname);
    return route.abort();
  });
  await page.goto(baseUrl + "/Sleep");
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  const rows = [
    "day;type;total_sleep_duration;deep_sleep_duration;light_sleep_duration;rem_sleep_duration;awake_time",
    "2026-10-07;long_sleep;25200;5400;16200;3600;1800",
    "private-date;long_sleep;25200;5400;16200;3600;1800",
  ];
  await selectFiles(main, [file("sleepmodel.csv", rows.join("\n"))]);
  await main.getByText(/Partial export .*sleepmodel.csv .*Rows skipped: 1/).waitFor();
  const plot = main.locator(".js-plotly-plot").filter({ hasText: "Sleep Phases Stacked" });
  await plot.locator(".xtick").first().waitFor();
  await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
  assert.deepEqual(await plot.locator(".xtick text").allTextContents(), ["2026-10-07"]);
  const widths = await plot.locator(".barlayer .point path").evaluateAll((paths) => paths.map((el) => el.getBoundingClientRect().width));
  assert.equal(widths.length, 4);
  assert.ok(widths.every((width) => width >= 50), "The bands must be visible on a phone");
  await main.getByText("Total sleep with naps", { exact: true }).click();
  const daily = main.locator(".js-plotly-plot").filter({ hasText: "Daily Sleep With Naps" });
  await daily.locator(".xtick").first().waitFor();
  assert.deepEqual(await daily.locator(".xtick text").allTextContents(), ["2026-10-07"]);
  assert.doesNotMatch(await main.innerText(), /private-date/);
  assert.equal(await page.getByTestId("stException").count(), 0);
  assert.deepEqual(external, []);
});

test("a file session omits conflicting dates from nap totals but keeps main nights in the calendar", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ timezoneId: "America/Toronto", viewport: { width: 390, height: 844 } });
  const main = page.getByTestId("stMain");
  const idle = () => page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
  async function download(label) {
    const pending = page.waitForEvent("download");
    await main.getByRole("button", { name: label, exact: true }).click();
    const result = await pending;
    return text(await result.createReadStream());
  }
  // Keep the chart above the naps button loading between press and release.
  let delayed = false, release;
  const gate = new Promise((resolve) => { release = resolve; });
  t.after(release);
  await page.route(/\/PlotlyChart\.[^/]+\.js(?:\?.*)?$/, async (route) => {
    delayed = true;
    await gate;
    await route.continue();
  });
  await page.goto(baseUrl + "/Sleep");
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  const csv = [
    "day;type;total_sleep_duration;bedtime_start;bedtime_end",
    "2025-12-29;long_sleep;25290;2025-12-28T23:00:00-05:00;2025-12-29T07:00:00-05:00",
    "2025-12-29;late_nap;1890;2025-12-29T12:00:00-05:00;2025-12-29T12:40:00-05:00",
    "2025-12-30;long_sleep;25200;2025-12-29T23:00:00-05:00;2025-12-30T07:00:00-05:00",
    "2025-12-30;sleep;0;2025-12-30T06:00:00-05:00;2025-12-30T09:00:00-05:00",
    "2025-12-31;sleep;8400;2025-12-31T21:00:00-05:00;2025-12-31T23:30:00-05:00",
    "2026-01-01;long_sleep;28800;2025-12-31T22:30:00-05:00;2026-01-01T07:00:00-05:00",
  ].join("\n");
  await selectFiles(main, [file("sleepmodel.csv", csv)]);
  const schedule = main.locator(".js-plotly-plot").filter({ hasText: "Bedtime to Wake-up" });
  const title = main.getByText("Total sleep with naps", { exact: true });
  await title.waitFor();
  await idle();
  await title.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  const start = await title.boundingBox();
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  release();
  await schedule.locator(".xtick text").first().waitFor();
  const end = await title.boundingBox();
  await page.mouse.up();
  assert.ok(delayed, "the chart must still be loading when the pointer goes down");
  assert.ok(Math.abs(end.y - start.y) <= 1, "loading the schedule moved the naps button");
  await main.getByText(/2 days with overlapping episodes on different Oura dates/).waitFor();
  await idle();
  await schedule.scrollIntoViewIfNeeded();
  await schedule.locator(".xtick text").first().waitFor();
  assert.deepEqual(await schedule.locator(".xtick text").allTextContents(), [
    "Dec 292025", "Dec 302025", "Dec 312025", "Jan 012026",
  ]);
  assert.ok(await schedule.evaluate((chart) => {
    const legend = chart.querySelector(".legend .bg").getBoundingClientRect();
    return [...chart.querySelectorAll(".xtick text")].every((label) =>
      label.getBoundingClientRect().bottom < legend.top
    );
  }), "the legend must leave both years visible");
  const rows = (await download("Download sleep with naps CSV")).trimEnd().split("\n");
  assert.deepEqual(rows.slice(1), [
    "2025-12-29,422,31,453,2,0,0,0",
    "2025-12-30,420,,,2,1,60,0",
    "2025-12-31,,140,,1,0,0,1",
    "2026-01-01,480,,,1,0,0,1",
  ]);
  await main.getByText("See every bedtime and wake-up", { exact: true }).click();
  const ics = await download("Download sleep calendar ICS");
  assert.equal(ics.match(/BEGIN:VEVENT/g)?.length, 3);
  assert.match(ics, /DTSTART:20260101T033000Z/);
  assert.match(ics, /DTEND:20260101T120000Z/);
  assert.doesNotMatch(ics, /DTSTART:20260101T020000Z/);
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("one date with a personal range has a visible median and three reachable comparisons on a phone", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ timezoneId: "America/Toronto", viewport: { width: 320, height: 820 } });
  const main = page.getByTestId("stMain");
  await page.goto(baseUrl);
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  // Only January 1 has five prior readings. Its value coincides with the median.
  const rows = [420, 430, 440, 450, 460, 440].map((minutes, i) => {
    const day = new Date(Date.UTC(2025, 11, 27 + i)).toISOString().slice(0, 10);
    return `${day};long_sleep;${minutes * 60}`;
  });
  await selectFiles(main, [file("sleepmodel.csv", ["day;type;total_sleep_duration", ...rows].join("\n"))]);
  await main.getByText(/across 5 nights/).waitFor();
  const comparison = main.getByRole("radiogroup", { name: "Compare", exact: true });
  const plot = main.locator(".js-plotly-plot").first();
  await plot.locator(".errorbar path").first().waitFor({ state: "attached" });
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await comparison.getByRole("radio").count(), 3);
  assert.ok(await comparison.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  // An isolated quartile band must have visible height. A single polygon would be flat.
  assert.ok(await plot.locator(".errorbar path").first().evaluate(el => el.getBoundingClientRect().height > 10));
  await plot.locator(".xtick").filter({ hasText: "2026" }).first().waitFor();
  await comparison.getByRole("radio", { name: "Weekends", exact: true }).click();
  await main.getByText(/Weekend · 2 nights. Weekday · 4 nights/).waitFor();
  await main.getByText(/6 of 31 days included/).waitFor();
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("a score without a detailed night keeps the custom dates from home to Sleep and Overview", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ timezoneId: "America/Toronto", viewport: { width: 1440, height: 1000 } });
  const main = page.getByTestId("stMain");
  const range = page.getByRole("combobox", { name: "Time Range", exact: true });
  const period = main.getByText("Selected dates · 2026-01-21 to 2026-02-19 · Europe/Paris", { exact: true });

  await page.goto(`${baseUrl}/?tz=Europe%2FParis`);
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  await selectFiles(main, [
    file("sleepmodel.csv", "day;type;total_sleep_duration;average_hrv\n2026-02-20;long_sleep;25200;52"),
    file("dailysleep.csv", "day;score\n2026-02-19;85"),
  ]);
  const sleep = main.getByRole("button", { name: /Explore sleep stages and HRV/ });
  await sleep.waitFor();
  await range.click();
  await page.getByRole("option", { name: "Custom dates", exact: true }).click();
  const endDay = page.getByTestId("stDateInput").getByRole("spinbutton", { name: /^day,/ }).last();
  await endDay.click();
  await page.keyboard.press("ArrowDown");
  await main.getByRole("heading", { name: "Oura Dashboard", exact: true }).click();
  await period.waitFor();
  await main.getByText(/Choose a different date range or open a newer export/).waitFor();
  await sleep.click();
  await main.getByText(/Sleep score available without a detailed night/).waitFor();
  await period.waitFor();
  await main.getByRole("button", { name: /View scores in Overview/ }).click();
  await main.getByRole("heading", { name: "Overview", exact: true }).waitFor();
  await main.getByText("85", { exact: true }).first().waitFor();
  await period.waitFor();
  assert.equal(await range.inputValue(), "Custom dates");
  assert.deepEqual(new URL(page.url()).searchParams.getAll("tz"), ["Europe/Paris"]);
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("the first click still opens Your sleep year when comparison controls finish loading", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const main = page.getByTestId("stMain");
  // Keep the pointer down while the controls and the untitled chart on
  // the home page replace their placeholders. This chart has no title bar.
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const delayed = new Set();
  await page.route(/\/(Selectbox|ButtonGroup|PlotlyChart)\.[^/]+\.js(?:\?.*)?$/, async (route) => {
    delayed.add(new URL(route.request().url()).pathname.split("/").pop().split(".")[0]);
    await gate;
    await route.continue();
  });
  try {
    await page.goto(baseUrl);
    await main.getByText("Open an Oura export (beta)", { exact: true }).click();
    await selectFiles(main, [file("sleepmodel.csv", [
      "day;type;total_sleep_duration", "2025-12-31;long_sleep;25200", "2026-01-01;long_sleep;27000",
    ].join("\n"))]);
    const title = main.getByText("Your sleep year", { exact: true });
    await title.waitFor();
    await title.evaluate((e) => e.scrollIntoView({ block: "end", behavior: "instant" }));
    const box = await title.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    release();
    await main.locator(".st-key-night_comparison [role=radio]").first().waitFor();
    await main.locator(".st-key-night_measure input").waitFor({ state: "attached" });
    await main.locator(".js-plotly-plot .xtick text").first().waitFor();
    const loaded = await title.boundingBox();
    await page.mouse.up();
    assert.deepEqual([...delayed].sort(), ["ButtonGroup", "PlotlyChart", "Selectbox"]);
    assert.ok(Math.abs(loaded.y - box.y) <= 1, `panel moved ${loaded.y - box.y}px during the click`);
    await waitForExpandedContent(main.getByRole("button", { name: /Download your sleep year/ }));
  } finally {
    release();
  }
});

async function delayWidgetChanges(page) {
  // Hold the option change until the next click to exercise the old button
  // deterministically, without depending on browser speed or a slow server.
  let hold = false;
  const pendingMessages = [];
  await page.routeWebSocket(/\/_stcore\/stream/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      if (hold) pendingMessages.push(() => server.send(message));
      else server.send(message);
    });
  });
  return {
    hold() { hold = true; },
    async download(button) {
      const pending = page.waitForEvent("download");
      await button.click();
      hold = false;
      for (const send of pendingMessages.splice(0)) send();
      const download = await pending;
      assert.match(download.url(), /^blob:/);
      return download;
    },
  };
}

test("a daily CSV keeps the dates, blanks and last column change on a phone", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 840 } });
  const changes = await delayWidgetChanges(page);
  const main = page.getByTestId("stMain");
  await page.goto(baseUrl);
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  await selectFiles(main, [
    file("sleepmodel.csv", [
      "day;type;total_sleep_duration;average_hrv",
      "2025-12-28;long_sleep;25230;51.25",
      "2025-12-29;late_nap;3600;80",
      "2026-01-01;long_sleep;24440;37",
    ].join("\n")),
    file("dailyactivity.csv", "day;steps;non_wear_time\n2025-12-28;0;40\n2025-12-31;8204;0\n2026-01-03;0;86400"),
    file("dailyreadiness.csv", "day;score\n2026-01-03;83"),
  ]);
  const panel = main.locator(".st-key-daily_export");
  const button = panel.getByRole("button", { name: "Download daily CSV", exact: true });
  await panel.getByText("Choose daily CSV columns", { exact: true }).click();
  await waitForExpandedContent(button);
  await panel.getByText("Previous 7 days", { exact: true }).click();
  await waitForExpandedContent(panel.getByText(/2025-12-28 to 2026-01-03/));
  await waitForExpandedContent(panel.getByText(/2026-01-03 may be incomplete/));
  await panel.getByText("Preview values and coverage", { exact: true }).click();
  const table = panel.getByRole("table");
  await waitForExpandedContent(table);
  assert.match(await table.innerText(), /24440/);
  await panel.getByRole("combobox", { name: "Preview one date" }).click();
  await page.getByRole("option", { name: "2025-12-28", exact: true }).click();
  await waitForExpandedContent(table.filter({ hasText: "51.25" }));
  assert.ok(await table.evaluate(el => el.scrollWidth <= el.parentElement.clientWidth + 1));
  const first = await changes.download(button);
  assert.equal(first.suggestedFilename(), "oura-daily-2025-12-28-2026-01-03.csv");
  assert.deepEqual((await text(await first.createReadStream())).trim().split("\n"), [
    "day,sleep_seconds,hrv_ms,steps",
    "2025-12-28,25230,51.25,0",
    "2025-12-29,,,",
    "2025-12-30,,,",
    "2025-12-31,,,8204",
    "2026-01-01,24440,37,",
    "2026-01-02,,,",
    "2026-01-03,,,",
  ]);
  await waitForExpandedContent(button);
  changes.hold();
  await panel.getByRole("button", { name: "Remove Average HRV (ms)", exact: true }).click();
  const second = await changes.download(button);
  assert.deepEqual((await text(await second.createReadStream())).trim().split("\n"), [
    "day,sleep_seconds,steps",
    "2025-12-28,25230,0",
    "2025-12-29,,",
    "2025-12-30,,",
    "2025-12-31,,8204",
    "2026-01-01,24440,",
    "2026-01-02,,",
    "2026-01-03,,",
  ]);
  await waitForExpandedContent(button);
  changes.hold();
  await panel.getByText("Previous 30 days", { exact: true }).click();
  const month = await changes.download(button);
  assert.equal(month.suggestedFilename(), "oura-daily-2025-12-05-2026-01-03.csv");
  assert.equal((await text(await month.createReadStream())).trim().split("\n").length, 31);
  await waitForExpandedContent(panel.getByText(/2025-12-05 to 2026-01-03/));
  await panel.getByRole("button", { name: "Clear all", exact: true }).click();
  await panel.getByText(/Choose at least one measurement/).waitFor();
  await button.waitFor({ state: "detached" });
  assert.equal(await table.count(), 0);
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("reopening the sleep year panel keeps the download in sync with the visible options", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const changes = await delayWidgetChanges(page);
  const main = page.getByTestId("stMain");
  await page.goto(baseUrl);
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  await selectFiles(main, [
    file("sleepmodel.csv", [
      "day;type;total_sleep_duration;light_sleep_duration;rem_sleep_duration",
      "2025-12-31;long_sleep;25200;14401;7199",
      "2026-01-01;long_sleep;27000;;0",
    ].join("\n")),
    file("dailysleep.csv", "day;score\n2025-12-31;72\n2026-01-01;84"),
  ]);
  const reportRequests = [];
  page.on("request", (req) => {
    if (/\/media\/.*\.html?(?:[?#]|$)/i.test(req.url())) reportRequests.push(req.url());
  });
  const title = main.getByText("Your sleep year", { exact: true });
  const button = main.getByRole("button", { name: /Download your sleep year/ });
  const year = main.getByRole("combobox", { name: "Year", exact: true });
  const previous = main.getByText("Include previous year", { exact: true });
  const scores = main.getByText("Include scores and previous-day steps", { exact: true });
  const open = async () => {
    await title.click();
    await waitForExpandedContent(button);
  };
  const reopen = async () => {
    await title.click();
    await button.waitFor({ state: "detached" });
    await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
    await open();
  };
  const checkFile = async (name, nights, stages) => {
    const download = await changes.download(button);
    assert.equal(download.suggestedFilename(), name);
    const html = await text(await download.createReadStream());
    const payload = JSON.parse(Buffer.from(html.match(/<template id="oura-year-data">([^<]+)/)[1], "base64"));
    assert.deepEqual(payload.nights.map(n => [n.day, n.sleepScore ?? null]), nights);
    if (stages) assert.deepEqual(payload.nights.map(n => [n.light, n.rem]), stages);
    else assert.ok(payload.nights.every(n => !("light" in n) && !("rem" in n)));
  };
  await open();
  await previous.click();
  await waitForExpandedContent(main.getByText(/Both years are in the file/));
  await scores.click();
  await waitForExpandedContent(main.getByText(/Sleep scores: 2/));
  const both = [["2025-12-31", 72], ["2026-01-01", 84]];
  const stageOption = main.getByText("Include light and REM sleep", { exact: true });
  await checkFile("oura-sleep-year-2025-2026.html", both);
  await stageOption.click();
  await waitForExpandedContent(main.getByText(/Light sleep: 1 · REM sleep: 2/));
  await checkFile("oura-sleep-year-2025-2026.html", both, [[14401, 7199], [null, 0]]);
  changes.hold();
  await stageOption.click();
  await checkFile("oura-sleep-year-2025-2026.html", both);
  await stageOption.click();
  await waitForExpandedContent(main.getByText(/Light sleep: 1 · REM sleep: 2/));
  await reopen();
  assert.equal(await year.inputValue(), "2026");
  assert.equal(await main.getByLabel("Include previous year", { exact: true }).isChecked(), false);
  assert.equal(await main.getByLabel("Include scores and previous-day steps", { exact: true }).isChecked(), false);
  assert.equal(await main.getByLabel("Include light and REM sleep", { exact: true }).isChecked(), false);
  await checkFile("oura-sleep-year-2026.html", [["2026-01-01", null]]);
  await previous.click();
  await waitForExpandedContent(main.getByText(/Both years are in the file/));
  await scores.click();
  await waitForExpandedContent(main.getByText(/Sleep scores: 2/));
  changes.hold();
  await previous.click();
  await checkFile("oura-sleep-year-2026.html", [["2026-01-01", 84]]);
  changes.hold();
  await scores.click();
  await checkFile("oura-sleep-year-2026.html", [["2026-01-01", null]]);
  changes.hold();
  await year.click();
  await page.getByRole("option", { name: "2025", exact: true }).click();
  await checkFile("oura-sleep-year-2025.html", [["2025-12-31", null]]);
  await waitForExpandedContent(main.getByText(/1 main night in 2025/));
  await reopen();
  assert.equal(await year.inputValue(), "2026");
  await checkFile("oura-sleep-year-2026.html", [["2026-01-01", null]]);
  assert.deepEqual(reportRequests, []);
});

test("a downloaded sleep year preserves usable nights and explains incomplete CSVs offline", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 810 } });
  const main = page.getByTestId("stMain");
  await page.goto(baseUrl);
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  await selectFiles(main, [
    file("sleepmodel.csv", [
      "id;day;type;total_sleep_duration;bedtime_start;bedtime_end",
      "a;2026-01-01;long_sleep;90000;;",
      "b;2026-01-01;long_sleep;25200;2025-12-31T23:15:00-05:00;",
      "c;2026-01-02;long_sleep;;;",
      "d;2026-01-03;long_sleep;27000;;2026-01-03T07:20:00-05:00",
      "private-cell;2026-01-04",
    ].join("\n")),
    file("dailysleep.csv", "day;score\n2026-01-01;88;\n2026-01-03;86;"),
    file("dailyactivity.csv", "day;steps\n2025-12-31;12.000\n2026-01-02;8300"),
  ]);
  await page.getByText(/Time asleep is available for 2 of 3 main nights/).waitFor();
  await main.getByText("Your sleep year", { exact: true }).click();
  await waitForExpandedContent(main.getByRole("button", { name: "Download your sleep year", exact: true }));
  await main.getByText("Include scores and previous-day steps", { exact: true }).click();
  await waitForExpandedContent(main.getByText(/Sleep scores: 2 · Readiness scores: 0 · Previous-day steps: 1/));
  const pending = page.waitForEvent("download");
  await main.getByRole("button", { name: /Download your sleep year/ }).click();
  const download = await pending;
  assert.equal(download.suggestedFilename(), "oura-sleep-year-2026.html");
  const html = await text(await download.createReadStream());
  const payload = JSON.parse(Buffer.from(html.match(/<template id="oura-year-data">([^<]+)/)[1], "base64"));
  assert.doesNotMatch(JSON.stringify(payload), /private-cell/);
  assert.deepEqual(payload.nights.map(n => [n.day, n.sleep, n.bed, n.wake, n.sleepScore, n.steps]), [
    ["2026-01-01", 25200, 1395, null, 88, null],
    ["2026-01-03", 27000, null, 440, 86, 8300],
  ]);
  const offline = await browser.newPage({ offline: true, locale: "en-US" });
  await offline.setContent(html);
  await offline.waitForSelector("#partial-import");
  assert.match(await offline.locator("#skipped").innerText(), /· 2$/);
  assert.match(await offline.locator("#daily-title").innerText(), /2 of 3 files matched/);
  await offline.click("#daily-title");
  assert.match(await offline.locator("#daily-files").innerText(), /dailyreadiness.csv.*Not included/);
});

test("both CSV pickers accept the full binary limit and reject one extra byte", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const main = page.getByTestId("stMain");
  const submit = async (name, data, bytes, button) => {
    // Blank rows keep fields short, even at the 32 MiB boundary.
    const csv = file(name, data.padEnd(bytes, " ".repeat(16383) + "\n"));
    assert.equal(csv.buffer.length, bytes);
    await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
    await main.locator("input[type=file]").setInputFiles(csv);
    await main.getByTestId("stFileChipName").filter({ hasText: name }).waitFor();
    assert.doesNotMatch(await main.getByTestId("stFileUploader").innerText(), /File must be/);
    await main.getByRole("button", { name: button }).click();
  };

  await page.goto(baseUrl + "/Sleep");
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  const sleep = "day;type;total_sleep_duration\n2026-01-02;long_sleep;25200\n";
  await submit("sleepmodel.csv", sleep, 32 * 1024 ** 2 + 1, "Open selected CSVs");
  await main.getByText(/at most 32 MiB in total/).waitFor();
  await submit("sleepmodel.csv", sleep, 32 * 1024 ** 2, "Open selected CSVs");
  await main.getByText("Compare with another device", { exact: true }).click();

  const watch = "day,sleep_minutes\n2026-01-02,405\n";
  await submit("watch.csv", watch, 1024 ** 2 + 1, "Compare selected CSVs");
  await main.getByText(/at most 1 MiB in total/).waitFor();
  await submit("watch.csv", watch, 1024 ** 2, "Compare selected CSVs");
  await main.getByText(/1 night on both devices · Median difference \+15 min/).waitFor();
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("two watch exports cover both sides of New Year and clear together", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const main = page.getByTestId("stMain");
  const picker = main.locator("input[type=file]");
  const idle = () => page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
  const clear = main.getByRole("button", { name: "Clear comparison" });
  const submit = async (files) => {
    await picker.setInputFiles(files);
    for (const item of files) await main.getByTestId("stFileChipName").filter({ hasText: item.name }).waitFor();
    const compare = main.getByRole("button", { name: "Compare selected CSVs" });
    await idle();
    await page.evaluate(() => document.fonts.ready);
    await compare.scrollIntoViewIfNeeded();
    await compare.click();
  };
  const annual = (year, row, source = "apple-health") => file(
    `watch-${year}.csv`,
    "day,sleep_minutes,deep_minutes,hrv_ms,lowest_hr_bpm,start_hh_mm,end_hh_mm,viewer_source\n" +
      `${row},,,,,,${source}\n`,
  );
  const december = annual(2025, "2025-12-31,410");
  const january = annual(2026, "2026-01-02,412");
  await page.goto(baseUrl + "/Sleep");
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  await selectFiles(main, [file("sleepmodel.csv", [
    "day;type;total_sleep_duration",
    "2025-12-31;long_sleep;25200",
    "2026-01-01;long_sleep;24600",
    "2026-01-02;long_sleep;24000",
  ].join("\n"))]);
  await main.getByText("Compare with another device", { exact: true }).click();
  await submit([january, december]);
  await main.getByText("Other device · Apple Health · 2025, 2026", { exact: true }).waitFor();
  await main.getByText("2 nights on both devices · Median difference -1 min · 1 only on Oura").waitFor();
  assert.equal(await picker.count(), 0, "The old file picker is still mounted below the result");

  await clear.click();
  await picker.setInputFiles([december]);
  await main.getByTestId("stFileChipName").filter({ hasText: december.name }).waitFor();
  await idle();
  assert.equal(await clear.count(), 0);
  await submit([annual(2026, "2026-01-02,412", "oura")]);
  await main.getByText(/Use the same source for all years/).waitFor();
  // The uploader gets a new key after an error. Verify the previous one is gone.
  await idle();
  assert.equal(await picker.count(), 1);
  assert.equal(await main.getByTestId("stFileChipName").count(), 0);
  assert.equal(await clear.count(), 0);
  await submit([january]);
  await main.getByText(/Some years in this period are missing/).waitFor();
  await main.getByText(/1 night on both devices · Median difference -12 min/).waitFor();

  await clear.click();
  await submit([file("watch.csv", 'day,sleep_minutes\n2025-12-31,"405,5"\n')]);
  await main.getByText("1 night on both devices · Median difference +14.5 min · 2 only on Oura").waitFor();
  await idle();
  assert.doesNotMatch(await main.innerText(), /Other device · Apple Health|watch-202[56]\.csv/);
  await clear.click();
  await submit([annual(2025, "2025-12-31,390", "manual"), annual(2026, "2026-01-02,400", "manual")]);
  await main.getByText("Other device · Entered by hand · 2025, 2026", { exact: true }).waitFor();
  await main.getByText("2 nights on both devices · Median difference +15 min · 1 only on Oura").waitFor();
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("Sleep keeps awake samples through the repeated hour and scopes the chart without rewriting the night", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, timezoneId: "America/Toronto", hasTouch: true });
  const main = page.getByTestId("stMain");
  const idle = () => page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
  await page.goto(baseUrl + "/Sleep");
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  const header = "day;type;bedtime_start;bedtime_end;total_sleep_duration;awake_time;sleep_phase_30_sec;heart_rate";
  const stages = "4".repeat(20) + "2".repeat(40) + "4".repeat(40);
  const heart = JSON.stringify({ interval: 300, items: [80, 82, 55, 54, 53, 52, 70, 85, 90, 88, 99] });
  const sleep = "2026-11-01;long_sleep;2026-11-01T01:35:00-04:00;2026-11-01T01:25:00-05:00;1200;1800";
  await selectFiles(main, [file("sleepmodel.csv", `${header}\n${sleep};${stages};${heart}\n`)]);
  const peak = main.getByText(/Highest 90 bpm at 01:15 EST \(Awake\)/);
  await peak.waitFor();
  await idle();
  const graph = main.locator(".js-plotly-plot").filter({ hasText: "Heart Rate (bpm) by Sleep Phase" });
  const samples = () => graph.evaluate((plot) => plot.data[0].customdata);
  await graph.locator(".point").first().waitFor();
  assert.deepEqual(await samples(), ["Awake", "Awake", "Light", "Light", "Light", "Light", "Awake", "Awake", "Awake", "Awake"]);
  const details = main.getByTestId("stExpander").filter({ hasText: "Check individual samples" });
  await details.locator("summary").tap();
  await details.getByTestId("stDataFrame").waitFor();
  await idle();
  const focus = main.getByText("Hide awake time before and after sleep", { exact: true });
  await focus.tap();
  await main.getByText(/Highest 55 bpm at 01:45 EDT \(Light\)/).waitFor();
  await idle();
  await peak.waitFor({ state: "detached" });
  assert.deepEqual(await samples(), ["Light", "Light", "Light", "Light"]);
  const download = page.waitForEvent("download");
  await main.getByRole("button", { name: "Download selected night JSON" }).click();
  const item = await download;
  const report = JSON.parse(await text(await item.createReadStream()));
  assert.equal(report.primary_sleep.awake_seconds, 1800);
  assert.equal(report.primary_sleep.total_sleep_seconds, 1200);
  await focus.tap();
  await peak.waitFor();
  await idle();
  assert.equal((await samples()).length, 10);
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("Sleep keeps both ends of a sparse schedule and does not invent a typical time between shifts", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 844 }, timezoneId: "America/Toronto" });
  const main = page.getByTestId("stMain");
  await page.goto(baseUrl + "/Sleep");
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  const day = (i) => new Date(Date.UTC(2025, 11, 17 + i)).toISOString().slice(0, 10);
  const entries = ["day;type;total_sleep_duration;bedtime_start;bedtime_end"];
  // The two weeks straddle New Year. Both groups contain the same number of day and night shifts.
  for (let i = 5; i < 19; i++) {
    const start = i % 2 ? day(i - 1) + "T23:00" : day(i) + "T11:00";
    const end = day(i) + (i % 2 ? "T07:00" : "T19:00");
    entries.push(day(i) + ";long_sleep;25200;" + start + ":00-05:00;" + end + ":00-05:00");
  }
  entries.push(day(30) + ";long_sleep;25200;;");
  await selectFiles(main, [file("sleepmodel.csv", entries.join("\n"))]);
  await main.getByText(/14 of 31 days have main sleep times/).waitFor();
  const cards = main.locator("dl.sleep-schedule");
  assert.deepEqual(await cards.locator("dd:first-of-type").allTextContents(), ["Varies", "Varies", "Varies"]);
  assert.ok(await cards.locator("dd, dt").evaluateAll(els => els.every(el => el.scrollWidth <= el.clientWidth + 1)));
  const graph = main.locator(".js-plotly-plot").filter({ hasText: "Bedtime to Wake-up" });
  await graph.scrollIntoViewIfNeeded();
  const labels = await graph.evaluate(el => el.data.find(t => t.name === "Details").hovertext);
  assert.equal(labels.length, 31);
  assert.match(labels[0], /Dec 17, 2025.*No main sleep times/);
  assert.match(labels[30], /Jan 16, 2026.*No main sleep times/);
  await main.getByText("See every bedtime and wake-up", { exact: true }).click();
  const pending = page.waitForEvent("download");
  await main.getByRole("button", { name: "Download sleep schedule CSV" }).click();
  const csv = await text(await (await pending).createReadStream());
  const rows = csv.trim().split("\n").slice(1);
  assert.deepEqual(rows.map(row => row.split(",")[0]), Array.from({ length: 31 }, (_, i) => day(i)));
  for (let i = 0; i <= 30; i++) {
    if (i < 5 || i > 18) assert.equal(rows[i], day(i) + ",,,,,,");
    else assert.equal(rows[i].split(",")[1], i % 2 ? "23:00" : "11:00");
  }
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("Sleep shows the nightly latency beside its average and leaves unmeasured dates blank in the CSV", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const main = page.getByTestId("stMain");
  await page.goto(baseUrl + "/Sleep");
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  await selectFiles(main, [file("sleepmodel.csv", [
    "day;type;total_sleep_duration;latency",
    "2026-11-15;long_sleep;23460;1.200",
    "2026-12-01;long_sleep;25800;30",
    "2026-12-15;long_sleep;24000;",
  ].join("\n"))]);
  const graph = main.locator(".js-plotly-plot").filter({ hasText: "Sleep Latency Trend" });
  const coverage = main.getByText(/1 of 31 days · 30 without a reading/);
  await coverage.waitFor();
  await graph.locator("path.point").first().waitFor();
  await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
  await graph.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
  const point = await graph.locator("path.point").last().boundingBox();
  assert.ok(point?.width > 0);
  await page.touchscreen.tap(point.x + point.width / 2, point.y + point.height / 2);
  const tooltip = graph.locator(".hoverlayer");
  await tooltip.getByText("2026-12-01", { exact: true }).waitFor();
  assert.match(await tooltip.textContent(), /Time to sleep · 0\.5 min/);
  assert.match(await tooltip.textContent(), /7-day average · 0\.5 min/);
  const download = page.waitForEvent("download");
  await main.getByRole("button", { name: "Download sleep latency CSV" }).click();
  const item = await download;
  assert.equal(item.suggestedFilename(), "oura-sleep-latency.csv");
  const rows = (await text(await item.createReadStream())).trim().split("\n");
  assert.equal(rows.length, 32);
  assert.equal(rows[0], "day,latency_seconds,latency_minutes");
  assert.deepEqual(rows.slice(1).filter(row => !row.endsWith(",,")), ["2026-12-01,30,0.5"]);
  assert.equal(rows[1], "2026-11-15,,");
  assert.equal(rows.at(-1), "2026-12-15,,");
});

test("a partial activity day keeps its steps and shows only measured durations on a phone", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 844 }, hasTouch: true });
  const main = page.getByTestId("stMain");
  await page.goto(baseUrl + "/Activity");
  await main.getByText("Open an Oura export (beta)", { exact: true }).click();
  await selectFiles(main, [
    file("sleepmodel.csv", "day;type;total_sleep_duration\n2026-12-20;long_sleep;25200"),
    file("dailyactivity.csv", [
      "day;steps;score;high_activity_time;medium_activity_time;low_activity_time;sedentary_time;resting_time",
      "2026-12-19;4000;80;600;300;200;7200;12000",
      "2026-12-20;5000;82;NaN;;0;30;28800",
    ].join("\n")),
  ]);
  await main.getByText("Missing durations: High, Medium. Percentages need all five durations.").waitFor();
  const graph = main.locator(".js-plotly-plot").filter({ hasText: "Recorded Activity Time (hours)" });
  const labels = graph.locator(".barlayer .bartext");
  await labels.first().waitFor();
  assert.deepEqual((await labels.allTextContents()).sort(), ["0 min", "8 h", "under 1 min"]);
  assert.equal(await main.getByText("Activity Breakdown (hours)", { exact: true }).count(), 0);
  const download = page.waitForEvent("download");
  await main.getByRole("button", { name: "Download activity CSV" }).click();
  const item = await download;
  assert.equal(item.suggestedFilename(), "oura-activity.csv");
  const csv = await text(await item.createReadStream());
  assert.match(csv, /^2026-12-20,5000,,,,82$/m);
  assert.equal(await page.getByTestId("stException").count(), 0);
});
