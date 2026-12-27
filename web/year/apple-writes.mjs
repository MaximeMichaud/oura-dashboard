// Oura can write another sequence of stages for the same night without removing
// the first one from Health. See https://github.com/tryVital/vital-ios/pull/389
// This is an estimate. Keep both sets for the normal overlap rules if in doubt.
export const AppleWrites = (() => {
  const isRing = (name) => /\bOura\b/i.test(name.normalize("NFD").replace(/\p{M}/gu, ""));
  const EDGE = 90 * 60;

  // Prefer sync versions. Without them, require a common creation second for
  // each complete sequence. Never use a single newer record to erase a night.
  function replacement(group) {
    if (group.length < 4 || group.some((row) => row.end <= row.start)) return null;
    const key = group.some((s) => s.version != null) ? "version" : "created";
    const batches = new Map();
    for (const record of group) {
      const id = record[key];
      if (!Number.isSafeInteger(id) || (key === "created" && id < record.end)) return null;
      if (!batches.has(id)) {
        if (batches.size >= 32) return null;
        batches.set(id, []);
      }
      const rows = batches.get(id);
      if (rows.length && record.start !== rows.at(-1).end) return null;
      rows.push(record);
    }
    if (batches.size < 2) return null;
    const latest = batches.get(Math.max(...batches.keys()));
    const first = latest[0].start,
      last = latest.at(-1).end;
    for (const rows of batches.values()) {
      const stages = new Set(rows.map((s) => s.stage).filter((s) => s !== "awake"));
      if (stages.size < 2 || stages.has("asleep")) return null;
      const start = rows[0].start,
        end = rows.at(-1).end;
      const shared = Math.min(end, last) - Math.max(start, first);
      if (end - start > 86400 || Math.abs(start - first) > EDGE || end - last > EDGE) return null;
      if (shared * 2 < end - start) return null;
    }
    return latest;
  }

  function select(name, samples) {
    if (!isRing(name) || !samples.some((s) => s.version != null || s.created != null))
      return { rows: samples, revisions: 0 };
    const sorted = [...samples].sort((a, b) => a.start - b.start || a.end - b.end);
    const rows = [];
    let revisions = 0;
    for (let i = 0; i < sorted.length;) {
      const start = i;
      let end = sorted[i++].end;
      while (i < sorted.length && sorted[i].start <= end) end = Math.max(end, sorted[i++].end);
      const group = sorted.slice(start, i);
      const updated = replacement(group);
      if (updated) revisions++;
      for (const record of updated ?? group) rows.push(record);
    }
    return { rows, revisions };
  }
  return { select, isRing };
})();
