// Run with node --test scripts/year-archive.test.mjs
// YEAR_ARCHIVE_BROWSERS=chromium,firefox,webkit also checks the other installed Playwright browsers.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";
import { OuraArchive } from "../web/year/archive.mjs";
import { yearFileMessage } from "../web/year/format.mjs";

const MIB = 1024 * 1024;
const CSV = "day;type;total_sleep_duration\n2031-02-03;long_sleep;27000\n2031-02-04;long_sleep;25200\n";
const sleep = { name: "App Data/sleepmodel.csv", data: CSV };
const other = { name: "App Data/heartrate.csv", data: "timestamp;bpm\n2031-02-03T00:00:00Z;58\n".repeat(200) };
const source = await readFile(new URL("../web/year/archive.mjs", import.meta.url), "utf8");
const classic = source.replace(/^export const /m, "const ");

const u16 = (...values) => Buffer.from(values.flatMap((n) => [n & 255, (n >>> 8) & 255]));
const u32 = (...values) => Buffer.concat(values.map((n) => u16(n & 0xffff, n >>> 16)));

// Each entry may override what its headers claim to describe unusual or damaged archives.
function zip(entries, end = {}) {
  const files = [];
  const directory = [];
  let offset = 0;
  for (const entry of entries) {
    const data = Buffer.from(entry.data ?? "");
    const method = entry.method ?? 8;
    const packed = entry.packed ?? (method === 8 ? deflateRawSync(data) : data);
    const name = Buffer.from(entry.name);
    const localName = Buffer.from(entry.localName ?? entry.name);
    const flags = entry.flags ?? 0;
    const sizes = [entry.crc ?? crc32(data), entry.packedSize ?? packed.length, entry.size ?? data.length];
    const streamed = (flags & 8) === 8;
    const localExtra = entry.localExtra ?? Buffer.alloc(0);
    const local = Buffer.concat([
      u32(0x04034b50),
      u16(20, flags, method, 0, 0),
      u32(...(streamed ? [0, 0, 0] : sizes)),
      u16(localName.length, localExtra.length),
      localName,
      localExtra,
      packed,
      streamed ? u32(0x08074b50, ...sizes) : Buffer.alloc(0),
    ]);
    directory.push(
      u32(0x02014b50),
      u16(20, 20, flags, method, 0, 0),
      u32(...sizes),
      u16(name.length, 0, 0, 0, 0),
      u32(0, entry.offset ?? offset),
      name,
    );
    files.push(local);
    offset += local.length;
  }
  const index = Buffer.concat(directory);
  const comment = Buffer.from(end.comment ?? "");
  const count = end.count ?? entries.length;
  return Buffer.concat([
    ...files,
    index,
    u32(0x06054b50),
    u16(end.disk ?? 0, 0, count, count),
    u32(end.directorySize ?? index.length, end.directoryOffset ?? offset),
    u16(comment.length),
    comment,
  ]);
}

const open = (buffer) => OuraArchive.read(new Blob([buffer]));
const text = async (buffer) => (await open(buffer)).text();

test("reusing an open Oura ZIP only offers tools for the exact sleep folder, without reading their contents", async () => {
  const tools = async (names, folder = "Home/App Data/") => {
    // Deliberately unreadable members. Looking through the directory must never open them.
    const entries = names.map(name => ({ name: name.includes("/") ? name : folder + name, method: 99 }));
    const file = new Blob([zip(entries)]);
    return [...await OuraArchive.sleepTools(file)].sort();
  };
  const sleep = "sleepmodel.csv";
  const members = ["tag.csv", "heartrate_0.csv", "dailyactivity.csv", "dailyreadiness.csv"];
  assert.deepEqual(await tools([...members, sleep]), ["crowns", "days", "naps", "pulse", "steps", "tag"]);
  assert.deepEqual(await tools([sleep, "dailyactivity_2026-01-01_2026-01-31.csv"]), ["crowns", "days", "naps", "steps"]);
  assert.deepEqual(await tools(["sleep.csv", "enhancedtag.csv", "dailysleep.csv"]), ["crowns", "days", "naps", "tag"]);
  assert.deepEqual(await tools([sleep, "dailyactivity.csv", "heartrate.csv", "tag.csv"], ""),
    ["crowns", "days", "naps", "pulse", "steps"]);
  assert.deepEqual(await tools([sleep, ...members.map(name => "home/App Data/" + name)]), ["naps"]);
  assert.deepEqual(await tools([sleep, ...members, "home/App Data/DAILYSLEEP.csv",
    "other/App Data/customtagtype.csv", "other/heartrate_1.csv"]), ["naps"]);
  assert.deepEqual(await tools([sleep, "dailyactivity.csv", "Other/App Data/tag.csv", "HEARTRATE.CSV"]),
    ["crowns", "days", "naps", "pulse", "steps"]);
  assert.deepEqual(await tools([sleep, "customtagtype.csv", "heartrate.txt"]), ["naps"]);
  assert.deepEqual(await tools([sleep, "workout.csv"]), ["naps", "workouts"]);
  assert.deepEqual(await tools([sleep, "workout_2025-01-01_2026-12-31.csv"]), ["naps", "workouts"]);
  assert.deepEqual(await tools([sleep, "Other/App Data/workout.csv"]), ["naps"]);
  assert.deepEqual(await tools([sleep, "workout.csv", "Other/App Data/workout.csv"]), ["naps"]);
  assert.deepEqual(await tools(["tag.csv", "dailyactivity.csv"]), []);
  assert.deepEqual(await tools([sleep, "sleep.csv", ...members]), []);
});

