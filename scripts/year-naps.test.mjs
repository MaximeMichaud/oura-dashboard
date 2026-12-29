import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import playwright from "playwright";
import test from "node:test";
import { NapTotals } from "../web/year/naps.mjs";
import { OuraArchive } from "../web/year/archive.mjs";
import { OuraRecords } from "../web/year/records.mjs";
import { ouraZip } from "./year-fixtures.mjs";

const header = "id;type;day;bedtime_start;bedtime_end;total_sleep_duration;note";
const main = "a;long_sleep;2026-12-31;2026-12-30T23:00:00-05:00;2026-12-31T07:00:00-05:00;26310;secret";
const noon = "b;sleep;2026-12-31;2026-12-31T11:30:00-05:00;2026-12-31T12:00:00-05:00;1607;private";
const later = "c;SLEEP;2026-12-31;2026-12-31T17:00:00Z;2026-12-31T18:00:00Z;2600;";
const late = "d;late_nap;2027-01-01;2026-12-31T19:30:00-05:00;2026-12-31T20:10:00-05:00;2380;";
const blank = "e;long_sleep;2026-01-02;2026-01-01T23:01:00-05:00;2026-01-02T08:11:00-05:00;26570;";
const sample = [main, noon, later, late, blank];
const csv = rows => [header, ...rows].join("\n");
const file = (rows, name = "sleepmodel.csv") => new File([csv(rows)], name);
const read = (...files) => NapTotals.read(files, OuraArchive, OuraRecords);
const count = async rows => NapTotals.year(await read(file(rows)), 2026);

test("a short sleep stays on the Oura day, even after 18:00 on New Year's Eve", async () => {
  const report = await read(file(sample));
  assert.deepEqual(report.years, [2027, 2026]);
  const earlier = NapTotals.year(report, 2026);
  assert.deepEqual([earlier.count, earlier.days, earlier.seconds, earlier.recorded], [2, 1, 4207, 2]);
  assert.equal(earlier.months[11].count, 2);
  assert.equal(earlier.months[0].recorded, 1);
  assert.equal(earlier.months[1].recorded, 0);
  assert.equal(NapTotals.year(report, 2028), null);
  assert.equal(NapTotals.csv(earlier).split("\n")[1], "2026-12-31,2,4207,0,0,0");
  const next = NapTotals.year(report, 2027);
  assert.deepEqual([next.count, next.days, next.seconds, next.excluded], [1, 1, 2380, 0]);
  assert.doesNotMatch(JSON.stringify(report), /secret|private|bedtime|Z|T19:30/);
  const normal = await OuraRecords.read(file(sample));
  assert.deepEqual(normal.nights.map(n => n.day), ["2026-01-02", "2026-12-31"]);
  assert.doesNotMatch(JSON.stringify(normal), /private|1607|2380/);
});

test("only the sleep file is read, even with unreadable daily scores", async () => {
  const expected = await read(file(sample));
  for (const sep of [";", ",", "\t"]) {
    const zip = ouraZip({ "sleep_2026-01-01_2027-01-03.csv": csv(sample).replaceAll(";", sep),
      "dailysleep.csv": '"', "enhancedtag.csv": "unused" });
    assert.deepEqual(await read(new File([zip.buffer], "export.ZIP")), expected);
  }
  await assert.rejects(read(file(sample), file(sample)), { code: "SELECTION" });
  await assert.rejects(read(file(sample, "report.html")), { code: "SELECTION" });
  await assert.rejects(read(new File(["day,sleep_minutes\n2026-01-01,390"], "old.csv")), /day, type/);
  await assert.rejects(read(file([])), { code: "EMPTY" });
  await assert.rejects(read(new File([header + ";day\n"], "sleep.csv")), /repeats/);
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(NapTotals.read([file(sample)], OuraArchive, OuraRecords, cancelled.signal), { name: "AbortError" });
});

test("duplicates count once, edited or deleted episodes with the same ID never count", async () => {
  const rows = [main, noon, noon, noon.replace("b;", "z;"), later, later.replace("2600;", "3000;"),
    noon.replace("b;sleep", "k;rest"), later.replace("c;SLEEP", "i;deleted")];
  for (const parts of [rows, [...rows].reverse()]) {
    const report = await read(file(parts));
    assert.equal(report.copies, 2);
    const result = NapTotals.year(report, 2026);
    assert.deepEqual([result.count, result.seconds, result.conflict], [1, 1607, 2]);
  }
  const deleted = await count([noon, noon.replace("sleep", "deleted")]);
  assert.deepEqual([deleted.count, deleted.conflict], [0, 1]);
  const same = await count([noon, later.replace("c;", "b;")]);
  assert.deepEqual([same.count, same.conflict], [0, 2]);
  const day = await count([main, noon.replace("sleep", "rest"), later.replace("SLEEP", "deleted")]);
  assert.deepEqual([day.count, day.excluded], [0, 0]);
});

