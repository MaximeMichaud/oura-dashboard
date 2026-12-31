// Fabricated records only. Every CSV is built here, in memory.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { OuraRecords } from "../web/year/records.mjs";
import { OuraYear } from "../web/year/summary.mjs";

const SOURCE = new URL("../web/year/records.mjs", import.meta.url);
const read = (...parts) => OuraRecords.read(new Blob(parts));
const night = (values) => ({ sleep: 25200, deep: null, hrv: null, low: null, bed: null, wake: null, ...values });

function csv(rows, { delimiter = ";", newline = "\r\n", quoted = false } = {}) {
  const cell = (value) => {
    const text = String(value ?? "");
    const quote = quoted || text.includes(delimiter) || /[\r\n]/.test(text);
    return quote ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const columns = [...new Set(rows.flatMap(Object.keys))];
  const lines = [columns, ...rows.map((row) => columns.map((name) => row[name]))];
  return lines.map((line) => line.map(cell).join(delimiter) + newline).join("");
}

// The columns and the order of an original file, with the JSON columns that surround the readings.
const series = (items) => JSON.stringify({ interval: 300.0, items, timestamp: "2023-11-04T23:00:00.000-04:00" });
const member = (values) => ({
  id: "",
  average_breath: 14.2,
  average_hrv: "",
  bedtime_end: "",
  bedtime_start: "",
  day: "2023-11-05",
  deep_sleep_duration: "",
  heart_rate: series([51, null, 50]),
  hrv: series([null, 40, 44]),
  lowest_heart_rate: "",
  readiness: JSON.stringify({ contributors: { hrv_balance: 71 }, score: 80 }),
  sleep_phase_5_min: "4212",
  total_sleep_duration: 25200,
  type: "long_sleep",
  ...values,
});

const trend = (values) => ({
  date: "2024-01-10",
  "Activity Burn": 300,
  "Total Sleep Duration": 25200,
  "Sleep Score": 80,
  "Total Bedtime ": 28800,
  "Deep Sleep Duration": 5400,
  "Average HRV": 42,
  "Temperature Deviation (°C)": -0.1,
  "Lowest Resting Heart Rate": 48,
  "Bedtime Start": "2024-01-09T23:10:00.000-05:00",
  "Bedtime End": "2024-01-10T07:10:00.000-05:00",
  ...values,
});

async function rejects(input, pattern) {
  await assert.rejects(typeof input === "string" ? read(input) : OuraRecords.read(input), (error) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, pattern);
    assert.doesNotMatch(error.message, /private/i);
    return true;
  });
}

