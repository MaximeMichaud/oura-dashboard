import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright";

const baseUrl = process.env.GRAFANA_URL || "http://localhost:3000";
const outputRoot = path.join(os.tmpdir(), "panels");
const args = process.argv.slice(2);
const seeded = args.includes("--seeded");
const requested = args.filter((arg) => arg !== "--seeded");
const defaultUids = [
  "oura-overview",
  "oura-sleep",
  "oura-readiness",
  "oura-activity",
  "oura-body",
  "oura-heart-rate",
  "oura-context",
  "oura-ring",
];
const uids = requested.length ? requested : defaultUids;
const viewports = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 320, height: 844 },
};
const allowedEmptyPanels = new Set([
  "oura-body:13",
  "oura-body:14",
  "oura-context:4",
  "oura-context:5",
  "oura-context:6",
]);

const systemChrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/opt/google/chrome/chrome";
const panelError = /Query error|Panel plugin not found|An unexpected error|Data outside time range/i;
let failures = 0;

function hasReadings(frame) {
  // An empty query can return a time column or a row of null aggregates.
  return frame.schema?.fields?.some(
    (field, i) =>
      field.type !== "time" && field.name !== "Oura day" && frame.data?.values?.[i]?.some((v) => v != null && v !== ""),
  );
}

function monitorPage(page) {
  const state = {
    browserErrors: [],
    consoleErrors: [],
    requestFailures: [],
    responseErrors: [],
    datasourceChecks: [],
  };

  page.on("pageerror", (error) => state.browserErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource:")) {
      state.consoleErrors.push(message.text());
    }
  });
  page.on("requestfailed", (request) => {
    const error = request.failure()?.errorText;
    if (error !== "net::ERR_ABORTED") {
      state.requestFailures.push({ url: request.url(), error });
    }
  });
  page.on("response", (response) => {
    const responsePath = new URL(response.url()).pathname;
    const isExpectedAnonymousResponse = response.status() === 401 && responsePath === "/api/user/stars";
    if (response.status() >= 400 && !isExpectedAnonymousResponse) {
      state.responseErrors.push({ status: response.status(), url: response.url() });
    }
    if (response.url().includes("/api/ds/query")) {
      state.datasourceChecks.push(
        (async () => {
          if (!response.ok()) {
            return { error: `HTTP ${response.status()} from ${response.url()}` };
          }
          try {
            const body = await response.json();
            const results = Object.values(body.results || {});
            const errors = results.map((result) => result.error).filter(Boolean);
            return {
              error: errors.join("; "),
              populated: results.some((result) => result.frames?.some(hasReadings)),
            };
          } catch (error) {
            if (
              error.message.includes("Network.getResponseBody") &&
              (error.message.includes("No resource") ||
                error.message.includes("Response body is not available for a response that was navigated away from"))
            ) {
              return null;
            }
            return { error: `Invalid datasource response: ${error.message}` };
          }
        })(),
      );
    }
  });

  return state;
}

async function consumeIssues(page, state, requireReadings = false) {
  const checks = await Promise.all(state.datasourceChecks.splice(0));
  const datasourceErrors = checks.map((check) => check?.error).filter(Boolean);
  if (requireReadings && !checks.some((check) => check?.populated)) {
    datasourceErrors.push("No readings returned for this panel from the test database");
  }
  const issues = {
    browserErrors: state.browserErrors.splice(0),
    consoleErrors: state.consoleErrors.splice(0),
    requestFailures: state.requestFailures.splice(0),
    responseErrors: state.responseErrors.splice(0),
    datasourceErrors,
    overflow: await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2),
  };
  return issues;
}

function hasIssues(issues) {
  return (
    issues.browserErrors.length ||
    issues.consoleErrors.length ||
    issues.requestFailures.length ||
    issues.responseErrors.length ||
    issues.datasourceErrors.length ||
    issues.clippedLabels?.length ||
    issues.overflow
  );
}

