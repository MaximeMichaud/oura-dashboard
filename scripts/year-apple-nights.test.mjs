// Fabricated readings only. No file is opened except the module itself.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { AppleNights } from "../web/year/apple-nights.mjs";
import { OuraYear } from "../web/year/summary.mjs";

const SOURCE = new URL("../web/year/apple-nights.mjs", import.meta.url);
const { collect } = AppleNights;
const HOUR = 3600;

// "2024-01-09 23:10 -0500", the way Apple Health writes a time.
function moment(text) {
  const [, day, time, sign, hours, minutes] = /^(\S+) (\S+) ([+-])(\d\d)(\d\d)$/.exec(text);
  const offset = (sign === "-" ? -1 : 1) * (Number(hours) * 60 + Number(minutes));
  return { at: Date.parse(`${day}T${time.length === 5 ? time + ":00" : time}Z`) / 1000 - offset * 60, offset };
}

function reading(stage, from, to) {
  const [start, end] = [moment(from), moment(to)];
  return { start: start.at, end: end.at, offsetStart: start.offset, offsetEnd: end.offset, stage };
}

// Readings of one evening in New York. Hours above 24 belong to the next day.
function evening(...readings) {
  const midnight = moment("2024-01-09 00:00 -0500").at;
  return readings.map(([stage, from, to]) => ({
    start: midnight + Math.round(from * HOUR),
    end: midnight + Math.round(to * HOUR),
    offsetStart: -300,
    offsetEnd: -300,
    stage,
  }));
}

const night = (values) => ({ day: "2024-01-10", deep: null, hrv: null, low: null, ...values });
const result = (nights, values) => ({ nights, skipped: 0, overlaps: 0, extra: 0, ...values });

function random(seed) {
  let state = seed;
  return (limit) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * limit);
  };
}

