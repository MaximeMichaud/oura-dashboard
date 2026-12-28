import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import test from "node:test";
import { revisedNightXml } from "./year-fixtures.mjs";
import { SleepLog } from "../web/year/sleep-log.mjs";

test("a sleep log uses calendar dates, inclusive of both ends", () => {
  assert.deepEqual(SleepLog.monthDates("2028-02"), ["2028-02-01", "2028-02-29"]);
  assert.deepEqual(SleepLog.monthDates("2100-02"), ["2100-02-01", "2100-02-28"]);
  assert.deepEqual(SleepLog.monthDates("2026-12"), ["2026-12-01", "2026-12-31"]);
  assert.deepEqual(SleepLog.dates("2026-12-31", "2027-01-01"), ["2026-12-31", "2027-01-01"]);
  assert.deepEqual(SleepLog.dates("2026-03-08", "2026-03-08"), ["2026-03-08"]);
  assert.equal(SleepLog.dates("2026-10-31", "2026-11-30").length, 31);
  assert.equal(SleepLog.dates("2026-12-16", "2027-01-16"), "long");
  assert.equal(SleepLog.dates("2026-02-29", "2026-03-01"), "invalid");
  assert.equal(SleepLog.dates("", "2026-03-01"), "invalid");
  assert.equal(SleepLog.dates("2026-03-02", "2026-03-01"), "order");
  assert.deepEqual([0, 59.5, 25200, 86400].map(SleepLog.duration), ["0:00:00", "0:01:00", "7:00:00", "24:00:00"]);
});

async function checkPdf(t, page, expected) {
  for (const format of ["Letter", "A4"]) {
    const input = await page.pdf({ format, displayHeaderFooter: true, printBackground: false });
    const print = spawnSync("pdftotext", ["-layout", "-", "-"], { input, encoding: "utf8" });
    if (print.error?.code === "ENOENT" && !process.env.CI) {
      t.diagnostic("Install pdftotext to check PDF contents and page count.");
      return;
    }
    if (print.error) throw print.error;
    assert.equal(print.status, 0, print.stderr);
    assert.equal(print.stdout.split("\f").length - 1, 1, format);
    const text = print.stdout.replace(/\s+/g, " ");
    for (const item of expected) assert.ok(text.includes(item), format + " is missing " + item);
    assert.doesNotMatch(text, /file:|private-note|other-device|8:22:00|2:03:04|Print or save|Imprimer/);
  }
}