// Tables and legends can scroll within a panel even if the dashboard fits the screen.
async function clippedLabels(page, labels) {
  const clipped = [];
  for (const label of labels) {
    const visible = await page.getByText(label, { exact: true }).first().evaluateAll(([cell]) => {
      if (!cell) return false;
      const range = document.createRange();
      range.selectNodeContents(cell);
      const { left, right, width } = range.getBoundingClientRect();
      if (!width || left < 0 || right > window.innerWidth) return false;
      for (let node = cell; node; node = node.parentElement) {
        if (getComputedStyle(node).overflowX === "visible") continue;
        const bounds = node.getBoundingClientRect();
        if (left < bounds.left - 1 || right > bounds.right + 1) return false;
      }
      return true;
    });
    if (!visible) clipped.push(String(label));
  }
  return clipped;
}

async function resolveScroller(page) {
  const tagged = page.locator('[data-testid*="DashboardEditPaneSplitter body container"]').first();
  try {
    await tagged.waitFor({ state: "visible", timeout: 5000 });
    const scrollable = await tagged.evaluate((element) =>
      /^(auto|scroll)$/.test(getComputedStyle(element).overflowY) &&
      element.scrollHeight > element.clientHeight + 2,
    );
    if (scrollable) return tagged;
  } catch {
    // Grafana 13.2+ no longer renders this test id.
  }
  const handle = await page.evaluateHandle(() => {
    let best = null;
    let bestArea = 0;
    for (const el of document.querySelectorAll("div")) {
      if (el.scrollHeight <= el.clientHeight + 2) continue;
      if (!/^(auto|scroll)$/.test(getComputedStyle(el).overflowY)) continue;
      const area = el.clientWidth * el.clientHeight;
      if (area > bestArea) {
        best = el;
        bestArea = area;
      }
    }
    return best;
  });
  return handle.asElement();
}

async function verifyDashboardMenu(page, uid) {
  await page.getByText("All dashboards", { exact: true }).click({ timeout: 10000 });
  try {
    // Grafana omits the open dashboard from its tag-based menu.
    await Promise.all(defaultUids.filter((other) => other !== uid).map((other) =>
      page.locator(`a[role="menuitem"][href^="/d/${other}/"]`).waitFor({ state: "visible", timeout: 10000 }),
    ));
  } finally {
    await page.keyboard.press("Escape");
  }
  await page.locator('a[role="menuitem"][href^="/d/oura-"]').first().waitFor({ state: "hidden", timeout: 5000 });
}

async function captureScrollableDashboard(page, screenshotPath) {
  const scroller = await resolveScroller(page);
  const containerDimensions = scroller
    ? await scroller.evaluate((element) => ({
        clientHeight: element.clientHeight,
        scrollHeight: element.scrollHeight,
      }))
    : { clientHeight: 0, scrollHeight: 0 };
  const windowDimensions = await page.evaluate(() => ({
    clientHeight: window.innerHeight,
    scrollHeight: document.documentElement.scrollHeight,
  }));
  const useWindow =
    !scroller ||
    (containerDimensions.scrollHeight <= containerDimensions.clientHeight + 2 &&
      windowDimensions.scrollHeight > windowDimensions.clientHeight + 2);
  const dimensions = useWindow ? windowDimensions : containerDimensions;
  const maxScrollTop = Math.max(0, dimensions.scrollHeight - dimensions.clientHeight);
  const step = Math.max(1, Math.floor(dimensions.clientHeight * 0.8));
  const positions = [];
  for (let scrollTop = 0; scrollTop < maxScrollTop; scrollTop += step) {
    positions.push(scrollTop);
  }
  positions.push(maxScrollTop);

  const parsedPath = path.parse(screenshotPath);
  const clippedTitles = new Set();
  for (const [index, scrollTop] of [...new Set(positions)].entries()) {
    let actualScrollTop;
    if (useWindow) {
      actualScrollTop = await page.evaluate((top) => {
        window.scrollTo({ top, behavior: "instant" });
        return window.scrollY;
      }, scrollTop);
    } else {
      actualScrollTop = await scroller.evaluate((element, top) => {
        element.scrollTo({ top, behavior: "instant" });
        return element.scrollTop;
      }, scrollTop);
    }
    if (scrollTop > 2 && actualScrollTop < 1) {
      throw new Error(`Dashboard did not scroll to ${scrollTop}px`);
    }
    await page.waitForTimeout(750);
    await page.waitForLoadState("networkidle", { timeout: 30000 });
    // Grafana mounts panels as they enter the viewport.
    const clipped = await page.getByRole("heading", { level: 2 }).evaluateAll((headings) =>
      headings.filter((h) => h.clientWidth && h.scrollWidth > h.clientWidth + 1).map((h) => h.textContent),
    );
    for (const title of clipped) clippedTitles.add(title);
    await page.screenshot({
      path: path.join(parsedPath.dir, `${parsedPath.name}-scroll-${String(index + 1).padStart(2, "0")}${parsedPath.ext}`),
    });
  }

  if (useWindow) {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  } else {
    await scroller.evaluate((element) => element.scrollTo({ top: 0, behavior: "instant" }));
  }
  await page.waitForTimeout(250);
  await page.screenshot({ path: screenshotPath });
  return [...clippedTitles];
}

