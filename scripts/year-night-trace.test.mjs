import assert from "node:assert/strict";
import test from "node:test";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { OuraRecords } from "../web/year/records.mjs";
import { NightTrace } from "../web/year/night-trace.mjs";
import { ouraZip, stageMapExample } from "./year-fixtures.mjs";

const start = "2026-12-31T23:30:00+05:45";
const signal = (items, timestamp = start, interval = 300) => JSON.stringify({ timestamp, interval, items });
const day = "2027-01-01";
const night = {
  day, id: "a", type: "long_sleep", bedtime_start: start, bedtime_end: "2027-01-01T00:30:00+05:45",
  total_sleep_duration: 3000, sleep_phase_5_min: "411222233334",
  heart_rate: signal([70, 56, 54, 53, 50, null, 52, 55, 57, 58, 59, 81]),
  hrv: signal([39, 43, 50, 60, 0, 55, 50, 52, 51, 43, 42, 40]),
};
function file(...rows) {
  const keys = [...new Set(rows.flatMap(Object.keys))];
  return new Blob([[keys, ...rows.map((r) => keys.map((k) => r[k]))].map((r) => r.join(";")).join("\n")]);
}
const read = (values) => OuraRecords.read(file({ ...night, ...values }), NightTrace);
const trace = async (values) => (await read(values)).traces.get(day);

test("a clock query follows the file across midnight and leaves absent slots in place", async () => {
  const data = await trace();
  const around = (text) => NightTrace.around(data, text, false);
  const first = around("23:30");
  assert.deepEqual(first.groups[0].slots, [
    { time: "23:30:00", index: 0, value: 70, exact: true },
    { time: "23:35:00", index: 1, value: 56, exact: false },
  ]);
  assert.deepEqual(around("23 h 30"), first);
  assert.deepEqual(around("23h30"), first);
  assert.equal(first.stage, "4");
  assert.equal(around("23:34:59").stage, "4");
  assert.equal(around("23:35").stage, "1");
  const missing = around("2355");
  assert.deepEqual(missing.groups[0].slots.map(s => s.value), [50, null, 52]);
  assert.deepEqual(missing.groups[1].slots.map(s => s.value), [0, 55, 50]);
  assert.equal(missing.groups[0].slots[1].exact, true);
  const midnight = around("0:00");
  assert.equal(midnight.at, 1800);
  assert.deepEqual(midnight, around("000"));
  assert.deepEqual(midnight, around("00:00:00"));
  assert.deepEqual(around("00:01").groups[0].slots.map(s => [s.time, s.exact]), [["00:00:00", false], ["00:05:00", false]]);
  assert.equal(around("00:29:59").groups[0].slots.length, 1);
  for (const time of ["00:30", "23:29:59", "0800"]) assert.equal(around(time).error, "outside");
  for (const time of ["", "0", "02", "00000", "2:5", "230:00", "24:00", "23:60", "23:30:60", "+0020", "12:00 AM"])
    assert.equal(around(time).error, "format");
});

test("time lookup preserves series offsets, the half-open sleep window and elapsed mode", async () => {
  const data = await trace({
    bedtime_start: "2026-12-31T23:30:00.000001+05:45",
    heart_rate: signal([67, 58, 50], "2026-12-31T23:59:59.999999+05:45"),
    hrv: signal([30, 40], "2027-01-01T00:00:00+05:45", 900),
  });
  const atMidnight = NightTrace.around(data, "0000", false);
  assert.equal(atMidnight.at, 1799.999999);
  assert.deepEqual(atMidnight.groups[0].slots.map(s => s.time), ["23:59:59.999999", "00:04:59.999999"]);
  assert.deepEqual(atMidnight.groups[1].slots.map(s => s.exact), [true, false]);
  assert.equal(NightTrace.around(data, "00:30", false).error, "outside");
  assert.equal(NightTrace.around(data, "23:30", false).error, "outside");
  const relative = NightTrace.around(data, "00:30", true);
  assert.equal(relative.time, "+00:30:00");
  assert.equal(relative.groups[0].slots[0].time, "+00:29:59.999998");
  assert.ok(!relative.groups[1].slots[0].exact);
  const long = await trace({ heart_rate: signal([44], null, 1800), hrv: "", sleep_phase_5_min: "4" });
  const near = NightTrace.around(long, "00:15", true);
  assert.equal(near.stage, null);
  assert.equal(near.groups.length, 1);
  assert.equal(near.groups[0].assumed, true);
  assert.equal(near.groups[0].slots[0].time, "+00:00:00");
  assert.deepEqual(NightTrace.around(long, "00:15:01", true).groups[0].slots, []);
});

test("the Oura day wins even when the recorded end is on the other side of New Year", async () => {
  const shift = { ...night, bedtime_start: "2026-12-31T22:00:00-04:00", bedtime_end: "2026-12-31T23:00:00-04:00" };
  const shorter = { ...night, id: "b", total_sleep_duration: 2400 };
  for (const ordered of [[shorter, shift], [shift, shorter]]) {
    const report = await OuraRecords.read(file(...ordered), NightTrace);
    assert.deepEqual([...report.otherEndDates], [[day, "2026-12-31"]]);
    assert.equal(report.nights[0].day, day);
    assert.equal(report.nights[0].wake, 1380);
  }
  const total = await read({ ...shift, heart_rate: "", hrv: "", sleep_phase_5_min: "" });
  assert.equal(total.traces, undefined);
  assert.equal(total.otherEndDates.get(day), "2026-12-31");
  assert.equal((await read({})).otherEndDates, undefined);
  for (const end of ["", "2026-12-31T23:00:00", "2026-12-31T21:00:00-04:00", "2026-12-31T22:25:00-04:00"])
    assert.equal((await read({ ...shift, bedtime_end: end })).otherEndDates, undefined);
  assert.equal((await OuraRecords.read(file(shift))).otherEndDates, undefined);
});

test("the short sleep is still visible on a split Oura day without any time series", async () => {
  const first = { ...night, heart_rate: "", hrv: "", sleep_phase_5_min: "",
    bedtime_start: "2027-01-01T01:00:00-05:00", bedtime_end: "2027-01-01T08:00:00-05:00", total_sleep_duration: 23400 };
  const evening = { ...first, id: "private-id", bedtime_start: "2026-12-31T15:30:00-05:00",
    bedtime_end: "2026-12-31T19:05:00-05:00", total_sleep_duration: 11520 };
  const extra = [{ ...evening, id: "nap", type: "late_nap" }, { ...evening, id: "bad", total_sleep_duration: 0 }];
  for (const rows of [[evening, first], [first, evening]]) {
    const blob = file(...rows, ...extra, { ...evening, comment: "private-comment" });
    const { mainSleeps, ...report } = await OuraRecords.read(blob, NightTrace);
    assert.deepEqual(report, await OuraRecords.read(blob));
    assert.equal(report.nights[0].sleep, 23400);
    assert.equal(report.otherEndDates, undefined);
    assert.deepEqual(mainSleeps.get(day), [
      { sleep: 23400, start: { day, clock: 60 }, end: { day, clock: 480 } },
      { sleep: 11520, start: { day: "2026-12-31", clock: 930 }, end: { day: "2026-12-31", clock: 1145 } },
    ]);
  }
  const cases = [
    ["2026-12-31T14:30:00Z", "2026-12-31T19:00:00Z"],
    ["2026-12-31T15:30:00+00:00", "2026-12-31T19:00:00+00:00"],
    ["2026-12-31T15:30:00", "2026-12-31T19:00:00"],
    ["2026-12-31T19:30:00-05:00", "2026-12-31T19:00:00-05:00"],
    ["2026-12-31T18:30:00-05:00", "2026-12-31T19:00:00-05:00"],
  ];
  for (const [bedtime_start, bedtime_end] of cases) {
    const second = { ...evening, bedtime_start, bedtime_end };
    const group = await OuraRecords.read(file(first, second), NightTrace);
    assert.deepEqual(group.mainSleeps.get(day)[1], { sleep: 11520, start: null, end: null });
    const single = await OuraRecords.read(file(second, { ...first, day: "2027-01-02", bedtime_end: "" }), NightTrace);
    assert.equal(single.otherEndDates, undefined);
  }
});

test("the timeline belongs only to the winning Oura session, outside the export rows", async () => {
  const other = { ...night, id: "b", heart_rate: signal([111]) };
  const nap = { ...night, id: "nap", type: "sleep", total_sleep_duration: 3600 };
  const shorter = { ...other, id: "0", total_sleep_duration: 2400 };
  const rows = [other, nap, shorter, night, { ...night, comment: "Private note" }];
  for (const list of [rows, [...rows].reverse()]) {
    const blob = file(...list);
    const payload = await OuraRecords.read(blob, NightTrace);
    const { traces, mainSleeps, ...daily } = payload;
    assert.equal(mainSleeps.get(day).length, 3);
    assert.deepEqual(daily, await OuraRecords.read(blob));
    assert.deepEqual([...traces.keys()], [day]);
    assert.equal(traces.get(day).pulse.values[0], 70);
    assert.equal(traces.get(day).multiple, true);
    assert.doesNotMatch(JSON.stringify([...traces]), /Private note|2026-12|heart_rate/);
  }
  const noData = { ...night, heart_rate: "", hrv: "", sleep_phase_5_min: "" };
  for (const rows of [[noData, other], [other, noData]]) {
    const { traces } = await OuraRecords.read(file(...rows), NightTrace);
    assert.deepEqual(traces.get(day), { error: "totals", multiple: true });
    assert.equal(NightTrace.latest(traces), null);
  }
  assert.equal((await OuraRecords.read(file(noData, nap), NightTrace)).traces, undefined);
});

test("duplicate summaries survive conflicting timelines in either order, but different totals are unsafe", async () => {
  const next = { ...night, day: "2027-01-02", id: "b" };
  for (const heart_rate of ["", signal([111])]) {
    const copy = { ...night, heart_rate };
    for (const rows of [[night, copy], [copy, night], [copy, night, copy]]) {
      const blob = file(...rows, next);
      const { traces, otherEndDates, ...daily } = await OuraRecords.read(blob, NightTrace);
      assert.deepEqual([...otherEndDates], [[next.day, day]]);
      assert.deepEqual(daily, await OuraRecords.read(blob));
      assert.deepEqual(traces.get(day), { error: "conflict" });
      assert.equal(traces.get(next.day).pulse.values[0], 70);
    }
  }
  for (const changes of [{ total_sleep_duration: 3400 }, { type: "deleted" }, { bedtime_end: "" }]) {
    await assert.rejects(OuraRecords.read(file(night, { ...night, ...changes }), NightTrace), /two different versions/);
  }
});

