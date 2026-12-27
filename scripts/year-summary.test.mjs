import assert from "node:assert/strict";
import test from "node:test";
import { OuraYear as year } from "../web/year/summary.mjs";

const example = (day, sleep, values = {}) => ({ day, sleep, ...values });
const load = (...nights) => year.collection({ source: "membership", nights });

test("an isolated night is shown once, even across leap days, with no zero-filled gaps", () => {
  const model = load(example("2024-02-29", 18000, { deep: 0, hrv: 0, low: 0, wake: 0 }));
  assert.deepEqual(year.available(model, 2024), ["sleep", "deep", "wake"]);
  const data = year.describe(model, 2024, "deep");
  assert.equal(data.days.length, 366);
  assert.equal(data.months[1].days.length, 29);
  assert.equal(data.median, 0);
  assert.equal(data.months[1].count, 1);
  assert.equal(data.months[2].median, null);
  assert.equal(data.days[59].day, "2024-02-29");
  assert.equal(data.days[59].value, 0);
  assert.equal(data.days[58].value, null);
  assert.equal(data.fraction(0), 0.5);
  assert.equal(year.comparison(model, data, null), null);
  assert.equal(data.total, 18000);
  assert.equal(year.wrap(year.describe(model, 2024, "wake").median), 0);
});

test("one median per measured field, groups use the sleep day even across DST", () => {
  const model = load(
    example("2025-11-03", 18000, { hrv: 40 }),
    example("2025-11-01", 26000, { low: 41 }),
    example("2025-11-02", 22000, { hrv: 60 }),
    example("2025-11-05", 21000, { hrv: 1000 }),
    example("2025-11-07", 30000, { hrv: null }),
  );
  const result = year.describe(model, 2025, "sleep");
  assert.equal(result.days.length, 365);
  assert.equal(result.total, 117000);
  assert.equal(result.median, 22000);
  assert.deepEqual(result.weekdays, { count: 3, median: 21000 });
  assert.deepEqual(result.weekend, { count: 2, median: 24000 });
  const hrv = year.describe(model, 2025, "hrv");
  assert.equal(hrv.valid.length, 3);
  assert.equal(hrv.median, 60);
  assert.equal(hrv.weekend.count, 1);
  assert.equal(hrv.months[10].median, 60);
  assert.equal(hrv.fraction(40), 0);
  assert.equal(hrv.fraction(1000), 1);
  assert.equal(hrv.first, "2025-11-02");
  assert.equal(hrv.last, "2025-11-05");
});

test("times around midnight and midday stay on the same clock arc", () => {
  const model = load(
    example("2026-01-02", 20000, { bed: 1430, wake: 720 - 10 }),
    example("2026-01-03", 20000, { bed: 10, wake: 720 + 10 }),
  );
  const bed = year.describe(model, 2026, "bed");
  assert.equal(year.wrap(bed.median), 0);
  assert.equal(year.wrap(year.describe(model, 2026, "wake").median), 720);
  assert.equal(year.delta("bed", bed.weekend.median, bed.weekdays.median), 20);
  assert.equal(year.delta("bed", 1430, 10), -20);
  assert.equal(year.delta("wake", 10, 1430), 20);
  assert.equal(year.delta("sleep", 21310, 21110), 3);
  assert.equal(year.delta("hrv", 41.1, 39.4), 1.7);
  assert.equal(year.delta("sleep", null, 12000), null);
});

test("previous dates follow the measured first and last day, not all of last year", () => {
  const model = load(
    example("2023-01-01", 12000),
    example("2023-01-02", 24000),
    example("2023-02-28", 26000),
    example("2023-03-01", 36000),
    example("2024-01-02", 18000),
    example("2024-02-29", 18000),
  );
  assert.deepEqual(model.years, [2024, 2023]);
  const current = year.describe(model, 2024, "sleep");
  const all = year.comparison(model, current, 2023);
  assert.deepEqual(all.earlier, { from: "2023-01-02", to: null, median: 25000, count: 2 });
  const paired = year.comparison(model, current, 2023, true);
  assert.equal(paired.earlier.median, 24000);
  assert.equal(paired.selected.count, 1);
  assert.equal(paired.change, null);
});

test("unexpected dates, duplicates and invalid durations are rejected without echoing the row", () => {
  for (const rows of [
    [],
    [null],
    [example("2023-02-29", 1)],
    [example("2024-01-07", 0)],
    [example("2026-01-01", Infinity)],
    [example("ignore-me", 1200)],
    [example("2023-10-11", 7200), example("2023-10-11", 7500)],
  ]) {
    assert.throws(
      () => load(...rows),
      (err) => !String(err).includes("ignore-me"),
    );
  }
  const model = year.collection({
    nights: [example("2025-01-01", 21000, { deep: 40000, bed: -1, wake: 1440, note: "private" })],
    skipped: 2,
    source: "demo",
  });
  assert.deepEqual(year.available(model, 2025), ["sleep"]);
  assert.equal(model.skipped, 2);
  assert.equal(model.demo, true);
  assert.equal(model.days.get("2025-01-01").note, undefined);
});

test("pairing drops missing readings from both groups and requires five measured pairs", () => {
  const all = [];
  for (const calendar of [2024, 2025]) {
    for (let i = 1; i <= 8; i++) {
      const gap = calendar === 2024 ? i === 1 : i === 2;
      all.push(example(calendar + "-03-0" + i, 22000, { hrv: gap ? null : (calendar === 2024 ? 40 : 45) + i }));
    }
  }
  const model = load(...all);
  const data = year.describe(model, 2025, "hrv");
  const paired = year.comparison(model, data, 2024, true);
  assert.equal(paired.earlier.count, 6);
  assert.equal(paired.selected.count, 6);
  assert.equal(paired.change, 5);
  assert.equal(year.comparison(model, data, 2024).earlier.count, 7);
  const half = year.comparison(model, data, null);
  assert.equal(half.earlier.to, "2025-03-04");
  assert.equal(half.selected.from, "2025-03-05");
  assert.equal(half.change, null);
});
