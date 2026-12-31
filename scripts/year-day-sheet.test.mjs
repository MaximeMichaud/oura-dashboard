import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { OuraArchive } from "../web/year/archive.mjs";
import playwright from "playwright";
import { ouraZip } from "./year-fixtures.mjs";
import { OuraRecords } from "../web/year/records.mjs";
import { CrownCounts } from "../web/year/crowns.mjs";
import { DaySheet } from "../web/year/day-sheet.mjs";

const sample = {
  "dailysleep.csv": "\uFEFFday;score;note\n2026-12-31;82;personal\n2027-01-02;0;private",
  "dailyreadiness.csv": "score\tday\r\n77\t2026-12-31\r\n75\t2027-01-06",
  "dailyactivity.csv": [
    "day,steps,score,non_wear_time",
    "2026-12-31,8000,73,0",
    "2027-01-01,5000,70,0",
    "2027-01-02,0,0,86400",
    "2027-01-03,0,66,1000",
    "2027-01-04,0,65,",
    "2027-01-06,15,71,0",
    "2027-01-06,16,71,0",
    "2027-01-06,15,71,0",
  ].join("\n"),
};
const files = (entries) => Object.entries(entries).map(([name, value]) => new File([value], name));
const read = (entries) => DaySheet.read(files(entries), null, OuraRecords);
const expected = [
  "day,sleep_score,readiness_score,activity_score,steps",
  "2026-12-31,82,77,73,8000",
  "2027-01-01,,,70,5000",
  "2027-01-02,,,,",
  "2027-01-03,,,66,0",
  "2027-01-04,,,65,",
  "2027-01-05,,,,",
  "2027-01-06,,75,71,",
];

test("the daily export accepts dates in supported names but never uses them as the row dates", async () => {
  const selected = files({
    "dailyactivity_2026-01-01_2027-12-31.CSV": "day;score;steps\n2026-12-31;88;11212",
    "dailyreadiness_2026-01-01_2027-12-31.csv": "day;score\n2027-01-01;75",
  });
  const data = await DaySheet.read(selected, OuraArchive, OuraRecords);
  assert.deepEqual(data.bounds, ["2026-12-31", "2027-01-01"]);
  assert.equal(data.series.steps.values.get("2026-12-31"), 11212);
  assert.equal(data.series.readiness.values.get("2027-01-01"), 75);
  const duplicate = files({ "dailyactivity.csv": "day;score;steps\n2026-12-31;88;11212" });
  await assert.rejects(DaySheet.read([...duplicate, ...selected], OuraArchive, OuraRecords), {
    code: "AMBIGUOUS", duplicate: "dailyactivity.csv",
  });
});

test("use each Oura day even without a main sleep, and keep conflicts local to a column", async () => {
  const result = await read(sample);
  assert.deepEqual(result.bounds, ["2026-12-31", "2027-01-06"]);
  const plan = DaySheet.select(result, ...result.bounds);
  assert.equal(plan.withData, 5);
  assert.deepEqual(plan.counts, [1, 2, 5, 3]);
  assert.equal(DaySheet.csv(plan, ","), expected.join("\n") + "\n");
  assert.equal(DaySheet.csv(plan, ";"), expected.join("\n").replaceAll(",", ";") + "\n");
  assert.equal(result.series.steps.conflicts, 1);
  assert.equal(result.series.steps.skipped, 1);
  assert.equal(result.series.activityScore.conflicts, 0);
  // The sleep report still compares the previous day's steps to that night's sleep.
  const overnight = await OuraRecords.daily(files(sample)[2], "steps");
  assert.equal(overnight.values.get("2027-01-01"), 8000);
});

test("steps stay blank when the same day is marked as fully unworn in another row", async () => {
  const off = "2026-12-31;700;75;86400";
  const on = "2026-12-31;800;75;0";
  const header = "day;steps;score;non_wear_time";
  for (const rows of [[off, on], [on, off], [on, off, on], [off, off, on]]) {
    const csv = [header, ...rows, "2027-01-01;0;80;60"].join("\n");
    const data = await read({ "dailyactivity.csv": csv });
    assert.equal(data.series.steps.offDays, 1);
    assert.equal(data.series.steps.conflicts, 1);
    assert.deepEqual([...data.series.steps.values], [["2027-01-01", 0]]);
    assert.equal(data.series.activityScore.values.get("2026-12-31"), 75);
    const overnight = await OuraRecords.daily(new Blob([csv]), "steps");
    assert.equal(overnight.conflicts, 1);
    assert.deepEqual([...overnight.values], [["2027-01-02", 0]]);
  }
});

test("fractional seconds above a full day also keep steps blank on the activity date", async () => {
  for (const value of ["86400.01", "90000.5", "86400,5", "86400.000"]) {
    const data = await read({ "dailyactivity.csv": "day;steps;non_wear_time\n2027-01-01;4444;" + value });
    assert.equal(data.series.steps.offDays, 1);
    assert.equal(data.series.steps.values.size, 0);
  }
});

test("an empty or unusable step count cannot hide a full day without the ring", async () => {
  const on = "2026-12-31;700;75;0";
  for (const empty of ["", "null", "None", "unreadable"]) {
    const off = "2026-12-31;" + empty + ";75;86400";
    for (const rows of [[off], [off, on], [on, off]]) {
      const csv = [
        "day;steps;score;non_wear_time", ...rows,
        "2027-01-01;;50;90000", "2027-01-02;;65;86399", "2027-01-02;0;65;60",
      ].join("\n");
      const { series } = await read({ "dailyactivity.csv": csv });
      assert.equal(series.steps.offDays, 2);
      assert.equal(series.steps.skipped, Number(empty === "unreadable"));
      assert.equal(series.steps.conflicts, rows.length - 1);
      assert.deepEqual([...series.steps.values], [["2027-01-02", 0]]);
      assert.equal(series.activityScore.values.get("2027-01-01"), 50);
      const overnight = await OuraRecords.daily(new Blob([csv]), "steps");
      assert.equal(overnight.conflicts, rows.length - 1);
      assert.deepEqual([...overnight.values], [["2027-01-03", 0]]);
    }
  }
});

test("date filters are inclusive and reject impossible dates", async () => {
  const data = await read(sample);
  const select = (a, b = a) => DaySheet.select(data, a, b);
  assert.equal(DaySheet.csv(select("2027-01-03"), ","), expected[0] + "\n" + expected[4] + "\n");
  assert.equal(select("2027-01-05").withData, 0);
  for (const pair of [["2026-12-30"], ["2027-01-07"], ["2027-01-02", "2027-01-01"], [""]])
    assert.equal(select(...pair), null);
  const dates = await read({ "DAILYSLEEP.CSV": "day,score\n2028-01-01,1\n2028-03-01,100" });
  assert.equal(DaySheet.select(dates, "2028-02-30", "2028-03-01"), null);
  assert.equal(DaySheet.select(dates, ...dates.bounds).rows[59].day, "2028-02-29");
});

test("a partial file can supply steps or activity scores without inventing the other", async () => {
  for (const [title, key] of [["steps", "steps"], ["score", "activityScore"]]) {
    const data = await read({ "dailyactivity.csv": "day;" + title + "\n2026-12-31;42" });
    assert.deepEqual(Object.keys(data.series), [key]);
    assert.equal(data.series[key].values.get("2026-12-31"), 42);
  }
});

test("omit invalid values and shifted rows without guessing their original position", async () => {
  const data = await read({ "dailyactivity.csv": [
    "day,steps,score,non_wear_time", "2026-12-31,81,83", "2027-02-29,9,4,0",
    "2027-01-01,12,345,90,0", "2027-01-02,=1+1,101,3", "2027-01-03,50,80,0",
  ].join("\n") });
  assert.deepEqual([...data.series.steps.values], [["2027-01-03", 50]]);
  assert.deepEqual([...data.series.activityScore.values], [["2027-01-03", 80]]);
  assert.equal(data.series.steps.skipped, 4);
});

test("different people or different export types must never be joined by folder order", async () => {
  const a = files(sample);
  await assert.rejects(DaySheet.read([...a, a[0]], null, OuraRecords), {
    code: "AMBIGUOUS", duplicate: a[0].name,
  });
  for (const selected of [[], [...a, new File([], "sleepmodel.csv")],
    [new File([], "journal.csv")], [a[2], new File([], "oura.zip")]]) {
    await assert.rejects(DaySheet.read(selected, null, OuraRecords), { code: "SELECTION" });
  }
  for (const header of ["start_day,score", "day,score,score", "day,score_steps"]) {
    await assert.rejects(read({ "dailysleep.csv": header + "\n2026-12-31,82" }), { code: "sleepScore" });
  }
});

const sleepModel = [
  "id;day;type;total_sleep_duration;deep_sleep_duration;light_sleep_duration;rem_sleep_duration;average_hrv;lowest_heart_rate;bedtime_start;bedtime_end;note",
  "early;2026-12-30;long_sleep;25000;0;18000;7000;45;52;2026-12-29T23:15:00-05:00;2026-12-30T06:35:00-05:00;private",
  "rejected;2026-12-31;nap;2000;0;2000;0;82;44;;;private",
  "short;2027-01-01;long_sleep;2000;0;2000;0;95;45;;;private",
  "winner;2027-01-01;long_sleep;25230;0;19230;6000;47.5;51;2027-01-01T00:00:00+05:45;2027-01-01T07:25:00+05:45;secret",
  "late;2027-01-07;long_sleep;27000;;;;0;0;;;private",
].join("\n");
const together = { ...sample, "sleepmodel.csv": sleepModel };
const withNights = (inputs, signal) => DaySheet.read(inputs, OuraArchive, OuraRecords, signal, { includeNights: true });
const asZip = (inputs) => [new File([ouraZip(inputs).buffer], "unrelated-name.zip")];

test("only add sleep on request, without shifting steps or requiring a night on each day", async () => {
  const original = await DaySheet.read(asZip(together), OuraArchive, {
    ...OuraRecords, read: () => assert.fail("the sleep file must stay closed by default"),
  });
  assert.deepEqual(original.bounds, ["2026-12-31", "2027-01-06"]);
  assert.equal(DaySheet.csv(DaySheet.select(original, ...original.bounds), ","), expected.join("\n") + "\n");
  for (const input of [asZip(together), files(together), files({ ...sample, "sleep_2026-12-30_2027-01-07.csv": sleepModel })]) {
    const data = await withNights(input);
    assert.deepEqual(data.bounds, ["2026-12-30", "2027-01-07"]);
    const plan = DaySheet.select(data, ...data.bounds);
    assert.equal(plan.rows.length, 9);
    assert.equal(plan.withData, 7);
    assert.equal(plan.rows[1].steps, 8000);
    assert.equal(plan.rows[1].sleep, undefined);
    assert.equal(plan.rows[2].steps, 5000);
    assert.equal(plan.rows[4].steps, 0);
    assert.deepEqual(plan.rows[6], { day: "2027-01-05" });
    const text = DaySheet.csv(plan, ",");
    assert.equal(text.split("\n")[0], "day,sleep_score,readiness_score,activity_score,steps,sleep_seconds,deep_seconds,light_seconds,rem_seconds,hrv_ms,lowest_hr_bpm,bedtime_hh_mm,wake_time_hh_mm");
    assert.equal(text.split("\n")[3], "2027-01-01,,,70,5000,25230,0,19230,6000,47.5,51,00:00,07:25");
    assert.equal(text.split("\n")[9], "2027-01-07,,,,,27000,,,,,,,");
    assert.doesNotMatch(text, /private|secret|winner|previous_day_steps|viewer_source|sleep_minutes/);
    await assert.rejects(OuraRecords.read(new Blob([text])));
    const smaller = DaySheet.select(data, "2026-12-31", "2027-01-02", ["sleep", "hrv", "steps"]);
    assert.equal(smaller.withData, 2);
    assert.deepEqual(smaller.counts, [2, 1, 1]);
    assert.equal(DaySheet.csv(smaller, ";"),
      "day;steps;sleep_seconds;hrv_ms\n2026-12-31;8000;;\n2027-01-01;5000;25230;47,5\n2027-01-02;;;\n");
    assert.equal(DaySheet.select(data, ...data.bounds, []).withData, 0);
    assert.equal(DaySheet.select(data, "2026-12-31", "2026-12-31", ["hrv"]).withData, 0);
  }
});

