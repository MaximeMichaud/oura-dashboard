// Run against the demo app with STREAMLIT_URL=http://localhost:8501 node --test scripts/streamlit-navigation.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright";
import { waitForExpandedContent } from "./streamlit-expander.mjs";

const baseUrl = process.env.STREAMLIT_URL || "http://localhost:8501";
const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/opt/google/chrome/chrome";

async function openDashboard(t, route, width = 1440, url = baseUrl) {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 1100 } });
  const picker = (name) => page.getByRole("combobox", { name, exact: true });
  const historyLength = () => page.evaluate(() => history.length);

  async function ready(title) {
    await page.getByRole("heading", { name: title, exact: true }).waitFor();
    await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
    assert.equal(await page.getByTestId("stException").count(), 0);
  }

  async function choose(name, value, checkResult) {
    const control = picker(name);
    await control.scrollIntoViewIfNeeded();
    await control.click();
    await page.getByRole("listbox").waitFor();
    // Only the timezone list needs filtering to mount the requested option.
    if (name === "Timezone") await control.fill(value);
    const option = page.getByRole("option", { name: value, exact: true });
    // Inputs update before the rerun starts. Prefer checking the rendered
    // result. Otherwise watch script transitions between Playwright polls.
    const rerun = checkResult ? null : await page.getByTestId("stApp").evaluateHandle((app) => {
      const state = { done: false };
      const observer = new MutationObserver((changes) => {
        if (changes.some((change) => change.oldValue === "running")) {
          state.done = true;
          observer.disconnect();
        }
      });
      observer.observe(app, { attributeFilter: ["data-test-script-state"], attributeOldValue: true });
      return state;
    });
    await option.click();
    if (checkResult) {
      await checkResult();
    } else {
      await page.waitForFunction((state) => state.done, rerun);
      await rerun.dispose();
    }
    assert.equal(await picker(name).inputValue(), value);
  }

  await page.goto(`${url}/${route}`);
  await ready(route);
  await page.locator(".js-plotly-plot").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  return { page, picker, historyLength, ready, choose };
}

test("the open sidebar leaves room for scores and weekly dates on a tablet", async (t) => {
  const { page } = await openDashboard(t, "Overview", 890);
  await page.getByTestId("stSidebarNav").waitFor();
  const main = page.getByTestId("stMain");
  const weekly = main.locator(".js-plotly-plot").filter({ hasText: "Avg Steps" });
  await weekly.locator(".xtick text").first().waitFor();
  await page.evaluate(() => document.fonts.ready);

  // A word split across two lines won't trigger a horizontal overflow check.
  for (const word of ["Readiness", "Resilience"]) {
    const label = main.getByText(word, { exact: true }).first();
    assert.equal(await label.evaluate((element) => {
      const text = new Range();
      text.selectNodeContents(element);
      return text.getClientRects().length;
    }), 1, word);
  }
  for (const title of ["Sleep Duration Breakdown (hours)", "Avg Steps"]) {
    const chart = main.locator(".js-plotly-plot").filter({ hasText: title });
    await chart.scrollIntoViewIfNeeded();
    await chart.locator(".gtitle").waitFor();
    assert.deepEqual(await chart.evaluate((plot) => {
      const bounds = plot.getBoundingClientRect();
      return [...plot.querySelectorAll(".gtitle, .xtick text, .ytick text")].filter((label) => {
        const rect = label.getBoundingClientRect();
        return rect.left < bounds.left - 1 || rect.right > bounds.right + 1 || rect.bottom > bounds.bottom + 1;
      }).map((label) => label.textContent);
    }), [], title);
  }
});

test("Sleep keeps the chosen night when the date range grows", async (t) => {
  const { picker, ready, choose } = await openDashboard(t, "Sleep");
  const latest = await picker("Night").inputValue();
  const earlier = new Date(`${latest}T12:00:00Z`);
  earlier.setUTCDate(earlier.getUTCDate() - 4);
  const night = earlier.toISOString().slice(0, 10);

  await choose("Night", night);
  await ready("Sleep");
  assert.equal(await picker("Night").inputValue(), night);
  await choose("Time Range", "Last 90 days");
  await ready("Sleep");
  assert.equal(await picker("Night").inputValue(), night);
});

test("custom calendar dates persist across pages and All history restores the full range", async (t) => {
  const { page, ready, choose } = await openDashboard(t, "Overview");
  await choose("Time Range", "Custom dates");
  const calendar = page.getByTestId("stDateInput");
  const first = calendar.getByRole("group", { name: "Start and end dates start date" });
  const day = first.getByRole("spinbutton", { name: /^day,/ });
  const original = Number(await day.textContent());
  const updated = original === 1 ? 2 : original - 1;
  await day.click();
  await page.keyboard.press(original === 1 ? "ArrowUp" : "ArrowDown");
  // Leaving the whole range commits both dates. Tab alone moves inside the widget.
  await page.getByTestId("stMain").getByRole("heading", { name: "Overview", exact: true }).click();
  const [year, month] = await first.getByRole("spinbutton").allTextContents();
  const prefix = `Selected dates · ${year}-${month}-${String(updated).padStart(2, "0")} to`;
  await page.getByText(prefix).waitFor();
  await page.getByTestId("stSidebarNav").getByText("Sleep", { exact: true }).click();
  await ready("Sleep");
  await page.getByText(prefix).waitFor();
  assert.equal(Number(await day.textContent()), updated);
  await choose("Time Range", "All history");
  await ready("Sleep");
  assert.equal(await calendar.count(), 0);
  const csv = await downloadText(page, "Download sleep CSV", /^oura-demo-sleep\.csv$/);
  assert.ok(csv.trim().split("\n").length >= 91);
});

