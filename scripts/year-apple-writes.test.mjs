import assert from "node:assert/strict";
import test from "node:test";
import { AppleSleepXml } from "../web/year/apple-xml.mjs";
import { AppleWrites } from "../web/year/apple-writes.mjs";
import { AppleNights } from "../web/year/apple-nights.mjs";
import { revisedNightXml } from "./year-fixtures.mjs";

function records(withVersion = false) {
  const reader = AppleSleepXml.create();
  reader.push(new TextEncoder().encode(revisedNightXml(withVersion)));
  return reader.finish().sources.get("Oura");
}

// Invented nights of one ring in New York. Hours above 24 belong to the next day, here January 10.
const HOUR = 3600;
const MIDNIGHT = Date.parse("2024-01-09T05:00:00Z") / 1000;
const MORNING = MIDNIGHT + 34 * HOUR;
const DAY = "2024-01-10";

// One write: the second it was created, then [stage, from, to] in hours.
const write = (created, ...stages) =>
  stages.map(([stage, from, to]) => ({
    start: MIDNIGHT + Math.round(from * HOUR),
    end: MIDNIGHT + Math.round(to * HOUR),
    offsetStart: -300,
    offsetEnd: -300,
    stage,
    created,
  }));
const revised = (rows) => rows.map((row) => ({ ...row, write: "revised" }));
const unmarked = (rows) => rows.map(({ write, ...row }) => row);
const inOrder = (rows) => [...rows].sort((a, b) => a.start - b.start || a.end - b.end);
const marked = (rows, mark) => rows.filter((row) => row.write === mark);

function read(...writes) {
  const samples = writes.flat().map((row) => Object.freeze({ ...row }));
  const { rows, revisions } = AppleWrites.select("Oura", Object.freeze(samples));
  const { nights, overlapDays, uncertainDays, revisedDays } = AppleNights.collect(rows, { withFlags: true });
  const sleep = Object.fromEntries(nights.map((night) => [night.day, night.sleep / HOUR]));
  return { rows, revisions, sleep, overlapDays, uncertainDays, revisedDays };
}

function assertDays(output, { overlap = [], uncertain = [], revised = [] }) {
  const { overlapDays, uncertainDays, revisedDays } = output;
  assert.deepEqual({ overlapDays, uncertainDays, revisedDays }, {
    overlapDays: overlap,
    uncertainDays: uncertain,
    revisedDays: revised,
  });
}

// A whole night, 23:00 to 07:00.
const FULL = [["core", 23, 25], ["deep", 25, 26], ["core", 26, 29], ["rem", 29, 31]];

test("a revised Oura night keeps the last sequence with the original local clocks", () => {
  for (const version of [true, false]) {
    const input = records(version).reverse();
    assert.equal(AppleNights.collect(input).nights[0].sleep, 8 * 3600);
    const { rows, revisions } = AppleWrites.select("ŌURA Ring", input);
    assert.equal(revisions, 1);
    assert.equal(rows.length, 3);
    assert.equal(input.length, 6);
    assert.ok(input.every((row) => !("write" in row)));
    const output = AppleNights.collect(rows, { withFlags: true });
    assert.deepEqual(output.nights, [
      { day: "2024-07-10", sleep: 27000, deep: 4500, bed: 1410, wake: 420, low: null, hrv: null },
    ]);
    assertDays(output, { revised: ["2024-07-10"] });
  }
});

