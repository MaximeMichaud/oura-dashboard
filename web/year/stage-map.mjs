// Each row is an Oura sleep date, even if its first stage was before midnight.
// The local axis wraps at noon. An offset change makes clock alignment ambiguous.
export const StageMap = (() => {
  const DAY = 86400;
  const seconds = (value) => Math.round(value * 1e6) / 1e6;
  const shift = (day, n) => new Date(Date.parse(day) + n * DAY * 1000).toISOString().slice(0, 10);
  const local = (night, trace) =>
    night?.bed != null && night.wake != null && trace.startOffset === trace.endOffset;

  function dates(traces) {
    if (!traces) return [];
    return [...traces.keys()].filter((day) => traces.get(day)?.phases).sort();
  }

  function checkStages(trace) {
    if (!trace.phases) return false;
    const { step, codes, rank, trimmed, excess } = trace.phases;
    return Boolean(rank || trimmed || excess || step * codes.length < trace.length || trace.multiple);
  }

  function windowRows(days, traces, end, count, clock) {
    const rows = [];
    for (let n = count - 1; n >= 0; n--) {
      const day = shift(end, -n);
      const trace = traces.get(day);
      const night = days.get(day);
      if (!trace?.phases) {
        const missing = trace?.error ?? (trace?.unread?.includes("phases") ? "unreadable" : night ? "stages" : "night");
        rows.push({ day, missing });
      } else if (clock && !local(night, trace)) {
        rows.push({ day, missing: "clock" });
      } else {
        const start = clock ? seconds((trace.start + DAY / 2) % DAY) : 0;
        rows.push({ day, trace, start, check: checkStages(trace), hiddenClocks: !local(night, trace) });
      }
    }
    return rows;
  }

  function layout(rows) {
    let min = DAY;
    let max = 0;
    for (const { trace, start } of rows) {
      if (!trace) continue;
      const end = seconds(start + trace.length);
      // Show both pieces of a daytime sleep that crosses the axis boundary.
      if (end > DAY) return { min: 0, max: DAY };
      min = Math.min(min, start);
      max = Math.max(max, end);
    }
    if (!max) return null;
    return { min: Math.floor(min / 3600) * 3600, max: Math.ceil(max / 3600) * 3600 };
  }

  function timeAt(row, second) {
    if (!row.trace) return null;
    const elapsed = seconds((second - row.start + DAY) % DAY);
    return elapsed < row.trace.length ? elapsed : null;
  }

  function segments(row, runs) {
    if (!row.trace) return [];
    const parts = [];
    for (const run of runs(row.trace)) {
      const at = seconds((row.start + run.at) % DAY);
      const end = seconds(at + run.end - run.at);
      parts.push({ at, end: Math.min(DAY, end), stage: run.stage });
      if (end > DAY) parts.push({ at: 0, end: seconds(end - DAY), stage: run.stage });
    }
    return parts;
  }

  return { dates, shift, local, checkStages, windowRows, layout, timeAt, segments };
})();
