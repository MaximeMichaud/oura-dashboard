// Dates with usable values in the four files supported here. This is independent
// of the membership status, sync history and any other files in the archive.
export const ZipCoverage = (() => {
  const nights = ["sleep", "deep", "light", "rem", "hrv", "low", "avgHr", "inBed"];
  const scores = ["sleepScore", "readiness", "activityScore", "steps"];
  const sources = [
    ["sleepmodel.csv", "sleep"],
    ["dailysleep.csv", "sleepScore"],
    ["dailyreadiness.csv", "readiness"],
    ["dailyactivity.csv", "steps"],
  ];

  async function inspect(members, records, signal) {
    const dates = Object.fromEntries([...nights, ...scores].map((key) => [key, []]));
    const files = [];
    let offDays = 0, unwornScores = 0;
    for (const [name, key] of sources) {
      if (signal?.aborted) return null;
      if (!members.has(name)) {
        files.push("missing");
        continue;
      }
      try {
        const blob = await members.get(name)();
        if (signal?.aborted) return null;
        if (key === "sleep") {
          const report = await records.read(blob);
          if (report.source !== "membership") {
            files.push("unreadable");
            continue;
          }
          for (const night of report.nights) {
            for (const k of nights) if (night[k] != null) dates[k].push(night.day);
          }
          files.push(report.skipped || report.unread ? "partial" : "ok");
        } else {
          const { series } = await records.dayTable(blob, key);
          let partial = false, hasData = false;
          for (const [k, item] of Object.entries(series)) {
            dates[k] = [...item.values.keys()];
            if (k === "steps") offDays = item.offDays ?? 0;
            if (k === "activityScore") unwornScores = item.unworn?.size ?? 0;
            if (item.skipped || item.conflicts) partial = true;
            if (item.values.size) hasData = true;
          }
          files.push(partial ? "partial" : hasData ? "ok" : "empty");
        }
      } catch (error) {
        if (error.code === "UNREADABLE") throw error;
        if (error.code === "NO_MAIN_SLEEP") files.push("empty");
        else if (error.code === "SHIFTED_ROWS") files.push("shifted");
        else if (error.code === "NIGHT_CONFLICT") files.push("conflict");
        else files.push("unreadable");
      }
    }
    if (signal?.aborted) return null;
    for (const key of ["avgHr", "inBed"]) if (!dates[key].length) delete dates[key];
    const edges = [];
    for (const days of Object.values(dates)) {
      if (!days.length) continue;
      days.sort();
      edges.push(days[0], days.at(-1));
    }
    edges.sort();
    return {
      dates, files, offDays, unwornScores,
      bounds: edges.length ? [edges[0], edges.at(-1)] : [],
      sleep: dates.sleep.length > 0,
      daily: scores.some((k) => dates[k].length > 0),
      excluded: sources.slice(1).filter((_, i) => files[i + 1] === "unreadable").map(([name]) => name),
    };
  }

  function rows(data, since = data.bounds[0]) {
    if (!/^\d{4}-\d\d-\d\d$/.test(since ?? "") || since < "2000-01-01" || since > "2100-12-31") return null;
    const date = Date.parse(since);
    if (!Number.isFinite(date) || !new Date(date).toISOString().startsWith(since)) return null;
    return Object.entries(data.dates).map(([key, days]) => {
      const i = days.findIndex((day) => day >= since);
      return {
        key, count: i < 0 ? 0 : days.length - i, total: days.length,
        first: i < 0 ? null : days[i], last: i < 0 ? null : days.at(-1),
        before: i < 0 && days.length ? days.at(-1) : null,
      };
    });
  }

  function fileStatus(data, key) {
    const source = nights.includes(key) ? "sleep" : key === "activityScore" ? "steps" : key;
    return data.files[sources.findIndex(([, name]) => name === source)];
  }

  // Both maps hold seconds for one main sleep per Oura day. Compare all
  // dates, including older history outside the open export's bounds.
  function compare(old, open) {
    const result = { same: 0, changed: [], earlier: [], current: [] };
    const days = new Set([...old.keys(), ...open.keys()]);
    for (const day of [...days].sort().reverse()) {
      if (!old.has(day)) result.current.push(day);
      else if (!open.has(day)) result.earlier.push(day);
      else if (old.get(day) !== open.get(day)) result.changed.push(day);
      else result.same++;
    }
    return result;
  }

  return { sources, inspect, rows, fileStatus, compare };
})();