test("the page can inline the module as a plain script", async () => {
  const source = await readFile(SOURCE, "utf8");
  // Count declarations, leaving the word “export” in reader messages alone.
  assert.equal(source.match(/^\s*export\s/gm)?.length, 1);
  assert.doesNotMatch(source, /^\s*import\b|import\s*\(|<\/script|<!--/m);
  const code = source.replace(/^export /m, "");
  const names = code.split("\n").filter((line) => /^(const|let|var|function|class|async)\b/.test(line));
  assert.deepEqual(names, ["const OuraRecords = (() => {"]);
  assert.deepEqual(Object.keys(new Function(`${code}\nreturn OuraRecords;`)()), [
    "read",
    "csv",
    "selectionCSV",
    "daily",
    "activity",
    "dayTable",
    "device",
    "deviceTemplate",
    "episodes",
    "isoDay",
    "instant",
    "csvRows",
  ]);
  assert.equal(OuraRecords.isoDay("2024-02-29"), "2024-02-29");
  assert.equal(OuraRecords.isoDay("2026-02-29"), null);
  assert.deepEqual([...OuraRecords.csvRows('"a;b";"a""b";c', ";")], [["a;b", 'a"b', "c"]]);
  assert.doesNotMatch(source, /\b(fetch|XMLHttpRequest|sendBeacon|WebSocket|localStorage|indexedDB|console)\b/);
});

test("a year CSV preserves whole seconds, midnight, missing readings and the source without identifiers", async () => {
  const one = night({ day: "2024-02-29", sleep: 25201, deep: 0, bed: 0, wake: 425 });
  const two = night({ day: "2024-12-31", sleep: 26000, deep: 2999, hrv: 42.5, low: 49 });
  for (const source of ["dashboard", "apple-health", "demo"]) {
    const model = OuraYear.collection({
      source,
      nights: [two, night({ day: "2025-01-01" }), { ...one, privateNote: "private" }],
    });
    const text = OuraRecords.csv(model, 2024);
    const flag = source === "dashboard" ? "oura" : source;
    assert.equal(
      text,
      "day,sleep_minutes,deep_minutes,hrv_ms,lowest_hr_bpm,start_hh_mm,end_hh_mm,viewer_source\n" +
        "2024-02-29,420.0167,0,,,00:00,07:05," +
        flag +
        "\n" +
        "2024-12-31,433.3333,49.9833,42.5,49,,," +
        flag +
        "\n",
    );
    const result = await read(text);
    assert.equal(result.source, source);
    assert.deepEqual(result.nights, [one, two]);
    assert.equal(result.fromCsv === true, source === "apple-health");
  }
});

test("an earlier Streamlit download still marks test nights as synthetic", async () => {
  const sample = "day,sleep_minutes,deep_minutes,hrv_ms\n2025-01-01,430,50,42\n";
  const blob = Object.assign(new Blob([sample]), { name: "oura-demo-nightly-readings (1).csv" });
  assert.equal((await OuraRecords.read(blob)).source, "demo");
  assert.equal((await read(sample)).source, "dashboard");
});

test("reopening a viewer CSV accepts unambiguous regional formatting without losing seconds or zeros", async () => {
  const header = "day;sleep_minutes;hrv_ms;lowest_hr_bpm;start_hh_mm;end_hh_mm;viewer_source;previous_day_steps\n";
  for (const separator of [" ", "\u00a0", "\u202f"]) {
    const result = await read(header,
      "2026-12-31;420,5;47,125;43,625;23:25:00;7:05;oura;12" + separator + "345\n" +
      "2027-01-01;411,0167;47,1250;44;0:00:00;07:10:00;oura;0\n");
    assert.equal(result.skipped, 0);
    assert.equal(result.unread, undefined);
    assert.deepEqual(result.nights, [
      night({ day: "2026-12-31", sleep: 25230, hrv: 47.125, low: 43.625, bed: 1405, wake: 425, steps: 12345 }),
      night({ day: "2027-01-01", sleep: 24661, hrv: 47.125, low: 44, bed: 0, wake: 430, steps: 0 }),
    ]);
  }
  for (const value of ["7:05:01", "7:5", "7:60", "23.20", "24:00:00"])
    await assert.rejects(read(header, "2027-01-01;420;;;;" + value + ";oura;0\n"), /HH:MM/);
});

test("count unused optional values by column, without retaining their contents", async () => {
  const text = "day;sleep_minutes;deep_minutes;hrv_ms;lowest_hr_bpm;sleep_score;previous_day_steps;viewer_source\n" +
    "2026-12-31;420;423;1,000;0;NEGATIVE;1,200;oura\n" +
    "2027-01-01;411;0;private;52;87;12 34;oura\n" +
    "2027-01-02;420;;;;;0;oura\n";
  const result = await read(text);
  assert.deepEqual(result.unread, { deep: 1, hrv: 2, low: 1, sleepScore: 1, steps: 2 });
  assert.equal(result.skipped, 0);
  assert.equal(result.nights[1].deep, 0);
  assert.equal(result.nights[1].sleepScore, 87);
  assert.equal(result.nights[2].steps, 0);
  assert.doesNotMatch(JSON.stringify(result), /private|NEGATIVE/);
  const model = OuraYear.collection({ ...result, unread: { ...result.unread, extra: 1, wake: -1, bed: "private" } });
  assert.deepEqual(model.unread, result.unread);
  const noSource = await read(
    "day,sleep_minutes,deep_minutes,hrv_ms,start_hh_mm,end_hh_mm,readiness_score,previous_day_steps\n" +
    "2026-12-31,420,,50,22:20,07:00,83,9300\n",
  );
  assert.deepEqual(noSource.unread, { bed: 1, wake: 1, readiness: 1, steps: 1 });
  assert.deepEqual(noSource.nights, [night({ day: "2026-12-31", hrv: 50 })]);
});

test("viewer durations never turn thousands into one minute", async () => {
  const original = "day;sleep_minutes;deep_minutes;viewer_source\n2026-12-31;420;0;oura\n";
  for (const value of ["1.200", "1,200", "1 200", "1_200", "1e3"]) {
    const result = await read(original, "2027-01-01;" + value + ";;oura\n");
    assert.deepEqual(result.nights, [night({ day: "2026-12-31", deep: 0 })]);
    assert.equal(result.skipped, 1);
  }
  // Every whole second has at most two or exactly four fractional places in the viewer.
  for (let n = 1; n <= 86400; n++) assert.doesNotMatch(String(Number((n / 60).toFixed(4))), /\.\d{3}$/);
});

test("Calc can write AM and PM when importing decimal points as English (US)", async () => {
  const header = "day,sleep_minutes,start_hh_mm,end_hh_mm,viewer_source\n";
  const { nights } = await read(
    header, '2026-12-31,"420,5",11:25:00 PM,07:05:00 AM,oura\n',
    "2027-01-01,440,12:00 AM,12:00 PM,oura\n",
    "2027-01-02,435,1:00 pm,8:05\u202fPM,oura\n",
  );
  assert.deepEqual(nights.map((n) => [n.bed, n.wake]), [[1405, 425], [0, 720], [780, 1205]]);
  for (const invalid of ["0:00 PM", "13:00 PM", "7:22:01 AM", "11:77 AM", "12:45 XM"])
    await assert.rejects(read(header, "2027-01-01,435,," + invalid + ",oura\n"), /HH:MM/);
});

test("a spreadsheet cannot silently combine different sources or redefine a clock", async () => {
  const header = "day,sleep_minutes,deep_minutes,hrv_ms,start_hh_mm,viewer_source\n";
  const valid = header + "2024-01-01,420,,,23:19,oura\n";
  for (const value of ["24:01,oura", "23:60,oura"])
    await assert.rejects(read(valid + "2024-01-02,430,,," + value + "\n"), /HH:MM/);
  for (const value of ["23:00,demo", ",", ",watch", ",apple-health"])
    await assert.rejects(read(valid + "2024-01-02,430,,," + value + "\n"), /damaged or incomplete/);
});

test("an original sleep file gives one main night per date, in order", async () => {
  const text = csv([
    member({
      id: "private-b",
      day: "2023-11-05",
      average_hrv: 45,
      lowest_heart_rate: 48,
      deep_sleep_duration: 3600,
      // The clocks go back during this night. Each end keeps its own offset.
      bedtime_start: "2023-11-04T23:50:30.000-04:00",
      bedtime_end: "2023-11-05T07:05:59.000-05:00",
    }),
    member({ id: "private-n", type: "late_nap", total_sleep_duration: 3600, average_hrv: 90 }),
    member({ id: "private-s", type: "sleep", total_sleep_duration: 39600 }),
    member({ id: "private-r", type: "rest", total_sleep_duration: 0 }),
    member({ id: "private-d", type: "deleted", total_sleep_duration: "" }),
    member({
      id: "private-a",
      day: "2023-11-04",
      total_sleep_duration: 27001,
      deep_sleep_duration: 0,
      comment: "private",
      bedtime_start: "2023-11-04T00:05:00+05:30",
      bedtime_end: "2023-11-04T08:00:00+05:30",
    }),
  ]);
  // Original files keep the quotes of a JSON cell without quoting the cell itself.
  assert.match(text, /;\{"interval"/);
  const result = await read(text);
  assert.deepEqual(result, {
    source: "membership",
    nights: [
      night({ day: "2023-11-04", sleep: 27001, deep: 0, bed: 5, wake: 480 }),
      night({ day: "2023-11-05", deep: 3600, hrv: 45, low: 48, bed: 1430, wake: 425 }),
    ],
    skipped: 0,
  });
  assert.doesNotMatch(JSON.stringify(result), /private/);
});

test("the separator, the quotes, the BOM and the line endings do not change the readings", async () => {
  const rows = [
    member({ id: "a", average_hrv: 45, comment: 'two "words"; one, two\nand\tmore' }),
    member({ id: "b", day: "2023-11-06", total_sleep_duration: "27000.0", lowest_heart_rate: "47.5" }),
  ];
  const expected = {
    source: "membership",
    nights: [night({ day: "2023-11-05", hrv: 45 }), night({ day: "2023-11-06", sleep: 27000, low: 47.5 })],
    skipped: 0,
  };
  for (const delimiter of [";", ",", "\t"]) {
    for (const newline of ["\n", "\r\n", "\r"]) {
      for (const quoted of [false, true]) {
        const text = csv(rows, { delimiter, newline, quoted });
        assert.deepEqual(await read("﻿", text), expected, JSON.stringify({ delimiter, newline, quoted }));
        assert.deepEqual(await read(text.slice(0, -newline.length)), expected);
      }
    }
  }
  const upper = csv(rows).replace("day;", " DAY ;").replaceAll("long_sleep", "Long_Sleep");
  assert.deepEqual(await read(upper), expected);
});

test("the main session is the longest one, then the first identifier", async () => {
  const pick = async (...rows) => (await read(csv(rows))).nights.map(({ sleep, hrv }) => [sleep, hrv]);
  const short = member({ id: "a", total_sleep_duration: 11000, average_hrv: 30 });
  const long = member({ id: "b", total_sleep_duration: 20000, average_hrv: 40 });
  assert.deepEqual(await pick(short, long), [[20000, 40]]);
  assert.deepEqual(await pick(long, short), [[20000, 40]]);
  const tie = member({ id: "c", total_sleep_duration: 20000, average_hrv: 50 });
  assert.deepEqual(await pick(tie, long), [[20000, 40]]);
  assert.deepEqual(await pick(long, tie), [[20000, 40]]);
});

test("a main sleep without a usable date or duration is counted, a nap never is", async () => {
  const good = member({ id: "good" });
  const unusable = [
    { total_sleep_duration: "" },
    { total_sleep_duration: "null" },
    { total_sleep_duration: 0 },
    { total_sleep_duration: -25200 },
    { total_sleep_duration: "NaN" },
    { total_sleep_duration: "7:00:00" },
    { total_sleep_duration: "24.690" },
    { total_sleep_duration: "25.000" },
    { total_sleep_duration: "24,690" },
    { total_sleep_duration: 86401 },
    { day: "" },
    { day: "05/11/2023" },
    { day: "2023-02-30" },
    { day: "2023-13-01" },
    { day: "1999-12-31" },
    { day: "2023-11-05T00:00:00" },
    { type: "" },
    { type: "long_sl" },
  ];
  for (const values of unusable) {
    const { nights, skipped } = await read(csv([good, member({ id: "bad", ...values })]));
    assert.deepEqual([nights.length, skipped], [1, 1], JSON.stringify(values));
    if (values.type === undefined) {
      const nap = await read(csv([good, member({ id: "nap", type: "late_nap", ...values })]));
      assert.equal(nap.skipped, 0);
    }
  }
  // The longer session of that date still counts, and so does the unusable one.
  const both = await read(csv([member({ id: "x", total_sleep_duration: "" }), good]));
  assert.deepEqual([both.nights.length, both.skipped], [1, 1]);
});

test("an unreadable optional value is left empty and keeps the night", async () => {
  for (const [column, values] of Object.entries({
    average_hrv: ["0", "-4", "inf", "private", "4000"],
    lowest_heart_rate: ["0", "-1", "private", "900"],
    deep_sleep_duration: ["-1", "private", "25201", "90.5"],
  })) {
    for (const value of values) {
      const result = await read(csv([member({ id: "a", [column]: value })]));
      assert.deepEqual([result.nights, result.skipped], [[night({ day: "2023-11-05" })], 0], `${column} ${value}`);
    }
  }
  const minimal = "day,type,total_sleep_duration\n2023-11-05,long_sleep,25200\n";
  assert.deepEqual((await read(minimal)).nights, [night({ day: "2023-11-05" })]);
});

test("bedtimes stay empty unless their window and local clock are certain", async () => {
  const times = async (bedtime_start, bedtime_end) => {
    const { nights, skipped } = await read(csv([member({ id: "a", bedtime_start, bedtime_end })]));
    assert.equal(skipped, 0);
    return [nights[0].bed, nights[0].wake];
  };
  const start = "2023-11-04T23:00:00-04:00";
  assert.deepEqual(await times(start, "2023-11-05T07:00:00-04:00"), [1380, 420]);
  assert.deepEqual(await times("2023-11-05 00:00:00.123+0100", "2023-11-05 07:59:59.999+0100"), [0, 479]);
  assert.deepEqual(await times(start, ""), [1380, null]);
  assert.deepEqual(await times("", "2023-11-05T23:59:59-04:00"), [null, 1439]);
  for (const end of [
    start,
    "2023-11-04T07:00:00-04:00",
    "2023-11-05T23:00:00-04:00",
    // Shorter than the seven hours asleep.
    "2023-11-05T04:00:00-04:00",
  ]) {
    assert.deepEqual(await times(start, end), [null, null], end);
  }
  for (const end of [
    "2023-11-05T07:00:00",
    "2023-11-05T24:00:00-04:00",
    "2023-11-05T07:60:00-04:00",
    "2023-02-30T07:00:00-04:00",
    "2023-11-05T07:00:00-19:00",
    "7:00 AM",
  ]) {
    assert.deepEqual(await times(start, end), [1380, null], end);
  }
});

test("UTC times are not presented as local unless something confirms them", async (t) => {
  const zone = process.env.TZ;
  t.after(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  const winter = (offset, end = offset) =>
    member({
      id: "w",
      day: "2024-01-10",
      bedtime_start: `2024-01-09T23:00:00${offset}`,
      bedtime_end: `2024-01-10T07:00:00${end}`,
    });
  const summer = member({
    id: "s",
    day: "2024-07-10",
    bedtime_start: "2024-07-09T23:00:00+01:00",
    bedtime_end: "2024-07-10T07:00:00+01:00",
  });
  const beds = async (...rows) => (await read(csv(rows))).nights.map(({ bed, wake }) => [bed, wake]);
  process.env.TZ = "America/Toronto";
  assert.deepEqual(await beds(winter("Z")), [[null, null]]);
  assert.deepEqual(await beds(winter("+00:00")), [[null, null]]);
  assert.deepEqual(await beds(winter("+00:00"), summer), [
    [1380, 420],
    [1380, 420],
  ]);
  assert.deepEqual(await beds(winter("-05:00")), [[1380, 420]]);
  process.env.TZ = "Europe/London";
  assert.deepEqual(await beds(winter("+00:00")), [[1380, 420]]);
});

test("an exact copy counts once and two versions of a night are refused", async () => {
  const first = member({ id: "private-a", average_hrv: 45 });
  const lost = member({ id: "private-b", total_sleep_duration: "" });
  const nap = member({ id: "private-c", type: "late_nap" });
  const { nights, skipped } = await read(csv([first, lost, nap, first, lost, { ...nap, average_hrv: 1 }]));
  assert.deepEqual([nights.length, skipped], [1, 1]);
  const conflict = /two different versions/;
  await rejects(csv([first, { ...first, average_hrv: 46 }]), conflict);
  await rejects(csv([first, { ...first, day: "2023-11-06" }]), conflict);
  await rejects(csv([first, { ...first, type: "deleted" }]), conflict);
  await rejects(csv([member({ day: "2023-11-05" }), member({ total_sleep_duration: 20000 })]), conflict);
});

test("shifted rows are never read into the wrong column", async () => {
  const header = "id;day;total_sleep_duration;average_hrv;type\n";
  const good = "a;2023-11-05;25200;45;long_sleep\n";
  const cases = [
    ["b;2023-11-06;25200;long_sleep\n", 1],
    ["b;2023-11-06;25200;45;rest;long_sleep\n", 1],
    ["b;2023-11-06;252", 1],
    ["b;2023-11-06;25200;late_nap\n", 0],
    ["b;2023-11-06;3600;45;late_nap;;\n", 0],
    ["\n;;;;\n   \n", 0],
  ];
  for (const [row, skipped] of cases) {
    const result = await read(header, good, row);
    assert.deepEqual([result.nights.map(({ day }) => day), result.skipped], [["2023-11-05"], skipped], row);
  }
  const padded = await read(header.replace("\n", ";;\n"), good.replace("\n", ";;\n"));
  assert.deepEqual([padded.nights[0].hrv, padded.skipped], [45, 0]);
});

test("the nightly readings of this dashboard convert minutes to whole seconds", async () => {
  const text = [
    "day,sleep_minutes,deep_minutes,hrv_ms",
    "2026-01-03,411.51666666666665,0.0,45",
    "2026-01-02,,,",
    "2026-01-01,420.0,60.016666666666666,38.5",
    "2025-12-31,,,41",
    "2025-12-30,0,,",
    "",
  ].join("\n");
  assert.deepEqual(await read(text), {
    source: "dashboard",
    nights: [
      night({ day: "2026-01-01", deep: 3601, hrv: 38.5 }),
      night({ day: "2026-01-03", sleep: 24691, deep: 0, hrv: 45 }),
    ],
    // A date without any reading had no night to lose. The two others had one without a duration.
    skipped: 2,
  });
});

test("the extra columns of the home page are recognized or ignored by name", async () => {
  const low =
    "day,sleep_minutes,deep_minutes,hrv_ms,lowest_hr_bpm,workout_previous_day\n2026-01-01,420,60,45,48.0,1\n";
  assert.deepEqual((await read(low)).nights, [night({ day: "2026-01-01", deep: 3600, hrv: 45, low: 48 })]);
  const flag = "day,sleep_minutes,deep_minutes,hrv_ms,weekend\n2026-01-01,420,60,45,0\n2026-01-02,,,,1\n";
  assert.deepEqual(await read(flag), {
    source: "dashboard",
    nights: [night({ day: "2026-01-01", deep: 3600, hrv: 45 })],
    skipped: 0,
  });
});

test("a comma-delimited file saved by a French spreadsheet keeps its quoted decimal readings", async () => {
  const saved = await read(
    "day,sleep_minutes,deep_minutes,hrv_ms,lowest_hr_bpm,viewer_source\r\n",
    '2026-12-31,"420,5","73,25","47,125","45,5",oura\r\n',
    '2027-01-01,"421,0167","0,0","42,25",48,oura\r\n',
    '2027-01-02,"1,200",20,45,44,oura\r\n',
    "2027-01-03,420,5,20,45,44,oura\r\n",
  );
  assert.equal(saved.skipped, 2);
  assert.deepEqual(saved.nights, [
    night({ day: "2026-12-31", sleep: 25230, deep: 4395, hrv: 47.125, low: 45.5 }),
    night({ day: "2027-01-01", sleep: 25261, deep: 0, hrv: 42.25, low: 48 }),
  ]);
  assert.equal(saved.unread, undefined);
});

test("a spreadsheet's decimal comma is read only when it cannot mean thousands", async () => {
  const header = "day;sleep_minutes;deep_minutes;hrv_ms\n";
  const { nights, skipped } = await read(header, "2026-01-01;411,5166667;60,5;45\n2026-01-02;1,234;60;45\n");
  assert.deepEqual(nights, [night({ day: "2026-01-01", sleep: 24691, deep: 3630, hrv: 45 })]);
  assert.equal(skipped, 1);
});

test("short dashboard durations are kept with a check on units, including a mixture of hours and minutes", async () => {
  const header = "day,sleep_minutes,deep_minutes,hrv_ms,start_hh_mm,end_hh_mm\n";
  const a = "2026-12-31,7.2,,,23:10,07:00\n";
  const b = "2027-01-01,425,,,00:15,07:55\n";
  for (const text of [header + a, header + a + b]) {
    const result = await read(text);
    assert.equal(result.checkMinutes, true);
    assert.equal(result.nights[0].sleep, 432);
    assert.equal(result.nights[0].bed, null);
    assert.equal(result.nights[0].wake, null);
    assert.equal(OuraYear.collection(result).checkMinutes, true);
  }
  assert.ok(!(await read(header + b)).checkMinutes);
  assert.ok(!(await read(header + a.replace("7.2", "24.1"))).checkMinutes);
});

test("a trends file is read when its bedtimes prove that durations are seconds", async () => {
  const text = csv(
    [
      trend({
        date: "2024-01-11",
        "Bedtime Start": "2024-01-10T23:10:00-05:00",
        "Bedtime End": "2024-01-11T07:10:00-05:00",
      }),
      trend({}),
      // Activity on a day without a night.
      { date: "2024-01-09", "Activity Burn": 120 },
      // The ring gave no heart rate that night.
      trend({
        date: "2024-01-08",
        "Average HRV": "None",
        "Lowest Resting Heart Rate": "None",
        "Bedtime Start": "2024-01-07T23:10:00-05:00",
        "Bedtime End": "2024-01-08T07:10:00-05:00",
      }),
      trend({ date: "2024-01-07", "Total Sleep Duration": "" }),
      trend({ date: "2024-01-06", "Total Bedtime ": 480 }),
      trend({ date: "2024-01-05", "Bedtime End": "" }),
    ],
    { delimiter: "," },
  );
  const reading = { deep: 5400, inBed: 28800, bed: 1390, wake: 430 };
  assert.deepEqual(await read(text), {
    source: "trends",
    nights: [
      night({ ...reading, day: "2024-01-08" }),
      night({ ...reading, day: "2024-01-10", hrv: 42, low: 48 }),
      night({ ...reading, day: "2024-01-11", hrv: 42, low: 48 }),
    ],
    skipped: 3,
  });
});

test("legacy Trends Time columns must prove seconds and cannot shadow Duration columns", async () => {
  const header = "date,Total Bedtime,Total Sleep Time,Deep Sleep Time,Bedtime Start,Bedtime End";
  const row = "2020-01-10,28800,25200,5400,2020-01-09T23:10:00-05:00,2020-01-10T07:10:00-05:00";
  assert.deepEqual((await read(header, "\n", row)).nights, [
    night({ day: "2020-01-10", deep: 5400, inBed: 28800, bed: 1390, wake: 430 }),
  ]);
  await rejects(header + "\n" + row.replace("28800,25200,5400", "480,420,90"), /in seconds/);
  for (const field of ["Total Sleep Duration", "Deep Sleep Duration"])
    await rejects(header + "," + field + "\n" + row + ",600", /repeats a column/);
  await rejects("date,Total Sleep Time\n2020-01-10,25200", /no unit/);
});

test("both Trends headers keep light and REM seconds and the average resting heart rate", async () => {
  const fields = {
    "REM Sleep Score": 88,
    "Resting Heart Rate Score": 96,
    "Light Sleep Duration": 15423,
    "REM Sleep Duration": 4377,
    "Average Resting Heart Rate": 56.25,
  };
  const expected = night({ day: "2024-01-10", deep: 5400, inBed: 28800, bed: 1390, wake: 430,
    hrv: 42, low: 48, light: 15423, rem: 4377, avgHr: 56.25 });
  for (const delimiter of [",", ";", "\t"]) {
    const row = trend(fields);
    const data = csv([row, row], { delimiter, quoted: true });
    const old = data.replaceAll("Sleep Duration", "Sleep Time");
    for (const text of [data, Buffer.from(old, "latin1")]) {
      assert.deepEqual(await read(text), { source: "trends", nights: [expected], skipped: 0 });
    }
    if (delimiter !== ",") assert.deepEqual((await read(data.replace("56.25", "56,25"))).nights, [expected]);
  }
  await rejects(csv([trend({ ...fields, "Total Bedtime ": 480 })]), /in seconds/);
});

test("Trends keeps measured zeros, ignores scores and never fills a missing stage by subtraction", async () => {
  const plain = night({ day: "2024-01-10", deep: 5400, inBed: 28800, bed: 1390, wake: 430, hrv: 42, low: 48 });
  const scores = { "REM Sleep Score": 95, "Resting Heart Rate Score": 79 };
  const first = async (extra) => (await read(csv([trend({ ...scores, ...extra })]))).nights[0];
  assert.deepEqual(await first({ "Light Sleep Time": "", "Average Resting Heart Rate": "None" }), plain);
  assert.deepEqual(await first({ "Average Resting Heart Rate": "49,625" }), { ...plain, avgHr: 49.625 });
  assert.deepEqual(await first({ "Average Resting Heart Rate": "301,125" }), plain);
  assert.deepEqual(await first({ "REM Sleep Time": 0, "Light Sleep Duration": 0 }), { ...plain, light: 0, rem: 0 });
  assert.deepEqual(await first({ "REM Sleep Time": 25201, "Light Sleep Duration": -1,
    "Average Resting Heart Rate": 301 }), plain);
  assert.deepEqual(await first({ "REM Sleep Duration": 123.5, "Light Sleep Time": 12000,
    "Average Resting Heart Rate": 0 }), { ...plain, light: 12000 });
});

test("ambiguous optional Trends titles leave just that column empty, including legacy degree signs", async () => {
  const base = trend({ "REM Sleep Duration": 3600, "Light Sleep Time": 16200, "Average Resting Heart Rate": 55 });
  const clean = (await read(csv([base]))).nights[0];
  for (const [title, again, key] of [
    ["REM Sleep Duration", "REM Sleep Time", "rem"],
    ["Light Sleep Time", "Light Sleep Duration", "light"],
    ["Average Resting Heart Rate", "Average Resting Heart Rate", "avgHr"],
  ]) {
    for (const header of [title, again]) {
      const text = csv([{ ...base, other: "" }]).replace(";other", ";" + header);
      const expected = { ...clean };
      delete expected[key];
      for (const input of [text, Buffer.from(text, "latin1")]) {
        const result = await read(input);
        assert.deepEqual(result.nights, [expected]);
        assert.deepEqual(result.unread, { [key]: 1 });
      }
    }
  }
});

test("Trends disagreements cannot erase the night or restore a disputed reading on a third copy", async () => {
  const a = trend({ "Light Sleep Time": 15100, "REM Sleep Time": 4700, "Average Resting Heart Rate": 58 });
  const b = { ...a, "Light Sleep Time": "", "Average Resting Heart Rate": 58.44 };
  const c = { ...a, "REM Sleep Time": 4699 };
  const [plain] = (await read(csv([trend({})]))).nights;
  for (const rows of [[a, b, a], [b, a, b]]) {
    const r = await read(csv(rows));
    assert.deepEqual(r.nights, [{ ...plain, rem: 4700 }]);
    assert.deepEqual(r.unread, { light: 1, avgHr: 1 });
    assert.equal(r.skipped, 0);
  }
  for (const rows of [[a, b, c], [c, a, b], [c, b, a]]) {
    const r = await read(csv(rows));
    assert.deepEqual(r.nights, [plain]);
    assert.deepEqual(r.unread, { light: 1, rem: 1, avgHr: 1 });
  }
  const dayOnly = { date: a.date, "Average Resting Heart Rate": 80, "REM Sleep Time": 600 };
  assert.deepEqual(await read(csv([dayOnly, a, { ...dayOnly, date: "2024-01-11" }])), await read(csv([a])));
  await rejects(csv([a, { ...c, "Average HRV": 50 }]), /two different versions/);
  await rejects(csv([a, { ...c, "Total Sleep Duration": 24000 }]), /two different versions/);
});

test("a legacy degree sign in a Trends header does not invalidate the nights", async () => {
  const legacy = (text) => Buffer.from(text, "latin1");
  for (const delimiter of [",", ";", "\t"]) {
    for (const unit of ["C", "F"]) {
      const text = csv([trend({})], { delimiter, quoted: true }).replace("°C", "°" + unit);
      assert.deepEqual(await read(legacy(text)), await read(text));
      const old = legacy(text.replaceAll("Sleep Duration", "Sleep Time"));
      assert.deepEqual(await read(old), await read(text));
      await assert.rejects(OuraRecords.read(new Blob([old]), null, { membershipOnly: true }), /not UTF-8/);
      await rejects(new Blob([legacy(text.replace("28800", "480"))]), /in seconds/);
    }
  }
});

test("the old degree sign exception excludes other formats, damaged values and mixed encodings", async () => {
  const text = csv([trend({})]);
  const broken = [
    Buffer.from(csv([member({ "Temperature (°C)": 0 })]), "latin1"),
    Buffer.from("day,sleep_minutes,viewer_source,°F\n2024-01-10,420,oura,1\n", "latin1"),
    Buffer.from(text.replace("°C", "ëC"), "latin1"),
    Buffer.from(text.replace("25200", "25ÿ00"), "latin1"),
    Buffer.from(text.replace("date", "da\0te"), "latin1"),
    Buffer.from(text, "utf16le"),
    Buffer.concat([Buffer.from("\uFEFF"), Buffer.from(text, "latin1")]),
    Buffer.concat([Buffer.from(text), Buffer.from([0xff])]),
  ];
  for (const data of broken) await rejects(new Blob([data]), /not UTF-8/);
});

test("Trends reports which timestamps need an offset before blaming the units", async () => {
  for (const name of ["Bedtime Start", "Bedtime End"]) {
    for (const stamp of ["", "2024-01-09T23:10:00", "2024-01-09T23:10:00+15:00"]) {
      await rejects(csv([trend({ [name]: stamp })]), /Bedtime Start and Bedtime End.*UTC offset/);
    }
  }
  const result = await read(csv([trend({}), trend({ date: "2024-01-11", "Bedtime Start": "" })]));
  assert.equal(result.nights.length, 1);
  assert.equal(result.skipped, 1);
});

test("a trends file in another unit, or without bedtimes, is refused", async () => {
  const minutes = trend({ "Total Sleep Duration": 420, "Total Bedtime ": 480, "Deep Sleep Duration": 90 });
  const hours = trend({ "Total Sleep Duration": 7, "Total Bedtime ": 8, "Deep Sleep Duration": 1.5 });
  const decimal = trend({ "Total Sleep Duration": 7.2, "Total Bedtime ": 8 });
  const clock = trend({ "Total Sleep Duration": "7:12", "Total Bedtime ": "8:00" });
  for (const row of [minutes, hours, decimal, clock]) {
    await rejects(csv([row], { delimiter: "," }), /do not match its bedtimes in seconds/);
  }
  await rejects("date,Total Sleep Duration,Average HRV\n2024-01-10,25200,42\n", /no unit/);
});

test("other files are refused in plain words without quoting them", async () => {
  await rejects("", /empty/);
  await rejects("﻿ \r\n", /empty/);
  await rejects("private", /not a supported sleep CSV/);
  await rejects("day;score\n2023-11-05;80\n", /not a supported sleep CSV/);
  // The template of the device comparison holds the sleep of another device.
  await rejects("day,sleep_minutes\n2023-11-05,420\n", /comparison template.*Open filled CSV/);
  await rejects('[{"day":"2023-11-05","sleep_minutes":420}]', /not a supported sleep CSV/);
  await rejects("day;day;type;total_sleep_duration\n", /repeats a column/);
  await rejects("day;type;total_sleep_duration\n", /No main sleep.*syncs a full night/);
  await rejects("day;type;total_sleep_duration\nprivate;long_sleep;25200\n", /No main sleep.*YYYY-MM-DD/);
  await rejects("day;type;total_sleep_duration\n2023-11-05;late_nap;3600\n", /No main sleep.*syncs a full night/);
  const start = "day;type;total_sleep_duration;note\n2023-11-05;long_sleep;25200;";
  await rejects(`${start}"private`, /damaged or incomplete/);
  await rejects(`${start}"private" text\n`, /damaged or incomplete/);
  await rejects(start + ";".repeat(5000), /damaged or incomplete/);
  await rejects(new Blob([new Uint8Array([0x64, 0x61, 0x79, 0xff])]), /not UTF-8/);
  await rejects(new Blob([new Uint8Array([0x50, 0x4b, 3, 4, 0])]), /ZIP archive/);
  for (const value of [undefined, null, {}]) await rejects(value, /Choose a CSV file/);
});

test("the size limit applies before reading and browser errors stay private", async () => {
  const limit = 64 * 1024 ** 2;
  const never = () => assert.fail("The file was read");
  await rejects({ size: limit + 1, arrayBuffer: never }, /64 MiB or less/);
  const failing = { size: 10, arrayBuffer: () => Promise.reject(new Error("private.csv")) };
  await rejects(failing, /could not open this file/);
});

test("a file at the size limit opens", async () => {
  const header = "id;day;type;total_sleep_duration;hrv\n";
  const filler = series(Array(700).fill(44));
  const first = Date.UTC(2000, 0, 1);
  const lines = [];
  for (let i = 0, size = header.length; ; i++) {
    const day = new Date(first + (i % 36000) * 86400000).toISOString().slice(0, 10);
    const line = `n${i};${day};long_sleep;${20000 + (i % 7000)};${filler}\n`;
    size += line.length;
    if (size > 64 * 1024 ** 2) break;
    lines.push(line);
  }
  const { nights, skipped } = await read(header, ...lines);
  assert.deepEqual([nights.length, skipped], [Math.min(36000, lines.length), 0]);
});

const daily = async (kind, ...parts) => {
  const { values, ...counts } = await OuraRecords.daily(new Blob(parts), kind);
  assert.ok(values instanceof Map);
  return { values: Object.fromEntries(values), ...counts };
};
const only = (values, skipped = 0, conflicts = 0) => ({ values, skipped, conflicts });

async function refusesDaily(blob, kind, pattern) {
  await assert.rejects(OuraRecords.daily(blob, kind), (error) => {
    assert.match(error.message, pattern);
    assert.doesNotMatch(error.message, /private/i);
    return true;
  });
}

test("daily scores keep their own date and steps move to the following night", async () => {
  const scores = "day;score\n2023-12-31;80\n2024-02-28;1\n2024-02-29;100\n";
  for (const kind of ["sleepScore", "readiness"])
    assert.deepEqual(await daily(kind, scores), only({ "2023-12-31": 80, "2024-02-28": 1, "2024-02-29": 100 }));

  const days = ["2023-02-28", "2023-12-31", "2024-02-28", "2024-02-29", "2024-04-30"];
  // The clocks change on these two dates in Toronto. A night still follows each of them.
  days.push("2024-03-10", "2024-11-03");
  const text = "day;steps\n" + days.map((day, i) => `${day};${i + 1}\n`).join("");
  assert.deepEqual(
    await daily("steps", text),
    only({
      "2023-03-01": 1,
      "2024-01-01": 2,
      "2024-02-29": 3,
      "2024-03-01": 4,
      "2024-05-01": 5,
      "2024-03-11": 6,
      "2024-11-04": 7,
    }),
  );
});

test("a daily score outside 1 to 100 is never kept and only an unreadable one is counted", async () => {
  const good = "day;score\n2024-01-01;80\n";
  for (const value of ["", " ", "null", "None", "NULL", "0", "0.0"])
    assert.deepEqual(await daily("sleepScore", good, `2024-01-02;${value}\n`), only({ "2024-01-01": 80 }), value);
  for (const value of ["101", "-1", "79.5", "80.000", "80,000", "1e1", "NaN", "0x50", "8 0", "private"])
    assert.deepEqual(await daily("readiness", good, `2024-01-02;${value}\n`), only({ "2024-01-01": 80 }, 1), value);
  assert.deepEqual(await daily("readiness", good, "2024-01-02;79.0\n"), only({ "2024-01-01": 80, "2024-01-02": 79 }));
});

test("zero steps count only when the ring was worn for a part of that day", async () => {
  const read = (steps, unworn) => daily("steps", `non_wear_time;steps;day\n${unworn};${steps};2024-01-01\n`);
  const night = "2024-01-02";
  for (const unworn of ["0", "300", "300.0", "86399"])
    assert.deepEqual(await read(0, unworn), only({ [night]: 0 }), unworn);
  // Off for the whole day, which has 25 hours in autumn: there was nothing to measure.
  for (const unworn of ["86400", "90000", "86400.000", "86400.01", "90000.5", "86400,5"])
    for (const steps of [0, 5000]) assert.deepEqual(await read(steps, unworn), only({}), `${steps} ${unworn}`);
  for (const unworn of ["", "null", "-1", "300.5", "12.000", "private"]) {
    assert.deepEqual(await read(0, unworn), only({}, 1), unworn);
    assert.deepEqual(await read(5000, unworn), only({ [night]: 5000 }), unworn);
  }
  assert.deepEqual(await daily("steps", "day;steps\n2024-01-01;0\n2024-01-02;7\n"), only({ "2024-01-03": 7 }, 1));

  for (const steps of ["", "null", "None"]) assert.deepEqual(await read(steps, 0), only({}), steps);
  for (const steps of ["-1", "12.5", "12.000", "12,000", "private"])
    for (const unworn of [0, 86400]) assert.deepEqual(await read(steps, unworn), only({}, 1), `${steps} ${unworn}`);
});

test("a repeated daily date counts once and a disputed one stays empty", async () => {
  const rows = (...values) => "day;score\n" + values.map((value) => `2024-01-01;${value}\n`).join("");
  const kept = only({ "2024-01-01": 80 });
  const disputed = only({}, 0, 1);
  assert.deepEqual(await daily("sleepScore", rows(80, 80, "80.0")), kept);
  assert.deepEqual(await daily("sleepScore", rows("", 80, 0)), kept);
  assert.deepEqual(await daily("sleepScore", rows(80, "private")), only({ "2024-01-01": 80 }, 1));
  for (const values of [
    [80, 81],
    [80, 81, 80],
    [80, 81, 81, 82, 80],
  ])
    assert.deepEqual(await daily("sleepScore", rows(...values)), disputed, String(values));
  // A proven zero is a measurement, so it can disagree too. The dispute follows the steps to the next night.
  const steps = "day;steps;non_wear_time\n2024-01-01;0;0\n2024-01-01;9;0\n2024-01-02;5;0\n";
  assert.deepEqual(await daily("steps", steps), only({ "2024-01-03": 5 }, 0, 1));
});

test("a daily row with an unusable date is counted only when it held a measurement", async () => {
  for (const day of ["", "private", "2024-02-30", "2024-13-01", "01/02/2024", "2024-01-02T00:00:00", "1999-12-31"]) {
    assert.deepEqual(await daily("sleepScore", `day;score\n${day};80\n2024-01-01;70\n`), only({ "2024-01-01": 70 }, 1));
    assert.deepEqual(await daily("sleepScore", `day;score\n${day};null\n`), only({}));
  }
  // The night after the last supported date is out of range for the rest of the page.
  assert.deepEqual(await daily("steps", "day;steps\n2100-12-31;5\n"), only({}, 1));
});

test("daily columns are found by name with any separator and nothing else is returned", async () => {
  const rows = [
    {
      id: "private-1",
      contributors: JSON.stringify({ deep_sleep: 71, private: 3 }),
      SCORE: 80,
      " Day ": "2024-01-01",
      comment: 'private "words"; one, two\nand\tmore',
      non_wear_time: "private",
    },
    { id: "private-2", contributors: series([1, null]), SCORE: 81, " Day ": "2024-01-02" },
  ];
  const expected = only({ "2024-01-01": 80, "2024-01-02": 81 });
  assert.match(csv(rows), /;\{"deep_sleep"/);
  for (const delimiter of [";", ",", "\t"])
    for (const newline of ["\n", "\r\n", "\r"])
      for (const quoted of [false, true]) {
        const text = csv(rows, { delimiter, newline, quoted });
        assert.deepEqual(await daily("readiness", "﻿", text), expected, JSON.stringify({ delimiter, newline }));
        assert.deepEqual(await daily("readiness", text.slice(0, -newline.length)), expected);
      }
  // A column that is not used may be repeated or have no name.
  assert.deepEqual(await daily("steps", "note;day;note;;steps\n;2024-01-01;;;5\n"), only({ "2024-01-02": 5 }));
});

test("trailing separators on Oura rows and headers do not hide valid daily readings", async () => {
  for (const sep of [";", "\t", ","]) {
    const row = (...values) => values.join(sep) + "\n";
    for (const kind of ["sleepScore", "readiness"]) {
      const header = row("id", "day", "score");
      const cells = row("b", "2027-01-02", "80", "");
      assert.deepEqual(await daily(kind, header, cells), only({ "2027-01-02": 80 }));
      assert.deepEqual(
        await daily(kind, row("day", "score", ""), row("2027-01-01", "90")),
        only({ "2027-01-01": 90 }),
      );
    }
    const header = row("day", "non_wear_time", "steps");
    assert.deepEqual(
      await daily("steps", header, row("2026-12-31", "100", "0", "", "")),
      only({ "2027-01-01": 0 }),
    );
  }
  // Ambiguous comma grouping must not turn 12,000 steps into 12 and a zero non-wear time.
  assert.deepEqual(await daily("steps", "day,steps,non_wear_time\n2026-12-31,12,000,\n"), only({}, 1));
});

test("a daily row with shifted or extra non-empty fields is counted and never realigned", async () => {
  const header = "id;day;score\n";
  for (const row of [
    "2024-01-02;80",
    "b;2024-01-02;80;90;",
    "b;2024-01-02;80;90",
    ";b;2024-01-02;80",
    "b;2024-01-02",
  ])
    assert.deepEqual(
      await daily("sleepScore", header, "a;2024-01-01;70\n", row),
      only({ "2024-01-01": 70 }, 1),
      row,
    );
  assert.deepEqual(await daily("sleepScore", header, "\n;;\n\r\n"), only({}));
  // Between commas, an unquoted JSON cell splits on its own commas. A list only shifts its row. An object
  // leaves a broken quote, which refuses the file like in the sleep reader.
  const between = (json) => `contributors,day,score\n${json},2024-01-01,80\n`;
  assert.deepEqual(await daily("sleepScore", between("[1,2]")), only({}, 1));
  await refusesDaily(new Blob([between('{"a":1,"b":2}')]), "sleepScore", /damaged or incomplete/);
});

test("an unusable daily file is refused without quoting it", async () => {
  const blob = (text) => new Blob([text]);
  const good = "day;score\n2024-01-01;80\n";
  for (const kind of [undefined, null, "", "score", "Steps", "sleepscore", "constructor", ["steps"]])
    await refusesDaily(blob(good), kind, /^Choose sleepScore, readiness or steps\.$/);
  for (const value of [undefined, null, {}, good]) await refusesDaily(value, "steps", /^Choose a CSV file/);

  const unexpected = /^This is not the expected daily CSV\./;
  for (const text of ["", " \n", "2024-01-01;80\n", "day;private\n", "score\n80\n", '"day;score\n', "day|score\n"])
    await refusesDaily(blob(text), "sleepScore", unexpected);
  await refusesDaily(blob(good), "steps", unexpected);
  await refusesDaily(blob("day;steps\n2024-01-01;5\n"), "readiness", unexpected);

  for (const header of ["day;score;day", "score;day; SCORE "])
    await refusesDaily(blob(header + "\n"), "sleepScore", /repeats a column/);
  await refusesDaily(blob("day;steps;non_wear_time;non_wear_time\n"), "steps", /repeats a column/);

  for (const end of ['"private', '"private" text\n', ";".repeat(5000)])
    await refusesDaily(blob(good + "2024-01-02;" + end), "sleepScore", /damaged or incomplete/);
  await refusesDaily(new Blob([good, new Uint8Array([0xff])]), "sleepScore", /not UTF-8/);
  await refusesDaily(new Blob([new Uint8Array([0x50, 0x4b, 3, 4, 0])]), "sleepScore", /ZIP archive/);
});

test("the daily limits apply to the size before reading and to the number of rows", async () => {
  const never = () => assert.fail("The file was read");
  await refusesDaily({ size: 64 * 1024 ** 2 + 1, arrayBuffer: never }, "steps", /64 MiB or less/);
  await refusesDaily({ size: 10, arrayBuffer: never }, "private", /Choose sleepScore/);
  const failing = { size: 10, arrayBuffer: () => Promise.reject(new Error("private.csv")) };
  await refusesDaily(failing, "steps", /could not open this file/);

  const row = "2024-01-01;5\n";
  assert.deepEqual(await daily("steps", "day;steps\n\n", row.repeat(40000)), only({ "2024-01-02": 5 }));
  await refusesDaily(new Blob(["day;steps\n", row.repeat(40001)]), "steps", /more than 40,000 rows/);
});

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " reads a chosen file from a downloaded page offline", t => checkDownload(t, engine));
}

async function checkDownload(t, engine) {
  let pw;
  try {
    pw = await import("playwright");
  } catch (error) {
    if (process.env.CI || error.code !== "ERR_MODULE_NOT_FOUND") throw error;
    t.skip("Playwright is not installed");
    return;
  }
  const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/opt/google/chrome/chrome";
  const folder = await mkdtemp(path.join(tmpdir(), "oura-year-records-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const code = (await readFile(SOURCE, "utf8")).replace(/^export /m, "");
  const page = path.join(folder, "year.html");
  await writeFile(page, `<!doctype html><meta charset="utf-8"><input type="file"><script>${code}</script>`);

  const browser = await pw[engine].launch({
    headless: true,
    executablePath: engine === "chromium" && existsSync(chrome) ? chrome : undefined,
  });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, timezoneId: "America/Toronto" });
  const tab = await context.newPage();
  const requests = [];
  const errors = [];
  tab.on("request", (request) => requests.push(request.url()));
  tab.on("pageerror", (error) => errors.push(error.message));
  const url = pathToFileURL(page).href;
  await tab.goto(url);
  assert.equal(tab.url(), url);
  // Firefox can open a local file without a Playwright request event.
  const initial = requests.slice();
  if (engine !== "firefox" || initial.length) assert.deepEqual(initial, [url]);
  const choose = async (text) => {
    await tab.setInputFiles("input", { name: "private.csv", mimeType: "text/csv", buffer: Buffer.from(text) });
    return tab.evaluate(async () => {
      try {
        return await OuraRecords.read(document.querySelector("input").files[0]);
      } catch (error) {
        return error.message;
      }
    });
  };

  const text = csv([
    member({ id: "a", bedtime_start: "2023-11-04T23:00:00-04:00", bedtime_end: "2023-11-05T07:00:00-05:00" }),
  ]);
  assert.deepEqual(await choose(`﻿${text}`), {
    source: "membership",
    nights: [night({ day: "2023-11-05", bed: 1380, wake: 420 })],
    skipped: 0,
  });
  assert.match(await choose("private;text\n1;2\n"), /^This is not a supported sleep CSV\./);
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, initial);
  assert.equal(await tab.evaluate(() => localStorage.length + document.cookie.length), 0);
}

test("read average_heart_rate from the winning Oura session without estimating from the trace", async () => {
  const day = "2026-12-31";
  const base = { id: "main", day, average_hrv: 62, lowest_heart_rate: 45, average_heart_rate: 54.375 };
  const a = member(base), b = member({ ...base, id: "short", average_heart_rate: 82, total_sleep_duration: 13600 });
  const c = member({ ...base, id: "nap", type: "sleep", average_heart_rate: 96, total_sleep_duration: 29000 });
  const d = member({ id: "new", day: "2027-01-01", lowest_heart_rate: 51 });
  for (const delimiter of [";", ",", "\t"]) {
    const data = await read(csv([b, c, a, d, a], { delimiter }));
    assert.deepEqual(data.nights, [night({ day, hrv: 62, low: 45, avgHr: 54.375 }), night({ day: d.day, low: 51 })]);
    const model = OuraYear.collection(data);
    assert.ok(OuraYear.available(model, 2026).includes("avgHr"));
    assert.ok(!OuraYear.available(model, 2027).includes("avgHr"));
    assert.equal(OuraYear.describe(model, 2026, "avgHr").valid.length, 1);
    assert.doesNotMatch(OuraRecords.csv(model, 2027), /average_hr_bpm/);
    const saved = OuraRecords.csv(model, 2026);
    assert.match(saved, /average_hr_bpm/);
    assert.deepEqual((await read(saved)).nights, [data.nights[0]]);
    const rows = data.nights, source = "oura";
    const localized = OuraRecords.selectionCSV({ rows, source, keys: ["sleep", "avgHr"] }, true);
    assert.match(localized, /54,3750/);
    assert.equal((await read(localized)).nights[0].avgHr, 54.375);
    assert.doesNotMatch(OuraRecords.selectionCSV({ rows, source, keys: ["sleep"] }), /54\.375|average_hr_bpm/);
  }
});

test("an ambiguous or conflicting new average cannot erase unrelated nights or become a zero", async () => {
  const original = member({ id: "a", day: "2026-01-01", lowest_heart_rate: 49, average_heart_rate: 53 });
  for (const raw of [0, -2, 301, "9e1", "54,375", "private"]) {
    const data = await read(csv([{ ...original, average_heart_rate: raw }]));
    assert.deepEqual(data.nights, [night({ day: original.day, low: 49 })]);
    assert.deepEqual(data.unread, { avgHr: 1 });
  }
  const two = { ...original, average_heart_rate: 54 };
  for (const group of [[two, original, two], [original, two], [original, { ...original, average_heart_rate: "" }]]) {
    const data = await read(csv(group));
    assert.deepEqual(data.unread, { avgHr: 1 });
    assert.deepEqual(data.nights, [night({ day: original.day, low: 49 })]);
  }
  assert.equal((await read(csv([{ ...original, average_heart_rate: "54,3" }]))).nights[0].avgHr, 54.3);
  await assert.rejects(read(csv([original, { ...two, lowest_heart_rate: 50 }])), { code: "NIGHT_CONFLICT" });
  await assert.rejects(read("day,sleep_minutes,average_hr_bpm,viewer_source\n2026-12-31,424,54,manual"));
});

test("time in bed belongs to the longest main sleep, even when the clocks change", async () => {
  const main = member({
    day: "2026-11-01", id: "long", bedtime_start: "2026-10-31T23:00:00-04:00",
    bedtime_end: "2026-11-01T06:00:01-05:00", time_in_bed: "28801.0",
  });
  const extra = { ...main, id: "short", total_sleep_duration: 18000, time_in_bed: 32000 };
  const next = { ...main, id: "next", day: "2026-11-02", time_in_bed: "" };
  const nap = { ...main, id: "nap", type: "sleep", time_in_bed: 40000, total_sleep_duration: 31000 };
  for (const delimiter of [";", ",", "\t"]) {
    const data = await read(csv([extra, next, main, main, nap], { delimiter }));
    assert.deepEqual(data.nights, [
      night({ day: main.day, bed: 1380, wake: 360, inBed: 28801 }),
      night({ day: next.day, bed: 1380, wake: 360 }),
    ]);
    assert.equal(data.unread, undefined);
    const model = OuraYear.collection(data);
    assert.equal(OuraYear.isDuration("inBed"), true);
    assert.deepEqual((await read(OuraRecords.csv(model, 2026))).nights, data.nights);
    const plan = { rows: data.nights, source: "oura", keys: ["sleep", "inBed"] };
    for (const comma of [false, true]) {
      const saved = OuraRecords.selectionCSV(plan, comma);
      assert.match(saved, /time_in_bed_minutes/);
      assert.match(saved, /480[.,]0167/);
      assert.equal((await read(saved)).nights[0].inBed, 28801);
    }
    assert.doesNotMatch(OuraRecords.selectionCSV({ ...plan, keys: ["sleep"] }), /time_in_bed|480/);
  }
});

test("invalid or conflicting time in bed leaves sleep and other optional readings intact", async () => {
  const base = member({
    id: "a", day: "2026-12-31", average_heart_rate: 55, time_in_bed: 28800,
    bedtime_start: "2026-12-30T23:00:00Z", bedtime_end: "2026-12-31T07:00:00Z",
  });
  const other = { ...base, time_in_bed: 28801 };
  const blank = { ...other, time_in_bed: "" };
  for (const rows of [
    [base, other, base], [blank, base], [base, blank], [other, base, other],
    ...["0", "25199", "28800.5", "28.800", "29,000", "8:00", "86401", "28802"].map(time_in_bed => [{ ...base, time_in_bed }]),
  ]) {
    const result = await read(csv(rows));
    assert.equal(result.nights.length, 1);
    assert.equal(result.nights[0].sleep, 25200);
    assert.equal(result.nights[0].avgHr, 55);
    assert.equal(result.nights[0].inBed, undefined);
    assert.deepEqual(result.unread, { inBed: 1 });
  }
  for (const [n, end] of [[25200, "06:00:00Z"], [28801, "07:00:00Z"], [86400, "23:00:00Z"]]) {
    const row = { ...base, time_in_bed: n, bedtime_end: "2026-12-31T" + end };
    assert.equal((await read(csv([row]))).nights[0].inBed, n);
  }
  for (const end of ["", "2026-12-31T07:00:00", "2026-12-31T07:00:00-04:00"]) {
    const result = await read(csv([{ ...base, bedtime_end: end }]));
    assert.deepEqual(result.unread, { inBed: 1 });
    assert.equal(result.nights[0].inBed, undefined);
  }
  await assert.rejects(read(csv([base, { ...other, total_sleep_duration: 25000 }])), { code: "NIGHT_CONFLICT" });
  const header = "day,sleep_minutes,time_in_bed_minutes,viewer_source\n2026-12-31,420,480,";
  await assert.rejects(read(header + "manual"));
  assert.equal((await read(header + "apple-health")).nights[0].inBed, undefined);
  assert.equal(OuraYear.collection({ nights: [{ day: base.day, sleep: 25200, inBed: 25199 }] }).days.get(base.day).inBed, undefined);
});

test("UTC offset warnings use the selected sleep only and never add a field to the saved nights", async () => {
  const withClocks = text => OuraRecords.read(new Blob([text]), undefined, { clockContext: true });
  const main = member({
    day: "2026-01-10", id: "main", bedtime_start: "2026-01-10T23:30:00+09:00",
    bedtime_end: "2026-01-10T17:00:00-05:00", time_in_bed: 27000,
  });
  const short = { ...main, id: "short", total_sleep_duration: 18000 };
  const flat = { ...main, bedtime_start: "2026-01-10T09:30:00-05:00" };
  for (const rows of [[short, flat], [flat, short], [flat, { ...short, type: "late_nap" }]])
    assert.equal((await withClocks(csv(rows))).offsetChanges, undefined);
  for (const start of ["", "2026-01-11T23:30:00+05:30", "2026-01-10T10:00:00", "2026-01-10T10:00:00-00:00"])
    assert.equal((await withClocks(csv([{ ...main, bedtime_start: start }]))).offsetChanges, undefined);
  assert.equal((await read(csv([main]))).offsetChanges, undefined);
  const result = await withClocks(csv([main, main]));
  assert.deepEqual([...result.offsetChanges], [[main.day, [540, -300]]]);
  assert.deepEqual(result.nights, [night({ day: main.day, bed: 1410, wake: 1020, inBed: 27000 })]);
  const saved = OuraRecords.csv(OuraYear.collection(result), 2026);
  assert.doesNotMatch(saved, /offset|09:00|-05:00/);
  assert.equal((await withClocks(saved)).offsetChanges, undefined);
  const history = await withClocks(csv([trend({
    "Bedtime Start": "2024-01-09T23:10:00.000+05:45", "Bedtime End": "2024-01-10T06:55:00.000+05:30",
  })]));
  assert.deepEqual([...history.offsetChanges], [["2024-01-10", [345, 330]]]);
});
