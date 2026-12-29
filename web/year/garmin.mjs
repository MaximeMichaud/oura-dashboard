// Only extracted sleep files from Garmin's account export. See the format
// references in docs/sleep-year.md. Never treat a time window as sleep.
export const GarminSleep = (() => {
  const confirmed = new Set(["AUTO_CONFIRMED_FINAL", "ENHANCED_CONFIRMED_FINAL"]);
  const limit = 64 * 1024 * 1024;
  const fail = (code, skipped, fileIndex) => {
    throw Object.assign(new Error("Cannot compare this Garmin export."), { code, skipped, fileIndex });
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
    // Use Garmin's calendar date even across a time-zone boundary. Flag
    // impossible dates instead of shifting the night to the clock's UTC day.
    const day = Date.parse(record.calendarDate) / 86400000;
    if (Math.abs(day - Math.floor(end / 86400)) > 1) return "mismatch";
    return { start, end, sleep, copies: 1 };
  }

  async function read(files, signal) {
    if (!files.length || files.length > 64) fail("LIMIT");
    let bytes = 0;
    let profile;
    for (const [i, file] of files.entries()) {
      bytes += file.size;
      if (!Number.isSafeInteger(bytes) || bytes > limit) fail("LIMIT");
      if (!/(^|_)sleepData\.json$/i.test(file.name)) fail("NAME", undefined, i + 1);
      if (files.length > 1) {
        // Only the first two underscores separate the export dates.
        // Compare the entire remaining profile, including underscores and case.
        const part = /^[^_]+_[^_]+_(.+)_sleepData\.json$/i.exec(file.name)?.[1];
        if (!part || (profile && profile !== part)) fail("PROFILE");
        profile = part;
      }
    }

    const days = new Map();
    const skipped = {};
    const omit = (key) => { skipped[key] = (skipped[key] || 0) + 1; };
    let count = 0;
    for (const [i, file] of files.entries()) {
      const invalidFile = () => fail("FORMAT", undefined, i + 1);
      signal?.throwIfAborted();
      const data = await file.arrayBuffer().catch(invalidFile);
      signal?.throwIfAborted();
      let rows;
      try {
        rows = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
      } catch {
        invalidFile();
      }
      if (!Array.isArray(rows)) invalidFile();
      count += rows.length;
      if (count > 20000) fail("LIMIT");
      for (const record of rows) {
        if (!record || typeof record !== "object" || Array.isArray(record) ||
          !("sleepWindowConfirmationType" in record || "sleepStartTimestampGMT" in record ||
            "sleepEndTimestampGMT" in record)) invalidFile();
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
    // Resolve duplicates within each date first. Among the remaining
    // candidates one physical sleep interval may not supply two dates.
    const windows = new Map();
    for (const [day, value] of days) {
      if (typeof value === "string") continue;
      const key = value.start + "/" + value.end;
      const other = windows.get(key);
      if (other) {
        days.set(other, "window");
        days.set(day, "window");
      } else windows.set(key, day);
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