test("a requested sleep file cannot silently disappear or be replaced by a different format", async () => {
  await assert.rejects(withNights(asZip(sample)), { code: "MISSING_SLEEP" });
  await assert.rejects(withNights(asZip({ ...sample, "sleep.csv": "day,sleep_minutes,deep_minutes,hrv_ms\n2026-12-31,425,70,50" })), { code: "NIGHTS" });
  await assert.rejects(withNights(asZip({ ...together, "sleep.csv": sleepModel })), { code: "AMBIGUOUS" });
  await assert.rejects(withNights(asZip({ ...sample, "sleepmodel.csv": sleepModel.replace("short;", "winner;") })), { code: "NIGHT_CONFLICT" });
  await assert.rejects(withNights(asZip({ ...sample, "sleepmodel.csv": "day,type,total_sleep_duration\n2026-12-31,long_sleep,0" })), { code: "NO_MAIN_SLEEP" });
  const controller = new AbortController();
  controller.abort();
  assert.equal(await withNights(files(together), controller.signal), null);
  const only = await withNights(files({ "sleepmodel.csv": sleepModel }));
  assert.equal(DaySheet.select(only, ...only.bounds).withData, 3);
});

const viewer = new URL("../streamlit/year/index.html", import.meta.url).href;
const upload = (name, contents) => ({ name, mimeType: "text/csv", buffer: Buffer.from(contents) });

function workbookValues(sheet) {
  return JSON.parse(execFileSync("python3", ["-c", `
from io import BytesIO
from xml.etree import ElementTree as ET
from zipfile import ZipFile
import json, sys
with ZipFile(BytesIO(sys.stdin.buffer.read())) as book:
    assert book.testzip() is None
    assert all(b'private' not in book.read(f) and b'personal' not in book.read(f) for f in book.namelist())
    root = ET.fromstring(book.read("xl/worksheets/sheet1.xml"))
print(json.dumps([{c.get("r")[0]: "".join(c.itertext()) for c in row} for row in root.findall(".//{*}row")]))
`], { input: sheet }));
}

async function download(page, name) {
  const result = page.waitForEvent("download");
  await page.click("#days-save");
  const file = await result;
  assert.equal(file.suggestedFilename(), "oura-daily-" + name);
  return readFile(await file.path());
}

const wellnessNights = [
  "day;type;total_sleep_duration;average_hrv;lowest_heart_rate;average_heart_rate;id;comment",
  "2027-01-03;long_sleep;25011;;53;61.1250;e;private",
  "2026-12-31;long_sleep;25007;47.5;51;56.5;a;private",
  "2027-01-01;long_sleep;25913;50;52.5;;d;private",
  "2026-12-31;late_nap;3011;88;40;48;b;private",
  "2027-01-03;sleep;3000;89;40;46;f;private",
  "2026-12-31;long_sleep;4011;86;44;55;c;private",
].join("\n");

test("daily context flags multiple main sleeps, naps and late ends without keeping the sessions", async () => {
  const file = [
    "id;day;type;total_sleep_duration;bedtime_start;bedtime_end;comment",
    "one;2026-12-31;long_sleep;14400;2026-12-30T15:00:00-05:00;2026-12-30T19:15:00-05:00;private",
    "two;2026-12-31;long_sleep;12600;;;private",
    "same;2027-01-01;long_sleep;15555;;;private",
    "same;2027-01-01;long_sleep;15555;;;private",
    "empty;2027-01-01;late_nap;0;;;private",
    "unread;2027-01-01;sleep;;;;private",
    "deleted;2027-01-01;deleted;345;;;private",
    "nap;2026-12-31;sleep;1035;;;private",
    "nap;2026-12-31;sleep;1035;;;private",
  ].join("\n");
  const raw = await OuraRecords.read(new Blob([file]));
  assert.equal(raw.extraSleeps, undefined);
  assert.equal(raw.otherEndDates, undefined);
  const table = await withNights(asZip({ "sleepmodel.csv": file }));
  assert.deepEqual(table.nights.extraSleeps, { main: new Set(["2026-12-31"]), nap: new Set(["2026-12-31"]) });
  assert.deepEqual(table.nights.otherEndDates, new Map([["2026-12-31", "2026-12-30"]]));
  assert.equal(table.nights.mainSleeps, undefined);
  assert.deepEqual(DaySheet.wellness(DaySheet.select(table, ...table.bounds), "sleep").lines,
    ["date,sleepSecs", "2026-12-31,14400", "2027-01-01,15555"]);
});

test("Wellness CSV keeps exactly one checked field on its Oura date and omits gaps", async () => {
  const data = await DaySheet.read(files({ "sleepmodel.csv": wellnessNights }), null, OuraRecords, undefined, { includeNights: true });
  const all = DaySheet.select(data, ...data.bounds);
  const plan = (key) => DaySheet.wellness(all, key);
  assert.deepEqual(data.nights.extraSleeps.main, new Set(["2026-12-31"]));
  assert.deepEqual(data.nights.extraSleeps.nap, new Set(["2026-12-31", "2027-01-03"]));
  assert.deepEqual(plan("sleep").lines, ["date,sleepSecs", "2026-12-31,25007", "2027-01-01,25913", "2027-01-03,25011"]);
  assert.deepEqual(plan("hrv").lines, ["date,hrv", "2026-12-31,47.5", "2027-01-01,50"]);
  assert.deepEqual(plan("low").lines, ["date,restingHR", "2026-12-31,51", "2027-01-03,53"]);
  assert.equal(plan("low").fractional, 1);
  assert.deepEqual(plan("avgHr").lines, ["date,avgSleepingHR", "2026-12-31,56.5", "2027-01-03,61.125"]);
  for (const key of ["", "bed", "deep", "sleepScore", "toString"]) assert.equal(plan(key), null);
  assert.equal(DaySheet.wellness(DaySheet.select(data, ...data.bounds, ["hrv"]), "low"), null);
  assert.equal(DaySheet.wellness(DaySheet.select(data, "2027-01-01", "2027-01-02"), "low").count, 0);
});

const cardFiles = {
  "sleepmodel.csv": [
    "day;type;id;total_sleep_duration;note",
    "2025-12-31;long_sleep;a;27111;private",
    "2026-01-01;long_sleep;b;27047;private",
    "2026-01-01;long_sleep;c;9012;private",
    "2026-01-01;sleep;d;1300;private",
    "2026-01-03;long_sleep;e;29014;private",
  ].join("\n"),
  "dailyactivity.csv": [
    "day;steps;active_calories;non_wear_time;score",
    "2026-01-01;5602;303;0;85", "2026-01-01;5602;303;0;85",
    "2026-01-02;5400;290;86400;91", "2026-01-03;0;0;7200;75", "2026-01-04;6122;330;0;98",
    "2026-01-04;6102;330;0;98", "2026-01-05;7000;353;0;94",
  ].join("\n"),
  "dailysleep.csv": "day;score\n2026-01-01;85\n2026-01-02;91\n2026-01-03;85\n2026-01-05;94",
  "dailyreadiness.csv": "day;score\n2026-01-01;85\n2026-01-02;80\n2026-01-03;91\n2026-01-04;99\n2026-01-05;0",
};

