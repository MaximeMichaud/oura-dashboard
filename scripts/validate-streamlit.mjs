import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright";

const baseUrl = process.env.STREAMLIT_URL || "http://localhost:8501";
const outputRoot = path.join(os.tmpdir(), "streamlit");
const pages = [
  { route: "", slug: "root", title: "Oura Dashboard", icon: "health_metrics", expectPlot: false },
  { route: "Overview", title: "Overview", icon: "dashboard", expectPlot: true },
  { route: "Sleep", title: "Sleep", icon: "bedtime", expectPlot: true, requiredText: "Sleep Contributors" },
  { route: "Readiness", title: "Readiness", icon: "bolt", expectPlot: true },
  { route: "Activity", title: "Activity", icon: "directions_run", expectPlot: true },
  { route: "Body", title: "Body", icon: "monitor_heart", expectPlot: true },
  { route: "Heart_Rate", title: "Heart Rate", icon: "favorite", expectPlot: true },
  { route: "Context", title: "Context", icon: "event_note", expectPlot: false },
  { route: "Ring", title: "Ring", icon: "circle", expectPlot: true },
];
const viewports = {
  desktop: { width: 1440, height: 1000 },
  mobile: { width: 390, height: 844 },
};
const systemChrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/opt/google/chrome/chrome";
const knownConsoleNoise = [/WebSocket is closed before the connection is established/i];
const browser = await chromium.launch({
  headless: true,
  ...(existsSync(systemChrome) ? { executablePath: systemChrome } : {}),
});
let failures = 0;

function isKnownConsoleNoise(message) {
  if (knownConsoleNoise.some((pattern) => pattern.test(message.text()))) {
    return true;
  }

  try {
    const pathname = new URL(message.location().url).pathname;
    return (
      /Failed to load resource:.*404 \((?:Not Found)?\)/i.test(message.text()) &&
      /\/_stcore\/(health|host-config)$/.test(pathname)
    );
  } catch {
    return false;
  }
}

async function captureScrollablePage(page, screenshotPath) {
  const main = page.locator('[data-testid="stMain"]').first();
  await main.waitFor({ state: "visible", timeout: 30000 });

  const dimensions = await main.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
  }));
  const maxScrollTop = Math.max(0, dimensions.scrollHeight - dimensions.clientHeight);
  const step = Math.max(1, Math.floor(dimensions.clientHeight * 0.8));
  const scrollPositions = [];
  for (let scrollTop = 0; scrollTop < maxScrollTop; scrollTop += step) {
    scrollPositions.push(scrollTop);
  }
  scrollPositions.push(maxScrollTop);

  const parsedPath = path.parse(screenshotPath);
  const coveredTitles = new Set();
  for (const [index, scrollTop] of [...new Set(scrollPositions)].entries()) {
    await main.evaluate((element, top) => element.scrollTo({ top, behavior: "instant" }), scrollTop);
    await page.waitForTimeout(250);
    const overlaps = await page.locator(".js-plotly-plot").evaluateAll((charts) =>
      charts.flatMap((chart) => {
        const title = chart.querySelector(".gtitle");
        const box = title?.getBoundingClientRect();
        if (!box?.width || box.bottom < 0 || box.top > window.innerHeight) return [];
        // The toolbar fades in on hover and can stay visible after a tap. Check
        // the space it occupies even if the pointer is currently elsewhere.
        return [".legend .bg", ".modebar"].flatMap((selector) => {
          const other = chart.querySelector(selector)?.getBoundingClientRect();
          const touches = other?.width && other.height &&
            box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top;
          return touches ? [`${title.textContent} (${selector})`] : [];
        });
      }),
    );
    for (const title of overlaps) coveredTitles.add(title);
    await page.screenshot({
      path: path.join(parsedPath.dir, `${parsedPath.name}-scroll-${String(index + 1).padStart(2, "0")}${parsedPath.ext}`),
    });
  }
  if (coveredTitles.size) {
    failures += 1;
    console.error(`${parsedPath.name} has overlapping chart titles: ${[...coveredTitles].join(", ")}`);
  }

  await main.evaluate((element) => element.scrollTo({ top: 0, behavior: "instant" }));
  // A label can be clipped by its own SVG even when the page fits the viewport.
  const clippedTicks = await page.locator(".xangularaxistick text").evaluateAll((ticks) =>
    ticks.filter((tick) => {
      const plot = tick.ownerSVGElement.getBoundingClientRect();
      const label = tick.getBoundingClientRect();
      return label.left < plot.left - 0.5 || label.right > plot.right + 0.5;
    }).map((tick) => tick.textContent),
  );
  if (clippedTicks.length) {
    failures += 1;
    console.error(`${parsedPath.name} has clipped gauge labels: ${clippedTicks.join(", ")}`);
  }
  await page.screenshot({ path: screenshotPath, fullPage: true });
}

