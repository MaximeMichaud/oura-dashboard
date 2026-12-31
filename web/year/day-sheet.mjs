// Join only on Oura's day field. A night is optional, and activity always
// keeps its own date, even across New Year or a gap between recorded nights.
export const DaySheet = (() => {
  const files = {
    sleepScore: "dailysleep.csv",
    readiness: "dailyreadiness.csv",
    steps: "dailyactivity.csv",
    stress: "dailystress.csv",
    spo2: "dailyspo2.csv",
  };
  const keys = ["sleepScore", "readiness", "activityScore", "steps"];
  const dailyKeys = [...keys, "burn", "temp", "stress", "recovery", "spo2"];
  const sleepFile = "sleepmodel.csv";
  const nightly = ["sleep", "deep", "light", "rem", "hrv", "low", "bed", "wake"];
  const columns = {
    sleepScore: "sleep_score", readiness: "readiness_score", activityScore: "activity_score", steps: "steps", burn: "active_calories",
    temp: "temperature_deviation_c",
    stress: "stress_high_seconds", recovery: "recovery_high_seconds", spo2: "spo2_average_percent",
    sleep: "sleep_seconds", inBed: "time_in_bed_seconds", deep: "deep_seconds", light: "light_seconds", rem: "rem_seconds",
    hrv: "hrv_ms", low: "lowest_hr_bpm", avgHr: "average_hr_bpm", bed: "bedtime_hh_mm", wake: "wake_time_hh_mm",
  };
  const error = (code) => Object.assign(new Error("Could not read the daily export."), { code });

  async function open(selection, archive, includeNights, { includeStress, includeOxygen } = {}) {
    if (selection.length === 1 && await archive?.looksLikeZip(selection[0])) {
      try {
        const files = await archive.dayFiles(selection[0], includeNights, { includeStress, includeOxygen });
        if (!files.size) throw error("EMPTY");
        return { members: files, zip: true };
      } catch (e) {
        if (["AMBIGUOUS", "HEALTH_CONNECT", "UNREADABLE"].includes(e.code)) throw e;
        throw error(e.code === "EMPTY" ? "EMPTY" : "ZIP");
      }
    }
    const found = new Map();
    const allowed = Object.values(files);
    if (includeNights) allowed.push(sleepFile);
    if (!selection.length) throw error("SELECTION");
    for (const file of selection) {
      const name = archive ? archive.csvName(file.name) : file.name.toLowerCase();
      if (!allowed.includes(name)) throw error("SELECTION");
      if ((!includeStress && name === files.stress) || (!includeOxygen && name === files.spo2)) throw error("OPTION");
      if (found.has(name)) throw Object.assign(error("AMBIGUOUS"), { duplicate: name });
      found.set(name, () => file);
    }
    return { members: found, zip: false };
  }

  async function read(selection, archive, records, signal, {
    excluded = [], includeNights = false, includeBurn = false, includeTemperature = false,
    includeStress = false, includeOxygen = false, allowPartial = false,
  } = {}) {
    const { members: sources, zip } = await open(selection, archive, includeNights, { includeStress, includeOxygen });
    if (signal?.aborted) return null;
    const series = {}, unreadable = [];
    const canExclude = allowPartial && sources.size > 1;
    let first, last, nights, damaged;
    let nightKeys = [];
    if (includeNights) {
      if (!sources.has(sleepFile)) throw error("MISSING_SLEEP");
      let blob, report;
      try {
        blob = await sources.get(sleepFile)();
      } catch (e) {
        if (e.code === "UNREADABLE") throw e;
        throw error(e.code === "DAMAGED_MEMBER" ? "DAMAGED_SLEEP" : "ZIP");
      }
      if (signal?.aborted) return null;
      try {
        // The report reader already handles duplicate sessions, invalid clocks
        // and missing stages. No per-sample timeline or CSV provenance here.
        report = await records.read(blob, undefined, { membershipOnly: true, clockContext: true, sessionDates: true });
        if (report.source !== "membership") throw error("NIGHTS");
      } catch (e) {
        if (e.code === "UNREADABLE") throw e;
        throw error(["NO_MAIN_SLEEP", "NIGHT_CONFLICT", "SHIFTED_ROWS"].includes(e.code) ? e.code : "NIGHTS");
      }
      if (signal?.aborted) return null;
      nights = { skipped: report.skipped, hiddenClocks: report.hiddenClocks };
      if (report.unread) nights.unread = report.unread;
      if (report.offsetChanges) nights.offsetChanges = report.offsetChanges;
      if (report.extraSleeps) nights.extraSleeps = report.extraSleeps;
      if (report.otherEndDates) nights.otherEndDates = report.otherEndDates;
      first = report.nights[0].day;
      last = report.nights.at(-1).day;
      const extra = ["avgHr", "inBed"].filter(key => report.unread?.[key] || report.nights.some(row => row[key] != null));
      nightKeys = [...nightly, ...extra];
      for (const key of nightKeys) series[key] = { values: new Map() };
      for (const row of report.nights) {
        for (const key of nightKeys) if (row[key] != null) series[key].values.set(row.day, row[key]);
      }
    }
    for (const [kind, name] of Object.entries(files)) {
      if (!sources.has(name) || excluded.includes(name)) continue;
      if (signal?.aborted) return null;
      // A damaged daily member can be left out in full. Never recover from
      // an ambiguous directory, a changed file or an unknown read error.
      let blob, data;
      try {
        blob = await sources.get(name)();
      } catch (e) {
        if (e.code === "UNREADABLE") throw e;
        if (e.code !== "DAMAGED_MEMBER") throw error("ZIP");
        if (!canExclude) throw e;
        damaged = e;
        unreadable.push(kind);
        continue;
      }
      if (signal?.aborted) return null;
      try {
        data = await records.dayTable(blob, kind, { includeBurn, includeTemperature });
      } catch {
        if (!canExclude) throw error(kind);
        unreadable.push(kind);
        continue;
      }
      Object.assign(series, data.series);
      for (const day of data.days) {
        if (!first || day < first) first = day;
        if (!last || day > last) last = day;
      }
    }
    if (signal?.aborted) return null;
    if (unreadable.length && !Object.values(series).some(item => item.values.size)) throw damaged ?? error(unreadable[0]);
    if (!first) throw error("DATES");
    return {
      separate: !zip && sources.size > 1,
      series, bounds: [first, last], excluded: [...excluded, ...unreadable.map(kind => files[kind])],
      nights, keys: [...keys, ...(includeBurn ? ["burn"] : []), ...(includeTemperature ? ["temp"] : []),
        ...(includeStress ? ["stress", "recovery"] : []), ...(includeOxygen ? ["spo2"] : []), ...nightKeys],
    };
  }

  const iso = (time) => new Date(time).toISOString().slice(0, 10);
  function select({ bounds, series, keys: available }, first, last, wanted = available) {
    if (!first || !last || first < bounds[0] || first > last || last > bounds[1]) return null;
    const start = Date.parse(first), end = Date.parse(last);
    if (!Number.isFinite(start) || !Number.isFinite(end) || iso(start) !== first || iso(end) !== last) return null;
    // Always keep the same order, including when a column is reselected.
    const keys = available.filter((key) => wanted.includes(key));
    const rows = [];
    const counts = keys.map(() => 0);
    let withData = 0;
    for (let time = start; time <= end; time += 86400000) {
      const day = iso(time);
      const row = { day };
      let measured = false;
      keys.forEach((key, i) => {
        const value = series[key]?.values.get(day);
        if (value == null) return;
        row[key] = value;
        counts[i]++;
        measured = true;
      });
      if (measured) withData++;
      rows.push(row);
    }
    return { source: "oura", rows, keys, counts, withData };
  }

  function value(key, n, delimiter) {
    if (n == null) return "";
    if (key === "bed" || key === "wake")
      return [Math.floor(n / 60), n % 60].map((part) => String(part).padStart(2, "0")).join(":");
    return delimiter === ";" ? String(n).replace(".", ",") : String(n);
  }

  function csv({ rows, keys }, delimiter) {
    const lines = [["day", ...keys.map((key) => columns[key])].join(delimiter)];
    for (const row of rows) lines.push([row.day, ...keys.map((key) => value(key, row[key], delimiter))].join(delimiter));
    return lines.join("\n") + "\n";
  }

  // Intervals.icu Wellness CSV takes a date and case-sensitive fields.
  // Export one reading at a time so the user can target a gap in just that field.
  const wellnessFields = { hrv: "hrv", low: "restingHR", avgHr: "avgSleepingHR", sleep: "sleepSecs" };
  function wellness(plan, key) {
    if (!Object.hasOwn(wellnessFields, key) || !plan?.keys.includes(key)) return null;
    const field = wellnessFields[key];
    const lines = ["date," + field];
    let fractional = 0;
    for (const row of plan.rows) {
      const reading = row[key];
      if (!Number.isFinite(reading) || reading <= 0) continue;
      if ((key === "low" || key === "sleep") && !Number.isInteger(reading)) {
        fractional++;
        continue;
      }
      lines.push(row.day + "," + reading);
    }
    return { field, count: lines.length - 1, fractional, lines };
  }

  // Keep Oura's date for each series. A missing score makes that date
  // ineligible for a triple crown, even if both other scores are high.
  function totals(plan, crowns) {
    if (!plan) return [];
    const items = [];
    for (const key of ["sleep", "steps", "burn", "triple"]) {
      const triple = key === "triple";
      if (!(triple ? crowns.keys : [key]).every(k => plan.keys.includes(k))) continue;
      let count = 0, total = 0, last;
      for (const row of plan.rows) {
        if (triple) {
          if (!crowns.keys.every(k => row[k] != null)) continue;
          if (crowns.keys.every(k => crowns.earned(row[k]))) total++;
        } else {
          if (row[key] == null) continue;
          total += row[key];
        }
        last = row.day;
        count++;
      }
      if (count && Number.isSafeInteger(total)) items.push({ key, count, total, last });
    }
    return items;
  }

  // Oura dates have no time zone. Keep each zone's own denominator, even
  // when both columns came from the same row of dailystress.csv.
  function stressByDayType(plan) {
    const result = [];
    const group = () => ({ days: 0, count: 0, total: 0 });
    for (const key of ["stress", "recovery"]) {
      if (!plan?.keys.includes(key)) continue;
      const weekdays = group(), weekends = group();
      for (const row of plan.rows) {
        const day = new Date(row.day).getUTCDay();
        const part = day === 0 || day === 6 ? weekends : weekdays;
        part.days++;
        if (row[key] == null) continue;
        part.count++;
        part.total += row[key];
      }
      if (weekdays.count || weekends.count) result.push({ key, weekdays, weekends });
    }
    return result;
  }

  return { files, keys, dailyKeys, open, read, select, csv, value, totals, stressByDayType, wellness };
})();

