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

  function select(data, start, end, awakeOnly = false) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start) fail("PULSE_RANGE");
    const rows = [];
    let left = data.stats.rows;
    for (const block of data.blocks) {
      const n = Math.min(left, blockSize);
      left -= n;
      for (let i = 0; i < n; i++) {
        const at = block.times[i];
        if (at < start || at >= end) continue;
        const id = block.labels[i];
        if (awakeOnly && sources[id] !== "awake") continue;
        if (rows.length >= 150000) fail("PULSE_SHORTEN");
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

  // Only rows explicitly tagged awake. Collapse exact copies first. If Oura
  // gives different awake rates for one instant, none of them gets a vote.
  function trend(data, timeline, from, to, start, end, unit) {
    const { rows: samples, copies, repeated } = select(data, start, end, true);
    const daily = new Map();
    let readings = 0;
    for (const row of samples) {
      const date = timeline.local(row.at).time.slice(0, 10);
      if (!daily.has(date)) daily.set(date, { rates: [], conflicts: 0 });
      const item = daily.get(date);
      if (row.same) {
        if (row.at !== item.lastConflict) item.conflicts++;
        item.lastConflict = row.at;
      } else {
        item.rates.push(row.bpm);
        readings++;
      }
    }

    // Use civil dates even on a 23- or 25-hour day. Clip the first and last
    // groups to the selection, including empty dates between measurements.
    const groups = [];
    let days = 0, totalDays = 0, group;
    const finish = Date.parse(to);
    for (let ms = Date.parse(from); ms <= finish; ms += 86400000) {
      const day = new Date(ms);
      const date = day.toISOString().slice(0, 10);
      totalDays++;
      if (!group || unit === "day" || (unit === "week" ? day.getUTCDay() === 1 : day.getUTCDate() === 1)) {
        group = { from: date, size: 0, days: 0, readings: 0, conflicts: 0, means: [], lows: [], highs: [] };
        groups.push(group);
      }
      group.to = date;
      group.size++;
      const item = daily.get(date);
      if (!item) continue;
      group.conflicts += item.conflicts;
      const { rates } = item;
      if (!rates.length) continue;
      days++;
      group.days++;
      group.readings += rates.length;
      const median = sortAndMedian(rates);
      group.means.push(average(rates));
      group.lows.push(rates[0]);
      group.highs.push(rates.at(-1));
      if (unit === "day") group.median = median;
    }
    // A dense day has the same weight as any other measured day.
    const rows = groups.map(({ means, lows, highs, ...row }) => {
      row.bpm = average(means);
      row.median = unit === "day" ? row.median ?? null : sortAndMedian(means);
      row.low = row.days ? Math.min(...lows) : null;
      row.high = row.days ? Math.max(...highs) : null;
      if (unit !== "day") {
        row.meanLow = average(lows);
        row.medianLow = sortAndMedian(lows);
        row.meanHigh = average(highs);
        row.medianHigh = sortAndMedian(highs);
      }
      return row;
    });
    return { unit, rows, copies, repeated, readings, days, totalDays, start, end, zone: timeline.name };
  }

  function average(values) {
    return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  }

  function sortAndMedian(values) {
    if (!values.length) return null;
    values.sort((a, b) => a - b);
    const k = Math.floor(values.length / 2);
    return values.length % 2 ? values[k] : (values[k - 1] + values[k]) / 2;
  }

  function trendCsv(summary, separator = ",") {
    const daily = summary.unit === "day";
    const bounds = ["awake", summary.zone, clock(summary.start) + "Z", clock(summary.end) + "Z"];
    const labels = daily
      ? ["date", "readings", "conflicting_instants", "mean_bpm", "median_bpm", "lowest_bpm", "highest_bpm"]
      : ["from", "through", "days_measured", "days_in_range", "readings", "conflicting_instants",
        "mean_of_daily_means_bpm", "median_of_daily_means_bpm", "lowest_bpm", "highest_bpm",
        "mean_daily_low_bpm", "median_daily_low_bpm", "mean_daily_high_bpm", "median_daily_high_bpm"];
    const number = n => {
      if (n == null) return "";
      const value = String(Number(n.toFixed(6)));
      return separator === ";" ? value.replace(".", ",") : value;
    };
    const lines = [[...labels, "source", "time_zone", "selection_start_utc", "selection_end_utc_exclusive"].join(separator)];
    for (const row of summary.rows) {
      const values = [row.bpm, row.median, row.low, row.high];
      if (!daily) values.push(row.meanLow, row.medianLow, row.meanHigh, row.medianHigh);
      const dates = daily ? [row.from] : [row.from, row.to, row.days, row.size];
      lines.push([...dates, row.readings, row.conflicts,
        ...values.map(number), ...bounds].join(separator));
    }
    return lines.join("\r\n") + "\r\n";
  }
  return { read, zone, select, csv, clock, trend, trendCsv };
};
