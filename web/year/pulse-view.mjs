// A separate tool. Nothing here enters a sleep report or its downloads.
export const pulsePicker = ({ el, node, t, download, address }) => {
  const OuraPulse = makePulseReader(PulseTime);
  const get = id => el("pulse-" + id);
  const set = (id, text) => { get(id).textContent = text; };
  const canvas = get("dots"), slider = get("position"), zone = get("zone");
  const from = get("from"), to = get("to"), view = get("view");
  const startTime = get("start-at"), endTime = get("end-at");
  const bounds = [from, to, startTime, endTime];
  const complete = () => bounds.every(input => input.validity.valid);
  let validBounds = true;
  const day = 86400000;
  const count = n => n.toLocaleString(t("en-US", "fr-CA"));
  const plural = n => count(n) + (n === 1 ? t(" reading", " relevé") : t(" readings", " relevés"));
  let report, timeline, selection, limits, selected = 0;
  // A short file can give all three presets the same dates in one time zone.
  let recentDays = 0;

  function issue(error) {
    switch (error?.code) {
      case "HEALTH_CONNECT": return yearFileMessage(error.message, t(false, true));
      case "PULSE_MISSING": return t(
        "No heartrate.csv or numbered parts in this ZIP. Check App Data in your original Oura download.",
        "Ni heartrate.csv ni partie numérotée dans ce ZIP. Vérifiez le dossier App Data de votre export Oura.",
      );
      case "PULSE_COPIES": return t(
        "Several copies or folders contain heart rate data. Choose one original ZIP or a single CSV.",
        "Plusieurs copies ou dossiers contiennent des relevés. Choisissez un ZIP d’origine ou un seul CSV.",
      );
      case "PULSE_PARTS": return t(
        "Check the filenames. Numbered parts must start at heartrate_0.csv and follow in sequence.",
        "Vérifiez les noms des fichiers. Les parties doivent se suivre à partir de heartrate_0.csv.",
      );
      case "PULSE_HEADER": return t(
        "Each CSV needs timestamp, bpm and source. Choose Oura’s original heartrate.csv.",
        "Chaque CSV doit contenir timestamp, bpm et source. Choisissez le fichier heartrate.csv d’origine.",
      );
      case "PULSE_EMPTY": return t(
        "No usable readings. Check that times include Z or a UTC offset and bpm is a positive integer.",
        "Aucun relevé utilisable. Vérifiez que les heures portent un Z ou un décalage UTC et que bpm est un entier positif.",
      );
      case "PULSE_LAYOUT":
      case "PULSE_ENCODING":
      case "PULSE_SOURCE": return t(
        "A heart rate CSV could not be read. Check the original UTF-8 file, with one reading per line.",
        "Un CSV de fréquence cardiaque est illisible. Vérifiez le fichier UTF-8 d’origine, avec un relevé par ligne.",
      );
      case "PULSE_SIZE": return t(
        "Open at most 128 MiB and four million readings at once. You can open one extracted part on its own.",
        "La limite est de 128 Mio et quatre millions de relevés à la fois. Vous pouvez ouvrir une seule partie extraite du ZIP.",
      );
      case "PULSE_SHORTEN": return t(
        "More than 150,000 rows in this period. Choose a shorter range.",
        "Plus de 150 000 lignes dans cette période. Choisissez une période plus courte.",
      );
      case "PULSE_RANGE":
      case "PULSE_DATE": return t(
        "Check both dates and times. The end must follow the start.",
        "Vérifiez les dates et les heures. La fin doit suivre le début.",
      );
      case "PULSE_ZONE": return t(
        "This time zone could not be read. Try UTC.",
        "Ce fuseau est indisponible. Essayez le temps universel (UTC).",
      );
      case "PULSE_ONE": return t(
        "Choose one Oura ZIP or one CSV at a time.",
        "Choisissez un ZIP Oura ou un seul CSV à la fois.",
      );
      default: return t(
        "Could not read the file. Download the original Oura ZIP again or choose heartrate.csv from App Data.",
        "Lecture impossible. Téléchargez à nouveau le ZIP Oura ou choisissez heartrate.csv dans App Data.",
      );
    }
  }

  async function read(files, archive, records, signal) {
    if (files.length !== 1) throw { code: "PULSE_ONE" };
    let previous = -1;
    const data = await OuraPulse.read(files[0], {
      archive, records, signal,
      progress(bytes, size) {
        const n = Math.floor(100 * bytes / size);
        if (signal.aborted || n === previous) return;
        set("percent", n + " %");
        previous = n;
      },
    });
    if (!data.stats.numbered && /_\d+\.csv$/i.test(files[0].name)) data.stats.singlePart = true;
    return data;
  }

  function notices(s) {
    const parts = [];
    if (s.singlePart) parts.push(t(
      "This is one part. To include the others, open the original ZIP.",
      "Vous avez ouvert une seule partie. Pour inclure les autres, ouvrez le ZIP d’origine.",
    ));
    if (s.numbered) parts.push(t(
      "Numbered files in this ZIP · " + s.parts + ". Check the last date. A missing final part cannot be detected.",
      "Fichiers numérotés dans ce ZIP · " + s.parts + ". Vérifiez la dernière date. Une dernière partie manquante est indétectable.",
    ));
    if (s.layout || s.time || s.rate) {
      const reasons = [];
      if (s.time) reasons.push(t("invalid time or missing offset", "heure invalide ou sans décalage") + " · " + count(s.time));
      if (s.rate) reasons.push(t("invalid bpm", "bpm invalide") + " · " + count(s.rate));
      if (s.layout) reasons.push(t("shifted columns", "colonnes décalées") + " · " + count(s.layout));
      parts.push(t("Rows skipped in the file", "Lignes écartées du fichier") + " · " + reasons.join(", ") + ".");
    }
    if (s.other) parts.push(t("Rows labeled “other”", "Lignes classées « other »") + " · " + count(s.other) + ".");
    return parts.join(" ");
  }

  function setZone() {
    timeline = OuraPulse.zone(zone.value);
    const a = timeline.local(report.first).time.slice(0, 10);
    const b = timeline.local(report.last).time.slice(0, 10);
    from.min = to.min = a;
    from.max = to.max = b;
    set("summary", t("File", "Fichier") + " · " + a + (a === b ? "" : " – " + b) + " · " + plural(report.stats.rows));
  }

  function display(data) {
    report = data;
    const local = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const names = new Set([local, "UTC", ...(Intl.supportedValuesOf?.("timeZone") ?? [])]);
    for (const name of names) zone.add(new Option(name.replaceAll("_", " "), name));
    try {
      setZone();
    } catch {
      zone.value = "UTC";
      setZone();
    }
    changeView();
    set("warnings", notices(data.stats));
    recent(1);
  }

  function changeView() {
    const raw = view.value === "raw", daily = view.value === "day";
    get("raw-info").hidden = get("raw-help").hidden = !raw;
    get("trend-info").hidden = get("method").hidden = raw;
    get("result").classList.toggle("awake", !raw);
    const kind = {
      raw: t("Reading", "Relevé"), day: t("Day", "Jour"),
      week: t("Week", "Semaine"), month: t("Month", "Mois"),
    }[view.value];
    set("kind", kind);
    set("csv", raw ? t("Save CSV", "Enregistrer le CSV") : t("CSV · decimal point", "CSV · point décimal"));
    set("semi", raw ? t("Semicolon CSV", "CSV avec point-virgule") : t("CSV · decimal comma", "CSV · virgule décimale"));
    set("method", raw ? "" : t(
      "Only “awake” readings count. Some hours may be missing. Within a day, hours with more readings carry more weight. ",
      "Seuls les relevés « awake » comptent. Des heures peuvent manquer. Dans la journée, les heures avec plus de relevés pèsent davantage. ",
    ) + (daily ? t(
      "Each dot is one day’s mean. A gap means no usable reading.",
      "Chaque point donne la moyenne d’un jour. Les jours sans relevé utilisable restent vides.",
    ) : t(
      "Each dot is the mean of daily averages. Days with readings count equally.",
      "Chaque point donne la moyenne des moyennes quotidiennes. Chaque jour mesuré a le même poids.",
    )) + (view.value === "week" ? t(" Weeks start Monday.", " Les semaines commencent le lundi.") : ""));
    const labels = {
      raw: [t("Previous reading", "Relevé précédent"), t("Next reading", "Relevé suivant")],
      day: [t("Previous day", "Jour précédent"), t("Next day", "Jour suivant")],
      week: [t("Previous week", "Semaine précédente"), t("Next week", "Semaine suivante")],
      month: [t("Previous month", "Mois précédent"), t("Next month", "Mois suivant")],
    };
    get("prev").setAttribute("aria-label", labels[view.value][0]);
    get("next").setAttribute("aria-label", labels[view.value][1]);
  }

  const rate = n => n.toLocaleString(t("en-US", "fr-CA"), { maximumFractionDigits: 1 });
  const period = row => row.from + (row.to === row.from ? "" : " – " + row.to);

  function displayTrend(start, end) {
    const summary = OuraPulse.trend(report, timeline, from.value, to.value, start, end, view.value);
    const { rows, copies, repeated, readings, days, totalDays } = summary;
    const notes = [];
    if (copies) notes.push(t("Copies removed", "Copies retirées") + " · " + count(copies) + ".");
    if (repeated) notes.push(t(
      "Times excluded because “awake” readings disagree",
      "Instants écartés pour des relevés « awake » contradictoires",
    ) + " · " + count(repeated) + ".");
    if (!days) {
      return set("count", t(
        "No usable “awake” readings. Try another period or All readings.",
        "Aucun relevé « awake » utilisable. Essayez une autre période ou Tous les relevés.",
      ) + (notes.length ? " " + notes.join(" ") : ""));
    }
    selection = summary;
    let low = Infinity, high = -Infinity, last = 0;
    for (const [i, row] of rows.entries()) {
      if (row.bpm == null) continue;
      low = Math.min(low, row.bpm);
      high = Math.max(high, row.bpm);
      last = i;
    }
    limits = { low, high };
    const range = rate(low) === rate(high) ? t("Mean ", "Moyenne ") + rate(low)
      : t("Means ", "Moyennes ") + rate(low) + " – " + rate(high);
    const daysLabel = totalDays === 1 ? t(" day", " jour") : t(" days", " jours");
    set("count", range + " bpm · " + count(days) + "/" + count(totalDays) + daysLabel + " · " + plural(readings));
    if (rows.length === 1) notes.push(t(
      "Choose a longer range to see more points.", "Élargissez la période pour voir plus de points.",
    ));
    set("notes", notes.join(" "));
    get("result").hidden = false;
    slider.max = String(rows.length - 1);
    slider.disabled = rows.length === 1;
    set("left", rows[0].from);
    set("right", totalDays === 1 ? "" : rows.at(-1).to);
    position(last);
    draw();
  }

  function resetTimes() {
    get("start-at").value = get("end-at").value = "";
    get("clock").open = false;
  }
  function recent(n) {
    recentDays = n;
    const latest = to.max;
    const start = new Date(Date.parse(latest) - (n - 1) * day).toISOString().slice(0, 10);
    from.value = start < from.min ? from.min : start;
    to.value = latest;
    resetTimes();
    update();
  }

  function resetOffset(key) {
    const picker = get(key + "-offset");
    picker.replaceChildren();
    picker.parentElement.hidden = true;
    delete picker.dataset.minute;
  }

  function boundary(key, date) {
    const time = get(key + "-at").value;
    const options = timeline.edge(date, time, key === "end");
    if (options.length < 2) {
      resetOffset(key);
      return options[0]?.at;
    }
    const picker = get(key + "-offset");
    const minute = zone.value + " " + date + " " + time;
    if (picker.dataset.minute !== minute) {
      picker.dataset.minute = minute;
      picker.replaceChildren(new Option(t("Choose an offset", "Choisir le décalage"), ""));
      for (const { label, at } of options) picker.add(new Option(label, String(at)));
    }
    picker.parentElement.hidden = false;
    return picker.value ? Number(picker.value) : null;
  }

  function clearResult() {
    selection = limits = null;
    selected = 0;
    get("result").hidden = get("issue").hidden = true;
    for (const id of ["issue", "count", "index", "reading", "stats", "notes", "left", "right"]) set(id, "");
    slider.value = slider.max = "0";
    slider.removeAttribute("aria-valuetext");
    get("point").removeAttribute("style");
    get("marker").removeAttribute("style");
    canvas.width = 0;
  }

  function warn(text) {
    get("issue").hidden = false;
    set("issue", text);
  }
  function update() {
    if (!report) return;
    clearResult();
    validBounds = complete();
    const dates = from.value + (from.value === to.value ? "" : " – " + to.value);
    const times = startTime.value || endTime.value ? " · " + (startTime.value || "00:00") + " – " + (endTime.value || "23:59") : "";
    set("active", validBounds && from.value <= to.value ? dates + times : "");
    try {
      if (!validBounds || from.value > to.value) {
        resetOffset("start");
        resetOffset("end");
        get("clock").open = true;
        return warn(t("Choose dates in the file and complete each time.", "Choisissez des dates du fichier et complétez les heures."));
      }
      const start = boundary("start", from.value);
      const end = boundary("end", to.value);
      if (start === undefined || end === undefined) {
        get("clock").open = true;
        return warn(t("That minute does not exist in this time zone.", "Cette minute n’existe pas dans ce fuseau."));
      }
      if (start === null || end === null) {
        get("clock").open = true;
        return warn(t("A clock time occurs twice. Choose its UTC offset.", "Cette heure se répète. Choisissez son décalage UTC."));
      }
      if (!get("start-offset").parentElement.hidden || !get("end-offset").parentElement.hidden) {
        const local = at => {
          const { time, offset } = timeline.local(at);
          return time.slice(0, 16).replace("T", " ") + " UTC" + offset;
        };
        set("active", local(start) + " – " + local(end - 1));
      }
      if (view.value !== "raw") return displayTrend(start, end);
      selection = OuraPulse.select(report, start, end);
      const { rows, copies, repeated } = selection;
      if (!rows.length) return set("count", t("No readings in this range.", "Aucun relevé dans cette période."));
      let low = Infinity, high = -Infinity;
      for (const { bpm } of rows) {
        low = Math.min(low, bpm);
        high = Math.max(high, bpm);
      }
      limits = { low, high };
      set("count", plural(rows.length) + " · " + (low === high ? low : low + " – " + high) + " bpm");
      const notes = [];
      if (copies) notes.push(t("Copies removed", "Copies retirées") + " · " + count(copies) + ".");
      if (repeated) notes.push(t(
        "Times with several readings (amber dots)", "Instants avec plusieurs relevés (points ambre)",
      ) + " · " + count(repeated) + ".");
      set("notes", notes.join(" "));
      get("result").hidden = false;
      slider.max = String(rows.length - 1);
      slider.disabled = rows.length === 1;
      const left = timeline.local(rows[0].at), right = timeline.local(rows.at(-1).at);
      const label = ({ time, offset }) => (from.value === to.value ? time.slice(11) : time.replace("T", " "))
        + (left.offset === right.offset ? "" : " UTC" + offset);
      set("left", label(left));
      set("right", rows[0].at === rows.at(-1).at ? "" : label(right));
      position(rows.length - 1);
      draw();
    } catch (error) {
      clearResult();
      warn(issue(error));
    }
  }

  // Position each dot by elapsed time, including both sides of a repeated hour.
  // The slider, on the other hand, visits every sample exactly once.
  function x(row, index) {
    const rows = selection.rows;
    if (selection.unit) return rows.length > 1 ? .03 + .94 * index / (rows.length - 1) : .5;
    const span = rows.at(-1).at - rows[0].at;
    return span ? .03 + .94 * ((row.at - rows[0].at) / span) : .5;
  }
  function y(row) {
    return limits.high === limits.low ? .5 : .91 - .82 * (row.bpm - limits.low) / (limits.high - limits.low);
  }
  function draw() {
    if (!selection?.rows.length || !limits) return;
    const { width, height } = canvas.getBoundingClientRect();
    if (width < 1 || height < 1) return;
    const scale = Math.min(devicePixelRatio || 1, 3);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    ctx.fillStyle = "#43575e";
    for (const level of [.09, .5, .91]) ctx.fillRect(.03 * width, level * height, .94 * width, .6);
    const rows = selection.rows;
    const size = rows.length > 2400 ? 2 : rows.length > 240 ? 3 : 5;
    // Draw shared instants last so even a dense patch of data retains the cue.
    for (const shared of [false, true]) {
      if (shared && (selection.unit || !selection.repeated)) break;
      ctx.fillStyle = shared ? "#ffbd77" : "#70dfc6";
      for (const [i, row] of rows.entries()) {
        if (row.bpm == null || Boolean(row.same) !== shared) continue;
        const left = x(row, i) * width, top = y(row) * height;
        if (size === 2) ctx.fillRect(left - 1, top - 1, 2, 2);
        else {
          ctx.beginPath();
          ctx.arc(left, top, size / 2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }
  new ResizeObserver(draw).observe(get("plot"));

  function position(index) {
    if (!selection?.rows.length) return;
    const rows = selection.rows;
    selected = Math.max(0, Math.min(rows.length - 1, index));
    const row = rows[selected];
    const output = get("reading");
    set("index", count(selected + 1) + " / " + count(rows.length));
    slider.value = String(selected);
    let description;
    if (selection.unit) {
      const daily = selection.unit === "day";
      const when = period(row);
      const marker = row.bpm == null ? t("No usable reading", "Aucun relevé utilisable")
        : t("Mean ", "Moyenne ") + rate(row.bpm) + " bpm";
      const info = [];
      if (!daily) info.push(row.days + "/" + row.size + t(" days", " jours"));
      if (row.readings) {
        info.push(plural(row.readings));
        if (row.readings > 1) {
          info.push((daily ? t("Median ", "Médiane ") : t("Median of daily means ", "Médiane des moyennes quotidiennes ")) + rate(row.median) + " bpm");
          info.push(t("Low ", "Min. ") + row.low + t(" · High ", " · Max. ") + row.high + " bpm");
        }
      }
      if (row.conflicts) info.push(t("Conflicts", "Conflits") + " · " + count(row.conflicts));
      description = [marker, when, ...info].join(" · ");
      output.replaceChildren(node("strong", marker), node("span", row.from));
      if (row.to !== row.from) output.append(" – ", node("span", row.to));
      get("stats").replaceChildren(...info.flatMap((text, i) => [i ? " · " : "", node("span", text)]));
    } else {
      const local = timeline.local(row.at);
      const when = local.time.replace("T", " ") + " UTC" + local.offset;
      const source = row.source + (row.same ? t(" · shared time", " · heure commune") : "");
      const label = row.bpm + " bpm · " + source;
      output.replaceChildren(node("strong", label), local.time.replace("T", " ") + " ", node("span", "UTC" + local.offset));
      description = when + " · " + label;
    }
    slider.setAttribute("aria-valuetext", count(selected + 1) + " / " + count(rows.length) + " · " + description);
    get("prev").disabled = selected === 0;
    get("next").disabled = selected === rows.length - 1;
    get("marker").style.left = get("point").style.left = x(row, selected) * 100 + "%";
    get("point").hidden = row.bpm == null;
    if (row.bpm != null) get("point").style.top = y(row) * 100 + "%";
  }

  canvas.onclick = event => {
    if (!selection?.rows.length) return;
    const box = canvas.getBoundingClientRect();
    if (selection.unit) {
      const fraction = ((event.clientX - box.left) / box.width - .03) / .94;
      return position(Math.round(fraction * (selection.rows.length - 1)));
    }
    let best = Infinity, nearest = 0;
    for (const [i, row] of selection.rows.entries()) {
      const dx = event.clientX - box.left - x(row, i) * box.width;
      const dy = event.clientY - box.top - y(row) * box.height;
      const distance = dx * dx + dy * dy;
      if (distance < best) {
        best = distance;
        nearest = i;
      }
    }
    position(nearest);
  };
  slider.oninput = () => position(Number(slider.value));
  get("prev").onclick = () => position(selected - 1);
  get("next").onclick = () => position(selected + 1);
  get("latest").onclick = () => recent(1);
  get("week").onclick = () => recent(7);
  get("month").onclick = () => recent(30);
  get("quarter").onclick = () => recent(90);
  view.onchange = () => { changeView(); update(); };
  get("whole").onclick = () => {
    resetTimes();
    update();
    get("clock").querySelector("summary").focus();
  };
  function editBounds() {
    recentDays = 0;
    update();
  }
  // An unfinished time can change validity without firing an input event.
  function checkBounds() {
    if (complete() !== validBounds) editBounds();
  }
  for (const input of bounds) {
    input.oninput = editBounds;
    input.onkeyup = input.onblur = checkBounds;
  }
  for (const key of ["start", "end"]) get(key + "-offset").onchange = update;

  zone.onchange = () => {
    if (!report) return;
    try {
      setZone();
      if (recentDays) recent(recentDays);
      else update();
    } catch (error) {
      clearResult();
      warn(issue(error));
    }
  };
  function save(separator) {
    checkBounds();
    if (!selection?.rows.length) return;
    const content = selection.unit ? OuraPulse.trendCsv(selection, separator) : OuraPulse.csv(selection.rows, timeline, separator);
    const suffix = selection.unit ? "-awake-" + selection.unit : "";
    download(new Blob([content], { type: "text/csv;charset=utf-8" }), "oura-heart-rate" + suffix + ".csv");
  }
  get("csv").onclick = () => save(",");
  get("semi").onclick = () => save(";");

  return annualFilePicker({
    get, t, address, read, display, issue,
    clear() {
      report = timeline = null;
      recentDays = 0;
      clearResult();
      resetTimes();
      resetOffset("start");
      resetOffset("end");
      zone.replaceChildren();
      for (const input of [from, to]) {
        input.value = "";
        input.removeAttribute("min");
        input.removeAttribute("max");
      }
      set("active", "");
      set("percent", "");
      view.value = "raw";
      changeView();
    },
  });
};
