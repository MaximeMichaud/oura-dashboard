import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import playwright from "playwright";
import { OuraRecords } from "../web/year/records.mjs";

const home = new URL("../streamlit/year/", import.meta.url);
const paths = { en: "apple-health-sleep-csv/", fr: "fr/sommeil-apple-sante-csv/" };

for (const [lang, path] of Object.entries(paths)) {
  const guide = new URL(path + "index.html", home);
  const fr = lang === "fr";
  test("the " + lang + " Apple Health guide can start an offline export without a calculator", async () => {
    const html = await readFile(guide, "utf8");
    assert.match(html, /<title>.*Apple.*Excel.*CSV/);
    assert.ok(html.includes("connect-src 'none'"));
    assert.ok(html.includes("/guide/iphone/iph5ede58c3d/ios"));
    assert.ok(html.includes("index.html?lang=" + lang + "#apple-spreadsheet"));
    assert.doesNotMatch(html, /<input[^>]*\bvalue=/);
  });

  for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
    test(engine + " checks a night against the Apple Health CSV in " + lang + " and opens the empty tool", async (t) => {
      const browser = await playwright[engine].launch({ headless: true });
      t.after(() => browser.close());
      const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 480 } });
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      page.on("request", req => { if (!req.url().startsWith("file:")) errors.push(req.url()); });
      await page.goto(guide.href);
      const values = async () => page.locator(".readings strong").allTextContents();
      const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
      const controls = page.locator("input");
      const blank = ["–", "–"];
      assert.deepEqual(await values(), blank);
      assert.ok(await fits());
      await page.setViewportSize({ width: 280, height: 480 });
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      await controls.first().fill(fr ? "10 h 12 min" : "10 hr 12 min");
      assert.ok(await controls.first().evaluate(field => field.scrollWidth <= field.clientWidth + 1));
      assert.ok(await fits());
      await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
      await page.setViewportSize({ width: 320, height: 480 });
      await controls.first().fill("5 h 15");
      await controls.first().press("Enter");
      await page.keyboard.type("67 min");
      assert.deepEqual(await values(), blank);
      await page.keyboard.press("Enter");
      await page.keyboard.type("0:38:31");
      const csv = OuraRecords.selectionCSV({
        keys: ["sleep"], source: "apple-health", rows: [{day: "2026-05-02", sleep: 25231}],
      }, fr);
      assert.deepEqual(await values(), ["7:00:31", csv.trim().split("\n")[1].split(fr ? ";" : ",")[1]]);
      assert.ok(await fits());
      await controls.last().fill("0:00");
      assert.deepEqual(await values(), ["6:22:00", "382"]);
      await controls.first().fill("22:53");
      assert.deepEqual(await values(), ["24:00:00", "1440"]);
      for (const invalid of ["22:53:01", "5,50", "60", "1:60", "-3 min", "   "]) {
        await controls.first().fill(invalid);
        assert.deepEqual(await values(), blank);
        if (invalid.trim()) assert.ok(await page.locator("#problem").isVisible());
      }
      await controls.first().fill("0 h");
      await controls.nth(1).fill("0 min");
      assert.deepEqual(await values(), blank);
      await page.locator("#reset").click();
      assert.equal(await page.locator("input:focus").getAttribute("id"), "core");
      assert.deepEqual(await controls.evaluateAll(list => list.map(item => item.value)), ["", "", ""]);
      await controls.first().fill("4:44");
      assert.equal(page.url(), guide.href);
      await page.locator("#convert").click();
      assert.equal(page.url(), new URL("index.html?lang=" + lang + "#apple-spreadsheet", home).href);
      await page.waitForSelector("#apple-dialog[open]");
      assert.ok(await page.locator("#apple-sheet-intro").isVisible());
      await page.goBack();
      await page.waitForSelector("#core");
      assert.equal(await controls.first().inputValue(), "");
      assert.deepEqual(errors, []);
    });
  }
}
