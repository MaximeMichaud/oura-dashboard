// Run with node --test scripts/year-apple-xml.test.mjs
// Every name, date and device below is made up.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { AppleSleepXml } from "../web/year/apple-xml.mjs";

const PIECE = 64 * 1024;
const MIB = 1024 * 1024;
const SLEEP = "HKCategoryTypeIdentifierSleepAnalysis";
const VALUE = "HKCategoryValueSleepAnalysis";
const DEVICE = "&lt;&lt;HKDevice: 0x28&gt;, name:Placeholder, model:Watch, hardware:Watch9,9&gt;";

const DTD = `<!DOCTYPE HealthData [
<!-- HealthKit Export Version: 14 -->
<!-- This isn't the end. -->
<!-- Neither is ]> here. -->
<!ELEMENT HealthData (ExportDate,Me,(Record|Correlation|Workout|ActivitySummary)*)>
<!ATTLIST HealthData
  locale CDATA #REQUIRED
>
<!ELEMENT Record ((MetadataEntry|HeartRateVariabilityMetadataList)*)>
<!ATTLIST Record
  type          CDATA #REQUIRED
  value         CDATA "]>"
  sourceName    CDATA #REQUIRED
  startDate     CDATA #REQUIRED
  endDate       CDATA #REQUIRED
>
]>`;
const HEAD = `<?xml version="1.0" encoding="UTF-8"?>\n${DTD}\n<HealthData locale="fr_CA">
 <ExportDate value="2031-03-01 08:00:00 -0500"/>
 <Me HKCharacteristicTypeIdentifierDateOfBirth="1900-01-01" HKCharacteristicTypeIdentifierBloodType="HKBloodTypeNotSet"/>`;
const TAIL = "</HealthData>\n";

const encode = (text) => new TextEncoder().encode(text);
const tag = (attributes, end = "/>") =>
  `<Record ${Object.entries(attributes).map(([name, value]) => `${name}="${value}"`).join(" ")}${end}`;
const night = {
  type: SLEEP,
  sourceName: "Oura",
  sourceVersion: "1",
  device: DEVICE,
  creationDate: "2031-02-04 07:30:00 -0500",
  startDate: "2031-02-03 23:10:00 -0500",
  endDate: "2031-02-03 23:40:30 -0500",
  value: `${VALUE}AsleepCore`,
};
const record = (values = {}, end) => tag({ ...night, ...values }, end);
const wrap = (...items) => [HEAD, ...items, TAIL].join("\n ");

const at = (iso) => Date.parse(iso) / 1000;
const start = at("2031-02-04T04:10:00Z");
const core = { start, end: start + 1830, offsetStart: -300, offsetEnd: -300, stage: "core" };

function read(input, size = Infinity) {
  const bytes = typeof input === "string" ? encode(input) : input;
  const reader = AppleSleepXml.create();
  for (let from = 0; from < bytes.length; from += size) reader.push(bytes.subarray(from, from + size));
  return reader.finish();
}

const plain = ({ sources, skipped }) => ({ sources: Object.fromEntries(sources), skipped });
const only = (...items) => {
  const { sources, skipped } = read(wrap(...items));
  return { samples: [...sources.values()].flat(), skipped };
};

function refuses(input, code, label) {
  assert.throws(() => (typeof input === "function" ? input() : read(input)), (error) => {
    assert.ok(error instanceof Error, label);
    assert.equal(error.code, code, label);
    assert.equal(error.cause, undefined);
    assert.doesNotMatch(error.message, /Private|2031|Placeholder/);
    return true;
  }, label);
}

// One of everything an export contains around the sleep records.
const SAMPLE = wrap(
  tag({ type: "HKQuantityTypeIdentifierHeartRate", sourceName: "Private Watch", device: DEVICE, unit: "count/min",
    startDate: "2031-02-03 23:10:00 -0500", endDate: "2031-02-03 23:10:00 -0500", value: "52" }),
  tag({ type: "HKQuantityTypeIdentifierHeartRateVariabilitySDNN", sourceName: "Private Watch", value: "48" }, ">"),
  '  <HeartRateVariabilityMetadataList>\n   <InstantaneousBeatsPerMinute bpm="51" time="23:10:02,12"/>',
  "  </HeartRateVariabilityMetadataList>\n </Record>",
  record({ sourceName: "Montre d’Élodie 🌙", value: `${VALUE}AsleepREM` }, ">"),
  '  <MetadataEntry key="HKTimeZone" value="America/Toronto"/>\n </Record>',
  record({ value: `${VALUE}InBed` }),
  record(),
  record({ value: `${VALUE}Unknown` }),
  `<Correlation type="HKCorrelationTypeIdentifierFood" sourceName="Private">\n  ${record()}\n </Correlation>`,
  '<Workout workoutActivityType="HKWorkoutActivityTypeWalking" startDate="1" startDate="2">',
  '  <WorkoutRoute sourceName="a > b">\n   <FileReference path="/workout-routes/route.gpx"/>\n  </WorkoutRoute>\n </Workout>',
  '<ActivitySummary dateComponents="2031-02-03" activeEnergyBurned="410"/>',
);
const EXPECTED = {
  sources: { "Montre d’Élodie 🌙": [{ ...core, stage: "rem" }], Oura: [core] },
  skipped: 1,
};

