// Each point pairs measures on one sleep date. A custom period may cross the year boundary.
export const RelationView = ({ el, put, node, t, download }) => {
  const panel = el("relations");
  const plot = PairedPlot(el("relation-plot"));
  const x = el("relation-x"),
    y = el("relation-y"),
    month = el("relation-month"),
    from = el("relation-from"),
    to = el("relation-to");
  const CUSTOM = -2;
  let current = null,
    year = null,
    fmt = null,
    result = null,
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
    put("relation-median", t("Median", "Médiane") + " · " + fmt.metricLabels[y.value]);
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

  function paint() {
    result = null;
    lastX = x.value;
    lastY = y.value;
    el("relation-groups").hidden = true;
    el("relation-scores").hidden = true;
    el("relation-steps").hidden = true;
    el("relation-split").replaceChildren();
    for (const key of ["count", "score", "description", "median"]) put("relation-" + key, "");
    el("relation-download").hidden = true;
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
    if (custom) {
      const length = (Date.parse(to.value) - Date.parse(from.value)) / 86400000 + 1;
      const unit = length === 1 ? t("day", "jour") : t("days", "jours");
      put("relation-range", fmt.span(from.value, to.value, true) + " · " + length + " " + unit);
    }
    const rows = custom
      ? [...current.days.values()].filter((r) => from.value <= r.day && r.day <= to.value)
      : current.byYear.get(year).filter((r) => m < 0 || Number(r.day.slice(5, 7)) === m + 1);
    const a = x.value,
      b = y.value;
    el("relation-scores").hidden = ![a, b].some((key) => key === "sleepScore" || key === "readiness");
    el("relation-steps").hidden = a !== "steps" && b !== "steps";
    result = NightRelations.analyze(rows, a, b);
    const { points, reason, rho } = result;
    el("relation-download").hidden = !points.length;
    put(
      "relation-count",
      t(
        points.length + " of " + fmt.nights(rows.length) + " with both readings",
        "Paires disponibles · " + points.length + " sur " + fmt.nights(rows.length),
      ),
    );
    const missing = {
      few: t("At least 14 paired nights are needed.", "Il faut au moins 14 nuits avec les deux mesures."),
      constant: t("One measure has the same value every night.", "Une mesure est identique chaque nuit."),
      schedule: t(
        "The start and end times suggest different sleep schedules. Their order on a clock could reverse the sign of the correlation.",
        "Les heures de début et de fin indiquent plusieurs horaires de sommeil. Leur ordre sur le cadran pourrait inverser le signe de la corrélation.",
      ),
      clock: t(
        "Clock times are too spread out to order reliably.",
        "Les horaires sont trop dispersés pour les classer de façon fiable.",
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
        if (m < 0) explanation += t(" Try one month.", " Essayez un seul mois.");
      }
      put("relation-description", explanation);
    } else {
      const shown = rho.toLocaleString(t("en-US", "fr-CA"), {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
        signDisplay: "exceptZero",
      });
      put("relation-score", "Spearman ρ " + shown);
      put(
        "relation-description",
        t(
          "A value near +1 means the two measures rise together. Near −1 they move in opposite directions. Near zero there is little agreement in their order.",
          "Près de +1, les deux mesures augmentent ensemble. Près de −1, elles évoluent en sens opposé. Près de zéro, leurs classements concordent peu.",
        ),
      );
      groups(points);
    }
    plot({
      points,
      labelX: (n) => fmt.value(a, n),
      labelY: (n) => fmt.value(b, n),
      describe: (p) =>
        [
          fmt.date(p.day, custom),
          fmt.metricLabels[a] + " " + fmt.value(a, p.x),
          fmt.metricLabels[b] + " " + fmt.value(b, p.y),
        ].join(" · "),
    });
  }

  function state() {
    if (panel.hidden) return undefined;
    const period = Number(month.value);
    return {
      x: x.value, y: y.value, month: period, open: panel.open,
      ...(period === CUSTOM && from.min ? { from: from.value, to: to.value } : {}),
    };
  }

  function update(model, selected, format, restore) {
    const previous = restore ?? state();
    let period = selected === year || restore ? previous?.month : -1;
    current = model;
    year = selected;
    fmt = format;
    const annual = current ? OuraYear.available(model, selected) : [];
    // A new year can start with just sleep durations even if earlier nights have both readings.
    if (annual.length < 2) period = CUSTOM;
    const keys = current && period === CUSTOM ? OuraYear.available(model) : annual;
    panel.hidden = keys.length < 2;
    for (const field of [x, y, month]) field.replaceChildren();
    for (const field of [from, to]) field.value = field.min = field.max = "";
    if (panel.hidden) {
      panel.open = false;
      return paint();
    }
    const valid = keys.includes(previous?.x) && keys.includes(previous?.y) && previous.x !== previous.y;
    const initial = ["steps", "bed", "hrv", "wake", "low", "deep", "rem", "light", "core", "readiness", "sleepScore"].find((key) =>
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
      // If the other axis is selected, swap the two measures.
      if (field.value === other.value) other.value = field === x ? lastX : lastY;
      paint();
    };
  }
  panel.ontoggle = paint;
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
    const csv = new Blob([NightRelations.csv(result, x.value, y.value)], { type: "text/csv;charset=utf-8" });
    const m = Number(month.value);
    const period = m === CUSTOM ? from.value + "-" + to.value
      : year + (m < 0 ? "" : "-" + String(m + 1).padStart(2, "0"));
    download(
      csv,
      (current.demo ? "oura-demo-" : "oura-") + x.value + "-" + y.value + "-" + period + ".csv",
    );
  };
  return { update, state };
};