test("touching intervals fit, overlaps across offsets or dates are left out on both sides", async () => {
  const clash = later.replace("T17:00:00", "T16:59:59");
  const clashNext = clash.replace("2026-12-31;", "2027-01-01;");
  for (const second of [clash, clashNext]) {
    const report = await read(file([noon, second]));
    assert.equal(report.dates.reduce((n, d) => n + d.overlap, 0), 2);
    assert.equal(report.dates.reduce((n, d) => n + d.count, 0), 0);
  }
  const long = main.replace("T07:00:00", "T13:00:00");
  const result = await count([noon, later, long]);
  assert.deepEqual([result.count, result.overlap], [0, 2]);
  assert.equal(NapTotals.csv(result).split("\n")[1], "2026-12-31,,,0,0,2");
  assert.equal((await count([noon, later, main])).count, 2);
});

test("do not guess at missing offsets, invalid durations or shifted cells", async () => {
  const invalid = v => noon.replace("1607", v);
  for (const row of [invalid(""), invalid("0"), invalid("1801"), invalid("1,607"), invalid("1.607"),
    invalid("1e3"), noon.replace("T12:00:00", "T11:30:00"), noon.replace("-05:00", "")]) {
    const result = await count([main, row]);
    assert.deepEqual([result.count, result.missing], [0, 1]);
  }
  assert.equal((await count([main.replace("-05:00", ""), noon])).missing, 1);
  const report = await read(file([main, noon.slice(2), noon.replace("sleep", "other"),
    noon.replace("2026-12-31;", "2026-02-29;")]));
  assert.equal(report.skipped, 3);
  assert.equal(NapTotals.year(report, 2026).count, 0);
});

test("an uncertain interval on either adjacent Oura date flags the count without guessing an overlap", async () => {
  const nap = "n;late_nap;2026-12-31;2026-12-31T22:10:00-04:00;2026-12-31T22:40:00-04:00;1000;";
  const next = "l;long_sleep;2027-01-01;2026-12-31T22:00:00;2027-01-01T06:00:00;25000;";
  for (const adjacent of ["2027-01-01", "2026-12-30", "2026-12-29"]) {
    const row = next.replace("2027-01-01;", adjacent + ";");
    for (const input of [[nap, row], [row, nap]]) {
      const result = await count(input);
      assert.deepEqual([result.count, result.seconds, result.excluded], [1, 1000, 0]);
      assert.equal(!!result.dates[0].checkNearby, adjacent !== "2026-12-29");
      assert.equal(NapTotals.csv(result).split("\n")[1], "2026-12-31,1,1000,0,0,0");
    }
  }
  const certain = next.replaceAll(":00:00", ":00:00-04:00");
  assert.equal((await count([nap, certain])).overlap, 1);
  const same = await count([nap, next.replace("2027-01-01;", "2026-12-31;")]);
  assert.deepEqual([same.count, same.missing], [0, 1]);
});

test("the duration is checked against elapsed seconds even if the clocks go back", async () => {
  const result = await count(["i;sleep;2026-11-01;2026-11-01T01:50:00-04:00;2026-11-01T01:15:00-05:00;1500;"]);
  assert.deepEqual([result.count, result.seconds], [1, 1500]);
});

