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

test("a month keeps only its own dates and can be empty", () => {
  const first = [night("2024-12-31", 20000), night("2025-01-01", 21000), night("2025-10-01", 22000)];
  const second = [night("2025-01-31", 23000), night("2025-10-01", 22600), night("2026-01-01", 24000)];
  const days = (month) => differences.compare(first, second, 2025, month).rows.map((row) => row.day);
  assert.deepEqual(days(0), ["2025-01-01", "2025-01-31"]);
  assert.deepEqual(days(9), ["2025-10-01"]);
  assert.deepEqual(days(-1), ["2025-01-01", "2025-01-31", "2025-10-01"]);
  const empty = { rows: [], paired: 0, onlyA: 0, onlyB: 0, median: null, absolute: null };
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
