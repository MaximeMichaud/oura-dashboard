import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ouraZip } from "./year-fixtures.mjs";

const wrapper = fileURLToPath(new URL("../oura", import.meta.url));
const cli = fileURLToPath(new URL("./oura-zip.mjs", import.meta.url));
const name = "Oura Hidden42 42.zip";
const sleep = "sleepmodel_2026-12-31_2027-01-03.csv";
const nights = {
  [sleep]: [
    "id;day;type;total_sleep_duration;average_hrv;note",
    "1;2026-12-31;long_sleep;25201;44;Hidden42",
    "2;2027-01-01;long_sleep;21600;;",
    "3;2027-01-01;long_sleep;7500;99;",
    "4;2027-01-02;sleep;2700;45;",
    "5;2027-01-03;long_sleep;26700;50;",
  ].join("\n"),
};
const daily = {
  "dailysleep.csv": "day;score\n2026-12-31;89",
  "dailyreadiness.csv": "day;score;temperature_deviation\n2027-01-01;78;-0.5",
  "DAILYACTIVITY.CSV": [
    "day;steps;score;non_wear_time",
    "2026-12-31;9310;82;0",
    "2027-01-01;0;67;120",
    "2027-01-03;777;75;0",
    "2027-01-03;999;75;0",
  ].join("\n"),
  "dailystress.csv": "day;stress_high;recovery_high\n2026-12-30;300;900\n2027-01-03;0;601",
  "dailyspo2.csv": "day;spo2_percentage\n2027-01-03;{'average': 97.625}",
};