test("keeps the sleep samples of each source in file order and ignores the rest", () => {
  assert.deepEqual(plain(read(SAMPLE)), EXPECTED);
  const result = read(SAMPLE);
  assert.ok(result.sources instanceof Map);
  assert.deepEqual([...result.sources.keys()], ["Montre d’Élodie 🌙", "Oura"]);
  assert.deepEqual(Object.keys(result), ["sources", "skipped"]);
  assert.doesNotMatch(JSON.stringify([...result.sources]), /HKDevice|Toronto|Private|HeartRate/);
});

test("maps every documented phase and ignores time in bed", () => {
  const phases = {
    Asleep: "asleep",
    AsleepUnspecified: "asleep",
    AsleepCore: "core",
    AsleepDeep: "deep",
    AsleepREM: "rem",
    Awake: "awake",
  };
  for (const [name, stage] of Object.entries(phases)) {
    assert.deepEqual(only(record({ value: VALUE + name })), { samples: [{ ...core, stage }], skipped: 0 }, name);
  }
  assert.deepEqual(only(record({ value: `${VALUE}InBed`, startDate: "unknown" })), { samples: [], skipped: 0 });
});

test("an export without sleep gives an empty map", () => {
  for (const text of [
    wrap(),
    "<HealthData/>",
    "﻿<HealthData></HealthData >",
    wrap(tag({ type: "HKQuantityTypeIdentifierStepCount", sourceName: SLEEP, value: "10" })),
    wrap(`<Record device=' type="${SLEEP}"' type="other"/>`),
  ]) {
    assert.deepEqual(read(text), { sources: new Map(), skipped: 0 });
  }
});

test("gives the same result wherever the chunks are cut", () => {
  const bytes = encode(SAMPLE);
  for (const size of [1, 2, 3, 5, 7, 64, 1000]) assert.deepEqual(plain(read(bytes, size)), EXPECTED, `${size}`);

  // The reader works on pieces of its own, so move the sample to put each of its bytes at the end of one.
  const from = SAMPLE.indexOf("<!DOCTYPE");
  const before = bytes.subarray(0, from);
  const moved = new Uint8Array(PIECE + bytes.length).fill(32);
  for (let cut = from; cut <= bytes.length; cut++) {
    const gap = PIECE - cut;
    moved.set(before);
    moved.fill(32, from, from + gap);
    moved.set(bytes.subarray(from), from + gap);
    assert.deepEqual(plain(read(moved.subarray(0, bytes.length + gap))), EXPECTED, `cut at ${cut}`);
  }
});

test("does not keep or change the chunks it receives", () => {
  const bytes = encode(SAMPLE);
  const reader = AppleSleepXml.create();
  const chunk = new Uint8Array(100);
  for (let from = 0; from < bytes.length; from += 100) {
    const part = bytes.subarray(from, from + 100);
    chunk.set(part);
    reader.push(chunk.subarray(0, part.length));
    assert.deepEqual(chunk.subarray(0, part.length), part);
    chunk.fill(0);
  }
  reader.push(new Uint8Array());
  assert.deepEqual(plain(reader.finish()), EXPECTED);
});

test("reads attributes in any order, with either quote and any spacing", () => {
  const reversed = tag(Object.fromEntries(Object.entries(night).reverse()));
  const single = record().replaceAll('"', "'");
  const spaced = record({}, "\n />").replaceAll('="', '\n = \t"').replaceAll('" ', '"\r\n  ');
  const nested = record({}, ">") + "<!-- <Record> --><MetadataEntry/><![CDATA[ </Record> ]]><?x <y> ?></Record>";
  for (const text of [reversed, single, spaced, nested]) {
    assert.deepEqual(only(text), { samples: [core], skipped: 0 }, text);
  }
});

