// Compare stage readings in the open export only. The private report stores nightly totals.
export const StageMapView = ({ el, node, t, inspect }) => {
  const get = (id) => el("map-" + id);
  const dialog = get("dialog");
  const end = get("end");
  const slider = get("slider");
  const period = get("days");
  const mode = get("mode");
  const list = get("list");
  const step = Number(slider.step);
  const pad = (n) => String(n).padStart(2, "0");
  let source = null;
  let visible = null;

  function time(second) {
    const clock = mode.value === "clock";
    const hours = Math.floor(second / 3600);
    const hour = clock ? pad((hours + 12) % 24) : "+" + hours;
    return hour + ":" + pad(Math.floor(second / 60) % 60) + (second % 60 ? ":30" : "");
  }

  function move(second) {
    if (!visible) return;
    const { rows, min, max } = visible;
    slider.value = Math.max(min, Math.min(max - step, Math.round(second / step) * step));
    const at = Number(slider.value);
    const label = time(at);
    slider.setAttribute("aria-valuetext", label);
    get("instant").textContent = label;
    get("marker").textContent = label;
    get("back").disabled = at === min;
    get("forward").disabled = at === max - step;
    list.style.setProperty("--at", 100 * (at - min) / (max - min) + "%");
    const counts = [0, 0, 0, 0, 0];
    for (const row of rows) {
      const elapsed = StageMap.timeAt(row, at);
      const stage = elapsed == null ? null : NightTrace.stageAt(row.trace, elapsed);
      counts[stage ?? 0]++;
      const name = stage ? source.labels[stage] : row.missing === "clock" ? t("No clock", "Sans heure")
        : row.missing === "night" ? t("No night", "Sans nuit")
        : row.missing === "stages" ? t("No stages", "Sans phases") : "·";
      row.value.textContent = name;
      if (row.trace) {
        row.anchor = stage ? elapsed : null;
        row.date.disabled = row.anchor == null;
        row.date.setAttribute("aria-label", [
          source.fmt.date(row.day, true), label, stage ? name : t("No reading", "Sans relevé"),
          ...(row.check ? [t("Check night", "Nuit à vérifier")] : []),
        ].join(" · "));
      }
    }
    const readings = rows.length - counts[0];
    get("coverage").textContent = t(
      "Stage recorded on " + readings + " of " + rows.length + (rows.length === 1 ? " date" : " dates"),
      "Phase connue · " + readings + " sur " + rows.length + (rows.length === 1 ? " date" : " dates"),
    );
    for (const [i, badge] of Array.from(get("counts").children).entries()) {
      badge.textContent = source.labels[i + 1] + " " + counts[i + 1];
    }
  }

  function showRow(row) {
    const line = node("div", "");
    line.className = "map-grid";
    const date = node(row.trace ? "button" : "span", source.fmt.date(row.day) + (row.check ? " *" : ""));
    row.date = date;
    if (row.trace) date.onclick = () => {
      if (row.anchor != null) inspect(row.day, row.anchor);
    };
    const bar = node("div", "");
    bar.className = "map-bar";
    const canvas = node("canvas", "");
    canvas.setAttribute("aria-hidden", "true");
    canvas.width = 1728;
    canvas.height = 8;
    const ctx = canvas.getContext("2d");
    const { min, max } = visible;
    const scale = canvas.width / (max - min);
    for (const { at, end, stage } of StageMap.segments(row, NightTrace.runs)) {
      ctx.fillStyle = stageColors[stage];
      ctx.fillRect((at - min) * scale, 0, (end - at) * scale, canvas.height);
    }
    canvas.onclick = (event) => {
      const rect = canvas.getBoundingClientRect();
      move(min + (max - min) * (event.clientX - rect.left) / rect.width);
    };
    bar.append(canvas);
    row.value = node("span", "");
    line.append(date, bar, row.value);
    list.append(line);
  }

  function resetRows() {
    visible = null;
    get("result").hidden = true;
    get("error").hidden = true;

    for (const id of ["dates", "counts", "note", "instant", "axis", "coverage", "list", "error"])
      get(id).replaceChildren();
    slider.removeAttribute("aria-valuetext");
    list.style.removeProperty("--at");
  }

  function draw(keep = true) {
    const previous = keep && visible ? Number(slider.value) : null;
    resetRows();
    if (!source) return;
    get("options-value").textContent = period.selectedOptions[0].textContent + " · " + mode.selectedOptions[0].textContent;
    const valid = end.validity.valid && !!end.value;
    get("prev").disabled = !valid || end.value <= end.min;
    get("next").disabled = !valid || end.value >= end.max;
    if (!valid) {
      get("error").hidden = false;
      get("error").textContent = t("Choose a date in ", "Choisissez une date dans ") +
        source.fmt.span(end.min, end.max, true) + ".";
      return;
    }
    const count = Math.min(Number(period.value), (Date.parse(end.value) - Date.parse(end.min)) / 86400000 + 1);
    const clock = mode.value === "clock";
    const rows = StageMap.windowRows(source.days, source.traces, end.value, count, clock);
    get("prev").disabled = rows[0].day === end.min;
    get("dates").textContent = source.fmt.span(rows[0].day, end.value, true);
    const bounds = StageMap.layout(rows);
    const notes = [];
    if (rows.some((r) => r.missing === "clock")) notes.push(t(
      "Local time is unknown or the UTC offset changed. Switch to time from bedtime to include those nights.",
      "L’heure locale manque ou le décalage UTC a changé. Passez à la durée depuis le coucher pour inclure ces nuits.",
    ));
    if (!bounds) {
      get("error").hidden = false;
      get("error").textContent = notes[0] || t(
        "No stage sequences on these dates. Try a different period.",
        "Aucune série de phases sur ces dates. Essayez une autre période.",
      );
      return;
    }
    visible = { ...bounds, rows };
    const { min, max } = visible;
    if (rows.some((r) => r.check)) notes.push(t(
      "* Some stages may be missing or inconsistent, or Oura recorded several main sleeps that day.",
      "* Phases incomplètes ou incohérentes, ou plusieurs sommeils principaux ce jour-là.",
    ));
    if (clock && min === 0 && max === 86400) notes.push(t(
      "The local clock wraps at noon. A sleep that crosses noon appears at both ends.",
      "L’axe local passe de midi à midi. Une nuit qui traverse midi apparaît aux deux extrémités.",
    ));
    notes.push(t("A dot means no stage at this time.", "Un point indique l’absence de phase à cet instant."));
    get("note").textContent = notes.join(" ");
    for (const color of Object.values(stageColors)) {
      const badge = node("span", "");
      badge.style.setProperty("--key", color);
      get("counts").append(badge);
    }
    slider.min = min;
    slider.max = max - step;
    slider.setAttribute("aria-label", mode.selectedOptions[0].textContent);
    const marker = node("b", "");
    marker.id = "map-marker";
    marker.setAttribute("aria-hidden", "true");
    get("axis").append(node("span", time(min)), marker, node("span", time(max)));
    for (const row of rows) showRow(row);
    get("result").hidden = false;
    const last = rows.filter((r) => r.trace).at(-1);
    const middle = (last.start + Math.min(last.trace.length, last.trace.phases.step * last.trace.phases.codes.length) / 2) % 86400;
    move(previous != null && previous >= min && previous < max ? previous : middle);
  }

  function start(days, traces, through, fmt) {
    const dates = [...days.keys()].sort();
    source = { days, traces, fmt, labels: stageLabels(t) };
    get("options").open = matchMedia("(min-width: 581px) and (min-height: 650px)").matches;
    period.value = "14";
    end.min = dates[0];
    end.max = dates.at(-1);
    end.value = through;
    mode.value = "elapsed";
    get("back").setAttribute("aria-label", t("30 seconds earlier", "30 secondes avant"));
    get("forward").setAttribute("aria-label", t("30 seconds later", "30 secondes après"));
    draw(false);
    dialog.showModal();
    dialog.scrollTop = 0;
  }

  function page(direction) {
    const next = StageMap.shift(end.value, direction * Number(period.value));
    end.value = next < end.min ? end.min : next > end.max ? end.max : next;
    draw();
  }

  function clear() {
    source = null;
    resetRows();
    end.value = end.min = end.max = "";
    slider.min = slider.max = slider.value = "0";
    period.value = "14";
    mode.value = "elapsed";
    get("options").open = false;
    get("options-value").textContent = "";
  }

  get("prev").onclick = () => page(-1);
  get("next").onclick = () => page(1);
  get("back").onclick = () => move(Number(slider.value) - step);
  get("forward").onclick = () => move(Number(slider.value) + step);
  slider.oninput = () => move(Number(slider.value));
  period.onchange = () => draw();
  mode.onchange = () => draw(false);
  end.oninput = end.onchange = () => draw();
  dialog.onclose = () => { if (!dialog.open) clear(); };
  return { start, clear };
};
