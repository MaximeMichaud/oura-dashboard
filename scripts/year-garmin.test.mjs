import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { GarminSleep } from "../web/year/garmin.mjs";
import { SourceDifferences } from "../web/year/source-differences.mjs";

// Invented nights. The watch assigns the date. The clock in the JSON is GMT.
const file = (rows, name = "2026-12-01_2027-01-31_private_sleepData.json") =>
  new File([typeof rows === "string" ? rows : JSON.stringify(rows)], name);
const row = {
  calendarDate: "2027-01-01",
  sleepStartTimestampGMT: "2026-12-31T12:06:00.0",
  sleepEndTimestampGMT: "2026-12-31T20:06:00.0",
  sleepWindowConfirmationType: "ENHANCED_CONFIRMED_FINAL",
  lightSleepSeconds: 15020,
  deepSleepSeconds: 4429,
  remSleepSeconds: 6521,
  awakeSleepSeconds: 2830,
  sleepScores: { overall: { value: 50 } },
  note: "GarminConfidential1847",
};
const read = (...files) => GarminSleep.read(files);
const other = "2027-02-01_2027-05-31_private_sleepData.json";

test("Garmin uses the calendar date and sleep phases, excluding time awake and metadata", async () => {
  const data = await read(file([row]));
  assert.deepEqual(data.nights, [{ day: "2027-01-01", sleep: 25970 }]);
  assert.doesNotMatch(JSON.stringify(data), /private|sleepScores|GMT|REM/);
  const diff = SourceDifferences.compare([{ day: "2027-01-01", sleep: 25200 }], data.nights, 2027, -1);
  assert.equal(diff.rows[0].diff, 770);
  assert.equal(diff.paired, 1);
  assert.equal(diff.median, null);
});

test("a missing REM field needs independent confirmation from the window and awake time", async () => {
  const { remSleepSeconds, ...noRem } = row;
  const older = { ...noRem, sleepWindowConfirmationType: "AUTO_CONFIRMED_FINAL", lightSleepSeconds: 21541 };
  const { nights, skipped } = await read(file([older, { ...noRem, calendarDate: "2026-12-31" }]));
  assert.deepEqual(nights, [{ day: "2027-01-01", sleep: 25970 }]);
  assert.equal(skipped.incomplete, 1);
});

test("only complete, confirmed nights with a consistent duration reach the comparison", async () => {
  const cases = [
    ["unconfirmed", { sleepWindowConfirmationType: "UNCONFIRMED" }],
    ["unconfirmed", { sleepWindowConfirmationType: "OFF_WRIST" }],
    ["unconfirmed", { sleepWindowConfirmationType: "ANOTHER_REASON" }],
    ["unconfirmed", { sleepWindowConfirmationType: null }],
    ["incomplete", { deepSleepSeconds: null }],
    ["incomplete", { lightSleepSeconds: undefined }],
    ["incomplete", { remSleepSeconds: null }],
    ["incomplete", { lightSleepSeconds: "15020" }],
    ["incomplete", { remSleepSeconds: 0.25 }],
    ["incomplete", { awakeSleepSeconds: undefined }],
    ["incomplete", { deepSleepSeconds: -1 }],
    ["incomplete", { awakeSleepSeconds: 2828 }],
    ["incomplete", { awakeSleepSeconds: 2832 }],
    ["incomplete", { deepSleepSeconds: 0, lightSleepSeconds: 0, remSleepSeconds: 0, awakeSleepSeconds: 28800 }],
    ["incomplete", { sleepEndTimestampGMT: "2026-12-31T12:06:00.0" }],
    ["incomplete", { sleepEndTimestampGMT: "2026-12-31T12:05:00.0" }],
    ["incomplete", { sleepStartTimestampGMT: "2026-12-31T12:06:00-03:00" }],
    ["incomplete", { sleepStartTimestampGMT: "not a timestamp" }],
    ["incomplete", { sleepEndTimestampGMT: "2026-12-31T19:00:00Z" }],
    ["incomplete", { lightSleepSeconds: 72621, sleepEndTimestampGMT: "2027-01-01T12:06:01.0" }],
    ["date", { calendarDate: "2026-02-29" }],
    ["date", { calendarDate: "2027-01-01 " }],
    ["date", { calendarDate: null }],
  ];
  for (const [reason, override] of cases) {
    const { nights, skipped } = await read(file([row, { ...row, calendarDate: "2026-12-31", ...override }]));
    assert.deepEqual(nights, [{ day: "2027-01-01", sleep: 25970 }]);
    assert.equal(skipped[reason], 1, JSON.stringify(override));
  }
});