test("unusable stages do not hide complete revisions or join independent nights", () => {
  for (const withVersion of [true, false]) {
    const input = records(withVersion);
    const last = input.at(-1);
    const empty = { ...last, start: last.start + 60, end: last.start + 60 };
    const next = input.map((s) => ({
      ...s, start: s.start + 86400, end: s.end + 86400, created: s.created + 86400,
    }));
    const bridge = { ...last, start: last.start, end: last.end + 86400 };
    for (const skipped of [[empty], [bridge], [empty, bridge]]) {
      const { rows, revisions } = AppleWrites.select("Oura", [...input, ...skipped, ...next].reverse());
      const result = AppleNights.collect(rows, { withFlags: true, withStages: true });
      assert.equal(revisions, 2);
      assert.equal(result.skipped, skipped.length);
      assertDays(result, { revised: ["2024-07-10", "2024-07-11"] });
      assert.deepEqual(result.nights, ["2024-07-10", "2024-07-11"].map((day) => ({
        day, sleep: 27000, core: 7200, deep: 4500, rem: 15300, bed: 1410, wake: 420, low: null, hrv: null,
      })));
    }
    // A zero-length stage cannot complete a partial correction.
    const partial = [...input.slice(0, 4), empty];
    const result = AppleWrites.select("Oura", partial);
    assert.equal(result.revisions, 0);
    assert.deepEqual(inOrder(unmarked(result.rows)), inOrder(partial));
  }
});

test("an unreadable stage in the part a revision would remove leaves the versions in doubt", () => {
  const stages = [["core", 23, 25], ["deep", 25, 26], ["rem", 26, 27 + 7 / HOUR]];
  for (const byVersion of [true, false]) {
    const batch = (id, ...items) => write(MORNING + id * 60, ...items)
      .map((row) => byVersion ? { ...row, version: id } : row);
    const old = batch(1, ...stages);
    const full = { [DAY]: (4 * HOUR + 7) / HOUR };
    for (const [edge, latest] of [
      [26, batch(2, ["core", 23 + 10 / 60, 25], stages[1])],
      [23, batch(2, ["core", 24, 25], ...stages.slice(1))],
    ]) {
      // An intact shorter revision is allowed. A bad stage in an earlier save
      // or another night is not evidence against this one.
      for (const extra of [[], batch(1, ["rem", edge, edge]), batch(2, ["rem", 42, 42])]) {
        const good = read(old, latest, extra);
        assert.equal(good.revisions, 1);
        assertDays(good, { revised: [DAY] });
      }
      for (const length of [0, 25]) {
        const invalid = batch(2, ["rem", edge, edge + length]);
        const samples = [...old, ...latest, ...invalid];
        for (const input of [samples, [...samples].reverse()]) {
          const kept = read(input);
          assert.deepEqual(kept.sleep, full);
          assert.equal(kept.revisions, 0);
          assertDays(kept, { uncertain: [DAY] });
          assert.equal(AppleNights.collect(kept.rows).skipped, 1);
        }
      }
    }
  }
});

test("an unusable first or last stage can start just outside the earlier version", () => {
  const before = write(MORNING, ["core", 23, 25], ["deep", 25, 26], ["rem", 26, 27]);
  const second = MORNING + 90;
  const later = write(second, ["deep", 24, 26], ["rem", 26, 27.5]);
  const shorter = write(second, ["core", 23, 25], ["deep", 25, 26]);
  const sec = 1 / HOUR;
  for (const [at, valid, sleep] of [[23 - sec, later, 4.5], [22.5, later, 4.5], [21.5, later, 4.5], [27, shorter, 4]]) {
    for (const created of [second, second - 1, second + 1, undefined]) {
      const bad = write(created, ["rem", at, at]);
      for (const input of [[...before, ...valid, ...bad], [...bad, ...valid, ...before].reverse()]) {
        const kept = read(input);
        assert.equal(kept.revisions, 0);
        assert.deepEqual(kept.sleep, { [DAY]: sleep });
        assertDays(kept, { uncertain: [DAY], overlap: valid === later ? [DAY] : [] });
      }
    }
    const earlier = read(before, valid, write(MORNING, ["rem", at, at]));
    assert.equal(earlier.revisions, 1);
  }
  // Neither another night's invalid record nor one inside a full correction casts doubt on the shorter night.
  assert.equal(read(before, later, write(second, ["deep", 21.5 - sec, 21.5 - sec])).revisions, 1);
  assert.equal(read(before, later, write(second, ["deep", 24, 24])).revisions, 1);
  assert.equal(read(before, shorter, write(second, ["core", 22.5, 22.5])).revisions, 1);
});

