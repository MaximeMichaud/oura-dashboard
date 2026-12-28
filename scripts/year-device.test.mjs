import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { OuraRecords } from "../web/year/records.mjs";
import { SourceDifferences } from "../web/year/source-differences.mjs";

const parse = (text) => OuraRecords.device(new Blob([text]));
const header = "day,sleep_minutes\n";
const first = "2026-12-31,405\n";

test("both guide examples use B minus A in the browser, including the empty day across New Year", async () => {
  for (const file of ["sleep-year.md", "sleep-year.fr.md"]) {
    const text = await readFile(new URL("../docs/" + file, import.meta.url), "utf8");
    const examples = [...text.matchAll(/\x60{3}csv\n(day[,;]sleep_minutes\n[^\x60]+)\x60{3}/g)];
    assert.equal(examples.length, 1);
    const b = await parse(examples[0][1]);
    const a = ["2026-12-31", "2027-01-01", "2027-01-02"].map((day) => ({ day, sleep: 25200 }));
    assert.deepEqual(
      SourceDifferences.compare(a, b, 2026).rows.map((r) => r.diff),
      [-900],
    );
    assert.deepEqual(
      SourceDifferences.compare(a, b, 2027).rows.map((r) => r.diff),
      [null, 630],
    );
  }
});
const model = (...dates) => ({ days: new Map(dates.map((d) => [d, { sleep: 24000 }])) });

test("the second device uses the same empty calendar as the Streamlit template, including gaps", () => {
  const a = model("2027-01-02", "2026-12-30", "2027-01-01");
  assert.equal(
    OuraRecords.deviceTemplate(a, 2027),
    header + "2026-12-30,\n2026-12-31,\n2027-01-01,\n2027-01-02,\n",
  );
  assert.equal(
    OuraRecords.deviceTemplate(model("2028-02-28", "2028-03-01"), 2028),
    header + "2028-02-28,\n2028-02-29,\n2028-03-01,\n",
  );
  assert.equal(OuraRecords.deviceTemplate(model("2026-01-02"), 2026), header + "2026-01-02,\n");
});

test("a very long history still produces a readable template for the selected year", async () => {
  const a = model("2000-01-01", "2028-01-01", "2028-12-31", "2100-12-31");
  const csv = OuraRecords.deviceTemplate(a, 2028);
  assert.equal(csv.split("\n").length, 368);
  assert.match(csv, /2028-02-29,/);
  assert.deepEqual(await parse(csv.replace("02-29,", "02-29,430")), [{ day: "2028-02-29", sleep: 25800 }]);
});

test("only a deliberate second source accepts the filled device template, including French decimals", async () => {
  for (const csv of [
    header + first + '2027-01-01,"430,55"\n2027-01-02,',
    '\ufeff"Day";sleep_minutes\r\n2027-01-02;\r\n2026-12-31;405\r\n2027-01-01;430,55',
    '\nDAY, Sleep_Minutes\r"2026-12-31",405.00\r\r,\r2027-01-01, 430.55 ',
    'sleep_minutes;day\n405;2026-12-31\n"430,55";"2027-01-01"\n',
  ]) {
    assert.deepEqual(await parse(csv), [
      { day: "2026-12-31", sleep: 24300 },
      { day: "2027-01-01", sleep: 25833 },
    ]);
    await assert.rejects(OuraRecords.read(new Blob([csv])), /comparison template/);
  }
});

test("minutes are rounded only to a whole second, and a blank does not create a point", async () => {
  const days = ["2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04", "2027-01-05", "2027-01-06"];
  const report = await parse(
    header + days.map((day, i) => day + "," + [1, 1440, 420.01, 419.99, 405.5, ""][i]).join("\n"),
  );
  const result = SourceDifferences.compare(
    days.map((day) => ({ day, sleep: 25200 })),
    report,
    2027,
  );
  assert.deepEqual(
    result.rows.map((r) => r.diff),
    [-25140, 61200, 1, -1, -870, null],
  );
  assert.deepEqual([result.median, result.absolute, result.onlyA], [-1, 870, 1]);
});

