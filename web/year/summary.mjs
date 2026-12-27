// Oura assigns a date to each sleep. UTC is just a calendar here, not a timezone conversion.
export const OuraYear = (() => {
  const DAY = 86400000;
  const metrics = ["sleep", "deep", "hrv", "low", "bed", "wake"];
  const isClock = (key) => key === "bed" || key === "wake";
  const iso = (stamp) => (Number.isFinite(stamp) ? new Date(stamp).toISOString().slice(0, 10) : null);
  const wrap = (minute) => ((minute % 1440) + 1440) % 1440;
  const median = (values) => {
    if (!values.length) return null;
    const ordered = [...values].sort((a, b) => a - b);
    const middle = Math.floor(ordered.length / 2);
    return (ordered[middle] + ordered[ordered.length - middle - 1]) / 2;
  };

  // Cut a clock at the largest gap so 23:50 and 00:10 stay together. For ties prefer noon.
  function clockStart(values) {
    const times = [...new Set(values)].sort((a, b) => a - b);
    let best = -1,
      cut = 720;
    for (let i = 0; i < times.length; i++) {
      const gap = (times[i + 1] ?? times[0] + 1440) - times[i];
      const candidate = wrap(times[i] + gap / 2);
      if (gap > best || (gap === best && Math.abs(candidate - 720) < Math.abs(cut - 720))) {
        best = gap;
        cut = candidate;
      }
    }
    return cut;
  }

  function usable(n, min, max) {
    return Number.isFinite(n) && n >= min && n <= max ? n : null;
  }

  // The HTML export contains only numbers and ISO dates. Revalidate even a pre-filled file.
  function collection(data) {
    if (!data || !Array.isArray(data.nights) || data.nights.length > 40000) throw new Error("Invalid night data.");
    const days = new Map();
    const byYear = new Map();
    for (const row of data.nights) {
      const day = row?.day;
      if (
        typeof day !== "string" ||
        !/^20\d\d-\d\d-\d\d$|^2100-\d\d-\d\d$/.test(day) ||
        !Number.isFinite(Date.parse(day)) ||
        iso(Date.parse(day)) !== day ||
        days.has(day)
      ) {
        throw new Error("Each main sleep needs a distinct, valid calendar date.");
      }
      const sleep = usable(row.sleep, 1, 86400);
      if (sleep == null) throw new Error("A main sleep duration is outside the supported range.");
      const night = {
        day,
        sleep,
        deep: usable(row.deep, 0, sleep),
        hrv: usable(row.hrv, 0.01, 10000),
        low: usable(row.low, 1, 1000),
        bed: usable(row.bed, 0, 1439),
        wake: usable(row.wake, 0, 1439),
      };
      days.set(day, night);
      const year = Number(day.slice(0, 4));
      if (!byYear.has(year)) byYear.set(year, []);
      byYear.get(year).push(night);
    }
    if (!days.size) throw new Error("No main sleep with a recorded duration was found.");
    const years = [...byYear.keys()].sort((a, b) => b - a);
    const count = (n) => (Number.isSafeInteger(n) && n > 0 ? n : 0);
    return {
      days,
      byYear,
      years,
      demo: data.source === "demo",
      skipped: count(data.skipped),
      hiddenClocks: data.hiddenClocks === true,
      apple:
        data.source === "apple-health"
          ? {
              overlaps: count(data.overlaps),
              extra: count(data.extra),
              zoned: data.zoned === true,
              revisions: count(data.revisions),
              fromCsv: data.fromCsv === true,
            }
          : null,
    };
  }

  function available(model, year) {
    const nights = model.byYear.get(year);
    return metrics.filter((key) => nights?.some((night) => night[key] != null));
  }

  function describe(model, year, key) {
    if (!available(model, year).includes(key)) throw new Error("No readings for this year and measure.");
    const start = Date.UTC(year, 0, 1);
    const length = (Date.UTC(year + 1, 0, 1) - start) / DAY;
    const readings = model.byYear
      .get(year)
      .map((d) => d[key])
      .filter((n) => n != null);
    const clock = isClock(key);
    const cut = clock ? clockStart(readings) : 0;
    const scale = (n) => (n == null || !clock || n >= cut ? n : n + 1440);
    const days = Array.from({ length }, (_, index) => {
      const stamp = start + index * DAY;
      const day = iso(stamp);
      const row = model.days.get(day) ?? null;
      const date = new Date(stamp);
      const dow = (date.getUTCDay() + 6) % 7;
      const value = scale(row?.[key] ?? null);
      return { index, day, row, value, dow, month: date.getUTCMonth() };
    });
    const valid = days.filter((d) => d.value != null);
    const values = valid.map((d) => d.value);
    const min = Math.min(...values),
      max = Math.max(...values);
    const fraction = (value) => (max === min ? 0.5 : (value - min) / (max - min));
    function stats(list) {
      const numbers = list.map((d) => d.value).filter((n) => n != null);
      return { count: numbers.length, median: median(numbers) };
    }
    const months = Array.from({ length: 12 }, (_, month) => {
      const entries = days.filter((d) => d.month === month);
      return { month, start: entries[0].index, days: entries, ...stats(entries) };
    });
    const weekdays = stats(valid.filter((d) => d.dow < 5));
    const weekend = stats(valid.filter((d) => d.dow >= 5));
    const first = valid[0].day,
      last = valid.at(-1).day;
    return {
      year,
      key,
      clock,
      days,
      valid,
      months,
      min,
      max,
      fraction,
      weekdays,
      weekend,
      first,
      last,
      median: median(values),
      total: model.byYear.get(year).reduce((sum, n) => sum + n.sleep, 0),
    };
  }

  // Work in displayed units. Crossing midnight must never report an almost 24 h difference.
  function delta(key, a, b) {
    if (a == null || b == null) return null;
    if (isClock(key)) return wrap(Math.round(a) - Math.round(b) + 720) - 720;
    if (key === "sleep" || key === "deep") return Math.round(a / 60) - Math.round(b / 60);
    return Math.round(Math.round(a * 10) - Math.round(b * 10)) / 10;
  }

  // Calendar comparisons use exactly the visible measurement span. In paired mode
  // a missing month/day on either side excludes both, including 29 February.
  function comparison(model, data, baseYear, paired = false) {
    const { key, year, first, last } = data;
    function group(rows, from, to) {
      const values = rows.map((r) => r[key]).filter((n) => n != null);
      let value;
      if (values.length && isClock(key)) {
        const cut = clockStart(values);
        value = median(values.map((n) => (n < cut ? n + 1440 : n)));
      } else value = median(values);
      return { from, to, count: values.length, median: value };
    }
    let earlier, selected;
    if (baseYear === null || baseYear === "history") {
      // History can span New Year's Day. Split elapsed dates, never the number
      // of observations. An unworn week belongs to neither group's median.
      const rows =
        baseYear === null ? model.byYear.get(year) : [...model.days.values()].filter((r) => r[key] != null);
      let from = first;
      let to = last;
      for (const r of rows) {
        if (r[key] == null) continue;
        if (r.day < from) from = r.day;
        if (r.day > to) to = r.day;
      }
      const span = (Date.parse(to) - Date.parse(from)) / DAY + 1;
      if (span < 2) return null;
      const split = Date.parse(from) + Math.floor(span / 2) * DAY;
      const boundary = iso(split);
      earlier = group(
        rows.filter((r) => r.day < boundary),
        from,
        iso(split - DAY),
      );
      selected = group(
        rows.filter((r) => r.day >= boundary),
        boundary,
        to,
      );
    } else {
      const pick = (y) =>
        model.byYear.get(y).filter((r) => r.day.slice(4) >= first.slice(4) && r.day.slice(4) <= last.slice(4));
      const common = (list, y) =>
        paired ? list.filter((r) => model.days.get(y + r.day.slice(4))?.[key] != null) : list;
      const edges = (day) => {
        const date = baseYear + day.slice(4);
        // A nonexistent Feb 29 has no label or substitute in the other year.
        return iso(Date.parse(date)) === date ? date : null;
      };
      earlier = group(common(pick(baseYear), year), edges(first), edges(last));
      selected = group(common(pick(year), baseYear), first, last);
    }
    const enough = earlier.count >= 5 && selected.count >= 5;
    return { earlier, selected, change: enough ? delta(key, selected.median, earlier.median) : null };
  }

  function comparisonOptions(model, data, choice) {
    const years = model.years.filter((year) => year !== data.year && available(model, year).includes(data.key));
    if (!years.length) return { years, selected: null };
    if (choice === "history" || years.includes(choice)) return { years, selected: choice };
    const other = years.find((year) => year < data.year) ?? years.at(-1);
    const common = comparison(model, data, other, true);
    const selected = common.change === null ? "history" : other;
    return { years, selected };
  }

  return { collection, available, describe, comparison, comparisonOptions, delta, isClock, wrap, median };
})();
