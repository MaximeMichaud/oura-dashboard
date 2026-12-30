// A printout uses only the selected days of the primary source. Use UTC for
// calendar arithmetic even when the local day lasts 23 or 25 hours.
export const SleepLog = (() => {
  const DAY = 86400000;
  const groups = { hours: ["bed", "wake"], stages: ["deep", "light", "core", "rem"], heart: ["hrv", "low"] };
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  function monthDates(month) {
    const [year, number] = month.split("-").map(Number);
    return [month + "-01", iso(Date.UTC(year, number, 0))];
  }

  function dates(first, last) {
    const valid = (day) => /^(20\d\d|2100)-\d\d-\d\d$/.test(day) &&
      Number.isFinite(Date.parse(day)) && iso(Date.parse(day)) === day;
    if (!valid(first) || !valid(last)) return "invalid";
    if (last < first) return "order";
    const from = Date.parse(first);
    const length = 1 + (Date.parse(last) - from) / DAY;
    if (length > 31) return "long";
    return Array.from({ length }, (_, i) => iso(from + i * DAY));
  }

  const duration = (value) => {
    const s = Math.round(value);
    const pad = (n) => String(n).padStart(2, "0");
    return Math.floor(s / 3600) + ":" + pad(Math.floor(s / 60) % 60) + ":" + pad(s % 60);
  };
  return { dates, monthDates, groups, duration };
})();

// The daily sheet can also offer calendar years. Its input bounds clip
// both kinds of shortcuts, even partway through a month.
export const exportMonthPicker = (picker, first, last, months, fmt, update, withYears = false) => {
  const ranges = new Map();
  const options = [new Option(fmt.t("Date range", "Dates libres"), "")];
  function limit(key, [start, end]) {
    const a = first.min && first.min > start ? first.min : start;
    const b = last.max && last.max < end ? last.max : end;
    ranges.set(key, [a, b]);
  }
  const sorted = [...months].sort().reverse();
  if (withYears) {
    for (const year of new Set(sorted.map(month => month.slice(0, 4)))) {
      options.push(new Option(year, year));
      limit(year, [year + "-01-01", year + "-12-31"]);
    }
  }
  for (const month of sorted) {
    const index = Number(month.slice(5)) - 1;
    const year = month.slice(0, 4);
    const entry = new Option(fmt.labels[index] + " " + year, month);
    entry.title = fmt.months[index] + " " + year;
    options.push(entry);
    limit(month, SleepLog.monthDates(month));
  }
  picker.replaceChildren(...options);
  picker.onchange = () => {
    const range = ranges.get(picker.value);
    if (!range) return first.focus();
    [first.value, last.value] = range;
    update();
  };
  return () => {
    // A short export can have the same bounds for a year and its only
    // month. In that case preserve the shortcut the reader chose.
    const matches = key => {
      const range = ranges.get(key);
      return range && first.value === range[0] && last.value === range[1];
    };
    picker.value = [picker.value, first.value.slice(0, 7), first.value.slice(0, 4)].find(matches) || "";
    return Boolean(picker.value);
  };
};

