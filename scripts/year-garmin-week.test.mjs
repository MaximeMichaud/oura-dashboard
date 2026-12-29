import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import playwright from "playwright";

const dir = new URL("../streamlit/year/", import.meta.url);
const site = "https://maximemichaud.github.io/oura-dashboard/";
const paths = [["fr", "fr/oura-et-garmin/"], ["en", "oura-vs-garmin/"]];

test("the Garmin comparison starts empty and works in a single file", async () => {
  for (const [, path] of paths) {
    const doc = await readFile(new URL(path + "index.html", dir), "utf8");
    const scripts = [...doc.matchAll(/<script>([^]*?)<\/script>/g)];
    assert.equal(scripts.length, 1);
    const hash = createHash("sha256").update(scripts[0][1]).digest("base64");
    assert.ok(doc.includes("script-src 'sha256-" + hash + "'"));
    assert.ok(doc.includes("connect-src 'none'"));
    assert.ok(doc.includes("MIT License"));
    assert.doesNotMatch(doc, /<input [^>]*value=|<form\b|type="file"|<iframe|<script src=|localStorage|sessionStorage|indexedDB/i);
  }
});

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " matches only the same weekdays and clears both devices on return", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 640 } });
    page.setDefaultTimeout(6000);
    const problems = [];
    page.on("pageerror", e => problems.push(e.message));
    page.on("request", r => { if (!/^(?:data|blob|file):/.test(r.url())) problems.push(r.url()); });
    const fields = page.locator("#week input");
    const empty = Array(14).fill("");
    const values = () => fields.evaluateAll(inputs => inputs.map(field => field.value));
    const gaps = () => page.locator(".gap").allTextContents();
    const medians = () => page.locator("#result strong").allTextContents();
    const paste = (i, text) => fields.nth(i).evaluate((field, text) => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
      return !field.dispatchEvent(event);
    }, text);
    for (const [lang, path] of paths) {
      const fr = lang === "fr";
      await page.goto(new URL(path + "index.html", dir).href);
      await fields.first().waitFor();
      assert.deepEqual(await values(), empty);
      assert.equal(await page.locator("#result").isVisible(), false);
      assert.equal(await fields.first().getAttribute("aria-label"), fr ? "Lundi · Oura" : "Monday · Oura");
      assert.match(await page.textContent("#units"), fr ? /changer de langue efface/ : /switching languages clears/);
      await fields.first().fill("7 h 05 min");
      await fields.nth(1).fill("7 hr 05 min");
      for (const width of [280, 360, 390, 496, 833, 320]) {
        await page.setViewportSize({ width, height: 640 });
        const clipped = await fields.evaluateAll(inputs => inputs.filter(field => field.scrollWidth > field.clientWidth + 1)
          .map(field => [field.getAttribute("aria-label"), field.scrollWidth, field.clientWidth]));
        assert.deepEqual(clipped, [], lang + " at " + width + "px");
        assert.equal(await page.getByRole("columnheader").count(), 4);
        assert.equal(await page.getByRole("rowheader").count(), 7);
      }
      // With a large text preference, 10 h 12 must not look like 10 h 1.
      await page.setViewportSize({ width: 280, height: 320 });
      await page.evaluate(() => document.documentElement.style.fontSize = "200%");
      await fields.first().fill("10 h 12");
      await fields.nth(1).fill("425 min");
      assert.ok(await fields.evaluateAll(inputs => inputs.every(f => f.scrollWidth <= f.clientWidth + 1)));
      await fields.first().fill("7,5");
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => {
        const tip = document.querySelector(".entry-error");
        const r = tip.getBoundingClientRect();
        return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight;
      });
      assert.match(await page.locator(".entry-error").first().innerText(), /7:05/);

      await page.evaluate(() => document.documentElement.style.fontSize = "");
      await page.setViewportSize({ width: 390, height: 480 });
      await fields.last().focus();
      for (let index = 12; index >= 0; index--) {
        await page.keyboard.press("Shift+Tab");
        await page.waitForFunction(i => {
          const field = document.querySelectorAll("#week input")[i];
          const row = field.closest("tr").getBoundingClientRect();
          return document.activeElement === field && row.top >= -1 && row.bottom <= innerHeight + 1;
        }, index);
      }
      await fields.nth(1).fill("");
      await fields.first().fill("7:03");
      await fields.first().press("Enter");
      await page.keyboard.type(fr ? "7 h 5 min" : "7 hr 5 min");
      assert.equal((await gaps())[0], "+2 min");
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.type("430 min");
      assert.equal((await gaps())[0], "−5 min");
      await page.locator("#erase").press("Enter");
      assert.ok(await fields.first().evaluate(field => document.activeElement === field));

      const oura = ["7 h", "420 min", "7:00", "7:00:00", "7h 00m", "420 minutes", ""];
      const garmin = ["6:30", "7:01:01", "7:00", "7:10", "", "", "7:30"];
      const week = oura.map((a, i) => a + "\t" + garmin[i]).join("\r\n");
      for (const [i, text] of [[1, week], [2, week], [0, week + "\n7:10"], [0, week.replace("\t", "")]]) {
        assert.ok(await paste(i, text));
        assert.deepEqual(await values(), empty);
        assert.ok(await page.textContent("#problem"));
      }
      assert.ok(await paste(0, week + "\r\n"));
      assert.deepEqual(await values(), oura.flatMap((a, i) => [a, garmin[i]]));
      assert.deepEqual(await gaps(), ["−30 min", "+1 min 1 s", "0 min", "+10 min", "–", "–", "–"]);
      assert.match(await page.textContent("#count"), /4\/7.*3$/);
      assert.deepEqual(await medians(), ["", ""]);
      await fields.nth(9).fill("7:02");
      assert.deepEqual(await medians(), ["+1 min 1 s", "2 min"]);
      await fields.nth(11).fill("6:59");
      assert.deepEqual(await medians(), fr ? ["+30,5 s", "1 min 30,5 s"] : ["+30.5 s", "1 min 30.5 s"]);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      const original = await values();
      assert.ok(await paste(0, week));
      assert.deepEqual(await values(), original);
      for (const invalid of ["0:00", "7", "7:60", "24:00:01", "1441 min"]) {
        await fields.nth(12).fill(invalid);
        assert.equal(await fields.nth(12).getAttribute("aria-invalid"), "true");
        assert.match(await page.textContent("#problem"), fr ? /Dimanche · Oura/ : /Sunday · Oura/);
        assert.deepEqual(await medians(), ["", ""]);
      }
      await fields.nth(12).fill("24:00");
      assert.equal(await page.textContent("#problem"), "");
      assert.match(await page.textContent("#count"), /7\/7$/);
      await page.locator("#erase").press("Enter");
      assert.ok(await paste(1, garmin.join("\n")));
      const firstColumn = await values();
      // A final row separator is not evidence of an empty Sunday.
      for (const sep of ["\n", "\r", "\r\n"]) {
        assert.ok(await paste(0, oura.slice(0, 6).join(sep) + sep));
        assert.deepEqual(await values(), firstColumn);
        assert.deepEqual(await medians(), ["", ""]);
        assert.match(await page.textContent("#problem"), fr ? /dimanche/i : /Sunday/);
      }
      assert.ok(await paste(0, [...oura.slice(0, 6), "-"].join("\n")));
      assert.deepEqual(await values(), oura.flatMap((a, i) => [a, garmin[i]]));
      assert.match(await page.textContent("#count"), /4\/7/);

      // Two final separators represent a real blank last row plus the terminator.
      await page.locator("#erase").press("Enter");
      assert.ok(await paste(0, oura.join("\r\n") + "\r\n"));
      assert.ok(await paste(1, garmin.join("\n")));
      assert.match(await page.textContent("#count"), /4\/7/);

      await page.locator("#erase").press("Enter");
      const weekTimes = ["6:00", "7:00", "8:00", "6:30", "7:30", "8:30", "9:00"];
      await paste(0, weekTimes.join("\n"));
      await paste(1, weekTimes.slice(1).join("\r\n") + "\r\n");
      assert.deepEqual(await medians(), ["", ""]);
      assert.match(await page.textContent("#count"), /0\/7/);
      await paste(1, ["", ...weekTimes.slice(1)].join("\r\n") + "\r\n");
      assert.deepEqual(await medians(), ["0 min", "0 min"]);
      assert.match(await page.textContent("#count"), /6\/7/);
      await page.locator("#convert").press("Enter");
      await page.waitForSelector("#start-source");
      assert.equal(await page.getAttribute("#garmin-week", "href"), site + path);
      assert.equal(page.url(), new URL("index.html?lang=" + lang + "#compare-devices", dir).href);
      await page.goBack();
      await fields.first().waitFor();
      assert.deepEqual(await values(), empty);
      assert.deepEqual(await medians(), ["", ""]);
    }
    assert.deepEqual(problems, []);
  });
}
