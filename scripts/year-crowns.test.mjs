import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import playwright from "playwright";
import { ouraZip } from "./year-fixtures.mjs";
import { DaySheet } from "../web/year/day-sheet.mjs";
import { OuraYear } from "../web/year/summary.mjs";
import { CrownCounts } from "../web/year/crowns.mjs";
import { OuraArchive } from "../web/year/archive.mjs";
import { OuraRecords } from "../web/year/records.mjs";

const viewer = new URL("../streamlit/year/index.html", import.meta.url);
const names = ["dailysleep.csv", "dailyreadiness.csv", "dailyactivity.csv"];
const files = {
  [names[0]]: "\uFEFFday;score;notes\n2026-01-01;84;private\n2026-05-10;85;\n2026-12-29;80;\n2026-12-30;90;\n2026-12-31;100;\n2027-01-01;100;",
  [names[1]]: "score\tday\r\n82\t2026-01-01\r\n85\t2026-12-29\r\n85\t2026-12-30\r\n85\t2026-12-31\r\n86\t2026-12-31\r\n85\t2026-12-31",
  [names[2]]: "day,score,steps\n2026-01-01,81,11111\n2026-12-28,85,12345\n2026-12-29,95,\n2026-12-30,86,20000\n2026-12-30,86,20000\n2026-12-31,85,1",
};
const csv = [
  "day,sleep_score,readiness_score,activity_score,crowns_observed,triple_crown",
  "2026-01-01,84,82,81,0,0",
  "2026-05-10,85,,,1,",
  "2026-12-28,,,85,1,",
  "2026-12-29,80,85,95,2,0",
  "2026-12-30,90,85,86,3,1",
  "2026-12-31,100,,85,2,",
].join("\n") + "\n";
async function read(source) {
  const data = await DaySheet.read(Object.entries(source).map(([name, value]) => new File([value], name)), OuraArchive, OuraRecords);
  return CrownCounts.summarize(data.series);
}

test("daily crowns keep Oura dates and distinguish partial scores, no crowns and no scores", async () => {
  const report = await read(files);
  assert.equal(report.issues[1].conflicts, 1);
  const year = CrownCounts.annual(report, "2026");
  assert.equal(CrownCounts.csv(year), csv);
  assert.deepEqual([year.crowns, year.count, year.full, year.triples], [9, 6, 3, 1]);
  assert.deepEqual(year.sources, [{ crowns: 3, count: 5 }, { crowns: 2, count: 3 }, { crowns: 4, count: 5 }]);
  assert.equal(year.months[0].triples, 0);
  assert.equal(year.months[1].triples, null);
  assert.equal(year.months[11].crowns, 8);
  const january = CrownCounts.annual(report, "2027");
  assert.deepEqual([january.crowns, january.full, january.triples], [1, 0, null]);
  assert.equal(CrownCounts.annual(report, "2025"), null);
});

test("highest daily scores keep every tie, even without a crown or a score in another file", async () => {
  const report = await read(files);
  const show = rows => CrownCounts.highs(rows).map(({ count, best }) => [count, best.map(row => row.day)]);
  assert.deepEqual(show([...report.byYear.values()].flat()), [
    [6, ["2027-01-01", "2026-12-31"]], [3, ["2026-12-30", "2026-12-29"]], [5, ["2026-12-29"]],
  ]);
  assert.deepEqual(show(report.byYear.get("2027")), [[1, ["2027-01-01"]], [0, []], [0, []]]);
  const partial = await read({ [names[1]]: "day,score\n2026-01-02,58\n2026-01-03,0\n2026-01-04,58\n2026-01-05,41" });
  assert.deepEqual(show(partial.byYear.get("2026")), [[0, []], [3, ["2026-01-04", "2026-01-02"]], [0, []]]);
  assert.equal(CrownCounts.csv(CrownCounts.annual(report, "2026")), csv);
});