export const sleepLogPicker = ({ el, node, put }) => {
  const dialog = el("log-dialog");
  const page = el("log-page");
  const preview = el("log-scroll");
  const picker = el("log-month");
  const first = el("log-start");
  const last = el("log-end");
  const fields = el("log-fields");
  const hold = new ResizeObserver(() => {
    const grid = page.querySelector(".log-grid");
    if (!grid) return;
    const hint = page.querySelector(".log-hint");
    const fits = grid.scrollWidth <= grid.clientWidth;
    if (hint.hidden !== fits) hint.hidden = fits;
  });
  const print = el("log-print");
  const groups = Object.entries(SleepLog.groups);
  const box = (id) => el("log-" + id);

  let originalTitle;
  dialog.onclose = () => {
    if (dialog.open) return;
    document.title = originalTitle;
    hold.disconnect();
    page.replaceChildren();
    preview.hidden = true;
    put("log-status", "");
    first.value = last.value = "";
    picker.replaceChildren();
    for (const [id] of groups) box(id).checked = false;
    print.disabled = true;
    print.onclick = picker.onchange = first.oninput = last.oninput = fields.onchange = null;
  };

  return (model, selected, fmt, twoSources) => {
    const { t, metricLabels } = fmt;
    const months = new Set([...model.days.keys()].map((day) => day.slice(0, 7)));
    const flags = healthFlags(model.apple, t);
    const locale = t("en-US", "fr-CA");
    const shortDate = new Intl.DateTimeFormat(locale, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
    const period = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" });
    const num = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
    const head = {
      sleep: t("Asleep", "Sommeil"),
      deep: t("Deep", "Profond"),
      light: t("Light", "Léger"),
      core: t("Core", "Lent"),
      rem: t("REM", "Paradoxal"),
      low: t("Low HR", "Pouls min."),
      hrv: metricLabels.hrv,
      bed: model.apple ? t("Start", "Début") : metricLabels.bed,
      wake: model.apple ? t("End", "Fin") : metricLabels.wake,
    };
    const errors = {
      invalid: t("Enter two valid dates.", "Indiquez deux dates valides."),
      order: t("Start with the earlier date.", "Commencez par la date la plus ancienne."),
      long: t("Choose up to 31 dates for one page.", "Choisissez au plus 31 dates pour une page."),
      empty: t("No nights in these dates.", "Aucune nuit dans cette période."),
    };
    const syncMonth = exportMonthPicker(picker, first, last, months, fmt, update);
    el("log-primary").hidden = !twoSources;

    function update() {
      const a = first.value;
      const b = last.value;
      const dates = SleepLog.dates(a, b);
      const wholeMonth = syncMonth();
      const rows = Array.isArray(dates) ? dates.map((d) => model.days.get(d)).filter(Boolean) : [];
      const keys = ["sleep"];
      for (const [id, group] of groups) {
        const available = group.filter((key) => rows.some((row) => row[key] != null));
        box(id).parentElement.hidden = available.length === 0;
        if (box(id).checked) keys.push(...available);
      }
      fields.hidden = groups.every(([id]) => box(id).parentElement.hidden);
      hold.disconnect();
      page.replaceChildren();
      print.disabled = preview.hidden = rows.length === 0;
      el("log-status").classList.toggle("error", print.disabled);
      if (print.disabled) {
        put("log-status", errors[Array.isArray(dates) ? "empty" : dates]);
        return;
      }
      put("log-status", fmt.nights(rows.length) + " · " + fmt.span(a, b, true));
      const sleep = rows.map((row) => row.sleep);
      const longest = Math.max(...sleep);
      const source = model.manual ? t("Entered by hand", "Saisie manuelle")
        : model.demo ? t("Sample data", "Données fictives")
        : model.apple ? t("Apple Health estimates", "Estimations Apple Santé") : "Oura";
      const label = node("div", "");
      label.className = "log-brand";
      label.append(node("b", t("Sleep log", "Journal de sommeil")), node("span", source));
      const title = node("h3", wholeMonth ? period.format(new Date(a)) : fmt.span(a, b, true));
      const summary = node("dl", "");
      for (const [name, value] of [
        [t("Nights recorded", "Nuits consignées"), rows.length + " / " + dates.length],
        [t("Median sleep", "Sommeil médian"), SleepLog.duration(OuraYear.median(sleep))],
        [t("Shortest", "Minimum"), SleepLog.duration(Math.min(...sleep))],
        [t("Longest", "Maximum"), SleepLog.duration(longest)],
      ]) {
        const item = node("div", "");
        item.append(node("dt", name), node("dd", value));
        summary.append(item);
      }
      const grid = node("div", "");
      grid.className = "log-grid";
      grid.setAttribute("role", "region");
      grid.setAttribute("aria-label", t("Nights by date", "Nuits par date"));
      grid.tabIndex = 0;
      const table = node("table", "");
      grid.append(table);
      const header = table.createTHead().insertRow();
      const column = (name) => {
        const th = node("th", name);
        th.scope = "col";
        header.append(th);
      };
      column("Date");
      column(head.sleep);
      column(t("Duration", "Durée"));
      for (const key of keys.slice(1)) column(head[key]);
      const body = table.createTBody();
      let marked = false;
      for (const day of dates) {
        const night = model.days.get(day);
        const date = new Date(day);
        const tr = body.insertRow();
        const note = flags.has(day);
        if (note) marked = true;
        const dayLabel = node("th", shortDate.format(date) + (note ? " *" : ""));
        dayLabel.scope = "row";
        tr.append(dayLabel);
        if (date.getUTCDay() === 1) tr.classList.add("week-start");
        for (const key of keys) {
          const cell = tr.insertCell();
          const n = night?.[key];
          if (n != null)
            cell.textContent = OuraYear.isDuration(key) ? SleepLog.duration(n)
              : OuraYear.isClock(key) ? fmt.value(key, n) : num.format(n);
          if (key === "sleep") {
            const plot = tr.insertCell();
            plot.setAttribute("aria-hidden", "true");
            if (night) {
              const bar = node("span", "");
              bar.style.width = 100 * night.sleep / longest + "%";
              plot.append(bar);
            }
          }
        }
      }
      const notes = [
        t("Durations in h:mm:ss, rounded to the second. Blank cells mean no reading.",
          "Durées en h:mm:ss, arrondies à la seconde. Case vide si la mesure manque."),
        t("Bars start at zero and scale to the longest night shown.",
          "Les barres vont de zéro à la durée de la nuit la plus longue."),
      ];
      if (keys.includes("hrv")) notes.push(t("HRV in ms.", "VFC en ms."));
      if (keys.includes("low")) notes.push(t("Lowest heart rate in bpm.", "Pouls minimum en bpm."));
      if (keys.some(OuraYear.isClock)) {
        if (model.assumedClocks || (model.apple && !model.apple.zoned))
          notes.push(t("Check the time zone of these times.", "Vérifiez le fuseau des horaires."));
        else notes.push(t("Local times.", "Heures locales."));
      }
      if (marked) notes.push(t("* Check the sleep periods, stages or versions in the viewer.", "* Vérifiez les périodes, phases ou versions dans le lecteur."));
      if (model.partialImport || model.unread || model.skipped || model.checkMinutes)
        notes.push(t("Check the import warnings in the viewer.", "Consultez les avertissements du lecteur."));
      const hint = node("p", t("Scroll the table sideways to review all columns.",
        "Faites défiler le tableau de côté pour vérifier toutes les colonnes."));
      hint.className = "log-hint";
      hint.hidden = true;
      page.append(label, title, summary, hint, grid, node("p", notes.join(" ")));
      hold.observe(grid);
    }
    first.oninput = last.oninput = fields.onchange = update;
    print.onclick = () => {
      update();
      if (!print.disabled) window.print();
    };
    [first.value, last.value] = SleepLog.monthDates(selected.slice(0, 7));
    update();
    // Browsers use the tab title for PDF metadata, including on Ctrl+P.
    originalTitle = document.title;
    document.title = el("log-title").textContent;
    dialog.showModal();
    dialog.scrollTop = 0;
  };
};