test("awake edges, exact boundaries, zero, shifted samples and missing points retain their own times", async () => {
  const t = await trace({
    heart_rate: signal([91, 70, null, 55, true, -2, "59", {}, 52, 51, 49, 45, 81, 99], "2026-12-31T17:40:00Z"),
    hrv: signal([0, 15, 48, 37, 21], "2026-12-31T23:37:30+05:45", 900),
  });
  assert.equal(t.length, 3600);
  assert.equal(t.start, 84600);
  assert.equal(t.startOffset, 345);
  assert.deepEqual(t.pulse.values, [70, null, 55, null, null, 59, null, 52, 51, 49, 45, 81]);
  assert.equal(t.pulse.offset, 0);
  assert.equal(t.variability.offset, 450);
  assert.deepEqual(t.variability.values, [0, 15, 48, 37]);
  assert.deepEqual([-1, 0, 299.999, 300, 899, 900, 2100, 3300, 3599, 3600].map((at) => NightTrace.stageAt(t, at)),
    [null, "4", "4", "1", "1", "2", "3", "4", "4", null]);
});

test("prefer fine stages only when they cover sleep and the end as well as five-minute stages", async () => {
  const fine = "4".repeat(10) + "2".repeat(100) + "4".repeat(10);
  assert.equal((await trace({ sleep_phase_30_sec: fine })).phases.step, 30);
  assert.equal((await trace({ sleep_phase_30_sec: fine.slice(0, 110) })).phases.step, 30);
  for (const codes of [fine.slice(0, 109), "2".repeat(20) + "4".repeat(100), "x", "0", "4".repeat(120)]) {
    assert.equal((await trace({ sleep_phase_30_sec: codes })).phases.step, 300);
  }
  const partial = await trace({ sleep_phase_5_min: "421" });
  assert.equal(partial.phases.rank, 3);
  assert.equal(NightTrace.stageAt(partial, 900), null);
  assert.equal(partial.pulse.values.at(-1), 81);
  const short = await trace({ bedtime_end: "2027-01-01T00:26:22+05:45", sleep_phase_5_min: "2222222222224" });
  assert.equal(short.phases.codes, "222222222222");
  assert.equal(short.phases.trimmed, true);
  const last = await trace({ bedtime_end: "2027-01-01T00:26:22+05:45" });
  assert.equal(last.phases.trimmed, false);
  assert.equal(NightTrace.stageAt(short, 3382), null);
});

test("changing offsets do not change elapsed time and the final instant is exclusive", async () => {
  for (const [bed, wake, length] of [
    ["2026-11-01T01:00:00-04:00", "2026-11-01T02:00:00-05:00", 7200],
    ["2026-03-08T01:00:00-05:00", "2026-03-08T03:00:00-04:00", 3600],
  ]) {
    const t = await trace({ bedtime_start: bed, bedtime_end: wake, heart_rate: signal(Array(26).fill(50), bed) });
    assert.equal(t.length, length);
    assert.equal(t.pulse.values.length, length / 300);
    assert.notEqual(t.startOffset, t.endOffset);
  }
});

test("overnight charts accept the same decimal strings as the file reader, with no guessed zeros", async () => {
  const t = await trace({
    heart_rate: signal(["45.75", " ", true, "null", "0", 0, -1, {}, "1e2", "0x42", "4,5", 1e10], start, "300"),
    hrv: signal([0, 0, "12.125"]),
  });
  assert.equal(t.pulse.interval, 300);
  assert.deepEqual(t.pulse.values, [45.75, null, null, null, 0, 0, null, null, 100, null, null, null]);
  assert.deepEqual(t.variability.values, [0, 0, 12.125]);
});

test("a first night in a different year and a broken last series do not hide the most recent usable trace", async () => {
  const sample = {
    ...night, id: "old", day: "2026-12-31",
    bedtime_start: "2026-12-30T23:30:00+05:45", bedtime_end: "2026-12-31T00:30:00+05:45",
    heart_rate: signal([72, 60, null], null), hrv: "",
  };
  const broken = { ...night, bedtime_end: "" };
  for (const csv of [file(sample, broken), file(broken, sample)]) {
    const payload = await OuraRecords.read(csv, NightTrace);
    assert.equal(NightTrace.latest(payload.traces), sample.day);
    assert.equal(NightTrace.latest((await read({})).traces), day);
  }
  assert.equal(NightTrace.latest((await OuraRecords.read(file(broken), NightTrace)).traces), null);
  assert.equal(NightTrace.latest(), null);
});

test("invalid signals cannot drop a night or contaminate the other signals", async () => {
  for (const heart_rate of [
    "{private", "null", "false", "[1,2]", "1", signal(["private"]), signal([true]), signal([9], "unknown"),
    signal(Array(2881).fill(45)), signal([40], start, 0), signal([55], start, 1.5),
    signal([33], "2027-01-01T00:30:00+05:45"), signal([49], "2026-12-29T17:45:00Z"),
  ]) {
    const t = await trace({ heart_rate });
    assert.equal(t.pulse, null);
    assert.deepEqual(t.unread, heart_rate === "null" ? [] : ["pulse"]);
    assert.equal(t.variability.values.at(-1), 40);
    assert.doesNotMatch(JSON.stringify(t), /private/);
  }
  assert.equal((await trace({ heart_rate: signal([56], null) })).pulse.assumed, true);
  assert.equal((await trace({ sleep_phase_5_min: "200", heart_rate: "", hrv: "" })).error, "unreadable");
  for (const bedtime_end of ["", start, "2026-12-31T23:45:00+05:45", "2027-01-02T01:00:00+05:45"]) {
    const payload = await read({ bedtime_end });
    assert.equal(payload.nights[0].sleep, 3000);
    assert.equal(payload.traces.get(day).error, "bounds");
  }
});

test("the selected value is attached to its own instant, including at a stage change", async () => {
  const t = await trace({ heart_rate: signal([60, null, 55], "2026-12-31T23:35:00+05:45") });
  const rows = NightTrace.readings(t, "pulse");
  assert.deepEqual(rows, [
    { at: 300, value: 60, stage: "1" },
    { at: 600, value: null, stage: "1" },
    { at: 900, value: 55, stage: "2" },
  ]);
  assert.deepEqual([0, 300, 449, 451, 600, 900, 901].map((x) => NightTrace.locate(rows, x)), [-1, 0, 0, 1, 1, 2, -1]);
  const runs = NightTrace.runs(t);
  assert.deepEqual(runs[1], { at: 300, end: 900, stage: "1" });
  assert.deepEqual([0, 299, 300, 899, 900, 3600].map((x) => NightTrace.locate(runs, x)), [0, 0, 1, 1, 2, -1]);
});

test("a private CSV contains only the chosen signal, retaining holes, zero and precise offsets", async () => {
  const steps = await trace({
    heart_rate: signal([61, null, 0, 58.4], "2026-12-31T23:50:00.002345+05:45"),
    hrv: JSON.stringify({ interval: 120, items: [0, null, 73] }),
  });
  const rows = [{ day, trace: steps }];
  assert.deepEqual(NightTrace.csv(rows, "pulse").trim().split("\r\n"), [
    "day,elapsed_seconds,local_time,heart_rate_bpm,interval_seconds,assumed_start,multiple_main_sleeps,time_in_bed_seconds",
    "2027-01-01,1200.002345,23:50:00.002345,61,300,0,0,3600",
    "2027-01-01,1500.002345,23:55:00.002345,,300,0,0,3600",
    "2027-01-01,1800.002345,00:00:00.002345,0,300,0,0,3600",
    "2027-01-01,2100.002345,00:05:00.002345,58.4,300,0,0,3600",
  ]);
  const hrv = NightTrace.csv([{ day, trace: { ...steps, multiple: true }, hiddenClocks: true }], "variability");
  assert.deepEqual(hrv.trim().split("\r\n"), [
    "day,elapsed_seconds,local_time,hrv_ms,interval_seconds,assumed_start,multiple_main_sleeps,time_in_bed_seconds",
    "2027-01-01,0,,0,120,1,1,3600", "2027-01-01,120,,,120,1,1,3600", "2027-01-01,240,,73,120,1,1,3600",
  ]);
  assert.equal(NightTrace.csv([{ day, missing: "night" }], "pulse"), null);
});

test("a stage CSV follows the displayed dates and original intervals, keeping the last partial interval", async () => {
  const first = await trace({});
  const last = {
    ...first, length: 95.12345, startOffset: 0, endOffset: 60,
    phases: { codes: "1124", step: 30 }, multiple: true,
  };
  const data = NightTrace.csv([
    { day, trace: first }, { day: "2027-01-02", missing: "clock" },
    { day: "2027-01-03", trace: last, check: true },
  ], "phases").trim().split("\r\n");
  assert.equal(data.length, 17);
  assert.equal(data[0], "day,elapsed_seconds,local_time,stage,duration_seconds,check_stages,multiple_main_sleeps,assumed_start");
  assert.equal(data[1], "2027-01-01,0,23:30:00,awake,300,0,0,1");
  assert.equal(data[7], "2027-01-01,1800,00:00:00,light,300,0,0,1");
  assert.equal(data[9], "2027-01-01,2400,00:10:00,rem,300,0,0,1");
  assert.deepEqual(data.slice(-4), [
    "2027-01-03,0,,deep,30,1,1,1", "2027-01-03,30,,deep,30,1,1,1",
    "2027-01-03,60,,light,30,1,1,1", "2027-01-03,90,,awake,5.12345,1,1,1",
  ]);
});

