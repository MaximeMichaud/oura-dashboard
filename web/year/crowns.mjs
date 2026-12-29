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
      return source ? { skipped: source.skipped, conflicts: source.conflicts } : null;
    });
    return { byYear, issues };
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

  function annual(report, year) {
    const rows = report.byYear.get(year);
    if (!rows) return null;
    const months = Array.from({ length: 12 }, () => []);
    for (const row of rows) months[Number(row.day.slice(5, 7)) - 1].push(row);
    return { ...totals(rows), months: months.map(totals), rows, year };
  }

  function csv({ rows }) {
    const lines = ["day,sleep_score,readiness_score,activity_score,crowns_observed,triple_crown"];
    for (const { day, scores, crowns, triple } of rows)
      lines.push([day, ...scores, crowns, triple == null ? "" : Number(triple)].join(","));
    return lines.join("\n") + "\n";
  }

  return { keys, summarize, annual, csv };
})();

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
  let report, result;

  function render() {
    result = CrownCounts.annual(report, select.value);
    const { crowns, triples, full, count: recorded, sources, months, rows } = result;
    const fmt = format();
    get("summary").replaceChildren(
      node("strong", count(crowns)),
      node("span", fmt.span(rows[0].day, rows.at(-1).day, true) + " · " + dates(recorded)),
    );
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
    const names = labels();
    report.issues.forEach((issue, i) => {
      const notes = [];
      if (!issue) notes.push(t("no score column or file in use", "fichier ou colonne de score non disponible"));
      if (issue?.skipped) notes.push(t("unusable rows", "lignes inutilisables") + " · " + issue.skipped);
      if (issue?.conflicts) notes.push(t("conflicting dates", "dates en conflit") + " · " + issue.conflicts);
      if (notes.length) problems.push(names[i] + " · " + notes.join(", ") + ".");
    });
    get("warnings").textContent = problems.length ? t("Across all years. ", "Toutes années confondues. ") + problems.join(" ") : "";
    get("warnings").hidden = !problems.length;
    select.replaceChildren(...[...report.byYear.keys()].reverse().map(year => new Option(year, year)));
    render();
  }

  function clear() {
    report = result = null;
    for (const id of ["year", "sources", "triple", "dates", "list"]) get(id).replaceChildren();
    get("months").tBodies[0].replaceChildren();
  }
  function issue(error) {
    if (error.code === "NO_SCORES") return t(
      "No usable scores. Look for a day and a score column in each daily file.",
      "Aucun score utilisable. Vérifiez les colonnes day et score dans chaque fichier quotidien.",
    );
    if (error.code === "SELECTION" || error.code === "EMPTY") return t(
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
  const picker = annualFilePicker({
    get, t, address, display, issue, clear, summarize: CrownCounts.summarize,
    async read(files, archive, records, signal) {
      const data = await DaySheet.read(files, archive, records, signal);
      return data && CrownCounts.summarize(data.series);
    },
  });
  return {
    ...picker,
    card() {
      if (!result) return null;
      const { year, crowns, count: recorded, full, triples } = result;
      return {
        year, total: crowns, label: unit(crowns), dates: dates(recorded) + t(" with scores", " avec score"),
        triple: full ? t("Three crowns", "Trois couronnes") + " · " + ratio(triples, full) : "",
        caption: full ? t("Days with all three scores", "Jours avec les trois scores")
          : t("No day has all three scores", "Aucun jour avec les trois scores"),
      };
    },
  };
};
