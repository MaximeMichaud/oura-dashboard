import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import playwright from "playwright";
import { OuraYear } from "../web/year/summary.mjs";

test("a missing stage can explain a shortfall, but cannot explain an excess", () => {
  const night = { deep: 3000, rem: 5000, sleep: 21600 };
  for (const rest of [{}, { light: null }, { core: 13600 }, { light: 13600 }])
    assert.equal(OuraYear.stageMismatch({ ...night, ...rest }), false);
  for (const rest of [{ light: 0 }, { core: 13601 }, { sleep: 7999 }])
    assert.equal(OuraYear.stageMismatch({ ...night, ...rest }), true);
});

test("stage percentages use the sum of sleep on the nights with that stage", () => {
  const nights = [
    { sleep: 21600, deep: 3600, rem: 3600, core: 14400 },
    { sleep: 28800, deep: 7200 },
    { sleep: 18000, deep: 0, rem: 5400 },
    { sleep: 32400, deep: null, rem: 8100 },
  ];
  const stage = key => OuraYear.stageSummary(nights, key);
  assert.deepEqual(stage("deep"), { count: 3, average: 3600, percent: 15.79 });
  assert.deepEqual(stage("rem"), { count: 3, average: 5700, percent: 23.75 });
  assert.deepEqual(stage("core"), { count: 1, average: 14400, percent: 66.67 });
  assert.deepEqual(stage("light"), { count: 0, average: null, percent: null });
  assert.deepEqual(OuraYear.stageSummary([{ sleep: 10000, light: 0 }, { sleep: 10000, light: 201 }], "light"),
    { count: 2, average: 101, percent: 1.01 });
});

test("HRV for a whole selection averages the original nightly values and rounds only at the end", () => {
  const mean = (...values) => OuraYear.meanHrv(values.map(hrv => ({ hrv })));
  assert.deepEqual(mean(null, undefined), { count: 0, average: null });
  assert.deepEqual(mean(41.07, 41.08, null), { count: 2, average: 41.08 });
  assert.deepEqual(mean(40.004, 40.005), { count: 2, average: 40 });
  assert.deepEqual(mean(0.01), { count: 1, average: 0.01 });
  assert.deepEqual(mean(12, 12, 50), { count: 3, average: 24.67 });
});

const rows = [
  ["2026-12-27", 19000, 9, 1100, 30],
  ["2026-12-29", 26001, 47, 1430, 0],
  ["2026-12-31", 26820, null, 10, 2000],
  ["2027-01-02", 27540, 35, 15, 3600],
  ["2027-01-03", 23400, 45, 1435, null],
  ["2027-01-15", 19800, 22, null, 100],
].map(([day, sleep, hrv, bed, deep]) => ({ day, sleep, hrv, bed, deep }));
const model = OuraYear.collection({ nights: [...rows].reverse() });
const series = (unit, key = "sleep", from = "2026-12-29", to = "2027-01-14") =>
  OuraYear.trend(model, key, from, to, unit);

test("a daily trend includes both endpoints and keeps missing nights, absent measurements and true zeros distinct", () => {
  const sleep = series("day"), deep = series("day", "deep"), hrv = series("day", "hrv");
  assert.equal(sleep.length, 17);
  assert.equal(deep[0].median, 0);
  assert.equal(deep[0].count, 1);
  assert.equal(deep[1].count, 0);
  assert.equal(deep[1].median, null);
  assert.equal(sleep[2].median, 26820);
  assert.equal(hrv[2].median, null);
  assert.equal(hrv[3].from, "2027-01-01");
  assert.equal(hrv.at(-1).to, "2027-01-14");
  assert.equal(hrv.at(-1).median, null);
  assert.deepEqual(series("day", "sleep", "2026-12-31", "2026-12-31"), [sleep[2]]);
});

test("weeks start on Monday, even when they cross New Year, and clipped weeks never include outside nights", () => {
  const values = series("week");
  assert.deepEqual(values.map(x => [x.from, x.to, x.count, x.median]), [
    ["2026-12-29", "2027-01-03", 4, 26410.5],
    ["2027-01-04", "2027-01-10", 0, null],
    ["2027-01-11", "2027-01-14", 0, null],
  ]);
  assert.equal(series("week", "hrv")[0].median, 45);
  assert.equal(series("week", "deep")[0].median, 2000);
  assert.equal(series("week", "hrv", "2026-12-27")[0].to, "2026-12-27");
  assert.equal(series("week", "hrv", "2026-12-27")[1].from, "2026-12-28");
});

test("the highest sample points to the first tied night inside the selected week, days and year", () => {
  const nights = [
    ["2027-01-03", 189], ["2027-01-02", 100.25], ["2027-01-01", 60], ["2026-12-31", 100.25],
    ["2026-12-30", 100], ["2026-12-29", 250],
  ].map(([day, value]) => ({ day, sleep: 23000, peakHrv: value, peak: { value, measured: 1, total: 3 } }));
  // TrendView adds the samples only to the map it uses for plotting.
  const data = { days: new Map(nights.map(row => [row.day, row])) };
  const result = (unit, filter) => OuraYear.trend(data, "peakHrv", "2026-12-30", "2027-01-02", unit, filter);
  const [week] = result("week");
  assert.equal(week.median, 100.125);
  assert.deepEqual(week.high, { day: "2026-12-31", value: 100.25, nights: 2 });
  assert.deepEqual(week.coverage, { measured: 4, slots: 12, incomplete: 4, assumed: 0 });
  assert.deepEqual(result("week", "mon_fri")[0].high, { day: "2026-12-31", value: 100.25, nights: 1 });
  assert.deepEqual(result("week", "sat_sun")[0].high, { day: "2027-01-02", value: 100.25, nights: 1 });
  assert.deepEqual(result("year").map(p => p.high.day), ["2026-12-31", "2027-01-02"]);
  assert.equal(result("month", "sat_sun")[0].high, undefined);
});

test("monthly medians use each measure's own dates, including February 29", () => {
  const stats = key => series("month", key).map(x => [x.count, x.median]);
  assert.deepEqual(stats("sleep"), [[2, 26410.5], [2, 25470]]);
  assert.deepEqual(stats("hrv"), [[1, 47], [2, 40]]);
  const leap = OuraYear.collection({ nights: [{ day: "2024-02-29", sleep: 23400 }] });
  const result = OuraYear.trend(leap, "sleep", "2024-02-28", "2024-03-01", "month");
  assert.deepEqual(result.map(x => [x.to, x.count]), [["2024-02-29", 1], ["2024-03-01", 0]]);
});

test("clock values straddling midnight stay close and ambiguous midpoints leave a gap", () => {
  const clocks = series("month", "bed");
  assert.deepEqual(clocks.map(x => [x.count, x.median]), [[2, 0], [2, 5]]);
  const split = OuraYear.collection({ nights: rows.slice(0, 2).map((row, i) => ({ ...row, wake: 330 + i * 720 })) });
  const [bucket] = OuraYear.trend(split, "wake", "2026-12-27", "2026-12-31", "week");
  assert.equal(bucket.count, 1);
  const [month] = OuraYear.trend(split, "wake", "2026-12-27", "2026-12-31", "month");
  assert.equal(month.median, null);
  assert.equal(month.count, 2);
  assert.equal(month.ambiguous, true);
});

test("invalid measures or dates do not fall back to another range", () => {
  for (const args of [["quarter"], ["day", "note"], ["week", "sleep", "2026-02-29"], ["day", "sleep", "2027-01-15"]])
    assert.deepEqual(series(...args), []);
});

