// Reads the sleep records of an Apple Health export.xml piece by piece. The file can take gigabytes, so
// only the sleep samples stay in memory. Nothing is stored, logged or sent.
//
// Where the format comes from:
// - The file starts with its own DTD. It has no text between tags, and it says that any Record inside a
//   Correlation is repeated at the top level: https://github.com/AlekSi/applehealth/blob/main/healthkit11.dtd
// - iOS 16.0 to 16.2 misplaced lines of that DTD and wrote startDate twice in some elements:
//   https://discussions.apple.com/thread/254202523 and https://qiita.com/ftns/items/91b580cff15e6e6a8de0
// - Sleep values: https://developer.apple.com/documentation/healthkit/hkcategoryvaluesleepanalysis
//
// The page also inlines this file as a classic script, so keep a single top-level declaration.
export const AppleSleepXml = (() => {
  const PIECE = 64 * 1024;
  // The longest tag, comment or DTD, in characters. The DTD of an export takes a few thousand.
  const MAX_MARKUP = 1024 * 1024;
  const MAX_DEPTH = 64;
  const MAX_SOURCES = 1000;
  const MAX_NAME = 1000;
  // More than 50 years at 100 samples a night. This many take about 200 MB.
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
    const size = Number(parts[8]) * 60 + Number(parts[9]);
    if (size > 14 * 60) return null;
    const offset = parts[7] === "-" && size > 0 ? -size : size;
    return { at: clock.getTime() / 1000 - offset * 60, offset };
  }

  function create() {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    // Pieces of one size keep the speed and the memory the same whatever the size of the chunks.
    const piece = new Uint8Array(PIECE);
    let used = 0;
    let text = "";
    let started = false;
    let stopped = null;
    let sources = new Map();
    let samples = 0;
    let skipped = 0;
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
        if (rest.includes(SLEEP)) addRecord(attributes(rest));
      }
      if (closed) return;
      if (path.length === MAX_DEPTH) fail("LIMIT");
      path.push(name);
    }

    function addRecord(values) {
      const value = (name) => decode(values.get(name));
      // The identifier can be in another attribute. Without a readable type, the record is unusable.
      const type = values.get("type");
      if (type && decode(type) !== SLEEP) return;
      const phase = value("value");
      if (phase === IN_BED) return;
      const stage = STAGES.get(phase);
      const name = value("sourceName");
      const start = instant(value("startDate"));
      const end = instant(value("endDate"));
      if (!type || !stage || !name?.trim() || !start || !end || end.at < start.at) {
        skipped += 1;
        return;
      }
      let list = sources.get(name);
      if (!list) {
        if (sources.size === MAX_SOURCES || name.length > MAX_NAME) fail("LIMIT");
        list = [];
        // Copied, because a slice keeps the piece of the file it comes from in memory.
        sources.set(Array.from(name).join(""), list);
      }
      samples += 1;
      if (samples > MAX_SAMPLES) fail("LIMIT");
      list.push({ start: start.at, end: end.at, offsetStart: start.offset, offsetEnd: end.offset, stage });
    }

    // The first error is final. It also frees what was read until then.
    function guard(work) {
      return (chunk) => {
        if (stopped) throw stopped;
        try {
          return work(chunk);
        } catch (error) {
          stopped = error;
          sources = null;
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
        const result = { sources, skipped };
        sources = null;
        stopped = new Error("This reader has already finished.");
        return result;
      }),
    };
  }

  return { create };
})();
