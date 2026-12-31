import assert from "node:assert/strict";
import test from "node:test";
import { OuraArchive } from "../web/year/archive.mjs";
import { OuraRecords } from "../web/year/records.mjs";
import { makePulseReader } from "../web/year/pulse.mjs";
import { PulseTime } from "../web/year/pulse-time.mjs";
import { ouraZip } from "./year-fixtures.mjs";

const pulse = makePulseReader(PulseTime);
const load = (file, options = {}) => pulse.read(file, { archive: OuraArchive, records: OuraRecords, ...options });
const csv = s => new Blob([s]);
const zip = items => new Blob([ouraZip(items).buffer]);
const header = "timestamp;bpm;source\n";
const a = "2026-11-01T05:30Z;70;awake\n";
const b = "2026-11-01T06:30:00Z;95;workout\n";
const both = header + b + a;
const toronto = pulse.zone("America/Toronto");
const utc = pulse.zone("UTC");
const all = data => pulse.select(data, data.first, data.last + 1);

test("read the same instants from one CSV, a ZIP or numbered files in numeric order", async () => {
  const parts = { "heartrate_1.csv": "\ufeffbpm,source,timestamp\r\n95,workout,2026-11-01T06:30:00Z",
    "heartrate_0.csv": '"timestamp"\t"source"\t"bpm"\r"2026-11-01T01:30:00-0400"\t"awake"\t"70"\r' };
  for (const file of [csv(both), zip({ "HeartRate.csv": both, "sleepmodel.csv": "ignored" }), zip(parts)]) {
    const data = await load(file);
    const { rows } = all(data);
    assert.equal(data.stats.rows, 2);
    assert.equal(pulse.csv(rows, toronto), [
      "time_utc,time_local,utc_offset,bpm,source,same_instant",
      "2026-11-01T05:30:00Z,2026-11-01T01:30:00,UTC-04:00,70,awake,0",
      "2026-11-01T06:30:00Z,2026-11-01T01:30:00,UTC-05:00,95,workout,0", "",
    ].join("\r\n"));
    assert.match(pulse.csv(rows, utc, ";"), /06:30:00;UTC\+00:00;95;workout;0/);
  }
  const numbered = Object.fromEntries(Array.from({ length: 11 }, (_, i) =>
    ["heartrate_" + (10 - i) + ".csv", header + a]));
  const data = await load(zip(numbered));
  assert.equal(data.stats.parts, 11);
  assert.equal(all(data).copies, 10);
});

test("do not merge people, ignore missing parts or accept a corrupt series", async () => {
  for (const items of [
    { "a/App Data/heartrate_0.csv": both, "A/App Data/heartrate_1.csv": both },
    { "heartrate.csv": both, "heartrate_0.csv": both },
    { "heartrate.csv": both, "HEARTRATE.csv": both },
    { "heartrate_1.csv": both },
    { "heartrate_0.csv": both, "heartrate_2.csv": both },
    { "heartrate_0.csv": both, "heartrate_1.csv": "" },
    { "heartrate_0.csv": both, "heartrate_01.csv": both },
    { "__MACOSX/heartrate.csv": both, "App Data/.hidden/heartrate.csv": both },
    { "sleepmodel.csv": both },
  ]) await assert.rejects(load(zip(items)), { code: /^PULSE_/ });
  const invalid = ouraZip({ "heartrate.csv": both }).buffer;
  const entry = invalid.indexOf(Buffer.from([80, 75, 1, 2]));
  assert.ok(entry > 0);
  invalid[entry + 16] ^= 1;
  await assert.rejects(load(new Blob([invalid])));
});

test("keep conflicting readings, count copies and withhold raw source strings", async () => {
  const data = await load(csv(both + a + "2026-11-01T01:30:00-04:00;70;awake\n" +
    "2026-11-01T05:30Z;76;awake\n2026-11-01T05:30Z;80;session\n" +
    "2026-11-01T06:30Z;95;=secret\n2026-11-01T06:30Z;95;classified\n"));
  const { rows, copies, repeated } = all(data);
  assert.equal(copies, 2);
  assert.equal(repeated, 2);
  assert.deepEqual(rows.map(r => r.bpm), [70, 76, 80, 95, 95, 95]);
  assert.equal(rows.every(r => r.same), true);
  assert.equal(data.stats.other, 2);
  assert.equal(rows.filter(r => r.source === "other").length, 2);
  assert.doesNotMatch(pulse.csv(rows, toronto), /secret|classified|=/);
});