test("clock trends only join points with an unambiguous order across the two clocks", () => {
  const axes = (bed, wake) => OuraYear.trendClocks(bed.map(median => ({ median })), wake.map(median => ({ median })));
  const tied = axes([1320, 540], [300, 1050]);
  assert.ok(tied.bed.separate && tied.wake.separate);
  assert.deepEqual(tied.wake.values, [300, 1050]);
  assert.deepEqual(tied.bed.values, [1320, 540]);
  const spans = axes([1300, 1320, 590], [340, 360, 1070]);
  assert.ok(spans.bed.separate && spans.wake.separate);
  assert.deepEqual(spans.wake.values, [340, 360, 1070]);
  const short = axes([1320, 590], [360, 1070]);
  assert.ok(!short.bed.separate && !short.wake.separate);
  assert.ok(short.wake.values[1] > short.wake.values[0]);
  assert.ok(axes([null, null], [300, 1020]).wake.separate);
  assert.ok(axes([0, 360, 720], [null, null, null]).bed.separate);
  assert.ok(!axes([0, 360, 719.5], [null, null, null]).bed.separate);
  const midnight = axes([1439.5, null, 0], [480, 450, 300]);
  assert.ok(!midnight.bed.separate && !midnight.wake.separate);
  assert.deepEqual(midnight.bed.values, [1439.5, null, 1440]);
  assert.ok(midnight.wake.values[0] > midnight.wake.values[2]);
  const shorter = axes([1320, 60], [480, 300]);
  assert.ok(!shorter.bed.separate && !shorter.wake.separate);
  assert.ok(shorter.bed.values[1] > shorter.bed.values[0]);
  assert.ok(shorter.wake.values[1] < shorter.wake.values[0]);
});

test("partial hours must have a consistent order with the observed opposite clock", () => {
  const axes = pairs => OuraYear.trendClocks(...[0, 1].map(i => pairs.map(row => ({ median: row[i] }))));
  for (const split of [
    [[1320, 300], [540, null], [1320, 300], [null, 1050]],
    [[null, 1050], [540, null], [null, 300], [1320, null]],
    [[1320, 300], [540, null], [1320, 300]],
  ]) {
    const { bed, wake } = axes(split);
    assert.ok(bed.separate && wake.separate);
    assert.deepEqual(bed.values, split.map(row => row[0]));
    assert.deepEqual(wake.values, split.map(row => row[1]));
  }
  // No overlap between the two schedules, even with absent hours or entire missing days.
  const regular = axes([[1400, 420], [20, null], [null, null], [null, 480]]);
  assert.ok(!regular.bed.separate && !regular.wake.separate);
  assert.deepEqual(regular.bed.values, [1400, 1460, null, null]);
});

test("weekly and monthly clocks check the actual nights even when the other median varies", () => {
  const nights = Array.from({ length: 14 }, (_, i) => ({
    day: "2026-12-" + String(7 + i).padStart(2, "0"),
    sleep: i < 7 ? 23400 : i < 11 ? 18000 : 3600,
    bed: i < 7 ? 1320 : 630, wake: i < 7 ? 300 : i < 11 ? 960 : 720,
  }));
  for (const unit of ["week", "month"]) {
    const rows = nights.map((row, i) => unit === "month" && i < 7 ? { ...row, day: row.day.replace("-12-", "-11-") } : row);
    const model = OuraYear.collection({ nights: rows });
    const trend = key => OuraYear.trend(model, key, rows[0].day, rows.at(-1).day, unit);
    const bed = trend("bed"), wake = trend("wake");
    assert.equal(wake[1].ambiguous, true);
    assert.equal(wake[1].median, null);
    const clocks = OuraYear.trendClocks(bed, wake, rows);
    assert.equal(clocks.bed.separate, true);
    assert.deepEqual(clocks.bed.values, [1320, 630]);
    assert.deepEqual(clocks.wake.values, [300, null]);
  }
});

test("weekday filters count report dates before looking for measurements, even across New Year", () => {
  const counts = (filter, key = "sleep", unit = "week") =>
    OuraYear.trend(model, key, "2026-12-29", "2027-01-14", unit, filter).map(p => [p.dates, p.count, p.median]);
  assert.deepEqual(counts("sat_sun"), [[2, 2, 25470], [2, 0, null], [0, 0, null]]);
  assert.deepEqual(counts("mon_fri"), [[4, 2, 26410.5], [5, 0, null], [4, 0, null]]);
  assert.deepEqual(counts("mon_fri", "deep"), [[4, 2, 1000], [5, 0, null], [4, 0, null]]);
  assert.deepEqual(counts("mon_fri", "hrv"), [[4, 1, 47], [5, 0, null], [4, 0, null]]);
  assert.deepEqual(counts("sat_sun", "sleep", "month"), [[0, 0, null], [4, 2, 25470]]);
  assert.deepEqual(counts("sat_sun", "sleep", "day").slice(3, 7), [[0, 0, null], [1, 1, 27540], [1, 1, 23400], [0, 0, null]]);
  assert.deepEqual(counts("unknown"), []);
});

test("shared nights respect the report date, including zero readings across a year boundary", () => {
  const history = OuraYear.collection({ nights: [
    { day: "2026-12-30", sleep: 19000, steps: 2, deep: 12 },
    { day: "2026-12-31", sleep: 21000, steps: 0, deep: 300 },
    { day: "2027-01-01", sleep: 23000, steps: 400 },
    { day: "2027-01-02", sleep: 25000, steps: 1123, deep: 0 },
    { day: "2027-01-03", sleep: 27000, deep: 450 },
    { day: "2027-01-04", sleep: 29000 },
  ] });
  const from = "2026-12-31", to = "2027-01-04";
  for (const [filter, common, single] of [
    ["all", ["2026-12-31", "2027-01-02"], 2],
    ["sat_sun", ["2027-01-02"], 1],
    ["mon_fri", ["2026-12-31"], 1],
  ]) {
    const subset = OuraYear.trendOverlap(history, "steps", "deep", from, to, filter);
    assert.deepEqual([...subset.days.keys()].sort(), common);
    assert.equal(subset.single, single);
    assert.deepEqual(subset, OuraYear.trendOverlap(history, "deep", "steps", from, to, filter));
    for (const key of ["steps", "deep"]) {
      const points = OuraYear.trend(subset, key, from, to, "day", filter);
      assert.deepEqual(points.filter(p => p.median != null).map(p => p.from), common);
      const zero = points.find(p => p.from === (key === "steps" ? from : "2027-01-02"));
      if (zero.dates) assert.equal(zero.median, 0);
    }
  }
  assert.equal(history.days.size, 6);
});

test("activity follows the night it is attached to, and a missing night still counts toward coverage", () => {
  const history = OuraYear.collection({ nights: [
    { day: "2024-02-29", sleep: 26000, steps: 0 },
    { day: "2024-03-01", sleep: 23000, steps: 1000 },
    { day: "2024-03-02", sleep: 23000, steps: 5000 },
  ] });
  const activity = filter => OuraYear.trend(history, "steps", "2024-02-29", "2024-03-03", "month", filter)
    .map(p => [p.dates, p.count, p.median]);
  assert.deepEqual(activity("mon_fri"), [[1, 1, 0], [1, 1, 1000]]);
  assert.deepEqual(activity("sat_sun"), [[0, 0, null], [2, 1, 5000]]);
});

