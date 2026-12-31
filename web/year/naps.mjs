// The public Oura sleep types distinguish confirmed short sleeps ("sleep"
// and "late_nap") from automatic long sleeps, rest and deleted records.
// https://cloud.ouraring.com/v2/static/json/openapi-1.44.json · PublicSleepType
// Use the day assigned in the file, even for naps after the 18:00 boundary.
export const NapTotals = (() => {
  const isNap = type => type === "sleep" || type === "late_nap";
  const error = code => Object.assign(new Error("Could not count naps."), { code });
  const measured = row => row.sleep != null && timed(row) && row.sleep <= row.end - row.start;
  const timed = row => row.end > row.start && row.end - row.start <= 86400;
  const empty = day => ({ day, count: 0, seconds: 0, missing: 0, conflict: 0, overlap: 0 });

  // Keep the original nap count independent. A single disputed interval
  // rules out the entire date for the combined total, even its good rows.
  function include(days, row, nap, conflict, clash) {
    const { day, sleep } = row;
    if (!days.has(day)) days.set(day, { day, main: 0, other: 0, naps: 0, status: "ok" });
    const d = days.get(day);
    // Report the same reason whichever version was read first.
    if (conflict) d.status = "conflict";
    else if (clash && d.status !== "conflict") d.status = "overlap";
    else if (!measured(row) && d.status === "ok") d.status = "incomplete";
    if (d.status !== "ok") return;
    if (nap) d.naps += sleep;
    else {
      d.other += Math.min(sleep, d.main);
      d.main = Math.max(sleep, d.main);
    }
  }

  function summarize(records) {
    const ids = new Map(), seen = new Map(), days = new Map();
    const windows = [], uncertain = new Set(), sessions = new Map();
    let skipped = 0, copies = 0, rows = 0;
    for (const row of records) {
      if (++rows > 200000) throw error("LIMIT");
      if (!row) {
        skipped++;
        continue;
      }
      const { id, type, day, sleep, start, end } = row;
      const nap = isNap(type);
      const main = type === "long_sleep";
      const key = JSON.stringify([nap ? "nap" : type, day, sleep, start, end]);
      // A deleted or rejected record with the same ID makes an earlier
      // version uncertain. It is never a sleep interval in its own right.
      if (id) {
        if (!ids.has(id)) ids.set(id, key);
        else if (ids.get(id) !== key) ids.set(id, null);
      }
      if (!main && !nap) {
        if (type !== "rest" && type !== "deleted") skipped++;
        continue;
      }
      if (!day) skipped++;
      // Different IDs can describe the very same interval. Keep all IDs
      // until conflicts are resolved, but never return one to the view.
      if (timed(row) && seen.has(key)) {
        const prior = seen.get(key);
        if (id) prior.ids.push(id);
        copies++;
        continue;
      }
      const item = { row, key, ids: id ? [id] : [], nap, clash: false };
      if (timed(row)) seen.set(key, item);
      else if (day) uncertain.add(day);
      windows.push(item);
    }

    // At most one comparison per interval after sorting. If an earlier
    // interval overlaps this one, the one ending last does too. Any other
    // active interval already crossed that one. Touching endpoints are fine.
    const ordered = windows.filter(item => timed(item.row)).sort((a, b) => a.row.start - b.row.start);
    let last;
    for (const item of ordered) {
      if (last && item.row.start < last.row.end) item.clash = last.clash = true;
      if (!last || item.row.end > last.row.end) last = item;
    }
    for (const { row, key, ids: names, nap, clash } of windows) {
      if (!row.day) continue;
      const conflict = names.some(name => ids.get(name) !== key);
      include(sessions, row, nap, conflict, clash);
      if (!nap && (!row.sleep || conflict)) {
        skipped++;
        continue;
      }
      if (!days.has(row.day)) days.set(row.day, empty(row.day));
      if (!nap) continue;
      const day = days.get(row.day);
      if (conflict) day.conflict++;
      else if (!measured(row) || uncertain.has(row.day)) day.missing++;
      else if (clash) day.overlap++;
      else {
        day.count++;
        day.seconds += row.sleep;
      }
    }
    if (!sessions.size) throw error("EMPTY");
    const dates = [...days.values()].sort((a, b) => a.day < b.day ? -1 : 1);
    // An interval without usable times cannot be checked against a nap on
    // the next or previous Oura day. Keep that nap and flag it for review.
    if (uncertain.size) {
      for (const date of dates) {
        if (!date.count) continue;
        const at = Date.parse(date.day + "T00:00:00Z");
        const nearby = offset => uncertain.has(new Date(at + offset * 86400000).toISOString().slice(0, 10));
        if (nearby(-1) || nearby(1)) date.checkNearby = true;
      }
    }
    const all = [...sessions.values()].sort((a, b) => a.day < b.day ? -1 : 1).map(d => {
      const seconds = d.main + d.other + d.naps;
      if (d.status === "ok" && seconds > 86400) d.status = "over_24h";
      return d.status === "ok" ? { ...d, seconds } : { day: d.day, status: d.status };
    });
    const years = [...new Set(all.map(d => Number(d.day.slice(0, 4))))].reverse();
    return { dates, years, skipped, copies, all };
  }

  function year(report, y) {
    if (!report.years.includes(y)) return null;
    const dates = report.dates.filter(d => d.day.startsWith(y + "-"));
    function sum(list) {
      const totals = { count: 0, seconds: 0, days: 0, missing: 0, conflict: 0, overlap: 0, recorded: list.length };
      for (const day of list) {
        if (day.count) totals.days++;
        for (const field of ["count", "seconds", "missing", "conflict", "overlap"]) totals[field] += day[field];
      }
      totals.excluded = totals.missing + totals.conflict + totals.overlap;
      return totals;
    }
    const months = Array.from({ length: 12 }, (_, i) => sum(dates.filter(d => Number(d.day.slice(5, 7)) === i + 1)));
    return { y, ...sum(dates), months, dates: dates.filter(d => d.count || d.missing || d.conflict || d.overlap) };
  }

  function combined(report, y, month = 0) {
    const period = month ? y + "-" + String(month).padStart(2, "0") : String(y);
    const dates = report.all.filter(d => d.day.startsWith(period + "-"));
    const result = { dates, period, count: 0, main: 0, other: 0, naps: 0, seconds: 0 };
    for (const date of dates) {
      if (date.status !== "ok") continue;
      result.count++;
      for (const key of ["main", "other", "naps", "seconds"]) result[key] += date[key];
    }
    return result;
  }

  function combinedCsv({ dates }) {
    const lines = ["day,main_sleep_seconds,other_long_sleep_seconds,nap_sleep_seconds,total_sleep_seconds,status"];
    for (const d of dates) lines.push([d.day, d.main || "", d.other || "", d.naps || "", d.seconds, d.status].join(","));
    return lines.join("\n") + "\n";
  }

  function csv({ dates }) {
    const lines = ["day,recorded_naps,nap_sleep_seconds,unchecked_time,conflicting_id,overlap"];
    for (const d of dates) {
      lines.push([d.day, d.count || "", d.seconds || "", d.missing, d.conflict, d.overlap].join(","));
    }
    return lines.join("\n") + "\n";
  }

  async function read(files, archive, records, signal) {
    if (files.length !== 1) throw error("SELECTION");
    let [file] = files;
    if (await archive.looksLikeZip(file)) file = await archive.read(file);
    else if (!/\.csv$/i.test(file.name)) throw error("SELECTION");
    signal?.throwIfAborted();
    const rows = await records.episodes(file);
    signal?.throwIfAborted();
    return summarize(rows);
  }

  return { read, summarize, year, csv, combined, combinedCsv };
})();