test("require a real instant with an offset and a positive whole BPM", async () => {
  for (const text of ["", "timestamp,bpm,source,bpm", "day;bpm;source", header + a + '"broken']) {
    await assert.rejects(load(csv(text)), { code: /^PULSE_/ });
  }
  const bad = ["2026-02-30T00:01:01Z","2026-11-01T01:30:00","2026-01-01T24:00Z",
    "2026-11-01T01:30-05:60","2026-11-01T01:30+14:01","2026-11-01T01:30-00:00"];
  const rates = ["0", "-2", "1.5", "", "null", "NaN", "1e2"];
  const data = await load(csv(both + bad.map(t => t + ";88;rest\n").join("") +
    rates.map(r => "2026-02-28T12:00Z;" + r + ";sleep\n").join("") + "2026-02-28T12:00Z;75"));
  assert.deepEqual([data.stats.time, data.stats.rate, data.stats.layout], [bad.length, rates.length, 1]);
  assert.deepEqual(all(data).rows.map(row => row.bpm), [70, 95]);
  await assert.rejects(load(csv(header + "2026-02-28T12:00Z;0;sleep")), { code: "PULSE_EMPTY" });
});

test("honor both occurrences of a local time and the last microsecond of the selected minute", async () => {
  assert.deepEqual(toronto.edge("2026-03-08", "02:30"), []);
  const options = toronto.edge("2026-11-01", "01:30");
  assert.deepEqual(options.map(o => o.label), ["UTC-04:00", "UTC-05:00"]);
  for (const [date, hours] of [["2026-03-08", 23], ["2026-11-01", 25]]) {
    const start = toronto.edge(date, "", false)[0].at;
    const end = toronto.edge(date, "", true)[0].at;
    assert.equal(end - start, hours * 3600e6);
  }
  const file = await load(csv(both + "2026-11-01T01:30:59.999999-04:00;61;live\n2026-11-01T01:31:00-04:00;62;live"));
  const { rows } = pulse.select(file, options[0].at, toronto.edge("2026-11-01", "01:30", true)[0].at);
  assert.deepEqual(rows.map(r => r.bpm), [70, 61]);
  assert.match(pulse.csv(rows, toronto), /05:30:59\.999999Z,2026-11-01T01:30:59\.999999/);
  assert.equal(pulse.zone("Asia/Kathmandu").local(file.first).time, "2026-11-01T11:15:00");
  assert.throws(() => toronto.edge("2026-02-30", "13:00"), { code: "PULSE_DATE" });
});

test("stream across line and byte boundaries, and cancel without returning a partial file", async () => {
  const count = 17001;
  const file = csv(header + a.repeat(count) + b);
  const data = await load(file);
  assert.equal(data.stats.rows, count + 1);
  assert.equal(all(data).copies, count - 1);
  const stop = new AbortController();
  await assert.rejects(load(file, { signal: stop.signal, progress: () => stop.abort() }), { name: "AbortError" });
  const raw = new TextEncoder().encode('\ufefftimestamp,bpm,source,note\r\n2026-11-01T06:30Z,95,"workout","été à Québec"');
  const archive = { pulseFiles: () => ({
    count: 1, size: raw.length, read: (_, push) => raw.forEach(b => push(Uint8Array.of(b))),
  }) };
  assert.deepEqual(all(await load(null, { archive })).rows.map(r => r.bpm), [95]);
});

