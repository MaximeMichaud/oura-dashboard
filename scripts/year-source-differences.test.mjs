import assert from "node:assert/strict";
import test from "node:test";
import { SourceDifferences as differences } from "../web/year/source-differences.mjs";

const night = (day, sleep, values = {}) => ({ day, sleep, ...values });
const january = (...durations) => durations.map((sleep, i) => night("2025-01-0" + (i + 1), sleep));

test("each date of either source gets one row in calendar order, without filling the gaps", () => {
  const first = [night("2025-03-04", 25200), night("2025-01-09", 27000.5), night("2025-03-01", 21600)];
  const second = [night("2025-03-02", 18000), night("2025-01-09", 26000), night("2025-03-04", 25200)];
  const before = structuredClone([first, second]);
  assert.deepEqual(differences.compare(first, second, 2025), {
    measure: "sleep",
    neither: 0,
    rows: [
      { day: "2025-01-09", a: 27000.5, b: 26000, diff: -1000.5 },
      { day: "2025-03-01", a: 21600, b: null, diff: null },
      { day: "2025-03-02", a: null, b: 18000, diff: null },
      { day: "2025-03-04", a: 25200, b: 25200, diff: 0 },
    ],
    paired: 2,
    onlyA: 1,
    onlyB: 1,
    median: null,
    absolute: null,
  });
  assert.deepEqual([first, second], before);
});

test("the gap card counts shared dates within each inclusive limit in seconds", () => {
  const gaps = [null, -1800, 1801, null, -900, 900.5, 301, 300, 0];
  const a = gaps.map((_, i) => night("2026-01-0" + (i + 1), 24000, { rem: 2100 }));
  const b = a.map((n, i) => ({ ...n, rem: gaps[i] == null ? null : 2100 + gaps[i] }));
  const expected = [{ minutes: 5, count: 2 }, { minutes: 15, count: 4 }, { minutes: 30, count: 6 }];
  for (const [first, second] of [[a, b], [b, a]]) {
    const result = differences.compare(first, second, 2026, -1, "rem");
    assert.equal(result.paired, 7);
    assert.deepEqual(differences.withinMinutes(result), expected);
    assert.equal(result.absolute, 900);
  }
});

test("a month keeps only its own dates and can be empty", () => {
  const first = [night("2024-12-31", 20000), night("2025-01-01", 21000), night("2025-10-01", 22000)];
  const second = [night("2025-01-31", 23000), night("2025-10-01", 22600), night("2026-01-01", 24000)];
  const days = (month) => differences.compare(first, second, 2025, month).rows.map((row) => row.day);
  assert.deepEqual(days(0), ["2025-01-01", "2025-01-31"]);
  assert.deepEqual(days(9), ["2025-10-01"]);
  assert.deepEqual(days(-1), ["2025-01-01", "2025-01-31", "2025-10-01"]);
  const empty = { measure: "sleep", rows: [], paired: 0, onlyA: 0, onlyB: 0, neither: 0, median: null, absolute: null };
  assert.deepEqual(differences.compare(first, second, 2025, 1), empty);
  assert.deepEqual(differences.compare([], [], 2025), empty);
});

