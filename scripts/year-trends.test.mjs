import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import playwright from "playwright";
import { OuraYear } from "../web/year/summary.mjs";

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
  for (const args of [["year"], ["day", "note"], ["week", "sleep", "2026-02-29"], ["day", "sleep", "2027-01-15"]])
    assert.deepEqual(series(...args), []);
});

const viewer = new URL("../streamlit/year/index.html", import.meta.url);
for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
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
