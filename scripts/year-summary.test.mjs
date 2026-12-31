import assert from "node:assert/strict";
import test from "node:test";
import { OuraYear as year } from "../web/year/summary.mjs";

const example = (day, sleep, values = {}) => ({ day, sleep, ...values });
const load = (...nights) => year.collection({ source: "membership", nights });

test("weekday medians use the report date and keep missing and zero readings distinct", () => {
  const model = load(
    example("2026-01-01", 18000, { deep: 0, bed: 1430 }),
    example("2026-01-08", 25200, { deep: 2400, bed: 10 }),
    example("2026-01-15", 28800),
    example("2026-01-18", 24900),
    example("2027-01-07", 27900),
    example("2028-02-29", 23900),
  );
  const nights = year.describe(model, 2026, "sleep").byWeekday;
  assert.deepEqual(nights.map(row => row.days.length), [52, 52, 52, 53, 52, 52, 52]);
  assert.deepEqual(nights.map(row => row.count), [0, 0, 0, 3, 0, 0, 1]);
  assert.equal(nights[3].median, 25200);
  assert.equal(nights[6].median, 24900);
  assert.equal(nights[1].median, null);
  const thursday = year.describe(model, 2026, "deep").byWeekday[3];
  assert.equal(thursday.count, 2);
  assert.equal(thursday.median, 1200);
  assert.equal(year.wrap(year.describe(model, 2026, "bed").byWeekday[3].median), 0);
  const leap = year.describe(model, 2028, "sleep").byWeekday;
  assert.deepEqual(leap.map(row => row.days.length), [52, 52, 52, 52, 52, 53, 53]);
  assert.equal(leap[1].count, 1);
  assert.equal(leap[1].median, 23900);
});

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
  assert.deepEqual(all.earlier, { from: "2023-01-02", to: "2023-02-28", median: 25000, count: 2 });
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