test("the date check won't join nights and scores from different exports", async () => {
  const daily = { name: "App Data/dailysleep.csv", data: "day;score\n2026-12-31;42" };
  const inspect = (...entries) => OuraArchive.dayFiles(new Blob([zip(entries)]), true);
  const files = await inspect(sleep, daily, other);
  assert.deepEqual([...files.keys()].sort(), ["dailysleep.csv", "sleepmodel.csv"]);
  assert.equal(await (await files.get("sleepmodel.csv")()).text(), CSV);
  await assert.rejects(inspect(daily, { ...sleep, name: "another/" + sleep.name }), { code: "AMBIGUOUS" });
  await assert.rejects(inspect(daily, sleep, sleep), { code: "AMBIGUOUS" });
  await assert.rejects(open(zip([daily])), { code: "NO_SLEEP_FILE" });
  assert.equal((await inspect(other)).size, 0);
});

test("returns sleepmodel.csv from the layouts people download or make", async () => {
  for (const name of [
    "App Data/sleepmodel.csv",
    "sleepmodel.csv",
    "Données Oura 2031/App Data/sleepmodel.csv",
    "./App Data/SleepModel.CSV",
    "export\\App Data\\sleepmodel.csv",
  ]) {
    for (const method of [0, 8]) {
      for (const flags of [0, 8]) {
        const archive = zip([{ name: "App Data/", method: 0 }, other, { ...sleep, name, method, flags }, other]);
        assert.equal(await text(archive), CSV, `${name}, method ${method}, flags ${flags}`);
      }
    }
  }
  const result = await open(zip([sleep]));
  assert.ok(result instanceof Blob);
  assert.equal(result.type, "text/csv");
  assert.equal(await text(zip([sleep, other], { comment: "c".repeat(65535) })), CSV);
  // zip and other streaming tools reserve ZIP64 sizes in the local header even for small files.
  const localExtra = Buffer.concat([u16(1, 16), Buffer.alloc(16)]);
  assert.equal(await text(zip([{ ...sleep, flags: 8, localExtra }])), CSV);
});

test("ignores macOS copies, hidden paths and similar names", async () => {
  const noise = [
    "__MACOSX/App Data/._sleepmodel.csv",
    "__MACOSX/App Data/sleepmodel.csv",
    "App Data/._sleepmodel.csv",
    ".cache/sleepmodel.csv",
    "App Data/dailysleepmodel.csv",
    "App Data/sleepmodel.csv.bak",
    "App Data/sleepmodel.csv/",
  ].map((name) => ({ name, data: "not sleep data" }));
  assert.equal(await text(zip([...noise, sleep, ...noise])), CSV);
  await assert.rejects(open(zip(noise)), /has no sleepmodel\.csv/);
  await assert.rejects(open(zip([])), /has no sleepmodel\.csv/);
});

test("reads only the ZIP directory and the requested entry", async () => {
  const before = { ...other, name: "App Data/before.csv" };
  const archive = zip([before, sleep, other]);
  const reads = [];
  class Recorder extends Blob {
    slice(start, end) {
      reads.push([start, end]);
      return super.slice(start, end);
    }
  }
  assert.equal(await (await OuraArchive.read(new Recorder([archive]))).text(), CSV);
  const start = zip([before]).indexOf("PK\x01\x02");
  const end = zip([before, sleep]).indexOf("PK\x01\x02");
  const directory = archive.indexOf("PK\x01\x02");
  assert.ok(reads.length > 3);
  for (const [from, to] of reads) {
    const signature = from === 0 && to === 2;
    assert.ok(signature || from >= directory || (from >= start && to <= end), `read ${from}-${to}`);
  }
});

test("refuses more than one possible sleepmodel.csv", async () => {
  for (const name of [sleep.name, "App Data/SLEEPMODEL.CSV", "older/App Data/sleepmodel.csv"]) {
    await assert.rejects(open(zip([sleep, { ...sleep, name }])), /more than one possible sleep CSV/);
  }
});

test("ZIP recovery keeps the chosen set of CSVs in both languages", async (t) => {
  const Native = globalThis.DecompressionStream;
  t.after(() => (globalThis.DecompressionStream = Native));
  delete globalThis.DecompressionStream;
  const set = "sleepmodel.csv + dailyactivity.csv";
  for (const archive of [
    "not a zip",
    zip([sleep]).subarray(0, 60),
    zip([sleep, sleep]),
    zip([{ ...sleep, method: 12 }]),
    zip([{ ...sleep, flags: 1 }]),
    zip([sleep]),
  ]) {
    await assert.rejects(open(archive), (error) => {
      for (const french of [true, false]) {
        const single = yearFileMessage(error.message, french);
        assert.match(single, /App Data\/sleepmodel\.csv/);
        assert.doesNotMatch(single, /dailyactivity/);
        const retry = yearFileMessage(error.message, french, set);
        assert.ok(retry.endsWith(set));
        assert.doesNotMatch(retry, /only sleepmodel|Could not read this file|Fichier illisible/i);
      }
      return true;
    });
  }
});