const viewer = new URL("../streamlit/year/index.html", import.meta.url);
for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " keeps report dates aligned when switching between weekends and weekdays", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({
      offline: true, timezoneId: "Pacific/Honolulu", viewport: { width: 390, height: 844 },
    });
    page.setDefaultTimeout(8000);
    const body = rows.map(n => [n.day, "long_sleep", n.sleep, n.hrv].join(";"));
    const buffer = Buffer.from(["day;type;total_sleep_duration;average_hrv", ...body].join("\n"));
    const upload = () => page.setInputFiles("#picker", { name: "sleepmodel.csv", mimeType: "text/csv", buffer });
    await page.goto(viewer.href + "?lang=en#sleep-trends");
    await upload();
    const filter = page.locator("#trend-days"), slider = page.locator("#trend-position");
    const values = () => page.locator(".trend-reading strong").allTextContents();
    const label = () => page.innerText("#trend-label");
    const csv = async () => {
      const pending = page.waitForEvent("download");
      await page.locator("#trend-csv").press("Enter");
      const file = await pending;
      assert.ok(file.suggestedFilename().includes("-sat_sun-"));
      return (await readFile(await file.path(), "utf8")).trim().split("\r\n");
    };
    await filter.waitFor();
    assert.equal(await filter.inputValue(), "all");
    await page.fill("#trend-first", "2026-12-29");
    await page.fill("#trend-last", "2027-01-14");
    await filter.selectOption("sat_sun");
    await slider.press("Home");
    assert.equal(await label(), "Jan 2, 2027");
    assert.deepEqual(await values(), ["7:39:00", "35 ms"]);
    await slider.press("ArrowRight");
    assert.equal(await label(), "Jan 3, 2027");
    await slider.press("ArrowRight");
    assert.equal(await label(), "Jan 9, 2027");
    assert.deepEqual(await values(), ["No reading", "No reading"]);
    await page.locator("#trend-prev").press("Enter");
    assert.equal(await label(), "Jan 3, 2027");
    await slider.press("End");
    assert.equal(await label(), "Jan 10, 2027");
    assert.ok(await page.isDisabled("#trend-next"));
    assert.deepEqual((await csv()).slice(1).map(line => line.slice(0, 10)),
      ["2027-01-02", "2027-01-03", "2027-01-09", "2027-01-10"]);
    await page.selectOption("#trend-unit", "week");
    await slider.press("Home");
    assert.deepEqual(await values(), ["7:04:30 · 2/2", "40 ms · 2/2"]);
    await page.click("#language");
    assert.equal(await filter.inputValue(), "sat_sun");
    assert.match(await page.innerText("#trend-note"), /date du bilan/);
    assert.deepEqual(await csv(), [
      "from,to,median_sleep_seconds,sleep_count,median_hrv_ms,hrv_count,report_days,selected_dates",
      "2026-12-29,2027-01-03,25470,2,40,2,sat_sun,2",
      "2027-01-04,2027-01-10,,0,,0,sat_sun,2",
    ]);
    await filter.selectOption("mon_fri");
    assert.deepEqual(await values(), ["7:20:10,5 · 2/4", "47 ms · 1/4"]);
    await page.fill("#trend-last", "2027-01-01");
    await filter.selectOption("sat_sun");
    assert.match(await page.innerText("#trend-problem"), /Aucune date/);
    assert.ok(await page.isHidden("#trend-csv"));
    assert.equal(await page.locator("#trend-charts canvas").count(), 0);
    await page.click("#trend-all");
    assert.ok(await page.isVisible("#trend-csv"));
    assert.equal(await filter.inputValue(), "sat_sun");
    await page.setViewportSize({ width: 320, height: 640 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    assert.ok(await page.locator("#trends").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await page.click("#clear");
    await upload();
    await filter.waitFor();
    assert.equal(await filter.inputValue(), "all");
  });

  test(engine + " checks the nights inside weekly medians and excludes shifts outside the selected dates", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 360, height: 640 } });
    page.setDefaultTimeout(8000);
    await page.goto(viewer.href + "?lang=en#sleep-trends");
    const date = i => "2026-12-" + String(i + 7).padStart(2, "0");
    const rows = Array.from({ length: 21 }, (_, i) => {
      const [sleep, bed, wake] = i < 14
        ? [23400, date(i - 1) + "T22:00", "05:00"]
        : [i < 18 ? 18000 : 3600, date(i) + "T10:30", i < 18 ? "16:00" : "12:00"];
      return [date(i), "long_sleep", sleep, bed + ":00-05:00", date(i) + "T" + wake + ":00-05:00"].join(";");
    });
    const data = ["day;type;total_sleep_duration;bedtime_start;bedtime_end", ...rows].join("\n");
    await page.setInputFiles("#picker", { name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(data) });
    await page.waitForSelector("#trends[open] canvas");
    await page.selectOption("#trend-primary", "bed");
    await page.selectOption("#trend-second", "");
    await page.selectOption("#trend-unit", "week");
    const note = () => page.innerText("#trend-note");
    assert.match(await note(), /separate dots/);
    assert.equal(await page.innerText(".trend-reading strong"), "10:30 · 7/7");
    // The third week has only shifted weekdays inside this clip. Neither the
    // empty bucket nor the skipped shifts may reverse the weekend clock.
    await page.fill("#trend-last", date(18));
    await page.selectOption("#trend-days", "sat_sun");
    assert.doesNotMatch(await note(), /separate dots/);
    assert.equal(await page.innerText(".trend-reading strong"), "22:00 · 2/2");
    await page.selectOption("#trend-days", "all");
    await page.fill("#trend-last", date(13));
    assert.doesNotMatch(await note(), /separate dots/);
    await page.fill("#trend-last", date(20));
    assert.match(await note(), /separate dots/);
    await page.selectOption("#trend-second", "wake");
    await page.locator("#trend-position").press("End");
    assert.deepEqual(await page.locator(".trend-reading strong").allTextContents(), ["10:30 · 7/7", "Varies · 7/7"]);
  });

  test(engine + " keeps shift workers’ hours visible without implying a direction across midnight", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 640 } });
    page.setDefaultTimeout(8000);
    await page.goto(viewer.href + "?lang=en#sleep-trends");
    const data = [
      "day;type;total_sleep_duration;average_hrv;bedtime_start;bedtime_end",
      "2026-06-01;long_sleep;23400;41.3;2026-05-31T22:00:00-04:00;2026-06-01T05:00:00-04:00",
      "2026-06-02;long_sleep;28800;40.9;2026-06-02T09:00:00-04:00;2026-06-02T17:30:00-04:00",
    ].join("\n");
    await page.setInputFiles("#picker", { name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(data) });
    await page.waitForSelector("#trends[open] canvas");
    await page.selectOption("#trend-primary", "bed");
    await page.selectOption("#trend-second", "wake");
    const note = () => page.innerText("#trend-note");
    assert.match(await note(), /separate dots/);
    assert.deepEqual(await page.locator(".trend-reading strong").allTextContents(), ["09:00", "17:30"]);
    assert.deepEqual(await page.locator(".trend-plot span").allTextContents(), ["24:00", "00:00", "24:00", "00:00"]);
    await page.locator("#trend-prev").press("Enter");
    assert.deepEqual(await page.locator(".trend-reading strong").allTextContents(), ["22:00", "05:00"]);
    const csv = async () => {
      const downloading = page.waitForEvent("download");
      await page.locator("#trend-csv").press("Enter");
      return readFile(await (await downloading).path(), "utf8");
    };
    assert.match(await csv(), /2026-06-02,2026-06-02,09:00:00,1,17:30:00,1/);
    await page.selectOption("#trend-primary", "hrv");
    assert.match(await note(), /separate dots/);
    await page.locator("#language").press("Enter");
    assert.match(await note(), /points séparés/);
    await page.selectOption("#trend-unit", "week");
    assert.doesNotMatch(await note(), /points séparés/);
    assert.match(await csv(), /2026-06-01,2026-06-02,41\.1,2,,2/);
    await page.locator("#clear").press("Enter");
    assert.equal(await page.textContent("#trend-note"), "");
  });

  test(engine + " shows each stage’s average and share across the selected nights, including zero", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 640 } });
    page.setDefaultTimeout(8000);
    const csv = [
      "day,type,total_sleep_duration,deep_sleep_duration,rem_sleep_duration,light_sleep_duration",
      "2026-12-25,long_sleep,21600,3600,3600,14400",
      "2026-12-26,long_sleep,28800,7200,,21601",
      "2026-12-27,long_sleep,18000,0,5400,",
      "2026-12-28,long_sleep,32400,,8100,",
      "2026-12-29,long_sleep,27000,,,",
    ];
    const file = { name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(csv.join("\n")) };
    await page.goto(viewer.href + "?lang=en#sleep-trends");
    await page.setInputFiles("#picker", file);
    await page.waitForSelector("#trends[open] canvas");
    await page.selectOption("#trend-primary", "deep");
    await page.selectOption("#trend-second", "rem");
    const readings = () => page.locator("#trend-stages p").allTextContents();
    const all = [
      "Deep sleep · 1:00:00 per night on average · 15.79% of time asleep · 3/5 dates",
      "REM sleep · 1:35:00 per night on average · 23.75% of time asleep · 3/5 dates",
    ];
    for (const unit of ["day", "week", "month", "year"]) {
      await page.selectOption("#trend-unit", unit);
      assert.deepEqual(await readings(), all);
      assert.match(await page.textContent("#trend-stages"), /different nights.*stage totals disagree/);
    }
    await page.locator("#trend-paired").check();
    assert.equal(await page.locator("#trend-stages div").count(), 0);
    const common = await readings();
    assert.match(common[0], /0:30:00.*9\.09%.*2\/5/);
    assert.match(common[1], /1:15:00.*22\.73%.*2\/5/);
    await page.click("#language");
    assert.match((await readings())[0], /Sommeil profond.*9,09\s% du sommeil/);
    await page.uncheck("#trend-paired");
    assert.match(await page.textContent("#trend-stages"), /nuits différentes.*totaux de phases/);
    await page.check("#trend-paired");
    await page.selectOption("#trend-days", "sat_sun");
    const weekend = await readings();
    assert.match(weekend[0], /0:00:00.*0\s%.*1\/2/);
    assert.match(weekend[1], /1:30:00.*30\s%.*1\/2/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.selectOption("#trend-days", "all");
    await page.fill("#trend-first", "2026-12-29");
    assert.deepEqual(await readings(), [
      "Sommeil profond · Aucune mesure · 0/1 date",
      "Sommeil paradoxal · Aucune mesure · 0/1 date",
    ]);
    await page.locator("#clear").press("Enter");
    assert.deepEqual(await readings(), []);
  });

  test(engine + " can limit both trend medians to the same nights without dropping calendar dates", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 640 } });
    page.setDefaultTimeout(7000);
    const lines = [
      "day,type,total_sleep_duration,average_hrv,average_heart_rate,deep_sleep_duration",
      "2026-12-28,long_sleep,21600,24,,100",
      "2026-12-29,long_sleep,25200,30,,",
      "2026-12-30,long_sleep,28800,36,,140",
      "2026-12-31,long_sleep,25200,60,52,0",
      "2027-01-01,long_sleep,25200,,64,",
      "2027-01-02,long_sleep,21600,,70,",
      "2027-01-03,long_sleep,21600,,76,",
    ];
    const file = { name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(lines.join("\n")) };
    await page.goto(viewer.href + "?lang=en#sleep-trends");
    await page.setInputFiles("#picker", file);
    await page.waitForSelector("#trends[open] canvas");
    await page.selectOption("#trend-primary", "avgHr");
    await page.selectOption("#trend-second", "hrv");
    await page.selectOption("#trend-unit", "week");
    const values = () => page.locator(".trend-reading strong").allTextContents();
    const both = page.locator("#trend-paired");
    const detail = page.locator("#trend-overlap");
    assert.deepEqual(await values(), ["67 bpm · 4/7", "33 ms · 4/7"]);
    const mean = page.locator("#trend-mean");
    assert.equal(await mean.innerText(), "Average HRV for selected nights · 37.5 ms · 4/7 dates");
    assert.ok(await both.isVisible());
    assert.equal(await both.isChecked(), false);
    assert.match(await detail.innerText(), /1 night with both readings.*6 with only one/);
    assert.equal(await page.innerText("#trend-common"), "This week · 1 night with both readings");
    await both.press("Space");
    assert.equal(await page.innerText("#trend-common"), "This week · 1 night with both readings · 6 with only one");
    assert.match(await page.innerText("#trend-note"), /Counts show nights with both readings/);
    assert.match(await page.getAttribute("#trend-position", "aria-valuetext"), /1 night with both readings.*6 with only one/);
    assert.deepEqual(await values(), ["52 bpm · 1/7", "60 ms · 1/7"]);
    assert.match(await mean.innerText(), /60 ms · 1\/7 dates/);
    const save = async () => {
      const [file] = await Promise.all([page.waitForEvent("download"), page.click("#trend-csv")]);
      assert.match(file.suggestedFilename(), /-paired-/);
      return (await readFile(await file.path(), "utf8")).trim().split("\r\n");
    };
    assert.deepEqual(await save(), [
      "from,to,median_average_hr_bpm,average_hr_count,median_hrv_ms,hrv_count,report_days,selected_dates,both_readings_only",
      "2026-12-28,2027-01-03,52,1,60,1,all,7,1",
    ]);
    await page.selectOption("#trend-unit", "day");
    await page.locator("#trend-position").press("Home");
    assert.deepEqual(await values(), ["No reading", "Only reading, excluded"]);
    assert.match(await page.innerText("#trend-note"), /each night with both readings/);
    assert.match(await page.getAttribute("#trend-position", "aria-valuetext"), /HRV Only reading, excluded/);
    await page.locator("#trend-position").press("End");
    assert.deepEqual(await values(), ["Only reading, excluded", "No reading"]);
    await page.selectOption("#trend-unit", "week");
    await page.click("#language");
    assert.ok(await both.isChecked());
    assert.match(await detail.innerText(), /1 nuit avec les deux mesures/);
    await page.selectOption("#trend-days", "sat_sun");
    assert.equal(await detail.innerText(), "Période · 0 nuit avec les deux mesures · 2 avec une seule");
    assert.deepEqual(await values(), ["Aucune nuit commune · 0/2", "Aucune nuit commune · 0/2"]);
    assert.equal(await mean.innerText(), "VFC moyenne des nuits retenues · Aucune mesure · 0/2 dates");
    assert.match(await page.innerText("#trend-instructions"), /sans nuit commune/);
    assert.match(await page.innerText("#trend-common"), /Cette semaine · 0 nuit avec les deux mesures · 2 avec une seule/);
    assert.match(await page.getAttribute("#trend-position", "aria-valuetext"), /Aucune nuit commune.*0\/2/);
    assert.equal((await save())[1], "2026-12-28,2027-01-03,,0,,0,sat_sun,2,1");
    await page.selectOption("#trend-days", "mon_fri");
    assert.equal((await save())[1], "2026-12-28,2027-01-03,52,1,60,1,mon_fri,5,1");
    await page.selectOption("#trend-unit", "month");
    assert.deepEqual((await save()).slice(1), [
      "2026-12-28,2026-12-31,52,1,60,1,mon_fri,4,1",
      "2027-01-01,2027-01-03,,0,,0,mon_fri,1,1",
    ]);
    await page.locator("#trend-position").press("End");
    assert.equal(await page.innerText("#trend-common"), "Ce mois · 0 nuit avec les deux mesures · 1 avec une seule");
    await both.uncheck();
    assert.doesNotMatch(await page.innerText("#trend-note"), /avec les deux mesures/);
    assert.match(await mean.innerText(), /37,5 ms · 4\/5 dates/);
    const cursor = page.locator("#trend-position");
    await cursor.press("Home");
    assert.match(await cursor.getAttribute("aria-valuetext"), /Ce mois · 1 nuit avec les deux mesures/);
    await cursor.press("End");
    assert.match(await page.innerText("#trend-common"), /Ce mois · 0 nuit avec les deux mesures/);
    await both.check();
    await page.selectOption("#trend-second", "deep");
    assert.ok(await mean.isHidden());
    assert.equal(await mean.textContent(), "");
    await page.selectOption("#trend-unit", "day");
    assert.equal((await save())[4], "2026-12-31,2026-12-31,52,1,0,1,mon_fri,1,1");
    await page.fill("#trend-first", "2027-01-02");
    await page.fill("#trend-last", "2026-12-31");
    assert.equal(await detail.textContent(), "");
    assert.ok(await page.isHidden("#trend-csv"));
    await page.click("#trend-all");
    await page.selectOption("#trend-second", "");
    assert.ok(await both.isHidden());
    assert.equal(await both.isChecked(), false);
    await page.selectOption("#trend-second", "hrv");
    await both.check();
    await page.click("#clear");
    assert.equal(await mean.textContent(), "");
    assert.equal(await detail.textContent(), "");
    await page.setInputFiles("#picker", file);
    await page.waitForSelector("#trends[open] canvas");
    assert.equal(await both.isChecked(), false);
    assert.equal(await page.inputValue("#trend-days"), "all");
  });

  test(engine + " keeps the same dates on both trends and the downloaded medians", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, hasTouch: true, viewport: { width: 360, height: 740 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", request => { if (!/^(?:data|file|blob):/.test(request.url())) errors.push(request.url()); });
    const header = "day;type;total_sleep_duration;average_hrv;deep_sleep_duration;note";
    const body = rows.map(n => [n.day, "long_sleep", n.sleep, n.hrv, n.deep, "PRIVATE"].join(";"));
    const upload = async (lines) => {
      const buffer = Buffer.from([header, ...lines].join("\n"));
      await page.setInputFiles("#picker", { name: "sleepmodel.csv", mimeType: "text/csv", buffer });
      await page.waitForSelector("#trends[open] canvas");
    };
    await page.goto(viewer.href + "?lang=en#sleep-trends");
    await upload(body);
    const label = () => page.innerText("#trend-label");
    const dates = page.locator("#trend-position");
    const values = () => page.locator(".trend-reading strong").allTextContents();
    assert.equal(await page.inputValue("#trend-unit"), "day");
    assert.equal(await dates.getAttribute("max"), "19");
    await dates.press("Home");
    assert.equal(await label(), "Dec 27, 2026");
    await dates.press("ArrowRight");
    assert.deepEqual(await values(), ["No reading", "No reading"]);
    await page.locator("#trend-next").press("Enter");
    assert.deepEqual(await values(), ["7:13:21", "47 ms"]);
    await page.fill("#trend-first", "2026-12-29");
    await page.fill("#trend-last", "2027-01-14");
    await page.selectOption("#trend-unit", "week");
    assert.equal(await dates.getAttribute("max"), "2");
    assert.equal(await label(), "Dec 29, 2026 – Jan 3, 2027");
    assert.deepEqual(await values(), ["7:20:10.5 · 4/6", "45 ms · 3/6"]);
    const graph = page.locator("#trend-charts canvas").last();
    const size = await graph.boundingBox();
    await graph.tap({ position: { x: Math.floor(size.width / 2), y: 40 } });
    assert.equal(await label(), "Jan 4 – Jan 10, 2027");
    assert.deepEqual(await values(), ["No reading · 0/7", "No reading · 0/7"]);
    await page.click("#language");
    assert.equal(await dates.inputValue(), "1");
    assert.equal(await dates.getAttribute("aria-label"), "Période choisie");
    assert.match(await dates.getAttribute("aria-valuetext"), /VFC Sans relevé/);
    const downloading = page.waitForEvent("download");
    await page.click("#trend-csv");
    const file = await downloading;
    assert.equal(file.suggestedFilename(), "oura-trends-week-2026-12-29-2027-01-14.csv");
    assert.deepEqual((await readFile(await file.path(), "utf8")).trim().split("\r\n"), [
      "from,to,median_sleep_seconds,sleep_count,median_hrv_ms,hrv_count",
      "2026-12-29,2027-01-03,26410.5,4,45,3",
      "2027-01-04,2027-01-10,,0,,0",
      "2027-01-11,2027-01-14,,0,,0",
    ]);
    await page.fill("#trend-last", "2026-12-27");
    assert.ok(await page.isVisible("#trend-problem"));
    assert.equal(await page.locator("#trend-charts canvas").count(), 0);
    assert.ok(await page.isHidden("#trend-csv"));
    await page.click("#trend-30");
    await page.selectOption("#trend-primary", "deep");
    await page.selectOption("#trend-second", "");
    await dates.press("Home");
    await dates.press("ArrowRight");
    await dates.press("ArrowRight");
    assert.deepEqual(await values(), ["0:00:00"]);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    assert.ok(await page.locator("#trends").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await page.click("#clear");
    assert.equal(await page.locator("#trend-charts canvas").count(), 0);
    assert.equal(await dates.getAttribute("aria-valuetext"), null);
    assert.equal(await page.getAttribute("#trend-label", "aria-label"), null);
    assert.equal(await page.inputValue("#trend-first"), "");
    assert.doesNotMatch(await page.textContent("#trends"), /2026|2027|PRIVATE/);
    await upload(["2028-02-29;long_sleep;18000;;;"]);
    assert.deepEqual(await values(), ["5:00:00"]);
    assert.ok(await dates.isDisabled());
    assert.ok(await page.isDisabled("#trend-second"));
    assert.deepEqual(errors, []);
  });
}

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " plots the file’s average heart rate separately and keeps the average after reopening", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 768 } });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const header = "id;day;type;total_sleep_duration;lowest_heart_rate;average_heart_rate";
    const records = [
      "2026-12-28;long_sleep;25200;42;55.5",
      "2026-12-29;long_sleep;25100;40;57",
      "2026-12-30;long_sleep;25000;43;",
      "2026-12-31;long_sleep;20000;39;90",
      "2026-12-31;long_sleep;25200;49;62",
      "2027-01-01;long_sleep;25200;40;54,375",
      "2027-01-02;long_sleep;26100;41;57.5",
    ];
    const file = { name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from([header, ...records.map((line, i) => i + ";" + line)].join("\n")) };
    const download = async id => {
      const [d] = await Promise.all([page.waitForEvent("download"), page.locator(id).press("Enter")]);
      return readFile(await d.path());
    };
    const labels = () => page.locator(".trend-reading strong").allTextContents();
    const selectBoth = async () => {
      // The unreadable-cell banner is shown before the chart.
      await page.waitForSelector("#unused-cells");
      if (!await page.isVisible("#trend-primary")) await page.click("#trends > summary");
      await page.waitForSelector("#trend-primary");
      await page.selectOption("#trend-primary", "avgHr");
      await page.selectOption("#trend-second", "low");
      await page.selectOption("#trend-unit", "day");
    };
    await page.goto(viewer.href + "?lang=en#sleep-trends");
    await page.setInputFiles("#picker", file);
    await selectBoth();
    assert.match(await page.innerText("#unused-cells"), /Average heart rate.*1.*invalid or conflicting/);
    assert.match(await page.innerText("#trend-note"), /30-second.*five-minute/);
    assert.deepEqual(await labels(), ["57.5 bpm", "41 bpm"]);
    const readings = (await download("#trend-csv")).toString().trimEnd().split(/\r?\n/);
    assert.deepEqual(readings, [
      "from,to,average_hr_bpm,average_hr_count,lowest_hr_bpm,lowest_hr_count",
      "2026-12-28,2026-12-28,55.5,1,42,1", "2026-12-29,2026-12-29,57,1,40,1",
      "2026-12-30,2026-12-30,,0,43,1", "2026-12-31,2026-12-31,62,1,49,1",
      "2027-01-01,2027-01-01,,0,40,1", "2027-01-02,2027-01-02,57.5,1,41,1",
    ]);
    await page.selectOption("#trend-unit", "week");
    await page.click("#language");
    assert.match(await page.innerText("#trend-note"), /30 secondes.*cinq minutes/);
    assert.deepEqual(await labels(), ["57,3 bpm · 4/6", "41,5 bpm · 6/6"]);
    assert.equal((await download("#trend-csv")).toString().trimEnd().split("\n").at(-1), "2026-12-28,2027-01-02,57.25,4,41.5,6");
    await page.check("#trend-comma");
    assert.equal((await download("#trend-csv")).toString().trimEnd().split("\n").at(-1), "2026-12-28;2027-01-02;57,25;4;41,5;6");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.click("#export");
    const saved = await download("#save-report");
    await page.click("#clear");
    await page.setInputFiles("#picker", { name: "report.html", mimeType: "text/html", buffer: saved });
    await selectBoth();
    assert.equal(await page.isChecked("#trend-comma"), false);
    assert.deepEqual((await download("#trend-csv")).toString().trimEnd().split(/\r?\n/), readings);
    assert.deepEqual(errors, []);
  });
}

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " compares time in bed with sleep on one scale only for comparable medians", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 740 } });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const data = [
      "day;type;bedtime_start;bedtime_end;total_sleep_duration;time_in_bed",
      "2026-12-28;long_sleep;2026-12-28T00:00:00+01:00;2026-12-28T06:00:00+01:00;18000;21600",
      "2026-12-29;long_sleep;2026-12-29T00:00:00+01:00;2026-12-29T08:00:00+01:00;25200;28800",
      "2026-12-30;long_sleep;;;43200;",
      "2026-12-31;long_sleep;;;43200;",
    ];
    const count = () => page.locator("#trend-charts canvas").count();
    const labels = () => page.locator(".trend-reading strong").allTextContents();
    const download = async id => {
      const [d] = await Promise.all([page.waitForEvent("download"), page.locator(id).press("Enter")]);
      return readFile(await d.path());
    };
    const select = async () => {
      await page.waitForSelector("#trends");
      if (!await page.isVisible("#trend-primary")) await page.click("#trends > summary");
      await page.selectOption("#trend-unit", "week");
      await page.locator("#trend-bed-pair").press("Enter");
      assert.ok(await page.isChecked("#trend-paired"));
      assert.equal(await count(), 1);
      assert.deepEqual(await labels(), ["6:00:00 · 2/4", "7:00:00 · 2/4"]);
      assert.deepEqual(await page.locator(".trend-plot span").allTextContents(), ["7:00:00", "6:00:00"]);
      const heights = await page.locator(".trend-plot b").evaluateAll(dots => dots.map(dot => parseFloat(dot.style.top)));
      assert.ok(Math.abs(heights[0] - 90) < .1 && Math.abs(heights[1] - 10) < .1);
    };
    await page.goto(viewer.href + "?lang=en#sleep-trends");
    await page.setInputFiles("#picker", { name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(data.join("\n")) });
    await select();
    const csv = await download("#trend-csv");
    const [header, values] = csv.toString().trim().split(/\r?\n/);
    assert.match(header, /median_sleep_seconds,sleep_count,median_time_in_bed_seconds,time_in_bed_count/);
    assert.equal(values, "2026-12-28,2026-12-31,21600,2,25200,2,all,4,1");
    await page.locator("#trend-compare").press("Enter");
    await page.waitForSelector("#relation-overlap");
    assert.match(await page.innerText("#relation-overlap"), /Time in bed includes time asleep/);
    await page.selectOption("#relation-x", "inBed");
    assert.ok(await page.isVisible("#relation-overlap"));
    await page.selectOption("#relation-offset", "-1");
    assert.equal(await page.textContent("#relation-overlap"), "");
    assert.match(await page.innerText("#relation-count"), /1 of 3 .*4 nights selected/);
    await page.selectOption("#relation-offset", "0");
    await page.locator("#relations > summary").press("Enter");
    await page.uncheck("#trend-paired");
    assert.equal(await count(), 2);
    assert.deepEqual(await labels(), ["9:30:00 · 4/4", "7:00:00 · 2/4"]);
    assert.match(await page.innerText("#trend-note"), /different nights/);
    await page.selectOption("#trend-unit", "day");
    assert.equal(await count(), 1);
    await page.locator("#trend-position").press("End");
    assert.deepEqual(await labels(), ["12:00:00", "No reading"]);
    await page.click("#language");
    await page.locator("#trend-position").press("Home");
    assert.match(await page.getAttribute("#trend-position", "aria-valuetext"), /Sommeil 5:00:00.*Temps au lit 6:00:00/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.click("#export");
    const saved = await download("#save-report");
    await page.click("#clear");
    await page.setInputFiles("#picker", { name: "report.html", mimeType: "text/html", buffer: saved });
    await select();
    assert.deepEqual(await download("#trend-csv"), csv);
    await page.click("#clear");
    await page.setInputFiles("#picker", {
      name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from([data[0], data[3]].join("\n")),
    });
    await page.waitForSelector("#trends");
    assert.ok(await page.isHidden("#trend-bed-pair"));
    assert.equal(await page.locator('#trend-primary option[value="inBed"]').count(), 0);
    assert.deepEqual(errors, []);
  });
}

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " opens the same individual nights from monthly trends and filters both shifted dates", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({
      offline: true, timezoneId: "Pacific/Kiritimati", viewport: { width: 320, height: 760 },
    });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const content = ["day;type;total_sleep_duration;average_hrv"];
    const paired = [], shifted = [];
    // Eight weekends. One Saturday and one Sunday lack HRV in different weeks.
    for (let i = 0; i < 56; i++) {
      const day = new Date(Date.UTC(2026, 11, 7 + i)).toISOString().slice(0, 10);
      const weekend = i % 7 >= 5;
      const hrv = i === 27 || i === 47 ? "" : weekend ? 80 - i : 40 + i;
      const sleep = 21600 + i * 60;
      content.push([day, "long_sleep", sleep, hrv].join(";"));
      if (weekend && hrv) paired.push([day, sleep, hrv].join(","));
      if (i % 7 === 6 && hrv) {
        const saturday = new Date(Date.UTC(2026, 11, 6 + i)).toISOString().slice(0, 10);
        shifted.push([saturday, sleep - 60, day, hrv].join(","));
      }
    }
    const download = async selector => {
      const [file] = await Promise.all([page.waitForEvent("download"), page.click(selector)]);
      return { bytes: await readFile(await file.path()), name: file.suggestedFilename() };
    };
    await page.goto(viewer.href + "?lang=en#sleep-trends");
    await page.setInputFiles("#picker", {
      name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(content.join("\n")),
    });
    await page.selectOption("#trend-unit", "month");
    await page.fill("#trend-first", "2026-12-10");
    await page.selectOption("#trend-days", "sat_sun");
    await page.check("#trend-paired");
    assert.match(await page.innerText("#trend-compare"), /14 nights/);
    await page.locator("#trend-compare").press("Enter");
    assert.ok(await page.locator("#relations summary").evaluate(el => el === document.activeElement));
    for (const [key, expected] of Object.entries({
      x: "sleep", y: "hrv", days: "sat_sun", method: "pearson", offset: "0", from: "2026-12-10", to: "2027-01-31",
    })) assert.equal(await page.inputValue("#relation-" + key), expected);
    assert.match(await page.innerText("#relation-range"), /16 \/ 53 days/);
    assert.match(await page.innerText("#relation-score"), /Pearson r [-−]1\.00/);
    const same = await download("#relation-download");
    assert.match(same.name, /sat_sun/);
    assert.deepEqual(same.bytes.toString().trim().split("\n"), ["day,sleep_seconds,hrv_ms", ...paired]);
    await page.selectOption("#relation-offset", "1");
    assert.equal(await page.innerText("#relation-count"), "Pairs with both readings · 7 of 8 · 16 nights selected");
    assert.match(await page.innerText("#relation-score"), /No correlation/);
    const next = await download("#relation-download");
    assert.deepEqual(next.bytes.toString().trim().split("\n"), ["x_night,sleep_seconds,y_night,hrv_ms", ...shifted]);
    await page.click("#export");
    const saved = await download("#save-report");
    await page.click("#clear");
    assert.equal(await page.inputValue("#relation-days"), "all");
    assert.equal(await page.textContent("#trend-compare"), "");
    await page.setInputFiles("#picker", { name: saved.name, mimeType: "text/html", buffer: saved.bytes });
    await page.waitForSelector("#relation-download");
    assert.equal(await page.inputValue("#relation-days"), "sat_sun");
    assert.deepEqual((await download("#relation-download")).bytes, next.bytes);
    assert.deepEqual(errors, []);
  });
}

