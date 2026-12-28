// Cross-check only the synthetic history from tests/fixtures/year-check.sql.
// Exercise the real downloads, including the year boundary when the 90 nights span January.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { chromium, firefox, webkit } from "playwright";
import { waitForExpandedContent } from "./streamlit-expander.mjs";

const [sql, terminal] = process.argv.slice(2);
const baseUrl = process.env.STREAMLIT_URL || "http://localhost:8501";
const rows = JSON.parse(await readFile(sql, "utf8"));
assert.equal(rows.length, 90);
assert.equal(new Set(rows.map((row) => row.day)).size, 90);
assert.equal(rows.filter((row) => row.steps != null).length, 89);

// Oura writes the local clock and UTC offset in the timestamp. Take the minute
// from the string, without consulting the host's or the browser's time zone.
function minute(iso) {
  const [, h, m] = iso.match(/T(\d\d):(\d\d):/);
  return Number(h) * 60 + Number(m);
}
const expected = rows.map(({ bedtime_start, bedtime_end, ...values }) => ({
  ...values,
  bed: minute(bedtime_start),
  wake: minute(bedtime_end),
}));
function check(html, name) {
  const [, encoded] = html.match(/<template id="oura-year-data">([^<]+)<\/template>/);
  const payload = JSON.parse(Buffer.from(encoded, "base64").toString());
  assert.equal(payload.skipped, 0);
  const actual = payload.nights.map((night) => ({ steps: null, ...night }));
  assert.deepEqual(actual, expected);
  console.log(name + " matches PostgreSQL on all 90 dates and eleven measures.");
}
check(await readFile(terminal, "utf8"), "Terminal");

// The ZIP is generated in memory. Include the previous calendar day's activity,
// even on January 1. Reverse the sleep rows so positional joins cannot pass.
const archive = execFileSync(
  "python3",
  [
    "-c",
    `
import json, sys, zipfile
from datetime import date, timedelta
nights = json.load(sys.stdin)
with zipfile.ZipFile(sys.stdout.buffer, "w", zipfile.ZIP_DEFLATED) as archive:
    def write(name, header, rows):
        lines = [';'.join(map(str, row)) for row in rows]
        archive.writestr("App Data/" + name + ".csv", "\\n".join([header, *lines]))
    write("sleepmodel", "day;type;total_sleep_duration;deep_sleep_duration;light_sleep_duration;rem_sleep_duration;average_hrv;lowest_heart_rate;bedtime_start;bedtime_end",
          ((n["day"], "long_sleep", n["sleep"], n["deep"], n["light"], n["rem"], n["hrv"], n["low"], n["bedtime_start"], n["bedtime_end"]) for n in reversed(nights)))
    write("dailysleep", "day;score", ((n["day"], n["sleepScore"]) for n in nights))
    write("dailyreadiness", "score;day", ((n["readiness"], n["day"]) for n in nights))
    write("dailyactivity", "day;steps", ((date.fromisoformat(n["day"]) - timedelta(days=1), n["steps"]) for n in nights if n["steps"] is not None))
`,
  ],
  { input: JSON.stringify(rows) },
);

async function download(page, button) {
  const pending = page.waitForEvent("download");
  await button.click();
  const chunks = [];
  for await (const chunk of await (await pending).createReadStream()) chunks.push(chunk);
  return Buffer.concat(chunks).toString();
}

async function checkDownloads(browser) {
  const ui = await browser.newPage({ timezoneId: "Europe/Paris" });
  await ui.goto(baseUrl + "/?tz=America%2FToronto");
  const main = ui.getByTestId("stMain");
  await main.getByText("Your sleep year", { exact: true }).click();
  const button = main.getByRole("button", { name: /^Download (your|demo) sleep years?$/ });
  await waitForExpandedContent(button);
  await main.getByText("Include previous year", { exact: true }).click();
  const twoYears = rows[0].day.slice(0, 4) !== rows.at(-1).day.slice(0, 4);
  await waitForExpandedContent(main.getByText(twoYears ? /Both years are in the file/ : /The file only includes/));
  await main.getByText("Include scores and previous-day steps", { exact: true }).click();
  await waitForExpandedContent(main.getByText(/Nights with daily values/));
  await main.getByText("Include light and REM sleep", { exact: true }).click();
  await waitForExpandedContent(main.getByText(/Light sleep: 90 · REM sleep: 90/));
  check(await download(ui, button), "Streamlit");
  await ui.close();

  const viewer = await browser.newPage({
    offline: true,
    timezoneId: "Asia/Tokyo",
    viewport: { width: 360, height: 800 },
  });
  const external = [];
  viewer.on("request", (request) => {
    if (/^https?:/.test(request.url())) external.push(new URL(request.url()).origin);
  });
  await viewer.goto(new URL("../streamlit/year/index.html", import.meta.url).href);
  await viewer.check("#include-daily");
  await viewer
    .locator("#picker")
    .setInputFiles({ name: "test.zip", mimeType: "application/zip", buffer: archive });
  await viewer.waitForSelector("#daily-files-box");
  await viewer.click("#export");
  check(await download(viewer, viewer.locator("#save-report")), "Offline ZIP viewer");
  assert.deepEqual(external, []);
}

const engines = { chromium, firefox, webkit };
for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  console.log("Comparing Streamlit and ZIP downloads in " + engine);
  const browser = await engines[engine].launch({ headless: true });
  try {
    await checkDownloads(browser);
  } finally {
    await browser.close();
  }
}