async function nightBrowser(t, engine) {
  const pw = await import("playwright").catch((e) => {
    if (process.env.CI) throw e;
  });
  if (!pw) {
    t.skip("npm ci --prefix scripts is required");
    return null;
  }
  const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/opt/google/chrome/chrome";
  const browser = await pw[engine].launch({
    headless: true, executablePath: engine === "chromium" && existsSync(chrome) ? chrome : undefined,
  });
  t.after(() => browser.close());
  return browser;
}

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test("explore a night without adding its timeline to a private report in " + engine, async (t) => {
    const browser = await nightBrowser(t, engine);
    if (!browser) return;
    const page = await browser.newPage({
      offline: true, timezoneId: "Pacific/Kiritimati", locale: "en-US", viewport: { width: 320, height: 640 },
    });
    const exportSeries = async (id, name) => {
      const wait = page.waitForEvent("download");
      await page.click(id);
      const file = await wait;
      assert.equal(file.suggestedFilename(), name);
      const content = await readFile(await file.path(), "utf8");
      assert.doesNotMatch(content, /untouched-note|sleepmodel|comment|session_id/);
      return content.trim().split("\r\n");
    };
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (r) => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
    await page.goto(new URL("../streamlit/year/index.html", import.meta.url).href);
    const csv = file({ ...night, comment: "untouched-note" },
      { ...night, day: "2027-01-02", id: "b", heart_rate: "", hrv: "", sleep_phase_5_min: "" });
    await page.setInputFiles("#picker", {
      name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(await csv.arrayBuffer()),
    });
    await page.waitForSelector("#results");
    await page.fill("#date", day);
    await page.click("#open-trace");
    assert.equal(await page.textContent("#trace-value"), "70 bpm");
    assert.equal(await page.textContent("#trace-phase"), "Awake");
    await page.click("#trace-near summary");
    const query = page.locator("#near-time");
    await query.fill("2355");
    await query.press("Enter");
    const chosen = page.locator("#near-point");
    assert.equal(await chosen.evaluate(p => p.firstChild.textContent), "23:55:00 · Light");
    assert.match(await chosen.locator("small").textContent(), /stage times.*bedtime/i);
    assert.deepEqual(await page.locator(".near-exact b").allTextContents(), ["Missing", "55 ms"]);
    await page.locator(".near-exact").last().press("Enter");
    assert.equal(await page.textContent("#trace-value"), "55 ms");
    assert.equal(await page.evaluate(() => document.activeElement.id), "trace-chart");
    await query.fill("00:02");
    await page.click("#near-go");
    assert.equal(await page.locator(".near-exact").count(), 0);
    assert.equal(await page.locator(".near-series button").count(), 4);
    await page.click("#near-list .learn");
    assert.equal(await page.textContent("#trace-value"), "Light");
    await page.click("[data-trace=pulse]");
    assert.match(await page.textContent("#trace-shift"), /00:02:00/);
    await query.fill("00:30");
    assert.equal(await page.locator("#near-list button").count(), 0);
    await query.press("Enter");
    assert.match(await page.textContent("#near-error"), /wake-up/);
    await query.fill("00:04");
    await query.press("Enter");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#near-time").value);
    assert.equal(await page.textContent("#near-list"), "");
    await page.click("#open-trace");
    assert.ok(await query.isHidden());
    const pulseCsv = await exportSeries("#trace-csv", "oura-heart-rate-2027-01-01.csv");
    assert.equal(pulseCsv.length, 13);
    assert.match(await page.textContent("#trace-note strong"), /11 of 12 readings.*1 between readings/);
    assert.equal(pulseCsv[6], "2027-01-01,1500,23:55:00,,300,0,0,3600");
    assert.equal(pulseCsv[7], "2027-01-01,1800,00:00:00,52,300,0,0,3600");
    const chart = page.locator("#trace-chart");
    // A drag must select before release. Vertical movement and cancelled
    // gestures leave the reading alone, even with horizontal drift.
    const dragTimes = await chart.evaluate((plot) => {
      const { left, top, width } = plot.getBoundingClientRect();
      const times = [];
      function send(type, x, y) {
        plot.dispatchEvent(new PointerEvent("pointer" + type, {
          pointerId: 8, pointerType: "touch", isPrimary: true,
          clientX: left + width * x, clientY: top + y,
        }));
        times.push(document.getElementById("trace-time").textContent);
      }
      send("down", .2, 10);
      send("move", .5, 12);
      send("cancel", .5, 12);
      send("move", .25, 12);
      send("down", .3, 10);
      send("move", .3, 45);
      send("move", .8, 52);
      send("up", .8, 52);
      return times;
    });
    assert.deepEqual(dragTimes, ["23:30:00", ...Array(7).fill("00:00:00")]);
    // The last move may be coalesced before release.
    await chart.evaluate((plot) => {
      const { left, top, width } = plot.getBoundingClientRect();
      for (const [type, x] of [["down", .1], ["move", .25], ["up", .75]]) {
        plot.dispatchEvent(new PointerEvent("pointer" + type, {
          pointerId: 9, pointerType: "touch", isPrimary: true,
          clientX: left + width * x, clientY: top + 7,
        }));
      }
    });
    assert.equal(await page.textContent("#trace-time"), "00:15:00");
    await chart.press("End");
    assert.equal(await page.textContent("#trace-time"), "00:25:00");
    assert.equal(await page.textContent("#trace-value"), "81 bpm");
    await page.click("#trace-extremes button:first-child");
    assert.equal(await page.textContent("#trace-value"), "50 bpm");
    assert.equal(await page.textContent("#trace-time"), "23:50:00");
    const hover = page.locator("#trace-hover");
    const plot = await chart.boundingBox();
    const positionAt = (minute, y) => ({ x: 5 + (plot.width - 10) * minute / 60, y });
    const ariaBefore = await chart.getAttribute("aria-valuetext");
    await chart.hover({ position: positionAt(25, 10) });
    assert.match(await hover.innerText(), /23:55:00.*Missing/);
    await chart.hover({ position: positionAt(59, plot.height - 12) });
    assert.match(await hover.innerText(), /≈ 00:25:00.*00:30:00.*Awake/);
    assert.equal(await chart.getAttribute("aria-valuetext"), ariaBefore);
    assert.equal(await page.textContent("#trace-time"), "23:50:00");
    await page.locator("#trace-heading").hover();
    assert.equal(await hover.textContent(), "");
    await page.click("button[data-trace=phases]");
    await page.click("button[data-trace=variability]");
    assert.equal(await page.textContent("#trace-time"), "23:50:00");
    assert.equal(await page.textContent("#trace-value"), "0 ms");
    const hrvCsv = await exportSeries("#trace-csv", "oura-hrv-2027-01-01.csv");
    assert.equal(hrvCsv[5], "2027-01-01,1200,23:50:00,0,300,0,0,3600");
    assert.match(await page.textContent("#trace-note strong"), /12 of 12 readings/);
    assert.match(await page.textContent("#trace-note"), /outside the range/);
    await page.click("button[data-trace=pulse]");
    await chart.press("Home");
    for (let i = 0; i < 5; i++) await chart.press("ArrowRight");
    assert.equal(await page.textContent("#trace-value"), "Missing");
    assert.equal(await page.textContent("#trace-phase"), "Light");
    await page.click("button[data-trace=variability]");
    assert.equal(await page.textContent("#trace-value"), "55 ms");
    await page.click("#trace-prev");
    assert.equal(await page.textContent("#trace-value"), "0 ms");
    await page.click("#trace-rows summary");
    await page.waitForSelector("#trace-rows tbody tr");
    assert.equal(await page.locator("#trace-rows tbody tr").count(), 12);
    await page.locator("#trace-awake").press("Enter");
    assert.equal(await page.inputValue("#trace-stage-filter"), "4");
    assert.ok(await page.locator("#trace-stage-filter").evaluate(f => f === document.activeElement));
    assert.equal(await page.locator("#trace-rows tbody tr").count(), 2);
    await page.click("button[data-trace=variability]");
    await page.click("button[data-trace=phases]");
    assert.equal(await page.textContent("#trace-time"), "≈ 23:45:00 – 00:05:00");
    assert.match(await chart.getAttribute("aria-valuetext"), /Estimated time 23:45:00.*00:05:00/);
    assert.match(await page.textContent("#trace-note"), /stage times.*bedtime/i);
    assert.equal(await page.textContent("#trace-value"), "Light");
    await page.click("#trace-rows summary");
    await page.waitForSelector("#trace-stage-filter", { timeout: 3000 });
    await page.selectOption("#trace-stage-filter", "4");
    const stageRows = page.locator("#trace-rows tbody");
    assert.deepEqual(await stageRows.locator("td").allTextContents(),
      ["≈ 23:30:00", "≈ 23:35:00", "00:05:00", "≈ 00:25:00", "≈ 00:30:00", "00:05:00"]);
    assert.match(await page.textContent("#trace-total"), /Awake.*2 stretches.*00:10:00/);
    assert.equal(await stageRows.locator("[aria-current]").count(), 0);
    await stageRows.locator("button").last().press("Enter");
    assert.equal(await page.textContent("#trace-time"), "≈ 00:25:00 – 00:30:00");
    assert.equal(await stageRows.locator("[aria-current] button").textContent(), "≈ 00:25:00");
    const allPhases = await exportSeries("#trace-csv", "oura-stages-2027-01-01.csv");
    assert.equal(allPhases.length, 13);
    assert.match(await page.textContent("#trace-csv"), /All stages/);
    await page.selectOption("#trace-stage-filter", "1");
    assert.equal(await stageRows.locator("tr").count(), 1);
    assert.deepEqual(await stageRows.locator("td").allTextContents(), ["≈ 23:35:00", "≈ 23:45:00", "00:10:00"]);
    assert.match(await page.textContent("#trace-total"), /Deep.*1 stretch.*00:10:00/);
    await page.click("button[data-trace=variability]");
    assert.equal(await page.textContent("#trace-value"), "40 ms");
    await page.click("#trace-rows summary");
    await page.waitForSelector("#trace-rows tbody");
    assert.ok(await page.isHidden("#trace-stage-filter"));
    assert.equal(await stageRows.locator("tr").count(), 12);
    await page.click("button[data-trace=phases]");
    await page.click("#trace-rows summary");
    await page.waitForSelector("#trace-rows tbody");
    assert.equal(await page.inputValue("#trace-stage-filter"), "");
    assert.equal(await stageRows.locator("tr").count(), 5);
    await page.keyboard.press("Escape");
    await page.waitForSelector("#trace-dialog", { state: "hidden" });
    await page.fill("#date", "2027-01-02");
    await page.waitForSelector("#open-trace", { state: "hidden" });
    assert.match(await page.textContent("#trace-issue"), /totals only/i);
    await page.click("#export");
    assert.ok(await page.isVisible("#trace-private"));
    const wait = page.waitForEvent("download");
    await page.click("#save-report");
    const download = await wait;
    const raw = await readFile(await download.path(), "utf8");
    const content = /<template id="oura-year-data">([^<]+)<\/template>/.exec(raw);
    const saved = JSON.parse(Buffer.from(content[1], "base64").toString());
    assert.equal(saved.nights.length, 2);
    assert.doesNotMatch(JSON.stringify(saved), /trace|pulse|variability|411222233334|untouched-note/);
    assert.doesNotMatch(raw, /411222233334|untouched-note/);
    await download.delete();
    await page.click("#clear");
    assert.equal(await page.textContent("#trace-heading"), "");
    assert.equal(await hover.textContent(), "");
    assert.ok(await page.locator("#trace-awake").evaluate(button => button.hidden));
    assert.equal(await page.locator("#trace-rows tbody").count(), 0);
    const older = {
      ...night, id: "old", day: "2026-12-31",
      bedtime_start: "2026-12-30T23:30:00+05:45", bedtime_end: "2026-12-31T00:30:00+05:45",
      heart_rate: signal([72, 60, null], null), hrv: "",
    };
    const unusable = { ...night, bedtime_end: "" };
    await page.goto(new URL("../streamlit/year/index.html?lang=fr#overnight", import.meta.url).href);
    await page.waitForSelector("#start-trace");
    assert.equal(await page.isVisible("#include-daily"), false);
    assert.equal(await page.isVisible("#quick-start"), false);
    const open = async (blob) => page.setInputFiles("#picker", {
      name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(await blob.arrayBuffer()),
    });
    await page.evaluate(() => {
      const dataTransfer = new DataTransfer();
      for (const name of ["sleepmodel.csv", "dailysleep.csv"]) dataTransfer.items.add(new File(["x"], name));
      document.body.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
    });
    assert.match(await page.textContent("#notice"), /sleepmodel\.csv/);
    assert.doesNotMatch(await page.textContent("#notice"), /scores/i);
    await open(file(older, unusable));
    await page.waitForSelector("#trace-dialog");
    assert.equal(await page.textContent("#trace-value"), "72 bpm");
    assert.match(await page.textContent("#trace-heading"), /2026/);
    assert.match(await page.textContent("#trace-note"), /2 relevés sur 12.*5 min.*10 à la fin/);
    assert.equal(await page.inputValue("#date"), older.day);
    // A touch beyond a truncated series must not leave an unrelated reading on screen.
    await chart.click({ position: { x: (await chart.boundingBox()).width * .8, y: 15 } });
    assert.match(await page.textContent("#trace-shift"), /Aucun créneau.*proche/);
    assert.match(await chart.getAttribute("aria-valuetext"), /Aucun créneau/);
    assert.equal(await page.textContent("#trace-time"), "≈ 23:40:00");
    await chart.press("Home");
    assert.equal(await page.textContent("#trace-shift"), "");
    await page.keyboard.press("Escape");
    await page.waitForSelector("#trace-dialog", { state: "hidden" });
    assert.equal(await page.inputValue("#year"), "2026");
    assert.ok(await page.locator("#open-trace").evaluate((button) => {
      const { top, bottom } = button.getBoundingClientRect();
      return button === document.activeElement && top >= 0 && bottom <= window.innerHeight;
    }), "Closing the direct link leaves focus on a visible button");
    await page.click("#clear");
    await open(file(unusable));
    await page.waitForSelector("#trace-unavailable");
    assert.equal(await page.isVisible("#trace-dialog"), false);
    await page.click("#clear");
    await open(file(night, { ...night, heart_rate: "" }));
    await page.waitForSelector("#trace-issue");
    assert.match(await page.textContent("#trace-issue"), /deux versions/i);
    assert.doesNotMatch(await page.innerText("#trace-unavailable"), /ZIP/i);
    await page.click("#clear");
    await open(file({ ...night, id: "b", heart_rate: signal([100]) }, night));
    await page.waitForSelector("#trace-dialog");
    assert.match(await page.textContent("#trace-note"), /plusieurs sommeils/i);
    await page.keyboard.press("Escape");
    assert.match(await page.textContent("#trace-issue"), /plusieurs sommeils/i);
    await page.click("#clear");
    await open(file({
      ...night, total_sleep_duration: 2200, sleep_phase_5_min: "2".repeat(14),
      heart_rate: signal([70, 70, null, 56, 60, 70, 58, 53, 52, 51, 50, 70]), hrv: signal([10, 20, 30]),
    }));
    await page.waitForSelector("#trace-dialog");
    assert.match(await page.textContent("#trace-note"), /dépassent/);
    assert.match(await page.textContent("#trace-note"), /après le lever/);
    await page.setViewportSize({ width: 866, height: 287 });
    const highest = page.locator("#trace-extremes button:last-child");
    assert.match(await highest.innerText(), /4 fois/);
    await highest.click();
    assert.equal(await page.textContent("#trace-time"), "23:30:00");
    await highest.click();
    assert.equal(await page.textContent("#trace-time"), "23:35:00");
    const visible = () => page.evaluate(() => {
      const box = (id) => document.getElementById("trace-" + id).getBoundingClientRect();
      const dialog = box("dialog");
      return box("readout").top >= dialog.top && box("controls").bottom <= dialog.bottom;
    });
    assert.ok(await visible());
    await page.setViewportSize({ width: 568, height: 320 });
    await highest.click();
    assert.ok(await visible());
    await chart.press("End");
    await page.click("button[data-trace=variability]");
    assert.equal(await page.textContent("#trace-time"), "23:40:00");
    assert.match(await page.textContent("#trace-shift"), /00:25:00/);
    assert.match(await page.textContent("#trace-note"), /partie de la nuit/);
    for (const key of ["ArrowRight", "ArrowUp", "End"]) {
      await chart.press(key);
      assert.match(await page.textContent("#trace-shift"), /00:25:00/);
    }
    await page.click("button[data-trace=pulse]");
    assert.equal(await page.textContent("#trace-time"), "00:25:00");
    assert.equal(await page.textContent("#trace-shift"), "");
    await page.keyboard.press("Escape");
    await page.click("#clear");
    await open(file({ ...night, heart_rate: signal([54, 48, 63], null), hrv: signal([32, 44]) }));
    await page.waitForSelector("#trace-dialog");
    const lowest = page.locator("#trace-extremes button:first-child");
    assert.equal(await lowest.innerText(), "Minimum · 48 bpm · ≈ 23:35:00");
    await lowest.click();
    assert.equal(await page.textContent("#trace-time"), "≈ 23:35:00");
    assert.match(await chart.getAttribute("aria-valuetext"), /heure estimée/i);
    assert.match(await page.textContent("#trace-note"), /estimées/);
    await page.click("#trace-rows summary");
    assert.equal(await page.locator("#trace-rows tbody button").nth(1).innerText(), "≈ 23:35:00");
    await page.click("button[data-trace=variability]");
    assert.equal(await page.textContent("#trace-time"), "23:35:00");
    assert.doesNotMatch(await lowest.innerText(), /≈/);
    assert.doesNotMatch(await chart.getAttribute("aria-valuetext"), /estimée/);
    await page.keyboard.press("Escape");
    await page.click("#clear");
    await open(file({ ...night, hrv: signal([45], "2026-12-31T23:35:00.4+05:45") }));
    await page.waitForSelector("#trace-dialog");
    await chart.press("Home");
    await page.click("button[data-trace=variability]");
    for (const key of ["ArrowLeft", "ArrowDown", "Home"]) {
      await chart.press(key);
      assert.match(await page.textContent("#trace-shift"), /23:30:00/);
    }
    await page.click("button[data-trace=pulse]");
    assert.equal(await page.textContent("#trace-time"), "23:30:00");
    await chart.press("ArrowRight");
    await page.click("button[data-trace=variability]");
    assert.equal(await page.textContent("#trace-time"), "23:35:00");
    assert.match(await page.textContent("#trace-shift"), /même seconde/);
    await page.keyboard.press("Escape");
    await page.click("#clear");
    await page.setViewportSize({ width: 320, height: 640 });
    await open(file({ ...night, bedtime_start: start.replace("00+", "00.500+"),
      bedtime_end: "2027-01-01T00:30:00.500+05:45" }));
    await page.waitForSelector("#trace-dialog");
    assert.match(await page.textContent("#trace-clock"), /23:30:00\.5 .*00:30:00\.5/);
    await page.keyboard.press("Escape");
    await page.click("#clear");
    assert.match(await page.textContent("#drop"), /sleepmodel\.csv/);
    await page.click("#start-trace a");
    await page.waitForSelector("#start-year");
    assert.ok(await page.isVisible("#quick-start"));
    await page.click("#trace-start");
    await page.waitForSelector("#start-trace");
    assert.equal(await page.isVisible("#trace-start"), false);
    await page.click("#start-trace a");
    await page.waitForSelector("#start-year");
    await open(file(night));
    await page.waitForSelector("#results");
    assert.equal(await page.isVisible("#trace-dialog"), false);
    assert.equal(await page.isVisible("#trace-unavailable"), false);
    const fraction = {
      ...night, bedtime_start: "2026-12-31T23:30:00.100000+05:45", hrv: "",
      heart_rate: signal([59, 61], "2026-12-31T23:35:00+05:45"),
    };
    await page.click("#clear");
    await open(file(fraction));
    await page.click("#open-trace");
    assert.equal(await page.textContent("#trace-time"), "23:35:00");
    assert.equal(await page.textContent("#trace-phase"), "Éveil");
    assert.match(await page.textContent("#trace-clock"), /00:30:00/);
    await page.keyboard.press("Escape");
    assert.ok(await page.isHidden("#open-map"));
    // Keep all page changes in the subtest queue from here on. Node 24.0-24.2
    // can resume the parent before the child finishes navigating.
    await t.test("show the recorded end beside its Oura date without moving a watch comparison", async () => {
      for (const lang of ["en", "fr"]) {
        const href = new URL("../streamlit/year/index.html?lang=" + lang, import.meta.url).href;
        await page.goto(href);
        const shift = file({
          ...night, bedtime_start: "2026-12-31T22:00:00-04:00", bedtime_end: "2026-12-31T23:00:00-04:00",
          heart_rate: "", hrv: "",
        });
        await page.setInputFiles("#picker", ouraZip({ "sleepmodel.csv": await shift.text() }));
        await page.waitForSelector("#results");
        const end = lang === "fr" ? /31 déc\. 2026/ : /Dec 31, 2026/;
        assert.equal(await page.inputValue("#date"), day);
        assert.match(await page.textContent("#selected"), end);
        const picked = page.locator("#night-picks button");
        assert.equal(await picked.locator("time").getAttribute("datetime"), day);
        assert.match(await picked.locator("small").textContent(), end);
        await page.fill("#date", "2026-12-31");
        for (const next of [lang === "en" ? "fr" : "en", lang]) {
          await page.click("#language");
          assert.equal(await page.inputValue("#date"), "2026-12-31");
          assert.match(await page.textContent("#selected"), next === "fr" ? /Aucune nuit/ : /No nights/);
          assert.match(await page.textContent("#sleep-links"), next === "fr" ? /Fin le/ : /Ended on/);
        }
        await page.click("#sleep-links button");
        assert.equal(await page.inputValue("#date"), day);
        assert.ok(await page.isHidden("#main-sleeps"));
        await page.click("#open-trace");
        await page.waitForSelector("#trace-clock");
        assert.match(await page.textContent("#trace-clock"), end);
        assert.match(await page.textContent("#trace-heading"), /2027/);
        assert.match(await page.textContent("#trace-clock"), /22:00:00.*23:00:00/);
        await page.keyboard.press("Escape");
        await page.click("#source-title");
        await page.setInputFiles("#device-file", {
          name: "watch.csv", mimeType: "text/csv", buffer: Buffer.from("day,sleep_minutes\n2026-12-31,120\n2027-01-01,70"),
        });
        await page.waitForSelector("#source-check");
        assert.match(await page.textContent("#source-check"), /Oura/);
        const row = page.locator("#source-rows tr");
        assert.equal(await row.count(), 1);
        assert.match(await row.locator("td").first().innerText(), end);
        assert.match(await row.locator("td").last().textContent(), /\+20 min/);
        const exportReady = page.waitForEvent("download");
        await page.click("#source-download");
        const comparison = await exportReady;
        const csv = await readFile(await comparison.path(), "utf8");
        assert.deepEqual(csv.trimEnd().split("\n").slice(1), ["2027-01-01,3000,4200,1200"]);
        await comparison.delete();
        await page.click("#export");
        const pending = page.waitForEvent("download");
        await page.click("#save-report");
        const copy = await pending;
        const html = await readFile(await copy.path(), "utf8");
        const encoded = /<template id="oura-year-data">([^<]+)<\/template>/.exec(html)[1];
        const data = JSON.parse(Buffer.from(encoded, "base64").toString());
        assert.equal(data.nights[0].day, day);
        assert.doesNotMatch(JSON.stringify(data), /2026-12-31|otherEndDates/);
        await copy.delete();
        await page.click("#clear");
        for (const id of ["selected", "trace-clock", "source-rows", "source-check", "night-picks"])
          assert.equal(await page.textContent("#" + id), "");
      }
    });
    await t.test("find an excluded evening sleep from its end date even without a timeline", async () => {
      const main = { ...night, heart_rate: "", hrv: "", sleep_phase_5_min: "",
        bedtime_start: "2027-01-01T01:00:00-05:00", bedtime_end: "2027-01-01T08:00:00-05:00", total_sleep_duration: 23400 };
      const split = file(
        { ...main, id: "evening", comment: "undisclosed", total_sleep_duration: 11520,
          bedtime_start: "2026-12-31T15:30:00-05:00", bedtime_end: "2026-12-31T19:05:00-05:00" },
        { ...main, id: "older", day: "2026-12-30", bedtime_start: "", bedtime_end: "" },
        main,
      );
      for (const lang of ["en", "fr"]) {
        await page.goto(new URL("../streamlit/year/index.html?lang=" + lang, import.meta.url).href);
        await open(split);
        await page.waitForSelector("#results");
        await page.fill("#date", "2026-12-31");
        assert.match(await page.textContent("#selected"), /No reading|Sans relevé/);
        assert.match(await page.textContent("#sleep-links"), /Excluded sleep.*2027|Sommeil écarté.*2027/);
        assert.ok(await page.isHidden("#main-sleeps"));
        await page.locator("#sleep-links button").press("Enter");
        assert.equal(await page.inputValue("#date"), day);
        assert.equal(await page.evaluate(() => document.activeElement.id), "date");
        assert.match(await page.textContent("#selected"), /6 h 30/);
        assert.doesNotMatch(await page.textContent("#selected"), /2026/);
        assert.ok(await page.isHidden("#open-trace"));
        assert.ok(await page.isHidden("#sleep-links"));
        assert.equal(await page.locator("#main-sleeps").evaluate((box) => box.open), true);
        const rows = page.locator("#main-ranges li");
        assert.equal(await rows.count(), 2);
        assert.match(await rows.first().innerText(), /6\s*h\s*30\s*min.*01:00.*08:00/s);
        assert.match(await rows.last().innerText(), /3\s*h\s*12\s*min.*2026.*15:30.*19:05/s);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.click("#export");
        const waiting = page.waitForEvent("download");
        await page.click("#save-report");
        const saved = await waiting;
        const html = await readFile(await saved.path(), "utf8");
        const encoded = /<template id="oura-year-data">([^<]+)<\/template>/.exec(html)[1];
        const data = JSON.parse(Buffer.from(encoded, "base64").toString());
        assert.deepEqual(data.nights.map((n) => n.sleep), [23400, 23400]);
        assert.doesNotMatch(JSON.stringify(data), /11520|2026-12-31|mainSleeps|endsOn|undisclosed/);
        await saved.delete();
        await page.click("#clear");
        for (const id of ["main-ranges", "main-count", "main-choice", "sleep-links"])
          assert.equal(await page.textContent("#" + id), "");
        assert.doesNotMatch(await page.locator("#main-sleeps").evaluate((box) => box.outerHTML), /2026|2027/);
      }
    });

    await t.test("browse the same overnight series across New Year without changing the report", async () => {
      const href = new URL("../streamlit/year/index.html?lang=en#overnight", import.meta.url).href;
      await page.goto(href);
      const next = {
        ...night, id: "latest", day: "2027-01-03",
        bedtime_start: "2027-01-02T23:30:00+05:45", bedtime_end: "2027-01-03T00:30:00+05:45",
        heart_rate: signal([67, 63], null), hrv: signal([44, 50], null),
      };
      const input = file({ ...older, hrv: signal([99], null) }, next, { ...night, hrv: "" });
      await page.setInputFiles("#picker", ouraZip({ "sleepmodel.csv": await input.text() }));
      const previous = page.locator("#trace-earlier");
      const later = page.locator("#trace-later");
      await previous.waitFor();
      assert.ok(await later.isDisabled());
      assert.match(await previous.getAttribute("aria-label"), /Heart rate.*Jan 1, 2027/);
      await page.click("[data-trace=variability]");
      assert.match(await previous.getAttribute("aria-label"), /HRV.*Dec 31, 2026/);
      await page.click("#trace-near summary");
      await page.fill("#near-time", "2330");
      await page.click("#near-go");
      assert.equal(await page.locator(".near-exact b").first().textContent(), "67 bpm");
      await previous.press("Enter");
      assert.ok(await previous.isDisabled());
      assert.equal(await page.evaluate(() => document.activeElement.id), "trace-heading");
      assert.equal(await page.textContent("#trace-heading"), "Dec 31, 2026");
      assert.equal(await page.textContent("#trace-value"), "99 ms");
      assert.match(await page.textContent("#trace-skip"), /HRV.*2 days/);
      assert.ok(await page.isHidden("#near-time"));
      assert.equal(await page.inputValue("#near-time"), "");
      assert.equal(await page.textContent("#near-list"), "");
      const readings = await exportSeries("#trace-csv", "oura-hrv-2026-12-31.csv");
      assert.equal(readings.length, 2);
      assert.match(readings[1], /^2026-12-31,0,23:30:00,99,/);
      await page.click("[data-trace=phases]");
      assert.ok(await page.isHidden("#trace-skip"));
      await later.press("Enter");
      assert.equal(await page.textContent("#trace-heading"), "Jan 1, 2027");
      assert.equal(await page.textContent("#trace-value"), "Awake");
      assert.ok(await page.isHidden("#trace-skip"));
      assert.equal(await page.inputValue("#date"), next.day);
      assert.equal(page.url(), href);
      await page.click("#trace-map");
      await page.waitForSelector("#map-dialog[open]");
      assert.equal(await page.inputValue("#map-end"), day);
      await page.keyboard.press("Escape");
      assert.equal(await page.inputValue("#date"), next.day);
      await page.click("#clear");
      assert.doesNotMatch(await page.locator("#trace-dialog").evaluate(el => el.outerHTML), /2026|2027|99 ms/);
      await page.setInputFiles("#picker", ouraZip({ "sleepmodel.csv": await file(night).text() }));
      await page.waitForSelector("#trace-dialog[open]");
      assert.ok(await page.isHidden("#trace-browse"));
      assert.ok(await later.isDisabled());
      assert.ok(await previous.isDisabled());
      // Reusing the same fragment can keep the current report open.
      await page.goto("about:blank");
    });

    await t.test("follow a stage from a two-week comparison to its night and back", async () => {
      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto(new URL("../streamlit/year/index.html?lang=en#overnight", import.meta.url).href);
      const timeline = stageMapExample("2027-01-05").toString();
      await page.setInputFiles("#picker", ouraZip({ "sleepmodel.csv": timeline }));
      await page.click("#trace-map");
      await page.waitForSelector("#map-dialog");
      assert.equal(await page.inputValue("#map-end"), "2027-01-05");
      assert.equal(await page.locator("#map-list .map-grid").count(), 14);
      const slider = page.locator("#map-slider");
      await slider.fill("7200");
      assert.equal(await page.textContent("#map-instant"), "+2:00");
      assert.equal(await page.textContent("#map-coverage"), "Stage recorded on 12 of 14 dates");
      assert.deepEqual(await page.locator("#map-counts span").allTextContents(),
        ["Deep 1", "Light 5", "REM 6", "Awake 0"]);
      const phases = await page.locator("#map-list .map-grid > span:last-child").allTextContents();
      assert.equal(phases[3], "No night");
      assert.equal(phases[7], "No stages");
      assert.match(await page.textContent("#map-summary"), /stage times.*bedtime/i);
      const stages = await exportSeries("#map-csv", "oura-stages-2026-12-23_2027-01-05.csv");
      const groups = new Map();
      assert.ok(stages[0].endsWith(",assumed_start"));
      for (const row of stages.slice(1)) {
        assert.ok(row.endsWith(",1"));
        const [day, elapsed, clock, stage, seconds] = row.split(",");
        const codes = groups.get(day) ?? "";
        assert.equal(Number(elapsed), codes.length * 300);
        assert.equal(seconds, "300");
        assert.match(clock, /^\d\d:\d\d:\d\d$/);
        groups.set(day, codes + { deep: 1, light: 2, rem: 3, awake: 4 }[stage]);
      }
      assert.equal(groups.size, 12);
      for (const input of timeline.split("\n").slice(1)) {
        const fields = input.split(";");
        assert.equal(groups.get(fields[0]) ?? "", fields.at(-1));
      }
      await slider.press("ArrowRight");
      assert.equal(await slider.getAttribute("aria-valuetext"), "+2:00:30");
      const lastNight = page.locator("#map-list button").last();
      await lastNight.press("Enter");
      assert.equal(await page.textContent("#trace-heading"), "Jan 5, 2027");
      assert.equal(await page.textContent("#trace-value"), "REM");
      assert.equal(await page.textContent("#trace-time"), "≈ 02:20:00 – 02:40:00");
      const single = await exportSeries("#trace-csv", "oura-stages-2027-01-05.csv");
      assert.deepEqual(single.slice(1), stages.filter((row) => row.startsWith("2027-01-05,")));
      assert.equal(await page.textContent("#trace-shift"), "");
      assert.ok(await page.isHidden("#trace-map"));
      await page.keyboard.press("Escape");
      await page.waitForSelector("#trace-dialog", { state: "hidden" });
      assert.ok(await page.isVisible("#map-dialog"));
      assert.equal(await slider.inputValue(), "7230");
      await page.click("#map-options summary");
      await page.selectOption("#map-mode", "clock");
      await slider.fill("37800");
      assert.equal(await page.textContent("#map-instant"), "22:30");
      assert.equal(await page.locator("#map-list button:enabled").count(), 1);
      assert.ok(await lastNight.isDisabled());
      assert.equal(await page.textContent("#map-counts span:last-child"), "Awake 1");
      await page.selectOption("#map-days", "7");
      await page.click("#map-prev");
      assert.equal(await page.inputValue("#map-end"), "2026-12-29");
      assert.equal(await page.locator("#map-list .map-grid").count(), 7);
      await page.click("#map-next");
      assert.equal(await page.inputValue("#map-end"), "2027-01-05");
      await page.fill("#map-end", "2026-12-22");
      assert.ok(await page.isVisible("#map-error"));
      assert.ok(await page.isHidden("#map-result"));
      assert.equal(await page.locator("#map-list canvas").count(), 0);
      await page.fill("#map-end", "2027-01-05");
      await page.selectOption("#map-days", "28");
      assert.equal(await page.locator("#map-list .map-grid").count(), 14);
      await page.click("#map-dialog .close");
      await page.click("#open-map");
      assert.equal(await page.inputValue("#map-mode"), "elapsed");
      assert.equal(await page.inputValue("#map-days"), "14");
      await page.keyboard.press("Escape");
      await page.waitForSelector("#map-dialog", { state: "hidden" });
      await page.click("#tools");
      await page.fill("#tool-filter", "phases de plusieurs nuits");
      await page.click('#tools-list [data-tool="stages"]');
      await page.waitForSelector("#map-dialog[open]");
      await page.keyboard.press("Escape");
      await page.click("#export");
      const ready = page.waitForEvent("download");
      await page.click("#save-report");
      const report = await ready;
      const raw = await readFile(await report.path(), "utf8");
      const encoded = /<template id="oura-year-data">([^<]+)<\/template>/.exec(raw)[1];
      const decoded = Buffer.from(encoded, "base64").toString();
      assert.equal(JSON.parse(decoded).nights.length, 13);
      assert.doesNotMatch(decoded, /trace|stages|map-slider|phases/);
      for (const row of timeline.split("\n").slice(1)) {
        const codes = row.split(";").at(-1);
        if (codes) assert.ok(!decoded.includes(codes) && !raw.includes(codes));
      }
      await report.delete();
      await page.click("#clear");
      await page.goto(new URL("../streamlit/year/index.html?lang=fr#reopen", import.meta.url).href);
      await page.waitForSelector("#start-report");
      await page.setInputFiles("#picker", { name: "saved.html", mimeType: "text/html", buffer: Buffer.from(raw) });
      await page.waitForSelector("#results");
      await page.click("#tools");
      for (const [q, end] of [["phases", "#sleep-stages"], ["détail d’une nuit", "#overnight"]]) {
        await page.fill("#tool-filter", q);
        assert.equal(await page.locator("#tools-list [data-tool]:visible").count(), 0);
        const link = page.locator("#tool-home");
        assert.ok(await link.isVisible());
        assert.equal(new URL(await link.getAttribute("href")).hash, end);
        assert.match(await page.innerText("#tool-count"), /sleepmodel\.csv/);
      }
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await page.click("#clear");
      assert.equal(await page.inputValue("#map-end"), "");
      assert.equal(await page.textContent("#map-list"), "");
      assert.equal(await page.textContent("#map-dates"), "");
      assert.ok(await page.isHidden("#open-map"));
    });
    await t.test("a stage comparison link opens the last dated stages and keeps exact hours separate from elapsed time", async () => {
      await page.goto(new URL("../streamlit/year/index.html?lang=en#sleep-stages", import.meta.url).href);
      // A fragment-only navigation can resolve before the browser fires
      // hashchange. Check the new view before testing its other controls.
      await page.waitForSelector("#start-stages");
      assert.ok(await page.isHidden("#include-daily"));
      assert.ok(await page.isHidden("#quick-start"));
      assert.ok(!((await page.getAttribute("#picker", "accept")).includes("html")));
      const timeline = stageMapExample("2026-12-31").toString();
      const extra = "2027-01-01;long_sleep;2026-12-31T22:00:00-05:00;2027-01-01T05:00:00-05:00;24000;12000;6000;6000;";
      await page.setInputFiles("#picker", ouraZip({ "sleepmodel.csv": timeline + "\n" + extra }));
      await page.waitForSelector("#map-dialog");
      assert.equal(await page.inputValue("#date"), "2026-12-31");
      assert.equal(await page.inputValue("#year"), "2026");
      assert.equal(await page.inputValue("#map-end"), "2026-12-31");
      assert.equal(await page.inputValue("#map-mode"), "clock");
      assert.equal(await page.textContent("#map-instant"), "03:00");
      assert.equal(await page.textContent("#map-coverage"), "Stage recorded on 12 of 14 dates");
      const counts = page.locator("#map-counts span");
      assert.deepEqual(await counts.allTextContents(), ["Deep 3", "Light 9", "REM 0", "Awake 0"]);
      await page.click("#map-options summary");
      const hour = page.locator("#map-hour");
      assert.equal(await hour.locator("option:checked").textContent(), "03:00");
      await hour.selectOption({ label: "00:00" });
      assert.equal(await page.textContent("#map-instant"), "00:00");
      assert.deepEqual(await counts.allTextContents(), ["Deep 3", "Light 7", "REM 0", "Awake 0"]);
      await page.click("#map-back");
      assert.equal(await page.textContent("#map-instant"), "23:59:30");
      assert.equal(await hour.inputValue(), "");
      await page.click("#map-forward");
      assert.equal(await hour.locator("option:checked").textContent(), "00:00");
      await page.selectOption("#map-mode", "elapsed");
      await hour.selectOption({ label: "+2:00" });
      assert.deepEqual(await counts.allTextContents(), ["Deep 1", "Light 5", "REM 6", "Awake 0"]);
      await page.keyboard.press("Escape");
      await page.waitForSelector("#map-dialog", { state: "hidden" });
      assert.equal(await page.evaluate(() => document.activeElement.id), "open-map");
      await page.click("#clear");
      assert.equal(await hour.locator("option").count(), 0);

      // Times in UTC with no local offset cannot be lined up by clock time.
      await open(new Blob([timeline.replaceAll("-05:00", "Z")]));
      await page.waitForSelector("#map-dialog");
      assert.equal(await page.inputValue("#map-mode"), "elapsed");
      assert.equal(await page.textContent("#map-instant"), "+2:00");
      assert.ok(await page.isVisible("#map-result"));
      await page.keyboard.press("Escape");
      await page.click("#clear");
      await page.click("#language");
      await open(file(night));
      await page.waitForSelector("#results");
      assert.ok(await page.isHidden("#map-dialog"));
      assert.ok(await page.isVisible("#map-unavailable"));
      assert.match(await page.textContent("#map-unavailable"), /deux nuits/i);
      assert.ok(await page.isVisible("#open-trace"));
      await page.click("#clear");
      await page.click("#start-stages a");
      await page.waitForSelector("#start-year");
      await page.click("#stages-start");
      await page.waitForSelector("#start-stages");
    });
    await t.test("the stage marker follows the selected instant, even through an incomplete date", async () => {
      await page.setViewportSize({ width: 1050, height: 970 });
      await page.goto(new URL("../streamlit/year/index.html?lang=en", import.meta.url).href);
      await page.waitForSelector("#start-year");
      const december = stageMapExample("2026-12-20").toString();
      const january = stageMapExample("2027-01-14").toString().split("\n").slice(1);
      // Stages are present but the start has no offset, or the reported sleep is too long.
      january[1] = january[1].replace("-05:00;", ";");
      const bad = january[2].split(";");
      const sleep = december.split("\n", 1)[0].split(";").indexOf("total_sleep_duration");
      assert.ok(sleep >= 0);
      bad[sleep] = "80000";
      january[2] = bad.join(";");
      await open(new Blob([[december, ...january].join("\n")]));
      await page.waitForSelector("#open-map");
      assert.equal(await page.inputValue("#date"), "2027-01-01");
      assert.match(await page.textContent("#open-map"), /Jan 14, 2027/);
      await page.click("#open-map");
      assert.equal(await page.inputValue("#map-end"), "2027-01-14");
      const slider = page.locator("#map-slider");
      const labels = page.locator("#map-list .map-grid > span:last-child");
      assert.deepEqual((await labels.allTextContents()).slice(1, 3), ["Check time", "Check time"]);
      assert.match(await page.textContent("#map-note"), /UTC offset/);
      for (const width of [1050, 390, 320]) {
        await page.setViewportSize({ width, height: 970 });
        for (const value of ["150", "7200", "18000", await slider.getAttribute("max")]) {
          await slider.fill(value);
          const delta = await page.evaluate(() => {
            const bar = document.querySelector(".map-bar").getBoundingClientRect();
            const text = document.getElementById("map-marker").getBoundingClientRect();
            const offset = parseFloat(getComputedStyle(document.querySelector(".map-bar"), "::after").left);
            return Math.abs(text.x + text.width / 2 - (bar.x + offset));
          });
          assert.ok(delta < 2, `marker label is ${delta}px away at ${width}px, ${value}s`);
        }
      }
      // In the stacked layout a tick may shift near an edge to stay inside
      // the dialog. Its text must still touch the reading and fit one line.
      for (const [width, scale] of [[280, 100], [320, 200]]) {
        await page.setViewportSize({ width, height: 690 });
        await page.evaluate((size) => { document.documentElement.style.fontSize = size + "%"; }, scale);
        for (const value of ["30", "7200", await slider.getAttribute("max")]) {
          await slider.fill(value);
          const layout = await page.evaluate(() => {
            const bar = document.querySelector(".map-bar");
            const axis = document.getElementById("map-axis").getBoundingClientRect();
            const text = document.getElementById("map-marker").getBoundingClientRect();
            const x = bar.getBoundingClientRect().left + parseFloat(getComputedStyle(bar, "::after").left);
            return {
              missing: Math.max(text.left - x, x - text.right),
              overflow: Math.max(axis.left - text.left, text.right - axis.right),
              extra: axis.height - text.height,
            };
          });
          assert.ok(layout.missing < 2 && layout.overflow < 2 && layout.extra < 2, JSON.stringify(layout));
        }
      }
      await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
      await page.setViewportSize({ width: 1050, height: 970 });
      for (const [mode, seconds, stamp] of [["elapsed", "7200", "+2:00"], ["clock", "54000", "03:00"]]) {
        await page.selectOption("#map-mode", mode);
        await slider.fill(seconds);
        const ending = page.locator("#map-end");
        if (engine === "chromium") {
          await page.locator("#map-options summary").focus();
          await page.keyboard.press("Tab");
          await page.keyboard.type("12122026"); // Same date in month-first and day-first locales.
        } else {
          await ending.fill("");
          await ending.fill("2026-12-12");
        }
        assert.equal(await ending.inputValue(), "2026-12-12");
        assert.equal(await page.textContent("#map-instant"), stamp);
        await ending.fill("2027-01-14");
        assert.equal(await page.textContent("#map-instant"), stamp);
      }
      await page.keyboard.press("Escape");
      await page.fill("#date", "2027-01-12");
      assert.match(await page.textContent("#open-map"), /Jan 12, 2027/);
      await page.click("#open-map");
      assert.equal(await page.inputValue("#map-end"), "2027-01-12");
      await page.keyboard.press("Escape");
      await page.click("#clear");
      assert.equal(await page.textContent("#open-map"), "");
    });
    await t.test("all overnight views stayed offline without page errors", () => {
      assert.deepEqual(errors, []);
    });
  });
}