// Release the selection on close. Only the requested files pass to the
// next tool, which applies its own checks before using them.
export const coveragePicker = ({ el, node, t, address, format, openSleep, openDaily }) => {
  const get = (name) => el("coverage-" + name);
  const dialog = get("dialog"), since = get("since");
  const refreshLinks = emptyToolLinks(get, t, address);
  let task, files, data;

  function clear() {
    task?.abort();
    refreshLinks();
    task = files = data = null;
    dialog.classList.remove("dragging");
    get("input").hidden = false;
    get("file").value = get("old").value = since.value = "";
    get("changes").open = false;
    get("differences").replaceChildren();
    get("status-old").textContent = "";
    get("reuse").checked = get("include").checked = false;
    get("reuse-option").hidden = true;
    for (const name of ["output", "error", "progress"]) get(name).hidden = true;
    for (const name of ["span", "files", "list", "error", "result"]) get(name).replaceChildren();
    get("result").classList.remove("warn");
  }
  function focus(target) {
    dialog.scrollTop = 0;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest" });
  }
  function fail(message) {
    clear();
    get("error").textContent = message;
    get("error").hidden = false;
    focus(get("error"));
  }

  function draw() {
    if (!data) return;
    const list = get("list");
    list.replaceChildren();
    const rows = ZipCoverage.rows(data, since.value);
    const result = get("result");
    const any = rows?.some((row) => row.count);
    get("note").hidden = !rows;
    get("links").hidden = !rows || (!data.sleep && !data.daily);
    result.classList.toggle("warn", !any);
    if (!rows) {
      result.textContent = t(
        "Choose a valid date between 2000 and 2100.",
        "Choisissez une date valide entre 2000 et 2100.",
      );
      return;
    }
    result.textContent = any
      ? t("Dates with readings since ", "Dates avec mesures depuis le ") + since.value
      : t("No readings on or after ", "Aucune mesure à partir du ") + since.value + ".";
    const labels = {
      ...format().metricLabels,
      readiness: t("Readiness score", "Score de préparation"),
      activityScore: t("Activity score", "Score d’activité"),
      steps: t("Steps", "Pas"),
    };
    const notes = fileNotes();
    for (const { key, count, first, last, before } of rows) {
      if (key === "sleep") list.append(node("h3", t("Main sleep", "Sommeil principal")));
      if (key === "sleepScore") list.append(node("h3", t("Daily files", "Fichiers quotidiens")));
      const status = ZipCoverage.fileStatus(data, key);
      const counted = ["ok", "partial", "empty"].includes(status);
      const amount = counted ? count + t(count === 1 ? " day" : " days", count < 2 ? " jour" : " jours") : "–";
      const item = node("article", "");
      const dates = status === "conflict" || status === "shifted" ? t("File rejected", "Fichier refusé")
        : !counted || status === "empty" ? notes[status]
        : before ? t("Last seen ", "Dernière mesure le ") + before
        : !count ? t("No reading", "Aucune mesure")
        : first === last ? first : first + " – " + last;
      item.append(node("strong", labels[key]), node("b", amount), node("span", dates));
      list.append(item);
    }
  }

  function fileNotes() {
    return {
      unreadable: t("Could not read this file", "Lecture impossible"),
      conflict: t(
        "Two versions of the same night disagree. No nights were counted from this file.",
        "Deux versions d’une même nuit se contredisent. Aucune nuit de ce fichier n’a été comptée.",
      ),
      shifted: t(
        "The sleep rows don’t match the columns in the header.",
        "Le nombre de colonnes des nuits ne correspond pas à l’en-tête.",
      ),
      empty: t("No usable measurements", "Aucune mesure utilisable"),
      missing: files.zip ? t("File absent", "Fichier absent") : t("Not selected", "Non sélectionné"),
      partial: t("Some rows or conflicting values were skipped", "Certaines lignes ou valeurs en conflit ont été écartées"),
    };
  }

  function showData() {
    const notes = fileNotes();
    for (const [i, state] of data.files.entries()) {
      if (state !== "ok") get("files").append(node("p", ZipCoverage.sources[i][0] + " · " + notes[state]));
    }
    if (data.offDays) get("files").append(node("p", t(
      "Steps excluded on dates with at least 24 hours of non-wear · ",
      "Pas écartés pour les dates avec au moins 24 h de non-port · ",
    ) + data.offDays));
    if (data.unwornScores) get("files").append(node("p", nonWearScores(data.unwornScores, t)));
    const hasData = data.bounds.length > 0;
    get("span").textContent = hasData
      ? t("Dates with readings · ", "Dates avec mesures · ") + [...new Set(data.bounds)].join(" – ")
      : t("No usable measurements in these files.", "Aucune mesure utilisable dans ces fichiers.");
    get("filter").hidden = get("links").hidden = get("note").hidden = !hasData;
    get("changes").hidden = get("nights").hidden = !data.sleep;
    get("loose").hidden = files.zip || files.count < 2;
    get("reuse-option").hidden = !data.sleep || !files.zip;
    get("reuse").checked = data.sleep && files.zip && !el("reuse-option").hidden && el("reuse-zip").checked;
    get("include-option").hidden = !data.sleep || !data.daily;
    get("days").hidden = !data.daily;
    get("days").textContent = data.excluded.length
      ? t("Open readable daily files only (beta)", "Ouvrir les CSV quotidiens lisibles (bêta)")
      : t("Daily scores and steps (beta)", "Scores et pas par jour (bêta)");
    if (hasData) {
      since.value = data.bounds[0];
      draw();
    }
    get("output").hidden = false;
    focus(get("span"));
  }

  const accepts = () => dialog.open && !task && !data;
  async function load(selection) {
    if (!accepts() || !selection.length) return;
    const choose = () => fail(t(
      "Choose one Oura ZIP or up to four of the original CSVs listed above from the same App Data folder.",
      "Choisissez un seul ZIP Oura ou jusqu’à quatre des CSV d’origine indiqués ci-dessus, dans le même dossier App Data.",
    ));
    if (selection.length > 4) return choose();
    const next = new AbortController();
    task = next;
    get("input").hidden = get("error").hidden = true;
    get("progress").hidden = false;
    try {
      const { members, zip } = await DaySheet.open(selection, OuraArchive, true);
      if (!dialog.open || next.signal.aborted) return;
      const result = await ZipCoverage.inspect(members, OuraRecords, next.signal);
      if (!dialog.open || next.signal.aborted) return;
      data = result;
      files = { zip, count: selection.length, sleep: zip ? selection[0] : null, daily: zip ? selection : [] };
      if (!zip) for (const file of selection) {
        const name = OuraArchive.csvName(file.name);
        if (name === "sleepmodel.csv") files.sleep = file;
        else if (!data.excluded.includes(name)) files.daily.push(file);
      }
      showData();
    } catch (error) {
      if (!dialog.open || next.signal.aborted) return;
      if (error.code === "SELECTION") return choose();
      if (error.code === "EMPTY") return fail(t(
        "None of the four supported CSV files were found in this ZIP.",
        "Aucun des quatre CSV pris en charge n’a été trouvé dans ce ZIP.",
      ));
      if (["UNREADABLE", "HEALTH_CONNECT"].includes(error.code)) return fail(dailyFileProblem(error, t, format));
      fail(error.code === "AMBIGUOUS" ? format().csvConflict(error.duplicate, true) : t(
        "Could not read the ZIP. Try the original file from Oura Membership Hub.",
        "Lecture du ZIP impossible. Essayez le fichier d’origine du portail Oura.",
      ));
    } finally {
      if (task === next) {
        task = null;
        get("progress").hidden = true;
      }
    }
  }

  // A date check alone stores no measurements. Read the two sleep
  // files on demand and only put differences into the dialog.
  async function durations(file, signal) {
    const zip = await OuraArchive.looksLikeZip(file);
    if (signal.aborted) return;
    const csv = zip ? await OuraArchive.read(file) : file;
    if (signal.aborted) return;
    const { nights, skipped } = await OuraRecords.read(csv, null, { membershipOnly: true });
    return { values: new Map(nights.map(n => [n.day, n.sleep])), skipped };
  }

  get("compare").onclick = () => { if (!task) get("old").click(); };
  get("old").onchange = async () => {
    const [file] = get("old").files;
    get("old").value = "";
    if (!file || task || !dialog.open || !files?.sleep) return;
    const loading = new AbortController();
    task = loading;
    const status = get("status-old"), list = get("differences");
    list.replaceChildren();
    status.textContent = get("progress").textContent;
    try {
      const open = await durations(files.sleep, loading.signal);
      if (loading.signal.aborted) return;
      const old = await durations(file, loading.signal);
      if (loading.signal.aborted || !dialog.open) return;
      const diff = ZipCoverage.compare(old.values, open.values);
      status.textContent = !diff.same && !diff.changed.length
        ? t("No common dates", "Aucune date commune")
        : t("Duration unchanged · ", "Durée inchangée · ") + diff.same;
      if (old.skipped || open.skipped) status.append(t(
        " · Rows skipped (earlier → current) · ", " · Lignes ignorées (ancien → actuel) · ",
      ) + old.skipped + " → " + open.skipped);
      if (diff.changed.length || diff.earlier.length || diff.current.length)
        list.append(node("p", t("Earlier → current (h:mm:ss). A dash means no usable duration.",
          "Ancien → actuel (h:mm:ss). Un tiret indique une durée absente ou illisible.")));
      for (const [days, label] of [
        [diff.changed, t("Different duration", "Durée différente")],
        [diff.earlier, t("Earlier export only", "Ancien export seulement")],
        [diff.current, t("Current export only", "Export actuel seulement")],
      ]) {
        if (!days.length) continue;
        const group = node("details", "");
        group.append(node("summary", label + " · " + days.length));
        const rows = node("ul", "");
        const clock = SleepTotals.clock;
        for (const day of days) rows.append(node("li",
          day + " · " + clock(old.values.get(day)) + " → " + clock(open.values.get(day))));
        group.append(rows);
        list.append(group);
      }
    } catch (error) {
      if (!loading.signal.aborted) status.textContent = error.code === "NIGHT_CONFLICT" ? t(
        "Two versions of a night disagree. The exports could not be compared.",
        "Deux versions d’une nuit se contredisent. Comparaison impossible.",
      ) : t(
        "Could not compare. Use one original Oura ZIP or sleepmodel.csv with main sleep per export.",
        "Comparaison impossible. Pour chaque export, utilisez un ZIP Oura ou un sleepmodel.csv d’origine avec des nuits.",
      );
    } finally {
      if (task === loading) task = null;
    }
  };

  get("choose").onclick = () => get("file").click();
  get("file").onchange = () => {
    const selection = Array.from(get("file").files);
    get("file").value = "";
    load(selection);
  };
  get("clear").onclick = () => {
    clear();
    focus(get("choose"));
  };
  get("help").onclick = () => {
    dialog.close();
    el("help-dialog").showModal();
  };
  since.oninput = since.onchange = draw;
  get("all").onclick = () => {
    since.value = data.bounds[0];
    draw();
  };
  function use(open) {
    const selected = files;
    dialog.close();
    clear();
    if (selected) open(selected);
  }
  get("days").onclick = () => {
    if (!data?.daily) return;
    const excluded = data.excluded;
    const includeNights = data.sleep && get("include").checked;
    use(selected => {
      const files = includeNights && !selected.zip ? [...selected.daily, selected.sleep] : selected.daily;
      openDaily(files, excluded, includeNights);
    });
  };
  get("nights").onclick = () => {
    if (!data?.sleep) return;
    const keep = files.zip && get("reuse").checked;
    use(selected => openSleep(selected.sleep, keep));
  };
  dialog.onclose = () => { if (!dialog.open) clear(); };
  window.addEventListener("pagehide", event => {
    if (event.persisted && dialog.open) clear();
  });
  return { show() { clear(); dialog.showModal(); dialog.scrollTop = 0; }, load, accepts };
};
