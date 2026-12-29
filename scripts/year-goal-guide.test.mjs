import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import playwright from "playwright";

const dir = new URL("../streamlit/year/", import.meta.url);
const paths = { en: "oura-sleep-goal/", fr: "fr/objectif-sommeil-oura/" };

test("the sleep goal guide takes durations by hand without writing them anywhere", async () => {
  for (const path of Object.values(paths)) {
    const html = await readFile(new URL(path + "index.html", dir), "utf8");
    assert.ok(html.includes("connect-src 'none'"));
    assert.doesNotMatch(html, /<form\b|<input [^>]*value=|type="file"|localStorage|sessionStorage|indexedDB|<script src=/i);
    assert.ok(html.includes("#enter-nights"));
    assert.ok(html.includes("/articles/46233324892691"));
  }
});

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " compares one night with each goal independently and clears it on return", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 640 } });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => { if (!/^(?:data|file):/.test(r.url())) errors.push(r.url()); });
    const fields = page.locator("#check input");
    const values = () => fields.evaluateAll(list => list.map(f => f.value));
    const gaps = () => page.locator("#results strong:visible").allTextContents();
    for (const [lang, path] of Object.entries(paths)) {
      const fr = lang === "fr";
      const url = new URL(path + "index.html", dir).href;
      await page.goto(url);
      await fields.first().waitFor();
      assert.deepEqual(await values(), ["", "", ""]);
      assert.deepEqual(await gaps(), []);
      await page.fill("#slept", "7:30");
      await page.press("#slept", "Enter");
      assert.equal(await page.evaluate(() => document.activeElement.id), "target");
      await page.keyboard.type(fr ? "8 h" : "8:00");
      const short = fr ? "30 min de moins" : "30 min short";
      const over = fr ? "15 min de plus" : "15 min over";
      assert.deepEqual(await gaps(), [short]);
      await page.press("#target", "Enter");
      assert.equal(await page.evaluate(() => document.activeElement.id), "need");
      await page.keyboard.type("435 min");
      assert.deepEqual(await gaps(), [short, over]);
      await page.press("#need", "Enter");
      assert.equal(await page.evaluate(() => document.activeElement.id), "results");
      assert.ok(await page.locator("#estimate").evaluate(row => row.getBoundingClientRect().bottom <= innerHeight + 1));
      await page.fill("#target", "7:30:00");
      assert.deepEqual(await gaps(), [fr ? "Durée exacte" : "Exact match", over]);
      await page.fill("#target", "7:30:01");
      assert.deepEqual(await gaps(), [fr ? "1 s de moins" : "1 s short", over]);
      await page.fill("#target", "7,5");
      assert.deepEqual(await gaps(), [over]);
      assert.match(await page.innerText("#target-error"), /425 min/);
      assert.equal(await page.getAttribute("#target", "aria-invalid"), "true");
      await page.fill("#target", "");
      assert.equal(await page.innerText("#target-error"), "");
      await page.fill("#target", "8 hr 00 min");
      await page.fill("#need", "");
      await page.press("#need", "Enter");
      assert.equal(await page.evaluate(() => document.activeElement.id), "results");
      await page.fill("#need", "7:60");
      await page.press("#need", "Enter");
      assert.equal(await page.evaluate(() => document.activeElement.id), "need");
      assert.deepEqual(await gaps(), [short]);
      for (const input of ["", "85", "0:00", "-99 min", "24:00:01"]) {
        await page.fill("#slept", input);
        assert.deepEqual(await gaps(), []);
        assert.equal(await page.getAttribute("#slept", "aria-invalid"), String(Boolean(input)));
      }
      await page.fill("#slept", "24:00");
      assert.deepEqual(await gaps(), [fr ? "16 h de plus" : "16 h over"]);
      await page.click("#clear");
      assert.deepEqual(await values(), ["", "", ""]);
      assert.equal(await page.evaluate(() => document.activeElement.id), "slept");
      assert.deepEqual(await gaps(), []);
      await page.fill("#slept", "7:46:17");
      await page.fill("#target", "7:45");
      assert.equal(page.url(), url);
      assert.equal(await page.locator("#convert").getAttribute("href"), (fr ? "../../" : "../") + "index.html?lang=" + lang + "#sleep-calendar");
      await page.click("#convert");
      await page.waitForURL(new RegExp("lang=" + lang + "#sleep-calendar$"));
      await page.goBack();
      await fields.first().waitFor();
      assert.deepEqual(await values(), ["", "", ""]);
      assert.deepEqual(await gaps(), []);
    }
    assert.deepEqual(errors, []);
  });
}
