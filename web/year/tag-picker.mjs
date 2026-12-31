// Read a single history, on its own or from the marking calendar. Only dates
// cross back to the report, after the user chooses how to align them.
export const tagPicker = ({ el, node, put, t, download, format, address, reportDay, activityLabels, canReuse }) => {
  const reader = makeTagDates(OuraRecords);
  const get = key => el("tag-" + key);
  const set = (key, text) => put("tag-" + key, text);
  const box = get("dialog"), input = get("picker"), name = get("name"), when = get("when");
  const size = 8;
  const filter = get("filter"), lookup = get("lookup"), day = get("day");
  const refresh = emptyToolLinks(get, t, address);
  let comparison, status;
  let cancel, sources, tags, preview, offset;

  const history = get("history"), year = get("year"), months = get("months");
  const dayCount = n => n + (n === 1 ? t(" day", " jour") : t(" days", " jours"));

  // Start dates are unique and sorted. Keep them independent of the selected
  // sleep window and any shift chosen for comparing nights.
  const yearDates = () => tags[name.value].dates.filter(day => day.startsWith(year.value));
  function exportDates(all) {
    if (!box.open || !history.open || history.hidden || !tags?.[name.value]) return;
    const dates = all ? tags[name.value].dates : yearDates();
    if (!dates.length) return;
    const csv = ["start_day", ...dates, ""].join("\r\n");
    download(new Blob([csv], { type: "text/csv;charset=utf-8" }), "oura-tag-dates.csv");
  }
  function listMonths() {
    const dates = yearDates();
    set("csv", t("Download CSV", "Télécharger le CSV") + " · " + year.value);
    const groups = new Map();
    for (const day of dates) {
      const month = Number(day.slice(5, 7)) - 1;
      if (!groups.has(month)) groups.set(month, []);
      groups.get(month).push(Number(day.slice(8)));
    }
    set("total", year.value + " · " + dayCount(dates.length));
    months.replaceChildren();
    for (const [month, days] of groups) {
      const heading = node("dt", format().months[month] + " · " + dayCount(days.length));
      const line = node("span", "");
      line.className = "tag-days";
      line.setAttribute("aria-hidden", "true");
      const last = new Date(Date.UTC(Number(year.value), month + 1, 0)).getUTCDate();
      for (let i = 1; i <= last; i++) {
        const cell = node("span", "");
        if (days.includes(i)) cell.className = "present";
        line.append(cell);
      }
      const list = node("dd", "");
      list.append(line, days.join(", "));
      months.append(heading, list);
    }
  }
  function historyFor(tag, selectedYear) {
    if (comparison?.workouts) tag = null;
    history.hidden = !tag;
    year.replaceChildren();
    months.replaceChildren();
    set("total", "");
    set("csv", "");
    set("all", "");
    get("all").hidden = true;
    if (!tag) {
      history.open = false;
      return;
    }
    if (!comparison) history.open = true;
    const years = new Set(tag.dates.map(day => day.slice(0, 4)));
    for (const y of [...years].reverse()) year.add(new Option(y, y));
    if (years.has(selectedYear)) year.value = selectedYear;
    year.disabled = years.size === 1;
    if (years.size > 1) {
      set("all", t("CSV · All years", "CSV · Toutes les années") + " · " + dayCount(tag.dates.length).replace(" ", "\u00a0"));
      get("all").hidden = false;
    }
    listMonths();
  }

  function reset() {
    cancel?.abort();
    cancel = sources = tags = preview = comparison = null;
    get("book").open = false;
    set("error", "");
    refresh();
    historyFor(null);
    get("reuse").hidden = !canReuse("tag");
    name.replaceChildren();
    filter.value = when.value = input.value = day.value = "";
    lookup.open = false;
    set("basis", "");
    set("found", "");
    get("hits").replaceChildren();
    get("length").value = "1";
    get("overlap").hidden = true;
    get("whole").checked = get("compare").open = false;
    compareTag();
    set("keep", "");
    set("matches", "");
    get("list").replaceChildren();
    for (const key of ["span", "message", "selected", "count", "page", "apply"]) set(key, "");
    for (const key of ["files", "settings", "preview", "retry"]) get(key).hidden = true;
    get("start").hidden = false;
  }
  function failure(error) {
    let message;
    if (comparison?.workouts) message = Workouts.issue(error, t);
    else switch (error.code) {
      case "HEALTH_CONNECT": message = yearFileMessage(error.message, t(false, true)); break;
      case "TAG_MISSING": message = t("No tag.csv or enhancedtag.csv in App Data. Check the original ZIP.", "Ni tag.csv ni enhancedtag.csv dans App Data. Vérifiez le ZIP d’origine."); break;
      case "TAG_FOLDER": message = t("The nights and tags are in different folders. No tags were read. Choose a single export from the same person.", "Les nuits et les tags se trouvent dans des dossiers différents. Aucun tag n’a été lu. Choisissez un seul export de la même personne."); break;
      case "TAG_COPIES": message = t("Several copies or folders. Choose one set of tag files.", "Plusieurs copies ou dossiers. Choisissez les fichiers de tags d’un seul export."); break;
      case "TAG_HEADER": message = t("Check the original headers. Use day and tags in tag.csv, start_day and tag_type_code in enhancedtag.csv, id and name in customtagtype.csv.", "Vérifiez les colonnes d’origine. Il faut day et tags dans tag.csv, start_day et tag_type_code dans enhancedtag.csv, id et name dans customtagtype.csv."); break;
      case "TAG_SIZE": message = t("This tag file is too large. Use up to 8 MiB per CSV, 40,000 events and 1,000 tags.", "Fichier trop volumineux. Limites de 8 Mio par CSV, 40 000 événements et 1 000 tags."); break;
      default: message = t("Could not read these files. Choose one Oura ZIP or the original tag CSV files listed above.", "Lecture impossible. Choisissez un seul ZIP Oura ou les CSV de tags d’origine indiqués ci-dessus.");
    }
    open(comparison);
    set("message", message);
    get("choose").focus();
  }
  function page() {
    const list = get("list");
    list.replaceChildren();
    const end = Math.min(offset + size, preview.rows.length);
    for (const { days, night, state } of preview.rows.slice(offset, end)) {
      const tr = node("tr", "");
      const outcome = node("td", status[state]);
      outcome.className = "tag-" + state;
      tr.append(node("td", days.join("\n")), node("td", night), outcome);
      for (const [i, cell] of [...tr.cells].entries()) {
        const label = node("span", get("head").rows[0].cells[i].textContent);
        label.setAttribute("aria-hidden", "true");
        cell.prepend(label);
      }
      list.append(tr);
    }
    get("pages").hidden = preview.rows.length <= size;
    get("prev").disabled = offset === 0;
    get("next").disabled = end === preview.rows.length;
    set("page", (offset + 1) + "–" + end + " / " + preview.rows.length);
  }
  const dates = () => preview.rows.filter(row => row.state !== "outside").map(row => row.night);
  const range = () => get("whole").checked ? comparison.span : comparison.prefs.bounds;
  function compareTag() {
    get("table").tBodies[0].replaceChildren();
    get("result").hidden = true;
    set("status-line", "");
    if (!preview || !comparison || !get("compare").open) return;
    // Count all the linked dates, even missing nights. The
    // calendar still adds only new marks for nights with a sleep record.
    const report = OuraYear.marked({ days: comparison.nights }, range(), new Set(dates()));
    const { first, second } = report;
    if (!second.nights.length) return set("status-line", comparison.workouts
      ? t("No nights recorded for this activity in this period.", "Aucune nuit enregistrée pour cette activité sur la période.")
      : t("No nights recorded for this tag in this period.", "Aucune nuit enregistrée pour ce tag sur la période."));
    if (!first.nights.length) return set("status-line", comparison.workouts
      ? t("All recorded nights in this period match this activity.", "Toutes les nuits enregistrées de la période correspondent à cette activité.")
      : t("All recorded nights in this period match the tag.", "Toutes les nuits enregistrées de la période correspondent à ce tag."));
    const fmt = format();
    const caption = get("status-line");
    caption.append(node("bdi", tags[name.value].name), node("br", ""), fmt.span(...range(), true),
      node("br", ""), "A · " + fmt.nights(first.nights.length) + " / B · " + fmt.nights(second.nights.length));
    const headings = get("table").tHead.rows[0].cells;
    periodTable(node, fmt, report, get, code => headings[code === "A" ? 1 : 2].textContent);
    get("result").hidden = false;
  }
  function show() {
    const tag = tags?.[name.value];
    set("selected", tag ? tag.name : "");
    get("preview").hidden = true;
    get("list").replaceChildren();
    set("count", "");
    preview = null;
    set("keep", "");
    const length = Number(get("length").value);
    get("overlap").hidden = length === 1;
    if (!comparison || !tag || !when.value) return compareTag();
    const { nights, prefs } = comparison;
    const bounds = range();
    preview = reader.preview(tag.dates, Number(when.value), bounds, nights, prefs.marks, length);
    const counts = new Map();
    for (const { state } of preview.rows) counts.set(state, (counts.get(state) || 0) + 1);
    for (const [state, label] of Object.entries(status)) {
      if (counts.has(state)) get("count").append(node("span", label + " · " + counts.get(state)));
    }
    if (counts.has("outside")) get("count").append(node("p",
      !get("window").hidden && !get("whole").checked
        ? t("Try your full sleep history to check earlier dates.", "Essayez tout votre historique pour vérifier d’autres dates.")
        : t("Some dates fall outside the sleep file.", "Certaines dates sont hors du fichier de sommeil.")));
    const n = preview.add.length;
    if (n && counts.has("missing")) get("count").append(node("p", t(
      "The preview includes missing nights in B. The calendar and CSV keep those dates in A unless you already marked them.",
      "L’aperçu compte les dates sans relevé en B. Dans le calendrier et le CSV, elles restent en A sauf si vous les avez déjà marquées.",
    )));
    set("apply", t("Add " + n + (n === 1 ? " mark" : " marks"), "Ajouter " + n + (n === 1 ? " marque" : " marques")));
    get("apply").disabled = !n;
    if (n && prefs.marks.size) {
      const linked = new Set(dates());
      const others = [...prefs.marks].filter(d => d >= bounds[0] && d <= bounds[1] && !linked.has(d)).length;
      if (others) set("keep", t("Adding also keeps other marks in this period", "L’ajout conserve aussi les autres marques de la période") + " · " + others);
    }
    compareTag();
    // Long histories may begin years before the selected period. Keep the
    // chronological pages, but land on the first one within the chosen dates.
    const first = preview.rows.findIndex(row => row.state !== "outside");
    offset = Math.floor(Math.max(0, first) / size) * size;
    page();
    get("preview").hidden = false;
  }

  function tagLabel(tag) {
    // Native selects can collapse spaces. Keep the original name for the preview.
    const visible = tag.name.replace(/\s{2,}/gu, run => "␣".repeat(run.length));
    return tag.custom ? t("Custom · ", "Personnel · ") + visible : visible;
  }

  function findDay() {
    const hits = get("hits");
    hits.replaceChildren();
    set("found", "");
    if (!lookup.open || !tags || comparison) return;
    const date = day.value;
    const valid = day.validity.valid && OuraRecords.isoDay(date);
    get("earlier").disabled = !valid || date === day.min;
    get("later").disabled = !valid || date === day.max;
    if (!valid) return set("found", t("Enter a full date.", "Saisissez une date complète."));
    tags.forEach((tag, index) => {
      if (!tag.dates.includes(date)) return;
      const button = node("button", tagLabel(tag));
      button.className = "simple";
      button.dir = "auto";
      button.onclick = () => {
        filter.value = "";
        filterTags();
        name.value = String(index);
        historyFor(tag, date.slice(0, 4));
        show();
        lookup.open = false;
        name.focus();
      };
      hits.append(button);
    });
    const n = hits.childElementCount;
    set("found", format().date(date, true) + " · " + (n
      ? n + t(n === 1 ? " tag. Choose it to see all its dates." : " tags. Choose one to see all its dates.",
        n === 1 ? " tag. Sélectionnez-le pour voir ses dates." : " tags. Choisissez-en un pour voir ses dates.")
      : t("No tag starts on this date in this file.", "Aucun tag ne commence ce jour dans ce fichier.")));
  }

  // Do not pass private labels to the public tools index.
  const fold = text => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .replaceAll("œ", "oe").replaceAll("æ", "ae").replace(/[’‘]/gu, "'");
  function filterTags() {
    if (!tags) return;
    const query = fold(filter.value).trim().split(/\s+/u);
    const workout = comparison?.workouts;
    const options = [new Option(workout ? t("Choose an activity", "Choisir une activité") : t("Choose a tag", "Choisir un tag"), "")];
    tags.forEach((tag, i) => {
      const text = fold(workout ? tag.name + " " + tag.code : tag.name);
      if (!query.every(part => text.includes(part))) return;
      options.push(new Option(tagLabel(tag) + " (" + tag.dates.length + ")", String(i)));
    });
    const count = options.length - 1;
    name.replaceChildren(...options);
    name.disabled = count === 0;
    set("matches", !filter.value ? "" : count
      ? count + t(" of ", " sur ") + tags.length + (workout ? t(" activities", " activités") : " tags")
      : t("No match. Try a shorter word.", "Aucun résultat. Essayez un mot plus court."));
    historyFor(null);
    show();
  }

  function showGroups(notices) {
    set("message", notices.join("\n"));
    if (!tags.length) return get("retry").focus();
    get("search").hidden = tags.length <= size;
    filterTags();
    get("settings").hidden = false;
    (get("search").hidden ? name : filter).focus();
  }

  async function choose(file) {
    const { signal } = cancel;
    get("files").hidden = true;
    set("message", t("Reading tags…", "Lecture des tags…"));
    try {
      const result = await reader.read(sources, file, signal);
      if (signal.aborted || !box.open) return;
      const other = file === "tag.csv" ? "enhancedtag.csv" : "tag.csv";
      const both = sources.has(other);
      sources = null;
      tags = result.tags;
      const { skipped, conflicts, unnamed, multiple } = result.warnings;
      const notices = [file];
      if (both) notices.push(other + t(
        " was not read. It may have other dates. Use Change file to check.",
        " n’a pas été lu. Il peut contenir d’autres dates. Utilisez Changer de fichier pour vérifier.",
      ));
      if (skipped) notices.push(t("Skipped rows or codes", "Lignes ou codes écartés") + " · " + skipped);
      if (conflicts) notices.push(t("Conflicting events skipped", "Événements contradictoires écartés") + " · " + conflicts);
      if (unnamed) notices.push(t("Custom tags skipped (missing, ambiguous, invalid or overly long name)",
        "Tags personnalisés écartés (nom absent, ambigu, invalide ou trop long)") + " · " + unnamed);
      if (multiple) notices.push(t("Events ending on another date", "Événements se terminant un autre jour") + " · " + multiple);
      if (!tags.length) notices.push(t("No usable tags with start dates.", "Aucun tag utilisable avec une date de début."));
      showGroups(notices);
    } catch (error) {
      if (!signal.aborted && box.open) failure(error);
    }
  }

  function accepts() {
    return box.open && !get("start").hidden;
  }

  async function load(files, options) {
    if (!files.length || !accepts()) return;
    const { signal } = cancel;
    get("start").hidden = true;
    get("retry").hidden = false;
    set("message", t("Checking files…", "Vérification des fichiers…"));
    try {
      if (comparison?.workouts) {
        const data = await Workouts.read(files, OuraArchive, OuraRecords, signal, { forSleep: true });
        if (signal.aborted || !box.open) return;
        tags = Workouts.byActivity(data.sessions, t);
        return showGroups(["workout.csv", ...Workouts.warnings(data, t)]);
      }
      const next = await OuraArchive.tagFiles(files, signal, options);
      if (signal.aborted || !box.open) return;
      sources = next;
      if (!sources.has("tag.csv")) return choose("enhancedtag.csv");
      if (!sources.has("enhancedtag.csv")) return choose("tag.csv");
      set("message", "");
      get("files").hidden = false;
      get("legacy").focus();
    } catch (error) {
      if (!signal.aborted && box.open) failure(error);
    }
  }

  function open(report = null) {
    reset();
    comparison = report;
    const workout = !!report?.workouts;
    input.multiple = !workout;
    get("reuse").hidden = !canReuse(workout ? "workouts" : "tag");
    for (const [label, english] of activityLabels) {
      label.textContent = workout ? t(label.dataset.workout, label.dataset.workoutFr) : t(english, label.dataset.fr);
    }
    get("book").hidden = lookup.hidden = !!report;
    get("align").hidden = !report;
    get("standalone").hidden = !!report;
    get("intro").hidden = !report;
    get("share-links").hidden = !!report;
    set("title", workout ? t("Mark nights after workouts", "Marquer les nuits après un entraînement") : report
      ? t("Mark nights by tag", "Marquer des nuits par tag")
      : t("When did I use this Oura tag?", "Quand ai-je utilisé ce tag Oura ?"));
    set("cancel", report ? t("Cancel", "Annuler") : t("Close", "Fermer"));
    const period = () => {
      set("span", t("Nights in this period", "Nuits de la période") + " · " + format().span(...range(), true));
    };
    get("window").hidden = !report || (report.prefs.bounds[0] <= report.span[0] && report.prefs.bounds[1] >= report.span[1]);
    if (report) period();
    status = {
      add: t("Add", "Ajouter"), marked: t("Already marked", "Déjà marquée"),
      missing: t("No night", "Sans relevé"), outside: t("Out of range", "Hors période"),
    };
    cancel = new AbortController();
    const listen = (id, event, fn) => get(id).addEventListener(event, fn, { signal: cancel.signal });
    listen("choose", "click", () => input.click());
    listen("picker", "change", () => {
      const files = Array.from(input.files);
      input.value = "";
      load(files);
    });
    listen("legacy", "click", () => choose("tag.csv"));
    listen("enhanced", "click", () => choose("enhancedtag.csv"));
    listen("lookup", "toggle", () => {
      if (lookup.open && tags && !comparison && !get("basis").textContent) {
        const selected = OuraRecords.isoDay(reportDay());
        day.value = selected || tags.map(tag => tag.dates.at(-1)).sort().at(-1);
        set("basis", (selected ? t("Night in the report", "Nuit du bilan") : t("Last tag in the file", "Dernier tag du fichier")) +
          " · " + format().date(day.value, true));
      }
      findDay();
    });
    listen("day", "input", findDay);
    for (const [id, step] of [["earlier", -1], ["later", 1]]) listen(id, "click", () => {
      if (!day.validity.valid) return;
      day.valueAsNumber += step * 86400000;
      findDay();
    });
    listen("filter", "input", filterTags);
    listen("filter", "keydown", event => {
      if (event.key === "Enter" && !event.isComposing && !name.disabled) name.focus();
    });
    listen("name", "change", () => {
      lookup.open = false;
      historyFor(tags[name.value]);
      show();
    });
    listen("year", "change", listMonths);
    listen("csv", "click", () => exportDates(false));
    listen("all", "click", () => exportDates(true));
    listen("xlsx", "click", () => {
      if (!box.open || comparison || !get("book").open || !tags?.length) return;
      const rows = tags.flatMap(tag => tag.dates.map(day => ({
        day, [tag.custom ? "custom" : "tag"]: tag.name,
      }))).sort((a, b) => a.day.localeCompare(b.day));
      const metricLabels = { tag: t("Oura tag", "Tag Oura"), custom: t("Custom tag", "Tag personnalisé") };
      try {
        download(NightWorkbook.file({ source: "oura", rows, keys: ["tag", "custom"] }, { metricLabels, t }, OuraArchive), "oura-tags.xlsx");
      } catch {
        set("error", t("Could not make this workbook. Try the date CSV for one tag.",
          "Classeur indisponible. Essayez le CSV des dates d’un tag."));
      }
    });
    listen("compare", "toggle", compareTag);
    listen("another", "click", () => name.focus());
    listen("when", "change", show);
    listen("length", "change", show);
    listen("whole", "change", () => {
      period();
      show();
    });
    listen("prev", "click", () => { offset -= size; page(); if (!offset) get("next").focus(); });
    listen("next", "click", () => { offset += size; page(); if (get("next").disabled) get("prev").focus(); });
    listen("apply", "click", () => {
      if (!preview?.add.length) return;
      const days = preview.add;
      const whole = get("whole").checked;
      const { apply } = comparison;
      close();
      apply(days, whole);
    });
    listen("cancel", "click", close);
    listen("retry", "click", () => {
      open(comparison);
      get("choose").focus();
    });
    listen("dialog", "close", () => { if (!box.open) reset(); });
    if (!box.open) box.showModal();
    box.scrollTop = 0;
  }

  function close() {
    if (box.open) box.close();
    reset();
  }
  return { open, close, accepts, load };
};