test("a nap cannot hide damage before the start of a rewritten night", () => {
  const nap = write(MORNING - 40000, ["core", 20.5, 21.75]);
  const old = write(MORNING, ["core", 22.5, 25], ["deep", 25, 26], ["rem", 26, 30.5]);
  const fresh = write(MORNING + 600, ["core", 23.25, 25], ["deep", 25, 26], ["rem", 26, 30.5]);
  for (const versions of [true, false]) {
    const annotate = (rows) => versions
      ? rows.map((s) => ({ ...s, version: s.created === MORNING ? 1 : 2 }))
      : rows;
    const night = [...annotate(old), ...annotate(fresh)];
    for (const hour of [21, 21.5, 21.75, 21.75 + 1 / HOUR]) {
      const invalid = annotate(write(MORNING + 600, ["core", hour, hour]));
      const result = read(nap, night, invalid);
      assert.equal(result.revisions, 0);
      assert.deepEqual(result.sleep, { [DAY]: 9.25 });
      assertDays(result, { uncertain: [DAY] });
      const shorter = read(night, annotate(write(MORNING, ["core", hour, hour])), nap);
      assert.equal(shorter.revisions, 1);
      assert.deepEqual(shorter.sleep, { [DAY]: 8.5 });
    }
    const tooEarly = 21 - 1 / HOUR;
    assert.equal(read(annotate(write(MORNING + 600, ["core", tooEarly, tooEarly])), nap, night).revisions, 1);
  }
});

test("a damaged write stops blocking later corrections after exactly 90 minutes", () => {
  // Three separate periods, each rewritten ten minutes shorter at the start.
  const periods = [20.5, 21.5, 22.5].flatMap((start) => [
    ...write(MORNING, ["core", start, start + 0.5], ["deep", start + 0.5, start + 0.75]),
    ...write(MORNING + 600, ["core", start + 1 / 6, start + 0.5], ["deep", start + 0.5, start + 0.75]),
  ]);
  for (const versions of [true, false]) {
    for (const secondsEarly of [0, 1]) {
      const hour = 20 - secondsEarly / HOUR;
      const samples = [
        ...periods,
        ...write(MORNING + 600, ["core", hour, hour]),
        ...write(MORNING, ["core", 20.25, 20.25]),
      ].reverse();
      const input = versions ? samples.map((s) => ({ ...s, version: s.created === MORNING ? 1 : 2 })) : samples;
      const { rows, revisions } = AppleWrites.select("Oura", input);
      const kept = marked(rows, "revised").map((s) => s.start);
      const expected = periods.filter((s) => s.created > MORNING && s.start >= MIDNIGHT + (secondsEarly ? 21.5 : 22.5) * HOUR);
      assert.equal(revisions, 1 + secondsEarly);
      assert.deepEqual(kept, expected.map((s) => s.start));
    }
  }
});

test("a damaged XML stage can prevent shortening only the same source's night", () => {
  const stamp = (hour) => "2027-01-01 " + String(hour).padStart(2, "0") + ":00:00 -0500";
  const sample = (v, from, to, stage, source = "Oura") =>
    `<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="${source}" startDate="${stamp(from)}" ` +
    `endDate="${to === null ? "unreadable" : stamp(to)}" value="HKCategoryValueSleepAnalysisAsleep${stage}">` +
    (v === null ? "" : `<MetadataEntry key="HKSyncVersion" value="${v}"/>`) + "</Record>";
  const old = sample(1, 0, 1, "Core") + sample(1, 1, 2, "Deep") + sample(1, 2, 3, "REM");
  const latest = sample(2, 0, 1, "Core") + sample(2, 1, 2, "Deep");
  for (const [damaged, expectReview] of [
    [sample(2, 2, null, "REM"), true], [sample(2, 2, 1, "REM"), true],
    [sample(2, 2, 4, "Unknown"), true], [sample(null, 2, 2, "REM"), true],
    [sample(2, 2, 4, "Unknown", "Watch"), false], [sample(1, 2, 1, "REM"), false],
    [sample(2, 1, null, "REM"), false],
  ]) {
    for (const body of [damaged + latest + old, old + latest + damaged]) {
      const parser = AppleSleepXml.create();
      parser.push(new TextEncoder().encode("<HealthData>" + body + "</HealthData>"));
      const { sources, skipped, rejected } = parser.finish();
      const { rows, revisions } = AppleWrites.select("Oura", sources.get("Oura"), rejected?.get("Oura"));
      const out = AppleNights.collect(rows, { withFlags: true });
      assert.equal(revisions, expectReview ? 0 : 1);
      assert.equal(out.nights[0].sleep, (expectReview ? 3 : 2) * HOUR);
      assert.equal(skipped + out.skipped, 1);
      assertDays(out, expectReview ? { uncertain: ["2027-01-01"] } : { revised: ["2027-01-01"] });
    }
  }
});