test("one Back after reloading Ring returns to Context with the selected timezone", async (t) => {
  const { page, picker, historyLength, ready, choose } = await openDashboard(t, "Overview");
  const initialLength = await historyLength();
  const timezone = (await picker("Timezone").inputValue()) === "Asia/Tokyo" ? "UTC" : "Asia/Tokyo";
  await choose("Time Range", "Last 7 days");
  await ready("Overview");
  await choose("Timezone", timezone);
  await page.waitForURL((url) => url.searchParams.get("tz") === timezone);
  await ready("Overview");

  for (const title of ["Context", "Ring"]) {
    const before = await historyLength();
    await page.getByTestId("stSidebarNav").getByText(title, { exact: true }).click();
    await ready(title);
    assert.equal(await picker("Time Range").inputValue(), "Last 7 days");
    assert.equal(await picker("Timezone").inputValue(), timezone);
    assert.deepEqual(new URL(page.url()).searchParams.getAll("tz"), [timezone]);
    assert.equal(await historyLength(), before + 1);
  }

  await page.reload();
  await ready("Ring");
  assert.equal(await picker("Timezone").inputValue(), timezone);
  assert.equal(await historyLength(), initialLength + 2);

  await page.goBack();
  assert.equal(new URL(page.url()).pathname, "/Context");
  await ready("Context");
  assert.equal(new URL(page.url()).searchParams.get("tz"), timezone);
  assert.equal(await picker("Timezone").inputValue(), timezone);
  assert.equal(await historyLength(), initialLength + 2);
});

async function settleControl(page, control) {
  // Streamlit can mount a button before the preceding charts and labels finish moving.
  await control.waitFor();
  await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
  await page.evaluate(() => document.fonts.ready);
  await control.scrollIntoViewIfNeeded();
}