test("explains what to do without quoting the archive", async () => {
  const name = "Jane Placeholder/App Data/sleepmodel.csv";
  const entry = { ...sleep, name };
  const good = zip([entry, other]);
  const changed = Buffer.from(good);
  changed[good.indexOf(deflateRawSync(Buffer.from(CSV))) + 30] ^= 0xff;
  const stored = zip([{ ...entry, method: 0 }]);
  stored[stored.indexOf("27000")] ^= 1;
  const packed = deflateRawSync(Buffer.from(CSV));
  const cases = {
    "not a ZIP": [CSV, "", "PK", Buffer.alloc(200)],
    "incomplete or damaged": [
      good.subarray(0, -30),
      good.subarray(0, 60),
      Buffer.concat([Buffer.from("PK"), good.subarray(40)]),
      Buffer.concat([good, Buffer.from("trailing")]),
      changed,
      stored,
      zip([{ ...entry, crc: 1 }]),
      zip([{ ...entry, size: 5 }]),
      zip([{ ...entry, size: 5000 }]),
      zip([{ ...entry, method: 0, size: 5 }]),
      zip([{ ...entry, packed: packed.subarray(0, -8) }]),
      zip([{ ...entry, packedSize: 100_000 }]),
      zip([{ ...entry, offset: 100_000 }]),
      zip([other, { ...entry, offset: 0 }]),
      zip([{ ...entry, localName: "Jane Placeholder/App Data/heartrate_.csv" }]),
      zip([entry], { count: 2 }),
      zip([entry, other], { count: 1 }),
      zip([entry], { directoryOffset: 9_000 }),
    ],
    "protected by a password": [zip([{ ...entry, flags: 1 }])],
    "cannot open this type of ZIP": [
      zip([{ ...entry, method: 12 }]),
      zip([{ ...entry, size: 0xffffffff }]),
      zip([entry], { disk: 1 }),
      zip([entry], { count: 0xffff }),
      zip([entry], { directoryOffset: 0xffffffff }),
      zip([entry], { directorySize: 9 * MIB }),
    ],
  };
  for (const [reason, archives] of Object.entries(cases)) {
    for (const [i, archive] of archives.entries()) {
      await assert.rejects(open(archive), (error) => {
        assert.ok(error.message.includes(reason), `${reason} ${i}: ${error.message}`);
        assert.match(error.message, /choose only sleepmodel\.csv from its App Data folder/);
        assert.doesNotMatch(error.message, /Jane|heartrate|27000/);
        assert.equal(error.cause, undefined);
        return true;
      });
    }
  }
  for (const value of [undefined, null, "sleepmodel.csv", {}]) {
    await assert.rejects(OuraArchive.read(value), /not a ZIP/);
  }
});

test("stops at 64 MiB and at the declared size while inflating", async (t) => {
  const limit = Buffer.alloc(64 * MIB);
  assert.equal((await open(zip([{ ...sleep, data: limit }]))).size, limit.length);
  await assert.rejects(open(zip([{ ...sleep, data: "", size: limit.length + 1 }])), /over 64 MiB/);

  let inflated = 0;
  let largest = 0;
  const Native = globalThis.DecompressionStream;
  t.after(() => (globalThis.DecompressionStream = Native));
  globalThis.DecompressionStream = class {
    constructor(format) {
      const { readable, writable } = new Native(format);
      const count = new TransformStream({
        transform(chunk, controller) {
          inflated += chunk.length;
          controller.enqueue(chunk);
        },
      });
      const measure = new TransformStream({
        transform(piece, controller) {
          largest = Math.max(largest, piece.length);
          controller.enqueue(piece);
        },
      });
      measure.readable.pipeTo(writable).catch(() => {});
      return { writable: measure.writable, readable: readable.pipeThrough(count) };
    }
  };
  const bomb = Buffer.alloc(256 * MIB);
  await assert.rejects(open(zip([{ ...sleep, data: bomb, size: 1000 }])), /damaged/);
  assert.ok(inflated > 0 && inflated < 16 * MIB, `inflated ${inflated}`);
  // WebKit inflates each piece completely, at up to 1032 times its size.
  assert.ok(largest > 0 && largest * 1032 < 16 * MIB, `largest piece ${largest}`);
});

test("suggests the manual path to a browser without raw deflate", async (t) => {
  const Native = globalThis.DecompressionStream;
  t.after(() => (globalThis.DecompressionStream = Native));
  delete globalThis.DecompressionStream;
  await assert.rejects(open(zip([sleep])), /Update the browser, or unzip the download/);
  assert.equal(await text(zip([{ ...sleep, method: 0 }])), CSV);
});

test("asks for the file again when it disappears while being read", async () => {
  class Removed extends Blob {
    slice(start, end) {
      const part = super.slice(start, end);
      if (this.gone) part.arrayBuffer = () => Promise.reject(new DOMException("gone", "NotFoundError"));
      part.stream = () => {
        this.gone = true;
        return new ReadableStream({ start: (controller) => controller.error(new TypeError("network error")) });
      };
      return part;
    }
  }
  for (const method of [0, 8]) {
    const file = new Removed([zip([{ ...sleep, method }])]);
    await assert.rejects(OuraArchive.read(file), /could not read this file/);
  }
});