test("a sync version takes precedence over a later creation date", () => {
  const recordsWithVersions = records(true);
  for (const record of recordsWithVersions.slice(0, 3)) record.created += 86400;
  assert.deepEqual(AppleWrites.select("Oura", recordsWithVersions).rows, revised(recordsWithVersions.slice(3)));
});

test("unrelated naps are kept and other sources are left alone", () => {
  const input = records();
  const last = input.at(-1);
  const nap = { ...last, start: last.end + 10800, end: last.end + 12600, created: last.created + 18000 };
  const result = AppleWrites.select("Oura", [nap, ...input]);
  assert.equal(result.revisions, 1);
  assert.deepEqual(result.rows, [...revised(input.slice(3)), nap]);
  for (const name of ["Alice’s Watch", "Yourapp", "Sleep"])
    assert.deepEqual(AppleWrites.select(name, input), { rows: input, revisions: 0 });
});

test("a partial correction or ambiguous metadata never erases a whole sequence", () => {
  const all = records();
  for (const sample of [
    all.slice(0, 4),
    all.slice(0, 5),
    all.map(({ created, ...row }) => row),
    all.map((r, i) => ({ ...r, created: r.created + i })),
    all.map((r, i) => (i === 3 ? { ...r, version: 7 } : r)),
    all.map((r, i) => (i === 0 ? { ...r, stage: "asleep" } : r)),
    all.map((r, i) => (i === 1 ? { ...r, start: r.start + 30 } : r)),
    all.map((r, i) => (i === 4 ? { ...r, created: r.start - 1 } : r)),
    all.map((r, i) => (i === 3 ? { ...r, start: r.start - 10800 } : r)),
  ]) {
    const { rows, revisions } = AppleWrites.select("Oura", sample);
    assert.equal(revisions, 0);
    assert.deepEqual(inOrder(unmarked(rows)), inOrder(sample));
    // Without a version or a creation date, nothing tells two writes apart. Every other case needs a look.
    const { uncertainDays, revisedDays } = AppleNights.collect(rows, { withFlags: true });
    assert.deepEqual(uncertainDays, sample.some((row) => row.created != null) ? ["2024-07-10"] : []);
    assert.deepEqual(revisedDays, []);
  }
});

test("a correction 90 minutes shorter is used, 91 or 120 minutes shorter it is only reported", () => {
  // The stages agree wherever both writes exist, so the overlap count alone would stay silent.
  const shorter = (minutes) => [...FULL.slice(0, 2), ["core", 26, 28], ["rem", 28, 31 - minutes / 60]];
  const old = [...FULL.slice(0, 2), ["core", 26, 28], ["rem", 28, 31]];
  const safe = read(write(MORNING, ...old), write(MORNING + 600, ...shorter(90)));
  assert.deepEqual([safe.revisions, safe.sleep], [1, { [DAY]: 6.5 }]);
  assertDays(safe, { revised: [DAY] });
  for (const minutes of [91, 120]) {
    const output = read(write(MORNING, ...old), write(MORNING + 600, ...shorter(minutes)));
    assert.deepEqual([output.revisions, output.sleep], [0, { [DAY]: 8 }]);
    assertDays(output, { uncertain: [DAY] });
  }
  // The same when it stops where a stage of the older write starts.
  assertDays(read(write(MORNING, ...FULL), write(MORNING + 600, ...FULL.slice(0, 3))), { uncertain: [DAY] });
});

