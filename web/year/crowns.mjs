// Count crowns from daily scores, without using nights, steps or the browser's
// time zone. Each daily series has already resolved duplicate dates and conflicts.
export const CrownCounts = (() => {
  const keys = ["sleepScore", "readiness", "activityScore"];
  const earned = score => score >= 85;
  const fail = () => Object.assign(new Error("No daily scores."), { code: "NO_SCORES" });

  function summarize(series) {
    const dates = new Set();
    for (const key of keys) for (const day of series[key]?.values.keys() ?? []) dates.add(day);
    if (!dates.size) throw fail();
    const byYear = new Map();
    for (const day of [...dates].sort()) {
      const year = day.slice(0, 4);
      if (!byYear.has(year)) byYear.set(year, []);
      const scores = keys.map(key => series[key]?.values.get(day) ?? null);
      const crowns = scores.filter(earned).length;
      // Incomplete dates never become a negative answer to the three-score question.
      const triple = scores.includes(null) ? null : crowns === 3;
      byYear.get(year).push({ day, scores, crowns, triple });
    }
    const issues = keys.map(key => {
      const source = series[key];
      return source ? { skipped: source.skipped, conflicts: source.conflicts, empty: !source.values.size } : null;
    });
    return { byYear, issues, unwornScores: series.activityScore?.unworn };
  }

  function totals(rows) {
    const sources = keys.map(() => ({ crowns: 0, count: 0 }));
    let full = 0, triples = 0, crowns = 0;
    for (const row of rows) {
      crowns += row.crowns;
      if (row.triple != null) full++;
      if (row.triple) triples++;
      row.scores.forEach((score, index) => {
        if (score != null) sources[index].count++;
        if (earned(score)) sources[index].crowns++;
      });
    }
    return { crowns, count: rows.length, full, triples: full ? triples : null, sources };
  }

  // Input is chronological. Keep ties in reverse order for the date picker.
  function highs(rows) {
    return keys.map((_, i) => {
      const best = [];
      let count = 0, high = 0;
      for (const row of rows) {
        const score = row.scores[i];
        if (score == null) continue;
        count++;
        if (score < high) continue;
        if (score > high) best.length = 0;
        high = score;
        best.push(row);
      }
      return { count, best: best.reverse() };
    });
  }

  function annual(report, year) {
    const rows = report.byYear.get(year);
    if (!rows) return null;
    const months = Array.from({ length: 12 }, () => []);
    for (const row of rows) months[Number(row.day.slice(5, 7)) - 1].push(row);
    return { ...totals(rows), months: months.map(totals), rows, year };
  }

  // Keep the date printed by Oura, even when the browser is across the date line.
  function calendar({ year, rows }, month) {
    const prefix = year + "-" + String(month).padStart(2, "0") + "-";
    const offset = (new Date(prefix + "01").getUTCDay() + 6) % 7;
    const count = new Date(Date.UTC(Number(year), month, 0)).getUTCDate();
    const readings = new Map(rows.map(({ day, scores }) => [day, scores]));
    const days = Array.from({ length: count }, (_, i) => {
      const day = prefix + String(i + 1).padStart(2, "0");
      return { day, scores: readings.get(day) ?? keys.map(() => null) };
    });
    return { days, offset };
  }

  function csv({ rows }) {
    const lines = ["day,sleep_score,readiness_score,activity_score,crowns_observed,triple_crown"];
    for (const { day, scores, crowns, triple } of rows)
      lines.push([day, ...scores, crowns, triple == null ? "" : Number(triple)].join(","));
    return lines.join("\n") + "\n";
  }

  // Boundaries are dates on Oura's calendar. For one year, clip weeks at
  // January 1 and December 31. Over the whole file, keep Monday to Sunday.
  function periods({ rows, year }, unit, matched, median) {
    const groups = [];
    const step = 86400000;
    const weekly = unit === "week";
    const iso = ms => new Date(ms).toISOString().slice(0, 10);
    const limit = Date.parse(year ? year + "-12-31" : rows.at(-1).day);
    let start = Date.parse(year ? year + "-01-01" : rows[0].day);
    if (!year) {
      const date = new Date(start);
      start -= step * (weekly ? (date.getUTCDay() + 6) % 7 : date.getUTCDate() - 1);
    }
    // Walk the sorted score dates once. No sleep record is required.
    let i = 0;
    while (start <= limit) {
      const date = new Date(start);
      const last = weekly ? start + ((7 - date.getUTCDay()) % 7) * step
        : Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0);
      const end = year ? Math.min(last, limit) : last;
      const to = iso(end);
      const scores = keys.map(() => []);
      let common = 0;
      while (i < rows.length && rows[i].day <= to) {
        const row = rows[i++];
        if (!row.scores.includes(null)) common++;
        else if (matched) continue;
        row.scores.forEach((n, k) => { if (n != null) scores[k].push(n); });
      }
      groups.push({ from: iso(start), to, dates: (end - start) / step + 1, common,
        values: scores.map(median), counts: scores.map(list => list.length) });
      start = end + step;
    }
    return groups;
  }

  function periodCSV(groups, matched, line = cells => cells.join(",")) {
    const lines = [line(["from", "to", "calendar_days", "days_with_all_three", "basis",
      "sleep_score_median", "sleep_days", "readiness_score_median", "readiness_days", "activity_score_median", "activity_days"])];
    for (const g of groups)
      lines.push(line([g.from, g.to, g.dates, g.common, matched ? "all_three" : "available",
        ...g.values.flatMap((score, i) => [score, g.counts[i]])]));
    return lines.join("\n") + "\n";
  }

  return { keys, earned, summarize, highs, annual, calendar, csv, periods, periodCSV };
})();

