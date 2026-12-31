// Exercise the compiled viewer on disk. No application server, account or personal files.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { revisedNightXml, screenshotExample, sleepYearExample } from "./year-fixtures.mjs";

const viewer = new URL("../streamlit/year/index.html", import.meta.url);
const html = await readFile(viewer, "utf8");
const license = (await readFile(new URL("../LICENSE", import.meta.url), "utf8")).replaceAll("\r\n", "\n").trim();
const marker = "<!--OURA_YEAR_DATA-->";
const privateTemplate = /<template id="oura-year-data">([A-Za-z0-9+/]+=*)<\/template>/;

// Check the figures next to the screenshots without pinning the surrounding prose.
async function checkCaptions(page, { through, year, count, paired }) {
  const read = (file) => readFile(new URL("../" + file, import.meta.url), "utf8");
  const paragraphs = async (file) => (await read(file)).split(/\r?\n\s*\r?\n/);
  const figures = (text) => text.match(/\d+ h \d+|\d+/g) ?? [];
  const check = (text, expected, where) => {
    assert.ok(text, "Missing caption in " + where);
    assert.deepEqual(figures(text), expected.map(String), "Check the screenshot figures in " + where);
  };
  assert.ok((await read("CONTRIBUTING.md")).includes("node scripts/capture-year.mjs " + through));
  const readme = await paragraphs("README.md");
  const cover = readme.findIndex((p) => p.includes('src="docs/images/sleep-year.png"'));
  assert.ok(cover >= 0, "Missing annual screenshot in README.md");
  assert.match(readme[cover], /<source [^>]*srcset="docs\/images\/sleep-year-mobile\.png"/);
  const plot = readme.findIndex((p) => p.includes("(docs/images/sleep-correlations.png)"));
  const medians = await page.locator("#periods b").allTextContents();
  const [early, late] = await page.locator("#relation-split b").allTextContents();
  const [earlyCount, lateCount] = await page.locator("#relation-split small").allTextContents();
  check(readme[cover].match(/<img [^>]*alt="([^"]+)"/)?.[1], [year, count], "README.md (cover)");
  check(readme[cover + 1], [paired, year - 1, year, ...medians], "README.md (matching dates)");
  check(readme[plot - 2], [count], "README.md (plot heading)");
  check(readme[plot - 1], [count, year, parseInt(earlyCount), early, parseInt(lateCount), late], "README.md (plot)");
  for (const file of ["docs/sleep-year.md", "docs/sleep-year.fr.md"]) {
    const guide = await paragraphs(file);
    const index = guide.findIndex((p) => p.includes("(images/sleep-correlations.png)"));
    check(guide[index], [count, year], file);
    check(guide[index + 1].split("**")[0], [count, year, paired, year - 1, count], file);
  }
}

test("the published copy is empty and a single inline script matches the policy", () => {
  assert.equal(html.split(marker).length, 2);
  assert.ok(html.replaceAll("\r\n", "\n").includes(license));
  assert.doesNotMatch(html, privateTemplate);
  assert.match(html, /connect-src 'none'/);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  const digest = createHash("sha256").update(scripts[0][1].replaceAll("\r\n", "\n")).digest("base64");
  assert.ok(html.includes("script-src 'sha256-" + digest + "'"));
  assert.doesNotMatch(html, /<script\s+src=|<link[^>]*rel="stylesheet"|<iframe\b|<form\b/i);
});

test("the empty public viewer stays under the Messages link preview limit", () => {
  // https://developer.apple.com/documentation/technotes/tn3156-create-rich-previews-for-messages
  const bytes = Buffer.byteLength(html.replaceAll("\r\n", "\n"));
  assert.ok(bytes < 1_000_000, "Uncompressed viewer size in bytes: " + bytes);
});

test("the screenshot rolls over at Toronto midnight, including in summer", () => {
  for (const [instant, lastDay] of [
    ["2027-01-01T04:59:59Z", "2026-12-31"],
    ["2027-01-01T05:00:00Z", "2027-01-01"],
    ["2027-07-01T03:59:59Z", "2027-06-30"],
    ["2027-07-01T04:00:00Z", "2027-07-01"],
    ["2028-03-01T04:59:59Z", "2028-02-29"],
  ]) {
    const { buffer, through, year } = screenshotExample([], new Date(instant));
    assert.equal(through, lastDay);
    assert.equal(year, Number(lastDay.slice(0, 4)));
    assert.equal(buffer.toString().split("\n").at(-1).split(",")[0], lastDay);
  }
});

test("a dated screenshot can be reproduced but cannot include future nights", async () => {
  const now = new Date("2027-01-01T04:59:59Z");
  const example = screenshotExample(["2026-12-26"], now);
  assert.equal(example.count, 318);
  assert.equal(example.paired, 290);
  for (const language of ["en", "fr"]) {
    const suffix = language === "fr" ? ".fr" : "";
    const guide = await readFile(new URL("../docs/sleep-year" + suffix + ".md", import.meta.url), "utf8");
    const date = new Date(example.through).toLocaleDateString(language, { dateStyle: "long", timeZone: "UTC" });
    const night = guide.split("\n").find(line => line.includes("(images/overnight" + (suffix ? "-fr" : "") + ".png)"));
    assert.ok(night?.includes(date), date);
  }
  assert.throws(() => screenshotExample(["2027-01-01"], now), /no later than today/);
  assert.throws(() => screenshotExample(["2026-02-29"], now), /YYYY-MM-DD/);
});

function zippedNights() {
  const csv = [
    "day;type;total_sleep_duration;deep_sleep_duration;average_hrv;lowest_heart_rate;bedtime_start;bedtime_end;ignored",
  ];
  for (const year of [2023, 2024]) {
    for (let i = 1; i <= 12; i++) {
      if (i === (year === 2023 ? 2 : 4)) continue;
      const day = year + "-03-" + String(i).padStart(2, "0");
      const previous = new Date(Date.parse(day) - 86400000).toISOString().slice(0, 10);
      const bed = year === 2023 ? previous + "T23:50:00-05:00" : day + "T00:10:00-05:00";
      csv.push(
        [
          day,
          "long_sleep",
          year === 2023 ? 24000 : 25200,
          i === 3 ? 0 : 3600,
          i === 5 ? "" : 50,
          45,
          bed,
          day + "T08:00:00-05:00",
          "private note",
        ].join(";"),
      );
      csv.push([day, "late_nap", 1800, 600, 80, 65, "", "", "skip naps"].join(";"));
    }
  }
  csv.push(["bad date", "long_sleep", 30000, 1800, "", "", "", "", ""].join(";"));
  return zipSleepCSV(csv);
}

function zipSleepCSV(csv) {
  const script = [
    "import sys, zipfile",
    "with zipfile.ZipFile(sys.stdout.buffer,'w',compression=zipfile.ZIP_DEFLATED) as z:",
    "    z.writestr('Account/other.csv','unrelated field')",
    "    z.writestr('App Data/sleepmodel.csv',sys.stdin.buffer.read())",
  ].join("\n");
  return {
    name: "personal-download.zip",
    mimeType: "application/zip",
    buffer: execFileSync("python3", ["-c", script], { input: csv.join("\n") + "\n" }),
  };
}

function appleRecords(archived) {
  const sample = (source, start, end, value) =>
    '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="' +
    source +
    '" startDate="' +
    start +
    '" endDate="' +
    end +
    '" value="HKCategoryValueSleepAnalysis' +
    value +
    '"/>';
  const a = "2026-03-07 23:05:00 -0500",
    b = "2026-03-08 00:05:00 -0500",
    c = "2026-03-08 07:05:00 -0400";
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?><HealthData locale="fr_CA">',
    '<ExportDate value="2026-04-01 11:00:00 -0400"/><Me extra="private-account"/>',
    '<Record type="HKQuantityTypeIdentifierHeartRate" sourceName="private-device" value="43"/>',
    sample("Private &amp; Watch", "2026-03-07 21:05:00 -0500", c, "AsleepUnspecified"),
    sample("Oura Personal", a, b, "AsleepDeep"),
    sample("Oura Personal", a, b, "AsleepDeep"),
    sample("Oura Personal", b, c, "AsleepCore"),
    sample("Oura Personal", "2026-03-08 15:00:00 -0400", "2026-03-08 15:30:00 -0400", "Asleep"),
    "</HealthData>",
  ].join("\n");
  if (!archived) return { name: "private-xml.xml", mimeType: "application/xml", buffer: Buffer.from(xml) };
  const script = [
    "import sys, zipfile",
    "with zipfile.ZipFile(sys.stdout.buffer,'w',compression=zipfile.ZIP_DEFLATED) as z:",
    "    z.writestr('apple_health_export/export_cda.xml','private-cda')",
    "    z.writestr('apple_health_export/export.xml',sys.stdin.buffer.read())",
  ].join("\n");
  return {
    name: "private-health.zip",
    mimeType: "application/zip",
    buffer: execFileSync("python3", ["-c", script], { input: xml }),
  };
}

