import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { OuraArchive } from "../web/year/archive.mjs";
import { OuraRecords } from "../web/year/records.mjs";
import { YearFormat } from "../web/year/format.mjs";
import { OuraYear } from "../web/year/summary.mjs";
import { NightWorkbook } from "../web/year/workbook.mjs";

// Decode the same ZIP a spreadsheet will receive using independent standard-library readers.
const inspect = async (book) => {
  assert.equal(book.type, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  return JSON.parse(
    execFileSync("python3", ["-c", String.raw`
import io, sys, zipfile, json
import xml.etree.ElementTree as ET
z = zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))
assert z.testzip() is None
assert sorted(z.namelist()) == [
    '[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels',
    'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml'
]
for part in z.namelist():
    doc = ET.fromstring(z.read(part))
    assert not any('TargetMode' in child.attrib for child in doc.iter())
    assert b'SECRET' not in z.read(part)
mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'
assert {c.get('PartName'):c.get('ContentType') for c in ET.fromstring(z.read('[Content_Types].xml')).findall('{*}Override')} == {
    '/xl/worksheets/sheet1.xml': mime + 'worksheet+xml',
    '/xl/workbook.xml': mime + 'sheet.main+xml',
    '/xl/styles.xml': mime + 'styles+xml',
}
root = ET.fromstring(z.read('xl/worksheets/sheet1.xml'))
rows = root.findall('.//{*}row')
assert not root.findall('.//{*}f')
wb = ET.fromstring(z.read('xl/workbook.xml'))
print(json.dumps(dict(
    name=wb.find('.//{*}sheet').get('name'),
    labels=[''.join(c.itertext()) for c in rows[0]],
    data=[{c.get('r'): float(c.findtext('{*}v')) for c in row} for row in rows[1:]],
    styles=[{c.get('r'): int(c.get('s', '0')) for c in row} for row in rows[1:]],
    formats={f.get('numFmtId'): f.get('formatCode') for f in ET.fromstring(z.read('xl/styles.xml')).findall('.//{*}numFmt')},
    frozen=root.find('.//{*}pane').get('state'), filters=root.find('{*}autoFilter').get('ref')
)))
`], { input: Buffer.from(await book.arrayBuffer()), encoding: "utf8" }),
  );
};

const rows = [
  { day: "2027-02-01", sleep: 16990, deep: 600, hrv: 83.2 },
  { day: "2027-01-01", sleep: 25230, deep: 0, bed: 1425, wake: 405, hrv: 42.4, low: 56,
    sleepScore: 88, readiness: 92, steps: 0, comment: "=SECRET" },
  { day: "2026-12-30", sleep: 86400, steps: 12345, low: 57 },
  { day: "2024-02-29", sleep: 23400, deep: 2901, bed: 0, wake: 390 },
];
function select(start, end, keys, source = "dashboard", nights = rows) {
  const model = OuraYear.collection({ nights, source, deviceName: "SECRET" });
  return NightWorkbook.select(model, start, end, keys);
}
const save = (plan, fr = false, apple = false) =>
  NightWorkbook.file(plan, YearFormat(fr, apple), OuraArchive);

test("each stage has a separate numeric duration, including zero, with a blank for missing data", async () => {
  for (const source of ["membership", "apple-health"]) {
    const apple = source === "apple-health";
    const key = apple ? "core" : "light";
    const nights = [
      { day: "2026-12-31", sleep: 25230, deep: 4558, [key]: 14311, rem: 6361 },
      { day: "2027-01-01", sleep: 24000, deep: 0, [key]: 18000 },
    ];
    const plan = select("2026-12-31", "2027-01-01", undefined, source, nights);
    const sheet = await inspect(save(plan, false, apple));
    assert.deepEqual(sheet.labels, ["Date", "Time asleep", "Deep sleep", apple ? "Core sleep" : "Light sleep", "REM sleep"]);
    assert.deepEqual(sheet.data, [
      { A2: 46387, B2: 25230 / 86400, C2: 4558 / 86400, D2: 14311 / 86400, E2: 6361 / 86400 },
      { A3: 46388, B3: 24000 / 86400, C3: 0, D3: 18000 / 86400 },
    ]);
    for (const cell of ["C2", "D2", "E2"]) assert.equal(sheet.styles[0][cell], sheet.styles[0].B2);
  }
});

test("selected nights use local dates across New Year and carry previous-day steps only once", async () => {
  const plan = select("2026-12-30", "2027-01-01");
  assert.deepEqual(plan.rows.map((r) => r.day), ["2026-12-30", "2027-01-01"]);
  assert.equal(plan.counts.steps, 2);
  assert.equal(plan.counts.hrv, 1);
  const sheet = await inspect(save(plan));
  assert.deepEqual(sheet.labels, [
    "Date", "Time asleep", "Deep sleep", "HRV (ms)", "Lowest heart rate (bpm)", "Bedtime", "Wake-up",
    "Sleep score", "Readiness", "Previous day’s steps",
  ]);
  assert.equal(sheet.frozen, "frozen");
  assert.equal(sheet.filters, "A1:J3");
  const [a, b] = sheet.data;
  assert.deepEqual(a, { A2: 46386, B2: 1, E2: 57, J2: 12345 });
  assert.deepEqual(b, { A3: 46388, B3: 25230 / 86400, C3: 0, D3: 42.4, E3: 56, F3: 1425 / 1440,
    G3: 405 / 1440, H3: 88, I3: 92, J3: 0 });
  assert.equal(new Set([sheet.styles[1].A3, sheet.styles[1].B3, sheet.styles[1].F3]).size, 3);
  assert.ok(Object.values(sheet.formats).includes("[h]:mm:ss"));
  assert.ok(Object.values(sheet.formats).includes("yyyy-mm-dd"));
});

test("export just the selected measures, keep blank readings and omit empty columns", async () => {
  const plan = select("2024-02-29", "2026-12-31", ["deep", "bed", "hrv"]);
  assert.deepEqual(plan.keys, ["deep", "bed"]);
  const sheet = await inspect(save(plan, true));
  assert.deepEqual(sheet.labels, ["Date", "Sommeil profond", "Coucher"]);
  assert.deepEqual(sheet.data, [{ A2: 45351, B2: 2901 / 86400, C2: 0 }, { A3: 46386 }]);
  assert.equal(sheet.filters, "A1:C3");
  assert.deepEqual(await save(plan, true).arrayBuffer(), await save(plan, true).arrayBuffer());
});

test("the workbook identifies estimates, entered durations and synthetic reports", async () => {
  const date = "2027-01-01";
  for (const [source, label] of [["apple-health", "Apple Health"], ["manual", "Manual"], ["demo", "Demo"]]) {
    const data = source === "manual" ? [{ day: date, sleep: 60 }] : rows;
    const plan = select(date, date, undefined, source, data);
    const sheet = await inspect(save(plan, false, source === "apple-health"));
    assert.ok(sheet.name.includes(label), sheet.name);
    if (source === "apple-health") {
      assert.ok(sheet.labels.includes("Sleep start"));
      assert.ok(!sheet.labels.includes("Previous day’s steps"));
    }
    if (source === "manual") assert.equal(sheet.data[0].B2, 1 / 1440);
  }
});

test("empty, reversed and invalid selections cannot download hidden columns", () => {
  for (const args of [
    ["2025-01-01", "2025-01-02"],
    ["2027-02-01", "2027-01-01"],
    ["2027-01-01", "2027-02-01", []],
    ["2027-01-01", "2027-02-01", ["comment", "device", "day"]],
    ["2026-12-30", "2026-12-30", ["bed"]],
    ["", "2027-01-01"],
  ]) {
    const plan = select(...args);
    assert.equal(plan.keys.length, 0);
    assert.throws(() => save(plan));
  }
});

test("selected CSVs keep exactly the chosen columns and the source across New Year", async () => {
  const plan = select("2026-12-30", "2027-01-01", ["steps", "sleep", "deep", "wake"]);
  const result = OuraRecords.selectionCSV(plan);
  assert.equal(result, [
    "day,sleep_minutes,deep_minutes,end_hh_mm,viewer_source,previous_day_steps",
    "2026-12-30,1440,,,oura,12345",
    "2027-01-01,420.5,0,06:45,oura,0",
    "",
  ].join("\n"));
  const back = await OuraRecords.read(new Blob([result]));
  assert.deepEqual(back.nights, [
    { day: "2026-12-30", sleep: 86400, deep: null, hrv: null, low: null, bed: null, wake: null, steps: 12345 },
    { day: "2027-01-01", sleep: 25230, deep: 0, hrv: null, low: null, bed: null, wake: 405, steps: 0 },
  ]);
  assert.equal(back.skipped, 0);
  assert.equal(OuraRecords.selectionCSV(select("2026-12-30", "2027-01-01", ["hrv"])),
    "day,hrv_ms,viewer_source\n2026-12-30,,oura\n2027-01-01,42.4,oura\n");
  await assert.rejects(OuraRecords.read(new Blob([OuraRecords.selectionCSV({ ...plan, keys: ["deep"] })])),
    /include Time asleep/i);
});

test("the decimal comma export preserves seconds and never writes an ambiguous thousands separator", async () => {
  const nights = [{ day: "2026-12-31", sleep: 25201, deep: 7, hrv: 47.125, low: 49.5, bed: 0, wake: 432 }];
  const plan = select("2026-12-31", "2026-12-31", undefined, "dashboard", nights);
  const csv = OuraRecords.selectionCSV(plan, true);
  assert.equal(csv, "day;sleep_minutes;deep_minutes;hrv_ms;lowest_hr_bpm;start_hh_mm;end_hh_mm;viewer_source\n" +
    "2026-12-31;420,0167;0,1167;47,1250;49,5;00:00;07:12;oura\n");
  const back = await OuraRecords.read(new Blob([csv]));
  assert.deepEqual(back.nights, nights);
  assert.equal(OuraRecords.selectionCSV(NightWorkbook.select(OuraYear.collection(back),
    "2026-12-31", "2026-12-31"), true), csv);
});

test("a single measure still identifies synthetic, Apple Health and entered nights", async () => {
  for (const source of ["demo", "apple-health", "manual", "dashboard"]) {
    const day = "2026-12-31";
    const plan = select(day, day, ["sleep"], source, [{ day, sleep: 25200 }]);
    const csv = OuraRecords.selectionCSV(plan);
    assert.equal(csv, "day,sleep_minutes,viewer_source\n2026-12-31,420," +
      (source === "dashboard" ? "oura" : source) + "\n");
    const back = await OuraRecords.read(new Blob([csv]));
    assert.equal(back.source, source);
    assert.equal(back.nights[0].sleep, 25200);
    assert.equal(back.nights[0].hrv, null);
    assert.equal(back.nights[0].deep, null);
  }
  for (const header of ["day,sleep_minutes", "day,sleep_minutes,hrv_ms", "day,sleep_minutes,deep_minutes"])
    await assert.rejects(OuraRecords.read(new Blob([header + "\n2026-12-31,420,43\n"])), /comparison template|supported sleep CSV/);
});

test("keep the file's average heart rate numeric and separate from the low in both languages", async () => {
  const nights = [
    { day: "2026-12-31", sleep: 25400, low: 46, avgHr: 55.375 },
    { day: "2027-01-01", sleep: 22000, low: 47 },
  ];
  const plan = select("2026-12-31", "2027-01-01", ["low", "avgHr"], "membership", nights);
  for (const fr of [false, true]) {
    const book = await inspect(save(plan, fr));
    assert.equal(book.labels.at(-1), fr ? "Pouls moyen (fichier) (bpm)" : "Average heart rate (file) (bpm)");
    assert.equal(book.data[0].B2, 46);
    assert.equal(book.data[0].C2, 55.375);
    assert.equal(book.data[1].B3, 47);
    assert.ok(!("C3" in book.data[1]));
  }
});
