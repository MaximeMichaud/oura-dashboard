// A single main sleep. Time on the chart is always elapsed time from bedtime.
// Only the UTC range export includes absolute timestamps. Reports omit the series.
export const NightTrace = (() => {
  "use strict";
  const columns = {
    fine: "sleep_phase_30_sec",
    coarse: "sleep_phase_5_min",
    pulse: "heart_rate",
    variability: "hrv",
    movement: "movement_30_sec",
  };

  // Convert to integer microseconds before subtracting absolute times. A
  // fractional bedtime must not push a sample at 23:35:00 into 23:34:59.
  const micros = (instant) => Math.round(instant.at * 1e6);
  const since = (instant, start) => (micros(instant) - micros(start)) / 1e6;

  // Mirror sleep_timeline and sleep_phase_window. Never extend a short
  // sequence or infer stages from the duration fields.
  function sequence(input, step, length, sleep) {
    if (!/^[1234]{1,5760}$/.test(input)) return null;
    const codes = input.slice(0, Math.ceil(length / step));
    if (!/[123]/.test(codes)) return null;
    const stop = codes.length * step;
    const scored = codes.replaceAll("4", "").length * step - (codes.endsWith("4") ? 0 : Math.max(0, stop - length));
    const short = scored + 300 < sleep;
    const early = stop + 300 < length;
    return {
      codes, step, rank: Number(short) * 2 + Number(early),
      excess: scored > sleep + 300, trimmed: codes.length < input.length,
    };
  }

  // Use the Oura file reader's numeric ceiling. In particular, an empty
  // string, a boolean and a missing slot must never turn into zero.
  function amount(input) {
    if (typeof input === "string" && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(input.trim()))
      input = Number(input);
    return Number.isFinite(input) && input >= 0 && input <= 1e9 ? input : null;
  }

  function samples(text, instant, start, length) {
    if (!text || text.length > 131072) return null;
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return null;
    }
    const { timestamp, items } = data ?? {};
    const interval = amount(data?.interval);
    if (!Array.isArray(items) || !items.length || items.length > 2880) return null;
    if (!Number.isInteger(interval) || interval < 1 || interval > 86400) return null;
    const assumed = timestamp == null || timestamp === "";
    const origin = assumed ? start : typeof timestamp === "string" && instant(timestamp);
    if (!origin) return null;

    // A series can begin before or after bedtime. Keep holes in place and
    // exclude the end of the session, even when it falls exactly on a sample.
    const delta = micros(origin) - micros(start);
    const step = interval * 1e6;
    const first = Math.max(0, Math.ceil(-delta / step));
    const stop = Math.min(items.length, Math.ceil((Math.round(length * 1e6) - delta) / step));
    if (first >= stop) return null;
    const values = items.slice(first, stop).map(amount);
    if (!values.some((n) => n != null)) return null;
    const clipped = first + items.length - stop;
    return { offset: (delta + step * first) / 1e6, interval, values, assumed, clipped };
  }

  function read(row, { start, end, sleep }, instant) {
    if (!Object.keys(columns).some((key) => row[key])) return null;
    if (!start || !end) return { error: "bounds" };
    const length = since(end, start);
    if (length <= 0 || length > 86400 || length + 1 < sleep) return { error: "bounds" };
    const fine = sequence(row.fine, 30, length, sleep);
    const coarse = sequence(row.coarse, 300, length, sleep);
    const phases = fine && (!coarse || fine.rank <= coarse.rank) ? fine : coarse;
    const pulse = samples(row.pulse, instant, start, length);
    const variability = samples(row.variability, instant, start, length);
    // One code per 30 seconds in bed. There is no independent timestamp or
    // missing-slot marker. Only align a full series, and mark the start as assumed.
    const codes = row.movement;
    const movement = !codes ? undefined : codes.length === Math.ceil(length / 30) &&
      /^[1234]+$/.test(codes) && { codes, step: 30, assumed: true };
    if (!phases && !pulse && !variability && !movement) return { error: "unreadable" };
    return {
      length,
      startUs: micros(start),
      start: start.clock * 60 + (micros(start) % 60e6) / 1e6,
      startOffset: start.offset,
      endOffset: end.offset,
      phases,
      pulse,
      variability,
      movement,
      unread: [
        ...(!phases && (row.fine || row.coarse) ? ["phases"] : []),
        ...(!pulse && row.pulse ? ["pulse"] : []),
        ...(!variability && row.variability ? ["variability"] : []),
      ],
    };
  }

  function stageAt(trace, second) {
    const { phases, length } = trace;
    if (!phases || !(second >= 0 && second < length)) return null;
    return phases.codes[Math.floor(second / phases.step)] ?? null;
  }

  function runs(trace) {
    const out = [];
    if (!trace.phases) return out;
    const { codes, step } = trace.phases;
    for (let i = 0; i < codes.length; ) {
      const j = i;
      while (i < codes.length && codes[i] === codes[j]) i++;
      out.push({ at: j * step, end: Math.min(i * step, trace.length), stage: codes[j] });
    }
    return out;
  }

  // Count scheduled timestamps in [bedtime, wake), on the grid in the file.
  // Omitting slots at either end and writing explicit nulls mean the same thing.
  function coverage(trace, key) {
    const { offset, interval, values } = trace[key];
    const step = interval * 1e6;
    const first = Math.round(offset * 1e6);
    const total = Math.ceil((Math.round(trace.length * 1e6) - first % step) / step);
    const skipped = Math.floor(first / step);
    const before = skipped + values.findIndex((n) => n != null);
    const after = total - skipped - values.findLastIndex((n) => n != null) - 1;
    const inside = total - before - after - values.filter((n) => n != null).length;
    return { total, before, inside, after };
  }

  // Use the recorded five-minute series. Never replace a missing maximum
  // with the nightly mean or promote a lower sample past an invalid maximum.
  function peakHrv(trace) {
    const series = trace?.variability;
    if (!series || series.interval !== 300) return null;
    const readings = series.values.filter(n => n != null);
    const value = Math.max(...readings);
    if (value < 0.01 || value > 1000) return null;
    return { value, measured: readings.length, total: coverage(trace, "variability").total, assumed: series.assumed };
  }

  function readings(trace, key) {
    if (key === "phases") return runs(trace);
    if (key === "movement") {
      const { codes, step } = trace.movement;
      return Array.from(codes, (code, i) => {
        const at = i * step;
        return { at, end: Math.min(at + step, trace.length), value: Number(code), stage: stageAt(trace, at) };
      });
    }
    const { offset, interval, values } = trace[key];
    return values.map((value, i) => {
      const at = offset + interval * i;
      return { at, value, stage: stageAt(trace, at) };
    });
  }

  // Pick the closest scheduled sample, including a gap. A stage is a
  // half-open interval. A tap in an uncovered tail cannot select an earlier stage.
  function locate(rows, at) {
    const next = rows.findIndex((row) => row.at > at);
    const index = next < 0 ? rows.length - 1 : next - 1;
    if (rows[0].end != null) return index >= 0 && at < rows[index].end ? index : -1;
    if (index < 0 || next < 0) return at === rows.at(-1).at ? rows.length - 1 : -1;
    return at - rows[index].at <= rows[next].at - at ? index : next;
  }

  // Build this file only on request, from the same in-bed slots as the chart.
  // A sleep date is a label for the entire night, including times before midnight.
  function csv(rows, key, utc) {
    const labels = ["", "deep", "light", "rem", "awake"];
    const stages = key === "phases";
    const field = key === "pulse" ? "heart_rate_bpm" : "hrv_ms";
    const columns = stages ? "stage,duration_seconds,check_stages" :
      key === "movement" ? "movement_code,duration_seconds,assumed_start" : field + ",interval_seconds,assumed_start";
    const lines = ["day,elapsed_seconds,local_time," + columns + ",multiple_main_sleeps" + (stages ? "" : ",time_in_bed_seconds") +
      (utc ? ",time_utc,utc_offset_minutes" : "") + (stages ? ",assumed_start" : "")];
    for (const { day, trace, hiddenClocks, check } of rows) {
      const series = trace?.[key];
      if (!series) continue;
      const local = !hiddenClocks && trace.startOffset === trace.endOffset;
      const count = (series.codes ?? series.values).length;
      for (let i = 0; i < count; i++) {
        const at = series.codes ? i * series.step : series.offset + i * series.interval;
        const elapsed = Math.round(at * 1e6);
        const clock = local ? timeOfDay((Math.round(trace.start * 1e6) + elapsed) % 86400e6) : "";
        const value = stages ? labels[series.codes[i]] : (series.codes ?? series.values)[i];
        const duration = series.codes ? Math.min(series.step, (Math.round(trace.length * 1e6) - elapsed) / 1e6) : series.interval;
        const row = [day, elapsed / 1e6, clock, value, duration,
          Number(Boolean(stages ? check : series.assumed)), Number(Boolean(trace.multiple))];
        if (!stages) row.push(trace.length);
        if (utc) row.push(utc(trace.startUs + elapsed) + "Z", local ? trace.startOffset : "");
        // Stage strings have no start of their own. Append the flag to keep
        // the existing column positions in single-night and UTC downloads.
        if (stages) row.push(1);
        lines.push(row.join(","));
      }
    }
    return lines.length > 1 ? lines.join("\r\n") + "\r\n" : null;
  }

  function timeOfDay(us) {
    const whole = Math.floor(us / 1e6);
    const fraction = String(us % 1e6).padStart(6, "0").replace(/0+$/, "");
    const time = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
    return time.map((n) => String(n).padStart(2, "0")).join(":") + (fraction && "." + fraction);
  }

  // A night is at most 24 h. For a fixed offset, only one occurrence of a
  // given clock time can lie in [bedtime, wake-up). With a clock change,
  // use elapsed time from bedtime instead. Never consult the device zone.
  function around(trace, input, elapsed) {
    const text = input.trim().replace(/^(\d{1,2})(?:\s*h\s*)?(\d\d)$/i, "$1:$2");
    const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
    if (!match) return { error: "format" };
    const [, h, m, s = "0"] = match;
    if (+h > 23 || +m > 59 || +s > 59) return { error: "format" };
    const target = (+h * 3600 + +m * 60 + +s) * 1e6;
    const origin = elapsed ? 0 : Math.round(trace.start * 1e6);
    const delta = (target - origin + 86400e6) % 86400e6;
    if (delta >= Math.round(trace.length * 1e6)) return { error: "outside" };

    const at = delta / 1e6;
    const format = (seconds) => (elapsed ? "+" : "") +
      timeOfDay((origin + Math.round(seconds * 1e6)) % 86400e6);
    const stage = stageAt(trace, at);
    const groups = [];
    for (const key of ["pulse", "variability"]) {
      const series = trace[key];
      if (!series) continue;
      const limit = Math.min(series.interval, 900) * 1e6;
      const slots = [];
      const start = Math.round(series.offset * 1e6);
      for (const [index, value] of series.values.entries()) {
        const us = start + index * series.interval * 1e6;
        if (us > delta + limit) break;
        if (us >= delta - limit) slots.push({ index, value, time: format(us / 1e6), exact: us === delta });
      }
      groups.push({ key, slots, assumed: series.assumed });
    }
    return { at, time: format(at), stage, groups };
  }

  // The map follows export order. Look up neighbours by Oura date and
  // series so a missing night never substitutes another signal or a nap.
  function neighbours(traces, day, key) {
    let earlier = null, later = null;
    for (const [date, trace] of traces ?? []) {
      if (trace.error || !trace[key]) continue;
      if (date < day && (!earlier || date > earlier)) earlier = date;
      if (date > day && (!later || date < later)) later = date;
    }
    return { earlier, later };
  }

  function latest(traces) {
    let day = null;
    for (const [date, trace] of traces ?? [])
      if (!trace.error && (!day || date > day)) day = date;
    return day;
  }

  return { columns, read, stageAt, runs, readings, coverage, peakHrv, locate, around, neighbours, latest, csv, timeOfDay };
})();
