// Both plots share a calendar. By default each uses all its readings.
// Limiting them to common nights never shifts or compresses that calendar.
export const TrendView = ({ el, node, t, download, compare, openPeak }) => {
  const get = (id) => el("trend-" + id);
  const panel = el("trends"), charts = get("charts"), slider = get("position");
  const first = get("first"), last = get("last"), unit = get("unit");
  const primary = get("primary"), second = get("second"), days = get("days");
  const paired = get("paired"), pairing = get("pairing"), overlap = get("overlap");
  let model, report, fmt, keys, focusDay, common, plots = [], graphs = [];
  const two = (n) => String(n).padStart(2, "0");
  const clock = (m) => two(Math.floor(m / 60)) + ":" + two(Math.floor(m % 60)) + ":" + two(Math.round((m % 1) * 60));
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

  const label = key => key === "hrv" && keys.includes("peakHrv")
    ? t("Average HRV", "VFC moyenne") : fmt.metricLabels[key];
  const heading = key => (unit.value === "day" ? "" : t("Median · ", "Médiane · ")) + label(key);

  function reading(key, n) {
    if (OuraYear.isDuration(key)) {
      const half = n % 1 ? t(".5", ",5") : "";
      return SleepTotals.clock(Math.floor(n)) + half;
    }
    if (OuraYear.isClock(key)) return clock(n).replace(/:00$/, "");
    return fmt.value(key, n);
  }

  function periodValue(key, p) {
    if (p.ambiguous) return t("Varies", "Variable");
    if (p.median != null) return reading(key, p.median);
    if (paired.checked && unit.value !== "day") return t("No nights with both readings", "Aucune nuit commune");
    if (paired.checked && model.days.get(p.from)?.[key] != null)
      return t("Only reading, excluded", "Mesure seule, écartée");
    return t("No reading", "Sans relevé");
  }

  function covered(p) {
    return p.firstReading ? fmt.span(p.firstReading, p.lastReading) : "";
  }

  // Equal spacing for all twelve months, even at the edges of a selection.
  // Scale every strip to 31 nights so two short months never look like full years.
  function annualCoverage(points) {
    get("years").hidden = false;
    get("match").hidden = model.years.length < 2;
    for (const [i, p] of points.entries()) {
      const row = node("li", "");
      const year = p.from.slice(0, 4);
      const dates = p.dates + "/" + p.yearDays + t(" dates selected", " dates retenues");
      row.append(node("h4", year), node("span", dates));
      if (!p.dates) {
        row.append(node("p", t("Outside the filter", "Hors filtre")));
      } else for (const { key, points: series } of plots) {
        const point = series[i];
        const cell = node("div", "");
        const bar = node("div", "");
        const counts = point.months.map((n, m) => fmt.months[m] + " " + n);
        bar.setAttribute("role", "img");
        bar.setAttribute("aria-label", counts.join(", "));
        point.months.forEach((n, m) => {
          const slot = node("span", fmt.labels[m][0]);
          slot.title = counts[m];
          slot.style.setProperty("--height", n / 31 * 100 + "%");
          if (n) slot.className = "recorded";
          bar.append(slot);
        });
        cell.append(node("span", heading(key)), node("strong", periodValue(key, point)),
          node("span", point.count + "/" + point.yearDays));
        if (point.count) cell.append(node("span", covered(point)));
        cell.append(bar);
        row.append(cell);
      }
      get("annual").append(row);
    }
  }

  // When two measures share a scale, move the markers together.
  function build(lines) {
    const { key, points, separate } = lines[0];
    const axis = lines.flatMap(line => line.values.filter(n => n != null));
    const max = separate ? 1440 : Math.max(...axis), min = separate ? 0 : Math.min(...axis);
    const wrap = (v) => OuraYear.isClock(key) ? OuraYear.wrap(v) : v;
    const row = node("section", ""), box = node("div", ""), canvas = node("canvas", ""), cursor = node("i", "");
    if (lines.length === 2) row.className = "together";
    box.className = "trend-plot";
    box.setAttribute("aria-hidden", "true");
    box.append(canvas, cursor);
    if (axis.length) {
      box.append(node("span", separate ? "24:00" : reading(key, wrap(max))));
      if (max !== min) box.append(node("span", reading(key, wrap(min))));
    }
    if (max === min) box.classList.add("level");
    const marks = lines.map(({ key, points, values }, index) => {
      const header = node("div", ""), result = node("strong", ""), dot = node("b", "");
      header.className = "trend-reading";
      header.append(node("h3", heading(key)), result);
      if (index) header.classList.add("overlay");
      box.append(dot);
      row.append(header);
      return { result, dot, key, points, values };
    });
    row.append(box);
    charts.append(row);
    const length = points.length;
    const x = (i) => (i + 0.5) / length;
    const y = (v) => min === max ? 0.5 : 0.9 - 0.8 * (v - min) / (max - min);
    canvas.onclick = (event) => {
      const rect = canvas.getBoundingClientRect();
      move(Math.floor((event.clientX - rect.left) * length / rect.width));
    };
    function draw(grid) {
      const { width, height } = canvas.getBoundingClientRect();
      if (!width || !height) return;
      const scale = Math.min(3, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const ctx = canvas.getContext("2d");
      ctx.scale(canvas.width / width, canvas.height / height);
      // Keep skipped dates at their actual spacing without suggesting missing readings.
      ctx.fillStyle = "rgba(150, 183, 210, .075)";
      points.forEach((p, i) => {
        if (!p.dates) ctx.fillRect(i * width / length, 0, width / length, height);
      });
      ctx.strokeStyle = "#304350";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const f of [0.1, 0.5, 0.9]) {
        ctx.moveTo(0, f * height);
        ctx.lineTo(width, f * height);
      }
      for (const at of grid) {
        ctx.moveTo(at * width, height * 0.1);
        ctx.lineTo(at * width, height * 0.9);
      }
      ctx.stroke();
      marks.forEach(({ result, values }, index) => {
        ctx.save();
        if (index) ctx.setLineDash([6, 4]);
        const pen = getComputedStyle(result).color;
        ctx.lineWidth = 1.75;
        ctx.strokeStyle = ctx.fillStyle = pen;
        ctx.lineJoin = "round";
        ctx.beginPath();
        for (let i = 0; i < length; i++) {
          const v = values[i], before = values[i - 1];
          if (v == null) continue;
          if (before == null || separate || unit.value === "year")
            ctx.moveTo(x(i) * width, y(v) * height);
          else ctx.lineTo(x(i) * width, y(v) * height);
        }
        ctx.stroke();
        const radius = Math.min(3, Math.max(1, width / length / 4));
        ctx.beginPath();
        values.forEach((v, i) => {
          if (v == null) return;
          const left = x(i) * width, top = y(v) * height;
          if (index) {
            const side = radius + 1;
            ctx.rect(left - side, top - side, 2 * side, 2 * side);
          } else {
            ctx.moveTo(left + radius, top);
            ctx.arc(left, top, radius, 0, 2 * Math.PI);
          }
        });
        if (index) {
          ctx.setLineDash([]);
          ctx.lineWidth = 1.35;
          ctx.stroke();
        } else ctx.fill();
        ctx.restore();
      });
    }
    function mark(i) {
      cursor.style.left = (x(i) * 100) + "%";
      return marks.map(({ key, result, dot, points, values }) => {
        const p = points[i];
        const n = values[i];
        dot.style.left = cursor.style.left;
        dot.hidden = n == null;
        if (n != null) dot.style.top = (y(n) * 100) + "%";
        const total = p.yearDays ?? p.dates;
        result.textContent = periodValue(key, p) + (unit.value === "day" ? "" : " · " + p.count + "/" + total);
        if (p.firstReading) result.append(node("small", " · " + covered(p)));
        return heading(key) + " " + result.textContent;
      });
    }
    return { mark, draw };
  }
  // Show dates only where there is room. Snap each tick to a real bucket,
  // including partial weeks, instead of rounding a date under a floating tick.
  function draw() {
    if (!plots.length || !panel.open) return;
    const axis = get("axis");
    const points = plots[0].points;
    const yearly = unit.value === "year";
    const stamp = day => yearly ? day.slice(0, 4) : day;
    const start = stamp(first.value), end = stamp(last.value);
    axis.replaceChildren(node("span", start), node("span", end === start ? "" : end));
    const width = charts.querySelector("canvas").getBoundingClientRect().width;
    const size = parseFloat(getComputedStyle(axis).fontSize);
    const label = yearly ? Math.max(52, size * 4) : Math.max(110, size * 9);
    const slots = Math.min(points.length, Math.floor(width / label));
    const grid = [];
    for (let i = 1; i < slots - 1; i++) {
      const j = Math.round(i * (points.length - 1) / (slots - 1));
      const at = (j + 0.5) / points.length;
      if (width * Math.min(at, 1 - at) < label * 1.5) continue;
      // Rounding two ticks to adjacent weeks can put their labels too close.
      if (grid.length && width * (at - grid.at(-1)) < label) continue;
      const tick = node("span", stamp(points[j].from));
      tick.style.left = (100 * at) + "%";
      axis.append(tick);
      grid.push(at);
    }
    for (const graph of graphs) graph.draw(grid);
  }

  // Step past filtered dates but stop on eligible dates without a reading.
  function seek(index, direction) {
    const points = plots[0].points;
    while (points[index] && !points[index].dates) index += direction;
    return points[index] ? index : null;
  }

  function sharedCount(n) {
    return t(n + (n === 1 ? " night" : " nights") + " with both readings",
      n + (n > 1 ? " nuits" : " nuit") + " avec les deux mesures");
  }

  function peakLink(id, high, period) {
    const button = get(id);
    button.hidden = !high;
    button.textContent = "";
    button.onclick = null;
    if (!high) return;
    const { day, value, nights } = high;
    button.onclick = () => openPeak(day);
    if (period && unit.value === "day") {
      button.textContent = t("See this night’s highest reading", "Voir le maximum de cette nuit");
      return;
    }
    const scope = period ? t("Open highest HRV", "Ouvrir le maximum de VFC") + " · " + period
      : t("Highest HRV for selected nights", "VFC maximale des nuits retenues");
    button.textContent = scope + " · " + String(value).replace(".", t(".", ",")) +
      " ms · " + fmt.date(day, true) + (nights > 1
        ? t(" · First of " + nights + " tied nights", " · Première de " + nights + " nuits ex æquo") : "");
  }

  function move(index, retain = false) {
    if (!plots.length) return;
    const points = plots[0].points;
    let i = Math.max(0, Math.min(index, points.length - 1));
    if (!points[i].dates) {
      const before = seek(i, -1), after = seek(i, 1);
      i = before == null || (after != null && after - i < i - before) ? after : before;
    }
    const { from, to } = points[i];
    if (!retain || !focusDay || focusDay < from || focusDay > to) focusDay = to;
    const title = from === to ? fmt.date(from, true)
      : fmt.date(from, from.slice(0, 4) !== to.slice(0, 4)) + " – " + fmt.date(to, true);
    get("label").textContent = title;
    get("prev").disabled = seek(i - 1, -1) == null;
    get("next").disabled = seek(i + 1, 1) == null;
    slider.value = i;
    const readings = graphs.flatMap(graph => graph.mark(i));
    if (!get("common").hidden) {
      let count = 0, single = 0;
      for (let stamp = Date.parse(from); stamp <= Date.parse(to); stamp += 86400000) {
        const date = iso(stamp);
        if (common.days.has(date)) count++;
        else if (paired.checked && OuraYear.trendDay(stamp, days.value)) {
          const row = model.days.get(date);
          if (row?.[primary.value] != null || row?.[second.value] != null) single++;
        }
      }
      const prefix = unit.value === "year" ? t("This year", "Cette année")
        : unit.value === "week" ? t("This week", "Cette semaine") : t("This month", "Ce mois");
      get("common").textContent = prefix + " · " + sharedCount(count);
      if (single) get("common").textContent += " · " + single + t(" with only one", " avec une seule");
      readings.push(get("common").textContent);
    }
    const peak = plots.find(p => p.key === "peakHrv")?.points[i];
    const samples = get("samples");
    const info = peak?.coverage;
    samples.hidden = !info;
    peakLink("open-peak", peak?.high, title);
    samples.textContent = "";
    if (info) {
      const { measured, slots, incomplete, assumed } = info;
      samples.textContent = t("HRV readings", "Relevés de VFC") + " · " + measured + "/" + slots +
        (incomplete ? t(" · Nights with gaps", " · Nuits avec des lacunes") + " · " + incomplete : "") +
        (assumed ? t(" · Starts assumed at bedtime", " · Départs supposés au coucher") + " · " + assumed : "");
      readings.push(samples.textContent);
    }
    const summary = [title, ...readings].join(". ");
    get("label").setAttribute("aria-label", summary);
    slider.setAttribute("aria-valuetext", summary);
  }

  function clear() {
    graphs = [];
    plots = [];
    charts.replaceChildren();
    get("mean").hidden = true;
    get("mean").textContent = "";
    get("stages").replaceChildren();
    get("samples").textContent = "";
    get("samples").hidden = true;
    peakLink("open-peak");
    peakLink("range-peak");
    get("years").hidden = true;
    get("annual").replaceChildren();
    common = null;
    get("compare").hidden = true;
    get("compare").textContent = "";
    get("common").hidden = true;
    get("common").textContent = overlap.textContent = "";
    get("label").textContent = get("note").textContent = get("problem").textContent = "";
    get("problem").hidden = get("view").hidden = true;
    get("axis").replaceChildren();
    get("label").removeAttribute("aria-label");
    slider.removeAttribute("aria-valuetext");
    slider.max = slider.value = "0";
  }

  function render() {
    clear();
    if (!model || !panel.open) return;
    pairing.hidden = !second.value;
    if (pairing.hidden) paired.checked = false;
    if (![first, last].every(field => field.value && field.validity.valid) || first.value > last.value) {
      get("problem").textContent = t(
        "Enter two dates in order, from " + first.min + " to " + last.max + ".",
        "Choisissez deux dates dans l’ordre, entre le " + first.min + " et le " + last.max + ".",
      );
      get("problem").hidden = false;
      return;
    }
    const selected = [primary.value, second.value].filter(Boolean);
    let source = model;
    if (second.value) {
      common = OuraYear.trendOverlap(model, primary.value, second.value, first.value, last.value, days.value);
      overlap.textContent = t("Date range · ", "Période · ") + sharedCount(common.days.size);
      if (common.single) overlap.textContent += " · " + common.single + t(" with only one", " avec une seule");
      get("common").hidden = unit.value === "day" || !common.single;
      if (common.days.size && !selected.includes("peakHrv")) {
        get("compare").hidden = false;
        get("compare").textContent = t("Explore correlations", "Voir les corrélations") +
          " · " + fmt.nights(common.days.size);
      }
      if (paired.checked) source = common;
    }
    const trend = key => OuraYear.trend(source, key, first.value, last.value, unit.value, days.value);
    const times = selected.some(OuraYear.isClock) ? { bed: trend("bed"), wake: trend("wake") } : {};
    const hrv = selected.includes("hrv");
    const stages = selected.filter(key => ["deep", "light", "core", "rem"].includes(key));
    const nights = hrv || stages.length || (times.bed && unit.value !== "day")
      ? [...source.days.values()].filter(row => row.day >= first.value && row.day <= last.value &&
        OuraYear.trendDay(Date.parse(row.day), days.value))
      : [];
    const axes = times.bed ? OuraYear.trendClocks(times.bed, times.wake, unit.value === "day" ? [] : nights) : {};
    const series = selected.map(key => times[key] ?? trend(key));
    const points = series[0];
    const slots = points.filter(p => p.dates).length;
    if (!slots) {
      get("problem").textContent = t(
        "No dates match these days. Change Report days or extend the date range.",
        "Aucune date ne correspond. Modifiez les jours du bilan ou étendez la période.",
      );
      get("problem").hidden = false;
      return;
    }
    const dates = points.reduce((sum, point) => sum + point.dates, 0);
    const coverage = count => " · " + count + "/" + dates + (dates === 1 ? " date" : " dates");
    if (hrv) {
      const { count, average } = OuraYear.meanHrv(nights);
      const value = count ? String(average).replace(".", t(".", ",")) + " ms" : t("No reading", "Aucune mesure");
      get("mean").replaceChildren(
        t("Average HRV for selected nights", "VFC moyenne des nuits retenues") + " · ",
        node("strong", value), coverage(count),
      );
      get("mean").hidden = false;
    }
    for (const key of stages) {
      const { count, average, percent } = OuraYear.stageSummary(nights, key);
      const row = node("p", label(key) + " · ");
      if (count) {
        const share = String(percent).replace(".", t(".", ","));
        row.append(node("strong", SleepTotals.clock(average)), t(" per night on average", " par nuit en moyenne"),
          " · ", node("strong", share + t("%", " %")), t(" of time asleep", " du sommeil"));
      } else row.append(t("No reading", "Aucune mesure"));
      row.append(coverage(count));
      get("stages").append(row);
    }
    if (stages.length === 2 && !paired.checked && common.single) get("stages").append(node("div", t(
      "The two stages cover different nights. Select the same nights to compare them.",
      "Les deux phases portent sur des nuits différentes. Sélectionnez les mêmes nuits pour les comparer.",
    )));
    if (stages.length && nights.some(night => stages.some(key => night[key] != null) && OuraYear.stageMismatch(night)))
      get("stages").append(node("div", t(
        "Some stage totals disagree with time asleep. These figures use the recorded durations.",
        "Certains totaux de phases diffèrent du temps de sommeil. Les calculs utilisent les durées enregistrées.",
      )));
    plots = selected.map((key, i) => ({
      key, points: series[i], values: axes[key]?.values ?? series[i].map(p => p.median),
      separate: axes[key]?.separate ?? false,
    }));
    // Groups are already filtered and chronological. Count tied nights, not tied samples.
    const peaks = plots.find(plot => plot.key === "peakHrv");
    if (peaks && slots > 1) {
      let best;
      for (const { high } of peaks.points) {
        if (!high) continue;
        if (!best || high.value > best.value) best = { ...high };
        else if (high.value === best.value) best.nights += high.nights;
      }
      peakLink("range-peak", best);
    }
    // Different sets of nights can put median sleep above median time in bed.
    // Never superimpose these medians without matching the observations.
    const bedPair = selected.includes("sleep") && selected.includes("inBed");
    const hrvPair = selected.includes("hrv") && selected.includes("peakHrv");
    const together = (bedPair || hrvPair) && (unit.value === "day" || paired.checked || !common.single);
    graphs = together ? [build(plots)] : plots.map(line => build([line]));
    get("note").textContent = {
      day: paired.checked ? t("A point for each night with both readings.", "Un point par nuit avec les deux mesures.")
        : t("A point for each measured night.", "Un point par nuit mesurée."),
      week: t("Monday to Sunday. Each median uses only the selected dates.",
        "Du lundi au dimanche. Les médianes portent sur les dates sélectionnées."),
      month: t("Calendar months. Each median uses only the selected dates.",
        "Mois civils. Les médianes portent sur les dates sélectionnées."),
      year: t("Each dot is the median of the selected nights in one year. Counts are out of all 365 or 366 days, even with a filter. Check the months below.",
        "Chaque point donne la médiane des nuits retenues sur une année. Les comptes sont sur 365 ou 366 jours, même avec un filtre. Vérifiez les mois ci-dessous."),
    }[unit.value];
    if (unit.value === "year") annualCoverage(points);
    else if (unit.value !== "day") get("note").textContent += paired.checked ? t(
      " Counts show nights with both readings out of selected dates.",
      " Les comptes indiquent les nuits avec les deux mesures sur les dates retenues.",
    ) : t(
      " Counts show nights with a reading out of selected dates.",
      " Les comptes indiquent les nuits mesurées sur les dates retenues.",
    );
    if (days.value !== "all") {
      get("note").textContent += t(
        " The filter uses the report date, even if you went to bed the day before.",
        " Le filtre suit la date du bilan, même si vous vous êtes couché la veille.",
      );
      if (selected.some(key => key === "steps" || key === "burn")) get("note").textContent += t(
        " Activity still comes from the previous day.",
        " L’activité reste celle de la veille.",
      );
      if (slots < points.length) get("note").textContent += t(
        " Shaded dates are outside the filter.",
        " Les dates grisées sont hors filtre.",
      );
    }
    if (hrvPair && !common.days.size) get("note").textContent += t(
      " No night in this selection has both HRV readings. Check the dates or use a single measure.",
      " Aucune nuit de cette sélection n’a les deux mesures de VFC. Vérifiez les dates ou choisissez une seule mesure.",
    );
    else if ((bedPair || hrvPair) && !together) get("note").textContent += t(
      " The two medians use different nights. Select the same nights to see both lines on one scale.",
      " Les deux médianes portent sur des nuits différentes. Utilisez les mêmes nuits pour voir les courbes sur une seule échelle.",
    );
    if (selected.includes("peakHrv")) {
      get("note").textContent += t(
        " The nightly high is the largest 5 min HRV reading in the file. Gaps can hide a higher value.",
        " Le maximum de chaque nuit vient des relevés de VFC à 5 min d’intervalle du fichier. Il peut manquer une valeur plus haute.",
      );
      if (hrvPair) get("note").textContent += t(" The average comes from the file.", " La moyenne vient du fichier.");
    }
    if (selected.includes("avgHr")) get("note").textContent += t(
      " The file’s nightly average uses 30-second readings. Oura’s app averages five-minute blocks and can show a different value.",
      " Le pouls moyen du fichier vient de relevés de 30 secondes. L’application Oura fait la moyenne de blocs de cinq minutes et peut afficher une valeur différente.",
    );
    if (plots.some(p => p.separate)) get("note").textContent += t(
      " A line could suggest the wrong direction across midnight. Read separate dots on the 24-hour scale.",
      " Une ligne pourrait inverser le sens du décalage à minuit. Lisez les points séparés sur l’échelle de 24 heures.",
    );
    const ambiguous = plots.some(p => p.points.some(point => point.ambiguous));
    get("instructions").textContent = t(
      "Tap a chart or use the slider to check " + (together ? "both readings on one scale." : plots.length === 2 ? "both scales on the same dates." : "each date range.") +
        (ambiguous ? " Varies means the times are too spread out for a median." : ""),
      "Touchez le graphique ou déplacez le curseur pour lire " + (together ? "les deux mesures sur la même échelle." : plots.length === 2 ? "les deux échelles aux mêmes dates." : "chaque période.") +
        (ambiguous ? " « Variable » indique des heures trop dispersées pour une médiane." : ""),
    ) + (paired.checked
      ? t(" A period with no nights in common has no dot.", " Une période sans nuit commune n’a pas de point.")
      : t(" Dates without readings have no dot.", " Les dates sans mesure n’ont pas de point."));
    get("view").hidden = false;
    slider.max = points.length - 1;
    slider.disabled = slots === 1;
    const i = points.findIndex(p => p.to >= focusDay);
    move(i < 0 ? points.length - 1 : i, true);
    draw();
  }

  function options(a, b) {
    primary.replaceChildren(...keys.map(k => new Option(label(k), k)));
    primary.value = a;
    second.replaceChildren(new Option(t("None", "Aucune"), ""),
      ...keys.filter(k => k !== a).map(k => new Option(label(k), k)));
    second.value = b || "";
    second.disabled = keys.length < 2;
  }

  function update(current, format, traces) {
    const same = current === report;
    report = current;
    fmt = format;
    if (!same) model = current;
    if (!same) paired.checked = get("comma").checked = false;
    if (!current) {
      get("peak-pair").hidden = get("bed-pair").hidden = true;
      get("peak-pair").textContent = "";
      panel.open = false;
      pairing.hidden = true;
      keys = focusDay = null;
      primary.replaceChildren();
      second.replaceChildren();
      for (const field of [first, last]) field.value = field.min = field.max = "";
      unit.value = "day";
      days.value = "all";
      return clear();
    }
    if (!same) {
      days.value = "all";
      keys = OuraYear.available(model);
      // These extra readings belong only to this view. The saved report,
      // annual comparisons and correlations never receive the samples.
      if (traces) {
        const days = new Map(current.days);
        for (const [day, row] of days) {
          const peak = NightTrace.peakHrv(traces.get(day));
          if (peak) days.set(day, { ...row, peakHrv: peak.value, peak });
        }
        if ([...days.values()].some(row => row.peak)) {
          keys.push("peakHrv");
          model = { ...current, days };
        }
      }
      get("peak-pair").hidden = !keys.includes("peakHrv");
      get("bed-pair").hidden = !keys.includes("inBed");
      const dates = [...model.days.keys()].sort();
      for (const field of [first, last]) {
        field.min = dates[0];
        field.max = dates.at(-1);
      }
      first.value = first.min;
      last.value = last.max;
      focusDay = last.value;
      const length = (Date.parse(last.value) - Date.parse(first.value)) / 86400000 + 1;
      unit.value = length <= 90 ? "day" : length <= 730 ? "week" : "month";
      const extra = ["hrv", "low", "avgHr", "deep", "rem", "readiness", "wake"].find(k => keys.includes(k));
      options("sleep", extra ?? keys[1]);
    } else options(primary.value, second.value);
    get("peak-pair").textContent = keys.includes("hrv")
      ? t("Average and highest HRV", "VFC moyenne et maximale") : fmt.metricLabels.peakHrv;
    render();
  }

  // The correlation uses individual nights even when the plots show medians.
  get("compare").onclick = () => {
    if (!common?.days.size) return;
    compare({ x: primary.value, y: second.value, from: first.value, to: last.value, days: days.value });
  };

  get("bed-pair").onclick = () => pair("sleep", "inBed");
  get("peak-pair").onclick = () => keys.includes("hrv") ? pair("hrv", "peakHrv") : pair("peakHrv");
  function pair(a, b) {
    options(a, b);
    // Without a shared night, leave both series visible on their own dates.
    paired.checked = b === "peakHrv"
      ? OuraYear.trendOverlap(model, a, b, first.value, last.value, days.value).days.size > 0
      : Boolean(b);
    render();
    if (get("view").hidden) first.focus();
    else if (!get("range-peak").hidden) get("range-peak").focus();
    else if (slider.disabled) (b ? paired : primary).focus();
    else slider.focus();
  }
  get("report").onclick = () => {
    el("year").focus({ preventScroll: true });
    el("year").scrollIntoView({ block: "center" });
  };
  const observer = new ResizeObserver(draw);
  observer.observe(charts);
  panel.ontoggle = render;
  for (const field of [unit, second, first, last, days, paired]) field.oninput = render;
  primary.oninput = () => {
    options(primary.value, primary.value === second.value ? "" : second.value);
    render();
  };
  function step(direction) {
    if (!plots.length) return;
    const index = seek(Number(slider.value) + direction, direction);
    if (index != null) move(index);
  }
  get("prev").onclick = () => step(-1);
  get("next").onclick = () => step(1);
  slider.onkeydown = event => {
    if (days.value === "all" || !["ArrowLeft", "ArrowDown", "ArrowRight", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    step(event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 1);
  };
  slider.oninput = () => move(Number(slider.value));
  for (const range of [30, 90, "all"]) get(range).onclick = () => {
    const start = range === "all" ? first.min : iso(Date.parse(last.max) - (range - 1) * 86400000);
    first.value = first.min > start ? first.min : start;
    last.value = last.max;
    if (range !== "all") unit.value = "day";
    focusDay = last.value;
    render();
  };
  get("csv").onclick = () => {
    if (!plots.length) return;
    const measures = plots.map(({ key }) => {
      const name = key === "peakHrv" ? "peak_hrv_ms" : NightRelations.column(key).replace(/hh_mm$/, "hh_mm_ss");
      return { name, field: name.replace(/_(seconds|ms|bpm|hh_mm_ss)$/, "") };
    });
    const columns = measures.flatMap(({ name, field }) =>
      [(unit.value === "day" ? "" : "median_") + name, field + "_count"]);
    const yearly = unit.value === "year";
    const filtered = days.value !== "all" || paired.checked || yearly;
    if (filtered) columns.push("report_days", "selected_dates");
    if (yearly) columns.push("calendar_days_in_year");
    if (paired.checked) columns.push("both_readings_only");
    // Append coverage so the existing yearly columns keep their positions.
    if (yearly) for (const { field } of measures) {
      columns.push(field + "_first_date", field + "_last_date");
      for (let m = 1; m <= 12; m++) columns.push(field + "_count_" + two(m));
    }
    const peaks = plots.find(p => p.key === "peakHrv");
    if (peaks) columns.push("hrv_samples", "hrv_slots", "incomplete_hrv_nights", "assumed_hrv_start_nights");
    const line = cells => NightRelations.csvLine(cells, get("comma").checked);
    const lines = [line(["from", "to", ...columns])];
    plots[0].points.forEach(({ from, to, dates, yearDays }, i) => {
      if (!dates) return;
      const cells = plots.flatMap(({ key, points }) => {
        const { count, median } = points[i];
        // Avoid a binary rounding tail when averaging two decimal sensor readings.
        let value = median;
        if (median != null && OuraYear.isClock(key)) value = clock(median);
        else if (median != null && (key === "hrv" || key === "peakHrv" || key === "low" || key === "avgHr")) value = Number(median.toPrecision(15));
        return [value, count];
      });
      if (filtered) cells.push(days.value, dates);
      if (yearly) cells.push(yearDays);
      if (paired.checked) cells.push(1);
      if (yearly) for (const { points } of plots) {
        const { firstReading, lastReading, months } = points[i];
        cells.push(firstReading, lastReading, ...months);
      }
      if (peaks) {
        const c = peaks.points[i].coverage;
        cells.push(c?.measured, c?.slots, c?.incomplete, c?.assumed);
      }
      lines.push(line([from, to, ...cells]));
    });
    download(new Blob([lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" }),
      (model.demo ? "oura-demo-" : "oura-") + "trends-" + unit.value + "-" +
        (days.value !== "all" ? days.value + "-" : "") + (paired.checked ? "paired-" : "") +
        first.value + "-" + last.value + ".csv");
  };
  return { update };
};
