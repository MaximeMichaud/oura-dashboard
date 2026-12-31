// Keep activity on Oura's own date, including days that have no sleep record.
// Only a step series is needed. The picker can also reuse an open daily table.
export const StepTotals = (() => {
  const error = (code) => Object.assign(new Error("Could not total steps."), { code });
  const name = "dailyactivity.csv";

  function summarize(series) {
    if (!series) throw error("NO_STEPS");
    const { values, skipped = 0, conflicts = 0, offDays = 0 } = series;
    if (!values.size) throw Object.assign(error("EMPTY"), { gaps: series.gaps });
    const years = new Set();
    let first, last, sum = 0;
    for (const [day, value] of values) {
      years.add(Number(day.slice(0, 4)));
      if (!first || day < first) first = day;
      if (!last || day > last) last = day;
      sum += value;
    }
    if (!Number.isSafeInteger(sum)) throw error("UNSAFE");
    const total = { sum, count: values.size, first, last };
    return { values, skipped, conflicts, offDays, gaps: series.gaps, total, years: [...years].sort((a, b) => b - a) };
  }

  async function read(selection, archive, records, signal) {
    if (selection.length !== 1) throw error("SELECTION");
    let [file] = selection;
    if (await archive.looksLikeZip(file)) {
      const files = await archive.dayFiles(file);
      signal?.throwIfAborted();
      if (!files.has(name)) throw error("MISSING");
      file = await files.get(name)();
    } else if (archive.csvName(file.name) !== name) throw error("SELECTION");
    signal?.throwIfAborted();
    const { series } = await records.dayTable(file, "steps");
    signal?.throwIfAborted();
    return summarize(series.steps);
  }

  function year(report, y) {
    if (!report.years.includes(y)) return null;
    const months = [];
    let sum = 0, count = 0;
    for (let i = 1; i <= 12; i++) {
      const month = y + "-" + String(i).padStart(2, "0");
      const days = new Date(Date.UTC(y, i, 0)).getUTCDate();
      let n = 0, steps = 0;
      for (let d = 1; d <= days; d++) {
        const value = report.values.get(month + "-" + String(d).padStart(2, "0"));
        if (value == null) continue;
        n++;
        steps += value;
      }
      months.push({ month, days, count: n, sum: n ? steps : null, mean: n ? Math.round(steps / n) : null });
      sum += steps;
      count += n;
    }
    return { months, sum, count, mean: Math.round(sum / count) };
  }

  function csv({ months }) {
    const lines = ["month,days_in_month,days_with_steps,steps,mean_steps_per_measured_day"];
    for (const m of months) lines.push([m.month, m.days, m.count, m.sum, m.mean].join(","));
    return lines.join("\n") + "\n";
  }

  // Step weeks belong to the file, not to a report year. Walk UTC dates so
  // local clock changes never repeat a day or skip a Sunday.
  function weeks({ values, total }) {
    const rows = [];
    const first = new Date(total.first);
    first.setUTCDate(first.getUTCDate() - (first.getUTCDay() + 6) % 7);
    const end = Date.parse(total.last);
    const day = 86400000;
    const iso = ms => new Date(ms).toISOString().slice(0, 10);
    for (let ms = first.getTime(); ms <= end; ms += 7 * day) {
      const slots = Array.from({ length: 7 }, (_, i) => values.get(iso(ms + i * day)) ?? null);
      const measured = slots.filter(n => n != null);
      const count = measured.length;
      const sum = count ? measured.reduce((a, b) => a + b, 0) : null;
      rows.push({ first: iso(ms), last: iso(ms + 6 * day), count, sum,
        mean: count ? Math.round(sum / count) : null, values: slots });
    }
    return rows;
  }

  function weekCSV(weeks) {
    const lines = ["week_start,week_end,days_with_steps,steps,mean_steps_per_measured_day,mon,tue,wed,thu,fri,sat,sun"];
    for (const w of weeks) lines.push([w.first, w.last, w.count, w.sum, w.mean, ...w.values].join(","));
    return lines.join("\n") + "\n";
  }

  return { summarize, read, year, csv, weeks, weekCSV };
})();