// The nap count is independent from the main report. Only aggregated days
// and exclusion counts survive parsing, for the lifetime of this dialog.
export const napPicker = ({ el, node, t, download, format, address }) => {
  const get = id => el("naps-" + id);
  const select = get("year"), months = get("months").tBodies[0], dates = get("dates").tBodies[0];
  const number = n => n.toLocaleString(t("en-US", "fr-CA"));
  const total = n => number(n) + t(n === 1 ? " nap" : " naps", n > 1 ? " siestes" : " sieste");
  let report, requested;

  function issue(error) {
    const explanations = {
      SELECTION: t("Choose one Oura ZIP or the original sleep CSV.", "Choisissez un ZIP Oura ou le CSV de sommeil d’origine."),
      EMPTY: t("No short or long sleep records found. Check the type and day columns in sleepmodel.csv.",
        "Aucun sommeil court ou long trouvé. Vérifiez les colonnes type et day de sleepmodel.csv."),
      LIMIT: t("Choose a sleep file with at most 200,000 rows.",
        "Choisissez un fichier de sommeil de 200 000 lignes au maximum."),
    };
    return explanations[error.code] ?? yearFileMessage(error.message, t(false, true));
  }

  function coverage(y) {
    const count = report.all.filter(d => d.day.startsWith(y + "-")).length;
    const days = (Date.UTC(y + 1, 0) - Date.UTC(y, 0)) / 86400000;
    return t("Dates with sleep records", "Dates avec relevés de sommeil") + " · " + count + " / " + days;
  }

  function notes(year) {
    const warnings = [];
    if (requested && !report.years.includes(requested)) warnings.push(t(
      "No sleep records for " + requested + ". Showing " + year.y,
      "Aucun relevé de sommeil pour " + requested + ". Année affichée · " + year.y,
    ));
    const note = (n, en, fr) => { if (n) warnings.push(t(en, fr) + " · " + number(n)); };
    note(year.missing, "Uncertain times or durations", "Horaires ou durées à vérifier");
    note(year.conflict, "Conflicting versions", "Versions en conflit");
    note(year.overlap, "Overlapping intervals", "Chevauchements");
    if (year.excluded) warnings.unshift(t("Naps excluded this year", "Siestes écartées cette année"));
    note(report.skipped, "Other unusable rows in the file", "Autres lignes inutilisables du fichier");
    note(report.copies, "Repeated rows in the file", "Lignes en double dans le fichier");
    if (year.dates.some(d => d.checkNearby)) warnings.push(t(
      "Check the dates marked †. A counted nap may overlap a sleep record with missing or invalid times on the previous or next date.",
      "Vérifiez les dates marquées †. Un chevauchement est possible avec un sommeil de la veille ou du lendemain dont les horaires manquent ou sont invalides.",
    ));
    get("warnings").textContent = warnings.join(". ");
    get("warnings").hidden = !warnings.length;
  }

  const period = get("period");
  function combined() {
    return report && NapTotals.combined(report, Number(select.value), Number(period.value));
  }

  function showCombined() {
    const result = combined();
    if (!result) return;
    const { dates, count, main, other, naps, seconds } = result;
    const total = get("total"), issues = get("issues");
    total.replaceChildren();
    const checked = dates.length - count;
    if (count) {
      total.append(node("strong", SleepTotals.duration(seconds, format())));
      const list = node("dl", "");
      for (const [label, value] of [
        [t("Longest main sleep per date", "Plus long sommeil principal par date"), main],
        [t("Other main sleep", "Autres sommeils principaux"), other],
        [t("Naps", "Siestes"), naps],
      ]) list.append(node("dt", label), node("dd", SleepTotals.clock(value || null)));
      total.append(list);
    } else total.append(node("strong", dates.length
      ? t("No dates counted", "Aucune date retenue") : t("No records", "Aucun relevé")));
    if (dates.length) total.append(node("span",
      t("Dates counted in the file", "Dates du fichier retenues") + " · " + count + " / " + dates.length));
    const reasons = {
      overlap: t("Overlap", "Chevauchement"),
      incomplete: t("Check times or duration", "Horaires ou durée à vérifier"),
      conflict: t("Conflicting versions", "Versions en conflit"),
      over_24h: t("Over 24 h", "Plus de 24 h"),
    };
    const review = get("review");
    review.open = false;
    review.hidden = !checked;
    get("review-label").textContent = t("Dates set aside", "Dates écartées") + " · " + checked;
    issues.replaceChildren();
    for (const d of dates) {
      if (d.status !== "ok") issues.append(node("li", d.day + " · " + reasons[d.status]));
    }
    get("all-csv").hidden = !dates.length;
  }

  period.onchange = showCombined;
  get("all-csv").onclick = () => {
    const result = combined();
    if (!result?.dates.length) return;
    download(new Blob([NapTotals.combinedCsv(result)], { type: "text/csv;charset=utf-8" }),
      "oura-sleep-with-naps-" + result.period + ".csv");
  };

  function render() {
    const year = report && NapTotals.year(report, Number(select.value));
    if (!year) return;
    const { count, days, seconds, excluded } = year;
    const label = count ? [
      number(days) + t(days === 1 ? " day" : " days", days === 1 ? " jour" : " jours"),
      SleepTotals.duration(seconds, format()) + t(" asleep", " de sommeil"),
    ].join(" · ") : t("No naps counted in these records.", "Aucune sieste comptée dans ces relevés.");
    get("summary").replaceChildren(
      node("strong", !count && excluded ? t("Check dates", "Dates à vérifier") : total(count)),
      node("span", label),
      node("span", coverage(year.y)),
    );
    get("poster").hidden = !count;
    notes(year);
    const chosen = period.value || "0";
    period.replaceChildren(new Option(t("Year ", "Année ") + year.y, "0"),
      ...format().months.map((m, i) => new Option(m + " " + year.y, i + 1)));
    period.value = chosen;
    showCombined();
    months.replaceChildren();
    const list = get("list");
    list.replaceChildren();
    const max = Math.max(...year.months.map(m => m.count));
    for (const [i, m] of year.months.entries()) {
      const row = months.insertRow();
      const name = node("th", format().labels[i]);
      name.scope = "row";
      name.setAttribute("aria-label", format().months[i]);
      row.append(name);
      const known = m.count || (m.recorded && !m.excluded);
      if (!known) row.className = "unread";
      row.insertCell().textContent = known ? m.days : "–";
      const value = row.insertCell();
      value.textContent = (known ? number(m.count) : "–") + (m.excluded ? " *" : "");
      if (m.count) {
        const bar = node("i", "");
        bar.style.width = (100 * m.count / max) + "%";
        bar.setAttribute("aria-hidden", "true");
        value.append(bar);
      }
      const duration = known ? SleepTotals.clock(m.seconds) : "–";
      row.insertCell().textContent = duration;
      // At high zoom, stack the same readings with their units.
      const line = node("li", "");
      const readings = known
        ? [total(m.count), number(m.days) + t(m.days === 1 ? " day" : " days", m.days > 1 ? " jours" : " jour"), duration].join(" · ")
        : "–";
      line.append(node("strong", format().months[i]), node("span", readings + (m.excluded ? " *" : "")));
      list.append(line);
    }
    get("excluded").hidden = !excluded;
    get("detail").hidden = !year.dates.length;
    get("detail").open = false;
    dates.replaceChildren();
    for (const d of year.dates) {
      const row = dates.insertRow();
      const date = node("th", d.day + (d.checkNearby ? " †" : ""));
      if (d.checkNearby) date.setAttribute("aria-label", d.day + t(", possible overlap", ", chevauchement possible"));
      date.scope = "row";
      row.append(date);
      row.insertCell().textContent = d.count ? number(d.count) : "–";
      row.insertCell().textContent = d.count ? SleepTotals.clock(d.seconds) : "–";
      row.insertCell().textContent = number(d.missing + d.conflict + d.overlap);
    }
  }

  function display(data) {
    report = data;
    select.replaceChildren(...report.years.map(y => new Option(y, y)));
    if (requested) {
      if (report.years.includes(requested)) select.value = String(requested);
      get("all").open = true;
    }
    render();
  }

  select.onchange = render;
  get("csv").onclick = () => {
    const year = report && NapTotals.year(report, Number(select.value));
    if (!year?.dates.length) return;
    download(new Blob([NapTotals.csv(year)], { type: "text/csv;charset=utf-8" }), "oura-naps-" + year.y + ".csv");
  };

  const picker = annualFilePicker({
    get, t, address, display, issue, read: NapTotals.read,
    clear(retry) {
      select.replaceChildren();
      report = null;
      if (!retry) {
        requested = null;
        get("requested").textContent = "";
        get("requested").hidden = true;
      }
      for (const id of ["period", "total", "issues", "review-label"]) get(id).replaceChildren();
      dates.replaceChildren();
      months.replaceChildren();
      get("list").replaceChildren();
    },
  });
  return {
    ...picker,
    showFor(year) {
      picker.show();
      requested = year;
      get("requested").textContent = t("Use the same export to check sleep in ", "Reprenez le même export pour vérifier le sommeil en ") + year + ".";
      get("requested").hidden = false;
    },
    card() {
      const year = report && NapTotals.year(report, Number(select.value));
      if (!year?.count) return null;
      return { coverage: coverage(year.y), year: year.y, count: number(year.count), label: t(
        year.count === 1 ? "recorded nap" : "recorded naps",
        year.count === 1 ? "sieste comptée" : "siestes comptées",
      ) };
    },
  };
};
