import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { OuraArchive } from "../web/year/archive.mjs";
import playwright from "playwright";
import { ouraZip } from "./year-fixtures.mjs";
import { OuraRecords } from "../web/year/records.mjs";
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
  await assert.rejects(DaySheet.read([...duplicate, ...selected], OuraArchive, OuraRecords), { code: "SELECTION" });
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
  for (const selected of [[], [a[0], a[0]], [...a, new File([], "sleepmodel.csv")],
    [new File([], "journal.csv")], [a[2], new File([], "oura.zip")]]) {
    await assert.rejects(DaySheet.read(selected, null, OuraRecords), { code: "SELECTION" });
  }
  for (const header of ["start_day,score", "day,score,score", "day,score_steps"]) {
    await assert.rejects(read({ "dailysleep.csv": header + "\n2026-12-31,82" }), { code: "sleepScore" });
  }
});

const viewer = new URL("../streamlit/year/index.html", import.meta.url).href;
const upload = (name, contents) => ({ name, mimeType: "text/csv", buffer: Buffer.from(contents) });

async function download(page, name) {
  const result = page.waitForEvent("download");
  await page.click("#days-save");
  const file = await result;
  assert.equal(file.suggestedFilename(), "oura-daily-" + name);
  return readFile(await file.path());
}

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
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
    assert.equal(await page.innerText("#days-count"), "Jours avec mesures · 5 / 7");
    assert.deepEqual(await page.locator("#days-totals strong").allTextContents(), ["1", "2", "5", "3"]);
    assert.match(await page.innerText("#days-issues"), /Pas · dates en conflit · 1/);
    assert.equal(await page.locator("#days-table time").count(), 7);
    assert.equal(await page.evaluate(() => document.querySelector("#days-dialog").scrollWidth <=
      document.querySelector("#days-dialog").clientWidth), true);
    const sheet = await download(page, "2026-12-31-2027-01-06.xlsx");
    const values = JSON.parse(execFileSync("python3", ["-c", `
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
    assert.ok(await page.isDisabled("#days-save"));
    await page.fill("#days-last", "2027-01-05");
    assert.ok(await page.isDisabled("#days-save"));
    await page.fill("#days-first", "2027-01-03");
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

  test(engine + " can cancel a daily read and open a different export without mixing them", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true });
    page.setDefaultTimeout(6000);
    await page.goto(viewer + "?lang=en#spreadsheet");
    await page.click("#days-shortcut");
    await page.waitForSelector("#days-choose");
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
    await page.click("#days-recent");
    assert.equal(await page.inputValue("#days-first"), "2024-03-02");
    await page.click("#days-all");
    assert.equal(await page.innerText("#days-count"), "Days with readings · 3 / 41");
    assert.match(await page.innerText("#days-issues"), /Steps · column or file absent/);
    assert.doesNotMatch(await page.textContent("#days-dialog"), /8000|2026|2027/);
    await page.click("#days-clear");
    assert.equal(await page.textContent("#days-table"), "");
    assert.equal(await page.inputValue("#days-last"), "");
    await page.keyboard.press("Escape");
    assert.ok(await page.isVisible("#start-sheet"));
  });
}
