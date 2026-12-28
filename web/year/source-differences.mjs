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

  // Every night is checked, including those outside the requested period.
  function durations(nights) {
    if (!Array.isArray(nights)) throw new Error(INVALID);
    const days = new Map();
    for (const night of nights) {
      const { day, sleep } = night ?? {};
      if (!calendarDate(day) || days.has(day) || !Number.isFinite(sleep) || sleep <= 0 || sleep > 86400)
        throw new Error(INVALID);
      days.set(day, sleep);
    }
    return days;
  }

  function median(values) {
    if (values.length < ENOUGH) return null;
    const ordered = [...values].sort((a, b) => a - b);
    const middle = Math.floor(ordered.length / 2);
    return (ordered[middle] + ordered[ordered.length - middle - 1]) / 2;
  }

  // "all" compares both complete histories. A month (0 to 11) always belongs to one year.
  function compare(first, second, year, month = -1) {
    if (year === "all" ? month !== -1 : !Number.isInteger(year) || year < 2000 || year > 2100)
      throw new Error(INVALID);
    if (!Number.isInteger(month) || month < -1 || month > 11) throw new Error(INVALID);
    const left = durations(first);
    const right = durations(second);
    const period = year === "all" ? "" : year + "-" + (month < 0 ? "" : String(month + 1).padStart(2, "0") + "-");
    const rows = [...new Set([...left.keys(), ...right.keys()])]
      .filter((day) => day.startsWith(period))
      .sort()
      .map((day) => {
        const a = left.get(day) ?? null;
        const b = right.get(day) ?? null;
        return { day, a, b, diff: a === null || b === null ? null : b - a };
      });
    const differences = rows.map((row) => row.diff).filter((diff) => diff !== null);
    return {
      rows,
      paired: differences.length,
      onlyA: rows.filter((row) => row.b === null).length,
      onlyB: rows.filter((row) => row.a === null).length,
      median: median(differences),
      absolute: median(differences.map(Math.abs)),
    };
  }

  // An empty cell means that this source has no night for the date.
  function csv(result) {
    if (!Array.isArray(result?.rows)) throw new Error(INVALID);
    const lines = result.rows.map(({ day, a, b, diff }) => [day, a ?? "", b ?? "", diff ?? ""].join(","));
    const header = "day,first_sleep_seconds,second_sleep_seconds,second_minus_first_seconds";
    return [header, ...lines].join("\n") + "\n";
  }

  return { compare, csv };
})();
