import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import playwright from "playwright";
import { ouraZip } from "./year-fixtures.mjs";

const root = new URL("../streamlit/year/", import.meta.url);
const guides = ["oura-export-files/", "fr/fichiers-export-oura/"];
const files = {
  "sleepmodel.csv": [
    "day;type;total_sleep_duration;average_heart_rate;average_hrv",
    "2026-12-31;long_sleep;21600;73;41",
    "2027-01-01;long_sleep;25200;74;42",
    "2027-01-02;long_sleep;28800;75;43",
  ].join("\n"),
  "dailyactivity.csv": "day;steps;score\n2026-12-31;12567;85\n2027-01-01;4987;76",
  "dailysleep.csv": "day,score\n2027-01-01,92",
  "dailyreadiness.csv": "day,score\n2027-01-01,81",
  "dailystress.csv": "day;stress_high;recovery_high\n2026-12-31;1800;0",
  "dailyspo2.csv": 'day;spo2_percentage\n2027-01-01;"{""average"":98.2}"',
  "workout.csv": "day,activity,start_datetime,end_datetime\n2026-12-31,yoga,2026-12-31T23:30:00-05:00,2027-01-01T00:30:00-05:00",
  "heartrate.csv": "timestamp,bpm,source\n2026-12-31T23:45:00Z,66,awake",
  "tag.csv": 'day,tags\n2026-12-30,"[""00000000-0000-4000-8000-000000000001""]"',
  "customtagtype.csv": "id,name\n00000000-0000-4000-8000-000000000001,PrivateLabel",
  "enhancedtag.csv": "start_day,tag_type_code,custom_name\n2026-12-31,custom,PrivateTag",
};

