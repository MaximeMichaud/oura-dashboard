// Regenerate the fixed QR codes when the public destinations change. No user input.
// libqrencode 4.1.1 (qrencode), version 5, 37 × 37 modules, error correction M.
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { destinations, publicSite } from "../web/year/public-targets.mjs";

function encode(url) {
  const xpm = execFileSync("qrencode", [
    "-8", "-l", "M", "-v", "5", "--strict-version", "-m", "0", "-s", "1", "-t", "XPM", "-o", "-", url,
  ], { encoding: "utf8" });
  const rows = Array.from(xpm.matchAll(/^"([FB]{37})"/gm), match => match[1]);
  if (!xpm.includes('"F c #000000"') || rows.length !== 37) throw new Error("Unexpected QR format for " + url);
  const bits = Buffer.alloc(Math.ceil(37 * 37 / 8));
  for (const [index, pixel] of Array.from(rows.join("")).entries()) {
    if (pixel === "F") bits[index >> 3] |= 1 << (index % 8);
  }
  return bits.toString("base64");
}

const urls = new Set([...destinations.values()].flat().map(path => publicSite + path));
// Keep the shared prefix once. The QR codes themselves still encode full URLs.
const codes = [...urls].map(url => "  " + JSON.stringify([url.slice(publicSite.length), encode(url)]) + ",");
const source = [
  "// Generated from public-targets.mjs by node scripts/build-year-codes.mjs.",
  "export const publicCodes = new Map([", ...codes,
  "].map(([path, bits]) => [" + JSON.stringify(publicSite) + " + path, bits]));", "",
].join("\n");
const target = new URL("../web/year/public-codes.mjs", import.meta.url);
if (process.argv.includes("--check")) {
  if ((await readFile(target, "utf8")).replaceAll("\r\n", "\n") !== source)
    throw new Error("Run node scripts/build-year-codes.mjs and rebuild the viewer.");
} else {
  await writeFile(target, source);
}
console.log("Public link codes", codes.length);