const csv = (name, data) => ({ name, mimeType: "text/csv", buffer: Buffer.from(data) });
const example = csv("sleepmodel.csv", [
  "day;type;total_sleep_duration;deep_sleep_duration;light_sleep_duration;rem_sleep_duration;bedtime_start;bedtime_end;average_hrv;lowest_heart_rate;note",
  "2026-12-15;long_sleep;7384;;;;;;;;private-note",
  "2026-12-31;long_sleep;25230;0;18030;7200;2026-12-30T23:20:00-05:00;2026-12-31T06:35:00-05:00;45;52;private-note",
  "2027-01-02;long_sleep;28800;;;;2027-01-02T00:00:00-05:00;2027-01-02T08:00:00-05:00;;;private-note",
].join("\n"));

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test("print only the selected nights and fields, offline in " + engine, async (t) => {
    const pw = await import("playwright").catch((e) => {
      if (process.env.CI) throw e;
    });
    if (!pw) return t.skip("npm ci --prefix scripts is required");
    const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/opt/google/chrome/chrome";
    const browser = await pw[engine].launch({
      headless: true, executablePath: engine === "chromium" && existsSync(chrome) ? chrome : undefined,
    });
    t.after(() => browser.close());
    const page = await browser.newPage({
      offline: true, timezoneId: "Pacific/Kiritimati", locale: "en-US", viewport: { width: 320, height: 640 },
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (r) => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
    await page.goto(new URL("../streamlit/year/index.html", import.meta.url).href);
    await page.locator("#picker").setInputFiles(example);
    await page.click("#source-title");
    await page.locator("#device-file").setInputFiles(csv("other-device.csv", "day,sleep_minutes\n2027-01-01,502\n2027-01-02,502\n"));
    await page.waitForSelector("#source-result");
    await page.click("#export");
    const previousTitle = await page.title();
    await page.click("#save-log");
    assert.equal(await page.title(), "Sleep log");
    assert.equal(await page.isVisible("#log-primary"), true);
    assert.equal(await page.inputValue("#log-month"), "2027-01");
    const preview = page.locator("#log-page");
    const rows = preview.locator("tbody tr");
    const header = preview.locator("thead th");
    assert.equal(await header.count(), 3);
    await page.selectOption("#log-month", "2026-12");
    assert.equal(await page.inputValue("#log-end"), "2026-12-31");
    for (const [from, to, error] of [
      ["2026-12-15", "2027-01-15", /31/],
      ["2026-12-31", "2026-12-30", /earlier/],
      ["2027-01-01", "2027-01-01", /No nights/],
      ["", "2027-01-15", /valid dates/],
    ]) {
      await page.fill("#log-start", from);
      await page.fill("#log-end", to);
      assert.match(await page.innerText("#log-status"), error);
      assert.ok(await page.isDisabled("#log-print"));
      assert.equal(await rows.count(), 0);
    }
    await page.fill("#log-start", "2026-12-16");
    assert.equal(await page.inputValue("#log-month"), "");
    assert.equal(await rows.count(), 31);
    assert.deepEqual(await preview.locator("dd").allTextContents(), ["2 / 31", "7:30:15", "7:00:30", "8:00:00"]);
    assert.equal(await header.count(), 3);
    if (engine === "chromium") await checkPdf(t, page, ["2 / 31", "7:30:15", "Dec 31 7:00:30", "Jan 2 8:00:00"]);
    for (const name of ["hours", "stages", "heart"]) await page.check("#log-" + name);
    assert.equal(await header.count(), 10);
    const values = (n) => rows.nth(n).locator("td").allTextContents();
    assert.deepEqual(await values(15), ["7:00:30", "", "23:20", "06:35", "0:00:00", "5:00:30", "2:00:00", "45", "52"]);
    assert.deepEqual(await values(16), Array(9).fill(""));
    assert.deepEqual(await values(17), ["8:00:00", "", "00:00", "08:00", "", "", "", "", ""]);
    assert.ok(await page.locator("#log-dialog").evaluate((d) => d.scrollWidth <= d.clientWidth));
    await page.waitForSelector("#log-page .log-hint");
    await page.evaluate(() => { window.print = () => { window.printed = true; }; });
    await page.click("#log-print");
    assert.equal(await page.evaluate(() => window.printed), true);
    if (engine === "chromium") await checkPdf(t, page, ["7:00:30 23:20 06:35 0:00:00 5:00:30 2:00:00 45 52", "8:00:00 00:00 08:00"]);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#log-page").firstChild);
    assert.equal(await page.title(), previousTitle);
    await page.click("#language");
    await page.selectOption("#year", "2026");
    await page.click("#night-table summary");
    await page.click("#night-log");
    assert.equal(await page.inputValue("#log-month"), "2026-12");
    assert.equal(await header.count(), 3);
    assert.match(await page.innerText("#log-title"), /Journal de sommeil/);
    assert.equal(await page.title(), "Journal de sommeil");
    await page.click("#log-dialog .close");
    await page.waitForFunction(() => document.activeElement.id === "night-log");
    await page.click("#clear");
    assert.equal(await preview.textContent(), "");
    assert.equal(await page.inputValue("#log-start"), "");
    // A print link opens the preview. Printing always needs a separate action.
    const url = new URL("../streamlit/year/index.html", import.meta.url);
    await page.goto(url.href + "?lang=fr#sleep-log");
    await page.waitForSelector("#start-log");
    assert.ok(await page.isHidden("#include-daily"));
    await page.click("#start-log a");
    await page.waitForSelector("#start-year");
    await page.check("#include-daily");
    await page.click("#print-start");
    await page.waitForSelector("#start-log");
    assert.equal(await page.isChecked("#include-daily"), false);
    await page.evaluate(() => { window.print = () => { window.printed = true; }; });
    const watch = '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Other watch" ' +
      'startDate="2026-07-10 00:00:00 -0500" endDate="2026-07-10 08:22:00 -0500" ' +
      'value="HKCategoryValueSleepAnalysisAsleep"/>';
    const xml = revisedNightXml(true).replaceAll("2024-07-", "2026-07-").replace("</HealthData>", watch + "</HealthData>");
    await page.locator("#picker").setInputFiles({
      name: "private-health.xml", mimeType: "application/xml", buffer: Buffer.from(xml),
    });
    await page.click("#apple-confirm");
    await page.selectOption("#apple-second", "1");
    await page.click("#apple-show");
    await page.waitForSelector("#log-dialog");
    assert.ok(await page.isVisible("#log-primary"));
    assert.equal(await page.isChecked("#log-stages"), false);
    await page.check("#log-stages");
    assert.match(await preview.innerText(), /Estimations Apple Santé/);
    assert.match(await preview.innerText(), /Vérifiez les périodes, phases ou versions/);
    assert.doesNotMatch(await preview.innerText(), /Other watch|8:22:00/);
    assert.deepEqual(await values(9), ["7:30:00", "", "1:15:00", "2:00:00", "4:15:00"]);
    if (engine === "chromium") await checkPdf(t, page, ["Juillet 2026", "1 / 31", "7:30:00", "1:15:00 2:00:00 4:15:00"]);
    assert.equal(await page.evaluate(() => !!window.printed), false);
    await page.keyboard.press("Escape");
    await page.click("#clear");
    await page.click("#quick-start");
    const boxes = page.locator("#quick-rows input");
    await boxes.nth(0).fill("7");
    await boxes.nth(1).fill("03");
    await page.click("#quick-view");
    await page.waitForSelector("#log-dialog");
    assert.ok(await page.isHidden("#log-fields"));
    assert.match(await preview.innerText(), /Saisie manuelle/);
    assert.equal(await header.count(), 3);
    assert.match(await preview.innerText(), /7:03:00/);
    assert.equal(await page.evaluate(() => !!window.printed), false);
    assert.deepEqual(errors, []);
  });
}
