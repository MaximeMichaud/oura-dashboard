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

  async function read(files, archive, records, signal, { forSleep = false } = {}) {
    if (files.length !== 1) fail("WORKOUT_FILE");
    const [file] = files;
    const zipped = await archive.looksLikeZip(file);
    if (!zipped && archive.csvName(file.name) !== "workout.csv") fail("WORKOUT_FILE");
    signal?.throwIfAborted();
    const csv = zipped ? await archive.workoutFile(file, signal, forSleep) : file;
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
    const sorted = sessions.map((_, i) => i).sort((a, b) => sessions[a].start - sessions[b].start);
    // Keep the longest open interval so a short session nested in it cannot hide the next one.
    const conflicts = new Set();
    let last;
    for (const i of sorted) {
      if (last != null && sessions[i].start < sessions[last].end) conflicts.add(last).add(i);
      if (last == null || sessions[i].end > sessions[last].end) last = i;
    }
    const overlap = conflicts.size > 0;
    const seconds = overlap ? null : sessions.reduce((sum, row) => sum + row.seconds, 0);
    return { sessions, days, overlap, overlaps: [...conflicts], seconds };
  }

  function csv(selection) {
    return "day,activity,duration_seconds\r\n" +
      selection.sessions.map(row => [row.day, row.activity, row.seconds].join(",") + "\r\n").join("");
  }
  function warnings({ skipped, copies }, t) {
    const notes = [];
    if (skipped) notes.push(t("Rows skipped in file", "Lignes écartées du fichier") + " · " + skipped);
    if (copies) notes.push(t("Copies ignored in file", "Copies ignorées dans le fichier") + " · " + copies);
    return notes;
  }

  function issue(error, t) {
    if (error.code === "HEALTH_CONNECT") return yearFileMessage(error.message, t(false, true));
    return {
      WORKOUT_FILE: t("Choose one Oura ZIP or workout.csv.", "Choisissez un ZIP Oura ou workout.csv."),
      NO_WORKOUT: t("No workout.csv in this ZIP. Check App Data in the original export.",
        "Ce ZIP ne contient pas workout.csv. Vérifiez le dossier App Data de l’export d’origine."),
      WORKOUT_FOLDER: t("Choose a ZIP with workouts and nights in one folder, or workout.csv alone.",
        "Choisissez un ZIP avec séances et nuits dans un seul dossier, ou workout.csv seul."),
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

  function activityLabels(sessions, t) {
    const labels = new Map();
    const types = [...new Set(sessions.map(s => s.activity))].sort();
    const used = new Set([t("All activities", "Toutes les activités")]);
    for (const code of types) {
      const english = code[0].toUpperCase() + code.slice(1).replace(/[_ ]+/g, " ");
      const label = t(english, french.get(code) ?? english);
      const visible = code.replace(/ {2,}/g, run => "␣".repeat(run.length));
      labels.set(code, used.has(label) ? label + " (" + visible + ")" : label);
      used.add(label);
    }
    return new Map([...labels].sort((a, b) => a[1].localeCompare(b[1])));
  }

  // The marking calendar needs unique Oura dates, even if two sessions
  // overlap or an activity was recorded several times on the same day.
  function byActivity(sessions, t) {
    const labels = activityLabels(sessions, t);
    const days = new Map([...labels.keys()].map(code => [code, new Set()]));
    const all = new Set();
    for (const { day, activity } of sessions) {
      days.get(activity).add(day);
      all.add(day);
    }
    const groups = [...labels].map(([code, name]) => ({ code, name, dates: [...days.get(code)] }));
    if (groups.length > 1) groups.unshift({
      code: "", name: t("All activities", "Toutes les activités"), dates: [...all],
    });
    return groups;
  }

  return { read, select, csv, issue, warnings, activityLabels, byActivity };
})();


// Keep only selected dates and activity codes in the list and its private CSV.
export const workoutPicker = ({ el, node, t, download, format, address, clock }) => {
  const get = key => el("workouts-" + key);
  const from = get("from"), to = get("to"), type = get("type"), period = get("period");
  const list = get("list"), save = get("csv"), summary = get("summary");
  const review = get("review"), matches = get("overlaps");
  let report, selection;

  let labels = new Map();
  const name = code => labels.get(code);
  const duration = value => [Math.floor(value / 3600), Math.floor(value / 60) % 60, value % 60]
    .map((part, i) => String(part).padStart(i ? 2 : 1, "0")).join(":");

  function more(focus, check = false) {
    const { sessions, overlaps } = selection;
    const target = check ? matches : list;
    const start = target.childElementCount;
    const count = check ? overlaps.length : sessions.length;
    for (let i = start; i < Math.min(count, start + 24); i++) {
      const index = check ? overlaps[i] : count - 1 - i;
      const row = sessions[index];
      const line = node("li", "");
      if (check) line.append(node("b", "CSV · " + (index + 2)));
      line.append(node("span", format().date(row.day, true)), node("strong", name(row.activity)),
        node("span", duration(row.seconds)));
      if (check) {
        const utc = at => clock(Math.round(at * 1e6)).replace("T", " ");
        const begin = utc(row.start), end = utc(row.end);
        const sameDay = begin.slice(0, 10) === end.slice(0, 10);
        line.append(node("small", "UTC · " + begin + " → " + (sameDay ? end.slice(11) : end)));
      }
      target.append(line);
    }
    if (focus && target.childElementCount > start) {
      target.children[start].tabIndex = -1;
      target.children[start].focus();
    }
    get(check ? "next" : "more").hidden = target.childElementCount >= count;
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
    review.open = false;
    review.hidden = true;
    get("count").textContent = "";
    matches.replaceChildren();
    get("bars").replaceChildren();
    get("popular").hidden = true;
  }

  function update() {
    if (!report) return;
    save.disabled = get("history").hidden = true;
    clearList();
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
      ? t("Workouts overlap. Check for duplicates before adding durations. No total shown.",
        "Des séances se chevauchent. Vérifiez les doublons avant d’additionner les durées. Total masqué.")
      : "Total · " + duration(seconds) + " (h:mm:ss)";
    summary.replaceChildren(node("strong", title + " · " + dates), node("span", time));
    if (overlap) {
      get("count").textContent = t("Review ", "Vérifier les ") + selection.overlaps.length +
        t(" overlapping workouts", " séances qui se chevauchent");
      review.hidden = false;
      more(false, true);
    }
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
    const { sessions } = data;
    const notes = Workouts.warnings(data, t);
    get("warnings").hidden = !notes.length;
    get("warnings").textContent = notes.join(" · ");
    labels = Workouts.activityLabels(sessions, t);
    type.replaceChildren(new Option("", ""), ...[...labels.keys()].map(code => new Option("", code)));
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
  get("next").onclick = () => more(true, true);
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

  return annualFilePicker({ get, address, t, read: Workouts.read, display, issue: error => Workouts.issue(error, t), clear });
};