test("a correction that starts two hours later is reported and nothing is removed", () => {
  const later = write(MORNING + 600, ["deep", 25, 26], ["core", 26, 29], ["rem", 29, 31]);
  const output = read(write(MORNING, ...FULL), later);
  assert.equal(output.rows.length, 7);
  assert.deepEqual(output.sleep, { [DAY]: 8 });
  assertDays(output, { uncertain: [DAY] });
  // The newer write reads the same either way. Only the older one is in doubt.
  assert.deepEqual(unmarked(marked(output.rows, "uncertain")), write(MORNING, ...FULL));
});

test("a correction split over two creation seconds is reported only when it changes the night", () => {
  const old = write(MORNING, ...FULL);
  const split = (first, second) => [write(MORNING + 600, ...first), write(MORNING + 601, ...second)];
  assertDays(read(old, ...split(FULL.slice(0, 2), FULL.slice(2))), {});
  assertDays(read(old, ...split(FULL.slice(0, 2), [["core", 26, 29]])), { uncertain: [DAY] });
  assertDays(read(old, ...split(FULL.slice(0, 2), [["rem", 26, 29], ["core", 29, 31]])), {
    overlap: [DAY],
    uncertain: [DAY],
  });
  // The older write can be the one in two parts, even when the new end is exactly where they meet.
  const parts = [write(MORNING, ...FULL.slice(0, 3)), write(MORNING + 1, ...FULL.slice(3))];
  assertDays(read(...parts, write(MORNING + 600, ...FULL.slice(0, 3))), { uncertain: [DAY] });
  assertDays(read(...parts, write(MORNING + 600, ...FULL)), {});
  // Two versions created one second apart are still two writes.
  assertDays(read(old, write(MORNING + 1, ...FULL.slice(1))), { uncertain: [DAY] });
});

test("the order of the writes decides, by version first", () => {
  const long = write(MORNING, ...FULL);
  const short = write(MORNING + 600, ...FULL.slice(0, 3));
  const version = (rows, value) => rows.map((row) => ({ ...row, version: value }));
  assertDays(read(long, short), { uncertain: [DAY] });
  // Now the long one is the last word, and a safe one: it only adds two hours.
  assertDays(read(version(long, 2), version(short, 1)), { revised: [DAY] });
  assertDays(read(version(long, 1), version(short, 2)), { uncertain: [DAY] });
  // One version only: the later date is not another write.
  assertDays(read(version(long, 1), version(short, 1)), {});
  // Some records without a version: the creation dates are the only common ground.
  assertDays(read(long, version(short, 1)), { uncertain: [DAY] });
});

test("harmless overlaps between writes are not reported", () => {
  const old = write(MORNING, ...FULL);
  const later = (...stages) => write(MORNING + 600, ...stages);
  for (const [name, ...writes] of [
    ["one write", old],
    ["the same record twice", old, old],
    ["a full copy without enough stages to be a revision", write(MORNING, ["core", 23, 31]), later(["core", 23, 31])],
    ["a night that was still going on", write(MORNING, ["core", 23, 27]), later(["core", 23, 27], ["core", 27, 31])],
    ["the rest of the night", write(MORNING, ["core", 23, 27]), later(["deep", 27, 31])],
    ["a nap after the night", old, later(["core", 38, 39])],
    ["stages for a night that had none", write(MORNING, ["asleep", 23, 31]), later(...FULL)],
    ["a night without stages, later", old, later(["asleep", 23, 31])],
    ["other pieces of the same night", write(MORNING, ["core", 23, 31]), later(["core", 23, 26], ["core", 26, 31])],
  ]) {
    const output = read(...writes);
    assert.deepEqual([output.uncertainDays, output.revisions], [[], 0], name);
    assert.deepEqual(marked(output.rows, "uncertain"), [], name);
  }
  // Inside one write, awake during sleep is how a night without stages looks. It is not a second opinion.
  assertDays(read(write(MORNING, ["asleep", 23, 31], ["awake", 25, 27])), {});
});

