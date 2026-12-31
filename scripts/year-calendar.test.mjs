import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import playwright from "playwright";
import { ouraZip, stageMapExample } from "./year-fixtures.mjs";
import { OuraYear } from "../web/year/summary.mjs";
import { QuickNights } from "../web/year/quick.mjs";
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

test("each date counts once against a personal goal, with no offsetting or filling gaps", () => {
  const end = "2029-01-01";
  const dates = QuickNights.weeks(end).flat();
  const audit = SleepCalendar.goal(records.days, dates, 8 * 3600);
  assert.equal(audit.measured, 3);
  assert.equal(audit.met, 2);
  assert.equal(audit.below, 2400);
  assert.equal(audit.above, 3401);
  assert.deepEqual(audit.rows.map((d) => d.day), dates);
  assert.deepEqual(audit.rows.map((d) => d.delta), [...Array(11).fill(null), -2400, 1201, 2200]);
  const february = SleepCalendar.goal(records.days, QuickNights.weeks("2028-02-29").flat(), 25200);
  assert.equal(february.measured, 3);
  assert.equal(february.below, 1);
  assert.equal(february.met, 2);
  assert.equal(february.above, 5400);
  const march = SleepCalendar.goal(records.days, QuickNights.weeks("2028-03-04").flat(), 25200);
  assert.equal(march.rows.at(-1).delta, 0);
  assert.equal(march.rows.at(-2).value, null);
  assert.equal(march.rows.at(-3).delta, 0);
  assert.equal(SleepCalendar.goal(records.days, QuickNights.weeks("2028-12-29").flat(), 25200).measured, 0);
});

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " keeps the latest two recorded years in reach from direct annual links", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 568 }, hasTouch: true });
    page.setDefaultTimeout(7000);
    const zip = (days) => ouraZip({ "sleepmodel.csv": [
      "day;type;total_sleep_duration", ...days.map(day => day + ";long_sleep;25200"),
    ].join("\n") });
    const viewer = new URL("../streamlit/year/index.html", import.meta.url);
    for (const panel of ["totals", "calendar"]) {
      const fr = panel === "calendar";
      await page.goto(viewer.href + (fr ? "?lang=fr" : "?lang=en") + "#sleep-" + panel);
      await page.setInputFiles("#picker", zip(["2025-01-01", "2025-04-23", "2025-04-24", "2026-05-05", "2026-10-08", "2027-01-01"]));
      await page.waitForSelector("#" + panel + "[open]");
      const jump = page.locator("#" + panel + "-other-year");
      assert.match(await page.textContent("#other-year"), /2025 · 3/);
      assert.equal(await jump.textContent(), fr ? "Voir 2026 · 2 nuits" : "View 2026 · 2 nights");
      const box = await jump.boundingBox();
      assert.ok(box && box.height >= 44 && box.y >= 0 && box.y + box.height <= 568);
      if (fr) await jump.tap();
      else await jump.press("Enter");
      for (const id of ["year", "calendar-year", "totals-year"]) assert.equal(await page.inputValue("#" + id), "2026");
      assert.equal(await jump.textContent(), fr ? "Voir 2027 · 1 nuit" : "View 2027 · 1 night");
      assert.match(await page.textContent("#totals-label"), /2026.*14\sh/);
      if (panel === "calendar") assert.match(await page.textContent("#calendar-duration"), /2026/);
      await jump.click();
      assert.equal(await page.inputValue("#year"), "2027");
      await page.click("#clear");
      for (const panel of ["totals", "calendar"]) {
        const empty = page.locator("#" + panel + "-other-year");
        assert.ok(await empty.evaluate(b => b.hidden && !b.textContent && !b.onclick));
      }
      await page.setInputFiles("#picker", zip(["2025-09-28"]));
      await page.waitForSelector("#results");
      assert.ok(await jump.evaluate(b => b.hidden && !b.textContent && !b.onclick));
    }
  });

  test(engine + " opens a recorded night in the calendar and returns to the same date", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 360, height: 640 }, hasTouch: true });
    page.setDefaultTimeout(7200);
    const viewer = new URL("../streamlit/year/index.html", import.meta.url);
    for (const lang of ["en", "fr"]) {
      await page.goto(viewer.href + "?lang=" + lang + "#sleep-calendar");
      await page.setInputFiles("#picker", ouraZip({ "sleepmodel.csv": stageMapExample("2027-01-04").toString() }));
      await page.waitForSelector("#calendar[open]");
      await page.selectOption("#calendar-year", "2026");
      await page.locator("#calendar-grid button").last().press("Enter");
      const days = page.locator("#calendar-days li");
      assert.equal(await days.count(), 31);
      // Dec 22 through Dec 31, except a gap on Dec 25 and totals only on Dec 29.
      assert.equal(await days.locator("button").count(), 8);
      for (const d of [21, 25, 29]) assert.equal(await days.nth(d - 1).locator("button").count(), 0);
      const pick = days.nth(26).locator("button");
      assert.equal(await pick.getAttribute("aria-haspopup"), "dialog");
      if (lang === "fr") await pick.tap();
      else await pick.press("Enter");
      await page.waitForSelector("#trace-dialog[open]");
      assert.equal(await page.inputValue("#date"), "2026-12-27");
      assert.match(await page.textContent("#trace-heading"), /27.*2026/);
      await page.keyboard.press("Escape");
      await page.waitForSelector("#trace-dialog", { state: "hidden" });
      assert.ok(await pick.evaluate(button => document.activeElement === button));
      await days.last().locator("button").press("Enter");
      await page.click("#trace-map");
      await page.waitForSelector("#map-dialog[open]");
      assert.equal(await page.inputValue("#map-end"), "2026-12-31");
      await page.keyboard.press("Escape");
      await page.waitForSelector("#map-dialog", { state: "hidden" });
      await page.click("#calendar-back");
      assert.ok(await page.locator("#calendar-grid button").last().evaluate(el => el === document.activeElement));
      await page.click("#clear");
      assert.equal(await days.count(), 0);
    }
  });

  test(engine + " lets one manual night answer a goal without saving the goal or counting blank dates", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, timezoneId: "America/Toronto", viewport: { width: 320, height: 640 } });
    page.setDefaultTimeout(6500);
    await page.clock.setFixedTime(new Date("2027-01-05T17:00:00Z"));
    await page.goto(new URL("../streamlit/year/index.html?lang=fr#enter-nights", import.meta.url).href);
    const fields = page.locator("#quick-rows input");
    await fields.nth(0).fill("6");
    await fields.nth(1).fill("45");
    await page.click("#quick-view");
    await page.locator("#quick-goal").press("Enter");
    await page.waitForSelector("#goal-one");
    assert.equal(await page.inputValue("#goal-end"), "2027-01-05");
    const copy = async () => {
      await page.click("#export");
      const waiting = page.waitForEvent("download");
      await page.click("#save-report");
      const download = await waiting;
      const html = await readFile(await download.path());
      await download.delete();
      return html;
    };
    const before = await copy();
    await page.selectOption("#calendar-hours", "8");
    assert.match(await page.textContent("#goal-count"), /1\s*h 15\s*min de moins/);
    assert.match(await page.textContent("#goal-value"), /6\s*h 45\s*min/);
    assert.ok(await page.isHidden("#goal-table"));
    assert.equal(await page.locator("#goal-days tr").count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.selectOption("#calendar-hours", "6");
    assert.match(await page.textContent("#goal-count"), /45\s*min de plus/);
    await page.selectOption("#calendar-minutes", "45");
    assert.match(await page.textContent("#goal-count"), /Objectif atteint/);
    await page.selectOption("#calendar-hours", "24");
    assert.equal(await page.inputValue("#calendar-minutes"), "0");
    await page.selectOption("#calendar-hours", "6");
    assert.equal(await page.inputValue("#calendar-minutes"), "45");
    assert.match(await page.textContent("#goal-count"), /Objectif atteint/);
    assert.ok((await copy()).equals(before));
    await page.click("#clear");
    await page.click("#discard-confirm");
    await page.waitForSelector("#results", { state: "hidden" });
    assert.equal(await page.locator("#goal-one").evaluate((el) => el.style.cssText), "");
    for (const id of ["night", "value", "target", "count", "range", "below", "above", "days"])
      assert.equal(await page.textContent("#goal-" + id), "");
    for (const prop of ["value", "min", "max"])
      assert.equal(await page.locator("#goal-end").evaluate((el, key) => el[key], prop), "");
  });

  test(engine + " keeps the last seven dates separate from the fortnight when checking a sleep goal", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, timezoneId: "America/Toronto", viewport: { width: 320, height: 568 } });
    page.setDefaultTimeout(7000);
    await page.clock.setFixedTime(new Date("2027-01-03T14:00:00Z"));
    await page.goto(new URL("../streamlit/year/index.html?lang=fr#enter-nights", import.meta.url).href);
    const fields = page.locator("#quick-rows input");
    const enter = async (index, h, m) => {
      await fields.nth(index * 2).fill(h);
      await fields.nth(index * 2 + 1).fill(m);
    };
    const summary = page.locator("#quick-summary");
    const caption = async () => (await summary.innerText()).replace(/\s+/g, " ");
    // Leave Dec 31 blank. A longer night on Dec 27 counts only for the fortnight.
    await enter(0, "8", "05");
    assert.equal(await summary.count(), 1);
    assert.ok(await summary.isHidden());
    await enter(1, "7", "20");
    await enter(2, "6", "15");
    await enter(4, "7", "45");
    await enter(5, "7", "30");
    await enter(6, "7", "00");
    const full = await caption();
    assert.match(full, /28 déc.*2026.*3 janv.*2027.*6 \/ 7 nuits.*43 h 55 min.*Par nuit mesurée.*7 h 19 min 10 s/);
    await fields.nth(1).fill("60");
    assert.ok(await summary.isHidden());
    await fields.nth(1).fill("05");
    assert.equal(await caption(), full);
    await page.fill("#quick-end", "2027-01-02");
    assert.ok(await summary.isHidden());
    await page.click("#quick-reset");
    assert.equal(await caption(), full);
    await page.click("#quick-earlier");
    await enter(0, "8", "10");
    assert.ok(await summary.isHidden());
    await enter(1, "7", "50");
    assert.match(await caption(), /21.*27.*2026.*2 \/ 7 nuits.*16 h.*Par nuit mesurée.*8 h/);
    await enter(1, "", "");
    await page.click("#quick-later");
    assert.equal(await caption(), full);
    assert.ok(await page.locator("#quick-scroll").evaluate(el => el.scrollWidth <= el.clientWidth));
    await page.click("#quick-view");
    await page.locator("#quick-goal").press("Enter");
    await page.waitForSelector("#goal-days tr");
    await page.selectOption("#calendar-minutes", "30");
    const week = async () => (await page.textContent("#goal-week")).replace(/\s+/g, " ");
    assert.equal(await summary.textContent(), "");
    assert.equal(await page.textContent("#goal-count"), "4 sur 7 nuits");
    assert.ok(await page.isVisible("#goal-week"));
    assert.match(await week(), /28 déc.*2026.*3 janv.*2027.*3 sur 6 nuits.*43 h 55 min.*7 h 19 min 10 s par nuit mesurée/);
    await page.click("#language");
    assert.match(await week(), /3 of 6 nights.*43 h 55 min.*7 h 19 min 10 s per recorded night/);
    await page.selectOption("#calendar-hours", "8");
    assert.match(await week(), /0 of 6 nights/);
    await page.fill("#goal-end", "2027-01-02");
    assert.match(await week(), /27.*2026.*2.*2027.*44 h.*7 h 20 min per recorded night/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.fill("#goal-end", "2026-12-27");
    assert.equal(await week(), "");
    assert.ok(await page.isHidden("#goal-week"));
    await page.fill("#goal-end", "2027-01-03");
    assert.ok(await page.isVisible("#goal-week"));
    await page.fill("#goal-end", "");
    assert.equal(await week(), "");
    await page.click("#goal-latest");
    assert.match(await week(), /0 of 6 nights/);
    await page.click("#clear");
    await page.click("#discard-confirm");
    await page.waitForSelector("#results", { state: "hidden" });
    assert.equal(await week(), "");
  });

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
    await page.click("#calendar-two-weeks");
    assert.ok(await page.isHidden("#calendar-poster"));
    assert.equal(await page.inputValue("#goal-end"), "2029-01-01");
    const dates = page.locator("#goal-days tr");
    await select("hours", 8);
    assert.equal(await dates.count(), 14);
    assert.equal(await page.textContent("#goal-count"), "2 of 3 nights");
    assert.match(await page.textContent("#goal-week"), /24\s*h 16\s*min 41\s*s.*8\s*h 5\s*min 34\s*s/);
    assert.match(await page.innerText("#goal-below"), /40\s*min/);
    assert.match(await page.innerText("#goal-above"), /56\s*min 41\s*s/);
    assert.match(await page.innerText("#goal-missing"), /11/);
    assert.equal(await dates.first().locator("time").getAttribute("datetime"), "2029-01-01");
    assert.match(await dates.first().innerText(), /\+0:36:40/);
    assert.match(await dates.nth(2).innerText(), /−0:40:00/);
    assert.match(await dates.nth(3).innerText(), /No reading/);
    await page.fill("#goal-end", "2028-02-29");
    await select("hours", 7);
    assert.equal(await page.textContent("#goal-count"), "2 of 3 nights");
    assert.match(await page.innerText("#goal-below"), /1\s*s/);
    await page.click("#language");
    assert.equal(await page.inputValue("#goal-end"), "2028-02-29");
    assert.equal(await page.textContent("#goal-count"), "2 sur 3 nuits");
    assert.match(await dates.nth(2).innerText(), /−0:00:01/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.fill("#goal-end", "2028-10-29");
    assert.match(await page.textContent("#goal-count"), /Aucune mesure/);
    assert.equal(await page.textContent("#goal-below"), "");
    await page.fill("#goal-end", "");
    assert.ok(await page.isVisible("#goal-error"));
    assert.equal(await dates.count(), 0);
    await page.click("#goal-latest");
    assert.equal(await page.inputValue("#goal-end"), "2029-01-01");
    await page.click("#language");
    await page.click("#calendar-annual");
    assert.ok(await page.isVisible("#calendar-poster"));
    assert.equal(await page.inputValue("#year"), "2029");
    assert.equal(await label("count"), "1 of 1 night");
    await page.evaluate(() => {
      const draw = CanvasRenderingContext2D.prototype.strokeRect;
      window.squares = 0;
      CanvasRenderingContext2D.prototype.strokeRect = function (...args) {
        if (this.canvas.id === "print") window.squares++;
        return draw.apply(this, args);
      };
    });
    await page.locator("#calendar-poster").press("Enter");
    await page.waitForSelector("#poster-dialog[open]");
    // One empty square for the legend. No gaps after the only night of 2029.
    assert.equal(await page.evaluate(() => window.squares), 1);
    await page.keyboard.press("Escape");
    await page.waitForSelector("#poster-dialog", { state: "hidden" });
    await page.evaluate(() => { window.squares = 0; });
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
    // Readings span the full leap year. All 356 gaps inside that span remain visible.
    assert.equal(await page.evaluate(() => window.squares), 1 + 356);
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
    await select("hours", 7);
    assert.equal(await page.inputValue("#calendar-minutes"), "30");
    await select("minutes", 0);
    await select("hours", 9);
    await page.focus("#calendar-hours");
    await page.keyboard.type("08");
    assert.equal(await page.inputValue("#calendar-hours"), "8");
    assert.equal(await page.inputValue("#calendar-minutes"), "0");
    await select("hours", 0);
    assert.equal(await label("key"), "Au moins 1 min");
    assert.match(await label("longest"), /5 nuits/);
    await select("hours", 8);
    assert.equal(await page.inputValue("#calendar-minutes"), "0");
    await select("hours", 0);
    await select("minutes", 15);
    await select("hours", 7);
    assert.equal(await page.inputValue("#calendar-minutes"), "15");
    await select("minutes", 0);
    await select("hours", 0);
    await page.selectOption("#year", "2029");
    assert.equal(await page.inputValue("#calendar-year"), "2029");
    assert.equal(await label("count"), "1 sur 1 nuit");
    await page.click("#clear");
    assert.equal(await page.inputValue("#goal-end"), "");
    assert.equal(await dates.count(), 0);
    assert.equal(await months.count(), 0);
    assert.equal(await rows.count(), 0);
    assert.equal(await label("longest"), "");
    assert.equal(await page.inputValue("#calendar-hours"), "7");
    assert.equal(await page.inputValue("#calendar-minutes"), "0");
    assert.equal(await page.locator("#calendar[open]").count(), 0);
    assert.deepEqual(errors, []);
  });
}
