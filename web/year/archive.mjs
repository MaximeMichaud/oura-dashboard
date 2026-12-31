// Read the ZIP directory and only the entries requested by the selected tool.
// Reading nights alone never inflates daily, heart rate or Apple Health files.
// The page also inlines this file as a classic script, so keep a single top-level declaration.
export const OuraArchive = (() => {
  const TARGET = "sleepmodel.csv";
  const DAILY = new Map([
    ["sleepScore", "dailysleep.csv"],
    ["readiness", "dailyreadiness.csv"],
    ["steps", "dailyactivity.csv"],
  ]);
  const MIB = 1024 * 1024;
  const MAX_CSV = 64 * MIB;
  const MAX_XML = 3 * 1024 * MIB;
  const MAX_DIRECTORY = 8 * MIB;
  const END_SIZE = 22;
  const MAX_COMMENT = 0xffff;
  // Deflate expands up to 1032 times and WebKit inflates a whole piece before it can be stopped.
  // Small pieces keep that overshoot to about 4 MiB.
  const PIECE = 4096;

  // Error messages are shown to the person. They never quote a name found in the archive.
  const BY_HAND = "unzip the download on your computer and choose only sleepmodel.csv from its App Data folder.";
  const NOT_ZIP = `This file is not a ZIP. Choose the ZIP downloaded from Oura Membership Hub, or ${BY_HAND}`;
  const DAMAGED = `This ZIP is incomplete or damaged. Download it again from Oura Membership Hub, or ${BY_HAND}`;
  const UNSUPPORTED = `This page cannot open this type of ZIP. Instead, ${BY_HAND}`;
  const ENCRYPTED = `This ZIP is protected by a password. Instead, ${BY_HAND}`;
  const OLD_BROWSER = `This browser cannot open compressed ZIP files. Update the browser, or ${BY_HAND}`;
  const MISSING = "This ZIP has no sleepmodel.csv or supported sleep CSV in App Data. You can check for daily scores and steps separately.";
  const DUPLICATE =
    "This ZIP has more than one possible sleep CSV. Unzip it and choose one sleepmodel.csv or sleep.csv file.";
  const TOO_LARGE = "The sleep CSV is over 64 MiB, the most this page can open.";
  const UNREADABLE = "The browser could not read this file. Check that it is still there and choose it again.";

  const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let bit = 0; bit < 8; bit++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
    return n;
  });

  // Accept a previous checksum so the streaming reader and the spreadsheet
  // writer use the same ZIP checksum without buffering a whole input file.
  function crc32(bytes, previous = 0) {
    let value = previous ^ -1;
    for (let i = 0; i < bytes.length; i++) value = CRC_TABLE[(value ^ bytes[i]) & 0xff] ^ (value >>> 8);
    return (value ^ -1) >>> 0;
  }

  function check(condition, message) {
    if (!condition) throw new Error(message);
  }

  async function bytes(file, start, end) {
    let buffer;
    try {
      buffer = await file.slice(start, end).arrayBuffer();
    } catch {
      throw fileError("UNREADABLE", UNREADABLE);
    }
    if (buffer.byteLength !== end - start) throw fileError("UNREADABLE", UNREADABLE);
    return new DataView(buffer);
  }

  // The end record is the last 22 bytes unless a comment follows it, so widen the search gradually.
  async function findDirectory(file) {
    const furthest = Math.min(file.size, END_SIZE + MAX_COMMENT);
    for (let length = END_SIZE; ; length = Math.min(furthest, length * 2)) {
      const start = file.size - length;
      const tail = await bytes(file, start, file.size);
      for (let at = length - END_SIZE; at >= 0; at--) {
        if (tail.getUint32(at, true) !== 0x06054b50) continue;
        if (at + END_SIZE + tail.getUint16(at + 20, true) !== length) continue;
        const count = tail.getUint16(at + 10, true);
        const size = tail.getUint32(at + 12, true);
        const offset = tail.getUint32(at + 16, true);
        const zip64 = count === 0xffff || size === 0xffffffff || offset === 0xffffffff;
        const split = tail.getUint32(at + 4, true) !== 0 || tail.getUint16(at + 8, true) !== count;
        check(!zip64 && !split && size <= MAX_DIRECTORY, UNSUPPORTED);
        check(offset + size <= start + at, DAMAGED);
        return { count, offset, size };
      }
      check(length < furthest, DAMAGED);
    }
  }

  // Some tools write "./" prefixes or Windows separators. macOS adds __MACOSX/._ copies.
  function visiblePath(name) {
    const path = name
      .toLowerCase()
      .split(/[\\/]/)
      .filter((part) => part !== ".");
    return path.some((part) => part === "__macosx" || part.startsWith(".")) ? [] : path;
  }

  // Use the metric name internally, never an archive path or the dates from
  // a filename. The CSV header determines the format and its rows give the dates.
  function csvName(name) {
    const lower = name.toLowerCase();
    const match = /^(sleepmodel|sleep|dailysleep|dailyreadiness|dailyactivity|dailystress|dailyspo2|workout)_(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})\.csv$/.exec(lower);
    if (match) {
      const [, kind, first, last] = match;
      if (first > last || ![first, last].every(validDate)) return lower;
      return kind === "sleep" ? TARGET : kind + ".csv";
    }
    return lower === "sleep.csv" ? TARGET : lower;
  }

  function validDate(date) {
    const time = Date.parse(date);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date;
  }

  // Keep accepting exact Oura names at the ZIP root. A generic sleep.csv
  // elsewhere could belong to an unrelated app.
  function entryName(path) {
    const file = path.at(-1);
    return path.at(-2) === "app data" ? csvName(file) : file;
  }

  const ANDROID_BACKUP = "health_connect_export.db";
  function entryType(path) {
    const file = entryName(path);
    if (file === TARGET) return "oura";
    if (file === ANDROID_BACKUP) return "android";
    // The filename can be localized. A medical summary (export_cda.xml) isn't the record stream.
    if (
      file === "export.xml" ||
      (path.at(-2) === "apple_health_export" && file?.endsWith(".xml") && !file.includes("cda"))
    )
      return "health";
    return null;
  }

  function fileError(code, message) {
    return Object.assign(new Error(message), { code });
  }

  async function hasZipSignature(file) {
    return file.size >= 2 && (await bytes(file, 0, 2)).getUint16(0) === 0x504b;
  }

  // A file manager may drop the suffix. This only selects the reader.
  // listEntries still validates the contents of every archive.
  async function looksLikeZip(file) {
    return /\.zip$/i.test(file.name) || hasZipSignature(file);
  }

  async function* listEntries(file) {
    check(typeof file?.slice === "function" && file.size >= END_SIZE, NOT_ZIP);
    check(await hasZipSignature(file), NOT_ZIP);
    const { count, offset, size } = await findDirectory(file);
    const directory = await bytes(file, offset, offset + size);
    const decoder = new TextDecoder();
    let at = 0;
    for (let i = 0; i < count; i++) {
      check(at + 46 <= size && directory.getUint32(at, true) === 0x02014b50, DAMAGED);
      const nameEnd = at + 46 + directory.getUint16(at + 28, true);
      const next = nameEnd + directory.getUint16(at + 30, true) + directory.getUint16(at + 32, true);
      check(next <= size, DAMAGED);
      const name = new Uint8Array(directory.buffer, at + 46, nameEnd - at - 46);
      yield {
        path: visiblePath(decoder.decode(name)),
        name,
        encrypted: (directory.getUint16(at + 8, true) & 1) === 1,
        method: directory.getUint16(at + 10, true),
        crc: directory.getUint32(at + 16, true),
        packed: directory.getUint32(at + 20, true),
        size: directory.getUint32(at + 24, true),
        offset: directory.getUint32(at + 42, true),
        limit: offset,
      };
      at = next;
    }
    check(at === size, DAMAGED);
  }

  function androidBackup() {
    return fileError(
      "HEALTH_CONNECT",
      "This is a Health Connect backup. To read your Oura data, choose Export data in Oura Membership Hub and download the Oura ZIP.",
    );
  }

  async function findEntry(file, type) {
    let entry = null;
    let hasHealth = false;
    let hasAndroidBackup = false;
    for await (const candidate of listEntries(file)) {
      const kind = entryType(candidate.path);
      if (kind === "health") hasHealth = true;
      if (kind === "android") hasAndroidBackup = true;
      if (kind === type) {
        check(!entry, DUPLICATE);
        entry = candidate;
      }
    }
    if (!entry && type === "oura" && hasHealth) throw fileError("ASK_HEALTH", MISSING);
    if (!entry && type === "oura" && hasAndroidBackup) throw androidBackup();
    if (!entry && type === "oura") throw fileError("NO_SLEEP_FILE", MISSING);
    check(entry, MISSING);
    return entry;
  }

  // Match file names without regard to case, but never collapse two distinct
  // exports such as Home/App Data/ and home/App Data/ into one person's nights.
  const folderDecoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  function folderOf(entry) {
    const full = folderDecoder.decode(entry.name).replaceAll("\\", "/");
    return full.slice(0, full.lastIndexOf("/") + 1).split("/").filter((part) => part !== ".").join("/");
  }

  async function findBeside(file, name) {
    const found = [];
    let source = null;
    for await (const entry of listEntries(file)) {
      const metric = entryName(entry.path);
      if (metric !== TARGET && metric !== name) continue;
      const folder = folderOf(entry);
      if (metric === TARGET) {
        check(source === null, DUPLICATE);
        source = folder;
      }
      if (metric === name) found.push({ folder, entry });
    }
    check(source !== null, MISSING);
    return found.filter(({ folder }) => folder === source).map(({ entry }) => entry);
  }

  // The local header repeats the name. A mismatch means the directory points at something else.
  async function findData(file, entry) {
    const nameEnd = 30 + entry.name.length;
    check(entry.offset + nameEnd <= entry.limit, DAMAGED);
    const header = await bytes(file, entry.offset, entry.offset + nameEnd);
    check(
      header.getUint32(0, true) === 0x04034b50 &&
        header.getUint16(8, true) === entry.method &&
        header.getUint16(26, true) === entry.name.length &&
        entry.name.every((byte, i) => byte === header.getUint8(30 + i)),
      DAMAGED,
    );
    const start = entry.offset + nameEnd + header.getUint16(28, true);
    check(start + entry.packed <= entry.limit, DAMAGED);
    return file.slice(start, start + entry.packed);
  }

  function inflate(data) {
    let inflater;
    try {
      inflater = new DecompressionStream("deflate-raw");
    } catch {
      throw new Error(OLD_BROWSER);
    }
    const pieces = new TransformStream({
      transform(chunk, controller) {
        for (let at = 0; at < chunk.length; at += PIECE) controller.enqueue(chunk.subarray(at, at + PIECE));
      },
    });
    return data.stream().pipeThrough(pieces).pipeThrough(inflater);
  }

  async function consume(file, entry, push, signal) {
    const data = entry ? await findData(file, entry) : file;
    const reader = (entry?.method === 8 ? inflate(data) : data.stream()).getReader();
    const total = entry ? entry.size : file.size;
    const cancel = () => reader.cancel().catch(() => {});
    signal?.addEventListener("abort", cancel, { once: true });
    let size = 0;
    let crc = 0;
    let start = Date.now();
    try {
      for (;;) {
        signal?.throwIfAborted();
        const { done, value } = await reader.read().catch(() => {
          size = -1;
          return { done: true };
        });
        signal?.throwIfAborted();
        if (done) break;
        size += value.length;
        if (size > total) break;
        if (entry) crc = crc32(value, crc);
        push(value, size, total);
        // A local stream may resolve every read synchronously. Let the user cancel long imports.
        if (signal && Date.now() - start >= 48) {
          await new Promise((resolve) => setTimeout(resolve, 0));
          start = Date.now();
        }
      }
    } finally {
      signal?.removeEventListener("abort", cancel);
      cancel();
    }
    if (size !== total || (entry && crc !== entry.crc)) {
      // A plain XML stream has no decompression or ZIP integrity check to fail.
      if (!entry) throw fileError("UNREADABLE", UNREADABLE);
      // Browsers report bad data and a file removed midway with the same error. Reading the
      // signature again tells them apart.
      await bytes(file, 0, 2);
      // The directory and local header agreed, but this member failed to
      // decompress or its contents did not match the declared size or CRC.
      throw fileError("DAMAGED_MEMBER", DAMAGED);
    }
  }

  function checkEntry(entry) {
    check(!entry.encrypted, ENCRYPTED);
    check(entry.method === 0 || entry.method === 8, UNSUPPORTED);
    check(entry.packed !== 0xffffffff && entry.size !== 0xffffffff && entry.offset !== 0xffffffff, UNSUPPORTED);
    check(entry.method === 8 || entry.packed === entry.size, DAMAGED);
    return entry;
  }

  async function readCsv(file, entry, signal) {
    check(checkEntry(entry).size <= MAX_CSV, TOO_LARGE);
    const chunks = [];
    await consume(file, entry, (chunk) => chunks.push(chunk), signal);
    return new Blob(chunks, { type: "text/csv" });
  }

  const read = async (file) => readCsv(file, await findEntry(file, "oura"));

  // Call this after read() has opened the same ZIP. It resolves to null when the file is absent.
  async function readDaily(file, kind) {
    const name = DAILY.get(kind);
    check(name, "Unknown type of daily file.");
    // The usual advice is to choose sleepmodel.csv alone, which would not bring this file.
    const explain = (error) => {
      throw new Error(error?.message === UNREADABLE ? UNREADABLE : name + " could not be read from this ZIP.");
    };
    const [entry, duplicate] = await findBeside(file, name).catch(explain);
    if (!entry) return null;
    if (duplicate) throw fileError("AMBIGUOUS", name + " appears more than once in this ZIP.");
    check(entry.size <= MAX_CSV, name + " is over 64 MiB, the most this page can open.");
    return readCsv(file, entry).catch(explain);
  }

  // Read daily files from just one folder. An unrequested member must not
  // change the date range, cause an ambiguity or be decompressed.
  async function dayFiles(file, includeNights = false, { includeStress, includeOxygen, onlyDaily } = {}) {
    const names = new Set([...DAILY.values()].filter(name => !onlyDaily || onlyDaily.has(name)));
    if (includeStress) names.add("dailystress.csv");
    if (includeOxygen) names.add("dailyspo2.csv");
    if (includeNights) names.add(TARGET);
    const files = new Map();
    let folder;
    let hasAndroidBackup = false;
    for await (const entry of listEntries(file)) {
      const name = entryName(entry.path);
      if (name === ANDROID_BACKUP) hasAndroidBackup = true;
      if (!names.has(name)) continue;
      const path = folderOf(entry);
      folder ??= path;
      if (folder !== path)
        throw fileError("AMBIGUOUS", "Choose the original daily CSVs from just one export.");
      // Only the canonical type from the allowlist can reach the message, never an archive path.
      if (files.has(name))
        throw Object.assign(fileError("AMBIGUOUS", "More than one copy of a CSV."), { duplicate: name });
      files.set(name, () => readCsv(file, entry));
    }
    if (!files.size && hasAndroidBackup) throw androidBackup();
    return files;
  }

  function isWorkout(path) {
    return (path.length === 1 || path.at(-2) === "app data") && entryName(path) === "workout.csv";
  }

  async function workoutFile(file, signal, forSleep = false) {
    let found, sleepFolder, hasAndroidBackup = false;
    for await (const entry of listEntries(file)) {
      signal?.throwIfAborted();
      if (entry.path.at(-1) === ANDROID_BACKUP) hasAndroidBackup = true;
      if (forSleep && entryName(entry.path) === TARGET) {
        if (sleepFolder !== undefined) throw fileError("WORKOUT_FOLDER", "Multiple sleep files");
        sleepFolder = folderOf(entry);
      }
      if (!isWorkout(entry.path)) continue;
      if (found) throw Object.assign(new Error(), { code: "MANY_WORKOUTS" });
      found = entry;
    }
    if (!found && hasAndroidBackup) throw androidBackup();
    if (!found) throw Object.assign(new Error(), { code: "NO_WORKOUT" });
    if (forSleep && folderOf(found) !== sleepFolder)
      throw fileError("WORKOUT_FOLDER", "Workouts and sleep must share a folder");
    return readCsv(file, found, signal);
  }

  const tagNames = ["tag.csv", "enhancedtag.csv", "customtagtype.csv"];
  const pulseName = name => /^heartrate(?:[ _(-].*)?\.csv$/.test(name);

  // A filename can suggest a tool, never a reading. Respect the same folder
  // boundaries as the pickers, without inflating any of the other members.
  async function sleepTools(file) {
    const dailyNames = new Set(DAILY.values());
    const folders = { daily: new Set(), tag: new Set(), pulse: new Set() };
    let sleep, activity = false, tags = false;
    const workouts = [];
    for await (const entry of listEntries(file)) {
      const name = entryName(entry.path);
      if (name === TARGET) {
        if (sleep !== undefined) return [];
        sleep = folderOf(entry);
      } else if (dailyNames.has(name)) {
        folders.daily.add(folderOf(entry));
        if (name === DAILY.get("steps")) activity = true;
      } else if (entry.path.at(-2) === "app data" && tagNames.includes(name)) {
        folders.tag.add(folderOf(entry));
        if (name !== "customtagtype.csv") tags = true;
      } else if (pulseName(name)) folders.pulse.add(folderOf(entry));
      else if (isWorkout(entry.path)) workouts.push(folderOf(entry));
    }
    if (sleep === undefined) return [];
    const beside = paths => paths.size === 1 && paths.has(sleep);
    const tools = ["naps"];
    if (beside(folders.daily)) {
      tools.push("days", "crowns");
      if (activity) tools.push("steps");
    }
    if (tags && beside(folders.tag)) tools.push("tag");
    if (beside(folders.pulse)) tools.push("pulse");
    if (workouts.length === 1 && workouts[0] === sleep) tools.push("workouts");
    return tools;
  }

  // Reading the main sleep export never requests these files. Offer each tag
  // history separately, and inflate only the one the reader chooses.
  async function tagFiles(inputs, signal, { besideSleep = false } = {}) {
    const sources = new Map();
    const add = (name, size, read) => {
      if (sources.has(name)) throw fileError("TAG_COPIES", "Repeated tag file");
      sources.set(name, async () => {
        signal?.throwIfAborted();
        if (size > 8 * MIB) throw fileError("TAG_SIZE", "Tag file too large");
        return read();
      });
    };
    const [first] = inputs;
    if (inputs.length === 1 && await hasZipSignature(first)) {
      let folder, sleepFolder;
      for await (const entry of listEntries(first)) {
        if (besideSleep && entryName(entry.path) === TARGET) {
          if (sleepFolder !== undefined) throw fileError("TAG_COPIES", "Multiple sleep files");
          sleepFolder = folderOf(entry);
        }
        const name = entry.path.at(-1);
        if (name === ANDROID_BACKUP) throw androidBackup();
        if (entry.path.at(-2) !== "app data" || !tagNames.includes(name)) continue;
        const location = folderOf(entry);
        if (folder !== undefined && folder !== location) throw fileError("TAG_COPIES", "Multiple tag folders");
        folder = location;
        add(name, entry.size, () => readCsv(first, entry, signal));
      }
      // A single ZIP can still hold several people's exports. Check exact paths
      // before inflating any tag data, even when each CSV appears only once.
      if (besideSleep && folder !== undefined && folder !== sleepFolder)
        throw fileError("TAG_FOLDER", "Tags and sleep are in different folders");
    } else {
      if (besideSleep) throw fileError("TAG_SELECTION", "Expected one sleep ZIP");
      for (const file of inputs) {
        const name = file.name?.toLowerCase();
        if (!tagNames.includes(name)) throw fileError("TAG_SELECTION", "Unexpected file");
        add(name, file.size, () => file);
      }
    }
    signal?.throwIfAborted();
    if (!sources.has("tag.csv") && !sources.has("enhancedtag.csv")) throw fileError("TAG_MISSING", "Missing tag CSV");
    return sources;
  }

  // Only the heart rate tool requests these entries. A large export can split a
  // single series into numbered files. Never join two folders, even by case.
  async function pulseFiles(file) {
    const zip = await hasZipSignature(file);
    let entries = [null], numbered = false;
    if (zip) {
      const files = new Map();
      let folder;
      let hasAndroidBackup = false;
      for await (const entry of listEntries(file)) {
        const name = entry.path.at(-1);
        if (name === ANDROID_BACKUP) hasAndroidBackup = true;
        if (!pulseName(name)) continue;
        const match = /^heartrate(?:_(0|[1-9]\d{0,2}))?\.csv$/.exec(name);
        if (!match) throw fileError("PULSE_PARTS", "Unexpected name for a heart rate CSV.");
        const index = match[1] === undefined ? -1 : Number(match[1]);
        const location = folderOf(entry);
        folder ??= location;
        if (folder !== location || files.has(index)) throw fileError("PULSE_COPIES", "Choose one original export.");
        files.set(index, entry);
      }
      if (!files.size && hasAndroidBackup) throw androidBackup();
      if (!files.size) throw fileError("PULSE_MISSING", "This ZIP has no heartrate.csv.");
      numbered = !files.has(-1);
      if (!numbered && files.size > 1) throw fileError("PULSE_COPIES", "Choose one original export.");
      entries = Array.from({ length: files.size }, (_, i) => files.get(numbered ? i : -1));
      if (entries.some(e => !e)) throw fileError("PULSE_PARTS", "Missing numbered heart rate CSV.");
    }
    let size = 0;
    try {
      for (const entry of entries) size += entry ? checkEntry(entry).size : file.size;
    } catch {
      throw fileError("PULSE_ARCHIVE", "This ZIP entry cannot be opened.");
    }
    if (size > 128 * MIB) throw fileError("PULSE_SIZE", "The heart rate files exceed 128 MiB.");
    return {
      size, numbered, count: entries.length,
      async read(index, push, signal) {
        if (!Number.isInteger(index) || index < 0 || index >= entries.length) throw new RangeError("Missing part");
        signal?.throwIfAborted();
        await consume(file, entries[index], push, signal);
      },
    };
  }

  async function readHealth(file, push, signal) {
    signal?.throwIfAborted();
    const zip = await hasZipSignature(file);
    let entry = null;
    if (zip) {
      try {
        entry = checkEntry(await findEntry(file, "health"));
      } catch (error) {
        if (error.code === "UNREADABLE") throw error;
        throw fileError("HEALTH_ZIP", "Choose the XML export from Apple Health.");
      }
    }
    if ((entry?.size ?? file.size) > MAX_XML) throw fileError("LIMIT", "The XML exceeds 3 GiB.");
    await consume(file, entry, push, signal);
  }

  return { read, readDaily, looksLikeZip, sleepTools, dayFiles, workoutFile, tagFiles, pulseFiles, readHealth, csvName, crc32 };
})();
