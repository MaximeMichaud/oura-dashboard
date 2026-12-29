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