test("totals use only selected days and columns, with a separate count for each reading", async () => {
  const data = await DaySheet.read(asZip(cardFiles), OuraArchive, OuraRecords, null,
    { includeNights: true, includeBurn: true });
  const plan = (...keys) => DaySheet.select(data, "2026-01-01", "2026-01-05", keys.length ? keys : data.keys);
  const items = DaySheet.totals(plan(), CrownCounts);
  assert.deepEqual(items, [
    { key: "sleep", count: 2, total: 56061, last: "2026-01-03" },
    { key: "steps", count: 3, total: 12602, last: "2026-01-05" },
    { key: "burn", count: 4, total: 986, last: "2026-01-05" },
    { key: "triple", count: 3, total: 1, last: "2026-01-03" },
  ]);
  assert.deepEqual(DaySheet.totals(plan("steps", "readiness", "sleepScore"), CrownCounts), [items[1]]);
  assert.deepEqual(DaySheet.totals(DaySheet.select(data, "2026-01-03", "2026-01-03"), CrownCounts), [
    { key: "sleep", count: 1, total: 29014, last: "2026-01-03" },
    { key: "steps", count: 1, total: 0, last: "2026-01-03" },
    { key: "burn", count: 1, total: 0, last: "2026-01-03" },
    { key: "triple", count: 1, total: 0, last: "2026-01-03" },
  ]);
  assert.deepEqual(DaySheet.totals(DaySheet.select(data, "2026-01-04", "2026-01-05"), CrownCounts),
    [{ key: "steps", count: 1, total: 7000, last: "2026-01-05" },
      { key: "burn", count: 2, total: 683, last: "2026-01-05" }]);
  const large = { rows: [{ steps: Number.MAX_SAFE_INTEGER }, { steps: 1 }], keys: ["steps"] };
  assert.deepEqual(DaySheet.totals(large, CrownCounts), []);
  assert.deepEqual(DaySheet.totals(null, CrownCounts), []);
});

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " opens a separate card for the report year without defaulting to another year", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 640 } });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const zip = ouraZip({
      ...cardFiles,
      "sleepmodel.csv": cardFiles["sleepmodel.csv"] + "\n2027-01-01;long_sleep;f;25000;private",
    });
    await page.goto(viewer + "?lang=en#sleep-totals");
    await page.check("#reuse-zip");
    await page.setInputFiles("#picker", zip);
    await page.selectOption("#totals-year", "2026");
    const open = page.locator("#totals-combined");
    await open.press("Enter");
    assert.equal(await page.isChecked("#days-sleep"), true);
    assert.equal(await page.isChecked("#days-burn"), false);
    assert.match(await page.innerText("#days-start"), /2026/);
    assert.equal(await page.isVisible("#days-data"), false);
    await page.click("#days-reuse");
    await page.waitForSelector("#days-data");
    assert.equal(await page.inputValue("#days-month"), "2026");
    await page.click("#days-poster");
    const summary = await page.innerText("#poster-warning");
    assert.match(summary, /15\s*h 34\s*min 21\s*s/);
    assert.match(summary, /12,602/);
    assert.match(summary, /Triple crowns/);
    assert.doesNotMatch(summary, /private|2025|2027|Active calories/);
    await page.keyboard.press("Escape");
    await page.locator("#poster-dialog").waitFor({ state: "hidden" });
    await page.keyboard.press("Escape");
    await page.locator("#days-dialog").waitFor({ state: "hidden" });
    assert.equal(await page.inputValue("#totals-year"), "2026");

    // The report and the file selected here may cover different years.
    await page.selectOption("#totals-year", "2027");
    await open.click();
    await page.setInputFiles("#days-picker", ouraZip(cardFiles));
    await page.waitForSelector("#days-data");
    assert.match(await page.innerText("#days-count"), /2027/);
    assert.equal(await page.inputValue("#days-first"), "");
    assert.equal(await page.inputValue("#days-last"), "");
    assert.equal(await page.isDisabled("#days-save"), true);
    assert.equal(await page.isVisible("#days-poster"), false);
    await page.selectOption("#days-month", "2026");
    assert.equal(await page.isVisible("#days-poster"), true);
    await page.keyboard.press("Escape");
    await page.locator("#days-dialog").waitFor({ state: "hidden" });
    assert.equal(await page.inputValue("#totals-year"), "2027");

    await page.click("#tools");
    await page.click('#tools-list [data-tool="days"]');
    assert.equal(await page.isChecked("#days-sleep"), false);
    assert.doesNotMatch(await page.innerText("#days-start"), /2027/);
    await page.click("#days-reuse");
    await page.waitForSelector("#days-data");
    assert.equal(await page.inputValue("#days-first"), "2026-01-01");
    assert.equal(await page.isVisible("#days-sleep-sum"), false);
    assert.deepEqual(errors, []);
  });

  test(engine + " shows where each series stops without putting individual dates on the card", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 650 } });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
    const info = page.locator("#days-more-totals");
    const open = async (files, lang) => {
      const url = viewer + "?lang=" + lang + "#daily-csv";
      if (page.url() === url) await page.click("#days-clear");
      else await page.goto(url);
      await page.check("#days-sleep");
      await page.check("#days-burn");
      await page.setInputFiles("#days-picker", ouraZip(files));
      await page.selectOption("#days-month", "2026");
      assert.ok(await info.isVisible());
    };
    const card = async () => {
      await page.click("#days-poster");
      assert.doesNotMatch(await page.innerText("#poster-warning"), /Jan 3|last reading/i);
      const image = await page.locator("#print").evaluate(canvas => canvas.toDataURL());
      await page.keyboard.press("Escape");
      return image;
    };
    await open(cardFiles, "en");
    assert.match(await info.innerText(), /Main sleep · Last reading Jan 3, 2026/);
    assert.match(await info.innerText(), /All 3 scores · Last reading Jan 3, 2026/);
    assert.doesNotMatch(await info.innerText(), /(?:Steps|Active calories) · Last reading/);
    const early = await card();
    await page.fill("#days-last", "2026-01-04");
    assert.match(await info.innerText(), /Steps · Last reading Jan 3, 2026/); // A measured zero, then a conflict.
    await page.uncheck('#days-totals [value="readiness"]');
    assert.doesNotMatch(await info.innerText(), /All 3 scores/);
    await page.fill("#days-last", "2026-01-03");
    assert.doesNotMatch(await info.innerText(), /Last reading/);
    await page.fill("#days-last", "");
    assert.equal(await info.textContent(), "");

    // Move one measured night and one non-crown day to the end, preserving all totals and counts.
    await open({
      ...cardFiles,
      "sleepmodel.csv": cardFiles["sleepmodel.csv"].replace("01-03;long", "01-05;long"),
      "dailyreadiness.csv": cardFiles["dailyreadiness.csv"].replace("01-03;91", "01-03;0").replace("01-05;0", "01-05;73"),
    }, "en");
    assert.doesNotMatch(await info.innerText(), /Last reading/);
    assert.ok(await card() === early, "The PNG must not distinguish the two histories");

    await open({ ...cardFiles,
      "dailyactivity.csv": cardFiles["dailyactivity.csv"].replace("7000;353", "7000;"),
    }, "fr");
    assert.match(await info.innerText(), /Sommeil principal · Dernier relevé 3 janv. 2026/);
    assert.match(await info.innerText(), /3 scores réunis · Dernier relevé 3 janv. 2026/);
    assert.match(await info.innerText(), /Calories actives · Dernier relevé 4 janv. 2026/);
    assert.ok(await page.locator("#days-dialog").evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.getElementById("days-more-totals").textContent);
    assert.ok(await page.locator("#days-dialog").isHidden());
    assert.deepEqual(errors, []);
  });

  test(engine + " combines only checked totals in a private preview with a separate public link", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 650 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async value => { window.copied = value; } },
    }));
    await page.goto(viewer + "?lang=en&sentinel=private#daily-csv");
    const days = id => page.locator("#days-" + id);
    const button = days("poster"), poster = page.locator("#poster-dialog");
    await days("sleep").check();
    await days("burn").check();
    await days("picker").setInputFiles(Object.entries(cardFiles).map(([name, body]) => upload(name, body)));
    await days("data").waitFor();
    await days("month").selectOption("2026");
    const close = async () => {
      await page.keyboard.press("Escape");
      await poster.waitFor({ state: "hidden" });
      await page.waitForFunction(() => !document.getElementById("poster-warning").textContent);
    };
    const warning = page.locator("#poster-warning");
    await button.press("Enter");
    await poster.waitFor();
    const summary = await warning.innerText();
    assert.match(summary, /Jan 1, 2026.*Jan 5, 2026/);
    assert.match(summary, /15\s*h 34\s*min 21\s*s.*2 \/ 5/);
    assert.match(summary, /12,602.*3 \/ 5/);
    assert.match(summary, /986.*4 \/ 5/);
    assert.match(summary, /Triple crowns.*1.*3 \/ 5/);
    assert.doesNotMatch(summary, /private|2025|\.csv/);
    assert.match(await page.innerText("#poster-caution"), /same export/);
    assert.equal(await page.isChecked("#gap-code"), false);
    await page.check("#gap-code");
    await page.click("#poster-copy");
    assert.equal(await page.evaluate(() => window.copied), "https://maximemichaud.github.io/oura-dashboard/#daily-csv");
    const [download] = await Promise.all([page.waitForEvent("download"), page.click("#save-poster")]);
    assert.equal(download.suggestedFilename(), "oura-totals.png");
    const png = await readFile(await download.path());
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1600, 2000]);
    assert.equal(await poster.evaluate(d => d.scrollWidth > d.clientWidth + 1), false);
    await close();
    for (const key of ["burn", "readiness"]) await days("totals").locator('[value="' + key + '"]').uncheck();
    await button.click();
    assert.equal(await page.isChecked("#gap-code"), false);
    assert.doesNotMatch(await warning.innerText(), /Triple crowns|986|calories/);
    await close();
    await days("totals").locator('[value="steps"]').uncheck();
    assert.ok(await button.isHidden());
    await days("every").click();
    await days("last").fill("");
    assert.ok(await button.isHidden());
    await days("all").click();
    await button.click();
    assert.match(await warning.innerText(), /2025/);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
    assert.ok(await poster.isHidden());
    assert.equal(await warning.textContent(), "");
    assert.equal(await page.textContent("#poster-caution"), "");
    assert.ok(await days("dialog").isHidden());
    assert.equal(await page.textContent("#days-more-totals"), "");
    assert.deepEqual(errors, []);
  });

  test(engine + " previews only the selected Intervals.icu field and clears it with the daily sheet", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 568 } });
    const errors = [];
    page.setDefaultTimeout(7500);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (r) => { if (!/^(?:data|file|blob):/.test(r.url())) errors.push(r.url()); });
    await page.goto(viewer + "?lang=fr#daily-csv");
    const details = page.locator("#days-wellness");
    const picker = page.locator("#days-reading");
    const review = page.locator("#days-review");
    const save = page.locator("#days-copy-csv");
    const zip = ouraZip({ ...sample, "sleepmodel.csv": wellnessNights });
    await page.setInputFiles("#days-picker", zip);
    await page.waitForSelector("#days-data");
    assert.ok(await details.isHidden());
    await page.click("#days-clear");
    await page.check("#days-sleep");
    await page.setInputFiles("#days-picker", zip);
    await details.locator("summary").click();
    assert.ok(await save.isDisabled());
    await picker.selectOption("low");
    assert.match(await review.innerText(), /non entières.+1\ndate,restingHR/);
    assert.match(await review.innerText(), /autre sommeil principal.+1/);
    assert.match(await review.innerText(), /sieste.+2/);
    const inspect = page.locator("#days-inspect");
    const lines = page.locator("#days-readings");
    await inspect.press("Enter");
    assert.ok(await lines.evaluate(el => el === document.activeElement && el.scrollWidth <= el.clientWidth));
    assert.equal(await lines.innerText(), [
      "date,restingHR", "2026-12-31,51 · Autre sommeil principal · Sieste", "2027-01-03,53 · Sieste",
    ].join("\n"));
    await picker.selectOption("hrv");
    assert.ok(await lines.isHidden());
    assert.doesNotMatch(await lines.textContent(), /2027-01-03|restingHR/);
    assert.match(await review.innerText(), /sieste.+1/);
    await picker.selectOption("low");
    await page.fill("#days-first", "2027-01-01");
    await page.fill("#days-last", "2027-01-02");
    assert.ok(await save.isDisabled());
    await picker.selectOption("hrv");
    assert.match(await review.innerText(), /1 \/ 2\ndate,hrv\n2027-01-01,50$/);
    await inspect.press("Enter");
    assert.equal(await lines.innerText(), "date,hrv\n2027-01-01,50");
    const next = page.waitForEvent("download");
    await save.click();
    const file = await next;
    assert.equal(file.suggestedFilename(), "oura-wellness-hrv-2027-01-01-2027-01-02.csv");
    assert.equal(await readFile(await file.path(), "utf8"), "date,hrv\n2027-01-01,50\n");
    assert.ok(await page.locator("#days-dialog").evaluate((d) => d.scrollWidth <= d.clientWidth));
    await page.uncheck('#days-totals input[value="hrv"]');
    assert.equal(await picker.inputValue(), "");
    assert.ok(await save.isDisabled());
    await picker.selectOption("sleep");
    await page.fill("#days-first", "2027-01-04");
    assert.ok(await save.isDisabled());
    assert.doesNotMatch(await review.innerText(), /25913/);
    await page.click("#days-all");
    assert.ok(await save.isEnabled());
    await page.click("#days-clear");
    assert.equal(await review.textContent(), "");
    assert.equal(await lines.textContent(), "");
    assert.ok(await inspect.isHidden());
    assert.equal(await picker.inputValue(), "");
    assert.ok(await details.isHidden());
    assert.deepEqual(errors, []);
  });

  test(engine + " limits daily exports to a calendar year and keeps partial months distinct", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 670 } });
    page.setDefaultTimeout(5000);
    await page.goto(viewer + "?lang=en#daily-csv");
    await page.setInputFiles("#days-picker", upload("dailyactivity.csv", [
      "day,steps,score", "2026-12-31,8,80", "2024-02-29,4000,91", "2024-12-31,1000,91", "2023-02-14,9,90",
    ].join("\n")));
    await page.waitForSelector("#days-data");
    const picker = page.locator("#days-month");
    assert.deepEqual(await picker.locator("option").evaluateAll(list => list.map(o => o.value)),
      ["", "2026", "2024", "2023", "2026-12", "2024-12", "2024-02", "2023-02"]);
    await picker.selectOption("2024");
    assert.equal(await page.inputValue("#days-first"), "2024-01-01");
    assert.equal(await page.inputValue("#days-last"), "2024-12-31");
    assert.ok(await page.locator("#days-limited").isHidden());
    assert.match(await page.innerText("#days-step-sum"), /5,000 steps.*2 \/ 366/);
    assert.equal(workbookValues(await download(page, "2024-01-01-2024-12-31.xlsx")).length, 367);
    await picker.selectOption("2026");
    assert.equal(await page.inputValue("#days-first"), "2026-01-01");
    assert.equal(await picker.inputValue(), "2026");
    await picker.selectOption("2023");
    assert.match(await page.innerText("#days-limited"), /Date range limited by files.*Feb 14.*Dec 31/);
    await page.fill("#days-last", "2023-02-18");
    assert.equal(await picker.inputValue(), "");
    await picker.selectOption("2023-02");
    assert.equal(await page.inputValue("#days-last"), "2023-02-28");
    assert.equal(await picker.inputValue(), "2023-02");
    await page.click("#days-all");
    assert.equal(await picker.inputValue(), "");
    assert.equal(await page.inputValue("#days-last"), "2026-12-31");
    await page.click("#days-clear");
    assert.equal(await picker.locator("option").count(), 0);
    await page.setInputFiles("#days-picker", upload("dailyactivity.csv", "day,steps\n2025-12-29,5\n2026-01-01,6"));
    await page.waitForSelector("#days-data");
    for (const id of ["2025", "2025-12", "2026", "2026-01"]) {
      await picker.selectOption(id);
      assert.equal(await picker.inputValue(), id);
      assert.ok(await page.locator("#days-limited").isVisible());
    }
  });

  test(engine + " downloads a daily workbook and two CSV formats from a ZIP with no sleep file", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({
      offline: true, locale: "fr-CA", viewport: { width: 320, height: 568 },
    });
    const errors = [];
    page.setDefaultTimeout(6000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (r) => { if (!/^(?:data|file|blob):/.test(r.url())) errors.push(r.url()); });
    await page.goto(viewer + "?lang=fr#daily-csv");
    assert.equal(await page.textContent("#days-title"), "Scores et pas par jour");
    const chooser = page.waitForEvent("filechooser");
    await page.click("#days-choose");
    await (await chooser).setFiles(ouraZip({ ...sample, "profile.csv": "private" }));
    await page.waitForSelector("#days-data");
    assert.equal(await page.innerText("#days-count"), "Jours avec au moins une mesure choisie · 5 / 7");
    const sum = async () => (await page.textContent("#days-step-sum")).replace(/[\s\u202f]+/g, " ");
    assert.equal(await sum(), "13 000 pas · 3 / 7 jours mesurés · 4 333 par jour mesuré");
    assert.deepEqual(await page.locator("#days-totals strong").allTextContents(), ["1 jour", "2 jours", "5 jours", "3 jours"]);
    assert.match(await page.innerText("#days-issues"), /Pas · dates en conflit · 1/);
    assert.equal(await page.locator("#days-table time").count(), 7);
    assert.equal(await page.evaluate(() => document.querySelector("#days-dialog").scrollWidth <=
      document.querySelector("#days-dialog").clientWidth), true);
    const sheet = await download(page, "2026-12-31-2027-01-06.xlsx");
    const values = workbookValues(sheet);
    assert.equal(values.length, 8);
    assert.deepEqual(values[0], {
      A: "Date", B: "Score de sommeil", C: "Score de préparation", D: "Score d’activité", E: "Pas",
    });
    const start = (Date.UTC(2026, 11, 31) - Date.UTC(1899, 11, 30)) / 86400000;
    for (const [i, row] of values.slice(1).entries()) {
      assert.equal(row.A, String(start + i));
      assert.deepEqual([row.B, row.C, row.D, row.E].map((v) => v ?? ""), expected[i + 1].split(",").slice(1));
    }
    await page.selectOption("#days-format", "semicolon");
    const full = await download(page, "2026-12-31-2027-01-06.csv");
    assert.equal(full.toString(), expected.join("\n").replaceAll(",", ";") + "\n");
    await page.fill("#days-first", "2027-01-05");
    await page.fill("#days-last", "2027-01-04");
    assert.equal(await sum(), "");
    assert.ok(await page.isDisabled("#days-save"));
    await page.fill("#days-last", "2027-01-05");
    assert.ok(await page.isDisabled("#days-save"));
    assert.equal(await sum(), "Aucun relevé de pas · 0 / 1 jour");
    await page.fill("#days-first", "2027-01-04");
    assert.equal(await sum(), "Aucun relevé de pas · 0 / 2 jours");
    await page.fill("#days-first", "2027-01-03");
    assert.equal(await sum(), "0 pas · 1 / 3 jours mesurés · 0 par jour mesuré");
    await page.fill("#days-last", "2027-01-03");
    assert.equal(await sum(), "0 pas · 1 / 1 jour mesuré · 0 par jour mesuré");
    await page.fill("#days-last", "2027-01-05");
    await page.selectOption("#days-format", "csv");
    const subset = await download(page, "2027-01-03-2027-01-05.csv");
    assert.equal(subset.toString(), [expected[0], ...expected.slice(4, 7), ""].join("\n"));

    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#days-table").childElementCount);
    assert.equal(await page.inputValue("#days-first"), "");
    assert.doesNotMatch(await page.textContent("#days-dialog"), /8000|2026|2027|private/);
    assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
    assert.deepEqual(errors, []);
  });

  test(engine + " keeps Add nights on a retry and warns about empty or unusable nightly fields", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, locale: "fr-CA", viewport: { width: 320, height: 568 } });
    page.setDefaultTimeout(7500);
    await page.goto(viewer + "?lang=fr#daily-csv");
    const optIn = page.locator("#days-sleep");
    await optIn.check();
    await page.setInputFiles("#days-picker", {
      name: "heartrate.csv", mimeType: "text/csv", buffer: Buffer.from("day,bpm\n2027-01-01,54"),
    });
    await page.waitForSelector("#days-error");
    assert.ok(await optIn.isChecked());
    const nights = "day;type;total_sleep_duration;average_hrv;deep_sleep_duration\n" +
      "2027-01-01;long_sleep;25200;40,250;0\n2027-01-02;long_sleep;24900;50;1230";
    for (const [source, missing] of [[nights, 1], [nights.replace("average_hrv", "other"), 2]]) {
      await page.setInputFiles("#days-picker", ouraZip({ ...sample, "sleepmodel.csv": source }));
      await page.waitForSelector("#days-data");
      const notes = await page.textContent("#days-issues");
      assert.ok(notes.includes("VFC · " + missing + " / 2"), notes);
      assert.ok(notes.includes("Pouls minimum · 2 / 2"));
      assert.doesNotMatch(notes, /Sommeil profond/);
      assert.equal(await page.locator("#days-totals input:checked").count(), 12);
      await page.click("#days-clear");
      assert.equal(await page.textContent("#days-issues"), "");
      assert.ok(!(await optIn.isChecked()));
      await optIn.check();
    }
    await page.keyboard.press("Escape");
    await page.waitForSelector("#days-dialog", { state: "hidden" });
    await page.goto(viewer + "?lang=en");
    await page.goto(viewer + "?lang=en#daily-csv");
    assert.ok(!(await optIn.isChecked()));
  });

  test(engine + " exports only checked sleep and activity columns on their own dates", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, locale: "en-US", viewport: { width: 320, height: 640 } });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => { if (!/^(?:data|file|blob):/.test(r.url())) errors.push(r.url()); });
    await page.goto(viewer + "?lang=en#daily-csv");
    const optIn = page.locator("#days-sleep");
    assert.equal(await optIn.isChecked(), false);
    await optIn.check();
    await page.setInputFiles("#days-picker", ouraZip(sample));
    await page.waitForSelector("#days-error");
    assert.match(await page.innerText("#days-error"), /No sleepmodel\.csv/);
    assert.equal(await optIn.isChecked(), false);
    await optIn.check();
    const broken = damagedCSV(together, "sleepmodel.csv", "deflate");
    await page.setInputFiles("#days-picker", broken);
    await page.waitForSelector("#days-error");
    assert.match(await page.innerText("#days-error"), /sleepmodel\.csv file is damaged.*unchecked/);
    assert.equal(await optIn.isChecked(), false);
    assert.ok(await page.isHidden("#days-data"));
    await page.setInputFiles("#days-picker", broken);
    await page.waitForSelector("#days-data");
    assert.equal(await page.inputValue("#days-last"), "2027-01-06");
    assert.ok(await page.isHidden("#days-sleep-sum"));
    await page.click("#days-clear");
    await optIn.check();
    await page.setInputFiles("#days-picker", ouraZip(together));
    await page.waitForSelector("#days-data");
    assert.equal(await page.innerText("#days-count"), "Days with any selected reading · 7 / 9");
    assert.equal((await page.innerText("#days-sleep-sum")).replace(/\s/g, " "),
      "21 h 27 min 10 s asleep · 7 h 9 min 3 s per recorded night · 3 / 9 nights recorded");
    assert.match(await page.textContent("#days-issues"), /HRV · 1 \/ 3/);
    assert.equal(await page.locator("#days-totals input:checked").count(), 12);
    assert.match(await page.innerText("#days-table"), /7:00:30/);
    assert.equal(await page.locator("#days-dialog").evaluate((d) => d.scrollWidth <= d.clientWidth), true);
    const sheet = workbookValues(await download(page, "sleep-2026-12-30-2027-01-07.xlsx"));
    assert.equal(sheet.length, 10);
    assert.equal(sheet[2].E, "8000");
    assert.equal(sheet[2].F, undefined);
    assert.equal(sheet[3].E, "5000");
    assert.equal(Math.round(Number(sheet[3].F) * 86400), 25230);
    assert.deepEqual([sheet[3].G, sheet[3].J, sheet[3].K, sheet[3].L], ["0", "47.5", "51", "0"]);
    assert.equal(Math.round(Number(sheet[3].M) * 1440), 445);
    await page.click("#days-none");
    assert.equal(await page.textContent("#days-step-sum"), "");
    assert.equal(await page.textContent("#days-sleep-sum"), "");
    assert.ok(await page.isHidden("#days-step-sum"));
    assert.ok(await page.isDisabled("#days-save"));
    assert.ok(await page.isHidden("#days-sample"));
    const box = (key) => page.locator('#days-totals input[value="' + key + '"]');
    await box("hrv").focus();
    await page.keyboard.press("Space");
    assert.ok(await box("hrv").evaluate((el) => document.activeElement === el));
    await page.fill("#days-first", "2027-01-02");
    assert.ok(await page.isDisabled("#days-save"));
    await page.fill("#days-first", "2026-12-31");
    await page.fill("#days-last", "2027-01-02");
    await box("steps").check();
    assert.equal(await page.innerText("#days-count"), "Days with any selected reading · 2 / 3");
    assert.equal(await page.innerText("#days-step-sum"), "13,000 steps · 2 / 3 days recorded · 6,500 per recorded day");
    assert.doesNotMatch(await page.innerText("#days-table"), /7:00:30|51 bpm/);
    await page.selectOption("#days-format", "semicolon");
    assert.equal((await download(page, "sleep-2026-12-31-2027-01-02.csv")).toString(),
      "day;steps;hrv_ms\n2026-12-31;8000;\n2027-01-01;5000;47,5\n2027-01-02;;\n");
    await page.selectOption("#days-format", "xlsx");
    const selected = workbookValues(await download(page, "sleep-2026-12-31-2027-01-02.xlsx"));
    assert.deepEqual(selected[0], { A: "Date", B: "Steps", C: "HRV (ms)" });
    assert.deepEqual(Object.keys(selected[3]), ["A"]);
    await page.click("#days-every");
    assert.equal(await page.locator("#days-totals input:checked").count(), 12);
    await page.click("#days-clear");
    assert.equal(await optIn.isChecked(), false);
    assert.equal(await page.textContent("#days-totals"), "");
    assert.doesNotMatch(await page.textContent("#days-dialog"), /8000|2026|2027|7:00:30|private/);
    await page.setInputFiles("#days-picker", ouraZip(together));
    await page.waitForSelector("#days-data");
    assert.equal(await page.locator("#days-totals input:checked").count(), 4);
    assert.equal(await page.inputValue("#days-first"), "2026-12-31");
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, []);
  });

  test(engine + " can cancel a daily read and open a different export without mixing them", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true });
    page.setDefaultTimeout(6000);
    await page.goto(viewer + "?lang=en#spreadsheet");
    await page.click("#days-shortcut");
    await page.waitForSelector("#days-choose");
    await page.setInputFiles("#days-picker", ouraZip({ "sleepmodel.csv": "sensitive" }));
    await page.waitForSelector("#days-error");
    assert.match(await page.innerText("#days-error"), /ZIP.*dailysleep\.csv.*dailyreadiness\.csv.*dailyactivity\.csv/);
    assert.doesNotMatch(await page.innerText("#days-error"), /sensitive/);
    const copies = { "dailysleep.csv": "private", "dailysleep_2025-10-01_2026-03-01.csv": "private" };
    for (const input of [Object.entries(copies).map(([name, text]) => upload(name, text)), ouraZip(copies)]) {
      await page.setInputFiles("#days-picker", input);
      await page.waitForSelector("#days-error");
      assert.match(await page.innerText("#days-error"), /[Mm]ore than one .*dailysleep\.csv/);
      assert.doesNotMatch(await page.innerText("#days-error"), /private|2025|2026/);
    }
    await page.setInputFiles("#days-picker", upload("sleepmodel.csv", "private"));
    await page.waitForSelector("#days-error");
    assert.match(await page.innerText("#days-error"), /Leave sleepmodel\.csv out/);
    await page.evaluate(() => {
      const original = File.prototype.arrayBuffer;
      File.prototype.arrayBuffer = async function () {
        File.prototype.arrayBuffer = original;
        await new Promise((resolve) => { window.releaseRead = resolve; });
        return original.call(this);
      };
    });
    await page.setInputFiles("#days-picker", upload("dailyactivity.csv", sample["dailyactivity.csv"]));
    await page.waitForFunction(() => !!window.releaseRead);
    await page.click("#days-dialog .close");
    await page.click("#days-shortcut");
    await page.waitForSelector("#days-choose");
    const files = [
      upload("dailyreadiness.csv", "day,score\n2024-02-20,42\n2024-03-31,80"),
      upload("dailysleep.csv", "day;score\n2024-02-29;88"),
    ];
    await page.setInputFiles("#days-picker", files);
    await page.waitForSelector("#days-data");
    await page.evaluate(() => window.releaseRead());
    await page.click("#days-forward");
    assert.match(await page.innerText("#days-table"), /2024-02-29/);
    await page.click("#days-back");
    const month = page.locator("#days-month");
    assert.deepEqual(await month.locator("option").allTextContents(),
      ["Date range", "2024", "MAR 2024", "FEB 2024"]);
    await month.selectOption("2024-02");
    assert.match(await page.innerText("#days-limited"), /Date range limited by files.*20.*29/);
    assert.equal(await page.inputValue("#days-first"), "2024-02-20");
    assert.equal(await page.inputValue("#days-last"), "2024-02-29");
    assert.equal(await page.innerText("#days-count"), "Days with any selected reading · 2 / 10");
    const february = workbookValues(await download(page, "2024-02-20-2024-02-29.xlsx"));
    assert.equal(february.length, 11);
    assert.equal(february[1].C, "42");
    assert.equal(february[10].B, "88");
    await month.selectOption("2024-03");
    assert.equal(await page.textContent("#days-limited"), "");
    assert.equal(await page.inputValue("#days-first"), "2024-03-01");
    assert.equal(await page.inputValue("#days-last"), "2024-03-31");
    await page.click("#days-week");
    assert.equal(await month.inputValue(), "");
    assert.equal(await page.inputValue("#days-first"), "2024-03-25");
    assert.equal(await page.inputValue("#days-last"), "2024-03-31");
    assert.equal(await page.textContent("#days-step-sum"), "No step readings · 0 / 7 days");
    await page.click("#days-recent");
    assert.equal(await page.inputValue("#days-first"), "2024-03-02");
    await page.click("#days-all");
    assert.equal(await page.innerText("#days-count"), "Days with any selected reading · 3 / 41");
    assert.match(await page.innerText("#days-issues"), /Steps · column or file absent/);
    assert.doesNotMatch(await page.textContent("#days-dialog"), /8000|2026|2027/);
    await page.click("#days-clear");
    assert.equal(await page.textContent("#days-table"), "");
    assert.equal(await page.inputValue("#days-last"), "");
    assert.equal(await month.locator("option").count(), 0);
    assert.equal(await page.textContent("#days-limited"), "");
    await page.keyboard.press("Escape");
    assert.ok(await page.isVisible("#start-sheet"));
  });
}

