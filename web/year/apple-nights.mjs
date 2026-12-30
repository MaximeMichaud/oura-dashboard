// Builds at most one sleep per wake-up date from the readings that one source wrote to Apple Health.
//
// Time counts as asleep when a sleep reading covers it and no awake reading does. Each second counts once
// and a gap adds nothing. Sleep resumed within 90 minutes belongs to the same period. The longest period
// that ends on a local date is kept, which is not necessarily the main sleep chosen by Oura.
//
// With { withFlags: true }, it also lists the wake-up dates to look at again. A date is listed when any period
// that ends on it has the flag, even if a longer one is kept, so each listed date has a night in the result.
// The date is the one of the period as measured here: another reading of the records could end on another date.
export const AppleNights = (() => {
  "use strict";

  const DAY = 86400;
  const GAP = 90 * 60;
  const STAGES = ["asleep", "core", "deep", "rem", "awake"];
  // The page reads the dates from 2000 to 2100.
  const FIRST = Date.UTC(2000, 0, 1) / 1000;
  const LAST = Date.UTC(2101, 0, 1) / 1000;

  // What a period can carry, as bits: stages that overlap, then the notes left by AppleWrites.
  const OVERLAP = 1;
  const UNCERTAIN = 2;
  const REVISED = 4;
  const EXTRA = 8;

  function collect(samples, { withFlags = false, withStages = false, withWindows = false } = {}) {
    const edges = [];
    let skipped = 0;
    for (const sample of samples) {
      if (!readable(sample)) {
        skipped += 1;
        continue;
      }
      const { start, end, offsetStart, offsetEnd, stage } = sample;
      const note = sample.write === "uncertain" || sample.write === "revised" ? sample.write : null;
      edges.push(
        { at: start, step: 1, stage, note, offset: offsetStart },
        { at: end, step: -1, stage, note, offset: offsetEnd },
      );
    }
    edges.sort((a, b) => a.at - b.at);
    const { periods, cancelled } = measure(edges);
    skipped += cancelled;

    const kept = new Map();
    const flags = new Map();
    let extra = 0;
    for (const period of periods) {
      const wake = period.end + period.offsetEnd * 60;
      if (period.end - period.start > DAY || wake < FIRST || wake >= LAST) {
        skipped += 1;
        continue;
      }
      const day = new Date(wake * 1000).toISOString().slice(0, 10);
      flags.set(day, (flags.get(day) ?? 0) | period.flags);
      const other = kept.get(day);
      if (other) {
        extra += 1;
        flags.set(day, flags.get(day) | EXTRA);
      }
      // Periods come in order of time, so the earliest one stays when two are equally long.
      if (!other || period.sleep > other.sleep) kept.set(day, period);
    }

    const nights = [...kept]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([day, { start, end, offsetStart, offsetEnd, sleep, deep, core, rem }]) => ({
        day,
        sleep,
        deep,
        ...(withStages && deep != null ? { core, rem } : {}),
        bed: clock(start, offsetStart),
        wake: clock(end, offsetEnd),
        hrv: null,
        low: null,
      }));
    const days = (flag) => nights.map(({ day }) => day).filter((day) => flags.get(day) & flag);
    const overlapDays = days(OVERLAP);
    const result = { nights, skipped, overlaps: overlapDays.length, extra };
    // Keep only the winning period, in absolute seconds, outside the exportable rows.
    if (withWindows) result.windows = new Map([...kept].map(([day, { start, end }]) => [day, [start, end]]));
    if (!withFlags) return result;
    if (periods.some((period) => period.end - period.start > DAY)) result.overlong = true;
    return { ...result, overlapDays, uncertainDays: days(UNCERTAIN), revisedDays: days(REVISED), extraDays: days(EXTRA) };
  }

  function readable(sample) {
    if (!sample || !STAGES.includes(sample.stage)) return false;
    const { start, end, offsetStart, offsetEnd } = sample;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return false;
    // Local times go from UTC-12:00 to UTC+14:00.
    const real = (offset) => Number.isInteger(offset) && offset >= -720 && offset <= 840;
    return end > start && end - start <= DAY && real(offsetStart) && real(offsetEnd);
  }

  // Walks through time once. Between two edges, the same readings stay open.
  function measure(edges) {
    const open = { asleep: 0, core: 0, deep: 0, rem: 0, awake: 0, uncertain: 0, revised: 0 };
    const periods = [];
    let period = null;
    let asleep = false;
    // The latest stretch of sleep readings covered by awake readings, and whether sleep was measured near it.
    // Its flags go to the periods on both sides.
    let cut = null;
    let cancelled = 0;

    for (let i = 0; i < edges.length;) {
      const from = i;
      const at = edges[from].at;
      for (; i < edges.length && edges[i].at === at; i++) {
        const { stage, note, step } = edges[i];
        open[stage] += step;
        if (note) open[note] += step;
      }
      const seconds = i < edges.length ? edges[i].at - at : 0;

      const phases = (open.core > 0) + (open.deep > 0) + (open.rem > 0);
      const recorded = open.asleep > 0 || phases > 0;
      // "Asleep" names no stage, so it never contradicts one. Awake does.
      const clash = phases + (open.awake > 0) > 1;
      const now = (clash && OVERLAP) | (open.uncertain > 0 && UNCERTAIN) | (open.revised > 0 && REVISED);
      const before = asleep;
      asleep = recorded && open.awake === 0;

      if (before && !asleep) {
        period.end = at;
        period.offsetEnd = offsetAt(edges, from, i, -1);
      }
      if (asleep && !before) {
        if (!period || at - period.end > GAP) {
          period = { start: at, offsetStart: offsetAt(edges, from, i, 1), sleep: 0, deep: 0, core: 0, rem: 0, flags: 0 };
          periods.push(period);
        }
        if (cut && at - cut.end <= GAP) {
          cut.near = true;
          period.flags |= cut.flags;
        }
        if (cut) cut.flags = 0;
      }

      if (asleep) {
        period.sleep += seconds;
        period.flags |= now;
        // Keep stage totals only when every second asleep has exactly one stage.
        if (phases !== 1) period.deep = null;
        else if (period.deep !== null) {
          if (open.deep > 0) period.deep += seconds;
          else if (open.core > 0) period.core += seconds;
          else period.rem += seconds;
        }
      } else if (recorded) {
        if (!cut || at - cut.end > GAP) {
          if (cut && !cut.near) cancelled += 1;
          cut = { near: period !== null && at - period.end <= GAP, flags: 0 };
        }
        cut.end = at + seconds;
        cut.flags |= now;
        if (cut.near) period.flags |= now;
      }
    }
    // Sleep readings that awake readings cover entirely leave nothing to show, so they count as unusable.
    if (cut && !cut.near) cancelled += 1;
    return { periods, cancelled };
  }

  // The UTC offset written where sleep starts (1) or stops (-1): the sleep reading's own, else the one of the
  // awake reading that cuts it. The lowest wins if they disagree, so the order of the file never matters.
  function offsetAt(edges, from, to, step) {
    let found = null;
    for (let i = from; i < to; i++) {
      const edge = edges[i];
      const own = edge.stage !== "awake";
      if (edge.step !== (own ? step : -step)) continue;
      if (!found || (own && !found.own) || (own === found.own && edge.offset < found.offset)) {
        found = { own, offset: edge.offset };
      }
    }
    return found.offset;
  }

  // Whole minutes, like the clocks read from an Oura file.
  function clock(at, offset) {
    return Math.floor(((at + offset * 60) % DAY) / 60);
  }

  return { collect, readable };
})();
