import assert from "node:assert/strict";
import test from "node:test";
import { ouraZip } from "./year-fixtures.mjs";
import { OuraArchive } from "../web/year/archive.mjs";
import { OuraRecords } from "../web/year/records.mjs";
import { makeTagDates } from "../web/year/tag-dates.mjs";

const reader = makeTagDates(OuraRecords);
const zip = data => new File([ouraZip(data).buffer], "download.zip");
const csv = (name, text) => new File([text], name);
const sources = (...files) => OuraArchive.tagFiles(files);
const id = "000000aa-1234-4321-9876-000000000001";
const legacy = "tag.csv", current = "enhancedtag.csv", catalog = "customtagtype.csv";
const quote = x => '"' + x.replaceAll('"', '""') + '"';
const names = "id\tname\n" + id + "\tMorning walk";
const header = "id;start_day;tag_type_code;custom_name;end_day;comment";
const enhanced = [
  header, "a;2026-12-31;tag_generic_tea;;2027-01-02;private note",
  "b;2026-12-31;tag_generic_tea;;;second private note",
  "c;2027-01-02;custom;Tea;;", "d;2027-01-03;;comment only;;private note",
].join("\n");

for (const sep of [";", ",", "\t"]) {
  test("legacy tag dates come from day, with optional custom labels and no notes, separator " + JSON.stringify(sep), async () => {
    const cells = ['["tag_generic_tea","' + id.toUpperCase() + '"]', '["tag_generic_tea"]'];
    const text = "\uFEFF" + [
      ["id", "day", "migrated_note_id", "tags", "text", "timestamp"],
      ...cells.map((tags, i) => ["r" + i, "2024-02-29", "private", sep === "," ? quote(tags) : tags,
        quote("private\nnote"), "2024-03-01T00:20:00Z"]),
    ].map(row => row.join(sep)).join("\r\n");
    const data = await reader.read(await sources(zip({ [legacy]: text, [catalog]: names })), legacy);
    assert.equal(data.tags.length, 2);
    assert.deepEqual(data.tags.find(x => x.custom), { name: "Morning walk", custom: true, dates: ["2024-02-29"] });
    assert.deepEqual(data.tags.find(x => !x.custom).dates, ["2024-02-29"]);
    assert.doesNotMatch(JSON.stringify(data), /private|000000aa|migrated/i);
    const solo = await reader.read(await sources(csv(legacy, text)), legacy);
    assert.equal(solo.tags.length, 1);
    assert.equal(solo.warnings.unnamed, 1);
    assert.doesNotMatch(JSON.stringify(solo), /private|000000aa|Morning walk/i);
  });
}

test("a separate choice for each file, distinct dates per tag and no inferred repeat days", async () => {
  const all = await sources(zip({ [legacy]: "day;tags\n2027-01-04;[\"tag_generic_tea\"]", [current]: enhanced,
    [catalog]: "bad,header", "sleepmodel.csv": "unreadable" }));
  assert.equal(all.size, 3);
  const result = await reader.read(all, current);
  assert.deepEqual(result.tags.find(tag => !tag.custom).dates, ["2026-12-31"]);
  assert.deepEqual(result.tags.find(tag => tag.custom).dates, ["2027-01-02"]);
  assert.equal(result.warnings.multiple, 1);
  assert.doesNotMatch(JSON.stringify(result), /private|comment|2027-01-04/);
  await assert.rejects(reader.read(all, legacy), { code: "TAG_HEADER" });
  const withBoth = await sources(csv(current, enhanced), csv(legacy, 'day;tags\n2027-01-04;["tag_generic_tea"]'));
  assert.deepEqual((await reader.read(withBoth, legacy)).tags[0].dates, ["2027-01-04"]);
});

test("count a multi-day event once after excluding conflicting ids, even in reverse order", async () => {
  const rows = [
    "one;2026-12-31;tag_generic_trip;;2027-01-01;",
    "one;2026-12-31;tag_generic_trip;;2027-01-01;",
    "two;2026-12-31;tag_generic_trip;;;",
    "two;2026-12-31;tag_generic_trip;;2027-01-02;",
    "three;2027-01-04;tag_generic_trip;;2027-01-05;",
    "three;2027-01-05;tag_generic_trip;;2027-01-06;",
    "four;2027-01-08;tag_generic_trip;;invalid;",
  ];
  for (const list of [rows, [...rows].reverse()]) {
    const file = csv(current, [header, ...list].join("\n"));
    const { tags, warnings } = await reader.read(await sources(file), current);
    assert.deepEqual(tags[0].dates, ["2026-12-31", "2027-01-08"]);
    assert.equal(warnings.multiple, 2);
    assert.equal(warnings.conflicts, 1);
  }
});