// Alter one member without changing which file the directory points to.
function damagedCSV(entries, name, type) {
  const payload = ouraZip(entries);
  const data = payload.buffer;
  const path = "App Data/" + name;
  const record = data.lastIndexOf(path) - 46;
  assert.equal(data.readUInt32LE(record), 0x02014b50);
  const local = data.readUInt32LE(record + 42);
  assert.equal(data.readUInt32LE(local), 0x04034b50);
  const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
  if (type === "crc") data[record + 16] ^= 1;
  else if (type === "header") data[local + 30] ^= 1;
  else if (type === "deflate") data[start] |= 6; // Reserved block type
  else assert.fail("Unknown damage");
  return payload;
}

test("only damage confined to the sleep stream offers a retry without nights", async () => {
  const readNights = (payload, archive = OuraArchive) => DaySheet.read(
    [new File([payload.buffer], "export.zip")], archive, OuraRecords, undefined,
    { includeNights: true, allowPartial: true });
  for (const fault of ["crc", "deflate"]) {
    const bad = damagedCSV(together, "sleepmodel.csv", fault);
    await assert.rejects(readNights(bad), { code: "DAMAGED_SLEEP" });
    const daily = await DaySheet.read([new File([bad.buffer], "export.zip")], OuraArchive, OuraRecords);
    assert.deepEqual(daily, await DaySheet.read(asZip(sample), OuraArchive, OuraRecords));
  }
  await assert.rejects(readNights(damagedCSV(together, "sleepmodel.csv", "header")), { code: "ZIP" });
  const lost = { ...OuraArchive, dayFiles: async () => new Map([["sleepmodel.csv", async () => {
    throw Object.assign(new Error("File changed"), { code: "UNREADABLE" });
  }]]) };
  await assert.rejects(readNights(ouraZip(together), lost), { code: "UNREADABLE" });
});