test("the GMT window is independent of the computer's time zone, including the clock changes", async () => {
  const make = (date, start, end, light) => ({
    ...row, calendarDate: date, sleepStartTimestampGMT: date + "T" + start,
    sleepEndTimestampGMT: date + "T" + end, lightSleepSeconds: light,
  });
  const data = await read(file([
    make("2024-02-29", "00:00:00Z", "08:00:00Z", 15020),
    make("2026-03-08", "01:59:59.000", "09:59:59.000", 15020),
    make("2026-11-01", "00:30:00.0", "09:30:00.0", 18620),
  ]));
  assert.deepEqual(data.nights.map(n => n.sleep), [25970, 25970, 29570]);
});

test("duplicate dates across files agree or stay empty, regardless of file order", async () => {
  const older = { ...row, calendarDate: "2026-12-31" };
  const a = file([row, older]);
  const b = file([{ ...row, lightSleepSeconds: 15080, awakeSleepSeconds: 2770 }, older], other);
  for (const inputs of [[a, b], [b, a]]) {
    const data = await read(...inputs);
    assert.deepEqual(data.nights, [{ day: "2026-12-31", sleep: 25970 }]);
    assert.equal(data.skipped.conflict, 1);
    assert.equal(data.repeated, 1);
    assert.deepEqual(data.excluded, [["2027-01-01", "conflict"]]);
  }
});

test("an agreement superseded by a conflict is independent of file order", async () => {
  const conflict = { ...row, lightSleepSeconds: row.lightSleepSeconds + 10, awakeSleepSeconds: 2820 };
  const ok = { ...row, calendarDate: "2026-12-31" };
  const data = await read(file([ok, row, row, conflict]));
  assert.deepEqual(data, await read(file([ok, conflict, row, row])));
  assert.equal(data.repeated, 0);
  assert.equal(data.skipped.conflict, 1);
});

test("an unverified record cannot silently certify a conflicting version of a night", async () => {
  for (const entry of [{ ...row, awakeSleepSeconds: 0 }, { ...row, sleepWindowConfirmationType: "UNCONFIRMED" }]) {
    const only = { ...row, calendarDate: "2026-12-31" };
    for (const rows of [[entry, row, only], [only, row, entry]]) {
      const data = await read(file(rows));
      assert.deepEqual(data.nights, [{ day: "2026-12-31", sleep: 25970 }]);
      assert.equal(data.skipped.conflict, 1);
    }
  }
});

test("matching profiles keep every underscore and distinct profiles never mix", async () => {
  const named = (name, profile) => file([row], name.replace("private", profile));
  const a = named(file([]).name, "camille_7");
  const b = named(other, "camille_7");
  assert.equal((await read(a, b)).repeated, 1);
  for (const key of ["Camille_7", "camille", "camille_8", "7", "camille_7_extra"]) {
    await assert.rejects(read(a, named(other, key)), { code: "PROFILE" });
  }
});

test("one GMT window cannot become two comparisons or unlock a fifth matched date", async () => {
  const days = ["2026-12-27", "2026-12-28", "2026-12-29"].map(day => ({
    ...row, calendarDate: day, sleepStartTimestampGMT: day + "T10:00:00.0", sleepEndTimestampGMT: day + "T18:00:00.0",
  }));
  const copy = { ...row, calendarDate: "2026-12-31", sleepEndTimestampGMT: "2026-12-31T20:06:00Z" };
  const first = [...days, copy, row].map(({ calendarDate: day }) => ({ day, sleep: 25200 }));
  const a = file([...days, row, row]);
  const b = file([copy], other);
  for (const inputs of [[a, b], [b, a]]) {
    const result = await read(...inputs);
    assert.deepEqual(result.excluded, [["2026-12-31", "window"], ["2027-01-01", "window"]]);
    assert.equal(result.skipped.window, 2);
    assert.equal(result.repeated, 0);
    const pairs = SourceDifferences.compare(first, result.nights, "all");
    assert.equal(pairs.paired, 3);
    assert.equal(pairs.median, null);
    assert.equal(pairs.absolute, null);
    assert.match(SourceDifferences.csv(pairs), /2026-12-31,25200,,\n2027-01-01,25200,,\n$/);
  }
  await assert.rejects(read(file([row, copy])), { code: "NONE", skipped: { window: 2 } });
});