test("missing slots follow the series clock from bedtime to just before wake-up", async () => {
  const until = "2027-01-01T07:30:00+05:45";
  const at = async (items, timestamp = start, bedtime_end = until) =>
    trace({ bedtime_end, hrv: signal(items, timestamp) });
  const counts = (data) => NightTrace.coverage(data, "variability");
  const samples = Array(96).fill(53);
  assert.deepEqual(counts(await at(samples)), { total: 96, before: 0, inside: 0, after: 0 });
  const stopped = await at(samples.slice(0, 78));
  const padded = await at([...samples.slice(0, 78), ...Array(18).fill(null)]);
  assert.deepEqual(counts(stopped), { total: 96, before: 0, inside: 0, after: 18 });
  assert.deepEqual(counts(stopped), counts(padded));
  const partial = await at([null, 52, 0, null, 37, null, null], "2027-01-01T00:00:00+05:45");
  assert.deepEqual(counts(partial), { total: 96, before: 7, inside: 1, after: 85 });
  // A 23:32 grid ends with 07:27 in this window. No reading is expected at 07:30.
  const shifted = "2026-12-31T23:32:00+05:45";
  assert.deepEqual(counts(await at(samples, shifted)), { total: 96, before: 0, inside: 0, after: 0 });
  assert.deepEqual(counts(await at(samples, shifted, "2027-01-01T07:27:00+05:45")),
    { total: 95, before: 0, inside: 0, after: 0 });
  assert.deepEqual(counts(await at(samples, shifted, "2027-01-01T07:27:00.000001+05:45")),
    { total: 96, before: 0, inside: 0, after: 0 });
  const early = await at([900, ...samples, 800], "2026-12-31T23:25:00+05:45");
  assert.deepEqual(counts(early), { total: 96, before: 0, inside: 0, after: 0 });
  assert.equal(Math.max(...early.variability.values), 53);
  assert.equal(early.variability.clipped, 2);
  // The first sample and wake time share the same fraction of a second.
  // Subtraction in floating-point seconds used to include the reading at wake.
  const fraction = await at([...samples, 991], "2027-01-01T00:36:45.012+05:45", "2027-01-01T08:36:45.012+05:45");
  assert.deepEqual(fraction.variability.values, samples);
  assert.equal(fraction.variability.clipped, 1);
  assert.deepEqual(counts(fraction), { total: 109, before: 13, inside: 0, after: 0 });
  const fall = await at([50], null, "2027-01-01T07:30:00+04:45");
  assert.deepEqual(counts(fall), { total: 108, before: 0, inside: 0, after: 107 });
  assert.equal((await at([55], "2026-12-31T23:30:00")).variability, null);
});

