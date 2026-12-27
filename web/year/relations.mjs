// Two measures of the same nights. The coefficient only says how far their orders agree, never why.
export const NightRelations = (() => {
  const MIN_PAIRS = 14;
  // The limits of OuraYear.collection. Each column name of the CSV carries its unit.
  const measures = new Map([
    ["sleep", { column: "sleep_seconds", min: 1, max: 86400 }],
    ["deep", { column: "deep_seconds", min: 0, max: 86400 }],
    ["hrv", { column: "hrv_ms", min: 0.01, max: 10000 }],
    ["low", { column: "lowest_hr_bpm", min: 1, max: 1000 }],
    ["bed", { column: "bedtime_hh_mm", min: 0, max: 1439, clock: true }],
    ["wake", { column: "wake_time_hh_mm", min: 0, max: 1439, clock: true }],
  ]);

  // One message for every refusal, so that a reading never ends up in an error.
  const invalid = () => new Error("Invalid night data.");
  const within = ({ min, max }, n, extra = 0) => Number.isFinite(n) && n >= min && n <= max + extra;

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

  // Same cut as the year chart: the middle of the largest gap, nearest to noon for ties. A clock is loose
  // when that gap is under 12 h, or when two opposite times leave two equal gaps. The side of midnight
  // would then be a guess, and the guess could turn the sign of the coefficient around.
  function unfold(values) {
    const times = [...new Set(values)].sort((a, b) => a - b);
    let widest = -1,
      cut = 720,
      tied = false;
    for (let i = 0; i < times.length; i++) {
      const gap = (times[i + 1] ?? times[0] + 1440) - times[i];
      const candidate = (times[i] + gap / 2) % 1440;
      if (gap >= widest) tied = gap === widest;
      if (gap > widest || (gap === widest && Math.abs(candidate - 720) < Math.abs(cut - 720))) {
        widest = gap;
        cut = candidate;
      }
    }
    return { values: values.map((n) => (n < cut ? n + 1440 : n)), loose: widest < 720 || tied };
  }

  // Twice the average rank, centered on zero. Equal readings share it and the sums below stay exact.
  function ranks(values) {
    const sorted = [...values].sort((a, b) => a - b);
    return values.map((n) => sorted.indexOf(n) + sorted.lastIndexOf(n) - sorted.length + 1);
  }

  const product = (a, b) => a.reduce((sum, n, i) => sum + n * b[i], 0);

  function analyze(rows, x, y) {
    check(rows, x, y);
    for (const row of rows)
      for (const key of [x, y]) if (row[key] != null && !within(measures.get(key), row[key])) throw invalid();
    const pairs = rows.filter((row) => row[x] != null && row[y] != null).sort((a, b) => (a.day < b.day ? -1 : 1));
    const [a, b] = [x, y].map((key) => {
      const values = pairs.map((row) => row[key]);
      return measures.get(key).clock ? unfold(values) : { values, loose: false };
    });
    const points = pairs.map(({ day }, i) => ({ day, x: a.values[i], y: b.values[i] }));

    // Spearman: the Pearson correlation of the ranks. A constant measure has no order to compare.
    const [u, v] = [ranks(a.values), ranks(b.values)];
    const spread = product(u, u) * product(v, v);
    let reason = null;
    if (points.length < MIN_PAIRS) reason = "few";
    else if (spread === 0) reason = "constant";
    else if (a.loose || b.loose) reason = "clock";
    return { points, rho: reason ? null : product(u, v) / Math.sqrt(spread), reason };
  }

  function csv(result, x, y) {
    const points = result?.points;
    check(points, x, y);
    const cell = (key, n) => {
      const measure = measures.get(key);
      if (!within(measure, n, measure.clock ? 1440 : 0)) throw invalid();
      if (!measure.clock) return String(n);
      const minute = Math.round(n) % 1440;
      return [Math.floor(minute / 60), minute % 60].map((part) => String(part).padStart(2, "0")).join(":");
    };
    const header = ["day", measures.get(x).column, measures.get(y).column];
    const lines = points.map((point) => [point.day, cell(x, point.x), cell(y, point.y)]);
    return [header, ...lines].map((line) => line.join(",") + "\n").join("");
  }

  return { analyze, csv };
})();
