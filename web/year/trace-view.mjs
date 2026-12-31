const mainSleepChoice = (t) => t(
  "Several main sleeps on this date. The longest wins. Ties use the first session ID in sort order.",
  "Plusieurs sommeils principaux à cette date. Le plus long est retenu. À égalité, le premier identifiant dans l’ordre de tri l’emporte.",
);

const stageTiming = (t) => t(
  "Stage times are estimates. The first stage is placed at bedtime.",
  "Les horaires des phases sont estimés. La première phase est placée au coucher.",
);

const stageColors = { 1: "#b4a6ff", 2: "#86c6fd", 3: "#91f2d8", 4: "#ffb18d" };
const stageLabels = (t) => ({ 1: t("Deep", "Profond"), 2: t("Light", "Léger"), 3: t("REM", "Paradoxal"), 4: t("Awake", "Éveil") });

// The scrubber follows real sample slots, including nulls. The stages view
// steps through continuous runs, so even a short awakening has a stop.
export const NightTraceView = ({ el, node, put, t, downloadTrace, readings, neighbours, dateLabel, browse }) => {
  const dialog = el("trace-dialog");
  const canvas = el("trace-chart");
  const table = el("trace-rows");
  const body = table.querySelector("div");
  const filter = el("trace-stage-filter");
  const duration = (s) => s > 0 && s < 1 ? "< 1 s" : time(Math.round(s));
  const palette = stageColors;
  const movementLabel = code => code + " · " + [null, t("No motion", "Aucun mouvement"),
    t("Restless", "Agitation"), t("Tossing and turning", "Retournements"), t("Active", "Activité")][code];
  const two = (n) => String(n).padStart(2, "0");
  const time = (seconds) => [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, Math.floor(seconds) % 60].map(two).join(":");
  const zone = (n) => "UTC" + (n < 0 ? "−" : "+") + time(Math.abs(n) * 60).slice(0, 5);
  let state = null;

  const range = el("trace-range");
  const from = el("trace-from");
  const to = el("trace-to");
  const save = el("trace-download");
  function resetRange() {
    range.open = false;
    for (const input of [from, to]) {
      input.value = "";
      input.removeAttribute("min");
      input.removeAttribute("max");
    }
    save.disabled = true;
    save.textContent = "";
    put("trace-count", "");
  }
  function updateRange() {
    if (!range.open || !state) return;
    const { key, names } = state;
    const { days, traces } = readings();
    if (!from.min) {
      const dates = [...days.keys()].sort();
      from.min = to.min = dates[0];
      from.max = to.max = dates.at(-1);
      const start = StageMap.shift(state.day, -13);
      from.value = start < from.min ? from.min : start;
      to.value = state.day;
    }
    save.textContent = t("Download", "Télécharger") + " · " + names[key] + " (CSV)";
    save.disabled = true;
    if (!from.validity.valid || !to.validity.valid || from.value > to.value) {
      put("trace-count", t("Check both dates.", "Vérifiez les deux dates."));
      return;
    }
    const rows = [];
    let count = 0, blanks = 0, assumed = 0;
    for (const [day, trace] of traces) {
      const series = trace?.[key];
      if (!series || day < from.value || day > to.value) continue;
      count += (series.codes || series.values).length;
      if (count > 150000) {
        put("trace-count", t("Over 150,000 rows. Shorten the range.", "Plus de 150 000 lignes. Réduisez la période."));
        return;
      }
      if (series.values) for (const n of series.values) if (n == null) blanks++;
      if (key === "phases" || series.assumed) assumed++;
      rows.push({ day, trace, hiddenClocks: !StageMap.local(days.get(day), trace), check: StageMap.checkStages(trace) });
    }
    const dates = (to.valueAsNumber - from.valueAsNumber) / 86400000 + 1;
    const n = (value) => value.toLocaleString(t("en-US", "fr-CA"));
    put("trace-count", count ? n(rows.length) + "/" + n(dates) + (dates === 1 ? " date" : " dates") +
      " · " + n(count) + t(count === 1 ? " row" : " rows", count === 1 ? " ligne" : " lignes") +
      (blanks ? " · " + n(blanks) + t(blanks === 1 ? " blank" : " blanks", blanks === 1 ? " case vide" : " cases vides") : "") +
      (assumed ? " · " + n(assumed) + t(assumed === 1 ? " assumed start" : " assumed starts",
        assumed === 1 ? " départ supposé" : " départs supposés") : "")
      : t("No readings on these dates.", "Aucun relevé à ces dates."));
    save.disabled = !count;
    return count ? rows : null;
  }
  el("trace-all").onclick = () => {
    from.value = from.min;
    to.value = to.max;
    updateRange();
  };
  range.ontoggle = from.oninput = to.oninput = updateRange;
  save.onclick = () => {
    const rows = updateRange();
    if (rows) downloadTrace(rows.sort((a, b) => a.day.localeCompare(b.day)), state.key, true);
  };

  function start(trace, day, date, hiddenClocks, anchor = null, recordedEnd = "", preferred) {
    resetRange();
    const labels = stageLabels(t);
    const names = { pulse: t("Heart rate", "Pouls"), variability: t("HRV", "VFC"),
      phases: t("Stages", "Phases"), movement: t("Movement", "Mouvements") };
    const elapsed = hiddenClocks || trace.startOffset !== trace.endOffset;
    const clock = (at) => {
      const seconds = Math.round(((elapsed ? 0 : trace.start) + at) * 1e6) / 1e6;
      return elapsed ? "+" + time(seconds) : time(seconds % 86400);
    };
    const runs = NightTrace.runs(trace);
    state = { trace, day, labels, names, clock, runs, elapsed, anchor };
    el("trace-awake").hidden = !runs.some(row => row.stage === "4");
    resetTime();
    put("near-label", elapsed ? t("Time since bedtime", "Durée depuis le coucher") : t("Time on the chart", "Heure du graphique"));
    put("near-help", elapsed
      ? t("Enter 0225 or 02:25 for 2 h 25 min after bedtime. Seconds are optional.",
        "Tapez 2 h 25, 0225 ou 02:25 pour chercher 2 h 25 après le coucher. Secondes facultatives.")
      : t("24-hour time, such as 0225 or 02:25. Seconds are optional.",
        "Format 24 h, par exemple 2 h 25, 0225 ou 02:25. Secondes facultatives."));
    put("trace-heading", date);
    // Whole-second labels alone can put the first searchable instant before bedtime.
    const boundary = (at) => NightTrace.timeOfDay(Math.round((trace.start + at) * 1e6) % 86400e6);
    const timing = elapsed
      ? t("Elapsed from bedtime (h:mm:ss)", "Temps depuis le coucher (h:mm:ss)") + " · " +
        (hiddenClocks ? t("Local time unknown", "Heure locale inconnue") : zone(trace.startOffset) + " → " + zone(trace.endOffset))
      : boundary(0) + " – " + boundary(trace.length) + " · " + zone(trace.startOffset);
    put("trace-clock", [timing, recordedEnd].filter(Boolean).join(" · "));
    el("trace-prev").setAttribute("aria-label", t("Previous reading or stage", "Relevé ou phase précédente"));
    el("trace-next").setAttribute("aria-label", t("Next reading or stage", "Relevé ou phase suivante"));
    const choices = el("trace-choices");
    choices.replaceChildren();
    for (const key of Object.keys(names)) {
      if (!trace[key]) continue;
      const button = node("button", names[key]);
      button.dataset.trace = key;
      button.onclick = () => choose(key);
      choices.append(button);
    }
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    choose(preferred ?? (anchor == null ? choices.firstChild.dataset.trace : "phases"));
  }

  const lookup = el("trace-near");
  const whenInput = el("near-time");
  const list = el("near-list");
  function clearTimeResult() {
    whenInput.removeAttribute("aria-invalid");
    put("near-error", "");
    put("near-point", "");
    list.replaceChildren();
  }

  function resetTime() {
    clearTimeResult();
    lookup.open = false;
    whenInput.value = "";
  }
  window.addEventListener("pagehide", (event) => {
    if (event.persisted) resetTime();
  });

  function showTime() {
    if (!dialog.open || !state) return;
    clearTimeResult();
    const { trace, names, labels, elapsed, runs } = state;
    const result = NightTrace.around(trace, whenInput.value, elapsed);
    if (result.error) {
      const invalid = result.error === "format";
      put("near-error", invalid
        ? t("Enter hours and minutes, for example 02:25 or 0225.", "Entrez les heures et les minutes, par exemple 02:25 ou 0225.")
        : elapsed ? t("Enter a duration shorter than the time in bed.", "Entrez une durée inférieure au temps au lit.")
        : t("Choose a time from bedtime up to, but excluding, wake-up.",
          "Choisissez un instant entre le coucher inclus et le lever exclu."));
      whenInput.setAttribute("aria-invalid", "true");
      whenInput.focus();
      return;
    }
    const { at, time, stage, groups } = result;
    const phase = trace.phases ? labels[stage] || t("No stage", "Phase inconnue") : "";
    put("near-point", [time, phase].filter(Boolean).join(" · "));
    const jump = (key, index, anchor) => {
      choose(key);
      pick(index, anchor);
      focusSelection();
    };
    if (stage) {
      el("near-point").append(node("small", stageTiming(t)));
      const index = NightTrace.locate(runs, at);
      const b = node("button", t("Show this stage", "Voir cette phase"));
      b.className = "learn";
      b.onclick = () => jump("phases", index, at);
      list.append(b);
    }
    if (trace.movement) {
      const slot = Math.floor(at / trace.movement.step);
      el("near-point").append(
        node("span", t("Movement code ", "Code de mouvement ") + movementLabel(trace.movement.codes[slot])),
        node("small", t("30 s slot estimated from bedtime.", "Créneau de 30 s estimé à partir du coucher.")),
      );
      const b = node("button", t("Show movement", "Voir le mouvement"));
      b.className = "learn";
      b.onclick = () => jump("movement", slot, at);
      list.append(b);
    }
    for (const { key, slots, assumed } of groups) {
      const group = node("div", "");
      group.className = "near-series";
      const title = names[key] + (assumed ? t(" · Start assumed at bedtime", " · Début supposé au coucher") : "");
      group.append(node("strong", title));
      if (!slots.length) group.append(node("span", t("No slots nearby", "Aucun créneau proche")));
      for (const { index, value, time, exact } of slots) {
        const button = node("button", "");
        const text = value == null ? t("Missing", "Absente") :
          String(value).replace(".", t(".", ",")) + (key === "pulse" ? " bpm" : " ms");
        const name = node("span", names[key] + " ");
        name.className = "sr";
        if (exact) button.className = "near-exact";
        button.append(name, node("span", time), node("b", text));
        button.onclick = () => jump(key, index);
        group.append(button);
      }
      list.append(group);
    }
    if (groups.length) {
      const note = node("p", t("Choose a slot to see it on the chart. Up to one interval either side, at most 15 minutes.",
        "Touchez un créneau pour le situer sur le graphique. Un intervalle de chaque côté au plus, dans la limite de 15 minutes."));
      note.className = "hint";
      list.append(note);
    }
    el("near-result").scrollIntoView({ block: "nearest" });
  }
  whenInput.oninput = clearTimeResult;
  whenInput.onkeydown = (event) => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      if (!event.repeat) showTime();
    }
  };
  el("near-go").onclick = showTime;

  // Only the dialog changes. Keep the annual report, including its selected
  // date and comparison, intact behind it. Never reuse a time across nights.
  function updateDates() {
    const { day, key, names } = state;
    const dates = neighbours(day, key);
    el("trace-browse").hidden = !dates.earlier && !dates.later;
    for (const dir of ["earlier", "later"]) {
      const button = el("trace-" + dir);
      const next = dates[dir];
      const text = dir === "earlier" ? t("Previous night", "Nuit précédente") : t("Next night", "Nuit suivante");
      const label = [text, names[key], next && dateLabel(next)].filter(Boolean).join(" · ");
      button.title = label;
      button.setAttribute("aria-label", label);
      button.disabled = !next;
      button.onclick = !next ? null : () => {
        const skipped = Math.abs(Date.parse(day) - Date.parse(next)) / 86400000 - 1;
        browse(next, key);
        if (skipped) {
          put("trace-skip", names[key] + " · " + (skipped === 1
            ? t("One day in between without a chart", "Un jour sans courbe entre les deux nuits")
            : t(skipped + " days in between without a chart", skipped + " jours sans courbe entre les deux nuits")));
          el("trace-skip").hidden = false;
        }
        if (button.disabled) el("trace-heading").focus({ preventScroll: true });
      };
    }
  }

  function choose(key) {
    if (state.key === key) return;
    const { trace, names, labels, clock } = state;
    // Keep the instant across views. A long stage or a series with different
    // sampling times must not silently move the user's selection on return.
    const old = state.anchor;
    const series = key !== "phases" ? trace[key] : null;
    const rows = NightTrace.readings(trace, key);
    const unit = key === "pulse" ? "bpm" : "ms";
    const motion = key === "movement";
    const measured = series?.values?.filter((n) => n != null);
    const low = motion ? 1 : series && Math.min(...measured);
    const high = motion ? 4 : series && Math.max(...measured);
    const format = (n) => String(n).replace(".", t(".", ","));
    const value = motion ? movementLabel : (n) => n == null ? t("Missing", "Absente") : format(n) + " " + unit;
    Object.assign(state, { key, series, rows, low, high, value });
    updateRange();
    updateDates();
    el("trace-skip").hidden = true;
    put("trace-skip", "");
    const allStages = t("All stages", "Toutes les phases");
    put("trace-csv", (series ? names[key] : allStages) + " · " + t("Download CSV", "Télécharger le CSV"));
    put("trace-table-title", series ? t("Read as a table", "Voir le tableau") :
      t("See times by sleep stage", "Voir les horaires par phase"));
    el("trace-filter").hidden = !!series;
    filter.replaceChildren();
    put("trace-total", "");
    if (!series) {
      filter.add(new Option(allStages, ""));
      const present = new Set(rows.map((row) => row.stage));
      for (const code of ["4", "3", "2", "1"]) {
        if (present.has(code)) filter.add(new Option(labels[code], code));
      }
    }
    for (const b of el("trace-choices").children) b.setAttribute("aria-pressed", b.dataset.trace === key);
    canvas.setAttribute("aria-label", names[key]);
    canvas.setAttribute("aria-valuemax", rows.length);
    const axis = el("trace-labels");
    axis.replaceChildren();
    if (series) {
      const ticks = node("div", "");
      ticks.className = "trace-vertical";
      for (const n of motion ? [4, 3, 2, 1] : new Set([high, low])) ticks.append(node("span", format(n)));
      axis.append(ticks);
    }
    if (trace.phases) {
      const ticks = node("div", "");
      for (const code of [4, 3, 2, 1]) {
        const label = node("span", labels[code]);
        label.style.color = palette[code];
        ticks.append(label);
      }
      axis.append(ticks);
    }
    el("trace-limits").replaceChildren(node("span", clock(0)), node("span", clock(trace.length)));
    const shortcuts = el("trace-extremes");
    shortcuts.replaceChildren();
    const coverage = [];
    const notes = trace.multiple ? [mainSleepChoice(t)] : [];
    let ties = false;
    if (series) {
      const targets = motion ? [4, 3, 2, 1].map(code => ["", code]) :
        [[t("Lowest", "Minimum"), low], [t("Highest", "Maximum"), high]];
      for (const [name, v] of targets) {
        const matches = rows.flatMap((row, i) => row.value === v ? [i] : []);
        const count = matches.length;
        if (!count) continue;
        if (count > 1) ties = true;
        const when = count === 1 ? slotTime(rows[matches[0]].at) :
          count + (motion ? t(" slots", " créneaux") : t(" times", " fois"));
        const button = node("button", (name ? name + " · " : "") + value(v) + " · " + when);
        let last = -1;
        button.onclick = () => {
          last = matches[last] === state.index ? (last + 1) % count : 0;
          pick(matches[last]);
          focusSelection();
        };
        shortcuts.append(button);
      }
      if (ties && motion) notes.push(t("Select a code again to find its next slot.",
        "Touchez de nouveau un code pour trouver le créneau suivant."));
    }
    if (motion) {
      coverage.push(t("One movement code per 30 s. Times marked ≈ assume the series starts at bedtime.",
        "Un code de mouvement par 30 s. Les heures marquées ≈ supposent un début au coucher."));
    } else if (series) {
      const step = series.interval % 60 ? series.interval + " s" : series.interval / 60 + " min";
      const n = measured.length;
      const { total, before, inside, after } = NightTrace.coverage(trace, key);
      coverage.push(t(`${n} of ${total} readings between bedtime and wake-up, ${step} apart.`,
        `${n} ${n > 1 ? "relevés" : "relevé"} sur ${total} entre le coucher et le lever, à ${step} d’intervalle.`));
      if (n < total) {
        const gaps = [];
        if (before) gaps.push(before + t(" at the start", " au début"));
        if (inside) gaps.push(inside + t(" between readings", " entre les relevés"));
        if (after) gaps.push(after + t(" at the end", " à la fin"));
        coverage.push(t("Missing slots · ", "Créneaux manquants · ") + gaps.join(", ") + ".");
        notes.push(t("The lowest and highest readings cover only part of this night.",
          "Le minimum et le maximum ne couvrent qu’une partie de la nuit."));
      }
      if (series.clipped) notes.push(t("Slots outside the sleep window omitted", "Créneaux hors du temps au lit écartés") + " · " + series.clipped + ".");
      if (key === "pulse" ? low < 1 || high > 300 : low < 0.01 || high > 1000)
        notes.push(t("Values outside the range accepted for nightly summaries count here. Check the extremes in your file.",
          "Les valeurs hors des limites du bilan nocturne comptent ici. Vérifiez les extrêmes du fichier."));
      if (ties) notes.push(t("Select a tied value again to visit the next time.",
        "En cas d’égalité, choisissez de nouveau la valeur pour voir l’heure suivante."));
      if (series.assumed)
        notes.push(t("Times marked ≈ are estimates. The series has no start time, so the first slot is placed at bedtime.",
          "Les heures marquées ≈ sont estimées. Faute d’heure de début, le premier créneau est placé au coucher."));
      if (key === "pulse") notes.push(t("The lowest point here can differ from Oura’s nightly minimum.",
        "Le point le plus bas peut différer du minimum nocturne d’Oura."));
    }
    if (trace.phases) {
      const step = trace.phases.step === 30 ? "30 s" : "5 min";
      notes.push(t("Stages recorded every " + step + ".", "Phases enregistrées toutes les " + step + "."));
      notes.push(stageTiming(t));
      if (series) notes.push(t("Stages can change between readings.", "La phase peut changer entre deux relevés."));
      if (trace.phases.trimmed)
        notes.push(t("Stages starting after wake-up were left out.", "Les phases après le lever ont été écartées."));
      if (trace.phases.excess)
        notes.push(t("The recorded sleep stages add up to more than the reported time asleep.",
          "Les durées des phases de sommeil dépassent le temps de sommeil indiqué."));
      if (trace.phases.rank || state.runs.at(-1).end < trace.length)
        notes.push(t("The stage sequence may be incomplete.", "La série de phases semble incomplète."));
    }
    if (trace.movement === false) notes.push(t("Movement unavailable. Check the codes, count or duplicate records.",
      "Mouvements indisponibles. Vérifiez les codes, leur nombre ou les doublons."));
    if (trace.unread.length) notes.push(t("Unavailable in this window", "Indisponible sur cette période") + " · " +
      trace.unread.map((k) => names[k]).join(", ") + ".");
    put("trace-note", notes.join(" "));
    if (coverage.length) el("trace-note").prepend(node("strong", coverage.join(" ") + " "));
    table.open = false;
    body.replaceChildren();
    const found = old == null ? -1 : NightTrace.locate(rows, old);
    pick(found >= 0 ? found : old > rows.at(-1).at ? rows.length - 1 : 0, old);
  }

  // A stage is timed from bedtime. Samples can have a separate timestamp.
  function slotTime(at) {
    return (!state.series || state.series.assumed ? "≈ " : "") + state.clock(at);
  }

  function pick(index, anchor) {
    state.preview = undefined;
    put("trace-hover", "");
    const { rows, series, value, clock, labels, trace } = state;
    state.index = index = Math.max(0, Math.min(index, rows.length - 1));
    const { at, end, value: reading, stage } = rows[index];
    state.anchor = anchor ?? at;
    const shifted = end == null ? Math.abs(state.anchor - at) > .000001 : state.anchor < at || state.anchor >= end;
    let shift = "";
    if (shifted) {
      const from = clock(state.anchor);
      shift = from === clock(at)
        ? t("Nearest reading in the same second.", "Relevé le plus proche dans la même seconde.")
        : t("No slot at " + from + ". Showing the nearest one.",
          "Aucun créneau à " + from + ". Le plus proche est affiché.");
    }
    put("trace-shift", shift);
    const when = slotTime(at) + (end == null ? "" : " – " + clock(end));
    const what = series ? value(reading) : labels[stage];
    const phase = !series ? t("Duration ", "Durée ") + duration(end - at) :
      trace.phases ? labels[stage] || t("No stage", "Phase inconnue") : "";
    put("trace-time", when);
    put("trace-value", what);
    put("trace-phase", phase);
    put("trace-index", index + 1 + " / " + rows.length);
    canvas.setAttribute("aria-valuenow", index + 1);
    const spoken = when.replace(/^≈ /, t("Estimated time ", "Heure estimée "));
    canvas.setAttribute("aria-valuetext", [spoken, what, phase, shift].filter(Boolean).join(" · "));
    const buttons = [el("trace-prev"), el("trace-next")];
    buttons[0].disabled = index === 0;
    buttons[1].disabled = index === rows.length - 1;
    mark();
    draw();
  }

  function focusSelection() {
    canvas.focus({ preventScroll: true });
    const top = el("trace-readout").getBoundingClientRect().top;
    const bottom = el("trace-controls").getBoundingClientRect().bottom;
    const rect = dialog.getBoundingClientRect();
    if (top < rect.top + 3 || bottom > rect.bottom - 3)
      dialog.scrollTop += top - rect.top - Math.max(4, (rect.height - (bottom - top)) / 2);
  }

  function mark() {
    body.querySelector("[aria-current]")?.removeAttribute("aria-current");
    body.querySelector('[data-row="' + state.index + '"]')?.setAttribute("aria-current", "true");
  }

  el("trace-csv").onclick = () => {
    if (!dialog.open || !state) return;
    const { trace, day, elapsed, key } = state;
    downloadTrace([{ trace, day, hiddenClocks: elapsed, check: StageMap.checkStages(trace) }], key);
  };

  table.ontoggle = () => {
    if (table.open && !body.firstChild) drawTable();
  };
  filter.onchange = drawTable;
  el("trace-awake").onclick = () => {
    if (!state || el("trace-awake").hidden) return;
    choose("phases");
    filter.value = "4";
    table.open = true;
    drawTable();
    filter.focus({ preventScroll: true });
    dialog.scrollTop += table.getBoundingClientRect().top - dialog.getBoundingClientRect().top - 16;
  };

  function drawTable() {
    if (!state || !table.open) return;
    const { rows, value, clock, key, labels, names, series } = state;
    const code = !series && filter.value;
    let total = 0;
    const grid = node("table", "");
    const top = grid.createTHead().insertRow();
    const motion = key === "movement";
    const stage = t("Stage", "Phase");
    const headings = [state.elapsed ? t("Elapsed", "Écoulé") : t("Time", "Heure")];
    if (motion) headings.push(names[key] + (state.trace.phases ? " · " + stage : ""));
    else headings.push(series ? names[key] : t("End", "Fin"), code ? t("Duration", "Durée") : stage);
    for (const label of headings) {
      const th = node("th", label);
      th.scope = "col";
      top.append(th);
    }
    const items = grid.createTBody();
    for (const [i, row] of rows.entries()) {
      if (code && row.stage !== code) continue;
      const tr = items.insertRow();
      tr.dataset.row = i;
      const button = node("button", slotTime(row.at));
      button.onclick = () => {
        pick(i);
        focusSelection();
      };
      tr.insertCell().append(button);
      const reading = tr.insertCell();
      reading.textContent = series ? value(row.value) : slotTime(row.end);
      const phase = labels[row.stage] ?? t("Unknown", "Inconnue");
      if (motion) {
        if (state.trace.phases) reading.append(" · " + phase);
      } else if (code) {
        total += row.end - row.at;
        tr.insertCell().textContent = duration(row.end - row.at);
      } else tr.insertCell().textContent = phase;
    }
    const n = items.rows.length;
    const count = t(n === 1 ? "1 stretch" : n + " stretches", n === 1 ? "1 plage" : n + " plages");
    put("trace-total", code ? labels[code] + " · " + count + " · " + duration(total) : "");
    if (code) grid.setAttribute("aria-labelledby", "trace-total");
    body.replaceChildren(grid);
    body.scrollTop = 0;
    mark();
  }

  function timeTicks(width, x) {
    const { trace, clock, elapsed } = state;
    const limits = el("trace-limits");
    const size = limits.firstChild.getBoundingClientRect().width;
    if (state.axis?.width === width && state.axis.size === size) return state.axis.ticks;
    const ticks = [];
    const base = elapsed ? 0 : trace.start;
    const gap = Math.max(size * 1.2, 62);
    const minutes = [5, 10, 15, 30, 60, 120, 180, 240, 360, 720].find((m) => x(60 * m) - x(0) >= gap);
    const axis = el("trace-ticks");
    axis.replaceChildren();
    if (minutes && width > gap * 2) {
      const step = minutes * 60;
      for (let at = step - base % step; at < trace.length; at += step) {
        const position = x(at);
        if (Math.min(position, width - position) < size * 1.5 + 6) continue;
        const tick = node("span", clock(at).slice(0, -3));
        tick.style.left = position + "px";
        ticks.push(position);
        axis.append(tick);
      }
    }
    state.axis = { width, size, ticks };
    return ticks;
  }

  function draw() {
    if (!state || !dialog.open) return;
    const { rows, trace, low, high, index, series, runs } = state;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const pane = el("trace-labels").firstChild.getBoundingClientRect().height;
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const g = canvas.getContext("2d");
    g.scale(ratio, ratio);
    const x = (at) => 5 + (width - 10) * at / trace.length;
    const y = (n) => low === high ? pane / 2 : 10 + (pane - 20) * (high - n) / (high - low);
    const line = (x1, y1, x2, y2, color) => {
      g.beginPath();
      g.moveTo(x1, y1);
      g.lineTo(x2, y2);
      g.strokeStyle = color;
      g.stroke();
    };
    const dot = (a, b, size, color) => {
      g.beginPath();
      g.arc(a, b, size, 0, 2 * Math.PI);
      g.fillStyle = color;
      g.fill();
    };
    g.fillStyle = "#0a161f";
    g.fillRect(0, 0, width, height);
    for (const at of timeTicks(width, x)) line(at, 0, at, height, "#213642");
    if (state.key === "movement") {
      // Keep the scale fixed. Each code covers an interval. There is no
      // interpolation between the four classes or across neighbouring slots.
      for (const n of [1, 2, 3, 4]) line(0, y(n), width, y(n), "#314550");
      for (const row of rows) {
        const top = y(row.value);
        g.fillStyle = row.value === 1 ? "#607c8c" : "#91f2d8";
        g.fillRect(x(row.at), top, Math.max(1 / ratio, x(row.end) - x(row.at)), pane - top);
      }
    } else if (series) {
      for (const n of new Set([high, low])) line(0, y(n), width, y(n), "#314550");
      let prev;
      for (const row of rows) {
        if (row.value != null) {
          const a = x(row.at), b = y(row.value);
          if (prev?.value != null) line(x(prev.at), y(prev.value), a, b, "#80cfbf");
          dot(a, b, 2, "#91f2d8");
        }
        prev = row;
      }
    }
    if (trace.phases) {
      const center = (code) => height - (Number(code) - .5) * pane / 4;
      for (const code of [4, 3, 2, 1]) line(0, center(code), width, center(code), "#283b47");
      let prev;
      for (const { at, end, stage } of runs) {
        const a = x(at);
        if (prev) line(a, center(prev), a, center(stage), "#889ea7");
        g.fillStyle = palette[stage];
        g.fillRect(a, center(stage) - pane / 14, Math.max(1, x(end) - a), pane / 7);
        prev = stage;
      }
    }
    const preview = state.preview;
    if (preview) {
      if (preview.end != null && preview.value == null) {
        g.fillStyle = "#ffffff30";
        g.fillRect(x(preview.at), height - pane, Math.max(1, x(preview.end) - x(preview.at)), pane);
      } else line(x(preview.at), 0, x(preview.at), pane, "#91f2d8");
    }
    const current = rows[index];
    const bar = x(current.end == null || state.anchor >= current.end ? current.at : state.anchor);
    if (!series) {
      g.fillStyle = "#ffffff20";
      g.fillRect(x(current.at), 0, x(current.end) - x(current.at), height);
    }
    line(bar, 0, bar, height, "#fff");
    if (series && current.value != null) {
      dot(bar, y(current.value), 5, "#fff");
      dot(bar, y(current.value), 2.5, "#063a2e");
    }
  }

  function move(delta) {
    // At a boundary, keep the time selected in the other series.
    if (delta < 0 ? state.index === 0 : state.index === state.rows.length - 1) return;
    const button = document.activeElement;
    pick(state.index + delta);
    if (button.disabled || button === canvas) focusSelection();
  }
  el("trace-prev").onclick = () => move(-1);
  el("trace-next").onclick = () => move(1);
  canvas.onkeydown = (event) => {
    const jumps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: 1, ArrowDown: -1, Home: -Infinity, End: Infinity };
    if (!Object.hasOwn(jumps, event.key)) return;
    event.preventDefault();
    move(jumps[event.key]);
  };
  function chartTime(event, rect) {
    const { trace } = state;
    const x = event.clientX - rect.left - 5;
    const scale = trace.length / (rect.width - 10);
    return { at: Math.max(0, Math.min(trace.length - .000001, x * scale)), scale };
  }
  // A preview belongs to the pane under the pointer. A phase can change
  // between pulse samples. Keep the selected reading and keyboard focus.
  function preview(event) {
    if (!state) return;
    const rect = canvas.getBoundingClientRect();
    const { at } = chartTime(event, rect);
    const { clock, runs, rows, series, labels, value } = state;
    const stages = !series || (runs.length && event.clientY >= el("trace-labels").lastChild.getBoundingClientRect().top);
    const data = stages ? runs : rows;
    const row = data[NightTrace.locate(data, at)] ?? null;
    if (row === state.preview) return;
    state.preview = row;
    const text = !row ? t("No data here", "Aucun relevé ici")
      : stages ? "≈ " + clock(row.at) + " – " + clock(row.end) + " · " + labels[row.stage]
      : slotTime(row.at) + " · " + value(row.value);
    put("trace-hover", t("Preview · ", "Survol · ") + text);
    draw();
  }
  function clearPreview() {
    if (!state || state.preview === undefined) return;
    state.preview = undefined;
    put("trace-hover", "");
    draw();
  }
  function hit(event) {
    if (!state) return;
    const { rows, series } = state;
    const { at, scale } = chartTime(event, canvas.getBoundingClientRect());
    const index = NightTrace.locate(rows, at);
    if (index >= 0) return pick(index, rows[index].end == null ? undefined : at);
    // Keep the requested time when a series starts late or ends early.
    // Never snap silently across a whole missing slot, even on a small screen.
    const edge = at < rows[0].at ? 0 : rows.length - 1;
    const onDot = series && Math.abs(at - rows[edge].at) <= Math.min(scale * 5, series.interval / 2);
    pick(edge, onDot ? undefined : at);
  }
  // Wait for horizontal movement before scrubbing. A tap still selects on
  // release, and the browser keeps vertical scrolling and pinch zoom.
  canvas.onclick = hit;
  canvas.onpointerleave = clearPreview;
  window.addEventListener("blur", clearPreview);
  canvas.onpointerdown = (event) => {
    if (!state || event.pointerType === "mouse") return;
    state.drag = event.isPrimary ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
  };
  canvas.onpointermove = (event) => {
    if (event.pointerType === "mouse") {
      if (event.buttons === 1) hit(event);
      else if (!event.buttons) preview(event);
      return;
    }
    const drag = state?.drag;
    if (!drag || drag.id !== event.pointerId) return;
    if (!drag.horizontal) {
      const dx = Math.abs(event.clientX - drag.x);
      const dy = Math.abs(event.clientY - drag.y);
      if (Math.max(dx, dy) < 8) return;
      if (dx <= dy) {
        state.drag = null;
        return;
      }
      drag.horizontal = true;
    }
    hit(event);
  };
  canvas.onpointerup = (event) => {
    const drag = state?.drag;
    if (!drag || drag.id !== event.pointerId) return;
    state.drag = null;
    // Touch events can be coalesced. The finger may have moved since the last frame.
    if (drag.horizontal) hit(event);
  };
  canvas.onpointercancel = () => {
    clearPreview();
    if (state) state.drag = null;
  };
  new ResizeObserver(draw).observe(canvas);

  function clear() {
    resetRange();
    resetTime();
    state = null;
    el("trace-awake").hidden = true;
    put("trace-hover", "");
    table.open = false;
    filter.replaceChildren();
    el("trace-filter").hidden = true;
    put("trace-total", "");
    put("trace-table-title", "");
    canvas.width = 0;
    for (const attr of ["aria-valuenow", "aria-valuemax", "aria-valuetext"]) canvas.removeAttribute(attr);
    el("trace-browse").hidden = el("trace-skip").hidden = true;
    for (const id of ["trace-earlier", "trace-later"]) {
      el(id).onclick = null;
      el(id).removeAttribute("title");
      el(id).removeAttribute("aria-label");
    }
    for (const suffix of ["heading", "clock", "skip", "choices", "time", "value", "phase", "shift", "labels", "limits", "csv", "ticks", "index", "note", "extremes"])
      el("trace-" + suffix).replaceChildren();
    body.replaceChildren();
  }
  dialog.onclose = () => {
    if (!dialog.open) clear();
  };
  return { start, clear, day: () => state?.day };
};
