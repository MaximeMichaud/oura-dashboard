// One main night is required for every attached measurement. Synthetic data only.
import assert from "node:assert/strict";
import test from "node:test";
import { OuraArchive } from "../web/year/archive.mjs";
import { DailyReadings } from "../web/year/daily.mjs";
import { OuraRecords } from "../web/year/records.mjs";
import { NightRelations } from "../web/year/relations.mjs";
import { OuraYear } from "../web/year/summary.mjs";

const blob = (text) => new Blob([text]);
const days = ["2023-12-31", "2024-01-01", "2024-01-02", "2024-01-04", "2024-01-06"];
const primary = () => ({
  source: "membership",
  nights: days.map((day, i) => ({ day, sleep: 25000 + i })),
});
const attach = (payload, files) =>
  DailyReadings.attach(payload, (key) => files[key], OuraRecords);

test("loose dated CSVs from the same download use the ZIP names and reject duplicate types", () => {
  const sleep = { name: "sleep.csv" };
  const score = { name: "DailySleep_2024-02-29_2024-03-01.CSV" };
  const activity = { name: "dailyactivity_2024-01-01_2024-12-31.csv" };
  const select = (...files) => DailyReadings.selectCSVs(files, OuraArchive.csvName);
  const set = select(score, sleep, activity);
  assert.equal(set.sleep, sleep);
  assert.equal(set.open("sleepScore"), score);
  assert.equal(set.open("steps"), activity);
  assert.equal(set.open("readiness"), undefined);
  assert.equal(select(sleep, score, { name: "dailysleep.csv" }), null);
  assert.equal(select(sleep, score, { name: "sleepmodel.csv" }), null);
  assert.equal(select(sleep, { name: "dailyactivity_2026-02-29_2026-03-01.csv" }), null);
});

test("join daily files before the year filter, with no forward fill or invented main sleep", async () => {
  const payload = primary();
  await attach(payload, {
    sleepScore: blob("day;score\n2024-01-01;84\n2024-01-03;90\n2024-01-04;85\n2024-01-04;75\n"),
    readiness: blob("day;score\n2023-12-31;69\n2024-01-01;70\n2024-01-02;0\n2024-01-04;abc\n"),
    steps: blob(
      "day;steps;non_wear_time\n2023-12-31;0;12\n2024-01-01;5000;11\n2024-01-02;8000;15\n2024-01-05;0;86400\n",
    ),
  });
  const model = OuraYear.collection(payload);
  assert.deepEqual([...model.days.keys()], days);
  assert.deepEqual(OuraYear.available(model, 2023), ["sleep", "readiness"]);
  assert.deepEqual(OuraYear.available(model, 2024), ["sleep", "sleepScore", "readiness", "steps"]);
  assert.equal(OuraYear.describe(model, 2024, "steps").median, 2500);
  assert.equal(model.days.get("2024-01-04").steps, undefined);
  assert.equal(model.days.get("2024-01-06").steps, undefined);
  assert.equal(model.daily.sleepScore.conflicts, 1);
  assert.equal(model.daily.readiness.skipped, 1);
  const csv = OuraRecords.csv(model, 2024);
  assert.match(csv, /viewer_source,sleep_score,readiness_score,previous_day_steps\n/);
  assert.match(csv, /2024-01-01,.*,oura,84,70,0\n2024-01-02,.*,oura,,,5000\n/);
  assert.match(csv, /2024-01-04,.*,oura,,,\n/);
  assert.doesNotMatch(OuraRecords.csv(model, 2023), /previous_day_steps|sleep_score/);
  const restored = OuraYear.collection(await OuraRecords.read(blob(csv)));
  assert.deepEqual(restored.byYear.get(2024), model.byYear.get(2024));
  assert.equal(OuraRecords.csv(restored, 2024), csv);
});

test("one file that is absent or corrupt never swallows a valid reading or leaks a private path", async () => {
  const payload = primary();
  const calls = [];
  async function open(key) {
    calls.push(key);
    if (key === "sleepScore") throw new Error("private path");
    if (key === "steps") return blob("day,steps\n2023-12-31,1702\n");
    return null;
  }
  await DailyReadings.attach(payload, open, OuraRecords);
  assert.deepEqual(calls, ["sleepScore", "readiness", "steps"]);
  assert.doesNotMatch(JSON.stringify(payload), /private path/);
  assert.deepEqual(payload.daily, {
    sleepScore: { status: "unreadable" },
    readiness: { status: "absent" },
    steps: { status: "ok", conflicts: 0, skipped: 0 },
  });
  assert.equal(payload.nights[1].steps, 1702);
  assert.equal(payload.nights.length, days.length);
  await attach(payload, { readiness: blob("unrelated,fields\n") });
  assert.equal(payload.daily.readiness.status, "unreadable");
});