function shuffle(list, pick) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = pick(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

test("the page can inline the module as a plain script", async () => {
  const source = await readFile(SOURCE, "utf8");
  assert.equal(source.match(/\bexport\s/g).length, 1);
  assert.doesNotMatch(source, /^\s*import\b|import\s*\(|<\/script|<!--/m);
  const code = source.replace(/^export /m, "");
  const names = code.split("\n").filter((line) => /^(const|let|var|function|class|async)\b/.test(line));
  assert.deepEqual(names, ["const AppleNights = (() => {"]);
  const inline = new Function(`${code}\nreturn AppleNights;`)();
  assert.deepEqual(Object.keys(inline), ["collect", "readable"]);
  // The importer uses the same filter before warning about missing time zones.
  const rows = evening(["core", 23, 26], ["deep", 26, 26], ["rem", 26, 51]);
  assert.deepEqual(rows.map(inline.readable), [true, false, false]);
  assert.equal(inline.collect(rows).skipped, 2);
  assert.doesNotMatch(source, /\b(fetch|XMLHttpRequest|sendBeacon|WebSocket|localStorage|indexedDB|console)\b/);
});

test("a staged night gives its sleep, deep sleep and clocks", () => {
  const samples = evening(
    ["core", 23, 25],
    ["deep", 25, 26.5],
    ["awake", 26.5, 26.75],
    ["rem", 26.75, 28],
    ["deep", 28, 28.5],
    ["core", 28.5, 31.25],
  );
  assert.deepEqual(
    collect(samples),
    result([night({ sleep: 8 * HOUR, deep: 2 * HOUR, bed: 23 * 60, wake: 7 * 60 + 15 })]),
  );
});

test("no reading, or only awake readings, gives no night", () => {
  assert.deepEqual(collect([]), result([]));
  assert.deepEqual(collect(evening(["awake", 23, 31])), result([]));
});

test("private fields never reach the result and the readings are left alone", () => {
  const samples = evening(["core", 23, 30], ["awake", 25, 26]).map((sample) =>
    Object.freeze({ ...sample, source: "private ring", device: "private device" }),
  );
  const output = collect(Object.freeze(samples));
  assert.doesNotMatch(JSON.stringify(output), /private/);
  assert.deepEqual(Object.keys(output), ["nights", "skipped", "overlaps", "extra"]);
  assert.deepEqual(Object.keys(output.nights[0]).sort(), ["bed", "day", "deep", "hrv", "low", "sleep", "wake"]);
});

test("repeated and nested readings count once", () => {
  const expected = result([night({ sleep: 7 * HOUR, deep: 0, bed: 23 * 60, wake: 6 * 60 })]);
  assert.deepEqual(collect(evening(["core", 23, 30], ["core", 23, 30])), expected);
  assert.deepEqual(collect(evening(["core", 23, 30], ["core", 24, 25], ["core", 26, 30])), expected);
});

test("a gap between readings is never counted as sleep", () => {
  assert.deepEqual(
    collect(evening(["core", 23, 26], ["core", 26.5, 30])),
    result([night({ sleep: 6.5 * HOUR, deep: 0, bed: 23 * 60, wake: 6 * 60 })]),
  );
});

test("awake time is removed inside and at both ends of a sleep reading", () => {
  const samples = evening(["asleep", 23, 31], ["awake", 22.5, 23.25], ["awake", 26, 26.5], ["awake", 30.5, 32]);
  assert.deepEqual(collect(samples), result([night({ sleep: 6.75 * HOUR, bed: 23 * 60 + 15, wake: 6 * 60 + 30 })]));
});

test("plain Asleep readings never prove that there was no deep sleep", () => {
  assert.equal(collect(evening(["asleep", 23, 30])).nights[0].deep, null);
  assert.equal(collect(evening(["core", 23, 30])).nights[0].deep, 0);
  // Every second is staged under the Asleep reading, then one second is not.
  const staged = evening(["asleep", 23, 30], ["core", 23, 28], ["deep", 28, 30]);
  assert.deepEqual(collect(staged), result([night({ sleep: 7 * HOUR, deep: 2 * HOUR, bed: 23 * 60, wake: 6 * 60 })]));
  staged[1].end -= 1;
  assert.deepEqual(collect(staged), result([night({ sleep: 7 * HOUR, bed: 23 * 60, wake: 6 * 60 })]));
  // Without the Asleep reading, that second is a gap and all the measured sleep is staged.
  assert.deepEqual(
    collect(staged.slice(1)),
    result([night({ sleep: 7 * HOUR - 1, deep: 2 * HOUR, bed: 23 * 60, wake: 6 * 60 })]),
  );
});

test("two stages at once are reported, counted once and leave deep sleep unknown", () => {
  assert.deepEqual(
    collect(evening(["core", 23, 28], ["deep", 27, 30], ["rem", 29, 30])),
    result([night({ sleep: 7 * HOUR, bed: 23 * 60, wake: 6 * 60 })], { overlaps: 1 }),
  );
  // Core and REM disagree about each other, so the deep sleep next to them is not trusted either.
  assert.equal(collect(evening(["deep", 23, 24], ["core", 24, 27], ["rem", 26, 30])).nights[0].deep, null);
});

test("awake wins over a stage and the overlap is reported", () => {
  assert.deepEqual(
    collect(evening(["core", 23, 27], ["deep", 27, 30], ["awake", 28, 29])),
    result([night({ sleep: 6 * HOUR, deep: 2 * HOUR, bed: 23 * 60, wake: 6 * 60 })], { overlaps: 1 }),
  );
  // At either end too, where the overlap is outside of the measured sleep.
  assert.equal(collect(evening(["awake", 22, 24], ["core", 23, 30])).overlaps, 1);
  assert.equal(collect(evening(["core", 23, 30], ["awake", 29, 31])).overlaps, 1);
  // Awake inside a plain Asleep reading is the usual way to write a night without stages.
  assert.equal(collect(evening(["asleep", 23, 30], ["awake", 28, 29])).overlaps, 0);
});

test("overlaps count wake-up dates, once each, also when the overlap is in a shorter sleep", () => {
  const samples = evening(
    ["core", 23, 27],
    ["deep", 24, 25],
    ["rem", 26, 30],
    ["core", 37, 38],
    ["deep", 37, 38],
    ["core", 47, 54],
  );
  const output = collect(samples);
  assert.deepEqual(
    output.nights.map(({ day }) => day),
    ["2024-01-10", "2024-01-11"],
  );
  assert.equal(output.overlaps, 1);
  assert.equal(output.extra, 1);
  assert.deepEqual(collect(samples, { withFlags: true }).extraDays, ["2024-01-10"]);
  // Here only the nap has an overlap, and the night is the sleep that is kept.
  const nap = collect(evening(["core", 23, 30], ["core", 37, 38], ["deep", 37, 38]));
  assert.deepEqual([nap.nights[0].sleep, nap.nights[0].deep, nap.overlaps, nap.extra], [7 * HOUR, 0, 1, 1]);
});

test("an overlap that separates two dates is reported on both", () => {
  const samples = evening(["core", 20, 30], ["awake", 23, 28]);
  const output = collect(samples);
  assert.deepEqual(
    output.nights.map(({ day, sleep }) => [day, sleep]),
    [
      ["2024-01-09", 3 * HOUR],
      ["2024-01-10", 2 * HOUR],
    ],
  );
  assert.equal(output.overlaps, 2);
});

test("an overlap is not carried over to the next period", () => {
  // Stages overlap before 22:00. After it, awake only covers a plain Asleep reading, until the next period.
  const samples = evening(["core", 19, 22], ["awake", 21, 21.5], ["asleep", 22.5, 26], ["awake", 22.5, 26]);
  const output = collect([...samples, ...evening(["core", 26.5, 30])]);
  assert.deepEqual(
    output.nights.map(({ day }) => day),
    ["2024-01-09", "2024-01-10"],
  );
  assert.equal(output.overlaps, 1);
});

// The dates to look at again, without the rest of the result.
function flagged(samples) {
  const { overlapDays, uncertainDays, revisedDays } = collect(samples, { withFlags: true });
  return { overlapDays, uncertainDays, revisedDays };
}
const noted = (write, samples) => samples.map((sample) => ({ ...sample, write }));

test("the dates to look at again only come on request", () => {
  const samples = [
    ...noted("revised", evening(["core", 71, 78])),
    ...evening(["core", 23, 30], ["deep", 24, 25]),
    ...noted("uncertain", evening(["core", 47, 54])),
  ];
  const plain = collect(samples);
  assert.deepEqual(plain, collect(samples.map(({ write, ...sample }) => sample)));
  assert.deepEqual(Object.keys(plain), ["nights", "skipped", "overlaps", "extra"]);
  for (const options of [undefined, {}, { withFlags: false }]) assert.deepEqual(collect(samples, options), plain);
  assert.deepEqual(collect(samples, { withFlags: true }), {
    ...plain,
    extraDays: [],
    overlapDays: ["2024-01-10"],
    uncertainDays: ["2024-01-11"],
    revisedDays: ["2024-01-12"],
  });
  assert.deepEqual(flagged([]), { overlapDays: [], uncertainDays: [], revisedDays: [] });
  // Any other note is ignored, even one that is the name of a stage.
  for (const write of ["core", "toString", "", null, 1, true]) {
    assert.deepEqual(flagged(noted(write, evening(["core", 23, 30]))), flagged([]));
  }
});

test("each date is listed once, in order, also for a nap that is not kept", () => {
  const samples = [
    ...evening(["core", 47, 54], ["core", 23, 30]),
    ...noted("uncertain", evening(["core", 62, 63], ["core", 65, 66], ["core", 38, 39])),
  ];
  const output = collect(samples, { withFlags: true });
  assert.deepEqual(output.nights.map(({ sleep }) => sleep), [7 * HOUR, 7 * HOUR]);
  assert.deepEqual(output.uncertainDays, ["2024-01-10", "2024-01-11"]);
  // One date can have a revised night and an uncertain nap.
  const both = [...noted("revised", evening(["core", 23, 30])), ...noted("uncertain", evening(["core", 38, 39]))];
  assert.deepEqual(flagged(both), { overlapDays: [], uncertainDays: ["2024-01-10"], revisedDays: ["2024-01-10"] });
});

test("the date in a list is the wake-up date, whatever the clock or the midnight in between", () => {
  const days = (from, to) => flagged(noted("uncertain", [reading("core", from, to)])).uncertainDays;
  assert.deepEqual(days("2023-12-31 20:00 -0500", "2023-12-31 23:59:59 -0500"), ["2023-12-31"]);
  assert.deepEqual(days("2023-12-31 20:00 -0500", "2024-01-01 00:00 -0500"), ["2024-01-01"]);
  // The same two instants, on another clock, then with a flight in between.
  assert.deepEqual(days("2024-05-02 01:00 +0200", "2024-05-02 06:30 +0200"), ["2024-05-02"]);
  assert.deepEqual(days("2024-05-01 13:00 -1000", "2024-05-01 18:30 -1000"), ["2024-05-01"]);
  assert.deepEqual(days("2024-05-02 01:00 +0200", "2024-05-01 18:30 -1000"), ["2024-05-01"]);
});

test("a note on covered sleep goes to the sleep next to it, and never makes up a date", () => {
  // Awake removes 23:00 to 04:00, and only that part has a note. It separates two dates.
  const cut = [...evening(["core", 20, 23], ["core", 28, 30]), ...noted("uncertain", evening(["core", 23, 28]))];
  assert.deepEqual(flagged([...cut, ...evening(["awake", 23, 28])]).uncertainDays, ["2024-01-09", "2024-01-10"]);
  // Too far from any sleep, it has no date. An awake reading alone has none either.
  const far = noted("uncertain", evening(["core", 12, 13], ["awake", 12, 13], ["awake", 30, 31]));
  assert.deepEqual(flagged([...far, ...evening(["core", 23, 30])]).uncertainDays, []);
  // A period that cannot be used has no night, so it has no date.
  const long = noted("uncertain", evening(["core", 20, 32], ["core", 33, 44], ["core", 45, 46]));
  assert.deepEqual(collect(long, { withFlags: true }), { ...result([], { skipped: 1 }), ...flagged([]), extraDays: [], overlong: true });
});

test("sleep readings entirely covered by awake readings count as unusable instead of vanishing", () => {
  assert.deepEqual(collect(evening(["awake", 22, 32], ["core", 23, 26], ["deep", 26, 30])), result([], { skipped: 1 }));
  assert.deepEqual(collect(evening(["asleep", 23, 30], ["awake", 23, 30])), result([], { skipped: 1 }));
  // Two such stretches more than 90 minutes apart, then a real night far from both.
  const covered = evening(["awake", 10, 11], ["core", 10, 11], ["awake", 15, 16], ["core", 15, 16], ["core", 23, 30]);
  assert.deepEqual(
    collect(covered),
    result([night({ sleep: 7 * HOUR, deep: 0, bed: 23 * 60, wake: 6 * 60 })], { skipped: 2 }),
  );
  // Close to measured sleep, it is part of that period and only reported as an overlap.
  const close = collect(evening(["awake", 21, 22], ["core", 21, 22], ["core", 23, 30]));
  assert.deepEqual([close.skipped, close.overlaps], [0, 1]);
});

test("sleep resumed after 90 minutes joins the period, one second later it does not", () => {
  const samples = evening(["core", 22, 25], ["core", 26.5, 30]);
  assert.deepEqual(collect(samples), result([night({ sleep: 6.5 * HOUR, deep: 0, bed: 22 * 60, wake: 6 * 60 })]));
  samples[1].start += 1;
  assert.deepEqual(
    collect(samples),
    result([night({ sleep: 3.5 * HOUR - 1, deep: 0, bed: 2 * 60 + 30, wake: 6 * 60 })], { extra: 1 }),
  );
});

test("a long awake reading separates sleep like a gap does", () => {
  const output = collect(evening(["asleep", 20, 30], ["awake", 24.5, 26.5]));
  assert.deepEqual(output, result([night({ sleep: 4.5 * HOUR, bed: 20 * 60, wake: 30 })], { extra: 1 }));
});

test("the longest period of a wake-up date is kept, naps included", () => {
  const nap = ["core", 38, 38.5];
  assert.deepEqual(
    collect(evening(["core", 23, 30], nap, ["core", 43, 44])),
    result([night({ sleep: 7 * HOUR, deep: 0, bed: 23 * 60, wake: 6 * 60 })], { extra: 2 }),
  );
  // It has to be the measured sleep, not the time between both ends.
  assert.equal(collect(evening(["core", 23, 24], ["core", 25, 26], ["core", 35, 37.5])).nights[0].bed, 11 * 60);
  // The only nap of a day is still a sleep.
  assert.deepEqual(collect(evening(nap)), result([night({ sleep: 1800, deep: 0, bed: 14 * 60, wake: 14 * 60 + 30 })]));
  assert.equal(collect(evening(["core", 38, 38 + 1 / HOUR])).nights[0].sleep, 1);
});

test("the earliest of two equal periods is kept", () => {
  const samples = evening(["deep", 36, 38], ["core", 26, 28]);
  assert.deepEqual(
    collect(samples),
    result([night({ sleep: 2 * HOUR, deep: 0, bed: 2 * 60, wake: 4 * 60 })], { extra: 1 }),
  );
});

test("sleep that stops at midnight belongs to the new day, a second earlier to the old one", () => {
  const samples = [reading("core", "2023-12-31 20:00 -0500", "2024-01-01 00:00 -0500")];
  assert.deepEqual(collect(samples).nights, [
    night({ day: "2024-01-01", sleep: 4 * HOUR, deep: 0, bed: 1200, wake: 0 }),
  ]);
  samples[0].end -= 1;
  assert.deepEqual(collect(samples).nights, [
    night({ day: "2023-12-31", sleep: 4 * HOUR - 1, deep: 0, bed: 1200, wake: 1439 }),
  ]);
});

test("clocks are whole minutes, so the viewer keeps 23:59:59", () => {
  const { nights } = collect([reading("core", "2024-02-28 23:59:59 +0545", "2024-02-29 07:00:59 +0545")]);
  assert.deepEqual(nights, [night({ day: "2024-02-29", sleep: 7 * HOUR + 60, deep: 0, bed: 1439, wake: 420 })]);
  assert.equal(OuraYear.collection({ nights }).days.get("2024-02-29").bed, 1439);
});

test("a clock change moves the wake-up time, not the sleep", () => {
  const spring = collect([reading("core", "2024-03-09 23:00 -0500", "2024-03-10 07:00 -0400")]);
  assert.deepEqual(spring.nights, [night({ day: "2024-03-10", sleep: 7 * HOUR, deep: 0, bed: 23 * 60, wake: 7 * 60 })]);
  const autumn = collect([
    reading("core", "2024-11-02 23:00 -0400", "2024-11-03 01:30 -0400"),
    // The clock shows 01:30 again, 60 minutes later, which is still within the 90 minutes.
    reading("deep", "2024-11-03 01:30 -0500", "2024-11-03 07:00 -0500"),
  ]);
  assert.deepEqual(
    autumn,
    result([night({ day: "2024-11-03", sleep: 8 * HOUR, deep: 5.5 * HOUR, bed: 23 * 60, wake: 7 * 60 })]),
  );
});

test("a trip uses the clock written at each end", () => {
  // Asleep in Paris time, awake in New York time.
  assert.deepEqual(collect([reading("asleep", "2024-05-02 01:00 +0200", "2024-05-02 00:30 -0400")]).nights, [
    night({ day: "2024-05-02", sleep: 5.5 * HOUR, bed: 60, wake: 30 }),
  ]);
  // Crossing the date line can end a later sleep on an earlier date. The result stays sorted.
  const { nights } = collect([
    reading("core", "2024-06-10 01:00 +1300", "2024-06-10 07:00 +1300"),
    reading("core", "2024-06-09 14:00 -1000", "2024-06-09 16:00 -1000"),
  ]);
  assert.deepEqual(
    nights.map(({ day, bed, wake }) => [day, bed, wake]),
    [
      ["2024-06-09", 14 * 60, 16 * 60],
      ["2024-06-10", 60, 7 * 60],
    ],
  );
});

test("an awake reading that cuts the sleep gives its own clock", () => {
  const samples = [
    reading("asleep", "2024-03-09 23:00 -0500", "2024-03-10 08:00 -0400"),
    reading("awake", "2024-03-09 22:30 -0500", "2024-03-10 03:15 -0400"),
    reading("awake", "2024-03-10 07:20 -0400", "2024-03-10 08:30 -0400"),
  ];
  assert.deepEqual(collect(samples).nights, [
    night({ day: "2024-03-10", sleep: 4 * HOUR + 300, bed: 3 * 60 + 15, wake: 7 * 60 + 20 }),
  ]);
  // When a sleep reading starts at that same second, its own offset is the one used.
  const start = moment("2024-03-10 03:15 -0400").at;
  const own = [...samples, { ...samples[0], start, offsetStart: -300 }];
  assert.equal(collect(own).nights[0].bed, 2 * 60 + 15);
  // A sleep reading that stops there says nothing about the one that starts.
  const change = [
    reading("asleep", "2024-03-09 23:00 -0500", "2024-03-10 02:00 -0500"),
    reading("awake", "2024-03-09 23:00 -0500", "2024-03-10 02:00 -0500"),
    reading("asleep", "2024-03-10 03:00 -0400", "2024-03-10 08:00 -0400"),
  ];
  assert.equal(collect(change).nights[0].bed, 3 * 60);
});

test("unusable readings are counted and left out", () => {
  const [good] = evening(["core", 23, 30]);
  const bad = [
    null,
    undefined,
    "core",
    {},
    { ...good, stage: "inBed" },
    { ...good, stage: "toString" },
    { ...good, stage: undefined },
    { ...good, start: good.end },
    { ...good, start: good.end + 1 },
    { ...good, end: good.start + 86401 },
    { ...good, start: good.start + 0.5 },
    { ...good, start: String(good.start) },
    { ...good, start: NaN },
    { ...good, end: Infinity },
    { ...good, start: 2 ** 53, end: 2 ** 53 + 2 },
    { ...good, offsetStart: 841 },
    { ...good, offsetEnd: -721 },
    { ...good, offsetEnd: -300.5 },
    { ...good, offsetStart: "-300" },
    { ...good, offsetEnd: undefined },
    { ...good, stage: "awake", end: good.start + 86401 },
  ];
  const expected = [night({ sleep: 7 * HOUR, deep: 0, bed: 23 * 60, wake: 6 * 60 })];
  assert.deepEqual(collect([...bad, good]), result(expected, { skipped: bad.length }));
  assert.deepEqual(collect(bad), result([], { skipped: bad.length }));
  for (const offset of [-720, 840]) {
    assert.equal(collect([{ ...good, offsetStart: offset, offsetEnd: offset }]).nights.length, 1);
  }
});

test("a period longer than a day is unusable, exactly a day is not", () => {
  const day = evening(["core", 20, 44]);
  assert.deepEqual(collect(day), result([night({ sleep: 86400, deep: 0, bed: 1200, wake: 1200 })]));
  assert.equal(OuraYear.collection(collect(day)).days.size, 1);
  // Short breaks can chain readings together for longer than that.
  const chain = evening(["core", 20, 32], ["core", 33, 44], ["core", 45, 46]);
  assert.deepEqual(collect(chain), result([], { skipped: 1 }));
});

test("only dates the viewer can read are kept", () => {
  const sleep = (year) => reading("core", `${year}-06-01 01:00 +0000`, `${year}-06-01 08:00 +0000`);
  const output = collect([sleep(1970), sleep(1999), sleep(2000), sleep(2100), sleep(2101), sleep(9999)]);
  assert.deepEqual(
    output.nights.map(({ day }) => day),
    ["2000-06-01", "2100-06-01"],
  );
  assert.equal(output.skipped, 4);
  assert.equal(OuraYear.collection(output).days.size, 2);
  const far = { start: 9e15 - 60, end: 9e15, offsetStart: 0, offsetEnd: 0, stage: "core" };
  assert.deepEqual(collect([far, { ...far, start: -9e15, end: -9e15 + 60 }]), result([], { skipped: 2 }));
});

// A slow second implementation. It looks at every ten-minute slot, without edges or a running state.
function reference(samples, slot, offsetAt) {
  const base = Math.min(...samples.map(({ start }) => start));
  const count = (Math.max(...samples.map(({ end }) => end)) - base) / slot;
  const slots = Array.from({ length: count }, (_, index) => {
    const at = base + index * slot;
    const stages = new Set(samples.filter(({ start, end }) => start <= at && at < end).map(({ stage }) => stage));
    const awake = stages.has("awake");
    const named = ["core", "deep", "rem"].filter((stage) => stages.has(stage));
    const recorded = named.length > 0 || stages.has("asleep");
    const open = samples.filter(({ start, end }) => start <= at && at < end);
    const note = (name) => open.some(({ write }) => write === name);
    return {
      at,
      named,
      asleep: recorded && !awake,
      covered: recorded && awake,
      overlap: named.length + awake > 1,
      uncertain: note("uncertain"),
      revised: note("revised"),
    };
  });
  const group = (list) => {
    const groups = [];
    for (const item of list) {
      const last = groups.at(-1);
      if (last && item.at - (last.at(-1).at + slot) <= 5400) last.push(item);
      else groups.push([item]);
    }
    return groups;
  };
  const near = (a, b) => Math.max(a.at, b.at) - Math.min(a.at, b.at) - slot <= 5400;

  const covered = group(slots.filter((item) => item.covered));
  const periods = group(slots.filter((item) => item.asleep));
  let overlong = false;
  let skipped = covered.filter((list) => !list.some((a) => periods.flat().some((b) => near(a, b)))).length;
  const days = new Map();
  const flags = { overlap: new Set(), uncertain: new Set(), revised: new Set() };
  for (const list of periods) {
    const [start, end] = [list[0].at, list.at(-1).at + slot];
    if (end - start > 86400) {
      overlong = true;
      skipped += 1;
      continue;
    }
    const local = (at) => new Date((at + offsetAt(at) * 60) * 1000).toISOString();
    const minutes = (at) => Number(local(at).slice(11, 13)) * 60 + Number(local(at).slice(14, 16));
    const day = local(end).slice(0, 10);
    // Covered slots before, inside and after the period, as long as each is within reach of the previous one.
    const outside = (from, to) => slots.filter((item) => item.covered && item.at >= from && item.at < to);
    const reach = [...outside(start, end)];
    let edge = end;
    const next = periods[periods.indexOf(list) + 1]?.[0].at ?? Infinity;
    for (const item of outside(end, next)) {
      if (item.at - edge > 5400) break;
      reach.push(item);
      edge = item.at + slot;
    }
    edge = start;
    const previous = periods[periods.indexOf(list) - 1]?.at(-1).at ?? -Infinity;
    for (const item of outside(previous, start).reverse()) {
      if (edge - (item.at + slot) > 5400) break;
      reach.push(item);
      edge = item.at;
    }
    for (const flag in flags) if ([...list, ...reach].some((item) => item[flag])) flags[flag].add(day);
    const known = list.every((item) => item.named.length === 1);
    const row = {
      day,
      sleep: list.length * slot,
      deep: known ? list.filter((item) => item.named[0] === "deep").length * slot : null,
      bed: minutes(start),
      wake: minutes(end),
      hrv: null,
      low: null,
    };
    days.set(day, [...(days.get(day) ?? []), row]);
  }
  const nights = [...days.keys()].sort().map((day) => {
    const longest = Math.max(...days.get(day).map(({ sleep }) => sleep));
    return days.get(day).find(({ sleep }) => sleep === longest);
  });
  const extra = [...days.values()].reduce((sum, rows) => sum + rows.length - 1, 0);
  const [overlapDays, uncertainDays, revisedDays] = Object.values(flags).map((dates) => [...dates].sort());
  const extraDays = nights.map((n) => n.day).filter((day) => days.get(day).length > 1);
  return { nights, skipped, overlaps: overlapDays.length, extra, extraDays, overlapDays, uncertainDays, revisedDays,
    ...(overlong ? { overlong } : {}) };
}

test("random readings give the same result as a slow second implementation, in any order", () => {
  const pick = random(20240110);
  const mark = random(20240111);
  const slot = 600;
  const base = moment("2024-03-08 12:00 -0500").at;
  const stages = ["asleep", "core", "deep", "rem", "awake"];
  const seen = { nights: 0, several: 0, skipped: 0, overlaps: 0, extra: 0, deep: 0, unknown: 0 };
  Object.assign(seen, { uncertain: 0, revised: 0 });
  for (let round = 0; round < 6000; round++) {
    // Up to two changes of UTC offset, like a clock change and a flight.
    const changes = [pick(500), pick(500)].sort((a, b) => a - b).map((index) => base + index * slot);
    const offsets = [-300, -240, pick(105) * 15 - 720];
    const offsetAt = (at) => offsets[changes.filter((change) => at >= change).length];
    const longest = [4, 12, 40, 80][pick(4)];
    const usual = pick(3) === 0 ? ["core", "deep", "rem"] : stages;
    const samples = Array.from({ length: 1 + pick(18) }, () => {
      const start = base + pick(500) * slot;
      const end = start + (1 + pick(longest)) * slot;
      const stage = usual[pick(usual.length)];
      const write = ["uncertain", "revised"][mark(12)];
      return { start, end, offsetStart: offsetAt(start), offsetEnd: offsetAt(end), stage, ...(write && { write }) };
    });
    const expected = reference(samples, slot, offsetAt);
    const withFlags = collect(shuffle(samples, mark), { withFlags: true });
    assert.deepEqual(withFlags, expected, `round ${round}: ${JSON.stringify(samples)}`);
    const { overlapDays, uncertainDays, revisedDays, extraDays, overlong, ...plain } = expected;
    assert.ok(extraDays.length <= expected.extra);
    const actual = collect(samples);
    assert.deepEqual(actual, plain);
    assert.deepEqual(collect(shuffle(samples, pick)), actual);
    if (actual.nights.length) OuraYear.collection(actual);
    seen.nights += actual.nights.length;
    seen.several += actual.nights.length > 1;
    for (const key of ["skipped", "overlaps", "extra"]) seen[key] += actual[key] > 0;
    seen.deep += actual.nights.some(({ deep }) => deep > 0);
    seen.unknown += actual.nights.some(({ deep }) => deep === null);
    seen.uncertain += uncertainDays.length > 0 && uncertainDays.length < actual.nights.length;
    seen.revised += revisedDays.length > 0 && revisedDays.length < actual.nights.length;
  }
  // The comparison means nothing if the readings never reach a rule.
  for (const [rule, times] of Object.entries(seen)) assert.ok(times > 100, `${rule} was only seen ${times} times`);
});

test("contradictory offsets still give one result, whatever the order of the file", () => {
  const pick = random(7);
  const base = moment("2024-03-08 12:00 -0500").at;
  for (let round = 0; round < 500; round++) {
    const samples = Array.from({ length: 12 }, () => {
      const start = base + pick(12) * 1800;
      const stage = ["asleep", "core", "deep", "awake"][pick(4)];
      const offsets = { offsetStart: pick(105) * 15 - 720, offsetEnd: pick(105) * 15 - 720 };
      return { start, end: start + (1 + pick(6)) * 1800, stage, ...offsets };
    });
    const expected = collect(samples);
    for (let i = 0; i < 4; i++) assert.deepEqual(collect(shuffle(samples, pick)), expected);
  }
});

test("a long history and heavily stacked readings stay manageable", () => {
  const first = moment("2001-01-01 22:00 -0500").at;
  const samples = [];
  for (let day = 0; day < 9000; day++) {
    for (let part = 0; part < 32; part++) {
      const start = first + day * 86400 + part * 900;
      const stage = ["core", "deep", "rem", "awake"][part % 4];
      samples.push({ start, end: start + 900, offsetStart: -300, offsetEnd: -300, stage });
    }
  }
  const history = collect(shuffle(samples, random(3)));
  assert.equal(history.nights.length, 9000);
  assert.deepEqual([history.skipped, history.overlaps, history.extra], [0, 0, 0]);
  assert.ok(history.nights.every(({ sleep, deep }) => sleep === 6 * HOUR && deep === 2 * HOUR));

  // The same second for every start, which would be too many arguments for Math.min.
  const [one] = evening(["core", 23, 30]);
  const stacked = Array.from({ length: 200000 }, (_, i) => ({ ...one, end: one.end - (i % 3600) }));
  assert.deepEqual(collect(stacked), result([night({ sleep: 7 * HOUR, deep: 0, bed: 23 * 60, wake: 6 * 60 })]));
});
