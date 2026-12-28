// Build the public, empty viewer from local sources. Never read a personal export here.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { Script } from "node:vm";
import { exportGuide, guidePaths } from "../web/year/export-guide.mjs";

const output = new URL("../streamlit/year/", import.meta.url);
const target = new URL("index.html", output);
const source = async (name) =>
  (await readFile(new URL("../web/year/" + name, import.meta.url), "utf8")).replaceAll("\r\n", "\n");
// These files circulate on their own, including private copies saved from the viewer.
const license = (await readFile(new URL("../LICENSE", import.meta.url), "utf8")).replaceAll("\r\n", "\n").trim();
if (!license.startsWith("MIT License\n") || license.includes("--")) throw new Error("Check the license notice.");
const withNotice = (page) => page.replace("</head>", () => "<!--\n" + license + "\n-->\n</head>");
const modules = [
  "archive.mjs",
  "records.mjs",
  "daily.mjs",
  "apple-xml.mjs",
  "apple-writes.mjs",
  "apple-nights.mjs",
  "apple-import.mjs",
  "summary.mjs",
  "quick.mjs",
  "workbook.mjs",
  "sleep-log.mjs",
  "paired-plot.mjs",
  "relations.mjs",
  "relation-view.mjs",
  "source-differences.mjs",
  "source-view.mjs",
  "art.mjs",
  "format.mjs",
  "app.js",
];
const parts = await Promise.all(modules.map(source));
const script =
  '\n(() => {\n"use strict";\n' +
  parts.map((part) => part.replace(/^export const /gm, "const ")).join("\n") +
  "\n})();\n";
new Script(script, { filename: "year.js" });
if (/<\/script/i.test(script)) throw new Error("A script contains an HTML closing tag.");
const digest = createHash("sha256").update(script).digest("base64");
const styles = await source("style.css") + "\n" + await source("sleep-log.css");
const html = withNotice(await source("template.html"))
  .replace("__DIGEST__", digest)
  .replace(/<style>\s*\/\*__STYLES__\*\/\s*<\/style>/, () => "<style>\n" + styles + "</style>")
  .replace(/<script>\s*\/\*__SCRIPT__\*\/\s*<\/script>/, () => "<script>" + script + "</script>");
if (
  html.split("<!--OURA_YEAR_DATA-->").length !== 2 ||
  /<template\s+id="oura-year-data">/.test(html.split("<script>")[0]) ||
  !html.includes("sha256-" + digest) ||
  !html.includes(styles) ||
  !html.includes(script)
)
  throw new Error("Check the sleep year template placeholders.");
const conversion = "\n" + await source("seconds.js");
new Script(conversion, { filename: "seconds.js" });
if (/<\/script/i.test(conversion)) throw new Error("A script contains an HTML closing tag.");
const guideDigest = createHash("sha256").update(conversion).digest("base64");
const css = await source("export-guide.css");
const pages = new Map([[target, html]]);
for (const [lang, folder] of Object.entries(guidePaths)) {
  const guide = exportGuide(lang, css, conversion, guideDigest);
  pages.set(new URL(folder + "index.html", output), withNotice(guide));
}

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