test("awake contradicts sleep without stages", () => {
  const old = write(MORNING, ["asleep", 23, 31]);
  const output = read(old, write(MORNING + 600, ["asleep", 23, 31], ["awake", 25, 26]));
  assert.deepEqual(output.sleep, { [DAY]: 7 });
  assertDays(output, { uncertain: [DAY] });
});

test("up to five minutes of difference is one step of Oura, one second more is reported", () => {
  const step = 5 / 60;
  const second = 1 / HOUR;
  const old = write(MORNING, ["core", 23, 27]);
  const later = (...stages) => write(MORNING + 600, ...stages);
  for (const [extra, uncertain] of [[0, []], [second, [DAY]]]) {
    // A shorter night, two parts of a night that overlap a little and another stage.
    assert.deepEqual(read(old, later(["core", 23, 27 - step - extra])).uncertainDays, uncertain);
    assert.deepEqual(read(old, later(["core", 27 - step - extra, 31])).uncertainDays, uncertain);
    assert.deepEqual(read(old, later(["deep", 27 - step - extra, 31])).uncertainDays, uncertain);
  }
  // Three minutes shorter, then three more: the last write is six minutes away from the first.
  const again = write(MORNING + 1200, ["core", 23, 26.9]);
  assert.deepEqual(read(old, later(["core", 23, 26.95])).uncertainDays, []);
  assert.deepEqual(read(old, later(["core", 23, 26.95]), again).uncertainDays, [DAY]);
  // Stages that disagree are still counted as an overlap, even for a second.
  assertDays(read(old, later(["deep", 27 - second, 31])), { overlap: [DAY] });
});

test("only the stretch in doubt is marked, not the other nights of the same write", () => {
  // The first import writes every night at the same second. Then one of them is written again, shorter.
  const nights = [0, 24, 48].map((shift) => FULL.map(([stage, from, to]) => [stage, from + shift, to + shift]));
  const first = write(MORNING + 72 * HOUR, ...nights.flat());
  const output = read(first, write(MORNING + 73 * HOUR, ...nights[1].slice(0, 3)));
  assert.deepEqual(output.sleep, { "2024-01-10": 8, "2024-01-11": 8, "2024-01-12": 8 });
  assertDays(output, { uncertain: ["2024-01-11"] });
  // An unusable record over the three nights does not link them. Neither does an empty one.
  const all = unmarked(output.rows);
  const bad = write(MORNING + 74 * HOUR, ["deep", 22, 80], ["deep", 30, 30]);
  const again = read(all, bad);
  assertDays(again, { uncertain: ["2024-01-11"] });
  assert.deepEqual(marked(again.rows, "uncertain"), marked(output.rows, "uncertain"));
});

test("an uncertain nap reports its wake-up date, like the overlap count does", () => {
  const night = write(MORNING, ...FULL);
  const output = read(night, write(MORNING + 6 * HOUR, ["core", 38, 40]), write(MORNING + 7 * HOUR, ["core", 38, 39]));
  // The night is the sleep that is kept, and none of its records is in doubt.
  assert.deepEqual(output.sleep, { [DAY]: 8 });
  assertDays(output, { uncertain: [DAY] });
  assert.ok(marked(output.rows, "uncertain").every((row) => row.start >= MIDNIGHT + 38 * HOUR));
});

test("a correction that ends before midnight gives the date of the night on screen, not the other one", () => {
  // The older write ends at 01:00 on January 10, the newer one at 23:00 on January 9.
  const output = read(write(MORNING, ["core", 20, 25]), write(MORNING + 600, ["core", 20, 23]));
  assert.deepEqual(output.sleep, { [DAY]: 5 });
  assertDays(output, { uncertain: [DAY] });
  // A stop at midnight exactly is already the new day, for a revision too.
  const stop = (to) => [["core", 20, 22], ["deep", 22, to]];
  assertDays(read(write(MORNING, ...stop(25)), write(MORNING + 600, ...stop(24))), { revised: [DAY] });
  const before = read(write(MORNING, ...stop(25)), write(MORNING + 600, ...stop(24 - 1 / HOUR)));
  assertDays(before, { revised: ["2024-01-09"] });
});

