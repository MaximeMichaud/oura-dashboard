import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import playwright from "playwright";
import { ouraZip } from "./year-fixtures.mjs";
import { OuraRecords } from "../web/year/records.mjs";
import { ZipCoverage } from "../web/year/coverage.mjs";

const nights = [
  "id;day;type;total_sleep_duration;average_hrv;deep_sleep_duration;lowest_heart_rate;light_sleep_duration;rem_sleep_duration;comment",
  "test-336;2026-12-29;long_sleep;25678;38;3012;44;7411;4001;not for export",
  "test-405;2026-12-30;long_sleep;20000;0;0;44;;;",
  "test-448;2026-12-31;nap;25000;71;1000;36;3000;2200;not for export",
  "test-510;2027-01-01;long_sleep;12000;45;2000;54;4500;1000;not for export",
  "test-579;2027-01-01;long_sleep;26000;0;0;;12500;;not for export",
  "test-639;2027-01-02;long_sleep;0;88;60;60;;;not for export",
  "test-694;2027-01-04;long_sleep;20000;43;;;14000;3300;not for export",
].join("\n");
const source = {
  "sleepmodel.csv": nights,
  "dailysleep.csv": "day,score\n2026-12-31,56\n2027-01-02,70\n2027-01-02,65\n2027-01-03,71",
  "dailyactivity.csv": "day;score;steps;non_wear_time\n2026-12-31;94;23456;80\n2027-01-01;0;;86400\n2027-01-02;;0;780",
};
const members = (sample) => new Map(Object.entries(sample).map(([k, v]) => [k, async () => new Blob([v])]));
const scan = (sample) => ZipCoverage.inspect(members(sample), OuraRecords);
const line = (data, key, first) => ZipCoverage.rows(data, first).find((r) => r.key === key);

test("the ZIP check discards earlier rows if access is lost during a later member", async () => {
  const files = members(source);
  files.set("dailyactivity.csv", async () => {
    throw Object.assign(new Error("File changed"), { code: "UNREADABLE" });
  });
  await assert.rejects(ZipCoverage.inspect(files, OuraRecords), { code: "UNREADABLE" });
});

test("a wrong column count in every main sleep row is distinct from a missing duration", async () => {
  const csv = "id;day;type;total_sleep_duration;average_hrv\n2026-12-31;long_sleep;25200;50";
  await assert.rejects(OuraRecords.read(new Blob([csv])), { code: "SHIFTED_ROWS" });
  const result = await scan({ ...source, "sleepmodel.csv": csv });
  assert.equal(result.files[0], "shifted");
  assert.ok(!result.sleep && result.daily);
  const blank = await scan({ "sleepmodel.csv": csv.replace("2026-12-31;long_sleep;25200", "a;2026-12-31;long_sleep;") });
  assert.equal(blank.files[0], "empty");
});

test("a ZIP check counts dates, keeps no values or notes and never shifts steps to a sleep date", async () => {
  const data = await scan(source);
  assert.deepEqual(data.bounds, ["2026-12-29", "2027-01-04"]);
  assert.ok(data.sleep && data.daily);
  assert.deepEqual(line(data, "sleep", "2027-01-01"), {
    key: "sleep", count: 2, total: 4, first: "2027-01-01", last: "2027-01-04", before: null,
  });
  assert.equal(line(data, "sleepScore", "2026-12-31").count, 2);
  assert.equal(line(data, "readiness").count, 0);
  assert.equal(line(data, "steps", "2027-01-01").count, 1);
  assert.equal(line(data, "steps", "2027-01-01").first, "2027-01-02");
  assert.equal(line(data, "activityScore").last, "2026-12-31");
  assert.equal(line(data, "deep", "2027-01-01").count, 1);
  assert.equal(line(data, "hrv", "2027-01-01").first, "2027-01-04");
  assert.equal(line(data, "low", "2027-01-01").count, 0);
  assert.equal(line(data, "low", "2027-01-01").before, "2026-12-30");
  assert.equal(line(data, "rem", "2027-01-01").count, 1);
  assert.equal(line(data, "light", "2027-01-01").count, 2);
  assert.deepEqual(data.files, ["partial", "partial", "missing", "ok"]);
  assert.ok(ZipCoverage.rows(data, "2027-01-05").every((r) => !r.count && !r.first && !r.last));
  assert.equal(ZipCoverage.rows(data, "2027-02-29"), null);
  assert.doesNotMatch(JSON.stringify(data), /25678|23456|not for export/);
});

