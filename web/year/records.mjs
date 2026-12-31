// Reads the main nights of one CSV, in memory. Nothing is stored, logged or sent.
//
// Where the columns and units come from:
// - membership: the sleep file in Oura's App Data folder, read like streamlit/data/oura_files.py. Published
//   files separate columns with semicolons and leave the quotes inside JSON cells as they are, without
//   quoting the cell. Oura documents all durations as total seconds:
//   https://support.ouraring.com/hc/en-us/articles/360025441594-Export-Share-Your-Oura-Data
// - dashboard: the nightly readings of the home page or the terminal, NIGHT_COLUMNS in
//   streamlit/data/local_exports.py. The unit is in each column name.
// - trends: the older daily file from Oura on the Web. Its header has no unit, so each row must prove it:
//   the seconds between "Bedtime Start" and "Bedtime End" have to match "Total Bedtime".
//   https://github.com/marktron/oura-sync/blob/main/docs/columns.md
export const OuraRecords = (() => {
  "use strict";

  const MAX_MIB = 64;
  const MAX_COLUMNS = 2000;
  const DAY_SECONDS = 86400;
  const OTHER_SLEEP = ["sleep", "late_nap", "rest", "deleted"];
  const stageColumns = { light: "light_minutes", core: "core_minutes", rem: "rem_minutes" };
  const dailyColumns = {
    sleepScore: "sleep_score",
    readiness: "readiness_score",
    steps: "previous_day_steps",
    burn: "previous_day_active_calories",
  };

  // The columns in "optional" may be absent. Any other column is ignored, private text included.
  // Older readers ignored these columns. An ambiguity in one must not hide
  // otherwise readable nights, or turn an empty calendar row into a night.
  const trendDetails = {
    light: "light sleep duration",
    rem: "rem sleep duration",
    avgHr: "average resting heart rate",
  };
  const FORMATS = [
    {
      source: "membership",
      required: { day: "day", type: "type", sleep: "total_sleep_duration" },
      optional: {
        id: "id",
        deep: "deep_sleep_duration",
        light: "light_sleep_duration",
        rem: "rem_sleep_duration",
        hrv: "average_hrv",
        low: "lowest_heart_rate",
        avgHr: "average_heart_rate",
        inBed: "time_in_bed",
        start: "bedtime_start",
        end: "bedtime_end",
      },
    },
    {
      source: "dashboard",
      required: { day: "day", sleep: "sleep_minutes" },
      optional: {
        deep: "deep_minutes",
        ...stageColumns,
        hrv: "hrv_ms",
        low: "lowest_hr_bpm",
        avgHr: "average_hr_bpm",
        inBed: "time_in_bed_minutes",
        provenance: "viewer_source",
        fromClock: "start_hh_mm",
        toClock: "end_hh_mm",
        ...dailyColumns,
      },
    },
    {
      source: "trends",
      required: {
        day: "date",
        sleep: "total sleep duration",
        inBed: "total bedtime",
        start: "bedtime start",
        end: "bedtime end",
      },
      optional: {
        deep: "deep sleep duration",
        hrv: "average hrv",
        low: "lowest resting heart rate",
        ...trendDetails,
      },
    },
  ];

  const MALFORMED = "This CSV is damaged or incomplete. Download it again and choose the original file.";
  const UNSUPPORTED =
    "This is not a supported sleep CSV. Choose sleepmodel.csv from Oura's App Data folder, " +
    "the nightly readings from this dashboard or a daily trends file from Oura.";

  function trimPadding(cells, width = 0) {
    while (cells.length > width && cells.at(-1).trim() === "") cells.pop();
  }

  function checkCSV(blob) {
    if (typeof blob?.arrayBuffer !== "function") throw new Error("Choose a CSV file.");
    if (blob.size > MAX_MIB * 1024 ** 2) throw new Error(`Choose a file of ${MAX_MIB} MiB or less.`);
  }

  async function sleepRows(blob, timeline, membershipOnly) {
    checkCSV(blob);
    const text = decode(await bytes(blob), !membershipOnly);
    if (text.trim() === "") throw new Error("This file is empty.");

    return open(text, timeline, membershipOnly);
  }

  // Used only when someone asks for naps. Yield only the fields needed to
  // check the sleep intervals. Don't retain raw rows, clock labels or comments.
  async function episodes(blob) {
    const { columns, width, records, delimiter } = await sleepRows(blob, null, true);
    return (function* () {
      for (const cells of records) {
        trimPadding(cells, width);
        if (cells.length !== width) {
          yield null;
          continue;
        }
        const value = (key) => columns[key] == null ? null : present(cells[columns[key]]);
        const seconds = whole(value("sleep"), delimiter);
        yield {
          day: isoDay(value("day")),
          type: value("type")?.toLowerCase(),
          id: value("id"),
          start: instant(value("start"))?.at,
          end: instant(value("end"))?.at,
          sleep: seconds > 0 && seconds <= DAY_SECONDS ? seconds : null,
        };
      }
    })();
  }

  async function read(blob, timeline, { membershipOnly = false, clockContext = false, sessionDates = false } = {}) {
    const { format, columns, width, records, delimiter } = await sleepRows(blob, timeline, membershipOnly);
    const nights = new Map();
    const multiple = new Map();
    // A daily spreadsheet needs to explain omissions without loading any
    // traces or retaining the other sessions' measurements.
    const extras = sessionDates && format.source === "membership"
      ? { main: new Set(), nap: new Set() } : null;
    const unread = {};
    const seen = new Map();
    let provenance;
    let skipped = 0;
    let shifted = 0;
    let unproven = 0;
    let untimed = 0;
    for (const cells of records) {
      trimPadding(cells, width);
      if (cells.length !== width) {
        // The columns are shifted. Only leave the row out of the count when it is surely not a main sleep.
        const words = cells.map((cell) => cell.trim().toLowerCase());
        if (words.includes("long_sleep") || !words.some((word) => OTHER_SLEEP.includes(word))) {
          skipped += 1;
          shifted += 1;
        }
        continue;
      }
      const row = {};
      for (const [name, index] of Object.entries(columns)) row[name] = index < 0 ? "?" : present(cells[index]);
      if ("provenance" in row) {
        provenance ??= row.provenance;
        if (!["oura", "apple-health", "demo", "manual"].includes(provenance) || row.provenance !== provenance)
          throw new Error(MALFORMED);
      }

      if (provenance === "manual") {
        // Hand-entered nights have only a date and a duration in whole minutes.
        const minutes = row.sleep ?? "";
        const extra = ["deep", "hrv", "low", "avgHr", "inBed", "fromClock", "toClock", ...Object.keys(stageColumns), ...Object.keys(dailyColumns)];
        if (!/^\d{1,4}$/.test(minutes) || extra.some((key) => row[key] != null)) throw new Error(MALFORMED);
      }
      if (extras && ["sleep", "late_nap"].includes(row.type?.toLowerCase())) {
        const day = isoDay(row.day);
        const duration = whole(row.sleep, delimiter);
        if (day && duration > 0 && duration <= DAY_SECONDS) extras.nap.add(day);
      }
      const night = holdsNight(row, format.source) ? measure(row, format.source, delimiter) : null;
      if (timeline && format.source === "membership" && night?.day && night.sleep)
        night.trace = timeline.read(row, night, instant);
      if (repeated(seen, row, night, format.source) || !night) continue;
      if (format.source === "trends" && row.sleep !== null && (!night.sleep || !provesSeconds(night))) {
        unproven += 1;
        if (!night.start || !night.end) untimed += 1;
        skipped += 1;
        continue;
      }
      if (night.day === null || night.sleep === null) {
        skipped += 1;
        continue;
      }
      if (format.source === "dashboard") {
        // A blank is expected. A nonempty cell the viewer couldn't use needs a visible count.
        for (const key of ["deep", "hrv", "low", "avgHr", "inBed", ...Object.keys(stageColumns), ...Object.keys(dailyColumns)]) {
          if (row[key] != null && (night[key] ?? night.stages[key] ?? night.daily[key]) == null)
            unread[key] = (unread[key] || 0) + 1;
        }
        if (row.fromClock && night.bed == null) unread.bed = (unread.bed || 0) + 1;
        if (row.toClock && night.wake == null) unread.wake = (unread.wake || 0) + 1;
      }
      const other = nights.get(night.day);
      if (other && extras) extras.main.add(night.day);
      if (other && timeline && format.source === "membership") {
        const group = multiple.get(night.day) ?? [other];
        group.push(night);
        multiple.set(night.day, group);
      }
      if (!other || ranksBefore(night, other)) nights.set(night.day, night);
    }

    if (nights.size === 0) {
      const missing = "No main sleep with a YYYY-MM-DD date and a sleep duration was found in this file.";
      if (format.source === "membership") {
        if (shifted && shifted === skipped)
          throw Object.assign(new Error(
            "The sleep rows have a different number of columns than the header. Try an unedited sleep CSV or another export.",
          ), { code: "SHIFTED_ROWS" });
        const message = skipped ? missing : "No main sleep in this export. Try a new export after your ring syncs a full night.";
        throw Object.assign(new Error(message), { code: "NO_MAIN_SLEEP" });
      }
      if (unproven && untimed === unproven)
        throw new Error("Check Bedtime Start and Bedtime End in this Trends CSV. Both need a date, a time and a UTC offset such as -05:00 or Z.");
      throw new Error(unproven > 0
        ? "The durations in this trends file do not match its bedtimes in seconds, so they cannot be read safely."
        : missing);
    }
    const source = provenance === "oura" || !provenance ? format.source : provenance;
    if (source === "trends") {
      for (const row of nights.values()) {
        for (const key of Object.keys(trendDetails)) {
          const readings = key === "avgHr" ? row : row.stages;
          // Null marks an invalid or disputed reading. Blanks are undefined.
          if (readings[key] === null) {
            unread[key] = (unread[key] || 0) + 1;
            delete readings[key];
          }
        }
      }
    }
    const result = { source, ...finish([...nights.values()]), skipped };
    if (extras && (extras.main.size || extras.nap.size)) result.extraSleeps = extras;
    // Keep clock context outside the exportable rows. Only the selected
    // sleep has a say. A literal -00:00 denotes an unknown local offset.
    if (clockContext && (source === "membership" || source === "trends")) {
      const changes = new Map();
      const windows = new Map();
      for (const { day, bed, wake } of result.nights) {
        const { start, end, sleep } = nights.get(day);
        if (!start || !end || !plausibleWindow(start, end, sleep)) continue;
        // We can compare UTC instants even if local clocks are hidden.
        windows.set(day, [start.at, end.at]);
        if (bed == null || wake == null || start.offset === end.offset) continue;
        if (Object.is(start.offset, -0) || Object.is(end.offset, -0)) continue;
        changes.set(day, [start.offset, end.offset]);
      }
      if (windows.size) result.windows = windows;
      if (changes.size) result.offsetChanges = changes;
    }
    if (source === "membership") {
      for (const row of nights.values()) {
        for (const key of ["avgHr", "inBed"]) if (row[key] === null) unread[key] = (unread[key] || 0) + 1;
      }
    }
    if (timeline && source === "membership") {
      // Only the winning session for each day can supply a timeline. Keep
      // these separate from the summary rows used by HTML, CSV and XLSX.
      const traces = new Map();
      for (const [day, night] of nights) {
        if (multiple.get(day)?.some((entry) => entry.trace))
          traces.set(day, { ...(night.trace ?? { error: "totals" }), multiple: true });
        else if (night.trace) traces.set(day, night.trace);
      }
      if (traces.size) result.traces = traces;
    }
    if ((timeline || sessionDates) && source === "membership") {
      // A sleep ending in the evening may be assigned to tomorrow by Oura.
      // Keep the date from the winning timestamp only when its clock is usable.
      const otherEndDates = new Map();
      for (const { day, wake } of result.nights) {
        const end = nights.get(day).end;
        if (end?.offset && wake != null && end.day !== day) otherEndDates.set(day, end.day);
      }
      if (otherEndDates.size) result.otherEndDates = otherEndDates;
      // A shorter main sleep may have ended the previous evening. Keep each
      // interval separate, without its ID or readings, in the original view only.
      if (timeline && multiple.size) {
        const local = (stamp) => stamp?.offset ? { day: stamp.day, clock: stamp.clock } : null;
        result.mainSleeps = new Map();
        for (const [day, group] of multiple) {
          const winner = nights.get(day);
          const ordered = [winner, ...group.filter((entry) => entry !== winner)];
          result.mainSleeps.set(day, ordered.map(({ sleep, start, end }) => {
            const valid = plausibleWindow(start, end, sleep);
            return { sleep, start: valid ? local(start) : null, end: valid ? local(end) : null };
          }));
        }
      }
    }
    if (Object.keys(unread).length) result.unread = unread;
    // Older Streamlit downloads identify synthetic records only in the filename.
    if (!provenance && source === "dashboard" && /^oura-demo-nightly-readings\b/i.test(blob.name))
      result.source = "demo";
    if (result.source === "dashboard" && result.nights.some((row) => row.sleep <= 24 * 60))
      result.checkMinutes = true;
    if (source === "apple-health") result.fromCsv = true;
    return result;
  }

  async function bytes(blob) {
    try {
      return new Uint8Array(await blob.arrayBuffer());
    } catch {
      throw new Error("The browser could not open this file. Choose it again.");
    }
  }

  // An old spreadsheet copy may have a single-byte degree sign in an
  // unused temperature label. Never guess the encoding of a data row.
  function legacyTrends(data) {
    const end = data.subarray(0, 8192).findIndex((byte) => byte === 10 || byte === 13);
    if (end <= 0) return;
    const header = new TextDecoder("windows-1252").decode(data.subarray(0, end));
    if (!/°[CF]\b/i.test(header) || !/^[\t -~]+$/.test(header.replace(/°[CF]\b/gi, ""))) return;
    try {
      if (open(header).format.source === "trends")
        return header + new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(end));
    } catch {
      // Keep the original encoding error for damaged headers or unreadable rows.
    }
  }

  function decode(data, allowTrends = false) {
    if (data[0] === 0x50 && data[1] === 0x4b && data[2] === 0x03 && data[3] === 0x04) {
      throw new Error("This is a ZIP archive. Choose the sleep CSV inside it.");
    }
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(data);
    } catch {
      const text = allowTrends && legacyTrends(data);
      if (text) return text;
      throw new Error("This file is not UTF-8 text. Choose the original CSV, before any spreadsheet saved it.");
    }
  }

  // The right separator is the one that gives a known header.
  function open(text, timeline, membershipOnly) {
    // A sleep file inside a ZIP must match the Oura export schema. Do not
    // reinterpret an unrelated sleep.csv as a watch template or viewer file.
    const required = membershipOnly
      ? Object.values(FORMATS.find((format) => format.source === "membership").required)
      : null;
    for (const delimiter of [";", ",", "\t"]) {
      const records = split(text, delimiter);
      let header;
      try {
        header = (records.next().value ?? []).map((cell) => cell.trim().toLowerCase());
      } catch {
        continue;
      }
      trimPadding(header);
      if (required && !required.every((name) => header.includes(name))) continue;
      if (header.length === 2 && header.includes("day") && header.includes("sleep_minutes"))
        throw new Error(
          "This is a comparison template. Open your Oura export first, then choose Compare with another device and Open filled CSV.",
        );
      // Older Trends exports used "Time" instead of "Duration". Resolve the aliases
      // before duplicate detection, and still require each row to prove its units.
      if (header.includes("date")) {
        header = header.map((name) => name.replace(/^(total|deep|light|rem) sleep time$/, "$1 sleep duration"));
      }
      for (const format of FORMATS) {
        if (!Object.values(format.required).every((name) => header.includes(name))) continue;
        const columns = {};
        const extra = format.source === "membership" ? timeline?.columns : null;
        for (const [key, name] of Object.entries({ ...format.required, ...format.optional, ...extra })) {
          const index = header.indexOf(name);
          if (index !== header.lastIndexOf(name)) {
            if (format.source === "trends" && key in trendDetails) {
              // No copy of a repeated header takes precedence.
              columns[key] = -1;
              continue;
            }
            throw new Error("This CSV repeats a column name. Choose the original file.");
          }
          if (index >= 0) columns[key] = index;
        }
        // Selected viewer CSVs can omit either measure. Other dashboard
        // exports still need both headers to distinguish them from templates.
        if (format.source === "dashboard" && columns.provenance == null && (columns.deep == null || columns.hrv == null))
          continue;
        return { format, columns, width: header.length, records, delimiter };
      }
      if (header.includes("day") && header.includes("viewer_source") && !header.includes("sleep_minutes"))
        throw new Error("To reopen these nights, export the CSV again and include Time asleep.");
      if (header.includes("date") && header.includes("total sleep duration")) {
        throw new Error(
          "This trends file has no unit for its sleep durations. " +
            "It needs the Bedtime Start, Bedtime End and Total Bedtime columns to confirm them.",
        );
      }
    }
    if (membershipOnly)
      throw new Error(
        "The sleep CSV needs the Oura columns day, type and total_sleep_duration. Choose the original Oura export or its sleepmodel.csv.",
      );
    throw new Error(UNSUPPORTED);
  }

  // One array of cells per line. A quote only has a meaning at the start of a cell, as in Python's csv module.
  function* split(text, delimiter) {
    const stop = new RegExp("[" + delimiter + "\r\n]", "g");
    let cells = [];
    let at = 0;
    while (true) {
      let value = "";
      if (text[at] === '"') {
        let from = at + 1;
        while (true) {
          const quote = text.indexOf('"', from);
          if (quote < 0) throw new Error(MALFORMED);
          value += text.slice(from, quote);
          at = quote + 1;
          if (text[at] !== '"') break;
          value += '"';
          from = at + 1;
        }
      } else {
        stop.lastIndex = at;
        const end = stop.exec(text)?.index ?? text.length;
        value = text.slice(at, end);
        at = end;
      }
      cells.push(value);
      const next = text[at];
      if (next === delimiter) {
        if (cells.length >= MAX_COLUMNS) throw new Error(MALFORMED);
        at += 1;
        continue;
      }
      if (next !== undefined && next !== "\r" && next !== "\n") throw new Error(MALFORMED);
      // Blank lines are left out, including the empty one between a carriage return and its line feed.
      if (cells.some((cell) => cell.trim() !== "")) yield cells;
      cells = [];
      at += 1;
      if (at >= text.length) return;
    }
  }

  function present(cell) {
    const value = cell.trim();
    return ["", "null", "none"].includes(value.toLowerCase()) ? null : value;
  }

  function holdsNight(row, source) {
    // A type that is missing or unknown could be a main sleep, so its row is counted as unreadable later.
    if (source === "membership") return !OTHER_SLEEP.includes(row.type?.toLowerCase());
    // Both daily files keep a row for a day without a night. Nothing was lost there.
    return ["sleep", "deep", "hrv", "low", "avgHr", "inBed", "start", "end", "fromClock", "toClock", ...Object.keys(stageColumns), ...Object.keys(dailyColumns)]
      .some((name) => row[name] != null && (source !== "trends" || !(name in trendDetails)));
  }

  function measure(row, source, delimiter) {
    // A comma inside a value from a comma-separated file survived split()
    // because it was quoted. Calc writes minutes and readings this way.
    const amount = (value) => number(value, source === "dashboard" || delimiter !== ",");
    // Oura writes whole seconds. A fraction there would be another unit or a thousands separator.
    const seconds = (value) => {
      // Whole seconds round to 0, 1, 2 or 4 places in our CSV. A third place
      // can mean a thousands separator after a spreadsheet saves the file.
      if (row.provenance && !/^\d+(?:[.,](?:\d{1,2}|\d{4}))?$/.test(value)) return null;
      const n = source === "membership" ? whole(value, delimiter) : amount(value);
      if (n === null) return null;
      if (source === "dashboard") return Math.round(n * 60);
      return Number.isInteger(n) ? n : null;
    };
    const known = source !== "membership" || row.type?.toLowerCase() === "long_sleep";
    const total = known ? seconds(row.sleep) : null;
    // Oura only confirms a sleep with time asleep in it, so a zero is a missing measurement.
    const sleep = total > 0 && total <= DAY_SECONDS ? total : null;
    // Use the recorded duration even when local clock labels are unavailable.
    // Never fill it by subtracting the displayed times.
    const inBed = seconds(row.inBed);
    const start = instant(row.start), end = instant(row.end);
    // Membership timestamps include UTC offsets. A CSV saved by this viewer
    // keeps the validated minutes, but only local clock labels.
    const checked = source === "membership" ? provesSeconds({ sleep, inBed, start, end })
      : source === "trends" || row.provenance === "oura" || row.provenance === "demo";
    const deep = seconds(row.deep);
    const stages = {};
    // Never infer a missing stage from the rest. Apple Core and Oura light
    // are different measurements, even when the column units agree.
    const kind = row.provenance === "apple-health" ? "core" : "light";
    for (const key of [kind, "rem"]) {
      const value = seconds(row[key]);
      if (value != null && sleep != null && value <= sleep) stages[key] = value;
      else if (source === "trends" && row[key] != null) stages[key] = null;
    }
    const reading = (value, max, spreadsheet = row.provenance) => {
      // Some spreadsheets strip the last zero from 47,1250. Accept that
      // decimal only when the grouped integer is outside this field's range.
      if (spreadsheet && /^\d{1,15}[.,]\d{3}$/.test(value))
        return Number(value.replace(/[.,]/, "")) > max ? Number(value.replace(",", ".")) : null;
      return amount(value);
    };
    const hrv = reading(row.hrv, 1000);
    const low = reading(row.low, 300);
    // Keep the exported average separate from the minimum and the sampled
    // series. A missing column is normal. A bad reading needs a warning.
    const avgHr = reading(row.avgHr, 300, row.provenance || (source === "trends" && delimiter !== ","));
    const daily = {};
    if (row.provenance === "oura" || row.provenance === "demo") {
      for (const key of Object.keys(dailyColumns)) {
        // These columns already belong to the night. In particular, do not shift steps twice.
        let value = row[key];
        if ((key === "steps" || key === "burn") && /^[1-9]\d{0,2}(?:[ \u00a0\u202f]\d{3})+$/.test(value))
          value = value.replace(/[ \u00a0\u202f]/g, "");
        const n = /^\d{1,15}$/.test(value) ? Number(value) : null;
        if (Number.isSafeInteger(n) && (key === "steps" || key === "burn" ? n >= 0 : n >= 1 && n <= 100)) daily[key] = n;
      }
    }
    return {
      daily,
      stages,
      id: row.id ?? "",
      day: isoDay(row.day),
      sleep,
      deep: deep !== null && sleep !== null && deep <= sleep ? deep : null,
      hrv: hrv >= 0.01 && hrv <= 1000 ? hrv : null,
      low: low >= 1 && low <= 300 ? low : null,
      avgHr: row.avgHr == null || row.provenance === "apple-health" ? undefined
        : avgHr >= 1 && avgHr <= 300 ? avgHr : null,
      inBed: row.inBed == null || row.provenance === "apple-health" ? undefined
        : checked && sleep && inBed >= sleep && inBed <= DAY_SECONDS ? inBed : null,
      start, end,
      bed: row.provenance ? parseClock(row.fromClock) : null,
      wake: row.provenance ? parseClock(row.toClock) : null,
    };
  }

  // Three digits after a comma could also mean thousands.
  function number(value, decimalComma) {
    if (value === null || value === undefined) return null;
    if (/^\d{1,15}(?:\.\d+)?$/.test(value)) return Number(value);
    if (decimalComma && /^\d{1,15},(?:\d{1,2}|\d{4,})$/.test(value)) return Number(value.replace(",", "."));
    return null;
  }

  const midnightUTC = day => Date.parse(day + "T00:00:00Z");

  function isoDay(value) {
    const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
    if (!parts || parts[1] < "2000" || parts[1] > "2100") return null;
    const date = new Date(midnightUTC(value));
    // February 30 either fails to parse or moves to March.
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? value : null;
  }

  // The clock shown in the text, its UTC offset in minutes and the instant in seconds.
  function instant(value) {
    const parts = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?(Z|([+-])(\d{2}):?(\d{2}))$/.exec(
      value ?? "",
    );
    if (!parts || isoDay(parts[1]) === null) return null;
    const [, day, hour, minute, second = "0", , sign, offsetHour = "0", offsetMinute = "0"] = parts;
    const offset = (sign === "-" ? -1 : 1) * (Number(offsetHour) * 60 + Number(offsetMinute));
    if (hour > 23 || minute > 59 || second >= 60 || offsetMinute > 59 || Math.abs(offset) > 14 * 60) return null;
    const clock = Number(hour) * 60 + Number(minute);
    return { day, clock, offset, at: midnightUTC(day) / 1000 + (clock - offset) * 60 + Number(second) };
  }

  function provesSeconds({ sleep, inBed, start, end }) {
    if (inBed == null || !start || !end) return false;
    return sleep <= inBed && Math.abs(end.at - start.at - inBed) <= 1;
  }

  // Two copies can agree on the entire summary but disagree on the optional timeline.
  // Keep the totals in that case. Never splice samples or prefer whichever copy came last.
  function repeated(seen, row, night, source) {
    let key = night?.day;
    if (source === "membership")
      key = row.id ? "id " + row.id : night && JSON.stringify([row.day, row.start, row.end]);
    if (!key) return false;
    if (!seen.has(key)) {
      // Each date normally occurs once. Serialize only on a collision,
      // especially when a night also has a full set of pulse readings.
      seen.set(key, night);
      return false;
    }
    const previous = seen.get(key);
    // Preserve the night when copies disagree only on these optional fields.
    // A third copy cannot resolve a disputed value.
    if (source === "membership" && previous && night) {
      for (const key of ["avgHr", "inBed"]) if (previous[key] !== night[key]) previous[key] = night[key] = null;
    }
    if (source === "trends" && previous && night) {
      if (previous.avgHr !== night.avgHr) previous.avgHr = night.avgHr = null;
      // Make conflicting values stay blank across any number of copies.
      for (const key of ["light", "rem"]) {
        if (previous.stages[key] !== night.stages[key]) previous.stages[key] = null;
      }
      night.stages = previous.stages;
    }
    if (previous?.trace !== undefined && night?.trace !== undefined) {
      const { trace: first, ...left } = previous;
      const { trace: second, ...right } = night;
      if (JSON.stringify(left) === JSON.stringify(right)) {
        // Disagreement about movement alone must not hide stages, pulse or HRV.
        if ((first?.phases || first?.pulse || first?.variability) && second && !second.error &&
            JSON.stringify(first.movement) !== JSON.stringify(second.movement)) {
          first.movement = second.movement = false;
        }
        if (JSON.stringify(first) !== JSON.stringify(second)) previous.trace = { error: "conflict" };
        return true;
      }
    } else if (JSON.stringify(previous) === JSON.stringify(night)) return true;
    const error = new Error("This file has two different versions of the same night. Choose a single original CSV.");
    throw Object.assign(error, { code: "NIGHT_CONFLICT" });
  }

  // Longest sleep first, then the identifier, like the main session everywhere else in this project.
  function ranksBefore(night, other) {
    return night.sleep !== other.sleep ? night.sleep > other.sleep : night.id < other.id;
  }

  // A reversed window, a whole day in bed or more time asleep than in
  // bed means at least one endpoint cannot be trusted.
  function plausibleWindow(start, end, sleep) {
    if (!start || !end) return true;
    const window = end.at - start.at;
    return window > 0 && window < DAY_SECONDS && window + 1 >= sleep;
  }

  function finish(nights) {
    const moments = nights.flatMap(({ start, end }) => [start, end]).filter(Boolean);
    // Times converted to UTC look like a stay in London. A zero offset is only a local time when the file
    // also has other offsets, or when this device is at UTC on that date too.
    const local = moments.some(({ offset }) => offset !== 0);
    let hiddenClocks = false;
    const clock = (moment) => {
      if (!moment) return null;
      if (local || new Date(moment.at * 1000).getTimezoneOffset() === 0) return moment.clock;
      hiddenClocks = true;
      return null;
    };
    const results = nights
      .sort((a, b) => (a.day < b.day ? -1 : 1))
      .map(({ day, sleep, deep, hrv, low, avgHr, inBed, start, end, bed: localBed, wake: localWake, daily, stages }) => {
        const plausible = plausibleWindow(start, end, sleep);
        const [bed, wake] = plausible ? [clock(start), clock(end)] : [null, null];
        return { day, sleep, deep, hrv, low, bed: localBed ?? bed, wake: localWake ?? wake,
          ...(avgHr != null ? { avgHr } : {}), ...(inBed != null ? { inBed } : {}), ...stages, ...daily };
      });
    return hiddenClocks ? { nights: results, hiddenClocks } : { nights: results };
  }

  function parseClock(value) {
    if (!value) return null;
    const ampm = /^(0?[1-9]|1[0-2]):([0-5]\d)(?::00)?[ \u00a0\u202f]+(am|pm)$/i.exec(value);
    if (ampm) {
      const hour = Number(ampm[1]) % 12 + (ampm[3].toLowerCase() === "pm" ? 12 : 0);
      return hour * 60 + Number(ampm[2]);
    }
    const match = /^([01]?\d|2[0-3]):([0-5]\d)(?::00)?$/.exec(value);
    if (!match) throw new Error("Use HH:MM for clock times, for example 07:05. Reopen the original CSV if a spreadsheet changed them.");
    return Number(match[1]) * 60 + Number(match[2]);
  }

  // Omit unchecked readings rather than writing empty columns for them. Keep
  // the source on every row, even for a single measure from a demo or a watch.
  const nightlyColumns = {
    sleep: "sleep_minutes",
    deep: "deep_minutes",
    hrv: "hrv_ms",
    low: "lowest_hr_bpm",
    bed: "start_hh_mm",
    wake: "end_hh_mm",
  };

  function selectionCSV({ source, keys, rows }, decimalComma = false) {
    const delimiter = decimalComma ? ";" : ",";
    const pad = (n) => String(Math.floor(n)).padStart(2, "0");
    const fields = { day: "day", ...nightlyColumns, avgHr: "average_hr_bpm", inBed: "time_in_bed_minutes", source: "viewer_source", ...dailyColumns, ...stageColumns };
    const columns = Object.keys(fields).filter((key) => key === "day" || key === "source" || keys.includes(key));

    function cell(row, key) {
      if (key === "source") return source;
      const value = row[key];
      if (value == null) return "";
      if (key === "day") return value;
      if (key === "bed" || key === "wake") return pad(value / 60) + ":" + pad(value % 60);
      // Four decimals of a minute preserve each whole second on reimport.
      const duration = key === "sleep" || key === "deep" || key === "inBed" || key in stageColumns;
      const n = duration ? Number((value / 60).toFixed(4)) : value;
      if (!decimalComma) return String(n);
      // 47,125 could mean thousands. The fourth digit makes the unit clear.
      return String(n).replace(/\.\d{3}$/, "$&0").replace(".", ",");
    }

    const header = columns.map((key) => fields[key]).join(delimiter);
    const lines = rows.map((row) => columns.map((key) => cell(row, key)).join(delimiter));
    return [header, ...lines.sort()].join("\n") + "\n";
  }

  // Keep the original full-year columns even when a measure has no readings.
  function csv(model, year) {
    const source = model.demo ? "demo" : model.apple ? "apple-health" : model.manual ? "manual" : "oura";
    const rows = model.byYear.get(year);
    const extra = ["avgHr", "inBed", ...Object.keys(dailyColumns)].filter((key) => !model.apple && rows.some((row) => row[key] != null));
    const stages = Object.keys(stageColumns).filter((key) => rows.some((row) => row[key] != null));
    return selectionCSV({ source, rows, keys: [...Object.keys(nightlyColumns), ...extra, ...stages] });
  }

  // The daily files next to the sleep file: dailysleep.csv, dailyreadiness.csv and dailyactivity.csv.
  // Only the date and the columns below are read. The time without the ring is in seconds.
  const MAX_DAILY_ROWS = 40000;
  const DAILY = new Map([
    ["sleepScore", { day: "day", value: "score" }],
    ["readiness", { day: "day", value: "score" }],
    ["steps", { day: "day", value: "steps", unworn: "non_wear_time" }],
  ]);

  // Night comparisons associate the previous day's activity with the following sleep.
  // A standalone daily table instead preserves the source dates, even without a night.
  async function daily(blob, kind) {
    const series = await readDaily(blob, kind, null);
    return series[kind];
  }

  // Only read optional measures on request, in the same pass as their daily file.
  const activity = (blob) => readDaily(blob, "steps", null, { includeBurn: true });

  async function dayTable(blob, kind, options) {
    const days = new Set();
    const series = await readDaily(blob, kind, days, options);
    return { series, days };
  }

  async function readDaily(blob, kind, days, { includeBurn, includeTemperature } = {}) {
    let names = DAILY.get(kind);
    if (days && kind === "stress") names = { day: "day", value: "stress_high", recovery: "recovery_high" };
    if (days && kind === "spo2") names = { day: "day", value: "spo2_percentage" };
    if (!names) throw new Error("Choose sleepScore, readiness or steps.");
    checkCSV(blob);
    if (days && kind === "steps") names = { ...names, activityScore: "score" };
    if (kind === "steps" && includeBurn) names = { ...names, burn: "active_calories" };
    if (kind === "readiness" && includeTemperature) names = { ...names, temp: "temperature_deviation" };
    const { columns, width, records, delimiter } = openDaily(decode(await bytes(blob)), names);
    const series = {};
    const fields = [];
    for (const [field, index] of Object.entries(columns)) {
      if (field === "day" || field === "unworn") continue;
      const key = field === "value" ? kind : field;
      const data = { values: new Map(), skipped: 0, conflicts: 0 };
      series[key] = data;
      fields.push({ key, index, data, disputed: new Set() });
    }
    const off = new Set();
    // Explain gaps on activity dates only. The shifted series used by
    // sleep reports must never carry this list of dates.
    const gaps = days && series.steps ? {
      blank: new Set(), zero: new Set(), invalid: new Set(), unplaced: 0,
    } : null;
    let rows = 0;
    for (const cells of records) {
      rows += 1;
      if (rows > MAX_DAILY_ROWS)
        throw new Error("This daily CSV has more than 40,000 rows. Choose the original file.");
      // A split number like 12,000 in a comma-delimited file could shift the later columns.
      if (delimiter !== "," || fields.every(({ index }) => index === width - 1))
        trimPadding(cells, width);
      const day = isoDay(cells[columns.day]?.trim());
      if (day && cells.length === width) days?.add(day);
      const date = !days && day && kind === "steps" ? nextDay(day) : day;
      // Wear time applies even when this row has no usable activity values.
      const unworn = kind === "steps" && cells.length === width
        ? nonWear(present(cells[columns.unworn] ?? ""), delimiter) : NaN;
      if (date && unworn >= DAY_SECONDS) off.add(date);
      for (const { key, index, data, disputed } of fields) {
        const value = cells.length === width ? dailyValue(cells[index], delimiter, key, unworn) : NaN;
        if (gaps && key === "steps") {
          if (!date || cells.length !== width) gaps.unplaced++;
          else if (value === null && present(cells[index]) === null) gaps.blank.add(date);
          else if (Number.isNaN(value)) {
            const zero = whole(present(cells[index]), delimiter) === 0;
            (zero ? gaps.zero : gaps.invalid).add(date);
          }
        }
        if (value === null) continue;
        if (Number.isNaN(value) || !date) {
          data.skipped += 1;
        } else if (data.values.has(date) && data.values.get(date) !== value) {
          // A third copy cannot resolve a conflict, even if it matches the first.
          disputed.add(date);
        } else {
          data.values.set(date, value);
        }
      }
    }
    for (const { key, data, disputed } of fields) {
      // One row cannot establish activity on a date also marked as fully unworn.
      if ((key === "steps" || key === "burn") && off.size) {
        for (const date of off) if (data.values.has(date)) disputed.add(date);
        if (days) data.offDays = off.size;
      }
      for (const date of disputed) data.values.delete(date);
      data.conflicts = disputed.size;
      if (key === "steps" && gaps) {
        // A usable copy wins over a blank, invalid or unconfirmed zero.
        // Otherwise a date may legitimately appear under several headings.
        for (const set of [gaps.blank, gaps.zero, gaps.invalid])
          for (const date of set) if (data.values.has(date)) set.delete(date);
        data.gaps = { ...gaps, off, conflict: disputed };
      }
      // Keep Oura's scores, including on days without step counts. Flag only
      // the dates that still have a score after resolving repeated rows.
      if (key === "activityScore" && off.size) {
        const kept = new Set([...off].filter(date => data.values.has(date)));
        if (kept.size) data.unworn = kept;
      }
    }
    return series;
  }

  function openDaily(text, names) {
    for (const delimiter of [";", ",", "\t"]) {
      const records = split(text, delimiter);
      let header;
      try {
        header = (records.next().value ?? []).map((cell) => cell.trim().toLowerCase());
      } catch {
        continue;
      }
      trimPadding(header);
      if (!header.includes(names.day) || !Object.entries(names).some(([key, name]) =>
        key !== "day" && key !== "unworn" && header.includes(name))) continue;
      const columns = {};
      for (const [key, name] of Object.entries(names)) {
        const index = header.indexOf(name);
        if (index !== header.lastIndexOf(name)) {
          throw new Error("This CSV repeats a column name. Choose the original file.");
        }
        if (index >= 0) columns[key] = index;
      }
      return { columns, width: header.length, records, delimiter };
    }
    throw new Error("This is not the expected daily CSV. Choose the original file from Oura's App Data folder.");
  }

  // A reading, null for no reading, or NaN for an unusable row.
  function dailyValue(cell, delimiter, kind, unworn) {
    const text = present(cell);
    if (text === null) return null;
    if (kind === "stress" || kind === "recovery") {
      const seconds = whole(text, delimiter);
      return seconds <= DAY_SECONDS ? seconds : NaN;
    }
    if (kind === "spo2") {
      // Accept only the average, never a neighbouring field or a fraction.
      const match = /^\{\s*(?:"average"|'average')\s*:\s*(\d+(?:\.\d+)?|null|None)\s*\}$/.exec(text);
      const raw = match ? present(match[1]) : text;
      if (raw === null) return null;
      const percent = number(raw, delimiter !== ",");
      return percent > 1 && percent <= 100 ? percent : NaN;
    }
    // Deviation from baseline is a signed decimal in °C. Zero is a reading.
    if (kind === "temp") {
      if (!/^[+-]?\d+(?:[.,]\d+)?$/.test(text) || (delimiter === "," && text.includes(","))) return NaN;
      if (text.replace(/\D/g, "").length > 15) return NaN;
      return Number(text.replace(",", "."));
    }
    const value = whole(text, delimiter);
    // Oura scores start at 1, so a zero is a missing measurement.
    if (kind !== "steps" && kind !== "burn") return value === 0 ? null : value <= 100 ? value : NaN;
    if (Number.isNaN(value)) return NaN;
    if (unworn >= DAY_SECONDS) return null;
    // A zero may mean that the ring stayed off. Require evidence of wear.
    return value > 0 || unworn >= 0 ? value : NaN;
  }

  function nonWear(text, delimiter) {
    // Even the whole seconds establish a day off. Never use a fractional
    // or ambiguous shorter duration to turn a missing step count into zero.
    const parts = /^(\d{1,15})([.,])\d+$/.exec(text ?? "");
    if (parts && (parts[2] === "." || delimiter !== ",") && Number(parts[1]) >= DAY_SECONDS)
      return DAY_SECONDS;
    return whole(text, delimiter);
  }

  // Three digits after a separator could be thousands: 12.000 must not become 12 steps.
  function whole(text, delimiter) {
    const n = number(text, delimiter !== ",");
    return Number.isInteger(n) && !/[.,]\d{3}$/.test(text) ? n : NaN;
  }

  function nextDay(day) {
    return isoDay(new Date(midnightUTC(day) + DAY_SECONDS * 1000).toISOString().slice(0, 10));
  }

  // Keep the two-column Streamlit template separate from formats that can
  // open a report. A watch must never be mistaken for a second Oura history.
  const MAX_DEVICE_ROWS = 20000;
  function deviceTemplate(model, year) {
    let dates = [...model.days.keys()].sort();
    const span = Date.parse(dates.at(-1)) - Date.parse(dates[0]);
    if (span >= MAX_DEVICE_ROWS * DAY_SECONDS * 1000)
      dates = dates.filter((day) => day.startsWith(year + "-"));
    const lines = ["day,sleep_minutes"];
    for (let day = dates[0]; day; day = nextDay(day)) {
      lines.push(day + ",");
      if (day === dates.at(-1)) break;
    }
    return lines.join("\n") + "\n";
  }

  async function device(file) {
    const fail = (code, line = 0) => {
      throw Object.assign(new Error("Cannot compare this CSV."), { code, line });
    };
    if (file.size > 1024 ** 2) fail("SIZE");
    const data = await bytes(file).catch(() => fail("ACCESS"));
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(data);
    } catch {
      fail("ENCODING");
    }
    // One physical line per date. Reject the whole file on the first error so
    // the comparison never silently drops a night or truncates a decimal comma.
    let separator, dateColumn;
    const seen = new Set();
    const nights = [];
    let over24 = false;
    for (const [i, row] of text
      .trimEnd()
      .split(/\r\n?|\n/)
      .entries()) {
      if (!row.trim()) continue;
      separator ??= row.includes(";") ? ";" : ",";
      let cells;
      try {
        cells = split(row, separator)
          .next()
          .value?.map((value) => value.trim());
      } catch {
        if (dateColumn == null) fail("HEADER");
        fail("COLUMNS", i + 1);
      }
      if (!cells) continue;
      if (dateColumn == null) {
        const names = cells.map((value) => value.toLowerCase());
        if (names[0] === "day,sleep_minutes" && names.slice(1).every((v) => !v)) fail("ONE_COLUMN");
        if (names.length !== 2 || !names.includes("day") || !names.includes("sleep_minutes")) fail("HEADER");
        dateColumn = names.indexOf("day");
        continue;
      }
      if (seen.size >= MAX_DEVICE_ROWS) fail("ROWS");
      if (cells.length !== 2) fail("COLUMNS", i + 1);
      const day = isoDay(cells[dateColumn]);
      if (!day) fail("DATE", i + 1);
      if (seen.has(day)) fail("DUPLICATE", i + 1);
      seen.add(day);
      const minutes = cells[1 - dateColumn].replace(",", ".");
      if (!minutes) continue;
      const n = Number(minutes);
      if (!/^\d+(?:\.\d{1,2})?$/.test(minutes) || n < 1 || n > 1440) fail("MINUTES", i + 1);
      if (n > 24) over24 = true;
      nights.push({ day, sleep: Math.round(n * 60) });
    }
    if (dateColumn == null) fail("HEADER");
    if (!nights.length) fail("EMPTY");
    if (!over24) fail("HOURS");
    return nights;
  }

  return { read, csv, selectionCSV, daily, activity, dayTable, device, deviceTemplate, episodes, isoDay, instant, csvRows: split };
})();