test("a stopped series and an earlier wake time differ in the private reading CSV", async () => {
  const stopped = await trace({ bedtime_end: "2027-01-01T02:00:00+05:45" });
  const complete = await trace({});
  for (const key of ["pulse", "variability"]) {
    const exportNight = (trace) => NightTrace.csv([{ day, trace }], key).trim().split("\r\n");
    const shorter = exportNight(complete);
    const longer = exportNight(stopped);
    assert.equal(longer.length, 13);
    assert.ok(longer[0].endsWith(",time_in_bed_seconds"));
    for (let i = 1; i < longer.length; i++) {
      assert.match(shorter[i], /,3600$/);
      assert.equal(longer[i], shorter[i].replace(/3600$/, "9000"));
    }
  }
});

// Treat the night as a half-open interval. The average reported by the ring
// can be present without any samples and cannot tell us their maximum.
test("nightly HRV peaks use the slots in the original sleep period and retain their coverage", async () => {
  const peak = async input => NightTrace.peakHrv(await trace({ hrv: input }));
  assert.deepEqual(await peak(night.hrv), { value: 60, measured: 12, total: 12, assumed: false });
  const bounds = signal([950, null, 90, 55, null, 80, 81, 76, 92.25, 72, 30, 82, 66, 960], "2026-12-31T23:25:00+05:45");
  assert.deepEqual(await peak(bounds), { value: 92.25, measured: 10, total: 12, assumed: false });
  assert.deepEqual(await peak(signal([42.5, 68], null)), { value: 68, measured: 2, total: 12, assumed: true });
  assert.deepEqual(await peak(signal([8, 86], "2026-12-31T23:50:00+05:45")), {
    value: 86, measured: 2, total: 12, assumed: false,
  });
  for (const input of ["", "no", signal([0, null]), signal([17, 83, 1001]), signal([41, 66], start, 60)])
    assert.equal(await peak(input), null);
  assert.equal(NightTrace.peakHrv({ error: "conflict" }), null);
  assert.equal(NightTrace.peakHrv(undefined), null);
});