export const nonWearScores = (count, t) => t(
  "Activity scores kept on dates with at least 24 hours of non-wear · ",
  "Scores d’activité conservés les jours avec au moins 24 h de non-port · ",
) + count;

export const dailyFileProblem = ({ code, duplicate, message }, t, format) => {
  if (code === "HEALTH_CONNECT") return yearFileMessage(message, t(false, true));
  if (code === "UNREADABLE") return t(
    "This file is no longer readable. Check that it is available and choose it again.",
    "Ce fichier n’est plus lisible. Vérifiez qu’il est disponible et choisissez-le de nouveau.",
  );
  if (code === "DAMAGED_MEMBER") return t(
    "A file inside this ZIP is damaged. Download the ZIP again from Oura Membership Hub.",
    "Un fichier du ZIP est endommagé. Téléchargez de nouveau le ZIP depuis l’espace membres Oura.",
  );
  if (code === "OPTION") return t(
    "Before opening dailystress.csv or dailyspo2.csv, check its option above or leave that file out.",
    "Avant d’ouvrir dailystress.csv ou dailyspo2.csv, cochez la case correspondante ou retirez ce fichier.",
  );
  if (code === "EMPTY") return t(
    "No daily files found in this ZIP for these options. Look for dailysleep.csv, dailyreadiness.csv or dailyactivity.csv in App Data, or select stress or SpO₂ before opening the ZIP.",
    "Aucun fichier quotidien reconnu dans ce ZIP avec ces options. Cherchez dailysleep.csv, dailyreadiness.csv ou dailyactivity.csv dans App Data, ou cochez le stress ou la SpO₂ avant l’ouverture.",
  );
  const file = DaySheet.files[code];
  if (file) return t(
    "Could not read " + file + ". Check the headers or select the other daily CSVs together.",
    "Lecture impossible de " + file + ". Vérifiez les en-têtes ou sélectionnez ensemble les autres CSV quotidiens.",
  );
  if (code === "AMBIGUOUS") return format().csvConflict(duplicate);
  if (code === "ZIP") return t(
    "Could not open this ZIP. Extract it first, then select the daily CSVs listed above.",
    "Lecture du ZIP impossible. Décompressez-le et choisissez les CSV quotidiens indiqués.",
  );
  if (code === "DATES") return t(
    "No usable dates. Use the original daily CSVs with dates in YYYY-MM-DD format.",
    "Aucune date lisible. Utilisez les CSV quotidiens d’origine avec des dates au format AAAA-MM-JJ.",
  );
  return t(
    "Choose one Oura ZIP or the original daily CSVs. Leave sleepmodel.csv out unless you check Add nights.",
    "Choisissez un ZIP Oura ou les CSV quotidiens d’origine. Pour inclure sleepmodel.csv, cochez d’abord Ajouter les nuits.",
  );
};

