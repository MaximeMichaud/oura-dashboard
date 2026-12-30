// Build the public, empty viewer from local sources. Never read a personal export here.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { Script } from "node:vm";
import { buildGuide, publicViewer } from "../web/year/guide-shell.mjs";
import { destinations, publicSite } from "../web/year/public-targets.mjs";
import { publicCodes } from "../web/year/public-codes.mjs";
import { hostingGuide, hostingPaths } from "../web/year/hosting-guide.mjs";
import { tagGuide, tagPaths } from "../web/year/tag-guide.mjs";
import { fileGuide, filePaths } from "../web/year/file-guide.mjs";
import { pulseGuide, pulsePaths } from "../web/year/pulse-guide.mjs";
import { goalGuide, goalPaths } from "../web/year/goal-guide.mjs";
import { healthGuide, healthPaths } from "../web/year/health-guide.mjs";
import { garminGuide, garminPaths } from "../web/year/garmin-guide.mjs";
import { stepGuide, stepPaths } from "../web/year/step-guide.mjs";
import { stageGuide, stagePaths } from "../web/year/stage-guide.mjs";
import { annualGuide, annualPaths } from "../web/year/annual-guide.mjs";
import { exportGuide, guidePaths } from "../web/year/export-guide.mjs";
import { membershipGuide, membershipPaths } from "../web/year/membership-guide.mjs";
import { desktopGuide, desktopPaths } from "../web/year/desktop-guide.mjs";
import { watchGuide, watchPaths } from "../web/year/watch-guide.mjs";

const output = new URL("../streamlit/year/", import.meta.url);
const target = new URL("index.html", output);
const source = async (name) =>
  (await readFile(new URL("../web/year/" + name, import.meta.url), "utf8")).replaceAll("\r\n", "\n");
// These files circulate on their own, including private copies saved from the viewer.
const license = (await readFile(new URL("../LICENSE", import.meta.url), "utf8")).replaceAll("\r\n", "\n").trim();
if (!license.startsWith("MIT License\n") || license.includes("--")) throw new Error("Check the license notice.");
const withNotice = (page) => page.replace("</head>", () => "<!--\n" + license + "\n-->\n</head>");
const addresses = new Set([...destinations.values()].flat().map(path => publicSite + path));
if (publicSite !== publicViewer || addresses.size !== publicCodes.size ||
    [...addresses].some(url => Buffer.from(publicCodes.get(url) || "", "base64").length !== 172))
  throw new Error("Check the public viewer links and run node scripts/build-year-codes.mjs.");

const modules = [
  "archive.mjs",
  "records.mjs",
  "night-trace.mjs",
  "trace-view.mjs",
  "stage-map.mjs",
  "stage-map-view.mjs",
  "daily.mjs",
  "day-sheet.mjs",
  "annual-file.mjs",
  "crowns.mjs",
  "step-totals.mjs",
  "workouts.mjs",
  "pulse-time.mjs",
  "pulse.mjs",
  "pulse-view.mjs",
  "naps.mjs",
  "coverage.mjs",
  "apple-xml.mjs",
  "apple-writes.mjs",
  "apple-nights.mjs",
  "apple-import.mjs",
  "summary.mjs",
  "saved-year.mjs",
  "quick.mjs",
  "workbook.mjs",
  "sleep-log.mjs",
  "calendar.mjs",
  "sleep-clock.mjs",
  "totals.mjs",
  "tag-dates.mjs",
  "tag-picker.mjs",
  "mark-calendar.mjs",
  "periods.mjs",
  "paired-plot.mjs",
  "trends.mjs",
  "relations.mjs",
  "relation-view.mjs",
  "garmin.mjs",
  "source-differences.mjs",
  "source-view.mjs",
  "art.mjs",
  "format.mjs",
  "public-links.js",
  "public-targets.mjs",
  "tool-search.mjs",
  "public-codes.mjs",
  "app.js",
];
const parts = await Promise.all(modules.map(source));
// Keep names and line numbers for offline debugging. A leading space can be
// data in a continued string or a template, including a nested one.
function inlineModule(source) {
  const part = source.replace(/^export const /gm, "const ");
  if (/\\\r?\n|\r(?!\n)|[\u2028\u2029]/.test(part)) return part;
  const lines = part.split("\n");
  // Protect every line from the first backtick through the last, inclusive.
  const first = lines.findIndex(line => line.includes("`"));
  const last = lines.findLastIndex(line => line.includes("`"));
  const preserve = /\/\*|copyright|license|@preserve|SPDX-|©/i.test(part);
  return lines.map((line, i) => {
    if (i >= first && i <= last) return line;
    if (!preserve && /^ *\/\/ /.test(line)) return "";
    return line.replace(/^ +/, "");
  }).join("\n");
}
const script =
  '\n(() => {\n"use strict";\n' +
  parts.map(inlineModule).join("\n") +
  "\n})();\n";
