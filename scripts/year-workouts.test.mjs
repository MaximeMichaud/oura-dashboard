import assert from "node:assert/strict";
import test from "node:test";
import { OuraRecords } from "../web/year/records.mjs";
import { OuraArchive } from "../web/year/archive.mjs";
import { Workouts } from "../web/year/workouts.mjs";

const header = "day;start_datetime;activity;id;end_datetime;label";
const march = "2026-03-08;2026-03-08T01:45:00-05:00;yoga;A;2026-03-08T03:15:05-04:00;private";
const autumn = "2026-11-01;2026-11-01T01:45:00-0400;cycling;B;2026-11-01T01:45:00-0500;private";
const late = "2026-03-08;2026-03-08 23:30:00+11:00;indoor_cycling;C;2026-03-09T01:00:00.5+11:00;private";
const leap = "2024-02-29;2024-02-28T20:00:00Z;yoga;D;2024-02-28T21:30:00Z;private";
const load = (s, name = "workout.csv") => Workouts.read([new File([s], name)], OuraArchive, OuraRecords);
const read = (...rows) => load([header, ...rows].join("\n"));

test("keep Oura dates and use elapsed seconds across midnight and both clock changes", async () => {
  const report = await read(autumn, late, leap, march, march, late.replace(";C;", ";E;"));
  assert.equal(report.copies, 2);
  assert.equal(report.skipped, 0);
  assert.doesNotMatch(JSON.stringify(report), /private|"A"|"E"/);
  const all = Workouts.select(report, "2024-02-29", "2026-11-01");
  assert.equal(all.days, 3);
  assert.equal(all.overlap, false);
  assert.equal(all.seconds, 16206);
  assert.equal(Workouts.csv(all), "day,activity,duration_seconds\r\n2024-02-29,yoga,5400\r\n" +
    "2026-03-08,yoga,1805\r\n2026-03-08,indoor_cycling,5401\r\n2026-11-01,cycling,3600\r\n");
  const yoga = Workouts.select(report, "2026-03-08", "2026-03-08", "yoga");
  assert.equal(yoga.seconds, 1805);
  assert.equal(yoga.days, 1);
  assert.equal(Workouts.select(report, "2026-03-09", "2026-10-31").days, 0);
  assert.equal(Workouts.select(report, "2024-01-01", "2026-11-01", "cycling").seconds, 3600);
});

test("quoted fields, BOM, extra columns and no IDs work in the three export dialects", async () => {
  for (const sep of [",", ";", "\t"]) {
    const s = "\uFEFFDAY;start_datetime;Activity;end_datetime;label\r\n" +
      march.replace("A;", "").replace("private", '"a\nsecret, b; ""quote"""');
    const report = await load(s.replaceAll(";", sep), "WORKOUT_2026-01-01_2026-05-03.CSV");
    assert.equal(report.sessions.length, 1);
    assert.doesNotMatch(JSON.stringify(report), /secret/);
  }
});

test("refuse competing versions, columns, inputs and malformed CSV", async () => {
  await assert.rejects(read(march, march.replace("yoga", "cycling")), { code: "WORKOUT_CONFLICT" });
  for (const columns of [header.replace("activity", "label"), header + ";id", "day;activity;end_datetime"])
    await assert.rejects(load(columns + "\n" + march), { code: "WORKOUT_HEADER" });
  await assert.rejects(Workouts.read([{}, {}], OuraArchive, OuraRecords), { code: "WORKOUT_FILE" });
  await assert.rejects(load(header + "\n" + march, "private.csv"), { code: "WORKOUT_FILE" });
  await assert.rejects(load(header + "\n" + march, "workout_2027-01-01_2026-05-03.csv"), { code: "WORKOUT_FILE" });
  await assert.rejects(read(march, march.replace("private", '"bad quote')));
  await assert.rejects(read(march, header, autumn));
  await assert.rejects(load(new Uint8Array([0xff, 0x89, 0])));
  const report = await read(march);
  assert.throws(() => Workouts.select(report, "2026-02-29", "2026-03-02"), { code: "WORKOUT_RANGE" });
  assert.throws(() => Workouts.select(report, "2026-03-01", "2026-02-28"), { code: "WORKOUT_RANGE" });
});

test("omit malformed rows, refuse an empty selection of sessions, never emit a spreadsheet formula", async () => {
  const bad = [
    march.replace("-05:00", ""), march.replace("2026-03-08;", "2026-02-29;"), march.slice(0, -8),
    march.replace("03:15:05", "02:45:00"), march.replace("03:15:05", "01:45:00"),
    ...["", "null", "=A1", "+1", "-1", "@work", "yoga,danger", "\t=1", "<img>"].map(a => march.replace("yoga", a)),
  ];
  const report = await read(autumn, ...bad);
  assert.equal(report.skipped, bad.length);
  assert.equal(report.sessions.length, 1);
  await assert.rejects(read(...bad), { code: "NO_SESSIONS" });
});

test("flag overlapping sessions only in the chosen dates and activity, never add their time", async () => {
  const report = await read(march, march.replace("A;", "F;").replace("yoga", "walking"), late);
  const all = Workouts.select(report, "2026-03-01", "2026-03-31");
  assert.equal(all.sessions.length, 3);
  assert.equal(all.overlap, true);
  assert.equal(all.seconds, null);
  assert.equal(Workouts.select(report, "2026-03-01", "2026-03-31", "walking").seconds, 1805);
});

test("round each duration to the nearest second, including fractions with an offset", async () => {
  for (const [end, seconds] of [["00.623455", 3600], ["00.623456", 3601], ["00.623457", 3601]]) {
    const start = "2026-12-31T23:30:00.123456-04:00";
    const row = "2026-12-31;" + start + ";yoga;A;2027-01-01T00:30:" + end + "-04:00;private";
    assert.equal((await read(row)).sessions[0].seconds, seconds);
  }
});

test("limit work before inflating or opening another file and stop a cancelled import", async () => {
  const archive = { ...OuraArchive, looksLikeZip: async () => false };
  const oversized = { name: "workout.csv", size: 64 * 1024 * 1024 + 1, arrayBuffer: () => assert.fail() };
  await assert.rejects(Workouts.read([oversized], archive, OuraRecords), { code: "WORKOUT_LIMIT" });
  const signal = AbortSignal.abort();
  await assert.rejects(Workouts.read([oversized], archive, OuraRecords, signal), { name: "AbortError" });
  const rows = header + ("\n" + leap).repeat(40000);
  assert.equal((await load(rows)).copies, 39999);
  await assert.rejects(load(rows + "\n" + march), { code: "WORKOUT_LIMIT" });
});