test("opens archives made by ordinary tools", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "year-archive-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "My export/App Data"), { recursive: true });
  // Enough rows to span several stream chunks.
  const csv = CSV + Array.from({ length: 60_000 }, (_, i) => `2031-03-01;rest;${(i * 7919) % 30011}\n`).join("");
  await writeFile(path.join(root, "My export/App Data/sleepmodel.csv"), csv);
  await writeFile(path.join(root, "My export/App Data/heartrate.csv"), other.data);
  const streamed =
    "import sys, zipfile\n" +
    "class Pipe:\n" +
    "    write = sys.stdout.buffer.write\n" +
    "    flush = sys.stdout.buffer.flush\n" +
    "with zipfile.ZipFile(Pipe(), 'w', zipfile.ZIP_DEFLATED) as z:\n" +
    "    for name in ('heartrate.csv', 'sleepmodel.csv'):\n" +
    "        z.write('My export/App Data/' + name, 'App Data/' + name)\n";
  const tools = {
    zip: ["-qr", "out-zip.zip", "My export"],
    "zip stored": ["-qr0", "out-stored.zip", "My export"],
    "zip streamed": ["-qr", "-", "My export"],
    "7z": ["a", "-tzip", "out-7z.zip", "My export"],
    bsdtar: ["-acf", "out-bsdtar.zip", "-C", "My export", "."],
    python3: ["-c", streamed],
  };
  for (const [label, args] of Object.entries(tools)) {
    const command = label.split(" ")[0];
    await t.test(label, async (t) => {
      if (spawnSync(command, ["--help"]).error) return t.skip(`${command} is not installed`);
      const stdio = ["ignore", "pipe", "inherit"];
      const output = execFileSync(command, args, { cwd: root, maxBuffer: 16 * MIB, stdio });
      const file = args.find((arg) => arg.endsWith(".zip"));
      assert.equal(await text(file ? await readFile(path.join(root, file)) : output), csv);
    });
  }
});

test("works as a classic script once export is removed", async () => {
  assert.equal(source.match(/^(?!\/\/|\s|\}|$).*/gm).join("\n"), "export const OuraArchive = (() => {");
  assert.doesNotMatch(source, /<\/script|<!--|\bimport\b|\bfetch\b|Storage\b|indexedDB/i);
  const { read } = new Function(`${classic}\nreturn OuraArchive;`)();
  assert.equal(await (await read(new Blob([zip([sleep])]))).text(), CSV);
});