test("yearly trends keep missing years and compute the median from nights, not monthly medians", () => {
  const input = [
    ["2023-12-31", 24000, 40], ["2024-01-01", 22000, 20], ["2024-01-02", 24000, 20],
    ["2024-01-03", 22000, 60], ["2024-02-29", 24400, 60], ["2024-11-30", 24500, null],
    ["2026-01-01", 24500, null],
  ];
  const all = OuraYear.collection({ nights: input.map(([day, sleep, hrv]) => ({ day, sleep, hrv })) });
  const points = (key, filter) =>
    OuraYear.trend(all, key, "2023-12-31", "2026-01-01", "year", filter);
  assert.deepEqual(points("sleep").map(p => [p.count, p.median, p.dates, p.yearDays]), [
    [1, 24000, 1, 365], [5, 24000, 366, 366], [0, null, 365, 365], [1, 24500, 1, 365],
  ]);
  assert.deepEqual(points("hrv")[1].months, [3, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(points("hrv")[1].median, 40);
  const bounds = (p) => [p.firstReading, p.lastReading];
  assert.deepEqual(bounds(points("hrv")[1]), ["2024-01-01", "2024-02-29"]);
  assert.deepEqual(bounds(points("sleep", "sat_sun")[1]), ["2024-11-30", "2024-11-30"]);
  assert.deepEqual(bounds(points("hrv")[2]), [null, null]);
  assert.deepEqual(points("sleep", "sat_sun").map(p => [p.count, p.dates]), [[1, 1], [1, 104], [0, 104], [0, 0]]);
  assert.equal(points("sleep")[2].from, "2025-01-01");
  assert.equal(points("sleep")[2].to, "2025-12-31");
  const single = OuraYear.trend(all, "sleep", "2024-02-29", "2024-02-29", "year");
  assert.deepEqual(single.map(p => [p.count, p.dates, p.yearDays]), [[1, 1, 366]]);
});

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " separates yearly medians and shows the missing months, calendar and selected dates", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 680 } });
    page.setDefaultTimeout(6000);
    await page.goto(viewer.href + "?lang=en#sleep-trends");
    const nights = ["day;type;total_sleep_duration;average_hrv",
      "2023-12-31;long_sleep;21600;80", "2024-01-01;long_sleep;25200;",
      "2024-02-29;long_sleep;28800;40", "2024-11-30;long_sleep;21600;50",
      "2026-01-01;long_sleep;28800;30"];
    await page.setInputFiles("#picker", {
      name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(nights.join("\n")),
    });
    await page.waitForSelector("#trend-unit");
    assert.equal(await page.inputValue("#trend-unit"), "month");
    assert.ok(await page.isHidden("#trend-years"));
    await page.selectOption("#trend-unit", "year");
    const list = page.locator("#trend-annual li");
    assert.match(await list.first().innerText(), /Median · /);
    assert.equal(await list.count(), 4);
    assert.match(await list.nth(0).innerText(), /1\/365 dates selected/);
    assert.equal(await page.locator("#trend-axis span").first().innerText(), "2023");
    assert.equal(await page.getAttribute("#trend-report", "aria-describedby"), "trend-report-filters");
    assert.match(await page.innerText("#trend-report-filters"), /every day of the week/);
    await page.locator("#trend-report").press("Enter");
    assert.equal(await page.evaluate(() => document.activeElement.id), "year");
    assert.equal(await page.inputValue("#trend-unit"), "year");
    assert.match(await list.nth(1).innerText(), /7:00:00/);
    assert.match(await list.nth(2).innerText(), /No reading/);
    assert.equal(await list.nth(2).locator(".recorded").count(), 0);
    assert.match(await list.nth(1).locator('[role="img"]').nth(1).getAttribute("aria-label"), /January 0, February 1/);
    await page.check("#trend-paired");
    assert.match(await list.nth(1).innerText(), /2\/366/);
    assert.match(await list.nth(1).innerText(), /7:00:00/);
    await page.locator("#trend-position").press("Home");
    await page.locator("#trend-position").press("ArrowRight");
    assert.match(await page.innerText("#trend-common"), /This year.*2 nights.*1 with only one/);
    assert.match(await page.getAttribute("#trend-position", "aria-valuetext"), /2024.*2\/366.*Feb 29.*Nov 30/);
    assert.match(await list.nth(1).innerText(), /Feb 29.*Nov 30/);
    const [csv] = await Promise.all([page.waitForEvent("download"), page.click("#trend-csv")]);
    const text = await readFile(await csv.path(), "utf8");
    assert.match(text, /report_days,selected_dates,calendar_days_in_year,both_readings_only/);
    assert.match(text, /sleep_first_date,sleep_last_date,sleep_count_01,.*sleep_count_12,hrv_first_date,hrv_last_date,hrv_count_01,/);
    assert.match(text, /2024-01-01,2024-12-31,25200,2,45,2,all,366,366,1,2024-02-29,2024-11-30,0,1,0,0,0,0,0,0,0,0,1,0,2024-02-29,2024-11-30,/);
    assert.match(text, /2025-01-01,2025-12-31,,0,,0,all,365,365,1,,,0,0,0,0,0,0,0,0,0,0,0,0,,,0,0,0,0,0,0,0,0,0,0,0,0\r/);
    assert.match(text, /2026-01-01,2026-01-01,28800,1,30,1,all,1,365,1/);
    await page.selectOption("#trend-days", "sat_sun");
    assert.match(await list.nth(1).innerText(), /104\/366 dates selected/);
    assert.match(await list.nth(3).innerText(), /Outside the filter/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    await page.selectOption("#trend-unit", "week");
    assert.equal(await list.count(), 0);
    await page.selectOption("#trend-unit", "year");
    await page.click("#clear");
    assert.equal(await list.count(), 0);
  });
}

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " compares daily and monthly HRV peaks only in the original file and shows the sample count", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 740 } });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const labels = () => page.locator(".trend-reading strong").allTextContents();
    const download = async id => {
      const [d] = await Promise.all([page.waitForEvent("download"), page.locator(id).press("Enter")]);
      return readFile(await d.path());
    };
    const data = ["day;type;bedtime_start;bedtime_end;total_sleep_duration;average_hrv;hrv"];
    function add(day, average, items, interval = 300, assumed = false) {
      const start = day + "T01:00:00+01:00";
      const series = items ? JSON.stringify({ timestamp: assumed ? null : start, interval, items }) : "";
      data.push([day, "long_sleep", start, day + "T01:20:00+01:00", 1140, average, series].join(";"));
    }
    add("2026-12-31", 50, [44, 55, 51, 50]);
    add("2027-01-01", 42.5, [null, 89.5, 12, 89.5, 850]);
    add("2027-01-02", 37, null);
    add("2027-01-03", 40, [50, 20, 58, 40], 600);
    add("2027-01-04", "", [120, 80, 100, 72]);
    add("2027-01-05", 57, [60, 53, 81], 300, true);
    await page.goto(viewer.href + "?lang=en#sleep-trends");
    const original = { name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(data.join("\n")) };
    await page.setInputFiles("#picker", original);
    await page.waitForSelector("#trend-unit");
    assert.equal(await page.locator("#trend-primary option[value=peakHrv]").count(), 1);
    assert.equal(await page.isVisible("#trend-peak-pair"), true);
    assert.deepEqual(await labels(), ["0:19:00", "57 ms"]);
    await page.locator("#trend-peak-pair").press("Enter");
    assert.equal(await page.inputValue("#trend-primary"), "hrv");
    assert.equal(await page.inputValue("#trend-second"), "peakHrv");
    assert.equal(await page.isChecked("#trend-paired"), true);
    assert.deepEqual(await labels(), ["57 ms", "81 ms"]);
    const headings = () => page.locator("#trend-charts h3").allTextContents();
    const spoken = () => page.getAttribute("#trend-position", "aria-valuetext");
    assert.deepEqual(await headings(), ["Average HRV", "Highest HRV (5 min)"]);
    assert.doesNotMatch(await spoken(), /Median/);
    // The keyboard focus outline must leave the date below the slider readable.
    await page.locator("#trend-position").focus();
    assert.ok(await page.evaluate(() => {
      const bar = document.getElementById("trend-position");
      const style = getComputedStyle(bar);
      const edge = bar.getBoundingClientRect().bottom + parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      return document.querySelector("#trend-axis span:last-child").getBoundingClientRect().top >= edge;
    }));
    assert.equal(await page.locator("#trend-charts canvas").count(), 1);
    assert.ok(await page.isHidden("#trend-compare"));
    assert.match(await page.textContent("#trend-samples"), /3\/4.*bedtime/i);
    assert.match(await page.getAttribute("#trend-position", "aria-valuetext"), /3\/4/);
    const file = (await download("#trend-csv")).toString().trim().split(/\r?\n/);
    assert.equal(file[0], "from,to,hrv_ms,hrv_count,peak_hrv_ms,peak_hrv_count,report_days,selected_dates,both_readings_only,hrv_samples,hrv_slots,incomplete_hrv_nights,assumed_hrv_start_nights");
    assert.equal(file[2], "2027-01-01,2027-01-01,42.5,1,89.5,1,all,1,1,3,4,1,0");
    assert.equal(file[5], "2027-01-04,2027-01-04,,0,,0,all,1,1,,,,");
    assert.equal(file[6], "2027-01-05,2027-01-05,57,1,81,1,all,1,1,3,4,1,1");
    await page.locator("#trend-position").press("ArrowLeft");
    assert.ok(await page.isHidden("#trend-open-peak"));
    assert.equal(await page.textContent("#trend-samples"), "");
    await page.locator("#trend-position").press("Home");
    await page.locator("#trend-position").press("ArrowRight");
    await page.locator("#trend-open-peak").press("Enter");
    assert.ok(await page.isVisible("#trace-dialog"));
    assert.equal(await page.locator("button[data-trace][aria-pressed=true]").getAttribute("data-trace"), "variability");
    assert.equal(await page.textContent("#trace-time"), "01:05:00");
    assert.equal(await page.textContent("#trace-value"), "89.5 ms");
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => document.activeElement.id), "trend-open-peak");
    await page.selectOption("#trend-unit", "month");
    const highest = page.locator("#trend-open-peak");
    assert.equal(await highest.textContent(), "Open highest HRV · Jan 1 – Jan 5, 2027 · 89.5 ms · Jan 1, 2027");
    const month = await page.inputValue("#trend-position");
    await highest.press("Enter");
    assert.equal(await page.textContent("#trace-value"), "89.5 ms");
    assert.equal(await page.textContent("#trace-time"), "01:05:00");
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => document.activeElement.id), "trend-open-peak");
    assert.equal(await page.inputValue("#trend-position"), month);
    assert.equal(await page.inputValue("#trend-unit"), "month");
    assert.deepEqual(await labels(), ["49.8 ms · 2/5", "85.3 ms · 2/5"]);
    assert.deepEqual(await headings(), ["Median · Average HRV", "Median · Highest HRV (5 min)"]);
    assert.match(await spoken(), /Median · Highest HRV \(5 min\) 85\.3 ms/);
    assert.match(await page.textContent("#trend-samples"), /6\/8/);
    const monthly = (await download("#trend-csv")).toString().trim().split(/\r?\n/);
    assert.equal(monthly[2], "2027-01-01,2027-01-05,49.75,2,85.25,2,all,5,1,6,8,2,1");
    await page.uncheck("#trend-paired");
    assert.equal(await page.locator("#trend-charts canvas").count(), 2);
    assert.match(await page.textContent("#trend-samples"), /10\/12/);
    assert.equal(await highest.textContent(), "Open highest HRV · Jan 1 – Jan 5, 2027 · 120 ms · Jan 4, 2027");
    await highest.click();
    assert.equal(await page.textContent("#trace-value"), "120 ms");
    await page.keyboard.press("Escape");
    await page.selectOption("#trend-days", "sat_sun");
    assert.ok(await highest.isHidden());
    assert.equal(await highest.textContent(), "");
    await page.selectOption("#trend-days", "all");
    await page.click("#language");
    assert.match(await page.textContent("#trend-note"), /maximum.*5 min/);
    assert.deepEqual(await headings(), ["Médiane · VFC moyenne", "Médiane · VFC maximale (5 min)"]);
    assert.match(await spoken(), /Médiane · VFC maximale \(5 min\)/);
    assert.match(await highest.textContent(), /Ouvrir.*120 ms · 4 janv\. 2027/);
    assert.equal(await page.inputValue("#trend-second"), "peakHrv");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.click("#export");
    const saved = await download("#save-report");
    await page.keyboard.press("Escape");
    await page.click("#clear");
    assert.equal(await page.textContent("#trend-samples"), "");
    assert.equal(await highest.textContent(), "");
    await page.setInputFiles("#picker", { name: "report.html", mimeType: "text/html", buffer: saved });
    await page.waitForSelector("#results");
    assert.equal(await page.locator("#trend-primary option[value=peakHrv]").count(), 0);
    assert.ok(await page.isHidden("#trend-peak-pair"));
    assert.equal(await page.inputValue("#trend-second"), "hrv");
    assert.deepEqual(errors, []);
  });
}

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " keeps HRV peaks useful without averages or dates in common", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 740 } });
    page.setDefaultTimeout(6000);
    const upload = async mean => {
      const rows = [
        "day;type;bedtime_start;bedtime_end;total_sleep_duration;average_hrv;hrv",
        "2026-01-01;long_sleep;2026-01-01T00:00:00Z;2026-01-01T07:12:00Z;25000;" + mean + ";",
        '2026-01-02;long_sleep;2026-01-02T00:00:00Z;2026-01-02T06:01:00Z;20555;;{"interval":300,"items":[51,67,null,70]}',
      ];
      await page.setInputFiles("#picker", { name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
      await page.waitForSelector("#results");
      if (!await page.isVisible("#trend-primary")) await page.click("#trends summary");
    };
    const button = page.locator("#trend-peak-pair");
    await page.goto(viewer.href + "?lang=fr#sleep-trends");
    await upload("");
    assert.doesNotMatch(await button.innerText(), /moyenne/i);
    await button.press("Enter");
    assert.equal(await page.inputValue("#trend-primary"), "peakHrv");
    assert.equal(await page.inputValue("#trend-second"), "");
    assert.match(await page.textContent("#trend-samples"), /3\/73/);
    assert.doesNotMatch(await page.textContent("#trend-note"), /moyenne/i);
    await page.click("#clear");
    await upload("52");
    await page.selectOption("#trend-unit", "month");
    await button.press("Enter");
    assert.equal(await page.isChecked("#trend-paired"), false);
    assert.deepEqual(await page.locator(".trend-reading strong").allTextContents(), ["52 ms · 1/2", "70 ms · 1/2"]);
    assert.equal(await page.locator("#trend-charts canvas").count(), 2);
    assert.match(await page.textContent("#trend-overlap"), /0 nuit/);
    assert.match(await page.textContent("#trend-note"), /aucune nuit/i);
    assert.equal(await page.isVisible("#trend-compare"), false);
    await page.selectOption("#trend-second", "sleep");
    assert.equal(await page.isVisible("#trend-compare"), true);
    assert.equal(await page.textContent("#trend-samples"), "");
    await page.click("#clear");
  });
}

