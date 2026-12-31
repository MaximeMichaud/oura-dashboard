import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as playwright from "playwright";

const root = new URL("../streamlit/year/", import.meta.url);
const links = { en: "oura-export/", fr: "fr/export-oura/" };
const site = "https://maximemichaud.github.io/oura-dashboard/";

for (const [lang, folder] of Object.entries(links)) {
  const guide = new URL(folder + "index.html", root);
  const other = lang === "fr" ? "en" : "fr";
  test("the " + lang + " guide has one local calculator and points to the viewer without a data payload", async () => {
    const html = await readFile(guide, "utf8");
    assert.ok(html.includes('<html lang="' + lang + '">'));
    assert.ok(html.includes('<link rel="canonical" href="' + site + folder + '">'));
    for (const [code, suffix] of Object.entries(links))
      assert.ok(html.includes('hreflang="' + code + '" href="' + site + suffix + '"'));
    const scripts = Array.from(html.matchAll(/<script>([^]*?)<\/script>/g));
    assert.equal(scripts.length, 1);
    const hash = createHash("sha256").update(scripts[0][1]).digest("base64");
    assert.ok(html.includes("script-src 'sha256-" + hash + "'"));
    assert.ok(html.includes("connect-src 'none'"));
    assert.doesNotMatch(html, /oura-year-data|type="file"|<form\b|<script src=|<iframe/i);
    assert.match(html, /<h1>[^<]*Oura/);
    assert.ok(html.includes("total_sleep_duration"));
    assert.ok(html.includes(lang === "fr" ? '=SI(A2&gt;0;A2/86400;"")' : '=IF(A2&gt;0,A2/86400,"")'));
  });

  for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
    test(engine + " converts seconds and reaches an empty spreadsheet picker in " + lang, async (t) => {
      const browser = await playwright[engine].launch({ headless: true });
      t.after(() => browser.close());
      const page = await browser.newPage({
        offline: true, locale: lang === "fr" ? "en-US" : "fr-CA", viewport: { width: 320, height: 680 },
      });
      const errors = [];
      page.setDefaultTimeout(6500);
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("request", (r) => {
        if (!/^(?:data|file|blob):/.test(r.url())) errors.push(r.url());
      });
      await page.goto(guide.href);
      await page.locator("#convert-daily").press("Enter");
      await page.waitForSelector("#days-dialog[open]");
      assert.equal(await page.isChecked("#days-sleep"), false);
      assert.match(await page.innerText("#days-intro"), lang === "fr" ? /Ajouter les nuits/ : /Add nights/);
      assert.equal(page.url(), new URL("index.html?lang=" + lang + "#daily-csv", root).href);
      await page.goto(guide.href);
      await page.click("#daily-export");
      await page.waitForSelector("#days-dialog[open]");
      assert.equal(page.url(), new URL("index.html?lang=" + lang + "#daily-csv", root).href);
      await page.goto(guide.href);
      const label = (id) => page.locator("#" + id).innerText();
      const field = page.locator("#seconds");
      const decimal = lang === "fr" ? "," : ".";
      for (const [seconds, time, minutes] of [
        [1, "0:00:01", "0.0167"], [25200, "7:00:00", "420"], [25230, "7:00:30", "420.5"],
        [7111, "1:58:31", "118.5167"], [86400, "24:00:00", "1440"],
      ]) {
        await field.fill(String(seconds));
        assert.equal(await label("duration"), time);
        assert.equal(await label("minutes"), minutes.replace(".", decimal));
        assert.ok(await page.locator("#problem").isHidden());
      }
      for (const value of ["", "0", "-1", "2e4", "7:00", "86,400", "25.200", "86401"]) {
        await field.fill(value);
        assert.equal(await label("duration"), "…");
        assert.equal(await label("minutes"), "…");
        assert.equal(await page.locator("#problem").isVisible(), !!value);
      }
      await field.fill("18001");
      await page.click("#alternate");
      assert.equal(page.url(), new URL(links[other] + "index.html", root).href);
      assert.equal(await field.inputValue(), "25230");
      await page.click("#alternate");
      assert.equal(await field.inputValue(), "25230");
      const cli = page.locator("#zip-cli");
      await cli.locator("summary").press("Enter");
      assert.ok(await cli.getByText("./oura zip export.zip --columns sleep_seconds,hrv_ms,steps", { exact: true }).isVisible());
      assert.equal(await cli.getByRole("link").getAttribute("href"),
        "https://github.com/MaximeMichaud/oura-dashboard/blob/main/docs/cli.md#read-an-oura-zip-offline");
      assert.equal(await field.inputValue(), "25230");
      for (const width of [280, 320, 390, 768, 1200]) {
        await page.setViewportSize({ width, height: 760 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      // A 1366 by 768 laptop at 200% zoom has only 384 CSS pixels of height.
      await page.setViewportSize({ width: 683, height: 384 });
      await page.click("#convert");
      assert.equal(page.url(), new URL("index.html?lang=" + lang + "#spreadsheet", root).href);
      await page.waitForSelector("#start-sheet");
      const button = page.locator("#choose");
      assert.ok(await button.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return document.activeElement === el && rect.top >= 0 && rect.bottom <= innerHeight;
      }), "the focused button must be fully visible");
      assert.equal(await page.locator("html").getAttribute("lang"), lang);
      assert.ok(await page.isHidden("#results"));
      assert.equal(await page.locator("#picker").evaluate((picker) => picker.files.length), 0);
      assert.ok(!(await page.isChecked("#include-daily")));
      await page.locator("#picker").setInputFiles({
        name: "sleepmodel.csv", mimeType: "text/csv",
        buffer: Buffer.from("day;type;total_sleep_duration\n2026-12-31;long_sleep;25230"),
      });
      await page.waitForSelector("#sheet-dialog[open]");
      assert.equal(await page.inputValue("#sheet-format"), "xlsx");
      assert.equal(await page.inputValue("#sheet-first"), "2026-12-31");
      assert.deepEqual(errors, []);
    });
  }
}
