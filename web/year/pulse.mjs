// Timestamped samples in Oura's heartrate CSV. Do not infer a cadence, remove
// sleep, or treat any source label as evidence of what the wearer was doing.
export const makePulseReader = ({ instant, zone, clock }) => {
  const sources = ["awake", "workout", "rest", "sleep", "live", "session"];
  const blockSize = 16384;

  function fail(code) {
    throw Object.assign(new Error(code), { code });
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
};
