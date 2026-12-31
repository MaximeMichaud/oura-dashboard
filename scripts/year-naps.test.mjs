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

const split = "f;long_sleep;2026-12-31;2026-12-31T07:00:00-05:00;2026-12-31T10:30:00-05:00;11400;";
const allSleep = async (rows, year = 2026, month) => NapTotals.combined(await read(file(rows)), year, month);

test("combined sleep separates the longest main interval, other long sleeps and naps on each Oura date", async () => {
  const rows = [...sample, split, split.replace("f;", "another;"), noon.replace("b;sleep", "g;late_nap")];
  const report = await read(file(rows));
  const y = NapTotals.combined(report, 2026);
  assert.deepEqual([y.count, y.main, y.other, y.naps, y.seconds], [2, 52880, 11400, 4207, 68487]);
  const head = "day,main_sleep_seconds,other_long_sleep_seconds,nap_sleep_seconds,total_sleep_seconds,status\n";
  const december = "2026-12-31,26310,11400,4207,41917,ok\n";
  assert.equal(NapTotals.combinedCsv(y), head + "2026-01-02,26570,,,26570,ok\n" + december);
  assert.equal(NapTotals.combinedCsv(await allSleep([...rows].reverse())), NapTotals.combinedCsv(y));
  assert.equal(NapTotals.combinedCsv(await allSleep(rows, 2026, 12)), head + december);
  assert.equal(NapTotals.combinedCsv(await allSleep(rows, 2027, 1)), head + "2027-01-01,,,2380,2380,ok\n");
  assert.equal((await allSleep(rows, 2026, 2)).dates.length, 0);
  assert.equal(NapTotals.year(report, 2026).seconds, 4207);
  assert.doesNotMatch(JSON.stringify(report), /another|secret|private|T07:00/);
});

test("combined sleep sets the whole date aside, without a partial sum, even across years", async () => {
  for (const [rows, reason] of [
    [[split.replace("T07:00:00", "T06:59:59")], "overlap"],
    [[split, split.replace("11400", "11000")], "conflict"],
    [[split, split.replace("long_sleep", "deleted")], "conflict"],
    [[split.replace("11400", "")], "incomplete"],
    [[noon.replace("1607", "1801")], "incomplete"],
    [[noon.replace("-05:00", "")], "incomplete"],
  ]) {
    for (const order of [[blank, main, ...rows], [blank, main, ...rows].reverse()]) {
      const y = await allSleep(order);
      assert.deepEqual([y.count, y.main, y.other, y.naps, y.seconds], [1, 26570, 0, 0, 26570]);
      assert.equal(NapTotals.combinedCsv(y).split("\n")[2], "2026-12-31,,,,," + reason);
    }
  }
  const collision = late.replace("2027-01-01;", "2026-12-31;").replace("d;", "another;");
  for (const year of [2026, 2027]) {
    const y = await allSleep([main, collision, late], year);
    assert.equal(y.count, 0);
    assert.match(NapTotals.combinedCsv(y), /,,,,,overlap\n$/);
  }
});

test("combined sleep uses elapsed seconds, keeps leap days, and flags dates with over 24 h recorded", async () => {
  const leap = "q;long_sleep;2024-02-29;2024-02-29T00:00:00Z;2024-03-01T00:00:00Z;86400;";
  const plus = "z;sleep;2024-02-29;2024-03-01T00:00:00Z;2024-03-01T01:00:00Z;1;";
  assert.equal((await allSleep([leap], 2024, 2)).seconds, 86400);
  assert.match(NapTotals.combinedCsv(await allSleep([leap, plus], 2024)), /2024-02-29,,,,,over_24h\n$/);
  const dst = "i;sleep;2026-11-01;2026-11-01T01:50:00-04:00;2026-11-01T01:15:00-05:00;1500;";
  assert.equal((await allSleep([dst])).seconds, 1500);
  const noDuration = blank.replace("26570", "");
  assert.match(NapTotals.combinedCsv(await allSleep([noDuration])), /2026-01-02,,,,,incomplete\n$/);
});