for (const name of (process.env.YEAR_ARCHIVE_BROWSERS || "chromium").split(",")) {
  test(`opens a ZIP from disk in ${name} without any request`, async (t) => {
    const playwright = await import("playwright").catch((error) => {
      if (process.env.CI) throw error;
    });
    if (!playwright) return t.skip("run npm ci --prefix scripts first");
    const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/opt/google/chrome/chrome";
    const executablePath = name === "chromium" && existsSync(chrome) ? chrome : undefined;
    const browser = await playwright[name].launch({ headless: true, executablePath });
    t.after(() => browser.close());
    const root = await mkdtemp(path.join(tmpdir(), "year-archive-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    await writeFile(
      path.join(root, "page.html"),
      `<!doctype html><meta charset="utf-8"><title>Test</title>
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'">
      <input type="file"><script>${classic}</script>`,
    );
    const page = await browser.newPage();
    const requests = [];
    page.on("request", (request) => requests.push(request.url()));
    const problems = [];
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
    const url = pathToFileURL(path.join(root, "page.html")).href;
    await page.goto(url);

    const file = path.join(root, "export.zip");
    const result = () =>
      page.evaluate(async () => {
        try {
          const csv = await OuraArchive.read(document.querySelector("input").files[0]);
          return { size: csv.size, start: await csv.slice(0, 200).text() };
        } catch (error) {
          return { error: error.message };
        }
      });
    const choose = async (archive) => {
      await writeFile(file, archive);
      await page.locator("input").setInputFiles(file);
      return result();
    };
    const size = Buffer.byteLength(CSV);
    for (const method of [0, 8]) {
      assert.deepEqual(await choose(zip([other, { ...sleep, method }, other])), { size, start: CSV });
    }
    const large = Buffer.alloc(64 * MIB, "2031-02-03;long_sleep;27000\n");
    assert.equal((await choose(zip([{ ...sleep, data: large }]))).size, large.length);
    const bomb = { ...sleep, data: Buffer.alloc(256 * MIB), size: 1000 };
    assert.match((await choose(zip([bomb]))).error, /damaged/);
    assert.match((await choose(zip([{ ...sleep, crc: 1 }]))).error, /damaged/);
    const packed = Buffer.concat([deflateRawSync(Buffer.from(CSV)), Buffer.from("junk")]);
    assert.match((await choose(zip([{ ...sleep, packed }]))).error, /damaged/);
    assert.match((await choose(zip([{ ...sleep, packed: packed.subarray(0, 40) }]))).error, /damaged/);
    assert.match((await choose(CSV)).error, /not a ZIP/);

    assert.deepEqual(problems, []);

    // WebKit also logs this missing file to the console.
    await choose(zip([sleep]));
    await rm(file);
    assert.match((await result()).error, /could not read this file/);
    // Firefox does not report the page itself.
    assert.deepEqual(
      requests.filter((request) => request !== url),
      [],
    );
  });
}

const xml = '<HealthData locale="en_US"><ExportDate value="2025-01-01 11:00:00 -0500"/></HealthData>';
const health = { name: "apple_health_export/export.xml", data: xml };

test("an Oura selection never opens the Health XML implicitly, even for a mixed ZIP", async () => {
  const input = zip([sleep, health]);
  assert.equal(await text(input), CSV);
  const appleOnly = zip([health]);
  let slices = [];
  const blob = new Blob([appleOnly]);
  const slice = blob.slice.bind(blob);
  blob.slice = (start, end) => {
    slices.push([start, end]);
    return slice(start, end);
  };
  await assert.rejects(OuraArchive.read(blob), { code: "ASK_HEALTH" });
  const at = appleOnly.indexOf(deflateRawSync(Buffer.from(xml)));
  assert.ok(at > 0);
  assert.ok(slices.every(([from, to]) => to <= at || from >= at + deflateRawSync(Buffer.from(xml)).length));
});

test("a Health Connect backup directs Android users to their Oura ZIP without opening the database", async () => {
  const backup = { name: "folder/health_connect_export.db", data: "private records" };
  const input = zip([backup]);
  const compressed = deflateRawSync(Buffer.from(backup.data));
  const start = input.indexOf(compressed);
  assert.ok(start > 0);
  const blob = new Blob([input]);
  const slice = blob.slice.bind(blob);
  blob.slice = (a, b) => {
    assert.ok(b <= start || a >= start + compressed.length);
    return slice(a, b);
  };
  for (const read of [OuraArchive.read, OuraArchive.dayFiles, OuraArchive.workoutFile, (file) => OuraArchive.dayFiles(file, true)])
    await assert.rejects(read(blob), { code: "HEALTH_CONNECT", message: /Oura Membership Hub/ });
  assert.equal(await text(zip([backup, sleep])), CSV);
});

test("stream only the Health XML, including localized names and extracted files", async () => {
  const cda = { name: "apple_health_export/export_cda.xml", data: "not a sleep stream" };
  const others = [sleep, other, cda, { name: "private/unknown.xml", data: xml.repeat(100) }];
  for (const input of [
    xml,
    zip([health]),
    zip([...others, health]),
    zip([{ ...health, method: 0 }, ...others]),
    zip([{ ...health, name: "extra/apple_health_export/exportation.xml", flags: 8 }, ...others]),
  ]) {
    const chunks = [];
    let progress = 0;
    await OuraArchive.readHealth(new Blob([input]), (bytes, size, total) => {
      assert.equal(total, Buffer.byteLength(xml));
      assert.ok(size > progress);
      chunks.push(bytes);
      progress = size;
    });
    assert.equal(progress, xml.length);
    assert.equal(Buffer.concat(chunks).toString(), xml);
  }
});

test("Health import rejects ambiguous, incomplete and oversized XML, including a failed final read", async () => {
  for (const entries of [
    [sleep],
    [health, health],
    [{ ...health, flags: 1 }],
    [{ ...health, name: "apple_health_export/export_cda.xml" }],
    [{ ...health, crc: 1 }],
    [{ ...health, size: 3 }],
    [{ ...health, size: 4 * 1024 * MIB - 2 }],
  ]) {
    await assert.rejects(OuraArchive.readHealth(new Blob([zip(entries)]), () => {}));
  }
  const large = { size: 3 * 1024 * MIB + 1, slice: () => new Blob(["<H"]) };
  await assert.rejects(OuraArchive.readHealth(large, assert.fail), { code: "LIMIT" });
  const failed = {
    size: 2,
    slice: () => new Blob(["<H"]),
    stream: () =>
      new ReadableStream({
        start(c) {
          c.enqueue(new Uint8Array(2));
        },
        pull(c) {
          c.error(new Error("do not show a filename"));
        },
      }),
  };
  await assert.rejects(OuraArchive.readHealth(failed, () => {}), { code: "UNREADABLE" });
});

test("an inaccessible XML or ZIP stays distinct from missing and damaged Health entries", async () => {
  const file = new Blob([zip([health])]);
  for (const failAfter of [0, 1, 2]) {
    let reads = 0;
    const inaccessible = {
      size: file.size,
      slice(start, end) {
        if (reads++ >= failAfter) throw new Error("private name");
        return file.slice(start, end);
      },
    };
    await assert.rejects(OuraArchive.readHealth(inaccessible, assert.fail), (error) => {
      assert.equal(error.code, "UNREADABLE");
      assert.doesNotMatch(error.message, /private name/);
      return true;
    });
  }
  await assert.rejects(OuraArchive.readHealth(new Blob([zip([sleep])]), assert.fail), { code: "HEALTH_ZIP" });
});

test("the reader stops streaming as soon as the owner cancels or the XML parser rejects a chunk", async () => {
  const big = zip([{ ...health, data: xml.repeat(24000) }]);
  const controller = new AbortController();
  let count = 0;
  await assert.rejects(
    OuraArchive.readHealth(
      new Blob([big]),
      () => {
        count++;
        controller.abort();
      },
      controller.signal,
    ),
    { name: "AbortError" },
  );
  assert.equal(count, 1);
  await assert.rejects(
    OuraArchive.readHealth(new Blob([big]), () => {
      throw Object.assign(new Error("Invalid XML"), { code: "FORMAT" });
    }),
    { code: "FORMAT" },
  );
});

const daily = {
  sleepScore: { name: "App Data/dailysleep.csv", data: "day;score\n2031-02-03;81\n" },
  readiness: { name: "App Data/dailyreadiness.csv", data: "day;score\n2031-02-03;72\n" },
  steps: { name: "App Data/dailyactivity.csv", data: "day;steps\n2031-02-03;6543\n" },
};
const kinds = Object.keys(daily);
const openDaily = (entries, kind) => OuraArchive.readDaily(new Blob([zip(entries)]), kind);
const move = (entry, folder) => ({ ...entry, name: entry.name.replace("App Data/", folder) });

test("the daily table opens only daily files and does not require a sleep file", async () => {
  const entries = [
    { ...sleep, crc: 1 }, { name: "App Data/profile.csv", data: "private", crc: 1 },
    { ...daily.readiness, method: 8 }, { ...daily.steps, method: 0 },
    move(daily.steps, "__MACOSX/"),
  ];
  for (const selected of [entries, entries.slice(2)]) {
    const files = await OuraArchive.dayFiles(new Blob([zip(selected)]));
    assert.deepEqual([...files.keys()].sort(), ["dailyactivity.csv", "dailyreadiness.csv"]);
    assert.equal(await (await files.get("dailyactivity.csv")()).text(), daily.steps.data);
    assert.equal(await (await files.get("dailyreadiness.csv")()).text(), daily.readiness.data);
  }
});

test("recognizes a single alternate sleep file in App Data and the daily files beside it", async () => {
  const names = [
    "sleep.csv",
    "SLEEP_2031-01-31_2031-02-10.CSV",
    "sleepmodel_2031-02-03_2031-02-03.csv",
  ];
  for (const name of names) {
    const night = { ...sleep, name: "April\\App Data\\" + name };
    const score = { ...daily.sleepScore, name: "April/App Data/dailysleep_2031-01-31_2031-02-10.csv" };
    const folder = move(daily.readiness, "April/App Data/");
    const entries = [score, night, other, folder];
    const blob = new Blob([zip(entries)]);
    assert.equal(await (await OuraArchive.read(blob)).text(), CSV);
    assert.equal(await (await OuraArchive.readDaily(blob, "sleepScore")).text(), score.data);
    assert.equal(await (await OuraArchive.readDaily(blob, "readiness")).text(), folder.data);
    const files = await OuraArchive.dayFiles(blob, true);
    assert.deepEqual([...files.keys()].sort(), ["dailyreadiness.csv", "dailysleep.csv", "sleepmodel.csv"]);
    assert.equal(await (await files.get("sleepmodel.csv")()).text(), CSV);
    assert.equal(await (await files.get("dailysleep.csv")()).text(), score.data);
    assert.equal((await OuraArchive.dayFiles(blob)).size, 2);
  }
});

test("rejects ambiguous sleep and daily variants without disclosing folders or dates", async () => {
  const alias = { ...sleep, name: "Private/App Data/sleep.csv" };
  const original = move(sleep, "Private/App Data/");
  const value = move(daily.steps, "Private/App Data/");
  const dated = { ...daily.steps, name: "Private/App Data/dailyactivity_2031-02-03_2031-02-04.csv" };
  for (const entries of [[alias, original], [original, alias], [alias, sleep]]) {
    await assert.rejects(open(zip(entries)), (error) => {
      assert.doesNotMatch(error.message, /Private|2031/);
      return /more than one/.test(error.message);
    });
    await assert.rejects(OuraArchive.dayFiles(new Blob([zip(entries)]), true), { code: "AMBIGUOUS" });
  }
  await assert.rejects(openDaily([alias, value, dated], "steps"), /appears more than once/);
  await assert.rejects(OuraArchive.dayFiles(new Blob([zip([dated, value])])), { code: "AMBIGUOUS" });
  const other = { ...dated, name: dated.name.replace("Private/", "private/") };
  assert.equal(await openDaily([alias, other], "steps"), null);
  await assert.rejects(OuraArchive.dayFiles(new Blob([zip([alias, other])]), true), { code: "AMBIGUOUS" });
});

test("only App Data accepts alternates, with two complete, ordered calendar dates or no suffix", async () => {
  const noise = [
    "sleep.csv", "Exports/sleep.csv", "App Data/Other/sleep.csv",
    "App Data/.sleep.csv", "App Data/sleep (1).csv", "App Data/sleep_2031-04-31_2031-05-31.csv",
    "App Data/sleepmodel_2031-02-01_2031-01-31.csv", "App Data/sleepmodel_2031-01-31.csv",
    "App Data/sleepmodel_2031-01-01_2031-02-29.csv", "App Data/sleep_2031-02-03_2031-02-04.csv.bak",
    "dailysleep_2031-02-03_2031-02-04.csv", "App Data/dailysleep_2031-2-3_2031-2-4.csv",
    "App Data/dailyactivity_2031-02-03_2031-03-00.csv", "App Data/dailysleep_Jane.csv",
    "__MACOSX/App Data/sleep.csv", "other/.cache/App Data/sleep.csv",
  ].map((name) => ({ name, data: "unrelated", crc: 1 }));
  await assert.rejects(open(zip(noise)), { code: "NO_SLEEP_FILE" });
  assert.equal((await OuraArchive.dayFiles(new Blob([zip(noise)]), true)).size, 0);
  assert.equal(await text(zip([sleep, ...noise])), CSV);
  assert.equal(await openDaily([sleep, ...noise], "sleepScore"), null);
});

test("the daily table never picks between duplicates or combines different ZIP folders", async () => {
  for (const other of [daily.steps, move(daily.sleepScore, "Other/"), move(daily.sleepScore, "app data/")]) {
    await assert.rejects(OuraArchive.dayFiles(new Blob([zip([daily.steps, other])])), { code: "AMBIGUOUS" });
  }
});

test("daily readings cannot cross two export folders that differ only by case", async () => {
  const source = move(sleep, "Home/App Data/");
  const other = move(daily.sleepScore, "home/App Data/");
  const same = move(daily.sleepScore, "Home/App Data/");
  assert.equal(await openDaily([source, other], "sleepScore"), null);
  for (const entries of [[source, same, other], [other, same, source]]) {
    assert.equal(await (await openDaily(entries, "sleepScore")).text(), daily.sleepScore.data);
    await assert.rejects(OuraArchive.dayFiles(new Blob([zip(entries)]), true), { code: "AMBIGUOUS" });
  }
});

test("opens each daily file beside sleepmodel.csv in the layouts people download or make", async () => {
  const layouts = [
    ["App Data/", "App Data/"],
    ["", ""],
    ["Données Oura 2031/App Data/", "Données Oura 2031/App Data/"],
    ["./App Data/", "App Data/"],
    ["./app data/", "app data/"],
    ["export\\App Data\\", "export/App Data/"],
  ];
  for (const [folder, dailyFolder] of layouts) {
    for (const [method, flags] of [
      [0, 0],
      [0, 8],
      [8, 0],
      [8, 8],
    ]) {
      const files = Object.values(daily).map((entry) => ({ ...move(entry, dailyFolder), method, flags }));
      // The daily files may come before or after sleepmodel.csv.
      const entries = [files[0], other, move(sleep, folder), files[1], health, files[2]];
      for (const kind of kinds) {
        const result = await openDaily(entries, kind);
        assert.ok(result instanceof Blob);
        assert.equal(result.type, "text/csv");
        assert.equal(await result.text(), daily[kind].data, `${dailyFolder} ${kind} ${method} ${flags}`);
      }
      assert.equal(await text(zip(entries)), CSV);
    }
  }
  const upper = { ...daily.steps, name: "App Data/DailyActivity.CSV" };
  assert.equal(await (await openDaily([sleep, upper], "steps")).text(), daily.steps.data);
});

test("a missing daily file is null, whatever has a similar name", async () => {
  const noise = [
    "__MACOSX/App Data/dailysleep.csv",
    "App Data/._dailysleep.csv",
    ".cache/dailysleep.csv",
    "App Data/dailysleep.csv.bak",
    "App Data/dailysleep.csv/",
    "App Data/dailysleep.xml",
    "App Data/mydailysleep.csv",
  ].map((name) => ({ name, data: "not a score" }));
  const others = [sleep, daily.readiness, daily.steps, health];
  assert.equal(await openDaily([...noise, ...others], "sleepScore"), null);
  assert.equal(
    await (await openDaily([...noise, daily.sleepScore, ...others], "sleepScore")).text(),
    daily.sleepScore.data,
  );
});

test("a daily file never comes from another folder than sleepmodel.csv", async () => {
  const elsewhere = ["", "APP DATA/", "Jane/App Data/", "App Data/older/", "App Data 2/", "App Data/../Jane/"];
  for (const kind of kinds) {
    for (const folder of elsewhere) {
      const stranger = { ...move(daily[kind], folder), data: "day;score\n2031-02-03;11\n" };
      assert.equal(await openDaily([stranger, sleep], kind), null, folder);
      assert.equal(await openDaily([sleep, stranger], kind), null, folder);
      // The right file still opens, and the other one doesn't count as a duplicate.
      const both = await openDaily([stranger, daily[kind], sleep, stranger], kind);
      assert.equal(await both.text(), daily[kind].data, folder);
    }
  }
  assert.equal(await openDaily([move(sleep, ""), daily.steps], "steps"), null);
});

test("opening a daily file reads only the ZIP directory and that entry", async () => {
  const entries = [other, daily.sleepScore, sleep, daily.readiness, health, daily.steps, other];
  const archive = zip(entries);
  const directory = archive.indexOf("PK\x01\x02");
  let reads = [];
  class Recorder extends Blob {
    slice(start, end) {
      reads.push([start, end]);
      return super.slice(start, end);
    }
  }
  const file = new Recorder([archive]);
  const readsOutside = (start, end) =>
    reads.filter(([from, to]) => !(from === 0 && to === 2) && from < directory && (from < start || to > end));
  for (const kind of kinds) {
    const at = entries.indexOf(daily[kind]);
    const start = zip(entries.slice(0, at)).indexOf("PK\x01\x02");
    const end = zip(entries.slice(0, at + 1)).indexOf("PK\x01\x02");
    reads = [];
    assert.equal(await (await OuraArchive.readDaily(file, kind)).text(), daily[kind].data);
    assert.deepEqual(readsOutside(start, end), []);
    assert.ok(reads.some(([from]) => from >= start && from < end));
  }
  // Without the option, no daily file is touched.
  const at = entries.indexOf(sleep);
  reads = [];
  await OuraArchive.read(file);
  assert.deepEqual(
    readsOutside(
      zip(entries.slice(0, at)).indexOf("PK\x01\x02"),
      zip(entries.slice(0, at + 1)).indexOf("PK\x01\x02"),
    ),
    [],
  );
});

test("explains a daily file it cannot open without quoting the archive", async () => {
  const folder = "Jane Placeholder/App Data/";
  const mine = move(sleep, folder);
  for (const kind of kinds) {
    const entry = move(daily[kind], folder);
    const name = entry.name.slice(folder.length);
    const packed = deflateRawSync(Buffer.from(entry.data));
    const cases = {
      "could not be read from this ZIP.": [
        [mine, { ...entry, crc: 1 }],
        [mine, { ...entry, method: 0, crc: 1 }],
        [mine, { ...entry, size: 5 }],
        [mine, { ...entry, size: 64 * MIB }],
        [mine, { ...entry, data: Buffer.alloc(8 * MIB), size: 1000 }],
        [mine, { ...entry, method: 0, size: 5 }],
        [mine, { ...entry, packed: packed.subarray(0, -4) }],
        [mine, { ...entry, packedSize: 100_000 }],
        [mine, { ...entry, offset: 0 }],
        [mine, { ...entry, localName: `${folder}${"x".repeat(name.length)}` }],
        [mine, { ...entry, flags: 1 }],
        [mine, { ...entry, method: 12 }],
        [entry],
        [mine, mine, entry],
      ],
      "is over 64 MiB, the most this page can open.": [[mine, { ...entry, size: 64 * MIB + 1 }]],
      "appears more than once in this ZIP.": [
        [entry, mine, entry],
        [mine, entry, { ...entry, name: folder + name.toUpperCase() }],
        [mine, entry, { ...entry, name: `./${entry.name.replaceAll("/", "\\")}` }],
      ],
    };
    for (const [reason, archives] of Object.entries(cases)) {
      for (const [i, entries] of archives.entries()) {
        await assert.rejects(openDaily(entries, kind), (error) => {
          assert.equal(error.message, `${name} ${reason}`, `${kind} ${reason} ${i}`);
          assert.equal(error.cause, undefined);
          return true;
        });
      }
    }
    const message = `${name} could not be read from this ZIP.`;
    const incomplete = zip([mine, entry]).subarray(0, -30);
    for (const value of [undefined, null, {}, new Blob([]), new Blob([CSV]), new Blob([incomplete])]) {
      await assert.rejects(OuraArchive.readDaily(value, kind), { message });
    }
  }
  // A damaged daily file doesn't prevent the others or the nights from opening.
  const mixed = [sleep, { ...daily.steps, crc: 1 }, daily.readiness];
  assert.equal(await text(zip(mixed)), CSV);
  assert.equal(await (await openDaily(mixed, "readiness")).text(), daily.readiness.data);
});

test("refuses any other type of daily file before reading the ZIP", async () => {
  const file = { size: 1000, slice: () => assert.fail("the ZIP was read") };
  const names = ["", "sleep", "Steps", "steps ", "dailysleep.csv", "oura", "constructor"];
  for (const kind of [undefined, null, 0, ["steps"], ...names]) {
    await assert.rejects(OuraArchive.readDaily(file, kind), { message: "Unknown type of daily file." });
  }
});

test("asks for the file again when it disappears before a daily file is read", async () => {
  const arrayBuffer = () => Promise.reject(new Error("/home/jane/export.zip"));
  const gone = { size: 1000, slice: () => ({ arrayBuffer }) };
  await assert.rejects(OuraArchive.readDaily(gone, "steps"), (error) => {
    assert.match(error.message, /^The browser could not read this file\./);
    assert.doesNotMatch(error.message, /jane/);
    return true;
  });
});

test("opens a daily file from the classic script too", async () => {
  const { readDaily } = new Function(`${classic}\nreturn OuraArchive;`)();
  const result = await readDaily(new Blob([zip([sleep, daily.steps])]), "steps");
  assert.equal(await result.text(), daily.steps.data);
});

test("workouts open independently without reading routes or another person's activities", async () => {
  const find = entries => OuraArchive.workoutFile(new Blob([zip(entries)]));
  const row = { name: "Me/App Data/WORKOUT_2024-01-01_2026-12-31.CSV", data: "chosen" };
  const plain = { ...row, name: "Me/App Data/workout.csv" };
  for (const one of [plain, row, { ...row, name: "workout.csv", method: 0 }]) {
    assert.equal(await (await find([one, { name: "Me/App Data/workout_route.csv", method: 99 }, sleep])).text(), "chosen");
  }
  for (const name of ["Other/workout.csv", "App Data/workout_2025-02-29_2026-01-01.csv",
    "App Data/workout_2026-03-02_2026-01-01.csv", "App Data/workouts.csv", "__MACOSX/App Data/workout.csv"])
    await assert.rejects(find([{ ...row, name }]), { code: "NO_WORKOUT" });
  for (const name of ["Other/App Data/workout.csv", "workout.csv", row.name])
    await assert.rejects(find([plain, { ...row, name, method: 99 }]), { code: "MANY_WORKOUTS" });
  await assert.rejects(find([{ ...plain, crc: 12345 }]));
});
