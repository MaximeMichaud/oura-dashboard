import assert from "node:assert/strict";
import test from "node:test";
import { OuraYear as year } from "../web/year/summary.mjs";

const KEYS = ["bed", "wake"];
const NIGHT = 22 * 60;
const MORNING = 10 * 60;
const date = (calendar, index) => new Date(Date.UTC(calendar, 0, 1 + index)).toISOString().slice(0, 10);
// Times go in the given order from January 1. A null keeps the night without this reading.
const nights = (calendar, key, times) =>
  times.map((minute, i) => ({
    day: date(calendar, i),
    sleep: 27000,
    [key]: minute == null ? null : year.wrap(minute),
  }));
// Alternate evenly so that each half of the history has the same mix.
const mix = (total, mornings, spread = 0) =>
  Array.from({ length: total }, (_, i) => {
    const morning = Math.floor(((i + 1) * mornings) / total) > Math.floor((i * mornings) / total);
    return (morning ? MORNING : NIGHT) + (spread ? ((i * 37) % (2 * spread + 1)) - spread : 0);
  });
function compare(key, before, after, paired = true, base = 2025) {
  const model = year.collection({
    source: "membership",
    nights: [...nights(2025, key, before), ...nights(2026, key, after)],
  });
  const data = year.describe(model, 2026, key);
  return { model, data, result: year.comparison(model, data, base, paired) };
}

test("the center, poster and weekday groups all withhold unstable times without losing any nights", () => {
  for (const key of KEYS) {
    const values = mix(56, 28);
    const { data } = compare(key, values, values);
    assert.equal(data.valid.length, 56);
    assert.equal(data.median, null);
    assert.deepEqual(data.weekdays, { count: 40, median: null });
    assert.deepEqual(data.weekend, { count: 16, median: null });
    assert.equal(data.months[0].median, null);
    assert.equal(data.months[0].count, 31);
    assert.equal(data.months[1].median, null);
    assert.equal(data.months[2].count, 0);
    assert.equal(year.displayMedian(key, [1450, 1430, 1440]), 1440);
    assert.equal(year.displayMedian("hrv", values), year.median(values));
  }
});

test("two years split between 22:00 and 10:00 give no difference to report", () => {
  for (const key of KEYS) {
    // One minute moves the widest gap, and with it both medians, to the other side of the clock.
    const before = Array.from({ length: 20 }, (_, i) => (i % 2 ? NIGHT : MORNING - (i ? 0 : 1)));
    const after = Array.from({ length: 20 }, (_, i) => (i % 2 ? NIGHT : MORNING + (i ? 0 : 1)));
    for (const paired of [true, false]) {
      const { result } = compare(key, before, after, paired);
      assert.ok(Math.abs(year.delta(key, result.selected.median, result.earlier.median)) >= 719);
      assert.equal(result.change, null);
      assert.equal(result.ambiguous, true);
      assert.equal(result.earlier.ambiguous, true);
      assert.equal(result.selected.ambiguous, true);
      // Every night still counts, and the raw median stays available.
      assert.equal(result.earlier.count, 20);
      assert.equal(result.selected.count, 20);
      assert.ok(Number.isFinite(result.earlier.median) && Number.isFinite(result.selected.median));
    }
  }
});

test("one night cannot swing a nearly even split by 12 hours", () => {
  for (const total of [5, 7, 21, 101, 365]) {
    const few = Math.floor(total / 2);
    for (const spread of [0, 45, 90]) {
      const { result } = compare("bed", mix(total, few, spread), mix(total, few + 1, spread));
      assert.equal(result.change, null, total + " nights, spread " + spread);
      assert.equal(result.ambiguous, true);
    }
  }
});

test("a minority of morning bedtimes does not hide an ordinary difference", () => {
  for (const total of [10, 20, 100, 365]) {
    for (const share of [0.05, 0.1, 0.2, 0.3]) {
      const before = mix(total, Math.floor(total * share), 40);
      const { result } = compare(
        "bed",
        before,
        before.map((n) => n + 25),
      );
      assert.equal(result.change, 25, total + " nights, " + share);
      assert.equal(result.ambiguous, false);
      assert.equal(result.selected.count, total);
    }
  }
  // Exactly 60% is not enough. The next night on the same side is.
  assert.equal(compare("bed", mix(20, 8), mix(20, 8)).result.ambiguous, true);
  assert.equal(compare("bed", mix(20, 7), mix(20, 7)).result.change, 0);
});

test("a lasting move from nights to mornings is still a difference", () => {
  const { result } = compare(
    "bed",
    mix(30, 3, 20),
    mix(30, 27, 20).map((n) => n - 60),
  );
  assert.equal(result.ambiguous, false);
  assert.ok(Math.abs(result.change) > 600, String(result.change));
});

