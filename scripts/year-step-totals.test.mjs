import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import playwright from "playwright";
import { StepTotals } from "../web/year/step-totals.mjs";
import { OuraRecords } from "../web/year/records.mjs";
import { OuraArchive } from "../web/year/archive.mjs";
import { ouraZip } from "./year-fixtures.mjs";

const csv = [
  "day;steps;non_wear_time;score;comment",
  "2024-02-29;529;20;40;private",
  "2025-12-31;700;0;37;private",
  "2026-01-01;8;0;70;private",
  "2026-01-02;0;300;40;private",
  "2026-01-03;0;;78;private",
  "2026-02-28;600;0;70;private",
  "2026-02-28;700;0;70;private",
  "2026-03-01;200;86400;60;private",
  "2026-12-31;1001;0;70;private",
  "2026-12-31;1001;0;70;private",
  "2027-01-01;0;0;45;private",
  "2027-01-02;123;90000.5;53;private",
].join("\n");
const asZip = (entries) => new File([ouraZip(entries).buffer], "export.zip");
const file = (str, name = "dailyactivity.csv") => new File([str], name);
const read = (input, archive = OuraArchive) => StepTotals.read([input], archive, OuraRecords);

test("step checks keep all facts for dates left blank after reconciling the file", async () => {
  const rows = [
    "2026-12-28,0,", "2026-12-28,80,0", "2026-12-28,?,",
    "2026-12-29,0,", "2026-12-29,,", "2026-12-29,0,10",
    "2026-12-30,,", "2026-12-30,,", "2026-12-31,0,", "2026-12-31,-1,",
    "2027-01-01,400,0", "2027-01-01,0,86400", "2027-01-01,invalid,0",
    "2027-01-02,18,20", "2027-01-02,19,20", "2027-01-03,,90000.5",
    "2027-01-04,120,0", "2027-01-04,0,0,extra", "2027-02-31,12,19",
  ];
  const days = (...dates) => new Set(dates);
  for (const order of [rows, rows.toReversed(), [...rows.slice(4), ...rows.slice(0, 4)]]) {
    const data = ["day,steps,non_wear_time", ...order].join("\n");
    const report = await read(file(data));
    assert.deepEqual(report.gaps, {
      blank: days("2026-12-30", "2027-01-03"),
      zero: days("2026-12-31"),
      invalid: days("2026-12-31", "2027-01-01"),
      conflict: days("2027-01-01", "2027-01-02"),
      off: days("2027-01-01", "2027-01-03"),
      unplaced: 2,
    });
    assert.deepEqual(report.total, { sum: 200, count: 3, first: "2026-12-28", last: "2027-01-04" });
    assert.equal((await OuraRecords.daily(file(data), "steps")).gaps, undefined);
    const zipped = await read(asZip({ "dailyactivity.csv": data }));
    assert.deepEqual(zipped.gaps, report.gaps);
  }
});

test("Monday weeks include all seven dates even across New Year, missing weeks and zero readings", async () => {
  const weeks = StepTotals.weeks(await read(file(csv)));
  assert.equal(weeks[0].first, "2024-02-26");
  assert.equal(weeks[0].last, "2024-03-03");
  assert.equal(weeks[0].sum, 529);
  assert.equal(weeks[0].mean, 529);
  const turn = weeks.find(w => w.first === "2025-12-29");
  assert.deepEqual(turn, {
    first: "2025-12-29", last: "2026-01-04", count: 3, sum: 708, mean: 236,
    values: [null, null, 700, 8, 0, null, null],
  });
  const out = StepTotals.weekCSV(weeks).trimEnd().split("\n");
  assert.equal(out.length, 150);
  assert.equal(out[0], "week_start,week_end,days_with_steps,steps,mean_steps_per_measured_day,mon,tue,wed,thu,fri,sat,sun");
  assert.ok(out.includes("2026-02-23,2026-03-01,0,,,,,,,,,"));
  assert.equal(out.at(-1), "2026-12-28,2027-01-03,2,1001,501,,,,1001,0,,");
  const zero = StepTotals.weeks(await read(file("day,steps,non_wear_time\n2026-03-08,0,10")));
  assert.deepEqual([zero[0].count, zero[0].sum, zero[0].mean], [1, 0, 0]);
});