async function csv(page, button) {
  const [download] = await Promise.all([page.waitForEvent("download"), page.click(button)]);
  const [keys, ...lines] = (await readFile(await download.path(), "utf8")).trim().split(/\r?\n/);
  return lines.map(line => {
    const values = line.split(",");
    return Object.fromEntries(keys.split(",").map((key, i) => [key, values[i]]));
  });
}

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " looks up public ZIP fields offline with or without scripts", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 620 } });
    const plain = await browser.newPage({ offline: true, javaScriptEnabled: false });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => { if (!r.url().startsWith("file:")) errors.push(r.url()); });
    for (const path of guides) {
      const url = new URL(path + "index.html", root);
      await plain.goto(url.href);
      assert.ok(await plain.isHidden("#field-search"));
      assert.deepEqual((await plain.locator(".export-file h2").allTextContents()).sort(), Object.keys(files).sort());
      assert.equal(await plain.locator("#file-index a").count(), Object.keys(files).length);
      await page.goto(url.href);
      const input = page.locator("#field-name");
      const results = page.locator("#field-matches a");
      const lookup = async (text, expected) => {
        await input.fill(text);
        assert.deepEqual(await results.evaluateAll(links => links.map(a => a.hash.slice(1)).sort()), expected.sort(), text);
        assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
      };
      await lookup("movement_30_sec", ["sleepmodel-movement_30_sec"]);
      await lookup("sleepmodel.csv movement", ["sleepmodel-movement_30_sec"]);
      await lookup("mouvements", ["sleepmodel-movement_30_sec"]);
      await lookup("average_heart_rate", ["sleepmodel-average_heart_rate"]);
      await lookup("time_in_bed", ["sleepmodel-time_in_bed"]);
      await lookup("App Data/heartrate_9.CSV", ["heartrate"]);
      await lookup("App Data/WORKOUT_2026-01-01_2027-01-01.csv", ["workout"]);
      await lookup("workout.csv end_datetime", ["workout-start_datetime"]);
      await lookup("workout_2026-02-29_2026-12-31.csv", []);
      await lookup("App Data\\dailyreadiness.csv", ["dailyreadiness"]);
      await lookup("dailystress_2026-12-31_2027-01-01.csv", ["dailystress"]);
      await lookup("dailyspo2_2026-12-31_2027-01-01.csv", ["dailyspo2"]);
      await lookup("recovery_high", ["dailystress-recovery_high"]);
      await lookup("dailystress.csv stress_high", ["dailystress-stress_high"]);
      await lookup("SpO₂", ["dailyspo2-spo2_percentage"]);
      await lookup("heartrate_010.csv", []);
      await lookup("tag_2026-01-01_2026-12-31.csv", []);
      await lookup("dailyactivity_2026-02-29_2026-12-31.csv", []);
      await lookup("sleepmodel_2026-12-31_2026-01-01.csv", []);
      await lookup("dailyactivity_2026-01-01_2026-12-31.csv steps", ["dailyactivity-steps"]);
      await lookup("sleep.csv", ["sleepmodel"]);
      await lookup("score", ["dailysleep-score", "dailyreadiness-score", "dailyactivity-score"]);
      await page.locator(".field-examples button").first().click();
      assert.equal(await results.count(), 2);
      assert.match(await results.allTextContents().then(text => text.join(" ")), /average_hrv/);
      assert.match(await results.first().textContent(), /average_hrv/);
      await lookup("heart rate variability", ["sleepmodel-average_hrv", "sleepmodel-hrv"]);
      await lookup("hours slept", ["sleepmodel-total_sleep_duration"]);
      await lookup("combien de temps j’ai dormi", ["sleepmodel-total_sleep_duration"]);
      await lookup("fréquence cardiaque au repos", ["sleepmodel-lowest_heart_rate"]);
      await lookup("PrivateText 12567", []);
      assert.ok(await page.isVisible("#file-index"));
      await input.press("Escape");
      assert.equal(await input.inputValue(), "");
      await lookup("total_sleep_duration", ["sleepmodel-total_sleep_duration"]);
      await input.press("Enter");
      await page.waitForURL(url.href + "#sleepmodel-total_sleep_duration");
      assert.ok(await page.locator("#sleepmodel-total_sleep_duration").evaluate(el => {
        const rect = el.getBoundingClientRect();
        return rect.top < innerHeight && rect.bottom > 0;
      }));
      for (const [column, file, target] of [
        ["movement_30_sec", "sleepmodel", "overnight"],
        ["sleep_phase_30_sec", "sleepmodel", "overnight"],
        ["rem_sleep_duration", "sleepmodel", "sleep-stages"],
        ["pas", "dailyactivity", "step-totals"],
        ["source", "heartrate", "heart-rate-csv"],
        ["stress_high", "dailystress", "daily-csv"],
        ["spo2_percentage", "dailyspo2", "daily-csv"],
        ["temperature_deviation", "dailyreadiness", "daily-csv"],
        ["start_datetime", "workout", "workouts"],
        ["tag_type_code", "enhancedtag", "tag-dates"],
      ]) {
        await input.fill(column);
        assert.equal(await results.count(), 1);
        const hash = await results.first().evaluate(a => a.hash);
        await input.press("Enter");
        await page.waitForURL(url.href + hash);
        await page.keyboard.press("Tab");
        assert.deepEqual(await page.evaluate(() => {
          const link = document.activeElement;
          const box = link.getBoundingClientRect();
          const code = document.querySelector(":target .field-action code");
          const label = code.getBoundingClientRect();
          const gap = parseFloat(getComputedStyle(link).outlineOffset) + parseFloat(getComputedStyle(link).outlineWidth);
          return [code.textContent, link.hash, label.top >= 0 && box.bottom <= innerHeight,
            label.bottom + gap <= box.top || label.right + gap <= box.left];
        }), [file + ".csv", "#" + target, true, true], column);
        const other = new URL(guides.find(x => x !== path) + "index.html", root);
        await page.click("#alternate");
        await page.waitForURL(other.href + hash);
        await page.click("#alternate");
        await page.waitForURL(url.href + hash);
      }
      await page.goto(url.href + "#PrivateText");
      assert.equal(await page.locator("#alternate").evaluate(a => a.hash), "");
      await page.goto(url.href);
      await input.fill("PrivateText 12567");
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
      assert.equal(await input.inputValue(), "");
      assert.doesNotMatch(page.url(), /PrivateText|12567/);
    }
    assert.deepEqual(errors, []);
  });

  test(engine + " uses the dates in the file guide across New Year", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true });
    page.setDefaultTimeout(7000);
    await page.goto(new URL(guides[0] + "index.html", root).href);
    await page.click('.export-file a[href$="#mark-nights"]');
    await page.check("#include-daily");
    await page.check("#reuse-zip");
    await page.setInputFiles("#picker", ouraZip(files));
    await page.waitForSelector("#results");
    for (const [shift, day] of [["0", "2026-12-31"], ["1", "2027-01-01"]]) {
      await page.click("#mark-tags");
      await page.click("#tag-reuse");
      await page.click("#tag-enhanced");
      const tag = page.locator("#tag-name option").filter({ hasText: "PrivateTag" });
      await page.selectOption("#tag-name", await tag.getAttribute("value"));
      await page.selectOption("#tag-when", shift);
      await page.click("#tag-apply");
      assert.deepEqual(await page.locator('#mark-days [aria-pressed="true"]').evaluateAll(nodes =>
        nodes.map(n => n.dataset.day)), [day]);
      await page.click("#mark-undo");
    }
    await page.keyboard.press("Escape");
    await page.click("#night-table summary");
    const nights = await csv(page, "#night-download");
    assert.deepEqual(nights.map(row => [row.day, row.sleep_minutes, row.previous_day_steps]),
      [["2027-01-01", "420", "12567"], ["2027-01-02", "480", "4987"]]);
    assert.deepEqual([nights[0].sleep_score, nights[0].readiness_score], ["92", "81"]);
    await page.click("#tools");
    await page.click('#tools-list [data-tool="days"]');
    await page.click("#days-reuse");
    await page.waitForSelector("#days-table");
    await page.selectOption("#days-format", "csv");
    const days = await csv(page, "#days-save");
    assert.deepEqual(days.map(row => [row.day, row.steps]), [["2026-12-31", "12567"], ["2027-01-01", "4987"]]);
    await page.keyboard.press("Escape");
    await page.click("#tools");
    await page.click('#tools-list [data-tool="workouts"]');
    await page.click("#workouts-reuse");
    const sessions = await csv(page, "#workouts-csv");
    assert.deepEqual(sessions, [{ day: "2026-12-31", activity: "yoga", duration_seconds: "3600" }]);
    await page.keyboard.press("Escape");
  });
}