// The last segment can cover only a few days even when the reader selected several months.
for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " opens the highest five-minute reading in the whole selection or just the selected group", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 568 } });
    page.setDefaultTimeout(6000);
    const data = ["day;type;bedtime_start;bedtime_end;total_sleep_duration;average_hrv;hrv"];
    for (const [day, mean, peak] of [
      ["2025-10-01", 50, 139], ["2025-10-02", 55, 139], ["2026-01-03", 52, 139],
      ["2026-05-01", "", 171], ["2026-06-30", 43, 61],
    ]) {
      // An all-UTC export can show a time zone notice instead of opening Trends on another device.
      const start = day + "T00:00:00+01:00";
      const hrv = JSON.stringify({ timestamp: start, interval: 300, items: [50, peak, peak, 41] });
      data.push([day, "long_sleep", start, day + "T00:20:00+01:00", 1200, mean, hrv].join(";"));
    }
    await page.goto(viewer.href + "?lang=en#sleep-trends");
    await page.setInputFiles("#picker", { name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(data.join("\n")) });
    const all = page.locator("#trend-range-peak");
    const local = page.locator("#trend-open-peak");
    await page.waitForSelector("#trend-peak-pair");
    await page.locator("#trend-peak-pair").press("Enter");
    assert.equal(await page.inputValue("#trend-unit"), "week");
    for (const id of ["#trend-range-peak", "#trend-open-peak"]) {
      await page.locator(id).focus();
      assert.ok(await page.locator(id).evaluate(el => {
        const style = getComputedStyle(el);
        const edge = el.getBoundingClientRect().bottom + parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        let next = el.nextElementSibling;
        while (next && !next.getClientRects().length) next = next.nextElementSibling;
        return edge <= next.getBoundingClientRect().top;
      }), id);
    }
    const tied = "Highest HRV for selected nights · 139 ms · Oct 1, 2025 · First of 3 tied nights";
    assert.equal(await all.textContent(), tied);
    assert.match(await local.textContent(), /Jun 29 – Jun 30, 2026 · 61 ms · Jun 30, 2026/);
    await all.press("Enter");
    assert.equal(await page.textContent("#trace-value"), "139 ms");
    assert.equal(await page.textContent("#trace-time"), "00:05:00");
    await page.keyboard.press("Escape");
    assert.ok(await all.evaluate(el => el === document.activeElement));
    assert.match(await local.textContent(), /61 ms/);
    for (const unit of ["day", "month", "year"]) {
      await page.selectOption("#trend-unit", unit);
      assert.equal(await all.textContent(), tied);
    }
    await page.locator("#trend-position").press("Home");
    assert.match(await local.textContent(), /Oct 1 – Dec 31, 2025 · 139 ms .*First of 2 tied nights/);
    await page.uncheck("#trend-paired");
    assert.match(await all.textContent(), /171 ms · May 1, 2026$/);
    await page.selectOption("#trend-days", "sat_sun");
    assert.match(await all.textContent(), /139 ms · Jan 3, 2026$/);
    await page.selectOption("#trend-days", "all");
    await page.selectOption("#trend-unit", "month");
    await page.fill("#trend-first", "2026-05-02");
    assert.match(await all.textContent(), /61 ms · Jun 30, 2026$/);
    await page.click("#language");
    assert.match(await all.textContent(), /VFC maximale des nuits retenues · 61 ms · 30 juin 2026/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.fill("#trend-last", "2026-05-20");
    assert.equal(await all.textContent(), "");
    assert.ok(await all.isHidden());
    await page.fill("#trend-last", "2026-06-30");
    assert.ok(await all.isVisible());
    await page.click("#clear");
    assert.equal(await all.textContent(), "");
    assert.equal(await all.evaluate(el => el.onclick), null);
  });
}
