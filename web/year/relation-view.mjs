// Match two measures within one period. A custom period may cross the year boundary.
export const RelationView = ({ el, put, node, t, download }) => {
  const panel = el("relations");
  const plot = PairedPlot(el("relation-plot"));
  const x = el("relation-x"),
    y = el("relation-y"),
    offset = el("relation-offset"),
    method = el("relation-method"),
    month = el("relation-month"),
    days = el("relation-days"),
    from = el("relation-from"),
    to = el("relation-to");
  const CUSTOM = -2;
  let current = null,
    year = null,
    fmt = null,
    result = null,
    selectedDay = null,
    lastX = "",
    lastY = "";

  // Find the nearest even split without putting equal displayed readings on opposite sides.
  // These two medians are a reading aid. Spearman uses all the original values.
  function groups(points) {
    const ordered = [...points].sort((a, b) => a.x - b.x);
    const value = (p) => fmt.value(x.value, p.x);
    const middle = ordered.length / 2;
    let cut = 0;
    for (let i = 5; i <= ordered.length - 5; i++) {
      if (Math.abs(i - middle) < Math.abs(cut - middle) && value(ordered[i - 1]) !== value(ordered[i])) cut = i;
    }
    if (!cut) return;
    el("relation-groups").hidden = false;
    const when = result.offset ? " · " + offset.selectedOptions[0].textContent : "";
    put("relation-median", t("Median", "Médiane") + " · " + fmt.metricLabels[y.value] + when);
    for (const rows of [ordered.slice(0, cut), ordered.slice(cut)]) {
      const item = node("div", "");
      const lower = value(rows[0]),
        upper = value(rows.at(-1));
      const boundary = lower === upper ? lower : lower + " – " + upper;
      const median = OuraYear.displayMedian(
        y.value,
        rows.map((p) => p.y),
      );
      item.append(
        node("span", fmt.metricLabels[x.value] + " · " + boundary),
        node("b", fmt.groupValue(y.value, { median, count: rows.length })),
        node("small", fmt.nights(rows.length)),
      );
      el("relation-split").append(item);
    }
  }

  // Activity for a night is filed on the previous day. Keep offsets in
  // night coordinates for saved reports and name the dates from the activity.
  function dateLabels(activity) {
    const relative = activity.length === 1;
    const onX = activity[0] === x.value;
    put("relation-offset-label", relative
      ? t("Report date on ", "Date du bilan sur ") + (onX ? "Y" : "X")
      : t("Night on Y", "Nuit de l’axe Y"));
    const labels = relative
      ? [t("Activity date", "Jour de l’activité"), t("Day after activity", "Lendemain"), t("Two days later", "Deux jours après")]
      : [t("Previous night", "Nuit précédente"), t("Same night", "Même nuit"), t("Next night", "Nuit suivante")];
    for (const option of offset.options) {
      const shift = Number(option.value);
      const text = labels[1 + (relative && !onX ? -shift : shift)];
      if (text !== option.textContent) option.textContent = text;
    }
  }

  function paint() {
    result = null;
    lastX = x.value;
    lastY = y.value;
    const activity = ["steps", "burn"].filter(key => key === lastX || key === lastY);
    dateLabels(activity);
    el("relation-groups").hidden = true;
    el("relation-scores").hidden = true;
    el("relation-steps").hidden = true;
    el("relation-burn").hidden = true;
    put("relation-steps", "");
    el("relation-overlap").hidden = true;
    put("relation-overlap", "");
    el("relation-clock-note").hidden = true;
    el("relation-match").hidden = true;
    put("relation-match", "");
    el("relation-split").replaceChildren();
    for (const key of ["count", "score", "description", "median"]) put("relation-" + key, "");
    el("relation-comma").parentElement.hidden = el("relation-download").hidden = true;
    const m = Number(month.value);
    const custom = m === CUSTOM;
    el("relation-dates").hidden = !custom;
    el("relation-error").hidden = true;
    put("relation-error", "");
    put("relation-range", "");
    if (!panel.open || panel.hidden || !current) return plot(null);
    if (custom && (!from.validity.valid || !to.validity.valid || from.value > to.value)) {
      put("relation-error", t(
        "Choose dates in order between " + from.min + " and " + to.max + ".",
        "Choisissez les dates dans l’ordre, du " + from.min + " au " + to.max + ".",
      ));
      el("relation-error").hidden = false;
      return plot(null);
    }
    const filtered = days.value !== "all";
    if (custom) {
      const start = Date.parse(from.value);
      const length = (Date.parse(to.value) - start) / 86400000 + 1;
      const unit = length === 1 ? t("day", "jour") : t("days", "jours");
      let count = length + " " + unit;
      if (filtered) {
        let selected = 0;
        for (let i = 0; i < length; i++) {
          if (OuraYear.trendDay(start + i * 86400000, days.value)) selected++;
        }
        count = selected + " / " + count;
      }
      put("relation-range", fmt.span(from.value, to.value, true) + " · " + count);
    }
    const period = custom
      ? [...current.days.values()].filter((r) => from.value <= r.day && r.day <= to.value)
      : current.byYear.get(year).filter((r) => m < 0 || Number(r.day.slice(5, 7)) === m + 1);
    // Applying the same filter to both dates keeps the pairs intact when the axes swap.
    const rows = filtered ? period.filter(r => OuraYear.trendDay(Date.parse(r.day), days.value)) : period;
    const a = x.value,
      b = y.value;
    el("relation-scores").hidden = ![a, b].some((key) => key === "sleepScore" || key === "readiness");
    const shift = Number(offset.value);
    el("relation-burn").hidden = !activity.includes("burn");
    if (activity.length === 2) {
      put("relation-steps", t(
        "Steps and active calories each come from the day before their night. Each point shows both dates.",
        "Les pas et les calories actives proviennent de la veille de leur nuit respective. Chaque point indique les deux dates.",
      ));
      el("relation-steps").hidden = false;
    } else if (activity.length) {
      const key = activity[0];
      const days = 1 + (a === key ? shift : -shift);
      const axis = a === key ? "Y" : "X";
      const timing = [
        t("on the date of the night on ", "le jour indiqué pour la nuit sur "),
        t("one day before the night on ", "la veille de la nuit sur "),
        t("two days before the night on ", "deux jours avant la nuit sur "),
      ][days];
      put("relation-steps", key === "burn"
        ? t("Active calories recorded ", "Calories actives enregistrées ") + timing + axis +
          t(". Each point shows the activity date.", ". Chaque point indique la date d’activité.")
        : t("Steps recorded ", "Pas enregistrés ") + timing + axis +
          t(". Each point shows the step date.", ". Chaque point indique la date des pas."));
      el("relation-steps").hidden = false;
    }
    const linear = method.value === "pearson";
    if (shift) {
      const direction = activity.length === 1
        ? t("Activity is recorded against the following night in this report.",
            "Dans ce bilan, l’activité est rattachée à la nuit datée du lendemain.")
        : shift === 1
        ? t("Y is from the next night.", "Y vient de la nuit suivante.")
        : t("Y is from the previous night.", "Y vient de la nuit précédente.");
      put("relation-match", direction + " " + t(
        "Both night dates must be consecutive and inside the period.",
        "Les deux dates doivent se suivre et être dans la période.",
      ));
      el("relation-match").hidden = false;
    }
    if (filtered) {
      const note = shift
        ? t("Both night dates must also match Report days.", "Les deux dates doivent aussi respecter le filtre des jours du bilan.")
        : t("The filter uses the date of each night in the report.", "Le filtre suit la date de chaque nuit dans le bilan.");
      el("relation-match").append(shift ? " " + note : note);
      if (activity.length) el("relation-match").append(t(
        " For activity, the filter uses the following day. Friday’s steps count toward Saturday.",
        " Pour l’activité, le filtre suit le lendemain. Les pas du vendredi comptent pour le samedi.",
      ));
      el("relation-match").hidden = false;
    }
    result = NightRelations.analyze(rows, a, b, shift);
    const { points, reason, rho } = result;
    el("relation-comma").parentElement.hidden = el("relation-download").hidden = !points.length;
    if (shift) {
      // A gap or a weekday filter can leave far fewer pairs than nights.
      const count = result.adjacent
        ? t(
            "Pairs with both readings · " + points.length + " of " + result.adjacent,
            "Paires complètes · " + points.length + " sur " + result.adjacent,
          )
        : t("No consecutive nights", "Aucune nuit consécutive");
      put("relation-count", count + " · " + fmt.nights(rows.length) + t(" selected", " dans la sélection"));
    } else {
      put("relation-count", t(
        points.length + " of " + fmt.nights(rows.length) + " with both readings",
        "Paires disponibles · " + points.length + " sur " + fmt.nights(rows.length),
      ));
      const total = [a, b].some(key => key === "sleep" || key === "inBed");
      if (total && OuraYear.isDuration(a) && OuraYear.isDuration(b)) {
        const both = [a, b].includes("sleep") && [a, b].includes("inBed");
        put("relation-overlap", (both
          ? t("Time in bed includes time asleep.", "Le temps au lit comprend le temps de sommeil.")
          : t("The total includes this sleep stage.", "La durée totale comprend cette phase de sommeil.")) +
          t(" That alone can produce a strong correlation.", " Cela peut suffire à produire une forte corrélation."));
        el("relation-overlap").hidden = false;
      }
    }
    const missing = {
      few: shift
        ? t("At least 14 pairs of consecutive nights are needed.", "Il faut au moins 14 paires de nuits consécutives.")
        : t("At least 14 paired nights are needed.", "Il faut au moins 14 nuits avec les deux mesures."),
      constant: t("One measure has the same value every night.", "Une mesure est identique chaque nuit."),
      schedule: t(
        "The start and end times suggest different sleep schedules. Their order on a clock could reverse the sign of the correlation.",
        "Les heures de début et de fin indiquent plusieurs horaires de sommeil. Leur ordre sur le cadran pourrait inverser le signe de la corrélation.",
      ),
      clock: t(
        "Clock times are too spread out to order reliably. They span at least 12 hours.",
        "Les horaires sont trop dispersés pour les classer de façon fiable. Ils couvrent au moins 12 h.",
      ),
    };
    if (reason) {
      put("relation-score", t("No correlation calculated", "Corrélation non calculée"));
      let explanation = missing[reason];
      if (reason === "clock") {
        const examples = NightRelations.clockExamples(points, a, b);
        if (examples.length) {
          const dates = examples.map(
            ({ day, key, value }) => fmt.date(day, custom) + " · " + fmt.metricLabels[key] + " " + fmt.value(key, value),
          );
          explanation += " " + t("Check these readings", "Vérifiez ces relevés") + " · " + dates.join(", ") + ".";
        }
        if (m < 0 && points[0].day.slice(0, 7) !== points.at(-1).day.slice(0, 7))
          explanation += t(" Try one month.", " Essayez un seul mois.");
      }
      put("relation-description", explanation);
    } else {
      el("relation-clock-note").hidden = ![a, b].some(key => key === "bed" || key === "wake");
      const coefficient = linear ? NightRelations.pearson(result) : rho;
      const shown = coefficient.toLocaleString(t("en-US", "fr-CA"), {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
        signDisplay: "exceptZero",
      });
      put("relation-score", (linear ? "Pearson r " : "Spearman ρ ") + shown);
      put(
        "relation-description",
        t(
          linear
            ? "Near +1, points follow a rising line. Near −1, they follow a falling line. A single extreme value can change r. Near zero, check the plot for a curve."
            : "A value near +1 means the two measures rise together. Near −1 they move in opposite directions. Near zero there is little agreement in their order.",
          linear
            ? "Près de +1, les points suivent une droite montante. Près de −1, elle descend. Une seule valeur extrême peut changer r. Près de zéro, cherchez une courbe sur le graphique."
            : "Près de +1, les deux mesures augmentent ensemble. Près de −1, elles évoluent en sens opposé. Près de zéro, leurs classements concordent peu.",
        ),
      );
      groups(points);
    }
    if (selectedDay && !points.some(p => p.day === selectedDay)) selectedDay = null;
    plot({
      points,
      selectedDay,
      onSelect: (point) => { selectedDay = point.day; },
      labelX: (n) => fmt.value(a, n),
      labelY: (n) => fmt.value(b, n),
      describe: (p) => {
        const when = (day, key, value) => {
          const text = fmt.metricLabels[key] + " " + fmt.value(key, value);
          return shift ? fmt.date(day, true) + " (" + text + ")" : text;
        };
        const fields = [when(p.day, a, p.x), when(p.otherDay ?? p.day, b, p.y)];
        if (!shift) fields.unshift(fmt.date(p.day, custom));
        for (const key of activity) {
          const night = a === key ? p.day : (p.otherDay ?? p.day);
          const label = key === "steps" ? t("Step date", "Date des pas") : t("Active calories on", "Calories actives du");
          fields.push(label + " " + fmt.date(NightRelations.activityDay(night), true));
        }
        return fields.join(" · ");
      },
    });
  }

  function state() {
    if (panel.hidden) return undefined;
    const period = Number(month.value);
    return {
      x: x.value, y: y.value, month: period, open: panel.open,
      ...(days.value !== "all" ? { days: days.value } : {}),
      ...(Number(offset.value) ? { offset: Number(offset.value) } : {}),
      ...(method.value === "pearson" ? { method: "pearson" } : {}),
      ...(period === CUSTOM && from.min ? { from: from.value, to: to.value } : {}),
    };
  }

  function update(model, selected, format, restore) {
    const previous = restore ?? state();
    let period = selected === year || restore ? previous?.month : -1;
    if (current !== model) el("relation-comma").checked = false;
    if (current !== model || year !== selected) selectedDay = null;
    current = model;
    year = selected;
    fmt = format;
    const annual = current ? OuraYear.available(model, selected) : [];
    // A new year can start with just sleep durations even if earlier nights have both readings.
    if (annual.length < 2) period = CUSTOM;
    const keys = current && period === CUSTOM ? OuraYear.available(model) : annual;
    panel.hidden = keys.length < 2;
    const walk = keys.includes("steps") && keys.includes("sleep");
    const rem = keys.includes("burn") && keys.includes("rem");
    el("relation-examples").hidden = !walk && !rem;
    el("relation-walk").hidden = !walk;
    el("relation-rem").hidden = !rem;
    for (const field of [x, y, month]) field.replaceChildren();
    for (const field of [from, to]) field.value = field.min = field.max = "";
    offset.value = "0";
    method.value = "spearman";
    days.value = current && ["mon_fri", "sat_sun"].includes(previous?.days) ? previous.days : "all";
    if (panel.hidden) {
      panel.open = false;
      return paint();
    }
    const valid = keys.includes(previous?.x) && keys.includes(previous?.y) && previous.x !== previous.y;
    if (valid) {
      if ([-1, 1].includes(previous.offset)) offset.value = String(previous.offset);
      if (previous.method === "pearson") method.value = "pearson";
    }
    const initial = ["steps", "burn", "bed", "hrv", "wake", "low", "avgHr", "deep", "rem", "light", "core", "readiness", "sleepScore", "inBed"].find((key) =>
      keys.includes(key),
    );
    for (const field of [x, y]) field.replaceChildren(...keys.map((k) => new Option(fmt.metricLabels[k], k)));
    x.value = valid ? previous.x : initial;
    y.value = valid ? previous.y : "sleep";
    const custom = new Option(t("Choose dates", "Choisir les dates"), String(CUSTOM));
    month.append(custom);
    if (annual.length >= 2) {
      month.prepend(new Option(String(year), "-1"));
      month.append(...fmt.months.map((label, i) => new Option(label + " " + year, String(i))));
    }
    month.value = String(Number.isInteger(period) && period >= CUSTOM && period < 12 ? period : -1);
    if (period === CUSTOM) {
      const dates = [...current.days.keys()].sort();
      for (const field of [from, to]) {
        field.min = dates[0];
        field.max = dates.at(-1);
      }
      from.value = typeof previous?.from === "string" ? previous.from : from.min;
      to.value = typeof previous?.to === "string" ? previous.to : to.max;
    }
    // Older reports saved the selections only when the panel was open.
    if (restore && valid) panel.open = restore.open !== false;
    paint();
  }
  for (const [field, other] of [
    [x, y],
    [y, x],
  ]) {
    field.onchange = () => {
      // Keep the same pairs when swapping axes. Y follows X, so the
      // previous Y date becomes X and the offset must reverse too.
      if (field.value === other.value) {
        other.value = field === x ? lastX : lastY;
        // Store only the chosen date in this view. The private copy
        // contains the settings but never a cursor position.
        if (selectedDay && Number(offset.value)) {
          selectedDay = result?.points.find(p => p.day === selectedDay)?.otherDay ?? null;
        }
        offset.value = String(-Number(offset.value));
      } else selectedDay = null;
      paint();
    };
  }
  function compareActivity(key, sleep) {
    x.value = key;
    y.value = sleep;
    offset.value = "0";
    selectedDay = null;
    paint();
  }
  el("relation-walk").onclick = () => compareActivity("steps", "sleep");
  el("relation-rem").onclick = () => compareActivity("burn", "rem");
  panel.ontoggle = method.onchange = days.onchange = paint;
  offset.onchange = () => {
    selectedDay = null;
    paint();
  };
  month.onchange = () => update(current, year, fmt);
  for (const input of [from, to]) input.oninput = input.onchange = paint;
  function recent(count) {
    const start = new Date(Date.parse(to.max) - (count - 1) * 86400000).toISOString().slice(0, 10);
    from.value = start < from.min ? from.min : start;
    to.value = to.max;
    paint();
  }
  el("relation-history").onclick = () => {
    from.value = from.min;
    to.value = to.max;
    paint();
  };
  el("relation-recent").onclick = () => recent(30);
  el("relation-quarter").onclick = () => recent(90);
  el("relation-download").onclick = () => {
    if (!result?.points.length) return;
    const csv = new Blob([NightRelations.csv(result, x.value, y.value, el("relation-comma").checked)], { type: "text/csv;charset=utf-8" });
    const m = Number(month.value);
    const period = m === CUSTOM ? from.value + "-" + to.value
      : year + (m < 0 ? "" : "-" + String(m + 1).padStart(2, "0"));
    download(
      csv,
      (current.demo ? "oura-demo-" : "oura-") + x.value + "-" + y.value +
        (result.offset ? (result.offset === 1 ? "-next" : "-previous") : "") +
        (days.value === "all" ? "" : "-" + days.value) + "-" + period + ".csv",
    );
  };
  function fromTrends(selection) {
    if (!current) return;
    selectedDay = null;
    update(current, year, fmt, { ...selection, month: CUSTOM, method: "pearson", open: true });
  }
  return { update, state, fromTrends };
};
