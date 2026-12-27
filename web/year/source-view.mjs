// Source B exists only for this comparison. The report, poster and saved HTML use A.
export const SourceView = ({ el, put, node, t, download, choose }) => {
  const panel = el("source-comparison");
  const period = el("source-period");
  const plot = PairedPlot(el("source-plot"));
  let second = null,
    current = null,
    fmt = null,
    year = null,
    result = null;

  function show() {
    panel.open = true;
    el("source-title").focus({ preventScroll: true });
    panel.scrollIntoView({ block: "start" });
  }

  function paint() {
    const list = el("source-rows");
    list.replaceChildren();
    el("source-stats").replaceChildren();
    put("source-counts", "");
    put("source-subtitle", "");
    put("source-quality", "");
    plot(null);
    result = null;
    if (!second || !panel.open) return;

    const first = current.byYear.get(year);
    result = SourceDifferences.compare(first, second.nights, year, Number(period.value));
    const quality = healthQuality(second, t);
    if (quality) put("source-quality", "B · " + quality);
    const { rows, paired, onlyA, onlyB, median, absolute } = result;
    put("source-subtitle", t("Time asleep", "Temps de sommeil") + " · " + year);
    put(
      "source-labels",
      current.apple
        ? t(
            "A and B are the first and second sources you chose in Health.",
            "A et B correspondent aux deux sources choisies dans Santé, dans cet ordre.",
          )
        : t(
            "A is your Oura file. B is the source selected in Apple Health.",
            "A représente votre fichier Oura. B est la source choisie dans Apple Santé.",
          ),
    );
    const unit = (n, signed) => {
      if (n == null) return "–";
      const minutes = Math.round(Math.abs(n) / 60);
      const sign = signed && n !== 0 ? (n < 0 ? "−" : "+") : "";
      if (n !== 0 && !minutes) return sign + (Math.round(Math.abs(n)) || "<1") + " s";
      return sign + minutes + " min";
    };
    const stat = (name, value) => {
      const item = node("div", "");
      item.append(node("span", name), node("b", value));
      el("source-stats").append(item);
    };
    stat(t("Median of B − A", "Médiane de B − A"), unit(median, true));
    stat(t("Median absolute difference", "Écart absolu médian"), unit(absolute, false));
    const counts = [
      t("Shared dates", "Dates communes") + " · " + paired,
      t("A only", "A seulement") + " · " + onlyA,
      t("B only", "B seulement") + " · " + onlyB,
    ];
    put(
      "source-counts",
      counts.join("   /   ") +
        (median == null
          ? t(". Medians need five shared dates.", ". Les médianes nécessitent cinq dates communes.")
          : t(". Positive means B recorded more sleep.", ". Un écart positif indique plus de sommeil selon B.")),
    );
    const points = rows.filter((r) => r.diff != null).map((r) => ({ ...r, x: Date.parse(r.day), y: r.diff }));
    plot({
      points,
      difference: true,
      labelX: (stamp) => fmt.date(Math.round(stamp / 86400000) * 86400000),
      labelY: (n) => unit(n, true),
      describe: (r) =>
        [fmt.date(r.day), "A " + fmt.value("sleep", r.a), "B " + fmt.value("sleep", r.b), unit(r.y, true)].join(
          " · ",
        ),
    });
    const fragment = document.createDocumentFragment();
    for (const { day, a, b, diff } of rows) {
      const tr = node("tr", "");
      const date = node("th", fmt.date(day));
      date.scope = "row";
      const delta = node("td", unit(diff, true));
      if (diff) delta.className = diff > 0 ? "more-sleep" : "less-sleep";
      tr.append(date, node("td", fmt.value("sleep", a)), node("td", fmt.value("sleep", b)), delta);
      fragment.append(tr);
    }
    list.append(fragment);
    list.closest(".table-wrap").hidden = el("source-download").hidden = !rows.length;
    list.closest(".table-wrap").scrollTop = 0;
  }

  function update(primary, selected, format) {
    const month = year === selected ? period.value : "-1";
    current = primary;
    year = selected;
    fmt = format;
    panel.hidden = !primary || primary.demo || (primary.apple && !second);
    el("source-jump").hidden = el("source-result").hidden = el("save-primary").hidden = !second;
    el("source-intro").hidden = !!second;
    put(
      "source-title",
      second
        ? t("Time asleep by source", "Durée de sommeil par source")
        : t("Compare my sleep with Apple Health", "Comparer mon sommeil avec Apple Santé"),
    );
    period.replaceChildren();
    if (second) {
      period.replaceChildren(
        new Option(t("All months", "Tous les mois"), "-1"),
        ...fmt.months.map((name, i) => new Option(name, String(i))),
      );
      period.value = month || "-1";
    } else put("source-labels", "");
    paint();
  }

  function add(report) {
    if (!current || current.demo) return;
    const { zoned, revisions, overlaps } = report;
    second = { zoned, revisions, overlaps, nights: report.nights.map(({ day, sleep }) => ({ day, sleep })) };
    update(current, year, fmt);
    show();
    paint();
  }
  function clear() {
    second = null;
    panel.open = false;
    update(null, null, null);
  }
  panel.ontoggle = paint;
  period.onchange = paint;
  el("source-add").onclick = choose;
  el("source-jump").onclick = show;
  el("source-download").onclick = () => {
    if (!result?.rows.length) return;
    const file = new Blob([SourceDifferences.csv(result)], { type: "text/csv;charset=utf-8" });
    download(file, "oura-sleep-differences-" + year + ".csv");
  };
  el("source-remove").onclick = () => {
    second = null;
    update(current, year, fmt);
    if (panel.hidden) panel.open = false;
    el(panel.hidden ? "clear" : "source-add").focus();
  };
  return { add, update, clear };
};