test("a Garmin calendar day can differ from GMT by one day but not several months", async () => {
  for (const day of ["2026-12-30", "2026-12-31", "2027-01-01"]) {
    assert.deepEqual((await read(file([{ ...row, calendarDate: day }]))).nights, [{ day, sleep: 25970 }]);
  }
  for (const day of ["2026-12-29", "2027-01-02", "2027-04-01"]) {
    const data = await read(file([row, { ...row, calendarDate: day }]));
    assert.deepEqual(data.excluded, [[day, "mismatch"]]);
    assert.deepEqual(data.nights, [{ day: "2027-01-01", sleep: 25970 }]);
  }
});

test("a damaged file is identified by its position without its private name", async () => {
  for (const bad of [file("{", other), file({}, other), file([null], other), file([{}], other)]) {
    await assert.rejects(read(file([row]), bad), e => {
      assert.deepEqual([e.code, e.fileIndex], ["FORMAT", 2]);
      assert.doesNotMatch(JSON.stringify(e), /private/);
      return true;
    });
  }
});

test("multiple input files need one profile suffix and a recognized sleep array in each", async () => {
  const second = file([row], other.replace("private", "other"));
  await assert.rejects(read(file([row]), second), { code: "PROFILE" });
  await assert.rejects(read(file([row]), file([row], "sleepData.json")), { code: "PROFILE" });
  await assert.rejects(read(file([row], "private.fit")), { code: "NAME" });
  for (const value of ["not JSON private", "{", null, {}, { nights: [row] }, [null], [{ steps: 1200 }]]) {
    await assert.rejects(read(file([row]), file(value, other)), { code: "FORMAT" });
  }
  await assert.rejects(read(file([])), { code: "NONE" });
  await assert.rejects(read(file([{ ...row, sleepWindowConfirmationType: "OFF_WRIST" }])), {
    code: "NONE", skipped: { unconfirmed: 1 },
  });
});

test("limits are enforced before reading oversized files or accepting a huge array", async () => {
  const huge = { name: "one_sleepData.json", size: 64 * 1024 * 1024 + 1, arrayBuffer: () => assert.fail() };
  await assert.rejects(read(huge), { code: "LIMIT" });
  await assert.rejects(read(...Array(65).fill(file([]))), { code: "LIMIT" });
  await assert.rejects(read(file(Array(20001).fill(row))), { code: "LIMIT" });
});

