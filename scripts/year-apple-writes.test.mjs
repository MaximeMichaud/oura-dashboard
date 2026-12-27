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

test("a revised Oura night keeps the last sequence with the original local clocks", () => {
  for (const version of [true, false]) {
    const input = records(version).reverse();
    assert.equal(AppleNights.collect(input).nights[0].sleep, 8 * 3600);
    const { rows, revisions } = AppleWrites.select("ŌURA Ring", input);
    assert.equal(revisions, 1);
    assert.equal(rows.length, 3);
    assert.equal(input.length, 6);
    assert.deepEqual(AppleNights.collect(rows).nights, [
      { day: "2024-07-10", sleep: 27000, deep: 4500, bed: 1410, wake: 420, low: null, hrv: null },
    ]);
  }
});

test("a sync version takes precedence over a later creation date", () => {
  const recordsWithVersions = records(true);
  for (const record of recordsWithVersions.slice(0, 3)) record.created += 86400;
  assert.deepEqual(AppleWrites.select("Oura", recordsWithVersions).rows, recordsWithVersions.slice(3));
});

test("unrelated naps are kept and other sources are left alone", () => {
  const input = records();
  const last = input.at(-1);
  const nap = { ...last, start: last.end + 10800, end: last.end + 12600, created: last.created + 18000 };
  const result = AppleWrites.select("Oura", [nap, ...input]);
  assert.equal(result.revisions, 1);
  assert.deepEqual(result.rows, [...input.slice(3), nap]);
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
    const order = (a, b) => a.start - b.start || a.end - b.end;
    assert.equal(revisions, 0);
    assert.deepEqual([...rows].sort(order), [...sample].sort(order));
  }
});
