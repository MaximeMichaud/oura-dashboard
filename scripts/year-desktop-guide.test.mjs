import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import playwright from "playwright";

const dir = new URL("../streamlit/year/", import.meta.url);
const guides = [["en", "oura-on-the-web/"], ["fr", "fr/oura-sur-ordinateur/"]];

function trends(broken, temperature = false) {
  const lines = ["Date,Total Sleep Time,Total Bedtime ,Bedtime Start,Bedtime End,Average HRV,REM Sleep Time,Light Sleep Time,Average Resting Heart Rate"];
  for (let i = 1; i <= 15; i++) {
    const day = "2026-09-" + String(i).padStart(2, "0");
    const bed = broken && i === 9 ? 480 : 28800;
    const clock = ":" + String(i).padStart(2, "0") + ":00-04:00";
    lines.push([day, 24000 + i * 60, bed, day + "T00" + clock, day + "T08" + clock, 36 + i,
      7200 - i * 30, 12000 + i * 60, 55.25].join(","));
  }
  if (temperature) return lines.map((line, i) => line + (i ? ",0" : ",Temperature Deviation (°C)")).join("\n");
  return lines.join("\n");
}

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " opens older Oura on the Web files from the desktop guide, keeping import warnings visible", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 355, height: 650 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => { if (!/^(?:data|file|blob):/.test(r.url())) errors.push(r.url()); });
    page.setDefaultTimeout(6000);
    const open = async (csv) => {
      const picking = page.waitForEvent("filechooser");
      await page.click("#choose");
      await (await picking).setFiles({ name: "sleep.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
      await page.locator("#results").waitFor();
    };
    // Let the HTML arrive in two pieces, including the script and its CSP as shipped.
    const html = readFileSync(new URL("index.html", dir), "utf8");
    const main = html.indexOf("<main");
    const script = html.lastIndexOf("<script>");
    assert.ok(main > 0 && script > main);
    await page.evaluate(chunk => { document.open(); document.write(chunk); }, html.slice(0, main));
    assert.equal(await page.locator("#tools").isVisible(), false);
    await page.evaluate(chunk => document.write(chunk), html.slice(main, script));
    assert.equal(await page.locator("#choose").isVisible(), false);
    assert.equal(await page.locator("#tools").isVisible(), false);
    assert.equal(await page.locator("#opening").isVisible(), true);
    await page.evaluate(chunk => { document.write(chunk); document.close(); }, html.slice(script));
    await open(trends(false));
    assert.equal(await page.textContent("#center-value"), "6 h 48");
    assert.equal(await page.locator("#opening").isVisible(), false);
    await page.click("#clear");

    for (const [lang, folder] of guides) {
      const url = new URL(folder + "index.html", dir);
      await page.goto(url.href);
      assert.equal(await page.locator('input[type="file"]').count(), 0);
      const start = new URL("index.html?lang=" + lang, dir).href;
      const refresh = page.locator("#check-new-zip");
      await page.locator("details").filter({ has: refresh }).locator("summary").click();
      await refresh.click();
      await page.waitForSelector("#coverage-choose");
      assert.equal(page.url(), start + "#check-export");
      await page.goto(url.href);
      await page.click("#daily-export");
      await page.waitForSelector("#days-dialog[open]");
      assert.equal(page.url(), start + "#daily-csv");
      assert.equal(await page.locator("#days-table time").count(), 0);
      await page.goto(url.href);
      for (const [source, hash] of [["zip", ""], ["health", "#apple-health"], ["none", "#oura-export"], ["trends", ""]]) {
        await page.check('input[value="' + source + '"]');
        const links = page.locator("#routes .start:visible");
        assert.equal(await links.count(), 1);
        assert.equal(await links.evaluate((a) => a.href), start + hash);
      }
      await page.click("#from-trends a.start");
      await page.locator("#welcome").waitFor();
      assert.equal(page.url(), start);
      await open(Buffer.from(trends(false, true), "latin1"));
      assert.equal(await page.textContent("#center-value"), "6 h 48");
      await page.click("#clear");
      const picking = page.waitForEvent("filechooser");
      await page.click("#choose");
      await (await picking).setFiles({
        name: "trends.csv", mimeType: "text/csv", buffer: Buffer.from(trends(false).replaceAll("-04:00", "")),
      });
      const notice = page.locator("#notice");
      await notice.waitFor();
      assert.match(await notice.innerText(), lang === "fr" ? /décalage UTC/ : /UTC offset/);
      assert.ok(await page.isHidden("#results"));
      assert.equal(await page.locator("#desktop-guide").getAttribute("href"),
        "https://maximemichaud.github.io/oura-dashboard/" + folder);

      await page.goto(url.href);
      await page.click('a[href$="#sleep-trends"]');
      await page.waitForSelector("#start-trends");
      assert.equal(page.url(), start + "#sleep-trends");
      await open(trends(false));
      await page.waitForSelector("#trends[open] canvas");
      assert.deepEqual(await page.locator(".trend-reading strong").allTextContents(), ["6:55:00", "51 ms"]);
      await page.click("#clear");
      await open(trends(true));
      await page.waitForSelector("#skipped");
      assert.ok(await page.isHidden("#trend-primary"));
      await page.click("#trend-jump");
      assert.equal(await page.inputValue("#trend-last"), "2026-09-15");
      await page.goto(url.href);
      await page.click('a[href$="#correlations"]');
      await page.locator("#start-correlations").waitFor();
      assert.equal(page.url(), start + "#correlations");
      await open(trends(false));
      await page.locator("#relation-x").waitFor();
      assert.ok(await page.evaluate(() => document.activeElement.matches("#relations summary")));
      await page.selectOption("#relation-x", "hrv");
      await page.locator("#relation-score", { hasText: /\+1[.,]00/ }).waitFor();
      await page.selectOption("#relation-x", "bed");
      await page.selectOption("#relation-y", "rem");
      assert.match(await page.innerText("#relation-count"), /15/);
      assert.match(await page.innerText("#relation-score"), /[-−]1[.,]00/);
      await page.click("#clear");

      await open(trends(true));
      await page.locator("#skipped").waitFor();
      assert.ok(await page.isHidden("#relation-x"));
      assert.ok(await page.evaluate(() => document.querySelector("#skipped").getBoundingClientRect().top < innerHeight));
      await page.click("#relation-jump");
      await page.locator("#relation-count", { hasText: /14/ }).waitFor();
      assert.match(await page.textContent("#relation-count"), /14/);
      await page.click("#clear");

      await open("day,type,total_sleep_duration\n2026-09-01,long_sleep,25200");
      assert.ok(await page.isVisible("#relation-unavailable"));
      assert.ok(await page.isHidden("#relation-jump"));
      await page.click("#clear");
    }
    assert.deepEqual(errors, []);
  });
}