test("step totals use activity dates, including leap day, and keep zero distinct from no reading", async () => {
  for (const input of [file(csv), asZip({ "dailyactivity.csv": csv }), file(csv, "DAILYACTIVITY_2024-02-29_2027-01-02.csv")]) {
    const report = await read(input);
    assert.deepEqual(report.years, [2027, 2026, 2025, 2024]);
    assert.deepEqual(report.total, { sum: 2238, count: 6, first: "2024-02-29", last: "2027-01-01" });
    assert.deepEqual([report.offDays, report.skipped, report.conflicts], [2, 1, 1]);
    const year = StepTotals.year(report, 2026);
    assert.equal(year.months.length, 12);
    assert.deepEqual([year.sum, year.count, year.mean], [1009, 3, 336]);
    assert.deepEqual(year.months[0], { month: "2026-01", days: 31, count: 2, sum: 8, mean: 4 });
    assert.deepEqual(year.months[1], { month: "2026-02", days: 28, count: 0, sum: null, mean: null });
    assert.deepEqual(year.months[11], { month: "2026-12", days: 31, count: 1, sum: 1001, mean: 1001 });
    assert.equal(StepTotals.year(report, 2024).months[1].days, 29);
    assert.equal(StepTotals.year(report, 2027).mean, 0);
    assert.equal(StepTotals.year(report, 2027).sum, 0);
    assert.equal(StepTotals.year(report, 2028), null);
    const rows = StepTotals.csv(year).trimEnd().split("\n");
    assert.equal(rows.length, 13);
    assert.deepEqual(rows.slice(0, 3), ["month,days_in_month,days_with_steps,steps,mean_steps_per_measured_day", "2026-01,31,2,8,4", "2026-02,28,0,,"]);
    assert.equal(rows.at(-1), "2026-12,31,1,1001,1001");
  }
});

test("only the activity CSV is decompressed, each date counts once and means use daily readings", async () => {
  const data = "day,steps\n2026-01-03,1\n2026-01-02,10\n2026-02-01,24\n2026-01-02,10";
  const z = { ...OuraArchive, dayFiles: async () => new Map([
    ["sleepmodel.csv", () => assert.fail("opening sleep")],
    ["dailysleep.csv", () => assert.fail("opening scores")],
    ["dailyactivity.csv", () => file(data)],
  ]) };
  const report = await read(file("", "export.zip"), z);
  const year = StepTotals.year(report, 2026);
  assert.deepEqual([year.months[0].mean, year.months[1].mean, year.mean], [6, 24, 12]);
  assert.deepEqual([report.total.first, report.total.last], ["2026-01-02", "2026-02-01"]);
});

test("invalid activity files and ambiguous archives cannot produce a misleading zero", async () => {
  await assert.rejects(read(asZip({ "dailysleep.csv": "day;score" })), { code: "MISSING" });
  await assert.rejects(read(file("day;score\n2026-01-01;66")), { code: "NO_STEPS" });
  await assert.rejects(read(file("day;steps;non_wear_time\n2026-01-01;0;86400")), { code: "EMPTY" });
  await assert.rejects(read(file("day,steps\n2026-01-01,700", "sleepmodel.csv")), { code: "SELECTION" });
  await assert.rejects(read(asZip({ "dailyactivity.csv": csv, "dailyactivity_2025-01-01_2027-01-02.csv": csv })),
    { code: "AMBIGUOUS", duplicate: "dailyactivity.csv" });
  await assert.rejects(StepTotals.read([file(csv), file(csv)], OuraArchive, OuraRecords), { code: "SELECTION" });
  await assert.rejects(read(file("day,steps\n2026-01-01,3,000")), { code: "EMPTY" });
  const high = "day,steps\n" + Array.from({length: 10}, (_, i) => "2026-01-" + (10 + i) + ",999999999999999").join("\n");
  await assert.rejects(read(file(high)), { code: "UNSAFE" });
});

