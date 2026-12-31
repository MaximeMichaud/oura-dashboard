// Both comparisons use the same medians, reading counts and minimum group size.
export const periodTable = (node, fmt, report, get, labelFor) => {
  const { t, metricLabels, groupValue, change } = fmt;
  const { first, second, results } = report;
  const body = get("table").tBodies[0];
  const cell = (name, text, coverage) => {
    const entry = node("td", "");
    const label = node("span", name);
    label.setAttribute("aria-hidden", "true");
    entry.append(label, node("b", text));
    if (coverage) entry.append(node("small", coverage));
    return entry;
  };
  get("clock").hidden = !results.some((r) => r.earlier.ambiguous || r.selected.ambiguous);
  get("direction").hidden = !results.some(r => r.uncertain);
  for (const { key, earlier, selected, change: difference, ambiguous, uncertain } of results) {
    const tr = body.insertRow();
    tr.dataset.measure = key;
    const name = node("th", metricLabels[key]);
    name.scope = "row";
    const gap = difference != null ? change(key, difference) :
      uncertain ? t("Unclear direction", "Sens incertain") :
      ambiguous ? t("Varies", "Variable") : t("Too few readings", "Relevés insuffisants");
    tr.append(name,
      cell(labelFor("A"), groupValue(key, earlier), earlier.count + " / " + first.length),
      cell(labelFor("B"), groupValue(key, selected), selected.count + " / " + second.length),
      cell("B − A", gap));
    if (difference != null) tr.className = "comparable";
  }
};