test("a name without a code is reported, but a note by itself is not a tag", async () => {
  const file = [header,
    "a;2026-02-03;custom;SPORT;;", "b;2026-02-04;;SPORT;;private",
    "c;2026-02-05;null;UNUSED;;", "d;2026-02-06;;;;private", "e;2026-02-07;;null;;",
  ].join("\n");
  const result = await reader.read(await sources(csv(current, file)), current);
  assert.deepEqual(result.tags, [{ name: "SPORT", custom: true, dates: ["2026-02-03"] }]);
  assert.deepEqual(result.warnings, { skipped: 2, unnamed: 0, conflicts: 0, multiple: 0 });
  assert.doesNotMatch(JSON.stringify(result), /UNUSED|private/);
});

test("canonically equivalent names agree, distinct catalog IDs still cannot share a name", async () => {
  const file = [header, "a;2026-12-30;custom;CAFÉ;;", "b;2026-12-31;custom;CAFE\u0301;;",
    "c;2027-01-01;custom;CAFE;;"].join("\n");
  const result = await reader.read(await sources(csv(current, file)), current);
  assert.equal(result.tags.length, 2);
  assert.deepEqual(result.tags.find(t => t.name === "CAFÉ").dates, ["2026-12-30", "2026-12-31"]);
  const names = "id;name\n" + id + ";CAFÉ\n" + id.slice(0, -1) + "2;CAFE\u0301";
  const events = csv(legacy, 'day;tags\n2026-12-30;["' + id + '"]');
  const conflict = await reader.read(await sources(events, csv(catalog, names)), legacy);
  assert.deepEqual(conflict.tags, []);
  assert.equal(conflict.warnings.unnamed, 1);
});

test("custom names are trimmed and composed before applying the length limit", async () => {
  const max = "a".repeat(158) + "🌙";
  const values = [max, max + "a", "  Café ", "Cafe\u0301", "Cafe", "café", "e\u0301".repeat(160)];
  const lines = values.map((name, i) => [i, "2026-01-01", "custom", name, "", ""].join(";"));
  const result = await reader.read(await sources(csv(current, [header, ...lines].join("\n"))), current);
  assert.deepEqual(result.tags.map(tag => tag.name).sort(), [max, "Café", "Cafe", "café", "é".repeat(160)].sort());
  assert.equal(result.warnings.unnamed, 1);
});

test("no guesses for conflicts, invalid dates, short rows, unnamed tags or unsupported lists", async () => {
  const input = [header, "1;2026-02-29;tag_generic_a;;;", "2;2026-01-02;tag_generic_b;;;",
    "2;2026-01-03;tag_generic_b;;;", "3;2026-02-18;custom;null;;private", "4;2026-02-04;tag_generic_c",
    "5;2026-01-03;tag_generic_d;;;", "5;2026-01-03;tag_generic_d;;;"].join("\n");
  const data = await reader.read(await sources(csv(current, input)), current);
  assert.deepEqual(data.tags, [{ name: "tag_generic_d", custom: false, dates: ["2026-01-03"] }]);
  assert.deepEqual(data.warnings, { skipped: 2, unnamed: 1, conflicts: 1, multiple: 0 });
  const text = "day;tags\n2026-02-28;[\"" + id + "\"]\n2026-03-01;['tag_generic_tea']";
  const res = await reader.read(await sources(csv(legacy, text), csv(catalog, names + "\n" + id + "\tAnother")), legacy);
  assert.deepEqual(res.tags, []);
  assert.equal(res.warnings.skipped, 1);
  assert.equal(res.warnings.unnamed, 1);
});

test("a combined ZIP requires exactly one matching sleep folder before reading any tag", async () => {
  const together = (...files) => OuraArchive.tagFiles(files, undefined, { besideSleep: true });
  for (const sleep of ["sleep.csv", "sleepmodel.csv", "SLEEPMODEL_2025-01-01_2026-12-31.CSV"]) {
    const same = await together(zip({ [sleep]: "", [current]: enhanced }));
    assert.deepEqual([...same.keys()], [current]);
    await assert.rejects(together(zip({ [sleep]: "", ["Other/App Data/" + current]: enhanced })), { code: "TAG_FOLDER" });
    await assert.rejects(together(zip({ ["Other/App Data/" + sleep]: "", [current]: enhanced })), { code: "TAG_FOLDER" });
    await assert.rejects(together(zip({ [sleep]: "", ["B/App Data/" + sleep]: "", [current]: enhanced })), { code: "TAG_COPIES" });
  }
  await assert.rejects(together(zip({ [current]: enhanced })), { code: "TAG_FOLDER" });
  await assert.rejects(together(csv(current, enhanced)), { code: "TAG_SELECTION" });
  await assert.rejects(together(zip({ "sleepmodel.csv": "" })), { code: "TAG_MISSING" });
  assert.equal((await sources(zip({ [current]: enhanced }))).size, 1);
});

