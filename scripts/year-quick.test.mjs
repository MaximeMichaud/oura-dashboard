import assert from "node:assert/strict";
import test from "node:test";
import { QuickNights } from "../web/year/quick.mjs";
import { OuraRecords } from "../web/year/records.mjs";
import { OuraYear } from "../web/year/summary.mjs";

test("two boxes distinguish clock notation, minutes, a missed night and an invalid zero", () => {
  const parse = QuickNights.duration;
  assert.equal(parse("", ""), null);
  assert.equal(parse("0", "1"), 60);
  assert.equal(parse("24", "00"), 86400);
  assert.equal(parse("07", "05"), 25500);
  assert.equal(parse(" 7 ", " 05 "), 25500);
  for (const pair of [
    ["7", ""], ["", "35"], ["0", "0"], ["1", "60"], ["24", "01"], ["25", "00"],
    ["7.2", "00"], ["7,2", "00"], ["7", "5.5"], ["-1", "25"], ["1e1", "5"], ["405", "0"],
  ]) assert.equal(typeof parse(...pair), "string", String(pair));
  for (let total = 1; total <= 1440; total++)
    assert.equal(parse(String(Math.floor(total / 60)), String(total % 60)), total * 60);
});

test("calendar windows follow wake dates, including missing nights, leap days and New Year", () => {
  for (const [end, start, next] of [
    ["2027-01-03", "2026-12-21", "2026-12-28"],
    ["2028-03-06", "2028-02-22", "2028-02-29"],
    ["2026-03-11", "2026-02-26", "2026-03-05"],
    ["2026-11-03", "2026-10-21", "2026-10-28"],
  ]) {
    const [early, recent] = QuickNights.weeks(end);
    assert.equal(early.length, 7);
    assert.equal(early[0], start);
    assert.equal(recent[0], next);
    assert.equal(recent.at(-1), end);
    assert.equal(new Set([...early, ...recent]).size, 14);
  }
});

test("week change is based on two unrounded medians, with five or more readings on both sides", () => {
  const weeks = QuickNights.weeks("2027-01-03");
  const readings = new Map();
  const summary = () => QuickNights.compare(weeks, readings, OuraYear.median);
  assert.equal(summary().change, null);
  readings.set("2027-01-04", 14400);
  readings.set("2026-12-20", 21600);
  for (const [i, v] of [401, 406, 402, 396, 400, 430].entries()) readings.set(weeks[0][i], v * 60);
  for (const [i, v] of [400, 440, 390, 450].entries()) readings.set(weeks[1][i], v * 60);
  assert.equal(summary().change, null);
  readings.set("2027-01-03", 425 * 60);
  assert.deepEqual(summary(), { counts: [6, 5], medians: [24090, 25500], change: 1410 });
  readings.delete("2026-12-25");
  readings.delete("2026-12-24");
  assert.equal(summary().change, null);
});

test("a manual file keeps its provenance and dates on reimport and cannot be combined with ring rows", async () => {
  const first = { day: "2026-12-31", sleep: 24300 };
  const second = { day: "2027-01-01", sleep: 25920 };
  const model = OuraYear.collection({ source: "manual", nights: [first, second] });
  assert.equal(model.manual, true);
  const read = (text) => OuraRecords.read(new Blob([text]));
  const csv = OuraRecords.csv(model, 2026);
  assert.match(csv, /\n2026-12-31,405,,,,,,manual\n$/);
  assert.doesNotMatch(csv, /2027/);
  const file = await read(csv);
  assert.equal(file.source, "manual");
  assert.equal(file.nights[0].sleep, first.sleep);
  assert.equal(OuraYear.collection(file).manual, true);
  await assert.rejects(read(csv + "2027-01-01,432,,,,,,oura\n"));
  await assert.rejects(read(csv.replace("405,", "405.5,")));
  await assert.rejects(read(csv.replace("405,", "405,79")));
  assert.throws(() => OuraYear.collection({ source: "manual", nights: [{ ...second, sleep: 25921 }] }));
});

test("reopening a manual report keeps both week boundaries when first and last nights are empty", () => {
  const nights = [
    "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-26",
    "2026-12-27", "2026-12-28", "2026-12-30", "2026-12-31", "2027-01-01",
  ].map((day, i) => ({ day, sleep: (400 + i) * 60 }));
  const make = (weekEnd, source = "manual") => OuraYear.collection({ nights, source, view: { weekEnd } });
  const results = (model, year = 2027) => QuickNights.report(model, year, OuraYear.median);
  const model = make("2027-01-02");
  const window = results(model);
  assert.equal(window.periods[0][0], "2026-12-20");
  assert.equal(window.periods[1][0], "2026-12-27");
  assert.equal(window.change, 300);
  assert.deepEqual(results(model, 2026), window);
  assert.equal(results(model, 2025), null);
  assert.equal(results(make("2027-01-03")), null);
  assert.equal(results(make("2027-01-02", "dashboard")), null);
  for (const end of ["2026-02-29", "2027-01-XX", "1999-01-31", "2000-01-13", "2101-01-01", false, ["2027-01-02"]])
    assert.equal(make(end).weekEnd, null);
});

test("outside nights remain reachable through overlapping windows and a year boundary", () => {
  const { weeks, otherWindow } = QuickNights;
  const minimum = "2000-01-14";
  const anchors = new Set(["2027-01-03", "2026-12-18", "2026-12-19", "2026-06-16"]);
  const days = ["2027-01-02", "2026-12-20", "2026-12-19", "2026-12-18", "2026-12-05",
    "2026-06-15", "2026-06-03", "2024-02-29", "2000-01-01"];
  const entries = new Map(days.map((day) => [day, 24000]));
  for (const first of [...anchors, "2025-05-30", minimum]) {
    let end = first;
    const seen = new Set();
    for (let count = 0; count <= days.length; count++) {
      const periods = weeks(end);
      for (const day of periods.flat()) if (entries.has(day)) seen.add(day);
      const next = otherWindow(periods, entries, anchors, minimum);
      assert.ok(!periods.flat().includes(next.day));
      assert.ok(weeks(next.end).flat().includes(next.day));
      end = next.end;
    }
    assert.deepEqual(seen, new Set(days));
  }
  assert.equal(otherWindow(weeks("2027-01-03"), new Map([["2027-01-02", 1]]), anchors, minimum), null);
  assert.deepEqual(otherWindow(weeks("2026-06-15"), new Map([["2027-01-02", 1]]), anchors, minimum), {
    day: "2027-01-02", end: "2027-01-03",
  });
});