test("a damaged daily stream can be excluded, but a broken ZIP directory or inaccessible file cannot", async () => {
  const readZip = (payload, allowPartial, archive = OuraArchive) => DaySheet.read(
    [new File([payload.buffer], "export.zip")], archive, OuraRecords, undefined, { allowPartial });
  for (const name of Object.keys(sample)) {
    for (const fault of ["crc", "deflate"]) {
      const bad = damagedCSV(sample, name, fault);
      const result = await readZip(bad, true);
      assert.deepEqual(result.excluded, [name]);
      const good = { ...sample };
      delete good[name];
      const expected = await read(good);
      assert.deepEqual(result.series, expected.series);
      assert.deepEqual(result.bounds, expected.bounds);
      await assert.rejects(readZip(bad, false), { code: "DAMAGED_MEMBER" });
      await assert.rejects(readZip(damagedCSV({ [name]: sample[name] }, name, fault), true), { code: "DAMAGED_MEMBER" });
    }
    await assert.rejects(readZip(damagedCSV(sample, name, "header"), true), { code: "ZIP" });
  }
  const lost = {
    ...OuraArchive,
    async dayFiles(file) {
      const members = await OuraArchive.dayFiles(file);
      members.set("dailyactivity.csv", async () => {
        throw Object.assign(new Error("File changed"), { code: "UNREADABLE" });
      });
      return members;
    },
  };
  await assert.rejects(readZip(ouraZip(sample), true, lost), { code: "UNREADABLE" });
});