// Grafana may start the query after a quiet stretch during dashboard loading.
// Listen before navigation and wait for the solo panel's own result.
async function queryFrame(page, url, matches) {
  const [response] = await Promise.all([
    page.waitForResponse((res) => {
      if (!res.url().includes("/api/ds/query") || res.request().method() !== "POST") return false;
      const { queries = [], to } = res.request().postDataJSON() ?? {};
      return queries.some((q) => q.refId === "A" && q.rawSql && matches(q.rawSql, Number(to)));
    }),
    page.goto(url, { waitUntil: "domcontentloaded" }),
  ]);
  return (await response.json())?.results?.A?.frames?.[0];
}

async function validatePastWindow(browser, uid, slug) {
  const spec = {
    "oura-overview": [10, 30],
    "oura-activity": [5, 30],
    "oura-readiness": [3, 7],
  }[uid];
  if (!spec) return;
  const [panelId, days] = spec;
  const context = await browser.newContext({ timezoneId: "UTC" });
  try {
    const page = await context.newPage();
    const range = new URLSearchParams({ panelId: String(panelId), from: "now-14d", to: "now-7d", timezone: "UTC" });
    const start = Date.now();
    const day = 86400000;
    // The first request can still end today. Wait for Grafana to resolve
    // $calendar_shift, then check every returned date independently.
    const frame = await queryFrame(page, `${baseUrl}/d-solo/${uid}/${slug}?orgId=1&${range}`, (sql, to) =>
      sql.includes("GREATEST(") && to < start - 6 * day,
    );
    const dateField = frame?.schema.fields.findIndex((field) => field.name === "Oura day");
    const dates = frame?.data.values[dateField];
    const correct = [start, Date.now()].some((clock) => {
      const last = Math.floor(clock / day) - 7;
      return dates?.length === days && dates.every((d, i) => d === new Date((last - days + 1 + i) * day).toISOString().slice(0, 10));
    });
    if (!correct) throw new Error(`${uid} panel ${panelId}: expected ${days} days ending a week ago in UTC`);
  } finally {
    await context.close();
  }
}

// A nonempty query can still produce an empty XY chart when the time axis
// has just one instant. Isolate one seeded sample and read the rendered dot.
async function validateSingleSample(browser, uid, slug) {
  const pulse = uid === "oura-heart-rate";
  if (!pulse && uid !== "oura-ring") return;
  const context = await browser.newContext({ timezoneId: "Asia/Tokyo", viewport: viewports.mobile });
  try {
    const page = await context.newPage();
    const open = (from, to) => {
      const query = new URLSearchParams({ orgId: "1", panelId: "5", from, to, timezone: "UTC" });
      const table = pulse ? "heartrate" : "ring_battery_level";
      return queryFrame(page, `${baseUrl}/d-solo/${uid}/${slug}?${query}`, (sql) => sql.includes("FROM " + table));
    };
    const frame = await open("now-8d", "now-7d");
    const columns = frame?.data.values;
    const instant = columns?.[0]?.[0];
    if (!Number.isFinite(instant)) throw new Error("Missing seeded sample");
    // The seed places readings at least 30 minutes apart.
    await open(String(instant - 300000), String(instant + 300000));
    const dot = await page.waitForFunction(() => {
      const canvas = document.querySelector(".uplot canvas");
      const area = document.querySelector(".u-over")?.getBoundingClientRect();
      if (!canvas || !area?.width) return;
      const box = canvas.getBoundingClientRect();
      const x = Math.round(area.left + area.width / 2);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const pixels = ctx.getImageData(x - box.left, 0, 1, canvas.height).data;
      for (let i = 0; i < pixels.length; i += 4) {
        const [r, g, b, alpha] = pixels.subarray(i, i + 4);
        // Axes, text and grid lines are neutral. A source or battery dot has color.
        if (alpha > 150 && Math.max(r, g, b) - Math.min(r, g, b) > 40) {
          return { x, y: box.top + i / 4 + 1 };
        }
      }
    }, undefined, { timeout: 10000 });
    const { x, y } = await dot.jsonValue();
    await page.mouse.move(x, y);
    const iso = new Date(instant).toISOString();
    const value = pulse ? columns[2][0].toFixed(1) + " bpm" : columns[1][0] + "%";
    const expected = [iso.slice(0, 10), iso.slice(11, 19) + " +0000", value];
    if (pulse) expected.push(columns[1][0]);
    await page.waitForFunction(
      (parts) => parts.every((part) => document.body.innerText.includes(part)),
      expected,
      { timeout: 5000 },
    );
  } finally {
    await context.close();
  }
}