test("a UTC range preserves the exact instant and keeps assumptions separate from wall clocks", async () => {
  const { PulseTime } = await import("../web/year/pulse-time.mjs");
  const short = await trace({
    bedtime_start: "2026-12-31T23:30:00.012345+05:45",
    heart_rate: signal([61, null, 0], "2026-12-31T23:50:00.002345+05:45"),
    hrv: JSON.stringify({ interval: 120, items: [0, null, 73] }),
  });
  const rows = [{ day, trace: short }];
  const pulse = NightTrace.csv(rows, "pulse", PulseTime.clock).trim().split("\r\n");
  assert.match(pulse[0], /,time_utc,utc_offset_minutes$/);
  assert.deepEqual(pulse.slice(1).map(s => s.split(",").slice(-2)), [
    ["2026-12-31T18:05:00.002345Z", "345"], ["2026-12-31T18:10:00.002345Z", "345"],
    ["2026-12-31T18:15:00.002345Z", "345"],
  ]);
  const one = NightTrace.csv(rows, "pulse").trim().split("\r\n");
  assert.deepEqual(pulse.map(s => s.split(",").slice(0, -2).join(",")), one);
  const hrv = NightTrace.csv([{ ...rows[0], hiddenClocks: true }], "variability", PulseTime.clock);
  assert.match(hrv, /2027-01-01,0,,0,120,1,0,3599\.987655,2026-12-31T17:45:00\.012345Z,\r\n/);
  const phases = NightTrace.csv(rows, "phases", PulseTime.clock);
  assert.match(phases, /,2026-12-31T17:45:00\.012345Z,345,1\r\n/);
});

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test("one UTC range CSV follows the selected chart across clock changes and gaps in " + engine, async t => {
    const browser = await nightBrowser(t, engine);
    if (!browser) return;
    const page = await browser.newPage({ offline: true, timezoneId: "Pacific/Chatham", viewport: { width: 320, height: 640 } });
    page.setDefaultTimeout(12000);
    const load = async () => {
      const changed = "2026-11-01T01:30:00-04:00";
      const earlier = { ...night, day: "2026-11-01", id: "b", bedtime_start: changed,
        bedtime_end: "2026-11-01T02:30:00-05:00", hrv: signal([85, null, 0], changed, 3600) };
      const nap = { ...earlier, type: "sleep", id: "c", hrv: signal([93], changed) };
      const previous = { ...night, day: "2026-12-31", id: "d", hrv: "", heart_rate: "",
        bedtime_start: "2026-12-30T23:30:00+05:45", bedtime_end: "2026-12-31T00:30:00+05:45" };
      const csv = file(night, previous, earlier, earlier, nap);
      await page.setInputFiles("#picker", {
        name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(await csv.arrayBuffer()),
      });
      await page.waitForSelector("#results");
      await page.fill("#date", day);
      await page.click("#open-trace");
      await page.click('[data-trace="variability"]');
      await page.locator("#trace-range summary").press("Enter");
      await page.waitForFunction(() => document.getElementById("trace-from").min);
    };
    const csv = async () => {
      const [result] = await Promise.all([page.waitForEvent("download"), page.locator("#trace-download").press("Enter")]);
      const lines = (await readFile(await result.path(), "utf8")).trimEnd().split("\r\n");
      return [result.suggestedFilename(), lines];
    };
    await page.goto(new URL("../streamlit/year/index.html?lang=en", import.meta.url).href);
    await load();
    assert.equal(await page.inputValue("#trace-from"), "2026-12-19");
    assert.equal(await page.inputValue("#trace-to"), day);
    assert.match(await page.textContent("#trace-count"), /1\/14.*12/);
    await page.click("#trace-all");
    assert.equal(await page.inputValue("#trace-from"), "2026-11-01");
    assert.match(await page.textContent("#trace-count"), /2\/62.*14.*1/);
    const [name, lines] = await csv();
    assert.equal(name, "oura-hrv-utc-2026-11-01_2027-01-01.csv");
    assert.equal(lines.length, 15);
    assert.equal(lines[1], "2026-11-01,0,,85,3600,0,0,7200,2026-11-01T05:30:00Z,");
    assert.equal(lines[2], "2026-11-01,3600,,,3600,0,0,7200,2026-11-01T06:30:00Z,");
    assert.equal(lines[3], "2027-01-01,0,23:30:00,39,300,0,0,3600,2026-12-31T17:45:00Z,345");
    assert.ok(await page.locator("#trace-dialog").evaluate(el => el.scrollWidth <= el.clientWidth));
    await page.fill("#trace-from", "");
    assert.ok(await page.isDisabled("#trace-download"));
    await page.fill("#trace-from", day);
    await page.fill("#trace-to", "2026-12-31");
    assert.ok(await page.isDisabled("#trace-download"));
    await page.fill("#trace-from", "2026-12-31");
    assert.ok(await page.isDisabled("#trace-download"));
    await page.fill("#trace-to", day);
    await page.click('[data-trace="phases"]');
    assert.match(await page.textContent("#trace-count"), /2\/2.*24/);
    const [stages, output] = await csv();
    assert.equal(stages, "oura-stages-utc-2026-12-31_2027-01-01.csv");
    assert.equal(output.length, 25);
    assert.match(output[0], /stage,duration_seconds,check_stages,multiple_main_sleeps,time_utc,utc_offset_minutes,assumed_start$/);
    assert.ok(output.slice(1).every(row => row.endsWith(",1")));
    assert.match(await page.textContent("#trace-count"), /2 assumed starts/);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.getElementById("trace-from").value);
    for (const id of ["trace-from", "trace-to"]) {
      assert.equal(await page.inputValue("#" + id), "");
      assert.equal(await page.getAttribute("#" + id, "max"), null);
    }
    assert.equal(await page.textContent("#trace-count"), "");
    await page.click("#clear");
    assert.equal(await page.textContent("#trace-download"), "");

    const readings = Array(2500).fill(54);
    const many = file(...Array.from({ length: 61 }, (_, i) => {
      const date = new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10);
      const start = date + "T00:00:00+02:00";
      return { day: date, id: "f" + i, type: "long_sleep", bedtime_start: start,
        bedtime_end: date + "T07:00:00+02:00", total_sleep_duration: 23340, hrv: signal(readings, start, 10) };
    }));
    await page.setInputFiles("#picker", {
      name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(await many.arrayBuffer()),
    });
    await page.click("#open-trace");
    await page.click("#trace-range summary");
    await page.waitForFunction(() => document.getElementById("trace-from").min);
    await page.click("#trace-all");
    assert.ok(await page.isDisabled("#trace-download"));
    assert.match(await page.textContent("#trace-count"), /Shorten the range/);
    await page.fill("#trace-to", "2026-11-29");
    assert.ok(await page.isEnabled("#trace-download"));
    assert.match(await page.textContent("#trace-count"), /60\/60 dates.*150,000 rows/);
  });
}

