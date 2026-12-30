// Compares the sleep durations two sources recorded for the same dates, in seconds. Nothing is merged:
// a date missing from one source stays null there, and a nearby date never takes its place.
export const SourceDifferences = (() => {
  // The page also asks for five pairs before it compares two years.
  const ENOUGH = 5;
  const INVALID = "These two sources cannot be compared.";

  function calendarDate(day) {
    if (typeof day !== "string" || !/^20\d\d-\d\d-\d\d$|^2100-\d\d-\d\d$/.test(day)) return false;
    const stamp = Date.parse(day);
    return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === day;
  }

  // The secondary source can be a Health export. Keep its Core readings
  // separate from Oura light sleep. Compare only like-named measures.
  const measures = ["sleep", "deep", "core", "rem"];

  // Every night is checked, including those outside the requested period.
  function durations(nights, key) {
    if (!Array.isArray(nights)) throw new Error(INVALID);
    const days = new Map();
    for (const night of nights) {
      const { day, sleep } = night ?? {};
      if (!calendarDate(day) || days.has(day) || !Number.isFinite(sleep) || sleep <= 0 || sleep > 86400)
        throw new Error(INVALID);
      const reading = night[key] ?? null;
      if (reading != null && (!Number.isFinite(reading) || reading < 0 || reading > sleep))
        throw new Error(INVALID);
      days.set(day, reading);
    }
    return days;
  }

  function median(values) {
    if (values.length < ENOUGH) return null;
    const ordered = [...values].sort((a, b) => a - b);
    const middle = Math.floor(ordered.length / 2);
    return (ordered[middle] + ordered[ordered.length - middle - 1]) / 2;
  }

  // The seven-night calculator uses the same threshold and sign as file comparisons.
  function summarize(differences) {
    return {
      paired: differences.length,
      median: median(differences),
      absolute: median(differences.map(Math.abs)),
    };
  }

  // Only original files give us both instants. Never compare local clock labels across time zones.
  function overlap(day, first, second) {
    const a = first?.get(day);
    const b = second?.get(day);
    return a && b ? a[0] < b[1] && b[0] < a[1] : null;
  }

  // "all" compares both complete histories. A month (0 to 11) always belongs to one year.
  function compare(first, second, year, month = -1, measure = "sleep", windowsA, windowsB) {
    if (!measures.includes(measure)) throw new Error(INVALID);
    if (year === "all" ? month !== -1 : !Number.isInteger(year) || year < 2000 || year > 2100)
      throw new Error(INVALID);
    if (!Number.isInteger(month) || month < -1 || month > 11) throw new Error(INVALID);
    const left = durations(first, measure);
    const right = durations(second, measure);
    const period = year === "all" ? "" : year + "-" + (month < 0 ? "" : String(month + 1).padStart(2, "0") + "-");
    const rows = [...new Set([...left.keys(), ...right.keys()])]
      .filter((day) => day.startsWith(period))
      .sort()
      .map((day) => {
        const a = left.get(day) ?? null;
        const b = right.get(day) ?? null;
        if (a === null || b === null) return { day, a, b, diff: null };
        if (overlap(day, windowsA, windowsB) === false) return { day, a, b, diff: null, apart: true };
        return { day, a, b, diff: b - a };
      });
    const differences = rows.map((row) => row.diff).filter((diff) => diff !== null);
    return {
      measure,
      rows,
      ...summarize(differences),
      onlyA: rows.filter((row) => row.a !== null && row.b === null).length,
      onlyB: rows.filter((row) => row.b !== null && row.a === null).length,
      neither: rows.filter((row) => row.a === null && row.b === null).length,
    };
  }

  // Count each shared date once per limit, before any rounding for display.
  function withinMinutes({ rows }) {
    return [5, 15, 30].map(minutes => ({
      minutes,
      count: rows.filter(({ diff }) => diff != null && Math.abs(diff) <= minutes * 60).length,
    }));
  }

  // Keep dates with sleep even if neither source assigned this stage.
  function csv(result) {
    if (!Array.isArray(result?.rows) || !measures.includes(result.measure)) throw new Error(INVALID);
    const lines = result.rows.map(({ day, a, b, diff }) => [day, a ?? "", b ?? "", diff ?? ""].join(","));
    const key = result.measure;
    const header = "day,first_" + key + "_seconds,second_" + key + "_seconds,second_minus_first_seconds";
    return [header, ...lines].join("\n") + "\n";
  }

  return { compare, csv, measures, summarize, withinMinutes, overlap };
})();