test("unusable input never produces a partial comparison or quotes a cell in an error", async () => {
  for (const [csv, code, line] of [
    ["", "HEADER", 0],
    [header, "EMPTY", 0],
    ["day;minutes\n2026-12-31;405", "HEADER", 0],
    ["day,sleep_minutes,viewer_source\n2026-12-31,400,demo", "HEADER", 0],
    ["day,day,sleep_minutes", "HEADER", 0],
    [header + "2027-01-01,\n", "EMPTY", 0],
    [header + "2027-01-01,7.5\n2027-01-02,24", "HOURS", 0],
    [header + first + '2027-01-01,"private path', "COLUMNS", 3],
    [header + first + "2027-01-01,405,5", "COLUMNS", 3],
    [header + first + "2027-01-01,405,private path", "COLUMNS", 3],
    [header + first + "2027-01-01", "COLUMNS", 3],
    [header + first + "2027-02-29,405", "DATE", 3],
    [header + first + "1999-12-31,405", "DATE", 3],
    [header + first + "2101-01-01,405", "DATE", 3],
    [header + first + "01/04/2027,405", "DATE", 3],
    [header + first + "\r\n2026-12-31,", "DUPLICATE", 4],
    [header + "2026-12-31,\n" + first, "DUPLICATE", 3],
    [header + first + first, "DUPLICATE", 3],
    ["day;sleep_minutes\n2026-12-31;405\n2027-01-01;1,200", "MINUTES", 3],
    ...[
      "0",
      "-1",
      "0.9",
      "1440.01",
      "1.200",
      '"1,200"',
      "1_200",
      "4e2",
      "+90",
      "7:30",
      "NaN",
      "private path",
    ].map((n) => [header + first + "2027-01-01," + n, "MINUTES", 3]),
    [new Uint8Array([0xff, 0xff]), "ENCODING", 0],
  ]) {
    await assert.rejects(parse(csv), (e) => {
      assert.deepEqual([e.code, e.line], [code, line]);
      assert.doesNotMatch(e.message, /private path/);
      return true;
    });
  }
});

test("one MiB and 20,000 data rows are allowed, larger files stop early", async () => {
  const limit = 1024 ** 2;
  const a = model("2000-01-01", new Date(Date.UTC(2000, 0, 20000)).toISOString().slice(0, 10));
  const calendar = OuraRecords.deviceTemplate(a, 2000).replace("2000-01-01,", "2000-01-01,300");
  assert.equal(calendar.split("\n").length, 20002);
  assert.equal((await parse(calendar.padEnd(limit, "\n"))).length, 1);
  await assert.rejects(parse(calendar + "2100-01-01,420"), { code: "ROWS" });
  await assert.rejects(OuraRecords.device({ size: limit + 1, arrayBuffer: assert.fail }), { code: "SIZE" });
  await assert.rejects(
    OuraRecords.device({
      size: 50,
      arrayBuffer() {
        throw new Error("private");
      },
    }),
    {
      code: "ACCESS",
    },
  );
});

test("all years keeps watch-only dates and computes one median across New Year", () => {
  const days = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31",
    "2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04"];
  const a = days.map((day) => ({ day, sleep: 25200 }));
  const b = [9, -6, 2, 1, -4, -3, 4, -8].map((delta, i) => ({
    day: days[i], sleep: 25200 + delta * 60,
  }));
  a.unshift({ day: "2025-02-14", sleep: 26700 });
  b.unshift({ day: "2028-02-29", sleep: 27000 });
  for (const year of [2026, 2027]) assert.equal(SourceDifferences.compare(a, b, year).median, null);
  const all = SourceDifferences.compare(a, b, "all");
  assert.deepEqual([all.paired, all.onlyA, all.onlyB, all.median, all.absolute], [8, 1, 1, -60, 240]);
  assert.deepEqual(all.rows.map((r) => r.day), ["2025-02-14", ...days, "2028-02-29"]);
  assert.match(SourceDifferences.csv(all), /\n2025-02-14,26700,,\n/);
  assert.match(SourceDifferences.csv(all), /\n2028-02-29,,27000,\n$/);
  assert.throws(() => SourceDifferences.compare(a, b, "all", 0));
  assert.throws(() => SourceDifferences.compare([...a, a[0]], b, "all"));
});

test("warn when a spreadsheet opened both template headings in one cell", async () => {
  for (const row of ["day,sleep_minutes;", '"day,sleep_minutes",', "day,sleep_minutes", "day;sleep_minutes"]) {
    const good = row === "day,sleep_minutes" || row === "day;sleep_minutes";
    if (good) assert.equal((await parse(row + "\n2027-01-01" + row[3] + "405"))[0].sleep, 24300);
    else await assert.rejects(parse(row + "\n2027-01-01,;405"), { code: "ONE_COLUMN" });
  }
});
