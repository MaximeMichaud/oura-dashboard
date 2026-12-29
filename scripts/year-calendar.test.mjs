import assert from "node:assert/strict";
import test from "node:test";
import playwright from "playwright";
import { OuraYear } from "../web/year/summary.mjs";
import { SleepCalendar } from "../web/year/calendar.mjs";

const nights = [
  ["2028-01-01", 25200], ["2028-01-02", 25300],
  ["2028-02-27", 25199], ["2028-02-28", 27000], ["2028-02-29", 28800],
  ["2028-03-01", 80], ["2028-03-02", 25200], ["2028-03-04", 25200],
  ["2028-12-30", 26400], ["2028-12-31", 30001], ["2029-01-01", 31000],
].map(([day, sleep]) => ({ day, sleep, deep: day.endsWith("01") ? 0 : null }));
const records = OuraYear.collection({ nights });
const year = OuraYear.describe(records, 2028, "deep");

test("calendar counts exact seconds in the main sleep even when a different measure is selected", () => {
  const calendar = SleepCalendar.count(year.days, 7 * 3600);
  assert.equal(calendar.total, 10);
  assert.equal(calendar.atLeast, 8);
  assert.equal(calendar.months[1].total, 3);
  assert.equal(calendar.months[1].atLeast, 2);
  assert.equal(calendar.months[1].days.length, 29);
  assert.equal(calendar.months[1].days[26].met, false); // 6:59:59 is not 7 hours.
  assert.equal(calendar.months[1].days[27].met, true);
  assert.equal(calendar.months[1].days[0].met, null);
  assert.equal(calendar.months[5].total, 0);
  assert.deepEqual(calendar.runs, [
    ["2028-01-01", "2028-01-02"],
    ["2028-02-28", "2028-02-29"],
    ["2028-12-30", "2028-12-31"],
  ]);
  assert.equal(calendar.longest, 2);
  assert.equal(calendar.first, "2028-01-01");
  assert.equal(calendar.last, "2028-12-31");
});

test("a missing night interrupts a run without increasing either count, including across months", () => {
  const low = SleepCalendar.count(year.days, 60);
  assert.equal(low.atLeast, low.total);
  assert.equal(low.longest, 5);
  assert.deepEqual(low.runs, [["2028-02-27", "2028-03-02"]]);
  const high = SleepCalendar.count(year.days, 86400);
  assert.equal(high.longest, 0);
  assert.deepEqual(high.runs, []);
  const one = SleepCalendar.count(OuraYear.describe(records, 2029, "sleep").days, 31000);
  assert.equal(one.total, 1);
  assert.equal(one.atLeast, 1);
  assert.equal(one.longest, 1);
  assert.deepEqual(one.runs, [["2029-01-01", "2029-01-01"]]);
});

test("a full leap year makes a single run even across clock changes", () => {
  const model = OuraYear.collection({ nights: year.days.map(({ day }) => ({ day, sleep: 26000 })) });
  const { longest, runs, months } = SleepCalendar.count(OuraYear.describe(model, 2028, "sleep").days, 25200);
  assert.equal(longest, 366);
  assert.deepEqual(runs, [["2028-01-01", "2028-12-31"]]);
  assert.equal(months.length, 12);
  assert.ok(months.every((m) => m.total === m.days.length && m.total === m.atLeast));
});

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " audits every month and saves only the visible calendar as a PNG", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, locale: "en-CA", viewport: { width: 360, height: 640 } });
    const errors = [];
    page.setDefaultTimeout(6000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => { if (!/^(?:data|file|blob):/.test(r.url())) errors.push(r.url()); });
    await page.goto(new URL("../streamlit/year/index.html#sleep-calendar", import.meta.url).href);
    assert.ok(await page.isVisible("#start-calendar"));
    const lines = nights.map((r) => [r.day, "long_sleep", r.sleep, r.deep].join(","));
    await page.setInputFiles("#picker", {
      name: "sleepmodel.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(["day,type,total_sleep_duration,deep_sleep_duration", ...lines].join("\n")),
    });
    await page.waitForSelector("#calendar[open]");
    const select = (name, value) => page.selectOption("#calendar-" + name, String(value));
    const label = (name) => page.textContent("#calendar-" + name);
    const months = page.locator("#calendar-grid button");
    await months.last().waitFor();
    assert.equal(await label("count"), "1 of 1 night");
    await select("year", 2028);
    assert.equal(await page.inputValue("#year"), "2028");
    assert.equal(await label("count"), "8 of 10 nights");
    assert.equal(await months.count(), 12);
    assert.equal(await page.locator("#calendar-grid .cal-met").count(), 8);
    assert.equal(await page.locator("#calendar-grid .cal-short").count(), 2);
    assert.equal(await page.locator("#calendar-grid .cal-missing").count(), 356);
    await page.click("#calendar-all");
    assert.equal(await page.locator("#calendar-runs li").count(), 3);
    await months.nth(1).focus();
    await page.keyboard.press("Enter");
    const rows = page.locator("#calendar-days li");
    assert.equal(await rows.count(), 29);
    assert.equal(await rows.last().locator("time").getAttribute("datetime"), "2028-02-29");
    assert.match(await rows.nth(26).innerText(), /6:59:59\s*Shorter/);
    await page.click("#calendar-back");
    assert.equal(await months.nth(1).evaluate((m) => document.activeElement === m), true);
    await page.click("#calendar-poster");
    assert.equal(await page.isVisible("#detailed"), false);
    assert.match(await page.textContent("#poster-warning"), /dates/);
    const before = await page.locator("#print").evaluate((canvas) => canvas.toDataURL().split(",")[1]);
    const [download] = await Promise.all([page.waitForEvent("download"), page.click("#save-poster")]);
    assert.equal(download.suggestedFilename(), "oura-sleep-calendar-2028.png");
    const bytes = [];
    for await (const chunk of await download.createReadStream()) bytes.push(chunk);
    assert.ok(Buffer.concat(bytes).equals(Buffer.from(before, "base64")));
    await page.click("#poster-dialog .close");
    await page.click("#poster");
    assert.equal(await page.isVisible("#detailed"), true);
    assert.equal(await page.isChecked("#detailed"), false);
    assert.notEqual(await page.locator("#print").evaluate((c) => c.toDataURL().split(",")[1]), before);
    await page.click("#poster-dialog .close");

    await select("minutes", 30);
    assert.equal(await label("count"), "3 of 10 nights");
    await page.click("#language");
    assert.equal(await label("key"), "Au moins 7 h 30");
    await select("hours", 24);
    assert.equal(await label("count"), "0 sur 10 nuits");
    assert.equal(await label("longest"), "");
    assert.ok(await page.isDisabled("#calendar-minutes"));
    await select("hours", 0);
    assert.equal(await label("key"), "Au moins 1 min");
    assert.match(await label("longest"), /5 nuits/);
    await page.selectOption("#year", "2029");
    assert.equal(await page.inputValue("#calendar-year"), "2029");
    assert.equal(await label("count"), "1 sur 1 nuit");
    await page.click("#clear");
    assert.equal(await months.count(), 0);
    assert.equal(await rows.count(), 0);
    assert.equal(await label("longest"), "");
    assert.equal(await page.inputValue("#calendar-hours"), "7");
    assert.equal(await page.inputValue("#calendar-minutes"), "0");
    assert.equal(await page.locator("#calendar[open]").count(), 0);
    assert.deepEqual(errors, []);
  });
}
