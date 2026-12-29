import assert from "node:assert/strict";
import test from "node:test";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { OuraYear } from "../web/year/summary.mjs";

const day = (i) => new Date(Date.UTC(2026, 11, 26 + i)).toISOString().slice(0, 10);
const sample = () => Array.from({ length: 14 }, (_, i) => ({
  day: day(i), sleep: i < 7 ? 24000 : 27600, hrv: i === 0 || i === 3 ? null : 40 + i,
  low: i < 3 ? null : 58, rem: null, deep: i < 7 ? 0 : 4500,
  bed: i < 7 ? 1430 : 10, wake: i < 7 ? 400 : 435, steps: i === 0 ? 0 : 1000, sleepScore: 78,
}));
const bounds = [day(0), day(6), day(7), day(13)];
const model = (nights) => OuraYear.collection({ source: "membership", nights });

test("two full weeks across New Year keep the coverage and the clock of each measure", () => {
  const source = model(sample().reverse());
  const { first, second, results } = OuraYear.ranges(source, bounds);
  assert.deepEqual(OuraYear.latestRanges(source, 7), bounds);
  assert.deepEqual(OuraYear.latestRanges(source, 28), [day(-42), day(-15), day(-14), day(13)]);
  assert.equal(first.length, 7);
  assert.equal(second.length, 7);
  const exact = (name) => results.find(({ key }) => key === name);
  assert.equal(exact("sleep").change, 60);
  assert.equal(exact("deep").earlier.median, 0);
  assert.equal(exact("deep").change, 75);
  assert.equal(exact("bed").change, 20);
  assert.equal(exact("wake").change, 35);
  assert.equal(exact("hrv").earlier.count, 5);
  assert.equal(exact("hrv").earlier.median, 44);
  assert.equal(exact("hrv").change, 6);
  assert.equal(exact("low").earlier.count, 4);
  assert.equal(exact("low").change, null);
  assert.equal(exact("rem"), undefined);
  assert.equal(exact("steps").earlier.count, 7);
  assert.equal(exact("sleepScore").change, 0);
});

test("gaps, leap days, partial ranges and dates without measurements retain their calendar span", () => {
  const data = model(["2024-02-29", "2024-03-02", "2026-01-02"].map((day) => ({ day, sleep: 20000 })));
  const { first, second, results } = OuraYear.ranges(data, ["2024-02-01", "2024-02-29", "2026-01-02", "2026-01-02"]);
  assert.equal(first.length, 29);
  assert.equal(second.length, 1);
  assert.deepEqual(first.nights.map((r) => r.day), ["2024-02-29"]);
  assert.deepEqual(second.nights.map((r) => r.day), ["2026-01-02"]);
  assert.equal(results[0].change, null);
  assert.deepEqual(OuraYear.ranges(data, bounds).results, []);
  assert.equal(OuraYear.ranges(data, ["2024-02-01", "2024-03-01", day(1), day(2)]).results[0].selected.count, 0);
});

test("ambiguous bedtimes never become changes, even on well covered weeks", () => {
  const data = sample();
  for (let i = 0; i < 6; i++) data[i].bed = i % 2 ? 600 : 1320;
  data[6].bed = null;
  const result = OuraYear.ranges(model(data), bounds).results.find((r) => r.key === "bed");
  assert.equal(result.ambiguous, true);
  assert.equal(result.change, null);
});