test("invalid CSVs have their own warning, and a good daily file works even without sleep", async () => {
  const data = await scan({ "sleepmodel.csv": "wrong header", "dailysleep.csv": "day,score\n2024-02-29,42" });
  assert.deepEqual(data.files, ["unreadable", "ok", "missing", "missing"]);
  assert.deepEqual(data.bounds, ["2024-02-29", "2024-02-29"]);
  assert.ok(!data.sleep && data.daily);
  const bad = await scan({ ...source, "dailyreadiness.csv": "day,steps\n2026-12-31,42" });
  assert.equal(bad.files[2], "unreadable");
  assert.ok(bad.sleep && bad.daily);
  assert.deepEqual(bad.excluded, ["dailyreadiness.csv"]);
  assert.equal(bad.offDays, 1);
  assert.equal(bad.unwornScores, 0);
  const kept = await scan({ "dailyactivity.csv": "day;score;non_wear_time\n2027-01-01;88;86400" });
  assert.equal(kept.unwornScores, 1);
  assert.equal(line(kept, "activityScore").count, 1);
  assert.equal(kept.offDays, 0); // no steps column to warn about
  assert.equal(line(bad, "steps").count, 2);
  assert.equal(line(bad, "sleep").count, 4);
  const empty = await scan({ "sleepmodel.csv": nights.split("\n")[0], "dailyactivity.csv": "day,score\n2024-01-01,0" });
  assert.deepEqual(empty.files, ["empty", "missing", "missing", "empty"]);
  assert.deepEqual(empty.bounds, []);
  assert.ok(!empty.sleep && !empty.daily);
});

test("a readable sleep file without a usable duration is distinct from a conflicting night or broken CSV", async () => {
  const header = "id;day;type;total_sleep_duration;average_hrv\n";
  const row = "a;2026-12-31;long_sleep;";
  for (const duration of ["0", "", "86401"]) {
    const data = await scan({ ...source, "sleepmodel.csv": header + row + duration + ";50" });
    assert.equal(data.files[0], "empty");
    assert.ok(!data.sleep && data.daily);
    assert.equal(line(data, "hrv").count, 0);
  }
  const sleep = nights + "\n" + nights.split("\n")[1].replace("25678", "25679");
  const conflict = await scan({ ...source, "sleepmodel.csv": sleep });
  assert.equal(conflict.files[0], "conflict");
  assert.ok(!conflict.sleep && conflict.daily);
  assert.equal(line(conflict, "sleep").count, 0);
  const bad = await scan({ "dailyactivity.csv": "", "dailyreadiness.csv": "day,steps\n2027-01-02,700" });
  assert.deepEqual(bad.excluded, ["dailyreadiness.csv", "dailyactivity.csv"]);
  assert.equal(bad.daily, false);
});

test("closing a ZIP check stops before the next file and discards a suspended result", async () => {
  const stop = new AbortController();
  let calls = 0;
  const files = new Map([...members(source)].map(([k, fn]) => [k, () => {
    calls++;
    stop.abort();
    return fn();
  }]));
  assert.equal(await ZipCoverage.inspect(files, OuraRecords, stop.signal), null);
  assert.equal(calls, 1);
});

test("matching counts or totals can hide changes to individual Oura nights", () => {
  const old = new Map([["2026-12-31", 18001], ["2027-01-01", 23456], ["2027-01-02", 3600], ["2027-01-06", 17]]);
  const open = new Map([["2027-01-06", 17], ["2027-01-02", 3601], ["2027-01-01", 23455], ["2027-01-03", 18001]]);
  assert.deepEqual(ZipCoverage.compare(old, open), {
    same: 1, changed: ["2027-01-02", "2027-01-01"], earlier: ["2026-12-31"], current: ["2027-01-03"],
  });
  assert.equal(ZipCoverage.compare(old, old).same, 4);
  assert.equal(ZipCoverage.compare(new Map(), open).current.length, 4);
});

test("night durations in two exports give no evidence of why a date occurs in only one", async () => {
  const main = (day, seconds) => day + ",long_sleep," + seconds;
  const values = async rows => {
    const f = new Blob([["id,day,type,total_sleep_duration", ...rows.map((row, i) => (i + 1) + "," + row)].join("\n")]);
    const data = await OuraRecords.read(f, null, { membershipOnly: true });
    return new Map(data.nights.map(night => [night.day, night.sleep]));
  };
  const earlier = await values([main("2026-12-30", 16000), main("2026-12-31", 20000), main("2027-01-01", 28800)]);
  const current = await values([main("2026-12-31", 20000), main("2027-01-01", 18000),
    main("2027-01-01", 10800), "2027-01-02,sleep,2700"]);
  assert.deepEqual(ZipCoverage.compare(earlier, current), {
    same: 1, changed: ["2027-01-01"], earlier: ["2026-12-30"], current: [],
  });
});

