import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import playwright from "playwright";
import { OuraYear } from "../web/year/summary.mjs";
import { SleepTotals } from "../web/year/totals.mjs";

const nights = [
  { day: "2026-12-31", sleep: 28803, deep: 4403 },
  { day: "2026-01-01", sleep: 21600, hrv: 48 },
  { day: "2027-01-01", sleep: 25200 },
  { day: "2026-01-31", sleep: 21601, hrv: 63 },
  { day: "2024-02-29", sleep: 1 },
  { day: "2024-03-01", sleep: 86400 },
];

test("rank recorded nights by seconds within the report year and show the most recent tie", () => {
  const ties = [
    ...nights,
    { day: "2026-01-15", sleep: 21600 },
    { day: "2026-08-04", sleep: 28803 },
  ];
  for (const input of [ties, ties.slice().reverse()]) {
    const model = OuraYear.collection({ nights: input });
    const result = year => SleepTotals.highlights(model.byYear.get(year))
      .map(({ day, sleep, recent, kind, count }) => [day, sleep, recent, kind, count]);
    assert.deepEqual(result(2026), [
      ["2026-12-31", 28803, true, "long", 2],
      ["2026-01-15", 21600, false, "short", 2],
    ]);
    assert.deepEqual(result(2024), [
      ["2024-03-01", 86400, true, "long", 1],
      ["2024-02-29", 1, false, "short", 1],
    ]);
    assert.deepEqual(result(2027), [["2027-01-01", 25200, true, "", 1]]);
  }
  const equal = ["2026-01-01", "2026-03-01"].map(day => ({ day, sleep: 19200 }));
  assert.deepEqual(SleepTotals.highlights(equal), [
    { day: "2026-03-01", sleep: 19200, recent: true, kind: "same", count: 2 },
  ]);
  assert.deepEqual(SleepTotals.highlights([...equal, { day: "2026-04-30", sleep: 19199 },
    { day: "2026-05-01", sleep: 19201 }, { day: "2026-05-04", sleep: 19200 }])
    .map(hit => hit.day), ["2026-05-04", "2026-05-01", "2026-04-30"]);
});

test("sum all recorded time asleep in one year, weight by night and keep empty months blank", () => {
  const model = OuraYear.collection({ nights });
  const totals = SleepTotals.summarize(model, 2026);
  assert.equal(totals.count, 3);
  assert.equal(totals.seconds, 72004);
  assert.equal(totals.mean, 24001);
  assert.equal(totals.first, "2026-01-01");
  assert.equal(totals.last, "2026-12-31");
  assert.equal(totals.months.length, 12);
  assert.deepEqual(totals.months[0], { count: 2, seconds: 43201, mean: 21601 });
  assert.deepEqual(totals.months[10], { count: 0, seconds: null, mean: null });
  assert.deepEqual(totals.months[11], { count: 1, seconds: 28803, mean: 28803 });
  const leap = SleepTotals.summarize(model, 2024);
  assert.equal(leap.months[1].seconds, 1);
  assert.equal(leap.months[2].seconds, 86400);
  assert.equal(leap.seconds, 86401);
  assert.equal(leap.mean, 43201);
  assert.equal(SleepTotals.clock(leap.seconds), "24:00:01");
  assert.equal(SleepTotals.clock(1), "0:00:01");
  const lines = SleepTotals.csv(totals).trimEnd().split(/\r?\n/);
  assert.equal(lines.length, 13);
  assert.equal(lines[0], "month,recorded_nights,total_sleep_seconds,mean_sleep_seconds");
  assert.equal(lines[1], "2026-01,2,43201,21601");
  assert.equal(lines[2], "2026-02,0,,");
  assert.equal(lines[12], "2026-12,1,28803,28803");
});

test("monthly averages span the first through last recorded month including years with zero readings", () => {
  const rows = SleepTotals.history(OuraYear.collection({ nights }));
  assert.equal(rows.length, 36);
  assert.deepEqual(rows[0], { month: "2024-02", days: 29, count: 1, seconds: 1, mean: 1 });
  assert.deepEqual(rows[11], { month: "2025-01", days: 31, count: 0, seconds: null, mean: null });
  assert.deepEqual(rows[23], { month: "2026-01", days: 31, count: 2, seconds: 43201, mean: 21601 });
  assert.equal(rows.at(-1).month, "2027-01");
  assert.deepEqual(SleepTotals.history(OuraYear.collection({ nights: [nights[4]] })), rows.slice(0, 1));
});

