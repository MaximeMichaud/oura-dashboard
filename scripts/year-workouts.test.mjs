import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import playwright from "playwright";
import { ouraZip } from "./year-fixtures.mjs";
import { OuraRecords } from "../web/year/records.mjs";
import { OuraArchive } from "../web/year/archive.mjs";
import { Workouts } from "../web/year/workouts.mjs";

const header = "day;start_datetime;activity;id;end_datetime;label";
const march = "2026-03-08;2026-03-08T01:45:00-05:00;yoga;A;2026-03-08T03:15:05-04:00;private";
const autumn = "2026-11-01;2026-11-01T01:45:00-0400;cycling;B;2026-11-01T01:45:00-0500;private";
const late = "2026-03-08;2026-03-08 23:30:00+11:00;indoor_cycling;C;2026-03-09T01:00:00.5+11:00;private";
const leap = "2024-02-29;2024-02-28T20:00:00Z;yoga;D;2024-02-28T21:30:00Z;private";
const load = (s, name = "workout.csv") => Workouts.read([new File([s], name)], OuraArchive, OuraRecords);
const read = (...rows) => load([header, ...rows].join("\n"));

test("workout dates count once per activity and once together, without notes or identifiers", async () => {
  const also = march.replace(";yoga;A;", ";cycling;E;");
  const data = await read(autumn, late, leap, march, march, also, also.replace("E;", "F;").replace("03:15:05", "03:17:05"));
  const groups = Workouts.byActivity(data.sessions, (en, fr) => fr);
  assert.deepEqual(groups.map(g => [g.name, g.dates]), [
    ["Toutes les activités", ["2024-02-29", "2026-03-08", "2026-11-01"]],
    ["Vélo", ["2026-03-08", "2026-11-01"]],
    ["Vélo d’intérieur", ["2026-03-08"]],
    ["Yoga", ["2024-02-29", "2026-03-08"]],
  ]);
  assert.deepEqual(Workouts.byActivity((await read(march)).sessions, en => en),
    [{ code: "yoga", name: "Yoga", dates: ["2026-03-08"] }]);
  assert.doesNotMatch(JSON.stringify(groups), /private|start_datetime|end_datetime|id"|seconds/);
});

test("combining a workout ZIP with sleep requires a single matching sleep folder", async () => {
  const input = async entries => {
    const { buffer } = ouraZip(entries);
    return Workouts.read([new File([buffer], "Oura.zip")], OuraArchive, OuraRecords, undefined, { forSleep: true });
  };
  const workouts = { "A/App Data/workout.csv": header + "\n" + march };
  await assert.rejects(input(workouts), { code: "WORKOUT_FOLDER" });
  await assert.rejects(input({ ...workouts, "B/App Data/sleepmodel.csv": "x" }), { code: "WORKOUT_FOLDER" });
  await assert.rejects(input({ ...workouts, "A/App Data/sleepmodel.csv": "x", "B/App Data/sleep.csv": "x" }), { code: "WORKOUT_FOLDER" });
  const single = await input({ ...workouts, "A/App Data/sleep.csv": "not extracted" });
  assert.equal(single.sessions.length, 1);
});

test("keep Oura dates and use elapsed seconds across midnight and both clock changes", async () => {
  const report = await read(autumn, late, leap, march, march, late.replace(";C;", ";E;"));
  assert.equal(report.copies, 2);
  assert.equal(report.skipped, 0);
  assert.doesNotMatch(JSON.stringify(report), /private|"A"|"E"/);
  const all = Workouts.select(report, "2024-02-29", "2026-11-01");
  assert.equal(all.days, 3);
  assert.equal(all.overlap, false);
  assert.equal(all.seconds, 16206);
  assert.equal(Workouts.csv(all), "day,activity,duration_seconds\r\n2024-02-29,yoga,5400\r\n" +
    "2026-03-08,yoga,1805\r\n2026-03-08,indoor_cycling,5401\r\n2026-11-01,cycling,3600\r\n");
  const yoga = Workouts.select(report, "2026-03-08", "2026-03-08", "yoga");
  assert.equal(yoga.seconds, 1805);
  assert.equal(yoga.days, 1);
  assert.equal(Workouts.select(report, "2026-03-09", "2026-10-31").days, 0);
  assert.equal(Workouts.select(report, "2024-01-01", "2026-11-01", "cycling").seconds, 3600);
});

test("quoted fields, BOM, extra columns and no IDs work in the three export dialects", async () => {
  for (const sep of [",", ";", "\t"]) {
    const s = "\uFEFFDAY;start_datetime;Activity;end_datetime;label\r\n" +
      march.replace("A;", "").replace("private", '"a\nsecret, b; ""quote"""');
    const report = await load(s.replaceAll(";", sep), "WORKOUT_2026-01-01_2026-05-03.CSV");
    assert.equal(report.sessions.length, 1);
    assert.doesNotMatch(JSON.stringify(report), /secret/);
  }
});

test("refuse competing versions, columns, inputs and malformed CSV", async () => {
  await assert.rejects(read(march, march.replace("yoga", "cycling")), { code: "WORKOUT_CONFLICT" });
  for (const columns of [header.replace("activity", "label"), header + ";id", "day;activity;end_datetime"])
    await assert.rejects(load(columns + "\n" + march), { code: "WORKOUT_HEADER" });
  await assert.rejects(Workouts.read([{}, {}], OuraArchive, OuraRecords), { code: "WORKOUT_FILE" });
  await assert.rejects(load(header + "\n" + march, "private.csv"), { code: "WORKOUT_FILE" });
  await assert.rejects(load(header + "\n" + march, "workout_2027-01-01_2026-05-03.csv"), { code: "WORKOUT_FILE" });
  await assert.rejects(read(march, march.replace("private", '"bad quote')));
  await assert.rejects(read(march, header, autumn));
  await assert.rejects(load(new Uint8Array([0xff, 0x89, 0])));
  const report = await read(march);
  assert.throws(() => Workouts.select(report, "2026-02-29", "2026-03-02"), { code: "WORKOUT_RANGE" });
  assert.throws(() => Workouts.select(report, "2026-03-01", "2026-02-28"), { code: "WORKOUT_RANGE" });
});

test("omit malformed rows, refuse an empty selection of sessions, never emit a spreadsheet formula", async () => {
  const bad = [
    march.replace("-05:00", ""), march.replace("2026-03-08;", "2026-02-29;"), march.slice(0, -8),
    march.replace("03:15:05", "02:45:00"), march.replace("03:15:05", "01:45:00"),
    ...["", "null", "=A1", "+1", "-1", "@work", "yoga,danger", "\t=1", "<img>"].map(a => march.replace("yoga", a)),
  ];
  const report = await read(autumn, ...bad);
  assert.equal(report.skipped, bad.length);
  assert.equal(report.sessions.length, 1);
  await assert.rejects(read(...bad), { code: "NO_SESSIONS" });
});

test("flag overlapping sessions only in the chosen dates and activity, never add their time", async () => {
  const report = await read(march, march.replace("A;", "F;").replace("yoga", "walking"), late);
  const all = Workouts.select(report, "2026-03-01", "2026-03-31");
  assert.equal(all.sessions.length, 3);
  assert.equal(all.overlap, true);
  assert.equal(all.seconds, null);
  assert.equal(Workouts.select(report, "2026-03-01", "2026-03-31", "walking").seconds, 1805);
});

test("find every overlapping workout by CSV row, including nested sessions across Oura dates", async () => {
  const row = (day, start, end, code) =>
    day + ";2026-01-01T" + start + "Z;" + code + ";;2026-01-01T" + end + "Z;";
  const d = "2026-01-01";
  const report = await read(
    row(d, "00:00:00", "01:00:00", "walking"),
    row("2025-12-31", "00:05:00", "00:09:00", "running"),
    row(d, "00:30:00", "00:45:00", "cycling"),
    row(d, "01:00:00", "01:10:00", "yoga"),
    row(d, "02:00:00", "02:30:00.000001", "walking"),
    row(d, "02:30:00", "02:45:00", "running"),
  );
  const first = Workouts.select(report, "2025-12-31", d);
  assert.deepEqual(first.overlaps, [1, 0, 2, 4, 5]);
  assert.deepEqual(Workouts.select(report, d, d).overlaps, [0, 1, 3, 4]);
  assert.deepEqual(Workouts.select(report, d, d, "walking").overlaps, []);
  assert.equal(first.seconds, null);
});

test("round each duration to the nearest second, including fractions with an offset", async () => {
  for (const [end, seconds] of [["00.623455", 3600], ["00.623456", 3601], ["00.623457", 3601]]) {
    const start = "2026-12-31T23:30:00.123456-04:00";
    const row = "2026-12-31;" + start + ";yoga;A;2027-01-01T00:30:" + end + "-04:00;private";
    assert.equal((await read(row)).sessions[0].seconds, seconds);
  }
});

test("limit work before inflating or opening another file and stop a cancelled import", async () => {
  const archive = { ...OuraArchive, looksLikeZip: async () => false };
  const oversized = { name: "workout.csv", size: 64 * 1024 * 1024 + 1, arrayBuffer: () => assert.fail() };
  await assert.rejects(Workouts.read([oversized], archive, OuraRecords), { code: "WORKOUT_LIMIT" });
  const signal = AbortSignal.abort();
  await assert.rejects(Workouts.read([oversized], archive, OuraRecords, signal), { name: "AbortError" });
  const rows = header + ("\n" + leap).repeat(40000);
  assert.equal((await load(rows)).copies, 39999);
  await assert.rejects(load(rows + "\n" + march), { code: "WORKOUT_LIMIT" });
});

const viewer = new URL("../streamlit/year/index.html", import.meta.url);
const url = "https://maximemichaud.github.io/oura-dashboard/#workouts";
for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " counts workout dates and filters the CSV without saving names or GPS routes", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, hasTouch: true, viewport: { width: 320, height: 650 } });
    page.setDefaultTimeout(9000);
    const problems = [];
    page.on("pageerror", error => problems.push(error.message));
    page.on("request", req => { if (!/^(file|data|blob):/.test(req.url())) problems.push("network"); });
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async text => { window.copied = text; } },
    }));
    const w = key => page.locator("#workouts-" + key);
    const issue = () => w("error").waitFor({ state: "visible" });
    const load = async file => {
      await w("picker").setInputFiles(file);
      await w("data").waitFor({ state: "visible" });
    };
    const save = async () => {
      const [download] = await Promise.all([page.waitForEvent("download"), w("csv").tap()]);
      assert.equal(download.suggestedFilename(), "oura-workouts.csv");
      return readFile(await download.path(), "utf8");
    };
    const rows = [header, autumn, late, leap, march, march, march.replace("yoga", "@unsafe")].join("\n");
    await page.goto(viewer.href + "?lang=fr&private=abc#workouts");
    await w("dialog").waitFor({ state: "visible" });
    await w("picker").setInputFiles(ouraZip({ "sleepmodel.csv": "private" }));
    await issue();
    assert.match(await w("error").innerText(), /workout\.csv/);
    await load(ouraZip({ "workout.csv": rows, "workout_route.csv": "PrivateTrack", "sleepmodel.csv": "other" }));
    assert.match(await w("summary").innerText(), /4 séances · 3 jours\s+Total · 4:30:06/);
    assert.doesNotMatch(await w("dialog").innerText(), /private|unsafe|other/i);
    assert.match(await w("warnings").innerText(), /écartées.*1.*ignorées.*1/);
    assert.equal(await w("bars").locator("button").count(), 3);
    assert.match(await w("bars").locator("button").first().innerText(), /Yoga\s*2/);
    assert.equal(await w("dialog").evaluate(el => el.clientWidth >= el.scrollWidth), true);
    await w("bars").locator("button").first().press("Enter");
    assert.match(await w("summary").innerText(), /2 séances · 2 jours/);
    assert.equal(await w("type").inputValue(), "yoga");
    assert.equal(await page.evaluate(() => document.activeElement.id), "workouts-summary");
    await w("period").selectOption("2024-02");
    assert.equal(await w("to").inputValue(), "2024-02-29");
    assert.match(await w("summary").innerText(), /1 séance · 1 jour/);
    assert.equal(await save(), "day,activity,duration_seconds\r\n2024-02-29,yoga,5400\r\n");
    await w("period").selectOption("2026");
    await w("type").selectOption("");
    assert.match(await w("summary").innerText(), /3 séances · 2 jours/);
    await w("type").selectOption("cycling");
    assert.match(await w("list").innerText(), /Vélo/);
    await w("from").fill("2026-11-02");
    assert.ok(await w("csv").isDisabled());
    assert.match(await w("summary").innerText(), /Aucune séance/);
    await w("to").fill("2200-01-01");
    assert.ok(await w("csv").isDisabled());
    assert.equal(await w("bars").textContent(), "");
    await w("to").fill("");
    assert.ok(await w("csv").isDisabled());
    assert.ok(await w("type").isDisabled());
    await w("to").fill("2026-11-01");
    assert.match(await w("summary").innerText(), /ordre/);
    await w("from").fill("2026-11-01");
    assert.equal(await save(), "day,activity,duration_seconds\r\n2026-11-01,cycling,3600\r\n");
    await w("copy").tap();
    assert.equal(await page.evaluate(() => window.copied), url);
    await w("clear").tap();
    assert.equal(await w("from").inputValue(), "");
    assert.equal(await w("list").innerText(), "");
    assert.equal(await w("bars").textContent(), "");
    assert.equal(await w("type").locator("option").count(), 0);
    await w("picker").setInputFiles(ouraZip({ "workout.csv": rows, "workout_2023-01-01_2026-10-01.csv": rows }));
    await issue();
    assert.match(await w("error").innerText(), /Plusieurs fichiers/);
    await page.keyboard.press("Escape");
    await w("dialog").waitFor({ state: "hidden" });
    await page.goto(viewer.href + "?lang=en");
    const many = Array.from({ length: 25 }, (_, i) =>
      march.replaceAll("2026-03-08", "2026-03-" + String(i + 1).padStart(2, "0")).replace(";A;", ";" + i + ";"));
    await page.setInputFiles("#picker", { name: "workout.csv", mimeType: "text/csv",
      buffer: Buffer.from([header, ...many, march.replace("yoga", "running")].join("\n")) });
    await w("data").waitFor({ state: "visible" });
    assert.match(await w("summary").innerText(), /26 workouts · 25 days\s+Workouts overlap/);
    await w("review").locator("summary").tap();
    assert.match(await w("review").innerText(), /2 overlapping workouts/);
    const matches = await w("overlaps").locator("li").allInnerTexts();
    assert.equal(matches.length, 2);
    assert.match(matches[0], /CSV.*9\b.*Yoga.*2026-03-08 06:45:00.*07:15:05/s);
    assert.match(matches[1], /CSV.*10\b.*Running/s);
    assert.ok(await w("dialog").evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.equal(await w("list").locator("li").count(), 24);
    assert.equal((await save()).trimEnd().split("\r\n").length, 27);
    await w("more").tap();
    assert.equal(await w("list").locator("li").count(), 26);
    assert.ok(await w("more").isHidden());
    assert.equal(await w("list").locator("li:focus").count(), 1);
    await w("type").selectOption("running");
    assert.ok(await w("review").isHidden());
    assert.equal(await w("overlaps").textContent(), "");
    assert.match(await w("summary").innerText(), /Total · 0:30:05/);
    await w("type").selectOption("");
    assert.equal(await w("review").evaluate(el => el.open), false);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.getElementById("workouts-list").childElementCount);
    assert.equal(await w("overlaps").textContent(), "");
    assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
    assert.deepEqual(problems, []);
  });
}
