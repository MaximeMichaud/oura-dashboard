// File access happens only when requested, once per collection. Do not keep the ZIP,
// its folder names or a daily record that has no corresponding main night.
export const DailyReadings = (() => {
  const files = {
    sleepScore: "dailysleep.csv",
    readiness: "dailyreadiness.csv",
    steps: "dailyactivity.csv",
  };
  const keys = Object.keys(files);
  const any = (nights) => keys.some((key) => nights.some((night) => night[key] != null));

  // Both scores use the column "score". Check the original names before opening any
  // file, and never infer the metric from column order or the order of selection.
  function selectCSVs(selection, csvName = (name) => name.toLowerCase()) {
    if (selection.length < 2 || selection.length > keys.length + 1) return null;
    const allowed = ["sleepmodel.csv", ...Object.values(files)];
    const byName = new Map();
    for (const file of selection) {
      const name = csvName(file.name);
      if (!allowed.includes(name) || byName.has(name)) return null;
      byName.set(name, file);
    }
    const sleep = byName.get("sleepmodel.csv");
    return sleep ? { sleep, open: (key) => byName.get(files[key]) } : null;
  }

  async function attach(payload, open, records) {
    if (["apple-health", "demo", "manual"].includes(payload.source)) return;
    if (!open || payload.source !== "membership") {
      if (!any(payload.nights)) payload.needsZip = true;
      return;
    }
    const daily = {};
    for (const key of keys) {
      try {
        const blob = await open(key);
        if (!blob) {
          daily[key] = { status: "absent" };
          continue;
        }
        const { values, skipped, conflicts } = await records.daily(blob, key);
        // The parser has already moved each activity date to the next calendar day.
        for (const night of payload.nights) {
          if (values.has(night.day)) night[key] = values.get(night.day);
        }
        daily[key] = { status: "ok", skipped, conflicts };
      } catch (error) {
        daily[key] = { status: error.code === "AMBIGUOUS" ? "duplicate" : "unreadable" };
      }
    }
    payload.daily = daily;
  }

  function render(model, year, { el, node, t, put }) {
    const nights = model.byYear.get(year);
    const list = el("daily-files");
    list.replaceChildren();
    el("daily-zip").hidden = !model.needsZip;
    el("daily-files-box").hidden = !model.daily;
    el("daily-note").hidden = !any(nights);
    el("save-daily").hidden = !any([...model.days.values()]);
    if (el("daily-files-box").hidden) return;
    let used = 0;
    for (const key of keys) {
      const info = model.daily[key];
      const parts = [files[key]];
      if (info?.status === "ok") {
        const count = nights.filter((night) => night[key] != null).length;
        if (count) used++;
        parts.push(
          t(
            count + " of " + nights.length + (nights.length === 1 ? " night" : " nights"),
            count + (count > 1 ? " nuits sur " : " nuit sur ") + nights.length,
          ),
        );
        if (info.skipped) parts.push(t("Skipped rows", "Lignes ignorées") + " · " + info.skipped);
        if (info.conflicts) parts.push(t("Conflicting dates", "Dates en conflit") + " · " + info.conflicts);
      } else if (info?.status === "duplicate")
        parts.push(t(
          "More than one copy. To add this reading, unzip the export and select one copy of each CSV together.",
          "Plusieurs exemplaires. Pour ajouter cette mesure, décompressez le ZIP et sélectionnez ensemble un seul exemplaire de chaque CSV.",
        ));
      else if (info?.status === "unreadable")
        parts.push(t("Could not read this file", "Impossible de lire ce fichier"));
      else parts.push(t("Not included in the import", "Absent des fichiers importés"));
      list.append(node("li", parts.join(" · ")));
    }
    put(
      "daily-title",
      t(
        "Daily readings in " + year + " · " + used + " of 3 files matched",
        "Relevés quotidiens de " +
          year +
          " · " +
          used +
          (used > 1 ? " fichiers" : " fichier") +
          " sur 3 avec des mesures",
      ),
    );
  }

  // The sheet can span more than the displayed year. Only flag file-wide issues here.
  function incompleteFiles(model) {
    if (!model.daily) return [];
    return keys.filter((key) => {
      const info = model.daily[key];
      return info?.status !== "ok" || info.skipped || info.conflicts;
    }).map((key) => files[key]);
  }

  return { selectCSVs, attach, render, incompleteFiles };
})();