test("movement codes describe 30-second slots, independently of the stage cadence", async () => {
  const { PulseTime } = await import("../web/year/pulse-time.mjs");
  const movement_30_sec = "1".repeat(59) + "324" + "1".repeat(58);
  const data = await trace({ movement_30_sec });
  assert.ok(data.movement);
  const rows = NightTrace.readings(data, "movement");
  assert.equal(rows.length, 120);
  const at = input => NightTrace.locate(rows, NightTrace.around(data, input, false).at);
  assert.deepEqual([at("23:59:29"), at("23:59:30"), at("00:00"), at("00:00:29"), at("00:00:30")],
    [58, 59, 60, 60, 61]);
  assert.deepEqual(rows.slice(59, 62).map(r => [r.at, r.end, r.value, r.stage]),
    [[1770, 1800, 3, "2"], [1800, 1830, 2, "2"], [1830, 1860, 4, "2"]]);
  assert.equal(NightTrace.locate(rows, 3600), -1);
  const csv = NightTrace.csv([{ day, trace: data }], "movement", PulseTime.clock).trim().split("\r\n");
  assert.equal(csv.length, 121);
  assert.match(csv[0], /local_time,movement_code,duration_seconds,assumed_start,/);
  assert.equal(csv[61], day + ",1800,00:00:00,2,30,1,0,3600,2026-12-31T18:15:00Z,345");
  for (const key of ["pulse", "variability", "phases"]) {
    assert.equal(NightTrace.csv([{ day, trace: data }], key), NightTrace.csv([{ day, trace: await trace() }], key));
  }
  const cut = await trace({ movement_30_sec, bedtime_end: "2027-01-01T00:29:45.500000+05:45" });
  const single = NightTrace.csv([{ day, trace: cut }], "movement").trim().split("\r\n");
  assert.equal(single.at(-1), day + ",3570,00:29:30,1,15.5,1,0,3585.5");
  const floor = await trace({ movement_30_sec: movement_30_sec.slice(1), bedtime_end: "2027-01-01T00:29:45+05:45" });
  assert.equal(floor.movement, false);
});