// Both tools ask before displaying a subset of the requested files. The
// question contains only known CSV names and belongs to this particular read.
export const confirmDailyFiles = (get, node, t, excluded, signal) => new Promise(resolve => {
  const box = get("partial");
  const question = node("p", t(
    "Could not read " + excluded.join(", ") + ". Open the other files without these readings?",
    "Lecture impossible de " + excluded.join(", ") + ". Ouvrir les autres fichiers sans ces mesures ?",
  ));
  question.tabIndex = -1;
  const accept = node("button", t("Open readable files", "Ouvrir les fichiers lisibles"));
  const cancel = node("button", t("Cancel", "Annuler"));
  accept.className = "primary";
  cancel.className = "secondary";
  function finish(choice) {
    signal.removeEventListener("abort", stop);
    window.removeEventListener("pagehide", stop);
    box.hidden = true;
    box.replaceChildren();
    resolve(choice);
  }
  const stop = () => finish(false);
  cancel.onclick = stop;
  accept.onclick = () => finish(true);
  signal.addEventListener("abort", stop, { once: true });
  window.addEventListener("pagehide", stop, { once: true });
  box.replaceChildren(question, accept, cancel);
  box.hidden = false;
  get("progress").hidden = true;
  question.focus({ preventScroll: true });
  question.scrollIntoView({ block: "nearest" });
});