test("a duplicate supplement keeps only its warning when reopening a report", async () => {
  const payload = primary();
  await DailyReadings.attach(payload, (key) => {
    if (key === "steps") throw Object.assign(new Error("private path"), { code: "AMBIGUOUS" });
    if (key === "sleepScore") return blob("day,score\n2024-01-01,88\n");
  }, OuraRecords);
  const model = OuraYear.collection(payload);
  assert.deepEqual(model.daily.steps, { status: "duplicate" });
  assert.equal(model.days.get("2024-01-01").sleepScore, 88);
  assert.doesNotMatch(JSON.stringify(payload), /private/);
});

test("report reopening retains only validated metrics and file counts", () => {
  const payload = primary();
  payload.daily = {
    note: "private",
    sleepScore: { status: "ok", skipped: -5, conflicts: 8, path: "private" },
    readiness: { status: "private" },
    steps: { status: "unreadable", name: "private" },
  };
  const values = [
    [0, 200, 0],
    [100, 1, 12000],
    [1.5, "67", -1],
    [null, Infinity, 5.1],
    [44, 91, Number.MAX_SAFE_INTEGER + 1],
  ];
  payload.nights.forEach((night, i) => {
    [night.sleepScore, night.readiness, night.steps] = values[i];
  });
  const model = OuraYear.collection(payload);
  assert.deepEqual(model.daily, {
    sleepScore: { status: "ok", skipped: 0, conflicts: 8 },
    steps: { status: "unreadable" },
  });
  assert.deepEqual(OuraYear.available(model, 2023), ["sleep", "steps"]);
  assert.deepEqual(
    OuraYear.describe(model, 2024, "sleepScore").valid.map((d) => d.value),
    [100, 44],
  );
  assert.deepEqual(
    OuraYear.describe(model, 2024, "readiness").valid.map((d) => d.value),
    [1, 91],
  );
  assert.equal(OuraYear.describe(model, 2024, "steps").median, 12000);
  const watch = OuraYear.collection({ ...payload, source: "apple-health" });
  assert.deepEqual(OuraYear.available(watch, 2024), ["sleep"]);
  assert.equal(watch.daily, null);
});

test("active calories need a separate choice and use the preceding Oura date exactly once", async () => {
  const text = "day;active_calories;score;steps;target_calories;total_calories;non_wear_time\n" +
    "2023-12-30;312;85;1700;500;1880;0\n" +
    "2023-12-31;400;87;2100;500;2130;0\n" +
    "2023-12-31;400;87;2100;500;2130;0\n" +
    "2024-01-01;0;75;0;520;1700;60\n" +
    "2024-01-02;601;90;3000;580;2220;0\n" + // no sleep on Jan 3
    "2024-01-03;21;65;105;590;1710;0\n" +
    "2024-01-03;29;65;105;590;1710;0\n" +
    "2024-01-05;518;80;2500;500;2000;86400\n";
  const plain = primary();
  await attach(plain, { steps: blob(text) });
  assert.ok(!("burn" in plain.daily) && plain.nights.every(row => !("burn" in row)));
  assert.doesNotMatch(OuraRecords.csv(OuraYear.collection(plain), 2024), /calories/);
  const chosen = primary();
  let opens = 0;
  await DailyReadings.attach(chosen, key => {
    if (key === "steps") {
      opens++;
      return blob(text);
    }
  }, OuraRecords, { burn: true });
  assert.equal(opens, 1);
  assert.deepEqual(chosen.nights.map(row => row.burn), [312, 400, 0, undefined, undefined]);
  assert.deepEqual(chosen.nights.map(row => row.steps), [1700, 2100, 0, 105, undefined]);
  assert.deepEqual(chosen.daily.burn, { status: "ok", conflicts: 1, skipped: 0 });
  assert.deepEqual(DailyReadings.incompleteFiles(chosen), ["dailysleep.csv", "dailyreadiness.csv", "dailyactivity.csv"]);
  const model = OuraYear.collection(chosen);
  assert.ok(OuraYear.available(model, 2024).includes("burn"));
  const csv = OuraRecords.csv(model, 2024);
  assert.match(csv, /previous_day_steps,previous_day_active_calories/);
  const reopened = await OuraRecords.read(blob(csv));
  assert.deepEqual(reopened.nights.map(row => row.burn), [400, 0, undefined, undefined]);
  assert.equal(model.daily.burn.conflicts, 1);
});

