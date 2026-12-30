// A tag describes an event. Its date alone cannot say which night to mark.
// Expose only names with their distinct start dates, never notes or identifiers.
export const makeTagDates = (records) => {
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  const standard = /^tag_[a-z0-9_]{1,120}$/i;
  const value = text => !text || text.trim().toLowerCase() === "null" ? "" : text.trim();
  const named = label => label && label.length <= 160 && !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(label);
  const fail = code => { throw Object.assign(new Error(code), { code }); };

  async function table(read, fields, signal) {
    const content = await read();
    signal?.throwIfAborted();
    const data = new TextDecoder("utf-8", { fatal: true }).decode(await content.arrayBuffer());
    signal?.throwIfAborted();
    for (const delimiter of [";", "\t", ","]) {
      const rows = records.csvRows(data, delimiter);
      let header;
      try {
        header = rows.next().value?.map(s => s.trim().toLowerCase());
      } catch {
        continue;
      }
      if (!header || !fields.every(name => header.includes(name))) continue;
      if (new Set(header).size !== header.length) fail("TAG_HEADER");
      return { rows, width: header.length, column: Object.fromEntries(header.map((name, i) => [name, i])) };
    }
    fail("TAG_HEADER");
  }

  async function labels(read, signal) {
    const names = new Map();
    if (!read) return names;
    const { column, rows, width } = await table(read, ["id", "name"], signal);
    for (const row of rows) {
      if (row.length !== width) fail("TAG_HEADER");
      const id = value(row[column.id]).toLowerCase(), label = value(row[column.name]).normalize("NFC");
      if (!uuid.test(id) || !named(label)) continue;
      names.set(id, names.has(id) && names.get(id) !== label ? null : label);
      if (names.size > 40000) fail("TAG_SIZE");
    }
    // Two ids with the same name could describe different choices.
    const seen = new Map();
    for (const [id, label] of names) {
      if (seen.has(label)) {
        names.set(seen.get(label), null);
        names.set(id, null);
      }
      seen.set(label, id);
    }
    return names;
  }

  async function read(sources, file, signal) {
    const legacy = file === "tag.csv";
    if (!legacy && file !== "enhancedtag.csv") fail("TAG_SELECTION");
    const fields = legacy ? ["day", "tags"] : ["start_day", "tag_type_code"];
    const { column, rows, width } = await table(sources.get(file), fields, signal);
    const names = legacy ? await labels(sources.get("customtagtype.csv"), signal) : null;
    const events = new Map();
    const warnings = { skipped: 0, unnamed: 0, conflicts: 0, multiple: 0 };
    let count = 0, entries = 0;
    for (const row of rows) {
      if (++count > 40000) fail("TAG_SIZE");
      if (row.length !== width) {
        warnings.skipped++;
        continue;
      }
      const day = records.isoDay(value(row[column[fields[0]]]));
      const raw = value(row[column[fields[1]]]);
      if (!raw) {
        // Oura also exports notes without a tag. A name alone cannot establish a tag.
        if (!legacy && value(row[column.custom_name])) warnings.skipped++;
        continue;
      }
      let codes;
      if (legacy) {
        try { codes = JSON.parse(raw); } catch { codes = null; }
      } else {
        codes = [raw];
      }
      if (!day || !Array.isArray(codes) || codes.length > 100 || codes.some(code => typeof code !== "string")) {
        warnings.skipped++;
        continue;
      }
      entries += codes.length;
      if (entries > 100000) fail("TAG_SIZE");
      const tags = new Set();
      for (const code of codes) {
        if (standard.test(code)) tags.add(code);
        else if (legacy ? uuid.test(code) : code === "custom") {
          const label = legacy ? names.get(code.toLowerCase()) : value(row[column.custom_name]).normalize("NFC");
          if (named(label)) tags.add("custom:" + label);
          else warnings.unnamed++;
        } else warnings.skipped++;
      }
      if (!tags.size) continue;
      const end = legacy ? null : records.isoDay(value(row[column.end_day]));
      const multiple = Boolean(end && end > day);
      const id = value(row[column.id]) || count;
      const keys = [...tags].sort();
      const previous = events.get(id);
      if (!events.has(id)) events.set(id, { day, keys, multiple });
      else if (previous && (previous.day !== day || JSON.stringify(previous.keys) !== JSON.stringify(keys))) {
        events.set(id, null);
        warnings.conflicts++;
      } else if (previous && multiple) previous.multiple = true;
    }
    const options = new Map();
    for (const event of events.values()) {
      if (!event) continue;
      if (event.multiple) warnings.multiple++;
      for (const key of event.keys) {
        if (!options.has(key)) options.set(key, new Set());
        options.get(key).add(event.day);
        if (options.size > 1000) fail("TAG_SIZE");
      }
    }
    const tags = [...options].map(([key, dates]) => {
      const custom = key.startsWith("custom:");
      return { custom, name: custom ? key.slice(7) : key, dates: [...dates].sort() };
    }).sort((a, b) => a.name.localeCompare(b.name));
    return { tags, warnings };
  }

  function preview(dates, offset, [from, to], nights, marks, length = 1) {
    if ((offset !== 0 && offset !== 1) || !Number.isInteger(length) || length < 1 || length > 7) fail("TAG_ALIGNMENT");
    // The reader supplies unique, sorted dates. Expand in calendar days before
    // checking coverage so a missing night cannot shift the end of the window.
    const origins = new Map();
    for (const day of dates) {
      const start = Date.parse(day) + offset * 86400000;
      for (let i = 0; i < length; i++) {
        const time = start + i * 86400000;
        if (!origins.has(time)) origins.set(time, []);
        origins.get(time).push(day);
      }
    }
    const add = [], rows = [];
    for (const [time, days] of origins) {
      const night = new Date(time).toISOString().slice(0, 10);
      const state = night < from || night > to ? "outside" :
        !nights.has(night) ? "missing" : marks.has(night) ? "marked" : "add";
      if (state === "add") add.push(night);
      rows.push({ days, night, state });
    }
    return { rows, add };
  }

  return { read, preview };
};
