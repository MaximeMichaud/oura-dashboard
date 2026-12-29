import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import playwright from "playwright";
import { SavedYear } from "../web/year/saved-year.mjs";
import { OuraYear } from "../web/year/summary.mjs";

const viewer = new URL("../streamlit/year/index.html", import.meta.url).href;
const report = {
  source: "dashboard", skipped: 0,
  nights: [
    { day: "2026-12-31", sleep: 25199, deep: 0, steps: 0, sleepScore: 82 },
    { day: "2027-01-01", sleep: 25237, deep: 2369, hrv: 47.8, low: 52, steps: 12345 },
  ],
  view: { year: 2026, metric: "sleep", month: 11, pin: 364, fr: true },
};
const encode = (data) => Buffer.from(JSON.stringify(data)).toString("base64");
const template = (b64) => '<template id="oura-year-data">' + b64 + '</template>';
const html = (data) => template(encode(data));
const blob = (s) => new Blob([s], { type: "text/html" });
const file = (s, name = "saved-report.html") => ({ name, mimeType: "text/html", buffer: Buffer.from(s) });

test("read only the saved night data and keep the existing validation rules", async () => {
  const valid = html(report);
  const payload = await SavedYear.read(blob("<!doctype html>" + valid));
  assert.deepEqual(payload, report);
  assert.equal(OuraYear.collection(payload).days.get("2026-12-31").deep, 0);
  assert.equal(OuraYear.collection(payload).days.get("2026-12-31").steps, 0);
  for (const data of [
    valid + valid, valid.slice(0, -1), template("!"), template("abcd"), template(""), "",
    html({ source: "unknown", nights: report.nights }), html(null),
  ]) await assert.rejects(SavedYear.read(blob(data)));
  const malformed = await SavedYear.read(blob(html({ ...report, nights: [report.nights[1], report.nights[1]] })));
  assert.throws(() => OuraYear.collection(malformed), /distinct/);
  const original = await readFile(new URL(viewer));
  await assert.rejects(SavedYear.read(blob(original)), { code: "EMPTY_VIEWER" });
  let touched = false;
  await assert.rejects(SavedYear.read({ size: 32 * 1024 ** 2 + 1, text() { touched = true; } }), { code: "TOO_BIG" });
  assert.equal(touched, false);
});

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " reopens a private report as data, never running the old page or keeping it in another copy", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ locale: "en-US", offline: true, viewport: { width: 320, height: 568 } });
    const errors = [];
    page.setDefaultTimeout(6500);
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("request", (r) => { if (!/^(?:file|data|blob):/.test(r.url())) errors.push(r.url()); });
    const download = async (button) => {
      const event = page.waitForEvent("download");
      await page.click(button);
      const item = await event;
      return readFile(await item.path());
    };
    await page.goto(viewer + "?lang=en#reopen");
    assert.ok(await page.isVisible("#start-report"));
    assert.ok(await page.isHidden("#include-daily"));
    assert.match(await page.getAttribute("#picker", "accept"), /\.html/);
    const old = '<!doctype html><script>window.oldViewerRan = true</script>' +
      '<img src="https://example.invalid/old-viewer.png">' + html(report);
    const chooser = page.waitForEvent("filechooser");
    await page.locator("#choose").press("Enter");
    await (await chooser).setFiles(file(old));
    await page.waitForSelector("#stored");
    assert.equal(await page.evaluate(() => window.oldViewerRan), undefined);
    assert.equal(page.url(), viewer + "?lang=en#reopen");
    assert.equal(await page.locator("html").getAttribute("lang"), "fr");
    assert.equal(await page.inputValue("#year"), "2026");
    assert.equal(await page.inputValue("#date"), "2026-12-31");
    await page.click("#export");
    const next = await download("#save-report");
    assert.doesNotMatch(next.toString(), /oldViewerRan|old-viewer\.png|saved-report\.html/);
    const saved = await SavedYear.read(blob(next));
    assert.deepEqual(saved.nights.map((r) => [r.day, r.sleep, r.steps]), [
      ["2026-12-31", 25199, 0], ["2027-01-01", 25237, 12345],
    ]);
    await page.click("#clear");
    const blank = await download("#save-tool");
    await assert.rejects(SavedYear.read(blob(blank)), { code: "EMPTY_VIEWER" });
    await page.setInputFiles("#picker", file(blank));
    await page.waitForSelector("#notice");
    assert.match(await page.innerText("#notice"), /vierge/);
    await page.goto(viewer + "?lang=en");
    await page.setInputFiles("#picker", file(next));
    await page.waitForSelector("#stored");
    assert.equal(await page.inputValue("#year"), "2026");
    await page.click("#clear");
    await page.setInputFiles("#picker", file(html({ ...report, nights: [] })));
    await page.waitForSelector("#notice");
    assert.ok(await page.isHidden("#results"));
    assert.doesNotMatch(await page.textContent("#notice"), /saved-report|2026|25199/);
    for (const [route, target] of [
      ["spreadsheet", "#sheet-dialog"], ["sleep-calendar", "#calendar[open]"], ["sleep-log", "#log-dialog"],
      ["compare-dates", "#ranges-dialog"], ["mark-nights", "#ranges-dialog"],
    ]) {
      await page.goto(viewer + "?lang=en#" + route);
      await page.waitForSelector("#start-year", { state: "hidden" });
      assert.match(await page.getAttribute("#picker", "accept"), /\.html/);
      await page.setInputFiles("#picker", file(next));
      await page.waitForSelector(target);
      assert.equal(await page.inputValue("#year"), "2026");
      await page.reload();
    }
    await page.goto(viewer + "?lang=en#overnight");
    await page.waitForSelector("#start-trace");
    assert.doesNotMatch(await page.getAttribute("#picker", "accept"), /\.html/);
    await page.setInputFiles("#picker", file(next));
    await page.waitForSelector("#trace-unavailable");
    assert.deepEqual(errors, []);
  });
}
