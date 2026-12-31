// Keep activity on Oura's own date, including days that have no sleep record.
// Only a step series is needed. The picker can also reuse an open daily table.
export const StepTotals = (() => {
  const error = (code) => Object.assign(new Error("Could not total steps."), { code });
  const name = "dailyactivity.csv";

  function summarize(series) {
    if (!series) throw error("NO_STEPS");
    const { values, skipped = 0, conflicts = 0, offDays = 0 } = series;
    if (!values.size) throw error("EMPTY");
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
    return { values, skipped, conflicts, offDays, total, years: [...years].sort((a, b) => b - a) };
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

  return { summarize, read, year, csv };
})();

// Keep the counts in this dialog. Opening it from the daily export borrows
// the day-indexed series and leaves the export's date and column choices alone.
export const stepPicker = ({ el, node, t, download, format, address }) => {
  const get = id => el("steps-" + id);
  const dialog = get("dialog"), select = get("year");
  const body = get("months").tBodies[0], list = get("list");
  let report;

  function issue(error) {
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
      read: StepTotals.read, summarize: StepTotals.summarize,
      clear() {
        select.replaceChildren();
        report = null;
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
