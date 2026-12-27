// Source B exists only for this comparison. The report, poster and saved HTML use A.
export const SourceView = ({ el, put, node, t, download, choose }) => {
  const panel = el("source-comparison");
  const period = el("source-period");
  const available = el("source-available");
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

  function origin(device) {
    if (device === "ring") return t("Oura in Apple Health", "Oura dans Apple Santé");
    if (device === "watch") return t("Apple Watch in Apple Health", "Apple Watch dans Apple Santé");
    return t("Selected Apple Health source", "Source sélectionnée dans Apple Santé");
  }

  function suggestYear(paired) {
    if (paired >= 5) return;
    const [other, count] = second.best;
    if (!other || count <= paired) return;
    available.textContent = t(
      "View " + other + " · " + count + (count === 1 ? " shared date" : " shared dates"),
      "Voir " + other + " · " + count + (count === 1 ? " date commune" : " dates communes"),
    );
    available.hidden = false;
    available.onclick = () => {
      period.value = "-1";
      if (other !== year) {
        el("year").value = String(other);
        el("year").dispatchEvent(new Event("change"));
      } else paint();
      show();
    };
  }

  function paint() {
    const list = el("source-rows");
    list.replaceChildren();
    el("source-stats").replaceChildren();
    put("source-counts", "");
    put("source-subtitle", "");
    put("source-quality", "");
    available.hidden = true;
    available.textContent = "";
    available.onclick = null;
    el("source-same-ring").hidden = true;
    plot(null);
    result = null;
    if (!second || !panel.open) return;

    const first = current.byYear.get(year);
    result = SourceDifferences.compare(first, second.nights, year, Number(period.value));
    const notes = [current.apple, second].map((meta, i) => {
      if (!meta) return "";
      const note = healthQuality(meta, t);
      return note ? (i ? "B · " : "A · ") + note : "";
    });
    put("source-quality", notes.filter(Boolean).join(" "));
    const { rows, paired, onlyA, onlyB, median, absolute } = result;
    put("source-subtitle", t("Time asleep", "Temps de sommeil") + " · " + year);
    const labelA = current.apple ? origin(current.device) : t("Oura file", "Fichier Oura");
    put("source-labels", "A · " + labelA + "    /    B · " + origin(second.device));
    el("source-same-ring").hidden = second.device !== "ring" || (current.apple && current.device !== "ring");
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
    suggestYear(paired);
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
    const flagsA = healthFlags(current.apple, t);
    const flagsB = healthFlags(second, t);
    const cell = (day, value, flags) => {
      const item = node("td", fmt.value("sleep", value));
      if (value != null && flags.has(day)) item.append(node("small", flags.get(day)));
      return item;
    };
    for (const { day, a, b, diff } of rows) {
      const tr = node("tr", "");
      const date = node("th", fmt.date(day));
      date.scope = "row";
      const delta = node("td", unit(diff, true));
      if (diff) delta.className = diff > 0 ? "more-sleep" : "less-sleep";
      tr.append(date, cell(day, a, flagsA), cell(day, b, flagsB), delta);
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
    panel.hidden = !primary || primary.demo;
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
    const { zoned, revisions, overlaps, overlapDays, revisedDays, uncertainDays, device } = report;
    const nights = report.nights.map(({ day, sleep }) => ({ day, sleep }));
    const counts = new Map(current.years.map((y) => [y, 0]));
    for (const { day } of nights) {
      if (!current.days.has(day)) continue;
      const y = Number(day.slice(0, 4));
      counts.set(y, counts.get(y) + 1);
    }
    const best = [...counts].sort((a, b) => b[1] - a[1])[0];
    second = { zoned, revisions, overlaps, overlapDays, revisedDays, uncertainDays, device, nights, best };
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
    const suffix = Number(period.value) < 0 ? "" : "-" + String(Number(period.value) + 1).padStart(2, "0");
    download(file, "oura-sleep-differences-" + year + suffix + ".csv");
  };
  el("source-remove").onclick = () => {
    second = null;
    update(current, year, fmt);
    if (panel.hidden) panel.open = false;
    el(panel.hidden ? "clear" : "source-add").focus();
  };
  return { add, update, clear };
};
