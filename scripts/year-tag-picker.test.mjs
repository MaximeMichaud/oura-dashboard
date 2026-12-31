import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import playwright from "playwright";
import { ouraZip } from "./year-fixtures.mjs";

const viewer = new URL("../streamlit/year/index.html?lang=en#mark-nights", import.meta.url);
const day = i => new Date(Date.UTC(2026, 11, 30 + i)).toISOString().slice(0, 10);
const ids = Array.from({ length: 16 }, (_, i) => i);
const sleep = [
  "id;day;type;total_sleep_duration",
  ...ids.filter(i => i !== 2).map(i => ["night" + i, day(i), "long_sleep", i <= 6 ? 27000 : 23400].join(";")),
].join("\n");
const tags = [
  "id;start_day;tag_type_code;custom_name;end_day;comment",
  ...ids.map(i => ["day" + i, day(i), "tag_generic_walk", "", "", "PRIVATE NOTE"].join(";")),
  ...[-1, 0, 1, 2, 3, 4, 5, 15].map(i => ["c" + i, day(i), "custom", "<PRIVATE NAME>", day(i + 1), ""].join(";")),
].join("\n");
const files = ouraZip({
  "sleepmodel.csv": sleep,
  "enhancedtag.csv": tags,
  "tag.csv": 'day,tags,text\n2027-01-08,"[""tag_generic_tea""]",HIDDEN',
});
const one = (name, body) => ({ name, mimeType: "text/csv", buffer: Buffer.from(body) });
const privateText = /PRIVATE|HIDDEN|tag_generic_(tea|walk)/;

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " looks up every tag on a date, including the day before a selected Oura night", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({
      offline: true, timezoneId: "Pacific/Kiritimati", viewport: { width: 320, height: 630 },
    });
    page.setDefaultTimeout(6000);
    const tag = id => page.locator("#tag-" + id);
    const history = [
      "id;start_day;tag_type_code;custom_name;end_day;comment",
      "one;2024-02-29;custom;<PRIVATE NAME>;2024-03-02;HIDDEN",
      "two;2024-02-29;custom;<PRIVATE NAME>;;",
      "three;2024-02-29;tag_generic_walk;;;",
      "four;2024-03-01;custom;Tea  break;;",
      "five;2026-12-31;custom;<PRIVATE NAME>;;",
      "six;2027-01-01;tag_generic_tea;;;",
      ...ids.map(i => "e" + i + ";2025-06-19;custom;PRIVATE " + i + ";;"),
    ].join("\n");
    const zip = ouraZip({
      "enhancedtag.csv": history, "sleepmodel.csv": "day;type;total_sleep_duration\n2024-03-01;long_sleep;21121",
    });
    const lookup = tag("lookup").locator("summary"), hits = tag("hits").locator("button");
    await page.goto(viewer.href.split("#")[0]);
    await page.check("#reuse-zip");
    await page.setInputFiles("#picker", zip);
    await page.waitForSelector("#clear");
    await page.click("#tools");
    await page.click('#tools-list [data-tool="tags"]');
    await tag("reuse").click();
    await tag("name").waitFor();
    assert.equal(await hits.count(), 0);
    await tag("filter").fill("no match");
    await page.keyboard.press("Tab");
    assert.ok(await lookup.evaluate(el => el === document.activeElement));
    await page.keyboard.press("Enter");
    await tag("day").waitFor();
    await page.waitForFunction(() => document.getElementById("tag-day").value === "2024-03-01");
    assert.deepEqual(await hits.allTextContents(), ["Custom · Tea␣␣break"]);
    await tag("earlier").press("Enter");
    assert.equal(await tag("day").inputValue(), "2024-02-29");
    assert.deepEqual((await hits.allTextContents()).sort(), ["Custom · <PRIVATE NAME>", "tag_generic_walk"]);
    assert.equal(await tag("hits").locator("img").count(), 0);
    assert.doesNotMatch(await tag("settings").innerText(), /HIDDEN/);
    await hits.filter({ hasText: "PRIVATE NAME" }).click();
    assert.equal(await tag("filter").inputValue(), "");
    assert.equal(await tag("year").inputValue(), "2024");
    assert.equal(await tag("total").innerText(), "2024 · 1 day");
    assert.equal(await tag("selected").textContent(), "<PRIVATE NAME>");
    assert.equal(await page.evaluate(() => document.activeElement.id), "tag-name");
    await lookup.click();
    await tag("day").fill("2026-12-31");
    await tag("later").click();
    assert.equal(await tag("day").inputValue(), "2027-01-01");
    assert.deepEqual(await hits.allTextContents(), ["tag_generic_tea"]);
    await tag("later").click();
    assert.equal(await hits.count(), 0);
    assert.match(await tag("found").textContent(), /No tag/);
    await tag("day").fill("");
    assert.equal(await tag("earlier").isDisabled(), true);
    assert.equal(await tag("later").isDisabled(), true);
    await tag("day").fill("2025-06-19");
    assert.equal(await hits.count(), ids.length);
    assert.ok(await tag("dialog").evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.getElementById("tag-name").options.length);
    assert.equal(await tag("day").inputValue(), "");
    assert.equal(await hits.count(), 0);
    assert.doesNotMatch(await tag("dialog").textContent(), privateText);
    assert.equal(await page.inputValue("#date"), "2024-03-01");
    assert.doesNotMatch(page.url(), /2024|2025|2026|2027|PRIVATE/);

    await page.goto(viewer.href.split("?")[0] + "?lang=fr#tag-dates");
    await tag("picker").setInputFiles(one("tag.csv", 'day,tags\n2026-02-12,"[""tag_generic_walk""]"'));
    await lookup.click();
    await hits.first().waitFor();
    assert.equal(await tag("day").inputValue(), "2026-02-12");
    assert.deepEqual(await hits.allTextContents(), ["tag_generic_walk"]);
    assert.doesNotMatch(await tag("settings").innerText(), /PRIVATE NAME|2024-02-29/);
  });

  test(engine + " compares nights after Oura workouts separately from tags and manual marks", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 650 } });
    page.setDefaultTimeout(6000);
    const tag = id => page.locator("#tag-" + id);
    const marks = () => page.textContent("#mark-picked");
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const sessions = ["day;activity;start_datetime;end_datetime;label",
      ...[0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12].map(i =>
        [day(i), i < 7 ? "running" : "yoga", day(i) + "T16:00:00Z", day(i) + "T17:00:00Z", "PRIVATE NOTE"].join(";")),
      day(4) + ";running;" + day(4) + "T18:00:00Z;" + day(4) + "T19:00:00Z;HIDDEN",
      "unreadable"].join("\n");
    await page.goto(viewer.href);
    await page.check("#reuse-zip");
    await page.setInputFiles("#picker", ouraZip({ "App Data/sleepmodel.csv": sleep, "App Data/workout.csv": sessions }));
    await page.locator('#mark-days button[data-day="' + day(13) + '"]').press("Enter");
    const prior = await marks();
    await page.locator("#mark-workouts").press("Enter");
    await tag("reuse").press("Enter");
    await tag("settings").waitFor();
    assert.match(await tag("message").textContent(), /skipped.*1/i);
    assert.doesNotMatch(await tag("dialog").innerText(), /\btag(s)?\b|PRIVATE|HIDDEN/i);
    assert.deepEqual(await tag("name").locator("option").allTextContents(),
      ["Choose an activity", "All activities (12)", "Running (6)", "Yoga (6)"]);
    await tag("name").selectOption({ label: "Running (6)" });
    assert.ok(await tag("history").isHidden());
    assert.ok(await tag("book").isHidden());
    assert.ok(await tag("preview").isHidden());
    await tag("when").selectOption("1");
    assert.deepEqual(await tag("list").locator("tr").nth(1).locator("td").evaluateAll(cells =>
      cells.map(td => td.lastChild.nodeValue)), ["2026-12-31", "2027-01-01", "No night"]);
    await tag("compare").locator("summary").press("Enter");
    await tag("result").waitFor();
    const cells = () => tag("table").locator('[data-measure="sleep"] small').allTextContents();
    const difference = () => tag("table").locator('[data-measure="sleep"] b').last().innerText();
    assert.deepEqual(await cells(), ["10 / 10", "5 / 6"]);
    assert.match(await tag("count").textContent(), /preview.*B.*calendar and CSV.*A.*already marked/i);
    assert.equal(await difference(), "1 h 00 longer");
    await tag("name").selectOption({ label: "Yoga (6)" });
    assert.deepEqual(await cells(), ["9 / 10", "6 / 6"]);
    assert.doesNotMatch(await tag("count").textContent(), /calendar and CSV/);
    assert.equal(await difference(), "1 h 00 less");
    await tag("length").selectOption("3");
    assert.deepEqual(await cells(), ["7 / 8", "8 / 8"]);
    assert.equal(await tag("apply").innerText(), "Add 7 marks");
    assert.equal(await marks(), prior);
    assert.ok(await tag("dialog").evaluate(d => d.scrollWidth <= d.clientWidth));
    await tag("apply").press("Enter");
    assert.match(await marks(), /8 nights/);
    await page.locator("#mark-undo").press("Enter");
    assert.equal(await marks(), prior);
    await page.locator("#mark-tags").press("Enter");
    assert.ok(await tag("reuse").isHidden());
    assert.doesNotMatch(await tag("dialog").innerText(), /running|yoga|workout/i);
    await tag("picker").setInputFiles(one("enhancedtag.csv", tags));
    await tag("settings").waitFor();
    assert.match(await tag("name").textContent(), /PRIVATE NAME/);
    await tag("cancel").press("Enter");
    await page.locator("#mark-workouts").press("Enter");
    await tag("picker").setInputFiles(one("enhancedtag.csv", tags));
    await page.waitForFunction(() => document.getElementById("tag-message").textContent.includes("workout.csv"));
    await tag("picker").setInputFiles(one("workout.csv", sessions));
    await tag("settings").waitFor();
    await tag("cancel").press("Enter");
    assert.equal(await tag("name").locator("option").count(), 0);
    assert.deepEqual(errors, []);
  });

  test(engine + " compares one tag at a time without adding to or replacing earlier marks", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 610 } });
    page.setDefaultTimeout(6000);
    const tag = id => page.locator("#tag-" + id);
    const events = ["start_day;tag_type_code;custom_name",
      ...[0, 1, 1, 2, 3, 4, 5].map(i => day(i) + ";custom;PRIVATE A"),
      ...[7, 8, 9, 10, 11, 12].map(i => day(i) + ";custom;PRIVATE B"),
    ].join("\n");
    const measured = sleep.split("\n").map((row, i) =>
      row + (i ? (i === 3 ? ";" : i < 6 ? ";45" : ";53") : ";average_hrv")).join("\n");
    await page.goto(viewer.href);
    await page.setInputFiles("#picker", ouraZip({ "sleepmodel.csv": measured }));
    for (const i of [4, 7, 13]) await page.locator('#mark-days button[data-day="' + day(i) + '"]').press("Enter");
    const previous = await page.textContent("#mark-picked");
    assert.match(previous, /3 nights/);
    await page.locator("#mark-tags").press("Enter");
    await tag("picker").setInputFiles(one("enhancedtag.csv", events));
    await tag("name").selectOption({ index: 1 });
    await tag("when").selectOption("0");
    const cells = key => tag("table").locator('[data-measure="' + key + '"] td b').allTextContents();
    const counts = () => tag("table").locator('[data-measure="sleep"] small').allTextContents();
    const first = tag("table").locator('[data-measure="sleep"]');
    assert.equal(await first.count(), 0);
    await tag("compare").locator("summary").press("Enter");
    await first.waitFor();
    assert.deepEqual(await counts(), ["10 / 10", "5 / 6"]);
    assert.equal((await cells("sleep"))[2], "1 h 00 longer");
    assert.match(await tag("keep").innerText(), /other marks in this period · 2/);
    assert.match((await cells("hrv"))[2], /Too few readings/);
    assert.equal(await tag("apply").innerText(), "Add 4 marks");
    assert.match(await tag("status-line").innerText(), /PRIVATE A/);
    await tag("another").press("Enter");
    assert.equal(await page.evaluate(() => document.activeElement.id), "tag-name");
    await tag("name").selectOption({ index: 2 });
    assert.deepEqual(await counts(), ["9 / 10", "6 / 6"]);
    assert.equal((await cells("sleep"))[2], "1 h 00 less");
    assert.equal(await tag("apply").innerText(), "Add 5 marks");
    assert.doesNotMatch(await tag("status-line").innerText(), /PRIVATE A/);
    assert.match(await tag("status-line").innerText(), /PRIVATE B/);
    await tag("length").selectOption("2");
    assert.deepEqual(await counts(), ["8 / 9", "7 / 7"]);
    assert.match(await tag("keep").innerText(), /other marks in this period · 1/);
    await tag("when").selectOption("1");
    assert.deepEqual(await counts(), ["8 / 9", "7 / 7"]);
    assert.equal(await page.textContent("#mark-picked"), previous);
    assert.equal(await tag("dialog").evaluate(d => d.scrollWidth <= d.clientWidth + 1), true);
    await tag("when").selectOption("");
    assert.equal(await first.count(), 0);
    assert.ok(await tag("preview").isHidden());
    await page.keyboard.press("Escape");
    await tag("dialog").waitFor({ state: "hidden" });
    await page.waitForFunction(() => !document.getElementById("tag-name").options.length);
    assert.doesNotMatch(await tag("dialog").textContent(), /PRIVATE [AB]/);
    assert.equal(await tag("status-line").textContent(), "");
    assert.equal(await tag("keep").textContent(), "");
    assert.equal(await page.textContent("#mark-picked"), previous);
    await page.locator("#mark-undo").press("Enter");
    assert.match(await page.textContent("#mark-picked"), /2 nights/);
  });

  test(engine + " previews consecutive dates per tag, then applies and undoes one set of marks", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, timezoneId: "Pacific/Kiritimati", viewport: { width: 320, height: 540 } });
    page.setDefaultTimeout(8000);
    const tag = id => page.locator("#tag-" + id);
    const nights = () => page.locator('#mark-days [aria-pressed="true"]').evaluateAll(nodes => nodes.map(n => n.dataset.day));
    const events = ["start_day;tag_type_code;custom_name",
      ...[0, 1, 1, 7, 15].map(i => day(i) + ";custom;PRIVATE")].join("\n");
    await page.goto(viewer.href.replace("lang=en", "lang=fr"));
    await page.check("#include-tags");
    await page.setInputFiles("#picker", ouraZip({ "sleepmodel.csv": sleep, "enhancedtag.csv": events }));
    assert.equal(await tag("length").inputValue(), "1");
    await tag("name").selectOption({ index: 1 });
    await tag("length").selectOption("3");
    assert.ok(await tag("preview").isHidden());
    await tag("when").selectOption("1");
    assert.deepEqual(await nights(), []);
    // Dec 31, Jan 1 (missing), Jan 2, Jan 3, Jan 7-9, and three dates past the end.
    const cells = tag("list").locator("tr");
    assert.equal(await tag("apply").textContent(), "Ajouter 6 marques");
    assert.equal(await tag("page").textContent(), "1–8 / 10");
    assert.equal(await cells.nth(1).locator("td").first().evaluate(td => td.lastChild.textContent), day(0) + "\n" + day(1));
    assert.match(await cells.nth(1).textContent(), /2027-01-01.*Sans relevé/);
    assert.match(await tag("count").textContent(), /aperçu.*B.*calendrier et le CSV.*A.*déjà marquées/i);
    assert.equal(await tag("dialog").evaluate(d => d.scrollWidth <= d.clientWidth), true);
    await tag("next").press("Enter");
    assert.match(await tag("list").textContent(), /Hors période/);
    await tag("length").selectOption("1");
    assert.ok(await tag("pages").isHidden());
    assert.equal(await tag("apply").textContent(), "Ajouter 2 marques");
    await tag("length").selectOption("3");
    await tag("apply").press("Enter");
    assert.deepEqual(await nights(), [3, 4, 8, 9, 10].map(day));
    await page.locator("#mark-prev").press("Enter");
    assert.deepEqual(await nights(), [day(1)]);
    assert.doesNotMatch(await page.content(), privateText);
    await page.locator("#mark-undo").press("Enter");
    assert.deepEqual(await nights(), []);
    await page.locator("#mark-next").press("Enter");
    assert.deepEqual(await nights(), []);
    await page.locator("#mark-tags").press("Enter");
    assert.equal(await tag("length").inputValue(), "1");
    assert.equal(await tag("when").inputValue(), "");
    assert.ok(await tag("overlap").isHidden());
  });

  test(engine + " protects marks from a second tap through the tag picker and forgets them on page exit", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 390, height: 844 }, hasTouch: true });
    page.setDefaultTimeout(6500);
    await page.goto(viewer.href);
    await page.setInputFiles("#picker", one("sleepmodel.csv", sleep));
    await page.locator('#mark-days [data-day="2027-01-10"]').tap();
    const preview = async () => {
      await page.locator("#mark-tags").press("Enter");
      await page.setInputFiles("#tag-picker", one("enhancedtag.csv",
        "start_day;tag_type_code;custom_name\n2027-01-06;custom;PRIVATE\n2027-01-07;custom;PRIVATE"));
      await page.selectOption("#tag-name", { index: 1 });
      await page.selectOption("#tag-when", "0");
      await page.waitForSelector("#tag-apply");
    };
    const count = () => page.textContent("#mark-picked");
    await preview();
    await page.locator("#tag-apply").focus();
    await page.keyboard.down("Enter");
    await page.waitForSelector("#tag-dialog", { state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement.id), "mark-tags");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    assert.equal(await page.isVisible("#tag-dialog"), false);
    assert.equal(await count(), "3 nights in 3 days");
    await page.locator("#mark-undo").press("Enter");
    assert.equal(await count(), "1 night in 1 day");
    await preview();
    // The exact control underneath depends on the fonts and screen height.
    // Replay the same spot on Clear then try Undo with the keyboard.
    await page.evaluate(() => {
      const tap = (id, x) => document.getElementById(id).dispatchEvent(new MouseEvent("click", {
        bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: 500,
      }));
      tap("tag-apply", 122);
      tap("mark-clear", 124);
    });
    assert.equal(await count(), "3 nights in 3 days");
    await page.locator("#mark-undo").press("Enter");
    assert.equal(await count(), "1 night in 1 day");
    await preview();
    await page.locator("#tag-apply").tap();
    await page.locator("#mark-clear").press("Enter");
    assert.equal(await count(), "0 nights in 0 days");
    await page.locator("#mark-undo").press("Enter");
    assert.equal(await count(), "3 nights in 3 days");
    await preview();
    await page.evaluate(() => new Promise(resolve => {
      window.addEventListener("hashchange", () => resolve(), { once: true });
      location.hash = "#sleep-year";
    }));
    assert.equal(await count(), "3 nights in 3 days");
    assert.equal(await page.textContent("#tag-selected"), "PRIVATE");
    // A tab that is being destroyed must not call dialog.close() or move focus.
    const closes = await page.evaluate(() => {
      const dialog = document.getElementById("tag-dialog");
      let calls = 0;
      const close = dialog.close;
      dialog.close = () => { calls++; };
      window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false }));
      dialog.close = close;
      return calls;
    });
    assert.equal(closes, 0);
    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    await page.waitForSelector("#ranges-dialog", { state: "hidden" });
    await page.waitForFunction(() => !document.getElementById("mark-days").childElementCount);
    assert.doesNotMatch(await page.content(), /PRIVATE/);
    await page.locator("#choose-periods").press("Enter");
    await page.waitForSelector("#mark-panel");
    assert.equal(await count(), "0 nights in 0 days");
    assert.equal(await page.isDisabled("#mark-undo"), true);
    await page.keyboard.press("Escape");
    await page.locator("#clear").press("Enter");
  });

  test(engine + " adding an old tag across the full history reveals its month and can be undone", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 600 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(6000);
    await page.goto(viewer.href);
    const history = ["day,type,total_sleep_duration", ...Array.from({ length: 60 }, (_, i) =>
      new Date(Date.UTC(2024, 1, i + 1)).toISOString().slice(0, 10) + ",long_sleep,25200")].join("\n");
    await page.check("#include-tags");
    await page.setInputFiles("#picker", ouraZip({
      "sleepmodel.csv": history,
      "enhancedtag.csv": "start_day,tag_type_code\n2024-02-10,tag_generic_walk",
    }));
    await page.selectOption("#tag-name", { index: 1 });
    await page.selectOption("#tag-when", "0");
    assert.equal(await page.inputValue("#mark-from"), "2024-03-04");
    assert.equal(await page.locator("#mark-month option").count(), 1);
    assert.ok(await page.isDisabled("#tag-apply"));
    await page.check("#tag-whole");
    await page.locator("#tag-apply").press("Enter");
    await page.waitForSelector("#tag-dialog", { state: "hidden" });
    assert.deepEqual(errors, []);
    assert.equal(await page.inputValue("#mark-from"), "2024-02-01");
    assert.equal(await page.inputValue("#mark-month"), "2024-02");
    const selected = page.locator('#mark-days [data-day="2024-02-10"]');
    assert.equal(await selected.getAttribute("aria-pressed"), "true");
    assert.equal(await page.textContent("#mark-picked"), "1 night in 1 day");
    assert.equal(await page.textContent("#mark-other"), "59 nights in 59 days");
    await page.locator("#mark-undo").press("Enter");
    assert.equal(await selected.getAttribute("aria-pressed"), "false");
    assert.equal(await page.textContent("#mark-picked"), "0 nights in 0 days");
    assert.equal(await page.textContent("#mark-other"), "60 nights in 60 days");
    assert.deepEqual(errors, []);
  });

  test(engine + " opens tags only by request, beside the selected sleep CSV, and previews the full history", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 360, height: 650 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", r => { if (!r.url().startsWith("file:")) errors.push(r.url()); });
    await page.goto(viewer.href);
    const tag = id => page.locator("#tag-" + id);
    const opt = page.locator("#include-tags");
    const picker = page.locator("#picker");
    const count = () => page.textContent("#mark-picked");
    const full = Array.from({ length: 50 }, (_, i) => i - 34);
    const history = ["day,type,total_sleep_duration", ...full.map(i => [day(i), "long_sleep", 25200].join(","))].join("\n");
    const extra = ["start_day,tag_type_code", ...[-34, -33, -31, -30, -28, 10].map(i => day(i) + ",tag_generic_walk")].join("\n");
    const data = ouraZip({ "sleepmodel.csv": history, "enhancedtag.csv": extra });
    assert.equal(await opt.isChecked(), false);
    await opt.check();
    await page.goto(viewer.href.split("#")[0] + "#compare-dates");
    await opt.waitFor({ state: "hidden" });
    assert.equal(await opt.isChecked(), false);
    await page.goto(viewer.href);
    await opt.waitFor();
    await opt.check();
    await picker.setInputFiles(data);
    const openPreview = async () => {
      await tag("name").waitFor();
      assert.equal(await tag("name").inputValue(), "");
      assert.equal(await tag("when").inputValue(), "");
      assert.equal(await tag("whole").isChecked(), false);
      await tag("name").selectOption({ index: 1 });
      await tag("when").selectOption("0");
      assert.equal(await tag("apply").textContent(), "Add 1 mark");
      await tag("length").selectOption("3");
      assert.equal(await tag("apply").textContent(), "Add 3 marks");
      assert.equal(await tag("page").textContent(), "9–12 / 12");
      assert.equal(await tag("list").locator(".tag-add").count(), 3);
      await tag("prev").press("Enter");
      assert.equal(await tag("list").locator(".tag-outside").count(), 8);
      await tag("whole").check();
      assert.equal(await tag("page").textContent(), "1–8 / 12");
      assert.equal(await tag("apply").textContent(), "Add 12 marks");
      await tag("length").selectOption("1");
      assert.equal(await tag("apply").textContent(), "Add 6 marks");
      assert.equal(await page.inputValue("#mark-from"), day(-12));
      assert.equal(await count(), "0 nights in 0 days");
    };
    await openPreview();
    await page.keyboard.press("Escape");
    await tag("dialog").waitFor({ state: "hidden" });
    assert.equal(await page.inputValue("#mark-from"), day(-12));
    assert.equal(await count(), "0 nights in 0 days");
    await page.locator("#mark-tags").press("Enter");
    await tag("picker").setInputFiles(data);
    await openPreview();
    await tag("whole").uncheck();
    assert.equal(await tag("apply").textContent(), "Add 1 mark");
    await tag("whole").check();
    await tag("apply").press("Enter");
    assert.equal(await page.inputValue("#mark-from"), day(-34));
    assert.equal(await count(), "6 nights in 6 days");
    assert.equal(await page.textContent("#mark-other"), "44 nights in 44 days");
    await page.locator("#mark-undo").press("Enter");
    assert.equal(await count(), "0 nights in 0 days");
    const closeReport = async () => {
      await page.keyboard.press("Escape");
      await page.locator("#clear").press("Enter");
      await opt.waitFor();
      assert.equal(await opt.isChecked(), false);
    };
    await closeReport();
    await picker.setInputFiles(data);
    await page.waitForSelector("#mark-panel");
    assert.ok(await tag("dialog").isHidden());
    assert.doesNotMatch(await page.content(), privateText);
    await closeReport();
    await opt.check();
    await picker.setInputFiles(ouraZip({ "sleepmodel.csv": history, "B/App Data/enhancedtag.csv": extra }));
    await page.waitForFunction(() => document.getElementById("tag-message").textContent.includes("different folders"));
    assert.equal(await tag("name").locator("option").count(), 0);
    assert.doesNotMatch(await page.content(), privateText);
    await tag("cancel").press("Enter");
    assert.equal(await count(), "0 nights in 0 days");
    await closeReport();
    assert.deepEqual(errors, []);
  });

  test(engine + " filters a long list by code or name without selecting a result", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 530 } });
    page.setDefaultTimeout(6000);
    const tag = id => page.locator("#tag-" + id);
    const csv = [
      "start_day;tag_type_code;custom_name;comment",
      ...ids.map(i => day(i) + ";tag_number_" + i + ";;WALK"),
      day(0) + ";tag_generic_morning_walk;;",
      day(2) + ";custom;Café à vélo;HIDDEN",
      day(5) + ";custom;Cœur d’hiver;",
      day(6) + ";custom;Œufs;",
      day(7) + ";custom;Yoga soir;",
      day(8) + ";custom;Yoga  soir;",
    ].join("\n");
    await page.goto(viewer.href.replace("lang=en", "lang=fr"));
    await page.setInputFiles("#picker", one("sleepmodel.csv", sleep));
    await page.click("#mark-tags");
    await tag("picker").setInputFiles(one("enhancedtag.csv", csv));
    await tag("filter").waitFor();
    const filter = tag("filter");
    for (const query of ["coeur d'hiver", "CŒUR", "oeufs"]) {
      await filter.fill(query);
      assert.equal(await tag("name").locator("option").count(), 2);
    }
    assert.ok(await tag("book").isHidden());
    await filter.fill("yoga soir");
    const options = await tag("name").locator("option").allTextContents();
    assert.equal(options.length, 3);
    assert.ok(options.some(text => text.includes("Yoga soir")));
    assert.ok(options.some(text => text.includes("Yoga␣␣soir")));
    await filter.fill("velo CAFE");
    assert.equal(await tag("name").locator("option").count(), 2);
    assert.equal(await tag("name").inputValue(), "");
    await filter.press("Enter");
    assert.ok(await tag("name").evaluate(el => el === document.activeElement));
    await tag("name").selectOption({ index: 1 });
    assert.equal(await tag("selected").textContent(), "Café à vélo");
    await tag("when").selectOption("0");
    assert.ok(await tag("preview").isVisible());
    await filter.fill("HIDDEN");
    assert.equal(await tag("name").isDisabled(), true);
    assert.match(await tag("matches").innerText(), /Aucun/);
    assert.ok(await tag("preview").isHidden());
    assert.equal(await tag("selected").textContent(), "");
    assert.equal(await tag("list").textContent(), "");
    assert.equal(await tag("months").textContent(), "");
    await filter.fill("walk");
    assert.equal(await tag("matches").innerText(), "1 sur 22 tags");
    assert.equal(await tag("name").inputValue(), "");
    await tag("name").selectOption({ index: 1 });
    assert.equal(await tag("selected").textContent(), "tag_generic_morning_walk");
    await tag("apply").click();
    assert.equal(await page.textContent("#mark-picked"), "1 nuit sur 1 jour");
    assert.equal(await filter.inputValue(), "");
    assert.doesNotMatch(await page.content(), /Café à vélo|tag_generic_morning_walk/);
    await page.click("#mark-tags");
    await tag("picker").setInputFiles(one("enhancedtag.csv", csv.split("\n").slice(0, 9).join("\n")));
    await tag("name").waitFor();
    assert.equal(await filter.isHidden(), true);
    assert.equal(await tag("name").locator("option").count(), 9);
    assert.doesNotMatch(await tag("message").innerText(), /was not read|n’a pas été lu/);
    await tag("cancel").click();
  });

  test(engine + " exports a private workbook only on request, with one row per tag and start date", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 540 } });
    const tag = id => page.locator("#tag-" + id);
    const events = [];
    page.on("download", f => events.push(f.suggestedFilename()));
    const input = [
      "start_day;tag_type_code;custom_name;comment;end_day;id",
      "2026-02-01;custom;=1+2;SECRET;2026-02-03;event1",
      "2026-02-01;custom;=1+2;SECRET;;event2",
      "2024-02-29;tag_generic_walk;;SECRET;;event3",
      "2024-03-02;custom;tag_generic_walk;SECRET;;event4",
      "2026-02-02;custom;Café & <tea>  _x0041_;SECRET;;event5",
      "2026-04-01;custom;Contradiction;SECRET;;event6",
      "2026-04-02;custom;Contradiction;SECRET;;event6",
      "2026-04-03;custom;" + "x".repeat(161) + ";SECRET;;event7",
      ...ids.map(i => day(i) + ";tag_number_" + i + ";;SECRET;;"),
    ].join("\n");
    for (const fr of [false, true]) {
      await page.goto(viewer.href.split("?")[0] + "?lang=" + (fr ? "fr" : "en") + "#tag-dates");
      await tag("picker").setInputFiles(ouraZip({
        "enhancedtag.csv": input,
        "tag.csv": 'day,tags\n2027-01-06,"[""tag_generic_other""]"',
      }));
      await tag("enhanced").click();
      await tag("filter").fill("Café");
      const message = await tag("message").innerText();
      assert.match(message, fr ? /trop long\) · 1/ : /overly long name\) · 1/);
      assert.match(message, fr ? /^enhancedtag\.csv\s+tag\.csv n’a pas été lu.*Changer de fichier/ :
        /^enhancedtag\.csv\s+tag\.csv was not read.*Change file/);
      assert.equal(await tag("name").locator("option").count(), 2);
      assert.ok(await tag("xlsx").isHidden());
      await tag("book").locator("summary").press("Enter");
      await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => document.activeElement.id), "tag-xlsx");
      assert.match(await tag("private").innerText(), fr ? /noms et toutes les années/ : /names and years/);
      assert.equal(events.length, 0);
      const [file] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
      assert.deepEqual(events, ["oura-tags.xlsx"]);
      events.length = 0;
      const rows = JSON.parse(execFileSync("python3", ["-c", String.raw`
import datetime, json, re, sys, zipfile
from xml.etree import ElementTree as ET
z = zipfile.ZipFile(sys.argv[1])
for part in z.namelist():
    assert not re.search(b'SECRET|event[0-9]|Contradiction|tag_generic_other', z.read(part))
sheet = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
assert not sheet.findall('.//{*}f')
result = []
for i, row in enumerate(sheet.findall('.//{*}row')):
    cells = ["", "", ""]
    for cell in row:
        col = ord(cell.get('r')[0]) - ord('A')
        if i and col == 0:
            assert cell.get('s') == '2'
            cells[0] = (datetime.date(1899,12,30) + datetime.timedelta(days=int(cell.findtext('{*}v')))).isoformat()
        else:
            assert cell.get('t') == 'inlineStr'
            cells[col] = cell.findtext('{*}is/{*}t')
    result.append(cells)
print(json.dumps(result))
`, await file.path()], { encoding: "utf8" }));
      assert.deepEqual(rows, [
        fr ? ["Date", "Tag Oura", "Tag personnalisé"] : ["Date", "Oura tag", "Custom tag"],
        ["2024-02-29", "tag_generic_walk", ""],
        ["2024-03-02", "", "tag_generic_walk"],
        ["2026-02-01", "", "=1+2"],
        ["2026-02-02", "", "Café & <tea>  _x005F_x0041_"],
        ...ids.map(i => [day(i), "tag_number_" + i, ""]),
      ]);
      assert.ok(await tag("dialog").evaluate(d => d.scrollWidth <= d.clientWidth + 1));
      await tag("retry").click();
      assert.ok(await tag("book").isHidden());
      assert.ok(!await tag("book").evaluate(d => d.open));
      assert.doesNotMatch(await page.content(), /Café &amp; &lt;tea&gt;|tag_number_0/);
    }
  });

  test(engine + " counts tag start dates without reading nights or exposing names in a link", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({
      offline: true, timezoneId: "Pacific/Kiritimati", viewport: { width: 320, height: 520 },
    });
    const errors = [];
    page.setDefaultTimeout(6500);
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => { if (!/^(file|data|blob):/.test(r.url())) errors.push(r.url()); });
    await page.addInitScript(() => {
      window.copied = [];
      Object.defineProperty(navigator, "clipboard", { value: { writeText: url => window.copied.push(url) } });
    });
    const tag = id => page.locator("#tag-" + id);
    const saveDates = async (scope, dates) => {
      assert.ok(await tag(scope).isVisible());
      const [file] = await Promise.all([page.waitForEvent("download"), tag(scope).press("Enter")]);
      assert.equal(file.suggestedFilename(), "oura-tag-dates.csv");
      assert.equal(await readFile(await file.path(), "utf8"), ["start_day", ...dates, ""].join("\r\n"));
      assert.ok(await tag("dialog").isVisible());
    };
    const history = [
      "start_day,tag_type_code,custom_name,comment,end_day",
      "2024-02-29,custom,Private tag,Never show,2024-03-03",
      "2026-02-28,custom,Private tag,Never show,",
      "2026-02-28,custom,Private tag,Never show,",
      "2026-02-01,custom,Private tag,Never show,",
      "2026-12-31,custom,Private tag,Never show,2027-01-01",
      "2026-01-01,tag_generic_walk,,Never show,",
      "2026-01-02,,Private tag,Never show,",
      "2026-01-03,,,Never show,",
    ].join("\n");
    for (const fr of [false, true]) {
      const url = viewer.href.split("?")[0] + "?lang=" + (fr ? "fr" : "en") + "#tag-dates";
      await page.goto(url);
      await tag("dialog").waitFor();
      assert.equal(await tag("intro").isVisible(), false);
      assert.equal(await tag("standalone").isVisible(), true);
      await tag("picker").setInputFiles(ouraZip({ "enhancedtag.csv": history, "sleepmodel.csv": "not a sleep file" }));
      await tag("name").waitFor();
      assert.match(await tag("message").innerText(), fr ? /Lignes ou codes écartés · 1/ : /Skipped rows or codes · 1/);
      const option = tag("name").locator("option").filter({ hasText: "Private tag" });
      await tag("name").selectOption(await option.getAttribute("value"));
      assert.ok(await tag("months").isVisible());
      assert.equal(await tag("when").isVisible(), false);
      assert.equal(await tag("apply").isVisible(), false);
      assert.equal(await tag("total").innerText(), fr ? "2026 · 3 jours" : "2026 · 3 days");
      assert.deepEqual(await tag("months").locator("dd").allTextContents(), ["1, 28", "31"]);
      assert.deepEqual(await tag("months").locator("dt").allTextContents(), fr
        ? ["février · 2 jours", "décembre · 1 jour"] : ["February · 2 days", "December · 1 day"]);
      assert.match(await tag("csv").innerText(), /2026/);
      await saveDates("csv", ["2026-02-01", "2026-02-28", "2026-12-31"]);
      await tag("year").selectOption("2024");
      assert.match(await tag("csv").innerText(), /2024/);
      await saveDates("all", ["2024-02-29", "2026-02-01", "2026-02-28", "2026-12-31"]);
      await saveDates("csv", ["2024-02-29"]);
      assert.equal(await tag("months").locator("dd").innerText(), "29");
      assert.equal(await tag("months").locator(".tag-days span").count(), 29);
      assert.equal(await tag("months").locator(".tag-days span.present:last-child").count(), 1);
      assert.doesNotMatch(await page.content(), /Never show/);
      await tag("copy").click();
      assert.deepEqual(await page.evaluate(() => window.copied), ["https://maximemichaud.github.io/oura-dashboard/#tag-dates"]);
      assert.equal(page.url(), url);
      await tag("retry").click();
      assert.equal(await tag("csv").textContent(), "");
      assert.equal(await tag("all").textContent(), "");
      assert.equal(await tag("year").locator("option").count(), 0);
      assert.equal(await tag("months").textContent(), "");
      assert.doesNotMatch(await page.content(), /Private tag/);
      // A dropped tag file is only accepted while the picker is waiting.
      const drop = day => page.evaluate(day => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File(['day;tags\n' + day + ';["tag_generic_walk"]'], "tag.csv", { type: "text/csv" }));
        const box = document.getElementById("tag-dialog");
        const fire = type => box.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
        fire("dragover");
        const accepted = box.classList.contains("dragging");
        fire("drop");
        return accepted;
      }, day);
      assert.equal(await drop("2020-01-02"), true);
      await tag("name").waitFor();
      await tag("name").selectOption({ index: 1 });
      assert.equal(await drop("2020-03-09"), false);
      assert.ok(await tag("all").isHidden());
      await saveDates("csv", ["2020-01-02"]);
      assert.equal(await tag("months").locator("dd").innerText(), "2");
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.querySelector("#tag-name").options.length);
      assert.equal(await tag("months").textContent(), "");
      assert.doesNotMatch(await page.content(), /Private tag|tag_generic_walk/);
      assert.ok(await page.isVisible("#welcome"));
      await page.click("#tags-start");
      await tag("choose").waitFor();
      assert.ok(await tag("settings").isHidden());
      await tag("cancel").click();
    }
    assert.deepEqual(errors, []);
  });

  test(engine + " previews one tag history, adds confirmed dates and leaves names out of reports", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, timezoneId: "Pacific/Auckland", viewport: { width: 360, height: 640 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", req => { if (/^https?:/.test(req.url())) errors.push(req.url()); });
    page.setDefaultTimeout(7000);
    const tag = id => page.locator("#tag-" + id);
    const marks = () => page.textContent("#mark-picked");
    const clean = async () => {
      await tag("dialog").waitFor({ state: "hidden" });
      await page.waitForFunction(() => !document.getElementById("tag-name").options.length);
      assert.doesNotMatch(await page.content(), privateText);
      assert.equal(await tag("months").textContent(), "");
      assert.equal(await tag("year").locator("option").count(), 0);
      assert.equal(page.url(), viewer.href);
    };
    await page.goto(viewer.href);
    await page.setInputFiles("#picker", files);
    await page.waitForSelector("#mark-panel");
    await clean();
    await page.click("#mark-stretch");
    assert.equal(await page.isDisabled("#mark-tags"), true);
    await page.click("#mark-stretch");
    await page.click('#mark-days button[data-day="' + day(3) + '"]');
    assert.equal(await marks(), "1 night in 1 day");
    await page.locator("#mark-tags").press("Enter");
    await tag("picker").setInputFiles(files);
    await tag("files").waitFor();
    assert.doesNotMatch(await page.content(), privateText);
    await tag("enhanced").click();
    await tag("settings").waitFor();
    assert.equal(await tag("name").inputValue(), "");
    assert.equal(await tag("when").inputValue(), "");
    assert.doesNotMatch(await tag("dialog").textContent(), /PRIVATE NOTE|tag_generic_tea|HIDDEN/);
    const pick = async text => {
      const index = await tag("name").locator("option").evaluateAll((items, s) => items.find(o => o.text.includes(s)).value, text);
      await tag("name").selectOption(index);
    };
    await pick("tag_generic_walk");
    assert.equal(await tag("preview").isVisible(), false);
    await tag("history").locator("summary").click();
    assert.equal(await tag("total").innerText(), "2027 · 14 days");
    assert.equal(await tag("months").locator("dt").innerText(), "January · 14 days");
    assert.equal(await tag("months").locator("dd").innerText(), "1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14");
    await tag("year").selectOption("2026");
    assert.equal(await tag("months").locator("dt").innerText(), "December · 2 days");
    assert.equal(await tag("months").locator("dd").innerText(), "30, 31");
    assert.equal(await tag("when").inputValue(), "");
    await tag("when").selectOption("0");
    assert.equal(await tag("year").inputValue(), "2026");
    await tag("next").click();
    assert.match(await tag("page").textContent(), /9–16/);
    await pick("PRIVATE NAME");
    assert.equal(await tag("selected").textContent(), "<PRIVATE NAME>");
    assert.equal(await tag("total").innerText(), "2027 · 5 days");
    assert.equal(await tag("months").locator("dd").innerText(), "1, 2, 3, 4, 14");
    await tag("history").locator("summary").click();
    assert.equal(await tag("dialog").locator("private").count(), 0);
    assert.equal(await tag("pages").isVisible(), false);
    assert.equal(await tag("list").locator("tr").count(), 8);
    assert.match(await tag("list").locator("tr").first().textContent(), /Out of range/);
    await tag("when").selectOption("1");
    const cells = tag("list").locator("tr");
    assert.deepEqual(await cells.nth(2).locator("td").evaluateAll(cells => cells.map(cell => cell.lastChild.textContent)), ["2026-12-31", "2027-01-01", "No night"]);
    assert.deepEqual(await cells.nth(3).locator("td").evaluateAll(cells => cells.map(cell => cell.lastChild.textContent)), ["2027-01-01", "2027-01-02", "Already marked"]);
    assert.equal(await tag("apply").textContent(), "Add 5 marks");
    assert.equal(await marks(), "1 night in 1 day");
    assert.equal(await tag("dialog").evaluate(d => d.scrollWidth <= d.clientWidth), true);
    await tag("apply").press("Enter");
    await clean();
    assert.equal(await marks(), "6 nights in 6 days");
    assert.equal(await page.evaluate(() => document.activeElement.id), "mark-tags");
    assert.equal(await page.isVisible("#ranges-result"), true);
    await page.click("#mark-undo");
    assert.equal(await marks(), "1 night in 1 day");

    await page.click("#mark-tags");
    await tag("picker").setInputFiles(one("tag.csv", "day;text\n2026-12-31;HIDDEN"));
    await page.waitForFunction(() => document.getElementById("tag-message").textContent.includes("headers"));
    await tag("picker").setInputFiles(files);
    await tag("legacy").click();
    await tag("settings").waitFor();
    assert.match(await tag("message").innerText(), /^tag\.csv\s+enhancedtag\.csv was not read/);
    assert.match(await tag("name").textContent(), /tag_generic_tea/);
    assert.doesNotMatch(await tag("dialog").textContent(), /PRIVATE|HIDDEN/);
    await pick("tag_generic_tea");
    assert.equal(await tag("year").isDisabled(), true);
    assert.equal(await tag("total").textContent(), "2027 · 1 day");
    assert.equal(await tag("months").locator("dd").textContent(), "8");
    await tag("when").selectOption("1");
    await page.keyboard.press("Escape");
    await clean();
    assert.equal(await marks(), "1 night in 1 day");
    await page.keyboard.press("Escape");
    await page.click("#export");
    const [file] = await Promise.all([page.waitForEvent("download"), page.click("#save-report")]);
    const report = await readFile(await file.path(), "utf8");
    assert.doesNotMatch(report, privateText);
    const data = /<template id="oura-year-data">([^<]+)<\/template>/.exec(report)[1];
    assert.doesNotMatch(Buffer.from(data, "base64").toString(), /marks|PRIVATE|HIDDEN|tag_generic/);
    await page.click("#clear");
    await page.setInputFiles("#picker", one("sleepmodel.csv", sleep));
    await page.waitForSelector("#mark-panel");
    assert.equal(await marks(), "0 nights in 0 days");
    await clean();
    assert.deepEqual(errors, []);
  });

  test(engine + " discards a cancelled tag read before another person chooses a tag", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, timezoneId: "Pacific/Pago_Pago", viewport: { width: 320, height: 540 } });
    page.setDefaultTimeout(7000);
    await page.goto(viewer.href.replace("?lang=en", "?lang=fr"));
    const tag = id => page.locator("#tag-" + id);
    const open = async () => {
      await page.setInputFiles("#picker", one("sleepmodel.csv", sleep));
      await page.click("#mark-tags");
      await tag("dialog").waitFor();
    };
    await open();
    await page.evaluate(() => {
      const old = File.prototype.arrayBuffer;
      File.prototype.arrayBuffer = function () {
        if (this.name !== "enhancedtag.csv") return old.call(this);
        File.prototype.arrayBuffer = old;
        return new Promise(resolve => {
          window.finishFirst = () => old.call(this).then(resolve);
        });
      };
    });
    await tag("picker").setInputFiles(one("enhancedtag.csv", tags));
    await page.waitForFunction(() => typeof window.finishFirst === "function");
    await tag("cancel").click();
    await page.keyboard.press("Escape");
    await page.click("#clear");
    await open();
    const id = "ab00cafe-0001-0002-0003-000000000004";
    await tag("picker").setInputFiles([
      one("tag.csv", 'day;tags\n2026-12-31;["' + id + '"]'),
      one("customtagtype.csv", "id;name\n" + id + ";Balade"),
    ]);
    await tag("name").waitFor();
    await page.evaluate(() => window.finishFirst());
    await tag("name").selectOption({ index: 1 });
    await tag("when").selectOption("0");
    assert.equal(await tag("selected").textContent(), "Balade");
    assert.equal(await tag("apply").textContent(), "Ajouter 1 marque");
    await page.evaluate(() => document.documentElement.style.fontSize = "200%");
    assert.equal(await tag("dialog").evaluate(d => d.scrollWidth <= d.clientWidth), true);
    assert.doesNotMatch(await page.content(), privateText);
    await tag("retry").click();
    assert.doesNotMatch(await page.content(), /Balade/);
    await tag("picker").setInputFiles(one("tag.csv", 'day;tags\n2026-12-31;["tag_generic_walk"]'));
    await tag("name").waitFor();
    assert.equal(await tag("when").inputValue(), "");
    await tag("name").selectOption({ index: 1 });
    await tag("when").selectOption("1");
    await tag("history").locator("summary").click();
    assert.equal(await tag("months").locator("dt").innerText(), "décembre · 1 jour");
    assert.equal(await tag("months").locator("dd").innerText(), "31");
    assert.equal(await tag("dialog").evaluate(d => d.scrollWidth <= d.clientWidth), true);
    assert.match(await tag("count").textContent(), /Sans relevé/);
    assert.equal(await tag("apply").isDisabled(), true);
    await tag("cancel").click();
    assert.equal(await page.textContent("#mark-picked"), "0 nuit sur 0 jour");
  });
}
