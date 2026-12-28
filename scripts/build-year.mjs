// Build the public, empty viewer from local sources. Never read a personal export here.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { Script } from "node:vm";

const output = new URL("../streamlit/year/", import.meta.url);
const target = new URL("index.html", output);
const source = async (name) =>
  (await readFile(new URL("../web/year/" + name, import.meta.url), "utf8")).replaceAll("\r\n", "\n");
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
const styles = await source("style.css");
const html = (await source("template.html"))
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
if (process.argv.slice(2).join(" ") === "--check") {
  if ((await readFile(target, "utf8")).replaceAll("\r\n", "\n") !== html)
    throw new Error("Run node scripts/build-year.mjs, then commit streamlit/year/index.html.");
} else if (process.argv.length === 2) {
  await mkdir(output, { recursive: true });
  await writeFile(target, html);
} else throw new Error("Usage: node scripts/build-year.mjs [--check]");
console.log("Sleep year viewer · " + Buffer.byteLength(html) + " bytes · empty");