async function downloadText(page, label, expectedName) {
  const button = page.getByRole("button", { name: label, exact: true });
  await settleControl(page, button);
  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  assert.match(download.suggestedFilename(), expectedName);
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

test("the home page compares measured nights and exports dates behind the workout split", async (t) => {
  const { page, choose } = await openDashboard(t, "Overview");
  await page.goto(`${baseUrl}/`);
  const main = page.getByTestId("stMain");
  await main.getByRole("heading", { name: "Sleep patterns" }).waitFor();
  await main.locator(".oura-night dt").first().waitFor();
  assert.equal(await main.locator(".oura-night dt").count(), 3);
  const cards = await main.locator(".oura-night").innerText();
  // A fast rerun can finish between browser paints. Check the chart itself
  // instead of depending on a transient "running" attribute. The demo ends
  // at the server's midnight, which can be one date away from the browser.
  const checkPattern = (days, unit) => page.waitForFunction(({ days, unit }) => {
    const plot = document.querySelector('[data-testid="stMain"] .js-plotly-plot');
    const count = plot?.data?.[0]?.x?.length;
    return Math.abs(count - days) <= 1 && plot.layout.yaxis.ticksuffix.trim() === unit;
  }, { days, unit });
  await choose("Time Range", "Last 7 days", () => checkPattern(7, "h"));
  assert.equal(await main.locator(".oura-night").innerText(), cards);
  await choose("Measure", "Temperature deviation", () => checkPattern(7, "°C"));
  await main.getByText(/reported in Readiness/).waitFor();
  await choose("Time Range", "Last 30 days", () => checkPattern(30, "°C"));
  await main.getByText("Workouts", { exact: true }).click();
  await main.getByText(/No workout logged/).first().waitFor();
  await choose("Measure", "HRV", async () => {
    // Open immediately, even if the previous chart is still on screen.
    await main.getByText("See dates and download readings", { exact: true }).click();
  });
  const csv = await downloadText(page, "Download nightly readings CSV", /^oura-demo-nightly-readings\.csv$/);
  await checkPattern(30, "ms");
  const [header, ...rows] = csv.trim().split("\n");
  assert.equal(header, "day,sleep_minutes,deep_minutes,hrv_ms,workout_previous_day");
  assert.ok(rows.some((row) => row.endsWith(",1")));
  assert.ok(rows.some((row) => row.endsWith(",0")));
  assert.ok(rows[0].endsWith(","));
  await main.getByText("Weekends", { exact: true }).click();
  await main.getByText(/Saturday and Sunday/).waitFor();
  // Changing to temperature adds an explanation above the chart. Keep the
  // already-open table and download in place while their columns change.
  await choose("Measure", "Temperature deviation", () => checkPattern(30, "°C"));
  await main.getByText(/reported in Readiness/).waitFor();
  await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
  const readings = main.locator("details").filter({ hasText: "See dates and download readings" });
  assert.ok(await readings.evaluate((details) => details.open), "Changing the measure closed the table");
  const updated = await downloadText(page, "Download nightly readings CSV", /^oura-demo-nightly-readings\.csv$/);
  assert.equal(updated.split("\n")[0], "day,sleep_minutes,deep_minutes,hrv_ms,temperature_deviation_c,weekend");
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("opening Sleep as soon as it appears keeps a single timezone across reload and Back", async (t) => {
  const { page, picker, ready, historyLength } = await openDashboard(t, "Overview");
  const original = await historyLength();
  // Activate the shortcut on the first possible frame, before slower browsers bind sidebar filters.
  await page.addInitScript(() => {
    if (location.pathname !== "/") return;
    const watch = new MutationObserver(() => {
      const target = [...document.querySelectorAll("button, a")].find((el) =>
        el.textContent.includes("Explore sleep stages and HRV"),
      );
      if (target) {
        watch.disconnect();
        target.click();
      }
    });
    watch.observe(document, { childList: true, subtree: true });
  });
  const home = `${baseUrl}/?tz=Europe%2FParis`;
  await page.goto(home);
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await ready("Sleep");
    assert.equal(await picker("Timezone").inputValue(), "Europe/Paris");
    assert.deepEqual(new URL(page.url()).searchParams.getAll("tz"), ["Europe/Paris"]);
    assert.equal(await historyLength(), original + 2);
  }
  await page.goBack();
  await page.waitForURL(home);
  assert.equal(await historyLength(), original + 2);
});

test("a night opens from home in the chosen timezone and downloads only its summary", async (t) => {
  const { page, ready, picker } = await openDashboard(t, "Overview");
  await page.goto(`${baseUrl}/?tz=Europe%2FParis`);
  await page.getByText("Explore sleep stages and HRV").click();
  await ready("Sleep");
  assert.equal(await picker("Timezone").inputValue(), "Europe/Paris");
  assert.deepEqual(new URL(page.url()).searchParams.getAll("tz"), ["Europe/Paris"]);
  const night = await picker("Night").inputValue();
  await page.getByText("HRV", { exact: true }).click();
  await page.getByText("HRV (ms) by Sleep Phase", { exact: true }).waitFor();
  await page.getByText("Separate charts", { exact: true }).click();
  await page.getByText("HRV in Bed", { exact: false }).first().waitFor();
  const summary = JSON.parse(await downloadText(page, "Download selected night JSON", /^oura-demo-night-.*\.json$/));
  assert.equal(summary.day, night);
  assert.ok(summary.primary_sleep.total_sleep_seconds > 0);
  assert.deepEqual(Object.keys(summary), ["day", "sleep_score", "primary_sleep"]);
});

test("the filtered overview CSV uses consecutive dates and leaves out other fields", async (t) => {
  const { page, choose } = await openDashboard(t, "Overview");
  await choose("Time Range", "Last 7 days");
  const csv = await downloadText(page, "Download overview CSV", /^oura-demo-overview\.csv$/);
  const [header, ...rows] = csv.trim().split("\n");
  assert.equal(header, "day,sleep_score,readiness_score,steps");
  // Seven completed days plus today if it has already synced in the chosen zone.
  assert.ok(rows.length >= 6 && rows.length <= 8);
  const days = rows.map((row) => row.split(",")[0]);
  assert.deepEqual(days, [...new Set(days)].sort());
  for (let i = 1; i < days.length; i++) assert.equal(Date.parse(days[i]) - Date.parse(days[i - 1]), 86400000);
  await page.getByText("Compare next-day scores", { exact: true }).click();
  await page.getByText(/complete pairs\./).first().waitFor();
  await page.getByText("HRV and next-day readiness", { exact: true }).click();
  await page.getByText("HRV (ms)", { exact: true }).last().waitFor();
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("Sleep exports a calendar of local times, actual durations and clock assumptions", async (t) => {
  const { page } = await openDashboard(t, "Sleep");
  await page.getByText("See every bedtime and wake-up", { exact: true }).click();
  const csv = await downloadText(page, "Download sleep schedule CSV", /^oura-demo-sleep-schedule\.csv$/);
  const [header, ...days] = csv.trim().split("\n");
  assert.equal(header, "day,bedtime,wake_time,midpoint,minutes_in_bed,clock,clock_assumed");
  assert.ok(days.length >= 30);
  assert.equal(new Set(days.map((row) => row.split(",")[0])).size, days.length);
  assert.ok(days.some((day) => /,\d\d:\d\d,\d\d:\d\d,\d\d:\d\d,\d+,.+,(True|False)$/.test(day)));

  const nights = days.filter((row) => /^[\d-]+,\d\d:\d\d,/.test(row));
  const calendar = await downloadText(page, "Download sleep calendar ICS", /^oura-demo-sleep-calendar\.ics$/);
  assert.match(calendar, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\n[^]*\r\nEND:VCALENDAR\r\n$/);
  const events = calendar.split("BEGIN:VEVENT\r\n").slice(1).map((event) => event.split("END:VEVENT")[0]);
  assert.equal(events.length, nights.length);
  assert.equal(new Set(events.map((event) => event.match(/^UID:(.+)\r$/m)[1])).size, events.length);
  for (const event of events) {
    assert.match(
      event,
      /^UID:[0-9a-f-]{36}\r\nDTSTAMP:\d{8}T\d{6}Z\r\nDTSTART:\d{8}T\d{6}Z\r\nDTEND:\d{8}T\d{6}Z\r\nSUMMARY:Demo main sleep\r\nCLASS:PRIVATE\r\nTRANSP:TRANSPARENT\r\n$/,
    );
  }
  await page.getByText(/your app decides whether a second import updates the event or adds another/).waitFor();
});

test("changing score day keeps the tag comparison visible", async (t) => {
  const { page } = await openDashboard(t, "Context");
  await page.getByRole("tab", { name: "Tags" }).click();
  await page.getByText("Explore scores around a tag", { exact: true }).click();
  await page.getByText("Next day", { exact: true }).click();
  await page.getByText(/paired with the next day's score/).waitFor();
  await page.getByText("Scores within 7 days of this entry", { exact: true }).waitFor();
  const averages = page.getByTestId("stMain").getByRole("table").filter({ hasText: "Sleep latency" });
  for (const label of ["Sleep score", "Readiness score", "HRV", "Lowest heart rate", "Time asleep", "Sleep latency"]) {
    await averages.getByText(label, { exact: true }).waitFor();
  }
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("Readiness separates the nine API fields from the app score on a phone", async (t) => {
  const { page, ready } = await openDashboard(t, "Readiness");
  await page.setViewportSize({ width: 320, height: 844 });
  const main = page.getByTestId("stMain");
  await main.getByText(/December 2026.*Oura app/).first().waitFor();
  const plot = main.locator(".js-plotly-plot").filter({ hasText: "Readiness Contributor Trends" });
  const groups = {
    Body: ["HRV Balance", "Resting HR", "Recovery Index", "Body Temp"],
    Sleep: ["Previous Night", "Sleep Balance", "Sleep Regularity"],
    Activity: ["Prev Day Activity", "Activity Balance"],
  };
  for (const [group, factors] of Object.entries(groups)) {
    await main.getByText(group, { exact: true }).click();
    const legend = plot.locator(".legendtext");
    await legend.filter({ hasText: factors[0] }).waitFor();
    await ready("Readiness");
    assert.deepEqual(await legend.allTextContents(), factors);
    assert.ok(await plot.evaluate((chart) => {
      const bounds = chart.getBoundingClientRect();
      const title = chart.querySelector(".gtitle").getBoundingClientRect();
      // The line samples can cover the title even when every label fits.
      if (chart.querySelector(".legend").getBoundingClientRect().top < title.bottom) return false;
      return [...chart.querySelectorAll(".legendtext")].every((label) => {
        const box = label.getBoundingClientRect();
        return box.left >= bounds.left - 1 && box.right <= bounds.right + 1;
      });
    }), `The ${group} legend must fit below the title`);
  }
});

test("home separates today's scores and opens Body with the selected time zone", async (t) => {
  const { page, ready, picker } = await openDashboard(t, "Overview");
  await page.goto(`${baseUrl}/?tz=America%2FToronto`);
  await page.getByText("Which scores are available today?", { exact: true }).click();
  await page.getByText(/^Scores for .*America\/Toronto/).waitFor();
  await page.getByTestId("stMetricValue").nth(2).waitFor();
  assert.equal(await page.getByTestId("stMetricValue").count(), 3);
  await page.getByTestId("stMain").getByText("Body", { exact: true }).click();
  await ready("Body");
  assert.equal(await picker("Timezone").inputValue(), "America/Toronto");
  await page.getByText(/Observed algorithm version changes/).first().waitFor();
  const main = page.getByTestId("stMain");
  await main.getByText("Breathing Disturbance Index", { exact: true }).waitFor();
  await main.getByText(/^\d+(?:\.\d+)? \/100$/).waitFor();
  await main.getByText(/^\d+\.\d mL\/kg\/min$/).first().waitFor();
  await page.getByText("Export nightly SpO₂", { exact: true }).click();
  const file = JSON.parse(await downloadText(page, "Download demo SpO₂ JSON", /^oura-demo-spo2\.json$/));
  assert.equal(file.source, "demo");
  assert.equal(file.schema, "oura-spo2-v1");
  assert.equal(file.timezone, "America/Toronto");
  assert.equal(file.nights.length, 7);
  const days = file.nights.map((night) => night.day);
  assert.deepEqual(days, [...new Set(days)].sort());
  for (const { day, sleep_end, spo2_percent } of file.nights) {
    assert.equal(sleep_end.slice(0, 10), day);
    assert.match(sleep_end, /-0[45]:00$/);
    assert.ok(Date.parse(sleep_end) <= Date.now());
    assert.ok(spo2_percent > 0 && spo2_percent <= 100);
  }
});

// The standalone demo creates local wall times. The PostgreSQL fixture stores
// fixed instants in Toronto, so changing zones must preserve each of them.
const seededUrl = process.env.STREAMLIT_SEEDED_URL;
test("the oxygen preview keeps wake instants across the date line", {
  skip: !seededUrl && "Set STREAMLIT_SEEDED_URL to the synthetic PostgreSQL app",
}, async (t) => {
  const { page, choose, picker, ready } = await openDashboard(t, "Body", 1440, seededUrl);
  if ((await picker("Timezone").inputValue()) !== "America/Toronto") await choose("Timezone", "America/Toronto");
  await page.getByText("Export nightly SpO₂", { exact: true }).click();
  const main = page.getByTestId("stMain");
  const label = await main.getByRole("button", { name: /Download (?:demo )?SpO₂ JSON/ }).innerText();
  const demo = label.includes("demo");
  const read = async () => JSON.parse(await downloadText(page, demo ? "Download demo SpO₂ JSON" : "Download SpO₂ JSON",
    demo ? /^oura-demo-spo2\.json$/ : /^oura-spo2-\d{4}-\d\d-\d\d-to-\d{4}-\d\d-\d\d\.json$/));
  const original = await read();
  assert.equal(original.nights.length, 7);
  await choose("Timezone", "Pacific/Kiritimati", async () => {
    await main.getByText(/Up to seven recent nights in Pacific\/Kiritimati/).waitFor();
  });
  await ready("Body");
  if (!demo) {
    const label = "Include wake times on the previous or next local date";
    assert.equal(await main.getByRole("checkbox", { name: label }).isChecked(), false);
    await main.getByText(label, { exact: true }).click();
  }
  await main.getByText(/The wake date in this time zone differs/).waitFor();
  await ready("Body");
  const local = await read();
  assert.equal(local.timezone, "Pacific/Kiritimati");
  assert.equal(local.source, demo ? "demo" : "oura");
  const instants = ({ nights }) => nights.map(({ day, sleep_end, spo2_percent }) =>
    [day, Date.parse(sleep_end), spo2_percent]);
  assert.deepEqual(instants(local), instants(original));
  await page.setViewportSize({ width: 320, height: 800 });
  const table = page.getByTestId("stTable").filter({ hasText: "Oura day" });
  assert.ok(local.nights.some(({ day, sleep_end }) => sleep_end.slice(0, 10) !== day));
  // Streamlit can finish the day column before rendering the wake times.
  await table.getByText(local.nights.at(-1).sleep_end.replace("T", " "), { exact: true }).waitFor();
  const rows = await table.locator("tbody tr").evaluateAll((rows) => rows.map((row) => {
    const [day, wake] = row.cells;
    const range = document.createRange();
    range.selectNodeContents(day.querySelector("p") || day);
    return [day.textContent, wake.textContent, new Set([...range.getClientRects()].map((r) => r.top)).size];
  }));
  assert.equal(rows.length, local.nights.length);
  for (const [i, { day, sleep_end }] of local.nights.entries()) {
    assert.match(sleep_end, /\+14:00$/);
    assert.deepEqual(rows[i], [day, sleep_end.replace("T", " "), 1]);
  }
});

test("a sleep comparison accepts a second CSV after an error and can be cleared", async (t) => {
  const { page, picker } = await openDashboard(t, "Sleep");
  await page.getByText("Compare with another device", { exact: true }).click();
  const template = await downloadText(page, "Download template", /^sleep-comparison-template\.csv$/);
  const night = await picker("Night").inputValue();
  assert.equal(template.split("\n")[0], "day,sleep_minutes");
  assert.ok(template.includes(`\n${night},\n`));
  const upload = async (data) => {
    await page.locator("input[type=file]").setInputFiles({ name: "watch.csv", mimeType: "text/csv", buffer: Buffer.from(data) });
    await page.getByTestId("stFileChipName").filter({ hasText: "watch.csv" }).waitFor();
    const compare = page.getByRole("button", { name: "Compare selected CSVs" });
    await settleControl(page, compare);
    await compare.click();
  };
  await upload("bad_header\nprivate_text\n");
  await page.getByText(/The first line must name/).waitFor();
  await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
  assert.equal(await page.locator("input[type=file]").count(), 1);
  await page.getByText("watch.csv", { exact: true }).waitFor({ state: "detached" });
  assert.equal(await page.getByText(/private_text/).count(), 0);
  await upload(`day,sleep_minutes\n${night},405\n`);
  await page.getByText(/1 night on both devices/).waitFor();
  await page.getByText(/The first line must name/).waitFor({ state: "detached" });
  const clear = page.getByRole("button", { name: "Clear comparison" });
  await settleControl(page, clear);
  await clear.click();
  const sample = page.getByRole("button", { name: "Try a sample watch" });
  await settleControl(page, sample);
  await sample.click();
  await page.getByText(/The watch and the Oura nights are both synthetic/).waitFor();
  await settleControl(page, clear);
  await clear.click();
  await page.getByRole("button", { name: "Download template" }).waitFor();
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("the step calendar follows the date range and the demo compares activity blocks", async (t) => {
  const { page, choose } = await openDashboard(t, "Activity");
  await page.getByText("Calendar", { exact: true }).click();
  await page.getByText("Steps Calendar", { exact: true }).waitFor();
  const calendar = page.getByText(/Days at 0 steps/);
  const countDays = (summary) => summary.match(/: (\d+)/g).reduce((n, s) => n + Number(s.slice(2)), 0);
  const initial = await calendar.innerText();
  assert.equal(countDays(initial), 31);
  // The rerun that opened the calendar can finish after the dropdown changes.
  // Wait for the new dates in the caption before checking its three counts.
  const updated = calendar.filter({ hasNotText: initial });
  await choose("Time Range", "Last 7 days", () => updated.waitFor());
  assert.equal(countDays(await updated.innerText()), 8);
  await page.getByText("Show each 5-minute period", { exact: true }).click();
  await page.getByRole("cell", { name: "Data unavailable", exact: true }).first().waitFor();
  await page.getByText("Compare with the following night", { exact: true }).click();
  await page.getByText(/Dates are matched/).waitFor();
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("Overview compares completed days and exports the same report offline", async (t) => {
  const { page } = await openDashboard(t, "Overview");
  const main = page.getByTestId("stMain");
  await main.getByText("Check missing days or compare periods", { exact: true }).click();
  const section = main.locator(".st-key-period_review");
  await section.getByText(/Days with a reading, out of/).waitFor();
  await section.getByText("Compare periods", { exact: true }).click();
  const comparison = section.getByRole("table").filter({ hasText: "First period" });
  await comparison.getByText("HRV", { exact: true }).waitFor();
  const counts = await comparison.locator("small").allTextContents();
  assert.equal(counts.length, 10);
  for (const count of counts) assert.match(count, /^\d+ of \d+ days$/);
  const toggle = section.getByText("Compare HRV with earlier periods", { exact: true });
  await settleControl(page, toggle);
  await toggle.click();
  const variation = section.getByText(/HRV difference cannot be compared with your usual variation/);
  await variation.waitFor();
  await page.getByTestId("stApp").and(page.locator('[data-test-script-state="notRunning"]')).waitFor();
  const report = await downloadText(page, "Download demo report", /^oura-demo-comparison-\d{4}-\d\d-\d\d-to-\d{4}-\d\d-\d\d\.html$/);
  assert.match(report, /Two periods compared/);
  assert.match(report, /Synthetic data only/);
  const offline = await page.context().browser().newPage();
  const requests = [];
  await offline.route("**/*", (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  await offline.setContent(report);
  const body = await offline.locator("body").textContent();
  assert.ok(body.includes(await variation.innerText()));
  assert.deepEqual(await offline.locator("td.count").allTextContents(), counts);
  const shown = await comparison.locator("td strong").allTextContents();
  const saved = await offline.locator("td.average strong").allTextContents();
  assert.deepEqual(saved, shown.map((value) => value.replace(/ ms$/, "")));
  for (const measure of ["Sleep score", "Readiness", "Time asleep", "HRV", "Steps"]) assert.ok(body.includes(measure));
  for (const width of [360, 1200]) {
    await offline.setViewportSize({ width, height: 850 });
    assert.equal(await offline.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
  }
  // US Letter at 96 CSS pixels per inch, with a third of an inch reserved on each edge.
  await offline.setViewportSize({ width: 752, height: 992 });
  await offline.emulateMedia({ media: "print" });
  assert.equal(await offline.locator("button").isVisible(), false);
  assert.equal(await offline.locator("footer").isVisible(), true);
  const overflow = await offline.evaluate(() => ({
    width: document.documentElement.scrollWidth - innerWidth,
    height: document.documentElement.scrollHeight - innerHeight,
  }));
  assert.deepEqual(overflow, { width: 0, height: 0 }, "The printable report must fit on one sheet");
  // Playwright exposes PDF output only for Chromium. Read the actual text layer, including page breaks.
  if (offline.context().browser().browserType().name() === "chromium") {
    for (const format of ["Letter", "A4"]) {
      const input = await offline.pdf({ format, printBackground: true });
      const print = spawnSync("pdftotext", ["-layout", "-", "-"], { input, encoding: "utf8" });
      if (print.error?.code === "ENOENT" && !process.env.CI) {
        t.diagnostic("Install pdftotext to check the text and page count of the exported PDFs.");
        break;
      }
      if (print.error) throw print.error;
      assert.equal(print.status, 0, print.stderr);
      assert.equal(print.stdout.split("\f").length - 1, 1, `Expected a single ${format} page`);
      const printed = print.stdout.replace(/\s+/g, " ");
      for (const value of [...saved, ...counts, "Demo data.", "Not medical advice."]) {
        assert.ok(printed.includes(value), `Missing from the ${format} PDF: ${value}`);
      }
      assert.doesNotMatch(printed, /Print or save as PDF|file:\/\//);
    }
  }
  assert.deepEqual(requests, []);
  await offline.close();
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("A sparse comparison keeps its change column inside the page with a wide fallback font", async (t) => {
  // Exercise the same dependency-free report as the CLI, with three-digit counts and wide changes.
  const report = spawnSync("python3", ["-B", "-c", `
from datetime import date, timedelta
from components.period_report import render_report
from data.periods import FIELDS

def year(start, values):
    return [dict(zip(FIELDS, values if i % 3 == 0 else [None] * len(FIELDS)),
                 day=(start + timedelta(days=i)).isoformat(), main_session=i % 3 == 0, off_all_day=False)
            for i in range(365)]

print(render_report(year(date(2026, 1, 1), (94, 11, 42510, 39600, 19.7)),
                    year(date(2027, 1, 1), (13, 95, 1900, 10711, 139.2))))
`], { cwd: new URL("../streamlit/", import.meta.url), encoding: "utf8" });
  if (report.error) throw report.error;
  assert.equal(report.status, 0, report.stderr);
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  await page.setContent(report.stdout);
  await page.addStyleTag({ content: 'body { font-family: "DejaVu Sans", sans-serif !important; }' });
  assert.equal(await page.locator("td.count b").count(), 10);
  for (const width of [320, 721, 801, 1024]) {
    await page.setViewportSize({ width, height: 850 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  }
  await page.emulateMedia({ media: "print" });
  for (const [format, width, height] of [["A4", 794, 1123], ["Letter", 816, 1056]]) {
    await page.setViewportSize({ width, height });
    const right = await page.locator("table").evaluate(table => table.getBoundingClientRect().right);
    assert.ok(right <= width - 37, format + " must keep the right margin of 10 mm");
    if (browser.browserType().name() !== "chromium") continue;
    const input = await page.pdf({ format, printBackground: false });
    const pdf = spawnSync("pdftotext", ["-bbox", "-", "-"], { input, encoding: "utf8" });
    if (pdf.error?.code === "ENOENT" && !process.env.CI) {
      t.diagnostic("Install pdftotext to check the printed margins.");
      continue;
    }
    if (pdf.error) throw pdf.error;
    assert.equal(pdf.status, 0, pdf.stderr);
    const pages = [...pdf.stdout.matchAll(/<page width="([\d.]+)"/g)];
    assert.equal(pages.length, 1);
    assert.match(pdf.stdout, /40,610/);
    const last = Math.max(...Array.from(pdf.stdout.matchAll(/xMax="([\d.]+)"/g), word => Number(word[1])));
    // PDF coordinates are in points. Allow 1 mm for font overhang and paper size rounding.
    assert.ok(Number(pages[0][1]) - last >= 9 * 72 / 25.4, format + " text entered the right margin");
  }
});

test("Sleep exports total sleep and the contribution of naps as separate columns", async (t) => {
  const { page } = await openDashboard(t, "Sleep");
  await page.getByText("Total sleep with naps", { exact: true }).click();
  const csv = await downloadText(page, "Download sleep with naps CSV", /^oura-demo-sleep-with-naps\.csv$/);
  const [header, ...days] = csv.trim().split("\n");
  assert.equal(header, "day,main_sleep_minutes,other_sleep_minutes,total_sleep_minutes,episodes,unmeasured_episodes,overlap_minutes,cross_day_overlap");
  const complete = days.map((line) => line.split(",")).filter((row) => row[1] && row[3]);
  assert.ok(complete.length > 0);
  assert.ok(complete.some((row) => Number(row[2]) > 0));
  for (const [, main, other, total] of complete) assert.equal(Number(total), Number(main) + Number(other));
  assert.equal(await page.getByTestId("stException").count(), 0);
});

test("the sleep year from Streamlit opens independently and identifies test data", async (t) => {
  const { page } = await openDashboard(t, "Overview");
  await page.goto(baseUrl + "/");
  const main = page.getByTestId("stMain");
  await main.getByText("Your sleep year", { exact: true }).click();
  await waitForExpandedContent(main.getByText("Include previous year", { exact: true }));
  const html = await downloadText(page, "Download demo sleep year", /^oura-demo-sleep-year-\d{4}\.html$/);
  const encoded = html.match(/<template id="oura-year-data">([A-Za-z0-9+/]+=*)<\/template>/)[1];
  const payload = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
  assert.equal(payload.source, "demo");
  assert.ok(payload.nights.length > 0);
  assert.ok(payload.nights.every((n) => !("steps" in n || "sleepScore" in n || "readiness" in n)));
  const viewer = await page.context().browser().newPage({ offline: true });
  await viewer.route("**/*", (route) => route.abort());
  await viewer.setContent(html);
  await viewer.locator("#demo").waitFor();
  assert.equal(await viewer.inputValue("#year"), payload.nights[0].day.slice(0, 4));
  assert.match(await viewer.locator("#center-value").textContent(), /\d/);
  assert.equal(await viewer.isVisible("#daily-note"), false);

  await main.getByText("Include scores and previous-day steps", { exact: true }).click();
  await waitForExpandedContent(main.getByText(/Nights with daily values/));
  const report = await downloadText(page, "Download demo sleep year", /^oura-demo-sleep-year-\d{4}\.html$/);
  const daily = report.match(/<template id="oura-year-data">([A-Za-z0-9+/]+=*)<\/template>/)[1];
  const decoded = JSON.parse(Buffer.from(daily, "base64").toString("utf8"));
  assert.equal(decoded.source, "demo");
  assert.deepEqual(
    decoded.nights.map(({ sleepScore, readiness, steps, ...night }) => night),
    payload.nights,
  );
  assert.ok(decoded.nights.every((night) => Number.isInteger(night.readiness) && Number.isInteger(night.sleepScore)));
  assert.ok(decoded.nights.some((night) => Number.isInteger(night.steps)));
  await viewer.goto("about:blank");
  await viewer.setContent(report);
  await viewer.locator("#demo").waitFor();
  await viewer.locator("#daily-note").waitFor();
  await viewer.getByRole("button", { name: "Previous day’s steps", exact: true }).click();
  assert.match(await viewer.locator("#center-value").textContent(), /steps$/);
  await viewer.close();
});

test("Ring shows charging and charger presence for each reading on a phone", async (t) => {
  const { page } = await openDashboard(t, "Ring", 390);
  const main = page.getByTestId("stMain");
  const chart = main.locator(".js-plotly-plot").first();
  await chart.locator(".nsewdrag").waitFor();
  const points = await chart.evaluate((plot) => {
    const { xaxis, yaxis } = plot._fullLayout;
    const trace = plot._fullData[0];
    return trace.customdata.map(([charging, docked], i) => ({
      charging,
      docked,
      level: trace.y[i],
      x: xaxis.d2p(trace.x[i]),
      y: yaxis.d2p(trace.y[i]),
    }));
  });
  assert.ok(points.length >= 28);
  for (const point of points) {
    assert.equal(point.charging, point.level < 18 ? "Yes" : "No");
    assert.equal(point.docked, point.charging);
  }
  const { x, y } = points[Math.floor(points.length / 2)];
  await chart.locator(".nsewdrag").hover({ position: { x, y } });
  const tooltip = chart.locator(".hoverlayer");
  await tooltip.getByText(/^Charging: (Yes|No)$/).waitFor();
  await tooltip.getByText(/^In charger: (Yes|No)$/).waitFor();
  const section = main.locator("details").filter({ hasText: "See battery and charging history" });
  assert.equal(await section.getByTestId("stDataFrame").count(), 0);
  await section.locator("summary").focus();
  await page.keyboard.press("Enter");
  await section.getByTestId("stDataFrame").waitFor();
  assert.equal(await main.getByTestId("stException").count(), 0);
  assert.ok(await main.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
});

test("small slices keep readable values and contrasting text on a phone", async (t) => {
  const { page } = await openDashboard(t, "Sleep", 320);

  async function check(title, unit) {
    const plot = page.locator(".js-plotly-plot").filter({ hasText: title });
    await plot.locator(".legendtext").first().waitFor();
    await plot.scrollIntoViewIfNeeded();
    const { legends, slices } = await plot.evaluate((el) => {
      function luminance(element) {
        const [r, g, b] = getComputedStyle(element).fill.match(/[\d.]+/g).map(Number).map((c) => {
          const v = c / 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
      const legends = [...el.querySelectorAll(".legendtext")].map((node) => node.textContent);
      const slices = [...el.querySelectorAll(".slice")].map((node) => {
        const text = node.querySelector("text");
        const label = node.__data__.label;
        if (!text || +getComputedStyle(text).opacity === 0 || !text.getBoundingClientRect().width) return { label };
        const matrix = text.getScreenCTM();
        const pixels = Math.hypot(matrix.a, matrix.b) * parseFloat(getComputedStyle(text).fontSize);
        const light = luminance(text);
        const fill = luminance(node.querySelector("path"));
        const ratio = (Math.max(light, fill) + 0.05) / (Math.min(light, fill) + 0.05);
        return { label, pixels, ratio };
      });
      return { legends, slices };
    });
    assert.ok(slices.length >= 2, title);
    assert.ok(slices.some(({ pixels }) => pixels), title);
    for (const { label, pixels, ratio } of slices) {
      if (pixels !== undefined) {
        assert.ok(pixels >= 11.99, label + " drawn at " + pixels + " px");
        assert.ok(ratio >= 4.5, label + " contrast " + ratio);
      }
      assert.ok(legends.includes(label), label);
      assert.match(label, unit);
    }
  }

  await check("Sleep Phases (minutes)", / · [\d.]+ min$/);
  await page.goto(baseUrl + "/Activity");
  await check("Activity Breakdown (hours)", / · [\d.]+ h$/);
  await check("Workout Types", / · [\d,]+$/);
  await page.goto(baseUrl + "/Heart_Rate");
  await check("Samples by Source", / · [\d,]+$/);
});
