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

test("marked nights have their own denominators, gaps and medians even across years", () => {
  const missing = new Set([5, 7]);
  const source = model(sample().filter((_, i) => !missing.has(i)).reverse());
  const dates = new Set([-1, 1, 5, 6, 8, 9, 11, 12, 12, 14].map(day));
  const result = OuraYear.marked(source, [day(0), day(13)], dates);
  const { first, second, outside } = result;
  assert.deepEqual(first.dates, [0, 2, 3, 4, 7, 10, 13].map(day));
  assert.deepEqual(second.dates, [1, 5, 6, 8, 9, 11, 12].map(day));
  assert.deepEqual([first.length, second.length, outside], [7, 7, 2]);
  assert.deepEqual([first.nights.length, second.nights.length], [6, 6]);
  const metrics = Object.fromEntries(result.results.map((v) => [v.key, v]));
  assert.equal(metrics.sleep.change, 60);
  assert.equal(metrics.deep.earlier.median, 0);
  assert.equal(metrics.deep.change, 75);
  assert.equal(metrics.hrv.earlier.count, 4);
  assert.equal(metrics.hrv.change, null);
  assert.equal(metrics.low.earlier.count, 4);
  assert.equal(metrics.low.change, null);
  assert.equal(metrics.steps.earlier.count, 6);
  assert.equal(metrics.steps.change, 0);
  assert.equal(metrics.bed.change, 20);
  assert.equal(metrics.wake.change, 35);
  assert.equal(Object.hasOwn(metrics, "rem"), false);
  assert.deepEqual([...dates], [-1, 1, 5, 6, 8, 9, 11, 12, 14].map(day));
});

test("a contiguous group and its complement reproduce the two-period comparison exactly", () => {
  const source = model(sample());
  const weeks = OuraYear.ranges(source, bounds);
  const dates = new Set(sample().slice(7).map((n) => n.day));
  const { results } = OuraYear.marked(source, [day(0), day(13)], dates);
  for (const item of results) {
    const ref = weeks.results.find((r) => r.key === item.key);
    assert.equal(item.earlier.median, ref.earlier.median);
    assert.equal(item.selected.median, ref.selected.median);
    assert.equal(item.change, ref.change);
  }
  for (const subset of [new Set(), new Set(source.days.keys()), new Set([day(-1)])]) {
    const blank = OuraYear.marked(source, [day(0), day(13)], subset);
    assert.ok(blank.results.every((r) => r.change === null));
  }
  assert.equal(OuraYear.marked(source, [day(3), day(1)], dates).error, "order");
  assert.equal(OuraYear.marked(source, ["2027-02-29", day(1)], dates).error, "dates");
  const leap = OuraYear.marked(source, ["2028-02-27", "2028-03-01"], new Set(["2028-02-29"]));
  assert.deepEqual(leap.second.dates, ["2028-02-29"]);
  assert.equal(leap.first.length, 3);
  assert.deepEqual(leap.results, []);
});

test("two weeks keep empty last dates entered by hand without moving other presets", () => {
  const minutes = [430, 430, 430, 420, 420, 410, 410, 420, 420, 430, 440, 450];
  const nights = minutes.map((m, i) => ({ day: day(i), sleep: m * 60 }));
  const manual = end => OuraYear.collection({ nights, source: "manual", view: { weekEnd: end } });
  const source = manual(day(13));
  const measured = [day(-2), day(4), day(5), day(11)];
  const compare = (model) => OuraYear.ranges(model, OuraYear.latestRanges(model, 7));
  assert.deepEqual(OuraYear.latestRanges(source, 7), bounds);
  const { first, second, results } = compare(source);
  assert.deepEqual([first.nights.length, second.nights.length, results[0].change], [7, 5, 10]);
  assert.equal(compare(model(nights)).results[0].change, -10);
  for (const end of [day(8), day(18), day(19), "2027-02-29", null]) {
    assert.deepEqual(OuraYear.latestRanges(manual(end), 7), measured);
  }
  assert.deepEqual(OuraYear.latestRanges(manual(day(17)), 7), [day(4), day(10), day(11), day(17)]);
  assert.deepEqual(OuraYear.latestRanges(source, 28), OuraYear.latestRanges(model(nights), 28));
  assert.deepEqual(OuraYear.latestRanges(model(nights), 7), measured);
});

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