test("decodes names and keeps those that only look alike apart", () => {
  const names = {
    "Tom &amp; Léa&apos;s &quot;Ring&quot; &lt;2&gt;": "Tom & Léa's \"Ring\" <2>",
    "L&#233;a &#x1F319;&#x1f319;": "Léa 🌙🌙",
    "&amp;amp;": "&amp;",
    "Apple Watch": "Apple Watch",
    "Apple Watch": "Apple Watch",
    " Apple Watch": " Apple Watch",
    "apple watch": "apple watch",
    "Two\r\nlines\tx&#10;y": "Two lines x\ny",
    __proto__x: "__proto__x",
    constructor: "constructor",
    "a > b": "a > b",
  };
  const { sources, skipped } = read(wrap(...Object.keys(names).map((sourceName) => record({ sourceName }))));
  assert.equal(skipped, 0);
  assert.deepEqual([...sources.keys()], Object.values(names));
  assert.deepEqual([...read(wrap(record({ sourceName: "__proto__" }))).sources], [["__proto__", [core]]]);
});

test("keeps instants in UTC and the offset of each end", () => {
  const cases = [
    // The clocks change during these two nights.
    ["2031-11-01 23:50:00 -0400", "2031-11-02 01:10:00 -0500", "2031-11-02T03:50:00Z", -240, "2031-11-02T06:10:00Z", -300],
    ["2031-03-30 01:59:59 +0100", "2031-03-30 03:00:01 +0200", "2031-03-30T00:59:59Z", 60, "2031-03-30T01:00:01Z", 120],
    ["2032-02-29 00:00:00 +0545", "2032-02-29 00:00:00 +0545", "2032-02-28T18:15:00Z", 345, "2032-02-28T18:15:00Z", 345],
    ["2031-12-31 23:59:59 -0330", "2032-01-01 00:00:00 -0330", "2032-01-01T03:29:59Z", -210, "2032-01-01T03:30:00Z", -210],
    ["2031-01-01 00:00:00 +1400", "2031-01-01 00:00:00 -0000", "2030-12-31T10:00:00Z", 840, "2031-01-01T00:00:00Z", 0],
  ];
  for (const [startDate, endDate, first, offsetStart, last, offsetEnd] of cases) {
    assert.deepEqual(only(record({ startDate, endDate })), {
      samples: [{ start: at(first), end: at(last), offsetStart, offsetEnd, stage: "core" }],
      skipped: 0,
    });
  }
});

test("counts the sleep records it cannot use", () => {
  const changed = {
    value: ["", "4", `${VALUE}AsleepLight`, `${VALUE}asleepcore`, "&unknown;"],
    sourceName: ["", "  ", "Tom & Co", "&nbsp;", "&#0;", "&#xD800;", "&#x110000;", "&#99999999999;", "&;", "a\u0001"],
    // All but the last are well before the end of the record, so only their form is wrong.
    startDate: [
      "",
      "2030-02-03",
      "2030-02-03 23:10:00",
      "2030-02-03T23:10:00-05:00",
      "2030-02-03 11:10:00 PM -0500",
      "2030-02-30 23:10:00 -0500",
      "2030-02-00 23:10:00 -0500",
      "2030-13-03 23:10:00 -0500",
      "2030-00-03 23:10:00 -0500",
      "2030-02-03 24:00:00 -0500",
      "2030-02-03 23:60:00 -0500",
      "2030-02-03 23:10:60 -0500",
      "2030-02-03 23:10:00 -0560",
      "2030-02-03 23:10:00 -1401",
      "1999-12-31 23:10:00 -0500",
      "0001-01-01 00:00:00 +0000",
      " 2030-02-03 23:10:00 -0500",
      "2031-02-03 23:40:31 -0500",
    ],
    endDate: ["2031-02-03 23:09:59 -0500", "2031-02-03 23:10:00 +0000"],
  };
  for (const [name, values] of Object.entries(changed)) {
    for (const value of values) {
      assert.deepEqual(only(record({ [name]: value }), record()), { samples: [core], skipped: 1 }, `${name} ${value}`);
    }
  }
  for (const name of ["type", "value", "sourceName", "startDate", "endDate"]) {
    const { [name]: _, ...missing } = { ...night, device: SLEEP };
    assert.deepEqual(only(tag(missing)), { samples: [], skipped: 1 }, `no ${name}`);
  }
});