// Keep the counts in this dialog. Opening it from the daily export borrows
// the day-indexed series and leaves the export's date and column choices alone.
export const stepPicker = ({ el, node, t, download, format, address }) => {
  const get = id => el("steps-" + id);
  const dialog = get("dialog"), select = get("year");
  const body = get("months").tBodies[0], list = get("list");
  let report;

  function issue(error) {
    if (error.code === "EMPTY") showChecks(error.gaps, "error");
    if (error.code === "HEALTH_CONNECT") return yearFileMessage(error.message, t(false, true));
    const messages = {
      SELECTION: t(
        "Choose one Oura ZIP or an activity CSV with its original name, such as dailyactivity.csv. Remove any copy number like (1).",
        "Choisissez un ZIP Oura ou le CSV d’activité sous son nom d’origine, par exemple dailyactivity.csv. Retirez tout numéro de copie comme (1).",
      ),
      MISSING: t("No dailyactivity.csv in this ZIP. Try the original Oura export.",
        "Le fichier dailyactivity.csv est absent du ZIP. Essayez l’export Oura d’origine."),
      NO_STEPS: t("No steps column in dailyactivity.csv.", "La colonne steps est absente de dailyactivity.csv."),
      EMPTY: t("No usable step counts. Check the dates, step counts and non-wear times.",
        "Aucun relevé de pas utilisable. Vérifiez les dates, les pas et la durée sans bague."),
      UNSAFE: t("The total is too large to add up exactly. Check the steps column.",
        "Le total dépasse la limite de calcul exact. Vérifiez la colonne steps."),
      AMBIGUOUS: t("This ZIP contains multiple daily files of the same type or from different folders. Extract and choose one dailyactivity.csv.",
        "Ce ZIP contient plusieurs fichiers quotidiens du même type ou de dossiers différents. Extrayez et choisissez un seul dailyactivity.csv."),
    };
    return messages[error.code] ?? t(
      "Could not read the activity data. Try the original dailyactivity.csv with day and steps columns.",
      "Lecture des données d’activité impossible. Essayez le dailyactivity.csv d’origine avec les colonnes day et steps.",
    );
  }

  const steps = n => t(n === 1 ? "step" : "steps", "pas");
  const days = n => t(n === 1 ? "day" : "days", n > 1 ? "jours" : "jour");
  const number = n => n == null ? "–" : n.toLocaleString(t("en-US", "fr-CA"));

  const panel = get("weeks"), block = get("block"), rows = get("rows");
  const perPage = 8;
  let weeks;

  const gapLabels = () => [
    ["off", t("Non-wear ≥24 h", "Non-port ≥24 h")],
    ["conflict", t("Conflict", "Conflit")],
    ["zero", t("Zero without confirmed wear", "Zéro sans port confirmé")],
    ["invalid", t("Invalid value", "Valeur invalide")],
    ["blank", t("Empty cell", "Case vide")],
  ];

  function showChecks(gaps, after = "warnings") {
    const box = get("facts"), range = get("check-range");
    range.replaceChildren();
    range.onchange = null;
    box.replaceChildren();
    const checks = get("checks");
    checks.open = false;
    checks.hidden = true;
    if (!gaps) return;
    const labels = gapLabels();
    const dates = [...new Set(labels.flatMap(([key]) => [...gaps[key]]))].sort();
    if (!dates.length && !gaps.unplaced) return;
    get(after).after(checks);
    checks.hidden = false;
    // A day can have several flags. Always show them on the same page.
    const limit = 40;
    for (let end = dates.length; end > 0; end -= limit) {
      const span = format().span(dates[Math.max(0, end - limit)], dates[end - 1], true);
      range.add(new Option(span, end));
    }
    get("check-period").hidden = range.options.length < 2;
    range.onchange = () => {
      const end = Number(range.value) || dates.length;
      const page = dates.slice(Math.max(0, end - limit), end);
      box.replaceChildren();
      for (const [key, label] of labels) {
        const list = page.filter(day => gaps[key].has(day));
        if (!list.length) continue;
        const row = node("p", "");
        row.append(node("strong", label));
        list.forEach((day, i) => row.append(i ? ", " : " · ", node("time", day)));
        box.append(row);
      }
      if (gaps.unplaced) box.append(node("p",
        t("Rows with unreadable dates or columns in the file", "Lignes du fichier dont la date ou les colonnes sont illisibles") + " · " + gaps.unplaced));
    };
    range.onchange();
  }

  function renderWeeks() {
    if (!weeks) return;
    const end = weeks.length - Number(block.value);
    const names = new Intl.DateTimeFormat(t("en-US", "fr-CA"), { weekday: "short", timeZone: "UTC" });
    rows.replaceChildren();
    for (const w of weeks.slice(Math.max(0, end - perPage), end).reverse()) {
      const detail = node("details", "");
      const heading = node("summary", format().span(w.first, w.last, true));
      const total = w.count ? number(w.sum) + " " + steps(w.sum) : t("No readings", "Sans relevé");
      const average = w.count ? " · " + number(w.mean) + " " + steps(w.mean) + t("/day", "/jour") : "";
      const stats = node("span", " · " + w.count + "/7 " + days(7) + average);
      stats.prepend(node("strong", total));
      heading.append(stats);
      const daysList = node("ul", "");
      const start = Date.parse(w.first);
      for (const [i, value] of w.values.entries()) {
        const day = start + i * 86400000;
        const li = node("li", "");
        const date = node("span", names.format(day) + " " + format().date(day));
        if (value == null && report.gaps) {
          const iso = new Date(day).toISOString().slice(0, 10);
          const labels = gapLabels().flatMap(([key, label]) => report.gaps[key].has(iso) ? [label] : []);
          date.append(" · " + (labels.join(", ") || t("No readable row for this date", "Aucune ligne lisible à cette date")));
        }
        li.append(date, node("span", number(value)));
        daysList.append(li);
      }
      detail.append(heading, daysList);
      rows.append(detail);
    }
  }

  panel.ontoggle = () => {
    if (!panel.open || !report || weeks) return;
    weeks = StepTotals.weeks(report);
    for (let i = 0; i < weeks.length; i += perPage) {
      const end = weeks.length - i;
      block.add(new Option(format().span(weeks[Math.max(0, end - perPage)].first, weeks[end - 1].last, true), i));
    }
    get("block-label").hidden = weeks.length <= perPage;
    renderWeeks();
  };
  block.onchange = renderWeeks;
  get("week-csv").onclick = () => {
    if (weeks) download(new Blob([StepTotals.weekCSV(weeks)], { type: "text/csv;charset=utf-8" }), "oura-steps-weekly.csv");
  };

  function render() {
    if (!report) return;
    const year = StepTotals.year(report, Number(select.value));
    if (!year) return;
    const { sum, count, mean, months } = year;
    get("summary").replaceChildren(
      node("strong", number(sum) + " " + steps(sum)),
      node("span", number(count) + " " + days(count) + " · " + number(mean) + " " + steps(mean) + t("/day", "/jour")),
    );
    body.replaceChildren();
    list.replaceChildren();
    const max = Math.max(...months.map(m => m.sum ?? 0));
    for (const [i, m] of months.entries()) {
      const row = body.insertRow();
      const name = node("th", format().labels[i]);
      name.scope = "row";
      name.setAttribute("aria-label", format().months[i]);
      row.append(name);
      if (!m.count) row.className = "unread";
      row.insertCell().textContent = m.count + "/" + m.days;
      const value = row.insertCell();
      value.textContent = number(m.sum);
      if (m.sum) {
        const bar = node("i", "");
        bar.style.width = (100 * m.sum / max) + "%";
        bar.setAttribute("aria-hidden", "true");
        value.append(bar);
      }
      row.insertCell().textContent = number(m.mean);

      const line = node("li", "");
      const total = m.count ? number(m.sum) + " " + steps(m.sum) : "–";
      const coverage = m.count + "/" + m.days + " " + days(m.days);
      const average = m.count ? " · " + number(m.mean) + " " + steps(m.mean) + t("/day", "/jour") : "";
      line.append(node("strong", format().months[i]), node("span", total + " · " + coverage + average));
      list.append(line);
    }
  }

  function display(data, nested) {
    report = data;
    const { years, total, offDays, skipped, conflicts } = report;
    const notes = [];
    if (offDays) notes.push(t("Dates with at least 24 hours of non-wear", "Jours avec au moins 24 h de non-port") + " · " + number(offDays));
    if (conflicts) notes.push(t("Conflicting dates", "Dates en conflit") + " · " + number(conflicts));
    if (skipped) notes.push(t("Unusable rows", "Lignes inutilisables") + " · " + number(skipped));
    if (offDays && conflicts) notes.push(t(
      "A date can count toward both non-wear and conflicting steps.",
      "Une date peut compter à la fois pour le non-port et pour un conflit de pas.",
    ));
    get("warnings").textContent = notes.length ? t("Across the file. ", "Sur tout le fichier. ") + notes.join(". ") : "";
    get("warnings").hidden = !notes.length;
    showChecks(data.gaps);
    const dates = format().span(total.first, total.last, true);
    get("history").textContent = years.length === 1 ? dates : [
      t("All recorded dates", "Toutes les dates mesurées"),
      dates,
      number(total.sum) + " " + steps(total.sum),
      number(total.count) + " " + days(total.count),
    ].join(" · ");
    select.replaceChildren(...years.map(y => new Option(y, y)));
    select.value = String(years[0]);
    get("clear").hidden = nested;
    get("return").hidden = !nested;
    render();
  }

  select.onchange = render;
  get("csv").onclick = () => {
    if (!report) return;
    const year = StepTotals.year(report, Number(select.value));
    if (year) download(new Blob([StepTotals.csv(year)], { type: "text/csv;charset=utf-8" }), "oura-steps-" + select.value + ".csv");
  };
  get("return").onclick = () => dialog.close();
  return {
    ...annualFilePicker({
      get, t, address, display, issue,
      summarize: StepTotals.summarize,
      read(...args) {
        // A retry can follow an error with dates, without a trip through Clear.
        showChecks();
        return StepTotals.read(...args);
      },
      clear() {
        select.replaceChildren();
        report = null;
        weeks = null;
        showChecks();
        block.replaceChildren();
        rows.replaceChildren();
        get("history").replaceChildren();
        body.replaceChildren();
        list.replaceChildren();
      },
    }),
    cards() {
      const y = select.value;
      const year = report && StepTotals.year(report, Number(y));
      if (!year) return [];
      const card = (period, label, { sum, count, mean }, days) => ({
        period, label, fraction: count / days,
        total: number(sum) + " " + steps(sum),
        count: number(count) + " / " + number(days) + t(" days recorded", " jours mesurés"),
        average: number(mean) + " " + steps(mean) + t("/day", "/jour"),
      });
      const cards = [card(y, y, year, year.months.reduce((sum, m) => sum + m.days, 0))];
      if (report.years.length > 1) {
        const { first, last, sum, count } = report.total;
        const span = 1 + (Date.parse(last) - Date.parse(first)) / 86400000;
        const all = card("all", t("All years", "Toutes les années"), { sum, count, mean: Math.round(sum / count) }, span);
        all.count += t(" · First to last reading", " · Du premier au dernier relevé");
        cards.push(all);
      }
      year.months.forEach((m, i) => {
        if (m.count) cards.push(card(m.month, format().months[i] + " " + y, m, m.days));
      });
      return cards;
    },
  };
};
