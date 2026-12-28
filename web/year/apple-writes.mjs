// Oura can write another sequence of stages for the same night without removing
// the first one from Health. See https://github.com/tryVital/vital-ios/pull/389
// This is an estimate. Keep both sets for the normal overlap rules if in doubt.
//
// A row that needs a note is copied with a "write" field: "revised" when it comes from the sequence kept in
// place of older ones, "uncertain" when both sets stay and they do not give the same night.
export const AppleWrites = (() => {
  const isRing = (name) => /\bOura\b/i.test(name.normalize("NFD").replace(/\p{M}/gu, ""));
  const EDGE = 90 * 60;
  const DAY = 86400;
  // Oura gives stages in steps of five minutes. A total difference of one step is not worth a second look.
  const STEP = 5 * 60;

  // Prefer sync versions. Without them, require a common creation second for
  // each complete sequence. Never use a single newer record to erase a night.
  function replacement(group, skipped, before) {
    if (group.length < 4) return null;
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
    let trimsStart = false, trimsEnd = false;
    for (const rows of batches.values()) {
      const stages = new Set(rows.map((s) => s.stage).filter((s) => s !== "awake"));
      if (stages.size < 2 || stages.has("asleep")) return null;
      const start = rows[0].start,
        end = rows.at(-1).end;
      const shared = Math.min(end, last) - Math.max(start, first);
      if (end - start > DAY || Math.abs(start - first) > EDGE || end - last > EDGE) return null;
      if (shared * 2 < end - start) return null;
      if (start < first) trimsStart = true;
      if (last < end) trimsEnd = true;
    }
    // Only a missing edge that would remove recorded time matters. Ignore a
    // clearly older write. One save can span consecutive creation seconds.
    const cutoff = latest[0][key] - (key === "created" ? 1 : 0);
    if (trimsStart && before[key](group[0].start, cutoff)) return null;
    for (const record of skipped) {
      if (record[key] != null && record[key] < cutoff) continue;
      if ((trimsStart && record.start < first) || (trimsEnd && record.start >= last)) return null;
    }
    return latest;
  }

  // Another period (for example a nap) can fall inside the 90 minutes
  // before a rewrite. A damaged record there may apply to both periods.
  // Starts only move forward, so keep the newest possible write in a
  // sliding window instead of rechecking every damaged stage for each nap.
  function beforeStart(skipped, key) {
    const rank = (record) => record[key] ?? Infinity;
    const recent = [];
    let at = 0, head = 0;
    return (start, cutoff) => {
      const from = start - EDGE;
      while (head < recent.length && recent[head].start < from) head++;
      if (head && head * 2 >= recent.length) {
        recent.splice(0, head);
        head = 0;
      }
      while (at < skipped.length && skipped[at].start < start) {
        const row = skipped[at++];
        if (row.start < from) continue;
        // A later start with an equal or newer write also expires later.
        while (recent.length > head && rank(recent.at(-1)) <= rank(row)) recent.pop();
        recent.push(row);
      }
      return head < recent.length && rank(recent[head]) >= cutoff;
    };
  }

  // Split where nothing was recorded. Only the start of a rejected interval
  // can place it within a stretch. Never let its end bridge separate nights.
  function* stretches(sorted, skipped) {
    let at = 0;
    for (let i = 0; i < sorted.length;) {
      const start = sorted[i].start;
      let end = sorted[i].end;
      const first = i++;
      while (i < sorted.length && sorted[i].start <= end) end = Math.max(end, sorted[i++].end);
      while (at < skipped.length && skipped[at].start < start) at++;
      const from = at;
      while (at < skipped.length && skipped[at].start <= end) at++;
      yield { group: sorted.slice(first, i), rejected: skipped.slice(from, at) };
    }
  }

  // The writes found in one stretch. A record without a readable identity counts as the oldest.
  function writesOf(rows) {
    const key = rows.every((s) => s.version != null) ? "version" : "created";
    const writes = new Map();
    for (const row of rows) {
      const id = row[key] ?? -1;
      if (writes.has(id)) writes.get(id).rows.push(row);
      else writes.set(id, { id, rows: [row] });
    }
    const list = [...writes.values()].sort((a, b) => a.id - b.id);
    if (key === "version" || list.length < 2) return list;

    // One save can spread over consecutive creation seconds. Join them unless they cover the same time.
    const saves = [];
    for (let i = 0; i < list.length;) {
      const run = [list[i++]];
      while (i < list.length && run.at(-1).id >= 0 && list[i].id === run.at(-1).id + 1) run.push(list[i++]);
      const joined = run.flatMap((write) => write.rows.map((row) => ({ row, id: write.id })));
      joined.sort((a, b) => a.row.start - b.row.start || a.row.end - b.row.end);
      let last = null;
      const apart = joined.every((item) => {
        const free = !last || item.id === last.id || item.row.start >= last.row.end;
        if (!last || item.row.end > last.row.end) last = item;
        return free;
      });
      if (apart) saves.push({ id: run[0].id, rows: joined.map((item) => item.row) });
      else for (const write of run) saves.push(write);
    }
    return saves;
  }

  // Finds the records whose writes leave two possible nights. Either the writes contradict each other, or a
  // newer one covers only a part of an older one: a shorter night, or an update of that part alone?
  // Copies, writes that only touch and a newer write that only adds time give the same night both ways.
  function doubtful(group) {
    const found = new Set();
    const writes = writesOf(group);
    if (writes.length < 2) return found;
    const split = compare(writes);
    // What a newer write leaves out of an older one, or what they share if that is less. Small steps add up.
    const partial = ({ time, own }) => Math.min(own, time - own);
    const left = writes.reduce((sum, write) => sum + partial(write), 0);
    for (const write of writes) {
      if ((split > STEP && write.contradicted > 0) || (left > STEP && partial(write) > 0))
        for (const row of write.rows) found.add(row);
    }
    return found;
  }

  // Adds to each write, in seconds: the time it covers, the part that no newer write covers (own) and the
  // part where writes contradict each other. Returns the total of the contradictions.
  function compare(writes) {
    const edges = [];
    for (const write of writes) {
      const stages = { asleep: 0, core: 0, deep: 0, rem: 0, awake: 0 };
      Object.assign(write, { time: 0, own: 0, contradicted: 0, open: 0, stages, at: 0, seen: 0 });
      for (const { start, end, stage } of write.rows)
        edges.push({ at: start, step: 1, stage, write }, { at: end, step: -1, stage, write });
    }
    edges.sort((a, b) => a.at - b.at);

    // How many of the open writes say the same thing. Awake wins inside a write, like in AppleNights.
    const said = new Map();
    function tell({ open, stages }, step) {
      if (!open) return;
      const word = stages.awake ? "awake" : ["core", "deep", "rem"].filter((stage) => stages[stage]).join("+");
      const count = (said.get(word) ?? 0) + step;
      if (count) said.set(word, count);
      else said.delete(word);
    }
    const times = [];
    let split = 0;
    for (let i = 0; i < edges.length;) {
      const at = edges[i].at;
      times.push(at);
      for (; i < edges.length && edges[i].at === at; i++) {
        const { write, stage, step } = edges[i];
        tell(write, -1);
        if (write.open) {
          write.time += at - write.at;
          write.contradicted += split - write.seen;
        }
        write.at = at;
        write.seen = split;
        write.open += step;
        write.stages[stage] += step;
        tell(write, 1);
      }
      // "Asleep" is the empty word. It names no stage, so only awake contradicts it.
      const allowed = said.has("") && !said.has("awake") ? 2 : 1;
      if (said.size > allowed) split += edges[i].at - at;
    }

    // From the newest write to the oldest, each one takes the time that is still free.
    const index = new Map(times.map((at, i) => [at, i]));
    const next = times.map((_, i) => i);
    function free(i) {
      while (next[i] !== i) i = next[i] = next[next[i]];
      return i;
    }
    for (const write of [...writes].sort((a, b) => b.id - a.id)) {
      for (const { start, end } of write.rows) {
        const to = index.get(end);
        for (let i = free(index.get(start)); i < to; i = free(i)) {
          write.own += times[i + 1] - times[i];
          next[i] = i + 1;
        }
      }
    }
    return split;
  }

  function select(name, samples, rejected = []) {
    if (!isRing(name) || !samples.some((s) => s.version != null || s.created != null))
      return { rows: samples, revisions: 0 };
    // Keep unusable records for AppleNights' skipped count. They must not join
    // distinct nights or prevent a complete replacement of an older sequence.
    const skipped = [];
    const sorted = [];
    for (const sample of samples) {
      if (sample.end > sample.start && sample.end - sample.start <= DAY) sorted.push(sample);
      else skipped.push(sample);
    }
    sorted.sort((a, b) => a.start - b.start || a.end - b.end);
    const rows = [...skipped];
    for (const record of rejected) skipped.push(record);
    skipped.sort((a, b) => a.start - b.start);
    const before = { version: beforeStart(skipped, "version"), created: beforeStart(skipped, "created") };
    let revisions = 0;
    for (const stretch of stretches(sorted, skipped)) {
      const { group } = stretch;
      const updated = replacement(group, stretch.rejected, before);
      if (updated) {
        revisions++;
        for (const record of updated) rows.push({ ...record, write: "revised" });
        continue;
      }
      const found = doubtful(group);
      for (const record of group) rows.push(found.has(record) ? { ...record, write: "uncertain" } : record);
    }
    return { rows, revisions };
  }
  return { select, isRing };
})();