// The grid has one tab stop. Arrow keys and pointer input select the same date.
// Only read the already reconciled daily scores, never a sleep record or a step count.
function scoreCalendar({ get, node, t, format, labels }) {
  const month = get("month"), metric = get("score"), grid = get("grid");
  let year, days, index, unworn;

  function selectDay(i, focus = false) {
    if (i < 0 || i >= days.length) return;
    const previous = grid.children[index];
    if (previous) {
      previous.tabIndex = -1;
      previous.setAttribute("aria-pressed", "false");
    }
    index = i;
    const button = grid.children[i];
    button.tabIndex = 0;
    button.setAttribute("aria-pressed", "true");
    const { day, scores } = days[i];
    const name = labels();
    get("reading").style.gridRow = String(i + 2);
    get("reading").replaceChildren(
      node("b", format().date(day, true)),
      ...scores.map((score, k) => node("span", name[k] + " " + (score ?? "–"))),
    );
    if (unworn?.has(day)) get("reading").append(node("span", t("≥24 h of non-wear", "≥24 h de non-port")));
    if (focus) {
      button.focus({ preventScroll: true });
      button.scrollIntoView({ block: "nearest" });
    }
  }

  grid.onkeydown = event => {
    if (!days || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = { ArrowLeft: index - 1, ArrowRight: index + 1, ArrowUp: index - 7,
      ArrowDown: index + 7, Home: 0, End: days.length - 1 }[event.key];
    if (!Number.isInteger(target)) return;
    event.preventDefault();
    selectDay(target, true);
  };

  function paint(keepDay) {
    if (!year) return;
    const { days: rows, offset } = CrownCounts.calendar(year, Number(month.value));
    days = rows;
    const k = metric.selectedIndex;
    const name = labels()[k];
    const readings = days.map(d => d.scores[k]).filter(Number.isFinite);
    const median = OuraYear.median(readings);
    const title = month.selectedOptions[0].textContent + " · " + name;
    grid.setAttribute("aria-label", title);
    get("stats").textContent = readings.length + " / " + days.length + t(" days with a score", " jours avec score")
      + (median == null ? "" : t(" · Median ", " · Médiane ") + median.toLocaleString(t("en-US", "fr-CA")));
    grid.replaceChildren(...days.map(({ day, scores }, i) => {
      const number = scores[k];
      const button = node("button", "");
      const short = node("time", String(i + 1));
      short.dateTime = day;
      button.append(short, " ", node("strong", number ?? "–"));
      if (!i) button.style.setProperty("--first-column", String(offset + 1));
      const crown = CrownCounts.earned(number);
      button.classList.toggle("earned", crown);
      button.classList.toggle("missing", number == null);
      button.tabIndex = -1;
      button.setAttribute("aria-pressed", "false");
      button.setAttribute("aria-description", format().date(day, true) + " · " + name
        + (number == null ? t(" unavailable", " indisponible") : "")
        + (crown ? t(" · Crown", " · Couronne") : ""));
      button.onclick = () => selectDay(i);
      return button;
    }));
    let latest = days.length - 1;
    while (latest > 0 && days[latest].scores[k] == null) latest--;
    selectDay(keepDay ? index : latest);
  }

  month.onchange = () => paint(false);
  metric.onchange = () => paint(true);
  return {
    show(result, flagged) {
      year = result;
      unworn = flagged;
      const old = metric.value;
      const names = labels();
      month.replaceChildren(...format().months.map((name, i) => new Option(name + " " + year.year, String(i + 1))));
      metric.replaceChildren(...CrownCounts.keys.map((key, i) => new Option(names[i], key)));
      // Start with the latest reading. Once a score is chosen, keep it across years.
      const latest = year.rows.at(-1);
      if (old) metric.value = old;
      else metric.selectedIndex = latest.scores.findIndex(score => score != null);
      const end = year.rows.filter(row => row.scores[metric.selectedIndex] != null).at(-1) ?? latest;
      month.value = String(Number(end.day.slice(5, 7)));
      const week = t(["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"], ["Lu", "Ma", "Me", "Je", "Ve", "Sa", "Di"]);
      get("week").replaceChildren(...week.map(name => node("span", name)));
      paint(false);
    },
    clear() {
      year = days = index = unworn = null;
      grid.removeAttribute("aria-label");
      get("reading").style.gridRow = "";
      for (const id of ["month", "score", "stats", "week", "grid", "reading"]) get(id).replaceChildren();
    },
  };
}

// The same picker handles the empty tool and a drill-down from the daily table.
// Only aggregate counts and a year may reach the shareable image.
export const crownPicker = ({ el, node, t, download, format, address }) => {
  const get = id => el("crowns-" + id);
  const select = get("year");
  const labels = () => [t("Sleep", "Sommeil"), t("Readiness", "Préparation"), t("Activity", "Activité")];
  const ratio = (n, outOf) => outOf ? n + " / " + outOf : "–";
  const unit = n => t(n === 1 ? "crown" : "crowns", n > 1 ? "couronnes" : "couronne");
  const count = n => n.toLocaleString(t("en-US", "fr-CA")) + " " + unit(n);
  const dates = n => n + t(n === 1 ? " date" : " dates", n > 1 ? " dates" : " date");
  const calendar = scoreCalendar({ get, node, t, format, labels });
  let report, result;
  const unitPick = get("unit"), common = get("common"), table = get("scores");
  const history = get("history");
  let groups;

  const highs = get("highs"), allHighs = get("highs-all"), peaks = get("peaks");
  function renderHighs() {
    peaks.replaceChildren();
    get("span").textContent = "";
    if (!highs.open || !result) return;
    const rows = allHighs.checked ? [...report.byYear.values()].flat() : result.rows;
    const fmt = format(), names = labels();
    get("span").textContent = fmt.span(rows[0].day, rows.at(-1).day, true);
    CrownCounts.highs(rows).forEach(({ count, best }, i) => {
      if (!count) return;
      const box = node("div", "");
      box.append(node("strong", names[i] + " · " + best[0].scores[i]),
        node("span", dates(best.length) + t(" out of ", " sur ") + count));
      const extra = node("span", "");
      extra.setAttribute("aria-live", "polite");
      const show = ({ day, scores }) => {
        const others = names.flatMap((name, j) => i === j ? [] : [name + " " + (scores[j] ?? "–")]);
        if (report.unwornScores?.has(day)) others.push(t("≥24 h of non-wear", "≥24 h de non-port"));
        extra.textContent = others.join(" · ");
      };
      if (best.length === 1) box.append(node("b", fmt.date(best[0].day, true)));
      else {
        const pick = node("select", "");
        pick.autocomplete = "off";
        pick.setAttribute("aria-label", t("Dates with the highest score", "Dates du meilleur score") + " · " + names[i]);
        for (const row of best) pick.add(new Option(fmt.date(row.day, true), row.day));
        pick.onchange = () => show(best[pick.selectedIndex]);
        box.append(pick);
      }
      show(best[0]);
      box.append(extra);
      peaks.append(box);
    });
  }
  highs.ontoggle = allHighs.onchange = renderHighs;

  function renderPeriods() {
    if (!result) return;
    const all = history.checked;
    const scope = all ? { rows: [...report.byYear.values()].flat() } : result;
    const { rows } = scope;
    const year = all ? t("All years", "Toutes les années") : result.year;
    const fmt = format();
    const monthly = unitPick.value === "month";
    const same = common.checked;
    // Trim empty edges once, before filtering. Keep holes between observations.
    groups = CrownCounts.periods(scope, unitPick.value, same, OuraYear.median)
      .filter(g => g.to >= rows[0].day && g.from <= rows.at(-1).day);
    const full = groups.reduce((sum, g) => sum + g.common, 0);
    get("count").textContent = year + t(" · Days with all 3 scores · ", " · Jours avec les 3 scores · ") + full
      + (same && !full ? t(". Uncheck to see available scores.", ". Décochez pour voir les scores disponibles.") : "");
    get("save-periods").disabled = same && !full;
    get("period-note").hidden = monthly;
    get("period-note").textContent = all
      ? t("Full weeks run Monday to Sunday, even across years.", "Du lundi au dimanche, même au Nouvel An.")
      : t("Monday to Sunday, within the selected year.", "Du lundi au dimanche, dans l’année choisie.");
    table.tHead.rows[0].cells[0].textContent = all ? "Dates" : year;
    const body = table.tBodies[0];
    body.replaceChildren();
    for (const g of [...groups].reverse()) {
      const tr = body.insertRow();
      const suffix = all ? " " + g.from.slice(0, 4) : "";
      const m = Number(g.from.slice(5, 7)) - 1;
      const label = monthly ? fmt.months[m] + suffix : fmt.span(g.from, g.to, all);
      const th = node("th", label);
      if (monthly) {
        th.setAttribute("aria-label", label);
        th.replaceChildren(node("span", label), node("span", fmt.labels[m] + suffix));
      }
      if (!same && g.counts.every(Boolean) && g.counts.some(n => n !== g.common)) {
        const days = t(g.common === 1 ? " day" : " days", g.common < 2 ? " jour" : " jours");
        th.append(node("small", g.common + t(" shared", " en commun")));
        th.setAttribute("aria-label", label + " · " + g.common + days + t(" with all three scores", " avec les trois scores"));
      }
      th.scope = "row";
      tr.append(th);
      g.values.forEach((score, i) => {
        const value = score == null ? "–" : score.toLocaleString(t("en-US", "fr-CA"));
        const cell = tr.insertCell();
        cell.append(node("b", value));
        if (score != null) {
          const bar = node("i", "");
          bar.setAttribute("aria-hidden", "true");
          bar.style.setProperty("--score", score + "%");
          cell.append(bar);
        }
        cell.append(" ", node("small", g.counts[i] + "/" + g.dates));
      });
    }
    table.parentElement.scrollTop = 0;
  }
  unitPick.onchange = common.onchange = history.onchange = renderPeriods;
  get("save-periods").onclick = () => {
    if (!groups || get("save-periods").disabled) return;
    const comma = get("comma").checked;
    const csv = CrownCounts.periodCSV(groups, common.checked, cells => NightRelations.csvLine(cells, comma));
    download(new Blob([csv], { type: "text/csv;charset=utf-8" }),
      "oura-scores-" + unitPick.value + "-" + (history.checked ? "all" : result.year) + (common.checked ? "-all_three" : "") + ".csv");
  };

  function render() {
    result = CrownCounts.annual(report, select.value);
    const { crowns, triples, full, count: recorded, sources, months, rows } = result;
    const fmt = format();
    get("summary").replaceChildren(
      node("strong", count(crowns)),
      node("span", fmt.span(rows[0].day, rows.at(-1).day, true) + " · " + dates(recorded)),
    );
    if (report.excluded.length) get("summary").append(node("span", t(
      "Incomplete total. Check the excluded files below.",
      "Total partiel. Voir les fichiers exclus plus bas.",
    )));
    allHighs.checked = history.checked = false;
    get("highs-option").hidden = get("history-option").hidden = report.byYear.size < 2;
    renderHighs();
    renderPeriods();
    calendar.show(result, report.unwornScores);
    const fields = labels();
    get("sources").replaceChildren(...sources.map(({ count, crowns }, i) => {
      const item = node("div", "");
      item.append(node("dt", fields[i]), node("dd", ratio(crowns, count)));
      return item;
    }));
    get("triple").textContent = full ? t(
      "All three crowns on " + triples + " of " + full + (full === 1 ? " date" : " dates") + " with all three scores.",
      "Trois couronnes le même jour · " + ratio(triples, full) + " (jours avec les trois scores).",
    ) : t("No date has all three scores. Triple crowns are unknown.",
      "Aucune date ne réunit les trois scores. Impossible de compter les jours à trois couronnes.");
    const details = get("details");
    details.open = false;
    details.hidden = !triples;
    get("dates").replaceChildren(...rows.filter(row => row.triple).map(({ day, scores }) => {
      const li = node("li", "");
      li.append(node("b", fmt.date(day)), node("span", scores.join(" · ")));
      return li;
    }));
    const body = get("months").tBodies[0];
    body.replaceChildren();
    const list = get("list");
    list.replaceChildren();
    const peak = Math.max(...months.map(m => m.crowns));
    months.forEach((month, i) => {
      const row = body.insertRow();
      const name = node("th", fmt.labels[i]);
      name.scope = "row";
      name.setAttribute("aria-label", fmt.months[i]);
      row.append(name);
      if (!month.count) row.className = "unread";
      row.insertCell().textContent = month.count || "–";
      const cell = row.insertCell();
      cell.textContent = month.count ? month.crowns : "–";
      if (month.crowns) {
        const bar = node("i", "");
        bar.style.width = (100 * month.crowns / peak) + "%";
        bar.setAttribute("aria-hidden", "true");
        cell.append(bar);
      }
      const tripleDays = ratio(month.triples, month.full);
      row.insertCell().textContent = tripleDays;
      const item = node("li", "");
      const summary = month.count
        ? [count(month.crowns), dates(month.count), t("Triple crown days", "Jours à trois couronnes") + " · " + tripleDays].join(" · ")
        : t("No scores", "Aucun score");
      item.append(node("strong", fmt.months[i]), node("span", summary));
      list.append(item);
    });
  }

  function display(data, nested) {
    report = data;
    get("clear").hidden = nested;
    get("return").hidden = !nested;
    const problems = [];
    if (report.separate) problems.push(el("coverage-loose").textContent);
    if (report.excluded.length) problems.push(
      t("Unreadable files excluded · ", "Fichiers illisibles exclus · ") + report.excluded.join(", ") + ".",
    );
    const names = labels();
    report.issues.forEach((issue, i) => {
      const notes = [];
      if (!issue) notes.push(t("no score column or file in use", "fichier ou colonne de score non disponible"));
      if (issue?.empty) notes.push(t("no usable scores", "aucun score utilisable"));
      if (issue?.skipped) notes.push(t("unusable rows", "lignes inutilisables") + " · " + issue.skipped);
      if (issue?.conflicts) notes.push(t("conflicting dates", "dates en conflit") + " · " + issue.conflicts);
      if (notes.length) problems.push(names[i] + " · " + notes.join(", ") + ".");
    });
    if (report.unwornScores) {
      const flagged = [...report.unwornScores].sort();
      const first = flagged.slice(0, 3).join(", ") + (flagged.length > 3 ? "…" : "");
      problems.push(nonWearScores(flagged.length, t) + " (" + first + ").");
    }
    get("warnings").textContent = problems.length ? t("Across all years. ", "Toutes années confondues. ") + problems.join(" ") : "";
    get("warnings").hidden = !problems.length;
    select.replaceChildren(...[...report.byYear.keys()].reverse().map(year => new Option(year, year)));
    render();
  }

  function clear() {
    report = result = groups = null;
    allHighs.checked = highs.open = false;
    renderHighs();
    unitPick.value = "month";
    get("comma").checked = common.checked = history.checked = false;
    get("count").replaceChildren();
    table.tHead.rows[0].cells[0].replaceChildren();
    table.tBodies[0].replaceChildren();
    calendar.clear();
    for (const id of ["year", "sources", "triple", "dates", "list"]) get(id).replaceChildren();
    get("months").tBodies[0].replaceChildren();
  }
  function issue(error) {
    if (error.code === "NO_SCORES") return t(
      "No usable scores. Look for a day and a score column in each daily file.",
      "Aucun score utilisable. Vérifiez les colonnes day et score dans chaque fichier quotidien.",
    );
    if (error.code === "SELECTION") return t(
      "Choose your Oura ZIP or one or more of the three daily CSVs above.",
      "Choisissez votre ZIP Oura ou un ou plusieurs des trois CSV quotidiens indiqués.",
    );
    return dailyFileProblem(error, t, format);
  }
  select.onchange = render;
  get("return").onclick = () => get("dialog").close();
  get("csv").onclick = () => {
    if (result) download(new Blob([CrownCounts.csv(result)], { type: "text/csv;charset=utf-8" }),
      "oura-crowns-" + result.year + ".csv");
  };
  const summarize = ({ series, excluded, separate }) => ({ ...CrownCounts.summarize(series), excluded, separate });
  const picker = annualFilePicker({
    get, t, address, display, issue, clear, summarize,
    async read(files, archive, records, signal) {
      const data = await DaySheet.read(files, archive, records, signal, { allowPartial: true });
      if (!data || signal.aborted) return null;
      const summary = summarize(data);
      if (data.excluded.length && !await confirmDailyFiles(get, node, t, data.excluded, signal)) return null;
      return summary;
    },
  });
  return {
    ...picker,
    card() {
      if (!result) return null;
      const { year, crowns, count: recorded, full, triples, sources } = result;
      return {
        year, total: crowns, label: unit(crowns), dates: dates(recorded) + t(" with scores", " avec score"),
        breakdown: labels().map((name, i) => [name, ratio(sources[i].crowns, sources[i].count)]),
        triple: full ? t("Three crowns", "Trois couronnes") + " · " + ratio(triples, full) : "",
        caption: report.excluded.length ? t("Partial total · some scores missing", "Total partiel · scores manquants")
          : full ? t("Days with all three scores", "Jours avec les trois scores")
          : t("No day has all three scores", "Aucun jour avec les trois scores"),
      };
    },
  };
};
