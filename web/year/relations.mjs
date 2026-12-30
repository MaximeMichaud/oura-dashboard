// Match sleep dates exactly. Neither coefficient establishes cause and effect.
export const NightRelations = (() => {
  const MIN_PAIRS = 14;
  // The limits of OuraYear.collection. Each column name of the CSV carries its unit.
  const measures = new Map([
    ["sleep", { column: "sleep_seconds", min: 1, max: 86400 }],
    ["inBed", { column: "time_in_bed_seconds", min: 1, max: 86400, integer: true }],
    ["deep", { column: "deep_seconds", min: 0, max: 86400 }],
    ["light", { column: "light_seconds", min: 0, max: 86400 }],
    ["core", { column: "core_seconds", min: 0, max: 86400 }],
    ["rem", { column: "rem_seconds", min: 0, max: 86400 }],
    ["hrv", { column: "hrv_ms", min: 0.01, max: 10000 }],
    ["low", { column: "lowest_hr_bpm", min: 1, max: 1000 }],
    ["avgHr", { column: "average_hr_bpm", min: 1, max: 300 }],
    ["bed", { column: "bedtime_hh_mm", min: 0, max: 1439, clock: true }],
    ["wake", { column: "wake_time_hh_mm", min: 0, max: 1439, clock: true }],
    ["sleepScore", { column: "sleep_score", min: 1, max: 100, integer: true }],
    ["readiness", { column: "readiness_score", min: 1, max: 100, integer: true }],
    ["steps", { column: "previous_day_steps", min: 0, max: Number.MAX_SAFE_INTEGER, integer: true }],
    ["burn", { column: "previous_day_active_calories", min: 0, max: Number.MAX_SAFE_INTEGER, integer: true }],
  ]);

  // One message for every refusal, so that a reading never ends up in an error.
  const invalid = () => new Error("Invalid night data.");
  const within = ({ min, max, integer }, n, extra = 0) =>
    (integer ? Number.isSafeInteger(n) : Number.isFinite(n)) && n >= min && n <= max + extra;

  function check(list, x, y) {
    if (!measures.has(x) || !measures.has(y) || x === y || !Array.isArray(list)) throw invalid();
    const days = new Set();
    for (const entry of list) {
      const day = entry?.day;
      if (
        typeof day !== "string" ||
        !/^(20\d\d|2100)-\d\d-\d\d$/.test(day) ||
        new Date(day).toJSON()?.slice(0, 10) !== day ||
        days.has(day)
      )
        throw invalid();
      days.add(day);
    }
  }

  // Use the same cut as the year chart for the plot. Only order times for
  // a coefficient if the shortest arc containing them is strictly under
  // twelve hours. A third reading must not break a tie between opposite shifts.
  function unfold(values) {
    const times = [...new Set(values)].sort((a, b) => a - b);
    let widest = -1,
      cut = 720;
    for (let i = 0; i < times.length; i++) {
      const gap = (times[i + 1] ?? times[0] + 1440) - times[i];
      const candidate = (times[i] + gap / 2) % 1440;
      if (gap > widest || (gap === widest && Math.abs(candidate - 720) < Math.abs(cut - 720))) {
        widest = gap;
        cut = candidate;
      }
    }
    return { values: values.map((n) => (n < cut ? n + 1440 : n)), loose: widest <= 720 };
  }

  // Twice the average rank, centered on zero. Equal readings share it and the sums below stay exact.
  function ranks(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const rank = new Map();
    for (let i = 0; i < sorted.length; ) {
      const start = i;
      while (i < sorted.length && sorted[i] === sorted[start]) i++;
      rank.set(sorted[start], start + i - sorted.length);
    }
    return values.map((n) => rank.get(n));
  }

  const product = (a, b) => a.reduce((sum, n, i) => sum + n * b[i], 0);

  // Unfolding each clock separately can put the end of a night on opposite
  // sides of its start for two schedules. One offset of a whole day must
  // suffice to put *every* end after its start, within a single turn of the
  // clock. This checks the ordering, not the actual duration (e.g. DST).
  function inconsistentOrder(pairs) {
    const timed = pairs.filter((row) => within(measures.get("bed"), row.bed) && within(measures.get("wake"), row.wake));
    if (timed.length < 2) return false;
    const bed = unfold(timed.map((row) => row.bed));
    const wake = unfold(timed.map((row) => row.wake));
    // A scattered companion clock can hide a conflict. Adding an earlier
    // bedtime must not make opposite shifts look comparable again.
    if (bed.loose || wake.loose) return true;
    const turns = wake.values.map((end, i) => Math.floor((end - bed.values[i]) / 1440));
    return turns.some((n) => n !== turns[0]);
  }

  const move = (day, offset) => new Date(Date.parse(day) + offset * 86400000).toISOString().slice(0, 10);
  const activityDay = (night) => move(night, -1);

  function analyze(rows, x, y, offset = 0) {
    check(rows, x, y);
    if (![0, -1, 1].includes(offset)) throw invalid();
    const byDay = new Map();
    for (const row of rows) {
      for (const key of [x, y]) if (row[key] != null && !within(measures.get(key), row[key])) throw invalid();
      byDay.set(row.day, row);
    }
    // The caller has already restricted the dates. Both nights must be in that selection.
    const left = [], right = [];
    let adjacent = 0;
    for (const row of [...rows].sort((a, b) => (a.day < b.day ? -1 : 1))) {
      const other = offset ? byDay.get(move(row.day, offset)) : row;
      if (!other) continue;
      if (offset) adjacent++;
      if (row[x] == null || other[y] == null) continue;
      left.push(row);
      right.push(other);
    }
    function axis(source, key) {
      const values = source.map((row) => row[key]);
      return measures.get(key).clock ? unfold(values) : { values, loose: false };
    }
    const a = axis(left, x), b = axis(right, y);
    const points = left.map(({ day }, i) => ({
      day, ...(offset ? { otherDay: right[i].day } : {}), x: a.values[i], y: b.values[i],
    }));

    // Spearman: the Pearson correlation of the ranks. A constant measure has no order to compare.
    const [u, v] = [ranks(a.values), ranks(b.values)];
    const spread = product(u, u) * product(v, v);
    let reason = null;
    if (points.length < MIN_PAIRS) reason = "few";
    else if (spread === 0) reason = "constant";
    else if (a.loose || b.loose) reason = "clock";
    // Check bedtime and wake-up on the same night, even when comparing adjacent nights.
    else if ((measures.get(x).clock && inconsistentOrder(left)) ||
             (measures.get(y).clock && inconsistentOrder(right))) reason = "schedule";
    return { points, rho: reason ? null : product(u, v) / Math.sqrt(spread), reason, ...(offset ? { offset, adjacent } : {}) };
  }

  function pearson({ points, reason }) {
    if (reason || points.length < MIN_PAIRS) return null;
    // Center differences from the first reading to preserve small variations on a large baseline.
    function center(axis) {
      const values = points.map((p) => p[axis] - points[0][axis]);
      const mean = values.reduce((s, n) => s + n, 0) / values.length;
      return values.map((n) => n - mean);
    }
    const u = center("x"), v = center("y");
    const spread = Math.sqrt(product(u, u) * product(v, v));
    return spread ? Math.max(-1, Math.min(1, product(u, v) / spread)) : null;
  }

  // These rows contain only fixed headers, codes, ISO dates, times and numbers.
  function csvLine(cells, decimalComma) {
    if (!decimalComma) return cells.join(",");
    return cells.map(value => typeof value === "number" ? String(value).replace(".", ",") : value).join(";");
  }

  function csv(result, x, y, decimalComma = false) {
    const points = result?.points;
    check(points, x, y);
    const cell = (key, n) => {
      const measure = measures.get(key);
      if (!within(measure, n, measure.clock ? 1440 : 0)) throw invalid();
      if (!measure.clock) return n;
      const minute = Math.round(n) % 1440;
      return [Math.floor(minute / 60), minute % 60].map((part) => String(part).padStart(2, "0")).join(":");
    };
    const { offset = 0 } = result;
    if (![0, -1, 1].includes(offset)) throw invalid();
    const stepDate = offset && (x === "steps" || y === "steps");
    const header = [offset ? "x_night" : "day", measures.get(x).column];
    if (offset) header.push("y_night");
    header.push(measures.get(y).column);
    if (stepDate) header.push("steps_day");
    const burnDate = x === "burn" || y === "burn";
    if (burnDate) header.push("active_calories_day");
    const lines = points.map((point) => {
      const row = [point.day, cell(x, point.x)];
      if (offset) {
        if (point.otherDay !== move(point.day, offset)) throw invalid();
        row.push(point.otherDay);
      }
      row.push(cell(y, point.y));
      if (stepDate) row.push(activityDay(x === "steps" ? point.day : point.otherDay));
      if (burnDate) row.push(activityDay(x === "burn" ? point.day : (point.otherDay ?? point.day)));
      return row;
    });
    return [header, ...lines].map((line) => csvLine(line, decimalComma) + "\n").join("");
  }

  // Identify isolated times worth checking without excluding any night from the result.
  // Only an observation whose two adjacent gaps span > 12 hours can explain a loose clock.
  function clockExamples(points, x, y) {
    const examples = [];
    for (const [axis, key] of [
      ["x", x],
      ["y", y],
    ]) {
      if (!measures.get(key)?.clock) continue;
      const sorted = points.map((p) => ({
        day: axis === "y" ? p.otherDay ?? p.day : p.day,
        value: p[axis] % 1440,
      })).sort((a, b) => a.value - b.value);
      const times = sorted.map((p) => p.value);
      if (!unfold(times).loose) continue;
      for (const [i, point] of sorted.entries()) {
        const prev = times[i - 1] ?? times.at(-1) - 1440;
        const next = times[i + 1] ?? times[0] + 1440;
        if (next - prev <= 720 || prev === point.value || next === point.value) continue;
        if (!unfold(times.filter((_, j) => j !== i)).loose) examples.push({ ...point, key });
      }
    }
    return examples;
  }

  return { analyze, csv, csvLine, pearson, activityDay, clockExamples, column: (key) => measures.get(key).column };
})();