// Only this dialog owns the joined days. Closing it also invalidates any unfinished read.
export const daySheetPicker = ({ el, node, t, address, download, format, openSteps, openCrowns, showPoster }) => {
  const get = (id) => el("days-" + id);
  const dialog = get("dialog");
  const refreshLinks = emptyToolLinks(get, t, address);
  const first = get("first"), last = get("last");
  const pageSize = 7;
  let task, data, plan, page, syncMonth, cardYear;
  const labels = () => ({
    ...format().metricLabels,
    sleepScore: t("Sleep score", "Score de sommeil"),
    readiness: t("Readiness", "Préparation"),
    activityScore: t("Activity", "Activité"),
    steps: t("Steps", "Pas"),
    burn: t("Active calories", "Calories actives"),
    temp: t("Temperature deviation (°C)", "Écart de température (°C)"),
    stress: t("High stress (s)", "Stress élevé (s)"),
    recovery: t("High recovery (s)", "Récupération élevée (s)"),
    spo2: t("Average overnight SpO₂ (%)", "SpO₂ moyenne de la nuit (%)"),
  });

  function focus(control) {
    control.focus({ preventScroll: true });
    control.scrollIntoView({ block: "nearest" });
  }

  const optionsById = {
    sleep: "includeNights", burn: "includeBurn", temp: "includeTemperature", stress: "includeStress", spo2: "includeOxygen",
  };
  function setOptions(selected = {}) {
    for (const [id, name] of Object.entries(optionsById)) get(id).checked = !!selected[name];
  }

  function reset(year = null) {
    task?.abort();
    refreshLinks();
    cardYear = year;
    get("intro").hidden = !!year;
    get("card-year").hidden = !year;
    get("card-year").textContent = year ? year + t(
      " · Use the same Oura export for sleep, steps and triple crowns. This table reads its own files.",
      " · Utilisez le même export Oura pour le sommeil, les pas et les triples couronnes. Ce tableau relit les fichiers."
    ) : "";
    task = data = plan = null;
    dialog.classList.remove("dragging");
    get("count").classList.remove("error");
    get("start").hidden = false;
    get("excluded").hidden = true;
    get("excluded").textContent = "";
    get("progress").hidden = get("data").hidden = get("error").hidden = true;
    get("save").disabled = true;
    review(null);
    get("picker").value = "";
    setOptions();
    get("step-totals").hidden = get("crowns").hidden = true;
    showTotals(null);
    get("sleep-sum").hidden = true;
    get("sleep-sum").textContent = "";
    get("units").hidden = true;
    get("format").value = "xlsx";
    get("month").replaceChildren();
    get("month").onchange = syncMonth = null;
    get("offsets").hidden = true;
    get("offsets").textContent = "";
    get("limited").textContent = "";
    get("limited").hidden = true;
    for (const input of [first, last]) input.value = input.min = input.max = "";
    for (const id of ["table", "page", "count", "totals", "issues", "error"]) get(id).replaceChildren();
    for (const info of dialog.querySelectorAll("details")) info.open = false;
  }

  function nightProblem(code) {
    const nightErrors = {
      MISSING_SLEEP: t("No sleepmodel.csv found.", "Le fichier sleepmodel.csv est absent."),
      DAMAGED_SLEEP: t("The sleepmodel.csv file is damaged.", "Le fichier sleepmodel.csv est endommagé."),
      NIGHT_CONFLICT: t("Two versions of a night disagree.", "Deux versions d’une nuit se contredisent."),
      NO_MAIN_SLEEP: t("No main sleep with a usable duration.", "Aucune nuit principale avec une durée utilisable."),
      SHIFTED_ROWS: t("The sleep rows don’t match the header.", "Les lignes de sommeil ne correspondent pas à l’en-tête."),
      NIGHTS: t("Could not read the original Oura sleep CSV.", "Le CSV de sommeil Oura est illisible."),
    };
    if (!nightErrors[code]) return null;
    return nightErrors[code] + t(
      " “Add nights” is now unchecked. Open the ZIP again or select just the daily CSVs.",
      " La case « Ajouter les nuits » est décochée. Rouvrez le ZIP ou sélectionnez les CSV quotidiens seuls.",
    );
  }

  function issues() {
    const names = labels();
    const notes = [];
    const extras = data.nights?.extraSleeps;
    if (extras?.main.size) notes.push(t("Dates with another main sleep left out · ",
      "Dates avec un autre sommeil principal écarté · ") + extras.main.size);
    if (data.nights?.skipped) notes.push(t("Skipped sleep rows · ", "Lignes de sommeil écartées · ") + data.nights.skipped);
    for (const [key, count] of Object.entries(data.nights?.unread ?? {}))
      notes.push(names[key] + t(" · Unconfirmed readings · ", " · Relevés non confirmés · ") + count);
    if (data.nights?.hiddenClocks) notes.push(t(
      "Some times are only available in UTC. Local times left blank.",
      "Certains horaires sont en UTC uniquement. Les heures locales restent vides.",
    ));
    const warnings = [];
    if (data.separate) warnings.push(el("coverage-loose").textContent);
    if (data.excluded.length) warnings.push(
      t("Unreadable files excluded · ", "Fichiers illisibles exclus · ") + data.excluded.join(", "),
    );
    get("excluded").textContent = warnings.join(" ");
    get("excluded").hidden = !warnings.length;
    const offDays = data.series.steps?.offDays ?? data.series.burn?.offDays;
    if (offDays) notes.push(t("Dates with at least 24 hours of non-wear · ", "Dates avec au moins 24 h de non-port · ") + offDays);
    const kept = data.series.activityScore?.unworn?.size;
    if (kept) notes.push(nonWearScores(kept, t));
    const source = { temp: "readiness", recovery: "stress", burn: "steps", activityScore: "steps" };
    for (const key of DaySheet.dailyKeys) {
      if (!data.keys.includes(key)) continue;
      const file = DaySheet.files[source[key] ?? key];
      if (data.excluded.includes(file)) continue;
      const item = data.series[key];
      if (!item) notes.push(names[key] + t(" · column or file absent", " · colonne ou fichier absent"));
      else {
        if (!item.values.size) notes.push(names[key] + t(" · no usable readings", " · aucune mesure utilisable"));
        if (item.skipped) notes.push(names[key] + t(" · discarded readings · ", " · valeurs écartées · ") + item.skipped);
        if (item.conflicts) notes.push(names[key] + t(" · conflicting dates · ", " · dates en conflit · ") + item.conflicts);
      }
    }
    if (offDays && (data.series.steps?.conflicts || data.series.burn?.conflicts)) notes.push(t(
      "A date can count toward both non-wear and conflicting readings.",
      "Une date peut compter à la fois pour le non-port et pour un conflit de valeurs.",
    ));
    if (data.nights) {
      // Count only the selected main sleep for each date, never short sessions or naps.
      const total = data.series.sleep.values.size;
      const absent = [];
      for (const key of data.keys) {
        if (DaySheet.dailyKeys.includes(key)) continue;
        const missing = total - data.series[key].values.size;
        if (missing) absent.push(names[key] + " · " + missing + " / " + total);
      }
      if (absent.length) notes.push(t(
        "Main nights with a missing or unusable reading",
        "Nuits principales avec une mesure absente ou inutilisable",
      ), absent.join("  ·  "));
    }
    get("issues").hidden = !notes.length;
    get("issues").textContent = notes.length ? [t("Across the whole export", "Pour tout l’export"), ...notes].join("\n") : "";
  }

  function display(key, n) {
    if (n == null) return "–";
    if (OuraYear.isDuration(key)) {
      const part = (value) => String(Math.floor(value) % 60).padStart(2, "0");
      return Math.floor(n / 3600) + ":" + part(n / 60) + ":" + part(n);
    }
    const text = DaySheet.value(key, n, t(",", ";"));
    if (key === "burn") return text + " kcal";
    if (key === "temp") return text + " °C";
    if (key === "spo2") return text + " %";
    if (key === "stress" || key === "recovery") return text + " s";
    return text + (key === "hrv" ? " ms" : key === "low" || key === "avgHr" ? " bpm" : "");
  }

  function preview(index) {
    page = index;
    const rows = plan.rows.slice(index, index + pageSize);
    get("page").textContent = t("Rows ", "Lignes ") + (index + 1) + "–" + (index + rows.length) + " / " + plan.rows.length;
    get("back").disabled = !index;
    get("forward").disabled = index + pageSize >= plan.rows.length;
    const names = labels();
    const block = get("table");
    block.classList.toggle("expanded", plan.keys.length > 4);
    block.replaceChildren();
    for (const row of rows) {
      const day = node("div", "");
      day.append(node("time", row.day));
      for (const key of plan.keys) {
        const value = node("span", "");
        value.append(node("small", names[key]), node("b", display(key, row[key])));
        if (key === "bed" || key === "wake") {
          const change = data.nights?.offsetChanges?.get(row.day);
          if (change) value.append(node("small", format().zone(change[key === "bed" ? 0 : 1])));
        }
        day.append(value);
      }
      block.append(day);
    }
  }

  function options() {
    const names = labels();
    const inputs = data.keys.map((key) => {
      const label = node("label", "");
      const box = node("input", "");
      box.type = "checkbox";
      box.autocomplete = "off";
      box.value = key;
      box.checked = true;
      label.append(box, node("span", names[key]), node("strong", ""));
      return label;
    });
    get("totals").replaceChildren(...inputs);
    get("units").hidden = !data.nights;
  }

  const chosenKeys = () => [...get("totals").querySelectorAll("input:checked")].map((box) => box.value);

  // Sum just the selected cells. Other columns can have readings on more dates.
  function showStress(selection) {
    const output = get("averages");
    const groups = DaySheet.stressByDayType(selection);
    get("weekend").hidden = !groups.length;
    output.replaceChildren();
    if (!groups.length) return;
    const fmt = format();
    function line(name, { days, count, total }) {
      if (!days) return node("p", name + t(" · No dates selected", " · Aucune date choisie"));
      const value = count ? SleepTotals.duration(Math.round(total / count), fmt) || "0 s" : t("No readings", "Sans relevé");
      return node("p", [name, value, count + " / " + days].join(" · "));
    }
    for (const { key, weekdays, weekends } of groups) {
      output.append(node("h3", key === "stress" ? t("High stress", "Stress élevé") : t("High recovery", "Récupération élevée")),
        line(t("Monday to Friday", "Lundi au vendredi"), weekdays),
        line(t("Saturday and Sunday", "Samedi et dimanche"), weekends));
    }
  }

  function showTotals(selection) {
    showStress(selection);
    const button = get("poster"), info = get("more-totals");
    button.hidden = info.hidden = true;
    info.textContent = "";
    button.onclick = null;
    const items = DaySheet.totals(selection, CrownCounts);
    showStepSum(selection, items.find(item => item.key === "steps")?.total);
    if (!items.length) return;
    const fmt = format();
    const names = {
      sleep: t("Main sleep", "Sommeil principal"), steps: t("Steps", "Pas"),
      burn: t("Active calories", "Calories actives"), triple: t("Triple crowns", "Triples couronnes"),
    };
    const number = n => n.toLocaleString(t("en-US", "fr-CA"));
    const days = selection.rows.length;
    const rows = items.map(({ key, total, count }) => {
      const unit = key === "sleep" ? t(days === 1 ? "night" : "nights", days === 1 ? "nuit" : "nuits")
        : key === "triple" ? t(days === 1 ? "day with 3 scores" : "days with 3 scores", days === 1 ? "jour avec 3 scores" : "jours avec 3 scores")
        : t(days === 1 ? "day" : "days", days === 1 ? "jour" : "jours");
      const value = key === "sleep" ? SleepTotals.duration(total, fmt) : number(total) + (key === "burn" ? " kcal" : "");
      const coverage = number(count) + " / " + number(days) + " " + unit;
      return { key, label: names[key], value, coverage, ratio: count / days };
    });
    // The sleep and step summaries above also give per-night and daily means.
    const extras = rows.filter(r => r.key === "triple" || r.key === "burn");
    const describe = r => [r.label, r.value, r.coverage].join(" · ");
    const details = extras.map(describe);
    for (const item of items) {
      if (item.last === last.value) continue;
      const label = item.key === "triple" ? t("All 3 scores", "3 scores réunis") : names[item.key];
      details.push(label + t(" · Last reading ", " · Dernier relevé ") + fmt.date(item.last, true));
    }
    info.textContent = details.join("\n");
    info.hidden = !details.length;
    if (rows.length < 2) return;
    button.hidden = false;
    const dates = fmt.span(first.value, last.value, true);
    button.onclick = () => showPoster("days", {
      dates, rows, description: [dates, ...rows.map(describe)].join(". "),
      caution: get("excluded").textContent,
    });
  }

  function showStepSum(plan, sum) {
    const output = get("step-sum");
    output.hidden = true;
    output.textContent = "";
    if (!plan?.keys.includes("steps")) return;
    const count = plan.counts[plan.keys.indexOf("steps")];
    const number = n => n.toLocaleString(t("en-US", "fr-CA"));
    if (!count) {
      output.textContent = t("No step readings", "Aucun relevé de pas") + " · 0 / " +
        number(plan.rows.length) + (plan.rows.length === 1 ? t(" day", " jour") : t(" days", " jours"));
      output.hidden = false;
      return;
    }
    output.textContent = Number.isSafeInteger(sum)
      ? [
          number(sum) + t(sum === 1 ? " step" : " steps", " pas"),
          number(count) + " / " + number(plan.rows.length) +
            (plan.rows.length === 1 ? t(" day recorded", " jour mesuré") : t(" days recorded", " jours mesurés")),
          number(Math.round(sum / count)) + t(" per recorded day", " par jour mesuré"),
        ].join(" · ")
      : t("The step total is too large to add exactly.", "Le total des pas est trop grand pour un calcul exact.");
    output.hidden = false;
  }

  function review(selection) {
    const picker = get("reading");
    const container = get("wellness");
    const details = get("readings");
    details.hidden = get("inspect").hidden = true;
    get("inspect").setAttribute("aria-expanded", "false");
    details.textContent = "";
    const output = get("review");
    const button = get("copy-csv");
    button.disabled = true;
    output.textContent = "";
    container.hidden = !data?.nights;
    const checked = selection?.keys ?? (data ? chosenKeys() : []);
    for (const option of picker.options) {
      if (!option.value) continue;
      option.disabled = !data?.series[option.value]?.values.size || !checked.includes(option.value);
      if (option.disabled && option.selected) picker.value = "";
    }
    if (container.hidden) {
      picker.value = "";
      return;
    }
    if (!selection) {
      output.textContent = t("Check the dates above.", "Vérifiez les dates ci-dessus.");
      return;
    }
    const exportable = DaySheet.wellness(selection, picker.value);
    if (!exportable) {
      if ([...picker.options].every(option => !option.value || option.disabled))
        output.textContent = t("Check a sleep, HRV or heart rate column with readings above.",
          "Cochez ci-dessus une colonne de sommeil, de VFC ou de pouls avec des relevés.");
      return;
    }
    const { count, lines, fractional } = exportable;
    const preview = [t("Dates included · ", "Dates retenues · ") + count + " / " + selection.rows.length];
    if (exportable.field === "restingHR") preview.push(t("Resting HR here uses the lowest heart rate during sleep.",
      "Le champ restingHR reçoit le pouls minimum de la nuit."));
    // Only flag dates that will actually go into this one-column export.
    const { extraSleeps, otherEndDates } = data.nights;
    const annotated = [];
    let more = 0, naps = 0, ends = 0;
    for (const line of lines.slice(1)) {
      const day = line.slice(0, 10);
      const flags = [];
      if (extraSleeps?.main.has(day)) {
        more++;
        flags.push(t("Other main sleep", "Autre sommeil principal"));
      }
      if (extraSleeps?.nap.has(day)) {
        naps++;
        flags.push(t("Nap", "Sieste"));
      }
      if (otherEndDates?.has(day)) {
        ends++;
        flags.push(t("Ended on ", "Fin le ") + otherEndDates.get(day));
      }
      annotated.push([line, ...flags].join(" · "));
    }
    if (more) preview.push(t("Dates excluding another main sleep · ", "Dates avec un autre sommeil principal écarté · ") + more);
    if (naps) preview.push(t("Dates excluding naps · ", "Dates avec sieste écartée · ") + naps);
    if (ends) preview.push(t("Dates different from wake date · ", "Dates distinctes du réveil · ") + ends);
    if (count) {
      get("inspect").hidden = false;
      details.textContent = [lines[0], ...annotated].join("\n");
    }
    if (fractional) preview.push(t("Fractional readings skipped · ", "Valeurs non entières écartées · ") + fractional);
    if (count) preview.push(lines[0], lines[1]);
    if (count > 2) preview.push("…");
    if (count > 1) preview.push(lines.at(-1));
    output.textContent = preview.join("\n");
    button.disabled = count === 0;
    return exportable;
  }

  function update() {
    if (!data) return;
    const preset = syncMonth() && get("month").value;
    const limited = get("limited");
    limited.hidden = !preset || (preset.length === 4
      ? first.value === preset + "-01-01" && last.value === preset + "-12-31"
      : first.value.endsWith("-01") && last.value === SleepLog.monthDates(preset)[1]);
    limited.textContent = limited.hidden ? "" : t("Date range limited by files", "Période limitée par les fichiers") + " · " +
      format().span(first.value, last.value, true);
    const wanted = chosenKeys();
    plan = DaySheet.select(data, first.value, last.value, wanted);
    const valid = Boolean(plan?.withData);
    get("save").disabled = !valid;
    get("count").classList.toggle("error", !valid);
    get("table").replaceChildren();
    get("columns").hidden = !plan;
    get("sample").hidden = !plan?.keys.length;
    const offsets = format().offsetNote(data.nights?.offsetChanges, plan);
    get("offsets").hidden = !offsets;
    get("offsets").textContent = offsets;
    showTotals(plan);
    const summary = SleepTotals.selection(plan, first.value, last.value, format());
    get("sleep-sum").textContent = summary;
    get("sleep-sum").hidden = !summary;
    if (!plan) {
      get("count").textContent = t("Choose dates in order within ", "Choisissez des dates dans l’ordre, entre le ") +
        data.bounds.join(t(" to ", " et le ")) + ".";
      review(null);
      return;
    }
    const { rows, withData } = plan;
    get("count").textContent = !wanted.length
      ? t("Choose at least one column.", "Choisissez au moins une colonne.")
      : withData ? t("Days with any selected reading · ", "Jours avec au moins une mesure choisie · ") + withData + " / " + rows.length
      : t("No readings on these dates.", "Aucune mesure à ces dates.");
    // Keep the checkbox and its keyboard focus. Show counts even for columns left out.
    for (const [i, stat] of get("totals").querySelectorAll("strong").entries()) {
      const values = data.series[data.keys[i]]?.values;
      const count = values ? rows.reduce((n, row) => n + Number(values.has(row.day)), 0) : 0;
      stat.textContent = count + t(count === 1 ? " day" : " days", count <= 1 ? " jour" : " jours");
    }
    review(plan);
    if (wanted.length) preview(0);
  }

  function range(days) {
    const [lo, hi] = data.bounds;
    const start = days ? new Date(Date.parse(hi) - (days - 1) * 86400000).toISOString().slice(0, 10) : lo;
    first.value = start > lo ? start : lo;
    last.value = hi;
    update();
  }

  async function load(files, excluded = []) {
    if (!dialog.open || task || data || !files.length) return;
    const next = new AbortController();
    task = next;
    get("start").hidden = get("error").hidden = true;
    get("progress").hidden = false;
    const selected = {};
    for (const [id, name] of Object.entries(optionsById)) selected[name] = get(id).checked;
    try {
      const result = await DaySheet.read(files, OuraArchive, OuraRecords, next.signal, {
        excluded, ...selected, allowPartial: !excluded.length,
      });
      if (!dialog.open || next.signal.aborted) return;
      // The export check already asked about any exclusions it passed to us.
      if (!excluded.length && result.excluded.length) {
        const accept = await confirmDailyFiles(get, node, t, result.excluded, next.signal);
        if (!dialog.open || next.signal.aborted) return;
        if (!accept) {
          reset(cardYear);
          setOptions(selected);
          focus(get("choose"));
          return;
        }
      }
      data = result;
      get("step-totals").hidden = !data.series.steps?.values.size;
      get("crowns").hidden = !CrownCounts.keys.some(key => data.series[key]?.values.size);
      for (const input of [first, last]) [input.min, input.max] = data.bounds;
      const months = new Set();
      for (const { values } of Object.values(data.series))
        for (const day of values.keys()) months.add(day.slice(0, 7));
      syncMonth = exportMonthPicker(get("month"), first, last, months, format(), update, true);
      issues();
      options();
      if (cardYear) {
        const picker = get("month");
        picker.value = String(cardYear);
        if (picker.value) picker.onchange();
        else {
          // Leave both dates empty so a different file cannot silently widen an export.
          update();
          get("count").textContent = t("No readings for ", "Aucune mesure pour ") + cardYear +
            t(". Choose another year or date range.", ". Choisissez une autre année ou d’autres dates.");
        }
      } else range();
      get("data").hidden = false;
      dialog.scrollTop = 0;
      focus(get(get("excluded").hidden ? "count" : "excluded"));
    } catch (error) {
      if (!dialog.open || next.signal.aborted) return;
      const sleepError = nightProblem(error.code);
      reset(cardYear);
      // Only switch to daily files alone when the message tells the reader why.
      if (sleepError) selected.includeNights = false;
      setOptions(selected);
      get("error").textContent = sleepError ?? dailyFileProblem(error, t, format);
      get("error").hidden = false;
      focus(get("error"));
    } finally {
      if (task === next) {
        task = null;
        get("progress").hidden = true;
      }
    }
  }

  get("crowns").onclick = () => { if (data) openCrowns(data); };
  get("step-totals").onclick = () => { if (data?.series.steps?.values.size) openSteps(data.series.steps); };
  get("choose").onclick = () => get("picker").click();
  get("picker").onchange = () => {
    const files = Array.from(get("picker").files);
    get("picker").value = "";
    load(files);
  };
  get("clear").onclick = () => {
    reset();
    dialog.scrollTop = 0;
    focus(get("choose"));
  };
  first.oninput = last.oninput = first.onchange = last.onchange = update;
  get("totals").onchange = update;
  for (const [id, checked] of [["every", true], ["none", false]]) {
    get(id).onclick = () => {
      for (const box of get("totals").querySelectorAll("input")) box.checked = checked;
      update();
    };
  }
  get("week").onclick = () => range(7);
  get("recent").onclick = () => range(30);
  get("all").onclick = () => range();
  get("back").onclick = () => preview(page - pageSize);
  get("forward").onclick = () => preview(page + pageSize);
  get("reading").onchange = update;
  get("inspect").onclick = () => {
    const list = get("readings");
    list.hidden = !list.hidden;
    get("inspect").setAttribute("aria-expanded", String(!list.hidden));
    if (!list.hidden) {
      list.scrollTop = 0;
      focus(list);
    }
  };
  get("copy-csv").onclick = () => {
    if (!data?.nights) return;
    // Recheck the dates and columns on activation, including pending editor changes.
    const result = review(DaySheet.select(data, first.value, last.value, chosenKeys()));
    if (!result?.count) {
      update();
      return;
    }
    const file = new Blob([result.lines.join("\n") + "\n"], { type: "text/csv;charset=utf-8" });
    download(file, "oura-wellness-" + result.field + "-" + first.value + "-" + last.value + ".csv");
  };
  get("save").onclick = () => {
    if (!data) return;
    // Use the current input values even if the date picker has not fired an input event.
    const chosen = DaySheet.select(data, first.value, last.value, chosenKeys());
    if (!chosen?.withData) {
      update();
      focus(get("count"));
      return;
    }
    const withSleep = chosen.keys.some((key) => !DaySheet.dailyKeys.includes(key));
    const name = (withSleep ? "oura-daily-sleep-" : "oura-daily-") + first.value + "-" + last.value;
    const format = get("format").value;
    if (format === "xlsx") {
      const metricLabels = {
        ...labels(),
        readiness: t("Readiness score", "Score de préparation"), activityScore: t("Activity score", "Score d’activité"),
      };
      download(NightWorkbook.file(chosen, { t, metricLabels }, OuraArchive), name + ".xlsx");
    } else {
      const text = DaySheet.csv(chosen, format === "semicolon" ? ";" : ",");
      download(new Blob([text], { type: "text/csv;charset=utf-8" }), name + ".csv");
    }
  };
  dialog.onclose = () => { if (!dialog.open) reset(); };
  return {
    dismiss() {
      reset();
      dialog.close();
    },
    show({ year, includeNights = false } = {}) {
      reset(year);
      get("sleep").checked = !!year || includeNights;
      dialog.showModal();
      dialog.scrollTop = 0;
    },
    accepts: () => dialog.open && !task && !data,
    load,
  };
};