// Keep date choices with this open report only. The offline file contains
// neither a comparison nor a list of the dates the reader investigated.
export const periodPicker = ({ el, node, put, tags, showPoster, download, unmarked }) => {
  const box = el("ranges-dialog");
  const get = (id) => el("ranges-" + id);
  const inputs = ["a-start", "a-end", "b-start", "b-end"].map(el);
  const monthPickers = [el("a-month"), el("b-month")];
  const body = get("table").tBodies[0];
  let calendar = null;
  const select = get("key");
  const audit = get("audit");
  const list = get("list");
  const prev = get("prev");
  const next = get("next");
  const size = 14;
  const reset = () => {
    body.replaceChildren();
    list.replaceChildren();
    select.replaceChildren();
    for (const key of ["first", "second", "state", "page", "export"]) put("ranges-" + key, "");
    get("csv").onclick = null;
    el("mark-compare").hidden = true;
    el("mark-mean").replaceChildren();
    el("mark-sheet").onclick = null;
    get("poster").onclick = null;
    get("poster").hidden = true;
    get("result").hidden = true;
  };
  box.onclose = () => {
    if (box.open) return;
    reset();
    calendar?.close();
    calendar = get("marks").onclick = get("back").onclick = null;
    for (const picker of monthPickers) {
      picker.onchange = null;
      picker.replaceChildren();
    }
    for (const input of inputs) {
      input.value = "";
      input.oninput = null;
    }
    put("ranges-extent", "");
    get("minutes").checked = get("comma").checked = false;
    audit.open = false;
    audit.ontoggle = prev.onclick = next.onclick = select.onchange = null;
    get("week").onclick = get("month").onclick = null;
  };

  return (model, fmt, twoSources, session, startMarked) => {
    let marking = session.marking ?? startMarked;
    const { t, date, nights, span, groupValue, change, metricLabels } = fmt;
    const days = [...model.days.keys()].sort();
    calendar = markCalendar({ el, node, put, tags }, model, fmt, [days[0], days.at(-1)], session, render);
    const flags = healthFlags(model.apple, t);
    const weekly = OuraYear.latestRanges(model, 7);
    const longer = OuraYear.latestRanges(model, 28);
    let report;
    let offset = 0;
    const source = twoSources ? t("First device only. ", "Premier appareil seulement. ") : "";
    put("ranges-extent", source + t("Nights available", "Nuits disponibles") + " · " + span(days[0], days.at(-1), true));
    const labelFor = (code) => {
      if (!marking) return code;
      return code === "A" ? t("A · Other", "A · Autres") : t("B · Marked", "B · Marquées");
    };
    const dateAt = (part, i) =>
      part.dates?.[i] ?? new Date(Date.parse(part.from) + i * 86400000).toISOString().slice(0, 10);

    // Use the same calendar as the on-screen audit, including empty dates
    // and every page. Marks have no provenance or label in this comparison.
    function exportDates() {
      if (!box.open || !audit.open || get("result").hidden) return;
      const key = select.value;
      const result = report.results?.find(row => row.key === key);
      if (!result) return;
      const minutes = OuraYear.isClock(key) && get("minutes").checked;
      const activity = key === "steps" || key === "burn";
      const header = ["day", marking ? "group" : "period", NightRelations.column(key)];
      if (activity) header.push("activity_day");
      if (minutes) header.push("minutes_for_median");
      const line = cells => NightRelations.csvLine(cells, get("comma").checked);
      const lines = [];
      for (const [part, code] of [[report.first, marking ? "A_other" : "A"], [report.second, marking ? "B_marked" : "B"]]) {
        const stats = part === report.first ? result.earlier : result.selected;
        const scale = minutes && !stats.ambiguous
          ? OuraYear.clockScale(part.nights.map(r => r[key]).filter(n => n != null)) : null;
        for (let i = 0; i < part.length; i++) {
          const day = dateAt(part, i);
          const value = model.days.get(day)?.[key];
          const row = [day, code, OuraYear.isClock(key) && value != null ? fmt.value(key, value) : value];
          if (activity) row.push(NightRelations.activityDay(day));
          if (minutes) row.push(scale?.(value));
          lines.push(line(row));
        }
      }
      const csv = [line(header), ...lines.sort(), ""].join("\r\n");
      download(new Blob([csv], { type: "text/csv;charset=utf-8" }), "oura-comparison.csv");
    }

    function review() {
      list.replaceChildren();
      if (!audit.open || !report?.results?.length) return;
      const key = select.value;
      const minutes = get("minutes");
      minutes.closest("label").hidden = !OuraYear.isClock(key);
      if (!OuraYear.isClock(key)) minutes.checked = false;
      const { first, second } = report;
      const length = Math.max(first.length, second.length);
      const stop = Math.min(offset + size, length);
      for (const [code, part] of [["A", first], ["B", second]]) {
        const group = node("section", "");
        group.append(node("h3", labelFor(code) + " · " + nights(part.nights.filter((r) => r[key] != null).length)));
        for (let i = offset; i < Math.min(stop, part.length); i++) {
          const day = dateAt(part, i);
          const line = node("div", "");
          const value = model.days.get(day)?.[key];
          const when = node("time", date(day, true));
          when.dateTime = day;
          line.append(when, node("span", value == null ? t("Missing", "Absente") : fmt.value(key, value)));
          if (flags.has(day)) line.append(node("small", flags.get(day)));
          group.append(line);
        }
        list.append(group);
      }
      get("pages").hidden = length <= size;
      put("ranges-page", (offset + 1) + " – " + stop + " / " + length);
      prev.disabled = !offset;
      next.disabled = stop === length;
    }
    prev.onclick = () => { offset -= size; review(); };
    next.onclick = () => { offset += size; review(); };
    audit.ontoggle = review;
    let measure;
    select.onchange = () => {
      measure = select.value;
      review();
    };

    function render() {
      if (!marking) for (const sync of syncMonths) sync();
      const bounds = inputs.map((input) => input.value);
      report = marking ? calendar.read() : OuraYear.ranges(model, bounds);
      offset = 0;
      reset();
      const state = (text) => put("ranges-state", text);
      for (const [id, preset] of [["week", weekly], ["month", longer]])
        get(id).setAttribute("aria-pressed", String(preset.every((day, i) => bounds[i] === day)));
      const { error, first, second, results } = report;
      if (error === "dates" && marking) return state(t("Enter two dates from 2000 to 2100.", "Entrez les deux dates entre 2000 et 2100."));
      if (error === "dates") return state(t("Enter four dates from 2000 to 2100.", "Entrez les quatre dates entre 2000 et 2100."));
      if (error === "order") return state(t("A start date comes after its end date.", "Une date de début dépasse la date de fin."));
      if (error === "overlap") return state(t("B must start after the last day of A.", "B doit commencer après le dernier jour de A."));
      // Keep custom dates, but let the weekly preset follow edits to the manual calendar.
      if (!marking) session.periods = weekly.every((day, i) => bounds[i] === day) ? null : bounds;
      function count(part) {
        const length = part.length;
        return nights(part.nights.length) + t(" in ", " sur ") + length +
          t(length === 1 ? " day" : " days", length < 2 ? " jour" : " jours");
      }
      if (marking) {
        put("mark-other", count(first));
        put("mark-picked", count(second));
        if (first.nights.length && second.nights.length) {
          const mean = rows => {
            const { mean, count } = SleepTotals.readings(rows);
            return SleepTotals.duration(mean, fmt) + " (" + nights(count) + ")";
          };
          el("mark-mean").append(
            node("strong", t("Average sleep per night", "Sommeil moyen par nuit")),
            node("div", t("All nights · ", "Toutes les nuits · ") + mean(first.nights.concat(second.nights))),
            node("div", t("Without marked nights · ", "Sans les nuits marquées · ") + mean(first.nights)),
          );
          el("mark-sheet").onclick = () => unmarked(report);
          el("mark-compare").hidden = false;
        }
        if (!second.length) return state(t(
          "Choose a date on the calendar to mark it. Choose it again to remove the mark.",
          "Choisissez une date sur le calendrier pour la marquer. Touchez-la à nouveau pour la démarquer."));
        if (!first.length) return state(t(
          "Every date is marked. Remove a mark or widen the window.",
          "Toutes les dates sont marquées. Démarquez une date ou élargissez la période."));
      } else {
        // Native date inputs follow the device locale even when the viewer does not.
        for (const [id, part] of [["first", first], ["second", second]]) {
          get(id).replaceChildren(node("span", span(part.from, part.to, true)), count(part));
        }
      }
      if (!results.length) return state(t("No recorded nights on these dates.", "Aucune nuit enregistrée à ces dates."));
      if (!first.nights.length || !second.nights.length)
        state(marking
          ? t("One group has no recorded nights.", "L’un des groupes ne contient aucune nuit enregistrée.")
          : t("One period has no nights. Check its dates.", "Une période ne contient aucune nuit. Vérifiez ses dates."));
      else if (!marking && results.every((r) => r.change == null))
        state(t("Try longer periods to compare the medians.", "Essayez des périodes plus longues pour comparer les médianes."));
      periodTable(node, fmt, report, get, labelFor);
      for (const { key } of results) select.append(new Option(metricLabels[key], key));
      if (results.some((r) => r.key === measure)) select.value = measure;
      const sleep = results.find(r => r.key === "sleep");
      if (sleep?.change != null) {
        // Pass only the two aggregates and their coverage. Dates and tag labels stay here.
        const group = (label, stats, length) => ({
          label, value: groupValue("sleep", stats), minutes: Math.round(stats.median / 60),
          count: stats.count + t(" of " + length + " nights", " nuits sur " + length),
        });
        const card = {
          title: t("My median sleep", "Durée médiane de sommeil"),
          groups: [
            group(marking ? t("Other nights", "Autres nuits") : t("Earlier period", "Première période"), sleep.earlier, first.length),
            group(marking ? t("Marked nights", "Nuits marquées") : t("Later period", "Seconde période"), sleep.selected, second.length),
          ],
          caption: marking ? t("On marked nights", "Les nuits marquées") : t("In the later period", "En seconde période"),
          change: change("sleep", sleep.change),
          scale: t("One full circle is 24 hours", "Un tour complet représente 24 h"),
        };
        get("poster").onclick = () => showPoster(marking ? "marks" : "dates", card);
        get("poster").hidden = false;
      }
      put("ranges-export", marking ? t(
        "Private CSV of all dates in this window. It identifies marked nights (B) and other nights (A), without tag or activity names. Blanks mean missing readings.",
        "Ce CSV privé indique les nuits marquées (B) et les autres (A) sur toute la période, sans nom de tag ni d’activité. Une case vide indique un relevé manquant.",
      ) : t(
        "Private CSV of all dates in periods A and B. Blanks mean missing readings.",
        "Ce CSV privé couvre toutes les dates des périodes A et B. Une case vide indique un relevé manquant.",
      ));
      get("csv").onclick = exportDates;
      get("result").hidden = false;
      review();
    }
    function apply(dates) {
      inputs.forEach((input, i) => { input.value = dates[i]; });
      render();
    }
    for (const input of inputs) {
      input.min = "2000-01-01";
      input.max = "2100-12-31";
      input.oninput = render;
    }
    const months = new Set(days.map(day => day.slice(0, 7)));
    const syncMonths = monthPickers.map((picker, i) =>
      exportMonthPicker(picker, inputs[i * 2], inputs[i * 2 + 1], months, fmt, render));
    get("week").onclick = () => apply(weekly);
    get("month").onclick = () => apply(longer);
    function switchView(useMarks, focus) {
      session.marking = marking = useMarks;
      for (const id of ["fields", "week", "month", "marks", "extent"]) get(id).hidden = useMarks;
      el("mark-panel").hidden = get("back").hidden = !useMarks;
      put("ranges-title", useMarks
        ? t("Marked nights", "Nuits marquées")
        : t("Compare two periods", "Comparer deux périodes"));
      const headings = get("table").tHead.rows[0].cells;
      headings[1].textContent = labelFor("A");
      headings[2].textContent = labelFor("B");
      get("table").setAttribute("aria-label", useMarks
        ? t("Medians by group", "Médianes par groupe") : t("Medians by period", "Médianes par période"));
      audit.open = false;
      if (useMarks) render();
      else apply(session.periods ?? weekly);
      if (focus) get("title").focus();
      box.scrollTop = 0;
    }
    get("marks").onclick = () => switchView(true, true);
    get("back").onclick = () => switchView(false, true);
    switchView(marking, false);
    box.showModal();
    box.scrollTop = 0;
    if (marking) return calendar;
  };
};