test("matched bounds use the first and last shared readings, even in reverse order or on leap day", () => {
  const model = load(...[
    ["2024-12-31", 75], ["2024-03-02", null], ["2024-03-01", 60], ["2024-02-29", 25],
    ["2024-01-01", 30], ["2023-03-02", 41], ["2023-03-01", 55], ["2023-01-01", null],
    ["2020-02-29", 45], ["2019-05-01", 85],
  ].map(([day, hrv]) => example(day, 23858, { hrv })));
  function span(a, b, key = "hrv", paired = true) {
    const { selected, earlier } = year.comparison(model, year.describe(model, a, key), b, paired);
    return [selected, earlier].map(g => [g.from, g.to, g.count]);
  }
  const single = [["2024-03-01", "2024-03-01", 1], ["2023-03-01", "2023-03-01", 1]];
  assert.deepEqual(span(2024, 2023), single);
  assert.deepEqual(span(2023, 2024), single.toReversed());
  assert.deepEqual(span(2024, 2023, "sleep")[0], ["2024-01-01", "2024-03-02", 3]);
  assert.deepEqual(span(2024, 2023, "hrv", false)[0], ["2024-01-01", "2024-12-31", 4]);
  assert.deepEqual(span(2024, 2023, "hrv", false)[1], ["2023-03-01", "2023-03-02", 2]);
  assert.deepEqual(span(2020, 2019, "hrv", false)[1], [null, null, 0]);
  assert.deepEqual(span(2024, 2020)[0], ["2024-02-29", "2024-02-29", 1]);
  assert.deepEqual(span(2020, 2019), [[null, null, 0], [null, null, 0]]);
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

test("a non-overlapping history at New Year still compares its two halves", () => {
  const rows = Array.from({ length: 20 }, (_, i) =>
    example(new Date(Date.UTC(2025, 11, 22 + i)).toISOString().slice(0, 10), i < 10 ? 25200 : 27000),
  );
  const model = load(...rows.reverse());
  for (const y of [2025, 2026]) {
    const data = year.describe(model, y, "sleep");
    assert.equal(year.comparisonOptions(model, data).selected, "history");
    const groups = year.comparison(model, data, "history");
    assert.deepEqual(groups.earlier, { from: "2025-12-22", to: "2025-12-31", count: 10, median: 25200 });
    assert.deepEqual(groups.selected, { from: "2026-01-01", to: "2026-01-10", count: 10, median: 27000 });
    assert.equal(groups.change, 30);
    assert.equal(year.comparisonOptions(model, data, 2026).selected, y === 2025 ? 2026 : "history");
  }
});
test("coverage bias can change the sign of a comparison even with a common span", () => {
  const model = load(
    ...Array.from({ length: 10 }, (_, i) =>
      example("2025-01-" + String(i + 1).padStart(2, "0"), i < 5 ? 28800 : 21600),
    ),
    ...Array.from({ length: 5 }, (_, i) => example("2026-01-0" + (i + 1), 28200)),
    example("2026-01-10", 21000),
  );
  const data = year.describe(model, 2026, "sleep");
  const choice = year.comparisonOptions(model, data);
  assert.equal(choice.selected, 2025);
  assert.equal(year.comparison(model, data, choice.selected, true).change, -10);
  assert.equal(year.comparison(model, data, choice.selected, false).change, 50);
  assert.equal(year.comparisonOptions(model, data, "history").selected, "history");
});

test("history only spans dates with data for this measure", () => {
  const model = load(
    example("2022-01-02", 24800),
    example("2025-12-28", 24800, { hrv: 35 }),
    example("2026-01-03", 24800, { hrv: 42 }),
    example("2026-07-01", 24800),
  );
  const data = year.describe(model, 2026, "hrv");
  const choice = year.comparisonOptions(model, data);
  assert.deepEqual(choice, { years: [2025], selected: "history" });
  const comparison = year.comparison(model, data, "history");
  assert.deepEqual(comparison.earlier, { from: "2025-12-28", to: "2025-12-30", count: 1, median: 35 });
  assert.deepEqual(comparison.selected, { from: "2025-12-31", to: "2026-01-03", count: 1, median: 42 });
  assert.equal(comparison.change, null);
});

test("an intervening year with no shared dates does not hide the last comparable year", () => {
  const model = load(
    ...[2024, 2025, 2026].flatMap((y) =>
      Array.from({ length: 10 }, (_, i) =>
        example(
          y + (y === 2025 ? "-09-" : "-02-") + String(i + 1).padStart(2, "0"),
          y === 2024 ? 25200 : y === 2025 ? 28800 : 24300,
        ),
      ),
    ),
  );
  const current = year.describe(model, 2026, "sleep");
  assert.deepEqual(year.comparisonOptions(model, current), { years: [2025, 2024], selected: 2024 });
  assert.equal(year.comparisonOptions(model, current, 2025).selected, 2025);
  assert.equal(year.comparisonOptions(model, current, "history").selected, "history");
  assert.equal(year.comparisonOptions(model, year.describe(model, 2024, "sleep")).selected, 2026);
  assert.equal(year.comparisonOptions(model, year.describe(model, 2025, "sleep")).selected, "history");
});

test("a midweek shift cannot move a weekend median or reverse a comparison around midnight", () => {
  const hours = [660, 720, 1280, 1300, 1300, 1400, 0, 1320];
  const nights = hours.map((bed, i) => example("2026-01-" + ["03", "04", "10", "11", "17", "18", "24", "25"][i], 23200, { bed }));
  const office = [2, 3, 4, 5, 6].map(i => example("2026-02-0" + i, 24600, { bed: 1320 }));
  const shift = example("2026-02-10", 22000, { bed: 300 });
  for (const rows of [[...nights, ...office, shift].reverse(), nights, [...nights, ...office]]) {
    const report = year.describe(load(...rows), 2026, "bed");
    assert.equal(year.wrap(report.months[0].median), 1300);
    assert.equal(year.wrap(report.weekend.median), 1300);
    if (rows.length > nights.length) assert.equal(report.weekChange, -20);
  }
});

test("a weekday clock uses only that weekday to decide whether there is a typical time", () => {
  function monday(hours, extras) {
    const nights = hours.map((wake, i) => example(new Date(Date.UTC(2026, 0, 5 + 7 * i)).toISOString().slice(0, 10), 23400, { wake }));
    const others = extras.map((wake, i) => example("2026-01-0" + (6 + i), 22100, { wake }));
    return year.describe(load(...nights, ...others), 2026, "wake").byWeekday[0];
  }
  const stable = monday([480, 720, 20, 1240, 1320, 1260], [1320, 1080, 420]);
  assert.equal(stable.count, 6);
  assert.equal(year.wrap(stable.median), 1390);
  const varied = monday([600, 180, 40, 1240, 1220, 20, 1320], [1320, 900, 660]);
  assert.equal(varied.count, 7);
  assert.equal(varied.median, null);
});

test("a clock midpoint inside the annual gap still fits on the scale", () => {
  const nights = [1260, 1275, 45, 60].map((bed, i) => example("2026-01-" + ["05", "12", "19", "26"][i], 19800, { bed }));
  const others = Array.from({ length: 10 }, (_, i) =>
    example(new Date(Date.UTC(2026, 0, 6 + 7 * i)).toISOString().slice(0, 10), 27000, { bed: 120 + i * 120 }));
  const report = year.describe(load(...nights, ...others), 2026, "bed");
  const monday = report.byWeekday[0].median;
  assert.equal(year.wrap(monday), 1380);
  assert.ok(report.min <= monday && monday <= report.max);
  assert.ok(report.fraction(monday) < report.fraction(report.days[18].value));
});

test("the weekend comparison gives no direction if the two clock shifts disagree", () => {
  const nights = Array.from({ length: 21 }, (_, i) => {
    const d = new Date(Date.UTC(2026, 0, 5 + i));
    const clocks = i % 7 < 5 ? { bed: 1320, wake: 300 } : { bed: 540, wake: 1050 };
    return example(d.toISOString().slice(0, 10), i % 7 < 5 ? 21900 : 23700, clocks);
  });
  const model = load(...nights);
  for (const key of ["bed", "wake"]) {
    const report = year.describe(model, 2026, key);
    assert.equal(report.weekUncertain, true);
    assert.equal(report.weekChange, null);
    assert.equal(report.weekend.count, 6);
    assert.notEqual(report.weekend.median, null);
  }
  assert.equal(year.describe(model, 2026, "sleep").weekChange, 30);
});

test("conflicting clock directions keep the two years and both medians", () => {
  const days = (y, from, clocks, size = 5) => Array.from({ length: size }, (_, i) =>
    example(new Date(Date.UTC(y, 0, from + i)).toISOString().slice(0, 10), 24000, clocks));
  const a = { bed: 1320, wake: 360 }, b = { bed: 570, wake: 1110 };
  const model = load(...days(2024, 1, b), ...days(2025, 1, a), ...days(2026, 1, b));
  for (const key of ["bed", "wake"]) {
    assert.equal(year.comparisonOptions(model, year.describe(model, 2026, key)).selected, 2025);
    for (const [y, other, left, right] of [[2026, 2025, a, b], [2025, 2026, b, a]]) {
      for (const paired of [true, false]) {
        const result = year.comparison(model, year.describe(model, y, key), other, paired);
        assert.equal(result.change, null);
        assert.equal(result.uncertain, true);
        assert.equal(result.ambiguous, false);
        assert.equal(year.wrap(result.earlier.median), left[key]);
        assert.equal(year.wrap(result.selected.median), right[key]);
      }
    }
    const half = load(...days(2026, 1, a), ...days(2026, 6, b));
    for (const base of [null, "history"]) {
      const result = year.comparison(half, year.describe(half, 2026, key), base);
      assert.equal(result.uncertain, true);
      assert.equal(result.change, null);
    }
  }
  const compare = (wake, length) => {
    const target = load(...days(2025, 1, a), ...days(2026, 1, { ...b, wake }, length));
    return year.comparison(target, year.describe(target, 2026, "bed"), 2025, true);
  };
  assert.equal(compare(1050).change, 690);
  assert.equal(compare(1080).change, 690);
  assert.equal(compare(null).change, 690);
  assert.equal(compare(1110, 4).change, null);
  assert.ok(!compare(1110, 4).uncertain);
});

test("one night uses the previous 28 calendar dates even across New Year", () => {
  const nights = [
    example("2026-12-05", 86400, { hrv: 140 }), // One day before the reference starts.
    example("2026-12-06", 25175, { deep: 0, hrv: 36 }),
    example("2026-12-12", 24600, { deep: 1800, hrv: 43 }),
    example("2026-12-15", 25230, { deep: 1200, hrv: 44 }),
    example("2026-12-31", 28800, { deep: 3000, hrv: 52 }),
    example("2027-01-01", 25500, { hrv: 39 }),
    example("2027-01-02", 19200, { hrv: 68 }),
    example("2027-01-03", 20460, { deep: 0, hrv: 24 }),
    example("2027-01-04", 3600),
  ];
  const model = load(...nights.reverse());
  const { from, to, rows } = year.priorNights(model, "2027-01-03");
  assert.equal(from, "2026-12-06");
  assert.equal(to, "2027-01-02");
  assert.deepEqual(rows, [
    { key: "sleep", value: 20460, count: 6, median: 25202.5, change: -79 },
    { key: "deep", value: 0, count: 4, median: null, change: null },
    { key: "hrv", value: 24, count: 6, median: 43.5, change: -19.5 },
  ]);
  // A missing measure does not substitute a different night's reading.
  const next = year.priorNights(model, "2027-01-04").rows;
  assert.deepEqual(next.find(row => row.key === "hrv"), { key: "hrv", value: null, count: 6, median: 43.5, change: null });
  assert.equal(year.priorNights(model, "2026-12-30"), null);
});

test("one night needs five reference readings per measure, including zero deep sleep", () => {
  const model = load(...["02-02", "02-03", "02-05", "02-13", "02-29", "03-01"].map((day, i) =>
    example("2024-" + day, 19830 + i * 60, { deep: [0, 0, 0, 540, 1200, 0][i] })));
  const { from, to, rows } = year.priorNights(model, "2024-03-01");
  assert.deepEqual([from, to], ["2024-02-02", "2024-02-29"]);
  assert.deepEqual(rows, [
    { key: "sleep", value: 20130, count: 5, median: 19950, change: 3 },
    { key: "deep", value: 0, count: 5, median: 0, change: 0 },
  ]);
  const first = year.priorNights(model, "2024-02-02").rows;
  assert.equal(first[0].count, 0);
  assert.equal(first[0].change, null);
});

test("decimal readings on either side of a rounding tie give the same median across views", () => {
  const raw = [10, 10.1, 10.1, 10.2, 10.2, 11];
  const nights = [...raw, 11].map((hrv, i) => example("2026-01-0" + (i + 1), 25200, { hrv }));
  const model = load(...nights);
  assert.equal(year.median(raw), 10.15);
  assert.equal(year.describe(load(...nights.slice(0, -1)), 2026, "hrv").median, 10.15);
  const hrv = year.priorNights(model, nights.at(-1).day).rows.find(row => row.key === "hrv");
  assert.equal(hrv.median, 10.15);
  assert.equal(hrv.change, 0.8);
  assert.equal(year.median([10.099999, 10.2]), 10.1499995);
  assert.equal(year.delta("hrv", 11, year.median([10.099999, 10.2])), 0.9);
  assert.equal(year.median([10.09999993, 10.09999993]), 10.09999993);
});