test("a score month uses Oura dates, counts empty dates and starts weeks on Monday", async () => {
  const report = await read({ [names[2]]: [
    "day,score", "2024-02-01,85", "2024-02-01,85", "2024-02-28,84", "2024-02-28,90",
    "2024-02-29,100", "2024-03-01,90", "2024-12-31,85", "2025-01-01,81",
  ].join("\n") });
  const year = CrownCounts.annual(report, "2024");
  const { days, offset } = CrownCounts.calendar(year, 2);
  assert.equal(offset, 3);
  assert.equal(days.length, 29);
  assert.deepEqual(days[0], { day: "2024-02-01", scores: [null, null, 85] });
  assert.deepEqual(days[1], { day: "2024-02-02", scores: [null, null, null] });
  assert.deepEqual(days[27], { day: "2024-02-28", scores: [null, null, null] });
  assert.deepEqual(days[28], { day: "2024-02-29", scores: [null, null, 100] });
  assert.equal(CrownCounts.calendar(year, 1).offset, 0);
  assert.equal(CrownCounts.calendar(year, 9).offset, 6);
  assert.equal(CrownCounts.calendar(year, 12).days.at(-1).day, "2024-12-31");
  const next = CrownCounts.annual(report, "2025");
  assert.deepEqual(CrownCounts.calendar(next, 1).days[0].scores, [null, null, 81]);
  assert.equal(CrownCounts.calendar(next, 2).days.length, 28);
});

test("one daily score file is enough, steps or out-of-range scores alone are not", async () => {
  const poor = "day,score,steps\n2024-02-29,0,8500\n2024-02-30,99,\n2024-05-01,101,\n2024-01-02,84.9,";
  await assert.rejects(read({ [names[2]]: poor }), { code: "NO_SCORES" });
  await assert.rejects(read({ [names[2]]: "day,steps\n2026-01-01,8500" }), { code: "NO_SCORES" });
  const good = await read({ [names[2]]: poor + "\n2024-02-29,85,0" });
  assert.deepEqual(good.issues, [null, null, { conflicts: 0, skipped: 3, empty: false }]);
  const { count, crowns, triples } = CrownCounts.annual(good, "2024");
  assert.deepEqual([count, crowns, triples], [1, 1, null]);
});

const gaps = {
  [names[0]]: "day,score\n2026-03-01,85",
  [names[1]]: "day,score\n2026-03-01,0",
  [names[2]]: [
    "day,score,non_wear_time",
    "2026-03-01,90,86400", "2026-03-01,90,86400", // identical copies
    "2026-03-02,91,86399", "2026-03-03,0,86400", // worn, then no score
    "2026-03-04,89,86400", "2026-03-04,90,0", // conflicting score
    "2026-03-05,85,0", "2026-03-05,,86401", // another row reports non-wear
  ].join("\n"),
};

test("activity scores on non-wear dates stay visible and flagged even without a steps column", async () => {
  const report = await read(gaps);
  assert.equal(report.issues[1].empty, true);
  assert.deepEqual([...report.unwornScores].sort(), ["2026-03-01", "2026-03-05"]);
  const year = CrownCounts.annual(report, "2026");
  assert.equal(year.crowns, 4);
  assert.deepEqual(year.sources.map(x => x.count), [1, 0, 3]);
  assert.equal(CrownCounts.csv(year).split("\n")[1], "2026-03-01,85,,90,2,");
  const ordinary = await read(files);
  assert.equal(ordinary.unwornScores, undefined);
});

