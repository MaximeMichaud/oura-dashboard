// Oura assigns a date to each sleep. UTC is just a calendar here, not a timezone conversion.
export const OuraYear = (() => {
  const DAY = 86400000;
  const dailyKeys = ["sleepScore", "readiness", "steps", "burn"];
  const durations = ["sleep", "inBed", "deep", "light", "core", "rem"];
  const metrics = [...durations, "hrv", "low", "avgHr", "bed", "wake", ...dailyKeys];
  const isClock = (key) => key === "bed" || key === "wake";
  const iso = (stamp) => (Number.isFinite(stamp) ? new Date(stamp).toISOString().slice(0, 10) : null);
  const wrap = (minute) => ((minute % 1440) + 1440) % 1440;
  const median = (values) => {
    if (!values.length) return null;
    const ordered = [...values].sort((a, b) => a - b);
    const middle = Math.floor(ordered.length / 2);
    const right = ordered[middle];
    if (ordered.length % 2) return right;
    const left = ordered[middle - 1];
    // Add decimal readings as integers when that preserves both inputs.
    // Otherwise 10.1 and 10.2 can average just below the 10.15 rounding tie.
    const scale = 1e6;
    const a = Math.round(left * scale), b = Math.round(right * scale);
    if (a / scale === left && b / scale === right && Number.isSafeInteger(a + b))
      return (a + b) / (2 * scale);
    return (left + right) / 2;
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

  // Each group has its own cut. Keep the same side of midnight in charts,
  // the displayed median and its optional spreadsheet column.
  function clockScale(values) {
    const cut = clockStart(values);
    return n => n == null || n >= cut ? n : n + 1440;
  }

  function usable(n, min, max) {
    return Number.isFinite(n) && n >= min && n <= max ? n : null;
  }

  const validDay = (day) => typeof day === "string" && /^(?:20\d\d|2100)-\d\d-\d\d$/.test(day) &&
    Number.isFinite(Date.parse(day)) && iso(Date.parse(day)) === day;

  // The HTML export contains only numbers and ISO dates. Revalidate even a pre-filled file.
  function collection(data) {
    if (!data || !Array.isArray(data.nights) || data.nights.length > 40000) throw new Error("Invalid night data.");
    const days = new Map();
    const byYear = new Map();
    for (const row of data.nights) {
      const day = row?.day;
      if (!validDay(day) || days.has(day)) {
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
      for (const key of [data.source === "apple-health" ? "core" : "light", "rem"]) {
        const value = usable(row[key], 0, sleep);
        if (value != null) night[key] = value;
      }
      if (data.source !== "apple-health") {
        if (Number.isInteger(row.inBed) && usable(row.inBed, sleep, 86400) != null) night.inBed = row.inBed;
        const avgHr = usable(row.avgHr, 1, 300);
        if (avgHr != null) night.avgHr = avgHr;
        for (const key of dailyKeys) {
          const value = row[key];
          if (Number.isSafeInteger(value) && (key === "steps" || key === "burn" ? value >= 0 : value >= 1 && value <= 100))
            night[key] = value;
        }
      }
      if (data.source === "manual" && (sleep % 60 || metrics.slice(1).some((key) => night[key] != null)))
        throw new Error("Each manual entry needs a date and whole minutes asleep.");
      days.set(day, night);
      const year = Number(day.slice(0, 4));
      if (!byYear.has(year)) byYear.set(year, []);
      byYear.get(year).push(night);
    }
    if (!days.size) throw new Error("No main sleep with a recorded duration was found.");
    const years = [...byYear.keys()].sort((a, b) => b - a);
    const end = data.view?.weekEnd;
    const weekEnd =
      data.source === "manual" &&
      typeof end === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(end) &&
      end >= "2000-01-14" && end <= "2100-12-31" &&
      Number.isFinite(Date.parse(end)) && iso(Date.parse(end)) === end
        ? end
        : null;
    const count = (n) => (Number.isSafeInteger(n) && n > 0 ? n : 0);
    const unread = {};
    for (const key of metrics.slice(1)) {
      const n = count(data.unread?.[key]);
      if (n && n <= days.size) unread[key] = n;
    }
    const daily = {};
    for (const key of dailyKeys) {
      const file = data.daily?.[key];
      if (data.source === "apple-health" || !["ok", "absent", "unreadable", "duplicate"].includes(file?.status)) continue;
      daily[key] = { status: file.status };
      if (file.status === "ok") {
        daily[key].skipped = Math.min(40000, count(file.skipped));
        daily[key].conflicts = Math.min(40000, count(file.conflicts));
      }
    }
    // A saved report can mark only dates already present in its own night table.
    const flags = (dates) =>
      Array.isArray(dates) && dates.length <= 40000
        ? [...new Set(dates.filter((day) => days.has(day)))].sort()
        : [];
    return {
      days,
      byYear,
      years,
      daily: Object.keys(daily).length ? daily : null,
      needsZip: data.needsZip === true && data.source !== "apple-health",
      demo: data.source === "demo",
      manual: data.source === "manual",
      weekEnd,
      checkMinutes: data.source === "dashboard" && data.checkMinutes === true,
      device: data.source === "apple-health" && ["ring", "watch"].includes(data.device) ? data.device : "unknown",
      skipped: count(data.skipped),
      unread: Object.keys(unread).length ? unread : null,
      partialImport: data.source === "dashboard" && data.partialImport === true,
      hiddenClocks: data.hiddenClocks === true,
      assumedClocks: data.assumedClocks === true,
      apple:
        data.source === "apple-health"
          ? {
              overlaps: count(data.overlaps),
              ...(data.overlong === true ? { overlong: true } : {}),
              extra: count(data.extra),
              zoned: data.zoned === true,
              revisions: count(data.revisions),
              fromCsv: data.fromCsv === true,
              overlapDays: flags(data.overlapDays),
              extraDays: flags(data.extraDays),
              uncertainDays: flags(data.uncertainDays),
              revisedDays: flags(data.revisedDays),
            }
          : null,
    };
  }

  function available(model, year) {
    const nights = year === undefined ? [...model.days.values()] : model.byYear.get(year);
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
    const scale = clock ? clockScale(readings) : n => n;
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
    const onAxis = ({ count, median, ambiguous }) => ({
      count, median: ambiguous || median == null ? null : scale(clock ? wrap(median) : median),
    });
    // Unwrap each subset separately before placing its median on the
    // year’s axis. Other dates can change the largest gap on that axis.
    const stats = list => onAxis(group(list.filter(d => d.row).map(d => d.row), key));
    const months = Array.from({ length: 12 }, (_, month) => {
      const entries = days.filter((d) => d.month === month);
      return { month, start: entries[0].index, days: entries, ...stats(entries) };
    });
    const byWeekday = Array.from({ length: 7 }, (_, dow) => {
      const entries = days.filter((d) => d.dow === dow);
      return { days: entries, ...stats(entries) };
    });
    const nights = weekend => days.filter(d => d.row && (d.dow >= 5) === weekend).map(d => d.row);
    const week = reportPair(key, { nights: nights(false) }, { nights: nights(true) });
    // A subset’s median can fall in the gap between the last and first dot.
    // Include it in the plotted range, without adding it to the observations.
    const plotted = values.concat([...months, ...byWeekday].map(row => row.median).filter(n => n != null));
    const min = Math.min(...plotted), max = Math.max(...plotted);
    const fraction = value => max === min ? 0.5 : (value - min) / (max - min);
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
      weekdays: onAxis(week.earlier),
      weekend: onAxis(week.selected),
      weekChange: week.change,
      weekUncertain: !!week.uncertain,
      byWeekday,
      first,
      last,
      median: displayMedian(key, values),
      total: model.byYear.get(year).reduce((sum, n) => sum + n.sleep, 0),
    };
  }

  // Work in displayed units. Crossing midnight must never report an almost 24 h difference.
  function delta(key, a, b) {
    if (a == null || b == null) return null;
    if (isClock(key)) return wrap(Math.round(a) - Math.round(b) + 720) - 720;
    if (durations.includes(key)) return Math.round(a / 60) - Math.round(b / 60);
    return Math.round(Math.round(a * 10) - Math.round(b * 10)) / 10;
  }

  // With bedtimes split between 22:00 and 10:00, one night or one minute can move the
  // median by 12 h. Trust it only when more than 60% of the readings are within 3 h of it.
  function typicalClock(values, center) {
    const near = values.filter((n) => Math.abs(wrap(n - center + 720) - 720) <= 180);
    return near.length * 5 > values.length * 3;
  }

  // The values here already share a single unwrapped clock.
  function displayMedian(key, values) {
    const center = median(values);
    return isClock(key) && values.length && !typicalClock(values, center) ? null : center;
  }

  function group(rows, key, from, to) {
    const values = rows.map((r) => r[key]).filter((n) => n != null);
    const value = median(isClock(key) ? values.map(clockScale(values)) : values);
    const result = { from, to, count: values.length, median: value };
    if (isClock(key)) result.ambiguous = values.length > 0 && !typicalClock(values, value);
    return result;
  }

  // One main sleep compared with its own history. Missing dates never extend the window.
  function priorNights(model, day) {
    const night = model.days.get(day);
    if (!night) return null;
    const end = Date.parse(day);
    const dates = Array.from({ length: 28 }, (_, i) => iso(end - (28 - i) * DAY));
    const previous = dates.map(date => model.days.get(date)).filter(Boolean);
    const rows = [];
    for (const key of ["sleep", "deep", "hrv"]) {
      const value = night[key];
      const stats = group(previous, key);
      if (value == null && !stats.count) continue;
      const median = stats.count >= 5 ? stats.median : null;
      rows.push({ key, value, count: stats.count, median, change: delta(key, value, median) });
    }
    return { from: dates[0], to: dates.at(-1), rows };
  }

  // Use the date printed on the report, including for the previous day's activity.
  function trendDay(stamp, filter) {
    if (filter === "all") return true;
    const day = new Date(stamp).getUTCDay();
    return (day === 6 || day === 0) === (filter === "sat_sun");
  }

  // Use the nightly averages as written, including on grouped charts. Valid
  // HRV is at least 0.01 ms, so 18 decimal places cover the full string of
  // any reading. Sum before rounding to keep 41.075 from slipping below a tie.
  function meanHrv(nights) {
    let total = 0n, count = 0;
    for (const { hrv } of nights) {
      if (hrv == null) continue;
      const [whole, part = ""] = String(hrv).split(".");
      total += BigInt(whole + part.padEnd(18, "0"));
      count++;
    }
    const hundredth = BigInt(count) * 10n ** 16n;
    return { count, average: count ? Number((total + hundredth / 2n) / hundredth) / 100 : null };
  }

  // A missing stage can account for a shortfall, never for an excess.
  function stageMismatch({ light, core, deep, rem, sleep }) {
    const parts = [light ?? core, deep, rem];
    const total = parts.reduce((sum, value) => sum + (value ?? 0), 0);
    return total > sleep || (total < sleep && parts.every(value => value != null));
  }

  // Give each measured night one vote for the mean. For the percentage,
  // weight it by its sleep duration. A recorded zero belongs in both.
  function stageSummary(nights, key) {
    let count = 0, seconds = 0, asleep = 0;
    for (const night of nights) {
      if (night[key] == null) continue;
      count++;
      seconds += night[key];
      asleep += night.sleep;
    }
    return {
      count,
      average: count ? Math.round(seconds / count) : null,
      percent: count ? Math.round(10000 * seconds / asleep) / 100 : null,
    };
  }

  // Keep the calendar intact. The object used for drawing can omit nights,
  // but the first and last dates, weekday filter and denominators stay fixed.
  function trendOverlap(model, a, b, from, to, filter) {
    const days = new Map();
    let single = 0;
    for (const [day, row] of model.days) {
      if (day < from || day > to || !trendDay(Date.parse(day), filter)) continue;
      if (row[a] != null && row[b] != null) days.set(day, row);
      else if (row[a] != null || row[b] != null) single++;
    }
    return { days, single };
  }

  // Each bucket owns an inclusive range. Step through calendar days, including
  // days with no main sleep, so the two charts never slide past one another.
  function trend(model, key, from, to, unit, filter = "all") {
    if ((!metrics.includes(key) && key !== "peakHrv") || !validDay(from) || !validDay(to) || from > to ||
        !["day", "week", "month", "year"].includes(unit) || !["all", "mon_fri", "sat_sun"].includes(filter)) return [];
    const end = Date.parse(to);
    const series = [];
    let rows = [], first = from, dates = 0;
    for (let stamp = Date.parse(from); stamp <= end; stamp += DAY) {
      const day = iso(stamp);
      if (trendDay(stamp, filter)) {
        dates++;
        const night = model.days.get(day);
        if (night) rows.push(night);
      }
      if (stamp < end && unit === "week" && new Date(stamp).getUTCDay() !== 0) continue;
      if (stamp < end && unit === "month" && new Date(stamp + DAY).getUTCDate() !== 1) continue;
      if (stamp < end && unit === "year" && !day.endsWith("-12-31")) continue;
      const point = group(rows, key, first, day);
      point.dates = dates;
      if (key === "peakHrv" && point.count) {
        const coverage = { measured: 0, slots: 0, incomplete: 0, assumed: 0 };
        // Rows already reflect the day and common-night filters, in calendar order.
        for (const { day, peak } of rows) {
          if (!peak) continue;
          if (!point.high || peak.value > point.high.value) point.high = { day, value: peak.value, nights: 1 };
          else if (peak.value === point.high.value) point.high.nights++;
          coverage.measured += peak.measured;
          coverage.slots += peak.total;
          if (peak.measured < peak.total) coverage.incomplete++;
          if (peak.assumed) coverage.assumed++;
        }
        point.coverage = coverage;
      }
      if (unit === "year") {
        const year = Number(day.slice(0, 4));
        point.yearDays = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / DAY;
        // The dates of the bucket can extend beyond the actual observations.
        point.firstReading = point.lastReading = null;
        point.months = Array(12).fill(0);
        for (const row of rows) {
          if (row[key] == null) continue;
          point.firstReading ??= row.day;
          point.lastReading = row.day;
          point.months[Number(row.day.slice(5, 7)) - 1]++;
        }
      }
      dates = 0;
      if (point.ambiguous) point.median = null;
      else if (isClock(key) && point.count) point.median = wrap(point.median);
      series.push(point);
      first = iso(stamp + DAY);
      rows = [];
    }
    return series;
  }

  // A clock has no natural first hour. Check both schedules, even if the
  // second chart shows another measure. Changing that chart must not flip
  // the direction of the first one.
  function trendClocks(beds, wakes, nights = []) {
    // Period medians can hide a shift, especially when the
    // opposite clock has no typical time. Include those nights in the
    // order check, but only draw the actual points for the chosen period.
    function axis(points, key) {
      const raw = points.map(p => p.median);
      const hours = raw.concat(nights.map(night => night[key]));
      const scale = clockScale(hours.filter(n => n != null));
      let min = Infinity, max = -Infinity;
      const values = hours.map(n => {
        if (n == null) return null;
        const value = scale(n);
        min = Math.min(min, value);
        max = Math.max(max, value);
        return value;
      });
      return { raw, values, min, max, separate: max - min >= 720 };
    }
    const bed = axis(beds, "bed"), wake = axis(wakes, "wake");
    // One day offset must put every wake-up after its bedtime. For a
    // partial night, check both ends of the observed range on the other
    // clock. Never supply a missing reading or pair two different dates.
    let offset;
    if (Number.isFinite(bed.min) && Number.isFinite(wake.min)) {
      for (let i = 0; i < bed.values.length; i++) {
        const start = bed.values[i], end = wake.values[i];
        if (start == null && end == null) continue;
        const low = Math.floor(((end ?? wake.min) - (start ?? bed.max)) / 1440);
        const high = Math.floor(((end ?? wake.max) - (start ?? bed.min)) / 1440);
        offset ??= low;
        if (low !== offset || high !== offset) {
          bed.separate = wake.separate = true;
          break;
        }
      }
    }
    function result({ separate, raw, values }) {
      return { separate: separate && raw.some(n => n != null), values: separate ? raw : values.slice(0, raw.length) };
    }
    return { bed: result(bed), wake: result(wake) };
  }

  function compareGroups(key, earlier, selected) {
    const enough = earlier.count >= 5 && selected.count >= 5;
    // A null change means either too few nights or, when this is true, no typical clock time.
    const ambiguous = enough && [earlier, selected].some((period) => period.ambiguous);
    const change = enough && !ambiguous ? delta(key, selected.median, earlier.median) : null;
    return { earlier, selected, ambiguous, change };
  }

  // Calendar comparisons use exactly the visible measurement span. In paired mode
  // a missing month/day on either side excludes both, including 29 February.
  function comparison(model, data, baseYear, paired = false) {
    const { key, year, first, last } = data;
    const select = (nights, from, to) => ({ nights, from, to });
    let earlier, selected;
    if (baseYear === null || baseYear === "history") {
      // History can span New Year's Day. Split elapsed dates, never the number
      // of observations. An unworn week belongs to neither group's median.
      const rows =
        baseYear === null ? data.valid.map(d => d.row) : [...model.days.values()].filter((r) => r[key] != null);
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
      earlier = select(
        rows.filter((r) => r.day < boundary),
        from,
        iso(split - DAY),
      );
      selected = select(
        rows.filter((r) => r.day >= boundary),
        boundary,
        to,
      );
    } else if (paired) {
      // Use the same pairs for the medians and the displayed dates. The
      // calendar is chronological even if the source file was in reverse.
      const a = [], b = [];
      for (const { day, row } of data.valid) {
        const other = model.days.get(baseYear + day.slice(4));
        if (other?.[key] == null) continue;
        a.push(other);
        b.push(row);
      }
      const matched = (rows) => select(rows, rows[0]?.day ?? null, rows.at(-1)?.day ?? null);
      earlier = matched(a);
      selected = matched(b);
    } else {
      // The selected year sets the window, but each label describes only
      // the readings included in that median. Never invent a leap day.
      const rows = model.byYear.get(baseYear).filter((r) =>
        r[key] != null && r.day.slice(4) >= first.slice(4) && r.day.slice(4) <= last.slice(4));
      const dates = rows.map(r => r.day).sort();
      earlier = select(rows, dates[0] ?? null, dates.at(-1) ?? null);
      selected = select(data.valid.map(d => d.row), first, last);
    }
    return reportPair(key, earlier, selected);
  }

  // Two spans of calendar dates can cross years or have a gap between
  // them. Keep unrecorded dates in the denominator and out of the medians.
  function ranges(model, bounds) {
    if (!Array.isArray(bounds) || bounds.length !== 4 || !bounds.every(validDay)) return { error: "dates" };
    const [a, b, c, d] = bounds;
    if (a > b || c > d) return { error: "order" };
    if (b >= c) return { error: "overlap" };
    function period(from, to) {
      const length = (Date.parse(to) - Date.parse(from)) / DAY + 1;
      const nights = [];
      for (const row of model.days.values()) if (row.day >= from && row.day <= to) nights.push(row);
      return { from, to, length, nights };
    }
    return comparePeriods(period(a, b), period(c, d));
  }

  // Group by calendar date so every date belongs to exactly one side, even
  // when there is no row. Never infer that an unmarked night lacks a habit.
  function marked(model, bounds, marks) {
    if (!Array.isArray(bounds) || bounds.length !== 2 || !bounds.every(validDay)) return { error: "dates" };
    const [from, to] = bounds;
    if (from > to) return { error: "order" };
    const side = () => ({ from, to, dates: [], nights: [], length: 0 });
    const first = side();
    const second = side();
    const end = Date.parse(to);
    for (let stamp = Date.parse(from); stamp <= end; stamp += DAY) {
      const day = iso(stamp);
      const group = marks.has(day) ? second : first;
      group.dates.push(day);
      group.length++;
      const row = model.days.get(day);
      if (row) group.nights.push(row);
    }
    return { ...comparePeriods(first, second), outside: marks.size - second.length };
  }

  // Use the very same dates for the second clock. A shift change can put
  // bedtime and wake-up on opposite sides of the twelve-hour boundary.
  function reportPair(key, first, second) {
    const keys = isClock(key) ? [key, key === "bed" ? "wake" : "bed"] : [key];
    const [{ key: metric, ...row }] = periodMetrics(first, second, keys);
    // An exact half turn has a distance but no earlier or later direction.
    if (row.uncertain && delta(metric, row.selected.median, row.earlier.median) === -720) {
      row.change = -720;
      row.uncertain = false;
    }
    return row;
  }

  function comparePeriods(first, second) {
    const results = periodMetrics(first, second, metrics).filter(row => row.earlier.count || row.selected.count);
    return { first, second, results };
  }

  function periodMetrics(first, second, keys) {
    const results = [];
    for (const key of keys) {
      const left = group(first.nights, key, first.from, first.to);
      const right = group(second.nights, key, second.from, second.to);
      results.push({ key, ...compareGroups(key, left, right) });
    }
    // Compare the same rounded hours the two groups display. A shift
    // can make the two shortest paths around midnight incompatible.
    const clocks = results.filter(r => isClock(r.key) && r.change != null);
    if (clocks.length) {
      const points = key => {
        // A half turn has two equally short paths. It can't contradict
        // the other clock merely because of where the chart cuts the day.
        const row = clocks.find(r => r.key === key && r.change !== -720);
        return ["earlier", "selected"].map(side => ({
          median: row ? wrap(Math.round(row[side].median)) : null,
        }));
      };
      const axes = trendClocks(points("bed"), points("wake"));
      for (const row of clocks) {
        if (row.change === -720 || (row.change && axes[row.key].separate)) {
          row.change = null;
          row.uncertain = true;
        }
      }
    }
    return results;
  }

  function latestRanges(model, size) {
    if (![7, 28].includes(size)) throw new Error("Choose one or four weeks per period.");
    let newest = "";
    for (const day of model.days.keys()) if (day > newest) newest = day;
    // The manual editor counts seven calendar dates, even if the last
    // mornings are blank. Ignore an older window or a fully empty last week.
    if (size === 7 && model.weekEnd > newest && Date.parse(model.weekEnd) - Date.parse(newest) < 7 * DAY)
      newest = model.weekEnd;
    // Clamp the very first supported dates to the calendar rather than
    // generating an input the viewer cannot read.
    const start = Math.max(Date.UTC(2000, 0, 1), Date.parse(newest) - (2 * size - 1) * DAY);
    return [0, size - 1, size, 2 * size - 1].map((i) => iso(start + i * DAY));
  }

  function comparisonOptions(model, data, choice) {
    const years = model.years.filter((year) => year !== data.year && available(model, year).includes(data.key));
    if (!years.length) return { years, selected: null };
    if (choice === "history" || years.includes(choice)) return { years, selected: choice };
    const earlier = years.filter((year) => year < data.year);
    const later = years.filter((year) => year > data.year).reverse();
    // An incomplete intervening year can have no dates in common with the chosen one.
    // Split clock times are a result to explain, not a reason to pick a more distant year.
    const selected = [...earlier, ...later].find((year) => {
      const { change, ambiguous, uncertain } = comparison(model, data, year, true);
      return change !== null || ambiguous || uncertain;
    });
    return { years, selected: selected ?? "history" };
  }

  return {
    collection,
    trend,
    trendDay,
    meanHrv,
    stageSummary,
    stageMismatch,
    trendOverlap,
    trendClocks,
    clockStart,
    clockScale,
    available,
    describe,
    comparison,
    comparisonOptions,
    priorNights,
    ranges,
    marked,
    latestRanges,
    delta,
    isClock,
    isDuration: (key) => durations.includes(key),
    wrap,
    median,
    displayMedian,
  };
})();
