import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import playwright from "playwright";
import { ouraZip } from "./year-fixtures.mjs";

const viewer = new URL("../streamlit/year/index.html", import.meta.url);
const site = "https://maximemichaud.github.io/oura-dashboard/";
const header = "timestamp;bpm;source\n";
const upload = ouraZip({
  "heartrate_0.csv": header + [
    "2026-03-08T06:59:59Z;78;awake",
    "2026-03-08T07:00:00Z;79;awake",
    "2026-11-01T05:30:00Z;70;awake",
    "2026-11-01T06:30:00Z;95;workout",
    "2026-11-01T06:30:59.999999Z;98;live",
    "2026-11-01T06:31:00Z;81;=PRIVATE()",
    "2026-11-01T06:35:00;80;rest",
  ].join("\n"),
  "heartrate_1.csv": header + "2026-11-01T01:30:00-04:00;70;awake\n2026-11-01T06:30:00Z;76;rest",
  "sleepmodel.csv": "unrelated and unreadable",
});
for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " keeps the selected awake trend, its coverage and the raw CSV separate", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, timezoneId: "America/Toronto", viewport: { width: 320, height: 640 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));
    const control = key => page.locator("#pulse-" + key);
    const text = key => control(key).textContent();
    const download = async (button, suffix) => {
      const [file] = await Promise.all([page.waitForEvent("download"), control(button).click()]);
      assert.equal(file.suggestedFilename(), "oura-heart-rate" + suffix + ".csv");
      return readFile(await file.path(), "utf8");
    };
    await page.goto(viewer.href + "?lang=en#heart-rate-csv");
    assert.equal(await control("help").isVisible(), true);
    const first = header + [
      "2026-12-27T14:00Z;44;awake", "2026-12-28T14:00Z;80;awake",
      "2026-12-31T23:00Z;66;sleep", "2027-01-01T02:00Z;50;awake",
    ].join("\n");
    const next = header + [
      "2027-01-01T02:00Z;50;awake", "2027-01-01T03:00Z;70;awake",
      "2027-01-02T12:00Z;55;awake", "2027-01-02T12:00Z;99;awake",
      "2027-01-04T12:00Z;170;workout",
    ].join("\n");
    await control("picker").setInputFiles(ouraZip({ "heartrate_1.csv": next, "heartrate_0.csv": first }));
    await control("result").waitFor();
    await control("view").selectOption("day");
    assert.match(await text("method"), /hours with more readings carry more weight/i);
    assert.match(await text("count"), /No usable.*awake/);
    assert.equal(await control("csv").isVisible(), false);
    await control("month").click();
    assert.match(await text("count"), /44 – 80 bpm.*3\/9 days.*4 readings/);
    assert.match(await text("notes"), /removed · 1.*disagree · 1/);
    assert.match(await text("reading"), /60 bpm.*2026-12-31/);
    assert.match(await text("stats"), /2 readings.*Median 60/);
    assert.equal(await control("raw-help").isVisible(), false);
    const slider = control("position");
    await slider.press("ArrowRight");
    assert.match(await text("reading"), /No usable reading.*2027-01-01/);
    assert.equal(await control("point").isVisible(), false);
    await slider.press("ArrowRight");
    assert.match(await slider.getAttribute("aria-valuetext"), /2027-01-02.*Conflicts · 1/);
    const days = await download("semi", "-awake-day");
    assert.match(days, /2027-01-02;0;1;;;;;awake;America\/Toronto;/);
    assert.doesNotMatch(days, /workout|sleep|;170;/);
    await control("view").selectOption("week");
    assert.match(await text("reading"), /70 bpm.*2026-12-28.*2027-01-03/);
    assert.match(await text("stats"), /2\/7 days/);
    assert.match(await text("method"), /hours with more readings carry more weight.*days with readings count equally/i);
    assert.equal(await control("point").isVisible(), true);
    const weekly = await download("csv", "-awake-week");
    assert.match(weekly, /2026-12-28,2027-01-03,2,7,3,1,70,70,50,80,65,65,75,75,/);
    await control("view").selectOption("month");
    assert.match(await text("reading"), /61.3 bpm.*2026-12-27.*2026-12-31/);
    await control("zone").selectOption("UTC");
    assert.match(await text("reading"), /60 bpm.*2027-01-01.*2027-01-04/);
    await slider.press("Home");
    assert.match(await text("reading"), /62 bpm.*2026-12-27.*2026-12-31/);
    assert.equal(await control("dialog").evaluate(d => d.scrollWidth <= d.clientWidth), true);
    await control("view").selectOption("raw");
    assert.equal(await control("raw-help").isVisible(), true);
    assert.equal(await text("method"), "");
    const raw = await download("csv", "");
    assert.match(raw, /UTC\+00:00,170,workout,0/);
    assert.equal(raw.trimEnd().split("\r\n").length, 9);
    await control("view").selectOption("week");
    await control("clear").click();
    await control("choose").waitFor();
    assert.equal(await control("view").inputValue(), "raw");
    assert.equal(await control("help").isVisible(), true);
    assert.doesNotMatch(await control("dialog").evaluate(d => d.outerHTML), /2026-|2027-|70 bpm/);
    assert.deepEqual(errors, []);
  });

  test(engine + " keeps recent heart rate ranges on the last local day and respects manual dates", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, timezoneId: "Europe/London" });
    page.setDefaultTimeout(8000);
    const control = key => page.locator("#pulse-" + key);
    const switchTo = place => control("zone").selectOption("Europe/" + place);
    const dates = async (start, end) => {
      assert.equal(await control("from").inputValue(), start);
      assert.equal(await control("to").inputValue(), end);
    };
    await page.goto(viewer.href + "?lang=en#heart-rate-csv");
    await control("picker").setInputFiles(ouraZip({ "heartrate.csv": header + [
      "2026-05-01T12:00:00Z;57;awake",
      "2026-05-12T12:00:00Z;58;awake",
      "2026-06-04T12:00:00Z;59;awake",
      "2026-06-08T12:00:00Z;70;awake",
      "2026-06-10T22:30:00Z;130;live",
    ].join("\n") }));
    await control("result").waitFor();
    await switchTo("Paris");
    await dates("2026-06-11", "2026-06-11");
    for (const [button, london, paris] of [["week", "2026-06-04", "2026-06-05"], ["month", "2026-05-12", "2026-05-13"]]) {
      await control(button).click();
      await switchTo("London");
      await dates(london, "2026-06-10");
      await switchTo("Paris");
      await dates(paris, "2026-06-11");
      const [file] = await Promise.all([page.waitForEvent("download"), control("csv").click()]);
      const csv = await readFile(await file.path(), "utf8");
      assert.equal(csv.trimEnd().split("\r\n").length, button === "week" ? 3 : 4);
      assert.match(csv, /2026-06-10T22:30:00Z,2026-06-11T00:30:00,UTC\+02:00,130,live,0\r\n$/);
    }

    const summary = control("clock").locator("summary");
    await summary.click();
    await control("from").fill("2026-06-11");
    await summary.click();
    await switchTo("London");
    await dates("2026-06-11", "2026-06-11");
    assert.match(await control("issue").textContent(), /Choose dates/);
    assert.equal(await control("from").isVisible(), true);
    assert.equal(await control("csv").isVisible(), false);
    await control("week").click();
    await summary.click();
    await control("start-at").fill("11:10");
    await switchTo("Paris");
    await dates("2026-06-04", "2026-06-10");
    assert.equal(await control("start-at").inputValue(), "11:10");
    await control("latest").click();
    await switchTo("London");
    await dates("2026-06-10", "2026-06-10");
  });

  test(engine + " blocks both heart rate downloads while a time is unfinished", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, locale: "en-US", timezoneId: "UTC" });
    page.setDefaultTimeout(8000);
    const control = key => page.locator("#pulse-" + key);
    await page.goto(viewer.href + "?lang=en#heart-rate-csv");
    await control("picker").setInputFiles(ouraZip({ "heartrate.csv": header + [
      "2026-10-14T02:50:00Z;71;rest",
      "2026-10-14T17:05:00Z;80;awake",
      "2026-10-14T21:40:59Z;86;awake",
      "2026-10-14T23:54:45Z;74;rest",
    ].join("\n") }));
    await control("result").waitFor();
    await control("clock").locator("summary").click();
    let count = 0;
    page.on("download", () => count++);
    for (const [key, value] of [["start-at", "17:05"], ["end-at", "21:40"]]) {
      const input = control(key);
      await input.focus();
      // An empty native time field may stay empty without firing input.
      await page.keyboard.press("0");
      await page.keyboard.press("9");
      assert.equal(await input.inputValue(), "");
      assert.ok(await input.evaluate(field => field.validity.badInput));
      await control("zone").focus();
      assert.match(await control("issue").textContent(), /complete each time/);
      assert.equal(await control("active").textContent(), "");
      assert.ok(await control("result").isHidden());
      for (const id of ["csv", "semi"]) await control(id).dispatchEvent("click");
      await input.fill(value);
      await control("result").waitFor();
    }
    const [file] = await Promise.all([page.waitForEvent("download"), control("csv").click()]);
    const csv = await readFile(await file.path(), "utf8");
    assert.equal(count, 1);
    assert.equal(csv.trimEnd().split("\r\n").length, 3);
    assert.match(csv, /17:05:00Z/);
    assert.match(csv, /21:40:59Z/);
    await control("whole").click();
    assert.equal(await control("start-at").inputValue(), "");
    assert.equal(await control("end-at").inputValue(), "");
    assert.ok(await control("result").isVisible());
  });

  test(engine + " follows elapsed time through both clock changes, then clears the heart rate file", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, timezoneId: "America/Toronto", viewport: { width: 360, height: 680 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async value => { window.copied = value; } },
    }));
    await page.goto(viewer.href + "?lang=en#heart-rate-csv");
    const control = key => page.locator("#pulse-" + key);
    const text = key => control(key).textContent();
    const load = async input => {
      await control("choose").waitFor();
      await control("picker").setInputFiles(input);
    };
    const save = async key => {
      const [file] = await Promise.all([page.waitForEvent("download"), control(key).click()]);
      assert.equal(file.suggestedFilename(), "oura-heart-rate.csv");
      return readFile(await file.path(), "utf8");
    };
    await load(upload);
    await control("result").waitFor();
    assert.equal(await control("zone").inputValue(), "America/Toronto");
    assert.match(await text("warnings"), /Numbered files.*2.*missing offset.*1.*other.*1/);
    assert.match(await text("count"), /^5 readings/);
    assert.match(await text("notes"), /Copies removed · 1.*amber dots.*1/);
    assert.doesNotMatch(await text("dialog"), /PRIVATE/);
    assert.equal(await control("dialog").evaluate(d => d.scrollWidth <= d.clientWidth), true);
    await page.waitForFunction(() => document.querySelector("#pulse-dots").width > 0);
    const slider = control("position");
    await slider.press("Home");
    assert.match(await text("reading"), /70 bpm.*01:30:00 UTC-04:00/);
    await slider.press("ArrowRight");
    assert.match(await text("reading"), /95 bpm.*01:30:00 UTC-05:00/);
    await control("next").click();
    assert.match(await text("reading"), /76 bpm.*rest/);
    await control("prev").click();
    assert.match(await text("reading"), /95 bpm/);
    await control("copy").click();
    assert.equal(await page.evaluate(() => window.copied), site + "#heart-rate-csv");
    const day = await save("csv");
    assert.doesNotMatch(day, /PRIVATE|2026-03-08/);
    assert.match(day, /81,other,0/);
    assert.equal(day.trimEnd().split("\r\n").length, 6);

    await control("clock").locator("summary").click();
    await control("start-at").fill("01:30");
    await control("end-at").fill("01:30");
    assert.match(await text("issue"), /occurs twice/);
    assert.equal(await control("csv").isVisible(), false);
    await control("start-offset").selectOption({ label: "UTC-05:00" });
    await control("end-offset").selectOption({ label: "UTC-04:00" });
    assert.match(await text("issue"), /must follow/);
    await control("end-offset").selectOption({ label: "UTC-05:00" });
    assert.equal(await text("active"), "2026-11-01 01:30 UTC-05:00 – 2026-11-01 01:30 UTC-05:00");
    assert.equal(await save("semi"), [
      "time_utc;time_local;utc_offset;bpm;source;same_instant",
      "2026-11-01T06:30:00Z;2026-11-01T01:30:00;UTC-05:00;95;workout;1",
      "2026-11-01T06:30:00Z;2026-11-01T01:30:00;UTC-05:00;76;rest;1",
      "2026-11-01T06:30:59.999999Z;2026-11-01T01:30:59.999999;UTC-05:00;98;live;0", "",
    ].join("\r\n"));
    await control("whole").click();
    await control("clock").locator("summary").click();
    await control("from").fill("2026-03-08");
    await control("to").fill("2026-03-08");
    await control("start-at").fill("02:30");
    assert.match(await text("issue"), /does not exist/);
    assert.equal(await control("csv").isVisible(), false);
    await control("whole").click();
    assert.match(await text("count"), /^2 readings/);
    await control("zone").selectOption("UTC");
    assert.match(await text("reading"), /07:00:00 UTC\+00:00/);
    await control("week").click();
    assert.match(await text("count"), /^5 readings/);

    await control("clear").click();
    assert.doesNotMatch(await control("dialog").evaluate(d => d.outerHTML), /2026-|98 bpm|PRIVATE/);
    await load(ouraZip({ "heartrate_1.csv": header }));
    await control("error").waitFor();
    assert.match(await text("error"), /heartrate_0/);
    await load({ name: "heartrate.csv", mimeType: "text/csv", buffer: Buffer.from(header + "2027-01-10T10:30Z;74;rest") });
    await control("result").waitFor();
    assert.match(await text("count"), /^1 reading · 74 bpm/);
    assert.equal(await slider.isDisabled(), true);
    assert.doesNotMatch(await save("csv"), /2026-/);
    await page.keyboard.press("Escape");
    await control("dialog").waitFor({ state: "hidden" });
    await page.waitForFunction(() => !document.querySelector("#pulse-summary").textContent);
    assert.doesNotMatch(await control("dialog").evaluate(d => d.outerHTML), /2027-|74 bpm/);
    await page.goto(viewer.href + "?lang=fr");
    await page.setInputFiles("#picker", {
      name: "heartrate_3.csv", mimeType: "text/csv", buffer: Buffer.from(header + "2026-12-26T10:30Z;75;rest"),
    });
    await control("result").waitFor();
    assert.match(await text("warnings"), /une seule partie/);
    assert.match(await text("count"), /1 relevé · 75 bpm/);
    assert.deepEqual(errors, []);
  });
}

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " converts one Oura timestamp on the device and opens an empty heart rate tool", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, timezoneId: "America/Toronto", viewport: { width: 320, height: 658 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
    for (const [lang, folder] of [["fr", "fr/frequence-cardiaque-oura-csv"], ["en", "oura-heart-rate-csv"]]) {
      await page.goto(new URL(folder + "/index.html", viewer).href);
      const field = page.locator("#stamp");
      await field.waitFor();
      assert.equal(await field.inputValue(), "");
      assert.equal(await page.isVisible("#times"), false);
      for (const [time, local, utc, offset] of [
        ["2026-11-01T05:30Z", "2026-11-01 01:30:00", "2026-11-01 05:30:00", "-04:00"],
        ["2026-11-01T06:30Z", "2026-11-01 01:30:00", "2026-11-01 06:30:00", "-05:00"],
        ["2027-01-01T03:30:00.999999+02:00", "2026-12-31 20:30:00.999999", "2027-01-01 01:30:00.999999", "-05:00"],
      ]) {
        await field.fill(time);
        assert.equal(await page.textContent("#local"), local);
        assert.equal(await page.textContent("#utc"), utc + " UTC");
        assert.equal(await page.textContent("#difference"), "America/Toronto · UTC" + offset);
      }
      await page.selectOption("#zone", "UTC");
      assert.equal(await page.textContent("#local"), "2027-01-01 01:30:00.999999");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      for (const invalid of ["2026-11-01T01:30", "2027-02-29T01:30Z", "2026-11-01T01:30Z;68;live"]) {
        await field.fill(invalid);
        assert.equal(await page.isVisible("#times"), false);
        assert.doesNotMatch(await page.textContent("#times"), /2026|2027/);
        assert.equal(await field.getAttribute("aria-invalid"), "true");
        assert.match(await page.textContent("#problem"), lang === "fr" ? /décalage/ : /offset/);
      }
      await page.click("#clear");
      assert.equal(await field.inputValue(), "");
      assert.equal(await page.textContent("#problem"), "");
      await field.fill("2027-01-02T01:55:00Z");
      await field.press("Enter");
      assert.equal(await page.evaluate(() => document.activeElement.id), "times");
      await page.click("#convert");
      await page.waitForSelector("#pulse-choose");
      assert.equal(page.url(), viewer.href + "?lang=" + lang + "#heart-rate-csv");
      assert.equal(await page.textContent("#pulse-summary"), "");
      await page.goBack();
      await field.waitFor();
      assert.equal(await field.inputValue(), "");
      await page.click("#monthly summary");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.click("#monthly a");
      assert.equal(page.url(), viewer.href + "?lang=" + lang + "#sleep-trends");
      const sleep = [
        "day,type,total_sleep_duration,average_heart_rate,average_hrv",
        "2026-12-29,long_sleep,24000,68,",
        "2026-12-30,long_sleep,21900,,86",
        "2026-12-31,long_sleep,26400,58,42",
      ].join("\n");
      await page.setInputFiles("#picker", { name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(sleep) });
      await page.waitForSelector("#trends[open] canvas");
      await page.selectOption("#trend-primary", "avgHr");
      await page.selectOption("#trend-second", "hrv");
      await page.selectOption("#trend-unit", "month");
      const mean = page.locator("#trend-mean");
      const label = lang === "fr" ? "VFC moyenne des nuits retenues" : "Average HRV for selected nights";
      assert.equal(await mean.innerText(), label + " · 64 ms · 2/3 dates");
      await page.check("#trend-paired");
      assert.equal(await mean.innerText(), label + " · 42 ms · 1/3 dates");
      assert.deepEqual(await page.locator(".trend-reading strong").allTextContents(), ["58 bpm · 1/3", "42 ms · 1/3"]);
    }
    assert.deepEqual(errors, []);
  });
}
