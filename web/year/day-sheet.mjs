// Same-day exports are separate from the sleep report. They never add activity
// to a night, change a saved report or use a night as proof that a day exists.
export const DaySheet = (() => {
  const files = {
    sleepScore: "dailysleep.csv",
    readiness: "dailyreadiness.csv",
    steps: "dailyactivity.csv",
  };
  const keys = ["sleepScore", "readiness", "activityScore", "steps"];
  const columns = ["day", "sleep_score", "readiness_score", "activity_score", "steps"];
  const error = (code) => Object.assign(new Error("Could not read the daily export."), { code });

  async function open(selection, archive) {
    if (selection.length === 1 && /\.zip$/i.test(selection[0].name)) {
      try {
        const files = await archive.dayFiles(selection[0]);
        if (!files.size) throw error("EMPTY");
        return files;
      } catch (e) {
        throw error(["EMPTY", "AMBIGUOUS"].includes(e.code) ? e.code : "ZIP");
      }
    }
    const found = new Map();
    const allowed = Object.values(files);
    if (!selection.length || selection.length > allowed.length) throw error("SELECTION");
    for (const file of selection) {
      const name = archive ? archive.csvName(file.name) : file.name.toLowerCase();
      if (!allowed.includes(name) || found.has(name)) throw error("SELECTION");
      found.set(name, () => file);
    }
    return found;
  }

  async function read(selection, archive, records, signal, excluded = []) {
    const sources = await open(selection, archive);
    const series = {};
    let first, last;
    for (const [kind, name] of Object.entries(files)) {
      if (!sources.has(name) || excluded.includes(name)) continue;
      if (signal?.aborted) return null;
      let data;
      try {
        data = await records.dayTable(await sources.get(name)(), kind);
      } catch {
        throw error(kind);
      }
      Object.assign(series, data.series);
      for (const day of data.days) {
        if (!first || day < first) first = day;
        if (!last || day > last) last = day;
      }
    }
    if (!first) throw error("DATES");
    return { series, bounds: [first, last], excluded };
  }

  const iso = (time) => new Date(time).toISOString().slice(0, 10);
  function select({ bounds, series }, first, last) {
    if (!first || !last || first < bounds[0] || first > last || last > bounds[1]) return null;
    const start = Date.parse(first), end = Date.parse(last);
    if (!Number.isFinite(start) || !Number.isFinite(end) || iso(start) !== first || iso(end) !== last) return null;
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

  function csv({ rows }, delimiter) {
    const lines = [columns.join(delimiter)];
    for (const row of rows) lines.push([row.day, ...keys.map((key) => row[key])].join(delimiter));
    return lines.join("\n") + "\n";
  }

  return { files, keys, read, select, csv };
})();

// Only this dialog owns the joined days. Closing it also invalidates any unfinished read.
export const daySheetPicker = ({ el, node, t, download }) => {
  const get = (id) => el("days-" + id);
  const dialog = get("dialog");
  const first = get("first"), last = get("last");
  const pageSize = 7;
  let task, data, plan, page;
  const labels = () => ({
    sleepScore: t("Sleep", "Sommeil"),
    readiness: t("Readiness", "Préparation"),
    activityScore: t("Activity", "Activité"),
    steps: t("Steps", "Pas"),
  });

  function focus(control) {
    control.focus({ preventScroll: true });
    control.scrollIntoView({ block: "nearest" });
  }

  function reset() {
    task?.abort();
    task = data = plan = null;
    dialog.classList.remove("dragging");
    get("count").classList.remove("error");
    get("start").hidden = false;
    get("excluded").hidden = true;
    get("excluded").textContent = "";
    get("progress").hidden = get("data").hidden = get("error").hidden = true;
    get("save").disabled = true;
    get("picker").value = "";
    get("format").value = "xlsx";
    for (const input of [first, last]) input.value = input.min = input.max = "";
    for (const id of ["table", "page", "count", "totals", "issues", "error"]) get(id).replaceChildren();
    dialog.querySelector("details").open = false;
  }

  function problem(code) {
    const file = DaySheet.files[code];
    if (file) return t(
      "Could not read " + file + ". Check the headers or select the other daily CSVs together.",
      "Lecture impossible de " + file + ". Vérifiez les en-têtes ou sélectionnez ensemble les autres CSV quotidiens.",
    );
    if (code === "AMBIGUOUS") return t(
      "More than one copy or folder. Pick the daily CSVs from just one App Data folder.",
      "Plusieurs exemplaires ou dossiers. Sélectionnez les CSV quotidiens d’un seul dossier App Data.",
    );
    if (code === "ZIP") return t(
      "Could not open this ZIP. Extract it first, then select the daily CSVs listed above.",
      "Lecture du ZIP impossible. Décompressez-le et choisissez les CSV quotidiens indiqués.",
    );
    if (code === "DATES") return t(
      "No usable dates. Use the original daily CSVs with dates in YYYY-MM-DD format.",
      "Aucune date lisible. Utilisez les CSV quotidiens d’origine avec des dates au format AAAA-MM-JJ.",
    );
    return t(
      "Choose one Oura ZIP or the original daily CSVs listed above. Leave sleepmodel.csv out.",
      "Choisissez un seul ZIP Oura ou les CSV quotidiens indiqués, sans sleepmodel.csv.",
    );
  }

  function issues() {
    const names = labels();
    const notes = [];
    if (data.excluded.length) {
      get("excluded").textContent = t("Unreadable files excluded · ", "Fichiers illisibles exclus · ") + data.excluded.join(", ");
      get("excluded").hidden = false;
    }
    for (const key of DaySheet.keys) {
      if (data.excluded.includes(DaySheet.files[key === "activityScore" ? "steps" : key])) continue;
      const item = data.series[key];
      if (!item) notes.push(names[key] + t(" · column or file absent", " · colonne ou fichier absent"));
      else {
        if (item.offDays) notes.push(t("Dates with at least 24 hours of non-wear · ", "Dates avec au moins 24 h de non-port · ") + item.offDays);
        if (item.skipped) notes.push(names[key] + t(" · discarded readings · ", " · valeurs écartées · ") + item.skipped);
        if (item.conflicts) notes.push(names[key] + t(" · conflicting dates · ", " · dates en conflit · ") + item.conflicts);
      }
    }
    get("issues").hidden = !notes.length;
    get("issues").textContent = notes.length ? [t("Across the whole export", "Pour tout l’export"), ...notes].join("\n") : "";
  }

  function preview(index) {
    page = index;
    const rows = plan.rows.slice(index, index + pageSize);
    get("page").textContent = t("Rows ", "Lignes ") + (index + 1) + "–" + (index + rows.length) + " / " + plan.rows.length;
    get("back").disabled = !index;
    get("forward").disabled = index + pageSize >= plan.rows.length;
    const names = labels();
    const block = get("table");
    block.replaceChildren();
    for (const row of rows) {
      const day = node("div", "");
      day.append(node("time", row.day));
      for (const key of plan.keys) {
        const value = node("span", "");
        value.append(node("small", names[key]), node("b", row[key] ?? "–"));
        day.append(value);
      }
      block.append(day);
    }
  }

  function update() {
    if (!data) return;
    plan = DaySheet.select(data, first.value, last.value);
    const valid = Boolean(plan?.withData);
    get("save").disabled = !valid;
    get("count").classList.toggle("error", !valid);
    get("table").replaceChildren();
    get("totals").replaceChildren();
    get("totals-title").hidden = !plan;
    get("sample").hidden = !plan;
    if (!plan) {
      get("count").textContent = t("Choose dates in order within ", "Choisissez des dates dans l’ordre, entre le ") +
        data.bounds.join(t(" to ", " et le ")) + ".";
      return;
    }
    const { rows, withData, counts } = plan;
    get("count").textContent = withData
      ? t("Days with readings · ", "Jours avec mesures · ") + withData + " / " + rows.length
      : t("No readings on these dates.", "Aucune mesure à ces dates.");
    const names = labels();
    for (const [i, key] of plan.keys.entries()) {
      const stat = node("div", "");
      stat.append(node("span", names[key]), node("strong", counts[i]));
      get("totals").append(stat);
    }
    preview(0);
  }

  function range(recent = false) {
    const [lo, hi] = data.bounds;
    const start = new Date(Date.parse(hi) - 29 * 86400000).toISOString().slice(0, 10);
    first.value = recent && start > lo ? start : lo;
    last.value = hi;
    update();
  }

  async function load(files, excluded = []) {
    if (!dialog.open || task || data || !files.length) return;
    const next = new AbortController();
    task = next;
    get("start").hidden = get("error").hidden = true;
    get("progress").hidden = false;
    try {
      const result = await DaySheet.read(files, OuraArchive, OuraRecords, next.signal, excluded);
      if (!dialog.open || next.signal.aborted) return;
      data = result;
      for (const input of [first, last]) [input.min, input.max] = data.bounds;
      issues();
      range();
      get("data").hidden = false;
      dialog.scrollTop = 0;
      focus(get(excluded.length ? "excluded" : "count"));
    } catch (error) {
      if (!dialog.open || next.signal.aborted) return;
      reset();
      get("error").textContent = problem(error.code);
      get("error").hidden = false;
      focus(get("error"));
    } finally {
      if (task === next) {
        task = null;
        get("progress").hidden = true;
      }
    }
  }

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
  get("recent").onclick = () => range(true);
  get("all").onclick = () => range();
  get("back").onclick = () => preview(page - pageSize);
  get("forward").onclick = () => preview(page + pageSize);
  get("save").onclick = () => {
    if (!data) return;
    // Use the current input values even if the date picker has not fired an input event.
    const chosen = DaySheet.select(data, first.value, last.value);
    if (!chosen?.withData) {
      update();
      focus(get("count"));
      return;
    }
    const name = "oura-daily-" + first.value + "-" + last.value;
    const format = get("format").value;
    if (format === "xlsx") {
      const metricLabels = {
        ...labels(), sleepScore: t("Sleep score", "Score de sommeil"),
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
    show() {
      reset();
      dialog.showModal();
      dialog.scrollTop = 0;
    },
    accepts: () => dialog.open && !task && !data,
    load,
  };
};
