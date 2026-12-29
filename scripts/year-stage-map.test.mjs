import assert from "node:assert/strict";
import test from "node:test";
import { NightTrace } from "../web/year/night-trace.mjs";
import { StageMap } from "../web/year/stage-map.mjs";

function sleep(start, codes, step = 30, length = step * codes.length) {
  return { start, startOffset: -300, endOffset: -300, length, phases: { codes, step } };
}
const night = { bed: 1380, wake: 420 };
const at = (row, second) => {
  const elapsed = StageMap.timeAt(row, second);
  return elapsed == null ? null : NightTrace.stageAt(row.trace, elapsed);
};

test("missing dates, totals without stages and missing clocks stay separate across January 1", () => {
  const days = new Map([
    ["2026-12-28", night], ["2026-12-30", night], ["2026-12-31", night],
    ["2027-01-01", { bed: null, wake: null }], ["2027-01-02", { bed: 0, wake: 10 }],
  ]);
  const traces = new Map([
    ["2027-01-02", sleep(0, "43", 300)],
    ["2026-12-31", { ...sleep(23 * 3600, "21"), endOffset: -240 }],
    ["2027-01-01", sleep(23 * 3600, "32")],
    ["2026-12-30", { error: "bounds" }],
    ["2026-12-28", { pulse: {} }],
  ]);
  assert.deepEqual(StageMap.dates(traces), ["2026-12-31", "2027-01-01", "2027-01-02"]);
  assert.deepEqual(StageMap.dates(null), []);
  const rows = (clock) => StageMap.windowRows(days, traces, "2027-01-02", 6, clock);
  assert.deepEqual(rows(false).map((r) => at(r, 30)), [null, null, null, "1", "2", "4"]);
  assert.deepEqual(rows(true).map((r) => r.missing), ["stages", "night", "bounds", "clock", "clock", undefined]);
  assert.deepEqual(StageMap.layout(rows(true)), { min: 43200, max: 46800 });
  assert.equal(StageMap.layout(rows(true).slice(0, 5)), null);
  assert.equal(StageMap.shift("2028-03-01", -1), "2028-02-29");
  assert.equal(StageMap.shift("2027-01-01", -28), "2026-12-04");
});

test("a marker only describes the half-open interval measured by the ring", () => {
  const day = "2026-12-31";
  const read = (trace, local = true) => StageMap.windowRows(
    new Map([[day, night]]), new Map([[day, trace]]), day, 1, local,
  )[0];
  const row = read(sleep(86369.75, "213", 30, 61));
  assert.equal(row.start, 43169.75);
  assert.deepEqual([43169, 43169.75, 43170, 43199.75, 43200, 43230, 43230.75].map((x) => at(row, x)),
    [null, "2", "2", "1", "1", "3", null]);
  assert.deepEqual(StageMap.segments(row, NightTrace.runs).at(-1), { at: 43229.75, end: 43230.75, stage: "3" });
  const short = read(sleep(86369, "23", 300, 3600), false);
  assert.deepEqual([0, 299.99, 300, 600, 3600].map((x) => at(short, x)), ["2", "2", "3", null, null]);
  assert.equal(short.check, true);
  assert.equal(row.check, false);
  assert.equal(read({ ...row.trace, multiple: true }).check, true);
  for (const flag of ["excess", "trimmed", "rank"]) {
    const flagged = { ...row.trace, phases: { ...row.trace.phases, [flag]: true } };
    assert.equal(read(flagged).check, true);
  }
});

test("a sleep across noon wraps without inventing an afternoon or dropping a stage", () => {
  const row = { start: 86340, trace: sleep(43140, "111122") };
  assert.deepEqual(StageMap.layout([row]), { min: 0, max: 86400 });
  assert.deepEqual(StageMap.segments(row, NightTrace.runs), [
    { at: 86340, end: 86400, stage: "1" }, { at: 0, end: 60, stage: "1" },
    { at: 60, end: 120, stage: "2" },
  ]);
  assert.deepEqual([86339, 86340, 86399, 0, 59, 60, 119, 120].map((x) => at(row, x)),
    [null, "1", "1", "1", "1", "2", "2", null]);
});
