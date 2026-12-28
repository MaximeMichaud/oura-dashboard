// Only totals from the primary session can reach the annual charts or an export.
import assert from "node:assert/strict";
import test from "node:test";
import { AppleNights } from "../web/year/apple-nights.mjs";
import { OuraRecords } from "../web/year/records.mjs";
import { NightRelations } from "../web/year/relations.mjs";
import { OuraYear } from "../web/year/summary.mjs";
import { NightWorkbook } from "../web/year/workbook.mjs";

const read = (csv) => OuraRecords.read(new Blob([csv]));
const raw = (...lines) => read([
  "id;day;type;total_sleep_duration;light_sleep_duration;deep_sleep_duration;rem_sleep_duration;private",
  ...lines.map((line, i) => (i + 1) + ";" + line),
].join("\n"));
const day = "2027-01-01";

test("the three phases belong to the chosen main sleep, even across New Year", async () => {
  const data = await raw(
    "2026-12-31;long_sleep;24300;15150;3900;5250;SECRET",
    day + ";long_sleep;18000;14000;1000;3000;SECRET",
    day + ";long_sleep;25230;14311;4558;6361;SECRET",
    day + ";sleep;27000;27000;0;0;SECRET",
  );
  assert.doesNotMatch(JSON.stringify(data), /SECRET/);
  const model = OuraYear.collection(data);
  const night = model.days.get(day);
  assert.deepEqual([night.sleep, night.light, night.deep, night.rem], [25230, 14311, 4558, 6361]);
  assert.equal(OuraYear.describe(model, 2026, "rem").median, 5250);
  assert.equal(OuraYear.describe(model, 2027, "light").median, 14311);
  const csv = OuraRecords.csv(model, 2027);
  assert.match(csv, /light_minutes/);
  assert.match(csv, /rem_minutes/);
  assert.deepEqual((await read(csv)).nights, [night]);
  const plan = NightWorkbook.select(model, "2026-12-31", day, ["light", "rem", "sleep"]);
  assert.equal(plan.counts.light, 2);
  const subset = OuraRecords.selectionCSV(plan, true);
  assert.doesNotMatch(subset, /deep_minutes/);
  assert.equal((await read(subset)).nights.at(-1).rem, 6361);
});

test("never infer a missing stage from time asleep, never turn a recorded zero into a gap", async () => {
  const data = await raw(
    day + ";long_sleep;24100;18000;6000;;",
    "2027-01-02;long_sleep;23100;23100;0;0;",
    "2027-01-03;long_sleep;24000;25000;3000;1.200;",
    "2027-01-04;long_sleep;24200;;3600;5400;",
  );
  const model = OuraYear.collection(data);
  assert.deepEqual(OuraYear.describe(model, 2027, "rem").days.slice(0, 4).map((n) => n.value), [null, 0, null, 5400]);
  assert.deepEqual(OuraYear.describe(model, 2027, "light").days.slice(0, 4).map((n) => n.value), [18000, 23100, null, null]);
  const rows = [...model.days.values()];
  assert.equal(NightRelations.csv(NightRelations.analyze(rows, "light", "rem"), "light", "rem"),
    "day,light_seconds,rem_seconds\n2027-01-02,23100,0\n");
});

const base = Date.parse(day) / 1000;
const sample = (stage, start, end) => ({
  stage, start: base + start, end: base + end, offsetStart: 0, offsetEnd: 0,
});

test("Apple Health distinguishes Core from Oura light sleep, including gaps and overlapping duplicates", async () => {
  const data = AppleNights.collect([
    sample("asleep", 0, 17400), sample("core", 0, 13200), sample("core", 3600, 7200),
    sample("deep", 13200, 17400), sample("rem", 18000, 21600),
  ], { withStages: true });
  const model = OuraYear.collection({ ...data, source: "apple-health" });
  const n = model.days.get(day);
  assert.deepEqual([n.sleep, n.core, n.deep, n.rem], [21000, 13200, 4200, 3600]);
  assert.ok(!("light" in n));
  const csv = OuraRecords.csv(model, 2027);
  assert.match(csv, /core_minutes/);
  assert.doesNotMatch(csv, /light_minutes/);
  assert.deepEqual((await read(csv)).nights, [n]);
  for (const extra of [sample("deep", 0, 1), sample("asleep", 5000, 5001)]) {
    const { nights: [partial] } = AppleNights.collect([sample("core", 0, 5000), extra], { withStages: true });
    assert.equal(partial.deep, null);
    assert.ok(partial.core == null && partial.rem == null);
  }
});

test("a primary source can supply a single stage, but never the other source's label", async () => {
  const lines = "day;sleep_minutes;light_minutes;core_minutes;rem_minutes;viewer_source\n" + day + ";400;220;250;0;";
  for (const source of ["oura", "apple-health"]) {
    const data = await read(lines + source);
    const model = OuraYear.collection(data);
    const apple = source === "apple-health";
    assert.equal(model.days.get(day)[apple ? "core" : "light"], (apple ? 250 : 220) * 60);
    assert.equal(model.days.get(day).rem, 0);
    assert.deepEqual(data.unread, { [apple ? "light" : "core"]: 1 });
    assert.ok(!OuraYear.available(model, 2027).includes(apple ? "light" : "core"));
  }
  await assert.rejects(read(lines + "manual"));
});
