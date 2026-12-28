// Opt-in because the temporary files take about 4 GiB. No account, server or personal input.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, statfs } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, firefox, webkit } from "playwright";

const viewer = new URL("../streamlit/year/index.html", import.meta.url);
const fixtures = fileURLToPath(new URL("year_limit_fixtures.py", import.meta.url));
const browsers = new Map([["chromium", chromium], ["firefox", firefox], ["webkit", webkit]]);
const engines = (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",");
for (const engine of engines) assert.ok(browsers.has(engine), "Unknown browser: " + engine);

async function verify(page, folder) {
  const requests = [];
  const errors = [];
  page.on("request", (r) => {
    if (/^https?:/.test(r.url())) requests.push(r.url());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(180000);
  await page.goto(viewer.href);
  const pick = (id, name) => page.locator(id).setInputFiles(join(folder, name));
  const health = (name) => pick("#apple-file", name);
  const open = () => page.click("#apple-start");
  const result = async (median, count) => {
    await page.waitForSelector("#results");
    assert.equal(await page.inputValue("#year"), "2026");
    assert.equal(await page.textContent("#center-value"), median);
    await page.click("#night-table summary");
    const rows = page.locator("#night-table tbody tr");
    await rows.first().waitFor();
    assert.equal(await rows.count(), count);
  };
  const clear = async () => {
    await page.click("#clear");
    await page.waitForSelector("#welcome");
  };

  async function twoNights(file) {
    await health(file);
    await page.click("#apple-show");
    await result("7 h 30", 2);
    const dates = await page.locator("#night-table tbody th").allTextContents();
    assert.deepEqual(dates.sort(), ["2026-12-25", "2026-12-26"]);
    await clear();
  }

  for (const [file, limit] of [["oversize.xml", /3 GiB/], ["large-health.zip", /3 GiB/], ["extra.xml", /two million/]]) {
    await open();
    await health(file);
    await page.waitForSelector("#apple-error");
    assert.match(await page.textContent("#apple-error"), limit);
    await twoNights("small.xml");
  }
  for (const file of ["export.xml", "export.zip"]) {
    await open();
    await health(file);
    await page.waitForFunction(() => document.getElementById("apple-progress").value > 1);
    await page.click("#apple-stop");
    await page.waitForSelector("#apple-dialog", { state: "hidden" });
    await open();
    await twoNights("small.xml");
    await open();
    await twoNights(file);
  }
  await open();
  await health("many.xml");
  await page.click("#apple-show");
  await result("8 h 00", 360);
  assert.equal(await page.locator("#year option").count(), 6);
  await clear();

  for (const file of ["oversize.csv", "oversize.zip"]) {
    await page.reload();
    await pick("#picker", file);
    await page.waitForSelector("#notice");
    assert.match(await page.textContent("#notice"), /64 MiB/);
    assert.equal(await page.isVisible("#results"), false);
  }
  const unpacked = ["dailyactivity.csv", "sleepmodel.csv", "dailysleep.csv", "dailyreadiness.csv"];
  for (const [selection, matched] of [
    [["sleepmodel.csv"], 0],
    [["daily.zip"], 3],
    [["partial.zip"], 2],
    [unpacked, 3],
  ]) {
    const daily = matched > 0;
    if (daily) await page.check("#include-daily");
    await page.locator("#picker").setInputFiles(selection.map((name) => join(folder, name)));
    await result("7 h 30", 360);
    assert.equal(await page.locator("#year option").count(), 11);
    if (daily) {
      assert.ok((await page.textContent("#daily-title")).includes(matched + " of 3 files matched"));
    }
    const [download] = await Promise.all([page.waitForEvent("download"), page.click("#night-download")]);
    const parts = [];
    for await (const chunk of await download.createReadStream()) parts.push(chunk);
    const [header, ...lines] = Buffer.concat(parts).toString().trimEnd().split("\n");
    const names = header.split(",");
    assert.equal(lines.length, 360);
    for (const [i, line] of lines.entries()) {
      const values = line.split(",");
      assert.equal(values.length, names.length);
      const row = Object.fromEntries(names.map((name, j) => [name, values[j]]));
      const index = 4000 - 360 + i;
      assert.equal(row.day, new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10));
      assert.equal(row.sleep_minutes, "450");
      assert.equal(row.deep_minutes, "90");
      assert.equal(row.hrv_ms, "55");
      assert.equal(row.sleep_score, daily ? String(82 + (index % 10)) : undefined);
      assert.equal(row.readiness_score, matched === 3 ? String(70 + (index % 5)) : undefined);
      assert.equal(row.previous_day_steps, daily ? String(5000 + index) : undefined);
    }
    await clear();
  }
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
}

const free = await statfs(tmpdir());
assert.ok(free.bavail * free.bsize >= 5 * 1024 ** 3, "Allow 5 GiB of space in the temporary directory.");
const root = await mkdtemp(join(tmpdir(), "year-limits-"));
try {
  const folder = join(root, "input");
  execFileSync("python3", [fixtures, folder], { stdio: "inherit" });
  for (const engine of engines) {
    const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/opt/google/chrome/chrome";
    const browser = await browsers.get(engine).launch({
      headless: true,
      executablePath: engine === "chromium" && existsSync(chrome) ? chrome : undefined,
    });
    try {
      const page = await browser.newPage({ locale: "en-CA", timezoneId: "America/Toronto", offline: true });
      await verify(page, folder);
      console.log(engine + ": CSV, ZIP, XML and record limits, cancellation and retries passed offline.");
    } finally {
      await browser.close();
    }
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