test("active calories exclude ambiguous zeros, full non-wear and broken values independently of steps", async () => {
  const selected = async text => {
    const payload = primary();
    await DailyReadings.attach(payload, key => key === "steps" ? blob(text) : null, OuraRecords, { burn: true });
    return payload;
  };
  const first = await selected("day,active_calories,steps,non_wear_time\n" +
    "2023-12-30,0,100,\n2023-12-31,0,200,86400\n2024-01-01,253,150,60\n2024-01-01,,,90000\n" +
    "2024-01-03,1.234,310,0\n2024-01-05,19.5,70,0\n");
  assert.deepEqual(first.nights.map(row => row.steps), [100, undefined, undefined, 310, 70]);
  assert.ok(first.nights.every(row => row.burn == null));
  assert.deepEqual(first.daily.burn, { status: "ok", skipped: 3, conflicts: 1 });
  const only = await selected("day,active_calories\n2023-12-31,385\n");
  assert.equal(only.nights[1].burn, 385);
  assert.equal(only.daily.steps.status, "absent");
  const totals = await selected("day,steps,total_calories,target_calories\n2023-12-31,50,2300,570\n");
  assert.equal(totals.nights[1].steps, 50);
  assert.equal(totals.daily.burn.status, "absent");
  assert.ok(totals.nights.every(row => !("burn" in row)));
  const repeated = await selected("day,steps,active_calories,active_calories\n2023-12-31,81,400,401");
  assert.ok(repeated.nights.every(row => !("burn" in row)));
  assert.equal(repeated.daily.burn.status, "unreadable");
});

test("activity dates follow the right axis when active calories, steps or both are shifted", () => {
  const nights = Array.from({ length: 18 }, (_, i) => ({
    day: new Date(Date.UTC(2024, 1, 20 + i)).toISOString().slice(0, 10),
    burn: 280 + i, steps: 7900 + 3 * i, sleep: 25200, rem: 6100 - i,
  }));
  for (const [x, y, offset] of [["burn", "rem", 0], ["burn", "rem", 1], ["rem", "burn", -1], ["steps", "burn", 1]]) {
    const analysis = NightRelations.analyze(nights, x, y, offset);
    assert.equal(analysis.points.length, nights.length - Math.abs(offset));
    assert.equal(analysis.rho, x === "steps" ? 1 : -1);
    const [header, ...rows] = NightRelations.csv(analysis, x, y).trimEnd().split("\n").map(line => line.split(","));
    const leap = rows.find(r => r[header.indexOf("previous_day_active_calories")] === "290");
    assert.equal(leap[header.indexOf("active_calories_day")], "2024-02-29");
    if (x === "steps") assert.equal(leap[header.indexOf("steps_day")], "2024-02-28");
  }
  assert.throws(() => NightRelations.analyze([{ ...nights[0], burn: 5.7 }], "burn", "rem"));
});

test("pairwise ranks include a measured zero and use only nights with both readings", () => {
  const nights = Array.from({ length: 16 }, (_, i) => ({
    day: "2024-01-" + String(i + 1).padStart(2, "0"),
    sleep: 20000 + i,
    sleepScore: 84 - i,
    readiness: 61 + i,
    steps: i * 900,
  }));
  delete nights[2].readiness;
  delete nights[7].steps;
  const pairs = NightRelations.analyze(nights, "steps", "readiness");
  assert.equal(pairs.rho, 1);
  assert.equal(pairs.points.length, 14);
  assert.match(
    NightRelations.csv(pairs, "steps", "readiness"),
    /^day,previous_day_steps,readiness_score\n2024-01-01,0,61\n/,
  );
  assert.equal(NightRelations.analyze(nights, "sleepScore", "sleep").rho, -1);
  assert.throws(() => NightRelations.analyze([{ ...nights[0], steps: 12.5 }], "steps", "sleep"));
});

test("an unpacked Oura export accepts only one original file of each kind", () => {
  const files = ["SLEEPMODEL.csv", "dailyReadiness.CSV", "dailyactivity.csv", "dailysleep.csv"].map((name) => ({
    name,
    arrayBuffer: () => assert.fail("Validating names must not read any files"),
  }));
  const [night, ready, steps, sleep] = files;
  const bundle = DailyReadings.selectCSVs([ready, sleep, steps, night]);
  assert.equal(bundle.sleep, night);
  assert.equal(bundle.open("sleepScore"), sleep);
  assert.equal(bundle.open("readiness"), ready);
  assert.equal(bundle.open("steps"), steps);
  assert.equal(DailyReadings.selectCSVs([night, steps]).open("readiness"), undefined);
  for (const invalid of [
    [],
    [night],
    [ready, steps],
    [night, { name: "sleepmodel.CSV" }],
    [night, sleep, { name: "DailySleep.csv" }],
    [night, { name: "dailysleep (1).csv" }],
    [night, { name: "unrelated.csv" }],
    [night, { name: "Oura.zip" }],
    [...files, { name: "address.csv" }],
  ]) {
    assert.equal(DailyReadings.selectCSVs(invalid), null);
  }
});