test("refuse repeated files and columns, other folders, unknown formats, oversized files and cancelled reads", async () => {
  await assert.rejects(sources(csv(legacy, ""), csv("TAG.CSV", "")), { code: "TAG_COPIES" });
  await assert.rejects(sources(zip({ [current]: "", "other/App Data/tag.csv": "" })), { code: "TAG_COPIES" });
  await assert.rejects(sources(zip({ [legacy]: "", "TAG.CSV": "" })), { code: "TAG_COPIES" });
  await assert.rejects(sources(zip({ "unrelated/tag.csv": "" })), { code: "TAG_MISSING" });
  await assert.rejects(sources(csv("sleepmodel.csv", "")), { code: "TAG_SELECTION" });
  await assert.rejects(sources(zip({ "health_connect_export.db": "" })), { code: "HEALTH_CONNECT" });
  for (const h of ["day;text", "day;day;tags", "day;tags;tags", "timestamp,tags"]) {
    await assert.rejects(reader.read(await sources(csv(legacy, h)), legacy), { code: "TAG_HEADER" });
  }
  const oversized = csv(current, new Uint8Array(8 * 1024 * 1024 + 1));
  await assert.rejects(reader.read(await sources(oversized), current), { code: "TAG_SIZE" });
  const abort = new AbortController();
  const files = await OuraArchive.tagFiles([zip({ [current]: enhanced })], abort.signal);
  abort.abort();
  await assert.rejects(reader.read(files, current, abort.signal), { name: "AbortError" });
});

test("mapping uses calendar dates and never modifies a prior selection", () => {
  const days = ["2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"];
  const args = [[days[1], days[4]], new Set([days[1], days[2], days[4]]), new Set([days[2]])];
  assert.throws(() => reader.preview(days, null, ...args), { code: "TAG_ALIGNMENT" });
  const tomorrow = reader.preview(days, 1, ...args);
  assert.deepEqual(tomorrow.rows.map(x => x.state), ["add", "marked", "missing", "add", "outside"]);
  assert.deepEqual(tomorrow.add, [days[1], days[4]]);
  assert.equal(tomorrow.rows[2].night, "2027-01-01");
  assert.deepEqual(reader.preview(days, 0, ...args).rows.map(x => x.state), ["outside", "add", "marked", "missing", "add"]);
  assert.deepEqual([...args[2]], [days[2]]);
  assert.equal(reader.preview(["2024-02-28"], 1, ...args).rows[0].night, "2024-02-29");
});

test("a tag can cover several consecutive dates without replacing holes or counting overlaps twice", () => {
  const tags = ["2026-12-30", "2026-12-31", "2027-01-03"];
  const bounds = ["2027-01-01", "2027-01-05"];
  const nights = new Set(["2026-12-31", "2027-01-01", "2027-01-03", "2027-01-04", "2027-01-05"]);
  const marks = new Set(["2027-01-03"]);
  const plan = length => reader.preview(tags, 1, bounds, nights, marks, length);
  assert.deepEqual(plan(3), {
    rows: [
      { days: tags.slice(0, 1), night: "2026-12-31", state: "outside" },
      { days: tags.slice(0, 2), night: "2027-01-01", state: "add" },
      { days: tags.slice(0, 2), night: "2027-01-02", state: "missing" },
      { days: tags.slice(1, 2), night: "2027-01-03", state: "marked" },
      { days: tags.slice(2), night: "2027-01-04", state: "add" },
      { days: tags.slice(2), night: "2027-01-05", state: "add" },
      { days: tags.slice(2), night: "2027-01-06", state: "outside" },
    ],
    add: ["2027-01-01", "2027-01-04", "2027-01-05"],
  });
  assert.deepEqual(plan(1), plan());
  assert.deepEqual([...marks], ["2027-01-03"]);
  for (const invalid of [0, -1, 1.5, 8, "2", null, Infinity, NaN]) {
    assert.throws(() => plan(invalid), { code: "TAG_ALIGNMENT" });
  }
  const days = ["2024-02-28", "2024-02-29", "2024-03-01", "2024-03-02", "2024-03-03", "2024-03-04", "2024-03-05"];
  const window = reader.preview([days[0]], 0, [days[0], days.at(-1)], new Set(days), new Set(), 7);
  assert.deepEqual(window.add, days);
});