const viewer = new URL("../streamlit/year/index.html", import.meta.url).href;

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " compares all dates only on request and forgets the earlier export", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 568 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
    const earlier = [
      "day,type,total_sleep_duration,comment,id",
      "2026-12-28,long_sleep,21600,private comment,1",
      "2026-12-29,long_sleep,25679,,2",
      "2026-12-30,long_sleep,20000,,3",
      "2026-12-31,sleep,1800,,4",
      "2027-01-01,long_sleep,12000,,5",
      "2027-01-01,long_sleep,25999,,6",
    ].join("\n");
    const archive = content => ({
      ...ouraZip({ "sleepmodel.csv": content }), name: "private.zip",
    });
    const csv = text => ({ name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(text) });
    const get = name => page.locator("#coverage-" + name);
    const choose = async file => {
      const opening = page.waitForEvent("filechooser");
      await get("compare").press("Enter");
      const chooser = await opening;
      assert.ok(!chooser.isMultiple());
      await chooser.setFiles(file);
    };
    const wait = word => page.waitForFunction(word =>
      document.getElementById("coverage-status-old").textContent.includes(word), word);
    for (const fr of [false, true]) {
      await page.goto(viewer + "?lang=" + (fr ? "fr" : "en") + "#check-export");
      await get("choose").waitFor();
      await get("file").setInputFiles(fr ? csv(nights) : archive(nights));
      await get("span").waitFor();
      await get("since").fill("2027-01-04");
      assert.ok(await get("compare").isHidden());
      await get("changes").locator("summary").press("Enter");
      await choose(fr ? archive(earlier) : csv(earlier));
      await wait(fr ? "inchangée" : "unchanged");
      assert.match(await get("status-old").innerText(), /1/);
      assert.match(await get("status-old").innerText(), fr ? /ignorée/ : /skipped/);
      const list = get("differences");
      const groups = list.locator("summary");
      assert.deepEqual((await groups.allTextContents()).map(s => s.match(/\d+/g)), [["2"], ["1"], ["1"]]);
      for (const item of await groups.all()) await item.press("Enter");
      const out = await list.innerText();
      assert.match(out, /2026-12-29.*7:07:59 → 7:07:58/);
      assert.match(out, /2027-01-01.*7:13:19 → 7:13:20/);
      assert.match(out, /2026-12-28.*6:00:00 → –/);
      assert.match(out, /2027-01-04.*– → 5:33:20/);
      assert.doesNotMatch(out, /private|2026-12-3[01]|2027-01-02/);
      assert.ok(await get("dialog").evaluate(d => d.scrollWidth <= d.clientWidth));
      await choose(csv("day,sleep_minutes\n2026-12-28,360"));
      await wait(fr ? "impossible" : "Could not");
      assert.equal(await list.textContent(), "");
      await choose(csv(earlier.replace("25999,,6", "25999,,5")));
      await wait(fr ? "se contredisent" : "disagree");
      assert.equal(await list.textContent(), "");
      await choose(csv("day,type,total_sleep_duration\n2025-12-31,long_sleep,28800"));
      await wait(fr ? "Aucune date commune" : "No common dates");
      assert.deepEqual((await groups.allTextContents()).map(s => s.match(/\d+/g)), [["1"], ["4"]]);
      await choose(archive(nights));
      await wait(fr ? "inchangée" : "unchanged");
      assert.match(await get("status-old").innerText(), /4/);
      assert.equal(await list.textContent(), "");
      await choose(csv(earlier));
      await groups.first().waitFor();
      // Switch files while the earlier CSV is still being read. Its result
      // must not replace the next person's dates, even if the dialog is open.
      await page.evaluate(() => {
        const input = document.getElementById("coverage-old");
        const read = File.prototype.arrayBuffer, compare = input.onchange;
        input.onchange = () => { window.pendingComparison = compare(); };
        File.prototype.arrayBuffer = async function () {
          if (this.name === "earlier.csv") {
            await new Promise(resolve => { window.releaseFile = resolve; });
            File.prototype.arrayBuffer = read;
          }
          return read.call(this);
        };
      });
      await choose({ ...csv(earlier), name: "earlier.csv" });
      await page.waitForFunction(() => !!window.releaseFile);
      assert.equal(await list.textContent(), "");
      await get("clear").press("Enter");
      await get("file").setInputFiles(csv("day,type,total_sleep_duration\n2024-05-01,long_sleep,24000"));
      await get("span").waitFor();
      await page.evaluate(() => { window.releaseFile(); return window.pendingComparison; });
      assert.match(await get("span").innerText(), /2024-05-01/);
      assert.equal(await get("status-old").textContent(), "");
      assert.equal(await list.textContent(), "");
      await get("clear").press("Enter");
      assert.doesNotMatch(await get("dialog").textContent(), /2026-12-28|7:07:59|private comment/i);
      assert.equal(await get("old").inputValue(), "");
      await get("file").setInputFiles({ ...csv(source["dailysleep.csv"]), name: "dailysleep.csv" });
      await get("span").waitFor();
      assert.ok(await get("changes").isHidden());
      await page.keyboard.press("Escape");
    }
    assert.deepEqual(errors, []);
  });

  test(engine + " opens the project without closing the current result or sending its address", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 320, height: 568 } });
    page.setDefaultTimeout(8000);
    const site = "https://viewer.invalid/?lang=fr&private=123";
    const repo = "https://github.com/MaximeMichaud/oura-dashboard";
    const html = await readFile(new URL(viewer));
    const visits = [];
    await page.context().route(/^https?:/, async route => {
      const request = route.request();
      if (request.url() === site) return route.fulfill({ contentType: "text/html", body: html });
      visits.push([request.url(), request.method(), request.headers().referer, request.postData()]);
      await route.fulfill({ contentType: "text/html", body: "<title>Project</title>" });
    });
    const zip = ouraZip({
      ...source,
      "sleepmodel.csv": nights + "\nnap;2026-12-31;sleep;1800;;;;;;private",
      "workout.csv": "day,start_datetime,end_datetime,activity\n2026-12-31,2026-12-31T10:00:00Z,2026-12-31T11:00:00Z,run",
      "heartrate.csv": "timestamp,bpm,source\n2026-12-31T11:00:00Z,65,awake",
    });
    const routes = { coverage: "check-export", days: "daily-csv", steps: "step-totals",
      naps: "naps", crowns: "crowns", workouts: "workouts", pulse: "heart-rate-csv" };
    for (const [key, hash] of Object.entries(routes)) {
      await page.goto("about:blank");
      await page.goto(site + "#" + hash);
      const get = name => page.locator("#" + key + "-" + name);
      const dialog = get("dialog");
      const link = dialog.getByRole("link", { name: "Code sur GitHub" });
      await dialog.waitFor();
      assert.ok(await link.isHidden());
      await get(key === "coverage" ? "file" : "picker").setInputFiles(zip);
      const result = get(key === "coverage" ? "output" : "data");
      await result.waitFor();
      const before = await result.innerText();
      assert.ok(before.trim() && await link.isVisible(), key);
      assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
      assert.deepEqual(visits, []);
      const popup = page.waitForEvent("popup");
      await link.press("Enter");
      const project = await popup;
      await project.waitForLoadState("domcontentloaded");
      assert.equal(await project.evaluate(() => window.opener === null), true);
      await project.close();
      assert.deepEqual(visits.splice(0), [[repo, "GET", undefined, null]]);
      assert.ok(await result.isVisible());
      assert.equal(await result.innerText(), before);
      await get("clear").click();
      assert.ok(await link.isHidden());
    }
  });

  test(engine + " shares only an empty tool while keeping the ZIP check and daily results open", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 590 } });
    page.setDefaultTimeout(5500);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
    page.on("download", () => errors.push("unexpected download"));
    await page.addInitScript(() => {
      window.shared = [];
      Object.defineProperties(navigator, {
        clipboard: { value: { writeText: async text => {
          if (window.refuse) throw new Error();
          window.shared.push(text);
        } } },
        canShare: { value: () => true },
        share: { value: async data => { window.shared.push(data); } },
      });
    });
    const get = id => page.locator("#" + id);
    const zip = { ...ouraZip(source), name: "private-person-2027.zip" };
    for (const lang of ["en", "fr"]) {
      await page.goto(viewer + "?lang=" + lang + "&private-value=36#check-export");
      await get("coverage-choose").waitFor();
      assert.ok(await get("coverage-copy").isHidden());
      await get("coverage-file").setInputFiles(zip);
      await get("coverage-output").waitFor();
      await get("coverage-since").fill("2027-01-02");
      for (const [tool, path, field, result] of [["coverage", "#check-export", "since", "list"], ["days", "#daily-csv", "first", "table"]]) {
        const item = id => get(tool + "-" + id);
        if (tool === "days") {
          await get("coverage-days").press("Enter");
          await item("data").waitFor();
          assert.equal(await get("coverage-status").innerText(), "");
          await item(field).fill("2027-01-01");
        }
        const url = "https://maximemichaud.github.io/oura-dashboard/" + path;
        const date = await item(field).inputValue();
        const answer = await item(result).textContent();
        assert.ok(answer.length > 20);
        await item("copy").press("Enter");
        await item("share").press("Enter");
        assert.deepEqual(await page.evaluate(() => window.shared.splice(0)), [url, { url }]);
        await page.evaluate(() => { window.refuse = true; });
        await item("copy").click();
        assert.equal(await item("status").locator(".manual-address").textContent(), url);
        await page.evaluate(() => { window.refuse = false; });
        assert.equal(await item(field).inputValue(), date);
        assert.equal(await item(result).textContent(), answer);
        assert.ok(await item("dialog").evaluate(d => d.open && d.scrollWidth <= d.clientWidth + 1));
      }
      await get("days-clear").press("Enter");
      assert.ok(await get("days-copy").isHidden());
      assert.equal(await get("days-status").textContent(), "");
      assert.equal(await get("days-table").textContent(), "");
      assert.ok(await get("days-choose").isVisible());
    }
    assert.deepEqual(errors, []);
  });

  test(engine + " checks just the selected Oura CSVs and passes only the requested files onward", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 590 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
    const csv = (name, data) => ({ name, mimeType: "text/csv", buffer: Buffer.from(data) });
    const sleep = csv("Sleep_2026-12-29_2027-01-04.CSV", nights);
    const activity = csv("DAILYACTIVITY.csv", source["dailyactivity.csv"]);
    const scores = csv("dailysleep.csv", source["dailysleep.csv"]);
    const bad = csv("dailyreadiness.csv", "day;steps\n2026-12-31;7890");
    const selected = [activity, bad, sleep, scores];
    const input = page.locator("#coverage-file");
    await page.addInitScript(() => {
      const read = File.prototype.arrayBuffer;
      window.reads = [];
      File.prototype.arrayBuffer = function () {
        window.reads.push(this.name);
        return read.call(this);
      };
    });
    const reads = () => page.evaluate(() => window.reads.splice(0).sort());
    const pick = async files => {
      await input.setInputFiles(files);
      await page.waitForSelector("#coverage-span");
      assert.equal(await input.inputValue(), "");
    };
    await page.goto(viewer + "?lang=fr#check-export");
    await page.waitForSelector("#coverage-choose");
    await page.setViewportSize({ width: 320, height: 454 });
    const bounds = await page.locator("#coverage-choose").boundingBox();
    assert.ok(bounds.y > 0 && bounds.y + bounds.height <= 454);
    await page.setViewportSize({ width: 320, height: 590 });
    const choosing = page.waitForEvent("filechooser");
    await page.locator("#coverage-choose").press("Enter");
    const chooser = await choosing;
    assert.equal(chooser.isMultiple(), true);
    await chooser.setFiles(selected);
    await page.waitForSelector("#coverage-span");
    assert.deepEqual(await reads(), selected.map(x => x.name).sort());
    assert.match(await page.innerText("#coverage-span"), /2026-12-29.*2027-01-04/);
    assert.match(await page.innerText("#coverage-files"), /dailyreadiness\.csv · Lecture impossible/);
    const lines = page.locator("#coverage-list article");
    assert.equal(await lines.nth(7).locator("b").textContent(), "–");
    assert.equal(await lines.nth(7).locator("span").textContent(), "Lecture impossible");
    assert.doesNotMatch(await page.innerText("#coverage-dialog"), /not for export|_2026|_2027/);
    assert.ok(await page.isHidden("#coverage-reuse-option"));
    assert.ok(!await page.isChecked("#coverage-reuse"));
    assert.ok(await page.locator("#coverage-dialog").evaluate(d => d.clientWidth >= d.scrollWidth - 1));
    const include = page.locator("#coverage-include");
    assert.ok(await include.isVisible());
    assert.equal(await include.isChecked(), false);
    await page.fill("#coverage-since", "2027-01-02");
    await page.locator("#coverage-days").press("Enter");
    await page.waitForSelector("#days-data");
    assert.deepEqual(await reads(), [activity.name, scores.name].sort());
    assert.match(await page.innerText("#days-excluded"), /dailyreadiness\.csv/);
    assert.equal(await page.textContent("#coverage-list"), "");
    assert.match(await page.innerText("#days-table"), /2026|déc/);
    await page.keyboard.press("Escape");
    await page.click("#check-start");
    await pick(selected);
    await reads();
    await include.press("Space");
    await page.locator("#coverage-days").press("Enter");
    await page.waitForSelector("#days-data");
    assert.deepEqual(await reads(), [activity.name, sleep.name, scores.name].sort());
    assert.match(await page.innerText("#days-excluded"), /dailyreadiness\.csv/);
    assert.equal(await page.inputValue("#days-first"), "2026-12-29");
    assert.equal(await page.inputValue("#days-last"), "2027-01-04");
    assert.equal(await include.isChecked(), false);
    assert.ok(await page.isVisible("#days-sleep-sum"));
    assert.ok(!await page.isChecked("#days-burn") && !await page.isChecked("#days-temp"));
    await page.keyboard.press("Escape");
    await page.click("#check-start");
    await pick([sleep]);
    assert.ok(await include.isHidden());
    assert.match(await page.innerText("#coverage-files"), /dailyactivity\.csv · Non sélectionné/);
    for (const i of [6, 7, 8, 9]) {
      assert.equal(await lines.nth(i).locator("b").textContent(), "–");
      assert.equal(await lines.nth(i).locator("span").textContent(), "Non sélectionné");
    }
    assert.ok(await page.isHidden("#coverage-days"));
    await page.click("#coverage-clear");
    await pick([activity, csv("dailysleep.csv", "day,score\n2026-12-31,0")]);
    assert.equal(await lines.nth(6).locator("b").textContent(), "0 jour");
    assert.equal(await lines.nth(6).locator("span").textContent(), "Aucune mesure utilisable");
    await page.click("#coverage-clear");
    await pick([activity, scores]);
    assert.ok(await page.isHidden("#coverage-nights"));
    assert.doesNotMatch(await page.innerText("#coverage-output"), /Lecture impossible|2027-01-04/);
    await page.click("#coverage-clear");
    await reads();
    for (const others of [[csv("private-secret.csv", nights)], [csv("sleepmodel.csv", nights)], [ouraZip(source)]]) {
      await input.setInputFiles([sleep, ...others]);
      await page.waitForSelector("#coverage-error");
      assert.ok(await page.isHidden("#coverage-output"));
      assert.doesNotMatch(await page.innerText("#coverage-error"), /secret|_2026|_2027/);
      assert.deepEqual(await reads(), []);
    }
    await page.keyboard.press("Escape");
    await page.goto(viewer + "?lang=en#check-export");
    await page.waitForSelector("#coverage-choose");
    await pick(selected.toReversed());
    await reads();
    await page.locator("#coverage-nights").press("Enter");
    await page.waitForSelector("#results");
    assert.deepEqual(await reads(), [sleep.name]);
    assert.equal(await page.textContent("#coverage-files"), "");
    assert.ok(await page.isHidden("#current-zip"));
    assert.ok(await page.isHidden("#daily-files-box"));
    assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
    assert.deepEqual(errors, []);
  });

  test(engine + " checks the last dates locally and opens only the requested report", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({
      offline: true, locale: "fr-CA", viewport: { width: 320, height: 568 },
    });
    const errors = [];
    page.setDefaultTimeout(6000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (r) => { if (!/^(?:data|file|blob):/.test(r.url())) errors.push(r.url()); });
    for (const lang of ["en", "fr"]) {
      await page.goto(viewer + "?lang=" + lang);
      const sleep = "day;type;total_sleep_duration;note\n2027-01-01;long_sleep;25200;PRIVATE";
      const selected = {
        "sleep.csv": sleep,
        "dailysleep_2026-12-31_2027-01-01.csv": "day;score\n2027-01-01;77",
        "dailyactivity_2026-12-31_2027-01-01.csv": "day;score;steps\n2026-12-31;84;5432",
      };
      const loose = Object.entries(selected).map(([name, data]) => ({
        name, mimeType: "text/csv", buffer: Buffer.from(data),
      }));
      for (const input of [ouraZip(selected), loose]) {
        await page.check("#include-daily");
        await page.setInputFiles("#picker", input);
        await page.waitForSelector("#results");
        await page.click("#night-table summary");
        const download = page.waitForEvent("download");
        await page.click("#night-download");
        const [header, row] = (await readFile(await (await download).path(), "utf8")).trim().split(/\r?\n/);
        const fields = Object.fromEntries(header.split(",").map((h, i) => [h, row.split(",")[i]]));
        assert.deepEqual([fields.day, fields.sleep_score, fields.previous_day_steps], ["2027-01-01", "77", "5432"]);
        assert.doesNotMatch(row, /PRIVATE/);
        await page.click("#clear");
      }
      await page.check("#include-daily");
      await page.setInputFiles("#picker", ouraZip({ ...selected, "dailyactivity.csv": "private" }));
      await page.waitForSelector("#results");
      await page.click("#daily-title");
      assert.match(await page.innerText("#daily-files"), /dailyactivity\.csv · (?:More than one|Plusieurs)/);
      assert.match(await page.innerText("#daily-files"), /dailysleep\.csv · 1/);
      assert.doesNotMatch(await page.innerText("#daily-files"), /private|_2026|_2027/i);
      await page.click("#clear");
      await page.check("#include-daily");
      await page.setInputFiles("#picker", [
        { ...loose[0], buffer: Buffer.from(sleep.replace("total_sleep_duration", "duration")) }, loose[1],
      ]);
      await page.waitForSelector("#notice");
      assert.match(await page.innerText("#notice"), /day, type .*total_sleep_duration/);
      assert.doesNotMatch(await page.innerText("#notice"), /ZIP|PRIVATE|missing|Il faut/);
      await page.uncheck("#include-daily");
      await page.setInputFiles("#picker", ouraZip({ "sleep.csv": "day,sleep_minutes\n2027-01-01,420" }));
      await page.waitForSelector("#notice");
      assert.match(await page.innerText("#notice"), /day, type .*total_sleep_duration/);
      await page.setInputFiles("#picker", ouraZip({ "sleep.csv": "id;" + sleep }));
      await page.waitForSelector("#check-missing");
      assert.match(await page.innerText("#notice"), /columns than the header|nombre de colonnes/);
      assert.doesNotMatch(await page.innerText("#notice"), /PRIVATE/);
    }

    await page.goto(viewer + "?lang=fr#check-export");
    const choose = async (entries) => {
      const chooser = page.waitForEvent("filechooser");
      await page.click("#coverage-choose");
      await (await chooser).setFiles(ouraZip(entries));
    };
    await choose({ ...source, "sleep_2026-12-01_2027-01-01.csv": nights });
    await page.waitForSelector("#coverage-error");
    assert.match(await page.innerText("#coverage-error"), /Plusieurs .*sleepmodel\.csv.*un exemplaire.*App Data/);
    assert.doesNotMatch(await page.innerText("#coverage-error"), /not for export|_2026|_2027/);
    assert.ok(await page.isHidden("#coverage-links"));
    await choose({ "profile.csv": "not for export" });
    await page.waitForSelector("#coverage-error");
    assert.match(await page.innerText("#coverage-error"), /quatre CSV/);
    assert.ok(await page.locator("#coverage-error").evaluate((e) => e === document.activeElement));
    await choose({ "dailyactivity.csv": "day;score;non_wear_time\n2027-01-01;88;86400" });
    await page.waitForSelector("#coverage-output");
    assert.match(await page.innerText("#coverage-files"), /Scores d’activité conservés.*24 h de non-port · 1/);
    assert.doesNotMatch(await page.innerText("#coverage-files"), /Pas écartés/);
    await page.click("#coverage-clear");
    assert.equal(await page.textContent("#coverage-files"), "");
    const broken = {
      ...source,
      "sleepmodel.csv": nights + "\n" + nights.split("\n")[1].replace("25678", "25679"),
      "dailyreadiness.csv": "day,steps\n2027-01-02,700",
    };
    await choose(broken);
    await page.waitForSelector("#coverage-output");
    assert.match(await page.innerText("#coverage-files"), /Deux versions/);
    assert.match(await page.innerText("#coverage-files"), /dailyreadiness\.csv · Lecture impossible/);
    assert.match(await page.innerText("#coverage-files"), /24 h de non-port · 1/);
    assert.ok(await page.isHidden("#coverage-nights"));
    assert.ok(await page.isHidden("#coverage-include"));
    assert.match(await page.innerText("#coverage-days"), /CSV quotidiens lisibles/);
    // A second click can land outside the smaller dialog while the ZIP is reopening.
    await page.evaluate(() => {
      const read = Blob.prototype.arrayBuffer;
      Blob.prototype.arrayBuffer = function () {
        Blob.prototype.arrayBuffer = read;
        return new Promise((resolve) => { window.releaseRead = () => resolve(read.call(this)); });
      };
    });
    await page.click("#coverage-days");
    await page.waitForSelector("#days-progress");
    await page.mouse.click(2, 2);
    assert.ok(await page.isVisible("#days-progress"));
    await page.evaluate(() => window.releaseRead());
    await page.waitForSelector("#days-excluded");
    assert.match(await page.innerText("#days-excluded"), /dailyreadiness\.csv/);
    assert.doesNotMatch(await page.innerText("#days-issues"), /préparation/i);
    assert.ok(await page.locator("#days-excluded").evaluate((p) => document.activeElement === p));
    await page.selectOption("#days-format", "csv");
    const pending = page.waitForEvent("download");
    await page.click("#days-save");
    const file = await pending;
    assert.equal(await readFile(await file.path(), "utf8"), [
      "day,sleep_score,readiness_score,activity_score,steps",
      "2026-12-31,56,,94,23456",
      "2027-01-01,,,,",
      "2027-01-02,,,,0",
      "2027-01-03,71,,,",
      "",
    ].join("\n"));
    await page.keyboard.press("Escape");
    await page.waitForSelector("#days-dialog", { state: "hidden" });
    await page.click("#check-start");
    await page.waitForSelector("#coverage-choose");
    await choose(source);
    await page.waitForSelector("#coverage-output");
    assert.match(await page.innerText("#coverage-days"), /Scores et pas/);
    assert.equal(await page.textContent("#days-excluded"), "");
    assert.equal(await page.inputValue("#coverage-since"), "2026-12-29");
    await page.fill("#coverage-since", "2027-01-01");
    const rows = page.locator("#coverage-list article");
    assert.deepEqual(await rows.locator("b").allTextContents(), [
      "2 jours", "1 jour", "2 jours", "1 jour", "1 jour", "0 jour",
      "1 jour", "–", "0 jour", "1 jour",
    ]);
    assert.equal(await rows.nth(5).locator("span").innerText(), "Dernière mesure le 2026-12-30");
    assert.equal(await rows.nth(7).locator("span").innerText(), "Fichier absent");
    assert.equal(await rows.last().locator("span").innerText(), "2027-01-02");
    assert.match(await page.innerText("#coverage-files"), /dailyreadiness\.csv · Fichier absent/);
    assert.doesNotMatch(await page.innerText("#coverage-output"), /25678|23456|not for export/);
    await page.fill("#coverage-since", "");
    assert.ok(await page.isHidden("#coverage-links"));
    assert.equal(await rows.count(), 0);
    await page.fill("#coverage-since", "2027-02-01");
    assert.match(await page.innerText("#coverage-result"), /Aucune mesure/);
    assert.match(await rows.first().innerText(), /2027-01-04/);
    await page.click("#coverage-all");
    assert.equal(await rows.first().locator("b").innerText(), "4 jours");
    await page.check("#coverage-include");
    await page.click("#coverage-clear");
    assert.doesNotMatch(await page.textContent("#coverage-dialog"), /2026-12-29|2027-01-04/);
    await choose(source);
    await page.waitForSelector("#coverage-nights");
    assert.equal(await page.isChecked("#coverage-include"), false);
    await page.check("#coverage-include");
    await page.click("#coverage-days");
    await page.waitForSelector("#days-data");
    assert.equal(await page.inputValue("#days-last"), "2027-01-04");
    assert.match(await page.innerText("#days-sleep-sum"), /4/);
    assert.equal(await page.isChecked("#coverage-include"), false);
    await page.keyboard.press("Escape");
    await page.click("#check-start");
    await choose(source);
    await page.waitForSelector("#coverage-nights");
    await page.click("#coverage-nights");
    await page.waitForSelector("#results");
    assert.ok(await page.isHidden("#daily-files-box"));
    assert.equal(await page.inputValue("#coverage-since"), "");
    await page.click("#clear");

    await page.goto(viewer + "?lang=en");
    const daily = { "dailyactivity.csv": "day,score,steps\n2026-12-31,89,3350" };
    await page.setInputFiles("#picker", ouraZip(daily));
    await page.waitForSelector("#check-missing");
    assert.match(await page.innerText("#notice"), /sleepmodel\.csv/);
    await page.focus("#check-missing");
    await page.keyboard.press("Enter");
    await page.waitForSelector("#coverage-choose");
    assert.ok(await page.isHidden("#coverage-output"));
    await choose(daily);
    await page.waitForSelector("#coverage-output");
    assert.equal(await rows.last().locator("b").innerText(), "1 day");
    assert.equal(await rows.first().locator("b").innerText(), "–");
    assert.equal(await rows.first().locator("span").innerText(), "File absent");
    assert.ok(await page.isHidden("#coverage-nights"));
    assert.ok(await page.isHidden("#coverage-include"));
    assert.ok(await page.isHidden("#coverage-reuse"));
    await page.click("#coverage-days");
    await page.waitForSelector("#days-data");
    assert.ok(await page.isHidden("#days-excluded"));
    assert.match(await page.innerText("#days-table"), /3350|3,350/);
    assert.doesNotMatch(await page.textContent("#coverage-dialog"), /2026-12-31/);
    await page.keyboard.press("Escape");
    await page.click("#check-start");
    await page.waitForSelector("#coverage-choose");
    assert.ok(await page.isHidden("#coverage-output"));
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, []);
  });

  test(engine + " opens the ZIP check from the membership guide in either language", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 560 } });
    page.setDefaultTimeout(6000);
    for (const [lang, dir] of [["en", "oura-without-subscription/"], ["fr", "fr/oura-sans-abonnement/"]]) {
      await page.goto(new URL(dir + "index.html", viewer).href);
      assert.equal(await page.locator('input[type="file"]').count(), 0);
      const start = viewer + "?lang=" + lang;
      assert.equal(await page.locator('a[href$="#daily-csv"]').evaluate((a) => a.href), start + "#daily-csv");
      await page.locator("#convert").press("Enter");
      await page.waitForSelector("#coverage-dialog[open]");
      assert.equal(page.url(), start + "#check-export");
      assert.equal(await page.locator("html").getAttribute("lang"), lang);
      await page.click("#coverage-help");
      assert.equal(await page.getAttribute("#membership-guide", "href"),
        "https://maximemichaud.github.io/oura-dashboard/" + dir);
      await page.click("#check-help");
      await page.waitForSelector("#coverage-choose");
      assert.ok(await page.isHidden("#coverage-output"));
    }
  });
}

test("average heart rate counts only usable main nights and sits with the other night metrics", async () => {
  const data = await scan({ ...source, "sleepmodel.csv": [
    "day,type,total_sleep_duration,average_heart_rate",
    "2026-12-31,long_sleep,24000,54.35",
    "2027-01-01,long_sleep,26000,broken",
    "2027-01-02,late_nap,900,45",
  ].join("\n") });
  const keys = ZipCoverage.rows(data).map((row) => row.key);
  assert.deepEqual(line(data, "avgHr"), {
    key: "avgHr", count: 1, total: 1, first: "2026-12-31", last: "2026-12-31", before: null,
  });
  assert.ok(keys.indexOf("avgHr") < keys.indexOf("sleepScore"));
  assert.equal(line(await scan(source), "avgHr"), undefined);
});
