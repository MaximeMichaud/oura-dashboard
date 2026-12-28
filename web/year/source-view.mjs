// Source B exists only for this comparison. The report, poster and saved HTML use A.
export const SourceView = ({ el, put, node, t, download, choose }) => {
  const panel = el("source-comparison");
  const period = el("source-period");
  const metric = el("source-measure");
  const label = (key) => key === "sleep" ? t("Time asleep", "Temps de sommeil") : fmt.metricLabels[key];
  const available = el("source-available");
  const together = el("source-all");
  const outside = el("source-outside");
  const previous = el("source-prev");
  const next = el("source-next");
  const input = el("device-file");
  const pick = el("device-open");
  const error = el("device-error");
  const plot = PairedPlot(el("source-plot"));
  let reading = null,
    problem = null;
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
    if (device === "csv") return t("Device CSV", "CSV de l’appareil");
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

  function checkDates(rows, paired) {
    if (!second.best[1]) {
      if (metric.value !== "sleep")
        return t("No date has this stage from both devices.", "Aucune date avec cette phase sur les deux appareils.");
      const span = (dates) => fmt.span(dates[0], dates.at(-1), true);
      const a = span([...current.days.keys()].sort());
      const b = span(second.nights.map((n) => n.day).sort());
      return (
        t(
          "No shared dates in these files. Check the wake dates for both devices.",
          "Aucune date commune dans ces fichiers. Vérifiez les dates de réveil des deux appareils.",
        ) +
        " A · " +
        a +
        " / B · " +
        b
      );
    }
    if (second.device === "csv" && paired >= 5 && rows.every((r) => r.diff == null || r.diff === 0))
      return t(
        "Every shared date here has an identical duration. Check that the CSV comes from a different device.",
        "Toutes les durées communes sont identiques ici. Vérifiez que le CSV vient d’un autre appareil.",
      );
    return "";
  }

  function otherYears() {
    const others = second.nights.filter((n) => !n.day.startsWith(year + "-"));
    const dates = others.map((n) => n.day).sort();
    if (!dates.length) return;
    const n = fmt.nights(dates.length);
    outside.textContent =
      "B · " + n + t(" outside ", " hors de ") + year + " (" + fmt.span(dates[0], dates.at(-1), true) + ")";
    if (metric.value !== "sleep") {
      const readings = others.filter((n) => n[metric.value] != null).length;
      outside.textContent += " · " + label(metric.value) + " " + readings + "/" + dates.length;
    }
    outside.hidden = false;
    const count = second.shared;
    together.textContent = t(
      "Compare all years · " + count + (count === 1 ? " shared date" : " shared dates"),
      "Comparer toutes les années · " + count + (count < 2 ? " date commune" : " dates communes"),
    );
    together.hidden = false;
  }

  function showBalance(points) {
    if (!points.length) return;
    const moreA = points.filter((point) => point.diff < 0).length;
    const moreB = points.filter((point) => point.diff > 0).length;
    const counts = [
      [t("More on A", "Plus sur A"), moreA],
      [t("Equal", "Égalité"), points.length - moreA - moreB],
      [t("More on B", "Plus sur B"), moreB],
    ];
    const balance = el("source-balance");
    const bar = node("div", "");
    const labels = node("div", "");
    bar.setAttribute("aria-hidden", "true");
    for (const [name, count] of counts) {
      const part = node("span", "");
      part.style.flexGrow = String(count);
      bar.append(part);
      const entry = node("span", name + " · ");
      entry.append(node("b", String(count)));
      labels.append(entry);
    }
    balance.append(bar, labels);
    balance.hidden = false;
  }

  function paint() {
    const list = el("source-rows");
    list.replaceChildren();
    el("source-stats").replaceChildren();
    el("source-balance").replaceChildren();
    el("source-balance").hidden = true;
    put("source-counts", "");
    put("source-subtitle", "");
    put("source-quality", "");
    put("source-check", "");
    el("source-check").hidden = el("source-stage").hidden = true;
    outside.textContent = together.textContent = "";
    outside.hidden = together.hidden = el("source-pages").hidden = true;
    put("source-range", "");
    previous.onclick = next.onclick = null;
    previous.disabled = next.disabled = false;
    available.hidden = true;
    available.textContent = "";
    available.onclick = null;
    el("source-same-ring").hidden = true;
    plot(null);
    result = null;
    if (!second || !panel.open) return;

    const all = period.value === "all";
    const first = all ? [...current.days.values()] : current.byYear.get(year);
    const key = metric.value;
    result = SourceDifferences.compare(first, second.nights, all ? "all" : year, all ? -1 : Number(period.value), key);
    el("source-stage").hidden = key === "sleep";
    const notes = [current.apple, second].map((meta, i) => {
      if (!meta || meta.device === "csv") return "";
      const note = healthQuality(meta, t);
      return note ? (i ? "B · " : "A · ") + note : "";
    });
    if (metric.hidden && second.device !== "csv" && !current.manual) {
      const hasStages = (n) => ["deep", "rem", "core", "light"].some((field) => n[field] != null);
      for (const [name, rows] of [["A", [...current.days.values()]], ["B", second.nights]]) {
        if (!rows.some(hasStages)) notes.push(name + t(
          " has no sleep stages to compare.", " ne fournit aucune phase de sommeil à comparer.",
        ));
      }
    }
    put("source-quality", notes.filter(Boolean).join(" "));
    const { rows, paired, onlyA, onlyB, median, absolute } = result;
    const notesB = [checkDates(rows, paired)];
    if (second.device === "csv" && second.nights.some((n) => n.sleep <= 24 * 60))
      notesB.push(
        t(
          "B includes a night of 24 min or less. Check the units. For 7 h 30, enter 450 minutes.",
          "B contient une nuit de 24 min ou moins. Vérifiez les unités. Pour 7 h 30, indiquez 450 minutes.",
        ),
      );
    const check = notesB.filter(Boolean).join(" ");
    put("source-check", check);
    el("source-check").hidden = !check;
    const precise = rows.some(({ a, b }) => a % 60 || b % 60);
    put(
      "source-subtitle",
      label(key) + " · " +
        (period.value === "-1" ? year : period.selectedOptions[0].textContent) + (precise ? " · h:mm:ss" : ""),
    );
    const duration = (n) => {
      if (!precise || n == null) return fmt.value("sleep", n);
      const two = (v) => String(v).padStart(2, "0");
      return Math.floor(n / 3600) + ":" + two(Math.floor(n / 60) % 60) + ":" + two(n % 60);
    };
    el("source-caveat").hidden = !(current.apple || second.device !== "csv");
    el("device-caveat").hidden = !el("source-caveat").hidden;
    const labelA = current.manual
      ? t("Your entries", "Votre saisie")
      : current.apple
        ? origin(current.device)
        : t("Oura file", "Fichier Oura");
    put("source-labels", "A · " + labelA + "    /    B · " + origin(second.device));
    el("source-same-ring").hidden = current.manual || second.device !== "ring" || (current.apple && current.device !== "ring");
    const unit = (n, signed) => {
      if (n == null) return "–";
      const minutes = Math.floor(Math.abs(n) / 60);
      const seconds = Math.abs(n) % 60;
      const sign = signed && n !== 0 ? (n < 0 ? "−" : "+") : "";
      if (!seconds) return sign + minutes + " min";
      const rest = String(seconds).replace(".", t(".", ",")) + " s";
      return sign + (minutes ? minutes + " min " : "") + rest;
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
    if (result.neither) counts.push(t("Neither", "Aucun des deux") + " · " + result.neither);
    put(
      "source-counts",
      counts.join("   /   ") +
        (median == null ? t(". Medians need five shared dates.", ". Les médianes nécessitent cinq dates communes.") : ".") +
        (!paired ? "" : key === "sleep"
          ? t(" Positive means B recorded more sleep.", " Un écart positif indique plus de sommeil selon B.")
          : t(" Positive means B recorded more time in this stage.", " Un écart positif indique plus de temps dans cette phase selon B.")),
    );
    if (!all) {
      otherYears();
      suggestYear(paired);
    }
    const points = rows.filter((r) => r.diff != null).map((r) => ({ ...r, x: Date.parse(r.day), y: r.diff }));
    showBalance(points);
    plot({
      points,
      difference: true,
      selectedDay: second.selectedDay,
      onSelect: ({ day }) => { second.selectedDay = day; },
      // Place the tick and its label on the same whole UTC day.
      snapX: (stamp) => Math.round(stamp / 86400000) * 86400000,
      labelX: (day) => all ? new Date(day).toISOString().slice(0, 10) : fmt.date(day),
      labelY: (n) => unit(n, true),
      describe: (r) =>
        [fmt.date(r.day, all), "A " + duration(r.a), "B " + duration(r.b), unit(r.y, true)].join(" · "),
    });
    const flagsA = healthFlags(current.apple, t);
    const flagsB = healthFlags(second, t);
    const cell = (day, value, flags) => {
      const item = node("td", duration(value));
      if (flags.has(day)) item.append(node("small", flags.get(day)));
      return item;
    };
    // Only the table is paged. The counts, chart and download use every date.
    const size = 366;
    const wrap = list.closest(".table-wrap");
    wrap.hidden = el("source-download").hidden = !rows.length;
    function page(start) {
      const end = Math.min(start + size, rows.length);
      const fragment = document.createDocumentFragment();
      for (const { day, a, b, diff } of rows.slice(start, end)) {
        const tr = node("tr", "");
        const date = node("th", fmt.date(day, all));
        date.scope = "row";
        const delta = node("td", unit(diff, true));
        if (diff) delta.className = diff > 0 ? "more-sleep" : "less-sleep";
        tr.append(date, cell(day, a, flagsA), cell(day, b, flagsB), delta);
        fragment.append(tr);
      }
      list.replaceChildren(fragment);
      wrap.scrollTop = 0;
      if (rows.length <= size) return;
      el("source-pages").hidden = false;
      put("source-range", (start + 1) + "–" + end + t(" of ", " sur ") + rows.length);
      const moving = previous === document.activeElement || next === document.activeElement;
      previous.disabled = start === 0;
      next.disabled = end === rows.length;
      previous.onclick = () => page(start - size);
      next.onclick = () => page(end);
      if (moving && (previous.disabled || next.disabled)) (next.disabled ? previous : next).focus();
    }
    page(0);
  }

  function update(primary, selected, format) {
    const selection = year === selected ? period.value : "-1";
    const chosen = metric.value;
    current = primary;
    year = selected;
    fmt = format;
    panel.hidden = !primary || primary.demo;
    el("source-jump").hidden = el("source-result").hidden = el("save-primary").hidden = !second;
    el("source-intro").hidden = !!second;
    put(
      "source-title",
      second
        ? t("Compare sleep by source", "Comparer le sommeil par source")
        : t("Compare with another device", "Comparer avec un autre appareil"),
    );
    describeProblem();
    period.replaceChildren();
    metric.hidden = true;
    metric.replaceChildren();
    if (second) {
      const first = [...primary.days.values()];
      for (const key of SourceDifferences.measures) {
        if (first.some((n) => n[key] != null) && second.nights.some((n) => n[key] != null))
          metric.add(new Option(label(key), key, false, key === chosen));
      }
      metric.hidden = metric.options.length < 2;
      Object.assign(second, sharedDates(primary, second.nights));
      period.replaceChildren(
        new Option(t("All of ", "Année ") + year, "-1"),
        ...fmt.months.map((name, i) => new Option(name + " " + year, String(i))),
      );
      if (current.years.length > 1 || second.nights.some((n) => !n.day.startsWith(year + "-")))
        period.add(new Option(t("All years", "Toutes les années"), "all"));
      period.value = selection || "-1";
      if (!period.value) period.value = "-1";
    } else put("source-labels", "");
    paint();
  }

  function sharedDates(primary, nights) {
    const counts = new Map(primary.years.map((y) => [y, 0]));
    for (const night of nights) {
      const day = night.day;
      if (night[metric.value] == null || primary.days.get(day)?.[metric.value] == null) continue;
      const y = Number(day.slice(0, 4));
      counts.set(y, counts.get(y) + 1);
    }
    const best = [...counts].sort((a, b) => b[1] - a[1])[0];
    const shared = [...counts.values()].reduce((total, value) => total + value, 0);
    return { best, shared };
  }

  function add(report) {
    if (!current || current.demo) return;
    resetInput();
    const { zoned, revisions, overlaps, overlong, overlapDays, revisedDays, uncertainDays, extraDays, device } = report;
    const nights = report.nights.map(({ day, sleep, deep, core, rem }) => ({ day, sleep, deep, core, rem }));
    second = {
      zoned, revisions, overlaps, overlong, overlapDays, revisedDays, uncertainDays, extraDays, device, nights,
    };
    update(current, year, fmt);
    show();
    paint();
  }
  function clear() {
    resetInput();
    second = null;
    panel.open = false;
    update(null, null, null);
  }
  function resetInput() {
    reading = problem = null;
    input.value = "";
    pick.disabled = el("source-add").disabled = false;
    describeProblem();
  }

  function describeProblem() {
    error.hidden = !problem;
    error.textContent = problem ? deviceMessage(problem, t) : "";
  }

  el("device-template").onclick = () => {
    if (!current || current.demo || second) return;
    const csv = OuraRecords.deviceTemplate(current, year);
    download(new Blob([csv], { type: "text/csv;charset=utf-8" }), "sleep-comparison-template.csv");
  };
  pick.onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files[0];
    input.value = "";
    if (!file || reading || !current || current.demo || second) return;
    problem = null;
    describeProblem();
    pick.disabled = el("source-add").disabled = true;
    // A read can finish after Clear or after a different person opens a file.
    const pending = (reading = OuraRecords.device(file));
    try {
      const nights = await pending;
      if (reading === pending) add({ device: "csv", nights });
    } catch (e) {
      if (reading !== pending) return;
      resetInput();
      problem = { code: e.code, line: e.line };
      describeProblem();
      pick.focus({ preventScroll: true });
      error.scrollIntoView({ block: "nearest" });
    }
  };
  panel.ontoggle = paint;
  period.onchange = paint;
  metric.onchange = () => {
    if (!second) return;
    Object.assign(second, sharedDates(current, second.nights));
    paint();
  };
  together.onclick = () => {
    period.value = "all";
    paint();
    period.focus();
  };
  el("source-add").onclick = () => {
    resetInput();
    choose();
  };
  el("source-jump").onclick = show;
  el("source-download").onclick = () => {
    if (!result?.rows.length) return;
    const file = new Blob([SourceDifferences.csv(result)], { type: "text/csv;charset=utf-8" });
    const month = Number(period.value);
    const suffix = month >= 0 ? "-" + String(month + 1).padStart(2, "0") : "";
    const scope = period.value === "all" ? "all" : year + suffix;
    download(file, "oura-" + result.measure + "-differences-" + scope + ".csv");
  };
  el("source-remove").onclick = () => {
    const retry = second?.device === "csv" ? "device-open" : "source-add";
    second = null;
    update(current, year, fmt);
    if (panel.hidden) panel.open = false;
    el(panel.hidden ? "clear" : retry).focus();
  };
  return { add, update, clear };
};