test("only the year without a typical time is marked", () => {
  const { result } = compare("wake", mix(20, 0), mix(20, 10));
  assert.equal(result.earlier.ambiguous, false);
  assert.equal(result.earlier.median, NIGHT);
  assert.equal(result.selected.ambiguous, true);
  assert.equal(result.ambiguous, true);
  assert.equal(result.change, null);
});

test("bedtimes on both sides of midnight keep their short difference", () => {
  const around = (center) => Array.from({ length: 24 }, (_, i) => center + ((i * 35) % 181) - 90);
  for (const center of [1410, 0, 30, 720]) {
    const { result } = compare("bed", around(center), around(center + 20));
    assert.equal(result.change, 20, String(center));
    assert.equal(result.ambiguous, false);
    assert.equal(compare("bed", around(center + 20), around(center)).result.change, -20);
  }
});

test("the answer does not depend on where the clock starts", () => {
  const regular = mix(40, 0, 50);
  const split = mix(40, 20, 50);
  const mostly = mix(40, 10, 50);
  for (let turn = 0; turn < 1440; turn += 7) {
    const move = (list, by = 0) => list.map((n) => n + turn + by);
    assert.equal(compare("bed", move(regular), move(regular, 15)).result.change, 15, String(turn));
    assert.equal(compare("bed", move(split), move(split)).result.ambiguous, true, String(turn));
    // The cut can still move this median inside the main group, never to the other one.
    const { result } = compare("bed", move(mostly), move(mostly, 15));
    assert.equal(result.ambiguous, false, String(turn));
    assert.ok(Math.abs(result.change) <= 100, turn + " gives " + result.change);
  }
});

test("three equal shifts and times all around the clock have no typical hour", () => {
  const shifts = Array.from({ length: 30 }, (_, i) => 60 + (i % 3) * 480);
  const drifting = Array.from({ length: 48 }, (_, i) => i * 30);
  for (const times of [shifts, drifting]) {
    const { result } = compare("bed", times, times);
    assert.equal(result.ambiguous, true);
    assert.equal(result.change, null);
  }
});

test("missing dates leave both paired groups before the split is judged", () => {
  // The dates missing in 2025 hold every morning bedtime of 2026.
  const before = Array.from({ length: 20 }, (_, i) => (i % 2 ? NIGHT : null));
  const after = Array.from({ length: 20 }, (_, i) => (i % 2 ? NIGHT + 10 : MORNING));
  const paired = compare("bed", before, after).result;
  assert.deepEqual([paired.earlier.count, paired.selected.count], [10, 10]);
  assert.equal(paired.change, 10);
  assert.equal(paired.ambiguous, false);
  const every = compare("bed", before, after, false).result;
  assert.deepEqual([every.earlier.count, every.selected.count], [10, 20]);
  assert.equal(every.earlier.ambiguous, false);
  assert.equal(every.selected.ambiguous, true);
  assert.equal(every.change, null);
});

test("too few nights stay the reason when a short period is also split", () => {
  const { result } = compare("bed", mix(4, 2), mix(4, 2));
  assert.equal(result.change, null);
  assert.equal(result.ambiguous, false);
  assert.equal(result.earlier.ambiguous, true);
  const empty = compare("bed", [NIGHT, null, null], [null, NIGHT, NIGHT]).result;
  assert.deepEqual([empty.earlier.count, empty.earlier.median, empty.earlier.ambiguous], [0, null, false]);
});

test("history halves use the same rule", () => {
  for (const base of ["history", null]) {
    const split = compare("bed", mix(20, 10), mix(20, 10), false, base).result;
    assert.equal(split.ambiguous, true);
    assert.equal(split.change, null);
    const mostly = compare("bed", mix(20, 4), mix(20, 4), false, base).result;
    assert.equal(mostly.ambiguous, false);
    assert.equal(mostly.change, 0);
  }
});

test("a split year stays selected instead of falling back to a more distant one", () => {
  const model = year.collection({
    source: "membership",
    nights: [
      ...nights(2024, "bed", mix(20, 0)),
      ...nights(2025, "bed", mix(20, 10)),
      ...nights(2026, "bed", mix(20, 0)),
    ],
  });
  const data = year.describe(model, 2026, "bed");
  assert.equal(year.comparisonOptions(model, data).selected, 2025);
  assert.equal(year.comparison(model, data, 2025, true).ambiguous, true);
  assert.equal(year.comparison(model, data, 2024, true).change, 0);
});

test("measures without a clock never carry a split schedule", () => {
  const { model } = compare("bed", mix(20, 10), mix(20, 10));
  const result = year.comparison(model, year.describe(model, 2026, "sleep"), 2025, true);
  assert.equal(result.change, 0);
  assert.equal(result.ambiguous, false);
  assert.equal("ambiguous" in result.earlier, false);
});