const viewer = new URL("../streamlit/year/index.html", import.meta.url);
for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " keeps the report year for a separate sleep subtotal and waits for the original export", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 610 } });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const next = "h;long_sleep;2027-01-01;2026-12-31T22:11:00-05:00;2027-01-01T08:09:00-05:00;26709;";
    const zip = ouraZip({ "App Data/sleepmodel.csv": csv([...sample, split, next]) });
    await page.goto(viewer.href + "?lang=en#sleep-totals");
    await page.check("#reuse-zip");
    await page.setInputFiles("#picker", zip);
    const open = page.locator("#totals-naps");
    await open.waitFor();
    assert.equal(await page.inputValue("#totals-year"), "2027");
    await page.selectOption("#totals-year", "2026");
    const prior = await page.textContent("#totals-sum");
    assert.match(await page.innerText("#totals-oura"), /longest main sleep/);
    await open.press("Enter");
    assert.equal(await page.isVisible("#naps-data"), false);
    assert.match(await page.innerText("#naps-requested"), /2026/);
    await page.setInputFiles("#naps-picker", {
      name: "other.csv", mimeType: "text/csv", buffer: Buffer.from("day,steps\n2026-12-31,10"),
    });
    await page.waitForSelector("#naps-error");
    assert.match(await page.innerText("#naps-requested"), /2026/);
    await page.locator("#naps-reuse").press("Enter");
    await page.waitForSelector("#naps-total");
    assert.equal(await page.inputValue("#naps-year"), "2026");
    assert.match(await page.innerText("#naps-total"), /19\s*h\s*1\s*min\s*27\s*s/);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.querySelector("#naps-requested").textContent === "");
    assert.equal(await page.textContent("#totals-sum"), prior);
    assert.ok(await open.evaluate(e => document.activeElement === e));
    await open.press("Enter");
    await page.setInputFiles("#naps-picker", ouraZip({ "sleep.csv": csv([late]) }));
    await page.waitForSelector("#naps-total");
    assert.match(await page.innerText("#naps-warnings"), /No sleep records for 2026. Showing 2027/);
    assert.doesNotMatch(await page.innerText("#naps-warnings"), /Naps excluded/);
    await page.locator("#naps-poster").press("Enter");
    assert.match(await page.innerText("#poster-caution"), /No sleep records for 2026. Showing 2027/);
    assert.match(await page.innerText("#poster-warning"), /1 \/ 365/);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#poster-caution").textContent);
    await page.locator("#naps-clear").press("Enter");
    assert.equal(await page.textContent("#naps-requested"), "");
    await page.locator("#naps-reuse").press("Enter");
    await page.waitForSelector("#naps-data");
    assert.equal(await page.inputValue("#naps-year"), "2027");
    assert.equal(await page.isVisible("#naps-total"), false);
    await page.keyboard.press("Escape");
    await page.locator("#clear").press("Enter");
    await page.setInputFiles("#picker", {
      name: "my-report.csv", mimeType: "text/csv", buffer: Buffer.from("day,sleep_minutes,viewer_source\n2024-01-08,385,oura"),
    });
    await page.waitForSelector("#results");
    assert.ok(await open.isHidden());
    assert.equal(await page.textContent("#naps-total"), "");
    assert.deepEqual(errors, []);
  });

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
    await open(ouraZip({ "sleepmodel.csv": csv([...sample, split]) }));
    assert.equal(await page.inputValue("#naps-year"), "2027");
    assert.match(await text("summary"), /1 sieste.*39\s*min\s*40\s*s/s);
    await page.selectOption("#naps-year", "2026");
    assert.match(await text("summary"), /2 siestes.*1 jour.*1\s*h\s*10\s*min\s*7\s*s/s);
    assert.match(await text("summary"), /de sommeil\s+Dates avec relevés/);
    const combined = page.locator("#naps-all > summary");
    await combined.press("Enter");
    assert.match(await text("total"), /19\s*h\s*1\s*min\s*27\s*s/);
    await page.selectOption("#naps-period", "12");
    assert.match(await text("total"), /11\s*h\s*38\s*min\s*37\s*s/);
    assert.deepEqual(await page.locator("#naps-total dd").allTextContents(), ["7:18:30", "3:10:00", "1:10:07"]);
    const withNaps = await download("#naps-all-csv", "oura-sleep-with-naps-2026-12.csv");
    assert.equal(withNaps.toString().split("\n")[1], "2026-12-31,26310,11400,4207,41917,ok");
    await page.selectOption("#naps-period", "2");
    assert.match(await text("total"), /Aucun relevé/);
    assert.ok(await page.isHidden("#naps-all-csv"));
    await page.selectOption("#naps-period", "1");
    await page.selectOption("#naps-year", "2027");
    assert.deepEqual(await page.locator("#naps-total dd").allTextContents(), ["–", "–", "0:39:40"]);
    assert.match(await page.locator("#naps-period option:checked").innerText(), /2027/);
    await page.selectOption("#naps-year", "2026");
    await combined.press("Enter");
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
      assert.match(await page.innerText("#poster-warning"), /2026.*2 siestes.*2 \/ 365/);
      assert.ok(await page.isHidden("#poster-caution"));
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
    await page.locator("#naps-poster").press("Enter");
    assert.match(await page.innerText("#poster-caution"), /chevauchement.*possible/i);
    assert.match(await page.innerText("#poster-warning"), /1 \/ 365/);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#poster-caution").textContent);
    assert.match(await page.textContent("#naps-dates tbody th"), /2026-12-31 †/);
    await page.locator("#naps-clear").press("Enter");
    assert.equal(await page.textContent("#naps-warnings"), "");
    // A day to review still counts as a date in the file. Keep it out of the nap count.
    await open(file([noon.replaceAll("2026-12-31", "2024-02-29"),
      late.replaceAll("2026-12-31", "2024-03-15").replace("2027-01-01", "2024-03-16").replaceAll("-05:00", "")]));
    assert.match(await text("summary"), /1 sieste.*2 \/ 366/s);
    await page.locator("#naps-poster").press("Enter");
    assert.match(await page.innerText("#poster-caution"), /Siestes écartées cette année/);
    assert.match(await page.innerText("#poster-warning"), /2024.*1 sieste.*2 \/ 366/);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#poster-caution").textContent);
    await page.locator("#naps-clear").press("Enter");
    await open(file([noon, later.replace("T17:00:00", "T16:59:59")]));
    assert.match(await text("warnings"), /Chevauchements · 2/);
    assert.ok(await page.isHidden("#naps-poster"));
    assert.ok(await page.evaluate(() => {
      const d = document.querySelector("#naps-dialog");
      return d.scrollWidth <= d.clientWidth + 1 && innerWidth >= document.documentElement.scrollWidth;
    }));
    await page.locator("#naps-clear").press("Enter");
    await open(file([main, split.replace("T07:00:00", "T06:59:59")]));
    await combined.press("Enter");
    assert.equal(await page.inputValue("#naps-period"), "0");
    assert.match(await text("total"), /Aucune date retenue/);
    await page.locator("#naps-review-label").press("Enter");
    assert.match(await text("issues"), /2026-12-31 · Chevauchement/);
    const review = await download("#naps-all-csv", "oura-sleep-with-naps-2026.csv");
    assert.equal(review.toString().split("\n")[1], "2026-12-31,,,,,overlap");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#naps-period").options.length);
    for (const id of ["total", "review-label", "issues"]) assert.equal(await page.textContent("#naps-" + id), "");
    assert.deepEqual(errors, []);
  });
}