test("opens the damaged DTD of iOS 16 and does not guess between repeated attributes", () => {
  // The last lines of the Record list are further down, in the middle of another one.
  const lines = "  endDate       CDATA #REQUIRED\n>\n";
  const moved = SAMPLE.replace(`${lines}]>`, `<!ELEMENT Audiogram EMPTY>\n${lines}<!ATTLIST Audiogram\n>\n]>`);
  assert.notEqual(moved, SAMPLE);
  assert.deepEqual(plain(read(moved)), EXPECTED);
  for (const [first, second] of [["endDate=", "startDate="], ["sourceVersion=", "type="]]) {
    assert.deepEqual(only(record().replace(first, second), record()), { samples: [core], skipped: 1 });
  }
});

test("never defines or loads an entity", () => {
  const file = (dtd, sourceName) => `<!DOCTYPE HealthData ${dtd}><HealthData>${record({ sourceName })}</HealthData>`;
  const nothing = { sources: {}, skipped: 1 };
  assert.deepEqual(plain(read(file('[<!ENTITY e SYSTEM "file:///etc/hostname">]', "&e;"))), nothing);
  assert.deepEqual(plain(read(file('[<!ENTITY a "x"><!ENTITY b "&a;&a;">]', "&b;"))), nothing);
  assert.deepEqual(plain(read(file('SYSTEM "https://example.invalid/health.dtd"', "Oura"))), {
    sources: { Oura: [core] },
    skipped: 0,
  });
});

test("refuses a file cut at any byte", () => {
  const bytes = encode(SAMPLE);
  const complete = bytes.length - 1;
  for (let length = 0; length < complete; length++) {
    refuses(() => read(bytes.subarray(0, length)), "FORMAT", `${length} bytes`);
  }
  assert.deepEqual(plain(read(bytes.subarray(0, complete))), EXPECTED);
});

test("refuses other files and damaged markup without quoting them", () => {
  const cases = {
    empty: "",
    blank: " \n",
    csv: "Private;day\n2031-02-03;1\n",
    json: '{"Private":1}',
    html: "<!doctype html><p>Private</p>",
    "large html": `<!doctype html>${"<p>Private</p>".repeat(100_000)}`,
    "clinical document": '<?xml version="1.0"?><ClinicalDocument xmlns="urn:hl7-org:v3"></ClinicalDocument>',
    "nested root": `<Private>${wrap()}</Private>`,
    "two roots": "<HealthData/><HealthData/>",
    "record as root": record(),
    "text after the end": `${wrap()}Private`,
    "half a character after the end": Buffer.concat([encode(wrap()), Buffer.from("é").subarray(0, 1)]),
    "unfinished comment after the end": `${wrap()}<!-- Private`,
    "text between records": wrap(record(), "Private", record()),
    "lost start of a tag": wrap(record().slice(1)),
    "lost end of a tag": wrap(record().slice(0, -2), record()),
    "lost quote": wrap(record({ device: 'Private" ' }), record()),
    "two lost quotes around a record": wrap('<Me id="1/>', record(), record().replace('"', "")),
    "missing quote": wrap(record().replace('Oura"', "Oura"), record()),
    "unquoted attribute": wrap(record().replace('"Oura"', "Oura")),
    "attribute without value": wrap(record({}, " Private/>")),
    "attributes without a space": wrap(record().replace('" value', '"value')),
    "wrong closing tag": wrap(record({}, ">"), "</Private>"),
    "closing tag alone": wrap("</Record>"),
    "closing tag with attributes": wrap(record({}, ">"), '</Record Private="1">'),
    "tag without a name": wrap("< Private>", "</ Private>"),
    "damaged tag name": wrap(record().replace("Record", "Recor?"), record().replace("Record ", "Record!")),
    "CDATA between records": wrap("<![CDATA[Private]]>"),
    "unknown declaration": wrap("<!ELEMENT Private EMPTY>"),
    "DTD after the root": `<HealthData>${DTD}</HealthData>`,
    zeros: wrap(record({ device: `Private${"\0".repeat(600)}` })),
  };
  for (const [label, text] of Object.entries(cases)) refuses(text, "FORMAT", label);
});

test("refuses text that is not UTF-8", () => {
  const latin = Buffer.from(wrap(record({ sourceName: "Private é" })), "latin1");
  const wide = Buffer.from(`﻿${wrap(record())}`, "utf16le");
  const surrogate = Buffer.concat([encode(HEAD), Buffer.from([0xed, 0xa0, 0x80]), encode(TAIL)]);
  for (const bytes of [latin, wide, surrogate]) {
    refuses(bytes, "ENCODING");
    refuses(() => read(bytes, 1), "ENCODING");
  }
  refuses(wrap(record()).replace("UTF-8", "ISO-8859-1"), "ENCODING");
  assert.deepEqual(plain(read(SAMPLE.replace('"UTF-8"', "'utf-8' standalone='yes'"))), EXPECTED);
});

