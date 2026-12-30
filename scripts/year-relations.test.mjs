import assert from "node:assert/strict";
import test from "node:test";
import { NightRelations } from "../web/year/relations.mjs";
import { OuraYear } from "../web/year/summary.mjs";

const { analyze, csv } = NightRelations;
const KEYS = ["sleep", "deep", "hrv", "low", "bed", "wake"];
const HRV = [42, 38, 55, 42, 61, 47, 38, 50, 42, 66, 47, 53, 38, 58, 50, 45];
const LOW = [52, 55, 49, 52, 46, 50, 57, 50, 53, 45, 51, 50, 54, 47, 50, 52];
const BED = [1410, 1425, 5, 1438, 20, 1395, 0, 35, 1425, 1380, 10, 1410, 50, 1400, 5, 1439];

const date = (i) => new Date(Date.UTC(2024, 1, 20 + i)).toISOString().slice(0, 10);
// The rows go through the reader first, exactly like in the page.
const load = (...nights) =>
  OuraYear.collection({ nights: nights.map((night) => ({ sleep: 25200, ...night })) }).byYear.get(2024);
const series = (columns) =>
  load(
    ...Object.values(columns)[0].map((_, i) => ({
      day: date(i),
      ...Object.fromEntries(Object.entries(columns).map(([key, values]) => [key, values[i]])),
    })),
  );
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} is not ${expected}`);

// Spearman written another way: ranks counted one by one, then the textbook Pearson formula.
function spearman(xs, ys) {
  const rank = (list) =>
    list.map((n) => 0.5 + list.filter((m) => m < n).length + list.filter((m) => m === n).length / 2);
  const mean = (list) => list.reduce((sum, n) => sum + n, 0) / list.length;
  const [u, v] = [rank(xs), rank(ys)];
  const cross = (a, b) => mean(a.map((n, i) => n * b[i])) - mean(a) * mean(b);
  return cross(u, v) / Math.sqrt(cross(u, u) * cross(v, v));
}

// A fixed sequence, so a failure can be replayed.
function sequence(seed) {
  let state = seed;
  return (limit) => {
    state = (state * 48271) % 2147483647;
    return state % limit;
  };
}

test("only complete nights are kept, by date, with real zeros and the original units", () => {
  const rows = load(
    { day: "2024-03-02", deep: 5400, wake: 0, hrv: 41.25 },
    { day: "2024-02-29", deep: 0, wake: 15 },
    { day: "2024-03-01", wake: 10 },
    { day: "2024-01-31", deep: 3600.5 },
    { day: "2024-01-30", deep: 1800, wake: 20 },
  );
  const before = structuredClone(rows);
  assert.deepEqual(analyze(rows, "deep", "wake"), {
    points: [
      { day: "2024-01-30", x: 1800, y: 1460 },
      { day: "2024-02-29", x: 0, y: 1455 },
      { day: "2024-03-02", x: 5400, y: 1440 },
    ],
    rho: null,
    reason: "few",
  });
  assert.deepEqual(rows, before);
  assert.deepEqual(analyze(rows, "hrv", "deep").points, [{ day: "2024-03-02", x: 41.25, y: 5400 }]);
  assert.deepEqual(analyze(rows, "hrv", "low"), { points: [], rho: null, reason: "few" });
  assert.deepEqual(analyze([], "bed", "wake"), { points: [], rho: null, reason: "few" });
});

test("the coefficient matches pandas on fixed nights with ties", () => {
  const rows = series({ hrv: HRV, low: LOW, bed: BED });
  // pandas 3.1: DataFrame.rank().corr(), with the times before noon moved to the next day.
  near(analyze(rows, "hrv", "low").rho, -0.9812918233623581);
  near(analyze(rows, "bed", "hrv").rho, -0.16555531643231372);
  assert.equal(analyze(rows, "bed", "hrv").reason, null);
  for (const [x, y] of [
    ["hrv", "low"],
    ["bed", "hrv"],
  ])
    assert.equal(analyze(rows, x, y).rho, analyze([...rows].reverse(), y, x).rho);
});

test("the coefficient matches a separate calculation on generated nights with gaps", () => {
  const next = sequence(20240229);
  const rows = load(
    ...Array.from({ length: 300 }, (_, i) => ({
      day: date(i),
      sleep: 18000 + next(40) * 300,
      deep: next(9) ? next(60) * 60 : null,
      hrv: next(7) ? 20 + next(400) / 10 : null,
      low: next(5) ? 40 + next(20) : null,
      bed: next(6) ? (1320 + next(240)) % 1440 : null,
      wake: next(6) ? 330 + next(240) : null,
    })),
  );
  // Both clocks are cut in the daytime or the evening, so the morning comes after 24:00.
  const line = (key, n) => ((key === "bed" || key === "wake") && n < 720 ? n + 1440 : n);
  for (const x of KEYS)
    for (const y of KEYS.filter((key) => key !== x)) {
      const both = rows.filter((row) => row[x] !== null && row[y] !== null);
      const result = analyze(rows, x, y);
      assert.equal(result.reason, null);
      assert.deepEqual(
        result.points,
        both.map((row) => ({ day: row.day, x: line(x, row[x]), y: line(y, row[y]) })),
      );
      near(
        result.rho,
        spearman(
          both.map((row) => line(x, row[x])),
          both.map((row) => line(y, row[y])),
        ),
      );
    }
});

test("a full agreement, a full reversal and no agreement give exactly 1, -1 and 0", () => {
  const up = Array.from({ length: 366 }, (_, i) => i);
  const year = up.map((i) => ({
    day: new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10),
    sleep: 20000 + i ** 2 / 10,
    hrv: 20 + Math.sqrt(i),
    low: 400 - i,
    deep: Math.abs(i - 182.5),
  }));
  assert.equal(analyze(year, "sleep", "hrv").rho, 1);
  assert.equal(analyze(year, "sleep", "low").rho, -1);
  assert.equal(analyze(year, "deep", "sleep").rho, 0);
});

test("fewer than 14 pairs or a constant measure keep their points without a coefficient", () => {
  const rows = series({ hrv: HRV, low: LOW, bed: BED.map(() => 1430), wake: BED.map((_, i) => i * 90) });
  assert.equal(analyze(rows.slice(0, 13), "hrv", "low").reason, "few");
  assert.equal(analyze(rows.slice(0, 13), "hrv", "low").rho, null);
  assert.equal(analyze(rows.slice(0, 14), "hrv", "low").reason, null);
  // Missing readings do not count towards the 14 pairs.
  const gap = rows.slice(0, 14).map((row, i) => (i ? row : { ...row, low: null }));
  assert.equal(analyze(gap, "hrv", "low").reason, "few");
  for (const key of ["sleep", "bed"]) {
    const result = analyze(rows, key, "wake");
    assert.equal(result.reason, "constant");
    assert.equal(result.rho, null);
    assert.equal(result.points.length, 16);
    assert.equal(analyze(rows.slice(0, 13), "wake", key).reason, "few");
  }
});

test("clocks unfold like the year chart, even when they are too spread out for a coefficient", () => {
  const next = sequence(7);
  let loose = 0;
  for (let round = 0; round < 200; round++) {
    const width = 1 + next(1440);
    const from = next(1440);
    const bed = Array.from({ length: 14 + next(8) }, () => (from + next(width)) % 1440);
    const rows = series({ bed, hrv: bed.map((_, i) => 20 + i) });
    const { points, reason } = analyze(rows, "bed", "hrv");
    const chart = OuraYear.describe(OuraYear.collection({ nights: rows }), 2024, "bed");
    assert.deepEqual(
      points.map((point) => point.x),
      chart.valid.map((day) => day.value),
    );
    if (chart.min !== chart.max) assert.equal(reason, chart.max - chart.min > 720 ? "clock" : null);
    loose += reason === "clock";
  }
  assert.ok(loose > 20 && loose < 180);
  // Three equal gaps: the cut nearest to noon wins, as in the chart.
  const even = series({ bed: [0, 480, 960], hrv: [40, 41, 42] });
  assert.deepEqual(
    analyze(even, "bed", "hrv").points.map((point) => point.x),
    [1440, 1920, 960],
  );
  assert.deepEqual(
    OuraYear.describe(OuraYear.collection({ nights: even }), 2024, "bed").valid.map((day) => day.value),
    [1440, 1920, 960],
  );
});

test("moving every clock by the same amount never changes the coefficient", () => {
  const expected = analyze(series({ bed: BED, hrv: HRV }), "bed", "hrv").rho;
  for (let shift = 0; shift < 1440; shift += 7) {
    const bed = BED.map((minute) => (minute + shift) % 1440);
    assert.equal(analyze(series({ bed, hrv: HRV }), "bed", "hrv").rho, expected);
  }
});

test("a clock spanning at least 12 hours has no coefficient", () => {
  const wake = (...times) => series({ hrv: HRV, wake: HRV.map((_, i) => times[i % times.length]) });
  const reason = (...times) => {
    const [a, b] = [analyze(wake(...times), "wake", "hrv"), analyze(wake(...times), "hrv", "wake")];
    assert.equal(a.reason, b.reason);
    assert.equal(a.rho === null, a.reason !== null);
    assert.equal(a.points.length, 16);
    return a.reason;
  };
  assert.equal(reason(300, 700, 1019), null);
  assert.equal(reason(300, 700, 1020), "clock");
  assert.equal(reason(300, 700, 1021), "clock");
  assert.equal(reason(1100, 60, 379), null);
  assert.equal(reason(1100, 60, 380), "clock");
  assert.equal(reason(1100, 60, 381), "clock");
  assert.equal(reason(0, 480, 960), "clock");
  // Exactly 12 h apart, both ways around the clock are as short: the sign would be a coin toss.
  assert.equal(reason(300, 1020), "clock");
  assert.equal(reason(300, 1019), null);
});

test("a third clock time cannot decide which way a twelve-hour shift went", () => {
  for (let move = 0; move < 1440; move += 17) {
    const turn = (v) => (v + move) % 1440;
    for (const delta of [-60, 60]) {
      const rows = shifts(1020, move).map((row, i) => ({
        ...row, bed: turn(i < 7 ? 1320 : 600), sleep: i < 7 ? 21600 : 24300,
      }));
      rows.push({ day: "2027-01-15", bed: turn(1320 + delta), wake: turn(300 + delta), sleep: 21600 });
      for (const key of ["wake", "bed"]) {
        for (const [x, y, offset] of [[key, "sleep", 0], ["sleep", key, 1], [key, "sleep", -1]]) {
          const result = analyze(rows, x, y, offset);
          assert.equal(result.reason, "clock");
          assert.equal(result.rho, null);
          assert.equal(NightRelations.pearson(result), null);
          assert.equal(result.points.length, offset ? 14 : 15);
        }
      }
      if (delta < 0) continue; // Moving earlier would now span more than twelve hours.
      // A narrow wake range does not rescue an exactly opposite bedtime.
      for (const row of rows.slice(7, 14)) row.wake = turn(1019);
      assert.equal(analyze(rows, "wake", "sleep").reason, "schedule");
      for (const row of rows.slice(7, 14)) row.bed = turn(599);
      assert.equal(analyze(rows, "wake", "sleep").reason, null);
    }
  }
});

test("a lone afternoon sleep is identified without dropping a night or guessing a correlation", () => {
  const observations = Array.from({ length: 365 }, (_, i) => ({
    day: date(i),
    sleep: 24000 + i * 10,
    wake: i === 8 ? 1065 : 308 + Math.floor((i % 90) * 1.9),
  }));
  for (const [x, y] of [
    ["wake", "sleep"],
    ["sleep", "wake"],
  ]) {
    const { points, reason, rho } = analyze(observations, x, y);
    assert.equal(reason, "clock");
    assert.equal(rho, null);
    assert.equal(points.length, 365);
    assert.deepEqual(NightRelations.clockExamples(points, x, y), [{ day: date(8), value: 1065, key: "wake" }]);
  }
  observations[12].wake = 1065;
  const { points } = analyze(observations, "wake", "sleep");
  assert.deepEqual(NightRelations.clockExamples(points, "wake", "sleep"), []);
});

test("the CSV holds the pairs only, with units, exact numbers and plain times", () => {
  const rows = load(
    { day: "2024-03-01", deep: 0, bed: 5, hrv: 41.123456789, low: 48.5 },
    { day: "2024-02-29", sleep: 25201, deep: 5400, bed: 1430, hrv: 0.1, low: 51, wake: 0 },
    { day: "2024-03-02", deep: 60, wake: 425 },
  );
  assert.equal(
    csv(analyze(rows, "bed", "hrv"), "bed", "hrv"),
    "day,bedtime_hh_mm,hrv_ms\n2024-02-29,23:50,0.1\n2024-03-01,00:05,41.123456789\n",
  );
  assert.equal(
    csv(analyze(rows, "deep", "wake"), "deep", "wake"),
    "day,deep_seconds,wake_time_hh_mm\n2024-02-29,5400,00:00\n2024-03-02,60,07:05\n",
  );
  assert.equal(
    csv(analyze(rows, "low", "sleep"), "low", "sleep"),
    "day,lowest_hr_bpm,sleep_seconds\n2024-02-29,51,25201\n2024-03-01,48.5,25200\n",
  );
  assert.equal(csv(analyze([], "low", "wake"), "low", "wake"), "day,lowest_hr_bpm,wake_time_hh_mm\n");
  // Every point stays in the file when there is no coefficient.
  const spread = analyze(series({ hrv: HRV, wake: HRV.map((_, i) => i * 90) }), "wake", "hrv");
  assert.equal(spread.reason, "clock");
  const lines = csv(spread, "wake", "hrv").trimEnd().split("\n").slice(1);
  assert.deepEqual(
    lines.map((line) => line.split(",")[1]),
    HRV.map((_, i) => String(Math.floor((i * 90) / 60)).padStart(2, "0") + ":" + (i % 2 ? "30" : "00")),
  );
});

test("invalid measures, rows, dates and readings are refused with one message that repeats nothing", () => {
  const night = { day: "2024-02-29", sleep: 25200, deep: 0, hrv: 40, low: 50, bed: 1430, wake: 400 };
  const point = { day: "2024-02-29", x: 40, y: 1500 };
  const refused = (run) => assert.throws(run, { name: "Error", message: "Invalid night data." });
  assert.equal(analyze([night], "hrv", "bed").points.length, 1);
  assert.equal(csv({ points: [point] }, "hrv", "bed"), "day,hrv_ms,bedtime_hh_mm\n2024-02-29,40,01:00\n");

  for (const [x, y] of [
    ["hrv", "hrv"],
    ["hrv", "day"],
    ["constructor", "hrv"],
    ["hrv", undefined],
    [["hrv"], "low"],
  ]) {
    refused(() => analyze([night], x, y));
    refused(() => csv({ points: [point] }, x, y));
  }
  for (const list of [undefined, null, {}, "rows", [null], [undefined], [7], Array(1)]) {
    refused(() => analyze(list, "hrv", "bed"));
    refused(() => csv({ points: list }, "hrv", "bed"));
  }
  refused(() => csv(null, "hrv", "bed"));
  for (const day of [
    undefined,
    20240229,
    "",
    "2023-02-29",
    "2024-13-01",
    "2024-2-9",
    "1999-12-31",
    "2101-01-01",
  ]) {
    refused(() => analyze([{ ...night, day }], "hrv", "bed"));
    refused(() => csv({ points: [{ ...point, day }] }, "hrv", "bed"));
  }
  // A repeated date is refused even when one of its rows is incomplete.
  refused(() => analyze([night, { ...night, hrv: null }], "hrv", "bed"));
  refused(() => csv({ points: [point, point] }, "hrv", "bed"));
  for (const wrong of [
    { hrv: 0 },
    { hrv: NaN },
    { hrv: "40" },
    { hrv: Infinity },
    { bed: -1 },
    { bed: 1440 },
    { bed: "secret", hrv: null },
  ])
    refused(() => analyze([{ ...night, ...wrong }], "hrv", "bed"));
  for (const wrong of [{ x: null }, { x: "=1+1" }, { x: -4 }, { y: null }, { y: "1500" }, { y: -1 }, { y: 2880 }])
    refused(() => csv({ points: [{ ...point, ...wrong }] }, "hrv", "bed"));
});

// A bedtime of 09:00 follows 22:00 by eleven hours on the unfolded clock.
// A 17:30 wake-up can fall *before* 05:00 on the independently unfolded wake clock.
function shifts(wake, offset = 0) {
  const move = (minute) => (minute + offset) % 1440;
  return Array.from({ length: 14 }, (_, i) => ({
    day: "2027-01-" + String(i + 1).padStart(2, "0"),
    bed: move(i < 7 ? 1320 : 540),
    wake: move(i < 7 ? 300 : wake),
    sleep: i < 7 ? 23400 : (wake - 555) * 60,
    hrv: i < 7 ? 40 : 50,
  }));
}

test("alternating shifts cannot flip the sign of a clock correlation one minute past the half turn", () => {
  for (const [x, y] of [["bed", "wake"], ["wake", "bed"], ["wake", "sleep"], ["sleep", "wake"]]) {
    for (let offset = 0; offset < 1440; offset += 23) {
      assert.equal(analyze(shifts(1019, offset), x, y).rho, 1);
      assert.equal(analyze(shifts(1020, offset), x, y).reason, "clock");
      for (const end of [1021, 1050, 1080]) {
        const result = analyze(shifts(end, offset), x, y);
        assert.equal(result.rho, null);
        assert.equal(result.reason, "schedule");
        assert.equal(result.points.length, 14);
      }
    }
  }
  const rows = shifts(1050);
  assert.equal(analyze(rows, "hrv", "sleep").rho, 1);
  const raw = csv(analyze(rows, "bed", "wake"), "bed", "wake").split("\n");
  assert.equal(raw[1], "2027-01-01,22:00,05:00");
  assert.equal(raw[14], "2027-01-14,09:00,17:30");
});

test("an ambiguous companion clock cannot bring back a coefficient on alternating shifts", () => {
  const { pearson } = NightRelations;
  for (let move = 0; move < 1440; move += 19) {
    const main = shifts(1050, move);
    // Adding a third bedtime spreads bedtimes over more than half a day.
    // Wake times still appear to fall, because their shorter arc goes backwards.
    const extra = { day: "2027-01-15", bed: (1230 + move) % 1440, wake: (300 + move) % 1440, sleep: 28800 };
    const rows = [...main, extra];
    for (const [x, y, offset] of [["wake", "sleep", 0], ["sleep", "wake", 0], ["sleep", "wake", 1], ["wake", "sleep", -1]]) {
      const result = analyze(rows, x, y, offset);
      assert.equal(result.reason, "schedule");
      assert.equal(result.rho, null);
      assert.equal(pearson(result), null);
      assert.equal(result.points.length, offset ? 14 : 15);
    }
    assert.equal(analyze(rows, "bed", "sleep").reason, "clock");
    assert.equal(analyze(rows, "hrv", "sleep").reason, null);
    // Check the same situation with a dispersed wake time and a narrower bedtime range.
    const opposite = [...main, { ...extra, bed: (1320 + move) % 1440, wake: (390 + move) % 1440 }];
    assert.equal(analyze(opposite, "bed", "sleep").reason, "schedule");
    assert.equal(analyze(opposite, "wake", "sleep").reason, "clock");
  }
});

test("a later bedtime and an earlier wake-up can genuinely give a negative coefficient", () => {
  for (let offset = 0; offset < 1440; offset += 29) {
    const rows = shifts(1000).map((row, i) => ({
      ...row,
      bed: ((i < 7 ? 1320 : 60) + offset) % 1440,
      wake: ((i < 7 ? 480 : 300) + offset) % 1440,
      sleep: (i < 7 ? 9 : 3) * 3600,
    }));
    assert.equal(analyze(rows, "bed", "wake").rho, -1);
    assert.equal(analyze(rows, "wake", "sleep").rho, 1);
    assert.equal(analyze(rows, "sleep", "bed").rho, -1);
  }
});

test("only paired dates can supply evidence about the order of a night", () => {
  const rows = shifts(1050);
  rows[3].bed = null;
  assert.equal(analyze(rows, "wake", "sleep").reason, "schedule");
  const sparse = rows.map((r, i) => i < 7 ? r : { ...r, bed: null });
  assert.equal(analyze(sparse, "wake", "sleep").reason, null);
  const incomplete = { ...rows[11], day: "2027-01-15", sleep: null };
  assert.equal(analyze([...shifts(990), incomplete], "wake", "sleep").rho, 1);
  assert.equal(analyze(rows.slice(0, 13), "wake", "sleep").reason, "few");
  assert.equal(analyze(rows.map((r) => ({ ...r, hrv: 48 })), "wake", "hrv").reason, "constant");
});

test("decimal commas keep clock times, dates and the previous activity day intact", () => {
  const points = [{ day: "2024-03-01", x: 42.5, y: 0 }];
  assert.equal(csv({ points }, "hrv", "steps", true), "day;hrv_ms;previous_day_steps\n2024-03-01;42,5;0\n");
  const next = [{ day: "2024-02-29", x: 1439, otherDay: "2024-03-01", y: 55.25 }];
  assert.equal(csv({ points: next, offset: 1 }, "bed", "avgHr", true),
    "x_night;bedtime_hh_mm;y_night;average_hr_bpm\n2024-02-29;23:59;2024-03-01;55,25\n");
  const activity = [{ ...next[0], x: 99 }];
  assert.equal(csv({ points: activity, offset: 1 }, "steps", "avgHr", true),
    "x_night;previous_day_steps;y_night;average_hr_bpm;steps_day\n2024-02-29;99;2024-03-01;55,25;2024-02-28\n");
});

test("the vertical measure can come from exactly one calendar day before or after", () => {
  const rows = [
    { day: "2027-01-03", sleep: 26000, hrv: 99 },
    { day: "2026-12-31", sleep: 24500, hrv: 41, steps: 0 },
    { day: "2027-01-01", sleep: 25555, hrv: 44 },
    { day: "2026-12-30", hrv: null, sleep: 26400 },
  ];
  const before = structuredClone(rows);
  const result = analyze(rows, "hrv", "sleep", 1);
  assert.deepEqual(result.points, [{ day: "2026-12-31", otherDay: "2027-01-01", x: 41, y: 25555 }]);
  assert.equal(csv(result, "hrv", "sleep"), "x_night,hrv_ms,y_night,sleep_seconds\n2026-12-31,41,2027-01-01,25555\n");
  assert.equal(
    csv(analyze(rows, "sleep", "hrv", -1), "sleep", "hrv"),
    "x_night,sleep_seconds,y_night,hrv_ms\n2027-01-01,25555,2026-12-31,41\n",
  );
  assert.equal(
    csv(analyze(rows, "sleep", "steps", -1), "sleep", "steps"),
    "x_night,sleep_seconds,y_night,previous_day_steps,steps_day\n2027-01-01,25555,2026-12-31,0,2026-12-30\n",
  );
  assert.equal(
    csv(analyze(rows, "steps", "sleep", -1), "steps", "sleep"),
    "x_night,previous_day_steps,y_night,sleep_seconds,steps_day\n2026-12-31,0,2026-12-30,26400,2026-12-30\n",
  );
  assert.deepEqual(rows, before);
  for (const offset of [-2, 2, null, "1", NaN]) assert.throws(() => analyze(rows, "hrv", "sleep", offset));
  for (const otherDay of ["2026-12-30", "2027-01-03", "=1+1", undefined]) {
    const wrong = { ...result.points[0], otherDay };
    assert.throws(() => csv({ ...result, points: [wrong] }, "hrv", "sleep"));
  }
});

test("Pearson and Spearman use the same points, including a leap day, and distinct calculations", () => {
  const rows = series({ hrv: HRV, low: LOW, bed: BED });
  const { pearson } = NightRelations;
  // Python statistics.correlation on HRV and LOW, with the ends trimmed for each alignment.
  for (const [offset, expected] of [[0, -0.9585137797581224], [1, 0.28180190151589257], [-1, 0.3907804484823205]]) {
    const result = analyze(rows, "hrv", "low", offset);
    const pairs = HRV.flatMap((x, i) => LOW[i + offset] == null ? [] : [[x, LOW[i + offset]]]);
    assert.deepEqual(result.points.map((p) => [p.x, p.y]), pairs);
    near(result.rho, spearman(pairs.map(([x]) => x), pairs.map(([, y]) => y)));
    near(pearson(result), expected);
    near(pearson(analyze(rows, "low", "hrv", -offset)), expected);
  }
  near(pearson(analyze(rows, "bed", "hrv")), -0.3339547545835352);
  const high = rows.map((r, i) => ({ ...r, steps: Number.MAX_SAFE_INTEGER - i, hrv: i + 1 }));
  near(pearson(analyze(high, "steps", "hrv")), -1);
});

test("both coefficients withhold results for short histories, constants and ambiguous clocks", () => {
  const rows = series({ hrv: HRV, low: LOW });
  const { pearson } = NightRelations;
  assert.equal(analyze(rows.slice(1), "hrv", "low", -1).reason, null);
  const mixed = shifts(1050);
  mixed.push({ ...mixed.at(-1), day: "2027-01-15" });
  for (const [result, reason] of [
    [analyze(rows.slice(2), "hrv", "low", -1), "few"],
    [analyze(rows, "hrv", "sleep", 1), "constant"],
    [analyze(mixed, "sleep", "wake", 1), "schedule"],
    [analyze(mixed, "wake", "sleep", -1), "schedule"],
    [analyze(mixed.map((r, i) => ({ ...r, wake: i * 90 })), "sleep", "wake", 1), "clock"],
  ]) {
    assert.equal(result.reason, reason);
    assert.equal(result.rho, null);
    assert.equal(pearson(result), null);
  }
  // A real shift in both hours on adjacent dates does not make either night's own schedule contradictory.
  const nights = rows.map((r, i) => ({ ...r, wake: i % 2 ? 300 : 480, bed: i % 2 ? 60 : 1320 }));
  near(pearson(analyze(nights, "bed", "wake", 1)), 1);
});

test("a vertical clock outlier is located on its own night", () => {
  const rows = series({ hrv: HRV, wake: HRV.map((_, i) => i === 8 ? 1065 : 320 + i * 4) });
  const result = analyze(rows, "hrv", "wake", 1);
  assert.equal(result.reason, "clock");
  assert.deepEqual(NightRelations.clockExamples(result.points, "hrv", "wake"), [{ day: date(8), value: 1065, key: "wake" }]);
});

test("consecutive pairs are counted before missing values, without jumping over gaps", () => {
  const days = load(
    { day: "2024-02-28", hrv: 20 },
    { day: "2024-02-29", hrv: 30 },
    { day: "2024-03-01" },
    { day: "2024-03-03", hrv: 40 },
    { day: "2024-03-04", hrv: 50 },
  );
  for (const [x, y, offset] of [["sleep", "hrv", 1], ["hrv", "sleep", -1]]) {
    const result = analyze([...days].reverse(), x, y, offset);
    assert.equal(result.adjacent, 3);
    assert.equal(result.points.length, 2);
    assert.equal(analyze([days[0], days[2]], x, y, offset).adjacent, 0);
    assert.equal(analyze([], x, y, offset).adjacent, 0);
  }
});
