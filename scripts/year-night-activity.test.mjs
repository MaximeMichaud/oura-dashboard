import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import playwright from "playwright";

const viewer = new URL("../streamlit/year/index.html?lang=en", import.meta.url);
const script = [
  "import datetime, sys, zipfile",
  "def date(i): return (datetime.date(2026,1,1) + datetime.timedelta(days=i)).isoformat()",
  "with zipfile.ZipFile(sys.stdout.buffer, 'w', compression=zipfile.ZIP_DEFLATED) as z:",
  "    z.writestr('App Data/sleepmodel.csv','day;type;total_sleep_duration;rem_sleep_duration\\n' + ''.join(f'{date(i)};long_sleep;25500;{6120-i*60}\\n' for i in range(18)))",
  "    z.writestr('App Data/dailyactivity.csv','day;steps;active_calories;total_calories;target_calories;non_wear_time\\n' + ''.join(f'{date(i-1)};{1050+i};{275+i};2093;500;0\\n' for i in range(18)))",
].join("\n");

for (const name of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(name + " only includes active calories in the report when selected, with the activity date", async t => {
    const browser = await playwright[name].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 568 } });
    page.setDefaultTimeout(6500);
    const issues = [];
    page.on("request", req => { if (!/^(file|data|blob):/.test(req.url())) issues.push(req.url()); });
    page.on("pageerror", e => issues.push(e.message));
    const zip = { name: "ring.zip", mimeType: "application/zip", buffer: execFileSync("python3", ["-c", script]) };
    const download = async id => {
      const [file] = await Promise.all([page.waitForEvent("download"), page.click("#" + id)]);
      return readFile(await file.path(), "utf8");
    };
    const save = async visible => {
      await page.click("#export");
      assert.equal(await page.isVisible("#save-burn"), visible);
      const html = await download("save-report");
      const encoded = /<template id="oura-year-data">([^<]+)<\/template>/.exec(html)[1];
      const report = JSON.parse(Buffer.from(encoded, "base64").toString());
      assert.equal(report.nights.length, 18);
      assert.equal(report.nights[0].steps, 1050);
      assert.equal(report.nights[0].burn, visible ? 275 : undefined);
      assert.equal("burn" in report.daily, visible);
      return html;
    };
    await page.goto(viewer.href);
    assert.ok(!await page.isVisible("#include-burn"));
    await page.check("#include-daily");
    assert.ok(await page.isVisible("#include-burn"));
    assert.ok(!await page.isChecked("#include-burn"));
    await page.setInputFiles("#picker", zip);
    await page.waitForSelector("#results");
    assert.doesNotMatch(await page.textContent("#metrics"), /calorie/i);
    await save(false);
    await page.click("#clear");
    await page.check("#include-daily");
    await page.check("#include-burn");
    await page.uncheck("#include-daily");
    assert.ok(!await page.isChecked("#include-burn"));
    await page.check("#include-daily");
    await page.check("#include-burn");
    await page.setInputFiles("#picker", zip);
    await page.waitForSelector("#results");
    await page.getByRole("button", { name: "Previous day’s active calories", exact: true }).click();
    assert.match(await page.innerText("#center-value"), /28[34]([.,]5)? kcal/);
    await page.click("#relations summary");
    await page.selectOption("#relation-x", "burn");
    await page.selectOption("#relation-y", "rem");
    assert.match(await page.textContent("#relation-score"), /−1\.00|-1\.00/);
    assert.match(await page.textContent("#relation-steps"), /one day before/);
    assert.ok(await page.isVisible("#relation-burn"));
    const chart = page.locator("#relation-plot canvas");
    for (const width of [390, 1100]) {
      await page.setViewportSize({ width, height: 720 });
      await chart.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Home");
      await page.keyboard.press("ArrowRight");
      assert.equal(await chart.getAttribute("aria-valuenow"), "2");
      const layout = await chart.evaluate(el => {
        const style = getComputedStyle(el);
        return {
          focused: el.matches(":focus-visible"),
          edge: el.getBoundingClientRect().bottom + parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset),
          date: el.nextElementSibling.getBoundingClientRect().top,
        };
      });
      assert.ok(layout.focused);
      assert.ok(layout.edge <= layout.date, "Focus outline overlaps the selected date at " + width);
    }
    await page.setViewportSize({ width: 320, height: 568 });
    const pairs = await download("relation-download");
    assert.match(pairs, /^day,previous_day_active_calories,rem_seconds,active_calories_day\n2026-01-01,275,6120,2025-12-31\n/);
    await page.selectOption("#relation-offset", "1");
    assert.match(await page.textContent("#relation-steps"), /two days before/);
    await page.click("#language");
    assert.match(await page.textContent("#relation-steps"), /deux jours avant/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    const html = await save(true);
    await page.click("#clear");
    assert.ok(!await page.isChecked("#include-burn"));
    await page.setInputFiles("#picker", { name: "report.html", mimeType: "text/html", buffer: Buffer.from(html) });
    await page.waitForSelector("#results");
    assert.match(await page.textContent("#metrics"), /Calories actives de la veille/);
    assert.match(await page.textContent("#daily-files"), /active_calories/);
    assert.deepEqual(issues, []);
  });

  test(name + " compares activity to the chosen sleep date in either direction", async t => {
    const browser = await playwright[name].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 568 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", req => { if (!/^(file|data|blob):/.test(req.url())) errors.push(req.url()); });
    const file = { name: "ring.zip", mimeType: "application/zip", buffer: execFileSync("python3", ["-c", script]) };
    const offset = page.locator("#relation-offset");
    const caption = () => offset.locator("option:checked").innerText();
    const pair = () => Promise.all(["x", "y", "offset"].map(key => page.inputValue("#relation-" + key)));
    await page.goto(viewer.href + "#correlations");
    assert.match(await page.innerText("#start-correlations"), /active calories/);
    assert.ok(!await page.isChecked("#include-daily"));
    await page.check("#include-daily");
    assert.ok(!await page.isChecked("#include-burn"));
    await page.check("#include-burn");
    await page.setInputFiles("#picker", file);
    await page.waitForSelector("#relation-x");
    await page.selectOption("#relation-method", "pearson");
    await page.selectOption("#relation-days", "sat_sun");
    await offset.selectOption("-1");
    assert.equal(await caption(), "Activity date");
    const shortcut = page.locator("#relation-rem");
    await shortcut.press("Enter");
    assert.deepEqual(await pair(), ["burn", "rem", "0"]);
    assert.equal(await page.inputValue("#relation-method"), "pearson");
    assert.equal(await page.inputValue("#relation-days"), "sat_sun");
    assert.equal(await caption(), "Day after activity");
    await page.selectOption("#relation-days", "all");
    assert.match(await page.innerText("#relation-score"), /Pearson r .1\.00/);
    await offset.selectOption("1");
    assert.equal(await caption(), "Two days later");
    await page.selectOption("#relation-x", "rem");
    assert.deepEqual(await pair(), ["rem", "burn", "-1"]);
    assert.equal(await caption(), "Two days later");
    await page.click("#language");
    assert.equal(await caption(), "Deux jours après");
    await offset.selectOption("1");
    assert.equal(await caption(), "Jour de l’activité");
    await page.click("#relation-walk");
    assert.deepEqual(await pair(), ["steps", "sleep", "0"]);
    assert.equal(await caption(), "Lendemain");
    await page.selectOption("#relation-y", "burn");
    assert.equal(await caption(), "Même nuit");
    await page.selectOption("#relation-x", "rem");
    await page.selectOption("#relation-y", "sleep");
    assert.equal(await caption(), "Même nuit");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.click("#clear");
    assert.ok(!await page.isChecked("#include-daily"));
    await page.setInputFiles("#picker", file);
    await page.waitForSelector("#results");
    assert.ok(await page.locator("#relation-examples").evaluate(el => el.hidden));
    assert.ok(!await page.isChecked("#include-burn"));
    assert.deepEqual(errors, []);
  });
}