test("dates stay in place across daylight saving time in any time zone", () => {
  const days = ["2025-03-08", "2025-03-09", "2025-03-10", "2025-11-01", "2025-11-02", "2025-11-03"];
  const zone = process.env.TZ;
  try {
    for (const name of ["America/Toronto", "Pacific/Auckland", "UTC"]) {
      process.env.TZ = name;
      const nights = days.map((day) => night(day, 25000));
      const result = differences.compare(nights, [...nights].reverse(), 2025);
      assert.deepEqual(
        result.rows.map((row) => row.day),
        days,
      );
      assert.equal(result.paired, 6);
      assert.equal(differences.compare(nights, [], 2025, 2).onlyA, 3);
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("29 February exists only in leap years", () => {
  for (const year of [2000, 2024]) {
    const leap = [night(year + "-02-29", 25000)];
    assert.equal(differences.compare(leap, leap, year, 1).paired, 1);
    assert.equal(differences.compare(leap, leap, year, 2).paired, 0);
  }
  for (const year of [2023, 2100])
    assert.throws(() => differences.compare([night(year + "-02-29", 25000)], [], year), /cannot be compared/);
});

test("the medians describe the paired differences, not the gap between two medians", () => {
  const first = january(20000, 21000, 22000, 23000, 24000);
  const second = january(21200, 21900, 21400, 22700, 24060);
  // The medians of the two sources are 22000 and 21900, which would give -100.
  const five = differences.compare(first, second, 2025);
  assert.equal(five.median, 60);
  assert.equal(five.absolute, 600);
  const swapped = differences.compare(second, first, 2025);
  assert.equal(swapped.median, -60);
  assert.equal(swapped.absolute, 600);

  // Nights from a single source change neither median. An even count keeps the decimals.
  first.push(night("2025-01-06", 25000), night("2025-01-07", 1));
  second.push(night("2025-01-06", 25000.25), night("2025-01-08", 86400));
  const six = differences.compare(first, second, 2025);
  assert.deepEqual([six.paired, six.onlyA, six.onlyB], [6, 1, 1]);
  assert.equal(six.median, 30.125);
  assert.equal(six.absolute, 450);
});

test("four pairs are not enough for a median, whatever the number of rows", () => {
  const first = january(20000, 21000, 22000, 23000, 24000);
  const result = differences.compare(first, [...first.slice(1), night("2025-01-09", 20000)], 2025);
  assert.deepEqual([result.paired, result.median, result.absolute], [4, null, null]);
  assert.equal(result.rows.length, 6);
});

test("the CSV has four columns and no other detail of the nights", () => {
  const first = [night("2025-01-02", 25200.5, { source: "private" }), night("2025-01-01", 20000)];
  const second = [night("2025-01-03", 18000, { hrv: 41 }), night("2025-01-02", 25000)];
  assert.equal(
    differences.csv(differences.compare(first, second, 2025)),
    "day,first_sleep_seconds,second_sleep_seconds,second_minus_first_seconds\n" +
      "2025-01-01,20000,,\n" +
      "2025-01-02,25200.5,25000,-200.5\n" +
      "2025-01-03,,18000,\n",
  );
  assert.equal(differences.csv(differences.compare([], [], 2025)).split("\n").length, 2);
});

test("invalid input gives one generic error, even outside the requested period", () => {
  const good = [night("2025-01-01", 86400), night("2025-01-02", 0.5)];
  assert.equal(differences.compare(good, good, 2025).paired, 2);
  const broken = [
    null,
    [null],
    [night("ignore-me", 20000)],
    [night("2025-1-01", 20000)],
    [night("2025-04-31", 20000)],
    [night("1999-12-31", 20000)],
    [night("2024-05-01", 20000), night("2024-05-01", 20000)],
    ...[0, -1, 86400.5, NaN, Infinity, "20000", null].map((sleep) => [night("2024-05-01", sleep)]),
  ];
  const error = { name: "Error", message: "These two sources cannot be compared." };
  for (const nights of broken) {
    assert.throws(() => differences.compare(nights, good, 2025), error);
    assert.throws(() => differences.compare(good, nights, 2025), error);
  }
  for (const year of [1999, 2101, 2025.5, "2025", undefined])
    assert.throws(() => differences.compare(good, good, year), error);
  for (const month of [-2, 12, 0.5, "1", null])
    assert.throws(() => differences.compare(good, good, 2025, month), error);
  for (const result of [null, {}]) assert.throws(() => differences.csv(result), error);
});

test("stage comparisons use their own matched dates and keep measured zeros", () => {
  const make = (values) => values.map((n, i) => night("2026-12-" + (25 + i), 27000, { deep: n }));
  const a = make([0, 1200, 300, 1200, 3000, null, 420]);
  const b = make([300, 0, 360, 1210, 3120, null, null]);
  b.push(night("2027-01-01", 27000, { deep: 0 }));
  const dec = differences.compare(a, b, 2026, 11, "deep");
  assert.deepEqual([dec.paired, dec.onlyA, dec.onlyB, dec.neither], [5, 1, 0, 1]);
  assert.deepEqual([dec.median, dec.absolute], [60, 120]);
  const swapped = differences.compare(b, a, "all", -1, "deep");
  assert.deepEqual([swapped.median, swapped.absolute], [-60, 120]);
  const all = differences.csv(differences.compare(a, b, "all", -1, "deep"));
  assert.equal(all, [
    "day,first_deep_seconds,second_deep_seconds,second_minus_first_seconds",
    "2026-12-25,0,300,300",
    "2026-12-26,1200,0,-1200",
    "2026-12-27,300,360,60",
    "2026-12-28,1200,1210,10",
    "2026-12-29,3000,3120,120",
    "2026-12-30,,,",
    "2026-12-31,420,,",
    "2027-01-01,,0,",
    "",
  ].join("\n"));
  for (const key of ["core", "rem"]) {
    const first = a.map((n) => ({ ...n, [key]: 0 }));
    const second = b.map((n, i) => i < 4 ? { ...n, [key]: 600 } : n);
    const stage = differences.compare(first, second, 2026, -1, key);
    assert.deepEqual([stage.paired, stage.median, stage.absolute], [4, null, null]);
    assert.match(differences.csv(stage), new RegExp("^day,first_" + key + "_seconds,second_" + key + "_seconds,"));
  }
  for (const key of ["light", "hrv", "unknown", "__proto__"])
    assert.throws(() => differences.compare(a, b, "all", -1, key));
  for (const deep of [NaN, -1, "0", 27001])
    assert.throws(() => differences.compare([{ ...a[0], deep }], b, 2027, -1, "deep"));
});

test("matching dates do not pair a night with a separate nap, even for equal durations and zero deep sleep", () => {
  const a = january(25200, 25200, 25200, 25200, 25200, 25200).map(row => ({ ...row, deep: 0 }));
  const b = a.map(row => ({ ...row, sleep: row.day.endsWith("6") ? 25200 : 25500, deep: 1200 }));
  const early = new Map(a.map(({ day }) => [day, [Date.parse(day) / 1000, Date.parse(day) / 1000 + 25200]]));
  const later = new Map(early);
  const at = i => early.get(a[i].day)[1];
  later.set(a[3].day, [at(3) - 1, at(3) + 25499]); // One second in common.
  later.set(a[4].day, [at(4), at(4) + 25500]); // Touching is not overlapping.
  later.set(a[5].day, [at(5) + 1, at(5) + 25201]);
  for (const measure of ["sleep", "deep"]) {
    const result = differences.compare(a, b, 2025, 0, measure, early, later);
    const diff = measure === "sleep" ? 300 : 1200;
    assert.deepEqual(result.rows.map(row => row.diff), [diff, diff, diff, diff, null, null]);
    assert.equal(result.paired, 4);
    assert.equal(result.onlyA + result.onlyB + result.neither, 0);
    assert.equal(result.median, null);
    assert.equal(result.absolute, null);
    assert.equal(differences.withinMinutes(result).at(-1).count, 4);
    assert.equal(differences.csv(result).trim().split("\n").at(-1),
      "2025-01-06," + (measure === "sleep" ? "25200,25200," : "0,1200,"));
    assert.deepEqual(differences.compare(b, a, "all", -1, measure, later, early).rows.map(r => r.diff),
      [-diff, -diff, -diff, -diff, null, null]);
  }
  // A date-only file has no evidence of a mismatch. Never infer one from clock labels.
  const partial = new Map(early);
  partial.delete(a[5].day);
  const saved = differences.compare(a, b, 2025, -1, "sleep", partial, later);
  assert.equal(saved.paired, 5);
  assert.equal(saved.median, 300);
  assert.equal(differences.compare(a, b, 2025, -1, "sleep", undefined, later).paired, 6);
});