try {
  await fs.mkdir(outputRoot, { recursive: true });
  for (const endpoint of ["_stcore/health", "_stcore/host-config"]) {
    const response = await fetch(`${baseUrl}/${endpoint}`);
    if (!response.ok) {
      failures += 1;
      console.error(`${endpoint} failed with HTTP ${response.status}`);
    }
  }

  for (const [viewportName, viewport] of Object.entries(viewports)) {
    const context = await browser.newContext({ viewport, hasTouch: viewportName === "mobile" });
    // Fail even on a successful third-party request. A favicon can otherwise
    // disclose a visit to a third party before a chart is even mounted.
    await context.route(/^https?:/, (route) => {
      const target = new URL(route.request().url());
      if (target.origin === new URL(baseUrl).origin) return route.continue();
      console.error("Unexpected external origin: " + target.origin);
      failures += 1;
      return route.abort();
    });
    for (const pageSpec of pages) {
      // Isolate late requests from the preceding route without ignoring network failures.
      const page = await context.newPage();
      const browserErrors = [];
      const consoleErrors = [];
      const responseErrors = [];
      const requestFailures = [];
      page.on("pageerror", (error) => browserErrors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error" && !isKnownConsoleNoise(message)) {
          consoleErrors.push({ text: message.text(), location: message.location() });
        }
      });
      page.on("response", (response) => {
        if (response.status() >= 400) {
          responseErrors.push({ status: response.status(), url: response.url() });
        }
      });
      page.on("requestfailed", (request) => {
        requestFailures.push({ url: request.url(), error: request.failure()?.errorText });
      });

      const { route, slug = route.toLowerCase(), title, icon, expectPlot, requiredText } = pageSpec;
      const routePath = route ? `/${route}` : "/";
      await page.goto(`${baseUrl}${routePath}`, { waitUntil: "domcontentloaded", timeout: 30000 });
      // The collapsed mobile sidebar also has an "Oura Dashboard" heading.
      await page.getByTestId("stMain").getByRole("heading", { name: title, level: 1, exact: true }).waitFor();
      if (expectPlot) {
        await page.locator(".js-plotly-plot").first().waitFor({ timeout: 30000 });
      }
      if (requiredText) {
        await page.getByText(requiredText, { exact: true }).waitFor({ timeout: 30000 });
      }
      await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor({ timeout: 30000 });
      await page.waitForTimeout(1500);
      await captureScrollablePage(page, path.join(outputRoot, `${slug}-${viewportName}.png`));
      const bodyText = await page.locator("body").innerText();
      const appError = /Traceback|Uncaught app exception|Connection error/i.test(bodyText);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
      const favicon = await page.locator("link[rel~=icon]").first().getAttribute("href");
      const svg = "data:image/svg+xml;base64,";
      const faviconMatches = favicon?.startsWith(svg) &&
        Buffer.from(favicon.slice(svg.length), "base64").toString().includes(`<title>${icon}</title>`);
      const unexpectedResponses = responseErrors.filter(({ url }) => {
        const pathname = new URL(url).pathname;
        const routePrefix = route ? `/${route}` : "";
        return ![`${routePrefix}/_stcore/health`, `${routePrefix}/_stcore/host-config`].includes(pathname);
      });
      if (
        appError ||
        overflow ||
        !faviconMatches ||
        browserErrors.length ||
        consoleErrors.length ||
        unexpectedResponses.length ||
        requestFailures.length
      ) {
        failures += 1;
        console.error(
          `${route} (${viewportName}) failed: ` +
            JSON.stringify({
              appError,
              overflow,
              faviconMatches,
              browserErrors,
              consoleErrors,
              unexpectedResponses,
              requestFailures,
            }),
        );
      }
      await page.close();
    }
    await context.close();
  }
} finally {
  await browser.close();
}

if (failures) {
  console.error(`Streamlit validation failed with ${failures} issue(s).`);
  process.exit(1);
}

console.log(`Streamlit validation passed. Screenshots: ${outputRoot}`);