new Script(script, { filename: "year.js" });
if (/<\/script/i.test(script)) throw new Error("A script contains an HTML closing tag.");
const digest = createHash("sha256").update(script).digest("base64");
const styles = (await Promise.all(["style.css", "tools.css", "sleep-log.css", "trace.css", "stage-map.css", "periods.css", "calendar.css", "sleep-clock.css", "totals.css", "day-sheet.css", "step-totals.css", "crowns.css", "pulse.css", "coverage.css", "trends.css"].map(source))).join("\n");
// Preserve selectors, line numbers and whitespace in continued CSS strings.
const inlineStyles = styles.includes("\\\n") ? styles : styles.replace(/^ +/gm, "");
// A newline still separates adjacent tags. Leave examples, raw text and
// whitespace-sensitive controls alone, including their nested markup.
const template = (await source("template.html")).replace(
  /<(pre|code|textarea|script|style|title|listing|xmp)\b[^>]*>[\s\S]*?<\/\1\s*>|(?<=>)\n +(?=<)/gi,
  part => part.startsWith("\n") ? "\n" : part,
);
const html = withNotice(template)
  .replace("__DIGEST__", digest)
  .replace(/<style>\s*\/\*__STYLES__\*\/\s*<\/style>/, () => "<style>\n" + inlineStyles + "</style>")
  .replace(/<script>\s*\/\*__SCRIPT__\*\/\s*<\/script>/, () => "<script>" + script + "</script>");
if (
  html.split("<!--OURA_YEAR_DATA-->").length !== 2 ||
  /<template\s+id="oura-year-data">/.test(html.split("<script>")[0]) ||
  !html.includes("sha256-" + digest) ||
  !html.includes(inlineStyles) ||
  !html.includes(script)
)
  throw new Error("Check the sleep year template placeholders.");
const css = await source("export-guide.css");
const pages = new Map([[target, html]]);
const publicUrls = [publicViewer];
const share = await source("public-links.js") + "\n" + await source("guide-share.js");
for (const [paths, content, filename, styles, helpers = []] of [
  [guidePaths, exportGuide, "seconds.js", css],
  [desktopPaths, desktopGuide, "desktop.js", css + await source("desktop.css")],
  [hostingPaths, hostingGuide, "desktop.js", css + await source("desktop.css") + await source("hosting.css")],
  [membershipPaths, membershipGuide, null, css],
  [annualPaths, annualGuide, null, css],
  [tagPaths, tagGuide, null, css],
  [stagePaths, stageGuide, "stage-code.js", css + await source("stage-code.css")],
  [stepPaths, stepGuide, "week-steps.js", css + await source("week-steps.css")],
  [filePaths, fileGuide, "file-search.js", css + await source("file-guide.css")],
  [pulsePaths, pulseGuide, "convert-time.js", css + await source("convert-time.css"), ["pulse-time.mjs"]],
  [goalPaths, goalGuide, "goal.js", css + await source("goal.css"), ["watch-duration.js"]],
  [healthPaths, healthGuide, "health-stages.js", css + await source("health-stages.css"), ["watch-duration.js"]],
  [watchPaths, watchGuide, "watch.js", css + await source("watch.css"), ["watch-duration.js"]],
  [garminPaths, garminGuide, "garmin-week.js", css + await source("garmin-week.css"), ["watch-duration.js", "source-differences.mjs"]],
]) {
  const code = await Promise.all(helpers.map(source));
  const js = filename ? "\n" + code.map(part => part.replace(/^export const /gm, "const ")).join("") +
    await source(filename) + "\n" + share : share;
  new Script(js, { filename: filename ?? "guide-share.js" });
  if (/<\/script/i.test(js)) throw new Error("A script contains an HTML closing tag.");
  const hash = createHash("sha256").update(js).digest("base64");
  for (const [lang, folder] of Object.entries(paths)) {
    publicUrls.push(publicViewer + folder);
    const guide = buildGuide(lang, paths, content, styles, js, hash);
    pages.set(new URL(folder + "index.html", output), withNotice(guide));
  }
}

// Only canonical public pages belong here. Ignore local copies, queries and viewer state.
pages.set(new URL("sitemap.xml", output), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${publicUrls.map((url) => "  <url><loc>" + url + "</loc></url>").join("\n")}
</urlset>
`);

const check = process.argv[2] === "--check";
if (process.argv.length !== (check ? 3 : 2))
  throw new Error("Usage: node scripts/build-year.mjs [--check]");
for (const [page, content] of pages) {
  if (check) {
    if ((await readFile(page, "utf8")).replaceAll("\r\n", "\n") !== content)
      throw new Error("Run node scripts/build-year.mjs, then commit " + page.pathname);
  } else {
    await mkdir(new URL(".", page), { recursive: true });
    await writeFile(page, content);
  }
}
console.log("Sleep year viewer · " + Buffer.byteLength(html) + " bytes · empty");
