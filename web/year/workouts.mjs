// Workouts are individual sessions. A sleep date is never required.
export const Workouts = (() => {
  const required = ["day", "activity", "start_datetime", "end_datetime"];
  function fail(code) {
    throw Object.assign(new Error(), { code });
  }

  function table(text, records) {
    for (const delimiter of [";", ",", "\t"]) {
      const rows = records.csvRows(text, delimiter);
      let columns;
      try {
        columns = rows.next().value?.map(cell => cell.trim().toLowerCase());
      } catch {
        continue;
      }
      if (!columns || !required.every(key => columns.includes(key))) continue;
      const keys = [...required, "id"];
      if (keys.some(key => columns.indexOf(key) !== columns.lastIndexOf(key))) fail("WORKOUT_HEADER");
      return { rows, width: columns.length, positions: keys.map(key => columns.indexOf(key)) };
    }
    fail("WORKOUT_HEADER");
  }

  async function read(files, archive, records, signal) {
    if (files.length !== 1) fail("WORKOUT_FILE");
    const [file] = files;
    const zipped = await archive.looksLikeZip(file);
    if (!zipped && archive.csvName(file.name) !== "workout.csv") fail("WORKOUT_FILE");
    signal?.throwIfAborted();
    const csv = zipped ? await archive.workoutFile(file, signal) : file;
    signal?.throwIfAborted();
    if (csv.size > 64 * 1024 * 1024) fail("WORKOUT_LIMIT");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await csv.arrayBuffer());
    if (text.includes("\0")) fail("WORKOUT_HEADER");
    signal?.throwIfAborted();
    const { rows, width, positions } = table(text, records);
    const ids = new Map(), seen = new Set(), sessions = [];
    let skipped = 0, copies = 0, count = 0;
    for (const row of rows) {
      if (++count > 40000) fail("WORKOUT_LIMIT");
      if (count % 1000 === 0) {
        await new Promise(resolve => setTimeout(resolve, 0));
        signal?.throwIfAborted();
      }
      if (row.length !== width) {
        skipped++;
        continue;
      }
      const [date, activity, startAt, endAt, id] = positions.map(i => row[i]?.trim());
      if (date.toLowerCase() === "day") fail("WORKOUT_HEADER");
      const day = records.isoDay(date);
      const start = records.instant(startAt)?.at, end = records.instant(endAt)?.at;
      // Export Oura activity codes only. Never use the free-text label as a fallback.
      // Subtract integer microseconds so a half-second tie stays a tie.
      const seconds = Math.round((Math.round(end * 1e6) - Math.round(start * 1e6)) / 1e6);
      if (!day || !/^[a-z][a-z0-9_ -]{0,99}$/i.test(activity) || /^null$/i.test(activity) || !(seconds > 0)) {
        skipped++;
        continue;
      }
      const key = [day, activity, start, end].join("/");
      if (id && !/^null$/i.test(id)) {
        if (ids.has(id) && ids.get(id) !== key) fail("WORKOUT_CONFLICT");
        ids.set(id, key);
      }
      if (seen.has(key)) {
        copies++;
        continue;
      }
      seen.add(key);
      sessions.push({ day, activity, start, end, seconds });
    }
    if (!sessions.length) fail("NO_SESSIONS");
    sessions.sort((a, b) => a.day.localeCompare(b.day) || a.start - b.start);
    return { sessions, copies, skipped, isoDay: records.isoDay };
  }

  function select(report, from, to, activity) {
    if (!report.isoDay(from) || !report.isoDay(to) || from > to) fail("WORKOUT_RANGE");
    const sessions = report.sessions.filter(row => row.day >= from && row.day <= to &&
      (!activity || row.activity === activity));
    const days = new Set(sessions.map(row => row.day)).size;
    // Around midnight, sorting by Oura day isn't necessarily sorting by instant.
    const sorted = sessions.slice().sort((a, b) => a.start - b.start);
    const overlap = sorted.some((row, i) => i > 0 && row.start < sorted[i - 1].end);
    const seconds = overlap ? null : sessions.reduce((sum, row) => sum + row.seconds, 0);
    return { sessions, days, overlap, seconds };
  }

  function csv(selection) {
    return "day,activity,duration_seconds\r\n" +
      selection.sessions.map(row => [row.day, row.activity, row.seconds].join(",") + "\r\n").join("");
  }
  return { read, select, csv };
})();