test("partial results require an explicit choice and another readable daily file", async () => {
  const bad = { ...sample, "dailyactivity.csv": "Private data", "dailyreadiness.csv": "day,score\n2026-12-31,77\n2027-01-02,75" };
  const readZIP = (entries, options = {}) => DaySheet.read(asZip(entries), OuraArchive, OuraRecords, undefined,
    { allowPartial: true, ...options });
  await assert.rejects(readZIP(bad, { allowPartial: false }), { code: "steps" });
  const separate = (entries, allowPartial = true) =>
    DaySheet.read(files(entries), OuraArchive, OuraRecords, undefined, { allowPartial });
  await assert.rejects(separate(bad, false), { code: "steps" });
  await assert.rejects(separate({ "dailyactivity.csv": "broken" }), { code: "steps" });
  await assert.rejects(separate({ ...bad, "dailyactivity_2025-01-01_2026-12-31.csv": "bad" }), { code: "AMBIGUOUS" });
  const partial = await readZIP(bad);
  assert.deepEqual(partial.excluded, ["dailyactivity.csv"]);
  assert.deepEqual(partial.bounds, ["2026-12-31", "2027-01-02"]);
  assert.deepEqual(DaySheet.csv(DaySheet.select(partial, ...partial.bounds), ",").trim().split("\n"), [
    expected[0], "2026-12-31,82,77,,", "2027-01-01,,,,", "2027-01-02,,75,,",
  ]);
  const twoBad = { ...bad, "dailyreadiness.csv": "day,wrong" };
  for (const entries of [bad, twoBad]) {
    const zip = await readZIP(entries);
    const csv = await separate(entries);
    assert.equal(csv.separate, true);
    assert.ok(!zip.separate);
    assert.deepEqual(csv.excluded, zip.excluded);
    assert.deepEqual(DaySheet.select(csv, ...csv.bounds), DaySheet.select(zip, ...zip.bounds));
  }
  const single = await readZIP(twoBad);
  assert.deepEqual(single.excluded, ["dailyreadiness.csv", "dailyactivity.csv"]);
  assert.equal(single.series.sleepScore.values.get("2026-12-31"), 82);
  for (const content of ["bad", "day,score\n2026-12-31,"]) {
    await assert.rejects(readZIP({ ...twoBad, "dailysleep.csv": content }));
  }
  await assert.rejects(readZIP({ ...bad, "dailyactivity_2026-01-01_2026-12-31.csv": sample["dailyactivity.csv"] }),
    { code: "AMBIGUOUS" });
  await assert.rejects(readZIP({ ...bad, "sleepmodel.csv": "Private" }, { includeNights: true }), { code: "NIGHTS" });
  const brokenMember = {
    ...OuraArchive,
    async dayFiles(file) {
      const members = await OuraArchive.dayFiles(file);
      members.set("dailyactivity.csv", async () => { throw new Error("Unreadable ZIP member"); });
      return members;
    },
  };
  await assert.rejects(DaySheet.read(asZip(sample), brokenMember, OuraRecords, undefined, { allowPartial: true }),
    { code: "ZIP" });
});

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " asks before using readable scores and forgets the excluded files on close", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 620 } });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const scores = { "dailysleep.csv": "day,score\n2026-12-31,86", "dailyreadiness.csv": "day,score\n2026-12-31,85" };
    const bad = { ...ouraZip({ ...scores, "dailyactivity.csv": "Private signifier" }), name: "Private.zip" };
    const damaged = fault => damagedCSV({ ...scores, "dailyactivity.csv": "day,score,steps\n2026-12-31,90,6000" },
      "dailyactivity.csv", fault);
    const prompt = async (key, input = bad) => {
      await page.setInputFiles("#" + key + "-picker", input);
      const panel = page.locator("#" + key + "-partial");
      await panel.waitFor();
      assert.match(await panel.innerText(), /dailyactivity\.csv/);
      assert.doesNotMatch(await panel.innerText(), /Private|2026/);
      assert.ok(await page.isHidden("#" + key + "-data"));
      assert.ok(await page.isHidden("#" + key + "-progress"));
      assert.ok(await panel.evaluate(p => p.contains(document.activeElement) && p.scrollWidth <= p.clientWidth));
    };
    await page.goto(viewer + "?lang=fr#daily-csv");
    await page.waitForSelector("#days-choose");
    await prompt("days");
    await page.locator("#days-partial .secondary").press("Enter");
    await page.waitForSelector("#days-choose");
    assert.equal(await page.textContent("#days-partial"), "");
    const separate = Object.entries({ ...scores, "dailyactivity.csv": "Private signifier" })
      .map(([name, content]) => upload(name, content));
    await prompt("days", separate);
    await page.click("#days-partial .primary");
    await page.waitForSelector("#days-excluded");
    assert.match(await page.innerText("#days-excluded"), /dailyactivity\.csv/);
    assert.match(await page.innerText("#days-excluded"), /même export/);
    await page.click("#days-crowns");
    await page.waitForSelector("#crowns-summary");
    assert.match(await page.innerText("#crowns-warnings"), /même export/);
    await page.click("#crowns-return");
    await page.click("#days-clear");
    await prompt("days", damaged("crc"));
    await page.locator("#days-partial .primary").press("Enter");
    await page.waitForSelector("#days-excluded");
    assert.match(await page.innerText("#days-excluded"), /dailyactivity\.csv/);
    assert.equal(await page.evaluate(() => document.activeElement.id), "days-excluded");
    await page.click("#days-crowns");
    await page.waitForSelector("#crowns-summary");
    assert.match(await page.innerText("#crowns-warnings"), /dailyactivity\.csv/);
    assert.match(await page.innerText("#crowns-summary"), /2 couronnes.*Total partiel/s);
    assert.doesNotMatch(await page.innerText("#crowns-warnings"), /même export/);
    await page.click("#crowns-return");
    await page.click("#days-clear");
    await page.setInputFiles("#days-picker", ouraZip(scores));
    await page.waitForSelector("#days-data");
    assert.ok(await page.isHidden("#days-excluded"));
    await page.goto(viewer + "?lang=en#crowns");
    await page.waitForSelector("#crowns-choose");
    await prompt("crowns");
    await page.keyboard.press("Escape");
    await page.waitForSelector("#crowns-dialog", { state: "hidden" });
    await page.waitForFunction(() => document.getElementById("crowns-partial").textContent === "");
    await page.click("#crowns-start-link");
    await prompt("crowns", separate);
    await page.click("#crowns-partial .primary");
    await page.waitForSelector("#crowns-summary");
    assert.match(await page.innerText("#crowns-warnings"), /same export/);
    assert.match(await page.innerText("#crowns-summary"), /2 crowns.*Incomplete total/s);
    await page.click("#crowns-clear");
    await prompt("crowns", damaged("deflate"));
    await page.click("#crowns-partial .primary");
    await page.waitForSelector("#crowns-summary");
    assert.match(await page.innerText("#crowns-warnings"), /dailyactivity\.csv/);
    assert.match(await page.innerText("#crowns-summary"), /2 crowns.*Incomplete total/s);
    await page.click("#crowns-clear");
    await page.setInputFiles("#crowns-picker", ouraZip({ ...scores, "dailyactivity.csv": "day,score\n2026-12-31,95" }));
    await page.waitForSelector("#crowns-summary");
    assert.ok(await page.isHidden("#crowns-warnings"));
    assert.match(await page.innerText("#crowns-summary"), /3 crowns/);

    // Reuse the same archive as a sleep report. No second file choice is needed.
    await page.goto(viewer + "?lang=fr");
    await page.check("#reuse-zip");
    await page.setInputFiles("#picker", damagedCSV({
      ...scores,
      "sleepmodel.csv": "day,type,total_sleep_duration\n2026-12-31,long_sleep,23400",
      "dailyactivity.csv": "day,score,steps\n2026-12-31,97,45678",
    }, "dailyactivity.csv", "crc"));
    await page.waitForSelector("#results");
    for (const key of ["crowns", "days"]) {
      await page.click("#tools");
      await page.click('#tools-list [data-tool="' + key + '"]');
      await page.click("#" + key + "-reuse");
      await page.waitForSelector("#" + key + "-partial");
      assert.ok(await page.isHidden("#" + key + "-data"));
      await page.click("#" + key + "-partial .primary");
      await page.waitForSelector("#" + key + "-data");
      assert.doesNotMatch(await page.innerText("#" + key + "-data"), /45.?678/);
      if (key === "crowns") assert.match(await page.innerText("#crowns-summary"), /2 couronnes.*Total partiel/s);
      else assert.match(await page.innerText("#days-excluded"), /dailyactivity\.csv/);
      await page.keyboard.press("Escape");
      assert.ok(await page.isVisible("#results"));
    }
    assert.deepEqual(errors, []);
  });
}

test("the daily sheet includes nightly average pulse only with nights and on the sleep date", async () => {
  const input = {
    ...sample,
    "sleepmodel.csv": [
      "id,day,type,total_sleep_duration,average_heart_rate",
      "a,2026-12-31,long_sleep,24000,54.375",
      "b,2027-01-01,long_sleep,26000,",
      "c,2027-01-01,late_nap,900,72",
    ].join("\n"),
  };
  const data = await withNights(asZip(input));
  const days = DaySheet.select(data, "2026-12-31", "2027-01-01", ["steps", "avgHr"]);
  assert.equal(DaySheet.csv(days, ","), "day,steps,average_hr_bpm\n2026-12-31,8000,54.375\n2027-01-01,5000,\n");
  const daily = await DaySheet.read(asZip(input), OuraArchive, OuraRecords);
  assert.ok(!daily.keys.includes("avgHr"));
});

const activityFile = {
  "dailyactivity.csv": [
    "day;active_calories;total_calories;target_calories;steps;score;non_wear_time",
    "2026-12-31;463;2000;500;8000;85;0",
    "2027-01-01;0;2110;511;0;79;40",
    "2027-01-02;0;2301;490;10;77;",
    "2027-01-03;510;2210;300;8750;90;86400",
    "2027-01-04;1.250;2100;370;11000;82;17",
    "2027-01-05;355;2050;510;12000;73;390",
    "2027-01-05;735;2050;510;12000;73;390",
    "2027-01-05;355;2050;510;12000;73;390",
    "2027-01-06;375;2050;510;12000;73;390",
  ].join("\n"),
};

test("the daily spreadsheet reads active calories only on request and never moves them to the next date", async () => {
  const zip = asZip({ ...activityFile, "sleepmodel.csv": sleepModel });
  const ordinary = await DaySheet.read(zip, OuraArchive, OuraRecords, undefined, { includeNights: true });
  assert.ok(!ordinary.keys.includes("burn"));
  assert.equal(ordinary.series.burn, undefined);
  for (const selection of [zip, files(activityFile)]) {
    const data = await DaySheet.read(selection, OuraArchive, OuraRecords, undefined,
      { includeBurn: true, includeNights: selection === zip });
    const plan = DaySheet.select(data, "2026-12-31", "2027-01-06", ["burn", "steps"]);
    assert.deepEqual(plan.counts, [6, 3]);
    assert.equal(data.series.burn.conflicts, 1);
    assert.equal(data.series.burn.skipped, 2);
    assert.equal(DaySheet.csv(plan, ","), [
      "day,steps,active_calories", "2026-12-31,8000,463", "2027-01-01,0,0",
      "2027-01-02,10,", "2027-01-03,,", "2027-01-04,11000,", "2027-01-05,12000,", "2027-01-06,12000,375", "",
    ].join("\n"));
  }
  const justKcal = files({ "dailyactivity.csv": "day,active_calories\n2027-01-12,432\n" });
  await assert.rejects(DaySheet.read(justKcal, OuraArchive, OuraRecords), { code: "steps" });
  const single = await DaySheet.read(justKcal, OuraArchive, OuraRecords, undefined, { includeBurn: true });
  assert.equal(DaySheet.csv(DaySheet.select(single, ...single.bounds, ["burn"]), ";"),
    "day;active_calories\n2027-01-12;432\n");
});

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " previews and exports active kcal without sleep and forgets the choice on clear", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 568 } });
    page.setDefaultTimeout(6000);
    await page.goto(viewer + "?lang=fr#daily-csv");
    assert.equal(await page.isChecked("#days-burn"), false);
    await page.check("#days-burn");
    await page.setInputFiles("#days-picker", ouraZip(activityFile));
    await page.waitForSelector("#days-data");
    assert.equal(await page.locator("#days-table").getByText("463 kcal", { exact: true }).count(), 1);
    const notes = await page.innerText("#days-issues");
    assert.match(notes, /Calories actives · dates en conflit · 1/);
    assert.equal(notes.match(/Dates avec au moins 24 h de non-port/g)?.length, 1);
    await page.click("#days-none");
    await page.check('#days-totals input[value="burn"]');
    const workbook = workbookValues(await download(page, "2026-12-31-2027-01-06.xlsx"));
    assert.deepEqual(workbook[0], { A: "Date", B: "Calories actives (kcal)" });
    assert.deepEqual(workbook.slice(1).map(row => row.B), ["463", "0", undefined, undefined, undefined, undefined, "375"]);
    await page.selectOption("#days-format", "csv");
    const csv = await download(page, "2026-12-31-2027-01-06.csv");
    assert.match(csv.toString(), /^day,active_calories\n2026-12-31,463\n2027-01-01,0\n/);
    await page.click("#days-clear");
    assert.equal(await page.isChecked("#days-burn"), false);
    await page.setInputFiles("#days-picker", ouraZip(activityFile));
    await page.waitForSelector("#days-data");
    assert.equal(await page.locator('#days-totals input[value="burn"]').count(), 0);
    assert.doesNotMatch(await page.innerText("#days-data"), /Calories actives|463 kcal/);
  });
}

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " flags different UTC offsets only for selected nights with clock columns", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 650 }, timezoneId: "Asia/Tokyo" });
    page.setDefaultTimeout(5800);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const zip = ouraZip({
      "sleepmodel.csv": [
        "day;type;bedtime_start;bedtime_end;total_sleep_duration;time_in_bed",
        "2026-01-09;long_sleep;2026-01-08T23:30:00+09:00;2026-01-09T07:00:00+09:00;25200;27000",
        "2026-01-10;long_sleep;2026-01-10T23:30:00+09:00;2026-01-10T17:00:00-05:00;25200;27000",
      ].join("\n"),
      "dailysleep.csv": "day;score\n2026-01-10;84",
    });
    for (const daily of [false, true]) {
      const id = daily ? "days" : "sheet";
      const select = key => daily ? '#days-totals input[value="' + key + '"]' : "#sheet-" + key;
      const note = page.locator("#" + id + "-offsets");
      const last = "#" + id + "-last";
      await page.goto(viewer + (daily ? "?lang=fr#daily-csv" : "?lang=en#spreadsheet"));
      if (daily) await page.check("#days-sleep");
      await page.setInputFiles(daily ? "#days-picker" : "#picker", zip);
      await note.waitFor();
      assert.match(await note.innerText(), daily ? /Décalage UTC.*1 nuit.*10 janv/ : /UTC offset.*1 night.*Jan 10/);
      if (daily) {
        assert.match(await page.textContent("#days-table"), /UTC\+09:00/);
        assert.match(await page.textContent("#days-table"), /UTC−05:00/);
      }
      await page.fill(last, "2026-01-09");
      assert.equal(await note.textContent(), "");
      await page.fill(last, "2026-01-10");
      await page.uncheck(select("bed"));
      assert.ok(await note.isVisible());
      await page.uncheck(select("wake"));
      assert.equal(await note.textContent(), "");
      if (daily) assert.doesNotMatch(await page.textContent("#days-table"), /UTC/);
      await page.check(select("bed"));
      await page.selectOption("#" + id + "-format", "csv");
      assert.ok(await note.isVisible());
      await page.keyboard.press("Escape");
      await page.waitForFunction(id => !document.getElementById(id + "-offsets").textContent, id);
      if (daily) continue;
      await page.fill("#date", "2026-01-10");
      const change = /UTC\+09:00 → UTC−05:00/;
      assert.match(await page.innerText("#selected"), change);
      await page.click("#night-table > summary");
      await page.waitForSelector("#night-offsets");
      assert.match(await page.innerText("#night-table tbody"), change);
      await page.click("#clear");
      assert.equal(await page.textContent("#night-offsets"), "");
      assert.doesNotMatch(await page.textContent("body"), change);
    }
    assert.deepEqual(errors, []);
  });
}

