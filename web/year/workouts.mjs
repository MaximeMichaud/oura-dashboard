// Workouts are individual sessions. A sleep date is never required.
export const Workouts = (() => {
  const required = ["day", "activity", "start_datetime", "end_datetime"];
  function fail(code) {
    throw Object.assign(new Error(), { code });
  }

  function table(text, records) {
    for (const delimiter of [";", ",", "\t"]) {
      const rows = records.csvRows(text, delimiter);
      let columns;
      try {
        columns = rows.next().value?.map(cell => cell.trim().toLowerCase());
      } catch {
        continue;
      }
      if (!columns || !required.every(key => columns.includes(key))) continue;
      const keys = [...required, "id"];
      if (keys.some(key => columns.indexOf(key) !== columns.lastIndexOf(key))) fail("WORKOUT_HEADER");
      return { rows, width: columns.length, positions: keys.map(key => columns.indexOf(key)) };
    }
    fail("WORKOUT_HEADER");
  }

  async function read(files, archive, records, signal) {
    if (files.length !== 1) fail("WORKOUT_FILE");
    const [file] = files;
    const zipped = await archive.looksLikeZip(file);
    if (!zipped && archive.csvName(file.name) !== "workout.csv") fail("WORKOUT_FILE");
    signal?.throwIfAborted();
    const csv = zipped ? await archive.workoutFile(file, signal) : file;
    signal?.throwIfAborted();
    if (csv.size > 64 * 1024 * 1024) fail("WORKOUT_LIMIT");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await csv.arrayBuffer());
    if (text.includes("\0")) fail("WORKOUT_HEADER");
    signal?.throwIfAborted();
    const { rows, width, positions } = table(text, records);
    const ids = new Map(), seen = new Set(), sessions = [];
    let skipped = 0, copies = 0, count = 0;
    for (const row of rows) {
      if (++count > 40000) fail("WORKOUT_LIMIT");
      if (count % 1000 === 0) {
        await new Promise(resolve => setTimeout(resolve, 0));
        signal?.throwIfAborted();
      }
      if (row.length !== width) {
        skipped++;
        continue;
      }
      const [date, activity, startAt, endAt, id] = positions.map(i => row[i]?.trim());
      if (date.toLowerCase() === "day") fail("WORKOUT_HEADER");
      const day = records.isoDay(date);
      const start = records.instant(startAt)?.at, end = records.instant(endAt)?.at;
      // Export Oura activity codes only. Never use the free-text label as a fallback.
      // Subtract integer microseconds so a half-second tie stays a tie.
      const seconds = Math.round((Math.round(end * 1e6) - Math.round(start * 1e6)) / 1e6);
      if (!day || !/^[a-z][a-z0-9_ -]{0,99}$/i.test(activity) || /^null$/i.test(activity) || !(seconds > 0)) {
        skipped++;
        continue;
      }
      const key = [day, activity, start, end].join("/");
      if (id && !/^null$/i.test(id)) {
        if (ids.has(id) && ids.get(id) !== key) fail("WORKOUT_CONFLICT");
        ids.set(id, key);
      }
      if (seen.has(key)) {
        copies++;
        continue;
      }
      seen.add(key);
      sessions.push({ day, activity, start, end, seconds });
    }
    if (!sessions.length) fail("NO_SESSIONS");
    sessions.sort((a, b) => a.day.localeCompare(b.day) || a.start - b.start);
    return { sessions, copies, skipped, isoDay: records.isoDay };
  }

  function select(report, from, to, activity) {
    if (!report.isoDay(from) || !report.isoDay(to) || from > to) fail("WORKOUT_RANGE");
    const sessions = report.sessions.filter(row => row.day >= from && row.day <= to &&
      (!activity || row.activity === activity));
    const days = new Set(sessions.map(row => row.day)).size;
    // Around midnight, sorting by Oura day isn't necessarily sorting by instant.
    const sorted = sessions.slice().sort((a, b) => a.start - b.start);
    const overlap = sorted.some((row, i) => i > 0 && row.start < sorted[i - 1].end);
    const seconds = overlap ? null : sessions.reduce((sum, row) => sum + row.seconds, 0);
    return { sessions, days, overlap, seconds };
  }

  function csv(selection) {
    return "day,activity,duration_seconds\r\n" +
      selection.sessions.map(row => [row.day, row.activity, row.seconds].join(",") + "\r\n").join("");
  }
  return { read, select, csv };
})();