const viewer = new URL("../streamlit/year/index.html", import.meta.url);
for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " counts Oura naps offline and shares only the year and count on the card", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 600 }, timezoneId: "Pacific/Auckland" });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => { if (!/^(file|data|blob):/.test(r.url())) errors.push(r.url()); });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { window.link = text; } } });
    });
    await page.goto(viewer.href + "?lang=fr#naps");
    const download = async (selector, name) => {
      const pending = page.waitForEvent("download");
      await page.locator(selector).press("Enter");
      const file = await pending;
      assert.equal(file.suggestedFilename(), name);
      const data = await readFile(await file.path());
      await file.delete();
      return data;
    };
    const open = async data => {
      const pending = page.waitForEvent("filechooser");
      await page.locator("#naps-choose").press("Enter");
      await (await pending).setFiles(data);
      await page.waitForSelector("#naps-data");
    };
    const text = id => page.innerText("#naps-" + id);
    const file = rows => ({ name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(csv(rows)) });
    await open(ouraZip({ "sleepmodel.csv": csv(sample) }));
    assert.equal(await page.inputValue("#naps-year"), "2027");
    assert.match(await text("summary"), /1 sieste.*39\s*min\s*40\s*s/s);
    await page.selectOption("#naps-year", "2026");
    assert.match(await text("summary"), /2 siestes.*1 jour.*1\s*h\s*10\s*min\s*7\s*s/s);
    const months = page.locator("#naps-months tbody tr");
    assert.equal(await months.count(), 12);
    assert.deepEqual(await months.first().locator("td").allTextContents(), ["0", "0", "0:00:00"]);
    assert.deepEqual(await months.nth(1).locator("td").allTextContents(), ["–", "–", "–"]);
    assert.deepEqual(await months.last().locator("td").allTextContents(), ["1", "2", "1:10:07"]);
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    assert.ok(await page.isVisible("#naps-list"));
    assert.equal(await page.isVisible("#naps-months"), false);
    assert.match(await page.locator("#naps-list li").last().innerText(), /2 siestes.*1 jour.*1:10:07/s);
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    await page.locator("#naps-detail summary").press("Enter");
    assert.match(await text("dates"), /2026-12-31.*1:10:07/);
    const list = await download("#naps-csv", "oura-naps-2026.csv");
    assert.deepEqual(list.toString().trim().split("\n"), [
      "day,recorded_naps,nap_sleep_seconds,unchecked_time,conflicting_id,overlap",
      "2026-12-31,2,4207,0,0,0",
    ]);
    await page.locator("#naps-copy").press("Enter");
    await page.waitForFunction(() => window.link);
    assert.equal(await page.evaluate(() => window.link), "https://maximemichaud.github.io/oura-dashboard/#naps");
    const card = async () => {
      await page.locator("#naps-poster").press("Enter");
      assert.match(await page.innerText("#poster-warning"), /2026.*2 siestes/);
      const png = await download("#save-poster", "oura-naps-2026.png");
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1600, 2000]);
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.querySelector("#poster-warning").textContent);
      return png;
    };
    const image = await card();
    await page.locator("#naps-clear").press("Enter");
    assert.equal(await page.textContent("#naps-dates tbody"), "");
    assert.equal(await page.textContent("#naps-summary"), "");
    assert.equal(await page.inputValue("#naps-picker"), "");
    // Same two naps by count. Different dates, durations, days and file format.
    await open(file([noon.replaceAll("-12-31", "-06-09").replace("1607", "1100"), later]));
    assert.match(await text("summary"), /2 jours/);
    assert.deepEqual(await card(), image);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#naps-year").options.length);
    await page.locator("#tools").press("Enter");
    await page.locator('[data-tool="naps"]').press("Enter");
    await page.waitForSelector("#naps-choose");
    await page.setInputFiles("#naps-picker", {
      name: "dailyactivity.csv", mimeType: "text/csv", buffer: Buffer.from("day,steps\n2026-12-31,10"),
    });
    await page.waitForSelector("#naps-error");
    assert.doesNotMatch(await text("error"), /ce ZIP/);
    assert.match(await text("error"), /sleepmodel\.csv/);
    await open(file([noon, late.replaceAll("-05:00", "")]));
    assert.deepEqual(await months.first().locator("td").allTextContents(), ["–", "– *", "–"]);
    assert.match(await text("method"), /toutes.*écartées/);
    await page.selectOption("#naps-year", "2026");
    assert.match(await text("warnings"), /chevauchement.*possible/i);
    assert.match(await page.textContent("#naps-dates tbody th"), /2026-12-31 †/);
    await page.locator("#naps-clear").press("Enter");
    assert.equal(await page.textContent("#naps-warnings"), "");
    await open(file([noon, later.replace("T17:00:00", "T16:59:59")]));
    assert.match(await text("warnings"), /Chevauchements · 2/);
    assert.ok(await page.isHidden("#naps-poster"));
    assert.ok(await page.evaluate(() => {
      const d = document.querySelector("#naps-dialog");
      return d.scrollWidth <= d.clientWidth + 1 && innerWidth >= document.documentElement.scrollWidth;
    }));
    assert.deepEqual(errors, []);
  });
}
