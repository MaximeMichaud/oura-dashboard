// Timestamped samples in Oura's heartrate CSV. Do not infer a cadence, remove
// sleep, or treat any source label as evidence of what the wearer was doing.
export const OuraPulse = (() => {
  const sources = ["awake", "workout", "rest", "sleep", "live", "session"];
  const second = 1000000, minute = 60 * second, day = 1440 * minute;
  const blockSize = 16384;

  function fail(code) {
    throw Object.assign(new Error(code), { code });
  }

  // Integer microseconds preserve the instant through parsing, sorting and CSV.
  // Limit the accepted grammar so a bare clock never uses the computer's zone.
  const iso = /^(20\d\d|2100)-(\d\d)-(\d\d)[T ]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,6}))?)?(Z|([+-])(\d\d):?(\d\d))$/;
  function instant(value) {
    const m = iso.exec(value);
    if (!m) return null;
    const [, y, month, d, h, min, s = 0, fraction = "", , sign, hh = 0, mm = 0] = m;
    const offset = Number(hh) * 60 + Number(mm);
    if (offset > 840 || mm > 59 || (sign === "-" && !offset)) return null;
    const date = Date.UTC(+y, month - 1, +d, +h, +min, +s);
    const check = new Date(date);
    if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== +d) return null;
    return date * 1000 + Number(fraction.padEnd(6, "0")) - (sign === "-" ? -offset : offset) * minute;
  }

  function headings(line, csvRows) {
    for (const sep of [";", ",", "\t"]) {
      let cells;
      try {
        cells = csvRows(line, sep).next().value?.map(c => c.trim().toLowerCase());
      } catch {
        continue;
      }
      if (!cells || cells.length > 64) continue;
      const fields = ["timestamp", "bpm", "source"];
      if (fields.every(key => cells.includes(key) && cells.indexOf(key) === cells.lastIndexOf(key))) {
        const [time, rate, source] = fields.map(key => cells.indexOf(key));
        return { sep, width: cells.length, time, rate, source };
      }
    }
    fail("PULSE_HEADER");
  }

  // A ZIP member can span millions of lines. Retain only numeric columns in
  // fixed-size blocks, not references into decoded CSV text or raw source names.
  async function read(file, { archive, records, signal, progress }) {
    const members = await archive.pulseFiles(file);
    const blocks = [];
    const stats = { parts: members.count, numbered: members.numbered, rows: 0, layout: 0, time: 0, rate: 0, other: 0 };
    const labels = new Map(sources.map((value, i) => [value, i]));
    let first = Infinity, last = -Infinity, processed = 0;

    function append(at, bpm, label) {
      if (stats.rows >= 4000000) fail("PULSE_SIZE");
      const i = stats.rows % blockSize;
      if (i === 0) blocks.push({ times: new Float64Array(blockSize), rates: new Uint16Array(blockSize), labels: new Uint8Array(blockSize) });
      const block = blocks.at(-1);
      // Preserve distinct unknown labels for duplicate detection, but never
      // print unknown file text or write it to a spreadsheet.
      if (!labels.has(label)) {
        if (labels.size >= 256 || label.length > 128) fail("PULSE_SOURCE");
        labels.set(label, labels.size);
      }
      const id = labels.get(label);
      if (id >= sources.length) stats.other++;
      block.times[i] = at;
      block.rates[i] = bpm;
      block.labels[i] = id;
      stats.rows++;
      first = Math.min(first, at);
      last = Math.max(last, at);
    }

    for (let part = 0; part < members.count; part++) {
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let tail = "", header;
      function line(text) {
        if (text.length > 16384) fail("PULSE_LAYOUT");
        if (!text.trim()) return;
        if (!header) {
          header = headings(text, records.csvRows);
          return;
        }
        // The three columns are single-line fields. Decline a broken quoted
        // record rather than treating a continuation line as a new sample.
        let fields;
        if (text.includes('"')) {
          try {
            fields = records.csvRows(text, header.sep).next().value;
          } catch {
            fail("PULSE_LAYOUT");
          }
        } else fields = text.split(header.sep);
        if (fields?.length !== header.width) { stats.layout++; return; }
        const at = instant(fields[header.time].trim());
        if (at === null) { stats.time++; return; }
        const rate = fields[header.rate].trim();
        if (!/^\d{1,5}$/.test(rate) || !Number(rate) || +rate > 65535) { stats.rate++; return; }
        append(at, Number(rate), fields[header.source].trim());
      }
      function decode(bytes) {
        let text;
        try {
          text = tail + decoder.decode(bytes, { stream: bytes !== undefined });
        } catch {
          fail("PULSE_ENCODING");
        }
        let from = 0;
        for (const sep of text.matchAll(/[\r\n]/g)) {
          if (sep.index > from) line(text.slice(from, sep.index));
          from = sep.index + 1;
        }
        tail = text.slice(from);
        if (tail.length > 16384) fail("PULSE_LAYOUT");
      }
      await members.read(part, (bytes) => {
        decode(bytes);
        processed += bytes.length;
        progress?.(processed, members.size);
      }, signal);
      decode();
      line(tail);
      if (!header) fail("PULSE_HEADER");
    }
    if (!stats.rows) throw Object.assign(new Error("PULSE_EMPTY"), { code: "PULSE_EMPTY", stats });
    return { stats, first, last, blocks };
  }

  function pad(n) { return String(n).padStart(2, "0"); }
  function offsetText(offset) {
    const n = Math.abs(offset);
    return (offset < 0 ? "-" : "+") + pad(Math.floor(n / 60)) + ":" + pad(n % 60);
  }
  function clock(at) {
    const base = new Date(Math.floor(at / 1000)).toISOString().slice(0, 19);
    const fraction = String(at % second).padStart(6, "0").replace(/0+$/, "");
    return base + (fraction ? "." + fraction : "");
  }

  function zone(name) {
    let format;
    try {
      format = new Intl.DateTimeFormat("en-US", { timeZone: name, timeZoneName: "longOffset" });
    } catch {
      fail("PULSE_ZONE");
    }
    function offsetAt(at) {
      if (name === "UTC") return 0;
      const end = format.format(Math.floor(at / 1000)).split(" ").at(-1);
      if (end === "GMT") return 0;
      const match = /^GMT([+-])(\d\d):(\d\d)$/.exec(end);
      if (!match) fail("PULSE_ZONE");
      return (match[1] === "+" ? 1 : -1) * (60 * +match[2] + +match[3]);
    }
    function local(at) {
      const offset = offsetAt(at);
      return { time: clock(at + offset * minute), offset: offsetText(offset) };
    }
    // Try the offsets on both sides of a possible clock change. Round-trip
    // each candidate so a skipped minute is never normalized to a different one.
    function possibilities(wall) {
      const offsets = new Set([offsetAt(wall - day), offsetAt(wall), offsetAt(wall + day)]);
      return [...offsets].map(offset => ({ at: wall - offset * minute, offset }))
        .filter(c => offsetAt(c.at) === c.offset)
        .sort((a, b) => a.at - b.at)
        .map(c => ({ at: c.at, label: "UTC" + offsetText(c.offset) }));
    }
    function edge(date, time, end) {
      const wall = instant(date + "T" + (time || "00:00") + "Z");
      if (wall === null || (time && !/^\d\d:\d\d$/.test(time))) fail("PULSE_DATE");
      if (time) {
        // A chosen last minute includes samples up to its very last microsecond.
        return possibilities(wall).map(c => ({ ...c, at: c.at + (end ? minute : 0) }));
      }
      // A whole day can have 23 or 25 hours. In a zone that skipped midnight
      // (or even a whole date), use the first real minute at or after midnight.
      const midnight = wall + (end ? day : 0);
      for (let i = 0; i <= 1440; i++) {
        const choices = possibilities(midnight + i * minute);
        if (choices.length) return [choices[0]];
      }
      fail("PULSE_DATE");
    }
    return { name, local, edge };
  }

  function select(data, start, end) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start) fail("PULSE_RANGE");
    const rows = [];
    let left = data.stats.rows;
    for (const block of data.blocks) {
      const n = Math.min(left, blockSize);
      left -= n;
      for (let i = 0; i < n; i++) {
        const at = block.times[i];
        if (at < start || at >= end) continue;
        if (rows.length >= 150000) fail("PULSE_SHORTEN");
        const id = block.labels[i];
        rows.push({ at, bpm: block.rates[i], id, source: sources[id] || "other" });
      }
    }
    rows.sort((a, b) => a.at - b.at || a.id - b.id || a.bpm - b.bpm);
    let count = 0, repeated = 0;
    for (const row of rows) {
      const prev = rows[count - 1];
      row.same = row.at === prev?.at;
      if (row.same) {
        if (row.bpm === prev.bpm && row.id === prev.id) continue;
        if (!prev.same) repeated++;
        prev.same = true;
      }
      rows[count++] = row;
    }
    const copies = rows.length - count;
    rows.length = count;
    return { rows, copies, repeated };
  }

  function csv(rows, zone, separator = ",") {
    const lines = [["time_utc", "time_local", "utc_offset", "bpm", "source", "same_instant"].join(separator)];
    for (const row of rows) {
      const { time, offset } = zone.local(row.at);
      lines.push([clock(row.at) + "Z", time, "UTC" + offset, row.bpm, row.source, Number(row.same)].join(separator));
    }
    return lines.join("\r\n") + "\r\n";
  }
  return { read, zone, select, csv, clock };
})();