test("a contradiction that cuts a night at midnight gives both dates", () => {
  const output = read(write(MORNING, ["core", 20, 30]), write(MORNING + 600, ["awake", 23, 28]));
  assert.deepEqual(output.sleep, { "2024-01-09": 3, [DAY]: 2 });
  assertDays(output, { overlap: ["2024-01-09", DAY], uncertain: ["2024-01-09", DAY] });
});

test("without a night, no date is made up", () => {
  const output = read(write(MORNING, ...FULL), write(MORNING + 600, ["awake", 23, 31]));
  assert.deepEqual(output.sleep, {});
  assert.equal(marked(output.rows, "uncertain").length, 5);
  assertDays(output, {});
});

test("the date follows the clock where the sleep ends", () => {
  // 03:00 in New York on January 10 is 17:00 in Tokyo, and still 22:00 on January 9 in Honolulu.
  const zone = (rows, offset) => rows.map((row) => ({ ...row, offsetStart: offset, offsetEnd: offset }));
  const writes = (offset) => [
    zone(write(MORNING, ["core", 20, 27]), offset),
    zone(write(MORNING + 600, ["core", 20, 25]), offset),
  ];
  assertDays(read(...writes(-300)), { uncertain: [DAY] });
  assertDays(read(...writes(540)), { uncertain: [DAY] });
  assertDays(read(...writes(-600)), { uncertain: ["2024-01-09"] });
  // Asleep in one zone, awake in another. The end decides.
  const flight = writes(540).map((rows) => rows.map((row) => ({ ...row, offsetEnd: -600 })));
  assertDays(read(...flight), { uncertain: ["2024-01-09"] });
});

// A slow second implementation of the rule. It looks at every slot and every pair of writes.
function reference(rows, slot) {
  const doubtful = new Set();
  const covers = (row, at) => row.start <= at && at < row.end;
  const base = Math.min(...rows.map((row) => row.start));
  const last = Math.max(...rows.map((row) => row.end));
  for (let from = base; from < last; from += slot) {
    if (!rows.some((row) => covers(row, from))) continue;
    let to = from;
    while (rows.some((row) => covers(row, to))) to += slot;
    const here = rows.filter((row) => row.start >= from && row.start < to);
    const key = here.every((row) => row.version != null) ? "version" : "created";
    let writes = [...new Set(here.map((row) => row[key] ?? -1))]
      .sort((a, b) => a - b)
      .map((id) => ({ id, rows: here.filter((row) => (row[key] ?? -1) === id) }));
    if (key === "created") {
      const runs = [];
      for (const write of writes) {
        if (write.id > 0 && runs.at(-1)?.at(-1).id === write.id - 1) runs.at(-1).push(write);
        else runs.push([write]);
      }
      const meet = (a, b) => a.rows.some((x) => b.rows.some((y) => x.start < y.end && y.start < x.end));
      writes = runs.flatMap((run) =>
        run.some((a) => run.some((b) => a !== b && meet(a, b)))
          ? run
          : [{ id: run[0].id, rows: run.flatMap((write) => write.rows) }],
      );
    }
    const says = (write, at) => {
      const stages = new Set(write.rows.filter((row) => covers(row, at)).map((row) => row.stage));
      if (!stages.size) return null;
      if (stages.has("awake")) return "awake";
      return [...stages].filter((stage) => stage !== "asleep").sort().join();
    };
    const disagree = (a, b) => a !== b && !(a === "" && b !== "awake") && !(b === "" && a !== "awake");
    let split = 0;
    for (const write of writes) Object.assign(write, { own: 0, shared: 0, contradicted: false });
    for (let at = from; at < to; at += slot) {
      const open = writes.map((write) => ({ write, word: says(write, at) })).filter(({ word }) => word !== null);
      if (open.some((a) => open.some((b) => disagree(a.word, b.word)))) {
        split += slot;
        for (const { write } of open) write.contradicted = true;
      }
      for (const { write } of open) write[open.at(-1).write === write ? "own" : "shared"] += slot;
    }
    const left = writes.reduce((sum, { own, shared }) => sum + Math.min(own, shared), 0);
    for (const { rows: found, own, shared, contradicted } of writes) {
      if ((split > 300 && contradicted) || (left > 300 && own && shared)) for (const row of found) doubtful.add(row);
    }
    from = to;
  }
  return doubtful;
}