test("stops at its limits", () => {
  const long = "Private".repeat(200_000);
  refuses(wrap(record({ device: long })), "LIMIT", "long tag");
  refuses(wrap(`<!-- ${long} -->`), "LIMIT", "long comment");
  refuses(`<!DOCTYPE HealthData [ ${long} ]><HealthData/>`, "LIMIT", "long DTD");
  refuses(wrap("<Private>".repeat(100) + "</Private>".repeat(100)), "LIMIT", "deep nesting");
  refuses(wrap(record({ sourceName: "Private".repeat(200) })), "LIMIT", "long name");
  const names = Array.from({ length: 1001 }, (_, i) => record({ sourceName: `Private ${i}` }));
  assert.equal(read(wrap(...names.slice(1))).sources.size, 1000);
  refuses(wrap(...names), "LIMIT", "many sources");
  assert.deepEqual(only(record({ device: "x".repeat(MIB / 2) })), { samples: [core], skipped: 0 });

  const reader = AppleSleepXml.create();
  reader.push(encode(HEAD));
  const { device, creationDate, sourceVersion, ...short } = night;
  const thousand = encode(tag(short).repeat(1000));
  for (let i = 0; i < 2000; i++) reader.push(thousand);
  refuses(() => {
    reader.push(encode(record()));
    reader.finish();
  }, "LIMIT", "many samples");
});

test("the first error is final and a finished reader is closed", () => {
  const failed = AppleSleepXml.create();
  refuses(() => failed.push(Buffer.alloc(PIECE, "Private")), "FORMAT");
  refuses(() => failed.push(encode(SAMPLE)), "FORMAT");
  refuses(() => failed.finish(), "FORMAT");

  const done = AppleSleepXml.create();
  done.push(encode(SAMPLE));
  const result = done.finish();
  assert.throws(() => done.push(encode(SAMPLE)), /already finished/);
  assert.throws(() => done.finish(), /already finished/);
  assert.deepEqual(plain(result), EXPECTED);

  // Two readers do not share anything.
  const [first, second] = [AppleSleepXml.create(), AppleSleepXml.create()];
  const bytes = encode(SAMPLE);
  for (let i = 0; i < bytes.length; i += 999) {
    first.push(bytes.subarray(i, i + 999));
    if (i === 0) second.push(encode(wrap()));
  }
  assert.equal(second.finish().sources.size, 0);
  assert.deepEqual(plain(first.finish()), EXPECTED);
});

test("reads 128 MiB of other records without keeping them", () => {
  setFlagsFromString("--expose-gc");
  const collect = runInNewContext("gc");
  const held = () => {
    collect();
    const { heapUsed, external } = process.memoryUsage();
    return heapUsed + external;
  };
  const heart = tag({ type: "HKQuantityTypeIdentifierHeartRate", sourceName: "Private Watch", device: DEVICE,
    startDate: "2031-02-03 23:10:00 -0500", endDate: "2031-02-03 23:10:00 -0500", value: "52" }, ">") +
    '\n  <MetadataEntry key="HKMetadataKeyHeartRateMotionContext" value="1"/>\n </Record>\n ';
  const block = encode(heart.repeat(Math.ceil(MIB / heart.length)));
  const reader = AppleSleepXml.create();
  reader.push(encode(HEAD));
  const before = held();
  for (let i = 0; i < 128; i++) {
    reader.push(block);
    reader.push(encode(record({ sourceName: `Private ring number ${i}` })));
  }
  const kept = held() - before;
  reader.push(encode(TAIL));
  assert.equal(reader.finish().sources.size, 128);
  assert.ok(kept < 4 * MIB, `${kept} bytes kept`);
});

test("works as a classic script once export is removed", async () => {
  const source = await readFile(new URL("../web/year/apple-xml.mjs", import.meta.url), "utf8");
  assert.equal(source.match(/^(?!\/\/|\s|\}|$).*/gm).join("\n"), "export const AppleSleepXml = (() => {");
  assert.doesNotMatch(source, /<\/?script|<!--|\bimport\b|\bfetch\b|XMLHttp|WebSocket|sendBeacon|Storage\b|indexedDB|console/i);
  const script = `"use strict";\n${source.replace(/^export const /m, "const ")}\nreturn AppleSleepXml;`;
  const reader = new Function(script)().create();
  assert.deepEqual(Object.keys(reader), ["push", "finish"]);
  reader.push(encode(SAMPLE));
  assert.deepEqual(plain(reader.finish()), EXPECTED);
});
