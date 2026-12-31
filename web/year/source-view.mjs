// Source B exists only for this comparison. The year poster and saved HTML use A.
export const SourceView = ({ el, put, node, t, download, choose, requested, enter, discard, guardChanges, showCard }) => {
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

  const entered = () => second?.device === "manual";

  function origin(device) {
    if (device === "manual") return t("Watch entered by hand", "Montre saisie à la main");
    if (device === "garmin") return "Garmin Connect";
    if (device === "csv") return t("Device CSV", "CSV de l’appareil");
    if (device === "ring") return t("Oura in Apple Health", "Oura dans Apple Santé");
    if (device === "watch") return t("Apple Watch in Apple Health", "Apple Watch dans Apple Santé");
    return t("Selected Apple Health source", "Source sélectionnée dans Apple Santé");
  }

  function pairs(count) {
    const one = count === 1;
    if (second.apart) return count + t(one ? " compared date" : " compared dates", count < 2 ? " date comparée" : " dates comparées");
    return count + t(one ? " shared date" : " shared dates", count < 2 ? " date commune" : " dates communes");
  }

  function suggestYear(paired) {
    if (paired >= 5) return;
    const [other, count] = second.best;
    if (!other || count <= paired) return;
    available.textContent = t("View ", "Voir ") + other + " · " + pairs(count);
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
    if (!second.best[1] && !second.apart) {
      if (metric.value !== "sleep")
        return t("No date has this stage from both devices.", "Aucune date avec cette phase sur les deux appareils.");
      const span = (dates) => fmt.span(dates[0], dates.at(-1), true);
      const a = span([...current.days.keys()].sort());
      const b = span(second.nights.map((n) => n.day).sort());
      return (
        t(
          "No shared dates. Check the wake dates for both devices.",
          "Aucune date commune. Vérifiez les dates de réveil des deux appareils.",
        ) +
        " A · " +
        a +
        " / B · " +
        b
      );
    }
    if ((entered() || second.device === "csv") && paired >= 5 && rows.every((r) => r.diff == null || r.diff === 0))
      return t(
        "Every shared date here has an identical duration. Check that B comes from a different device.",
        "Toutes les durées communes sont identiques ici. Vérifiez que B vient d’un autre appareil.",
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
    together.textContent = t("Compare all years · ", "Comparer toutes les années · ") + pairs(second.shared);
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
    el("source-gaps").hidden = true;
    el("source-card").onclick = null;
    put("source-within", "");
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
    result = null;
    if (!second || !panel.open) return plot(null);

    const range = period.value === "entered";
    const all = range || period.value === "all";
    let first = all ? [...current.days.values()] : current.byYear.get(year);
    // Manual entries are in date order. Include holes and let a week cross New Year.
    if (range) first = first.filter(n => n.day >= second.nights[0].day && n.day <= second.nights.at(-1).day);
    const key = metric.value;
    result = SourceDifferences.compare(first, second.nights, all ? "all" : year,
      all ? -1 : Number(period.value), key, current.windows, second.windows);
    el("source-stage").hidden = key === "sleep";
    const healthB = !entered() && second.device !== "csv" && second.device !== "garmin";
    const notes = [current.apple, healthB ? second : null].map((meta, i) => {
      if (!meta) return "";
      const note = [healthSkipped(i ? second.skipped : current.skipped, t), healthQuality(meta, t)]
        .filter(Boolean).join(". ");
      return note ? (i ? "B · " : "A · ") + note : "";
    });
    // Only checks on the readings belong beside the card. A source without
    // stage data can still be used for a comparison of total sleep.
    const quality = notes.filter(Boolean).join(" ");
    if (metric.hidden && healthB && !current.manual) {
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
    const apart = rows.filter(r => r.apart).length;
    if (apart) notesB.push(t("No overlap", "Sans chevauchement") + " · " + apart + t(
      ". A nap and a night can share a date. Both durations stay in the table and CSV, with no difference calculated. Check the times in UTC.",
      ". Une sieste et une nuit peuvent porter la même date. Le tableau et le CSV gardent les deux durées sans calculer d’écart. Vérifiez les heures UTC.",
    ));
    if (healthB) {
      const byDate = rows.filter(r => r.diff != null && SourceDifferences.overlap(r.day, current.windows, second.windows) == null).length;
      if (byDate) notesB.push(t("Date only, times unavailable", "Date seule, horaires non vérifiables") + " · " + byDate + ".");
    }
    if (rows.some(({ day }) => current.otherEndDates?.has(day)))
      notesB.push(t(
        "Some nights ended on a different date. Check the end dates in column A. Pairs and the CSV use the Oura date.",
        "Certaines nuits se terminent à une autre date. Vérifiez les dates de fin en colonne A. Les paires et le CSV utilisent la date Oura.",
      ));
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
        (range ? fmt.span(second.nights[0].day, second.nights.at(-1).day, true)
          : period.value === "-1" ? year : period.selectedOptions[0].textContent) + (precise ? " · h:mm:ss" : ""),
    );
    const duration = (n) => {
      if (!precise || n == null) return fmt.value("sleep", n);
      const two = (v) => String(v).padStart(2, "0");
      return Math.floor(n / 3600) + ":" + two(Math.floor(n / 60) % 60) + ":" + two(n % 60);
    };
    el("source-caveat").hidden = !(current.apple || healthB);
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
    if (median == null) {
      // A short comparison has exact differences before it has a median.
      for (const { day, diff } of rows) {
        if (diff != null) stat(fmt.date(day, true) + " · B − A", unit(diff, true));
      }
    } else {
      stat(t("Median of B − A", "Médiane de B − A"), unit(median, true));
      stat(t("Median absolute difference", "Écart absolu médian"), unit(absolute, false));
    }
    const counts = [
      (apart ? t("Compared dates", "Dates comparées") : t("Shared dates", "Dates communes")) + " · " + paired,
      t("A only", "A seulement") + " · " + onlyA,
      t("B only", "B seulement") + " · " + onlyB,
    ];
    if (result.neither) counts.push(t("Neither", "Aucun des deux") + " · " + result.neither);
    put(
      "source-counts",
      counts.join("   /   ") +
        (median != null ? "." : apart
          ? t(". Medians need five comparable dates.", ". Les médianes nécessitent cinq dates comparables.")
          : t(". Medians need five shared dates.", ". Les médianes nécessitent cinq dates communes.")) +
        (!paired ? "" : key === "sleep"
          ? t(" Positive means B recorded more sleep.", " Un écart positif indique plus de sommeil selon B.")
          : t(" Positive means B recorded more time in this stage.", " Un écart positif indique plus de temps dans cette phase selon B.")),
    );
    if (!all) {
      otherYears();
      suggestYear(paired);
    }
    if (absolute != null) {
      const bands = SourceDifferences.withinMinutes(result).map(({ minutes, count }) => ({
        name: minutes + t(" min or less", " min ou moins"), count,
      }));
      const nights = pairs(paired);
      put("source-within", t("Within 15 min on ", "Écart de 15 min ou moins sur ") +
        bands[1].count + t(" of ", " des ") + nights + ".");
      el("source-gaps").hidden = false;
      const ring = el("source-same-ring");
      const caution = [ring.hidden ? "" : ring.textContent, check, quality].filter(Boolean).join(" ");
      el("source-card").onclick = () => showCard({
        caution,
        heading: t("TWO SOURCES", "DEUX SOURCES"),
        measure: label(key), nights, total: paired, bands,
        value: unit(absolute, false),
        label: t("Median absolute difference", "Écart absolu médian"),
        footer: [t("A gap cannot tell us", "L’écart ne dit pas"),
          t("which source is more accurate.", "quelle source est la plus précise.")],
      });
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
    for (const [day, end] of current.otherEndDates ?? [])
      flagsA.set(day, fmt.endDate(end));
    for (const day of current.mainSleeps?.keys() ?? []) {
      const label = t("Longest main sleep", "Sommeil principal le plus long");
      flagsA.set(day, [label, flagsA.get(day)].filter(Boolean).join(" · "));
    }
    const flagsB = healthFlags(second, t);
    const cell = (day, value, flags, bounds) => {
      const item = node("td", duration(value));
      if (flags.has(day)) item.append(node("small", flags.get(day)));
      if (bounds) {
        const utc = at => {
          const [date, time] = new Date(at * 1000).toISOString().split("T");
          const prefix = date === day ? "" : fmt.date(date, date.slice(0, 4) !== day.slice(0, 4)) + " ";
          return prefix + time.replace(/(?:\.000)?Z$/, "");
        };
        item.append(node("small", bounds.map(utc).join(" – ") + " UTC"));
      }
      return item;
    };
    // Only the table is paged. The counts, chart and download use every date.
    const size = 366;
    const wrap = list.closest(".table-wrap");
    wrap.hidden = el("source-download").hidden = !rows.length;
    function page(start) {
      const end = Math.min(start + size, rows.length);
      const fragment = document.createDocumentFragment();
      for (const { day, a, b, diff, apart } of rows.slice(start, end)) {
        const tr = node("tr", "");
        const date = node("th", fmt.date(day, all));
        date.scope = "row";
        const delta = node("td", apart ? "" : unit(diff, true));
        if (apart) delta.append(node("small", t("No overlap", "Sans chevauchement")));
        if (diff) delta.className = diff > 0 ? "more-sleep" : "less-sleep";
        tr.append(date, cell(day, a, flagsA, apart && current.windows.get(day)),
          cell(day, b, flagsB, apart && second.windows.get(day)), delta);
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
    // A correction can move the report to another year without a change to the comparison.
    const editing = primary?.manual && current?.manual && primary !== current;
    const acrossYears = period.value === "entered" || period.value === "all";
    const selection = year === selected || (editing && acrossYears) ? period.value : "-1";
    const chosen = metric.value;
    current = primary;
    year = selected;
    fmt = format;
    panel.hidden = !primary || primary.demo;
    el("source-result").hidden = el("save-primary").hidden = !second;
    el("source-jump").hidden = panel.hidden || (!second && !requested() && !primary.manual);
    put("source-jump-label", second
      ? t("See differences between both sources", "Voir les écarts entre les deux sources")
      : primary?.manual ? t("Compare with my watch", "Comparer avec ma montre")
      : t("Add another device", "Ajouter un autre appareil"));
    el("source-intro").hidden = !!second;
    el("source-transient").hidden = el("save-watch").hidden = !entered();
    el("source-units").hidden = !entered() || second.nights.some(n => n.sleep > 24 * 60);
    put(
      "source-title",
      second
        ? t("Compare sleep by source", "Comparer le sommeil par source")
        : t("Compare with another device", "Comparer avec un autre appareil"),
    );
    describeProblem();
    garminReport();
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
        ...(entered() ? [new Option(t("Full entry period", "Toute la période saisie"), "entered")] : []),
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
    let apart = 0;
    for (const night of nights) {
      const day = night.day;
      if (night[metric.value] == null || primary.days.get(day)?.[metric.value] == null) continue;
      if (SourceDifferences.overlap(day, primary.windows, second.windows) === false) {
        apart++;
        continue;
      }
      const y = Number(day.slice(0, 4));
      counts.set(y, counts.get(y) + 1);
    }
    const best = [...counts].sort((a, b) => b[1] - a[1])[0];
    const shared = [...counts.values()].reduce((total, value) => total + value, 0);
    return { best, shared, apart };
  }

  function add(report) {
    if (!current || current.demo) return;
    resetInput();
    const { zoned, revisions, overlaps, overlong, overlapDays, revisedDays, uncertainDays, extraDays, device } = report;
    const nights = report.nights.map(({ day, sleep, deep, core, rem }) => ({ day, sleep, deep, core, rem }));
    const { repeated, skipped, excluded } = report;
    second = {
      windows: report.windows,
      garmin: device === "garmin" ? { repeated, skipped, excluded } : null,
      zoned, revisions, overlaps, overlong, overlapDays, revisedDays, uncertainDays, extraDays, device, nights,
      skipped: device === "garmin" ? 0 : skipped,
    };
    update(current, year, fmt);
    if (entered()) period.value = "entered";
    guardChanges();
    show();
    paint();
  }
  function clear() {
    resetInput();
    second = null;
    panel.open = false;
    update(null, null, null);
    guardChanges();
  }
  function garminReason(key) {
    switch (key) {
      case "unconfirmed": return t("Status not supported", "Statut non pris en charge");
      case "window": return t("Same interval on different dates", "Même période sous plusieurs dates");
      case "mismatch": return t("Date too far from wake time", "Date trop éloignée du réveil");
      case "conflict": return t("Conflicting records", "Relevés contradictoires");
      case "date": return t("Rows without a usable date", "Lignes sans date utilisable");
      case "incomplete": return t("Missing or inconsistent readings", "Mesures manquantes ou incohérentes");
    }
  }

  function garminCounts(skipped = {}) {
    return Object.entries(skipped).map(([key, n]) => garminReason(key) + " · " + n).join(". ");
  }

  function garminMessage({ code, skipped, fileIndex }) {
    const where = fileIndex ? t("File ", "Fichier ") + fileIndex + " · " : "";
    switch (code) {
      case "LIMIT": return t(
        "Choose up to 64 Garmin files at once, with at most 64 MiB and 20,000 records in total.",
        "Choisissez jusqu’à 64 fichiers Garmin à la fois, pour un total de 64 Mio et 20 000 relevés au maximum.",
      );
      case "PROFILE": return t(
        "Choose files for one Garmin profile. Keep their original names or try one file at a time.",
        "Choisissez les fichiers d’un seul profil Garmin. Gardez leurs noms d’origine ou essayez un seul fichier.",
      );
      case "NAME": return where + t(
        "Check the filename. Choose the original files ending in _sleepData.json from the extracted Garmin export.",
        "Vérifiez le nom du fichier. Choisissez les originaux qui se terminent par _sleepData.json dans l’export Garmin décompressé.",
      );
      case "NONE": return t(
        "No Garmin nights to compare. You can enter minutes asleep in the CSV template below.",
        "Aucune nuit Garmin à comparer. Vous pouvez saisir les minutes de sommeil dans le modèle CSV ci-dessous.",
      ) + " " + garminCounts(skipped);
      default: return where + t(
        "Could not read the Garmin sleep data. Try one original _sleepData.json file at a time.",
        "Impossible de lire le sommeil Garmin. Essayez un fichier _sleepData.json d’origine à la fois.",
      );
    }
  }

  function garminReport() {
    const meta = second?.garmin;
    el("garmin-report").hidden = !meta;
    el("garmin-skips").hidden = !meta?.excluded.length;
    if (!meta) el("garmin-skips").open = false;
    put("garmin-coverage", meta ? [
      t("Garmin nights across all files", "Nuits Garmin dans tous les fichiers") + " · " + second.nights.length,
      meta.repeated && t("Duplicates counted once", "Doublons comptés une seule fois") + " · " + meta.repeated,
      garminCounts(meta.skipped),
    ].filter(Boolean).join(". ") : "");
    put("garmin-list", meta ? meta.excluded.map(([day, why]) => day + " · " + garminReason(why)).join("\n") : "");
  }

  function setBusy(busy, garmin = false) {
    pick.disabled = el("source-enter").disabled = el("source-add").disabled = el("garmin-open").disabled = busy;
    el("garmin-progress").hidden = !busy || !garmin;
  }

  function resetInput() {
    reading?.abort();
    reading = problem = null;
    input.value = el("garmin-file").value = "";
    setBusy(false);
    describeProblem();
  }

  function describeProblem() {
    error.hidden = !problem || problem.garmin;
    error.textContent = error.hidden ? "" : deviceMessage(problem, t);
    el("garmin-error").hidden = !problem?.garmin;
    put("garmin-error", problem?.garmin ? garminMessage(problem) : "");
  }

  el("device-template").onclick = () => {
    if (!current || current.demo || second) return;
    const csv = OuraRecords.deviceTemplate(current, year);
    download(new Blob([csv], { type: "text/csv;charset=utf-8" }), "sleep-comparison-template.csv");
  };
  pick.onclick = () => input.click();
  el("garmin-open").onclick = () => el("garmin-file").click();
  input.onchange = el("garmin-file").onchange = async ({ target }) => {
    const files = Array.from(target.files);
    target.value = "";
    if (!files.length || reading || !current || current.demo || second) return;
    const garmin = target !== input;
    problem = null;
    describeProblem();
    setBusy(true, garmin);
    // A read can finish after Clear or after a different person opens a file.
    const pending = (reading = new AbortController());
    try {
      const data = garmin
        ? await GarminSleep.read(files, pending.signal)
        : { nights: await OuraRecords.device(files[0]) };
      if (reading === pending) add({ device: garmin ? "garmin" : "csv", ...data });
    } catch (e) {
      if (reading !== pending) return;
      resetInput();
      problem = { garmin, code: e.code, line: e.line, skipped: e.skipped, fileIndex: e.fileIndex };
      describeProblem();
      (garmin ? el("garmin-open") : pick).focus({ preventScroll: true });
      (garmin ? el("garmin-error") : error).scrollIntoView({ block: "nearest" });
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
  el("source-enter").onclick = el("source-revise").onclick = () => {
    if (!current || current.demo || reading || (second && !entered())) return;
    const draft = second && { days: new Map(second.nights.map(n => [n.day, n])) };
    enter(draft, {
      primary: current,
      through: current.byYear.get(year).map(n => n.day).sort().at(-1),
      commit: nights => add({ device: "manual", nights }),
    });
  };
  el("source-jump").onclick = show;
  el("source-keep").onclick = () => {
    if (!entered()) return;
    const lines = second.nights.map(({ day, sleep }) => day + "," + sleep / 60);
    const csv = ["day,sleep_minutes", ...lines, ""].join("\n");
    download(new Blob([csv], { type: "text/csv;charset=utf-8" }), "watch-nights.csv");
  };
  el("source-download").onclick = () => {
    if (!result?.rows.length) return;
    const file = new Blob([SourceDifferences.csv(result)], { type: "text/csv;charset=utf-8" });
    const month = Number(period.value);
    const suffix = month >= 0 ? "-" + String(month + 1).padStart(2, "0") : "";
    const scope = period.value === "entered" ? "entered" : period.value === "all" ? "all" : year + suffix;
    download(file, "oura-" + result.measure + "-differences-" + scope + ".csv");
  };
  function remove() {
    const retry = entered() ? "source-enter" : second?.garmin ? "garmin-open" : second?.device === "csv" ? "device-open" : "source-add";
    second = null;
    update(current, year, fmt);
    if (panel.hidden) panel.open = false;
    guardChanges();
    el(panel.hidden ? "clear" : retry).focus();
  }
  el("source-remove").onclick = () => entered() ? discard(remove) : remove();
  return { add, update, clear, entered };
};