test("random writes are marked like in a slow second implementation, in any order", () => {
  let state = 20240110;
  const pick = (limit) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * limit);
  };
  const slot = 100;
  const seen = { uncertain: 0, harmless: 0, revised: 0 };
  for (let round = 0; round < 3000; round++) {
    const samples = [];
    // Few stages, lengths and dates, so that copies and near copies come up often.
    const longest = [3, 6, 40][pick(3)];
    for (let count = 1 + pick(4); count > 0; count--) {
      let at = MIDNIGHT + pick(6) * slot;
      const created = MORNING + pick(4) * (pick(2) ? 1 : 60);
      const version = pick(3) ? null : 1 + pick(3);
      for (let rest = 1 + pick(5); rest > 0; rest--) {
        const end = at + (1 + pick(longest)) * slot;
        const stage = ["core", "core", "deep", "asleep", "awake"][pick(pick(3) ? 3 : 5)];
        samples.push({
          start: at,
          end,
          stage,
          ...(pick(20) && { created }),
          ...(version && pick(20) && { version }),
        });
        at = end + (pick(5) ? 0 : pick(4) * slot);
      }
    }
    const { rows, revisions } = AppleWrites.select("Oura", samples);
    assert.deepEqual(inOrder(unmarked(rows)).length, revisions ? rows.length : samples.length);
    if (revisions) {
      seen.revised += 1;
      continue;
    }
    if (!samples.some((row) => row.version != null || row.created != null)) continue;
    const text = (list) => list.map((row) => JSON.stringify(row)).sort();
    const expected = text([...reference(samples, slot)]);
    assert.deepEqual(text(unmarked(marked(rows, "uncertain"))), expected, `round ${round}: ${JSON.stringify(samples)}`);
    const backwards = AppleWrites.select("Oura", [...samples].reverse());
    assert.deepEqual(text(unmarked(marked(backwards.rows, "uncertain"))), expected);
    seen[expected.length ? "uncertain" : "harmless"] += 1;
  }
  // The comparison means nothing if one side of the rule never comes up.
  for (const [rule, times] of Object.entries(seen)) assert.ok(times > 20, `${rule} was only seen ${times} times`);
});

test("a long history and heavily stacked writes stay manageable", () => {
  const samples = [];
  for (let day = 0; day < 9000; day++) {
    const shift = (stages) => stages.map(([stage, from, to]) => [stage, from + 24 * day, to + 24 * day]);
    samples.push(...write(MORNING + 24 * HOUR * day, ...shift(FULL)));
    // Every tenth night is written again, two hours shorter.
    if (day % 10 === 0) samples.push(...write(MORNING + 24 * HOUR * day + 600, ...shift(FULL.slice(0, 3))));
  }
  assert.equal(read(samples).uncertainDays.length, 900);

  // One night written 150,000 times, a little later each time and a second shorter every other time.
  // The first of two copies is covered by the second, and nothing is missing from the last one.
  const [one] = write(MORNING, ["core", 7, 31]);
  for (const step of [1, 2]) {
    const stacked = Array.from({ length: 150000 }, (_, i) => ({
      ...one,
      end: one.end - Math.floor(i / 2),
      created: MORNING + i * step,
    }));
    const { rows } = AppleWrites.select("Oura", stacked);
    assert.equal(rows.length, stacked.length);
    assert.equal(marked(rows, "uncertain").length, stacked.length / 2 - 1);
  }
});
