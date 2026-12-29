// Reads the sleep records of an Apple Health export.xml piece by piece. The file can take gigabytes, so
// only the sleep samples stay in memory. Nothing is stored, logged or sent.
//
// Where the format comes from:
// - The file starts with its own DTD. It has no text between tags, and it says that any Record inside a
//   Correlation is repeated at the top level: https://github.com/AlekSi/applehealth/blob/main/healthkit11.dtd
// - iOS 16.0 to 16.2 misplaced lines of that DTD and wrote startDate twice in some elements:
//   https://discussions.apple.com/thread/254202523 and https://qiita.com/ftns/items/91b580cff15e6e6a8de0
// - Sleep values: https://developer.apple.com/documentation/healthkit/hkcategoryvaluesleepanalysis
// - The dates can carry another UTC offset than the one of that night. HKTimeZone gives the zone of the
//   night, such as Asia/Tokyo or GMT+0900: https://zenn.dev/m_porun/articles/408427d00c182f
// - Oura writes the time of each write as the sync version: https://github.com/tryVital/vital-ios/pull/389
//
// The page also inlines this file as a classic script, so keep a single top-level declaration.
export const AppleSleepXml = (() => {
  const PIECE = 64 * 1024;
  // The longest tag, comment or DTD, in characters. The DTD of an export takes a few thousand.
  const MAX_MARKUP = 1024 * 1024;
  const MAX_DEPTH = 64;
  const MAX_SOURCES = 1000;
  const MAX_NAME = 1000;
  // About 600 time zones exist and the longest name has 32 characters. Each one used takes about 50 KB.
  const MAX_ZONE_NAME = 64;
  const MAX_ZONES = 600;
  // More than 50 years at 100 samples a night. This many take about 320 MB.
  const MAX_SAMPLES = 2_000_000;

  const SLEEP = "HKCategoryTypeIdentifierSleepAnalysis";
  const IN_BED = "HKCategoryValueSleepAnalysisInBed";
  const STAGES = new Map([
    ["HKCategoryValueSleepAnalysisAsleep", "asleep"],
    ["HKCategoryValueSleepAnalysisAsleepUnspecified", "asleep"],
    ["HKCategoryValueSleepAnalysisAsleepCore", "core"],
    ["HKCategoryValueSleepAnalysisAsleepDeep", "deep"],
    ["HKCategoryValueSleepAnalysisAsleepREM", "rem"],
    ["HKCategoryValueSleepAnalysisAwake", "awake"],
  ]);
  // The only metadata read. The other entries can hold anything, such as identifiers.
  const METADATA = new Map([
    ["HKTimeZone", "zone"],
    ["HKSyncVersion", "version"],
    ["HKMetadataKeySyncVersion", "version"],
  ]);
  const READ_METADATA = new RegExp([...METADATA.keys()].join("|"));

  // Error messages never quote the file.
  const MESSAGES = {
    FORMAT: "This is not a complete Apple Health export. Choose the original export.xml.",
    LIMIT: "This Apple Health export is larger than this page can read.",
    ENCODING: "This file is not UTF-8 text. Choose the original export.xml.",
  };

  const [TAB, LF, CR, SPACE] = [9, 10, 13, 32];
  const [BANG, DOUBLE, SINGLE, SLASH, LESS, GREATER, QUESTION] = Array.from("!\"'/<>?", (c) => c.charCodeAt(0));
  // In two parts, because an HTML page treats the whole mark in a script as the start of a comment.
  const COMMENT = "<!-" + "-";
  const NAME = /^[\w:.-]+$/;
  const DTD_PARTS = /"[^"]*"|'[^']*'|<!-{2}[^]*?-->|<!-{2}|["'[\]>]/g;
  const ATTRIBUTE = /[ \t\r\n]+([^ \t\r\n=<>"'/]+)[ \t\r\n]*=[ \t\r\n]*(?:"([^"]*)"|'([^']*)')/y;
  const REFERENCE = /&(?:#(\d+)|#x([\dA-Fa-f]+)|(\w+));|&/g;
  const NAMED = new Map([["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", '"'], ["apos", "'"]]);
  const NOT_XML = /[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
  const PLAIN = /^[\x20-\x25\x27-\x7e]*$/;
  const DATE = /^(20\d\d)-(\d\d)-(\d\d) ([01]\d|2[0-3]):([0-5]\d):([0-5]\d) ([+-])(\d\d)([0-5]\d)$/;
  const FIXED_ZONE = /^GMT([+-])(\d\d):?([0-5]\d)$/;
  // An area and a place. Browsers also accept short names, but BST gives Dhaka and AST gives Anchorage.
  const NAMED_ZONE = /^[A-Za-z]+(?:\/[\w+-]+)+$/;
  const VERSION = /^[1-9]\d{0,15}$/;

  function fail(code) {
    throw Object.assign(new Error(MESSAGES[code]), { code });
  }

  function isBlank(code) {
    return code === LF || code === SPACE || code === TAB || code === CR;
  }

  function after(text, mark, from) {
    const at = text.indexOf(mark, from);
    return at < 0 ? -1 : at + mark.length;
  }

  // Where the markup starting at this "<" ends, or -1 when the rest has not arrived yet.
  function markupEnd(text, at) {
    const kind = text.charCodeAt(at + 1);
    if (kind === QUESTION) return after(text, "?>", at + 2);
    if (kind !== BANG) return tagEnd(text, at + 1);
    if (text.startsWith(COMMENT, at)) return after(text, "-->", at + 4);
    if (text.startsWith("<![CDATA[", at)) return after(text, "]]>", at + 9);
    if (text.startsWith("<!DOCTYPE", at)) return doctypeEnd(text, at + 9);
    return text.length - at < 9 ? -1 : fail("FORMAT");
  }

  // A quoted value may hold ">" but never "<", which reveals a lost quote before it hides the next records.
  function tagEnd(text, at) {
    let quote = 0;
    for (; at < text.length; at++) {
      const code = text.charCodeAt(at);
      if (code === LESS) fail("FORMAT");
      if (quote !== 0) {
        if (code === quote) quote = 0;
      } else if (code === DOUBLE || code === SINGLE) quote = code;
      else if (code === GREATER) return at + 1;
    }
    return -1;
  }

  // The declarations are skipped without being understood, so a damaged DTD does no harm and no entity
  // is ever defined or loaded.
  function doctypeEnd(text, at) {
    let inside = false;
    DTD_PARTS.lastIndex = at;
    for (let part; (part = DTD_PARTS.exec(text)?.[0]); ) {
      if (part === "[") inside = true;
      else if (part === "]") inside = false;
      else if (part === ">") {
        if (!inside) return DTD_PARTS.lastIndex;
      } else if (part.length === 1 || part === COMMENT) return -1;
    }
    return -1;
  }

  // The values stay as written. A repeated attribute has none, because either one could be wrong.
  function attributes(text) {
    const values = new Map();
    let at = 0;
    ATTRIBUTE.lastIndex = 0;
    for (let match; (match = ATTRIBUTE.exec(text)); at = ATTRIBUTE.lastIndex) {
      const [, name, double, single] = match;
      values.set(name, values.has(name) ? null : (double ?? single));
    }
    for (; at < text.length; at++) if (!isBlank(text.charCodeAt(at))) fail("FORMAT");
    return values;
  }

  function decode(value) {
    if (typeof value !== "string") return null;
    // Almost every value is ASCII without a reference.
    if (PLAIN.test(value)) return value;
    let known = true;
    const text = value.replace(/\r\n|[\t\r\n]/g, " ").replace(REFERENCE, (_, decimal, hex, name) => {
      const code = decimal ? Number(decimal) : parseInt(hex, 16);
      const character = name ? NAMED.get(name) : code <= 0x10ffff ? String.fromCodePoint(code) : undefined;
      if (character === undefined) known = false;
      return character;
    });
    return known && !NOT_XML.test(text) ? text : null;
  }

  // Seconds since 1970 and the UTC offset in minutes, from a date such as 2031-02-03 23:10:00 -0500.
  function instant(value) {
    const parts = DATE.exec(value ?? "");
    if (!parts) return null;
    const [year, month, day, hour, minute, second] = parts.slice(1, 7).map(Number);
    const clock = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    // February 30 would become a day in March.
    if (clock.getUTCMonth() !== month - 1 || clock.getUTCDate() !== day) return null;
    const offset = minutes(parts[7], parts[8], parts[9]);
    if (Math.abs(offset) > 14 * 60) return null;
    return { at: clock.getTime() / 1000 - offset * 60, offset };
  }

  function minutes(sign, hours, rest) {
    const size = Number(hours) * 60 + Number(rest);
    return sign === "-" && size > 0 ? -size : size;
  }

  // The UTC offset in minutes of a zone written as GMT+0900 or GMT-03:30. Local times go from -12:00 to +14:00.
  function fixedOffset(zone) {
    if (zone === "GMT" || zone === "UTC") return 0;
    const parts = FIXED_ZONE.exec(zone);
    if (!parts) return null;
    const offset = minutes(parts[1], parts[2], parts[3]);
    return offset >= -12 * 60 && offset <= 14 * 60 ? offset : null;
  }

  // A copy, because a slice keeps the piece of the file it comes from in memory.
  function copy(name) {
    return Array.from(name).join("");
  }

  function create() {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    // Pieces of one size keep the speed and the memory the same whatever the size of the chunks.
    const piece = new Uint8Array(PIECE);
    let used = 0;
    let text = "";
    let started = false;
    let stopped = null;
    let bySource = new Map();
    let samples = 0;
    let skipped = 0;
    // The sleep record that is still open, with the metadata read so far.
    let current = null;
    const zones = new Map();
    const path = [];

    function drain() {
      let more;
      try {
        more = decoder.decode(piece.subarray(0, used), { stream: true });
      } catch {
        fail("ENCODING");
      }
      used = 0;
      // Zeros are what a damaged disk or an interrupted copy leaves. They could hide lost records.
      if (more.includes("\0")) fail("FORMAT");
      text += more;
      text = text.slice(read());
    }

    // Reads all the complete markup and returns where the unfinished one starts.
    function read() {
      for (let at = 0; ; ) {
        if (path.length > 1) {
          at = text.indexOf("<", at);
          if (at < 0) return text.length;
        } else {
          // The file has no text here, so anything else is damage or another kind of file.
          while (isBlank(text.charCodeAt(at))) at++;
          if (at === text.length) return at;
          if (text.charCodeAt(at) !== LESS) fail("FORMAT");
        }
        const end = markupEnd(text, at);
        if (end < 0) {
          if (text.length - at > MAX_MARKUP) fail("LIMIT");
          return at;
        }
        const kind = text.charCodeAt(at + 1);
        if (kind === SLASH) {
          if (path.pop() !== text.slice(at + 2, end - 1).trimEnd()) fail("FORMAT");
          if (current && path.length === 1) closeRecord();
        } else if (kind === QUESTION) checkEncoding(text.slice(at, end));
        else if (kind !== BANG) openTag(at + 1, end - 1);
        else if (text.startsWith("<!D", at) ? started : text.startsWith("<![", at) && path.length < 2) {
          fail("FORMAT");
        }
        at = end;
      }
    }

    function checkEncoding(declaration) {
      const encoding = /^<\?xml\s[^]*?\sencoding\s*=\s*["']([^"']*)/.exec(declaration)?.[1];
      if (encoding !== undefined && !/^utf-?8$/i.test(encoding)) fail("ENCODING");
    }

    function openTag(from, to) {
      const closed = text.charCodeAt(to - 1) === SLASH;
      if (closed) to -= 1;
      let at = from;
      while (at < to && !isBlank(text.charCodeAt(at))) at++;
      const name = text.slice(from, at);
      if (!NAME.test(name)) fail("FORMAT");
      if (path.length === 0) {
        if (started || name !== "HealthData") fail("FORMAT");
        started = true;
      } else if (path.length === 1 && name === "Record") {
        const rest = text.slice(at, to);
        if (rest.includes(SLEEP)) {
          const sample = addRecord(attributes(rest));
          if (sample && !closed) current = { sample, zone: undefined, version: undefined };
        }
      } else if (current && path.length === 2 && name === "MetadataEntry") {
        const rest = text.slice(at, to);
        if (READ_METADATA.test(rest)) addMetadata(attributes(rest));
      }
      if (closed) return;
      if (path.length === MAX_DEPTH) fail("LIMIT");
      path.push(name);
    }

    // Returns the sample it keeps, or null.
    function addRecord(values) {
      const value = (name) => decode(values.get(name));
      // The identifier can be in another attribute. Without a readable type, the record is unusable.
      const type = values.get("type");
      if (type && decode(type) !== SLEEP) return null;
      const phase = value("value");
      if (phase === IN_BED) return null;
      const stage = STAGES.get(phase);
      const name = value("sourceName");
      const start = instant(value("startDate"));
      const end = instant(value("endDate"));
      if (!name?.trim()) {
        skipped += 1;
        return null;
      }
      let bucket = bySource.get(name);
      if (!bucket) {
        if (bySource.size === MAX_SOURCES || name.length > MAX_NAME) fail("LIMIT");
        bucket = { samples: [], rejected: [], unplaced: 0 };
        bySource.set(copy(name), bucket);
      }
      // A damaged start still belongs to its source, but cannot mark a
      // boundary of a rewritten night. Never attach it to a different device.
      if (!type || !start) {
        bucket.unplaced++;
        skipped++;
        return null;
      }
      samples += 1;
      if (samples > MAX_SAMPLES) fail("LIMIT");
      // A missing stage can explain a shorter rewrite. Keep its start and write
      // identity separately so it never contributes sleep or counts twice.
      const valid = stage && end && end.at >= start.at;
      const sample = valid
        ? { start: start.at, end: end.at, offsetStart: start.offset, offsetEnd: end.offset, stage }
        : { start: start.at };
      // These are only present when the file gives them: created, zoned and version.
      const created = instant(value("creationDate"));
      if (created) sample.created = created.at;
      if (valid) bucket.samples.push(sample);
      else {
        skipped++;
        bucket.rejected.push(sample);
      }
      return sample;
    }

    // A repeated entry has no value, like a repeated attribute.
    function addMetadata(values) {
      const field = METADATA.get(decode(values.get("key")));
      if (field) current[field] = current[field] === undefined ? decode(values.get("value")) : null;
    }

    // The instants never change, only the offsets that turn them into local times.
    function closeRecord() {
      const { sample, zone, version } = current;
      current = null;
      if (version && VERSION.test(version) && Number.isSafeInteger(Number(version))) sample.version = Number(version);
      if (!sample.stage) return;
      const offsetStart = zone ? zoneOffset(zone, sample.start) : null;
      const offsetEnd = zone ? zoneOffset(zone, sample.end) : null;
      if (offsetStart !== null && offsetEnd !== null) Object.assign(sample, { offsetStart, offsetEnd, zoned: true });
    }

    // The UTC offset of a zone at this instant, or null when the name is not one.
    function zoneOffset(zone, at) {
      const fixed = fixedOffset(zone);
      if (fixed !== null || zone.length > MAX_ZONE_NAME || !NAMED_ZONE.test(zone)) return fixed;
      let format = zones.get(zone);
      if (format === undefined) {
        try {
          format = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" });
        } catch {
          // The browser does not know this name. Its own error would quote it.
          format = null;
        }
        // Only made-up names can fill it. The oldest one leaves, and is made again if it comes back.
        if (zones.size === MAX_ZONES) zones.delete(zones.keys().next().value);
        zones.set(copy(zone), format);
      }
      // The text is a date followed by GMT-05:00, or by GMT alone.
      return format && fixedOffset(format.format(at * 1000).split(" ").pop());
    }

    // The first error is final. It also frees what was read until then.
    function guard(work) {
      return (chunk) => {
        if (stopped) throw stopped;
        try {
          return work(chunk);
        } catch (error) {
          stopped = error;
          bySource = null;
          current = null;
          zones.clear();
          text = "";
          throw error;
        }
      };
    }

    return {
      push: guard((chunk) => {
        for (let at = 0; at < chunk.length; ) {
          const part = chunk.subarray(at, at + PIECE - used);
          piece.set(part, used);
          used += part.length;
          at += part.length;
          if (used === PIECE) drain();
        }
      }),
      finish: guard(() => {
        drain();
        try {
          decoder.decode();
        } catch {
          // The file stops in the middle of a character.
          fail("FORMAT");
        }
        if (!started || path.length > 0 || text !== "") fail("FORMAT");
        const sources = new Map();
        const rejected = new Map();
        const skippedBySource = new Map();
        for (const [name, bucket] of bySource) {
          const count = bucket.unplaced + bucket.rejected.length;
          if (count) skippedBySource.set(name, count);
          if (bucket.samples.length) sources.set(name, bucket.samples);
          if (bucket.rejected.length) rejected.set(name, bucket.rejected);
        }
        bySource = null;
        zones.clear();
        stopped = new Error("This reader has already finished.");
        return { sources, skipped, rejected, skippedBySource };
      }),
    };
  }

  return { create };
})();