// Keep only selected dates and activity codes in the list and its private CSV.
export const workoutPicker = ({ el, node, t, download, format, address }) => {
  const get = key => el("workouts-" + key);
  const from = get("from"), to = get("to"), type = get("type"), period = get("period");
  const list = get("list"), save = get("csv"), summary = get("summary");
  let report, selection, shown;

  function issue(error) {
    if (error.code === "HEALTH_CONNECT") return yearFileMessage(error.message, t(false, true));
    return {
      WORKOUT_FILE: t("Choose one Oura ZIP or workout.csv.", "Choisissez un ZIP Oura ou workout.csv."),
      NO_WORKOUT: t("No workout.csv in this ZIP. Check App Data in the original export.",
        "Ce ZIP ne contient pas workout.csv. Vérifiez le dossier App Data de l’export d’origine."),
      MANY_WORKOUTS: t("Several workout files. Choose one workout.csv from App Data.",
        "Plusieurs fichiers d’entraînement. Choisissez un seul workout.csv dans App Data."),
      WORKOUT_LIMIT: t("Choose up to 40,000 rows and 64 MiB.", "Limites de 40 000 lignes et 64 Mio."),
      WORKOUT_CONFLICT: t("Conflicting copies of a workout. Choose one original export.",
        "Deux copies d’une séance se contredisent. Choisissez un seul export d’origine."),
      WORKOUT_HEADER: t("Check the columns in workout.csv", "Vérifiez les colonnes de workout.csv") +
        " · day, activity, start_datetime, end_datetime",
      NO_SESSIONS: t("No usable workouts. Check activity codes, dates and UTC offsets.",
        "Aucune séance utilisable. Vérifiez les activités, les dates et les décalages UTC."),
    }[error.code] || t("Could not read this file. Try the original Oura ZIP or workout.csv from App Data.",
      "Lecture impossible. Essayez le ZIP Oura d’origine ou workout.csv dans App Data.");
  }

  const french = new Map(Object.entries({
    cycling: "Vélo", indoor_cycling: "Vélo d’intérieur", outdoor_cycling: "Vélo en extérieur",
    running: "Course à pied", outdoor_running: "Course en extérieur", treadmill: "Tapis de course",
    strength_training: "Musculation", weight_training: "Entraînement avec poids", walking: "Marche",
    hiking: "Randonnée", rowing: "Aviron", swimming: "Natation", skiing: "Ski", cross_country_skiing: "Ski de fond",
    dancing: "Danse", elliptical: "Vélo elliptique", stretching: "Étirements", other: "Autre",
  }));
  const labels = new Map();
  const name = code => labels.get(code);
  const duration = value => [Math.floor(value / 3600), Math.floor(value / 60) % 60, value % 60]
    .map((part, i) => String(part).padStart(i ? 2 : 1, "0")).join(":");

  function more(focus) {
    const rows = selection.sessions;
    const start = shown;
    for (const row of rows.slice(Math.max(0, rows.length - shown - 24), rows.length - shown).reverse()) {
      const line = node("li", "");
      line.append(node("span", format().date(row.day, true)), node("strong", name(row.activity)),
        node("span", duration(row.seconds)));
      list.append(line);
      shown++;
    }
    if (focus && shown > start) {
      list.children[start].tabIndex = -1;
      list.children[start].focus();
    }
    get("more").hidden = shown >= rows.length;
  }

  function shortcuts(counts) {
    if (type.value || counts.size < 2) return;
    const top = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3);
    for (const [code, count] of top) {
      const button = node("button", "");
      const mark = node("i", "");
      mark.style.width = (100 * count / top[0][1]) + "%";
      button.append(node("span", name(code)), node("strong", count), mark);
      button.onclick = () => {
        type.value = code;
        update();
        summary.focus();
      };
      get("bars").append(button);
    }
    get("popular").hidden = false;
  }

  function clearList() {
    list.replaceChildren();
    get("bars").replaceChildren();
    get("popular").hidden = true;
  }

  function update() {
    if (!report) return;
    save.disabled = get("history").hidden = true;
    clearList();
    shown = 0;
    selection = null;
    if (!report.isoDay(from.value) || !report.isoDay(to.value) || from.value > to.value) {
      summary.textContent = t("Check both dates and their order.", "Vérifiez les deux dates et leur ordre.");
      type.disabled = true;
      for (const option of type.options) option.textContent = name(option.value) ?? t("All activities", "Toutes les activités");
      return;
    }
    const all = Workouts.select(report, from.value, to.value);
    const counts = new Map();
    for (const row of all.sessions) counts.set(row.activity, (counts.get(row.activity) ?? 0) + 1);
    shortcuts(counts);
    type.disabled = false;
    for (const option of type.options) {
      const n = option.value ? counts.get(option.value) ?? 0 : all.sessions.length;
      option.textContent = (option.value ? name(option.value) : t("All activities", "Toutes les activités")) + " (" + n + ")";
    }
    selection = type.value ? Workouts.select(report, from.value, to.value, type.value) : all;
    const { sessions, days, seconds, overlap } = selection;
    if (!sessions.length) {
      summary.textContent = t("No workouts for this selection.", "Aucune séance pour cette sélection.");
      return;
    }
    const number = sessions.length;
    const title = number + (number === 1 ? t(" workout", " séance") : t(" workouts", " séances"));
    const dates = days + (days === 1 ? t(" day", " jour") : t(" days", " jours"));
    const time = overlap
      ? t("Workouts overlap. Check the list for duplicates. No total shown.",
        "Des séances se chevauchent. Vérifiez les doublons dans la liste. Total masqué.")
      : "Total · " + duration(seconds) + " (h:mm:ss)";
    summary.replaceChildren(node("strong", title + " · " + dates), node("span", time));
    save.disabled = get("history").hidden = false;
    more(false);
  }

  function setPeriod() {
    const value = period.value;
    if (!value) return;
    if (value === "all") {
      from.value = report.sessions[0].day;
      to.value = report.sessions.at(-1).day;
    } else if (value.length === 4) {
      from.value = value + "-01-01";
      to.value = value + "-12-31";
    } else {
      const [y, m] = value.split("-").map(Number);
      from.value = value + "-01";
      to.value = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    }
    update();
  }

  function display(data) {
    report = data;
    const { skipped, copies, sessions } = data;
    const notes = [];
    if (skipped) notes.push(t("Rows skipped in file", "Lignes écartées du fichier") + " · " + skipped);
    if (copies) notes.push(t("Copies ignored in file", "Copies ignorées dans le fichier") + " · " + copies);
    get("warnings").hidden = !notes.length;
    get("warnings").textContent = notes.join(" · ");
    const types = [...new Set(sessions.map(s => s.activity))].sort();
    const used = new Set();
    for (const code of types) {
      const english = code[0].toUpperCase() + code.slice(1).replaceAll("_", " ");
      const label = t(english, french.get(code) ?? english);
      labels.set(code, used.has(label) ? label + " (" + code + ")" : label);
      used.add(label);
    }
    types.sort((a, b) => name(a).localeCompare(name(b)));
    type.replaceChildren(new Option("", ""), ...types.map(code => new Option("", code)));
    period.add(new Option(t("All dates", "Toutes les dates"), "all"));
    period.add(new Option(t("Custom dates", "Dates au choix"), ""));
    period.options[1].disabled = true;
    let year;
    for (const month of [...new Set(sessions.map(s => s.day.slice(0, 7)))].reverse()) {
      if (year !== month.slice(0, 4)) {
        year = month.slice(0, 4);
        period.add(new Option(year, year));
      }
      period.add(new Option(format().months[Number(month.slice(5)) - 1] + " " + year, month));
    }
    setPeriod();
  }

  type.onchange = update;
  period.onchange = setPeriod;
  for (const input of [from, to]) input.oninput = () => { period.value = ""; update(); };
  get("more").onclick = () => more(true);
  save.onclick = () => {
    if (!selection?.sessions.length) return;
    download(new Blob([Workouts.csv(selection)], { type: "text/csv;charset=utf-8" }), "oura-workouts.csv");
  };

  function clear() {
    report = selection = null;
    labels.clear();
    type.replaceChildren();
    period.replaceChildren();
    from.value = to.value = "";
    clearList();
    save.disabled = true;
  }

  return annualFilePicker({ get, address, t, read: Workouts.read, display, issue, clear });
};