test("invalid or conflicting movement never changes other readings or the night chosen", async () => {
  const movement_30_sec = "4".repeat(120);
  const data = await trace({ movement_30_sec });
  assert.ok(data.movement);
  for (const value of ["1".repeat(119), "4".repeat(121), "3".repeat(119) + "0", "1".repeat(119) + "x", "2".repeat(7000)]) {
    const bad = await trace({ movement_30_sec: value });
    assert.ok(!bad.movement);
    assert.deepEqual(bad.pulse, data.pulse);
    assert.equal(NightTrace.csv([{ day, trace: bad }], "movement"), null);
  }
  const yes = { ...night, movement_30_sec };
  for (const other of ["2".repeat(120), "", "invalid"]) {
    const no = { ...night, movement_30_sec: other };
    for (const seq of [[no, yes], [yes, no], [yes, no, yes]]) {
      const result = await OuraRecords.read(file(...seq), NightTrace);
      const seen = result.traces.get(day);
      assert.equal(seen.movement, false);
      assert.deepEqual(seen.pulse, data.pulse);
      assert.deepEqual(seen.phases, data.phases);
    }
  }
  const { traces, nights } = await OuraRecords.read(file(yes, yes), NightTrace);
  assert.ok(traces.get(day).movement);
  assert.ok(!JSON.stringify(nights).includes(movement_30_sec));
  const other = { ...yes, id: "b", total_sleep_duration: 2500 };
  const only = await OuraRecords.read(file(other, { ...night, movement_30_sec: "" }), NightTrace);
  assert.ok(!only.traces.get(day).movement);
});

test("movement can stand alone and keeps UTC through a repeated hour", async () => {
  const { PulseTime } = await import("../web/year/pulse-time.mjs");
  const data = await trace({
    bedtime_start: "2026-11-01T01:45:00.125-04:00", bedtime_end: "2026-11-01T01:45:00.125-05:00",
    movement_30_sec: "1234".repeat(30), hrv: "", heart_rate: "", sleep_phase_5_min: "",
  });
  assert.ok(data.movement);
  const rows = NightTrace.readings(data, "movement");
  assert.equal(rows[0].stage, null);
  assert.equal(NightTrace.locate(rows, NightTrace.around(data, "0:15", true).at), 30);
  const csv = NightTrace.csv([{ day: "2026-11-01", trace: data }], "movement", PulseTime.clock);
  assert.equal(csv.split("\r\n")[31], "2026-11-01,900,,3,30,1,0,3600,2026-11-01T06:00:00.125Z,");
});

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test("movement slots carry their timing assumption from lookup to CSV in " + engine, async t => {
    const browser = await nightBrowser(t, engine);
    if (!browser) return;
    const page = await browser.newPage({ offline: true, locale: "fr-CA", viewport: { width: 320, height: 600 } });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
    await page.goto(new URL("../streamlit/year/index.html?lang=fr#overnight", import.meta.url).href);
    const codes = "1".repeat(59) + "3244" + "1".repeat(57);
    const input = file({ ...night, movement_30_sec: codes }, {
      ...night, id: "b", day: "2026-12-31", movement_30_sec: codes.slice(1),
      bedtime_start: "2026-12-30T23:30:00+05:45", bedtime_end: "2026-12-31T00:30:00+05:45",
      heart_rate: "", hrv: "",
    });
    await page.setInputFiles("#picker", {
      name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(await input.arrayBuffer()),
    });
    await page.click("#trace-near summary");
    const query = page.locator("#near-time");
    await query.fill("00:00:29");
    await query.press("Enter");
    assert.match(await page.textContent("#near-point"), /Léger.*2 · Agitation.*estimé/);
    await page.getByRole("button", { name: "Voir le mouvement", exact: true }).press("Enter");
    const chart = page.locator("#trace-chart");
    assert.equal(await chart.getAttribute("aria-valuenow"), "61");
    assert.match(await chart.getAttribute("aria-valuetext"), /Heure estimée 00:00:00.*Agitation/);
    assert.match(await page.textContent("#trace-note"), /30 s.*coucher/);
    await chart.press("ArrowRight");
    assert.match(await page.textContent("#trace-time"), /^≈ 00:00:30/);
    const active = page.locator("#trace-extremes button", { hasText: "4 · Activité" });
    assert.match(await active.textContent(), /2 créneaux/);
    for (const index of [62, 63]) {
      await active.press("Enter");
      assert.equal(await chart.getAttribute("aria-valuenow"), String(index));
    }
    await page.click("#trace-rows summary");
    await page.locator('#trace-rows [data-row="60"] button').press("Enter");
    assert.equal(await page.textContent("#trace-value"), "2 · Agitation");
    const save = async selector => {
      const [d] = await Promise.all([page.waitForEvent("download"), page.click(selector)]);
      return readFile(await d.path(), "utf8");
    };
    const csv = await save("#trace-csv");
    assert.equal(csv.trim().split("\r\n")[61], day + ",1800,00:00:00,2,30,1,0,3600");
    await page.click("[data-trace=phases]");
    await page.click("#trace-earlier");
    assert.equal(await page.locator("[data-trace=movement]").count(), 0);
    assert.match(await page.textContent("#trace-note"), /Mouvements indisponibles/);
    await page.keyboard.press("Escape");
    await page.click("#export");
    const html = await save("#save-report");
    const data = /<template id="oura-year-data">([^<]+)<\/template>/.exec(html)[1];
    assert.ok(!Buffer.from(data, "base64").toString().includes(codes));
    assert.ok(!html.includes(codes));
    await page.click("#clear");
    assert.equal(await page.textContent("#near-point"), "");
    assert.deepEqual(errors, []);
  });
}
