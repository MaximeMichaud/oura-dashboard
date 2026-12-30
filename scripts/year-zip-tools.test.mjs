import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import playwright from "playwright";
import { ouraZip } from "./year-fixtures.mjs";

const viewer = new URL("../streamlit/year/index.html", import.meta.url);
const sleep = [
  "day,type,bedtime_start,bedtime_end,total_sleep_duration",
  "2026-12-22,long_sleep,2026-12-21T22:00:00-05:00,2026-12-22T06:00:00-05:00,27000",
  "2026-12-22,sleep,2026-12-22T13:00:00-05:00,2026-12-22T13:30:00-05:00,1200",
].join("\n");
const full = {
  ...ouraZip({
    "sleepmodel.csv": sleep,
    "dailyactivity.csv": "day,score,steps\n2026-12-22,90,18765",
    "heartrate.csv": "timestamp,bpm,source\n2026-12-22T09:15:00Z,79,awake",
    "workout.csv": "day,activity,start_datetime,end_datetime,label\n2026-12-22,yoga,2026-12-22T10:00:00Z,2026-12-22T10:45:00Z,PrivateSession",
    "enhancedtag.csv": "id,start_day,tag_type_code,custom_name\nt1,2026-12-22,custom,PrivateTag",
  }),
  name: "PrivatePersonA.zip",
};
const other = ouraZip({ "sleepmodel.csv": sleep.replace("27000", "22440") });

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " leaving a cached page clears separate file tools and their cards, with or without a kept ZIP", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 390, height: 780 } });
    const problems = [];
    page.on("pageerror", e => problems.push(e.message));
    page.setDefaultTimeout(7000);
    await page.goto(viewer.href + "?lang=en");
    for (const id of ["pulse-from", "pulse-to", "pulse-start-at", "pulse-end-at", "pulse-zone", "pulse-position", "detailed"])
      assert.equal(await page.getAttribute("#" + id, "autocomplete"), "off");
    for (const [key, target] of [
      ["steps", "steps-data"], ["workouts", "workouts-data"], ["naps", "naps-data"], ["crowns", "crowns-data"],
      ["pulse", "pulse-result"], ["days", "days-table"],
    ]) {
      for (const keep of [false, true]) {
        await page.setChecked("#reuse-zip", keep);
        await page.setInputFiles("#picker", full);
        await page.waitForSelector("#results");
        const before = await page.innerText("#selected");
        await page.click("#tools");
        await page.click('#tools-list [data-tool="' + key + '"]');
        if (keep) await page.click("#" + key + "-reuse");
        else await page.setInputFiles("#" + key + "-picker", full);
        await page.waitForSelector("#" + target);
        const poster = page.locator("#" + key + "-poster");
        if (["naps", "steps", "crowns"].includes(key)) {
          await poster.click();
          await page.waitForSelector("#poster-dialog[open]");
          assert.ok(await page.innerText("#poster-warning"));
        }
        await page.evaluate(() => {
          window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
          window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
        });
        assert.deepEqual(await page.locator("dialog[open]").evaluateAll(nodes => nodes.map(n => n.id)), [], key);
        await page.waitForFunction(key =>
          !document.getElementById("poster-warning").textContent &&
          document.getElementById(key + "-data").hidden, key);
        assert.equal(await page.inputValue("#pulse-from"), "");
        assert.equal(await page.inputValue("#workouts-from"), "");
        assert.equal(await page.textContent("#workouts-list"), "");
        assert.equal(await page.inputValue("#days-first"), "");
        assert.equal(await page.locator(".use-zip:not([hidden])").count(), 0);
        assert.equal(await page.innerText("#selected"), before);
        assert.ok(await page.isVisible("#results"));
        await page.click("#clear");
      }
    }
    assert.deepEqual(problems, []);
  });

  test(engine + " one optional ZIP serves seven tools without adding anything to the report", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(8000);
    const problems = [];
    page.on("pageerror", e => problems.push(e.message));
    page.on("filechooser", () => problems.push("extra picker"));
    page.on("request", r => { if (!/^(blob|file|data):/.test(r.url())) problems.push(r.url()); });
    await page.goto(viewer.href + "?lang=fr");
    const option = page.locator("#reuse-zip");
    const open = async file => {
      await page.setInputFiles("#picker", file);
      await page.waitForSelector("#results");
    };
    const save = async () => {
      await page.click("#export");
      const [file] = await Promise.all([page.waitForEvent("download"), page.click("#save-report")]);
      return readFile(await file.path());
    };
    const more = async key => {
      await page.locator("#tools").press("Enter");
      await page.locator('#tools-list [data-tool="' + key + '"]').press("Enter");
      const id = key === "tags" ? "tag" : key;
      await page.waitForSelector("#" + id + "-dialog[open]");
      return page.locator("#" + id + "-reuse");
    };
    const close = async () => {
      await page.keyboard.press("Escape");
      await page.waitForSelector("dialog[open]", { state: "detached" });
    };
    const visibleChoices = () => page.locator(".use-zip:not([hidden])").count();
    assert.equal(await option.isChecked(), false);
    await option.check();
    assert.ok(await page.isVisible("#reuse-note"));
    await page.setInputFiles("#picker", ouraZip({ "dailyactivity.csv": "day,steps\n2026-12-20,2641" }));
    await page.waitForSelector("#notice");
    // No file is retained on error. Let the reader retry without losing the option.
    assert.equal(await visibleChoices(), 0);
    assert.equal(await option.isChecked(), true);
    assert.ok(await page.isVisible("#reuse-note"));
    await option.uncheck();
    await open(full);
    assert.equal(await visibleChoices(), 0);
    const original = await save();
    await page.click("#clear");
    await page.click("#check-start");
    const keepAfterCheck = page.locator("#coverage-reuse");
    const checkNights = async (keep = false) => {
      await page.waitForSelector("#coverage-choose");
      await page.setInputFiles("#coverage-file", { ...full, name: "archive" });
      await page.waitForSelector("#coverage-nights");
      assert.ok(await keepAfterCheck.isVisible());
      assert.equal(await keepAfterCheck.isChecked(), keep);
    };
    await checkNights();
    await keepAfterCheck.check();
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
    assert.ok(await page.isHidden("#coverage-output"));
    assert.equal(await keepAfterCheck.isChecked(), false);
    await checkNights();
    await keepAfterCheck.check();
    await page.click("#coverage-clear");
    await checkNights();
    await keepAfterCheck.press("Space");
    await page.locator("#coverage-nights").press("Enter");
    await page.waitForSelector("#results");
    assert.ok(await page.isHidden("#daily-files-box"));
    assert.equal(await visibleChoices(), 7);
    await (await more("steps")).click();
    await page.waitForSelector("#steps-data");
    assert.match(await page.innerText("#steps-data"), /18.765/);
    await close();
    assert.deepEqual(await save(), original);
    await page.click("#tools");
    await page.click("#forget-zip");
    await close();
    assert.equal(await visibleChoices(), 0);
    await page.click("#clear");
    await option.check();
    await page.click("#check-start");
    await checkNights(true);
    await keepAfterCheck.uncheck();
    await page.click("#coverage-nights");
    await page.waitForSelector("#results");
    assert.equal(await visibleChoices(), 0);
    await page.click("#clear");
    await option.check();
    // File managers can drop the extension. All seven tools must still open it.
    await open({ ...full, name: "backup" });
    assert.equal(await visibleChoices(), 7);
    assert.equal(await page.isChecked("#include-daily"), false);
    const selected = await page.innerText("#selected");
    for (const [key, output] of [
      ["days", "#days-table"], ["crowns", "#crowns-data"], ["steps", "#steps-data"], ["workouts", "#workouts-data"],
      ["naps", "#naps-data"], ["pulse", "#pulse-result"], ["tags", "#tag-name"],
    ]) {
      const button = await more(key);
      assert.ok(await button.isVisible(), key);
      assert.ok(await page.isHidden(output), key);
      await button.press("Enter");
      await page.waitForSelector(output);
      assert.doesNotMatch(await page.innerText("body"), /PrivatePersonA|PrivateSession/);
      await close();
      assert.equal(await page.innerText("#selected"), selected);
    }
    // Native Escape clears the open attribute before delivering the close event.
    await page.waitForFunction(() => !document.getElementById("tag-name").options.length);
    assert.doesNotMatch(await page.textContent("#tag-dialog"), /PrivateTag/);
    assert.deepEqual(await save(), original);
    await page.click("#language");
    await page.click("#tools");
    await page.fill("#tool-filter", "calender");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.tool), "calendar");
    await page.fill("#tool-filter", "");
    await page.click("#forget-zip");
    assert.equal(await page.evaluate(() => document.activeElement.id), "tool-filter");
    assert.equal(await visibleChoices(), 0);
    await close();
    assert.ok(await page.isVisible("#results"));
    await page.click("#clear");
    assert.equal(await option.isChecked(), false);
    await option.check();
    await open(full);
    await page.click("#clear");
    assert.equal(await visibleChoices(), 0);
    assert.equal(await option.isChecked(), false);
    await option.check();
    await open(other);
    assert.equal(await visibleChoices(), 1);
    assert.ok(await (await more("steps")).isHidden());
    await close();
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
    assert.equal(await visibleChoices(), 0);
    await page.click("#clear");
    await option.check();
    await open(ouraZip({
      "sleepmodel.csv": sleep, "dailysleep.csv": "day,score\n2026-12-22,91",
      "dailyactivity.csv": "missing columns",
    }));
    const report = await save();
    await (await more("crowns")).click();
    await page.waitForSelector("#crowns-partial");
    await page.click("#crowns-partial .primary");
    await page.waitForSelector("#crowns-summary");
    assert.match(await page.innerText("#crowns-summary"), /1 crown\b.*Incomplete total/s);
    await close();
    assert.deepEqual(await save(), report);
    await page.click("#clear");
    await option.check();
    await open({ name: "report.html", mimeType: "text/html", buffer: original });
    assert.equal(await visibleChoices(), 0);
    assert.deepEqual(problems, []);
  });
}