test("score medians compare the same dates only on request, independent of crowns", async () => {
  const year = CrownCounts.annual(await read(files), "2026");
  const group = (unit, common = false) => CrownCounts.periods(year, unit, common, OuraYear.median);
  const months = group("month");
  assert.equal(months.length, 12);
  assert.deepEqual(months[1], { from: "2026-02-01", to: "2026-02-28", dates: 28,
    common: 0, values: [null, null, null], counts: [0, 0, 0] });
  assert.deepEqual(months.at(-1), { from: "2026-12-01", to: "2026-12-31", dates: 31,
    common: 2, values: [90, 85, 85.5], counts: [3, 2, 4] });
  const paired = group("month", true);
  assert.deepEqual(paired.at(-1).values, [85, 85, 90.5]);
  assert.deepEqual(paired.at(-1).counts, [2, 2, 2]);
  // May has a sleep score alone. Keep the month empty in this view.
  assert.deepEqual(paired[4].values, [null, null, null]);
  assert.equal(months[4].values[0], 85);
  const weeks = group("week");
  assert.equal(weeks.length, 53);
  assert.deepEqual(weeks[0], { from: "2026-01-01", to: "2026-01-04", dates: 4,
    common: 1, values: [84, 82, 81], counts: [1, 1, 1] });
  assert.equal(weeks.at(-1).dates, 4);
  assert.equal(weeks.at(-1).from, "2026-12-28");
  assert.equal(weeks.at(-1).to, "2026-12-31");
  assert.equal(CrownCounts.periodCSV(weeks, false).split("\n").at(-2),
    "2026-12-28,2026-12-31,4,2,available,90,3,85,2,85.5,4");
  assert.equal(CrownCounts.periodCSV(paired, true).split("\n")[5],
    "2026-05-01,2026-05-31,31,0,all_three,,0,,0,,0");
  assert.equal(CrownCounts.csv(year), csv);
});

test("a leap year starting on Sunday has two single-day weeks and an intact February", async () => {
  const scores = await read({ [names[0]]: "day,score\n2012-02-29,81\n2012-03-01,94" });
  const year = CrownCounts.annual(scores, "2012");
  const weeks = CrownCounts.periods(year, "week", false, OuraYear.median);
  assert.equal(weeks.length, 54);
  assert.equal(weeks[0].dates, 1);
  assert.equal(weeks.at(-1).dates, 1);
  assert.equal(weeks.reduce((sum, week) => sum + week.dates, 0), 366);
  assert.deepEqual(weeks.find(p => p.from === "2012-02-27").values, [87.5, null, null]);
  const months = CrownCounts.periods(year, "month", false, OuraYear.median);
  assert.equal(months[1].dates, 29);
  assert.deepEqual(months[1].values, [81, null, null]);
  assert.equal(months[2].values[0], 94);
});

test("the full history joins December and January before taking any weekly median", async () => {
  const full = await read(files);
  const rows = [...full.byYear.values()].flat();
  const group = (unit, common) => CrownCounts.periods({ rows }, unit, common, OuraYear.median);
  const weeks = group("week", false);
  assert.equal(weeks[0].from, "2025-12-29");
  assert.equal(weeks.length, 53);
  assert.deepEqual(weeks.at(-1), { from: "2026-12-28", to: "2027-01-03", dates: 7,
    common: 2, values: [95, 85, 85.5], counts: [4, 2, 4] });
  assert.ok(weeks.every(w => w.dates === 7));
  const matched = group("week", true);
  assert.deepEqual(matched.at(-1).values, [85, 85, 90.5]);
  assert.equal(matched.length, weeks.length);
  const months = group("month", false);
  assert.equal(months.length, 13);
  assert.equal(months[12].to, "2027-01-31");
  assert.equal(months[12].values[0], 100);
  assert.equal(months[11].values[0], 90);
});

