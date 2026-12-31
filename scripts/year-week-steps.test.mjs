import assert from "node:assert/strict";
import test from "node:test";
import playwright from "playwright";

const dir = new URL("../streamlit/year/", import.meta.url);
const site = "https://maximemichaud.github.io/oura-dashboard/";

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " totals entered days offline and leaves private steps out of guide links", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 640 } });
    page.setDefaultTimeout(6000);
    const problems = [];
    page.on("pageerror", e => problems.push(e.message));
    page.on("request", r => { if (!/^(?:data|blob|file):/.test(r.url())) problems.push(r.url()); });
    const fields = page.locator("#week-days input");
    const results = () => page.locator("#week .readings strong").allTextContents()
      .then(values => values.map(v => v.replace(/[\s,]/g, "")));
    const values = () => fields.evaluateAll(inputs => inputs.map(field => field.value));
    const paste = (i, text) => fields.nth(i).evaluate((field, text) => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
      return !field.dispatchEvent(event);
    }, text);
    for (const [lang, path] of [["fr", "fr/pas-oura/"], ["en", "oura-steps/"]]) {
      const fr = lang === "fr";
      const guide = new URL(path + "index.html", dir);
      await page.goto(guide.href);
      await fields.first().waitFor();
      assert.equal(await fields.count(), 7);
      assert.deepEqual(await results(), ["–", "–"]);
      await fields.first().fill(fr ? "10\u202f557" : "10,557");
      await fields.first().press("Enter");
      await page.keyboard.type("0");
      assert.deepEqual(await results(), ["10557", "5279"]);
      assert.match(await page.textContent("#week-count"), fr ? /2 jours saisis/ : /2 days entered/);
      await fields.first().press("Enter");
      await page.keyboard.type("1");
      assert.deepEqual(await results(), ["10558", "5279"]);
      for (const bad of ["-10", "6.5", "7,5", "1e3", "12 34", "9007199254740992", fr ? "5,000" : "1 000"]) {
        await fields.nth(3).fill(bad);
        assert.deepEqual(await results(), ["–", "–"]);
        assert.match(await page.textContent("#problem"), fr ? /jeudi/ : /Thursday/);
        assert.equal(await fields.nth(3).getAttribute("aria-invalid"), "true");
      }
      await fields.nth(3).fill("");
      assert.deepEqual(await results(), ["10558", "5279"]);
      const week = ["17230", "", "0", "8409", "6503", "7800", "10003"];
      const original = await values();
      assert.ok(await paste(0, week.join("\n")));
      assert.deepEqual(await values(), original);
      assert.match(await page.textContent("#problem"), fr ? /Effacez/ : /Clear/);
      await page.locator("#reset-week").press("Enter");
      assert.ok(await fields.first().evaluate(field => document.activeElement === field));
      const empty = Array(7).fill("");
      for (const [i, text] of [[2, week.join("\n")], [0, "10\t20\n30\t40"], [0, "1\n2\n3"],
        [0, "1\n2\n3\n4\n5\n6\n7\n8"], [0, "1\n2\n3\n4\n5\n6\n7.1"]]) {
        assert.ok(await paste(i, text));
        assert.deepEqual(await values(), empty);
        assert.match(await page.textContent("#problem"), fr ? /Aucun changement/ : /No change/);
      }
      for (const sep of ["\r\n", "\t"]) {
        assert.ok(await paste(0, week.join(sep) + "\r\n"));
        assert.deepEqual(await values(), week);
        assert.deepEqual(await results(), ["49945", "8324"]);
        assert.equal(await page.textContent("#problem"), "");
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await page.locator("#reset-week").press("Enter");
      }
      // A final line ending can't distinguish six cells from a blank Sunday.
      for (const sep of ["\r\n", "\r", "\n"]) {
        assert.ok(await paste(0, week.slice(1).join(sep) + sep));
        assert.deepEqual(await values(), empty);
        assert.match(await page.textContent("#problem"), fr ? /dimanche/ : /Sunday/);
        for (const last of ["-", sep]) {
          assert.ok(await paste(0, week.slice(0, 6).join(sep) + sep + last));
          assert.deepEqual(await values(), [...week.slice(0, 6), ""]);
          await page.locator("#reset-week").press("Enter");
        }
      }
      assert.ok(await paste(0, "0\n\n\n\n\n\n-"));
      assert.deepEqual(await results(), ["0", "0"]);
      await fields.nth(2).fill("24963");
      const beforeSwitch = await values();
      const change = page.locator("#alternate");
      await change.press("Enter");
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      assert.match(await dialog.innerText(), fr ? /seront effacées/ : /will clear/);
      assert.equal(await dialog.evaluate(box => box.scrollWidth <= box.clientWidth), true);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.deepEqual(await values(), beforeSwitch);
      assert.equal(page.url(), guide.href);
      await page.locator("#convert").press("Enter");
      await page.waitForSelector("#steps-dialog[open]");
      assert.equal(await page.getAttribute("#week-guide", "href"), site + path);
      assert.equal(page.url(), new URL("index.html?lang=" + lang + "#step-totals", dir).href);
      await page.goBack();
      await fields.first().waitFor();
      assert.deepEqual(await values(), empty);
      assert.deepEqual(await results(), ["–", "–"]);
      await change.press("Enter");
      await page.locator('html[lang="' + (fr ? "en" : "fr") + '"]').waitFor();
      await fields.first().waitFor();
      assert.deepEqual(await values(), empty);
    }
    assert.deepEqual(problems, []);
  });
}
