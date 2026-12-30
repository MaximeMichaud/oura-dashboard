import assert from "node:assert/strict";
import test from "node:test";
import { SleepClock } from "../web/year/sleep-clock.mjs";
import { OuraYear } from "../web/year/summary.mjs";

function history(rows) {
  return OuraYear.collection({ nights: rows.map(([day, bed, wake]) => ({ day, bed, wake, sleep: 25500 })) });
}

test("midnight and each half hour start a new bin in the year of the recorded night", () => {
  const model = history([
    ["2026-12-31", 60, 420], ["2027-01-01", 1439, 420], ["2027-01-02", 0, 449],
    ["2027-02-05", 29, 450], ["2027-02-06", 30, 479], ["2027-05-05", 59, 0],
  ]);
  const clock = SleepClock.summarize(model, 2027);
  assert.equal(clock.bed.bins.length, 48);
  assert.deepEqual(clock.bed.bins.slice(0, 3), [2, 2, 0]);
  assert.equal(clock.bed.bins.at(-1), 1);
  assert.deepEqual(clock.bed.peaks, [0, 1]);
  assert.deepEqual(clock.wake.peaks, [14, 15]);
  assert.equal(clock.wake.bins[0], 1);
  assert.equal(clock.wake.total, 5);
  assert.equal(clock.bed.total, 5);
  assert.equal(clock.max, 2);
  assert.equal(SleepClock.range(0), "00:00–00:29");
  assert.equal(SleepClock.range(47), "23:30–23:59");
});

test("each time has its own denominator and no graph is inferred from duration", () => {
  const model = history([
    ["2026-01-02", 1320, null], ["2026-01-03", 1331, 450], ["2026-01-04", 1330, 422],
    ["2026-01-05", null, null], ["2027-01-01", 0, null], ["2028-01-01", null, null],
  ]);
  const { bed, wake, max } = SleepClock.summarize(model, 2026);
  assert.equal(max, 3);
  assert.deepEqual(bed.peaks, [44]);
  assert.deepEqual(wake.peaks, [14, 15]);
  assert.equal(bed.total, 3);
  assert.equal(wake.total, 2);
  assert.deepEqual(SleepClock.summarize(model, 2027).wake.peaks, []);
  assert.equal(SleepClock.summarize(model, 2028), null);
  assert.equal(SleepClock.summarize(model, 2029), null);
});

test("a clock has no dates, ordering or ungrouped readings and does not choose between ties", () => {
  const rows = Array.from({ length: 48 }, (_, i) => [
    new Date(Date.UTC(2028, 1, i + 1)).toISOString().slice(0, 10), i * 30 + 1, 1439 - i * 30,
  ]);
  const b = SleepClock.summarize(history(rows), 2028);
  assert.deepEqual(Object.keys(b).sort(), ["bed", "max", "wake"]);
  assert.deepEqual(Object.keys(b.bed).sort(), ["bins", "peaks", "total"]);
  assert.deepEqual(b.bed.bins, Array(48).fill(1));
  assert.equal(b.wake.peaks.length, 48);
  assert.deepEqual(b, SleepClock.summarize(history(rows.map(([day, a, z]) => [day, z, a])), 2028));
});

// A calendar year can have only durations, or only one usable end of the night.
for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " inspects both clocks by half hour, switches report year and clears the drawing", async (t) => {
    const { default: playwright } = await import("playwright");
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 610 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (r) => { if (!/^(?:data|file|blob):/.test(r.url())) errors.push(r.url()); });
    await page.goto(new URL("../streamlit/year/index.html?lang=en#sleep-clock", import.meta.url).href);
    await page.locator("#picker").setInputFiles({
      name: "my-nights.csv", mimeType: "text/csv",
      buffer: Buffer.from([
        "day,sleep_minutes,start_hh_mm,end_hh_mm,viewer_source",
        "2025-11-02,403,,,oura",
        "2026-12-31,415,23:31,,oura",
        "2027-01-01,424,23:59,07:05,oura",
        "2027-01-02,432,00:00,07:29,oura",
        "2027-01-03,412,00:29,07:30,oura",
        "2027-01-04,440,,07:12,oura",
      ].join("\n")),
    });
    await page.waitForSelector("#timing[open] #timing-slot");
    assert.deepEqual(await page.locator("#timing-peaks strong").allTextContents(), ["00:00–00:29", "07:00–07:29"]);
    assert.deepEqual(await page.locator("#timing-peaks span").allTextContents(), ["2 of 3 nights", "3 of 4 nights"]);
    assert.match(await page.innerText("#timing-coverage"), /time in bed.*fall asleep later/);
    const slider = page.locator("#timing-slot");
    await slider.press("ArrowRight");
    assert.match(await slider.getAttribute("aria-valuetext"), /^00:30–00:59, Bedtime · 0 \/ Wake-up · 0$/);
    await slider.press("End");
    assert.match(await page.textContent("#timing-reading"), /^23:30–23:59 · Bedtime · 1/);
    await page.click("#language");
    assert.equal(await slider.inputValue(), "47");
    assert.match(await page.textContent("#timing-reading"), /Coucher · 1/);
    assert.match(await page.innerText("#timing-coverage"), /temps au lit.*endormir plus tard/);
    await page.click("#timing-table summary");
    const rows = page.locator("#timing-counts tr");
    assert.equal(await rows.count(), 48);
    assert.deepEqual(await rows.nth(14).locator("th, td").allTextContents(), ["07:00–07:29", "0", "3"]);
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth), true);
    await page.click("#timing-poster");
    assert.ok(await page.isHidden("#detailed"));
    assert.deepEqual(await page.locator("#print").evaluate((c) => [c.width, c.height]), [1600, 2000]);
    const [file] = await Promise.all([page.waitForEvent("download"), page.click("#save-poster")]);
    assert.equal(file.suggestedFilename(), "oura-sleep-clock-2027.png");
    await page.keyboard.press("Escape");
    await page.selectOption("#timing-year", "2026");
    assert.equal(await page.inputValue("#year"), "2026");
    assert.deepEqual(await page.locator("#timing-peaks strong").allTextContents(), ["23:30–23:59", "Sans horaire"]);
    await page.selectOption("#timing-year", "2025");
    assert.ok(await page.isVisible("#timing-empty"));
    assert.ok(await page.isHidden("#timing-poster"));
    assert.equal(await rows.count(), 0);
    await page.selectOption("#year", "2027");
    assert.equal(await rows.count(), 48);
    await page.click("#clear");
    assert.equal(await rows.count(), 0);
    assert.equal(await page.locator("#timing-chart").evaluate((c) => c.width), 0);
    assert.equal(await page.textContent("#timing-peaks"), "");
    assert.equal(await page.textContent("#timing-coverage"), "");
    assert.equal(await slider.getAttribute("aria-valuetext"), null);
    assert.deepEqual(errors, []);
  });
}