test("Clear stops a pending read before the next file can be opened", async () => {
  const control = new AbortController();
  const first = file([row]);
  const readBytes = first.arrayBuffer.bind(first);
  first.arrayBuffer = async () => {
    control.abort();
    return readBytes();
  };
  const last = file([row], other);
  last.arrayBuffer = () => assert.fail("Read another file after Clear");
  await assert.rejects(GarminSleep.read([first, last], control.signal), { name: "AbortError" });
});

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test("Garmin durations and omitted dates stay in comparison B in " + engine, async (t) => {
    const pw = await import("playwright").catch((e) => {
      if (process.env.CI) throw e;
    });
    if (!pw) return t.skip("npm ci --prefix scripts is required");
    const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/opt/google/chrome/chrome";
    const browser = await pw[engine].launch({
      headless: true, executablePath: engine === "chromium" && existsSync(chrome) ? chrome : undefined,
    });
    t.after(() => browser.close());
    const page = await browser.newPage({
      offline: true, locale: "en-US", timezoneId: "Pacific/Kiritimati", viewport: { width: 320, height: 600 },
    });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("request", (r) => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
    const downloaded = async (button) => {
      const [d] = await Promise.all([page.waitForEvent("download"), page.click(button)]);
      return readFile(await d.path(), "utf8");
    };
    await page.goto(new URL("../streamlit/year/index.html#compare-devices", import.meta.url).href);
    const first = {
      name: "sleepmodel.csv", mimeType: "text/csv",
      buffer: Buffer.from("day,type,total_sleep_duration\n2026-12-31,long_sleep,25600\n2027-01-01,long_sleep,25200"),
    };
    const json = (data, key = "private") => ({
      name: "2026-12-01_2027-01-31_" + key + "_sleepData.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data)),
    });
    const night = (day, fields) => ({
      ...row, calendarDate: day, sleepStartTimestampGMT: day + "T00:00:00.0",
      sleepEndTimestampGMT: day + "T08:00:00.0", ...fields,
    });
    const records = json([
      row, row, night("2026-12-31"), night("2027-01-02"),
      night("2027-01-03", { sleepWindowConfirmationType: "UNCONFIRMED" }),
      night("2027-01-04", { remSleepSeconds: 10 }),
    ]);
    const choose = async (files) => {
      const [picker] = await Promise.all([page.waitForEvent("filechooser"), page.click("#garmin-open")]);
      assert.ok(picker.isMultiple());
      await picker.setFiles(files);
    };
    const text = (id) => page.textContent("#" + id);
    await page.waitForSelector("#start-source");
    await page.locator("#picker").setInputFiles(records);
    await page.waitForSelector("#notice");
    assert.match(await text("notice"), /Oura export first/);
    await page.locator("#picker").setInputFiles(first);
    await page.waitForSelector("#source-comparison[open]");
    assert.equal(await page.inputValue("#link-to"), "source");
    assert.equal(await text("source-jump-label"), "Add another device");
    await choose([records, json({ wrong: true })]);
    await page.waitForSelector("#garmin-error");
    assert.match(await text("garmin-error"), /File 2 · Could not read/);
    assert.doesNotMatch(await text("garmin-error"), /private|GarminConfidential/);
    await choose([records, json([row], "someone")]);
    await page.waitForSelector("#garmin-error");
    assert.match(await text("garmin-error"), /one Garmin profile/);
    assert.doesNotMatch(await text("garmin-error"), /private|someone/);
    await choose([json([{ ...row, deepSleepSeconds: null }])]);
    await page.waitForFunction(() => document.getElementById("garmin-error").textContent.includes("inconsistent"));
    await choose([records]);
    await page.waitForSelector("#garmin-report");
    assert.match(await text("source-labels"), /B · Garmin Connect/);
    assert.match(await text("garmin-coverage"), /files · 3.*once · 1.*supported · 1.*inconsistent readings · 1/);
    assert.ok(await page.isHidden("#source-measure"));
    assert.ok(await page.isHidden("#source-caveat"));
    assert.equal(await text("source-quality"), "");
    await page.click("#source-all");
    assert.match(await text("source-counts"), /Shared dates · 2.*B only · 1/);
    await page.click("#garmin-why");
    await page.waitForSelector("#garmin-list");
    await page.click("#language");
    assert.match(await text("garmin-list"), /2027-01-03 · Statut.*\n2027-01-04 · Mesures/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const csv = await downloaded("#source-download");
    assert.deepEqual(csv.trim().split("\n").slice(1), [
      "2026-12-31,25600,25970,370", "2027-01-01,25200,25970,770", "2027-01-02,,25970,",
    ]);
    await page.click("#export");
    await page.waitForSelector("#save-primary");
    const html = await downloaded("#save-report");
    const payload = html.match(/<template id="oura-year-data">([A-Za-z0-9+/]+=*)<\/template>/)[1];
    assert.doesNotMatch(Buffer.from(payload, "base64").toString(), /garmin|25970|private|2027-01-0[234]/i);
    assert.ok(!/private_sleepData|GarminConfidential1847|2027-01-0[234] ·/.test(html));
    await page.click("#source-remove");
    assert.ok(await page.evaluate(() => document.activeElement.id === "garmin-open"));
    assert.equal(await text("garmin-coverage"), "");
    assert.equal(await text("garmin-list"), "");
    const rerun = json([{ ...row, calendarDate: "2026-12-31" },
      { ...row, calendarDate: "2027-04-01" }, night("2027-01-02")], "private_42");
    rerun.name = rerun.name.replace("2026-12-01_2027-01-31", "2027-02-01_2027-05-01");
    await choose([json([row], "private_42"), rerun]);
    await page.waitForSelector("#garmin-report");
    assert.match(await text("garmin-coverage"), /fichiers · 1/);
    assert.match(await text("garmin-list"), /2026-12-31 · Même période.*\n2027-01-01 · Même période.*\n2027-04-01 · Date trop/);
    assert.doesNotMatch(await text("garmin-report"), /private_42/);
    await page.click("#source-remove");
    await choose([records]);
    await page.waitForSelector("#garmin-report");
    await page.click("#clear");
    assert.equal(await text("garmin-coverage"), "");
    assert.equal(await text("garmin-list"), "");
    assert.ok(await page.evaluate(() => !document.getElementById("garmin-file").files.length));
    assert.equal(await page.inputValue("#link-to"), "viewer");
    await page.setInputFiles("#picker", first);
    await page.waitForSelector("#source-comparison[open]");
    assert.equal(await page.inputValue("#link-to"), "source");
    assert.equal(await text("garmin-list"), "");
    assert.ok(await page.isHidden("#garmin-report"));
    await page.click("#clear");
    await page.selectOption("#link-to", "calendar");
    await page.setInputFiles("#picker", first);
    await page.waitForSelector("#source-comparison[open]");
    assert.equal(await page.inputValue("#link-to"), "calendar");
    assert.deepEqual(errors, []);
  });
}