function fixture(t, entries = { ...nights, ...daily }) {
  const cwd = mkdtempSync(join(tmpdir(), "oura-zip-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, name), ouraZip(entries).buffer);
  writeFileSync(join(cwd, "docker"), "#!/bin/sh\nexit 93\n", { mode: 0o700 });
  return (args, { shell = false, tz = "America/Toronto" } = {}) => {
    const p = spawnSync(shell ? wrapper : process.execPath, [shell ? "zip" : cli, ...args], {
      cwd, encoding: "utf8", timeout: 10_000,
      env: { PATH: cwd + ":" + process.env.PATH, TZ: tz, HOME: cwd },
    });
    assert.ifError(p.error);
    assert.doesNotMatch(p.stderr + p.stdout, /Hidden42|App Data|\.mjs:\d/);
    assert.deepEqual(readdirSync(cwd).sort(), [name, "docker"]);
    return p;
  };
}

test("the first help works with neither Docker nor Node.js on the path", t => {
  const cwd = mkdtempSync(join(tmpdir(), "oura-help-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const name of ["node", "docker"])
    writeFileSync(join(cwd, name), "#!/bin/sh\nexit 93\n", { mode: 0o700 });
  const run = (...args) => spawnSync(wrapper, args, {
    cwd, encoding: "utf8", timeout: 10_000, env: { PATH: cwd + ":" + process.env.PATH },
  });
  for (const option of ["--help", "-h"]) {
    const result = run(option);
    assert.equal(result.status, 0);
    assert.equal(result.stderr, "");
    assert.match(result.stdout, /\.\/oura zip export\.zip --columns sleep_seconds,hrv_ms,steps/);
    assert.match(result.stdout, /Node\.js 22\.17/);
    assert.match(result.stdout, /Docker Compose/);
    assert.match(result.stdout, /\.\/oura export --help/);
  }
  const missing = run();
  assert.equal(missing.status, 2);
  assert.equal(missing.stdout, "");
  assert.match(missing.stderr, /\.\/oura --help/);
  assert.equal(run("week", "--help").status, 93);
});

test("oura zip accepts a relative path outside the project, with no Compose or account", t => {
  const run = fixture(t);
  const p = run([name], { shell: true });
  assert.equal(p.status, 0, p.stderr);
  assert.equal(p.stdout, [
    "day,sleep_score,readiness_score,activity_score,steps,sleep_seconds,deep_seconds,light_seconds,rem_seconds,hrv_ms,lowest_hr_bpm",
    "2026-12-31,89,,82,9310,25201,,,,44,",
    "2027-01-01,,78,67,0,21600,,,,,",
    "2027-01-02,,,,,,,,,,",
    "2027-01-03,,,75,,26700,,,,50,",
    "",
  ].join("\n"));
  assert.match(p.stderr, /steps.*conflict/i);
  assert.match(p.stderr, /main sleep/i);
  const help = run(["--help"], { shell: true });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /sleep_seconds,hrv_ms,steps/);
});

test("keep column order, inclusive Oura days and gaps across New Year in CSV and JSON", t => {
  const run = fixture(t);
  const args = [name, "--columns", "sleep_seconds,hrv_ms,steps", "--from", "2026-12-31", "--to", "2027-01-02"];
  for (const tz of ["Pacific/Kiritimati", "Pacific/Honolulu"]) {
    const csv = run(args, { tz });
    assert.equal(csv.status, 0, csv.stderr);
    assert.equal(csv.stdout, "day,sleep_seconds,hrv_ms,steps\n2026-12-31,25201,44,9310\n2027-01-01,21600,,0\n2027-01-02,,,\n");
    const json = run([...args, "--json"], { tz });
    assert.equal(json.status, 0, json.stderr);
    assert.deepEqual(JSON.parse(json.stdout), [
      { day: "2026-12-31", sleep_seconds: 25201, hrv_ms: 44, steps: 9310 },
      { day: "2027-01-01", sleep_seconds: 21600, hrv_ms: null, steps: 0 },
      { day: "2027-01-02", sleep_seconds: null, hrv_ms: null, steps: null },
    ]);
  }
  const optional = run([name, "--columns", "recovery_high_seconds,stress_high_seconds,spo2_average_percent"]);
  assert.equal(optional.status, 0, optional.stderr);
  assert.equal(optional.stdout, [
    "day,recovery_high_seconds,stress_high_seconds,spo2_average_percent",
    "2026-12-30,900,300,", "2026-12-31,,,", "2027-01-01,,,", "2027-01-02,,,", "2027-01-03,601,0,97.625", "",
  ].join("\n"));
});

test("unselected files cannot block or expand the requested dates", t => {
  const run = fixture(t, { ...nights, ...daily, "dailystress.csv": "Hidden42", "dailyactivity.csv": "Hidden42" });
  const p = run([name, "--columns", "hrv_ms"]);
  assert.equal(p.status, 0, p.stderr);
  assert.equal(p.stdout, "day,hrv_ms\n2026-12-31,44\n2027-01-01,\n2027-01-02,\n2027-01-03,50\n");
  assert.doesNotMatch(p.stderr, /steps|stress/);
  for (const columns of ["steps", "stress_high_seconds", "hrv_ms,stress_high_seconds"]) {
    const bad = run([name, "--columns", columns]);
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout, "");
    assert.ok(bad.stderr);
  }
});

test("do not silently truncate dates, change columns or substitute another export", t => {
  const run = fixture(t, nights);
  const from = ["--from", "2027-01-01"];
  for (const args of [[], [name, name], [name, "--unknown"], [name, "--columns", ""],
    [name, "--columns", "hrv_ms,hrv_ms"], [name, "--columns", "day"], [name, "--columns", "note"],
    [name, "--columns", "steps", "--columns", "hrv_ms"], [name, ...from],
    [name, ...from, ...from, "--to", "2027-01-02"], [name, ...from, "--to", "2026-12-31"],
    [name, "--from", "2026-12-32", "--to", "2027-01-03"]]) {
    const p = run(args);
    assert.equal(p.status, 2, p.stderr);
    assert.equal(p.stdout, "");
    assert.match(p.stderr, /--help/);
  }
  for (const args of [["missing-Hidden42.zip"], ["docker"], [name, "--columns", "steps"],
    [name, ...from, "--to", "2027-01-04"], [name, "--from", "2026-12-01", "--to", "2027-01-03"]]) {
    const p = run(args);
    assert.equal(p.status, 1);
    assert.equal(p.stdout, "");
    assert.ok(p.stderr);
  }
});

test("daily files stand on their own, even with an unreadable sleep file", t => {
  const run = fixture(t, { ...daily, [sleep]: "Hidden42" });
  const p = run([name, "--columns", "activity_score,sleep_score,steps"]);
  assert.equal(p.status, 0, p.stderr);
  assert.equal(p.stdout, [
    "day,activity_score,sleep_score,steps",
    "2026-12-31,82,89,9310", "2027-01-01,67,,0", "2027-01-02,,,", "2027-01-03,75,,", "",
  ].join("\n"));
  const bad = run([name]);
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout, "");
  assert.match(bad.stderr, /sleepmodel/);
});

test("a conflict outside the requested month still stops a sleep export", t => {
  const run = fixture(t, { ...daily, [sleep]: nights[sleep] + "\n1;2026-12-31;long_sleep;25000;44;" });
  const p = run([name, "--columns", "sleep_seconds,steps", "--from", "2027-01-01", "--to", "2027-01-03"]);
  assert.equal(p.status, 1);
  assert.equal(p.stdout, "");
  assert.match(p.stderr, /conflict/i);
});

test("do not turn absent measurements or non-wear into zeros", t => {
  const run = fixture(t, {
    "dailyactivity.csv": "day;steps;score;non_wear_time\n2026-12-31;0;71;86400\n2027-01-01;42;80;0",
  });
  const p = run([name, "--columns", "steps,readiness_score"]);
  assert.equal(p.status, 0, p.stderr);
  assert.equal(p.stdout, "day,steps,readiness_score\n2026-12-31,,\n2027-01-01,42,\n");
  assert.match(p.stderr, /non-wear/);
  assert.match(p.stderr, /readiness_score/);
  const gap = run([name, "--columns", "steps", "--from", "2026-12-31", "--to", "2026-12-31", "--json"]);
  assert.equal(gap.status, 1);
  assert.equal(gap.stdout, "");
  assert.match(gap.stderr, /no readings/i);
});