test("awake means give each measured day one vote and use the display zone at New Year", async () => {
  // Sunday, an incomplete calendar week spanning January, then Monday.
  const data = await load(zip({
    "heartrate_0.csv": header + [
      "2026-12-27T21:00Z;42;awake",
      "2026-12-28T12:00Z;72;sleep",
      "2026-12-29T12:00Z;50;awake",
      "2027-01-01T03:00Z;90;awake",
      "2027-01-01T02:00Z;70;awake",
      "2027-01-01T01:00Z;50;awake",
    ].join("\n"),
    "heartrate_1.csv": header + [
      "2027-01-01T12:00Z;60;awake",
      "2026-12-31T20:00-0500;50;awake",
      "2027-01-01T12:00Z;160;workout",
      "2027-01-01T12:02Z;66;rest",
      "2027-01-02T12:00Z;72;awake",
      "2027-01-02T12:00Z;79;awake",
      "2027-01-02T12:00Z;76;awake",
      "2027-01-03T12:00Z;110;Awake",
      "2027-01-04T12:00Z;48;awake",
    ].join("\n"),
  }));
  const by = (unit, zone = toronto) => pulse.trend(data, zone, "2026-12-27", "2027-01-04",
    data.first, data.last + 1, unit);
  const raw = pulse.csv(all(data).rows, utc);
  assert.match(pulse.trendCsv(by("week"), ";"), /;53,333333;50;66,666667;60;awake;/);
  const days = by("day");
  assert.deepEqual(days.rows.map(row => row.bpm), [42, null, 50, null, 70, 60, null, null, 48]);
  assert.deepEqual(days.rows.map(row => row.conflicts), [0, 0, 0, 0, 0, 0, 1, 0, 0]);
  assert.deepEqual([days.copies, days.repeated, days.readings, days.days], [1, 1, 7, 5]);
  const weeks = by("week");
  assert.deepEqual(weeks.rows.map(row => [row.from, row.to, row.bpm, row.days, row.readings]), [
    ["2026-12-27", "2026-12-27", 42, 1, 1],
    ["2026-12-28", "2027-01-03", 60, 3, 5],
    ["2027-01-04", "2027-01-04", 48, 1, 1],
  ]);
  const week = weeks.rows[1];
  assert.deepEqual([week.median, week.low, week.high, week.conflicts], [60, 50, 90, 1]);
  assert.deepEqual([week.meanLow, week.medianLow, week.meanHigh, week.medianHigh], [160 / 3, 50, 200 / 3, 60]);
  assert.deepEqual(by("month").rows.map(row => [row.from, row.to, row.bpm]), [
    ["2026-12-27", "2026-12-31", 54], ["2027-01-01", "2027-01-04", 54],
  ]);
  assert.deepEqual(by("day", utc).rows.map(row => row.bpm), [42, null, 50, null, null, 67.5, null, null, 48]);
  assert.equal(by("day", utc).rows[5].median, 65);
  assert.equal(pulse.csv(all(data).rows, utc), raw);
});

test("within a day extra readings at the same rate can move the mean", async () => {
  const data = await load(zip({
    "heartrate.csv": header + [
      "2026-12-30T08:00Z;60;awake",
      "2026-12-30T17:00Z;90;awake",
      "2026-12-31T08:00Z;60;awake",
      "2026-12-31T17:00Z;90;awake",
      "2026-12-31T17:05Z;90;awake",
    ].join("\n"),
  }));
  const group = unit => pulse.trend(data, utc, "2026-12-30", "2026-12-31", data.first, data.last + 1, unit);
  assert.deepEqual(group("day").rows.map(row => [row.readings, row.bpm]), [[2, 75], [3, 80]]);
  assert.equal(group("month").rows[0].bpm, 77.5);
});

test("awake summaries keep repeated clock hours, missing days and the exact time limits in the CSV", async () => {
  const data = await load(csv(header + a + [
    "2026-11-01T06:30Z;81;awake",
    "2026-11-01T06:30:59.999999Z;83;awake",
    "2026-11-01T06:31Z;100;awake",
    "2026-11-02T11:00Z;95;live",
  ].join("\n")));
  const trend = pulse.trend(data, toronto, "2026-10-31", "2026-11-01",
    PulseTime.instant("2026-10-31T12:15Z"), PulseTime.instant("2026-11-01T06:31Z"), "day");
  assert.deepEqual(trend.rows.map(row => row.median), [null, 81]);
  assert.equal(trend.rows[1].bpm, 78);
  const file = pulse.trendCsv(trend);
  assert.equal(file, [
    "date,readings,conflicting_instants,mean_bpm,median_bpm,lowest_bpm,highest_bpm,source,time_zone,selection_start_utc,selection_end_utc_exclusive",
    "2026-10-31,0,0,,,,,awake,America/Toronto,2026-10-31T12:15:00Z,2026-11-01T06:31:00Z",
    "2026-11-01,3,0,78,81,70,83,awake,America/Toronto,2026-10-31T12:15:00Z,2026-11-01T06:31:00Z", "",
  ].join("\r\n"));
  assert.equal(pulse.trendCsv(trend, ";"), file.replaceAll(",", ";"));
});

test("the per-selection limit applies to the chosen source before removing copies", async () => {
  const enough = await load(csv(header + b.repeat(150001) + a));
  assert.throws(() => all(enough), { code: "PULSE_SHORTEN" });
  const summarize = data => pulse.trend(data, utc, "2026-11-01", "2026-11-01", data.first, data.last + 1, "day");
  assert.deepEqual(summarize(enough).rows.map(row => row.bpm), [70]);
  const excess = await load(csv(header + a.repeat(150001)));
  assert.throws(() => summarize(excess), { code: "PULSE_SHORTEN" });
});
