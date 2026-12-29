// Only extracted sleep files from Garmin's account export. See the format
// references in docs/sleep-year.md. Never treat a time window as sleep.
export const GarminSleep = (() => {
  const confirmed = new Set(["AUTO_CONFIRMED_FINAL", "ENHANCED_CONFIRMED_FINAL"]);
  const limit = 64 * 1024 * 1024;
  const fail = (code, skipped) => {
    throw Object.assign(new Error("Cannot compare this Garmin export."), { code, skipped });
  };
  const validDay = (day) => typeof day === "string" && /^\d{4}-\d\d-\d\d$/.test(day) &&
    new Date(day).toJSON()?.slice(0, 10) === day;
  function instant(gmt) {
    // The GMT fields can omit the Z. Treat them as UTC, even on a DST boundary.
    const match = typeof gmt === "string" &&
      /^(\d{4}-\d\d-\d\d)[T ]([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(\.\d{1,9})?Z?$/.exec(gmt);
    if (!match || !validDay(match[1])) return null;
    const [, date, hh, mm, ss, fraction = ""] = match;
    return Date.parse(date) / 1000 + hh * 3600 + mm * 60 + Number(ss) + Number(fraction);
  }

  function measure(record) {
    if (!confirmed.has(record.sleepWindowConfirmationType)) return "unconfirmed";
    const start = instant(record.sleepStartTimestampGMT);
    const end = instant(record.sleepEndTimestampGMT);
    if (start == null || end == null || end <= start || end - start > 86400) return "incomplete";
    // Older records omit REM. Accept those only if the other fields account
    // for the full interval. Never infer a separate REM reading.
    const { deepSleepSeconds: deep, lightSleepSeconds: light, remSleepSeconds: rem = 0,
      awakeSleepSeconds: awake } = record;
    if (![deep, light, rem, awake].every(x => Number.isInteger(x) && x >= 0 && x <= 86400))
      return "incomplete";
    const sleep = deep + light + rem;
    if (sleep <= 0 || sleep + awake !== end - start) return "incomplete";
    return { start, end, sleep, copies: 1 };
  }

  async function read(files, signal) {
    if (!files.length || files.length > 64) fail("LIMIT");
    let bytes = 0;
    let profile;
    for (const file of files) {
      bytes += file.size;
      if (!Number.isSafeInteger(bytes) || bytes > limit) fail("LIMIT");
      if (!/(^|_)sleepData\.json$/i.test(file.name)) fail("NAME");
      if (files.length > 1) {
        const part = /^[^_]+_[^_]+_([^_]+)_sleepData\.json$/i.exec(file.name)?.[1];
        if (!part || (profile && profile !== part)) fail("PROFILE");
        profile = part;
      }
    }

    const days = new Map();
    const skipped = {};
    const omit = (key) => { skipped[key] = (skipped[key] || 0) + 1; };
    let count = 0;
    for (const file of files) {
      signal?.throwIfAborted();
      const data = await file.arrayBuffer().catch(() => fail("FORMAT"));
      signal?.throwIfAborted();
      let rows;
      try {
        rows = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
      } catch {
        fail("FORMAT");
      }
      if (!Array.isArray(rows)) fail("FORMAT");
      count += rows.length;
      if (count > 20000) fail("LIMIT");
      for (const record of rows) {
        if (!record || typeof record !== "object" || Array.isArray(record) ||
          !("sleepWindowConfirmationType" in record || "sleepStartTimestampGMT" in record ||
            "sleepEndTimestampGMT" in record)) fail("FORMAT");
        const day = record.calendarDate;
        if (!validDay(day) || day < "2000-01-01" || day > "2100-12-31") {
          omit("date");
          continue;
        }
        const reading = measure(record);
        const old = days.get(day);
        if (!old) days.set(day, reading);
        else if (typeof old === "object" && old.sleep === reading.sleep &&
          old.start === reading.start && old.end === reading.end) old.copies++;
        else if (old !== reading) days.set(day, "conflict");
      }
    }
    const nights = [], excluded = [];
    let repeated = 0;
    for (const day of [...days.keys()].sort()) {
      const value = days.get(day);
      if (typeof value === "string") {
        omit(value);
        excluded.push([day, value]);
      } else {
        nights.push({ day, sleep: value.sleep });
        repeated += value.copies - 1;
      }
    }
    if (!nights.length) fail("NONE", skipped);
    return { nights, repeated, skipped, excluded };
  }
  return { read };
})();