const deviations = {
  "dailyreadiness.csv": [
    "day;score;temperature_deviation;temperature_trend_deviation;temperature",
    "2026-12-30;81;-0,17;4.1;37.5",
    "2026-12-31;79;0;1;37.3",
    "2027-01-01;0;0.23;0.67;38",
    "2027-01-01;;0,23;0.14;37",
    "2027-01-02;85;null;0.12;37",
    "2027-01-03;77;-0.1;3;36",
    "2027-01-03;77;0.14;0;35",
    "2027-01-03;77;-0.1;4;36",
    "2027-01-04;99;=2+4;3;37",
  ].join("\n"),
};

test("temperature deviation uses readiness dates, including zero and days without scores, only on request", async () => {
  const normal = await read(deviations);
  assert.equal(normal.series.temp, undefined);
  assert.equal(normal.keys.includes("temp"), false);
  const source = await OuraRecords.daily(files(deviations)[0], "readiness");
  for (const selection of [files(deviations), asZip(deviations)]) {
    const data = await DaySheet.read(selection, OuraArchive, OuraRecords, undefined, { includeTemperature: true });
    assert.deepEqual(data.series.readiness, source);
    assert.equal(data.series.temp.skipped, 1);
    assert.equal(data.series.temp.conflicts, 1);
    const plan = DaySheet.select(data, ...data.bounds, ["readiness", "temp"]);
    assert.deepEqual(plan.counts, [5, 3]);
    assert.equal(DaySheet.csv(plan, ";"), [
      "day;readiness_score;temperature_deviation_c", "2026-12-30;81;-0,17", "2026-12-31;79;0",
      "2027-01-01;;0,23", "2027-01-02;85;", "2027-01-03;77;", "2027-01-04;99;", "",
    ].join("\n"));
  }
});

test("temperature deviation reads just the requested column and leaves a bad cell empty", async () => {
  const open = csv => DaySheet.read(files({ "dailyreadiness.csv": csv }), OuraArchive, OuraRecords,
    undefined, { includeTemperature: true });
  const missing = await open("day,score,temperature_trend_deviation\n2026-01-01,91,-0.42");
  assert.equal(missing.series.temp, undefined);
  const noScore = await open("day,temperature_deviation\n2026-12-31,-0.133\n2027-01-01,+0.1");
  assert.equal(noScore.series.readiness, undefined);
  assert.equal(DaySheet.csv(DaySheet.select(noScore, ...noScore.bounds, ["temp"]), ","),
    "day,temperature_deviation_c\n2026-12-31,-0.133\n2027-01-01,0.1\n");
  await assert.rejects(open("day,score,temperature_deviation,Temperature_Deviation\n2026-01-01,91,-0.13,0.2"),
    { code: "readiness" });
  const bad = ["-0.4°C", "- 0.2", "NaN", "0.1.2", "1e300", "--2", "-2+3", '"-0,1"', "0x44"];
  const data = await open(["day,score,temperature_deviation",
    ...bad.map((cell, i) => "2026-09-0" + (i + 1) + ",85," + cell)].join("\n"));
  assert.equal(data.series.temp.skipped, bad.length);
  assert.equal(data.series.temp.values.size, 0);
  assert.equal(data.series.readiness.values.size, bad.length);
});

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " previews a signed temperature deviation, exports just that column and forgets it", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 568 } });
    page.setDefaultTimeout(6500);
    await page.goto(viewer + "?lang=fr#daily-csv");
    assert.equal(await page.isChecked("#days-temp"), false);
    await page.check("#days-temp");
    await page.setInputFiles("#days-picker", ouraZip(deviations));
    await page.waitForSelector("#days-data");
    assert.match(await page.innerText("#days-issues"), /Écart de température \(°C\) · dates en conflit · 1/);
    await page.click("#days-none");
    await page.check('#days-totals input[value="temp"]');
    const sample = await page.innerText("#days-table");
    assert.match(sample, /-0,17 °C/);
    assert.match(sample, /0 °C/);
    assert.equal(await page.isVisible("#days-poster"), false);
    const book = workbookValues(await download(page, "2026-12-30-2027-01-04.xlsx"));
    assert.deepEqual(book[0], { A: "Date", B: "Écart de température (°C)" });
    assert.deepEqual(book.slice(1).map(r => r.B), ["-0.17", "0", "0.23", undefined, undefined, undefined]);
    await page.selectOption("#days-format", "csv");
    const csv = await download(page, "2026-12-30-2027-01-04.csv");
    assert.equal(csv.toString(), [
      "day,temperature_deviation_c", "2026-12-30,-0.17", "2026-12-31,0", "2027-01-01,0.23",
      "2027-01-02,", "2027-01-03,", "2027-01-04,", "",
    ].join("\n"));
    await page.click("#days-clear");
    assert.equal(await page.isChecked("#days-temp"), false);
    await page.setInputFiles("#days-picker", ouraZip(deviations));
    await page.waitForSelector("#days-data");
    assert.equal(await page.locator('#days-totals input[value="temp"]').count(), 0);
    assert.doesNotMatch(await page.innerText("#days-data"), /température|°C/);
  });
}

const optionalDays = {
  "dailystress.csv": [
    "day;stress_high;recovery_high;day_summary",
    "2026-12-30;600;0;stressful", "2026-12-31;0;3601;restored",
    "2027-01-01;;300;", "2027-01-01;600;300;", "2027-01-01;601;300;",
    "2027-01-02;172800;90;", "2027-01-03;90;-3;", "2027-01-04;0.25;1:20;",
    "2027-01-05;;;stressful",
  ].join("\n"),
  "dailyspo2.csv": [
    "day;spo2_percentage;breathing_disturbance_index",
    '2026-12-31;"{""average"":97.625}";3', "2027-01-01;97,2;1",
    "2027-01-01;{'average': 97.2};2", "2027-01-02;96;7", "2027-01-02;97;3",
    "2027-01-03;100;4", '2027-01-04;"{""average"":null}";6', "2027-01-05;;9",
  ].join("\n"),
};
const extras = { includeStress: true, includeOxygen: true };
const dailyInput = (input, flags) => DaySheet.read(input, OuraArchive, OuraRecords, undefined, flags);

test("daily stress and oxygen use the recorded day, numeric units and independent conflicts", async () => {
  for (const source of [files(optionalDays), asZip(optionalDays)]) {
    const data = await dailyInput(source, extras);
    const plan = DaySheet.select(data, ...data.bounds, ["stress", "recovery", "spo2"]);
    assert.equal(DaySheet.csv(plan, ","), [
      "day,stress_high_seconds,recovery_high_seconds,spo2_average_percent",
      "2026-12-30,600,0,", "2026-12-31,0,3601,97.625", "2027-01-01,,300,97.2",
      "2027-01-02,,90,", "2027-01-03,90,,100", "2027-01-04,,,", "2027-01-05,,,", "",
    ].join("\n"));
    assert.match(DaySheet.csv(plan, ";"), /2026-12-31;0;3601;97,625\n/);
    assert.deepEqual(plan.counts, [3, 4, 3]);
    for (const [key, skipped, conflicts] of [["stress", 2, 1], ["recovery", 2, 0], ["spo2", 0, 1]]) {
      assert.equal(data.series[key].skipped, skipped);
      assert.equal(data.series[key].conflicts, conflicts);
    }
  }
});

test("daily stress and oxygen require separate requests before even opening ZIP members", async () => {
  const inputs = asZip({ ...sample, ...optionalDays });
  const baseline = await dailyInput(asZip(sample));
  const normal = await dailyInput(inputs);
  assert.deepEqual(normal, baseline);
  const stress = await dailyInput(inputs, { includeStress: true });
  assert.deepEqual(stress.keys, [...normal.keys, "stress", "recovery"]);
  assert.equal(stress.series.spo2, undefined);
  const oxygen = await dailyInput(inputs, { includeOxygen: true });
  assert.deepEqual(oxygen.keys, [...normal.keys, "spo2"]);
  assert.equal(oxygen.series.stress, undefined);
  assert.equal(oxygen.series.recovery, undefined);
  assert.deepEqual(oxygen.bounds, baseline.bounds);
  assert.deepEqual([...(await OuraArchive.dayFiles(inputs[0])).keys()].sort(), Object.keys(sample).sort());
  const duplicate = asZip({ ...sample, ...optionalDays, "DAILYSTRESS.CSV": "invalid" });
  assert.deepEqual(await dailyInput(duplicate), baseline);
  await assert.rejects(dailyInput(duplicate, { includeStress: true }), { code: "AMBIGUOUS" });
  await assert.rejects(dailyInput(files(optionalDays), { includeOxygen: true }), { code: "OPTION" });
});