// A missing day on a narrow time axis used to show a neighbor's reading
// under the missing date. Check the dates that Grafana actually renders.
async function validateDailyGap(browser, uid, slug) {
  if (uid !== "oura-body") return;
  const context = await browser.newContext({ timezoneId: "Asia/Tokyo", viewport: viewports.mobile });
  try {
    const page = await context.newPage();
    const day = 86400000;
    const to = Math.floor(Date.now() / day) * day;
    const from = to - 30 * day;
    const params = new URLSearchParams({ orgId: "1", panelId: "16", from, to, timezone: "UTC" });
    const frame = await queryFrame(page, `${baseUrl}/d-solo/${uid}/${slug}?${params}`, (sql) =>
      sql.includes("pulse_wave_velocity"),
    );
    const [times, readings, , dates] = frame.data.values;
    const observed = new Map();
    for (const [i, stamp] of times.entries()) {
      // The database and Grafana both use UTC here. A clipped end still has a date.
      if (new Date(stamp).toISOString().slice(0, 10) !== dates[i])
        throw new Error("Pulse wave velocity point outside its Oura day");
      if (Number.isFinite(readings[i])) observed.set(stamp, { date: dates[i], value: readings[i] });
    }
    const before = [...observed.keys()].find((t) => !observed.has(t + day) && observed.has(t + 2 * day));
    if (before == null) throw new Error("Need readings on either side of a missing day");
    const plot = page.locator(".u-over").first();
    await plot.waitFor({ state: "visible" });
    await page.waitForLoadState("networkidle");
    const box = await plot.boundingBox();
    const seen = new Set();
    for (const offset of [0, 0.5, 0.9, 1, 1.1, 1.5, 2]) {
      const fraction = (before + offset * day - from) / (to - from);
      await page.mouse.move(box.x + box.width * fraction, box.y + box.height / 2);
      if (offset === 0 || offset === 2) {
        const expected = observed.get(before + offset * day).date;
        await page.waitForFunction((day) => document.body.innerText.includes(day), expected, { timeout: 5000 });
      }
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const label = await page.locator("body").innerText();
      const tip = label.match(/(\d{4}-\d\d-\d\d)\s+PWV\s+([\d.]+)\s*m\/s/);
      if (!tip) continue;
      const reading = [...observed.values()].find((r) => r.date === tip[1]);
      if (reading?.value.toFixed(2) !== tip[2]) throw new Error("Pulse wave velocity tooltip disagrees with its date");
      seen.add(tip[1]);
    }
    if (!seen.has(observed.get(before).date) || !seen.has(observed.get(before + 2 * day).date)) {
      throw new Error("Missing pulse wave velocity tooltip");
    }
  } finally {
    await context.close();
  }
}