test("years with no scores stay between observed dates without filling in missing scores", async () => {
  const { byYear } = await read({ [names[2]]: "day,score\n2023-12-24,77\n2025-01-04,93" });
  const rows = [...byYear.values()].flat();
  const all = CrownCounts.periods({ rows }, "month", false, OuraYear.median);
  assert.equal(all.length, 14);
  assert.deepEqual(all[2], { from: "2024-02-01", to: "2024-02-29", dates: 29, common: 0,
    values: [null, null, null], counts: [0, 0, 0] });
  const week = CrownCounts.periods({ rows }, "week", false, OuraYear.median);
  assert.equal(week[0].from, "2023-12-18");
  assert.equal(week.at(-1).to, "2025-01-05");
  assert.equal(week.reduce((sum, w) => sum + w.counts[2], 0), 2);
  assert.equal(week.filter(w => w.common).length, 0);
});

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " checks triple crown dates offline and keeps individual scores out of a shared card", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, timezoneId: "Pacific/Kiritimati", viewport: { width: 320, height: 620 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
    await page.addInitScript(() => {
      const draw = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
        if (this.canvas.id === "print") window.printed.push(String(text));
        return draw.call(this, text, ...args);
      };
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { window.link = text; } } });
    });
    const download = async (selector, name) => {
      const pending = page.waitForEvent("download");
      await page.locator(selector).press("Enter");
      const file = await pending;
      assert.equal(file.suggestedFilename(), name);
      const data = await readFile(await file.path());
      await file.delete();
      return data;
    };
    const open = async data => {
      const pending = page.waitForEvent("filechooser");
      await page.locator("#crowns-choose").press("Enter");
      await (await pending).setFiles(data);
      await page.waitForSelector("#crowns-data");
    };
    const card = async (counts = ["3 / 5", "2 / 3", "4 / 5"]) => {
      await page.evaluate(() => { window.printed = []; });
      await page.locator("#crowns-poster").press("Enter");
      const drawn = await page.evaluate(() => window.printed);
      const preview = await page.innerText("#poster-warning");
      for (const [i, name] of ["Sommeil", "Préparation", "Activité"].entries()) {
        assert.ok(drawn.includes(name), name);
        assert.equal(drawn[drawn.indexOf(name) + 1], counts[i]);
        assert.ok(preview.includes(name + " · " + counts[i]));
      }
      assert.doesNotMatch(drawn.join("|") + preview, /2026-\d\d|private/);
      await page.locator("#poster-copy").press("Enter");
      await page.waitForFunction(() => window.link);
      assert.equal(await page.evaluate(() => window.link), "https://maximemichaud.github.io/oura-dashboard/#crowns");
      const png = await download("#save-poster", "oura-crowns-2026.png");
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1600, 2000]);
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.querySelector("#poster-warning").textContent);
      return png;
    };
    await page.goto(viewer.href + "?lang=fr#crowns");
    await page.waitForSelector("#crowns-choose");
    await page.setInputFiles("#crowns-picker", ouraZip({ "sleepmodel.csv": "private" }));
    await page.waitForSelector("#crowns-error");
    assert.match(await page.innerText("#crowns-error"), /ZIP.*dailysleep\.csv.*dailyreadiness\.csv.*dailyactivity\.csv/);
    assert.doesNotMatch(await page.innerText("#crowns-error"), /private/);
    await open(ouraZip({ ...files, "sleepmodel.csv": "unused" }));
    assert.equal(await page.inputValue("#crowns-year"), "2027");
    assert.match(await page.innerText("#crowns-triple"), /Impossible/);
    await page.selectOption("#crowns-year", "2026");
    const dialog = page.locator("#crowns-dialog");
    assert.equal(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth), true);
    assert.match(await page.innerText("#crowns-summary"), /9 couronnes/);
    assert.match(await page.innerText("#crowns-triple"), /1 \/ 3/);
    assert.match(await page.innerText("#crowns-warnings"), /Préparation.*conflit.*1/);
    const highs = page.locator("#crowns-peaks > div");
    await page.locator("#crowns-highs summary").press("Enter");
    await highs.first().waitFor();
    assert.match(await page.innerText("#crowns-span"), /2026/);
    assert.deepEqual(await highs.locator("strong").allTextContents(), ["Sommeil · 100", "Préparation · 85", "Activité · 95"]);
    assert.match(await highs.first().innerText(), /31 déc.*2026/);
    assert.match(await highs.nth(1).innerText(), /Sommeil 90 · Activité 86/);
    await highs.nth(1).locator("select").selectOption("2026-12-29");
    assert.match(await highs.nth(1).innerText(), /Sommeil 80 · Activité 95/);
    await page.locator("#crowns-highs-all").check();
    assert.match(await page.innerText("#crowns-span"), /2026.*2027/);
    assert.deepEqual(await highs.first().locator("option").evaluateAll(opts => opts.map(o => o.value)),
      ["2027-01-01", "2026-12-31"]);
    assert.match(await highs.first().innerText(), /Préparation – · Activité –/);
    await highs.first().locator("select").selectOption("2026-12-31");
    assert.match(await highs.first().innerText(), /Préparation – · Activité 85/);
    assert.equal(await page.inputValue("#crowns-year"), "2026");
    await page.selectOption("#crowns-year", "2027");
    assert.equal(await page.isChecked("#crowns-highs-all"), false);
    assert.equal(await highs.count(), 1);
    await page.selectOption("#crowns-year", "2026");
    await page.locator("#crowns-highs summary").press("Enter");
    await page.click("#crowns-details summary");
    assert.match(await page.innerText("#crowns-dates"), /30 déc.*90 · 85 · 86/s);
    assert.equal(await page.locator("#crowns-dates li").count(), 1);
    assert.equal((await download("#crowns-csv", "oura-crowns-2026.csv")).toString(), csv);
    await page.locator("#crowns-periods summary").press("Enter");
    const lines = page.locator("#crowns-scores tbody tr");
    assert.equal(await lines.count(), 12);
    assert.deepEqual(await lines.first().locator("td b").allTextContents(), ["90", "85", "85,5"]);
    assert.deepEqual(await lines.first().locator("td small").allTextContents(), ["3/31", "2/31", "4/31"]);
    assert.equal(await lines.first().locator("th small").innerText(), "2 en commun");
    await page.locator("#crowns-common").press("Space");
    assert.deepEqual(await lines.first().locator("td b").allTextContents(), ["85", "85", "90,5"]);
    assert.deepEqual(await lines.first().locator("td small").allTextContents(), ["2/31", "2/31", "2/31"]);
    await page.selectOption("#crowns-unit", "week");
    assert.equal(await lines.count(), 53);
    assert.match(await lines.first().innerText(), /28 déc.*31 déc/s);
    const grouped = await download("#crowns-save-periods", "oura-scores-week-2026-all_three.csv");
    assert.equal(grouped.toString().split("\n").at(-2), "2026-12-28,2026-12-31,4,2,all_three,85,2,85,2,90.5,2");
    await page.selectOption("#crowns-year", "2027");
    assert.match(await page.innerText("#crowns-count"), /0.*3/);
    assert.equal(await page.isDisabled("#crowns-save-periods"), true);
    await page.locator("#crowns-common").press("Space");
    assert.equal(await page.isDisabled("#crowns-save-periods"), false);
    assert.deepEqual(await lines.first().locator("td b").allTextContents(), ["100", "–", "–"]);
    assert.equal(await lines.count(), 1);
    await page.check("#crowns-history");
    assert.equal(await lines.count(), 53);
    assert.deepEqual(await lines.first().locator("td b").allTextContents(), ["95", "85", "85,5"]);
    assert.deepEqual(await lines.first().locator("td small").allTextContents(), ["4/7", "2/7", "4/7"]);
    assert.match(await lines.first().innerText(), /2026.*2027/s);
    await page.check("#crowns-comma");
    const localized = await download("#crowns-save-periods", "oura-scores-week-all.csv");
    assert.equal(localized.toString().split("\n").at(-2), "2026-12-28;2027-01-03;7;2;available;95;4;85;2;85,5;4");
    await page.uncheck("#crowns-comma");
    const combined = await download("#crowns-save-periods", "oura-scores-week-all.csv");
    assert.equal(combined.toString().split("\n").at(-2), "2026-12-28,2027-01-03,7,2,available,95,4,85,2,85.5,4");
    await page.check("#crowns-common");
    assert.equal(await page.isDisabled("#crowns-save-periods"), false);
    assert.deepEqual(await lines.first().locator("td b").allTextContents(), ["85", "85", "90,5"]);
    await page.selectOption("#crowns-unit", "month");
    assert.equal(await lines.count(), 13);
    assert.match(await lines.first().innerText(), /2027/);
    assert.deepEqual(await lines.first().locator("td b").allTextContents(), ["–", "–", "–"]);
    assert.equal(await page.inputValue("#crowns-year"), "2027");
    await page.selectOption("#crowns-year", "2026");
    assert.equal(await page.isChecked("#crowns-history"), false);
    assert.equal((await download("#crowns-csv", "oura-crowns-2026.csv")).toString(), csv);
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    await page.locator("#crowns-periods summary").press("Enter");
    const grid = page.locator("#crowns-grid");
    await page.locator("#crowns-calendar summary").press("Enter");
    assert.equal(await page.inputValue("#crowns-month"), "12");
    assert.equal(await page.inputValue("#crowns-score"), "sleepScore");
    assert.equal(await grid.locator("button").count(), 31);
    assert.match(await page.innerText("#crowns-stats"), /3 \/ 31.*90/);
    assert.equal(await grid.locator(".earned").count(), 2);
    const last = grid.locator("button").last();
    await page.setViewportSize({ width: 320, height: 480 });
    await page.locator("#crowns-score").press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.querySelector("time")?.dateTime), "2026-12-31");
    for (const key of ["Home", "ArrowDown", "ArrowDown", "ArrowDown", "End", "ArrowUp", "ArrowUp", "ArrowUp"]) {
      await page.keyboard.press(key);
      assert.ok(await page.evaluate(() => {
        const box = document.activeElement.getBoundingClientRect();
        const readout = document.getElementById("crowns-reading").getBoundingClientRect();
        const view = document.getElementById("crowns-dialog").getBoundingClientRect();
        return box.top >= view.top - 1 && box.bottom <= Math.min(readout.top, view.bottom) + 1;
      }), key);
    }
    await page.setViewportSize({ width: 320, height: 620 });
    await last.press("Home");
    assert.match(await page.innerText("#crowns-reading"), /1 déc\.?.*Sommeil.*–/s);
    await page.keyboard.press("End");
    assert.match(await page.innerText("#crowns-reading"), /31 déc\.?.*Sommeil.*100.*Préparation.*–.*Activité.*85/s);
    await page.selectOption("#crowns-score", "readiness");
    assert.match(await page.innerText("#crowns-stats"), /2 \/ 31.*85/);
    assert.equal(await last.locator("strong").innerText(), "–");
    await last.press("ArrowLeft");
    assert.match(await page.innerText("#crowns-reading"), /30 déc\.?.*90.*85.*86/s);
    await page.keyboard.press("ArrowUp");
    assert.match(await page.innerText("#crowns-reading"), /23 déc\.?.*–.*–.*–/s);
    await page.selectOption("#crowns-month", "2");
    assert.equal(await grid.locator("button").count(), 28);
    assert.match(await page.innerText("#crowns-stats"), /0 \/ 28/);
    await page.selectOption("#crowns-month", "1");
    await page.selectOption("#crowns-score", "activityScore");
    assert.match(await page.innerText("#crowns-stats"), /1 \/ 31.*81/);
    await grid.locator("button").first().click();
    assert.match(await page.innerText("#crowns-reading"), /1 janv\.?.*84.*82.*81/s);
    await page.selectOption("#crowns-year", "2027");
    assert.equal(await page.inputValue("#crowns-score"), "activityScore");
    assert.match(await page.innerText("#crowns-stats"), /0 \/ 31/);
    await page.selectOption("#crowns-year", "2026");
    assert.equal(await page.inputValue("#crowns-score"), "activityScore");
    assert.equal(await page.inputValue("#crowns-month"), "12");
    await page.locator("#crowns-periods summary").press("Enter");
    await page.check("#crowns-comma");
    const original = await card();
    await page.click("#crowns-clear");
    assert.doesNotMatch(await dialog.textContent(), /2026|2027|90 · 85|privat/);
    assert.equal(await lines.count(), 0);
    assert.equal(await page.isChecked("#crowns-common"), false);
    assert.equal(await page.isChecked("#crowns-comma"), false);
    assert.equal(await page.inputValue("#crowns-unit"), "month");
    assert.equal(await grid.locator("button").count(), 0);
    assert.equal(await page.innerText("#crowns-reading"), "");
    // Three 1/7 counts need not involve the same day. Another month has all three.
    await open(names.map((name, i) => ({
      name, mimeType: "text/csv",
      buffer: Buffer.from("day,score\n2026-06-0" + (i + 1) + "," + [91, 51, 71][i] + "\n2026-12-01,81"),
    })));
    await page.locator("#crowns-periods summary").press("Enter");
    assert.equal(await lines.first().locator("th small").count(), 0);
    assert.match(await lines.last().locator("th").getAttribute("aria-label"), /0 jour avec les trois scores/);
    await page.selectOption("#crowns-unit", "week");
    assert.deepEqual(await lines.last().locator("td small").allTextContents(), ["1/7", "1/7", "1/7"]);
    assert.equal(await lines.last().locator("th small").innerText(), "0 en commun");
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    await page.check("#crowns-common");
    assert.deepEqual(await lines.last().locator("td b").allTextContents(), ["–", "–", "–"]);
    assert.equal(await lines.last().locator("th small").count(), 0);
    await page.click("#crowns-clear");
    // Change every recorded date in December and an individual score, keeping the same totals.
    await open(Object.entries(files).map(([name, data]) => ({
      name, mimeType: "text/csv", buffer: Buffer.from(data.replaceAll("2026-12-", "2026-08-").replace(";90;", ";97;")),
    })));
    await page.selectOption("#crowns-year", "2026");
    assert.deepEqual(await card(), original);
    await page.click("#crowns-clear");
    await open(ouraZip(gaps));
    assert.match(await page.innerText("#crowns-warnings"), /Préparation · aucun score utilisable/);
    assert.match(await page.innerText("#crowns-warnings"), /Scores d’activité conservés.*24 h de non-port · 2 \(2026-03-01, 2026-03-05\)/);
    await card(["1 / 1", "–", "3 / 3"]);
    await page.click("#crowns-calendar summary");
    assert.match(await page.innerText("#crowns-reading"), /Activité 85.*24 h de non-port/s);
    await grid.locator("button").nth(1).click();
    assert.doesNotMatch(await page.innerText("#crowns-reading"), /non-port/);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#crowns-year").options.length);
    assert.equal(await highs.count(), 0);
    assert.equal(await page.textContent("#crowns-span"), "");
    assert.equal(await page.locator("#crowns-highs").evaluate(d => d.open), false);
    assert.equal(await page.textContent("#crowns-warnings"), "");
    await page.goto(viewer.href + "?lang=en#daily-csv");
    await page.setInputFiles("#days-picker", ouraZip(gaps));
    await page.waitForSelector("#days-data");
    assert.match(await page.innerText("#days-issues"), /Readiness.*no usable readings/);
    assert.match(await page.innerText("#days-issues"), /Activity scores kept.*24 hours of non-wear · 2/);
    await page.click("#days-crowns");
    await page.waitForSelector("#crowns-data");
    assert.match(await page.innerText("#crowns-warnings"), /Readiness · no usable scores/);
    assert.match(await page.innerText("#crowns-warnings"), /Activity scores kept.*24 hours of non-wear · 2/);
    await page.click("#crowns-return");
    await page.click("#days-clear");
    await page.setInputFiles("#days-picker", ouraZip(files));
    await page.click("#days-crowns");
    await page.selectOption("#crowns-year", "2026");
    assert.match(await page.innerText("#crowns-triple"), /1 of 3/);
    assert.doesNotMatch(await page.textContent("#crowns-warnings"), /non-wear|no usable scores/);
    assert.equal(await page.isVisible("#crowns-clear"), false);
    await page.click("#crowns-calendar summary");
    assert.equal(await grid.locator("button").count(), 31);
    assert.equal(await page.inputValue("#crowns-score"), "sleepScore");
    assert.match(await page.innerText("#crowns-reading"), /Dec 31, 2026/);
    await page.click("#crowns-return");
    assert.equal(await page.isVisible("#days-data"), true);
    assert.deepEqual(errors, []);
  });
}