test("incompatible median schedules keep both hours without assigning a direction", () => {
  const schedule = (start, end) => model(sample().map((row, i) => ({
    ...row, bed: i < 7 ? 1320 : start, wake: i < 7 ? 300 : end,
  })));
  const split = schedule(540, 1050);
  const marks = new Set(sample().slice(7).map(row => row.day));
  for (const { results } of [OuraYear.ranges(split, bounds), OuraYear.marked(split, [day(0), day(13)], marks)]) {
    const clocks = results.filter(r => OuraYear.isClock(r.key));
    assert.deepEqual(clocks.map(r => [OuraYear.wrap(r.earlier.median), OuraYear.wrap(r.selected.median)]), [[1320, 540], [300, 1050]]);
    assert.ok(clocks.every(r => r.change == null && r.uncertain && !r.ambiguous));
    assert.equal(results.find(r => r.key === "sleep").change, 60);
  }
  const diff = (bed, wake) => OuraYear.ranges(schedule(bed, wake), bounds).results
    .filter(r => OuraYear.isClock(r.key)).map(r => r.change);
  assert.deepEqual(diff(60, 240), [180, -60]);
  assert.deepEqual(diff(540, 1019), [660, 719]);
  // At exactly 12 hours either arc is equally short. The arbitrary cut
  // for that clock must not hide the other clock's unambiguous change.
  assert.deepEqual(diff(540, 1020), [660, null]);
  assert.deepEqual(diff(660, 1020), [-660, null]);
  assert.deepEqual(diff(600, 1019), [null, 719]);
  assert.deepEqual(diff(600, 1021), [null, -719]);
  assert.deepEqual(diff(540, null), [660, null]);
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
  const check = (description, fn) => test(description + " in " + engine, async (t) => {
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
    page.setDefaultTimeout(8500);
    await fn(page, errors);
  });

  check("two manually entered weeks keep their direction, blank dates and counts in the CSV and card", async (page, errors) => {
    await page.clock.setFixedTime(new Date(day(13) + "T02:00:00Z"));
    await page.goto(new URL("../streamlit/year/index.html?lang=en#compare-dates", import.meta.url).href);
    await page.click("#quick-start");
    assert.equal(await page.inputValue("#quick-end"), day(13));
    const fields = page.locator("#quick-rows input");
    const enter = async (values) => {
      for (const [i, minutes] of values.entries()) {
        if (!minutes) continue;
        await fields.nth(i * 2).fill(String(Math.floor(minutes / 60)));
        await fields.nth(i * 2 + 1).fill(String(minutes % 60).padStart(2, "0"));
      }
    };
    await enter([null, null, 450, 440, 430, 420, 420]);
    await page.click("#quick-earlier");
    await enter([410, 410, 420, 420, 430, 430, 430]);
    assert.match(await page.innerText("#quick-change"), /10 min more/);
    await page.click("#quick-view");
    const dates = page.locator("#ranges-fields input");
    const checkWeeks = async () => {
      await dates.last().waitFor();
      assert.deepEqual(await dates.evaluateAll(list => list.map(el => el.value)), bounds);
      assert.equal(await page.getAttribute("#ranges-week", "aria-pressed"), "true");
      assert.match(await page.innerText("#ranges-table"), /5 \/ 7[\s\S]*10 min longer/);
    };
    await checkWeeks();
    await page.click("#ranges-month");
    assert.equal(await page.inputValue("#b-end"), day(11));
    await page.click("#ranges-week");
    await checkWeeks();
    await page.click("#ranges-poster");
    assert.match(await page.innerText("#poster-warning"), /5 of 7 nights.*10 min longer/);
    await page.keyboard.press("Escape");
    await page.click("#ranges-audit summary");
    const [file] = await Promise.all([page.waitForEvent("download"), page.click("#ranges-csv")]);
    const csv = (await readFile(await file.path(), "utf8")).trim().split(/\r?\n/);
    assert.equal(csv.length, 15);
    assert.deepEqual(csv.slice(-2), [day(12) + ",B,", day(13) + ",B,"]);
    await page.keyboard.press("Escape");
    assert.match(await page.innerText("#change"), /10 min more/);
    await page.click("#export");
    const [saved] = await Promise.all([page.waitForEvent("download"), page.click("#save-report")]);
    const buffer = await readFile(await saved.path());
    await page.goto(new URL("../streamlit/year/index.html?lang=en#reopen", import.meta.url).href);
    await page.setInputFiles("#picker", { name: "private.html", mimeType: "text/html", buffer });
    await page.click("#choose-periods");
    await checkWeeks();
    await page.keyboard.press("Escape");

    const changeEnd = async (end) => {
      await page.click("#quick-edit");
      await page.fill("#quick-end", end);
      await page.click("#quick-apply");
      await page.click("#quick-view");
      await page.click("#choose-periods");
      await dates.last().waitFor();
    };
    await changeEnd(day(12));
    assert.deepEqual(await dates.evaluateAll(list => list.map(el => el.value)), [day(-1), day(5), day(6), day(12)]);
    await page.fill("#a-start", day(-2));
    await page.keyboard.press("Escape");
    await changeEnd(day(13));
    assert.deepEqual(await dates.evaluateAll(list => list.map(el => el.value)), [day(-2), day(5), day(6), day(12)]);
    await page.click("#ranges-week");
    await checkWeeks();
    assert.deepEqual(errors, []);
  });

  check("comparison cards show two medians and counts without dates, tag names or night details", async (page, errors) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { value: {
        writeText: async url => { window.lastURL = url; },
      } });
      window.printed = [];
      const draw = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
        if (this.canvas.id === "print") window.printed.push(text);
        return draw.call(this, text, ...args);
      };
    });
    await page.goto(new URL("../streamlit/year/index.html?lang=en#compare-dates", import.meta.url).href);
    const csv = ["day;type;total_sleep_duration;average_hrv",
      ...sample().filter((_, i) => i !== 9).map(r => [r.day, "long_sleep", r.sleep, r.hrv].join(";"))];
    await page.setInputFiles("#picker", {
      name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(csv.join("\n")),
    });
    const poster = page.locator("#ranges-poster");
    const checkCard = async (hash, labels, coverage) => {
      await page.evaluate(() => { window.printed = []; window.lastURL = null; });
      await poster.press("Enter");
      await page.waitForSelector("#poster-dialog[open]");
      assert.equal(await page.isVisible("#detailed"), false);
      const printed = await page.evaluate(() => window.printed);
      assert.deepEqual(printed, [
        "OURA DASHBOARD", "My median sleep",
        labels[0], "6 h 40", coverage[0], labels[1], "7 h 40", coverage[1],
        labels[2], "1 h 00 longer", "One full circle is 24 hours", "maximemichaud.github.io/oura-dashboard/" + hash,
      ]);
      await page.locator("#poster-copy").press("Enter");
      await page.waitForFunction(() => window.lastURL);
      assert.equal(await page.evaluate(() => window.lastURL), "https://maximemichaud.github.io/oura-dashboard/" + hash);
      const [png] = await Promise.all([page.waitForEvent("download"), page.locator("#save-poster").press("Enter")]);
      assert.equal(png.suggestedFilename(), "oura-sleep-comparison.png");
      const bytes = await readFile(await png.path());
      assert.equal(bytes.readUInt32BE(16), 1600);
      assert.equal(bytes.readUInt32BE(20), 2000);
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.getElementById("poster-warning").textContent);
      assert.equal(await page.evaluate(() => document.activeElement.id), "ranges-poster");
      assert.equal(await page.evaluate(() => document.getElementById("print").getContext("2d").getImageData(0, 0, 1, 1).data[0]), 0);
    };
    await checkCard("#compare-dates", ["Earlier period", "Later period", "In the later period"], ["7 of 7 nights", "6 of 7 nights"]);
    await page.fill("#b-end", day(11));
    assert.ok(await poster.isHidden());
    await page.locator("#ranges-week").press("Enter");
    await page.locator("#ranges-marks").press("Enter");
    assert.ok(await poster.isHidden());
    await page.locator("#mark-tags").press("Enter");
    const tags = ["start_day,tag_type_code,custom_name", ...sample().slice(7).map(r => r.day + ",custom,PERSONAL")];
    await page.setInputFiles("#tag-picker", { name: "enhancedtag.csv", mimeType: "text/csv", buffer: Buffer.from(tags.join("\n")) });
    await page.selectOption("#tag-name", { index: 1 });
    await page.selectOption("#tag-when", "0");
    await page.locator("#tag-apply").press("Enter");
    await checkCard("#mark-nights", ["Other nights", "Marked nights", "On marked nights"], ["7 of 8 nights", "6 of 6 nights"]);
    await page.locator("#mark-clear").press("Enter");
    assert.ok(await poster.isHidden());
    assert.deepEqual(errors, []);
  });

  check("minutes for a clock median stay in their own group and skip variable schedules", async (page, errors) => {
    await page.goto(new URL("../streamlit/year/index.html?lang=en#compare-dates", import.meta.url).href);
    const hours = ["23:50", "00:10", "23:59", "", "00:00", "23:55", "00:15",
      "21:00", "09:00", "21:00", "09:00", "21:00", "09:00", "21:00"];
    const rows = hours.map((hour, i) => [
      day(i), "long_sleep", 21600,
      hour && (hour >= "20" ? day(i - 1) : day(i)) + "T" + hour + ":00-05:00",
      hour && day(i) + (hour === "09:00" ? "T17:00" : "T07:00") + ":00-05:00",
    ].join(";"));
    const csv = ["day;type;total_sleep_duration;bedtime_start;bedtime_end", ...rows].join("\n");
    await page.setInputFiles("#picker", { name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await page.click("#ranges-audit summary");
    const minutes = page.locator("#ranges-minutes");
    const pick = key => page.selectOption("#ranges-key", key);
    const save = async () => {
      const [file] = await Promise.all([page.waitForEvent("download"), page.click("#ranges-csv")]);
      return readFile(await file.path(), "utf8");
    };
    assert.ok(await minutes.isHidden());
    await pick("bed");
    assert.ok(await minutes.isVisible());
    assert.ok(!await minutes.isChecked());
    assert.match(await save(), /^day,period,bedtime_hh_mm\r\n/);
    await minutes.check();
    const cells = page.locator('#ranges-table tr[data-measure="bed"] td b');
    assert.deepEqual((await cells.allTextContents()).slice(0, 2), ["00:00", "Varies"]);
    const values = [1430, 1450, 1439, "", 1440, 1435, 1455];
    const expected = ["day,period,bedtime_hh_mm,minutes_for_median",
      ...hours.map((hour, i) => [day(i), i < 7 ? "A" : "B", hour, values[i]].join(",")), ""];
    assert.equal(await save(), expected.join("\r\n"));
    await page.check("#ranges-comma");
    await pick("wake");
    assert.match(await save(), /^day;period;wake_time_hh_mm;minutes_for_median\r\n2026-12-26;A;07:00;1860/);
    await pick("sleep");
    assert.ok(await minutes.isHidden());
    assert.match(await save(), /^day;period;sleep_seconds\r\n/);
    await page.keyboard.press("Escape");
    await page.click("#choose-periods");
    await page.click("#ranges-audit summary");
    await pick("bed");
    assert.ok(!await minutes.isChecked());
    assert.deepEqual(errors, []);
  });

  check("an uncertain clock direction never replaces the measured medians with a false change", async (page, errors) => {
    await page.goto(new URL("../streamlit/year/index.html?lang=en#compare-dates", import.meta.url).href);
    const rows = sample().map(({ day: date, sleep }, i) => [
      date, "long_sleep", sleep,
      (i < 7 ? day(i - 1) + "T22:00" : date + "T09:00") + ":00-05:00",
      date + (i < 7 ? "T05:00" : "T17:30") + ":00-05:00",
    ].join(";"));
    const csv = ["day;type;total_sleep_duration;bedtime_start;bedtime_end", ...rows].join("\n");
    await page.setInputFiles("#picker", { name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await page.waitForSelector("#ranges-direction");
    const cells = key => page.locator('#ranges-table tr[data-measure="' + key + '"] td b').allTextContents();
    assert.deepEqual(await cells("bed"), ["22:00", "09:00", "Unclear direction"]);
    assert.deepEqual(await cells("wake"), ["05:00", "17:30", "Unclear direction"]);
    assert.ok(await page.isHidden("#ranges-clock"));
    await page.fill("#b-end", day(9));
    assert.ok(await page.isHidden("#ranges-direction"));
    assert.equal((await cells("wake"))[2], "Too few readings");
    await page.keyboard.press("Escape");
    await page.locator("#language").press("Enter");
    await page.locator("#choose-periods").press("Enter");
    await page.locator("#ranges-week").press("Enter");
    await page.waitForSelector("#ranges-direction");
    assert.equal((await cells("bed"))[2], "Sens incertain");
    assert.deepEqual(errors, []);
  });

  check("calendar months use every day, keep missing dates and clear on a change of report", async (page, errors) => {
    await page.goto(new URL("../streamlit/year/index.html?lang=en#compare-dates", import.meta.url).href);
    const upload = async months => {
      const csv = ["day,type,total_sleep_duration"];
      for (const [month, first, count, minutes] of months) {
        for (let d = first; d < first + count; d++) {
          csv.push(month + "-" + String(d).padStart(2, "0") + ",long_sleep," + minutes * 60);
        }
      }
      await page.setInputFiles("#picker", { name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(csv.join("\n")) });
      await page.waitForSelector("#ranges-fields");
    };
    await upload([["2024-02", 24, 6, 390], ["2024-04", 1, 7, 420], ["2025-02", 1, 8, 435]]);
    const a = page.locator("#a-month"), b = page.locator("#b-month");
    const choices = () => a.locator("option").evaluateAll(opts => opts.map(o => o.value));
    const values = () => page.locator("#ranges-fields input").evaluateAll(nodes => nodes.map(n => n.value));
    const sleep = page.locator('#ranges-table tr[data-measure="sleep"]');
    assert.deepEqual(await choices(), ["", "2025-02", "2024-04", "2024-02"]);
    await a.selectOption("2024-02");
    await b.selectOption("2025-02");
    assert.deepEqual(await values(), ["2024-02-01", "2024-02-29", "2025-02-01", "2025-02-28"]);
    assert.deepEqual(await sleep.locator("small").allTextContents(), ["6 / 29", "8 / 28"]);
    assert.deepEqual(await sleep.locator("b").allTextContents(), ["6 h 30", "7 h 15", "45 min longer"]);
    await b.selectOption("2024-02");
    assert.match(await page.textContent("#ranges-state"), /B must start after/);
    assert.ok(await page.isHidden("#ranges-result"));
    await b.selectOption("2024-04");
    assert.deepEqual(await sleep.locator("small").allTextContents(), ["6 / 29", "7 / 30"]);
    await page.fill("#a-start", "2024-02-24");
    assert.equal(await a.inputValue(), "");
    assert.equal(await b.inputValue(), "2024-04");
    assert.deepEqual(await sleep.locator("small").allTextContents(), ["6 / 6", "7 / 30"]);
    await page.locator("#ranges-marks").press("Enter");
    await page.locator("#ranges-back").press("Enter");
    assert.equal(await b.inputValue(), "2024-04");
    assert.equal(await a.inputValue(), "");
    assert.ok(await page.locator("#ranges-dialog").evaluate(d => d.scrollWidth <= d.clientWidth));
    await page.locator("#ranges-week").press("Enter");
    assert.equal(await b.inputValue(), "");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.getElementById("b-month").options.length);
    assert.deepEqual(await choices(), []);
    await page.locator("#clear").press("Enter");
    await upload([["2027-01", 1, 10, 458]]);
    assert.deepEqual(await choices(), ["", "2027-01"]);
    assert.deepEqual(errors, []);
  });

  check("invalid edits clear the figures and choices stay out of the saved file", async (page, errors) => {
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

  check("download one measure for every comparison date without leaking tags, the other measures or an old range", async (page, errors) => {
    const url = new URL("../streamlit/year/index.html?lang=en#compare-dates", import.meta.url);
    await page.goto(url.href);
    const records = sample().filter((_, i) => i !== 10).map(r => r.hrv ? { ...r, hrv: r.hrv + 0.5 } : r);
    const csv = ["day;type;total_sleep_duration;average_hrv;deep_sleep_duration;comment",
      ...records.map(row => [row.day, "long_sleep", row.sleep, row.hrv, row.deep, "PRIVATE"].join(";"))];
    await page.setInputFiles("#picker", {
      name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(csv.join("\n")),
    });
    const button = page.locator("#ranges-csv");
    const save = async (heading, rows) => {
      assert.ok(await button.isVisible());
      const [file] = await Promise.all([page.waitForEvent("download"), button.press("Enter")]);
      assert.equal(file.suggestedFilename(), "oura-comparison.csv");
      assert.equal(await readFile(await file.path(), "utf8"), [heading, ...rows, ""].join("\r\n"));
    };
    const review = async key => {
      await page.click("#ranges-audit summary");
      await page.selectOption("#ranges-key", key);
      await page.waitForSelector("#ranges-list time");
    };
    await review("hrv");
    assert.match(await page.innerText("#ranges-export"), /all dates/i);
    const expected = sample().map((r, i) => [r.day, i < 7 ? "A" : "B", i === 10 || r.hrv == null ? null : r.hrv + 0.5].join(","));
    await save("day,period,hrv_ms", expected);
    await page.check("#ranges-comma");
    await save("day;period;hrv_ms", expected.map(row => row.replaceAll(",", ";").replace(".", ",")));
    await page.uncheck("#ranges-comma");
    await page.fill("#a-end", day(2));
    await page.fill("#b-start", day(8));
    await save("day,period,hrv_ms", expected.filter((_, i) => i <= 2 || i >= 8));
    await page.fill("#a-end", day(9));
    assert.ok(await button.isHidden());
    await page.click("#ranges-marks");
    await page.click('#mark-days [data-day="' + day(10) + '"]');
    await page.click('#mark-days [data-day="' + day(9) + '"]');
    await review("deep");
    assert.match(await page.innerText("#ranges-export"), /marked/i);
    const groups = sample().map((r, i) => [r.day, i === 9 || i === 10 ? "B_marked" : "A_other", i === 10 ? null : r.deep].join(","));
    await save("day,group,deep_seconds", groups);
    await page.click('#mark-days [data-day="' + day(9) + '"]');
    groups[9] = groups[9].replace("B_marked", "A_other");
    await save("day,group,deep_seconds", groups);
    await page.check("#ranges-comma");
    await page.keyboard.press("Escape");
    await page.waitForSelector("#ranges-dialog", { state: "hidden" });
    // Closing a dialog hides it before the close event clears its data.
    await page.waitForSelector("#ranges-list time", { state: "detached" });
    assert.equal(await page.textContent("#ranges-export"), "");
    assert.equal(await button.evaluate(node => node.onclick), null);
    assert.equal(await page.isChecked("#ranges-comma"), false);
    assert.deepEqual(errors, []);
  });

  check("keep an unfinished range on the same dates and undo only completed edits", async (page, errors) => {
    await page.goto(new URL("../streamlit/year/index.html#mark-nights", import.meta.url).href);
    await page.setInputFiles("#picker", {
      name: "sleepmodel.csv", mimeType: "text/csv",
      buffer: Buffer.from(["day,type,total_sleep_duration",
        ...Array.from({ length: 40 }, (_, i) => day(i - 34) + ",long_sleep,25200")].join("\n")),
    });
    const pick = (i) => page.locator('#mark-days button[data-day="' + day(i) + '"]').click();
    const start = page.locator("#mark-stretch");
    const undo = page.locator("#mark-undo");
    const count = () => page.textContent("#mark-picked");
    await page.click("#mark-scope summary");
    await start.click();
    await pick(-2);
    await page.click("#mark-recent");
    assert.equal(await start.getAttribute("aria-pressed"), "true");
    assert.match(await page.textContent("#mark-instructions"), /Choose the last date/);
    await pick(4);
    assert.equal(await count(), "7 nights in 7 days");
    assert.equal(await undo.isEnabled(), true);
    await start.click();
    await pick(-16);
    assert.equal(await undo.isDisabled(), true);
    await start.click();
    assert.equal(await count(), "7 nights in 7 days");
    await start.click();
    await pick(1);
    await page.click("#mark-all");
    assert.equal(await start.getAttribute("aria-pressed"), "false");
    assert.equal(await page.textContent("#mark-instructions"), "");
    assert.equal(await count(), "7 nights in 7 days");
    await undo.click();
    assert.equal(await count(), "0 nights in 0 days");
    assert.deepEqual(errors, []);
  });

  check("marked years follow recorded nights without changing the report or forgetting other marks", async (page, errors) => {
    await page.goto(new URL("../streamlit/year/index.html?lang=en#mark-nights", import.meta.url).href);
    const pick = day => page.click('#mark-days [data-day="' + day + '"]');
    const period = page.locator("#mark-year");
    const dates = async () => [await page.inputValue("#mark-from"), await page.inputValue("#mark-through")];
    await page.setInputFiles("#picker", {
      name: "sleepmodel.csv", mimeType: "text/csv",
      buffer: Buffer.from(["day,type,total_sleep_duration",
        "2026-12-31,long_sleep,7200", "2026-01-07,long_sleep,25200",
        "2027-01-02,long_sleep,25200", "2024-02-29,long_sleep,18000",
        "2026-07-01,long_sleep,28800", "2027-01-03,long_sleep,28800"].join("\n")),
    });
    await page.waitForSelector("#mark-panel");
    await pick("2027-01-02");
    await page.click("#mark-scope summary");
    assert.deepEqual(await period.locator("option:enabled").allTextContents(), ["2027", "2026", "2024"]);
    assert.equal(await period.inputValue(), "");
    await period.selectOption("2026");
    assert.deepEqual(await dates(), ["2026-01-07", "2026-12-31"]);
    assert.match(await page.innerText("#mark-outside"), /1$/);
    await pick("2026-12-31");
    assert.match(await page.innerText("#mark-mean"), /5\s*h 40\s*min.*3 nights.*7\s*h 30\s*min.*2 nights/s);
    await page.click("#mark-sheet");
    await page.selectOption("#sheet-format", "csv");
    const [file] = await Promise.all([page.waitForEvent("download"), page.click("#sheet-download")]);
    assert.match(file.suggestedFilename(), /unmarked-2026-01-07-2026-12-31\.csv$/);
    assert.deepEqual((await readFile(await file.path(), "utf8")).trim().split("\n").slice(1)
      .map(line => line.split(",")[0]), ["2026-01-07", "2026-07-01"]);
    await page.fill("#mark-from", "2026-01-08");
    assert.equal(await period.inputValue(), "");
    await period.selectOption("2024");
    assert.deepEqual(await dates(), ["2024-02-29", "2024-02-29"]);
    assert.ok(!await page.isVisible("#mark-sheet"));
    await page.click("#mark-all");
    assert.equal(await period.inputValue(), "");
    assert.equal(await page.innerText("#mark-picked"), "2 nights in 2 days");
    await period.selectOption("2026");
    await page.locator("#mark-through").press("Escape");
    await page.locator("#mark-year option").first().waitFor({ state: "detached" });
    assert.equal(await page.inputValue("#year"), "2027");
    assert.deepEqual(errors, []);
  });

  check("a short marked night can be left out of one spreadsheet without changing the report", async (page, errors) => {
    await page.goto(new URL("../streamlit/year/index.html?lang=en#mark-nights", import.meta.url).href);
    const rows = [[0, 7], [5, 7], [6, 2], [8, 8]];
    await page.setInputFiles("#picker", {
      name: "sleepmodel.csv", mimeType: "text/csv",
      buffer: Buffer.from(["day,type,total_sleep_duration,average_hrv",
        ...rows.map(([i, hours]) => [day(i), "long_sleep", hours * 3600, i === 6 ? 21 : ""].join(","))].join("\n")),
    });
    await page.waitForSelector("#mark-panel");
    const pick = (i) => page.click('#mark-days button[data-day="' + day(i) + '"]');
    const sheet = page.locator("#mark-sheet");
    const mean = page.locator("#mark-mean");
    await pick(7);
    assert.ok(!await sheet.isVisible());
    await pick(6);
    assert.match(await mean.textContent(), /6\s*h.*4 nights.*7\s*h 20\s*min.*3 nights/s);
    // Replay two taps at the same spot as the dialog opens. The control
    // underneath depends on the screen height and the number of readings.
    const selection = await page.evaluate(() => {
      const tap = (id, x) => document.getElementById(id).dispatchEvent(new MouseEvent("click", {
        bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: 440,
      }));
      tap("mark-sheet", 156);
      tap("sheet-sleep", 152);
      const kept = document.getElementById("sheet-sleep").checked;
      tap("sheet-sleep", 152);
      return [kept, document.getElementById("sheet-sleep").checked];
    });
    assert.deepEqual(selection, [true, false]);
    await page.keyboard.press("Escape");
    await sheet.press("Enter");
    assert.ok(await page.isVisible("#sheet-excluded"));
    assert.ok(!await page.isVisible("#sheet-period"));
    assert.ok(!await page.isVisible("#sheet-first"));
    assert.match(await page.textContent("#sheet-sleep-sum"), /22\s*h.*7\s*h 20\s*min/);
    assert.match(await page.textContent("#sheet-excluded"), /1 night\b/);
    assert.equal(await page.locator("#sheet-hrv:enabled").count(), 0);
    await page.selectOption("#sheet-format", "csv");
    await page.focus("#sheet-download");
    const downloading = page.waitForEvent("download");
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    const file = await downloading;
    assert.ok(!await page.isVisible("#sheet-dialog"));
    assert.match(file.suggestedFilename(), /unmarked-2026-12-26-2027-01-03\.csv$/);
    assert.deepEqual((await readFile(await file.path(), "utf8")).trim().split("\n").slice(1)
      .map(line => line.split(",")[0]), [day(0), day(5), day(8)]);
    assert.equal(await page.textContent("#mark-picked"), "1 night in 2 days");
    await page.click("#mark-undo");
    assert.ok(!await sheet.isVisible());
    assert.equal(await mean.textContent(), "");
    await page.keyboard.press("Escape");
    await page.click("#export");
    await page.click("#save-sheet");
    assert.ok(await page.isVisible("#sheet-period"));
    assert.equal(await page.inputValue("#sheet-format"), "xlsx");
    assert.equal(await page.textContent("#sheet-excluded"), "");
    await page.click("#sheet-all");
    assert.match(await page.textContent("#sheet-sleep-sum"), /24\s*h.*6\s*h/);
    assert.equal(await page.locator("#sheet-hrv:enabled").count(), 1);
    await page.keyboard.press("Escape");
    await page.click("#choose-periods");
    await page.waitForSelector("#mark-panel");
    await pick(6);
    await sheet.press("Enter");
    assert.ok(await page.isVisible("#sheet-excluded"));
    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    assert.equal(await page.isVisible("#sheet-dialog"), false);
    await page.waitForFunction(() => !document.querySelector("#sheet-excluded").textContent);
    assert.equal(await page.isVisible("#ranges-dialog"), false);
    await page.click("#choose-periods");
    assert.equal(await page.textContent("#mark-picked"), "0 nights in 0 days");
    assert.deepEqual(errors, []);
  });

  check("choose wake dates across years without copying marks to another report", async (page, errors) => {
    await page.goto(new URL("../streamlit/year/index.html#mark-nights", import.meta.url).href);
    const rows = sample().filter((_, i) => i !== 9);
    const input = {
      name: "sleepmodel.csv", mimeType: "text/csv",
      buffer: Buffer.from(["day,type,total_sleep_duration,average_hrv",
        ...rows.map((r) => [r.day, "long_sleep", r.sleep, r.hrv].join(","))].join("\n")),
    };
    const open = async () => {
      await page.setInputFiles("#picker", input);
      await page.waitForSelector("#mark-panel");
      assert.equal(await page.isVisible("#ranges-result"), false);
      assert.equal(await page.inputValue("#mark-month"), "2027-01");
      assert.equal(await page.textContent("#mark-picked"), "0 nights in 0 days");
    };
    const pick = (i) => page.locator('#mark-days button[data-day="' + day(i) + '"]');
    const focused = () => page.evaluate(() => document.activeElement.dataset.day);
    const change = page.locator('#ranges-table tr[data-measure="sleep"]');
    await open();
    await page.click("#mark-prev");
    await page.click("#mark-stretch");
    await pick(5).click();
    await page.keyboard.press("ArrowRight");
    assert.equal(await focused(), day(6));
    await page.keyboard.press("ArrowRight");
    assert.equal(await focused(), day(7));
    await page.keyboard.press("ArrowDown");
    assert.equal(await focused(), day(7));
    await page.keyboard.press("Enter");
    assert.equal(await page.textContent("#mark-picked"), "3 nights in 3 days");
    assert.equal(await change.locator("b").last().textContent(), "Too few readings");
    await pick(9).click();
    assert.match(await pick(9).getAttribute("aria-label"), /no night/);
    for (const i of [8, 10, 12]) await pick(i).click();
    assert.equal(await page.textContent("#mark-picked"), "6 nights in 7 days");
    assert.equal(await page.textContent("#mark-other"), "7 nights in 7 days");
    assert.deepEqual(await change.locator("b").allTextContents(), ["6 h 40", "7 h 40", "1 h 00 longer"]);
    await page.click("#ranges-audit summary");
    const marked = page.locator("#ranges-list section:last-child");
    await marked.locator("time").first().waitFor({ state: "visible" });
    assert.deepEqual(await marked.locator("time").evaluateAll((list) => list.map((n) => n.dateTime)),
      [5, 6, 7, 8, 9, 10, 12].map(day));
    assert.equal(await marked.locator("span").nth(4).textContent(), "Missing");
    await page.click("#mark-clear");
    assert.equal(await page.locator("#ranges-list time").count(), 0);
    assert.equal(await page.isVisible("#ranges-result"), false);
    await page.click("#mark-undo");
    assert.equal(await page.textContent("#mark-picked"), "6 nights in 7 days");
    await page.click("#mark-scope summary");
    await page.fill("#mark-from", day(7));
    assert.match(await page.textContent("#mark-outside"), /2$/);
    assert.equal(await page.textContent("#mark-picked"), "4 nights in 5 days");
    await page.fill("#mark-through", day(3));
    assert.equal(await page.isVisible("#mark-calendar"), false);
    assert.equal(await page.locator("#ranges-table tbody tr").count(), 0);
    await page.click("#mark-all");
    await page.click("#ranges-back");
    assert.equal(await page.isVisible("#mark-panel"), false);
    assert.equal(await page.isVisible("#ranges-fields"), true);
    await page.click("#ranges-marks");
    assert.equal(await page.textContent("#mark-picked"), "6 nights in 7 days");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#mark-days button"));
    await page.click("#language");
    await page.click("#choose-periods");
    assert.equal(await page.textContent("#mark-picked"), "6 nuits sur 7 jours");
    await page.keyboard.press("Escape");
    await page.click("#export");
    assert.ok(await page.isVisible("#save-marks"));
    assert.match(await page.innerText("#save-marks"), /marques/);
    const started = page.waitForEvent("download");
    await page.click("#save-report");
    const download = await started;
    const text = await readFile(await download.path(), "utf8");
    const data = /<template id="oura-year-data">([^<]+)<\/template>/.exec(text)[1];
    assert.doesNotMatch(Buffer.from(data, "base64").toString(), /marks|marked|2027-01-04/);
    await page.click("#clear");
    await page.click("#language");
    await open();
    await page.keyboard.press("Escape");
    await page.click("#export");
    assert.ok(await page.isVisible("#save-title"));
    assert.ok(await page.isHidden("#save-marks"));
    assert.deepEqual(errors, []);
  });
}