test("a custom range counts calendar dates, uses measured nights only and respects column choices", () => {
  const en = { t: (a) => a };
  const fr = { t: (_, b) => b };
  const plan = { keys: ["sleep"], rows: [{ sleep: 3601 }, {}, { sleep: 3602 }] };
  const summary = (fmt) => SleepTotals.selection(plan, "2024-02-28", "2024-03-01", fmt).replace(/\s/g, " ");
  assert.equal(summary(en), "2 h 3 s asleep · 1 h 2 s per recorded night · 2 / 3 nights recorded");
  plan.rows.splice(1, 1);
  assert.equal(summary(fr), "2 h 3 s de sommeil · 1 h 2 s par nuit mesurée · 2 / 3 nuits mesurées");
  plan.keys = [];
  assert.equal(summary(en), "");
  plan.keys = ["sleep"];
  plan.rows = [{}];
  assert.equal(summary(en), "No sleep readings · 0 / 3 nights recorded");
  assert.equal(SleepTotals.selection(null, "", "", en), "");
});

test("a full leap year can total 8,784 hours without wrapping to a time of day", () => {
  const nights = Array.from({ length: 366 }, (_, i) => ({
    day: new Date(Date.UTC(2024, 0, i + 1)).toISOString().slice(0, 10), sleep: 86400,
  }));
  const all = SleepTotals.summarize(OuraYear.collection({ nights }), 2024);
  assert.equal(SleepTotals.clock(all.seconds), "8784:00:00");
  assert.equal(all.count, 366);
  assert.equal(all.months[1].count, 29);
  assert.equal(all.mean, 86400);
});

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " manual totals show only the displayed year's nights and average", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({
      offline: true, viewport: { width: 320, height: 568 }, timezoneId: "America/Toronto",
    });
    await page.clock.setFixedTime(new Date("2027-01-03T16:00:00Z"));
    const viewer = new URL("../streamlit/year/index.html", import.meta.url).href;
    await page.goto(viewer + "?lang=en#sleep-totals");
    await page.click("#quick-start");
    const fields = page.locator("#quick-rows input");
    // Skip January 2. Only two of the four entries belong to the new year.
    for (const [i, time] of ["7:12", null, "6:47", "8:00", "9:00"].entries()) {
      if (!time) continue;
      const [hours, minutes] = time.split(":");
      await fields.nth(2 * i).fill(hours);
      await fields.nth(2 * i + 1).fill(minutes);
    }
    await page.click("#quick-view");
    await page.waitForSelector("#manual-unsaved");
    const text = async id => (await page.innerText("#" + id)).replace(/\s+/g, " ");
    assert.equal(await page.inputValue("#year"), "2027");
    assert.equal(await text("sleep-reading"), "Total 13 h 59 min");
    assert.equal(await text("sleep-caption"), "Average 6 h 59 min 30 s");
    assert.equal(await page.isVisible("#other-year"), true);
    await page.click("#other-year");
    assert.equal(await page.inputValue("#year"), "2026");
    assert.equal(await text("sleep-reading"), "Total 17 h");
    assert.equal(await text("sleep-caption"), "Average 8 h 30 min");
    await page.click("#language");
    assert.equal(await text("sleep-caption"), "Moyenne 8 h 30 min");
    await page.selectOption("#year", "2027");
    assert.equal(await text("sleep-caption"), "Moyenne 6 h 59 min 30 s");
    assert.equal(await text("sleep-reading"), "Total 13 h 59 min");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.click("#totals-jump");
    await page.waitForSelector("#totals[open]");
    assert.equal(await text("totals-sum"), "13 h 59 min");
  });

  test(engine + " monthly totals are reachable from the first screen in both languages", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 360, height: 640 } });
    const viewer = new URL("../streamlit/year/index.html", import.meta.url).href;
    await page.goto(viewer + "?lang=en");
    const shortcut = page.locator('#start-year a[href="#sleep-totals"]');
    assert.equal(await shortcut.count(), 1);
    for (const label of [/month/i, /mois/i]) {
      assert.match(await shortcut.innerText(), label);
      const bounds = await shortcut.boundingBox();
      assert.ok(bounds.y > 0 && bounds.y + bounds.height <= 640);
      await shortcut.press("Enter");
      await page.waitForSelector("#start-totals");
      assert.equal(await page.evaluate(() => document.activeElement.id), "choose");
      await page.goBack();
      await page.waitForSelector("#start-year");
      await page.click("#language");
    }
    await shortcut.click();
    await page.waitForSelector("#start-totals");
    const file = Buffer.from("day;type;total_sleep_duration\n2026-12-31;long_sleep;25200\n");
    await page.setInputFiles("#picker", { name: "sleepmodel.csv", mimeType: "text/csv", buffer: file });
    await page.waitForSelector("#totals[open]");
    assert.equal(await page.inputValue("#totals-year"), "2026");
    assert.equal(await page.innerText("#totals-sum"), "7 h");
  });

  test(engine + " totals follow the year, stay independent of zoom and reveal only aggregates on the card", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 640 } });
    const errors = [];
    page.setDefaultTimeout(7100);
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("request", (r) => { if (!/^(file|data|blob):/.test(r.url())) errors.push(r.url()); });
    const viewer = new URL("../streamlit/year/index.html", import.meta.url).href;
    await page.goto(viewer + "?lang=en#sleep-totals");
    const upload = async (rows) => {
      const csv = ["day;type;total_sleep_duration;average_hrv;id", ...rows.map((r, i) =>
        [r.day, "long_sleep", r.sleep, r.hrv ?? "", "secret-" + i].join(";"))].join("\n");
      await page.setInputFiles("#picker", { name: "private.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
      await page.waitForSelector("#totals[open]");
    };
    const download = async (id) => {
      const promise = page.waitForEvent("download");
      await page.click(id);
      const item = await promise;
      return [item.suggestedFilename(), await readFile(await item.path())];
    };
    await upload(nights);
    assert.equal(await page.inputValue("#totals-year"), "2027");
    const readings = page.locator("#night-picks button");
    assert.equal(await readings.count(), 1);
    assert.match(await readings.first().innerText(), /7:00:00/);
    await page.selectOption("#totals-year", "2026");
    assert.equal(await page.inputValue("#year"), "2026");
    assert.equal(await readings.count(), 2);
    assert.match(await readings.first().innerText(), /8:00:03/);
    assert.deepEqual(await readings.locator("time").evaluateAll(list => list.map(date => date.dateTime)),
      ["2026-12-31", "2026-01-01"]);
    assert.match(await readings.last().innerText(), /6:00:00/);
    assert.equal(await page.innerText("#totals-sum"), "20 h 4 s");
    assert.equal(await page.innerText("#totals-mean"), "6 h 40 min 1 s");
    await page.locator("#totals-history").press("Enter");
    const months = page.locator("#months-list tr");
    assert.equal(await months.count(), 36);
    assert.deepEqual(await months.first().locator("td").allTextContents(), ["1/31", "7:00:00"]);
    assert.deepEqual(await months.nth(12).locator("td").allTextContents(), ["2/31", "6:00:01"]);
    assert.deepEqual(await months.nth(24).locator("td").allTextContents(), ["0/31", "–"]);
    const [historyName, historyBytes] = await download("#months-file");
    assert.equal(historyName, "oura-sleep-months-all.csv");
    const history = historyBytes.toString().trimEnd().split("\r\n");
    assert.equal(history.length, 37);
    assert.equal(history[1], "2024-02,1,1,1");
    assert.equal(history[12], "2025-01,0,,");
    assert.equal(history[24], "2026-01,2,43201,21601");
    assert.equal(history.at(-1), "2027-01,1,25200,25200");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#months-list tr") && !document.querySelector("#months-file").onclick);
    assert.equal(await page.evaluate(() => document.activeElement.id), "totals-history");
    assert.equal(await page.inputValue("#year"), "2026");
    await page.locator("#totals-range").press("Enter");
    const recap = async () => (await page.innerText("#sheet-sleep-sum")).replace(/\s/g, " ");
    assert.equal(await recap(), "20 h 4 s asleep · 6 h 40 min 1 s per recorded night · 3 / 365 nights recorded");
    await page.fill("#sheet-first", "2026-12-30");
    await page.fill("#sheet-last", "2027-01-01");
    assert.equal(await recap(), "15 h 3 s asleep · 7 h 30 min 2 s per recorded night · 2 / 3 nights recorded");
    await page.uncheck("#sheet-sleep");
    assert.ok(await page.isVisible("#sheet-sleep-guide"));
    assert.equal(await page.textContent("#sheet-sleep-sum"), "");
    await page.check("#sheet-sleep");
    await page.fill("#sheet-last", "2026-12-29");
    assert.ok(await page.isHidden("#sheet-sleep-sum"));
    await page.fill("#sheet-last", "2026-12-30");
    assert.equal(await page.textContent("#sheet-sleep-sum"), "");
    await page.selectOption("#sheet-month", "2024-02");
    assert.equal(await recap(), "1 s asleep · 1 s per recorded night · 1 / 29 nights recorded");
    for (const [days, start] of [[7, "2026-12-26"], [30, "2026-12-03"]]) {
      await page.click("#sheet-" + days);
      assert.equal(await page.inputValue("#sheet-first"), start);
      assert.equal(await page.inputValue("#sheet-last"), "2027-01-01");
      assert.equal(await page.inputValue("#sheet-month"), "");
      assert.equal(await recap(), "15 h 3 s asleep · 7 h 30 min 2 s per recorded night · 2 / " + days + " nights recorded");
    }
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#sheet-sleep-sum").textContent);
    assert.equal(await page.innerText("#totals-sum"), "20 h 4 s");
    assert.equal(await page.locator("#totals-rows tr").count(), 12);
    assert.deepEqual(await page.locator("#totals-rows tr").nth(1).locator("td").allTextContents(), ["0", "–", "–"]);
    await page.getByRole("button", { name: "HRV", exact: true }).first().click();
    await page.selectOption("#scope", "0");
    assert.equal(await page.innerText("#totals-sum"), "20 h 4 s");
    await page.click("#language");
    assert.match(await page.innerText("#totals"), /janvier/i);
    await readings.first().press("Enter");
    assert.equal(await page.inputValue("#date"), "2026-12-31");
    assert.equal(await page.inputValue("#scope"), "11");
    assert.match(await page.innerText("#selected"), /Sommeil/);
    assert.equal(await page.evaluate(() => document.activeElement.id), "date");
    await readings.last().click();
    assert.equal(await page.inputValue("#date"), "2026-01-01");
    const [name, bytes] = await download("#totals-csv");
    assert.equal(name, "oura-sleep-months-2026.csv");
    assert.equal(bytes.toString(), SleepTotals.csv(SleepTotals.summarize(OuraYear.collection({ nights }), 2026)));
    await page.evaluate(() => {
      const draw = CanvasRenderingContext2D.prototype.fillText;
      window.cardLabels = [];
      CanvasRenderingContext2D.prototype.fillText = function (...args) {
        if (this.canvas.id === "print") window.cardLabels.push(args[0]);
        return draw.apply(this, args);
      };
    });
    const labels = () => page.evaluate(() => window.cardLabels.splice(0));
    const card = async (warning = /moyenne/) => {
      await page.click("#totals-poster");
      assert.ok(await page.isHidden("#detailed"));
      assert.match(await page.innerText("#poster-warning"), warning);
      const [filename, image] = await download("#save-poster");
      assert.equal(filename, "oura-sleep-totals-2026.png");
      assert.equal(image.readUInt32BE(16), 1600);
      assert.equal(image.readUInt32BE(20), 2000);
      await page.keyboard.press("Escape");
      return image;
    };
    const first = await card();
    const ours = await labels();
    assert.equal(ours[0], "OURA DASHBOARD");
    assert.ok(ours.includes("3 nuits sur 365"));
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    await page.setViewportSize({ width: 1160, height: 810 });
    assert.ok(await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
      return document.documentElement.scrollWidth <= innerWidth;
    }), "both columns fit or stack with an enlarged root font");
    await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
    await page.setViewportSize({ width: 320, height: 640 });
    await page.click("#clear");
    assert.equal(await page.innerText("#totals-rows"), "");
    assert.equal(await readings.count(), 0);
    assert.doesNotMatch(await page.textContent("#totals"), /20\s*h|2026|6\s*h 40/);
    await upload([{ day: "2026-07-01", sleep: 20001 }, { day: "2026-07-02", sleep: 20000 },
      { day: "2026-07-08", sleep: 32003 }]);
    // A different distribution with the very same count and sum must give the exact same PNG.
    assert.ok((await card()).equals(first));
    await page.click("#clear");
    const saved = await readFile(new URL("../streamlit/year/index.html", import.meta.url), "utf8");
    await labels();
    for (const [source, top, warning] of [
      ["apple-health", "APPLE SANTÉ · ESTIMATION", /estimation/i],
      ["manual", "SAISIE MANUELLE", /saisie manuelle/i],
    ]) {
      const report = source === "manual"
        ? { source, nights: [{ day: "2026-06-01", sleep: 25200 }] }
        : { source, device: "watch", nights: [
            { day: "2026-06-01", sleep: 25001 }, { day: "2026-07-01", sleep: 23000 }, { day: "2026-07-02", sleep: 24003 },
          ] };
      const encoded = Buffer.from(JSON.stringify(report)).toString("base64");
      await page.setInputFiles("#picker", {
        name: "private-report.html", mimeType: "text/html",
        buffer: Buffer.from(saved.replace("<!--OURA_YEAR_DATA-->", '<template id="oura-year-data">' + encoded + '</template>')),
      });
      await page.waitForSelector("#stored");
      if (source === "apple-health") {
        // Read the Apple Health notice before jumping to the totals.
        assert.ok(await page.isVisible("#apple-report"));
        assert.equal(await page.locator("#totals").evaluate((el) => el.open), false);
      }
      await page.click("#totals-jump");
      assert.equal((await card(warning)).equals(first), false);
      const drawn = await labels();
      assert.equal(drawn[0], top);
      if (source === "apple-health") assert.deepEqual(drawn.slice(1), ours.slice(1));
      else assert.ok(drawn.includes("1 nuit sur 365"));
      await page.click("#clear");
    }
    await upload([{ day: "2026-07-01", sleep: 1000 }]);
    assert.equal((await card()).equals(first), false);
    assert.deepEqual(errors, []);
  });
}
