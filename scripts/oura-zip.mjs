// Read the original ZIP with the offline viewer's parsers. Keep stdout for data.
import fs from "node:fs";
import { parseArgs } from "node:util";
import { OuraArchive } from "../web/year/archive.mjs";
import { DaySheet } from "../web/year/day-sheet.mjs";
import { OuraRecords } from "../web/year/records.mjs";

const night = ["sleep", "deep", "light", "rem", "hrv", "low"];
const defaults = [...DaySheet.keys, ...night];
const optional = ["stress", "recovery", "spo2"];
const column = key => DaySheet.columns[key];
const keys = new Map([...defaults, ...optional].map(key => [column(key), key]));
const help = [
  "Usage: ./oura zip FILE [--columns NAME,...] [--from YYYY-MM-DD --to YYYY-MM-DD] [--json]",
  "Example: ./oura zip export.zip --columns sleep_seconds,hrv_ms,steps",
  "",
  "Read one Oura export locally. No Docker, database or network required.",
  "CSV by default. One row per Oura day, including gaps. Keep the output private.",
  "The range includes both dates. Without dates, use the full span of the selected files.",
  "Sleep uses the longest main session, excluding naps. Steps stay on the activity date.",
  "The day is automatic. Missing values are blank in CSV and null in JSON.",
  "Default columns: " + defaults.map(column).join(", "),
  "Optional columns: " + optional.map(column).join(", "),
].join("\n");

class RequestError extends Error {}
class UsageError extends RequestError {}

function options(args) {
  const text = { type: "string", multiple: true };
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: {
      columns: text, from: text, to: text, json: { type: "boolean" },
    } });
  } catch {
    throw new UsageError("Check the options and their values.");
  }
  const { values: v, positionals } = parsed;
  if (positionals.length !== 1 || !positionals[0]) throw new UsageError("Choose one Oura ZIP.");
  if ([v.columns, v.from, v.to].some(a => a?.length > 1)) throw new UsageError("Use each option once.");
  const from = v.from?.[0], to = v.to?.[0];
  if ((v.from || v.to) && (!OuraRecords.isoDay(from) || !OuraRecords.isoDay(to) || from > to))
    throw new UsageError("Supply both --from and --to as YYYY-MM-DD in date order.");
  const wanted = v.columns ? v.columns[0].split(",").map(s => keys.get(s.trim())) : defaults;
  if (wanted.includes(undefined) || new Set(wanted).size !== wanted.length)
    throw new UsageError("Choose distinct column names. The date is automatic.");
  return { file: positionals[0], from, to, wanted, json: v.json };
}

function warn(data, wanted) {
  const note = (count, message) => {
    if (count) console.error("In the selected files, " + message + ": " + count);
  };
  note(data.nights?.skipped, "unusable sleep rows");
  note(data.nights?.extraSleeps?.main.size, "dates with another main sleep left out");
  for (const key of wanted) {
    const item = data.series[key];
    if (!item?.values.size) console.error(column(key) + ": no usable readings in this export.");
    note(item?.skipped, column(key) + " skipped values");
    note(data.nights?.unread?.[key], column(key) + " unconfirmed readings");
    note(item?.conflicts, column(key) + " dates with conflicting entries");
    note(item?.offDays, column(key) + " dates with at least 24 hours of non-wear");
    note(item?.unworn?.size, column(key) + " scores kept despite non-wear");
  }
}

async function daily({ file, wanted, from, to, json }) {
  if (!fs.openAsBlob) throw new RequestError("Use Node.js 22.17 or later.");
  if (!fs.statSync(file).isFile()) throw new RequestError("Choose a regular file.");
  const source = await fs.openAsBlob(file);
  const onlyDaily = new Set(wanted.filter(key => DaySheet.keys.includes(key))
    .map(key => DaySheet.files[key === "activityScore" ? "steps" : key]));
  const data = await DaySheet.read([source], OuraArchive, OuraRecords, undefined, {
    onlyDaily, includeNights: wanted.some(key => night.includes(key)),
    includeStress: wanted.includes("stress") || wanted.includes("recovery"), includeOxygen: wanted.includes("spo2"),
  });
  const plan = DaySheet.select(data, from ?? data.bounds[0], to ?? data.bounds[1], wanted);
  if (!plan) throw new RequestError("Choose dates within the selected files.");
  warn(data, wanted);
  if (!plan.withData) throw new RequestError("No readings for those columns and dates.");
  if (!json) return DaySheet.csv({ rows: plan.rows, keys: wanted }, ",");
  return JSON.stringify(plan.rows.map(row => {
    const record = { day: row.day };
    for (const key of wanted) record[column(key)] = row[key] ?? null;
    return record;
  }), null, 2) + "\n";
}

const problems = new Map([
  ["ENOENT", "File not found. Check the ZIP path."],
  ["EACCES", "Could not open that file. Check read permissions."],
  ["NIGHTS", "Could not read sleepmodel.csv. Use the original Oura export."],
  ["SHIFTED_ROWS", "Misaligned fields in sleepmodel.csv. Use the original Oura export."],
  ["DAMAGED_SLEEP", "Could not decompress sleepmodel.csv. Download the Oura export again."],
  ["DAMAGED_MEMBER", "Could not decompress a selected file. Download the Oura export again."],
  ["AMBIGUOUS", "Use a single export without duplicate files."],
  ["MISSING_SLEEP", "No sleepmodel.csv. For daily data alone, try --columns sleep_score,readiness_score,activity_score,steps."],
  ["NIGHT_CONFLICT", "Conflicting copies of a night. Check the original sleep export."],
  ["NO_MAIN_SLEEP", "No usable main sleep. Choose other columns or another ZIP."],
  ["EMPTY", "The ZIP has none of the selected files."],
  ["UNREADABLE", "Could not finish reading the file. Check that it is still available."],
]);
for (const [key, name] of Object.entries(DaySheet.files)) problems.set(key, "Could not read " + name + ".");

process.stdout.on("error", e => {
  if (e.code !== "EPIPE") console.error("Could not write the output.");
  process.exitCode = 1;
});
const args = process.argv.slice(2);
try {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) console.log(help);
  else process.stdout.write(await daily(options(args)));
} catch (e) {
  // Never echo a path, a row, or a name from the ZIP in logs.
  if (e instanceof UsageError) {
    console.error(e.message + " See ./oura zip --help.");
    process.exitCode = 2;
  } else {
    const message = e instanceof RequestError ? e.message : problems.get(e.code);
    console.error(message ?? "Could not read the selected data. Check the file and use an original Oura ZIP.");
    process.exitCode = 1;
  }
}
