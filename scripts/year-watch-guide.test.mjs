import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import playwright from "playwright";

const home = new URL("../streamlit/year/", import.meta.url);
const paths = { en: "oura-vs-apple-watch/", fr: "fr/oura-et-apple-watch/" };

for (const [lang, path] of Object.entries(paths)) {
  const start = new URL(path + "index.html", home);
  const fr = lang === "fr";
  test("the " + lang + " watch guide starts blank and calculates locally", async () => {
    const doc = await readFile(start, "utf8");
    assert.match(doc, /<title>.*Oura Ring.*Apple Watch/);
    for (const [code, suffix] of Object.entries(paths))
      assert.ok(doc.includes('hreflang="' + code + '" href="https://maximemichaud.github.io/oura-dashboard/' + suffix + '"'));
    const scripts = [...doc.matchAll(/<script>([^]*?)<\/script>/g)];
    assert.equal(scripts.length, 1);
    const hash = createHash("sha256").update(scripts[0][1]).digest("base64");
    assert.ok(doc.includes("script-src 'sha256-" + hash + "'"));
    assert.ok(doc.includes("connect-src 'none'"));
    assert.equal(doc.match(/<input /g).length, 6);
    assert.doesNotMatch(doc, /<input [^>]*value=|<form\b|type="file"|<iframe|<script src=|localStorage|sessionStorage|indexedDB/i);
    assert.ok(doc.includes("MIT License"));
  });

  for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
    test(engine + " compares a night in " + lang + " and opens the empty Health picker", async (t) => {
      const browser = await playwright[engine].launch({ headless: true });
      t.after(() => browser.close());
      const page = await browser.newPage({
        offline: true, viewport: { width: 320, height: 680 }, locale: fr ? "en-US" : "fr-CA",
      });
      const errors = [];
      page.setDefaultTimeout(7000);
      page.on("pageerror", (err) => errors.push(err.message));
      page.on("request", (req) => {
        if (!/^(?:data|file|blob):/.test(req.url())) errors.push(req.url());
      });
      const blank = async () => {
        assert.deepEqual(await page.locator("input").evaluateAll((boxes) => boxes.map((box) => box.value)), Array(6).fill(""));
        assert.deepEqual(await page.locator("output").allTextContents(), ["", "", ""]);
      };
      await page.goto(start.href);
      await blank();
      const gaps = () => page.locator("output").allTextContents();
      for (const [id, input] of [
        ["sleep-ring", "7 h 18"], ["sleep-watch", "456 min"], ["deep-ring", "1:10"], ["deep-watch", "64min"],
        ["rem-ring", "0:00"], ["rem-watch", "0 min"],
      ]) await page.fill("#" + id, input);
      assert.deepEqual(await gaps(), fr
        ? ["18 min de plus sur l’Apple Watch", "6 min de plus sur Oura", "Même durée"]
        : ["18 min more on Apple Watch", "6 min more on Oura", "Same duration"]);
      await page.fill("#rem-watch", "");
      assert.equal((await gaps())[2], "");
      await page.fill("#rem-watch", "7h");
      assert.match(await page.innerText("#problem"), /Apple Watch/);
      assert.deepEqual((await gaps()).slice(1), ["", ""]);
      await page.fill("#rem-watch", "6:32");
      assert.equal(await page.isVisible("#problem"), false);
      assert.match((await gaps())[2], /^392 min/);
      await page.fill("#rem-watch", "6:32:01");
      assert.match(await page.innerText("#problem"), /Apple Watch/);
      await page.fill("#rem-watch", "0:00:00");
      for (const night of ["7 hr 5 min", "7 hours 5 minutes", "7 heures 05 minutes", "425 minutes", "7:05:00"]) {
        await page.fill("#sleep-ring", night);
        assert.match((await gaps())[0], /^31 min /);
      }
      await page.fill("#sleep-ring", "7:05:30");
      assert.match((await gaps())[0], /^30 min 30 s /);
      await page.fill("#sleep-ring", "7:36:01");
      assert.equal((await gaps())[0], fr ? "1 s de plus sur Oura" : "1 s more on Oura");
      for (const bad of ["0:00", "7", "7.5", "24:01", "-3 min", "7h60", "1:9", "3e2", "1441 min",
        "0:00:00", "7:5:30", "0:00:60", "24:00:01", "7 hr 61 min", "1 hour 3 s"]) {
        await page.fill("#sleep-ring", bad);
        assert.equal((await gaps())[0], "");
        assert.equal(await page.getAttribute("#sleep-ring", "aria-invalid"), "true");
      }
      await page.fill("#sleep-ring", "24:00");
      assert.match((await gaps())[0], /^984 min/);
      await page.click("#reset");
      await blank();
      assert.equal(await page.evaluate(() => document.activeElement.id), "sleep-ring");
      await page.fill("#deep-watch", "0h 50m");
      await page.fill("#deep-ring", "0h");
      assert.match((await gaps())[1], /^50 min/);
      await page.locator("#alternate").press("Enter");
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      const keep = dialog.getByRole("button", { name: fr ? "Rester ici" : "Stay here" });
      assert.equal(await keep.evaluate(b => b === document.activeElement), true);
      await page.keyboard.press("Enter");
      assert.equal(await dialog.count(), 0);
      assert.equal(await page.evaluate(() => document.activeElement.id), "alternate");
      assert.match((await gaps())[1], /^50 min/);
      await page.click("#alternate");
      await dialog.getByRole("button", { name: fr ? "Switch to English" : "Passer au français" }).click();
      assert.equal(await page.getAttribute("html", "lang"), fr ? "en" : "fr");
      await blank();
      await page.goBack();
      await blank();
      for (const width of [280, 390, 768, 1280]) {
        await page.setViewportSize({ width, height: 700 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      const week = page.locator('.lead a[href$="#compare-devices"]');
      assert.ok(await week.evaluate(a => a.compareDocumentPosition(document.querySelector("#sleep-ring")) &
        Node.DOCUMENT_POSITION_FOLLOWING));
      await week.press("Enter");
      await page.waitForSelector("#start-source");
      assert.equal(page.url(), new URL("index.html?lang=" + lang + "#compare-devices", home).href);
      assert.equal(await page.evaluate(() => document.activeElement.id), "quick-start");
      await page.goBack();
      await blank();
      await page.fill("#deep-ring", "53 min");
      await page.click("#convert");
      await page.waitForSelector("#apple-dialog[open]");
      assert.equal(page.url(), new URL("index.html?lang=" + lang + "#apple-health", home).href);
      assert.equal(await page.getAttribute("html", "lang"), lang);
      assert.equal(await page.locator("#apple-file").inputValue(), "");
      await page.keyboard.press("Escape");
      await page.waitForSelector("#apple-dialog", { state: "hidden" });
      assert.equal(await page.getAttribute("#watch-guide", "href"), "https://maximemichaud.github.io/oura-dashboard/" + path);
      assert.deepEqual(errors, []);
    });
  }
}