async function validateDashboard(uid) {
  let browser;
  try {
    const response = await fetch(`${baseUrl}/api/dashboards/uid/${uid}`);
    if (!response.ok) {
      console.error(`${uid}: dashboard API returned ${response.status}`);
      failures += 1;
      return;
    }
    const payload = await response.json();
    const panels = payload.dashboard.panels.filter((panel) => panel.type !== "row");
    const slug = payload.meta.slug || uid;
    const dashboardFrom = payload.dashboard.time?.from || "now-30d";
    const dashboardTo = payload.dashboard.time?.to || "now";
    const outputDir = path.join(outputRoot, uid);
    await fs.mkdir(outputDir, { recursive: true });
    browser = await chromium.launch({
      headless: true,
      ...(existsSync(systemChrome) ? { executablePath: systemChrome } : {}),
    });

    for (const [viewportName, viewport] of Object.entries(viewports)) {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      const state = monitorPage(page);
      const range = `from=${encodeURIComponent(dashboardFrom)}&to=${encodeURIComponent(dashboardTo)}`;

      const dashboardUrl = `${baseUrl}/d/${uid}/${slug}?orgId=1&${range}`;
      await page.goto(dashboardUrl, { waitUntil: "networkidle", timeout: 30000 });
      await page.getByRole("heading").first().waitFor({ state: "visible", timeout: 30000 });
      await page.waitForTimeout(1000);
      await verifyDashboardMenu(page, uid);
      const clippedTitles = await captureScrollableDashboard(page, path.join(outputDir, `dashboard-${viewportName}.png`));
      const dashboardText = await page.locator("body").innerText();
      const dashboardIssues = await consumeIssues(page, state);
      const dashboardHasError = panelError.test(dashboardText);
      if (dashboardHasError || clippedTitles.length || hasIssues(dashboardIssues)) {
        failures += 1;
        console.error(
          `${uid} dashboard (${viewportName}) failed: ` +
            JSON.stringify({ dashboardHasError, clippedTitles, ...dashboardIssues }),
        );
      }

      for (const panel of panels) {
        const url = `${baseUrl}/d-solo/${uid}/${slug}?orgId=1&panelId=${panel.id}&${range}`;
        await page.goto(url, { waitUntil: "networkidle", timeout: 30000 });
        await page.getByRole("heading").first().waitFor({ state: "visible", timeout: 30000 });
        await page.waitForLoadState("networkidle");
        await page.waitForTimeout(750);
        const bodyText = await page.locator("body").innerText();
        const key = `${uid}:${panel.id}`;
        const hasNoData = bodyText.includes("No data");
        const hasError = panelError.test(bodyText);
        const issues = await consumeIssues(page, state, seeded);
        if (seeded && key === "oura-overview:14") {
          issues.clippedLabels = await clippedLabels(page, ["daily_cardiovascular_age", "Status", "Fresh"]);
        }
        if (seeded && (key === "oura-sleep:10" || key === "oura-sleep:11")) {
          const unit = panel.id === 10 ? "bpm" : "ms";
          issues.clippedLabels = await clippedLabels(page, [unit, /^Min: /, /^Mean: /, /^Max: /]);
        }

        if (hasError || hasIssues(issues) || (hasNoData && (seeded || !allowedEmptyPanels.has(key)))) {
          failures += 1;
          console.error(
            `${uid} panel ${panel.id} (${viewportName}) failed: ` +
              JSON.stringify({ hasError, hasNoData, ...issues }),
          );
        }

        const filename = `panel-${String(panel.id).padStart(2, "0")}-${viewportName}.png`;
        await page.screenshot({ path: path.join(outputDir, filename), fullPage: true });
      }
      await context.close();
    }
    if (seeded) {
      await validatePastWindow(browser, uid, slug);
      await validateSingleSample(browser, uid, slug);
      await validateDailyGap(browser, uid, slug);
    }
    console.log(`${uid}: captured ${panels.length} panels and full dashboards at desktop and mobile sizes`);
  } finally {
    await browser?.close();
  }
}

// CI renders over 200 panels in its own seeded stack. Keep a live dashboard
// sequential and give each concurrent check its own browser and output folder.
const remaining = [...new Set(uids)];
async function runChecks() {
  while (remaining.length) {
    const uid = remaining.shift();
    try {
      await validateDashboard(uid);
    } catch (error) {
      failures += 1;
      console.error(uid, error);
    }
  }
}

await Promise.all(Array.from({ length: seeded ? 2 : 1 }, runChecks));

if (failures) {
  console.error(`Dashboard validation failed with ${failures} issue(s).`);
  process.exit(1);
}

console.log(`Dashboard validation passed. Screenshots: ${outputRoot}`);