test("invalid, intersecting and reversed date ranges cannot yield a stale comparison", () => {
  const data = model(sample());
  for (const value of [null, [], bounds.slice(1), ["2026-02-29", ...bounds.slice(1)],
    ["1999-12-31", ...bounds.slice(1)], ["", ...bounds.slice(1)]]) {
    assert.deepEqual(OuraYear.ranges(data, value), { error: "dates" });
  }
  assert.deepEqual(OuraYear.ranges(data, [day(4), day(3), day(7), day(9)]), { error: "order" });
  assert.deepEqual(OuraYear.ranges(data, [day(3), day(4), day(7), day(6)]), { error: "order" });
  assert.deepEqual(OuraYear.ranges(data, [day(0), day(7), day(7), day(13)]), { error: "overlap" });
  assert.deepEqual(OuraYear.ranges(data, [day(10), day(11), day(0), day(9)]), { error: "overlap" });
});

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test("invalid edits clear the figures and choices stay out of the saved file in " + engine, async (t) => {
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
      offline: true, timezoneId: "Pacific/Kiritimati", locale: "en-US", viewport: { width: 320, height: 610 },
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (r) => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
    await page.goto(new URL("../streamlit/year/index.html#compare-dates", import.meta.url).href);
    const open = async (rows) => {
      const csv = ["day;type;total_sleep_duration;average_hrv",
        ...rows.map((r) => [r.day, "long_sleep", r.sleep, r.hrv].join(";"))];
      await page.setInputFiles("#picker", {
        name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(csv.join("\n")),
      });
      await page.waitForSelector("#ranges-dialog[open]");
    };
    await open(sample());
    const dates = () => page.locator("#ranges-fields input").evaluateAll((nodes) => nodes.map((n) => n.value));
    const sleep = page.locator('#ranges-table tr[data-measure="sleep"]');
    assert.deepEqual(await dates(), bounds);
    assert.match(await page.textContent("#ranges-first span"), /Dec.*26.*2026.*Jan.*1.*2027/);
    assert.deepEqual(await sleep.locator("b").allTextContents(), ["6 h 40", "7 h 40", "1 h 00 longer"]);
    await page.click("#ranges-audit summary");
    await page.selectOption("#ranges-key", "hrv");
    await page.waitForSelector("#ranges-list time");
    assert.equal(await page.locator("#ranges-list time").count(), 14);
    assert.equal(await page.locator("#ranges-list section div span").first().textContent(), "Missing");
    for (const [value, message] of [["", /four dates/], [day(-2), /after its end/], [day(7), /B must start/]]) {
      await page.fill("#a-end", value);
      assert.match(await page.textContent("#ranges-state"), message);
      assert.equal(await page.isVisible("#ranges-result"), false);
      assert.equal(await page.locator("#ranges-list time, #ranges-table tbody tr").count(), 0);
      assert.equal(await page.textContent("#ranges-first"), "");
      await page.fill("#a-end", day(6));
      assert.equal(await page.inputValue("#ranges-key"), "hrv");
      assert.equal(await page.locator("#ranges-list time").count(), 14);
    }
    await page.click("#ranges-month");
    await page.click("#ranges-next");
    assert.equal(await page.locator("#ranges-list time").first().getAttribute("datetime"), day(-28));
    await page.click("#ranges-prev");
    assert.equal(await page.locator("#ranges-list time").first().getAttribute("datetime"), day(-42));
    await page.click("#ranges-week");
    await page.fill("#a-start", "2026-10-19");
    assert.deepEqual(await sleep.locator("small").allTextContents(), ["7 / 75", "7 / 7"]);
    await page.keyboard.press("Escape");
    await page.waitForSelector("#ranges-dialog[open]", { state: "detached" });
    await page.waitForFunction(() => !document.querySelector("#ranges-table tbody tr"));
    assert.deepEqual(await dates(), ["", "", "", ""]);
    await page.click("#language");
    await page.click("#choose-periods");
    assert.equal(await page.inputValue("#a-start"), "2026-10-19");
    assert.match(await page.textContent("#ranges-first span"), /19.*oct.*2026.*1.*janv.*2027/);
    assert.match(await page.textContent("#ranges-second span"), /2.*janv.*2027.*8.*janv.*2027/);
    assert.equal(await sleep.locator("b").last().textContent(), "1 h 00 de plus");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement.id === "choose-periods");
    await page.click("#export");
    const wait = page.waitForEvent("download");
    await page.click("#save-report");
    const download = await wait;
    const raw = await readFile(await download.path(), "utf8");
    const content = /<template id="oura-year-data">([^<]+)<\/template>/.exec(raw);
    const decoded = Buffer.from(content[1], "base64").toString();
    assert.equal(JSON.parse(decoded).nights.length, 14);
    assert.doesNotMatch(decoded, /2026-10-19|ranges/);
    assert.doesNotMatch(raw, /2026-10-19/);
    await page.click("#clear");
    await open([{ day: "2026-01-20", sleep: 21000 }]);
    assert.equal(await page.inputValue("#b-end"), "2026-01-20");
    assert.equal(await page.inputValue("#a-start"), "2026-01-07");
    assert.equal(await page.locator('#ranges-table tr[data-measure="hrv"]').count(), 0);
    assert.deepEqual(errors, []);
  });
}