test("requested daily files can contain one measure, with no fallback to other fields", async () => {
  const selected = files({
    "dailystress_2026-12-30_2027-01-05.csv": "day,recovery_high\n2027-01-01,75",
    "dailyspo2_2026-12-30_2027-01-05.csv": 'day,spo2_percentage\n2027-01-02,"{""average"": 99.91}"',
  });
  const data = await dailyInput(selected, extras);
  assert.equal(data.series.stress, undefined);
  assert.equal(data.series.recovery.values.get("2027-01-01"), 75);
  assert.equal(data.series.spo2.values.get("2027-01-02"), 99.91);
  for (const header of ["day_summary", "recovery_high,recovery_high", "stress_high,stress_high"])
    await assert.rejects(dailyInput(files({ "dailystress.csv": "day," + header }), extras), { code: "stress" });
  for (const header of ["breathing_disturbance_index", "spo2_percentage,SPO2_PERCENTAGE"])
    await assert.rejects(dailyInput(files({ "dailyspo2.csv": "day," + header }), extras), { code: "spo2" });
  const bad = ["0", "101", "-1", "96%", "0.96", "1.0", "99:00", "1e2", "average", "NaN",
    "{'min': 98}", "{'average':'95'}", "{'average':97,'average':98}", "true", "0x60"];
  const invalid = await dailyInput(files({ "dailyspo2.csv": ["day;spo2_percentage",
    ...bad.map((v, i) => "2027-01-" + String(i + 1).padStart(2, "0") + ";" + v)].join("\n") }), extras);
  assert.equal(invalid.series.spo2.skipped, bad.length);
  assert.equal(invalid.series.spo2.values.size, 0);
});

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " only includes daily stress and SpO2 on request and clears both choices", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 568 } });
    page.setDefaultTimeout(8000);
    await page.goto(viewer + "?lang=fr#daily-csv");
    const bad = ouraZip({ ...sample, ...optionalDays, "dailystress.csv": "private" });
    const submit = input => page.setInputFiles("#days-picker", input);
    const flags = async () => Promise.all(["stress", "spo2"].map(key => page.isChecked("#days-" + key)));
    assert.deepEqual(await flags(), [false, false]);
    await submit(upload("dailystress.csv", optionalDays["dailystress.csv"]));
    await page.waitForSelector("#days-error");
    assert.match(await page.innerText("#days-error"), /dailystress.csv.*cochez/);
    await page.check("#days-stress");
    await page.check("#days-spo2");
    await submit(bad);
    await page.waitForSelector("#days-partial");
    assert.match(await page.innerText("#days-partial"), /dailystress\.csv/);
    assert.doesNotMatch(await page.innerText("#days-partial"), /private/i);
    await page.click("#days-partial .secondary");
    await page.waitForSelector("#days-choose");
    assert.deepEqual(await flags(), [true, true]);
    await submit(ouraZip(optionalDays));
    await page.waitForSelector("#days-data");
    const table = page.locator("#days-table");
    assert.match(await table.innerText(), /97,625 %/);
    assert.match(await table.innerText(), /3601 s/);
    assert.match(await page.innerText("#days-issues"), /Stress élevé \(s\) · dates en conflit · 1/);
    assert.equal(await page.isVisible("#days-poster"), false);
    assert.equal(await page.isVisible("#days-copy-csv"), false);
    await page.click("#days-none");
    for (const key of ["stress", "recovery", "spo2"]) await page.check('#days-totals input[value="' + key + '"]');
    const sheet = workbookValues(await download(page, "2026-12-30-2027-01-05.xlsx"));
    assert.deepEqual(sheet[0], { A: "Date", B: "Stress élevé (s)", C: "Récupération élevée (s)", D: "SpO₂ moyenne de la nuit (%)" });
    assert.deepEqual(sheet.slice(1).map(row => [row.B, row.C, row.D]), [
      ["600", "0", undefined], ["0", "3601", "97.625"], [undefined, "300", "97.2"],
      [undefined, "90", undefined], ["90", undefined, "100"], [undefined, undefined, undefined], [undefined, undefined, undefined],
    ]);
    await page.uncheck('#days-totals input[value="recovery"]');
    await page.selectOption("#days-format", "semicolon");
    const csv = await download(page, "2026-12-30-2027-01-05.csv");
    assert.equal(csv.toString(), [
      "day;stress_high_seconds;spo2_average_percent", "2026-12-30;600;", "2026-12-31;0;97,625",
      "2027-01-01;;97,2", "2027-01-02;;", "2027-01-03;90;100", "2027-01-04;;", "2027-01-05;;", "",
    ].join("\n"));
    await page.click("#days-clear");
    assert.deepEqual(await flags(), [false, false]);
    await page.check("#days-spo2");
    await page.keyboard.press("Escape");
    await page.waitForSelector("#days-dialog", { state: "hidden" });
    await page.click("#days-start-link");
    assert.deepEqual(await flags(), [false, false]);
    await submit(bad);
    await page.waitForSelector("#days-data");
    assert.doesNotMatch(await page.innerText("#days-data"), /stress|spo₂|récupération|97,625/i);
    assert.equal(await page.inputValue("#days-first"), "2026-12-31");
  });
}

test("stress and recovery group dates independently with zeros, missing days and conflicts across New Year", async () => {
  const data = await dailyInput(files(optionalDays), extras);
  const compare = (first, last, keys) => DaySheet.stressByDayType(DaySheet.select(data, first, last, keys));
  const stress = { key: "stress", weekdays: { days: 5, count: 2, total: 600 }, weekends: { days: 2, count: 1, total: 90 } };
  const recovery = { key: "recovery", weekdays: { days: 5, count: 3, total: 3901 }, weekends: { days: 2, count: 1, total: 90 } };
  assert.deepEqual(compare(...data.bounds), [stress, recovery]);
  assert.deepEqual(compare(...data.bounds, ["recovery"]), [recovery]);
  assert.deepEqual(compare(...data.bounds, ["stress"]), [stress]);
  assert.deepEqual(compare(...data.bounds, ["spo2"]), []);
  assert.deepEqual(compare("2027-01-04", "2027-01-05"), []);
  assert.deepEqual(compare("", "2027-01-05"), []);
  assert.deepEqual(compare("2026-12-31", "2027-01-02", ["stress"]), [
    { key: "stress", weekdays: { days: 2, count: 1, total: 0 }, weekends: { days: 1, count: 0, total: 0 } },
  ]);
  const leap = await dailyInput(files({ "dailystress.csv": "day,stress_high\n2024-02-29,86400\n2024-03-02,5\n2024-03-03,4" }), { includeStress: true });
  assert.deepEqual(DaySheet.stressByDayType(DaySheet.select(leap, ...leap.bounds)), [
    { key: "stress", weekdays: { days: 2, count: 1, total: 86400 }, weekends: { days: 2, count: 2, total: 9 } },
  ]);
});

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " compares daily stress in the selected range and clears the breakdown", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 568 }, timezoneId: "America/Los_Angeles" });
    page.setDefaultTimeout(8000);
    await page.goto(viewer + "?lang=fr#daily-csv");
    const groups = page.locator("#days-weekend");
    const header = groups.locator("summary");
    const lines = async () => (await groups.locator("#days-averages > *").allTextContents()).map(s => s.replaceAll("\u00a0", " "));
    const uploadDays = () => page.setInputFiles("#days-picker", ouraZip({ ...sample, ...optionalDays }));
    await page.check("#days-stress");
    await uploadDays();
    await header.waitFor();
    await header.press("Enter");
    await page.fill("#days-last", "2027-01-05");
    assert.deepEqual(await lines(), ["Stress élevé",
      "Lundi au vendredi · 5 min · 2 / 5", "Samedi et dimanche · 1 min 30 s · 1 / 2",
      "Récupération élevée", "Lundi au vendredi · 21 min 40 s · 3 / 5", "Samedi et dimanche · 1 min 30 s · 1 / 2"]);
    assert.ok(await groups.evaluate(el => el.scrollWidth <= el.clientWidth));
    await page.uncheck('#days-totals input[value="recovery"]');
    await page.fill("#days-first", "2026-12-31");
    await page.fill("#days-last", "2027-01-02");
    assert.deepEqual(await lines(), ["Stress élevé", "Lundi au vendredi · 0 s · 1 / 2", "Samedi et dimanche · Sans relevé · 0 / 1"]);
    await page.fill("#days-last", "2027-01-01");
    assert.equal((await lines()).at(-1), "Samedi et dimanche · Aucune date choisie");
    await page.fill("#days-last", "");
    assert.ok(await groups.isHidden());
    assert.deepEqual(await lines(), []);
    await page.fill("#days-last", "2027-01-04");
    assert.ok(await groups.isVisible());
    await page.uncheck('#days-totals input[value="stress"]');
    assert.ok(await groups.isHidden());
    await page.check('#days-totals input[value="stress"]');
    await page.click("#days-clear");
    assert.deepEqual(await lines(), []);
    await uploadDays();
    await page.waitForSelector("#days-data");
    assert.ok(await groups.isHidden());
    assert.deepEqual(await lines(), []);
  });
}

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " points loose daily files to optional columns without opening them for the user", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 568 } });
    page.setDefaultTimeout(8000);
    const stress = upload("dailystress_2026-12-30_2027-01-05.csv", optionalDays["dailystress.csv"]);
    const oxygen = upload("DailySpO2.csv", optionalDays["dailyspo2.csv"]);
    const night = upload("sleepmodel.csv", "day;type;total_sleep_duration\n2026-12-31;long_sleep;26700");
    const main = Object.entries(sample).map(([name, text]) => upload(name, text));
    for (const lang of ["fr", "en"]) {
      await page.goto(viewer + "?lang=" + lang);
      await page.check("#include-daily");
      await page.evaluate(() => {
        window.fileReads = 0;
        for (const method of ["arrayBuffer", "slice", "text", "stream"]) {
          const read = File.prototype[method];
          File.prototype[method] = function (...args) {
            window.fileReads++;
            return read.apply(this, args);
          };
        }
      });
      for (const input of [[...main, stress], [...main, oxygen, stress], [stress, night], [oxygen], [...main, stress, oxygen, night]]) {
        await page.setInputFiles("#picker", input);
        await page.waitForSelector("#notice");
        assert.match(await page.innerText("#notice"), /SpO₂/);
        assert.equal(await page.inputValue("#picker"), "");
        assert.ok(await page.isHidden("#results"));
        await page.press("#daily-only", "Enter");
        await page.waitForSelector("#days-choose");
        for (const option of ["sleep", "temp", "burn", "stress", "spo2"]) assert.ok(!await page.isChecked("#days-" + option));
        assert.equal(await page.inputValue("#days-picker"), "");
        await page.keyboard.press("Escape");
        await page.waitForSelector("#days-dialog", { state: "hidden" });
      }
      assert.equal(await page.evaluate(() => window.fileReads), 0);
      for (const input of [[stress, stress], [oxygen, upload("unknown.csv", "")]]) {
        await page.setInputFiles("#picker", input);
        await page.waitForSelector("#notice");
        assert.ok(await page.isHidden("#daily-only"));
      }
      await page.setInputFiles("#picker", [stress, oxygen, night]);
      await page.press("#daily-only", "Enter");
      for (const option of ["sleep", "stress", "spo2"]) await page.check("#days-" + option);
      await page.setInputFiles("#days-picker", [stress, oxygen, night]);
      await page.waitForSelector("#days-count");
      assert.ok(await page.evaluate(() => window.fileReads > 0));
      for (const key of ["sleep", "stress", "recovery", "spo2"])
        assert.ok(await page.isChecked('#days-totals input[value="' + key + '"]'));
      await page.keyboard.press("Escape");
    }
  });
}
