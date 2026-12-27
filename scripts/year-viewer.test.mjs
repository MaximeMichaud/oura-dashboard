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

const viewer = new URL("../streamlit/year/index.html", import.meta.url);
const html = await readFile(viewer, "utf8");
const marker = "<!--OURA_YEAR_DATA-->";
const privateTemplate = /<template id="oura-year-data">([A-Za-z0-9+/]+=*)<\/template>/;

test("the published copy is empty and a single inline script matches the policy", () => {
  assert.equal(html.split(marker).length, 2);
  assert.doesNotMatch(html, privateTemplate);
  assert.match(html, /connect-src 'none'/);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  const digest = createHash("sha256").update(scripts[0][1].replaceAll("\r\n", "\n")).digest("base64");
  assert.ok(html.includes("script-src 'sha256-" + digest + "'"));
  assert.doesNotMatch(html, /<script\s+src=|<link[^>]*rel="stylesheet"|<iframe\b|<form\b/i);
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

async function getDownload(page, button, folder) {
  const result = page.waitForEvent("download");
  await page.click(button);
  const download = await result;
  const name = download.suggestedFilename();
  const path = join(folder, name);
  await download.saveAs(path);
  return { path, name, bytes: await readFile(path) };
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
    const page = await context.newPage();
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

    await page.goto(viewer.href);
    await t.test("starts with the owner's file, no sample data or account form", async () => {
      assert.equal(await page.isVisible("#welcome"), true);
      assert.equal(await page.isVisible("#results"), false);
      assert.equal(await page.locator("input[type=password],iframe").count(), 0);
      await page.click("#instructions");
      assert.match(await label("#help-dialog"), /Membership Hub/);
      await page.click("#help-dialog .close");
      await page.click("#language");
      assert.equal(await page.locator("html").getAttribute("lang"), "fr");
      for (const width of [320, 360, 390, 768, 960, 1360]) await fit(width);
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

    await read(zippedNights());
    await page.waitForSelector("#results");
    await t.test("one night per day, visible gaps, matching dates, metrics and a month zoom", async () => {
      assert.equal(await label("#coverage"), "Mar 1 – Mar 12 · 11 of 12 nights measured");
      assert.equal(await label("#center-value"), "7 h 00");
      assert.equal(await label("#change"), "20 min longer");
      assert.match(await label("#skipped"), /1$/);
      assert.equal(await page.inputValue("#scope"), "2");
      assert.deepEqual(await groups(), ["11 nights", "11 nights"]);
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
      await page.waitForSelector("tbody tr");
      assert.equal(await page.locator("tbody tr").count(), 11);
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
      assert.equal(full.bytes.equals(file.bytes), false);
      await page.click("#poster-dialog .close");
      await page.click("#poster");
      assert.equal(await page.isChecked("#detailed"), false);
      await page.click("#poster-dialog .close");
    });

    await t.test("the private file reopens offline and saving the empty tool removes all readings", async () => {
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
      await page.goto(pathToFileURL(file.path).href);
      await page.waitForSelector("#stored");
      assert.equal(await label("#center-value"), "7 h 00");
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

    await t.test("the same viewer marks reports generated by test mode", async () => {
      const payload = { source: "demo", nights: [{ day: "2024-01-01", sleep: 24000 }] };
      const encoded = Buffer.from(JSON.stringify(payload)).toString("base64");
      const name = join(root, "local-demo.html");
      await writeFile(name, html.replace(marker, '<template id="oura-year-data">' + encoded + "</template>"));
      await page.goto(pathToFileURL(name).href);
      await page.waitForSelector("#demo");
      await page.click("#export");
      const copy = await getDownload(page, "#save-report", root);
      assert.match(copy.name, /^oura-demo-/);
      const contents = copy.bytes.toString().match(privateTemplate)[1];
      assert.equal(JSON.parse(Buffer.from(contents, "base64").toString()).source, "demo");
    });
    assert.deepEqual(network, []);
    assert.deepEqual(errors, []);
    assert.deepEqual(await context.storageState({ indexedDB: true }), { cookies: [], origins: [] });
  });
}