async function getDownload(page, button, folder) {
  const result = page.waitForEvent("download");
  await page.click(button);
  const download = await result;
  const name = download.suggestedFilename();
  const path = join(folder, name);
  await download.saveAs(path);
  const bytes = await readFile(path);
  if (name.endsWith(".html")) assert.ok(bytes.toString().includes(license), "Keep the license in saved HTML");
  return { path, name, bytes };
}

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test("offline sleep year in " + engine, async (t) => {
    const pw = await import("playwright").catch((e) => {
      if (process.env.CI) throw e;
    });
    if (!pw) return t.skip("npm ci --prefix scripts is required");
    const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/opt/google/chrome/chrome";
    const browser = await pw[engine].launch({
      headless: true,
      executablePath: engine === "chromium" && existsSync(chrome) ? chrome : undefined,
    });
    const root = await mkdtemp(join(tmpdir(), "sleep-viewer-"));
    t.after(async () => {
      await browser.close();
      await rm(root, { recursive: true, force: true });
    });
    const context = await browser.newContext({
      offline: true,
      locale: "en-US",
      timezoneId: "America/Toronto",
      viewport: { width: 1280, height: 900 },
      hasTouch: true,
    });
    const errors = [],
      network = [];
    context.on("request", (r) => {
      if (!/^(file|data|blob):/.test(r.url())) network.push(new URL(r.url()).origin);
    });
    context.on("weberror", (e) => errors.push(e.error().message));
    context.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text().slice(0, 100));
    });
    // storageState() omits file:// origins and sessionStorage. Watch access
    // before the viewer starts, including in every reopened private report.
    await context.addInitScript(() => {
      for (const name of ["localStorage", "sessionStorage", "indexedDB", "caches"]) {
        const descriptor = Object.getOwnPropertyDescriptor(window, name);
        if (!descriptor?.get) continue;
        Object.defineProperty(window, name, {
          ...descriptor,
          get() {
            console.error("Unexpected browser storage access: " + name);
            return descriptor.get.call(this);
          },
        });
      }
    });
    const page = await context.newPage();
    // Chromium can receive Enter before Playwright finishes re-enabling interception.
    // Record every opening, starting before the first navigation, across all subtests.
    const fileChoices = [];
    page.on("filechooser", (picker) => fileChoices.push(picker.isMultiple()));
    page.setDefaultTimeout(12000);
    const label = (selector) => page.locator(selector).textContent();
    const read = (input) => page.locator("#picker").setInputFiles(input);
    const groups = () => page.locator("#periods small").allTextContents();
    async function fit(width) {
      await page.setViewportSize({ width, height: 820 });
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        true,
        "page overflow at " + width,
      );
      assert.deepEqual(
        await page.locator(".top nav > *").evaluateAll((controls) =>
          controls.filter((e) => e.clientWidth < 40 || e.clientHeight < 40).map((e) => e.id || e.textContent.trim()),
        ),
        [],
        "small navigation controls at " + width,
      );
      assert.deepEqual(
        await page
          .locator("button, .center strong, .center span")
          .evaluateAll((nodes) =>
            nodes
              .filter((node) => node.clientWidth && node.scrollWidth - node.clientWidth > 2)
              .map((node) => node.id || node.textContent),
          ),
        [],
      );
    }

    // Keep navigation, file selection and final checks in the same queue.
    // Node 24.0-24.2 can return from t.test() before its callback has finished.
    for (const input of ["Health XML", "Health ZIP with two sources", "manual entry"]) {
      await t.test("the spreadsheet shortcut follows " + input + " to the column picker", async () => {
        const tab = await context.newPage();
        tab.setDefaultTimeout(6000);
        const downloads = [];
        tab.on("download", item => downloads.push(item.suggestedFilename()));
        const manual = input === "manual entry";
        const pair = input.includes("ZIP");
        try {
          await tab.clock.setFixedTime(new Date("2026-12-31T17:00:00Z"));
          await tab.goto(viewer.href + "#spreadsheet");
          if (manual) {
            await tab.click("#quick-start");
            const fields = tab.locator("#quick-rows input");
            await fields.nth(0).fill("7");
            await fields.nth(1).fill("15");
            await tab.click("#quick-view");
          } else {
            await tab.click("#apple-start");
            await tab.setInputFiles("#apple-file", appleRecords(pair));
            await tab.waitForSelector("#apple-source");
            if (pair) await tab.selectOption("#apple-second", "1");
            await tab.click("#apple-show");
          }
          await tab.waitForSelector("#results");
          await tab.waitForSelector("#sheet-dialog[open]");
          assert.equal(await tab.isVisible("#sheet-primary"), pair);
          assert.equal(await tab.inputValue("#sheet-format"), "xlsx");
          assert.deepEqual(downloads, []);
          await tab.selectOption("#sheet-format", "csv");
          const { bytes } = await getDownload(tab, "#sheet-download", root);
          const csv = bytes.toString().trim().split("\n");
          assert.equal(csv.length, 2);
          assert.equal(csv[1], manual ? "2026-12-31,435,manual" : "2026-03-08,420,60,23:05,07:05,apple-health,360,0");
          assert.doesNotMatch(bytes.toString(), /private|personal|watch/i);
          await tab.click("#clear");
          if (manual) await tab.click("#discard-confirm");
        } finally {
          await tab.close();
        }
      });
    }

    await t.test("a Health report counts only unusable records from the chosen source", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(6000);
      const row = (name, { value = "AsleepCore", start = "23:00", end = "06:00", zone = false } = {}) =>
        '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="' + name + '" ' +
        'value="HKCategoryValueSleepAnalysis' + value + '" startDate="2026-12-31 ' + start + ':00 -0500" ' +
        'endDate="2027-01-01 ' + end + ':00 -0500">' +
        (zone ? '<MetadataEntry key="HKTimeZone" value="America/Toronto"/>' : "") + '</Record>';
      const input = { name: "private.xml", mimeType: "application/xml", buffer: Buffer.from([
        "<HealthData>", row("Private Watch", { value: "Unknown" }), row("Oura", { zone: true }),
        row("Private Watch"), row("Private Watch", { start: "bad" }), row("Private Watch", { end: "bad" }),
        row("Other app", { value: "Unknown" }), row(""), "</HealthData>",
      ].join("")) };
      try {
        await tab.setViewportSize({ width: 320, height: 590 });
        for (const watch of [false, true]) {
          await tab.goto(viewer.href + "?lang=en#apple-spreadsheet");
          await tab.waitForSelector("#apple-dialog[open]");
          await tab.setInputFiles("#apple-file", input);
          await tab.waitForSelector("#apple-source");
          if (watch) await tab.selectOption("#apple-source", "1");
          await tab.selectOption("#apple-second", watch ? "0" : "1");
          const summary = await tab.innerText("#apple-dates");
          const letter = watch ? "A" : "B";
          assert.match(summary, /Rows outside the listed sources · 2/);
          assert.ok(summary.includes(letter + " · Records or periods skipped · 3"));
          assert.ok(summary.includes(letter + " · Some records lack a time zone"));
          assert.doesNotMatch(summary, /Private Watch|Other app/);
          await tab.click("#apple-show");
          await tab.waitForSelector("#sheet-dialog[open]");
          assert.equal(await tab.isVisible("#sheet-alerts"), watch);
          if (watch) {
            assert.match(await tab.innerText("#sheet-alerts"), /Rows that could not be used · 3/);
            assert.match(await tab.innerText("#sheet-alerts"), /lack a time zone/);
          }
          await tab.keyboard.press("Escape");
          await tab.waitForSelector("#sheet-dialog", { state: "hidden" });
          assert.equal(await tab.isVisible("#skipped"), watch);
          assert.ok((await tab.textContent("#source-quality")).includes(letter + " · Records or periods skipped · 3"));
          assert.equal(await tab.textContent("#apple-dates"), "");
          await tab.click("#export");
          const saved = await getDownload(tab, "#save-report", root);
          const json = Buffer.from(saved.bytes.toString().match(privateTemplate)[1], "base64").toString();
          assert.doesNotMatch(json, /Other app|Private Watch|listed sources|private\.xml/);
          assert.equal(JSON.parse(json).skipped, watch ? 3 : 0);
          await tab.goto(pathToFileURL(saved.path).href);
          await tab.waitForSelector("#apple-report");
          assert.equal(await tab.isVisible("#skipped"), watch);
          assert.equal(await tab.textContent("#source-quality"), "");
          await tab.click("#clear");
        }
      } finally {
        await tab.close();
      }
    });

    await t.test("the Apple spreadsheet link starts with Health and exports only the chosen source", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(6000);
      try {
        for (const lang of ["fr", "en"]) {
          await tab.goto(viewer.href + "?lang=" + lang + "#apple-spreadsheet");
          await tab.waitForSelector("#apple-dialog[open]");
          assert.equal(await tab.isVisible("#apple-sheet-intro"), true);
          assert.equal(await tab.isVisible("#apple-year-intro"), false);
          assert.equal(await tab.inputValue("#link-to"), "healthsheet");
          await tab.keyboard.press("Escape");
          await tab.waitForSelector("#start-sheet");
          await tab.click("#apple-start");
          await tab.setInputFiles("#apple-file", appleRecords(true));
          await tab.waitForSelector("#apple-source");
          await tab.selectOption("#apple-second", "1");
          assert.equal(await tab.isVisible("#apple-sheet-help"), true);
          await tab.click("#apple-show");
          await tab.waitForSelector("#sheet-dialog[open]");
          assert.equal(await tab.isVisible("#sheet-primary"), true);
          await tab.selectOption("#sheet-format", "csv");
          const { bytes } = await getDownload(tab, "#sheet-download", root);
          assert.equal(bytes.toString().trim().split("\n")[1], "2026-03-08,420,60,23:05,07:05,apple-health,360,0");
          await tab.click("#clear");
          await tab.goto(viewer.href + "?lang=" + lang + "#apple-health");
          await tab.waitForSelector("#apple-dialog[open]");
          assert.equal(await tab.isVisible("#apple-year-intro"), true);
          assert.equal(await tab.isVisible("#apple-sheet-intro"), false);
        }
      } finally {
        await tab.close();
      }
    });

    await t.test("the spreadsheet link opens the file picker flow with all years in view and no automatic download", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(5000);
      const downloads = [];
      tab.on("download", (d) => downloads.push(d.suggestedFilename()));
      try {
        await tab.setViewportSize({ width: 320, height: 568 });
        await tab.goto(viewer.href + "?lang=fr#spreadsheet");
        assert.match(await tab.innerText("#welcome"), /Excel ou CSV/);
        assert.ok(await tab.isVisible("#start-sheet"));
        assert.equal(await tab.isChecked("#include-daily"), false);
        await tab.click("#language");
        assert.match(await tab.innerText("#start-sheet"), /Excel or CSV/);
        await tab.check("#include-daily");
        const csv = (name, rows) => ({ name, mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
        const sleep = csv("sleepmodel.csv", [
          "day;type;total_sleep_duration",
          "2026-12-30;long_sleep;22020",
          "2026-12-31;long_sleep;25230",
          "2027-01-01;long_sleep;27000",
          "2027-01-02;long_sleep;",
        ]);
        const steps = csv("dailyactivity.csv", [
          "day;steps;non_wear_time", "2026-12-29;0;", "2026-12-30;0;300", "2026-12-31;9012;",
        ]);
        await tab.locator("#picker").setInputFiles([steps, sleep]);
        await tab.waitForSelector("#sheet-dialog[open]");
        assert.equal(await tab.inputValue("#sheet-format"), "xlsx");
        assert.equal(await tab.inputValue("#sheet-first"), "2027-01-01");
        assert.match(await tab.innerText("#sheet-history"), /3 nights.*2026.*2027/);
        assert.match(await tab.innerText("#sheet-alerts"), /Rows that could not be used · 1/);
        assert.match(await tab.innerText("#sheet-alerts"), /dailysleep.csv/);
        assert.deepEqual(downloads, []);
        await tab.click("#sheet-all");
        await tab.selectOption("#sheet-format", "csv");
        const file = await getDownload(tab, "#sheet-download", root);
        assert.equal(file.name, "oura-nights-2026-12-30-2027-01-01.csv");
        assert.equal(file.bytes.toString(), [
          "day,sleep_minutes,viewer_source,previous_day_steps",
          "2026-12-30,367,oura,",
          "2026-12-31,420.5,oura,0",
          "2027-01-01,450,oura,9012",
          "",
        ].join("\n"));
        await tab.click("#clear");
        await tab.waitForSelector("#welcome");
        assert.equal(await tab.textContent("#sheet-history"), "");
        assert.equal(await tab.textContent("#sheet-alerts"), "");
        assert.ok(await tab.isVisible("#start-sheet"));
        const summaryLink = tab.locator("#start-sheet a[href='#welcome']");
        assert.ok(await summaryLink.isVisible());
        await summaryLink.click();
        await tab.waitForSelector("#start-year");
        await tab.locator("#picker").setInputFiles(sleep);
        await tab.waitForSelector("#results");
        assert.ok(await tab.isHidden("#sheet-dialog"));
        assert.equal(downloads.length, 1);
      } finally {
        await tab.close();
      }
    });

    await t.test("the spreadsheet link keeps the ZIP optional, warns on incomplete imports and leaves saved reports alone", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(5000);
      try {
        await tab.goto(viewer.href);
        await tab.click("#spreadsheet-start");
        await tab.waitForSelector("#start-sheet");
        await tab.locator("#picker").setInputFiles({ name: "bad.zip", mimeType: "application/zip", buffer: Buffer.from("bad") });
        await tab.waitForSelector("#notice");
        assert.ok(await tab.isHidden("#sheet-dialog"));
        await tab.locator("#picker").setInputFiles(zippedNights());
        await tab.waitForSelector("#sheet-dialog[open]");
        assert.match(await tab.innerText("#sheet-alerts"), /Rows that could not be used · 1/);
        assert.doesNotMatch(await tab.innerText("#sheet-alerts"), /dailysleep/);
        await tab.keyboard.press("Escape");
        assert.ok(await tab.isVisible("#results"));
        await tab.click("#export");
        const saved = await getDownload(tab, "#save-report", root);
        await tab.goto(pathToFileURL(saved.path).href + "#spreadsheet");
        await tab.waitForSelector("#results");
        assert.ok(await tab.isHidden("#sheet-dialog"));
        await tab.click("#clear");
        await tab.waitForSelector("#welcome");
        assert.ok(await tab.isVisible("#start-year"));
        await tab.click("#spreadsheet-start");
        await tab.waitForSelector("#start-sheet");
      } finally {
        await tab.close();
      }
    });

    await t.test("chosen CSVs reopen on both sides of New Year with the source and only the selected readings", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(5000);
      const original = [
        "day,sleep_minutes,deep_minutes,hrv_ms,lowest_hr_bpm,comment",
        "2026-12-28,391,,66,58,SECRET",
        "2026-12-31,420.0167,0,47.125,45,SECRET",
        "2027-01-01,430,,,46,SECRET",
        "2027-01-02,,65,48,,SECRET",
        "2027-01-03,450,45,70,46,SECRET",
      ].join("\n");
      try {
        for (const french of [true, false]) {
          await tab.setViewportSize({ width: 320, height: 568 });
          await tab.goto(viewer.href + "?lang=" + (french ? "fr" : "en"));
          const load = (buffer) => tab.locator("#picker").setInputFiles({
            name: "SECRET.csv", mimeType: "text/csv", buffer: Buffer.from(buffer),
          });
          await load(original);
          await tab.click("#export");
          const kept = await tab.evaluate(() => {
            const tap = id => document.getElementById(id).dispatchEvent(new MouseEvent("click", {
              bubbles: true, cancelable: true, detail: 1, clientX: 160, clientY: 380,
            }));
            tap("save-sheet");
            tap("sheet-sleep");
            return document.getElementById("sheet-sleep").checked;
          });
          assert.equal(kept, true);
          await tab.locator("#sheet-sleep").press("Space");
          assert.equal(await tab.isChecked("#sheet-sleep"), false);
          await tab.keyboard.press("Escape");
          const select = async () => {
            await tab.click("#export");
            await tab.click("#save-sheet");
            assert.equal(await tab.inputValue("#sheet-format"), "xlsx");
            assert.equal(await tab.isVisible("#sheet-csv"), false);
            await tab.fill("#sheet-first", "2026-12-31");
            await tab.fill("#sheet-last", "2027-01-01");
            await tab.uncheck("#sheet-low");
            await tab.selectOption("#sheet-format", french ? "csv-comma" : "csv");
          };
          await select();
          assert.match(await tab.innerText("#sheet-summary"), french ? /2 nuits .* 5 colonnes/ : /2 nights .* 5 columns/);
          assert.match(await tab.innerText("#sheet-csv"), french ? /point-virgule/ : /Comma between/);
          assert.equal(await tab.innerText("#sheet-download"), french ? "Télécharger le CSV" : "Download CSV");
          const csv = await getDownload(tab, "#sheet-download", root);
          assert.equal(csv.name, "oura-nights-2026-12-31-2027-01-01.csv");
          const expected = french ? [
            "day;sleep_minutes;deep_minutes;hrv_ms;viewer_source",
            "2026-12-31;420,0167;0;47,1250;oura",
            "2027-01-01;430;;;oura",
          ] : [
            "day,sleep_minutes,deep_minutes,hrv_ms,viewer_source",
            "2026-12-31,420.0167,0,47.125,oura",
            "2027-01-01,430,,,oura",
          ];
          assert.equal(csv.bytes.toString(), expected.join("\n") + "\n");
          await tab.click("#export");
          await tab.click("#save-sheet");
          assert.equal(await tab.isVisible("#sheet-recall"), true);
          assert.equal(await tab.inputValue("#sheet-first"), "2026-12-31");
          assert.equal(await tab.inputValue("#sheet-last"), "2027-01-01");
          assert.equal(await tab.inputValue("#sheet-format"), french ? "csv-comma" : "csv");
          assert.equal(await tab.isChecked("#sheet-low"), false);
          await tab.uncheck("#sheet-sleep");
          assert.match(await tab.innerText("#sheet-csv"), french ? /« Sommeil »/ : /Time asleep/);
          const partial = await getDownload(tab, "#sheet-download", root);
          assert.doesNotMatch(partial.bytes.toString(), /sleep_minutes|420|430|SECRET/);
          await tab.click("#clear");
          await load(partial.bytes);
          await tab.waitForSelector("#notice");
          assert.match(await tab.innerText("#notice"), french ? /« Sommeil »/ : /Time asleep/);
          await load(csv.bytes);
          await tab.waitForSelector("#results");
          assert.deepEqual(await tab.locator("#year option").allTextContents(), ["2027", "2026"]);
          await tab.click("#export");
          await tab.click("#save-sheet");
          assert.equal(await tab.isVisible("#sheet-recall"), false);
          assert.equal(await tab.inputValue("#sheet-format"), "xlsx");
          assert.equal(await tab.isChecked("#sheet-sleep"), true);
          await tab.click("#sheet-all");
          assert.equal(await tab.locator("#sheet-low").count(), 0);
          await tab.selectOption("#sheet-format", french ? "csv-comma" : "csv");
          const again = await getDownload(tab, "#sheet-download", root);
          assert.deepEqual(again.bytes, csv.bytes);
          await tab.click("#clear");
          assert.equal(await tab.textContent("#sheet-csv"), "");
        }
      } finally {
        await tab.close();
      }
    });

    await t.test("a spreadsheet and a saved report explain where to open them", async () => {
      const tab = await context.newPage();
      try {
        for (const fr of [false, true]) {
          await tab.goto(viewer.href + "?lang=" + (fr ? "fr" : "en"));
          for (const [name, contents, expected] of [
            ["SECRET.XLSX", "PK", /XLSX.*LibreOffice/],
            ["SECRET.html", "<!doctype html><title>Other page</title>", fr ? /navigateur/ : /browser/],
            ["SECRET.html", "PK\u0003\u0004", fr ? /ZIP.*navigateur/ : /ZIP.*browser/],
          ]) {
            await tab.locator("#picker").setInputFiles({
              name, mimeType: "application/octet-stream", buffer: Buffer.from(contents),
            });
            await tab.waitForSelector("#notice");
            assert.match(await tab.innerText("#notice"), expected);
            assert.doesNotMatch(await tab.innerText("#notice"), /SECRET/);
          }
        }
      } finally {
        await tab.close();
      }
    });

    await t.test("spreadsheet choices follow the open report across languages and clear from the dialog", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(4500);
      try {
        await tab.setViewportSize({ width: 320, height: 568 });
        await tab.goto(viewer.href + "?lang=fr");
        await tab.locator("#picker").setInputFiles({
          name: "SECRET.csv",
          mimeType: "text/csv",
          buffer: Buffer.from([
            "day,sleep_minutes,deep_minutes,hrv_ms",
            "2026-12-28,391,,65",
            "2026-12-31,420.5,0,47.25",
            "2027-01-01,430,,",
            "2027-01-03,447,61,72",
          ].join("\n")),
        });
        await tab.click("#export");
        await tab.click("#save-sheet");
        const first = tab.locator("#sheet-first");
        const last = tab.locator("#sheet-last");
        const button = tab.locator("#sheet-download");
        assert.equal(await first.inputValue(), "2027-01-01");
        assert.equal(await last.inputValue(), "2027-01-03");
        assert.match(await tab.textContent("#sheet-summary"), /2 nuits/);
        const fit = async () => {
          assert.equal(await tab.locator("#sheet-dialog").evaluate((el) => el.scrollWidth <= el.clientWidth), true);
        };
        await fit();
        await tab.setViewportSize({ width: 280, height: 568 });
        await tab.evaluate(() => (document.documentElement.style.fontSize = "200%"));
        await fit();
        await tab.evaluate(() => (document.documentElement.style.fontSize = ""));
        await tab.setViewportSize({ width: 320, height: 568 });
        const months = tab.locator("#sheet-month");
        assert.deepEqual(await months.locator("option").allTextContents(),
          ["Dates libres", "JAN 2027", "DÉC 2026"]);
        await months.selectOption("2026-12");
        assert.equal(await first.inputValue(), "2026-12-01");
        assert.equal(await last.inputValue(), "2026-12-31");
        assert.match(await tab.textContent("#sheet-summary"), /2 nuits/);
        await last.fill("2026-12-30");
        assert.equal(await months.inputValue(), "");
        await last.fill("2026-12-31");
        assert.equal(await months.inputValue(), "2026-12");
        await tab.click("#sheet-all");
        assert.equal(await months.inputValue(), "");
        assert.equal(await first.inputValue(), "2026-12-28");
        assert.match(await tab.textContent("#sheet-summary"), /4 nuits/);
        await first.fill("2026-12-31");
        await last.fill("2026-12-29");
        assert.equal(await button.isDisabled(), true);
        await first.fill("2026-12-29");
        assert.equal(await button.isDisabled(), true);
        await first.fill("");
        assert.equal(await button.isDisabled(), true);
        await first.fill("2026-12-31");
        await last.fill("2027-01-01");
        for (const key of ["sleep", "deep", "hrv"]) await tab.uncheck("#sheet-" + key);
        assert.equal(await button.isDisabled(), true);
        await tab.check("#sheet-deep");
        await tab.check("#sheet-hrv");
        assert.match(await tab.textContent("#sheet-summary"), /2 nuits .* 3 colonnes/);
        await fit();
        const download = await getDownload(tab, "#sheet-download", root);
        assert.equal(download.name, "oura-nights-2026-12-31-2027-01-01.xlsx");
        const cells = JSON.parse(execFileSync("python3", ["-c", [
          "import json,sys,zipfile,xml.etree.ElementTree as E",
          "z=zipfile.ZipFile(sys.argv[1])",
          "assert z.testzip() is None and all(b'SECRET' not in z.read(p) for p in z.namelist())",
          "rows=E.fromstring(z.read('xl/worksheets/sheet1.xml')).findall('.//{*}row')",
          "print(json.dumps([[c.get('r'), ''.join(c.itertext())] for row in rows for c in row]))",
        ].join("\n"), download.path], { encoding: "utf8" }));
        assert.deepEqual(cells, [
          ["A1", "Date"], ["B1", "Sommeil profond"], ["C1", "VFC (ms)"],
          ["A2", "46387"], ["B2", "0"], ["C2", "47.25"], ["A3", "46388"],
        ]);
        await tab.locator("#sheet-dialog").waitFor({ state: "hidden" });
        assert.equal(await first.inputValue(), "");
        assert.equal(await last.inputValue(), "");
        assert.equal(await first.getAttribute("min"), null);
        assert.equal(await tab.locator("#sheet-columns input").count(), 0);
        await tab.click("#language");
        await tab.click("#night-table summary");
        await tab.click("#night-sheet");
        assert.match(await tab.innerText("#sheet-recalled"), /Dates, columns and format/);
        assert.equal(await first.inputValue(), "2026-12-31");
        assert.equal(await last.inputValue(), "2027-01-01");
        assert.equal(await tab.isChecked("#sheet-sleep"), false);
        await fit();
        // At 320 px this can be directly under #night-sheet. Use a separate
        // keyboard action so the double-tap guard cannot absorb the reset.
        await tab.locator("#sheet-defaults").press("Enter");
        assert.equal(await first.inputValue(), "2027-01-01");
        assert.equal(await tab.isChecked("#sheet-sleep"), true);
        await tab.click("#sheet-all");
        await first.fill("2027-01-01");
        await last.fill("2027-01-01");
        assert.equal(await tab.isDisabled("#sheet-hrv"), true);
        assert.match(await tab.textContent("#sheet-summary"), /1 night .* 2 columns/);
        await tab.keyboard.press("Escape");
        await tab.waitForFunction(() => document.activeElement.id === "night-sheet");
        await tab.selectOption("#year", "2026");
        await tab.click("#export");
        await tab.click("#save-sheet");
        assert.match(await tab.innerText("#sheet-recalled"), /Current year selection/);
        assert.equal(await first.inputValue(), "2026-12-28");
        assert.equal(await last.inputValue(), "2026-12-31");
        assert.equal(await tab.isChecked("#sheet-sleep"), false);
        await tab.keyboard.press("Escape");
        await tab.click("#clear");
        assert.equal(await tab.textContent("#sheet-summary"), "");
        assert.equal(await last.getAttribute("max"), null);
        assert.equal(await months.locator("option").count(), 0);
      } finally {
        await tab.close();
      }
    });

    await t.test("pasting two weeks previews wake dates and never replaces an entry", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(5000);
      try {
        await tab.setViewportSize({ width: 320, height: 568 });
        await tab.clock.setFixedTime(new Date("2027-01-07T12:00:00Z"));
        await tab.goto(viewer.href + "?lang=fr#enter-nights");
        const fields = tab.locator("#quick-rows input");
        const review = tab.locator("#quick-review");
        const contents = () => fields.evaluateAll(boxes => boxes.map(box => box.value));
        const paste = async (text) => {
          await fields.first().focus();
          const accepted = await fields.first().evaluate((field, raw) => {
            const event = new Event("paste", { bubbles: true, cancelable: true });
            Object.defineProperty(event, "clipboardData", { value: {
              getData: type => type === "text/plain" ? raw : "private note",
            } });
            return !field.dispatchEvent(event);
          }, text);
          assert.ok(accepted);
        };
        await paste("07/01/27\t7:31\r\n");
        assert.ok(await review.isVisible());
        assert.ok(await tab.isDisabled("#review-add"));
        await tab.check('#review-order [value="mdy"]');
        assert.match(await tab.innerText("#review-status"), /Ligne 1/);
        assert.ok(await tab.isDisabled("#review-add"));
        await tab.check('#review-order [value="dmy"]');
        assert.match(await tab.innerText("#review-list"), /jeudi.*7 h 31/s);
        await tab.keyboard.press("Escape");
        assert.ok(await review.isHidden());
        assert.ok(await tab.isVisible("#quick-dialog"));
        assert.deepEqual(await contents(), Array(14).fill(""));
        await paste("7:31:00\n");
        const before = await contents();
        assert.deepEqual(before.slice(0, 2), ["7", "31"]);
        await paste("2027-01-01\t7:31\n2027-01-07\t6:40");
        assert.match(await tab.innerText("#quick-error"), /Ligne 2/);
        assert.deepEqual(await contents(), before);
        const dates = Array.from({ length: 14 }, (_, i) =>
          new Date(Date.UTC(2026, 11, 25 + i)).toISOString().slice(0, 10));
        const text = "Date\tSommeil\n" + dates.map((day, i) =>
          day + "\t" + (i < 7 ? "6:55:00" : "7:31:00")).reverse().join("\n") + "\n";
        await paste(text);
        assert.equal(await tab.locator("#review-list li").count(), 13);
        await tab.click("#review-cancel");
        assert.deepEqual(await contents(), before);
        await paste(text);
        await tab.click("#review-add");
        assert.match(await tab.innerText("#quick-change"), /36 min de plus/);
        assert.deepEqual(await contents(), Array(7).fill(["7", "31"]).flat());
        assert.match((await tab.innerText("#quick-summary")).replace(/\s+/g, " "), /7 \/ 7 nuits.*52 h 37 min.*7 h 31 min/);
        await tab.click("#quick-earlier");
        assert.deepEqual(await contents(), Array(7).fill(["6", "55"]).flat());
        await tab.click("#quick-view");
        assert.match(await tab.innerText("#change"), /36 min de plus/);
        assert.equal(await tab.textContent("#review-list"), "");
        assert.ok(await tab.isVisible("#manual-unsaved"));
        await tab.click("#quick-save");
        const saved = await getDownload(tab, "#save-report", root);
        const data = saved.bytes.toString();
        const decoded = Buffer.from(data.match(privateTemplate)[1], "base64").toString();
        assert.doesNotMatch(decoded, /private note|07\/01\/27/);
        assert.equal(JSON.parse(decoded).nights.length, 14);
        await tab.goto(pathToFileURL(saved.path).href);
        await tab.waitForSelector("#results");
        assert.match(await tab.innerText("#change"), /36 min de plus/);
        await tab.click("#quick-edit");
        await paste("2027-01-04\t7:31");
        assert.match(await tab.innerText("#quick-error"), /aucune nouvelle nuit/);
        assert.deepEqual(await contents(), Array(7).fill(["7", "31"]).flat());
      } finally {
        await tab.close();
      }
    });

    await t.test("typing a date cannot move the cursor into a duration or silently accept a future day", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(4000);
      try {
        await tab.clock.setFixedTime(new Date("2027-02-05T12:00:00Z"));
        await tab.goto(viewer.href + "#enter-nights");
        const date = tab.locator("#quick-end");
        const fields = tab.locator("#quick-rows input");
        const day = () => tab.locator("#quick-rows time").first().getAttribute("datetime");
        await fields.nth(0).fill("7");
        await date.focus();
        // A date control can send a change for each digit, including valid intermediate dates.
        await date.fill("2027-01-05");
        await date.dispatchEvent("change");
        assert.ok(await date.evaluate((input) => document.activeElement === input), "Keep typing in the date");
        await tab.keyboard.type("05");
        assert.equal(await fields.nth(1).inputValue(), "");
        assert.equal(await day(), "2027-02-05");
        await date.fill("2027-01-05");
        await tab.click("#quick-apply");
        assert.ok(await tab.isVisible("#quick-error"));
        assert.equal(await day(), "2027-02-05");
        await fields.nth(1).fill("09");
        await tab.click("#quick-retry-date");
        assert.equal(await day(), "2027-01-05");
        assert.equal(await tab.isVisible("#quick-retry-date"), false);
        await tab.click("#quick-outside");
        await date.fill("2027-01-28");
        await date.fill("2027-12-28");
        await date.blur();
        assert.ok(await tab.isVisible("#quick-date-error"));
        assert.match(await tab.innerText("#quick-date-error"), /Feb 5, 2027/);
        assert.equal(await day(), "2027-02-05");
        assert.ok(await fields.nth(0).isDisabled());
        assert.ok(await tab.locator("#quick-view").isDisabled());
        await tab.click("#quick-reset");
        assert.equal(await date.inputValue(), "2027-02-05");
        assert.equal(await fields.nth(1).inputValue(), "09");
        await date.fill("2026-12-31");
        await date.press("Enter");
        assert.equal(await day(), "2026-12-31");
        assert.match(await tab.innerText("#quick-rows"), /2026/);
      } finally {
        await tab.close();
      }
    });

    await t.test("all earlier entries are reachable and returning to a week keeps an empty last day", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(4000);
      try {
        await tab.clock.setFixedTime(new Date("2027-01-03T17:00:00Z"));
        await tab.goto(viewer.href + "?lang=fr#enter-nights");
        const date = tab.locator("#quick-end");
        const fields = tab.locator("#quick-rows input");
        const durations = [["2027-01-03", "7", 1], ["2026-06-15", "8", 0], ["2025-12-31", "9", 0]];
        for (const [end, hours, index] of durations) {
          if ((await date.inputValue()) !== end) {
            await date.fill(end);
            await tab.click("#quick-apply");
          }
          await fields.nth(index * 2).fill(hours);
          await fields.nth(index * 2 + 1).fill("15");
        }
        for (const [end, hours, index] of durations) {
          await tab.click("#quick-outside");
          assert.equal(await date.inputValue(), end);
          assert.equal(await fields.nth(index * 2).inputValue(), hours);
          assert.equal(await fields.nth(index * 2 + 1).inputValue(), "15");
        }
        await tab.click("#quick-view");
        await tab.selectOption("#year", "2026");
        await tab.click("#quick-edit");
        await tab.click("#quick-outside");
        await tab.click("#quick-outside");
        await fields.first().fill("6");
        await tab.click("#quick-view");
        assert.equal(await tab.inputValue("#year"), "2026");
      } finally {
        await tab.close();
      }
    });

    await t.test("first digit after a touch scroll lands in the empty hours box", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(4000);
      try {
        await tab.setViewportSize({ width: 320, height: 568 });
        await tab.clock.setFixedTime(new Date("2027-01-01T05:00:00Z"));
        await tab.goto(viewer.href + "?lang=fr#enter-nights");
        const fields = tab.locator("#quick-rows input");
        const nights = [430, 410, 410, null, 420, 395, 437];
        for (const [index, value] of nights.entries()) {
          if (value == null) continue;
          const h = String(Math.floor(value / 60));
          const m = String(value % 60).padStart(2, "0");
          if (index === 0 || index === 6) {
            await fields.nth(2 * index).tap();
            await tab.keyboard.type(h);
            await tab.keyboard.press(index === 0 ? "Enter" : ":");
            await tab.keyboard.type(m);
          } else {
            await fields.nth(2 * index).fill(h);
            await fields.nth(2 * index + 1).fill(m);
          }
        }
        assert.equal(await fields.nth(12).inputValue(), "7");
        assert.equal(await fields.nth(13).inputValue(), "17");
        assert.equal(await tab.textContent("#quick-later b"), "6 h 55");
      } finally {
        await tab.close();
      }
    });

    await t.test("keyboard shortcuts replace the next part of a duration when correcting entries", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(4000);
      try {
        await tab.clock.setFixedTime(new Date("2026-12-31T17:00:00Z"));
        await tab.goto(viewer.href + "#enter-nights");
        const fields = tab.locator("#quick-rows input");
        const values = () => fields.evaluateAll((boxes) => boxes.slice(0, 4).map((field) => field.value));
        for (const [index, value] of ["7", "10", "1", "30"].entries()) await fields.nth(index).fill(value);
        await tab.click("#quick-view");
        await tab.click("#quick-edit");
        for (const key of ["Enter", "h", ":"]) {
          await fields.first().fill("8");
          await fields.first().press(key);
          await tab.keyboard.type("20");
          await tab.keyboard.press("Enter");
          await tab.keyboard.type("2");
          assert.deepEqual(await values(), ["8", "20", "2", "30"]);
        }
        await tab.clock.setFixedTime(new Date("2027-01-01T05:01:00Z"));
        await tab.fill("#quick-end", "2027-01-01");
        await tab.locator("#quick-end").press("Enter");
        assert.equal(await tab.getAttribute("#quick-rows time", "datetime"), "2027-01-01");
        assert.deepEqual(await values(), ["", "", "8", "20"]);
      } finally {
        await tab.close();
      }
    });

    await t.test("the Oura ZIP shows the selected night's stages and saves only recorded values", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(4500);
      try {
        await tab.goto(viewer.href + "?lang=en");
        await tab.locator("#picker").setInputFiles(zipSleepCSV([
          "day;type;total_sleep_duration;light_sleep_duration;deep_sleep_duration;rem_sleep_duration;name",
          "2026-12-31;long_sleep;24200;;3600;;UNRELATED",
          "2027-01-01;long_sleep;25230;14311;4558;6361;UNRELATED",
          "2027-01-01;sleep;27000;23400;3600;0;UNRELATED",
          "2027-01-02;long_sleep;24000;24000;0;0;UNRELATED",
          "2027-01-03;long_sleep;25200;16000;3000;;UNRELATED",
          "2027-01-04;long_sleep;25200;16000;3000;6000;UNRELATED",
        ]));
        const stage = tab.locator("#night-stages");
        await stage.waitFor();
        const times = () => stage.locator("dd").allTextContents();
        const strip = stage.locator(".stage-strip");
        await tab.fill("#date", "2027-01-04");
        assert.match(await stage.innerText(), /don’t add up/);
        assert.ok(await strip.isHidden());
        await tab.click("#back");
        assert.deepEqual(await times(), ["4:26:40", "0:50:00", "Missing"]);
        assert.ok(await strip.isHidden());
        await tab.click("#back");
        assert.deepEqual(await times(), ["6:40:00", "0:00:00", "0:00:00"]);
        const widths = () => strip.locator("span").evaluateAll((nodes) =>
          nodes.map((n) => n.getBoundingClientRect().width));
        const [light, deep, rem] = await widths();
        assert.ok(light > 0 && deep === 0 && rem === 0);
        await tab.fill("#date", "2027-01-01");
        await tab.locator("#metrics button", { hasText: "REM sleep" }).click();
        assert.deepEqual(await times(), ["3:58:31", "1:15:58", "1:46:01"]);
        assert.match(await stage.innerText(), /7:00:30/);
        const sizes = await widths();
        for (const [i, seconds] of [14311, 4558, 6361].entries())
          assert.ok(Math.abs(sizes[i] - light * seconds / 25230) < 1);
        await tab.selectOption("#year", "2026");
        assert.ok(await stage.isHidden());
        assert.equal(await stage.textContent(), "");
        await tab.selectOption("#year", "2027");
        await tab.fill("#date", "2027-01-05");
        assert.match(await stage.innerText(), /No stages recorded/);
        await tab.fill("#date", "2027-01-01");
        await tab.click("#night-table summary");
        const csv = await getDownload(tab, "#night-download", root);
        assert.match(csv.bytes.toString().split("\n")[0], /light_minutes,rem_minutes$/);
        await tab.click("#language");
        assert.deepEqual(await stage.locator("dt").allTextContents(), ["Léger", "Profond", "Paradoxal"]);
        await tab.click("#export");
        const saved = await getDownload(tab, "#save-report", root);
        const json = Buffer.from(saved.bytes.toString().match(privateTemplate)[1], "base64").toString();
        assert.doesNotMatch(json + csv.bytes, /UNRELATED/);
        assert.equal(JSON.parse(json).nights[1].rem, 6361);
        await tab.goto(pathToFileURL(saved.path).href);
        await stage.waitFor();
        assert.deepEqual(await times(), ["3:58:31", "1:15:58", "1:46:01"]);
        await tab.click("#clear");
        await tab.waitForSelector("#welcome");
        assert.equal(await stage.textContent(), "");
        await tab.locator("#picker").setInputFiles(csv.path);
        await stage.waitFor();
        await tab.fill("#date", "2027-01-01");
        assert.deepEqual(await times(), ["3:58:31", "1:15:58", "1:46:01"]);
      } finally {
        await tab.close();
      }
    });

    await t.test("unread optional CSV cells are explained before export, in saved reports and after switching languages", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(4000);
      try {
        await tab.goto(viewer.href + "?lang=fr#spreadsheet");
        const source = [
          "day;sleep_minutes;deep_minutes;hrv_ms;viewer_source;previous_day_steps",
          "2026-12-31;420,5;0;47,125;oura;12 345",
          "2027-01-01;435;59;private-text;oura;0",
        ].join("\n");
        await tab.locator("#picker").setInputFiles({ name: "nights.csv", mimeType: "text/csv", buffer: Buffer.from(source) });
        await tab.waitForSelector("#sheet-alerts");
        assert.match(await tab.innerText("#sheet-alerts"), /VFC[^0-9]*1/);
        await tab.keyboard.press("Escape");
        const notice = await tab.innerText("#unused-cells");
        assert.match(notice, /VFC[^0-9]*1/);
        assert.ok(!notice.includes("Pas"));
        assert.ok(await tab.isHidden("#skipped"));
        await tab.click("#language");
        assert.match(await tab.innerText("#unused-cells"), /HRV[^0-9]*1/);
        await tab.click("#export");
        const saved = await getDownload(tab, "#save-report", root);
        const payload = JSON.parse(Buffer.from(saved.bytes.toString().match(privateTemplate)[1], "base64"));
        assert.doesNotMatch(JSON.stringify(payload), /private-text/);
        assert.deepEqual(payload.unread, { hrv: 1 });
        await tab.goto(pathToFileURL(saved.path).href);
        await tab.waitForSelector("#unused-cells");
        assert.match(await tab.innerText("#unused-cells"), /HRV[^0-9]*1/);
        await tab.click("#clear");
        assert.equal(await tab.textContent("#unused-cells"), "");
        await tab.locator("#picker").setInputFiles({
          name: "other.csv", mimeType: "text/csv",
          buffer: Buffer.from("day,sleep_minutes,hrv_ms,viewer_source\n2027-01-01,432,47,oura"),
        });
        await tab.waitForSelector("#results");
        assert.ok(await tab.isHidden("#unused-cells"));
      } finally {
        await tab.close();
      }
    });

    await t.test("the selected fortnight opens on its own year even with a more recent entry", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(4500);
      try {
        await tab.clock.setFixedTime(new Date("2027-01-01T15:00:00Z"));
        await tab.goto(viewer.href + "?lang=fr#enter-nights");
        const fields = tab.locator("#quick-rows input");
        const add = async (index, value) => {
          await fields.nth(index * 2).fill(value);
          await fields.nth(index * 2 + 1).fill("00");
        };
        await add(0, "7");
        await tab.fill("#quick-end", "2026-12-31");
        await tab.click("#quick-apply");
        for (let i = 0; i < 5; i++) await add(i, "8");
        await tab.click("#quick-earlier");
        for (let i = 0; i < 5; i++) await add(i, "6");
        const change = await tab.innerText("#quick-change");
        assert.match(change, /2 h 00 de plus/);
        await tab.click("#quick-view");
        const check = async () => {
          assert.equal(await tab.inputValue("#year"), "2026");
          assert.equal(await tab.inputValue("#baseline"), "weeks");
          assert.equal(await tab.innerText("#change"), change);
        };
        await check();
        await tab.selectOption("#year", "2027");
        await tab.click("#quick-edit");
        await tab.click("#quick-view");
        assert.equal(await tab.inputValue("#year"), "2027", "Opening the editor alone keeps the chosen year");
        await tab.click("#quick-edit");
        await tab.clock.setFixedTime(new Date("2027-01-14T15:00:00Z"));
        await tab.fill("#quick-end", "2027-01-14");
        await tab.click("#quick-apply");
        await tab.click("#quick-view");
        assert.equal(await tab.inputValue("#year"), "2027");
        await tab.click("#quick-edit");
        await tab.click("#quick-outside");
        await tab.click("#quick-compare");
        await tab.click("#quick-view");
        await check();
        await tab.click("#quick-save");
        const saved = await getDownload(tab, "#save-report", root);
        await tab.goto(pathToFileURL(saved.path).href);
        await tab.waitForSelector("#stored");
        await check();
        await tab.selectOption("#year", "2027");
        assert.match(await tab.textContent("#coverage"), /1 nuit/);
      } finally {
        await tab.close();
      }
    });

    await t.test("bulk text input and keyboard focus survive each manual copy step", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(4500);
      try {
        await tab.clock.setFixedTime(new Date("2027-01-04T15:00:00Z"));
        await tab.goto(viewer.href + "?lang=en#enter-nights");
        const fields = tab.locator("#quick-rows input");
        await fields.first().focus();
        await tab.keyboard.insertText("7:05");
        await tab.keyboard.press("Tab");
        assert.equal(await fields.first().inputValue(), "7");
        assert.equal(await fields.nth(1).inputValue(), "05");
        await fields.nth(2).fill("3");
        await fields.nth(3).fill("00");
        await fields.nth(3).selectText();
        await tab.keyboard.insertText("8 h 11 min");
        await tab.keyboard.press("Tab");
        assert.equal(await fields.nth(2).inputValue(), "8");
        assert.equal(await fields.nth(3).inputValue(), "11");
        // Soft keyboards can insert each character without any matching
        // keydown. A prefix like 1:0 is not a complete duration yet.
        for (const [i, text, h, m] of [
          [4, "1:05", "1", "05"], [6, "0:45", "0", "45"], [8, "10 h 09 min", "10", "09"],
          [10, "7:05:00", "7", "05"], [12, "8:5", "8", "05"],
        ]) {
          await fields.nth(i).focus();
          for (const char of text) await tab.keyboard.insertText(char);
          await tab.keyboard.press("Tab");
          assert.equal(await fields.nth(i).inputValue(), h, text);
          assert.equal(await fields.nth(i + 1).inputValue(), m, text);
        }
        await fields.nth(4).selectText();
        for (const char of "7:00:30") await tab.keyboard.insertText(char);
        await tab.click("#quick-view");
        assert.ok(await tab.isVisible("#quick-error"));
        assert.equal(await fields.nth(4).inputValue(), "7:00:30");
        await fields.nth(4).fill("7");
        await fields.nth(5).fill("05");
        await tab.click("#quick-view");
        await tab.click("#quick-save");
        await getDownload(tab, "#save-report", root);
        const focused = () => tab.evaluate(() => document.activeElement.id);
        assert.equal(await focused(), "quick-verified");
        await tab.keyboard.press("Enter");
        assert.equal(await tab.isHidden("#manual-downloaded"), true);
        assert.equal(await focused(), "quick-edit");
      } finally {
        await tab.close();
      }
    });

    await t.test("a first tap or click replaces filled hours and minutes without swallowing the next digit", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(5000);
      try {
        await tab.setViewportSize({ width: 320, height: 560 });
        await tab.goto(viewer.href + "?lang=fr#enter-nights");
        const fields = tab.locator("#quick-rows input");
        const hours = fields.nth(0), minutes = fields.nth(1);
        for (const gesture of ["click", "tap"]) {
          await hours.fill("2");
          await minutes.fill("05");
          await hours[gesture]();
          await tab.keyboard.type("1");
          assert.equal(await hours.inputValue(), "1");
          await minutes[gesture]();
          await tab.keyboard.type("07");
          assert.equal(await minutes.inputValue(), "07");
          await hours[gesture]();
          await tab.keyboard.press("End");
          await tab.keyboard.type("5");
          assert.equal(await hours.inputValue(), "15");
        }
        await tab.click("#quick-view");
        assert.equal((await tab.innerText("#sleep-reading")).replace(/\s/g, " "), "15 h 7 min");
      } finally {
        await tab.close();
      }
    });

    await t.test("editing a past entry leaves the current two weeks, baseline and selected day intact", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(4000);
      try {
        await tab.clock.setFixedTime(new Date("2027-01-10T15:00:00Z"));
        await tab.goto(viewer.href + "#enter-nights");
        const fields = tab.locator("#quick-rows input");
        const add = async (index, value) => {
          await fields.nth(index * 2).fill(value);
          await fields.nth(index * 2 + 1).fill("00");
        };
        await tab.fill("#quick-end", "2026-08-13");
        await tab.click("#quick-apply");
        await add(0, "5");
        await tab.fill("#quick-end", "2027-01-10");
        await tab.click("#quick-apply");
        for (let i = 0; i < 5; i++) await add(i, "8");
        await tab.click("#quick-earlier");
        for (let i = 0; i < 5; i++) await add(i, "7");
        await tab.click("#quick-view");
        assert.equal(await tab.inputValue("#baseline"), "weeks");
        const change = await tab.textContent("#change");
        await tab.fill("#date", "2027-01-08");
        await tab.locator("#date").dispatchEvent("change");
        await tab.click("#quick-edit");
        await tab.click("#quick-outside");
        assert.equal(await tab.inputValue("#quick-end"), "2026-08-13");
        assert.match(await tab.innerText("#quick-keep-note"), /Jan 10, 2027/);
        await add(0, "6");
        await tab.click("#quick-view");
        assert.equal(await tab.inputValue("#baseline"), "weeks");
        assert.equal(await tab.textContent("#change"), change);
        assert.equal(await tab.inputValue("#date"), "2027-01-08");
        await tab.selectOption("#baseline", "history");
        await tab.click("#quick-edit");
        assert.equal(await tab.inputValue("#quick-end"), "2027-01-10");
        await tab.click("#quick-view");
        assert.equal(await tab.inputValue("#baseline"), "history");
        assert.equal(await tab.inputValue("#date"), "2027-01-08");
        await tab.click("#quick-edit");
        await tab.click("#quick-outside");
        await tab.click("#quick-compare");
        assert.equal(await tab.isVisible("#quick-keep"), false);
        await tab.click("#quick-view");
        await tab.click("#quick-edit");
        assert.equal(await tab.inputValue("#quick-end"), "2026-08-13");
        assert.equal(await fields.first().inputValue(), "6");
      } finally {
        await tab.close();
      }
    });

    await t.test("a saved week can move to today before pasting new nights across New Year", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(4000);
      try {
        await tab.setViewportSize({ width: 320, height: 568 });
        await tab.clock.setFixedTime(new Date("2026-12-31T17:00:00Z"));
        await tab.goto(viewer.href + "?lang=fr#enter-nights");
        const boxes = tab.locator("#quick-rows input");
        await boxes.first().fill("7");
        await boxes.nth(1).fill("42");
        assert.ok(await tab.isHidden("#quick-today"));
        await tab.click("#quick-view");
        await tab.click("#quick-save");
        const file = await getDownload(tab, "#save-report", root);
        await tab.clock.setFixedTime(new Date("2027-01-03T14:00:00Z"));
        await tab.goto(pathToFileURL(file.path).href);
        await tab.click("#quick-edit");
        const paste = () => boxes.first().evaluate(field => {
          const event = new Event("paste", { bubbles: true, cancelable: true });
          const text = "2027-01-01\t6:05\n2027-01-03\t7:30";
          Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
          field.dispatchEvent(event);
        });
        await paste();
        assert.match(await tab.textContent("#quick-error"), /Jusqu’au/);
        assert.equal(await tab.inputValue("#quick-end"), "2026-12-31");
        const today = tab.locator("#quick-today");
        await tab.fill("#quick-end", "2026-12-30");
        assert.ok(await today.isHidden());
        await tab.click("#quick-reset");
        await today.press("Enter");
        assert.ok(await today.isHidden());
        assert.ok(await tab.isHidden("#quick-error"));
        assert.ok(await tab.evaluate(() => document.activeElement.id === "quick-later"));
        assert.equal(await tab.inputValue("#quick-end"), "2027-01-03");
        await paste();
        await tab.click("#review-add");
        assert.deepEqual(await boxes.evaluateAll(list => list.slice(0, 8).map(f => f.value)),
          ["7", "30", "", "", "6", "05", "7", "42"]);
        await tab.click("#quick-view");
        assert.equal(await tab.inputValue("#year"), "2027");
        assert.ok(await tab.isVisible("#manual-unsaved"));
      } finally {
        await tab.close();
      }
    });

    await t.test("a report from a later time zone keeps the empty last date without marking an edit", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(4000);
      try {
        await tab.clock.setFixedTime(new Date("2027-01-03T05:10:00Z"));
        await tab.goto(viewer.href + "?lang=fr#enter-nights");
        const fields = tab.locator("#quick-rows input");
        await fields.nth(4).fill("7");
        await fields.nth(5).fill("05");
        await tab.click("#quick-view");
        await tab.click("#export");
        const file = await getDownload(tab, "#save-report", root);
        // Open the same file on a device whose local day is still January 2.
        await tab.clock.setFixedTime(new Date("2027-01-03T04:50:00Z"));
        await tab.goto(pathToFileURL(file.path).href);
        await tab.click("#quick-edit");
        assert.equal(await tab.inputValue("#quick-end"), "2027-01-03");
        assert.ok(await tab.isHidden("#quick-today"));
        await tab.click("#quick-view");
        assert.equal(await tab.isVisible("#manual-unsaved"), false);
      } finally {
        await tab.close();
      }
    });

    await t.test("manual edits need a new copy and clearing or closing cannot silently discard them", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(4000);
      try {
        await tab.clock.setFixedTime(new Date("2027-01-03T17:00:00Z"));
        await tab.goto(viewer.href + "?lang=fr#enter-nights");
        const fields = tab.locator("#quick-rows input");
        const preventsExit = () => tab.evaluate(() => !dispatchEvent(new Event("beforeunload", { cancelable: true })));
        await tab.waitForSelector("#quick-dialog");
        assert.equal(await preventsExit(), false);
        await fields.first().fill("7");
        assert.ok(await preventsExit(), "even an unfinished entry needs protection");
        await fields.nth(1).fill("15");
        const escape = () => tab.keyboard.press("Escape");
        // After one Escape, browsers can send a non-cancelable close request.
        for (const close of [escape, escape, () => tab.click("#quick-dialog .close")]) {
          await close();
          await tab.waitForSelector("#discard-dialog");
          await tab.keyboard.press("Escape");
          await tab.waitForSelector("#discard-dialog", { state: "hidden" });
          assert.ok(await tab.isVisible("#quick-dialog"));
          assert.equal(await fields.nth(1).inputValue(), "15");
          assert.ok(await preventsExit());
        }
        await tab.click("#quick-view");
        assert.ok(await tab.isVisible("#manual-unsaved"));
        assert.ok(await preventsExit());
        await tab.click("#clear");
        await tab.click("#discard-keep");
        await tab.click("#quick-save");
        const initial = await getDownload(tab, "#save-report", root);
        assert.ok(await preventsExit(), "A requested download can still be canceled");
        assert.ok(await tab.isVisible("#manual-downloaded"));
        await tab.click("#clear");
        await tab.click("#discard-keep");
        await tab.click("#quick-retry-save");
        await tab.click("#save-dialog .close");
        assert.ok(await preventsExit());
        await tab.click("#quick-verified");
        assert.equal(await preventsExit(), false);
        assert.equal(await tab.isVisible("#manual-downloaded"), false);
        await tab.goto(pathToFileURL(initial.path).href);
        await tab.waitForSelector("#stored");
        assert.equal(await tab.isVisible("#manual-unsaved"), false);
        await tab.click("#quick-edit");
        assert.equal(await preventsExit(), false);
        await fields.nth(2).fill("6");
        await fields.nth(3).fill("50");
        await tab.click("#quick-view");
        assert.ok(await tab.isVisible("#manual-unsaved"));
        assert.equal(await tab.isVisible("#manual-downloaded"), false);
        await tab.click("#language");
        assert.match(await tab.innerText("#manual-unsaved"), /only in this tab/);
        await tab.clock.setFixedTime(new Date("2027-01-03T17:01:00Z"));
        await tab.click("#export");
        const copy = await getDownload(tab, "#save-report", root);
        assert.notEqual(copy.name, initial.name);
        await tab.goto(pathToFileURL(copy.path).href);
        assert.match(await tab.innerText("#coverage"), /2 nights/);
        await tab.click("#quick-edit");
        await fields.nth(1).fill("46");
        await tab.click("#quick-dialog .close");
        await tab.click("#discard-confirm");
        await tab.waitForSelector("#quick-rows input", { state: "detached" });
        assert.equal(await preventsExit(), false);
        await tab.click("#quick-edit");
        assert.equal(await fields.nth(1).inputValue(), "15");
        await fields.nth(1).fill("45");
        await tab.click("#quick-view");
        await tab.click("#clear");
        await tab.click("#discard-confirm");
        assert.ok(await tab.isVisible("#welcome"));
        assert.equal(await preventsExit(), false);
        await tab.click("#quick-start");
        assert.equal(await fields.first().inputValue(), "");
      } finally {
        await tab.close();
      }
    });

    await t.test("manual nights stay on their wake dates and survive private CSV and HTML round trips", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(5000);
      try {
        await tab.setViewportSize({ width: 320, height: 568 });
        await tab.clock.setFixedTime(new Date("2027-01-04T04:59:59Z"));
        await tab.goto(viewer.href + "?lang=fr#enter-nights");
        await tab.waitForSelector("#quick-dialog");
        assert.equal(await tab.inputValue("#quick-end"), "2027-01-03");
        const boxes = tab.locator("#quick-rows input");
        const week = async () => tab.locator("#quick-rows time").evaluateAll((labels) => labels.map((el) => el.dateTime));
        assert.deepEqual(await week(), [
          "2027-01-03", "2027-01-02", "2027-01-01", "2026-12-31", "2026-12-30", "2026-12-29", "2026-12-28",
        ]);
        assert.deepEqual(await boxes.evaluateAll((list) => list.map((el) => el.value)), Array(14).fill(""));
        assert.match(await boxes.nth(0).getAttribute("aria-label"), /dimanche 3 janv. 2027.*Heures/);
        assert.match(await boxes.nth(7).getAttribute("aria-label"), /jeudi 31 déc. 2026.*Minutes/);
        assert.match(await tab.locator("#quick-rows time").nth(2).textContent(), /vendredi 1 janv. 2027/);
        const add = async (index, total) => {
          await boxes.nth(2 * index).fill(String(Math.floor(total / 60)));
          await boxes.nth(2 * index + 1).fill(String(total % 60));
        };
        for (const [i, value] of [400, 440, 390, 450, 425].entries()) await add(i, value);
        await tab.click("#quick-earlier");
        for (const [i, value] of [401, 406, 402, 396].entries()) await add(i, value);
        assert.match(await tab.textContent("#quick-change"), /cinq nuits/);
        await add(4, 400);
        assert.match(await tab.textContent("#quick-change"), /24 min de plus/);
        await add(5, 430);
        assert.match(await tab.textContent("#quick-change"), /23 min 30 s de plus/);
        assert.equal(await tab.textContent("#quick-earlier b"), "6 h 41 min 30 s");
        assert.equal(await tab.textContent("#quick-later b"), "7 h 05");
        const bars = await tab.locator(".quick-bars").evaluateAll((groups) =>
          groups.map((group) => group.getBoundingClientRect().bottom),
        );
        assert.ok(Math.abs(bars[0] - bars[1]) < 1);
        await tab.fill("#quick-end", "2026-12-31");
        await tab.click("#quick-apply");
        assert.equal(await boxes.nth(0).inputValue(), "7");
        assert.equal(await boxes.nth(1).inputValue(), "30");
        assert.match(await tab.textContent("#quick-outside"), /3/);
        await tab.click("#quick-outside");
        assert.equal(await tab.inputValue("#quick-end"), "2027-01-03");
        assert.equal(await boxes.nth(1).inputValue(), "40");
        await tab.click("#quick-view");
        await tab.waitForSelector("#manual");
        assert.equal(await tab.inputValue("#year"), "2027");
        assert.equal(await tab.textContent("#file-count"), "11 nuits au total");
        assert.match(await tab.textContent("#other-year"), /2026.*8 nuits/);
        assert.equal(await tab.inputValue("#baseline"), "weeks");
        assert.match(await tab.textContent("#change"), /23 min 30 s de plus/);
        assert.deepEqual(await tab.locator("#periods b").allTextContents(), ["6 h 41 min 30 s", "7 h 05"]);
        assert.deepEqual(await tab.locator("#periods small").allTextContents(), ["6 nuits", "5 nuits"]);
        assert.match(await tab.textContent("#periods"), /21.*déc.*2026.+28.*déc.*2026.*3.*janv.*2027/);
        await tab.selectOption("#baseline", "history");
        assert.match(await tab.textContent("#change-title"), /moitiés/);
        await tab.selectOption("#baseline", "weeks");
        assert.match(await tab.textContent("#change"), /23 min 30 s de plus/);
        await tab.click("#method summary");
        assert.equal(await tab.isVisible("#oura-method"), false);
        assert.ok(await tab.isVisible("#manual-method"));
        // An open <details> may paint before its toggle handler populates the table.
        const early = await tab.locator("#night-table").evaluate(panel => {
          panel.open = true;
          return panel.querySelector("thead").children.length === 0 && Array.from(panel.querySelectorAll("button"))
            .some(button => button.getClientRects().length && getComputedStyle(button).visibility === "visible");
        });
        assert.equal(early, false);
        await tab.waitForSelector("#night-table tbody tr");
        assert.equal(await tab.locator("#night-table button:visible").count(), 3);
        await tab.click("#night-table summary");
        await tab.waitForSelector("#night-table tbody tr", { state: "detached" });
        await tab.click("#night-table summary");
        const csv = await getDownload(tab, "#night-download", root);
        assert.equal(csv.name, "manual-nights-2027.csv");
        assert.deepEqual(csv.bytes.toString().trimEnd().split("\n").slice(1), [
          "2027-01-01,390,,,,,,manual",
          "2027-01-02,440,,,,,,manual",
          "2027-01-03,400,,,,,,manual",
        ]);
        await tab.click("#export");
        const report = await getDownload(tab, "#save-report", root);
        const payload = JSON.parse(Buffer.from(report.bytes.toString().match(privateTemplate)[1], "base64"));
        assert.equal(payload.source, "manual");
        assert.equal(payload.nights.length, 11);
        await tab.goto(pathToFileURL(report.path).href + "#enter-nights");
        await tab.waitForSelector("#manual");
        assert.equal(await tab.isVisible("#quick-dialog"), false);
        assert.equal(await tab.inputValue("#baseline"), "weeks");
        assert.match(await tab.textContent("#change"), /23 min 30 s de plus/);
        await tab.click("#quick-edit");
        assert.equal(await boxes.nth(0).inputValue(), "6");
        assert.equal(await boxes.nth(1).inputValue(), "40");
        await add(0, 452);
        await tab.click("#quick-view");
        await tab.click("#night-table summary");
        assert.match((await getDownload(tab, "#night-download", root)).bytes.toString(), /2027-01-03,452/);
        await tab.click("#clear");
        await tab.click("#discard-confirm");
        assert.equal(await boxes.count(), 0);
        assert.equal(await tab.textContent("#quick-count"), "");
        assert.equal(await tab.inputValue("#quick-end"), "");
        assert.doesNotMatch(await tab.content(), /2027-01-03|2026-12-31/);
        await tab.locator("#picker").setInputFiles({ name: csv.name, mimeType: "text/csv", buffer: csv.bytes });
        await tab.waitForSelector("#manual");
        await tab.click("#quick-edit");
        assert.equal(await boxes.nth(1).inputValue(), "40");
        assert.equal(await tab.textContent("#quick-count"), "3 nuits");
      } finally {
        await tab.close();
      }
    });

    await t.test("the first manual night and its action stay in reach at large text sizes", async () => {
      const tab = await context.newPage();
      try {
        await tab.setViewportSize({ width: 320, height: 454 });
        await tab.clock.setFixedTime(new Date("2027-01-02T16:00:00Z"));
        await tab.goto(viewer.href + "?lang=fr#enter-nights");
        await tab.waitForSelector("#quick-dialog[open]");
        await tab.evaluate(() => document.documentElement.style.fontSize = "200%");
        const action = tab.locator("#quick-view");
        const visible = (field) => field.evaluate((node) => {
          const { x, width, top, bottom } = node.getBoundingClientRect();
          return [top + 3, bottom - 3].every((y) => node.contains(document.elementFromPoint(x + width / 2, y)));
        });
        assert.equal(await action.innerText(), "Saisir la durée");
        assert.ok(await visible(action));
        await tab.fill("#quick-end", "");
        assert.ok(await action.isDisabled());
        await tab.tap("#quick-reset");
        await tab.tap("#quick-earlier");
        await action.tap();
        const inputs = tab.locator("#quick-rows input");
        assert.ok(await inputs.first().evaluate((box) => box === document.activeElement));
        assert.equal(await tab.locator("#quick-rows time").first().getAttribute("datetime"), "2026-12-26");
        await tab.keyboard.type("6");
        await tab.keyboard.press("Enter");
        await tab.keyboard.type("47");
        assert.equal(await action.innerText(), "Voir mon bilan");
        for (const item of [inputs.first(), inputs.nth(1), action]) assert.ok(await visible(item));
        await action.tap();
        await tab.waitForSelector("#manual");
        assert.equal(await tab.inputValue("#year"), "2026");
        assert.equal((await tab.textContent("#totals-sum")).replaceAll("\u00a0", " "), "6 h 47 min");
        const headline = async (duration, caption) => {
          assert.equal((await tab.innerText("#sleep-reading")).replaceAll("\u00a0", " "), duration);
          assert.equal((await tab.innerText("#sleep-caption")).replaceAll("\u00a0", " "), caption);
        };
        await headline("6 h 47 min", "de sommeil");
        await tab.tap("#quick-edit");
        assert.equal(await tab.textContent("#quick-count"), "1 nuit");
        assert.equal(await action.innerText(), "Voir mon bilan");
        await tab.tap("#quick-earlier");
        await inputs.nth(2).fill("7");
        await inputs.nth(3).fill("12");
        assert.ok(await visible(action));
        await tab.locator("#quick-summary").scrollIntoViewIfNeeded();
        assert.match((await tab.innerText("#quick-summary")).replace(/\s+/g, " "), /2 \/ 7 nuits.*13 h 59 min.*6 h 59 min 30 s/);
        assert.ok(await visible(action));
        await tab.tap("#quick-later");
        await inputs.nth(0).fill("8");
        await inputs.nth(1).fill("00");
        await action.tap();
        await tab.selectOption("#year", "2026");
        await headline("Total 13 h 59 min", "Moyenne 6 h 59 min 30 s");
        await tab.selectOption("#year", "2027");
        await headline("8 h", "de sommeil");
        await tab.selectOption("#year", "2026");
        await headline("Total 13 h 59 min", "Moyenne 6 h 59 min 30 s");
        await tab.tap("#clear");
        await tab.tap("#discard-confirm");
        assert.equal((await tab.textContent("#sleep-result")).trim(), "");
        assert.equal(await tab.isVisible("#sleep-result"), false);
      } finally {
        await tab.close();
      }
    });

    await t.test("manual entry rejects ambiguous units before the user can change weeks or dates", async () => {
      await page.goto(viewer.href + "?entry");
      await fit(320);
      await page.click("#instructions");
      await page.locator("#quick-wait").press("Enter");
      assert.ok(!(await page.isVisible("#help-dialog")));
      const [hours, minutes] = (await page.locator("#quick-rows input").all()).slice(0, 2);
      assert.equal(await page.innerText("#quick-view"), "Enter time asleep");
      await page.click("#quick-view");
      assert.ok(await hours.evaluate((field) => document.activeElement === field));
      assert.ok(await page.isHidden("#quick-error"));
      await hours.fill("7.2");
      await minutes.fill("0");
      const recent = await page.inputValue("#quick-end");
      await page.fill("#quick-end", "2026-01-01");
      await page.click("#quick-apply");
      assert.equal(await page.inputValue("#quick-end"), recent);
      assert.equal(await hours.inputValue(), "7.2");
      assert.match(await label("#quick-error"), /whole hours/);
      await hours.fill("7");
      await hours.press("Enter");
      assert.ok(await minutes.evaluate((field) => document.activeElement === field));
      await minutes.fill("60");
      await page.click("#quick-earlier");
      assert.ok(await minutes.evaluate((field) => field.getAttribute("aria-invalid") === "true"));
      assert.match(await label("#quick-error"), /59/);
      await minutes.fill("05");
      await minutes.press("Enter");
      assert.equal(await label("#quick-later b"), "7 h 05");
      assert.equal(await label("#quick-count"), "1 night");
      assert.equal(await page.innerText("#quick-view"), "View my report");
      await page.keyboard.press("Escape");
      await page.click("#discard-confirm");
      await page.waitForFunction(() => !document.querySelector("#quick-rows input"));
      assert.equal(await page.inputValue("#quick-end"), "");
      await page.click("#quick-start");
      await fit(280);
      await fit(390);
      assert.equal(await label("#quick-count"), "");
      await page.click("#quick-dialog .close");
      await fit(1024);
    });

    await t.test("manual date editing keeps incomplete years and unfinished nights, even at a year boundary", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(5000);
      try {
        await tab.clock.setFixedTime(new Date("2027-01-02T17:00:00Z"));
        await tab.goto(viewer.href + "#enter-nights");
        await tab.waitForSelector("#quick-dialog");
        const date = tab.locator("#quick-end");
        const field = tab.locator("#quick-rows input");
        await field.nth(2).fill("7");
        await field.nth(3).fill("09");
        // A stray tap outside the editor must not erase entered nights.
        await tab.mouse.click(1, 1);
        assert.ok(await tab.isVisible("#quick-dialog"));
        if (engine === "chromium") {
          await date.focus();
          await tab.keyboard.type("03032026");
          await tab.keyboard.press("Tab");
          assert.equal(await date.inputValue(), "2026-03-03");
        }
        await date.focus();
        for (const partial of ["", "0002-03-03", "0202-03-03"]) {
          await date.fill(partial);
          await date.dispatchEvent("change");
          assert.equal(await date.inputValue(), partial);
        }
        await date.fill("2026-03-03");
        await date.blur();
        await tab.click("#quick-apply");
        await tab.locator("#quick-outside").click();
        assert.equal(await date.inputValue(), "2027-01-02", "The original week also includes its empty last day");
        assert.equal(await field.first().inputValue(), "");
        assert.equal(await field.nth(2).inputValue(), "7");
        await field.nth(0).fill("7,2");
        await field.nth(1).fill("30");
        await tab.click("#quick-earlier");
        assert.equal(await field.nth(0).getAttribute("aria-invalid"), "true");
        await field.nth(2).fill("8");
        assert.match(await tab.innerText("#quick-error"), /whole hours/);
        await field.nth(0).fill("");
        await field.nth(1).fill("");
        await tab.click("#quick-view");
        await tab.click("#quick-edit");
        assert.equal(await date.inputValue(), "2027-01-02");
        assert.equal(await field.nth(2).inputValue(), "8");
        await tab.keyboard.press("Escape");
        await tab.click("#export");
        const file = await getDownload(tab, "#save-report", root);
        await tab.goto(pathToFileURL(file.path).href);
        await tab.click("#quick-edit");
        assert.equal(await date.inputValue(), "2027-01-02");
        await field.nth(2).fill("9");
        await tab.click("#quick-view");
        assert.ok(await tab.isVisible("#stored"));
        assert.ok(await tab.isVisible("#manual-unsaved"));
        await tab.click("#clear");
        await tab.click("#discard-confirm");
        await tab.click("#quick-start");
        assert.equal(await tab.textContent("#quick-count"), "");
        assert.equal(await field.nth(2).inputValue(), "");
      } finally {
        await tab.close();
      }
    });

    await t.test("manual edits update shared dates with a device, and the other file stays out of the saved report", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(5000);
      try {
        await tab.setViewportSize({ width: 320, height: 568 });
        await tab.clock.setFixedTime(new Date("2027-01-02T16:00:00Z"));
        await tab.goto(viewer.href + "#enter-nights");
        const boxes = tab.locator("#quick-rows input");
        for (const [i, value] of ["7:00", "6 h 47", "7h11min"].entries()) {
          await boxes.nth(2 * i).evaluate((field, time) => {
            const paste = new Event("paste", { bubbles: true, cancelable: true });
            Object.defineProperty(paste, "clipboardData", { value: { getData: () => time } });
            field.dispatchEvent(paste);
          }, value);
        }
        assert.equal(await tab.textContent("#quick-count"), "3 nights");
        const multi = (raw) => boxes.first().evaluate((field, text) => {
          const event = new Event("paste", { bubbles: true, cancelable: true });
          Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
          return !field.dispatchEvent(event);
        }, raw);
        for (const raw of ["7\r\n:05", "7\th15", "7:05\n6:15", "1\n2", "7:01\n\n"]) {
          assert.ok(await multi(raw));
          assert.match(await tab.textContent("#quick-error"), /one duration/);
          assert.deepEqual(await boxes.evaluateAll(list => list.slice(0, 2).map(f => f.value)), ["7", "00"]);
        }
        assert.ok(await multi("7 h 00\r\n"));
        assert.ok(await tab.isHidden("#quick-error"));
        await tab.evaluate(() => (document.documentElement.style.fontSize = "200%"));
        assert.ok(await tab.locator("#quick-rows time").evaluateAll((dates) =>
          dates.every((day) => day.clientWidth >= day.scrollWidth - 1 && day.nextElementSibling.clientWidth <= day.parentElement.clientWidth),
        ));
        await tab.evaluate(() => (document.documentElement.style.fontSize = ""));
        await tab.click("#quick-view");
        await tab.click("#source-title");
        await tab.locator("#device-file").setInputFiles({
          name: "second-device.csv", mimeType: "text/csv",
          buffer: Buffer.from("day,sleep_minutes\n2027-01-02,450\n2026-12-31,420\n2025-05-28,430\n"),
        });
        await tab.waitForSelector("#source-result");
        assert.match(await tab.textContent("#source-labels"), /Your entries/);
        await tab.selectOption("#source-period", "all");
        assert.match(await tab.textContent("#source-counts"), /Shared dates · 2/);
        await tab.click("#quick-edit");
        await boxes.nth(0).fill("8");
        await boxes.nth(4).fill("");
        await boxes.nth(5).fill("");
        await tab.click("#quick-view");
        assert.equal(await tab.inputValue("#source-period"), "all");
        assert.match(await tab.textContent("#source-counts"), /Shared dates · 1/);
        assert.deepEqual((await getDownload(tab, "#source-download", root)).bytes.toString().trimEnd().split("\n").slice(1), [
          "2025-05-28,,25800,", "2026-12-31,,25200,", "2027-01-01,24420,,", "2027-01-02,28800,27000,-1800",
        ]);
        await tab.click("#export");
        const report = await getDownload(tab, "#save-report", root);
        const payload = JSON.parse(Buffer.from(report.bytes.toString().match(privateTemplate)[1], "base64"));
        assert.deepEqual(payload.nights.map((r) => r.day), ["2027-01-01", "2027-01-02"]);
        assert.doesNotMatch(JSON.stringify(payload), /2025-05-28|2026-12-31|second-device/);
      } finally {
        await tab.close();
      }
    });

    await t.test("a watch can be entered across New Year, corrected and discarded without changing source A", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(5000);
      try {
        await tab.setViewportSize({ width: 320, height: 568 });
        const guard = () => tab.evaluate(() => !dispatchEvent(new Event("beforeunload", { cancelable: true })));
        const boxes = tab.locator("#quick-rows input");
        const dates = tab.locator("#quick-rows time");
        const paste = (text) => boxes.first().evaluate((field, raw) => {
          const event = new Event("paste", { bubbles: true, cancelable: true });
          Object.defineProperty(event, "clipboardData", { value: { getData: () => raw } });
          field.dispatchEvent(event);
        }, text);
        await tab.goto(viewer.href + "#compare-devices");
        const rows = ["2024-02-29", "2025-12-29", "2025-12-30", "2025-12-31", "2026-01-02", "2026-01-03", "2026-01-04"];
        await tab.setInputFiles("#picker", {
          name: "sleepmodel.csv", mimeType: "text/csv",
          buffer: Buffer.from("day;type;total_sleep_duration\n" + rows.map(d => d + ";long_sleep;25200").join("\n")),
        });
        await tab.click("#source-enter");
        assert.equal(await tab.inputValue("#quick-end"), "2026-01-04");
        assert.match(await dates.first().innerText(), /A · 7:00:00/);
        assert.match(await dates.nth(3).innerText(), /A · –/);
        assert.equal(await guard(), false);
        await paste(["2026-01-04\t7:02", "2026-01-03\t7:05", "2026-01-02\t7:03",
          "2026-01-01\t7:37", "2025-12-30\t6:59", "2025-12-29\t7:12"].join("\n"));
        await tab.click("#review-add");
        assert.equal(await guard(), true);
        assert.match(await tab.textContent("#quick-count"), /5\/6/);
        assert.equal(await tab.textContent("#quick-summary"), "");
        assert.ok(await tab.isHidden("#quick-summary"));
        await tab.click("#quick-view");
        await tab.waitForSelector("#source-revise");
        assert.equal(await guard(), true);
        assert.equal(await tab.inputValue("#source-period"), "entered");
        assert.equal(await tab.locator("#source-rows tr").count(), 7);
        assert.match(await tab.innerText("#source-counts"), /Shared dates · 5.*A only · 1.*B only · 1/);
        assert.equal(await tab.locator("#source-stats b").first().innerText(), "+3 min");
        assert.ok(await tab.isHidden("#source-measure"));
        await tab.selectOption("#source-period", "-1");
        assert.equal(await tab.locator("#source-rows tr").count(), 4);
        await tab.click("#source-revise");
        await boxes.first().fill("9");
        await tab.keyboard.press("Escape");
        await tab.click("#discard-confirm");
        await tab.click("#source-revise");
        assert.equal(await boxes.first().inputValue(), "7");
        await boxes.nth(1).fill("04");
        await tab.click("#quick-view");
        assert.equal(await tab.inputValue("#source-period"), "entered");
        const csv = await getDownload(tab, "#source-download", root);
        assert.deepEqual(csv.bytes.toString().trimEnd().split("\n").slice(1), [
          "2025-12-29,25200,25920,720", "2025-12-30,25200,25140,-60", "2025-12-31,25200,,",
          "2026-01-01,,27420,", "2026-01-02,25200,25380,180", "2026-01-03,25200,25500,300",
          "2026-01-04,25200,25440,240",
        ]);
        // A download of B is independent of the visible range. It keeps the
        // correction and the watch-only date, without exporting a single A value.
        await tab.selectOption("#source-period", "-1");
        assert.ok(await tab.isVisible("#source-keep"));
        assert.ok(await tab.isHidden("#source-units"));
        const watch = await getDownload(tab, "#source-keep", root);
        assert.equal(watch.name, "watch-nights.csv");
        assert.equal(watch.bytes.toString(), [
          "day,sleep_minutes", "2025-12-29,432", "2025-12-30,419", "2026-01-01,457",
          "2026-01-02,423", "2026-01-03,425", "2026-01-04,424", "",
        ].join("\n"));
        await tab.click("#export");
        assert.ok(await tab.isVisible("#save-primary"));
        assert.ok(await tab.isVisible("#save-watch"));
        const report = await getDownload(tab, "#save-report", root);
        const payload = JSON.parse(Buffer.from(report.bytes.toString().match(privateTemplate)[1], "base64"));
        assert.deepEqual(payload.nights.map(n => [n.day, n.sleep]), rows.map(day => [day, 25200]));
        await tab.click("#clear");
        assert.ok(await tab.isVisible("#discard-watch"));
        await tab.click("#discard-keep");
        await tab.click("#source-remove");
        await tab.click("#discard-confirm");
        assert.ok(await tab.isHidden("#source-keep"));
        assert.equal(await guard(), false);
        assert.equal(await tab.evaluate(() => document.activeElement.id), "source-enter");
        await tab.click("#source-enter");
        assert.equal(await boxes.first().inputValue(), "");
        await boxes.first().fill("0");
        await boxes.nth(1).fill("24");
        await tab.click("#quick-view");
        assert.ok(await tab.isVisible("#source-units"));
        await tab.click("#clear");
        await tab.click("#discard-confirm");
        await tab.waitForSelector("#quick-start");
        assert.equal(await tab.locator("#source-rows tr").count(), 0);
        await tab.setInputFiles("#picker", {
          name: "sleepmodel.csv", mimeType: "text/csv",
          buffer: Buffer.from("day;type;total_sleep_duration\n" + rows.slice(1).map(d => d + ";long_sleep;25260").join("\n")),
        });
        await tab.waitForSelector("#device-open");
        await tab.setInputFiles("#device-file", watch.path);
        await tab.waitForSelector("#source-result");
        await tab.selectOption("#source-period", "all");
        assert.match(await tab.innerText("#source-counts"), /Shared dates · 5.*A only · 1.*B only · 1/);
        assert.equal(await tab.locator("#source-stats b").first().innerText(), "+3 min");
        assert.ok(await tab.isHidden("#source-keep"));
        assert.ok(await tab.isHidden("#source-units"));
        assert.equal(await guard(), false);
      } finally {
        await tab.close();
      }
    });

    await t.test("editing the primary nights over New Year keeps the full watch comparison", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(5000);
      try {
        await tab.clock.setFixedTime(new Date("2027-01-02T13:00:00Z"));
        await tab.goto(viewer.href + "?lang=en#compare-devices");
        const enter = async (day, hours, minutes) => {
          if (await tab.inputValue("#quick-end") !== day) {
            await tab.fill("#quick-end", day);
            await tab.click("#quick-apply");
          }
          const inputs = tab.locator("#quick-rows input");
          await inputs.first().fill(hours);
          await inputs.nth(1).fill(minutes);
        };
        await tab.click("#quick-start");
        await enter("2026-12-31", "7", "00");
        await tab.click("#quick-view");
        await tab.click("#source-enter");
        await enter("2027-01-01", "6", "20");
        await tab.locator("#quick-rows input").nth(2).fill("7");
        await tab.locator("#quick-rows input").nth(3).fill("10");
        await tab.click("#quick-view");
        assert.equal(await tab.inputValue("#source-period"), "entered");
        const gaps = tab.locator("#source-stats");
        assert.deepEqual(await gaps.locator("b").allTextContents(), ["+10 min"]);
        assert.match(await gaps.innerText(), /Dec 31, 2026.*B − A/);
        assert.doesNotMatch(await gaps.innerText(), /median/i);
        assert.ok(await tab.isHidden("#source-gaps"));
        await tab.click("#quick-edit");
        await enter("2027-01-01", "6", "00");
        await tab.click("#quick-view");
        assert.equal(await tab.inputValue("#year"), "2027");
        assert.equal(await tab.inputValue("#source-period"), "entered");
        assert.deepEqual(await gaps.locator("b").allTextContents(), ["+10 min", "+20 min"]);
        assert.match(await gaps.innerText(), /Jan 1, 2027.*B − A/);
        const csv = await getDownload(tab, "#source-download", root);
        assert.deepEqual(csv.bytes.toString().trimEnd().split("\n").slice(1), [
          "2026-12-31,25200,25800,600", "2027-01-01,21600,22800,1200",
        ]);
        await tab.selectOption("#year", "2026");
        assert.equal(await tab.inputValue("#source-period"), "-1");
        await tab.selectOption("#source-period", "all");
        await tab.click("#quick-edit");
        await enter("2027-01-02", "7", "30");
        await tab.click("#quick-view");
        assert.equal(await tab.inputValue("#year"), "2027");
        assert.equal(await tab.inputValue("#source-period"), "all");
        assert.equal(await tab.locator("#source-rows tr").count(), 3);
        await tab.selectOption("#year", "2026");
        assert.equal(await tab.inputValue("#source-period"), "-1");
        assert.equal(await tab.locator("#source-rows tr").count(), 1);
      } finally {
        await tab.close();
      }
    });

    await t.test("one night by hand offers a watch comparison without another file", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(4200);
      try {
        await tab.setViewportSize({ width: 320, height: 568 });
        await tab.goto(viewer.href + "?lang=en#enter-nights");
        const first = tab.locator("#quick-rows input").first();
        await first.fill("7:05");
        await tab.click("#quick-view");
        const link = tab.locator("#source-jump");
        assert.ok(await link.isVisible());
        assert.match(await link.innerText(), /watch/);
        await link.press("Enter");
        await tab.click("#source-enter");
        assert.equal(await first.inputValue(), "");
        await first.fill("7:20");
        await tab.click("#quick-view");
        assert.equal(await tab.innerText("#source-stats b"), "+15 min");
        const gap = await tab.locator("#source-stats b").boundingBox();
        assert.ok(gap.y >= 0 && gap.y + gap.height <= 568);
        assert.equal(new URL(tab.url()).hash, "#enter-nights");
      } finally {
        await tab.close();
      }
    });

    await t.test("two handwritten sources stay independent without either export", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(5000);
      try {
        await tab.clock.setFixedTime(new Date("2026-12-30T13:00:00Z"));
        await tab.goto(viewer.href + "?lang=fr");
        const link = tab.locator('#start-year a[href="#compare-devices"]');
        assert.ok(await link.isVisible());
        await link.press("Enter");
        await tab.waitForSelector("#start-source");
        assert.equal(await tab.evaluate(() => document.activeElement.id), "quick-start");
        const boxes = tab.locator("#quick-rows input");
        const write = async value => {
          await boxes.first().fill(value);
          await boxes.nth(1).fill("05");
          await tab.click("#quick-view");
        };
        await tab.click("#quick-start");
        await write("7");
        await tab.click("#source-enter");
        assert.equal(await boxes.first().inputValue(), "");
        await write("6");
        assert.match(await tab.innerText("#source-rows"), /−60 min/);
        await tab.click("#quick-edit");
        assert.equal(await tab.innerText("#quick-title"), "Vos nuits");
        assert.equal(await boxes.first().inputValue(), "7");
        await write("8");
        assert.match(await tab.innerText("#source-rows"), /−120 min/);
        await tab.click("#source-revise");
        assert.equal(await boxes.first().inputValue(), "6");
        await tab.keyboard.press("Escape");
        await tab.click("#clear");
        await tab.click("#discard-confirm");
        await tab.click("#quick-start");
        assert.equal(await boxes.first().inputValue(), "");
        assert.equal(await tab.isHidden("#quick-watch-note"), true);
      } finally {
        await tab.close();
      }
    });

    await t.test("direct links explain how to get an export and never choose a file", async () => {
      await page.goto(viewer.href + "#oura-export");
      await page.waitForSelector("#help-dialog");
      await fit(320);
      await page.click("#waiting-health");
      await page.waitForSelector("#apple-open");
      assert.equal(await page.isVisible("#help-dialog"), false);
      await page.click("#apple-dialog .close");
      await page.goto(viewer.href + "#apple-health");
      await page.waitForSelector("#apple-open");
      await page.click("#apple-dialog .close");
      await page.click("#export-help");
      await page.click("#help-dialog .close");
      await page.click("#compare-help");
      await page.click("#apple-dialog .close");
      await page.goto(viewer.href + "#unrelated");
      assert.equal(await page.locator("dialog[open]").count(), 0);
      assert.equal(await page.isVisible("#results"), false);
      assert.deepEqual(fileChoices, []);
    });
    async function chooseFile(button, input, file) {
      const opened = page.waitForEvent("filechooser");
      await page.locator(button).press("Enter");
      const chooser = await opened;
      assert.equal(await chooser.element().getAttribute("id"), input);
      assert.equal(chooser.isMultiple(), Array.isArray(file));
      await chooser.setFiles(file);
    }

    await t.test("the main and help buttons open a single-file picker and accept the same ZIP again", async () => {
      await page.goto(viewer.href);
      const file = zippedNights();
      for (const button of ["#choose", "#help-dialog .pick"]) {
        if (button !== "#choose") await page.click("#instructions");
        await chooseFile(button, "picker", file);
        await page.waitForSelector("#results");
        assert.ok(await page.isHidden("#help-dialog"));
        assert.equal(await label("#center-value"), "7 h 00");
        assert.equal(await page.inputValue("#picker"), "");
        await page.click("#clear");
      }
    });

    await t.test("dropping an export shows the latest year and links to the fullest earlier year", async () => {
      await page.goto(viewer.href);
      const csv = {
        name: "private.csv",
        mimeType: "text/csv",
        buffer: Buffer.from([
          "day,type,total_sleep_duration",
          "2025-01-01,long_sleep,21600",
          "2025-01-02,long_sleep,28800",
          "2025-01-03,long_sleep,25200",
          "2026-12-30,long_sleep,23400",
          "2026-12-31,long_sleep,23400",
          "2027-01-01,long_sleep,27000",
        ].join("\n")),
      };
      const welcome = page.locator("#welcome");
      await welcome.drop({ files: [csv, zippedNights()] });
      assert.match(await label("#notice"), /one ZIP or sleep CSV at a time/);
      assert.ok(await page.isHidden("#drop"));
      assert.ok(await page.isHidden("#results"));
      await welcome.drop({ files: csv });
      await page.waitForSelector("#results");
      assert.ok(await page.isHidden("#drop"));
      assert.equal(await page.inputValue("#year"), "2027");
      assert.equal(await label("#file-count"), "6 nights in this file");
      assert.equal(await label("#other-year"), "View 2025 · 3 nights");
      await page.click("#other-year");
      await page.selectOption("#scope", "0");
      assert.equal(await label("#center-value"), "7 h 00");
      const wheel = page.locator("#wheel");
      const box = await wheel.boundingBox();
      // Hover over January 2, then leave the dial. The preview must not change the selected date.
      await wheel.hover({ position: { x: box.width * 0.61, y: box.height * 0.16 } });
      await page.locator("#center-value").filter({ hasText: "8 h 00" }).waitFor();
      assert.equal(await page.inputValue("#date"), "2025-01-01");
      await page.mouse.move(0, 0);
      await page.locator("#center-value").filter({ hasText: "7 h 00" }).waitFor();
      await page.click("#clear");
    });

    await t.test("starts with the owner's file, no sample data or account form", async () => {
      await page.goto(viewer.href);
      assert.equal(await page.isVisible("#welcome"), true);
      assert.equal(await page.isVisible("#results"), false);
      assert.equal(await page.locator("input[type=password],iframe").count(), 0);
      await page.click("#instructions");
      assert.match(await label("#help-dialog"), /Membership Hub/);
      await page.click("#help-dialog .close");
      await page.click("#language");
      assert.equal(await page.locator("html").getAttribute("lang"), "fr");
      for (const width of [320, 360, 390, 412, 768, 960, 1360]) await fit(width);
      await read({
        name: "private name.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("name,note\nsecret,secret"),
      });
      await page.waitForSelector("#notice");
      assert.match(await label("#notice"), /sleepmodel.csv/);
      assert.doesNotMatch(await label("#notice"), /secret|private name/);
      await page.click("#language");
    });

    await t.test("accessible names start with the visible language and month labels", async () => {
      await read(zippedNights());
      await page.waitForSelector("#results");
      const button = page.locator("#language");
      try {
        for (const language of ["fr", "en"]) {
          assert.equal(await button.getAttribute("lang"), language);
          assert.equal(await button.textContent(), language.toUpperCase());
          assert.ok((await button.getAttribute("aria-label")).startsWith((await button.textContent()) + " "));
          const months = await page
            .locator("#months button")
            .evaluateAll((buttons) => buttons.map((b) => [b.textContent, b.getAttribute("aria-label"), b.title]));
          assert.equal(months.length, 12);
          for (const [short, spoken, full] of months) {
            assert.ok(spoken.startsWith(short + " "), short);
            assert.deepEqual(spoken.split(" · ").slice(1), full.split(" · ").slice(1));
          }
          await button.press("Enter");
        }
      } finally {
        if ((await page.locator("html").getAttribute("lang")) !== "en") await button.press("Enter");
      }
    });
    await t.test("closing dialogs with Escape returns focus to the initiating button", async () => {
      for (const id of ["privacy", "poster", "export"]) {
        const trigger = page.locator("#" + id);
        await trigger.press("Enter");
        await page.locator("dialog[open]").waitFor();
        await page.keyboard.press("Escape");
        await page.locator("dialog[open]").waitFor({ state: "detached" });
        assert.equal(await page.evaluate(() => document.activeElement.id), id);
      }
    });
    await t.test("one night per day, visible gaps, matching dates, metrics and a month zoom", async () => {
      assert.equal(await label("#coverage"), "Mar 1 – Mar 12 · 11 of 12 nights measured");
      assert.equal(await label("#center-value"), "7 h 00");
      assert.equal(await label("#change"), "20 min longer");
      assert.match(await label("#skipped"), /1$/);
      assert.equal(await page.inputValue("#scope"), "2");
      assert.equal(await page.isChecked("#matched"), true);
      assert.deepEqual(await groups(), ["10 nights", "10 nights"]);
      await page.uncheck("#matched");
      assert.deepEqual(await groups(), ["11 nights", "11 nights"]);
      assert.match(await label("#range-note"), /dates may differ/);
      await page.check("#matched");
      assert.deepEqual(await groups(), ["10 nights", "10 nights"]);
      await page.getByRole("button", { name: "HRV", exact: true }).click();
      assert.deepEqual(await groups(), ["9 nights", "9 nights"]);
      assert.equal(await label("#center-value"), "50 ms");
      await page.getByRole("button", { name: "Bedtime", exact: true }).click();
      assert.equal(await label("#change"), "20 min later");
      await page.selectOption("#year", "2023");
      assert.equal(await label("#change"), "20 min earlier");
      await page.selectOption("#year", "2024");
      await page.getByRole("button", { name: "Deep sleep", exact: true }).click();
      await page.fill("#date", "2024-03-03");
      await page.locator("#date").dispatchEvent("change");
      assert.equal(await label("#center-value"), "0 min");
      await page.click("#next");
      assert.equal(await label("#center-caption"), "No reading");
      await page.click("#back");
      assert.equal(await page.inputValue("#date"), "2024-03-03");
      await page.click("#reset-view");
      assert.equal(await label("#center-value"), "1 h 00");
      await page.selectOption("#scope", "-1");
      await page.click("#months button:nth-child(2)");
      assert.equal(await page.inputValue("#scope"), "1");
      assert.equal(await label("#center-caption"), "No reading");
      await page.selectOption("#scope", "2");
      await page.click("#night-table summary");
      const records = page.locator("#night-table tbody tr");
      await records.first().waitFor();
      assert.equal(await records.count(), 11);
      const csv = await getDownload(page, "#night-download", root);
      assert.equal(csv.name, "oura-nights-2024.csv");
      assert.equal(csv.bytes.toString().trim().split("\n").length, 12);
      assert.doesNotMatch(csv.bytes.toString(), /2023-|private-/);
      await page.click("#language");
      try {
        assert.equal(await label("#months button:nth-child(6)"), "Juin");
        assert.equal(await label("#months button:nth-child(7)"), "Juil");
        for (const width of [320, 360, 390, 768, 910, 1360]) await fit(width);
        // A wider system font can make the French link longer than the screen.
        await page.setViewportSize({ width: 320, height: 820 });
        const fits = await page.locator(".return a").evaluate((link) => {
          link.style.fontSize = "1.2rem";
          const box = link.getBoundingClientRect();
          const visible = box.left >= 0 && box.right <= innerWidth && link.scrollWidth <= link.clientWidth;
          link.style.removeProperty("font-size");
          return visible;
        });
        assert.ok(fits, "the French GitHub link wraps within the viewport");
      } finally {
        await page.click("#language");
      }
      await fit(390);
      const box = await page.locator("#wheel").boundingBox();
      await page.locator("#wheel").tap({ position: { x: box.width * 0.54, y: box.height * 0.16 } });
      assert.equal(await page.inputValue("#date"), "2024-03-01");
      await page.click("#night-table summary");
    });

    await t.test("a PNG keeps numbers off by default and enabling them does not persist", async () => {
      await page.click("#poster");
      assert.equal(await page.isChecked("#detailed"), false);
      const file = await getDownload(page, "#save-poster", root);
      assert.equal(file.name, "oura-sleep-poster.png");
      assert.equal(file.bytes.subarray(1, 4).toString(), "PNG");
      assert.deepEqual([file.bytes.readUInt32BE(16), file.bytes.readUInt32BE(20)], [1600, 2000]);
      await page.check("#detailed");
      const full = await getDownload(page, "#save-poster", root);
      assert.equal(full.name, "oura-sleep-details.png");
      assert.equal(full.bytes.equals(file.bytes), false);
      await page.uncheck("#detailed");
      const plain = await getDownload(page, "#save-poster", root);
      assert.equal(plain.name, file.name);
      assert.ok(plain.bytes.equals(file.bytes));
      await page.click("#poster-dialog .close");
      await page.click("#poster");
      assert.equal(await page.isChecked("#detailed"), false);
      await page.click("#poster-dialog .close");
    });

    await t.test("sharing requires a click and passes only the visible PNG to the device", async () => {
      // Never invoke the host's share sheet. Only the two browser APIs are simulated.
      await page.evaluate(() => {
        window.offers = [];
        window.probes = [];
        window.support = false;
        Object.defineProperties(navigator, {
          canShare: {
            configurable: true,
            value({ files }) {
              window.probes.push(files.map((file) => [file.name, file.type, file.size]));
              return window.support;
            },
          },
          share: {
            configurable: true,
            async value(payload) {
              const [file] = payload.files;
              const encoded = await new Promise((resolve) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.readAsDataURL(file);
              });
              window.offers.push({
                keys: Object.keys(payload),
                count: payload.files.length,
                name: file.name,
                type: file.type,
                matches: encoded === document.getElementById("print").toDataURL("image/png"),
              });
              if (window.failure) throw new DOMException("private OS error", window.failure);
            },
          },
        });
      });
      try {
        await page.click("#poster");
        assert.equal(await page.isVisible("#share-poster"), false);
        assert.ok(await page.isVisible("#save-poster"));
        await page.click("#poster-dialog .close");
        await page.evaluate(() => (window.support = true));
        await page.click("#language");
        await page.click("#poster");
        await fit(320);
        assert.equal(await label("#share-poster"), "Partager le PNG");
        assert.equal(await page.isChecked("#detailed"), false);
        assert.equal(await page.evaluate(() => window.offers.length), 0);
        assert.deepEqual(
          await page.evaluate(() => window.probes),
          Array(2).fill([["poster.png", "image/png", 0]]),
        );
        for (const failure of ["AbortError", "NotAllowedError", ""]) {
          await page.evaluate((value) => (window.failure = value), failure);
          if (!failure) await page.check("#detailed");
          await page.click("#share-poster");
          await page.waitForSelector("#share-poster:enabled");
          if (failure === "NotAllowedError") {
            assert.match(await label("#poster-status"), /Enregistrer le PNG/);
            assert.doesNotMatch(await label("#poster-dialog"), /private OS error/);
          } else assert.equal(await label("#poster-status"), "");
        }
        const offer = {
          keys: ["files"],
          count: 1,
          name: "oura-sleep-poster.png",
          type: "image/png",
          matches: true,
        };
        assert.deepEqual(await page.evaluate(() => window.offers), [
          offer,
          offer,
          { ...offer, name: "oura-sleep-details.png" },
        ]);
        assert.match(await label("#poster-warning"), /personnelles/);
      } finally {
        await page.evaluate(() => {
          delete navigator.share;
          delete navigator.canShare;
          document.getElementById("poster-dialog").close();
        });
        if ((await page.locator("html").getAttribute("lang")) === "fr") await page.click("#language");
        await fit(390);
      }
    });

    await t.test("the private file reopens offline and saving the empty tool removes all readings", async () => {
      const metricValue = await label("#center-value");
      const selection = await page.inputValue("#scope");
      await page.click("#export");
      assert.match(await label("#save-dialog"), /not encrypted/);
      const file = await getDownload(page, "#save-report", root);
      assert.equal(file.name, "oura-sleep-year-2023-2024.html");
      const payload = file.bytes.toString().match(privateTemplate)[1];
      const clean = Buffer.from(payload, "base64").toString();
      assert.doesNotMatch(
        clean + file.bytes.toString(),
        /private note|unrelated field|personal-download|skip naps/,
      );
      assert.equal(JSON.parse(clean).nights.length, 22);
      await page.goto(pathToFileURL(file.path).href + "?local-file=private#oura-export");
      await page.waitForSelector("#stored");
      assert.equal(await label("#center-value"), metricValue);
      assert.equal(await page.inputValue("#scope"), selection);
      assert.equal(await page.locator("dialog[open]").count(), 0);
      // The test never changes the computer's clipboard, including when permission is denied.
      await page.evaluate(() => {
        window.copied = [];
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: async (text) => {
              if (window.copied.length) throw new Error("Permission denied");
              window.copied.push(text);
            },
          },
        });
      });
      const url = "https://maximemichaud.github.io/oura-dashboard/";
      assert.deepEqual(await page.evaluate(() => window.copied), []);
      await page.click("#copy-public");
      await page.waitForSelector("#copy-status");
      assert.match(await label("#copy-status"), /empty viewer copied/);
      assert.deepEqual(await page.evaluate(() => window.copied), [url]);
      await page.click("#copy-public");
      assert.equal(await label("#copy-status"), "Link not copied. Select and copy this address · " + url);
      await fit(320);
      await page.click("#privacy");
      const blank = await getDownload(page, "#offline-copy", root);
      assert.doesNotMatch(blank.bytes.toString(), privateTemplate);
      assert.ok(blank.bytes.toString().includes(marker));
      assert.equal(blank.bytes.toString().includes(payload), false);
      await page.click("#clear");
      assert.equal(await page.isVisible("#results"), false);
      assert.equal(await label("#coverage"), "");
      assert.equal(await page.locator("#picker").evaluate((input) => input.files.length), 0);
      assert.doesNotMatch(await page.content(), /2024-03-0[1-9]/);
      await page.goto(pathToFileURL(blank.path).href);
      await page.waitForSelector("#welcome");
      await read({
        name: "one.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("day,sleep_minutes,deep_minutes,hrv_ms\n2024-02-29,426,0,"),
      });
      await page.waitForSelector("#results");
      assert.equal(await label("#center-value"), "7 h 06");
      assert.equal(await label("#coverage"), "Feb 29 · 1 recorded night");
      assert.equal(await page.locator("#metrics button").count(), 2);
      assert.equal(await page.isVisible("#periods"), false);
      assert.equal(await page.isVisible("#stored"), false);
    });

    await t.test(
      "a dashboard report keeps its warnings when saved and clears them on a fresh import",
      async () => {
        const payload = {
          source: "dashboard",
          skipped: 1,
          assumedClocks: true,
          partialImport: true,
          nights: [{ day: "2026-12-26", sleep: 25200, bed: 1439, wake: 420 }],
        };
        const encoded = Buffer.from(JSON.stringify(payload)).toString("base64");
        const name = join(root, "fallback.html");
        await writeFile(name, html.replace(marker, '<template id="oura-year-data">' + encoded + "</template>"));
        await page.goto(pathToFileURL(name).href);
        await page.waitForSelector("#stored");
        assert.ok(await page.isVisible("#assumed-clocks"));
        assert.ok(await page.isVisible("#partial-import"));
        assert.match(await label("#partial-import"), /CSV import/);
        assert.match(await label("#assumed-clocks"), /dashboard time zone/);
        assert.match(await label("#skipped"), /· 1$/);
        await page.click("#language");
        assert.match(await label("#assumed-clocks"), /fuseau choisi/);
        await page.click("#export");
        const copy = await getDownload(page, "#save-report", root);
        await page.goto(pathToFileURL(copy.path).href);
        await page.waitForSelector("#assumed-clocks");
        assert.ok(await page.isVisible("#partial-import"));
        assert.match(await label("#partial-import"), /CSV importés/);
        assert.match(await label("#skipped"), /· 1$/);
        await page.click("#clear");
        await read({
          name: "sleepmodel.csv",
          mimeType: "text/csv",
          buffer: Buffer.from("day,type,total_sleep_duration\n2026-12-27,long_sleep,25200\n"),
        });
        await page.waitForSelector("#results");
        assert.equal(await page.isVisible("#assumed-clocks"), false);
        assert.equal(await page.isVisible("#partial-import"), false);
        assert.equal(await page.isVisible("#skipped"), false);
      },
    );

    await t.test("rotating shifts retain every date without a misleading typical time", async () => {
      await page.goto(viewer.href);
      const rows = ["day,sleep_minutes,deep_minutes,hrv_ms,start_hh_mm,end_hh_mm,viewer_source"];
      for (const y of [2025, 2026]) {
        for (let i = 0; i < 56; i++) {
          const d = new Date(Date.UTC(y, 0, i + 1)).toISOString().slice(0, 10);
          rows.push([d, 420, 60, 45, i % 2 ? "22:00" : "10:00", i % 2 ? "06:00" : "18:00", "oura"].join(","));
        }
      }
      await read({ name: "shifts.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
      await page.getByRole("button", { name: "Bedtime", exact: true }).click();
      assert.equal(await label("#center-value"), "Varies");
      assert.equal(await label("#week-change"), "Times vary");
      await page.locator("#week-profile summary").press("Enter");
      await page.waitForSelector("#week-days li");
      assert.deepEqual(await page.locator("#week-days b").allTextContents(), Array(7).fill("Varies"));
      assert.equal(await page.locator("#week-days i").count(), 56);
      assert.equal(await page.locator("#week-days strong").count(), 0);
      assert.match(await label("#week-days li:nth-child(4)"), /Thursday.*8\s*\/\s*53/s);
      assert.match(await label("#change"), /Times vary/);
      assert.match(await label("#month-label"), /Varies/);
      assert.deepEqual(await groups(), ["56 nights", "56 nights"]);
      await page.click("#language");
      assert.match(await label("#change"), /horaires sont trop dispersés/);
      assert.match(await label("#week-days li:first-child"), /Lundi.*Variable/s);
      assert.match(await label("#week-axis"), /10:00|22:00/);
      assert.equal(await label("#center-value"), "Variable");
      await fit(320);
      await page.click("#back");
      assert.match(await label("#center-value"), /10:00|22:00/);
      await page.click("#language");
      await fit(1360);
    });

    await t.test("the same viewer marks reports generated by test mode", async () => {
      const payload = { source: "demo", nights: [{ day: "2024-01-01", sleep: 24000 }] };
      const encoded = Buffer.from(JSON.stringify(payload)).toString("base64");
      const name = join(root, "local-demo.html");
      await writeFile(name, html.replace(marker, '<template id="oura-year-data">' + encoded + "</template>"));
      await page.goto(pathToFileURL(name).href);
      await page.waitForSelector("#demo");
      await page.click("#night-table summary");
      const exported = await getDownload(page, "#night-download", root);
      assert.equal(exported.name, "oura-demo-nights-2024.csv");
      await page.click("#clear");
      await read({ name: "renamed.csv", mimeType: "text/csv", buffer: exported.bytes });
      await page.waitForSelector("#demo");
      assert.ok(!(await page.isVisible("#source-comparison")));
      await page.click("#export");
      const copy = await getDownload(page, "#save-report", root);
      assert.match(copy.name, /^oura-demo-/);
      const contents = copy.bytes.toString().match(privateTemplate)[1];
      assert.equal(JSON.parse(Buffer.from(contents, "base64").toString()).source, "demo");
    });
    await t.test("saved files retain the comparison, year, reading and language", async () => {
      await page.goto(viewer.href);
      const rows = ["day,type,total_sleep_duration,average_hrv"];
      for (let d = 1; d <= 10; d++) {
        const mmdd = "-01-" + String(d).padStart(2, "0");
        rows.push(["2025" + mmdd, "long_sleep", d <= 5 ? 28800 : 21600, 56].join(","));
        if (d <= 5 || d === 10) rows.push(["2026" + mmdd, "long_sleep", d <= 5 ? 28200 : 21000, 59].join(","));
      }
      await read({ name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
      await page.waitForSelector("#results");
      assert.equal(await label("#change"), "10 min less");
      assert.equal(await page.isChecked("#matched"), true);
      assert.deepEqual(await groups(), ["6 nights", "6 nights"]);
      await page.uncheck("#matched");
      assert.equal(await label("#change"), "50 min longer");
      await page.selectOption("#year", "2025");
      await page.getByRole("button", { name: "HRV", exact: true }).click();
      await page.click("#language");
      await page.click("#next");
      const selected = await page.inputValue("#date");
      const change = await label("#change");
      await page.click("#export");
      const file = await getDownload(page, "#save-report", root);
      await page.goto(pathToFileURL(file.path).href);
      await page.waitForSelector("#stored");
      assert.equal(await page.inputValue("#year"), "2025");
      assert.equal(await page.inputValue("#date"), selected);
      assert.equal(await page.inputValue("#baseline"), "2026");
      assert.equal(await page.isChecked("#matched"), false);
      assert.equal(await label("#change"), change);
      assert.equal(await label('#metrics [aria-pressed="true"]'), "VFC");
      assert.equal(await page.locator("html").getAttribute("lang"), "fr");
    });
    await t.test("Back keeps the controls and numbers of a saved report together", async () => {
      const rows = ["day,type,total_sleep_duration,average_hrv,lowest_heart_rate"];
      for (const year of [2024, 2025, 2026]) {
        for (let d = 1; d <= 20; d++) {
          const day = year + (d <= 10 ? "-01-" : "-03-") + String(d).padStart(2, "0");
          rows.push([day, "long_sleep", 25200 + (year - 2024) * 900, 38 + d, 61 - d].join(","));
        }
      }
      await page.goto(viewer.href);
      await read({ name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
      await page.waitForSelector("#results");
      await page.click("#relations summary");
      await page.click("#export");
      const file = await getDownload(page, "#save-report", root);
      await page.goto(pathToFileURL(file.path).href);
      await page.waitForSelector("#stored");
      const state = () => page.evaluate(() => {
        const el = (id) => document.getElementById(id);
        return {
          choices: ["year", "baseline", "scope", "relation-x", "relation-y", "relation-month"].map(id => el(id).value),
          matched: el("matched").checked,
          figures: ["change-title", "periods", "change", "coverage", "relation-count"].map(id => el(id).textContent),
        };
      });
      const poster = async () => {
        await page.click("#poster");
        assert.equal(await page.isChecked("#detailed"), false);
        await page.evaluate(() => {
          const ctx = document.getElementById("print").getContext("2d");
          window.cardLabels = [];
          window.originalDraw ??= ctx.fillText.bind(ctx);
          ctx.fillText = (label, ...args) => {
            window.cardLabels.push(label);
            window.originalDraw(label, ...args);
          };
        });
        await page.check("#detailed");
        const labels = await page.evaluate(() => window.cardLabels);
        await page.keyboard.press("Escape");
        await page.waitForSelector("#poster-dialog", { state: "hidden" });
        return labels;
      };
      const saved = await state();
      const savedCard = await poster();
      assert.deepEqual(saved.choices.slice(0, 3), ["2026", "2025", "-1"]);
      await page.selectOption("#year", "2025");
      await page.selectOption("#baseline", "2024");
      await page.uncheck("#matched");
      await page.selectOption("#scope", "2");
      await page.selectOption("#relation-x", "low");
      await page.selectOption("#relation-y", "hrv");
      await page.selectOption("#relation-month", "2");
      const edited = await state();
      const editedCard = await poster();
      assert.notDeepEqual(editedCard, savedCard);
      assert.notDeepEqual(saved.figures, edited.figures);
      await page.goto(viewer.href);
      await page.goBack();
      await page.waitForSelector("#stored");
      const back = await state();
      // A cached page can retain all edits. A fresh load must use the file throughout.
      const original = back.choices[0] === saved.choices[0];
      assert.deepEqual(back, original ? saved : edited);
      assert.deepEqual(await poster(), original ? savedCard : editedCard);
    });
    await t.test("an unavailable reading keeps the chosen comparison year in a saved report", async () => {
      const metric = (name) => page.getByRole("button", { name, exact: true }).click();
      for (const choose of [true, false]) {
        await page.goto(viewer.href + "#compare-years");
        const rows = ["day,type,total_sleep_duration,average_hrv"];
        for (let d = 10; d <= 19; d++) {
          rows.push("2024-01-" + d + ",long_sleep,29400," + (choose ? "" : 44));
          rows.push("2025-01-" + d + ",long_sleep,25200," + (choose ? 47 : ""));
          rows.push("2026-01-" + d + ",long_sleep,27000,49");
        }
        await read({ name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
        await page.waitForSelector("#results");
        if (choose) await page.selectOption("#baseline", "2024");
        const change = choose ? "40 min less" : "30 min longer";
        assert.equal(await label("#change"), change);
        await metric("HRV");
        const fallback = choose ? "2025" : "2024";
        assert.equal(await page.inputValue("#baseline"), fallback);
        await page.click("#export");
        const file = await getDownload(page, "#save-report", root);
        await page.goto(pathToFileURL(file.path).href);
        await page.waitForSelector("#stored");
        assert.equal(await page.inputValue("#baseline"), fallback);
        await metric("Time asleep");
        assert.equal(await page.inputValue("#baseline"), choose ? "2024" : "2025");
        assert.equal(await label("#change"), change);
      }
    });
    await t.test("a saved single-year reading remembers a request for matching years", async () => {
      await page.goto(viewer.href + "?lang=en#compare-years");
      const rows = ["day,type,total_sleep_duration,average_hrv"];
      for (let d = 10; d <= 19; d++) {
        rows.push("2025-01-" + d + ",long_sleep,25200,");
        rows.push("2026-01-" + (d + 6) + ",long_sleep,27000,48");
      }
      await read({ name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
      await page.waitForSelector("#results");
      assert.equal(await page.inputValue("#baseline"), "2025");
      const change = await label("#change");
      await page.getByRole("button", { name: "HRV", exact: true }).click();
      assert.ok(await page.isVisible("#years-unavailable"));
      await page.click("#export");
      const file = await getDownload(page, "#save-report", root);
      await page.goto(pathToFileURL(file.path).href);
      await page.waitForSelector("#stored");
      assert.ok(await page.isVisible("#years-unavailable"));
      await page.getByRole("button", { name: "Time asleep", exact: true }).click();
      assert.equal(await page.inputValue("#baseline"), "2025");
      assert.ok(await page.isChecked("#matched"));
      assert.equal(await label("#change"), change);
    });
    await t.test("only a deliberate comparison carries over to other readings", async () => {
      await page.goto(viewer.href);
      const rows = ["day,type,total_sleep_duration,average_hrv"];
      for (let d = 1; d <= 12; d++) {
        const mmdd = "-01-" + String(d).padStart(2, "0");
        rows.push(["2025" + mmdd, "long_sleep", 24000, d <= 6 ? 52 : ""].join(","));
        rows.push(["2026" + mmdd, "long_sleep", 26000, d > 6 ? 49 : ""].join(","));
      }
      await read({ name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
      await page.waitForSelector("#results");
      const metric = (name) => page.getByRole("button", { name, exact: true }).click();
      assert.equal(await page.inputValue("#baseline"), "2025");
      await metric("HRV");
      assert.equal(await page.inputValue("#baseline"), "history");
      assert.deepEqual(await groups(), ["6 nights", "6 nights"]);
      await metric("Time asleep");
      assert.equal(await page.inputValue("#baseline"), "2025");
      await page.selectOption("#baseline", "history");
      await metric("HRV");
      await metric("Time asleep");
      assert.equal(await page.inputValue("#baseline"), "history");
      await page.click("#export");
      const file = await getDownload(page, "#save-report", root);
      await page.goto(pathToFileURL(file.path).href);
      await page.waitForSelector("#stored");
      assert.equal(await page.inputValue("#baseline"), "history");
    });
    await t.test("a single January night keeps December within reach on a phone", async () => {
      const rows = ["day,type,total_sleep_duration,bedtime_start,bedtime_end"];
      for (let i = 0; i < 20; i++) {
        const at = (d) => new Date(Date.UTC(2026, 11, 13 + d)).toISOString().slice(0, 10);
        rows.push([at(i), "long_sleep", i < 10 ? 25200 : 27000, at(i - 1) + "T23:10:00-05:00", at(i) + "T07:10:00-05:00"].join(","));
      }
      const file = { name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) };
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 640 });
        await page.goto(viewer.href);
        await read(file);
        await page.waitForSelector("#results");
        assert.equal(await page.inputValue("#year"), "2027");
        assert.equal(await label("#coverage"), "Jan 1 · 1 recorded night");
        assert.equal(await label("#file-count"), "20 nights in this file");
        const jump = page.locator("#other-year");
        assert.equal(await jump.textContent(), "View 2026 · 19 nights");
        const box = await jump.boundingBox();
        assert.ok(box && box.y >= 0 && box.y + box.height < 640);
        assert.equal(await label("#change"), "30 min longer");
        assert.deepEqual(await groups(), ["10 nights", "10 nights"]);
        assert.doesNotMatch(await label("#range-note"), /Choose a year/);
        assert.match(await label("#selected"), /Jan 1, 2027.*7 h 30/);
        assert.ok(await page.isVisible("#selected"));
        await page.selectOption("#baseline", "2026");
        assert.match(await label("#change"), /No matching dates/);
        assert.match(await label("#range-note"), /History/);
        assert.ok(await page.isHidden("#periods"));
        await jump.tap();
        assert.equal(await page.inputValue("#year"), "2026");
        assert.equal(await jump.textContent(), "View 2027 · 1 night");
        assert.match(await label("#selected"), /Dec 13, 2026.*7 h 00/);
        await page.click("#next");
        assert.match(await label("#selected"), /Dec 14, 2026.*7 h 00/);
        await page.click("#night-table summary");
        await page.locator("#night-table tbody tr").first().waitFor();
        const csv = await getDownload(page, "#night-download", root);
        assert.equal(csv.name, "oura-nights-2026.csv");
        assert.equal(csv.bytes.toString().trim().split("\n").length, 20);
        assert.doesNotMatch(csv.bytes.toString(), /2027-/);
        await page.click("#export");
        assert.match(await label("#file-info"), /20 nights/);
        const saved = await getDownload(page, "#save-report", root);
        const reopened = await context.newPage();
        try {
          await reopened.goto(pathToFileURL(saved.path).href);
          await reopened.waitForSelector("#stored");
          assert.equal(await reopened.inputValue("#year"), "2026");
          assert.equal(await reopened.inputValue("#date"), "2026-12-14");
          await reopened.click("#other-year");
          assert.equal(await reopened.inputValue("#year"), "2027");
          assert.equal(await reopened.innerText("#file-count"), "20 nights in this file");
        } finally {
          await reopened.close();
        }
        await page.click("#language");
        assert.equal(await label("#file-count"), "20 nuits dans le fichier");
        assert.equal(await jump.textContent(), "Voir 2027 · 1 nuit");
        await jump.press("Enter");
        assert.equal(await page.inputValue("#year"), "2027");
        await fit(width);
        await page.click("#clear");
        assert.equal(await label("#file-count"), "");
        assert.equal(await jump.textContent(), "");
        await read({ ...file, buffer: Buffer.from(rows[0] + "\n" + rows.at(-1)) });
        await page.waitForSelector("#results");
        assert.ok(await page.isHidden("#year-context"));
      }
      await fit(1280);
    });

    await t.test("an Android backup points to the Oura ZIP in every Oura file picker", async () => {
      const script = [
        "import sys, zipfile",
        "with zipfile.ZipFile(sys.stdout.buffer,'w',compression=zipfile.ZIP_DEFLATED) as z:",
        "    z.writestr('health_connect_export.db','private backup')",
      ].join("\n");
      const input = {
        name: "private.zip", mimeType: "application/zip", buffer: execFileSync("python3", ["-c", script]),
      };
      const tab = await context.newPage();
      tab.setDefaultTimeout(5000);
      try {
        await tab.setViewportSize({ width: 320, height: 460 });
        for (const lang of ["en", "fr"]) {
          const home = viewer.href + "?lang=" + lang;
          const check = async (selector) => {
            const alert = tab.locator(selector);
            await alert.waitFor();
            assert.match(await alert.innerText(), lang === "fr" ? /Health Connect.*portail Oura/ : /Health Connect.*Oura Membership Hub/);
            assert.doesNotMatch(await alert.innerText(), /private/);
          };
          await tab.goto(home);
          await tab.setInputFiles("#picker", input);
          await check("#notice");
          assert.equal(await tab.isVisible("#check-missing"), false);
          await tab.click("#android-help");
          await tab.waitForSelector("#help-dialog[open]");
          await tab.click("#quick-wait");
          await tab.waitForSelector("#quick-dialog[open]");
          await tab.keyboard.press("Escape");
          await tab.waitForSelector("#quick-dialog", { state: "hidden" });
          await tab.setInputFiles("#picker", zipSleepCSV([
            "day;type;total_sleep_duration", "2026-12-30;long_sleep;26520",
          ]));
          await tab.waitForSelector("#results");
          assert.equal(await tab.isVisible("#android-help"), false);
          await tab.click("#clear");
          for (const [hash, id] of [["check-export", "coverage"], ["daily-csv", "days"], ["step-totals", "steps"], ["workouts", "workouts"], ["naps", "naps"], ["heart-rate-csv", "pulse"]]) {
            await tab.goto(home + "#" + hash);
            await tab.waitForSelector("#" + id + "-dialog[open]");
            await tab.setInputFiles("#" + id + (id === "coverage" ? "-file" : "-picker"), input);
            await check("#" + id + "-error");
            await tab.keyboard.press("Escape");
            await tab.waitForSelector("#" + id + "-dialog", { state: "hidden" });
          }
        }
      } finally {
        await tab.close();
      }
    });

    await t.test("a Health export shows each selected source’s usable nights before opening the report", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(5000);
      const nights = [
        ["Oura Personal", "2026-12-29", "2026-12-30"],
        ["Oura Personal", "2026-12-31", "2027-01-01"],
        ["Oura Personal", "2026-12-31", "2027-01-01"],
        ["Private Watch", "2026-12-31", "2027-01-01"],
        ["Private Watch", "2027-01-01", "2027-01-02"],
        ["Earlier Watch", "2024-02-28", "2024-02-29"],
      ].map(([device, start, end]) =>
        '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="' + device + '" ' +
        'value="HKCategoryValueSleepAnalysisAsleepCore" startDate="' + start + ' 22:00:00 +1300" ' +
        'endDate="' + end + ' 05:30:00 +1300"/>');
      const input = { name: "private.xml", mimeType: "application/xml",
        buffer: Buffer.from("<HealthData>" + nights.join("") + "</HealthData>") };
      const summary = tab.locator("#apple-dates");
      try {
        await tab.setViewportSize({ width: 320, height: 590 });
        for (const lang of ["en", "fr"]) {
          await tab.goto(viewer.href + "?lang=" + lang + "#apple-health");
          await tab.setInputFiles("#apple-file", input);
          await tab.waitForSelector("#apple-source");
          assert.match(await summary.innerText(), lang === "en"
            ? /A · 2 nights · Dec 30, 2026.*Jan 1, 2027/ : /A · 2 nuits · 30 déc.*2026.*1 janv.*2027/);
          await tab.selectOption("#apple-second", "1");
          assert.match(await summary.innerText(), lang === "en" ? /B · 1 night · Feb 29, 2024/ : /B · 1 nuit · 29 févr/);
          assert.match(await summary.innerText(), lang === "en" ? /No shared wake dates/ : /Aucune date de réveil commune/);
          await tab.selectOption("#apple-second", "2");
          assert.match(await summary.innerText(), lang === "en" ? /Shared wake dates · 1/ : /Dates de réveil communes · 1/);
          assert.doesNotMatch(await summary.innerText(), /Watch|Personal|private|2024/);
          assert.ok(await summary.evaluate(el => el.scrollWidth <= el.clientWidth));
          await tab.selectOption("#apple-source", "2");
          assert.equal(await tab.inputValue("#apple-second"), "");
          assert.doesNotMatch(await summary.innerText(), /2026|B ·/);
          await tab.selectOption("#apple-source", "0");
          await tab.click("#apple-show");
          await tab.waitForSelector("#results");
          assert.equal(await summary.textContent(), "");
          await tab.click("#source-comparison summary");
          await tab.click("#source-add");
          await tab.setInputFiles("#apple-file", input);
          await tab.waitForSelector("#apple-source");
          assert.equal(await summary.textContent(), "");
          await tab.selectOption("#apple-source", "2");
          assert.match(await summary.innerText(), /B · 2 (nights|nuits)/);
          assert.match(await summary.innerText(), lang === "en" ? /Shared wake dates · 1/ : /Dates de réveil communes · 1/);
          await tab.keyboard.press("Escape");
          await tab.waitForFunction(() => !document.getElementById("apple-dates").textContent);
          await tab.click("#clear");
        }
      } finally {
        await tab.close();
      }
    });

    await t.test("Apple Health groups the year by wake date and keeps the prior year reachable", async () => {
      const nights = [
        ["2026-12-29", "2026-12-30"],
        ["2026-12-30", "2026-12-31"],
        ["2026-12-31", "2027-01-01"],
      ].map(([bed, wake]) => [
        '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Private watch"',
        'value="HKCategoryValueSleepAnalysisAsleepCore"',
        'startDate="' + bed + ' 23:00:00 -0500"',
        'endDate="' + wake + ' 07:00:00 -0500"/>',
      ].join(" "));
      await page.goto(viewer.href);
      await read({
        name: "export.xml",
        mimeType: "application/xml",
        buffer: Buffer.from("<HealthData>" + nights.join("") + "</HealthData>"),
      });
      await page.click("#apple-confirm");
      await page.waitForSelector("#apple-source");
      await page.click("#apple-show");
      await page.waitForSelector("#year-context");
      assert.equal(await page.inputValue("#year"), "2027");
      assert.equal(await label("#file-count"), "3 nights in this file");
      assert.equal(await label("#other-year"), "View 2026 · 2 nights");
      await page.click("#other-year");
      assert.equal(await page.inputValue("#year"), "2026");
      assert.equal(await label("#other-year"), "View 2027 · 1 night");
      assert.doesNotMatch(await page.content(), /Private watch/);
    });

    await t.test("the French guide opens the French viewer and Oura instructions on an English device", async () => {
      await page.goto(viewer.href + "?lang=fr#oura-export");
      await page.waitForSelector("#help-dialog");
      assert.equal(await page.getAttribute("html", "lang"), "fr");
      const help = page.getByRole("link", { name: "Guide officiel Oura" });
      assert.match(await help.getAttribute("href"), /^https:\/\/support\.ouraring\.com\/hc\/fr\//);
      await page.keyboard.press("Escape");
      await read({ name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from("day;type;total_sleep_duration\n") });
      await page.waitForSelector("#notice");
      assert.match(await label("#notice"), /synchronisation d’une nuit complète/);
      await page.click("#language");
      assert.equal(await page.getAttribute("html", "lang"), "en");
      assert.match(await page.getAttribute("#oura-guide", "href"), /\/hc\/en-us\//);
    });

    await t.test("New Year falls inside the comparison and UTC offsets are explained", async () => {
      await page.goto(viewer.href);
      const csv = ["day,type,total_sleep_duration,bedtime_start,bedtime_end"];
      for (let i = 0; i < 20; i++) {
        const day = new Date(Date.UTC(2025, 11, 22 + i)).toISOString().slice(0, 10);
        csv.push([day, "long_sleep", i < 10 ? 25200 : 27000, day + "T00:01:00Z", day + "T08:01:00Z"].join(","));
      }
      await read({ name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(csv.join("\n")) });
      await page.waitForSelector("#results");
      assert.equal(await page.inputValue("#baseline"), "history");
      assert.equal(await label("#change"), "30 min longer");
      assert.match(await label("#periods"), /2025.*2026/);
      assert.deepEqual(await groups(), ["10 nights", "10 nights"]);
      assert.ok(await page.isVisible("#hidden-clocks"));
      await page.selectOption("#year", "2025");
      assert.equal(await page.inputValue("#date"), "2025-12-22");
      await page.click("#next");
      assert.equal(await page.inputValue("#date"), "2025-12-23");
      await fit(320);
      await page.selectOption("#baseline", "2026");
      assert.deepEqual(await groups(), ["0 nights", "0 nights"]);
      await page.click("#clear");
      await read(zippedNights());
      await page.waitForSelector("#results");
      assert.ok(!(await page.isVisible("#hidden-clocks")));
    });
    await t.test("Health ZIPs require consent, keep sources separate and retain no source name", async () => {
      await page.goto(viewer.href);
      await page.setViewportSize({ width: 320, height: 740 });
      await read(appleRecords(true));
      await page.waitForSelector("#apple-confirm");
      assert.ok(!(await page.isVisible("#apple-source")));
      assert.ok(!(await page.isVisible("#results")));
      await page.click("#apple-dialog .close");
      await read(appleRecords(true));
      await page.click("#apple-confirm");
      await page.waitForSelector("#apple-source");
      assert.deepEqual(await page.locator("#apple-source option").allTextContents(), [
        "Oura Personal",
        "Private & Watch",
      ]);
      assert.ok(await page.locator("#apple-dialog").evaluate((d) => d.scrollWidth <= d.clientWidth));
      await page.click("#apple-show");
      await page.waitForSelector("#results");
      assert.equal(await label("#center-value"), "7 h 00");
      assert.ok(await page.isVisible("#apple-report"));
      assert.match(await label("#apple-report"), /lack a time zone/);
      assert.equal(await page.locator("#metrics button").count(), 6);
      assert.deepEqual(await page.locator("#night-stages dt").allTextContents(), ["Core", "Deep", "REM"]);
      assert.deepEqual(await page.locator("#night-stages dd").allTextContents(), ["6:00:00", "1:00:00", "0:00:00"]);
      assert.equal(await page.locator("#apple-source option").count(), 0);
      assert.doesNotMatch(await page.content(), /private-account|Oura Personal|Private &amp; Watch/);
      await page.click("#method summary");
      assert.ok(await page.isVisible("#apple-method"));
      assert.ok(!(await page.isVisible("#oura-method")));
      assert.match(await label("#apple-counts"), /Other sleep periods excluded: 1/);
      await page.click("#language");
      await fit(320);
      await page.click("#export");
      const saved = await getDownload(page, "#save-report", root);
      const html = saved.bytes.toString();
      const decoded = Buffer.from(html.match(privateTemplate)[1], "base64").toString();
      assert.doesNotMatch(
        decoded + html,
        /private-account|private-device|private-health|Oura Personal|Private &|private-cda/,
      );
      const payload = JSON.parse(decoded);
      assert.equal(payload.source, "apple-health");
      assert.deepEqual(payload.nights, [
        { day: "2026-03-08", sleep: 25200, deep: 3600, core: 21600, rem: 0, hrv: null, low: null, bed: 1385, wake: 425 },
      ]);
      await page.goto(pathToFileURL(saved.path).href);
      await page.waitForSelector("#apple-report");
      assert.equal(await label("#center-value"), "7 h 00");
      assert.match(await label("#apple-report"), /Apple Santé/);
      await page.click("#clear");
      assert.equal(await page.locator("#apple-file").evaluate((e) => e.files.length), 0);
      assert.equal(await label("#apple-report"), "");
      await read(zippedNights());
      await page.waitForSelector("#results");
      assert.ok(!(await page.isVisible("#apple-report")));
      assert.match(await label("#metrics"), /Coucher/);
    });
    await t.test("a joined period over a day is explained without exposing its dates in a saved report", async () => {
      const record = (start, end) =>
        '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Oura" ' +
        `startDate="${start}:00 -0500" endDate="${end}:00 -0500" value="HKCategoryValueSleepAnalysisAsleepCore"/>`;
      const joined = record("2026-12-30 23:00", "2026-12-31 02:00") +
        record("2026-12-31 02:00", "2026-12-31 23:30") + record("2026-12-31 23:00", "2027-01-01 07:00");
      for (const extra of ["", record("2027-01-02 23:00", "2027-01-03 07:00")]) {
        await page.goto(viewer.href);
        await page.click("#apple-start");
        await chooseFile("#apple-open", "apple-file", {
          name: "export.xml", mimeType: "application/xml", buffer: Buffer.from("<HealthData>" + joined + extra + "</HealthData>"),
        });
        await page.click("#apple-show");
        if (!extra) {
          await page.waitForSelector("#apple-error");
          assert.match(await label("#apple-error"), /longer than 24 hours/);
          assert.ok(await page.isHidden("#results"));
          continue;
        }
        await page.waitForSelector("#apple-report");
        assert.match(await label("#apple-report"), /longer than 24 hours/);
        assert.equal(await label("#skipped"), "Records or periods skipped · 1");
        await page.click("#language");
        await page.click("#export");
        const saved = await getDownload(page, "#save-report", root);
        const raw = Buffer.from(saved.bytes.toString().match(privateTemplate)[1], "base64").toString();
        assert.doesNotMatch(raw, /2026-12|2027-01-01/);
        assert.deepEqual(JSON.parse(raw).nights.map((n) => n.day), ["2027-01-03"]);
        await page.goto(pathToFileURL(saved.path).href);
        await page.waitForSelector("#apple-report");
        assert.match(await label("#apple-report"), /plus de 24 heures/);
        assert.equal(await label("#skipped"), "Relevés ou périodes écartés · 1");
      }
    });
    await t.test("a revised Health night retains local times and the estimate warning after saving", async () => {
      await page.goto(viewer.href);
      await page.click("#apple-start");
      await page.waitForSelector("#apple-open");
      await chooseFile("#apple-open", "apple-file", {
        name: "private-revision.xml",
        mimeType: "application/xml",
        buffer: Buffer.from(revisedNightXml(true).replace("</HealthData>",
          '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Oura" ' +
          'startDate="2024-07-10 02:30:00 -0500" endDate="2024-07-10 02:30:00 -0500" ' +
          'value="HKCategoryValueSleepAnalysisAsleepREM">' +
          '<MetadataEntry key="HKSyncVersion" value="2"/></Record></HealthData>')),
      });
      await page.waitForSelector("#apple-source");
      await page.click("#apple-show");
      await page.waitForSelector("#results");
      assert.equal(await label("#center-value"), "7 h 30");
      assert.match(await label("#apple-report"), /Likely rewrites.*1/);
      assert.equal(await label("#skipped"), "Rows that could not be used · 1");
      await page.click("#night-table summary");
      await page.waitForSelector("#night-table tbody small");
      assert.equal(await label("#night-table tbody th"), "2024-07-10Revised");
      assert.doesNotMatch(await label("#apple-report"), /lack a time zone/);
      await page.click("#language");
      await page.click("#export");
      const saved = await getDownload(page, "#save-report", root);
      const raw = Buffer.from(saved.bytes.toString().match(privateTemplate)[1], "base64").toString();
      assert.doesNotMatch(raw, /Oura|private-revision|Toronto|created|version/);
      assert.deepEqual(JSON.parse(raw).nights, [
        { day: "2024-07-10", sleep: 27000, deep: 4500, core: 7200, rem: 15300, hrv: null, low: null, bed: 1410, wake: 420 },
      ]);
      await page.goto(pathToFileURL(saved.path).href);
      await page.waitForSelector("#apple-report");
      assert.match(await label("#apple-report"), /Réécritures probables.*1/);
      assert.doesNotMatch(await label("#apple-report"), /sans fuseau/);
      assert.equal(await label("#skipped"), "Lignes inutilisables · 1");

      const preview = await browser.newPage({ javaScriptEnabled: false, offline: true, viewport: { width: 320, height: 568 } });
      try {
        for (const url of [viewer.href, pathToFileURL(saved.path).href]) {
          await preview.goto(url);
          assert.equal(await preview.isVisible("#choose"), false);
          const help = preview.locator("#browser-help");
          const savedCopy = url !== viewer.href;
          const content = await help.innerText();
          const links = await help.locator("a:visible").evaluateAll(all => all.map(a => a.href));
          const root = "https://maximemichaud.github.io/oura-dashboard/";
          assert.match(content, /JavaScript.*JavaScript/s);
          assert.doesNotMatch(content, /2024|7 h 30|7:30|27000/);
          if (savedCopy) {
            assert.match(content, /Downloads.*Chrome/s);
            assert.match(content, /Téléchargements.*Chrome/s);
            assert.deepEqual(links, [root + "#reopen", root + "?lang=fr#reopen"]);
          } else {
            assert.match(content, /HRV.*ZIP.*VFC.*ZIP/s);
            assert.doesNotMatch(content, /Downloads|Téléchargements/);
            assert.deepEqual(links, [
              root + "oura-without-subscription/#get-zip",
              root + "fr/oura-sans-abonnement/#get-zip",
            ]);
          }
          const box = await help.boundingBox();
          assert.ok(box.x >= 0 && box.x + box.width <= 320 && box.y + box.height <= 568);
        }
      } finally {
        await preview.close();
      }
      await fit(320);
    });
    await t.test("only the table is paged across years, even if only B has other years", async () => {
      await page.goto(viewer.href);
      await fit(320);
      const csv = (name, rows) => ({ name, mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
      const dates = Array.from({ length: 750 }, (_, i) =>
        new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10),
      );
      await read(csv("sleepmodel.csv", [
        "day,type,total_sleep_duration",
        ...dates.slice(726, 730).map((d) => d + ",long_sleep,25200"),
      ]));
      await page.click("#source-title");
      await chooseFile("#device-open", "device-file", csv("watch.csv", [
        "day,sleep_minutes",
        ...dates.map((d) => d + ",430"),
      ]));
      assert.equal(await page.inputValue("#year"), "2026");
      await page.waitForSelector("#source-all");
      assert.match(await label("#source-outside"), /385 nights.*2026.*2027/);
      await page.click("#source-all");
      assert.equal(await page.evaluate(() => document.activeElement.id), "source-period");
      assert.equal(await label("#source-range"), "1–366 of 750");
      assert.equal(await page.locator("#source-rows tr").count(), 366);
      assert.ok(await page.isDisabled("#source-prev"));
      await page.focus("#source-next");
      await page.keyboard.press("Enter");
      assert.equal(await label("#source-range"), "367–732 of 750");
      await page.keyboard.press("Enter");
      assert.equal(await label("#source-range"), "733–750 of 750");
      assert.equal(await page.locator("#source-rows tr").count(), 18);
      assert.ok(await page.isDisabled("#source-next"));
      assert.equal(await page.evaluate(() => document.activeElement.id), "source-prev");
      await fit(320);
      await page.keyboard.press("Enter");
      assert.equal(await label("#source-range"), "367–732 of 750");
      assert.equal((await getDownload(page, "#source-download", root)).bytes.toString().trim().split("\n").length, 751);
      await page.click("#export");
      const save = await getDownload(page, "#save-report", root);
      assert.doesNotMatch(save.bytes.toString(), /2027-01-20|2025-01-01|watch\.csv/);
      await page.goto(pathToFileURL(save.path).href);
      assert.equal(await page.inputValue("#year"), "2026");
      assert.ok(!(await page.isVisible("#source-jump")));
      assert.equal(await label("#source-range"), "");
      assert.equal(await label("#source-rows"), "");
      await page.click("#clear");
      await fit(1024);
    });

    await t.test("refreshing the blank viewer leaves no hidden date", async () => {
      await page.goto(viewer.href);
      await read({
        name: "sleepmodel.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("day,type,total_sleep_duration\n2026-12-30,long_sleep,25200"),
      });
      await page.waitForSelector("#date");
      await page.fill("#date", "2026-12-30");
      assert.equal(await page.inputValue("#date"), "2026-12-30");
      await page.reload();
      assert.equal(await page.isVisible("#results"), false);
      assert.equal(await page.inputValue("#date"), "");
    });

    await t.test("watch chart dates sit on the matching day, even with just two nights across New Year", async () => {
      const csv = (name, text) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
      for (const n of [2, 8]) {
        const days = Array.from({ length: n }, (_, i) =>
          new Date(Date.UTC(2026, 11, 32 - n / 2 + i)).toISOString().slice(0, 10));
        await page.goto(viewer.href + "?lang=en");
        await fit(1440);
        await read(csv("sleepmodel.csv", "day,type,total_sleep_duration\n" +
          days.map((day) => day + ",long_sleep,25200").join("\n")));
        await page.click("#source-title");
        const canvas = page.locator("#source-plot canvas");
        await canvas.evaluate((el) => {
          const ctx = el.getContext("2d");
          const { scale, fillText, arc } = ctx;
          ctx.scale = function (...args) {
            el.axis = { labels: [], points: [] };
            return scale.apply(this, args);
          };
          ctx.fillText = function (text, x, y) {
            if (/^\d{4}-|^(Dec|Jan) /.test(text))
              el.axis.labels.push([text, x]);
            return fillText.call(this, text, x, y);
          };
          ctx.arc = function (x, ...args) {
            el.axis.points.push(x);
            return arc.call(this, x, ...args);
          };
        });
        await chooseFile("#device-open", "device-file", csv("watch.csv", "day,sleep_minutes\n" +
          days.map((day, i) => day + "," + (430 + i)).join("\n")));
        await page.waitForSelector("#source-all");
        const check = async (expected) => {
          const { labels, points } = await canvas.evaluate((el) => el.axis);
          assert.ok(labels.length >= Math.min(3, expected.length));
          assert.equal(labels[0][0], expected[0]);
          assert.equal(labels.at(-1)[0], expected.at(-1));
          for (const [date, x] of labels) {
            const point = points[expected.indexOf(date)];
            assert.ok(Math.abs(x - point) < 0.01, date + " label at " + x + ", point at " + point);
          }
        };
        const year = await page.inputValue("#year");
        await check(days.filter((day) => day.startsWith(year)).map((day) =>
          new Date(day).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })));
        await page.click("#source-all");
        await check(days);
      }
      await page.click("#clear");
      await fit(1024);
    });

    await t.test("all years includes a watch-only year and a median across January 1", async () => {
      await page.goto(viewer.href + "?lang=fr");
      await fit(320);
      const csv = (name, contents) => ({ name, mimeType: "text/csv", buffer: Buffer.from(contents) });
      const date = (n) => new Date(Date.UTC(2026, 11, 28 + n)).toISOString().slice(0, 10);
      const days = Array.from({ length: 8 }, (_, i) => date(i));
      await read(csv("sleepmodel.csv", "day,type,total_sleep_duration\n" +
        days.map((d) => d + ",long_sleep,25200").join("\n")));
      await page.click("#source-title");
      const watch = (contents) => chooseFile("#device-open", "device-file", csv("watch.csv", contents));
      await watch("day,sleep_minutes;\n2026-12-28,;405");
      await page.waitForSelector("#device-error");
      assert.match(await label("#device-error"), /même cellule.*virgule/i);
      await watch("day;sleep_minutes\n2028-02-29;430\n" + days.map((d, i) => d + ";" + (410 + i)).join("\n"));
      await page.waitForSelector("#source-all");
      assert.match(await label("#source-outside"), /5 nuits.*2027.*2028/);
      assert.match(await label("#source-counts"), /Dates communes · 4.*cinq/);
      assert.ok(await page.isHidden("#source-card"));
      // Date labels must fit even when the two years take up most of a narrow chart.
      await page.locator("#source-plot canvas").evaluate((canvas) => {
        canvas.style.width = "200px";
        const ctx = canvas.getContext("2d");
        const draw = ctx.fillText.bind(ctx);
        ctx.fillText = (label, x, y) => {
          if (/^\d{4}-/.test(label)) {
            const width = ctx.measureText(label).width;
            const left = x - ({ left: 0, center: width / 2, right: width }[ctx.textAlign] || 0);
            if (label === "2026-12-28") window.bounds = [];
            window.bounds?.push([label, left, left + width]);
          }
          draw(label, x, y);
        };
      });
      await page.click("#source-all");
      const bounds = await page.evaluate(() => window.bounds);
      assert.deepEqual(bounds.map(([date]) => date), ["2026-12-28", "2027-01-04"]);
      assert.ok(bounds[0][1] >= 0 && bounds[0][2] + 5 <= bounds[1][1] && bounds[1][2] <= 200, JSON.stringify(bounds));
      await page.locator("#source-plot canvas").evaluate((canvas) => canvas.style.removeProperty("width"));
      assert.equal(await page.inputValue("#year"), "2027");
      assert.equal(await page.inputValue("#source-period"), "all");
      assert.match(await label("#source-counts"), /Dates communes · 8.*B seulement · 1/);
      assert.match(await label("#source-stats"), /−6 min 30 s/);
      assert.match(await label("#source-within"), /15 min ou moins sur 8 des 8/);
      await page.click("#source-card");
      assert.ok(await page.isHidden("#detailed"));
      assert.equal(await page.isChecked("#gap-code"), false);
      assert.ok(await page.isHidden("#poster-caution"));
      const preview = await label("#poster-warning");
      assert.match(preview, /6 min 30 s.*5 min ou moins · 3.*15 min ou moins · 8.*30 min ou moins · 8/);
      assert.doesNotMatch(preview, /2026|2027|2028|watch\.csv|sleepmodel/i);
      const plain = await getDownload(page, "#save-poster", root);
      assert.equal(plain.name, "oura-sleep-gaps.png");
      await page.check("#gap-code");
      const coded = await getDownload(page, "#save-poster", root);
      assert.ok(!plain.bytes.equals(coded.bytes));
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.getElementById("gap-code").checked);
      assert.equal(await label("#poster-warning"), "");
      await page.click("#source-card");
      assert.equal(await page.isChecked("#gap-code"), false);
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("#source-rows tr").count(), 9);
      assert.match(await page.locator("#source-rows tr").last().innerText(), /2028/);
      await page.click("#language");
      assert.equal(await page.inputValue("#source-period"), "all");
      assert.match(await label("#source-subtitle"), /All years/);
      const all = await getDownload(page, "#source-download", root);
      assert.equal(all.name, "oura-sleep-differences-all.csv");
      assert.match(all.bytes.toString(), /\n2028-02-29,,25800,\n$/);
      assert.equal(all.bytes.toString().trimEnd().split("\n").length, 10);
      await page.selectOption("#year", "2026");
      assert.equal(await page.inputValue("#source-period"), "-1");
      assert.match(await label("#source-outside"), /5 nights.*2026.*2028/);
      assert.ok(await page.isHidden("#source-card"));
      assert.equal(await label("#source-within"), "");
      await page.click("#source-remove");
      assert.equal(await label("#source-outside"), "");
      assert.equal(await page.isVisible("#source-all"), false);
      await watch("day,sleep_minutes\n2026-12-28,420\n2026-12-29,7.5");
      await page.waitForSelector("#source-check");
      assert.match(await label("#source-check"), /24 min.*450/);
      // The replacement plot also needs to follow resizes after the panel reopens.
      const plot = page.locator("#source-plot canvas");
      await plot.waitFor();
      await page.locator("#source-title").press("Enter");
      await plot.waitFor({ state: "hidden" });
      await fit(900);
      await page.locator("#source-title").press("Enter");
      await plot.waitFor();
      const wide = await plot.evaluate((canvas) => canvas.clientWidth);
      await fit(320);
      await page.waitForFunction((wide) => {
        const canvas = document.querySelector("#source-plot canvas");
        return canvas.clientWidth > 0 && canvas.clientWidth < wide &&
          canvas.width === Math.round(canvas.clientWidth * Math.min(devicePixelRatio, 2));
      }, wide);
      await page.click("#clear");
      await fit(1024);
    });

    await t.test(
      "compare a watch template across New Year without saving it into the primary report",
      async () => {
        await page.goto(viewer.href + "?lang=fr");
        const days = [25, 26, 27, 28, 29, 30, 31].map((day) => "2026-12-" + day).concat("2027-01-01");
        const watch = (csv) => ({
          name: "private-watch.csv",
          mimeType: "text/csv",
          buffer: Buffer.from(csv),
        });
        const dates = days.filter((d) => !d.endsWith("-27"));
        await read(watch("day,sleep_minutes\n2027-01-01,420"));
        await page.waitForSelector("#notice");
        assert.match(await label("#notice"), /Comparer avec un autre appareil.*Ouvrir le CSV rempli/);
        await read({
          name: "sleepmodel.csv",
          mimeType: "text/csv",
          buffer: Buffer.from(
            "day,type,total_sleep_duration\n" + dates.map((d) => d + ",long_sleep,25200").join("\n"),
          ),
        });
        await page.click("#source-title");
        await fit(320);
        const template = await getDownload(page, "#device-template", root);
        assert.equal(template.name, "sleep-comparison-template.csv");
        assert.equal(template.bytes.toString(), "day,sleep_minutes\n" + days.map((d) => d + ",\n").join(""));
        const chooseWatch = (csv) => chooseFile("#device-open", "device-file", watch(csv));
        await chooseWatch("day,sleep_minutes\n2027-01-01,405,5");
        await page.waitForSelector("#device-error");
        assert.match(await label("#device-error"), /Ligne 2.*deux colonnes/);
        assert.equal(await page.evaluate(() => document.activeElement.id), "device-open");
        await page.click("#language");
        assert.match(await label("#device-error"), /Line 2.*two columns/);
        await chooseWatch("day,sleep_minutes\n2027-01-01,private-note");
        await page.waitForFunction(() =>
          document.getElementById("device-error").textContent.includes("1440"),
        );
        assert.doesNotMatch(await label("#device-error"), /private/);
        await chooseWatch(
          "day;sleep_minutes\n" + days.map((d) => d + ";" + (d.endsWith("-28") ? "" : "405,5")).join("\n"),
        );
        await page.waitForSelector("#source-available");
        assert.equal(await page.inputValue("#year"), "2027");
        assert.equal(await label("#source-available"), "View 2026 · 5 shared dates");
        assert.match(await label("#source-counts"), /Shared dates · 1.*five shared dates/);
        assert.equal(await label("#source-quality"), "");
        assert.match(await label("#source-labels"), /Oura file.*B · Device CSV/);
        assert.equal(await label("#device-error"), "");
        assert.equal(await page.locator("#device-file").evaluate((input) => input.files.length), 0);
        await page.click("#source-available");
        assert.equal(await page.inputValue("#year"), "2026");
        assert.deepEqual(await page.locator("#source-stats b").allTextContents(), [
          "−14 min 30 s",
          "14 min 30 s",
        ]);
        assert.match(await label("#source-subtitle"), /h:mm:ss/);
        assert.deepEqual(await page.locator("#source-rows tr").first().locator("td").allTextContents(), [
          "7:00:00",
          "6:45:30",
          "−14 min 30 s",
        ]);
        assert.match(await label("#source-plot output"), /A 7:00:00B 6:45:30−14 min 30 s/);
        assert.ok(await page.isVisible("#device-caveat"));
        assert.ok(!(await page.isVisible("#source-caveat")));
        assert.match(await label("#source-counts"), /Shared dates · 5.*A only · 1.*B only · 1/);
        await page.selectOption("#source-period", "11");
        const differences = await getDownload(page, "#source-download", root);
        assert.equal(differences.name, "oura-sleep-differences-2026-12.csv");
        assert.deepEqual(differences.bytes.toString().split("\n").slice(1, -1), [
          "2026-12-25,25200,24330,-870",
          "2026-12-26,25200,24330,-870",
          "2026-12-27,,24330,",
          "2026-12-28,25200,,",
          "2026-12-29,25200,24330,-870",
          "2026-12-30,25200,24330,-870",
          "2026-12-31,25200,24330,-870",
        ]);
        await page.click("#language");
        assert.match(await label("#source-labels"), /Fichier Oura.*B · CSV de l’appareil/);
        await fit(320);
        await page.click("#export");
        assert.ok(await page.isVisible("#save-primary"));
        const saved = await getDownload(page, "#save-report", root);
        const report = saved.bytes.toString();
        const decoded = Buffer.from(report.match(privateTemplate)[1], "base64").toString();
        assert.doesNotMatch(report + decoded, /private-watch|private-note/);
        assert.doesNotMatch(decoded, /24330|2026-12-27/);
        assert.deepEqual(
          JSON.parse(decoded)
            .nights.map((n) => n.day)
            .sort(),
          dates,
        );
        await page.click("#source-remove");
        assert.equal(await page.evaluate(() => document.activeElement.id), "device-open");
        assert.equal(await label("#source-rows"), "");
        await chooseWatch("day,sleep_minutes\n2025-01-01,405\n2025-01-12,420");
        await page.waitForSelector("#source-result");
        assert.match(await label("#source-check"), /Aucune date commune.*2026.*2027.*2025/);
        assert.ok(!(await page.isVisible("#source-available")));
        await page.click("#language");
        assert.match(await label("#source-check"), /No shared dates.*2026.*2027.*2025/);
        await page.click("#source-remove");
        assert.equal(await label("#source-check"), "");
        await chooseWatch("day,sleep_minutes\n" + dates.map((d) => d + ",420").join("\n"));
        await page.waitForSelector("#source-result");
        assert.match(await label("#source-check"), /identical.*different device/);
        await page.click("#source-card");
        assert.equal(await label("#poster-caution"), await label("#source-check"));
        assert.ok(await page.isVisible("#poster-caution"));
        await page.check("#gap-code");
        assert.match(await label("#poster-caution"), /identical.*different device/);
        await page.keyboard.press("Escape");
        await page.waitForFunction(() => !document.getElementById("poster-caution").textContent);
        await page.click("#source-remove");
        await chooseWatch('day,sleep_minutes\n2027-01-01,"430,5"');
        await page.waitForSelector("#source-result");
        assert.equal(await label("#source-check"), "");
        await page.click("#clear");
        await page.goto(pathToFileURL(saved.path).href);
        await page.waitForSelector("#results");
        assert.equal(await label("#source-labels"), "");
        assert.equal(await label("#source-rows"), "");
        assert.equal(await page.isVisible("#source-jump"), false);
        await page.setViewportSize({ width: 1280, height: 900 });
      },
    );
    await t.test("clearing A during a delayed read cancels both success and failure of B", async () => {
      for (const duration of ["450", "private"]) {
        await page.goto(viewer.href);
        await read(zippedNights());
        await page.click("#source-title");
        await page.evaluate(() => {
          const input = document.getElementById("device-file");
          const onChange = input.onchange;
          input.onchange = function (event) {
            window.watchRead = onChange.call(this, event);
          };
          const readBytes = File.prototype.arrayBuffer;
          File.prototype.arrayBuffer = function () {
            File.prototype.arrayBuffer = readBytes;
            return new Promise((resolve) => {
              window.finishWatch = () => resolve(readBytes.call(this));
            });
          };
        });
        await page.locator("#device-file").setInputFiles({
          name: "private.csv",
          mimeType: "text/csv",
          buffer: Buffer.from("day,sleep_minutes\n2024-03-01," + duration),
        });
        await page.waitForFunction(() => !!window.finishWatch);
        assert.ok(await page.isDisabled("#source-add"));
        await page.click("#clear");
        await read(zippedNights());
        await page.click("#source-title");
        await page.evaluate(async () => {
          window.finishWatch();
          await window.watchRead;
        });
        assert.ok(await page.isEnabled("#device-open"));
        assert.ok(await page.isEnabled("#source-add"));
        assert.equal(await page.isVisible("#source-result"), false);
        assert.equal(await label("#source-rows"), "");
        assert.equal(await label("#device-error"), "");
        await page.click("#clear");
      }
    });
    await t.test("a phone shows the Health error and returns the keyboard to the retry button", async () => {
      await page.setViewportSize({ width: 320, height: 568 });
      for (const lang of ["fr", "en"]) {
        await page.goto(viewer.href + "?lang=" + lang + "#apple-health");
        await page.waitForSelector("#apple-open");
        for (const blocked of [false, true]) {
          if (blocked)
            await page.evaluate(() => {
              const slice = File.prototype.slice;
              File.prototype.slice = function () {
                File.prototype.slice = slice;
                throw new Error("private path");
              };
            });
          await chooseFile("#apple-open", "apple-file", {
            name: "private.xml",
            mimeType: "application/xml",
            buffer: Buffer.from("<HealthData>"),
          });
          await page.waitForSelector("#apple-error");
          const error = await label("#apple-error");
          assert.doesNotMatch(error, /private/);
          assert.match(error, blocked ? /available on this device|disponible sur cet appareil/ : /XML/);
          assert.equal(await page.evaluate(() => document.activeElement.id), "apple-open");
          for (const id of ["apple-open", "apple-error"]) {
            assert.ok(
              await page.locator("#" + id).evaluate((item) => {
                const frame = item.closest("dialog").getBoundingClientRect();
                const rect = item.getBoundingClientRect();
                return rect.top >= frame.top && rect.bottom <= frame.bottom;
              }),
              lang + " · " + id,
            );
          }
        }
        await chooseFile("#apple-open", "apple-file", appleRecords(false));
        await page.waitForSelector("#apple-source");
        await page.keyboard.press("Escape");
      }
      await page.setViewportSize({ width: 1280, height: 900 });
    });
    await t.test("a Health XML can be retried, cancelled, or opened using another source", async () => {
      await page.goto(viewer.href);
      await page.click("#apple-start");
      await page.waitForSelector("#apple-open");
      const pick = async (input) => page.locator("#apple-file").setInputFiles(input);
      await pick({
        name: "private-bad.xml",
        mimeType: "application/xml",
        buffer: Buffer.from("<Other>private-note</Other>"),
      });
      await page.waitForSelector("#apple-error");
      assert.doesNotMatch(await label("#apple-error"), /private-bad|private-note/);
      await pick({
        name: "empty.xml",
        mimeType: "application/xml",
        buffer: Buffer.from("<HealthData></HealthData>"),
      });
      await page.waitForFunction(() =>
        document.getElementById("apple-error").textContent.includes("No sleep intervals"),
      );
      await pick({
        name: "bad-records.xml",
        mimeType: "application/xml",
        buffer: Buffer.from(
          '<HealthData><Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Private" /></HealthData>',
        ),
      });
      await page.waitForFunction(() =>
        document.getElementById("apple-error").textContent.includes("Sleep records were found"),
      );
      assert.doesNotMatch(await label("#apple-error"), /Private/);
      await pick(appleRecords(false));
      await page.waitForSelector("#apple-source");
      await page.selectOption("#apple-source", "1");
      await page.click("#apple-show");
      await page.waitForSelector("#results");
      assert.equal(await label("#center-value"), "9 h 00");
      assert.equal(await page.locator("#metrics button").count(), 3);
      await page.click("#clear");
      await page.click("#apple-start");
      await page.evaluate(() => {
        const transfer = new DataTransfer();
        transfer.items.add(new File(["<HealthData/>"], "test.xml"));
        const input = document.getElementById("apple-file");
        input.files = transfer.files;
        input.dispatchEvent(new Event("change"));
        document.getElementById("apple-stop").click();
      });
      await page.waitForSelector("#apple-dialog", { state: "hidden" });
      await page.click("#apple-start");
      assert.ok(!(await page.isVisible("#apple-error")));
      assert.ok(!(await page.isVisible("#apple-source")));
      await page.click("#apple-dialog .close");
      assert.ok(await page.isVisible("#welcome"));
    });

    await t.test("a stage comparison has its own pairs, gaps, sign and CSV across New Year", async () => {
      await page.goto(viewer.href);
      const xml = ["<HealthData>"];
      for (let i = 0; i < 8; i++) {
        const day = new Date(Date.UTC(2026, 11, 29 + i)).toISOString().slice(0, 10);
        for (const watch of [false, true]) {
          const source = watch ? "My Apple Watch private-label" : "Oura private-label";
          const add = (from, to, stage) => xml.push(
            '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="' + source +
            '" startDate="' + day + " " + from + ':00 -0500" endDate="' + day + " " + to +
            ':00 -0500" value="HKCategoryValueSleepAnalysisAsleep' + stage + '"/>',
          );
          const end = watch ? "07:05" : "07:00";
          if (watch && i === 2) {
            // Deep and REM overlap on this date. Only total sleep is usable.
            add("00:00", "00:30", "Deep");
            add("00:20", end, "REM");
            continue;
          }
          if (i === 7 || (!watch && i === 1)) {
            add("00:00", end, "Unspecified");
            continue;
          }
          const deep = watch ? (i ? "00:45" : "00:20") : (i ? "00:30" : "00:00");
          if (deep !== "00:00") add("00:00", deep, "Deep");
          add(deep, "06:00", "Core");
          add("06:00", end, "REM");
        }
      }
      xml.push("</HealthData>");
      const health = { name: "private.xml", mimeType: "application/xml", buffer: Buffer.from(xml.join("")) };
      await page.click("#apple-start");
      await page.locator("#apple-file").setInputFiles(health);
      await page.selectOption("#apple-second", "1");
      await page.click("#apple-show");
      await page.waitForSelector("#source-rows tr");
      const choices = () => page.locator("#source-measure option").evaluateAll((nodes) => nodes.map((n) => n.value));
      assert.deepEqual(await choices(), ["sleep", "deep", "core", "rem"]);
      assert.match(await label("#source-stats"), /\+5 min/);
      await page.selectOption("#source-measure", "deep");
      assert.match(await label("#source-counts"), /Shared dates · 4.*Neither · 1.*five shared dates/);
      assert.match(await label("#source-counts"), /Positive means B recorded more/);
      assert.match(await label("#source-all"), /5 shared dates/);
      await page.click("#source-all");
      assert.match(await label("#source-counts"), /Shared dates · 5.*A only · 1.*B only · 1.*Neither · 1/);
      assert.match(await label("#source-subtitle"), /Deep sleep/);
      const overlap = page.locator("#source-rows tr").nth(2).locator("td").nth(1);
      assert.match(await overlap.textContent(), /^-Check stages$/);
      assert.equal(await overlap.locator("small").count(), 1);
      assert.deepEqual(await page.locator("#source-balance b").allTextContents(), ["0", "0", "5"]);
      assert.deepEqual(await page.locator("#source-stats b").allTextContents(), ["+15 min", "15 min"]);
      assert.equal(await page.locator("#source-plot canvas").getAttribute("aria-valuemax"), "5");
      const exported = await getDownload(page, "#source-download", root);
      assert.equal(exported.name, "oura-deep-differences-all.csv");
      assert.deepEqual(exported.bytes.toString().trimEnd().split("\n"), [
        "day,first_deep_seconds,second_deep_seconds,second_minus_first_seconds",
        "2026-12-29,0,1200,1200", "2026-12-30,,2700,", "2026-12-31,1800,,",
        "2027-01-01,1800,2700,900", "2027-01-02,1800,2700,900",
        "2027-01-03,1800,2700,900", "2027-01-04,1800,2700,900", "2027-01-05,,,",
      ]);
      const cursor = page.locator("#source-plot canvas");
      await cursor.press("Home");
      await page.selectOption("#source-measure", "core");
      assert.equal(await cursor.getAttribute("aria-valuenow"), "1");
      assert.match(await label("#source-stats"), /−15 min/);
      await page.click("#language");
      assert.equal(await page.inputValue("#source-measure"), "core");
      assert.equal(await cursor.getAttribute("aria-valuenow"), "1");
      assert.match(await overlap.textContent(), /Vérifier les phases/);
      assert.equal(await page.inputValue("#source-period"), "all");
      assert.match(await label("#source-stage"), /Un zéro compte/);
      await page.selectOption("#source-measure", "rem");
      assert.match(await label("#source-subtitle"), /Sommeil paradoxal/);
      assert.match(await label("#source-balance"), /Plus sur B · 5/);
      await fit(320);
      await page.click("#export");
      const raw = (await getDownload(page, "#save-report", root)).bytes.toString();
      const payload = Buffer.from(raw.match(privateTemplate)[1], "base64").toString();
      assert.doesNotMatch(payload + raw, /private-label/);
      const saved = JSON.parse(payload);
      assert.ok(saved.nights.every((row) => row.sleep === 25200 && row.rem !== 3900));
      assert.equal(saved.device, "ring");
      assert.deepEqual(saved.overlapDays, []);
      await page.click("#source-remove");
      assert.equal(await page.locator("#source-measure option").count(), 0);
      assert.equal(await label("#source-balance"), "");
      assert.equal(await label("#source-rows"), "");
      await page.click("#clear");
      await page.click("#language");
      // A ring export reports Light. Do not treat it as a watch's Core.
      await read({ name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(
        "day;type;total_sleep_duration;deep_sleep_duration;light_sleep_duration;rem_sleep_duration\n" +
        "2027-01-03;long_sleep;25200;1800;19800;3600\n",
      ) });
      await page.click("#source-title");
      await page.click("#source-add");
      await page.locator("#apple-file").setInputFiles(health);
      await page.selectOption("#apple-source", "1");
      await page.click("#apple-show");
      await page.waitForSelector("#source-rows tr");
      assert.deepEqual(await choices(), ["sleep", "deep", "rem"]);
      assert.equal(await page.inputValue("#source-measure"), "sleep");
      await page.selectOption("#source-measure", "rem");
      assert.match(await label("#source-plot output"), /\+5 min/);
      await page.click("#clear");
      await fit(1024);
    });

    await t.test("visually identical watch names stay distinct in both Health menus", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(6000);
      const watches = ["Private Watch", "Private\u00a0Watch", "Private \u200bWatch"];
      const xml = ["Oura", ...watches].map((name, i) =>
        '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="' + name +
        '" value="HKCategoryValueSleepAnalysisAsleep" startDate="2026-12-31 00:00:00 +0000" endDate="2026-12-31 07:' +
        (i * 10).toString().padStart(2, "0") + ':00 +0000"/>');
      const file = { name: "private.xml", mimeType: "application/xml", buffer: Buffer.from("<HealthData>" + xml.join("") + "</HealthData>") };
      try {
        await tab.goto(viewer.href);
        await tab.click("#apple-start");
        await tab.locator("#apple-file").setInputFiles(file);
        await tab.waitForSelector("#apple-second");
        const labels = await tab.locator("#apple-source option").allTextContents();
        assert.equal(labels.length, 4);
        assert.deepEqual(labels.map(l => l.split(" · ")[0]), ["1", "2", "3", "4"]);
        assert.deepEqual((await tab.locator("#apple-second option").allTextContents()).slice(1), labels.slice(1));
        // After a new choice the prefix still identifies the same original source.
        await tab.selectOption("#apple-source", "2");
        await tab.selectOption("#apple-source", "0");
        const which = labels.findIndex(l => l.endsWith(watches[1]));
        await tab.selectOption("#apple-second", String(which));
        await tab.click("#apple-show");
        await tab.waitForSelector("#source-rows tr");
        assert.match(await tab.innerText("#source-stats"), /\+20 min/);
        assert.doesNotMatch(await tab.content(), /Private[ \u00a0\u200b]+Watch/);
      } finally {
        await tab.close();
      }
    });

    await t.test("a gap card preview keeps Health version and time zone warnings outside the PNG", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(7000);
      try {
        await tab.setViewportSize({ width: 320, height: 620 });
        const sample = (day, name, start, end, stage, version) =>
          '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="' + name +
          '" value="HKCategoryValueSleepAnalysisAsleep' + stage + '" startDate="' + day + " " + start +
          ':00 -0500" endDate="' + day + " " + end + ':00 -0500">' +
          '<MetadataEntry key="HKSyncVersion" value="' + version + '"/></Record>';
        const source = (revised) => {
          const rows = Array.from({ length: 6 }, (_, i) => {
            const day = "2026-12-0" + (i + 1);
            return sample(day, "Oura", "00:00", "03:00", "Core", 1) +
              sample(day, "Oura", "03:00", "09:00", "Deep", 1) +
              (revised ? sample(day, "Oura", "00:00", "03:00", "Core", 2) +
                sample(day, "Oura", "03:00", "07:00", "Deep", 2) : "") +
              sample(day, "Private Watch", "07:30", "08:15", "Unspecified", 1);
          });
          return { name: "private.xml", mimeType: "application/xml",
            buffer: Buffer.from("<HealthData>" + rows.join("") + "</HealthData>") };
        };
        let first;
        for (const revised of [true, false]) {
          await tab.goto(viewer.href + "?lang=" + (revised ? "en" : "fr"));
          await tab.click("#apple-start");
          await tab.setInputFiles("#apple-file", source(revised));
          await tab.selectOption("#apple-second", "1");
          await tab.click("#apple-show");
          await tab.waitForSelector("#source-card");
          const detail = await tab.innerText("#source-quality");
          if (revised) assert.match(detail, /both versions/);
          await tab.click("#source-card");
          const warning = await tab.innerText("#poster-caution");
          assert.match(warning, revised ? /both versions.*lack a time zone/ : /sans fuseau/);
          assert.doesNotMatch(warning, /Private Watch|private\.xml|no sleep stages|aucune phase/i);
          if (!revised) assert.doesNotMatch(warning, /versions/);
          assert.ok(await tab.locator("#poster-dialog").evaluate(el => el.scrollWidth <= el.clientWidth));
          const image = await getDownload(tab, "#save-poster", root);
          assert.equal(image.name, "oura-sleep-gaps.png");
          await tab.keyboard.press("Escape");
          await tab.waitForFunction(() => !document.getElementById("poster-caution").textContent);
          // Render both files again in the same language to compare only the effect of a warning.
          if (!revised) {
            await tab.click("#language");
            await tab.click("#source-card");
            const second = await getDownload(tab, "#save-poster", root);
            assert.ok(first.equals(second.bytes));
          } else first = image.bytes;
        }
      } finally {
        await tab.close();
      }
    });

    await t.test("a watch nap cannot stand in for an overnight period from the ring on the same date", async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(6000);
      const sample = (name, day, from, to, zone) =>
        '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="' + name +
        '" value="HKCategoryValueSleepAnalysisAsleepCore" startDate="' + day + " " + from + ":00 " + zone +
        '" endDate="' + day + " " + to + ":00 " + zone + '"/>';
      const days = Array.from({ length: 8 }, (_, i) => i ? "2026-12-0" + (i + 1) : "2025-12-31");
      const data = days.map((day, index) => sample("Oura personal", day, "00:00", "07:00", "-0500") +
        (index < 5
          // Same wall-clock times, 14 hours apart. Identical durations do not imply the same night.
          ? sample("Private watch", day, "00:00", "07:00", "+0900")
          // The local clock labels do not overlap, but the two UTC intervals do.
          : sample("Private watch", day, "14:00", "21:05", "+0900"))).join("");
      const xml = { name: "private.xml", mimeType: "application/xml", buffer: Buffer.from("<HealthData>" + data + "</HealthData>") };
      try {
        await tab.setViewportSize({ width: 320, height: 660 });
        for (const health of [true, false]) {
          await tab.goto(viewer.href + "?lang=en&start=" + Number(health));
          if (health) await tab.click("#apple-start");
          else {
            const csv = ["day;type;total_sleep_duration;bedtime_start;bedtime_end",
              ...days.map(d => d + ";long_sleep;25200;" + d + "T00:00:00-05:00;" + d + "T07:00:00-05:00")];
            await tab.locator("#picker").setInputFiles({ name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(csv.join("\n")) });
            await tab.click("#source-title");
            await tab.click("#source-add");
          }
          await tab.locator("#apple-file").setInputFiles(xml);
          await tab.selectOption(health ? "#apple-second" : "#apple-source", "1");
          assert.match(await tab.innerText("#apple-dates"), /No overlap · 5/);
          await tab.click("#apple-show");
          await tab.waitForSelector("#source-rows tr");
          assert.match(await tab.innerText("#source-all"), /3 compared dates/);
          await tab.click("#source-all");
          assert.match(await tab.innerText("#source-check"), /No overlap · 5/);
          assert.equal(await tab.locator("#source-stats b").count(), 3);
          assert.ok(await tab.isHidden("#source-card"));
          const first = await tab.locator("#source-rows tr").first().innerText();
          assert.match(first, /05:00.*12:00.*15:00.*22:00.*No overlap/s);
          assert.match(await tab.innerText("#source-counts"), /Compared dates · 3/);
          assert.equal(await tab.locator("#source-plot canvas").getAttribute("aria-valuemax"), "3");
          assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
          await tab.click("#language");
          const table = tab.locator(".table-wrap:has(#source-rows)");
          assert.match(await tab.innerText("#source-check"), /Sans chevauchement · 5/);
          assert.ok(await table.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
          const csv = (await getDownload(tab, "#source-download", root)).bytes.toString();
          assert.ok(csv.endsWith(days.map((day, i) => day + (i < 5 ? ",25200,25200,\n" : ",25200,25500,300\n")).join("")));
          await tab.click("#source-remove");
          assert.equal(await tab.textContent("#source-check"), "");
          assert.equal(await tab.textContent("#source-rows"), "");
        }
      } finally {
        await tab.close();
      }
    });

    await t.test("two Health sources stay separate across the clock change and private save", async () => {
      await page.goto(viewer.href);
      await page.click("#apple-start");
      await page.locator("#apple-file").setInputFiles(appleRecords(false));
      await page.waitForSelector("#apple-second");
      assert.deepEqual(await page.locator("#apple-second option").allTextContents(), [
        "No second source",
        "Private & Watch",
      ]);
      await page.selectOption("#apple-second", "1");
      await page.selectOption("#apple-source", "1");
      assert.equal(await page.inputValue("#apple-second"), "");
      await page.selectOption("#apple-source", "0");
      await page.selectOption("#apple-second", "1");
      await page.click("#apple-show");
      await page.waitForSelector("#source-rows tr");
      assert.equal(await page.locator("#apple-second option").count(), 0);
      assert.equal(await label("#center-value"), "7 h 00");
      assert.match(await label("#source-counts"), /five shared dates/);
      assert.equal(await page.locator("#source-plot canvas").getAttribute("aria-valuemax"), "1");
      assert.match(await label("#source-plot output"), /\+120 min/);
      const cells = page.locator("#source-rows td");
      assert.deepEqual(await cells.allTextContents(), ["7 h 00Other sleep excluded", "9 h 00", "+120 min"]);
      assert.match(await label("#source-quality"), /B .*no sleep stages/i);
      await page.click("#night-table summary");
      const primary = await getDownload(page, "#night-download", root);
      assert.equal(primary.name, "apple-health-nights-2026.csv");
      assert.equal(primary.bytes.toString().split("\n")[1], "2026-03-08,420,60,,,23:05,07:05,apple-health,360,0");
      await page.click("#export");
      assert.ok(await page.isVisible("#save-primary"));
      const saved = await getDownload(page, "#save-report", root);
      const report = saved.bytes.toString();
      const decoded = Buffer.from(report.match(privateTemplate)[1], "base64").toString();
      assert.doesNotMatch(decoded + report, /Private &|Oura Personal|private-account/);
      assert.equal(JSON.parse(decoded).device, "ring");
      assert.deepEqual(JSON.parse(decoded).extraDays, ["2026-03-08"]);
      assert.deepEqual(
        JSON.parse(decoded).nights.map((d) => d.sleep),
        [25200],
      );
      await page.goto(pathToFileURL(saved.path).href);
      await page.waitForSelector("#results");
      assert.equal(await page.isVisible("#source-jump"), false);
      assert.equal(await label("#source-rows"), "");
      // Reopen the Health file to try another device without replacing A.
      await page.click("#source-title");
      await page.click("#source-add");
      await page.locator("#apple-file").setInputFiles(appleRecords(false));
      await page.waitForSelector("#apple-source");
      assert.ok(await page.isDisabled("#apple-show"));
      await page.selectOption("#apple-source", "0");
      assert.ok(await page.isVisible("#apple-same-ring"));
      await page.click("#apple-show");
      await page.waitForSelector("#source-rows tr");
      assert.ok(await page.isVisible("#source-same-ring"));
      assert.match(await label("#source-labels"), /A · Oura in Apple Health/);
      await page.click("#source-remove");
      await page.click("#source-add");
      await page.locator("#apple-file").setInputFiles(appleRecords(false));
      await page.selectOption("#apple-source", "1");
      assert.equal(await page.isVisible("#apple-same-ring"), false);
      await page.click("#apple-show");
      await page.waitForSelector("#source-rows tr");
      assert.match(await label("#source-plot output"), /\+120 min/);
      await page.click("#source-remove");
      assert.ok(await page.isVisible("#source-add"));
      assert.equal(await label("#source-rows"), "");
      assert.equal(await label("#center-value"), "7 h 00");
      await page.click("#clear");
      await read({ name: primary.name, mimeType: "text/csv", buffer: primary.bytes });
      await page.waitForSelector("#apple-report");
      assert.match(await label("#apple-report"), /estimated times/);
      assert.equal(await label("#center-value"), "7 h 00");
      await page.click("#method summary");
      assert.equal(await page.isVisible("#apple-counts"), false);
    });

    await t.test("a ring is never silently paired with the same ring in Health", async () => {
      await page.goto(viewer.href);
      await read(zippedNights());
      await page.click("#source-title");
      const samples = ["<HealthData>"];
      for (const [name, minute] of [
        ["Oura Personal", "00"],
        ["Private Apple Watch", "45"],
      ]) {
        for (let i = 1; i <= 8; i++) {
          const day = "2024-03-0" + i;
          samples.push(
            `<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="${name}" startDate="${day} 00:00:00 +0000" endDate="${day} 07:${minute}:00 +0000" value="HKCategoryValueSleepAnalysisAsleep"/>`,
          );
        }
      }
      samples.push("</HealthData>");
      for (const number of ["0", "1"]) {
        await page.click("#source-add");
        await page.locator("#apple-file").setInputFiles({
          name: "private.xml",
          mimeType: "application/xml",
          buffer: Buffer.from(samples.join("")),
        });
        await page.waitForSelector("#apple-source");
        assert.equal(await page.inputValue("#apple-source"), "");
        assert.equal(await page.isDisabled("#apple-show"), true);
        await page.selectOption("#apple-source", number);
        assert.equal(await page.isVisible("#apple-same-ring"), number === "0");
        await page.click("#apple-show");
        await page.waitForSelector("#source-rows tr");
        assert.equal(await page.isVisible("#source-same-ring"), number === "0");
        assert.match(
          await label("#source-labels"),
          number === "0" ? /B · Oura in Apple Health/ : /B · Apple Watch/,
        );
        assert.doesNotMatch(await page.content(), /Private Apple Watch|Oura Personal/);
        assert.equal(
          await page.locator("#source-stats b").first().textContent(),
          number === "0" ? "0 min" : "+45 min",
        );
        await page.click("#source-remove");
        assert.equal(await label("#source-labels"), "");
      }
    });

    await t.test("an Oura file can be compared with Health by date without adding missing nights", async () => {
      await page.goto(viewer.href);
      await read(zippedNights());
      await page.click("#source-title");
      await page.click("#source-add");
      await page.click("#apple-dialog .close");
      assert.ok(await page.isVisible("#source-add"));
      await page.click("#source-add");
      const samples = Array.from({ length: 8 }, (_, i) => {
        const day = "2024-03-0" + (i + 1);
        return (
          '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="private-device" ' +
          'startDate="' +
          day +
          ' 00:00:00 +0000" endDate="' +
          day +
          ' 07:15:00 +0000" ' +
          'value="HKCategoryValueSleepAnalysisAsleep"/>'
        );
      });
      await page.locator("#apple-file").setInputFiles({
        name: "private.xml",
        mimeType: "application/xml",
        buffer: Buffer.from("<HealthData>" + samples.join("") + "</HealthData>"),
      });
      await page.waitForSelector("#apple-source");
      assert.equal(await page.isVisible("#apple-second"), false);
      assert.equal(await page.inputValue("#apple-source"), "");
      assert.ok(await page.isDisabled("#apple-show"));
      await page.selectOption("#apple-source", "0");
      await page.click("#apple-show");
      await page.waitForSelector("#source-rows tr");
      assert.deepEqual(await page.locator("#source-stats b").allTextContents(), ["+15 min", "15 min"]);
      assert.match(await label("#source-counts"), /Shared dates · 7.*A only · 4.*B only · 1/);
      const plot = page.locator("#source-plot canvas");
      await plot.press("Home");
      assert.match(await label("#source-plot output"), /Mar 1A 7 h 00B 7 h 15\+15 min/);
      await plot.press("ArrowRight");
      assert.match(await label("#source-plot output"), /Mar 2/);
      // Layout and focus changes can generate a stationary mouse event
      // as the canvas scrolls under a pointer parked over the previous dialog.
      const box = await plot.boundingBox();
      await plot.dispatchEvent("pointermove", {
        pointerType: "mouse", movementX: 0, movementY: 0,
        clientX: Math.round(box.x + box.width - 10), clientY: Math.round(box.y + 90),
      });
      assert.match(await label("#source-plot output"), /Mar 2/);
      await plot.hover({ position: { x: box.width - 8, y: 100 } });
      assert.match(await label("#source-plot output"), /Mar 8/);
      await plot.tap({ position: { x: 2, y: 100 } });
      assert.equal(await plot.getAttribute("aria-valuenow"), "1");
      const csv = (await getDownload(page, "#source-download", root)).bytes.toString();
      assert.match(csv, /2024-03-01,25200,26100,900\n/);
      assert.match(csv, /2024-03-04,,26100,\n/);
      assert.match(csv, /2024-03-12,25200,,\n/);
      assert.doesNotMatch(csv, /private/);
      await page.selectOption("#source-period", "1");
      assert.ok(!(await page.isVisible("#source-download")));
      assert.equal(await plot.getAttribute("aria-valuetext"), null);
      await page.selectOption("#source-period", "2");
      assert.equal((await getDownload(page, "#source-download", root)).name, "oura-sleep-differences-2024-03.csv");
      await page.click("#language");
      assert.match(await label("#source-counts"), /Dates communes · 7/);
      for (const width of [320, 390, 820]) await fit(width);
      await page.selectOption("#year", "2023");
      assert.match(await label("#source-counts"), /Dates communes · 0/);
      assert.equal(await page.inputValue("#source-period"), "-1");
      assert.equal(await label("#source-available"), "Voir 2024 · 7 dates communes");
      await page.click("#source-available");
      assert.equal(await page.inputValue("#year"), "2024");
      assert.match(await label("#source-counts"), /Dates communes · 7/);
      assert.equal(await page.isVisible("#source-available"), false);
      await page.click("#source-remove");
      assert.equal(await label("#source-rows"), "");
      assert.equal(await label("#source-counts"), "");
      assert.equal(await label("#source-plot output"), "");
      assert.ok(await page.isVisible("#source-add"));
      await page.click("#clear");
      assert.equal(await label("#source-subtitle"), "");
      assert.equal(await page.locator("#apple-file").evaluate((e) => e.files.length), 0);
    });

    await t.test("resizing a paired plot preserves the selected night and its live readout", async () => {
      await page.goto(viewer.href);
      await page.setInputFiles("#picker", {
        name: "sleepmodel.csv",
        mimeType: "text/csv",
        buffer: sleepYearExample("2026-12-26").buffer,
      });
      // The file picker returns before the CSV has been read. Pressing Enter on
      // a hidden summary sends the key to the page instead of opening the panel.
      const summary = page.locator("#relations summary");
      await summary.waitFor({ state: "visible" });
      await summary.press("Enter");
      const chart = page.locator("#relation-plot canvas");
      await chart.waitFor({ state: "visible" });
      await chart.press("Home");
      const size = page.viewportSize();
      const original = await chart.getAttribute("aria-valuetext");
      assert.ok(original);
      const readout = await page.locator("#relation-plot output span").first().elementHandle();
      try {
        for (const width of [320, 900, 390]) {
          await page.setViewportSize({ width, height: 700 });
          await page.waitForFunction(
            (width) => {
              const canvas = document.querySelector("#relation-plot canvas");
              return window.innerWidth === width && canvas.width === Math.round(canvas.clientWidth * Math.min(devicePixelRatio, 2));
            },
            width,
          );
          assert.equal(await chart.getAttribute("aria-valuetext"), original);
          assert.ok(await readout.evaluate((node) => node.isConnected), "resizing should leave the current readout intact");
        }
        await chart.press("ArrowRight");
        assert.notEqual(await chart.getAttribute("aria-valuetext"), original);
      } finally {
        await readout.dispose();
        await page.setViewportSize(size);
      }
    });

    await t.test("a correlation shows only paired dates and restores its axes but no extra records", async () => {
      await page.goto(viewer.href);
      const records = ["day,type,total_sleep_duration,average_hrv,lowest_heart_rate,deep_sleep_duration"];
      for (let i = 1; i <= 22; i++) {
        const day = "2024-04-" + String(i).padStart(2, "0");
        records.push([day, "long_sleep", 25200 - i * 60, i === 4 ? "" : 40 + i, 50, i * 60].join(","));
      }
      await read({ name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(records.join("\n")) });
      await page.click("#relations summary");
      await page.waitForSelector("#relation-plot canvas");
      assert.equal(await page.inputValue("#relation-x"), "hrv");
      assert.equal(await page.inputValue("#relation-y"), "sleep");
      assert.match(await label("#relation-count"), /21 of 22/);
      assert.match(await label("#relation-score"), /-1\.00/);
      assert.deepEqual(await page.locator("#relation-split small").allTextContents(), ["10 nights", "11 nights"]);
      const chart = page.locator("#relation-plot canvas");
      await chart.press("Home");
      assert.match(await chart.getAttribute("aria-valuetext"), /Apr 1 · HRV 41 ms · Time asleep 6 h 59/);
      for (let i = 0; i < 3; i++) await chart.press("ArrowRight");
      assert.match(await chart.getAttribute("aria-valuetext"), /Apr 5 ·/);
      await chart.press("End");
      assert.equal(await chart.getAttribute("aria-valuenow"), "21");
      await chart.tap({ position: { x: 3, y: 3 } });
      assert.equal(await chart.getAttribute("aria-valuenow"), "1");
      await page.selectOption("#relation-y", "low");
      assert.match(await label("#relation-description"), /same value/);
      assert.equal(await page.isVisible("#relation-groups"), false);
      await page.selectOption("#relation-x", "low");
      assert.equal(await page.inputValue("#relation-y"), "hrv");
      await page.selectOption("#relation-x", "deep");
      await page.selectOption("#relation-month", "5");
      assert.match(await label("#relation-description"), /14 paired nights/);
      assert.ok(!(await page.isVisible("#relation-download")));
      assert.equal(await chart.getAttribute("aria-valuetext"), null);
      await page.selectOption("#relation-month", "3");
      const download = await getDownload(page, "#relation-download", root);
      assert.equal(download.name, "oura-deep-hrv-2024-04.csv");
      const csv = download.bytes.toString();
      assert.match(csv, /^day,deep_seconds,hrv_ms\n2024-04-01,60,41\n/);
      assert.doesNotMatch(csv, /2024-04-04/);
      assert.equal(csv.trim().split("\n").length, 22);
      await page.click("#language");
      assert.match(await label("#relation-score"), /\+1,00/);
      for (const width of [320, 390, 890, 1360]) await fit(width);
      await page.click("#export");
      const file = await getDownload(page, "#save-report", root);
      await page.goto(pathToFileURL(file.path).href);
      await page.waitForSelector("#relation-plot canvas");
      assert.equal(await page.inputValue("#relation-x"), "deep");
      assert.equal(await page.inputValue("#relation-y"), "hrv");
      assert.equal(await page.inputValue("#relation-month"), "3");
      assert.match(await label("#relation-score"), /\+1,00/);
      await page.click("#clear");
      assert.equal(await label("#relation-split"), "");
      assert.equal(await label("#relation-plot output"), "");
      assert.equal(await chart.getAttribute("aria-valuetext"), null);
      await read({
        name: "one.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("day,type,total_sleep_duration\n2024-04-01,long_sleep,25200\n"),
      });
      await page.waitForSelector("#results");
      assert.ok(!(await page.isVisible("#relations")));
    });

    await t.test("a correlation can span New Year without changing the year, dates or paired CSV", async () => {
      const start = Date.UTC(2026, 11, 23);
      const dates = Array.from({ length: 18 }, (_, i) => new Date(start + i * 86400000).toISOString().slice(0, 10));
      const rows = [];
      // One night is absent. A different night has no HRV. Keep both controls outside the range.
      for (const [i, day] of dates.entries()) {
        if (i === 5) continue;
        rows.push([day, 400 + i, 40 + i, i === 9 ? "" : 63 - i].join(","));
      }
      const file = { name: "dates.csv", mimeType: "text/csv", buffer: Buffer.from("day,sleep_minutes,deep_minutes,hrv_ms\n" + rows.reverse().join("\n")) };
      await page.goto(viewer.href + "#correlations");
      await read(file);
      await page.waitForSelector("#relation-month");
      assert.equal(await page.inputValue("#year"), "2027");
      await page.selectOption("#relation-x", "hrv");
      assert.match(await label("#relation-description"), /14 paired nights/);
      await page.selectOption("#relation-month", "-2");
      assert.equal(await page.inputValue("#relation-from"), dates[0]);
      assert.equal(await page.inputValue("#relation-to"), dates[17]);
      await page.fill("#relation-from", dates[1]);
      await page.fill("#relation-to", dates[16]);
      assert.match(await label("#relation-count"), /14 of 15 nights/);
      assert.equal(await label("#relation-range"), "Dec 24, 2026 – Jan 8, 2027 · 16 days");
      assert.match(await label("#relation-score"), /−1\.00|-1\.00/);
      const plot = page.locator("#relation-plot canvas");
      await plot.press("Home");
      assert.match(await plot.getAttribute("aria-valuetext"), /Dec 24, 2026/);
      await plot.press("End");
      assert.match(await plot.getAttribute("aria-valuetext"), /Jan 8, 2027/);
      const expected = ["day,hrv_ms,sleep_seconds"];
      for (let i = 1; i <= 16; i++) {
        if (i !== 5 && i !== 9) expected.push([dates[i], 63 - i, (400 + i) * 60].join(","));
      }
      const saved = await getDownload(page, "#relation-download", root);
      assert.equal(saved.name, "oura-hrv-sleep-2026-12-24-2027-01-08.csv");
      assert.equal(saved.bytes.toString(), expected.join("\n") + "\n");
      await page.fill("#relation-to", dates[15]);
      assert.match(await label("#relation-description"), /14 paired nights/);
      for (const invalid of ["", dates[0], "2027-01-15"]) {
        await page.fill("#relation-to", invalid);
        assert.equal(await label("#relation-count"), "");
        assert.equal(await label("#relation-score"), "");
        assert.ok(await page.isHidden("#relation-download"));
        assert.ok(await page.isHidden("#relation-plot"));
        assert.ok(await page.isVisible("#relation-error"));
        assert.equal(await label("#relation-range"), "");
      }
      await page.fill("#relation-to", dates[16]);
      await page.click("#language");
      assert.match(await label("#relation-score"), /1,00/);
      for (const width of [280, 320, 390, 720, 1150]) await fit(width);
      await page.click("#export");
      const report = await getDownload(page, "#save-report", root);
      await page.goto(pathToFileURL(report.path).href);
      await page.waitForSelector("#relation-plot");
      assert.equal(await page.inputValue("#relation-from"), dates[1]);
      assert.equal(await page.inputValue("#relation-to"), dates[16]);
      assert.match(await label("#relation-count"), /14 sur 15 nuits/);
      assert.deepEqual((await getDownload(page, "#relation-download", root)).bytes, saved.bytes);
      await page.click("#relation-history");
      assert.match(await label("#relation-count"), /16 sur 17 nuits/);
      await page.selectOption("#relation-month", "0");
      assert.ok(await page.isHidden("#relation-dates"));
      assert.match(await label("#relation-count"), /8 sur 9 nuits/);
      assert.equal(await page.inputValue("#year"), "2027");
      await page.click("#clear");
      for (const field of ["#relation-from", "#relation-to"]) {
        assert.deepEqual(await page.locator(field).evaluate((e) => [e.value, e.min, e.max]), ["", "", ""]);
      }
    });

    await t.test("adjacent dates and Pearson survive the CSV, language change and private copy", async () => {
      const day = (i) => new Date(Date.UTC(2026, 11, 23 + i)).toISOString().slice(0, 10);
      const rows = ["day,type,total_sleep_duration,average_hrv"];
      for (let i = 0; i < 18; i++) if (i !== 6) rows.push([day(i), "long_sleep", (390 + i * i) * 60, i + 25].join(","));
      const file = { name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) };
      await page.goto(viewer.href + "#correlations");
      await read(file);
      await page.waitForSelector("#relation-month");
      assert.equal(await page.inputValue("#relation-offset"), "0");
      assert.equal(await page.inputValue("#relation-method"), "spearman");
      await page.selectOption("#relation-month", "-2");
      await page.selectOption("#relation-offset", "1");
      assert.match(await label("#relation-score"), /Spearman ρ \+1\.00/);
      assert.match(await label("#relation-count"), /15.*17 nights/);
      await page.selectOption("#relation-method", "pearson");
      assert.match(await label("#relation-score"), /Pearson r \+0\.9[0-9]/);
      const chart = page.locator("#relation-plot canvas");
      await chart.press("Home");
      assert.match(await chart.getAttribute("aria-valuetext"), /Dec 23, 2026.*25 ms.*Dec 24, 2026/);
      // Follow this pair, even when X and Y trade dates. Changing the
      // coefficient or language does not select a different night either.
      await chart.press("ArrowRight");
      const dates = async () => chart.getAttribute("aria-valuetext");
      assert.match(await dates(), /Dec 24, 2026.*Dec 25, 2026/);
      await page.selectOption("#relation-x", "sleep");
      assert.match(await dates(), /Dec 25, 2026.*Dec 24, 2026/);
      await page.selectOption("#relation-method", "spearman");
      assert.match(await dates(), /Dec 25, 2026.*Dec 24, 2026/);
      await page.click("#language");
      assert.match(await dates(), /25 déc.*2026.*24 déc.*2026/);
      await page.click("#language");
      await page.selectOption("#relation-y", "sleep");
      await page.selectOption("#relation-method", "pearson");
      assert.match(await dates(), /Dec 24, 2026.*Dec 25, 2026/);
      await chart.press("End");
      assert.match(await chart.getAttribute("aria-valuetext"), /Jan 8, 2027.*Jan 9, 2027/);
      const expected = ["x_night,hrv_ms,y_night,sleep_seconds"];
      for (let i = 0; i < 17; i++) {
        if (i !== 5 && i !== 6) expected.push([day(i), 25 + i, day(i + 1), (390 + (i + 1) ** 2) * 60].join(","));
      }
      const saved = await getDownload(page, "#relation-download", root);
      assert.equal(saved.name, "oura-hrv-sleep-next-2026-12-23-2027-01-09.csv");
      assert.equal(saved.bytes.toString(), expected.join("\n") + "\n");
      await page.fill("#relation-to", day(15));
      assert.match(await label("#relation-description"), /14 pairs/);
      await page.fill("#relation-to", day(17));
      await page.click("#language");
      assert.match(await label("#relation-score"), /Pearson r \+0,9/);
      for (const width of [280, 390, 1150]) await fit(width);
      await page.click("#export");
      const report = await getDownload(page, "#save-report", root);
      await page.goto(pathToFileURL(report.path).href);
      await page.waitForSelector("#relation-plot");
      assert.equal(await page.inputValue("#relation-offset"), "1");
      assert.equal(await page.inputValue("#relation-method"), "pearson");
      assert.deepEqual((await getDownload(page, "#relation-download", root)).bytes, saved.bytes);
      await page.selectOption("#relation-offset", "-1");
      await chart.press("Home");
      assert.match(await chart.getAttribute("aria-valuetext"), /24 déc.*2026.*26 ms.*23 déc.*2026/);
      await page.click("#clear");
      await page.goto(viewer.href + "#correlations");
      await read(file);
      await page.waitForSelector("#relation-method");
      assert.equal(await page.inputValue("#relation-method"), "spearman");
      assert.equal(await page.inputValue("#relation-offset"), "0");
      await page.click("#clear");
    });

    await t.test("recent correlations end on the last night even when its year has only durations", async () => {
      const end = Date.UTC(2027, 0, 2);
      const day = (n) => new Date(end - n * 86400000).toISOString().slice(0, 10);
      const csv = ["day,sleep_minutes,deep_minutes,hrv_ms"];
      for (let n = 96; n >= 0; n--) {
        if (n !== 15) csv.push([day(n), 370 + n, "", n < 2 ? "" : 50 + n].join(","));
      }
      await page.goto(viewer.href + "#correlations");
      await read({ name: "history.csv", mimeType: "text/csv", buffer: Buffer.from(csv.join("\n")) });
      await page.waitForSelector("#relation-plot");
      assert.equal(await page.inputValue("#relation-month"), "-2");
      assert.match(await label("#relation-count"), /94 of 96 nights/);
      for (const [choice, days] of [["recent", 30], ["quarter", 90]]) {
        await page.click("#relation-" + choice);
        assert.equal(await page.inputValue("#relation-from"), day(days - 1));
        assert.equal(await page.inputValue("#relation-to"), day(0));
        assert.ok((await label("#relation-range")).endsWith("Jan 2, 2027 · " + days + " days"));
        assert.equal(await label("#relation-count"), (days - 3) + " of " + (days - 1) + " nights with both readings");
        assert.match(await label("#relation-score"), /\+1\.00/);
      }
      await page.selectOption("#year", "2026");
      assert.ok(await page.isHidden("#relation-dates"));
      assert.equal(await page.inputValue("#relation-month"), "-1");
      assert.match(await label("#relation-count"), /94 of 94 nights/);
      await page.selectOption("#relation-month", "-2");
      await page.fill("#relation-from", day(0));
      assert.ok(await page.isHidden("#relation-download"));
      assert.match(await label("#relation-count"), /0 of 1 night /);
      await page.click("#clear");
    });

    await t.test("alternating shifts keep every point and CSV time without a misleading correlation", async () => {
      await page.goto(viewer.href);
      const rows = ["day,sleep_minutes,deep_minutes,hrv_ms,start_hh_mm,end_hh_mm,viewer_source"];
      for (let i = 1; i <= 14; i++) {
        const day = "2027-01-" + String(i).padStart(2, "0");
        rows.push(day + (i <= 7 ? ",390,,,22:00,05:00,oura" : ",495,,,09:00,17:30,oura"));
      }
      await read({ name: "shifts.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
      await page.click("#relations summary");
      await page.selectOption("#relation-x", "wake");
      await page.selectOption("#relation-y", "sleep");
      assert.match(await label("#relation-count"), /14 of 14/);
      assert.match(await label("#relation-score"), /No correlation/);
      assert.match(await label("#relation-description"), /start and end times/);
      assert.ok(!(await page.isVisible("#relation-groups")));
      assert.ok(await page.isVisible("#relation-plot canvas"));
      const pairs = (await getDownload(page, "#relation-download", root)).bytes.toString().trimEnd().split("\n");
      assert.equal(pairs.length, 15);
      assert.equal(pairs.at(-1), "2027-01-14,17:30,29700");
      await page.click("#language");
      assert.match(await label("#relation-score"), /Corrélation non calculée/);
      assert.match(await label("#relation-description"), /début et de fin/);
    });

    await t.test("a correlation exactly halfway between two hundredths rounds consistently in both languages", async () => {
      await page.goto(viewer.href);
      const ranks = Array.from({ length: 31 }, (_, i) => i + 1);
      // The three swaps give sum(d²) = 124. Spearman = 1 - 6 * 124 / (31 * 960) = 0.975.
      for (const [i, j] of [[0, 7], [8, 11], [12, 14]]) [ranks[i], ranks[j]] = [ranks[j], ranks[i]];
      const rows = ["day,sleep_minutes,deep_minutes,hrv_ms"];
      for (const [i, rank] of ranks.entries())
        rows.push(["2026-12-" + String(i + 1).padStart(2, "0"), 390 + i, 200 - i, 40 + rank].join(","));
      await read({ name: "paired.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
      await page.click("#relations summary");
      await page.selectOption("#relation-x", "hrv");
      await page.selectOption("#relation-y", "sleep");
      assert.match(await label("#relation-score"), /\+0\.98/);
      await page.selectOption("#relation-y", "deep");
      assert.match(await label("#relation-score"), /[-−]0\.98/);
      await page.click("#language");
      assert.match(await label("#relation-score"), /[-−]0,98/);
    });

    await t.test("an extra bedtime cannot reverse a wake-up correlation after a schedule change", async () => {
      await page.goto(viewer.href + "?lang=en#correlations");
      const rows = ["day,sleep_minutes,start_hh_mm,end_hh_mm,previous_day_steps,viewer_source"];
      for (let i = 1; i <= 15; i++) {
        const day = "2026-12-" + String(i).padStart(2, "0");
        const readings = i < 8 ? "360,22:00,05:00" : i < 15 ? "480,09:00,17:30" : "480,20:30,05:00";
        rows.push([day, readings, i * 100, "oura"].join(","));
      }
      await read({ name: "worker.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
      await page.waitForSelector("#relations[open]");
      await page.selectOption("#relation-x", "wake");
      await page.selectOption("#relation-y", "sleep");
      for (const method of ["spearman", "pearson"]) {
        await page.selectOption("#relation-method", method);
        assert.equal(await label("#relation-score"), "No correlation calculated");
        assert.match(await label("#relation-description"), /reverse the sign/);
        assert.ok(await page.isHidden("#relation-groups"));
        assert.ok(await page.isVisible("#relation-plot"));
        assert.ok(await page.isVisible("#relation-download"));
      }
      await page.selectOption("#relation-x", "steps");
      assert.match(await label("#relation-steps"), /one day before the night on Y/);
      await page.selectOption("#relation-offset", "1");
      assert.match(await label("#relation-steps"), /two days before the night on Y/);
      const forward = await label("#relation-score");
      assert.match(forward, /Pearson r/);
      await page.selectOption("#relation-y", "steps");
      assert.equal(await page.inputValue("#relation-x"), "sleep");
      assert.equal(await page.inputValue("#relation-offset"), "-1");
      assert.equal(await label("#relation-score"), forward);
      assert.match(await label("#relation-steps"), /two days before the night on X/);
      await page.selectOption("#relation-offset", "1");
      assert.match(await label("#relation-steps"), /on the date of the night on X/);
      await page.click("#language");
      assert.match(await label("#relation-steps"), /le jour indiqué.*X/);
      await page.click("#clear");
    });

    await t.test("a variable schedule in one correlation group is distinct from missing readings", async () => {
      await page.goto(viewer.href);
      const rows = [
        "day,sleep_minutes,deep_minutes,hrv_ms,start_hh_mm,end_hh_mm,previous_day_steps,viewer_source",
      ];
      for (let i = 1; i <= 30; i++) {
        const day = "2027-01-" + String(i).padStart(2, "0");
        const hours = i <= 15 ? "23:05,07:05" : i % 2 ? "20:15,04:15" : "03:45,11:45";
        rows.push([day, 420, 65, 45, hours, i <= 15 ? 1000 : 9000, "oura"].join(","));
      }
      await read({ name: "work-schedule.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
      await page.click("#relations summary");
      await page.selectOption("#relation-x", "steps");
      await page.selectOption("#relation-y", "bed");
      const split = page.locator("#relation-split");
      assert.ok(await page.isVisible("#relation-clock-note"));
      assert.deepEqual(await split.locator("small").allTextContents(), ["15 nights", "15 nights"]);
      assert.deepEqual(await split.locator("b").allTextContents(), ["23:05", "Varies"]);
      await page.click("#language");
      assert.deepEqual(await split.locator("b").allTextContents(), ["23:05", "Variable"]);
      assert.deepEqual(await split.locator("small").allTextContents(), ["15 nuits", "15 nuits"]);
    });

    await t.test("the same four Oura CSVs give identical nights inside or outside the ZIP", async () => {
      await page.goto(viewer.href);
      await fit(320);
      const file = (name, csv) => ({ name, mimeType: "text/csv", buffer: Buffer.from(csv) });
      const files = [
        file("DailyActivity.CSV", "day;steps;non_wear_time\n2026-12-31;12345;0\n2027-01-01;0;3600"),
        file("dailyreadiness.csv", "day;score\n2027-01-01;83\n2027-01-02;97"),
        file("SLEEPMODEL.csv", "day;type;total_sleep_duration\n2027-01-01;long_sleep;25200\n2027-01-02;long_sleep;24100"),
        file("dailysleep.csv", "day;score\n2027-01-01;92"),
      ];
      const zip = execFileSync("python3", ["-c", [
        "import sys, zipfile, json",
        "with zipfile.ZipFile(sys.stdout.buffer, 'w', zipfile.ZIP_DEFLATED) as z:",
        "    for name, data in json.load(sys.stdin): z.writestr('App Data/'+name, data)",
      ].join("\n")], { input: JSON.stringify(files.map((f) => [f.name, f.buffer.toString()])) });
      const welcome = page.locator("#welcome");
      await welcome.drop({ files });
      assert.match(await label("#notice"), /Add scores and previous-day steps/);
      assert.ok(await page.isHidden("#results"));
      const choose = page.locator("#choose");
      assert.equal(await choose.getAttribute("aria-describedby"), "format-oura");
      await page.focus("#include-daily");
      await page.keyboard.press("Space");
      assert.ok(await page.isVisible("#format-daily"));
      assert.equal(await choose.getAttribute("aria-describedby"), "format-oura format-daily");
      assert.match(await label("#format-daily"), /sleepmodel\.csv.*dailyactivity\.csv/);
      await fit(320);
      const pending = page.waitForEvent("filechooser");
      await choose.press("Enter");
      const picker = await pending;
      assert.ok(picker.isMultiple());
      await picker.setFiles(files);
      await page.waitForSelector("#results");
      assert.match(await label("#daily-title"), /3 of 3 files matched/);
      assert.match(await label("#daily-files"), /dailysleep\.csv · 1 of 2 nights/);
      await page.click("#night-table summary");
      const csv = (await getDownload(page, "#night-download", root)).bytes;
      assert.match(csv.toString(), /2027-01-01,.*,oura,92,83,12345\n2027-01-02,.*,oura,,97,0\n/);
      await page.click("#clear");
      assert.equal(await page.isChecked("#include-daily"), false);
      assert.equal(await page.locator("#picker").evaluate((input) => input.multiple), false);
      assert.ok(await page.isHidden("#format-daily"));
      assert.equal(await choose.getAttribute("aria-describedby"), "format-oura");
      await page.check("#include-daily");
      await read({ name: "export.zip", mimeType: "application/zip", buffer: zip });
      await page.waitForSelector("#results");
      await page.click("#night-table summary");
      assert.deepEqual((await getDownload(page, "#night-download", root)).bytes, csv);
      await page.click("#clear");
      await fit(1280);
    });

    for (const lang of ["en", "fr"]) {
      await t.test("guide the next file choice after a failed import in " + lang, async () => {
        const start = fileChoices.length;
        await page.goto(viewer.href + "?lang=" + lang);
        const day = "2026-12-31";
        const file = (name, text) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
        const night = file("sleepmodel.csv", "day;type;total_sleep_duration\n" + day + ";long_sleep;25200");
        const score = file("dailysleep.csv", "day;score\n" + day + ";90");
        const steps = file("dailyactivity.csv", "day;steps\n2026-12-30;10101");
        const encrypted = zippedNights();
        // Simulate an encrypted member by setting its flag in the ZIP directory.
        const index = encrypted.buffer.lastIndexOf(Buffer.from("PK\x01\x02"));
        assert.ok(index > 0);
        encrypted.buffer[index + 8] |= 1;
        const broken = { ...encrypted, buffer: encrypted.buffer.subarray(0, 64) };
        const choose = page.locator("#choose");
        async function retry(files, expected) {
          const picker = page.waitForEvent("filechooser");
          await page.keyboard.press("Enter");
          await (await picker).setFiles(files);
          await page.waitForSelector("#notice");
          const message = await label("#notice");
          assert.match(message, expected);
          assert.match(message, /sleepmodel\.csv/);
          assert.doesNotMatch(message, /personal-download|private/);
          assert.equal(await page.evaluate(() => document.activeElement.id), "choose");
          return message;
        }
        await fit(320);
        await choose.focus();
        const password = lang === "fr" ? /mot de passe/ : /password/;
        assert.doesNotMatch(await retry(encrypted, password), /dailysleep\.csv/);
        await page.focus("#include-daily");
        await page.keyboard.press("Space");
        await page.keyboard.press("Tab");
        assert.equal(await page.evaluate(() => document.activeElement.id), "include-burn");
        assert.equal(await page.isChecked("#include-burn"), false);
        await page.keyboard.press("Tab");
        assert.equal(await page.evaluate(() => document.activeElement.id), "reuse-zip");
        assert.equal(await page.isChecked("#reuse-zip"), false);
        await page.keyboard.press("Tab");
        assert.equal(await page.evaluate(() => document.activeElement.id), "choose");
        for (const [files, expected] of [
          [encrypted, password],
          [broken, /incomplete|incomplet/],
          [score, /sleepmodel\.csv/],
          [[score, steps], /sleep file is missing|manque le fichier/],
          [[night, { ...score, name: "dailysleep (1).csv" }], /original names|noms d’origine/],
          [[night, night], /one copy|un seul exemplaire/i],
          [[night, night, score, score, steps], /four|quatre/i],
        ]) {
          const message = await retry(files, expected);
          assert.doesNotMatch(message, /only sleepmodel|\(1\)/);
          assert.match(message, /dailysleep\.csv.*dailyreadiness\.csv.*dailyactivity\.csv/);
          assert.ok(await page.isChecked("#include-daily"));
          await fit(320);
        }
        const opened = page.waitForEvent("filechooser");
        await page.keyboard.press("Enter");
        await (await opened).setFiles([night, score, steps]);
        await page.waitForSelector("#results");
        assert.ok(await page.isHidden("#notice"));
        assert.deepEqual(fileChoices.slice(start), [false, ...Array(8).fill(true)]);
        assert.match(await label("#daily-title"), /2 of 3|2 fichiers sur 3/);
        await page.click("#clear");
        await fit(1280);
      });
    }

    await t.test("a separate CSV warning survives a private copy but never follows a new file", async () => {
      const csv = (name, text) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
      const a = csv("sleepmodel.csv", "day;type;total_sleep_duration;comment\n2026-12-31;long_sleep;26700;PRIVATE-A");
      const b = csv("dailysleep_2026-01-01_2026-12-31.csv", "day;score;comment\n2026-12-31;92;PRIVATE-B");
      for (const lang of ["en", "fr"]) {
        await page.goto(viewer.href + "?lang=" + lang);
        await page.check("#include-daily");
        await read([b, a]);
        await page.waitForSelector("#results");
        for (const direct of [true, false]) {
          assert.ok(await page.isVisible("#csv-origin"));
          await page.click("#export");
          await page.waitForSelector("#save-dialog[open]");
          assert.ok(await page.isVisible("#save-origin"));
          assert.match(await label("#save-origin"), lang === "fr" ? /même export/ : /same export/);
          const file = await getDownload(page, "#save-report", root);
          const raw = Buffer.from(file.bytes.toString().match(privateTemplate)[1], "base64").toString();
          assert.doesNotMatch(raw, /PRIVATE|sleepmodel|dailysleep/);
          assert.equal(JSON.parse(raw).separateCSVs, true);
          if (direct) await page.goto(pathToFileURL(file.path).href);
          else {
            await page.goto(viewer.href + "?lang=" + lang + "#reopen");
            await read({ name: "report.html", mimeType: "text/html", buffer: file.bytes });
          }
          await page.waitForSelector("#stored");
          assert.ok(await page.isVisible("#csv-origin"));
          assert.ok(await page.isHidden("#csv-reuse"));
        }
        await page.click("#clear");
        // Leave the saved-report shortcut before opening a single CSV.
        await page.goto(viewer.href + "?lang=" + lang);
        await read(a);
        await page.waitForSelector("#results");
        assert.ok(await page.isHidden("#csv-origin"));
        await page.click("#export");
        assert.ok(await page.isHidden("#save-origin"));
        const next = await getDownload(page, "#save-report", root);
        const text = Buffer.from(next.bytes.toString().match(privateTemplate)[1], "base64").toString();
        assert.equal(Object.hasOwn(JSON.parse(text), "separateCSVs"), false);
      }
    });

    await t.test("daily CSVs without nights lead to their own table and never stay selected", async () => {
      const csv = (name, text) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
      const score = csv("dailysleep_2026-01-01_2026-12-31.csv", "day;score\n2026-12-31;92");
      const activity = csv("DailyActivity.csv", "day;score;steps\n2026-12-31;87;7201");
      const night = csv("sleepmodel.csv", "day;type;total_sleep_duration\n2026-12-31;long_sleep;26700");
      for (const lang of ["en", "fr"]) {
        await page.goto(viewer.href + "?lang=" + lang);
        await read(score);
        await page.waitForSelector("#daily-only");
        assert.match(await label("#notice"), /sleepmodel\.csv/);
        assert.ok(await page.isHidden("#results"));
        assert.equal(await page.inputValue("#picker"), "");
        await page.focus("#daily-only");
        await page.keyboard.press("Enter");
        await page.waitForSelector("#days-choose");
        assert.equal(await page.inputValue("#days-picker"), "");
        await page.setInputFiles("#days-picker", [score, activity]);
        await page.waitForSelector("#days-count");
        assert.match(await label("#days-excluded"), /same export|même export/);
        assert.match(await label("#days-count"), /1 /);
        await page.keyboard.press("Escape");
        await page.waitForSelector("#days-dialog", { state: "hidden" });
        await page.check("#include-daily");
        await page.check("#reuse-zip");
        await read([activity, score]);
        await page.waitForSelector("#daily-only");
        await read([score, score]);
        await page.waitForSelector("#daily-only", { state: "hidden" });
        assert.match(await label("#notice"), /one copy|un seul exemplaire/i);
        await read([night, score]);
        await page.waitForSelector("#results");
        assert.ok(await page.isVisible("#csv-origin"));
        assert.ok(await page.isVisible("#csv-reuse"));
        assert.ok(await page.isHidden("#current-zip"));
        await page.click("#clear");
        await read(night);
        await page.waitForSelector("#results");
        assert.ok(await page.isHidden("#csv-origin"));
        assert.ok(await page.isHidden("#csv-reuse"));
        await page.click("#clear");
      }
    });

    await t.test("the Oura guide accepts the same file selection by keyboard or drop", async () => {
      const file = (name, text) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
      const night = file("sleepmodel.csv", "day;type;total_sleep_duration\n2026-12-31;long_sleep;25200");
      const score = file("dailyreadiness.csv", "day;score\n2026-12-31;84");
      const files = [score, night];
      const dialog = page.locator("#help-dialog");
      const start = fileChoices.length;
      await page.goto(viewer.href + "?lang=fr#oura-export");
      await dialog.waitFor();
      assert.equal(await dialog.locator("input[type=checkbox]:visible").count(), 1);
      await page.focus("#help-daily");
      await page.keyboard.press("Space");
      assert.match(await dialog.innerText(), /sleepmodel\.csv.*dailyreadiness\.csv/s);
      assert.match(await label("#help-selection"), /Android.*appui long/);
      await fit(320);
      await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => document.activeElement.id), "help-burn");
      assert.equal(await page.isChecked("#help-burn"), false);
      await page.keyboard.press("Space");
      assert.ok(await page.isChecked("#include-burn"));
      await page.keyboard.press("Space");
      assert.ok(!await page.isChecked("#include-burn"));
      await page.keyboard.press("Tab");
      assert.ok(await dialog.locator(".pick").evaluate((button) => document.activeElement === button));
      const opened = page.waitForEvent("filechooser");
      await page.keyboard.press("Enter");
      const picker = await opened;
      assert.ok(picker.isMultiple());
      await picker.setFiles(files);
      await page.waitForSelector("#results");
      assert.match(await label("#daily-files"), /dailyreadiness\.csv · 1 nuit sur 1/);
      await page.click("#clear");
      await page.click("#instructions");
      assert.equal(await page.isChecked("#help-daily"), false);
      await page.check("#help-daily");
      await page.keyboard.press("Escape");
      assert.ok(await page.isChecked("#include-daily"));
      await page.uncheck("#include-daily");
      await page.click("#instructions");
      assert.equal(await page.isChecked("#help-daily"), false);
      await page.check("#help-daily");
      await dialog.drop({ files });
      await page.waitForSelector("#results");
      assert.deepEqual(fileChoices.slice(start), [true]);
      assert.ok(await dialog.isHidden());
      assert.match(await label("#daily-files"), /dailyreadiness\.csv · 1 nuit sur 1/);
      await page.click("#clear");
      await fit(1280);
    });

    await t.test("unpacked CSVs reject mixed selections and keep usable files when a supplement fails", async () => {
      await page.goto(viewer.href + "?lang=fr");
      const csv = (name, body) => ({ name, mimeType: "text/csv", buffer: Buffer.from(body) });
      const data = csv("sleepmodel.csv", "day;type;total_sleep_duration\n2026-12-31;long_sleep;25200");
      const score = csv("dailysleep.csv", "day;score\n2026-12-31;94");
      const bad = csv("dailyactivity.csv", "private-header\nprivate-value");
      const secret = csv("do-not-echo-this-name.csv", "private-name");
      const other = csv("sleepmodel.csv", "day,sleep_minutes,deep_minutes,hrv_ms\n2026-12-31,420,75,42");
      await page.check("#include-daily");
      await fit(320);
      const welcome = page.locator("#welcome");
      for (const files of [[data, score, secret], [data, score, score], [score, bad], [other, score]]) {
        await welcome.drop({ files });
        await page.waitForSelector("#notice");
        assert.match(await label("#notice"), /sleepmodel\.csv/);
        assert.doesNotMatch(await label("#notice"), /do-not-echo|private/);
        assert.ok(await page.isHidden("#results"));
      }
      await welcome.drop({ files: [bad, data, score] });
      await page.waitForSelector("#results");
      assert.ok(await page.isHidden("#notice"));
      assert.match(await label("#daily-files"), /dailysleep\.csv · 1 nuit sur 1/);
      assert.match(await label("#daily-files"), /dailyactivity\.csv · Impossible de lire/);
      assert.match(await label("#daily-files"), /dailyreadiness\.csv · Absent/);
      await page.click("#export");
      const report = await getDownload(page, "#save-report", root);
      assert.doesNotMatch(report.bytes.toString(), /private-header|private-value|do-not-echo|private-name/);
      await page.goto(pathToFileURL(report.path).href);
      await page.waitForSelector("#stored");
      assert.match(await label("#daily-files"), /dailysleep\.csv · 1 nuit sur 1/);
      await page.click("#clear");
      await read(data);
      await page.waitForSelector("#results");
      assert.equal(await page.locator("#metrics button").count(), 1);
      assert.ok(await page.isHidden("#daily-files-box"));
      await fit(1280);
    });

    await t.test("a single night and a single matched file use the singular in both languages", async () => {
      await page.goto(viewer.href);
      const script = [
        "import sys, zipfile",
        "with zipfile.ZipFile(sys.stdout.buffer,'w') as z:",
        "    z.writestr('sleepmodel.csv','day;type;total_sleep_duration\\n2026-12-31;long_sleep;23000\\n2027-01-01;long_sleep;25000\\n2027-01-02;long_sleep;24000')",
        "    z.writestr('dailysleep.csv','day;score\\n2026-12-31;83\\n2027-01-01;92')",
      ].join("\n");
      await page.check("#include-daily");
      await read({
        name: "new-year.zip",
        mimeType: "application/zip",
        buffer: execFileSync("python3", ["-c", script]),
      });
      await page.waitForSelector("#daily-title");
      await page.click("#language");
      assert.match(await label("#daily-title"), /1 fichier sur 3/);
      assert.match(await label("#daily-files"), /1 nuit sur 2/);
      await page.selectOption("#year", "2026");
      await page.click("#language");
      assert.equal(await label("#daily-files li:first-child"), "dailysleep.csv · 1 of 1 night");
    });

    await t.test("the Oura ZIP option adds only matching days and leaves the original file private", async () => {
      await page.goto(viewer.href);
      const script = [
        "import sys, zipfile, datetime",
        "def day(i): return (datetime.date(2024,1,1) + datetime.timedelta(days=i)).isoformat()",
        "with zipfile.ZipFile(sys.stdout.buffer,'w',compression=zipfile.ZIP_DEFLATED) as z:",
        "    z.writestr('App Data/sleepmodel.csv','day;type;total_sleep_duration\\n'+''.join(f'{day(i)};long_sleep;{22000+i*60}\\n' for i in range(20)))",
        "    z.writestr('App Data/dailysleep.csv','day;score;private\\n'+''.join(f'{day(i)};{60+i};secret-note\\n' for i in range(22))+f'{day(1)};44;private\\n')",
        "    z.writestr('App Data/dailyreadiness.csv','day;unknown\\nsecret-field;33\\n')",
        "    z.writestr('App Data/dailyactivity.csv','steps;day;non_wear_time\\n'+''.join(f'{i*800};{day(i-1)};3600\\n' for i in range(20) if i!=12))",
        "    z.writestr('Elsewhere/dailyreadiness.csv','day;score\\n2024-01-01;95\\n')",
      ].join("\n");
      const input = {
        name: "private-file.zip",
        mimeType: "application/zip",
        buffer: execFileSync("python3", ["-c", script]),
      };
      assert.equal(await page.isChecked("#include-daily"), false);
      await read(input);
      await page.waitForSelector("#results");
      assert.equal(await page.isVisible("#daily-files-box"), false);
      assert.equal(await page.locator("#metrics button").count(), 1);
      await page.click("#clear");
      await page.check("#include-daily");
      await read(input);
      await page.waitForSelector("#daily-files-box");
      assert.equal(await label("#daily-title"), "Daily readings in 2024 · 2 of 3 files matched");
      await page.click("#daily-title");
      assert.match(await label("#daily-files"), /dailysleep\.csv · 19 of 20 nights · Conflicting dates · 1/);
      assert.match(await label("#daily-files"), /dailyreadiness\.csv · Could not read/);
      assert.match(await label("#daily-files"), /dailyactivity\.csv · 19 of 20 nights/);
      assert.equal(await page.locator("#metrics button").count(), 3);
      await page.getByRole("button", { name: "Previous day’s steps", exact: true }).click();
      assert.match(await label("#center-value"), /7,200 steps/);
      await page.click("#relations summary");
      await page.waitForSelector("#relation-plot canvas");
      assert.equal(await page.inputValue("#relation-x"), "steps");
      assert.equal(await page.inputValue("#relation-y"), "sleep");
      assert.match(await label("#relation-count"), /19 of 20/);
      assert.match(await label("#relation-score"), /\+1\.00/);
      assert.ok(await page.isVisible("#relation-steps"));
      await page.selectOption("#relation-y", "sleepScore");
      assert.ok(await page.isVisible("#relation-scores"));
      assert.match(await label("#relation-count"), /18 of 20/);
      const pairs = await getDownload(page, "#relation-download", root);
      assert.match(
        pairs.bytes.toString(),
        /^day,previous_day_steps,sleep_score\n2024-01-01,0,60\n2024-01-03,1600,62\n/,
      );
      await page.click("#night-table summary");
      const csv = await getDownload(page, "#night-download", root);
      assert.match(
        csv.bytes.toString(),
        /viewer_source,sleep_score,previous_day_steps\n2024-01-01,.*,oura,60,0\n/,
      );
      assert.equal(await page.locator("#night-table tbody tr").count(), 20);
      await fit(320);
      await page.click("#language");
      assert.match(await label("#daily-title"), /2 fichiers sur 3/);
      await fit(390);
      await page.click("#export");
      assert.ok(await page.isVisible("#save-daily"));
      const file = await getDownload(page, "#save-report", root);
      const raw = Buffer.from(file.bytes.toString().match(privateTemplate)[1], "base64").toString();
      assert.doesNotMatch(raw, /secret-note|private-file|secret-field|Elsewhere|App Data/);
      assert.equal(JSON.parse(raw).nights.length, 20);
      await page.goto(pathToFileURL(file.path).href);
      await page.waitForSelector("#stored");
      assert.match(await label("#center-value"), /7\s200 pas/);
      assert.equal(await page.inputValue("#relation-y"), "sleepScore");
      assert.match(await label("#daily-files"), /dailyactivity\.csv · 19 nuits sur 20/);
      await page.click("#clear");
      assert.equal(await page.isChecked("#include-daily"), false);
      assert.equal(await label("#daily-files"), "");
      await read(csv.path);
      await page.waitForSelector("#results");
      assert.ok(await page.isVisible("#daily-note"));
      await page.click("#night-table summary");
      assert.deepEqual((await getDownload(page, "#night-download", root)).bytes, csv.bytes);
      await page.click("#clear");
      await page.check("#include-daily");
      await read({
        name: "night.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("day,type,total_sleep_duration\n2024-01-01,long_sleep,25500"),
      });
      await page.waitForSelector("#daily-zip");
      assert.equal(await page.locator("#metrics button").count(), 1);
      await page.click("#clear");
      await fit(1280);
    });

    await t.test("a shortened Oura rewrite without a clear winner marks the date", async () => {
      await page.goto(viewer.href);
      const record = (end, created) =>
        '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Oura" startDate="2024-01-04 22:00:00 -0500" endDate="2024-01-05 ' +
        end +
        ':00 -0500" creationDate="2024-01-05 ' +
        created +
        ':00 -0500" value="HKCategoryValueSleepAnalysisAsleepCore"/>';
      const xml = "<HealthData>" + record("06:30", "06:45") + record("04:59", "08:00") + "</HealthData>";
      await page.click("#apple-start");
      await page
        .locator("#apple-file")
        .setInputFiles({ name: "records.xml", mimeType: "application/xml", buffer: Buffer.from(xml) });
      await page.waitForSelector("#apple-source");
      await page.click("#apple-show");
      await page.waitForSelector("#apple-report");
      assert.match(await label("#apple-report"), /Check the marked dates/);
      await page.click("#night-table summary");
      await page.waitForSelector("#night-table tbody small");
      assert.equal(await label("#night-table tbody th"), "2024-01-05Check versions");
    });

    await t.test("a single afternoon sleep points to the date to check, without excluding it", async () => {
      await page.goto(viewer.href);
      const rows = ["day,sleep_minutes,deep_minutes,hrv_ms,end_hh_mm,viewer_source"];
      for (let i = 1; i <= 28; i++) {
        const day = "2024-01-" + String(i).padStart(2, "0");
        rows.push([day, 360 + i, "", "", i === 8 ? "17:45" : i % 2 ? "05:08" : "08:00", "oura"].join(","));
      }
      await read({ name: "nights.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
      await page.click("#relations summary");
      await page.waitForSelector("#relation-plot canvas");
      assert.match(await label("#relation-count"), /28 of 28/);
      assert.match(await label("#relation-description"), /Check these readings · Jan 8 · Wake-up 17:45/);
      assert.match(await label("#relation-description"), /at least 12 hours/);
      assert.doesNotMatch(await label("#relation-description"), /Try one month/);
    });

    await t.test("a shift change with incompatible directions stays neutral on screen and on the detailed poster", async () => {
      await page.goto(viewer.href);
      const rows = ["day,sleep_minutes,start_hh_mm,end_hh_mm,viewer_source"];
      for (const [year, times] of [[2025, "22:00,06:00"], [2026, "09:30,18:30"]]) {
        for (let i = 1; i <= 5; i++) rows.push(year + "-02-0" + i + ",420," + times + ",oura");
      }
      await read({ name: "nights.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
      await page.locator("#print").evaluate(canvas => {
        const ctx = canvas.getContext("2d"), draw = ctx.fillText.bind(ctx);
        window.drawn = [];
        ctx.fillText = (line, ...args) => { window.drawn.push(line); draw(line, ...args); };
      });
      for (const [name, message] of [["Bedtime", "Unclear direction"], ["Lever", "Sens incertain"]]) {
        if (name === "Lever") {
          await page.click("#language");
          await page.uncheck("#matched");
        }
        await page.getByRole("button", { name, exact: true }).click();
        assert.equal(await page.inputValue("#baseline"), "2025");
        assert.equal(await label("#change"), message);
        assert.match(await label("#range-note"), /conflicting directions|sens incompatibles/);
        await page.click("#poster");
        assert.ok(!(await label("#poster-warning")).includes("2025"));
        await page.evaluate(() => { window.drawn.length = 0; });
        await page.check("#detailed");
        const line = (await page.evaluate(() => window.drawn)).find(s => s.includes(message));
        assert.ok(line && (await label("#poster-warning")).includes(line));
        assert.match(line, name === "Lever" ? /18:30 . 06:00/ : /09:30 . 22:00/);
        await page.keyboard.press("Escape");
      }
    });
    await t.test("opposite clock times have no earlier or later direction, even after swapping years", async () => {
      await page.goto(viewer.href);
      const rows = ["day,sleep_minutes,deep_minutes,hrv_ms,start_hh_mm,end_hh_mm,viewer_source"];
      for (const year of [2026, 2027]) {
        for (let d = 1; d <= 21; d++) {
          const day = new Date(Date.UTC(year, 0, d));
          const weekend = [0, 6].includes(day.getUTCDay());
          const times = weekend === (year === 2026) ? "22:00,06:00" : "10:00,18:00";
          rows.push(day.toISOString().slice(0, 10) + ",420,,," + times + ",oura");
        }
      }
      await read({ name: "nights.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
      await page.getByRole("button", { name: "Bedtime", exact: true }).click();
      assert.equal(await label("#center-value"), "22:00");
      assert.equal(await label("#change"), "12 hours apart");
      assert.equal(await label("#week-change"), "12 hours apart");
      await page.selectOption("#year", "2026");
      assert.equal(await label("#center-value"), "10:00");
      assert.equal(await label("#change"), "12 hours apart");
      await page.click("#language");
      await page.getByRole("button", { name: "Lever", exact: true }).click();
      assert.equal(await label("#change"), "12 h d’écart");
      assert.equal(await label("#week-change"), "12 h d’écart");
    });

    await t.test("reports start at the last measured year, including New Year and leap day", async () => {
      await page.goto(viewer.href);
      for (const through of ["2026-12-26", "2027-01-01", "2027-01-05", "2028-02-29", "2029-01-01"]) {
        const { buffer, year, count, paired } = sleepYearExample(through);
        await read({ name: "sleepmodel.csv", mimeType: "text/csv", buffer });
        await page.waitForSelector("#results");
        assert.deepEqual(await page.locator("#year option").allTextContents(), [String(year), String(year - 1)]);
        assert.equal(await page.inputValue("#year"), through.slice(0, 4));
        // A single month opens at its first available night. A full-year view
        // starts the date picker at the latest reading. The table must reach
        // the last measured date in either case.
        const january = through.slice(5, 7) === "01";
        assert.equal(await page.inputValue("#scope"), january ? "0" : "-1");
        assert.equal(await page.inputValue("#date"), january ? year + "-01-01" : through);
        assert.equal(await page.inputValue("#baseline"), paired < 5 ? "history" : String(year - 1));
        if (paired >= 5) {
          assert.ok(await page.isChecked("#matched"));
          assert.deepEqual(await groups(), [paired + " nights", paired + " nights"]);
        }
        if (through === "2026-12-26") {
          // The dates, medians and paired sample behind the README screenshot.
          assert.equal(await label("#coverage"), "Jan 1 – Dec 26 · 318 of 360 nights measured");
          assert.deepEqual(await groups(), ["290 nights", "290 nights"]);
          assert.deepEqual(await page.locator("#periods b").allTextContents(), ["6 h 48", "7 h 18"]);
          assert.equal(await label("#change"), "30 min longer");
          // The correlation screenshot uses all measured nights, including dates
          // without a match in the previous year. Equal wake times stay together.
          await page.click("#relations summary");
          await page.selectOption("#relation-x", "wake");
          assert.match(await label("#relation-count"), /318 of 318/);
          assert.match(await label("#relation-score"), /\+0\.73/);
          assert.deepEqual(await page.locator("#relation-split b").allTextContents(), ["6 h 53", "7 h 39"]);
          assert.deepEqual(await page.locator("#relation-split small").allTextContents(), ["158 nights", "160 nights"]);
          await checkCaptions(page, { through, year, count, paired });
          await page.click("#relations summary");
        }
        await page.click("#night-table summary");
        await page.locator("#night-table tbody tr").last().waitFor();
        assert.equal(await page.locator("#night-table tbody tr").count(), count);
        assert.equal(await page.locator("#night-table tbody th").last().textContent(), through);
        await page.click("#clear");
      }
    });

    await t.test("the date field opens the requested year and arrows cross New Year", async () => {
      await page.goto(viewer.href);
      await read({
        name: "sleepmodel.csv", mimeType: "text/csv",
        buffer: Buffer.from([
          "day,type,total_sleep_duration,light_sleep_duration,deep_sleep_duration,rem_sleep_duration",
          "2024-02-29,long_sleep,18000,,,",
          "2026-03-03,long_sleep,25200,12600,5400,7200",
          "2026-12-31,long_sleep,23400,,,",
          "2027-01-01,long_sleep,27000,,,",
          "2027-03-03,long_sleep,28800,,,",
        ].join("\n")),
      });
      const date = page.locator("#date");
      await date.waitFor();
      assert.equal(await page.inputValue("#year"), "2027");
      const chooseDay = async (day) => {
        await date.focus();
        await date.fill(day);
        await date.dispatchEvent("change");
      };
      if (engine === "chromium") {
        await page.locator("#back").focus();
        await page.keyboard.press("Tab");
        await page.keyboard.type("03032026");
      } else await chooseDay("2026-03-03");
      assert.equal(await page.inputValue("#year"), "2026");
      assert.match(await label("#selected"), /^Mar 3, 2026 .*7 h 00/);
      assert.equal(await page.evaluate(() => document.activeElement.id), "date");
      await date.blur();
      assert.equal(await date.inputValue(), "2026-03-03");
      assert.equal(await date.getAttribute("min"), "2024-01-01");
      assert.equal(await date.getAttribute("max"), "2027-12-31");
      assert.match(await label("#night-stages"), /Mar 3, 2026/);
      await page.selectOption("#scope", "2");
      await chooseDay("2027-01-01");
      await page.locator("#back").press("Enter");
      assert.equal(await date.inputValue(), "2026-12-31");
      assert.equal(await page.inputValue("#scope"), "11");
      assert.match(await label("#selected"), /Dec 31, 2026 .*6 h 30/);
      await page.locator("#next").press("Enter");
      assert.equal(await date.inputValue(), "2027-01-01");
      assert.equal(await page.inputValue("#scope"), "0");
      assert.match(await label("#selected"), /Jan 1, 2027 .*7 h 30/);
      await chooseDay("2026-01-01");
      assert.match(await label("#selected"), /Jan 1, 2026 .*No reading/);
      assert.ok(await page.isDisabled("#back")); // No 2025 to step into.
      await chooseDay("2025-03-03");
      await date.blur();
      assert.match(await label("#selected"), /No nights .*2025/);
      assert.doesNotMatch(await label("#center-label"), /Jan 1/);
      assert.equal(await date.getAttribute("aria-invalid"), "true");
      assert.ok(await page.isHidden("#night-stages"));
      assert.ok(await page.isHidden("#open-trace"));
      await chooseDay("2024-02-29");
      assert.match(await label("#selected"), /Feb 29, 2024 .*5 h 00/);
      assert.equal(await date.getAttribute("aria-invalid"), null);
      await page.click("#language");
      await chooseDay("2023-02-28");
      await date.blur();
      assert.match(await label("#selected"), /Aucune nuit .*2023/);
      await page.click("#reset-view");
      assert.equal(await date.inputValue(), "2024-02-29");
      assert.equal(await date.getAttribute("aria-invalid"), null);
      await page.click("#night-table summary");
      assert.ok(await page.getByRole("region", { name: "Consulter les relevés par nuit" }).isVisible());
      await page.click("#clear");
      assert.equal(await date.inputValue(), "");
    });

    await t.test("typing a leading zero does not move the day or reset an unfinished date", async () => {
      await page.goto(viewer.href);
      await read({ name: "sleepmodel.csv", mimeType: "text/csv", buffer: sleepYearExample("2026-12-26").buffer });
      const date = page.locator("#date");
      await date.waitFor();
      if (engine === "chromium") {
        // Same day and month in both regional orders. Chromium fires change while typing 0.
        await page.locator("#back").focus();
        await page.keyboard.press("Tab");
        await page.keyboard.type("03032026");
        await page.keyboard.press("Enter");
        assert.equal(await date.inputValue(), "2026-03-03");
        assert.match(await label("#selected"), /Mar 3, 2026/);
      }
      await date.focus();
      await date.fill("2026-03-17");
      await date.dispatchEvent("change");
      for (const partial of ["", "0002-03-17"]) {
        await date.fill(partial);
        await date.dispatchEvent("change");
        assert.equal(await date.inputValue(), partial);
        assert.match(await label("#selected"), /Mar 17, 2026/);
        await date.blur();
        assert.equal(await date.inputValue(), "2026-03-17");
        await date.focus();
      }
      for (const [start, action, expected] of [
        ["2025-01-02", "back", "2025-01-01"],
        ["2026-12-30", "next", "2026-12-31"],
        ["2026-03-03", "reset-view", "2026-12-26"],
      ]) {
        await date.fill(start);
        await date.dispatchEvent("change");
        await page.locator("#" + action).press("Enter");
        assert.ok(await page.isDisabled("#" + action));
        assert.equal(await date.inputValue(), expected);
        assert.equal(await page.evaluate(() => document.activeElement.id), "date");
      }
      await page.click("#clear");
    });

    await t.test("keyboard focus stays visible after a month selection and after clearing a file", async () => {
      await page.goto(viewer.href);
      await page.setViewportSize({ width: 390, height: 760 });
      await read({ name: "sleepmodel.csv", mimeType: "text/csv", buffer: sleepYearExample("2026-12-26").buffer });
      const visibleFocus = (target) =>
        target.evaluate((node) => {
          const rect = node.getBoundingClientRect();
          return document.activeElement === node && rect.top >= 0 && rect.bottom <= innerHeight;
        });
      const july = page.locator("#months button").nth(6);
      await july.scrollIntoViewIfNeeded();
      await july.press("Enter");
      assert.equal(await page.inputValue("#scope"), "6");
      assert.ok(await visibleFocus(july), "the selected month should stay in view for keyboard users");
      await page.keyboard.press("Tab");
      assert.ok(await visibleFocus(page.locator("#months button").nth(7)));

      await july.tap();
      assert.equal(await page.inputValue("#scope"), "-1");
      assert.ok(
        await page.locator("#dial").evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return rect.top >= -1 && rect.bottom <= innerHeight;
        }),
      );
      await page.setViewportSize({ width: 852, height: 320 });
      await page.locator("#clear").press("Enter");
      assert.equal(await visibleFocus(page.locator("#choose")), true, "a second file can be opened in landscape");
    });

    await t.test("a sparse metric does not zoom a full sleep year to its last month", async () => {
      await page.goto(viewer.href);
      const rows = ["day,sleep_minutes,deep_minutes,hrv_ms"];
      for (let m = 1; m <= 12; m++) {
        rows.push(`2025-${String(m).padStart(2, "0")}-05,${m === 12 ? "360,60,42" : "480,60,"}`);
      }
      rows.push("2026-01-05,480,60,45");
      await read({ name: "nights.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
      await page.locator("#metrics").getByText("HRV", { exact: true }).click();
      await page.selectOption("#year", "2025");
      await page.locator("#metrics").getByText("Time asleep", { exact: true }).click();
      assert.equal(await page.inputValue("#scope"), "-1");
      assert.equal(await label("#center-value"), "8 h 00");
      await page.selectOption("#scope", "11");
      await page.locator("#metrics").getByText("HRV", { exact: true }).click();
      await page.locator("#metrics").getByText("Time asleep", { exact: true }).click();
      assert.equal(await label("#center-value"), "6 h 00", "keep an explicit month selection");
    });

    await t.test("a closed relationship panel keeps its axes and month without reopening", async () => {
      await page.goto(viewer.href);
      await read({ name: "sleepmodel.csv", mimeType: "text/csv", buffer: sleepYearExample("2026-12-26").buffer });
      await page.click("#relations summary");
      await page.selectOption("#relation-x", "hrv");
      await page.selectOption("#relation-y", "deep");
      await page.selectOption("#relation-month", "9");
      await page.click("#relations summary");
      await page.click("#language");
      const state = () => page.evaluate(() => [
        document.querySelector("#relations").open,
        ...["x", "y", "month"].map((field) => document.querySelector("#relation-" + field).value),
      ]);
      const expected = [false, "hrv", "deep", "9"];
      assert.deepEqual(await state(), expected);
      await page.click("#export");
      const report = await getDownload(page, "#save-report", root);
      await page.goto(pathToFileURL(report.path).href);
      await page.waitForSelector("#results");
      assert.deepEqual(await state(), expected);
      await page.click("#relations summary");
      await page.waitForSelector("#relation-plot canvas");
      assert.deepEqual(await state(), [true, ...expected.slice(1)]);
    });

    await t.test("French empty months use the singular", async () => {
      await page.goto(viewer.href);
      await page.click("#language");
      await read({
        name: "sleepmodel.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("day,type,total_sleep_duration\n2026-04-01,long_sleep,25200\n"),
      });
      await page.waitForSelector("#months button");
      assert.match(await page.locator("#months button").first().getAttribute("title"), /0 nuit$/);
    });

    await t.test("a detailed poster names the dates and medians behind a reversed year comparison", async () => {
      await page.goto(viewer.href + "?lang=en#compare-years");
      // The ring recorded longer nights only on the ten dates absent in 2026.
      const nights = ["day,type,total_sleep_duration"];
      for (let day = 5; day <= 19; day++) {
        const date = "-01-" + String(day).padStart(2, "0");
        nights.push("2025" + date + ",long_sleep," + (day < 10 ? 25200 : 32400));
        if (day < 10) nights.push("2026" + date + ",long_sleep,27000");
      }
      nights.push("2026-01-25,long_sleep,27000");
      await read({ name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(nights.join("\n")) });
      await page.waitForSelector("#baseline");
      await page.locator("#print").evaluate((canvas) => {
        const ctx = canvas.getContext("2d");
        const draw = ctx.fillText.bind(ctx);
        window.summaryLines = [];
        ctx.fillText = (value, x, y) => {
          if (y >= 770 && y <= 820) window.summaryLines.push(value);
          draw(value, x, y);
        };
      });
      for (const matched of [true, false]) {
        if (!matched) {
          await page.uncheck("#matched");
          await page.click("#language");
        }
        await page.click("#poster");
        assert.doesNotMatch(await label("#poster-warning"), /2025|2026/);
        await page.evaluate(() => { window.summaryLines.length = 0; });
        await page.check("#detailed");
        const expected = matched ? [
          "2026 / 2025 · 5 matching dates",
          "Medians 7 h 30 / 7 h 00 · 30 min longer",
        ] : [
          "2026 (6 nuits) / 2025 (15 nuits) · Dates non appariées",
          "Médianes 7 h 30 / 9 h 00 · 1 h 30 de moins",
        ];
        assert.deepEqual(await page.evaluate(() => window.summaryLines), expected);
        for (const line of expected) assert.ok((await label("#poster-warning")).includes(line));
        await page.uncheck("#detailed");
        assert.doesNotMatch(await label("#poster-warning"), /2025|2026/);
        await page.keyboard.press("Escape");
      }
    });
    await t.test("poster text fits without compression and zooming leaves the PNG unchanged", async () => {
      await page.goto(viewer.href);
      await page.setViewportSize({ width: 320, height: 568 });
      await page.click("#language");
      const rows = ["day,type,total_sleep_duration"];
      for (let i = 1; i <= 10; i++) {
        rows.push(`2026-03-${String(i).padStart(2, "0")},long_sleep,${i <= 5 ? 28800 : 25200}`);
      }
      await read({ name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
      await page.evaluate(() => {
        const canvas = document.querySelector("#print");
        const ctx = canvas.getContext("2d");
        const original = ctx.fillText.bind(ctx);
        window.posterText = [];
        ctx.fillText = (value, x, y, max) => {
          const width = ctx.measureText(value).width;
          window.posterText.push({ value, width, max, center: x === 400 && y > 395 && y < 590 });
          return max == null ? original(value, x, y) : original(value, x, y, max);
        };
      });
      await page.click("#poster");
      await page.check("#detailed");
      const lines = await page.evaluate(() => window.posterText);
      assert.ok(lines.some((line) => line.value.includes("2026")));
      assert.deepEqual(lines.filter((line) => line.width > line.max), [], "no compressed canvas labels");
      const normal = await page.locator("#print").boundingBox();
      const before = await getDownload(page, "#save-poster", root);
      await page.locator("#zoom-poster").tap();
      const frame = page.locator("#print-frame");
      assert.ok(await frame.evaluate((p) => p.scrollTop > 0 && p.scrollLeft > 0));
      const available = await frame.evaluate((p) => p.clientWidth);
      assert.ok(lines.some((line) => line.center && line.value.includes("Médiane")));
      assert.deepEqual(lines.filter((line) => line.center && line.width > available), []);
      const zoomed = await page.locator("#print").boundingBox();
      assert.ok(zoomed.width >= normal.width * 2);
      const after = await getDownload(page, "#save-poster", root);
      assert.ok(before.bytes.equals(after.bytes));
      await page.locator("#zoom-poster").press("Enter");
      assert.equal((await page.locator("#print").boundingBox()).width, normal.width);
      await page.click("#zoom-poster");
      await page.click("#poster-dialog .close");
      await page.click("#poster");
      assert.equal(await page.getAttribute("#zoom-poster", "aria-pressed"), "false");
      assert.equal(await page.isChecked("#detailed"), false);
      await page.click("#poster-dialog .close");
      await page.click("#clear");
    });

    await t.test("enlarged French text fits offline with browser storage disabled", async () => {
      const small = await context.newPage();
      try {
        await small.setViewportSize({ width: 320, height: 640 });
        await small.addInitScript(() => {
          window.storageAttempts = [];
          for (const name of ["localStorage", "sessionStorage", "indexedDB", "caches"]) {
            Object.defineProperty(window, name, {
              get() {
                window.storageAttempts.push(name);
                throw new DOMException("Storage is disabled", "SecurityError");
              },
            });
          }
        });
        await small.goto(viewer.href + "?lang=fr");
        const overflow = () =>
          small.evaluate(() => {
            const root = document.querySelector("dialog[open]") || document.documentElement;
            return root.scrollWidth - root.clientWidth;
          });
        await small.evaluate(() => (document.documentElement.style.fontSize = "200%"));
        assert.equal(await overflow(), 0, "opening screen");
        await small.setInputFiles("#picker", {
          name: "sleepmodel.csv",
          mimeType: "text/csv",
          buffer: sleepYearExample("2026-12-26").buffer,
        });
        await small.waitForSelector("#results");
        assert.equal(await small.inputValue("#year"), "2026");
        assert.match(await small.innerText("#coverage"), /318/);
        await small.getByRole("button", { name: "Sommeil profond", exact: true }).click();
        await small.selectOption("#scope", "8");
        const circle = await small.locator("#wheel").boundingBox();
        const value = await small.locator("#center-value").boundingBox();
        assert.ok(Math.abs(circle.width - circle.height) < 1);
        assert.ok(Math.abs(value.y + value.height / 2 - circle.y - circle.height / 2) < 1);
        const heading = await small.locator("#center-label").boundingBox();
        const caption = await small.locator("#center-caption").boundingBox();
        assert.ok(heading.y + heading.height <= circle.y + 1 && caption.y >= circle.y + circle.height - 1);
        await small.locator("#relations summary").press("Enter");
        await small.waitForSelector("#relation-plot canvas");
        assert.equal(await overflow(), 0, "report and correlations");
        for (const id of ["poster", "export"]) {
          await small.locator("#" + id).press("Enter");
          await small.waitForSelector("dialog[open]");
          assert.equal(await overflow(), 0, id);
          await small.keyboard.press("Escape");
        }
        await small.locator("#clear").press("Enter");
        await small.waitForSelector("#choose");
        assert.deepEqual(await small.evaluate(() => window.storageAttempts), []);
      } finally {
        await small.close();
      }
    });

    await t.test("forced colors keep the monthly bars, selection and chart key visible", async () => {
      const highContrast = await context.newPage();
      try {
        await highContrast.goto(viewer.href);
        await highContrast.locator("#picker").setInputFiles({
          name: "sleepmodel.csv",
          mimeType: "text/csv",
          buffer: sleepYearExample("2026-12-26").buffer,
        });
        await highContrast.locator("#months button").nth(5).press("Enter");
        for (const colorScheme of ["light", "dark"]) {
          await highContrast.emulateMedia({ forcedColors: "active", colorScheme });
          const months = highContrast.locator("#months");
          const image = await months.screenshot({ animations: "disabled", scale: "css" });
          // Test the rendered bars. A height and a background in the stylesheet
          // do not guarantee a visible mark after the browser replaces colors.
          const visible = await months.evaluate(async (panel, png) => {
            const img = new Image();
            img.src = "data:image/png;base64," + png;
            await img.decode();
            const canvas = document.createElement("canvas");
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0);
            const origin = panel.getBoundingClientRect();
            const pixel = (x, y) => ctx.getImageData(x, y, 1, 1).data.slice(0, 3).join();
            return [...panel.querySelectorAll("i")].filter((bar) => {
              const rect = bar.getBoundingClientRect();
              const x = rect.left - origin.left + rect.width / 2;
              const y = rect.top - origin.top;
              return pixel(x, y + rect.height / 2) !== pixel(x, y - 3);
            }).length;
          }, image.toString("base64"));
          assert.equal(visible, 12, colorScheme);
          const style = (selector, property) =>
            highContrast.locator(selector).evaluate((e, key) => getComputedStyle(e)[key], property);
          for (const selector of ['#months [aria-pressed="true"] span', '#metrics [aria-pressed="true"]']) {
            assert.equal(await style(selector, "textDecorationLine"), "underline");
          }
          assert.notEqual(await style(".gradient", "backgroundImage"), "none");
          assert.match(await style("#wheel", "backgroundColor"), /^rgb\(/, "Opaque backing for the dial labels");
        }
      } finally {
        await highContrast.close();
      }
    });

    await t.test("every step stayed offline and avoided browser storage", async () => {
      assert.deepEqual(network, []);
      assert.deepEqual(errors, []);
      assert.deepEqual(await context.storageState({ indexedDB: true }), { cookies: [], origins: [] });
    });
  });
}