const viewer = new URL("../streamlit/year/index.html", import.meta.url);
const site = "https://maximemichaud.github.io/oura-dashboard/";
for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " explains an entirely blank step history without exporting a zero or keeping the dates on retry", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 625 } });
    page.setDefaultTimeout(5000);
    await page.goto(viewer.href + "?lang=fr#step-totals");
    const checks = page.locator("#steps-checks"), error = page.locator("#steps-error");
    const open = data => page.setInputFiles("#steps-picker", ouraZip({ "dailyactivity.csv": data }));
    const header = "day;steps;non_wear_time\n";
    await open(header + "2026-01-08;0;86400\n2026-01-09;0;");
    await error.waitFor();
    assert.match(await error.innerText(), /Aucun relevé/);
    assert.ok(await checks.isVisible());
    assert.ok(await page.locator("#steps-data").isHidden());
    await error.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.parentElement.id), "steps-checks");
    await page.keyboard.press("Enter");
    assert.match(await checks.innerText(), /Non-port.*2026-01-08.*Zéro sans port confirmé.*2026-01-09/s);
    await open("day;score\n2026-01-10;83");
    await page.waitForFunction(() => document.getElementById("steps-error").textContent.includes("colonne steps"));
    assert.equal(await checks.locator("time").count(), 0);
    assert.ok(await checks.isHidden());
    await open(header + "2026-01-11;;0");
    await checks.waitFor();
    assert.equal(await checks.evaluate(d => d.open), false);
    // Enlarge text while the picker is open, before the results have a layout.
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await open(header + "2027-02-12;0;3\n2027-02-13;?;");
    await page.locator("#steps-data").waitFor();
    assert.equal(await page.innerText("#steps-summary strong"), "0 pas");
    assert.ok(await page.isVisible("#steps-list"));
    assert.ok(await page.locator("#steps-dialog").evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    assert.equal(await checks.evaluate(d => d.closest("#steps-data")?.id), "steps-data");
    assert.deepEqual(await checks.locator("time").allTextContents(), ["2027-02-13"]);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#steps-facts time"));
  });

  test(engine + " keeps the checks for one date together across pages, outside the measured years too", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 605 } });
    page.setDefaultTimeout(6000);
    await page.goto(viewer.href + "?lang=en#step-totals");
    const range = page.locator("#steps-check-range");
    const dates = page.locator("#steps-facts time");
    const days = Array.from({ length: 81 }, (_, i) => new Date(Date.UTC(2025, 11, 31 + i)).toISOString().slice(0, 10));
    for (const size of [1, 40, 41, 80, 81]) {
      const lines = days.slice(0, size).flatMap(day => [day + ",0,", day + ",bad,0"]);
      await page.setInputFiles("#steps-picker", ouraZip({
        "dailyactivity.csv": ["day,steps,non_wear_time", ...lines, "2026-12-31,1,0"].join("\n"),
      }));
      const details = page.locator("#steps-checks");
      await details.waitFor();
      assert.equal(await details.evaluate(d => d.open), false);
      await details.locator("summary").press("Enter");
      await dates.first().waitFor();
      assert.equal(await range.isVisible(), size > 40);
      assert.equal(await range.locator("option").count(), Math.ceil(size / 40));
      for (let end = size; end > 0; end -= 40) {
        if (end !== size) await range.selectOption(String(end));
        const group = days.slice(Math.max(0, end - 40), end);
        assert.deepEqual(await dates.allTextContents(), group.concat(group));
        assert.ok(await page.locator("#steps-dialog").evaluate(d => d.scrollWidth <= d.clientWidth + 1));
      }
      await page.locator("#steps-clear").press("Enter");
      assert.equal(await details.evaluate(d => d.open), false);
      assert.equal(await dates.count(), 0);
      assert.equal(await range.locator("option").count(), 0);
    }
  });

  test(engine + " step cards use just the selected period, number of days and totals", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 360, height: 680 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => {
      Object.defineProperties(navigator, {
        canShare: { value: () => true },
        share: { value: async ({ files, ...rest }) => {
          const image = files[0];
          window.sent = {
            count: files.length, rest, name: image.name, type: image.type,
            same: await new Promise(resolve => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result === document.getElementById("print").toDataURL());
              reader.readAsDataURL(image);
            }),
          };
        } },
      });
    });
    await page.goto(viewer.href + "?lang=en#step-totals");
    const open = async data => {
      await page.setInputFiles("#steps-picker", { name: "dailyactivity.csv", mimeType: "text/csv", buffer: Buffer.from(data) });
      await page.waitForSelector("#steps-data");
      await page.selectOption("#steps-year", "2026");
      await page.locator("#steps-poster").press("Enter");
      await page.waitForSelector("#poster-dialog[open]");
    };
    const download = async name => {
      const saved = page.waitForEvent("download");
      await page.locator("#save-poster").press("Enter");
      const file = await saved;
      assert.equal(file.suggestedFilename(), name);
      const bytes = await readFile(await file.path());
      assert.equal(bytes.readUInt32BE(16), 1600);
      assert.equal(bytes.readUInt32BE(20), 2000);
      return bytes;
    };
    const period = page.locator("#poster-period");
    await open(csv);
    assert.deepEqual(await period.locator("option").allTextContents(), ["2026", "All years", "January 2026", "December 2026"]);
    assert.ok(await page.isHidden("#detailed"));
    assert.match(await page.innerText("#poster-warning"), /1,009 steps.*3.*365.*336 steps/);
    const year = await download("oura-steps-2026.png");
    await period.selectOption("all");
    const history = await page.innerText("#poster-warning");
    assert.match(history, /All years.*2,238 steps.*6 \/ 1,038 days recorded.*373 steps\/day/);
    assert.doesNotMatch(history, /2024|2027|February|January|private/);
    const all = await download("oura-steps-all.png");
    assert.ok(!all.equals(year));
    await period.selectOption("2026-01");
    const jan = await download("oura-steps-2026-01.png");
    assert.ok(!jan.equals(year));
    assert.match(await page.innerText("#poster-warning"), /8 steps.*2.*31.*4 steps/);
    await page.locator("#share-poster").press("Enter");
    await page.waitForFunction(() => window.sent);
    assert.deepEqual(await page.evaluate(() => window.sent), {
      count: 1, rest: {}, type: "image/png", name: "oura-steps-2026-01.png", same: true,
    });
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#poster-period").options.length);
    assert.equal(await page.textContent("#poster-warning"), "");
    assert.equal(await page.evaluate(() => {
      const c = document.getElementById("print");
      return c.getContext("2d").getImageData(8, 8, 1, 1).data[1];
    }), 0);
    await page.locator("#steps-clear").press("Enter");
    // Same aggregates, different dates, counts on those dates and completely different other months.
    await open("day;steps\n2026-01-11;1\n2026-01-19;7\n2026-04-01;50000");
    assert.equal(await period.inputValue(), "2026");
    assert.equal(await period.locator("option[value=all]").count(), 0);
    await period.selectOption("2026-01");
    assert.deepEqual(await download("oura-steps-2026-01.png"), jan);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#poster-period").options.length);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#steps-year").options.length);
    assert.doesNotMatch(await page.textContent("#poster-dialog"), /2026|January|April|50000/);
    assert.deepEqual(errors, []);
  });

  test(engine + " can check steps without sleep, switch years and share only the empty tool", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, hasTouch: true, viewport: { width: 320, height: 640 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => { if (!/^(?:file|blob|data):/.test(r.url())) errors.push(r.url()); });
    await page.addInitScript(() => {
      window.shared = [];
      Object.defineProperties(navigator, {
        canShare: { value: () => true },
        share: { value: async data => window.shared.push(data) },
        clipboard: { value: { writeText: async text => window.shared.push(text) } },
      });
    });
    await page.goto(viewer.href + "?lang=fr&private=value#step-totals");
    await page.waitForSelector("#steps-dialog[open]");
    await page.locator("#steps-help summary").press("Enter");
    assert.equal(await page.locator("#steps-help a").getAttribute("href"), "https://membership.ouraring.com/");
    assert.equal(await page.isVisible("#steps-choose"), true);
    await page.setInputFiles("#steps-picker", ouraZip({ "dailysleep.csv": "day,score\n2025-01-01,66" }));
    await page.waitForSelector("#steps-error");
    assert.match(await page.innerText("#steps-error"), /absent/);
    await page.setInputFiles("#steps-picker", {
      name: "dailyactivity (1).csv", mimeType: "text/csv", buffer: Buffer.from(csv),
    });
    await page.waitForFunction(() => document.getElementById("steps-error").textContent.includes("numéro de copie"));
    const upload = { name: "private.zip", mimeType: "application/zip", buffer: ouraZip({ "dailyactivity.csv": csv }).buffer };
    await page.setInputFiles("#steps-picker", upload);
    await page.waitForSelector("#steps-data");
    assert.equal(await page.inputValue("#steps-year"), "2027");
    assert.equal(await page.innerText("#steps-summary strong"), "0 pas");
    assert.match(await page.innerText("#steps-warnings"), /non-port · 2.*conflit · 1.*inutilisables · 1.*à la fois/);
    const totals = async () => page.locator("#steps-months tbody td:nth-child(3)").allTextContents();
    assert.equal((await totals())[0], "0");
    await page.selectOption("#steps-year", "2026");
    assert.deepEqual((await totals()).slice(0, 3), ["8", "–", "–"]);
    assert.match(await page.innerText("#steps-summary span"), /3 jours · 336 pas/);
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    assert.ok(await page.isVisible("#steps-list"));
    assert.ok(await page.isHidden("#steps-months"));
    const compact = page.locator("#steps-list li");
    assert.equal(await compact.count(), 12);
    assert.match(await compact.nth(0).innerText(), /janvier\s+8 pas · 2\/31 jours · 4 pas\/jour/i);
    assert.match(await compact.nth(1).innerText(), /février\s+– · 0\/28 jours$/i);
    assert.ok(await page.locator("#steps-dialog").evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    await page.selectOption("#steps-year", "2027");
    assert.match(await compact.first().innerText(), /janvier\s+0 pas · 1\/31 jours · 0 pas\/jour/i);
    await page.selectOption("#steps-year", "2026");
    const checks = page.locator("#steps-checks");
    await checks.locator("summary").press("Enter");
    const facts = page.locator("#steps-facts");
    assert.match(await facts.innerText(), /non-port.*2026-03-01.*2027-01-02/i);
    assert.match(await facts.innerText(), /conflit.*2026-02-28/i);
    assert.match(await facts.innerText(), /zéro.*2026-01-03/i);
    assert.doesNotMatch(await facts.innerText(), /2026-01-02|2027-01-01|private/);
    assert.ok(await page.locator("#steps-dialog").evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    const pane = page.locator("#steps-weeks");
    assert.equal(await pane.count(), 1);
    await pane.locator(":scope > summary").press("Enter");
    const weeks = page.locator("#steps-rows details");
    await weeks.first().waitFor();
    assert.equal(await weeks.count(), 8);
    assert.match(await weeks.first().innerText(), /2026.*2027/s);
    assert.match(await weeks.first().innerText(), /1\s?001 pas.*2\/7 jours.*501 pas\/jour/s);
    await weeks.first().locator("summary").press("Enter");
    const seven = weeks.first().locator("li");
    assert.equal(await seven.count(), 7);
    assert.match(await seven.nth(4).innerText(), /ven.*1.*janv.*\s0$/is);
    assert.match(await seven.nth(5).innerText(), /sam.*2.*janv.*–$/is);
    assert.ok(await page.locator("#steps-dialog").evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    await page.selectOption("#steps-block", { index: 18 });
    assert.equal(await weeks.count(), 5);
    assert.match(await weeks.last().innerText(), /529 pas/);
    const weekly = page.waitForEvent("download");
    await page.locator("#steps-week-csv").press("Enter");
    const exported = await weekly;
    assert.equal(exported.suggestedFilename(), "oura-steps-weekly.csv");
    assert.equal(await readFile(await exported.path(), "utf8"), StepTotals.weekCSV(StepTotals.weeks(await read(file(csv)))));
    assert.equal(await page.inputValue("#steps-year"), "2026");
    await page.evaluate(() => { document.documentElement.style.removeProperty("font-size"); });
    assert.ok(await page.locator("#steps-dialog").evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    const download = page.waitForEvent("download");
    await page.locator("#steps-csv").press("Enter");
    const result = await download;
    assert.equal(result.suggestedFilename(), "oura-steps-2026.csv");
    const output = await readFile(await result.path(), "utf8");
    assert.match(output, /2026-12,31,1,1001,1001\n$/);
    assert.doesNotMatch(output, /2024|2025|2027|private|score|comment/);
    await page.locator("#steps-copy").press("Enter");
    await page.locator("#steps-share").press("Enter");
    assert.deepEqual(await page.evaluate(() => window.shared), [site + "#step-totals", { url: site + "#step-totals" }]);
    await page.locator("#steps-clear").press("Enter");
    assert.equal(await page.locator("#steps-months tbody tr").count(), 0);
    assert.equal(await compact.count(), 0);
    assert.equal(await weeks.count(), 0);
    assert.equal(await page.locator("#steps-block option").count(), 0);
    assert.equal(await facts.textContent(), "");
    assert.equal(await page.locator("#steps-dialog details[open]").count(), 0);
    assert.doesNotMatch(await page.textContent("#steps-dialog"), /202[4567]|private/);
    await page.setInputFiles("#steps-picker", {
      name: "dailyactivity.csv", mimeType: "text/csv", buffer: Buffer.from("day,steps\n2028-06-01,999"),
    });
    await page.waitForSelector("#steps-data");
    assert.equal(await page.innerText("#steps-summary strong"), "999 pas");
    assert.ok(await checks.isHidden());
    assert.equal(await page.locator("#steps-year option").count(), 1);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#steps-year").options.length);
    assert.doesNotMatch(await page.textContent("#steps-dialog"), /2028|999/);

    await page.goto(viewer.href + "?lang=en#daily-csv");
    await page.waitForSelector("#days-dialog[open]");
    await page.setInputFiles("#days-picker", upload);
    await page.waitForSelector("#days-data");
    await page.fill("#days-first", "2026-12-31");
    await page.selectOption("#days-format", "semicolon");
    await page.locator("#days-step-totals").press("Enter");
    await page.waitForSelector("#steps-dialog[open]");
    assert.equal(await page.isHidden("#steps-clear"), true);
    assert.match(await page.innerText("#steps-history"), /2,238 steps/);
    await page.selectOption("#steps-year", "2024");
    assert.equal(await page.innerText("#steps-summary strong"), "529 steps");
    await page.locator("#steps-return").press("Enter");
    await page.waitForFunction(() => !document.querySelector("#steps-year").options.length);
    assert.equal(await page.inputValue("#days-format"), "semicolon");
    assert.equal(await page.inputValue("#days-first"), "2026-12-31");
    await page.locator("#days-clear").press("Enter");
    assert.equal(await page.isHidden("#days-step-totals"), true);
    assert.deepEqual(errors, []);
  });
}
