// Snapshot the blank viewer before rendering any readings, even in a prefilled report.
const el = (id) => document.getElementById(id);
const all = (selector) => document.querySelectorAll(selector);
const marker = "<!" + "--OURA_YEAR_DATA-->";
let embedded = el("oura-year-data")?.content.textContent.trim();
el("oura-year-data")?.replaceWith(document.createComment("OURA_YEAR_DATA"));
const emptyPage = "<!doctype html>\n" + document.documentElement.outerHTML;
// Keep the open result when someone visits the project. Clones belong to the live page only.
for (const line of all(".tool-line")) {
  const link = document.querySelector("header .repo").cloneNode(true);
  const label = document.createElement("span");
  label.dataset.fr = "Code sur GitHub";
  label.textContent = "Source on GitHub";
  link.replaceChildren(label, link.querySelector("svg"));
  line.append(link);
}
const strings = Array.from(all("[data-fr]"), (node) => [node, node.textContent]);
const publicGroups = Array.from(all("#link-to optgroup"), (group) => [group, group.label]);
const originalLabels = Array.from(all("[aria-label]"), (node) => [node, node.getAttribute("aria-label")]);
const frenchLabels = {
  Year: "Année",
  "Nap dates": "Dates des siestes",
  "Monthly naps": "Siestes par mois",
  Measure: "Mesure",
  "Previous period": "Période précédente",
  "Next period": "Période suivante",
  "Selected period": "Période choisie",
  "Previous reading": "Relevé précédent",
  "Next reading": "Relevé suivant",
  "Previous date": "Date précédente",
  "Next date": "Date suivante",
  "Inspect a date": "Consulter une date",
  "Compare with": "Comparer avec",
  "Comparison period": "Période à comparer",
  "Measure to compare": "Mesure à comparer",
  "Medians by period": "Médianes par période",
  "Previous month": "Mois précédent",
  "Next month": "Mois suivant",
  "Calendar month": "Mois affiché",
  "Wake-up dates": "Dates de réveil",
  "Previous dates": "Dates précédentes",
  "Next dates": "Dates suivantes",
  "Difference by date": "Écart par date",
  "Paired readings by date": "Paires de mesures par date",
  Close: "Fermer",
  "Poster preview": "Aperçu de l’affiche",
  "Hours asleep": "Heures de sommeil",
  "Minutes asleep": "Minutes de sommeil",
  "Sleep by month": "Sommeil par mois",
  "Where to start": "Point de départ",
  "Print preview": "Aperçu avant impression",
};
const lang = new URLSearchParams(location.search).get("lang");
let fr = lang === "fr" || (lang !== "en" && navigator.language?.toLowerCase().startsWith("fr"));
const startRoutes = new Map([
  ["#reopen", "report"],
  ["#spreadsheet", "sheet"],
  ["#apple-spreadsheet", "sheet"],
  ["#sleep-log", "log"],
  ["#last-night", "latest"],
  ["#overnight", "trace"],
  ["#sleep-stages", "stages"],
  ["#sleep-totals", "totals"],
  ["#sleep-calendar", "calendar"],
  ["#sleep-clock", "timing"],
  ["#compare-devices", "source"],
  ["#compare-dates", "ranges"],
  ["#compare-years", "years"],
  ["#mark-nights", "marks"],
  ["#sleep-trends", "trends"],
  ["#sleep-by-weekday", "weekday"],
  ["#correlations", "correlations"],
]);
let startMode = "year";
let pendingGuide = false;
let dailyChoice = false;
let toolZip = null;
let fmt = YearFormat(fr);
const t = (a, b) => fmt.t(a, b);
let traces = null;
let rangeChoices = {};
let model = null,
  data = null,
  pin = -1,
  month = -1,
  hover = -1;
let baseline = null,
  chosenBaseline = null,
  compareByYear = false,
  drawing = null,
  busy = false;
const put = (id, value) => {
  el(id).textContent = value;
};
const node = (tag, text) => {
  const n = document.createElement(tag);
  n.textContent = text;
  return n;
};
const action = (id, fn) => {
  el(id).addEventListener("click", fn);
};
// A second tap can hit a date or a column that just appeared under the finger.
// Touch clicks can both have detail 1. Check only the first click in the
// destination, and leave keyboard activation (detail 0) alone.
function guardSecondTap(dialogId, openers) {
  const dialog = el(dialogId);
  let lastTap;
  const remember = ({ detail, timeStamp, clientX, clientY }) => {
    lastTap = detail ? { timeStamp, clientX, clientY } : null;
  };
  for (const id of openers) el(id).addEventListener("click", remember, true);
  dialog.addEventListener("close", () => { if (!dialog.open) lastTap = null; });
  dialog.addEventListener("click", event => {
    const tap = lastTap;
    lastTap = null;
    if (event.detail && tap && event.timeStamp - tap.timeStamp < 500 &&
        Math.hypot(event.clientX - tap.clientX, event.clientY - tap.clientY) <= 20) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
}
guardSecondTap("ranges-dialog", ["tag-dialog"]);
guardSecondTap("sheet-dialog", ["mark-sheet", "night-sheet", "save-sheet", "totals-range", "tools-list"]);
function alertUser(message, fileError) {
  put("notice", message);
  el("notice").hidden = !message;
  el("check-missing").hidden = !["NO_SLEEP_FILE", "NO_MAIN_SLEEP", "NIGHT_CONFLICT", "SHIFTED_ROWS"].includes(fileError);
  el("daily-only").hidden = fileError !== "DAILY_ONLY";
  el("android-help").hidden = fileError !== "HEALTH_CONNECT";
  if (message) el("notice").scrollIntoView({ block: "nearest" });
}
function showStart(mode) {
  startMode = mode;
  for (const name of ["year", ...startRoutes.values()]) el("start-" + name).hidden = name !== mode;
  el("to-trace").hidden = mode === "trace";
  el("to-sync").hidden = mode !== "year";
  for (const link of all(".questions a[href^='#']")) link.hidden = startRoutes.get(link.hash) === mode;
  const reopen = mode === "report";
  const needsTimeline = mode === "trace" || mode === "stages";
  const sleepOnly = mode === "log" || needsTimeline;
  el("quick-start").hidden = el("more-sources").hidden = reopen || needsTimeline;
  for (const id of ["export-label", "instructions", "format-oura", "reopen-start"]) el(id).hidden = reopen;
  el("reopen-label").hidden = !reopen;
  for (const id of ["include-daily", "help-daily"]) el(id).closest("label").hidden = sleepOnly || reopen;
  // Keep the choice while browsing tools. A tool with a hidden checkbox
  // must never read optional files, even on a return visit.
  el("include-daily").checked = dailyChoice && !sleepOnly && !reopen;
  el("reuse-option").hidden = reopen;
  if (reopen) el("reuse-zip").checked = false;
  el("include-tags").closest("label").hidden = mode !== "marks";
  if (mode !== "marks") el("include-tags").checked = false;
  updatePicker();
  document.title = {
    report: t("Reopen a sleep report | Oura Dashboard", "Rouvrir un bilan de sommeil | Oura Dashboard"),
    year: t("Your year in sleep | Oura Ring export viewer", "Votre année de sommeil | Export Oura Ring"),
    sheet: t("Sleep to Excel or CSV | Oura Dashboard", "Sommeil vers Excel ou CSV | Oura Dashboard"),
    stages: t("Compare Oura sleep stages across nights | Oura Dashboard", "Comparer les phases de sommeil Oura | Oura Dashboard"),
    latest: t("Last night vs the previous 28 days | Oura Dashboard", "Dernière nuit et 28 jours précédents | Oura Dashboard"),
    trace: t("Overnight heart rate and sleep stages | Oura Dashboard", "Pouls et phases de sommeil | Oura Dashboard"),
    weekday: t("Sleep by day of the week | Oura Dashboard", "Sommeil par jour de la semaine | Oura Dashboard"),
    trends: t("Oura sleep and HRV trends | Oura Dashboard", "Tendances du sommeil et de la VFC Oura | Oura Dashboard"),
    correlations: t("Oura sleep correlations | Oura Dashboard", "Corrélations du sommeil Oura | Oura Dashboard"),
    marks: t("Compare marked nights | Oura Dashboard", "Comparer les nuits marquées | Oura Dashboard"),
    totals: t("Monthly and annual sleep totals | Oura Dashboard", "Sommeil par mois et par année | Oura Dashboard"),
    timing: t("Your sleep clock | Oura Dashboard", "Vos horaires de sommeil | Oura Dashboard"),
    calendar: t("Sleep calendar | Oura Dashboard", "Calendrier de sommeil | Oura Dashboard"),
    source: t("Compare Oura Ring with another device | Oura Dashboard", "Comparer Oura à un autre appareil | Oura Dashboard"),
    years: t("Compare sleep on matching dates | Oura Dashboard", "Comparer son sommeil aux mêmes dates | Oura Dashboard"),
    ranges: t("Compare two periods of sleep | Oura Dashboard", "Comparer deux périodes de sommeil | Oura Dashboard"),
    log: t("Printable sleep log | Oura Dashboard", "Journal de sommeil à imprimer | Oura Dashboard"),
  }[mode];
}
function translate() {
  fmt = YearFormat(fr, model?.apple);
  document.documentElement.lang = fr ? "fr" : "en";
  showStart(startMode);
  for (const link of all("a[data-guide]")) link.href = addressFor(link.dataset.guide);
  previewAddress();
  refreshPriorLinks();
  for (const [entry, english] of strings) entry.textContent = t(english, entry.dataset.fr);
  for (const [group, label] of publicGroups) group.label = t(label, group.dataset.labelFr);
  for (const [entry, label] of originalLabels)
    entry.setAttribute("aria-label", t(label, frenchLabels[label] ?? label));
  put("help-names", el("csv-set").textContent);
  put("language", t("FR", "EN"));
  el("language").lang = t("fr", "en");
  el("oura-guide").href = t(
    "https://support.ouraring.com/hc/en-us/articles/360025441594-Export-Share-Your-Oura-Data",
    "https://support.ouraring.com/hc/fr/articles/360025441594",
  );
  el("language").setAttribute("aria-label", t("FR · Afficher en français", "EN · Switch to English"));
  if (model) render({ keepDate: true });
}
action("language", () => {
  fr = !fr;
  alertUser("");
  translate();
});
for (const button of all("dialog .close")) button.onclick = () => button.closest("dialog").close();
for (const dialog of all("dialog"))
  dialog.addEventListener("click", (e) => {
    // A stray tap must not discard an edit or expose a report while someone scans the code.
    if (e.target !== dialog || dialog.id === "quick-dialog" || dialog.id === "phone-dialog") return;
    // Reopening a ZIP shrinks the dialog under the pointer. A second tap can hit the backdrop.
    if (dialog.id === "days-dialog" && !el("days-progress").hidden) return;
    if (dialog.classList.contains("annual-file") && dialog.querySelector('[id$="-progress"]:not([hidden])')) return;
    const rect = dialog.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom)
      dialog.close();
  });
for (const id of ["instructions", "export-help", "android-help"])
  action(id, () => {
    if (!model && !busy) el("help-dialog").showModal();
  });
for (const id of ["compare-help", "waiting-health"])
  action(id, () => {
    if (model || busy) return;
    el("help-dialog").close();
    offerHealth(null);
  });
for (const id of ["privacy", "privacy-note"]) action(id, () => el("privacy-dialog").showModal());

// Copy or share only a public address, including from a private report.
function addressFor(key) {
  const path = destinations.get(key) ?? "";
  return publicSite + (Array.isArray(path) ? t(...path) : path);
}
const publicTarget = () => addressFor(el("link-to").value);
const refreshLinks = publicLinks({
  copy: el("copy-public"),
  share: el("share-public"),
  status: el("copy-status"),
  address: publicTarget,
  copied: () => el("link-to").value === "viewer"
    ? t("Link to the empty viewer copied.", "Lien du lecteur vide copié.")
    : t("Public link copied.", "Lien public copié."),
  unavailable: () => t("Sharing unavailable. Copy this link", "Partage indisponible. Copiez ce lien"),
});
let nextReportLink;
function routeKey() {
  const entry = Array.from(destinations).find(([, route]) => route === location.hash);
  return entry?.[0] ?? "viewer";
}
function previewAddress(key) {
  if (key) {
    el("link-to").value = key;
    nextReportLink = undefined;
  }
  refreshLinks();
  put("public-address", publicTarget());
}
el("link-to").onchange = () => previewAddress(el("link-to").value);

function drawCode(ctx, url, scale) {
  const bits = atob(publicCodes.get(url));
  // Fixed public code, with four blank modules on each side.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 45 * scale, 45 * scale);
  ctx.fillStyle = "#000";
  for (let i = 0; i < 37 * 37; i++) {
    if (bits.charCodeAt(i >> 3) & (1 << (i % 8)))
      ctx.fillRect((4 + i % 37) * scale, (4 + Math.floor(i / 37)) * scale, scale, scale);
  }
}
action("show-code", () => {
  const url = publicTarget();
  drawCode(el("phone-code").getContext("2d"), url, 6);
  put("phone-title", el("link-to").selectedOptions[0].textContent);
  put("phone-address", url);
  el("phone-dialog").showModal();
  el("phone-dialog").scrollTop = 0;
});

function groupValue(stats) {
  return fmt.groupValue(data.key, stats);
}
function pair(id, rows, value = groupValue) {
  el(id).replaceChildren(
    ...rows.map(([label, stats]) => {
      const entry = node("div", "");
      entry.append(node("span", label), node("b", value(stats)), node("small", fmt.nights(stats.count)));
      return entry;
    }),
  );
}

function changeStats() {
  if (baseline === "weeks") return null;
  return OuraYear.comparison(model, data, baseline, baseline !== null && el("matched").checked);
}
function changeLabel(change, uncertain) {
  return uncertain ? t("Unclear direction", "Sens incertain") : fmt.change(data.key, change);
}
function compare() {
  el("years-unavailable").hidden = !compareByYear || Number.isInteger(baseline);
  el("change-year").hidden = !Number.isInteger(baseline);
  if (baseline === "weeks") {
    const { counts, medians, change, periods } = QuickNights.report(model, data.year, OuraYear.median);
    put("change-title", t("Medians", "Médianes"));
    el("matched-box").hidden = true;
    el("change").classList.remove("small");
    put("change", QuickNights.difference(change, t));
    el("periods").hidden = false;
    pair(
      "periods",
      periods.map((days, i) => [fmt.span(days[0], days[6], true), { count: counts[i], median: medians[i] }]),
      (stats) => QuickNights.time(stats.median),
    );
    put("range-note", t(
      "Two seven-day periods from your entries. Edit your nights to change the end date.",
      "Deux périodes de sept jours d’après votre saisie. Modifiez vos nuits pour changer la date de fin.",
    ));
    return;
  }
  const yearMode = Number.isInteger(baseline);
  const history = baseline === "history";
  const comparison = changeStats();
  const both = yearMode && el("matched").checked;
  el("matched-box").hidden = !yearMode;
  put(
    "change-title",
    yearMode ? data.year + t(" compared with", " par rapport à") : t("First vs. second half", "Les deux moitiés"),
  );
  el("change").classList.toggle("small", comparison?.change == null);
  el("periods").hidden = !comparison;
  if (!comparison) {
    put("change-title", t("First reading", "Premier relevé"));
    put("change", fmt.date(data.first, true) + " · " + fmt.value(data.key, data.median));
    el("periods").replaceChildren();
    put(
      "range-note",
      t(
        "Open a longer history to compare two periods.",
        "Ouvrez un historique plus long pour comparer deux périodes.",
      ),
    );
    return;
  }
  const { earlier, selected, change } = comparison;
  const noMatches = both && !selected.count;
  el("periods").hidden = noMatches;
  put(
    "change",
    noMatches
      ? t("No matching dates", "Aucune date commune")
      : comparison.ambiguous
        ? t(
            "Times vary too widely for a single typical time.",
            "Les horaires sont trop dispersés pour donner une heure habituelle.",
          )
        : change === null && !comparison.uncertain
          ? t(
              "A difference needs five measured nights in each period.",
              "L’écart nécessite cinq nuits mesurées dans chaque période.",
            )
          : changeLabel(change, comparison.uncertain),
  );
  pair("periods", [
    [yearMode ? String(baseline) : fmt.span(earlier.from, earlier.to, history), earlier],
    [yearMode ? String(data.year) : fmt.span(selected.from, selected.to, history), selected],
  ]);
  const measured = (year, group) => year + " · " + (group.count
    ? fmt.span(group.from, group.to) : t("No readings", "Sans relevé"));
  const metric = fmt.metricLabels[data.key];
  put(
    "range-note",
    noMatches
      ? t(
          "Choose History above to compare the first and second halves of your history.",
          "Choisissez Historique ci-dessus pour comparer les deux moitiés de la période.",
        )
      : yearMode
        ? both
          ? fmt.span(selected.from, selected.to) + " · " + metric + t(
              " · Medians for matching dates only. Weekdays may differ.",
              " · Médianes des dates communes. Les jours de la semaine peuvent différer.",
            )
          : measured(baseline, earlier) + "\n" + measured(data.year, selected) + "\n" + metric +
            t(" · Medians within the span of ", " · Médianes sur la période de ") + data.year +
            t(". The dates may differ.", ". Les dates peuvent différer.")
        : history
          ? t(
              "Second half minus first half across all years. The split uses calendar days, including gaps.",
              "Seconde moitié moins première moitié de tout l’historique. Le découpage compte aussi les jours sans relevé.",
            )
          : t(
              "The second half is compared with the first. Each uses its own median.",
              "La seconde moitié est comparée à la première, selon la médiane de chacune.",
            ),
  );
  if (comparison.uncertain) el("range-note").append(t(
    " The two clock times give conflicting directions. Check both ends of each night.",
    " Les deux horaires donnent des sens incompatibles. Vérifiez le début et la fin de chaque nuit.",
  ));
}
function showWeekdays() {
  const list = el("week-days"), axis = el("week-axis");
  list.replaceChildren();
  axis.replaceChildren();
  put("week-title", "");
  put("week-note", "");
  if (!data || !el("week-profile").open) return;
  const { key, year, min, max, byWeekday, fraction } = data;
  const names = t("Monday Tuesday Wednesday Thursday Friday Saturday Sunday",
    "Lundi Mardi Mercredi Jeudi Vendredi Samedi Dimanche").split(" ");
  put("week-title", fmt.metricLabels[key] + " · " + year);
  const when = key === "steps" || key === "burn"
    ? t("Monday shows Sunday’s activity. ", "Le lundi indique l’activité du dimanche. ")
    : t("By report date. Monday usually means Sunday night into Monday. ",
        "Par date du bilan. Le lundi correspond en général à la nuit de dimanche à lundi. ");
  put("week-note", when + t(
    "One dot per night. Each line marks that weekday’s median. Counts show nights measured out of all dates for that weekday.",
    "Un point par nuit, un trait pour la médiane de chaque jour. Les comptes indiquent les nuits mesurées sur tous les lundis, mardis, etc.",
  ) + (data.clock ? t(
    " Nearby times can appear at opposite ends of the scale.",
    " Deux heures proches peuvent se trouver aux extrémités de l’échelle.",
  ) : ""));
  if (min === max) axis.append(node("span", fmt.value(key, min)));
  else axis.append(node("span", fmt.value(key, min)), node("span", fmt.value(key, max)));
  byWeekday.forEach((row, i) => {
    const item = node("li", "");
    const line = node("span", "");
    line.className = "week-line";
    line.setAttribute("aria-hidden", "true");
    const mark = (tag, value) => {
      const dot = node(tag, "");
      dot.style.left = (100 * fraction(value)) + "%";
      line.append(dot);
    };
    for (const day of row.days) if (day.value != null) mark("i", day.value);
    if (row.median != null) mark("strong", row.median);
    item.append(node("span", names[i]), node("b", groupValue(row)),
      node("small", row.count + " / " + row.days.length), line);
    list.append(item);
  });
}
el("week-profile").ontoggle = showWeekdays;

function renderInsights() {
  // Coverage can differ between sleep, HRV and the other readings. Only a
  // deliberate selection should carry over when the automatic choice changes.
  const choices = OuraYear.comparisonOptions(model, data, chosenBaseline);
  const weekly = QuickNights.report(model, data.year, OuraYear.median);
  baseline = weekly ? chosenBaseline ?? "weeks" : choices.selected;
  // Keep an explicit year comparison even when switching to a year or measure
  // with too few matching nights for a difference.
  if (compareByYear && choices.years.length) {
    baseline = Number.isInteger(choices.selected)
      ? choices.selected
      : choices.years.find(year => year < data.year) ?? choices.years.at(-1);
  }
  el("baseline").replaceChildren(
    ...(weekly ? [new Option(t("Two weeks", "Deux semaines"), "weeks", false, baseline === "weeks")] : []),
    ...choices.years.map((y) => new Option(String(y), String(y), false, y === baseline)),
    new Option(t("History", "Historique"), "history", false, baseline === "history"),
  );
  el("baseline").hidden = baseline === null;
  compare();
  const { weekdays, weekend } = data;
  const enough = Math.min(weekdays.count, weekend.count) >= 5;
  put(
    "week-change",
    enough && (weekend.median == null || weekdays.median == null)
      ? t("Times vary", "Horaires variables")
      : changeLabel(data.weekChange, data.weekUncertain),
  );
  pair("groups", [
    [t("Mon – Fri", "Lun – Ven"), weekdays],
    [t("Sat – Sun", "Sam – Dim"), weekend],
  ]);
  showWeekdays();
  el("months").replaceChildren(
    ...data.months.map((m) => {
      const index = m.month;
      const button = node("button", "");
      const bar = node("i", "");
      if (m.median != null) {
        const fraction = data.fraction(m.median);
        bar.style.setProperty("--bar", YearArt.tone(fraction));
        bar.style.setProperty("--amount", Math.round(15 + 76 * fraction) + "px");
      }
      const short = fmt.labels[index].slice(0, 1) + fmt.labels[index].slice(1).toLowerCase();
      button.append(bar, node("span", short));
      button.setAttribute("aria-label", monthLabel(m, short));
      button.title = monthLabel(m);
      button.onclick = (event) => {
        setMonth(month === index ? -1 : index);
        // Keep the month buttons in view when navigating by keyboard.
        if (event.detail && window.innerWidth <= 790) el("dial").scrollIntoView({ block: "start" });
      };
      return button;
    }),
  );
  updateMonth();
}
function monthLabel(m, name = fmt.months[m.month]) {
  return [name, groupValue(m), fmt.nights(m.count)].join(" · ");
}
function setMonth(index) {
  month = index;
  pin = hover = -1;
  updateMonth();
  syncDate();
  draw();
}
el("scope").onchange = () => setMonth(Number(el("scope").value));
function updateMonth() {
  el("scope").value = String(month);
  for (const [index, button] of all("#months button").entries())
    button.setAttribute("aria-pressed", String(index === month));
  const shown = month >= 0 ? data.months[month] : data.months[data.valid.at(-1).month];
  put("month-label", monthLabel(shown));
}
el("baseline").onchange = () => {
  const value = el("baseline").value;
  chosenBaseline = baseline = ["history", "weeks"].includes(value) ? value : Number(value);
  compareByYear = Number.isInteger(baseline);
  compare();
};
el("matched").onchange = compare;

function draw() {
  if (!data) return;
  const selected = hover < 0 ? pin : hover;
  const d = data.days[selected];
  const group = data.months[month];
  const count = fmt.nights(group ? group.count : data.valid.length);
  const stats = group ?? { median: data.median, count: data.valid.length };
  const value = d ? fmt.value(data.key, d.value) : groupValue(stats);
  const label = fmt.metricLabels[data.key];
  put("center-label", d ? fmt.date(d.day) : group ? fmt.months[month] + " · " + label : label);
  put("center-value", value);
  el("center-value").classList.toggle("wide", value.length > 9);
  put(
    "center-caption",
    d
      ? d.value == null
        ? t("No reading", "Sans relevé")
        : label
      : group && !group.count
        ? t("No reading", "Sans relevé")
        : stats.median == null
          ? count
          : t("Median", "Médiane") + " · " + count,
  );
  YearArt.chart(el("wheel"), data, fmt.labels, selected, month);
}
function initialDate() {
  if (month < 0) return data.valid.at(-1);
  const group = data.months[month];
  return group.days.find((day) => day.value != null) ?? group.days[0];
}
// The strip describes the date under the wheel, not the year or month median.
// Keep exact seconds here so the components can be checked against total sleep.
function showStages(day) {
  const box = el("night-stages");
  box.replaceChildren();
  box.hidden = !OuraYear.available(model, data.year).some((key) => ["light", "core", "rem"].includes(key));
  if (box.hidden) return;
  const night = model.days.get(day);
  const values = [model.apple ? night?.core : night?.light, night?.deep, night?.rem];
  const labels = [
    model.apple ? t("Core", "Lent") : t("Light", "Léger"),
    t("Deep", "Profond"),
    t("REM", "Paradoxal"),
  ];
  const when = fmt.date(day, true);
  const head = node("div", "");
  head.append(node("b", t("Sleep stages", "Phases de sommeil")), node("span", when));
  box.append(head);
  if (values.every((n) => n == null)) {
    box.append(node("p", t("No stages recorded for this date.", "Aucune phase enregistrée à cette date.")));
    return;
  }

  const strip = node("div", "");
  strip.className = "stage-strip";
  strip.setAttribute("aria-hidden", "true");
  const series = node("dl", "");
  const complete = values.every((n) => n != null);
  const mismatch = OuraYear.stageMismatch(night);
  const addsUp = complete && !mismatch;
  const two = (part) => String(part).padStart(2, "0");
  const time = (n) => Math.floor(n / 3600) + ":" + two(Math.floor(n / 60) % 60) + ":" + two(n % 60);
  for (const [i, seconds] of values.entries()) {
    if (addsUp) {
      const segment = node("span", "");
      segment.style.flexGrow = seconds;
      strip.append(segment);
    }
    const item = node("div", "");
    const duration = seconds == null ? t("Missing", "Absente") : time(seconds);
    item.append(node("dt", labels[i]), node("dd", duration));
    series.append(item);
  }
  if (addsUp) box.append(strip);
  box.append(series);
  box.append(node("p", t("Time asleep", "Temps de sommeil") + " · " + time(night.sleep) + " (h:mm:ss)"));
  if (mismatch)
    box.append(node("p", t("These stages don’t add up to time asleep.", "Le total des phases diffère de la durée du sommeil.")));
}
function downloadTrace(rows, key, utc = false) {
  const csv = NightTrace.csv(rows, key, utc ? PulseTime.clock : null);
  if (!csv) return;
  const prefix = { pulse: "heart-rate", variability: "hrv", phases: "stages", movement: "movement" }[key];
  const dates = rows.length === 1 ? rows[0].day : rows[0].day + "_" + rows.at(-1).day;
  download(new Blob([csv], { type: "text/csv;charset=utf-8" }), "oura-" + prefix + (utc ? "-utc-" : "-") + dates + ".csv");
}
const traceView = NightTraceView({
  el, node, put, t, downloadTrace,
  readings: () => ({ days: model.days, traces }),
  neighbours: (day, key) => NightTrace.neighbours(traces, day, key),
  dateLabel: (day) => fmt.date(day, true),
  browse: (day, key) => inspectNight(day, null, key),
});
const stageMap = StageMapView({ el, node, t, inspect: inspectNight, downloadTrace });
let lastStageDate = null;
// A month zoom starts at its first reading. The comparison looks back from
// the latest stages in that view unless the person selected a specific night.
function throughStages(day, selected) {
  if (selected && traces.get(day)?.phases) return day;
  const dates = month < 0 ? data.days : data.months[month].days;
  return dates.findLast((date) => traces.get(date.day)?.phases)?.day ?? lastStageDate;
}
function openStageMap() {
  if (!lastStageDate) return;
  const inDetail = el("trace-dialog").open;
  const through = inDetail ? traceView.day() : throughStages(el("date").value, pin >= 0);
  if (inDetail) el("trace-dialog").close();
  stageMap.start(model.days, traces, through, fmt);
}
action("open-map", openStageMap);
action("trace-map", openStageMap);
function showTrace(day) {
  const trace = traces?.get(day);
  let issue = "";
  if (trace?.error === "bounds") issue = t(
    "Can’t align this night’s readings. Check the start and end times in the original file.",
    "Impossible d’aligner ces relevés. Vérifiez les heures de début et de fin dans le fichier d’origine.",
  );
  else if (trace?.error === "conflict") issue = t(
    "Two copies agree on this night’s totals but differ on its timeline. Only the totals are shown.",
    "Les deux versions de cette nuit donnent les mêmes totaux mais des séries différentes. Seuls les totaux sont affichés.",
  );
  else if (trace?.error === "totals") issue = t(
    "Only totals are available for the selected sleep. Readings from a different session are left out.",
    "Seuls les totaux sont disponibles pour le sommeil retenu. Les relevés d’une autre période sont écartés.",
  );
  else if (trace?.error) issue = t("No usable overnight series for this date.", "Aucune série de relevés utilisable à cette date.");
  else if (traces && !trace && model?.days.has(day)) issue = t(
    "This date has totals only. Choose another night to see the chart.",
    "Seuls les totaux sont disponibles à cette date. Choisissez une autre nuit pour voir le graphique.",
  );
  el("open-trace").hidden = !trace || Boolean(issue);
  showMainSleeps(day);
  const group = model?.mainSleeps?.get(day);
  if (group) {
    const reason = group.some(({ sleep }, i) => i && sleep === group[0].sleep)
      ? mainSleepChoice(t)
      : t(
        "Several main sleeps on this date. Only the longest counts. Records may overlap.",
        "Plusieurs sommeils principaux à cette date. Seul le plus long compte. Les périodes peuvent se chevaucher.",
      );
    issue = [reason, issue].filter(Boolean).join(" ");
  }
  el("trace-issue").hidden = !issue;
  put("trace-issue", issue);
}
// Find a sleep by its recorded end without changing the dates used in any totals.
function linkEndDates(payload) {
  const links = new Map();
  const add = (day, end) => {
    if (!end || end === day) return;
    if (!links.has(end)) links.set(end, new Set());
    links.get(end).add(day);
  };
  for (const [day, end] of payload.otherEndDates ?? []) add(day, end);
  for (const [day, group] of payload.mainSleeps ?? []) {
    for (const { end } of group) add(day, end?.day);
  }
  return links;
}
function seeNight(day) {
  const index = data.days.findIndex(d => d.day === day);
  if (index < 0) return;
  if (data.key !== "sleep") {
    data = OuraYear.describe(model, data.year, "sleep");
    render();
  }
  selectDay(index);
  el("date").focus({ preventScroll: true });
  el("date").scrollIntoView({ block: "center" });
}
function showMainSleeps(day) {
  const links = el("sleep-links");
  links.replaceChildren();
  for (const date of model?.endsOn?.get(day) ?? []) {
    const label = fmt.date(date, true);
    const excluded = model.otherEndDates?.get(date) !== day;
    const title = excluded
      ? t("Excluded sleep", "Sommeil écarté") + " · " + fmt.endDate(day)
      : model.days.has(day) ? t("Another sleep ended this day", "Un autre sommeil se termine ce jour-là") : fmt.endDate(day);
    const link = node("button", title + " · " + t("See Oura date ", "Voir le relevé Oura du ") + label);
    link.className = "learn";
    link.onclick = () => {
      const year = Number(date.slice(0, 4));
      if (year === data.year) selectDay(data.days.findIndex((item) => item.day === date));
      else selectYear(year, date);
      if (excluded) el("main-sleeps").open = true;
      el("date").focus();
    };
    links.append(link);
  }
  links.hidden = !links.childElementCount;

  const box = el("main-sleeps");
  const rows = el("main-ranges");
  const group = model?.mainSleeps?.get(day);
  box.hidden = !group;
  if (box.dataset.day !== day) box.open = false;
  box.dataset.day = group ? day : "";
  rows.replaceChildren();
  put("main-count", "");
  put("main-choice", "");
  if (!group) return;
  put("main-count", group.length + t(" sleep records for this date", " périodes pour cette date"));
  el("main-choice").hidden = group.every(({ start, end }) => start && end);
  if (!el("main-choice").hidden) put("main-choice", t(
    "Some local times can’t be confirmed. Check the dates, times and UTC offsets in the original CSV.",
    "Certains horaires locaux sont incertains. Vérifiez les dates, les heures et les décalages UTC dans le CSV d’origine.",
  ));
  const stamp = (s) => s ? fmt.date(s.day, true) + " " + fmt.value("wake", s.clock) : t("local time unknown", "heure locale inconnue");
  const limit = 8;
  for (const [i, { start, end, sleep }] of group.slice(0, limit).entries()) {
    const row = node("li", "");
    const label = i ? t("Excluded", "Écarté") : t("In report", "Retenu");
    row.append(node("strong", label + " · " + SleepTotals.duration(sleep, fmt)));
    const range = !start && !end ? t("Local times unknown", "Horaires locaux inconnus")
      : start && end && start.day === end.day
      ? fmt.date(start.day, true) + " · " + fmt.value("bed", start.clock) + t(" to ", " à ") + fmt.value("wake", end.clock)
      : stamp(start) + t(" to ", " à ") + stamp(end);
    row.append(node("span", range));
    rows.append(row);
  }
  if (group.length > limit) rows.append(node("li", t(
    "See the original CSV for the remaining records.",
    "Consultez le CSV d’origine pour les autres relevés.",
  )));
}
function recordedEnd(day) {
  const end = model.otherEndDates?.get(day);
  return end ? fmt.endDate(end) : "";
}
function inspectNight(day, anchor, preferred) {
  const trace = traces?.get(day);
  const night = model.days.get(day);
  if (!trace || trace.error) return;
  el("trace-map").hidden = !lastStageDate || el("map-dialog").open;
  traceView.start(trace, day, fmt.date(day, true), night?.bed == null || night.wake == null, anchor, recordedEnd(day), preferred);
}
function openTrace() {
  inspectNight((data.days[pin] ?? initialDate()).day);
}
action("open-trace", openTrace);
const refreshPriorLinks = emptyToolLinks(id => el("prior-" + id), t, () => addressFor("latest"));
el("prior").ontoggle = refreshPriorLinks;
function showPrior(day) {
  const list = el("prior-days");
  list.replaceChildren();
  el("prior").hidden = false;
  const history = OuraYear.priorNights(model, day);
  el("prior-rule").hidden = !history;
  if (!history) {
    put("prior-window", t("No main sleep on ", "Aucune nuit enregistrée le ") + fmt.date(day, true) + ".");
    return;
  }
  const { rows, from, to } = history;
  put("prior-window", t("Prior 28 days · ", "28 jours avant · ") + fmt.span(from, to, true));
  for (const { key, value, count, median, change } of rows) {
    const row = node("div", "");
    row.append(node("dt", fmt.metricLabels[key]));
    const reading = node("dd", "");
    reading.append(node("strong", value == null ? t("No reading", "Sans relevé") : fmt.value(key, value)));
    if (change != null) reading.append(node("span", fmt.change(key, change)));
    const base = median == null ? t("Too few nights", "Trop peu de nuits")
      : t("Median ", "Médiane ") + fmt.value(key, median);
    row.append(reading, node("dd", base + " · " + count + t(" / 28 nights", " / 28 nuits")));
    list.append(row);
  }
}
function openLatest() {
  const year = model.years[0];
  const day = model.byYear.get(year).reduce((last, row) => row.day > last ? row.day : last, "");
  if (year === data.year) selectDay(data.days.findIndex(d => d.day === day));
  else selectYear(year, day);
  const panel = el("prior");
  panel.open = true;
  panel.querySelector("summary").focus({ preventScroll: true });
  el("date").closest(".scrub").scrollIntoView({ block: "start" });
}
function syncDate() {
  const chosen = data.days[pin];
  const { day, value } = chosen ?? initialDate();
  showStages(day);
  showPrior(day);
  showTrace(day);
  if (lastStageDate) {
    const end = fmt.date(throughStages(day, pin >= 0), true);
    put("open-map", t("Compare stages through " + end, "Comparer les phases jusqu’au " + end));
  }
  if (el("date").value !== day) el("date").value = day;
  el("date").removeAttribute("aria-invalid");
  el("back").disabled = day === data.days[0].day && !model.byYear.has(data.year - 1);
  el("next").disabled = day === data.days.at(-1).day && !model.byYear.has(data.year + 1);
  el("reset-view").disabled = pin < 0;
  put(
    "selected",
    [
      fmt.date(day, true),
      fmt.metricLabels[data.key],
      value == null ? t("No reading", "Sans relevé") : fmt.value(data.key, value),
      recordedEnd(day),
      fmt.clockChange(model.offsetChanges?.get(day)),
    ].filter(Boolean).join(" · "),
  );
}
function selectDay(index, event) {
  pin = index;
  hover = -1;
  if (month >= 0 && pin >= 0) month = data.days[pin].month;
  updateMonth();
  syncDate();
  draw();
  if (event?.detail === 0 && event.currentTarget.disabled) el("date").focus();
}
function pointIndex(e) {
  const rect = el("wheel").getBoundingClientRect();
  const group = data.months[month];
  const pos = YearArt.dayAt(
    (640 * (e.clientX - rect.left)) / rect.width - 320,
    (640 * (e.clientY - rect.top)) / rect.height - 320,
    group ? group.days.length : data.days.length,
  );
  return pos < 0 || !group ? pos : pos + group.start;
}
function preview(index) {
  if (index === hover) return;
  hover = index;
  if (!drawing)
    drawing = requestAnimationFrame(() => {
      drawing = null;
      draw();
    });
}
el("wheel").addEventListener("pointermove", (e) => {
  if (e.pointerType === "mouse" && data) preview(pointIndex(e));
});
el("wheel").addEventListener("pointerleave", () => preview(-1));
el("wheel").onclick = (e) => selectDay(pointIndex(e));
action("reset-view", (event) => selectDay(-1, event));
function enteredYear() {
  return el("date").valueAsDate?.getUTCFullYear() ?? 0;
}
function showMissingYear() {
  const field = el("date");
  const year = enteredYear();
  field.setAttribute("aria-invalid", "true");
  put("selected", t("No nights recorded for " + year + ".", "Aucune nuit enregistrée en " + year + "."));
  el("prior").hidden = el("night-stages").hidden = el("open-trace").hidden = el("trace-issue").hidden = true;
  showMainSleeps(field.value);
  el("back").disabled = el("next").disabled = true;
  el("reset-view").disabled = false;
}
el("date").onchange = () => {
  if (!data) return;
  const field = el("date");
  const day = field.value;
  const year = enteredYear();
  // A leading zero and the first digits of a year can each fire change.
  // Replacing the value mid-entry moves the cursor to a different date part.
  if (year < 1000) {
    if (document.activeElement !== field) syncDate();
    return;
  }
  if (!model.byYear.has(year)) {
    pin = hover = -1;
    draw();
    showMissingYear();
    return;
  }
  if (year !== data.year) selectYear(year, day);
  else selectDay(data.days.findIndex((d) => d.day === day));
};
el("date").onblur = () => {
  // Keep a complete date and its explanation visible even outside the range.
  if (data && enteredYear() < 1000) syncDate();
};
for (const [id, delta] of [
  ["back", -1],
  ["next", 1],
])
  action(id, (event) => {
    const current = pin >= 0 ? pin : initialDate().index;
    const i = current + delta;
    if (data.days[i]) selectDay(i, event);
    else {
      const year = data.year + delta;
      if (model.byYear.has(year)) selectYear(year, year + (delta < 0 ? "-12-31" : "-01-01"));
    }
  });

function renderTable() {
  const table = el("night-table");
  const head = table.querySelector("thead"),
    body = table.querySelector("tbody");
  head.replaceChildren();
  body.replaceChildren();
  const offsets = el("night-offsets");
  offsets.hidden = true;
  offsets.textContent = "";
  if (!table.open || !data) return;
  const keys = OuraYear.available(model, data.year);
  offsets.textContent = fmt.offsetNote(model.offsetChanges, { keys, rows: model.byYear.get(data.year) });
  offsets.hidden = !offsets.textContent;
  const row = node("tr", "");
  for (const title of ["Date", ...keys.map((key) => fmt.metricLabels[key])]) {
    const th = node("th", title);
    th.scope = "col";
    row.append(th);
  }
  head.append(row);
  const fragment = document.createDocumentFragment();
  const flags = healthFlags(model.apple, t);
  for (const d of data.days) {
    if (!d.row) continue;
    const tr = node("tr", "");
    const th = node("th", d.day);
    th.scope = "row";
    if (flags.has(d.day)) th.append(node("small", flags.get(d.day)));
    const change = fmt.clockChange(model.offsetChanges?.get(d.day));
    if (change) th.append(node("small", change));
    tr.append(th);
    for (const key of keys) tr.append(node("td", fmt.value(key, d.row[key])));
    fragment.append(tr);
  }
  body.append(fragment);
}
el("night-table").ontoggle = renderTable;
el("night-download").onclick = () => {
  if (!model || !data) return;
  const file = new Blob([OuraRecords.csv(model, data.year)], { type: "text/csv;charset=utf-8" });
  const prefix = model.demo ? "oura-demo" : model.apple ? "apple-health" : model.manual ? "manual" : "oura";
  download(file, prefix + "-nights-" + data.year + ".csv");
};

const yearShortcuts = ["other-year", "totals-other-year", "calendar-other-year", "week-other-year"];
function clearYearContext() {
  el("year-context").hidden = true;
  put("file-count", "");
  for (const id of yearShortcuts) {
    el(id).onclick = null;
    el(id).hidden = true;
    put(id, "");
  }
}
function renderYearContext() {
  const other = model.years.filter((year) => year !== data.year);
  if (!other.length) return clearYearContext();
  el("year-context").hidden = false;
  // The first days of January can hide almost the entire file on a phone.
  // Counts here always describe nights in the file, independently of the metric.
  const count = (year) => model.byYear.get(year).length;
  const target = other.reduce((a, b) => (count(b) > count(a) ? b : a));
  put("file-count", fmt.nights(model.days.size) + (model.manual ? t(" in total", " au total") : t(" in this file", " dans le fichier")));
  // A direct link opens below the header. Keep the last two recorded years
  // one tap apart there, even if an older year has more nights.
  for (const id of yearShortcuts) {
    const next = id === "other-year" ? target : other[0];
    el(id).hidden = false;
    put(id, t("View ", "Voir ") + next + " · " + fmt.nights(count(next)));
    el(id).onclick = () => {
      selectYear(next);
      if (id === "week-other-year") el("week-profile").scrollIntoView({ block: "start" });
    };
  }
}

function render({ focusMetric = false, savedRelation = null, keepDate = false } = {}) {
  const keys = OuraYear.available(model, data.year);
  el("metrics").replaceChildren(
    ...keys.map((key) => {
      const button = node("button", fmt.metricLabels[key]);
      button.setAttribute("aria-pressed", String(key === data.key));
      button.onclick = () => {
        data = OuraYear.describe(model, data.year, key);
        hover = -1;
        render({ focusMetric: true });
      };
      return button;
    }),
  );
  if (focusMetric) el("metrics").querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
  el("scope").replaceChildren(
    new Option(t("Full year", "Année entière"), "-1"),
    ...fmt.months.map((label, index) => new Option(label, String(index))),
  );
  const { year, key, valid, first, last, min, max } = data;
  const span = first === last ? fmt.date(first) : fmt.span(first, last);
  const daySpan = valid.at(-1).index - valid[0].index + 1;
  const coverage =
    daySpan === 1
      ? t("1 recorded night", "1 nuit mesurée")
      : t(valid.length + " of " + daySpan + " nights measured", valid.length + " nuits sur " + daySpan);
  put("report-prefix", model.manual ? t("Sleep", "Sommeil") : t("Your sleep in", "Votre sommeil en"));
  put("coverage", span + " · " + (model.manual ? fmt.nights(valid.length) : coverage));
  renderYearContext();
  el("manual").hidden = el("manual-method").hidden = !model.manual;
  el("oura-method").hidden = !!model.apple || model.manual;
  el("apple-method").hidden = el("apple-report").hidden = !model.apple;
  el("check-minutes").hidden = !model.checkMinutes;
  el("hidden-clocks").hidden = !model.hiddenClocks;
  el("assumed-clocks").hidden = !model.assumedClocks;
  if (model.apple) {
    el("apple-counts").hidden = model.apple.fromCsv;
    put(
      "apple-report",
      t(
        "Apple Health · Longest recorded sleep per wake date. These estimates can differ from Oura.",
        "Apple Santé · Plus longue période de sommeil par date de réveil. Ces estimations peuvent différer d’Oura.",
      ) +
        " " +
        healthQuality(model.apple, t),
    );
    put(
      "apple-counts",
      t(
        "All imported years · Other sleep periods excluded: " +
          model.apple.extra +
          " · Days with overlapping stages: " +
          model.apple.overlaps +
          ".",
        "Toutes les années importées · Autres périodes écartées : " +
          model.apple.extra +
          " · Jours avec des phases superposées : " +
          model.apple.overlaps +
          ".",
      ),
    );
  }
  put(
    "chart-help",
    t(
      "One stroke per night. Zoom to a month to tap a night, or move one day at a time with the arrows.",
      "Chaque trait représente une nuit. Agrandissez un mois pour choisir une nuit au toucher ou avancez jour par jour avec les flèches.",
    ),
  );
  el("partial-import").hidden = !model.partialImport;
  el("unused-cells").hidden = !model.unread;
  if (model.unread) {
    const counts = Object.entries(model.unread).map(([key, n]) => fmt.metricLabels[key] + " (" + n + ")");
    put("unused-cells", model.unread.inBed ? t(
      "CSV cells left blank · " + counts.join(", ") + ". Check the original values and copies of each night. Time in bed needs start and end times with UTC offsets in the Oura export.",
      "Cellules du CSV laissées vides · " + counts.join(", ") + ". Vérifiez les valeurs et les doubles de chaque nuit. Pour confirmer le temps au lit, il faut les heures de début et de fin avec leurs décalages UTC dans l’export Oura.",
    ) : counts.length === 1 && model.unread.avgHr ? t(
      "CSV cells left blank · " + counts[0] + ". Check for invalid or conflicting nightly averages in the original file.",
      "Cellules du CSV laissées vides · " + counts[0] + ". Vérifiez si le fichier d’origine contient des moyennes nocturnes illisibles ou contradictoires.",
    ) : t(
      "CSV cells left blank · " + counts.join(", ") + ". Check column names, duplicate nights and number formats in the original CSV.",
      "Cellules du CSV laissées vides · " + counts.join(", ") + ". Vérifiez les en-têtes, les nuits en double et le format des nombres dans le CSV d’origine.",
    ));
  }
  el("skipped").hidden = !model.skipped;
  if (model.skipped) {
    const label = model.apple?.overlong
      ? t("Records or periods skipped", "Relevés ou périodes écartés")
      : t("Rows that could not be used", "Lignes inutilisables");
    put("skipped", label + " · " + model.skipped);
  }
  put("min", fmt.value(key, min));
  put("max", fmt.value(key, max));
  el("date").min = model.years.at(-1) + "-01-01";
  el("date").max = model.years[0] + "-12-31";
  renderInsights();
  DailyReadings.render(model, data.year, { el, node, t, put });
  renderTable();
  SleepTotals.render(model, year, fmt, { el, put, node, selectYear, download, seeNight });
  el("totals-combined").hidden = !!(model.manual || model.apple || model.demo);
  calendarView.update(model, data, fmt);
  el("calendar-jump").hidden = startMode !== "calendar";
  clockView.update(model, year, fmt, startMode === "timing");
  el("timing-jump").hidden = startMode !== "timing";
  sources.update(model, data.year, fmt);
  trends.update(model, fmt, traces);
  el("trend-jump").hidden = startMode !== "trends";
  el("weekday-jump").hidden = startMode !== "weekday";
  el("latest-jump").hidden = startMode !== "latest";
  relations.update(model, data.year, fmt, savedRelation);
  el("relation-unavailable").hidden = startMode !== "correlations" || !el("relations").hidden;
  el("relation-jump").hidden = startMode !== "correlations" || el("relations").hidden;
  if (keepDate && el("date").hasAttribute("aria-invalid")) showMissingYear();
  else syncDate();
  draw();
}
el("year").onchange = () => selectYear(Number(el("year").value));
function selectYear(year, day = null) {
  el("year").value = String(year);
  data = OuraYear.describe(model, year, OuraYear.available(model, year).includes(data.key) ? data.key : "sleep");
  hover = -1;
  pin = data.days.findIndex((d) => d.day === day);
  if (pin < 0) month = startingMonth();
  else if (month >= 0) month = data.days[pin].month;
  chosenBaseline = null;
  render();
}

// Zoom automatically only when the entire history for the year fits in one
// month. A single month of HRV should not hide eleven months of sleep.
function startingMonth() {
  const first = data.valid[0].month;
  return data.days.every((d) => !d.row || d.month === first) ? first : -1;
}
// The viewer never writes to disk or browser storage in the background. Ask
// before throwing away manual work, including a partially entered duration.
let editingNights = false;
function warnOnExit(event) {
  event.preventDefault();
  event.returnValue = true;
}
// Clicking a download link does not tell us whether the file was saved.
function needsCopy() {
  return !el("manual-unsaved").hidden || !el("manual-downloaded").hidden;
}
function guardChanges() {
  if (editingNights || needsCopy() || sources.entered()) window.addEventListener("beforeunload", warnOnExit);
  else window.removeEventListener("beforeunload", warnOnExit);
}
function manualState(state) {
  el("manual-unsaved").hidden = state !== "changed";
  el("manual-downloaded").hidden = state !== "requested";
  guardChanges();
}
const discardDialog = el("discard-dialog");
function confirmDiscard(proceed) {
  el("discard-watch").hidden = editingNights || !sources.entered();
  el("discard-confirm").onclick = () => {
    discardDialog.close();
    proceed();
  };
  discardDialog.showModal();
}
action("discard-keep", () => discardDialog.close());
discardDialog.addEventListener("cancel", (event) => {
  // One Escape can otherwise also cancel the underlying editor.
  event.preventDefault();
  discardDialog.close();
});
discardDialog.addEventListener("close", () => {
  if (!discardDialog.open) el("discard-confirm").onclick = null;
});

function currentView() {
  return {
    year: data.year,
    metric: data.key,
    // A different measure can temporarily lack the requested year.
    baseline: chosenBaseline,
    byYear: compareByYear,
    matched: el("matched").checked,
    relation: relations.state(),
    month,
    pin,
    fr,
  };
}

function openPanel(id) {
  const panel = el(id);
  if (panel.hidden) return;
  panel.open = true;
  panel.querySelector("summary").focus({ preventScroll: true });
  panel.scrollIntoView({ block: "start" });
}
function matchYears() {
  compareByYear = true;
  chosenBaseline = Number.isInteger(baseline) ? baseline : null;
  el("matched").checked = true;
  renderInsights();
  focusYears();
}
function focusYears() {
  const ready = Number.isInteger(baseline);
  const target = el(ready ? "baseline" : "years-unavailable");
  target.focus({ preventScroll: true });
  if (ready) target.closest("section").scrollIntoView({ block: "start" });
  else target.scrollIntoView({ block: "center" });
}
action("change-year", () => {
  el("year").focus({ preventScroll: true });
  el("year").scrollIntoView({ block: "center" });
});
action("trend-jump", () => openPanel("trends"));
action("weekday-jump", () => openPanel("week-profile"));
action("latest-jump", openLatest);
action("relation-jump", () => openPanel("relations"));
action("totals-jump", () => openPanel("totals"));
function jumpToNights() {
  el("totals").open = true;
  el("night-picks").firstElementChild.focus({ preventScroll: true });
  el("night-picks-title").scrollIntoView({ block: "start" });
}
action("totals-picks", jumpToNights);
action("totals-history", () => SleepTotals.showHistory(model, fmt, { el, node, download }));
action("timing-jump", () => openPanel("timing"));
action("calendar-jump", () => openPanel("calendar"));
action("quick-goal", () => {
  calendarView.showGoal();
  openPanel("calendar");
});

function openReport(payload, origin = "import", tagZip = null, csv = {}) {
  const saved = origin === "report" || origin === "embedded";
  const next = OuraYear.collection(payload);
  const editing = model?.manual && next.manual;
  // Keep the selected night and comparison when a different reading changes.
  const keepView = editing && !payload.view?.year && next.years.includes(data.year);
  const view = keepView ? currentView() : (saved || next.manual) ? payload.view : null;
  // A report chosen in a tool should open that tool. Opening a file directly restores its saved view.
  const startTool = origin !== "embedded" && !editing;
  const seekingTrace = startTool && startMode === "trace";
  const latestTrace = seekingTrace && NightTrace.latest(payload.traces);
  const seekingStages = startTool && startMode === "stages";
  const stageDates = StageMap.dates(payload.traces);
  const latestStages = stageDates.length > 1 ? stageDates.at(-1) : null;
  const targetNight = seekingStages ? latestStages : latestTrace;
  const preferredYear = targetNight ? Number(targetNight.slice(0, 4)) : view?.year;
  const year = next.years.includes(preferredYear) ? preferredYear : next.years[0];
  const metric = OuraYear.available(next, year).includes(view?.metric) ? view.metric : "sleep";
  data = OuraYear.describe(next, year, metric);
  if (typeof view?.fr === "boolean" && fr !== view.fr) {
    fr = view.fr;
    translate();
  }
  if (!editing) {
    rangeChoices = {};
    calendarView.reset();
    clockView.reset();
    previewAddress(nextReportLink);
  }
  releaseZip();
  model = next;
  el("totals-oura").hidden = el("totals-naps").hidden = payload.source !== "membership";
  el("totals-rule").hidden = payload.source === "membership";
  model.separateCSVs = csv.separate === true || (saved && payload.source === "dashboard" && payload.separateCSVs === true);
  // These dates belong to the original Oura file, outside the saved nightly totals.
  if (payload.otherEndDates instanceof Map) model.otherEndDates = payload.otherEndDates;
  if (payload.offsetChanges instanceof Map) model.offsetChanges = payload.offsetChanges;
  if (payload.mainSleeps instanceof Map) model.mainSleeps = payload.mainSleeps;
  if (payload.windows instanceof Map) model.windows = payload.windows;
  if (model.otherEndDates || model.mainSleeps) model.endsOn = linkEndDates(model);
  traces = payload.traces instanceof Map ? payload.traces : null;
  lastStageDate = latestStages;
  el("map-unavailable").hidden = !seekingStages || Boolean(lastStageDate);
  el("open-map").hidden = !lastStageDate;
  el("trace-private").hidden = !traces;
  el("trace-unavailable").hidden = !seekingTrace || Boolean(latestTrace);
  el("trace-retry").hidden = Boolean(traces?.size);
  fmt = YearFormat(fr, model.apple);
  chosenBaseline =
    view?.baseline === "history" || (view?.baseline === "weeks" && model.manual) ||
    (view?.baseline !== year && model.years.includes(view?.baseline))
      ? view.baseline
      : null;
  month = Number.isInteger(view?.month) && view.month >= -1 && view.month < 12 ? view.month : startingMonth();
  pin =
    Number.isInteger(view?.pin) && data.days[view.pin] && (month < 0 || data.days[view.pin].month === month)
      ? view.pin
      : -1;
  hover = -1;
  el("year").replaceChildren(...model.years.map((y) => new Option(String(y), String(y))));
  el("year").disabled = model.years.length === 1;
  el("year").value = String(year);
  if (!editing) el("stored").hidden = !saved || model.demo;
  el("demo").hidden = !model.demo;
  el("csv-origin").hidden = !model.separateCSVs;
  el("csv-reuse").hidden = !csv.reuseUnavailable;
  const yearLink = startTool && startMode === "years";
  if (yearLink && !Number.isInteger(chosenBaseline)) chosenBaseline = null;
  compareByYear = yearLink || Number.isInteger(chosenBaseline) ||
    (chosenBaseline === null && view?.byYear === true) || (editing && compareByYear);
  el("matched").checked = yearLink || view?.matched !== false;
  el("welcome").hidden = true;
  el("results").hidden = false;
  render({ savedRelation: view?.relation });
  el("report-title").focus({ preventScroll: true });
  window.scrollTo(0, 0);
  // Health attaches a second device immediately after opening the primary report.
  // Don't scroll past warnings about unreadable nights, units or hidden clocks.
  const notices = "#results .banner:not([hidden]):not(#stored):not(#manual)" +
    (startMode === "source" ? ":not(#manual-unsaved)" : "");
  if (startTool && !document.querySelector(notices)) {
    if (startMode === "trends") openPanel("trends");
    if (startMode === "weekday") openPanel("week-profile");
    if (startMode === "latest") openLatest();
    if (startMode === "correlations") openPanel("relations");
    if (startMode === "calendar") openPanel("calendar");
    if (startMode === "timing") openPanel("timing");
    if (startMode === "totals") openPanel("totals");
    if (yearLink) focusYears();
    if (startMode === "source") openPanel("source-comparison");
  }
  // Wait for Health to attach source B so the file picker can identify the included source.
  if (startTool && startMode === "sheet") queueMicrotask(openWorkbook);
  if (startTool && startMode === "log") queueMicrotask(openSleepLog);
  el("include-tags").checked = false;
  if (startTool && ["ranges", "marks"].includes(startMode)) queueMicrotask(() => {
    const calendar = openRanges();
    if (tagZip) calendar?.openTags(tagZip);
  });
  if (targetNight) {
    selectDay(data.days.findIndex((d) => d.day === targetNight));
    const opener = el(seekingStages ? "open-map" : "open-trace");
    opener.focus({ preventScroll: true });
    opener.scrollIntoView({ block: "center" });
    if (seekingStages) stageMap.start(model.days, traces, targetNight, fmt, true);
    else openTrace();
  }
}

action("clear", () => {
  if (needsCopy() || sources.entered()) confirmDiscard(clearReport);
  else clearReport();
});
function clearReport() {
  releaseZip();
  alertUser("");
  hideDropHint();
  previewAddress("viewer");
  refreshPriorLinks();
  // The empty screen shares the home page. A new import can still open the
  // same tool. Restore its public link unless the visitor chooses another.
  if (startRoutes.get(location.hash) === startMode) nextReportLink = routeKey();
  calendarView.reset();
  clockView.reset();
  manualState(null);
  sources.clear();
  trends.update(null, null);
  relations.update(null, null, null);
  model = data = baseline = chosenBaseline = traces = null;
  compareByYear = false;
  rangeChoices = {};
  traceView.clear();
  stageMap.clear();
  lastStageDate = null;
  el("trace-map").hidden = el("open-map").hidden = true;
  put("open-map", "");
  showTrace(null);
  el("trace-private").hidden = el("save-marks").hidden = true;
  el("trace-unavailable").hidden = el("map-unavailable").hidden = true;
  clearYearContext();
  el("sleep-result").hidden = true;
  SleepTotals.clearHistory(el);
  el("totals-csv").onclick = null;
  el("totals-year").onchange = null;
  fmt = YearFormat(fr);
  pin = hover = month = -1;
  for (const name of [
    "year",
    "baseline",
    "scope",
    "metrics",
    "coverage",
    "sleep-reading",
    "sleep-caption",
    "totals-label",
    "totals-year",
    "totals-span",
    "totals-sum",
    "totals-mean",
    "totals-rows",
    "night-picks",
    "night-picks-title",
    "totals-picks",
    "center-label",
    "center-value",
    "center-caption",
    "selected",
    "prior-window",
    "prior-days",
    "night-stages",
    "min",
    "max",
    "change",
    "change-title",
    "periods",
    "groups",
    "week-title",
    "week-note",
    "week-axis",
    "week-days",
    "range-note",
    "week-change",
    "months",
    "month-label",
    "unused-cells",
    "skipped",
    "daily-title",
    "daily-files",
    "apple-counts",
    "apple-report",
    "file-info",
    "poster-warning",
    "poster-status",
  ])
    el(name).replaceChildren();
  for (const canvas of [el("wheel"), el("print")]) canvas.width = canvas.width;
  for (const details of all("details")) details.open = false;
  renderTable();
  el("date").value = el("date").min = el("date").max = "";
  el("date").removeAttribute("aria-invalid");
  dailyChoice = false;
  el("matched").checked = el("detailed").checked = el("include-daily").checked = false;
  updatePicker();
  el("results").hidden = true;
  el("welcome").hidden = false;
  window.scrollTo(0, 0);
  el("choose").focus();
  resumeGuide();
}
function updatePicker() {
  const daily = el("include-daily").checked;
  const report = startMode === "report";
  el("picker").multiple = daily;
  const original = ".csv,.zip,text/csv,application/zip";
  const html = ".html,.htm,text/html";
  const allFormats = !report && !["trace", "stages"].includes(startMode) && !daily;
  el("picker").accept = report ? html : allFormats ? original + "," + html : original;
  if (report) put("drop", t("Drop one saved HTML report", "Déposez un seul bilan HTML"));
  else if (daily) put("drop", t("Drop your Oura ZIP or CSVs", "Déposez le ZIP ou les CSV Oura"));
  else if (allFormats) put("drop", t("Drop an Oura ZIP, sleep CSV or saved HTML report", "Déposez un ZIP Oura, un CSV de sommeil ou un bilan HTML"));
  else put("drop", t("Drop one Oura ZIP or sleepmodel.csv", "Déposez un seul ZIP Oura ou sleepmodel.csv"));
  el("all-formats").hidden = !allFormats;
  el("oura-formats").hidden = allFormats;
  el("choose").setAttribute("aria-describedby", report ? "report-format" : daily ? "format-oura format-daily" : "format-oura");
  el("burn-option").hidden = el("help-burn-option").hidden = !daily;
  if (!daily) el("include-burn").checked = false;
  el("help-burn").checked = el("include-burn").checked;
  el("reuse-note").hidden = !el("reuse-zip").checked;
  el("format-daily").hidden = !daily;
  el("help-daily").checked = daily;
  el("help-selection").hidden = !daily;
}
el("reuse-zip").onchange = updatePicker;
for (const id of ["include-burn", "help-burn"])
  el(id).onchange = () => {
    el("include-burn").checked = el("help-burn").checked = el(id).checked;
  };
for (const id of ["include-daily", "help-daily"])
  el(id).onchange = () => {
    alertUser("");
    dailyChoice = el(id).checked;
    el("include-daily").checked = dailyChoice;
    updatePicker();
  };
updatePicker();
function choose() {
  el("help-dialog").close();
  el("choose").focus({ preventScroll: true });
  el("picker").click();
}
action("choose", choose);
action("help-pick", () => {
  // The export guide can open over the HTML-only picker.
  if (startMode === "report") {
    dailyChoice = false;
    alertUser("");
    showStart("year");
    previewAddress("viewer");
    location.hash = "#welcome";
  }
  choose();
});
const sources = SourceView({
  el, put, node, t, download, choose: () => offerHealth(null, true),
  requested: () => startMode === "source",
  enter: (draft, comparison) => enterNights(draft, comparison),
  discard: confirmDiscard,
  guardChanges,
  showCard: card => showPoster("source", card),
});
const clockView = SleepClockView({ el, put, node, t, selectYear });
const calendarView = CalendarView({
  el, put, node, t, selectYear,
  canExplore(day) {
    const trace = traces?.get(day);
    return trace && !trace.error;
  },
  explore(day) {
    // Keep the circle and the end of a subsequent stage comparison on this date.
    const index = data.days.findIndex(d => d.day === day);
    if (index < 0) return;
    selectDay(index);
    inspectNight(day);
  },
});
const relations = RelationView({ el, put, node, t, download });
const trends = TrendView({
  el, node, t, download,
  openPeak(day) {
    const series = traces.get(day).variability;
    const i = series.values.indexOf(Math.max(...series.values));
    inspectNight(day, series.offset + i * series.interval, "variability");
  },
  compare: selection => {
    relations.fromTrends(selection);
    openPanel("relations");
  },
});
const offerHealth = AppleImport.setup({
  forSheet: () => startMode === "sheet",
  el,
  t,
  openReport,
  compare: sources.add,
  ready: () => !model && !busy,
  format: () => fmt,
  primary: () => model,
  primaryIsRing: () => !!model && !model.manual && (!model.apple || model.device === "ring"),
  clearNotice: () => alertUser(""),
});
const enterNights = QuickNights.setup({
  el,
  node,
  put,
  t,
  format: () => fmt,
  median: OuraYear.median,
  discard: confirmDiscard,
  setEditing: (active) => {
    editingNights = active;
    guardChanges();
  },
  showReport: (payload, changed) => {
    if (changed) manualState("changed");
    openReport(payload);
  },
});
for (const id of ["quick-start", "quick-wait", "quick-edit"])
  action(id, () => {
    if (busy || (model && !model.manual)) return;
    el("help-dialog").close();
    alertUser("");
    enterNights(model);
  });
function reportError(code) {
  if (code === "EMPTY_VIEWER") return t(
    "This is the blank viewer. Choose the private HTML report you saved, or open the original Oura export.",
    "Vous avez choisi le lecteur vierge. Choisissez votre bilan HTML privé ou ouvrez l’export Oura d’origine.",
  );
  if (code === "TOO_BIG") return t(
    "Choose a private HTML report up to 32 MiB.",
    "Choisissez un bilan HTML privé de 32 Mio maximum.",
  );
  if (code === "ZIP" && startMode !== "report") return t(
    "This file looks like a ZIP with an HTML extension. Choose the original ZIP or the HTML report saved in your browser.",
    "Ce fichier semble être un ZIP avec une extension HTML. Choisissez le ZIP d’origine ou le bilan HTML enregistré dans votre navigateur.",
  );
  if (code === "ZIP") return t(
    "This is a ZIP. Select “Open an Oura export instead” and choose the ZIP again.",
    "Vous avez choisi un ZIP. Sélectionnez « Ouvrir plutôt un export Oura », puis choisissez à nouveau le ZIP.",
  );
  if (code !== "NOT_REPORT") return t(
    "This report is incomplete or unreadable. Try another saved copy or reopen the original export.",
    "Ce bilan est incomplet ou illisible. Essayez une autre copie ou rouvrez l’export d’origine.",
  );
  return t(
    "Choose the HTML sleep report you saved in the browser or in Streamlit. You can also reopen the original export.",
    "Choisissez le bilan de sommeil HTML enregistré dans votre navigateur ou dans Streamlit. Vous pouvez aussi rouvrir l’export d’origine.",
  );
}
async function loadFiles(files) {
  if (model || busy || document.querySelector("dialog[open]")) return;
  const daily = el("include-daily").checked;
  const withTags = startMode === "marks" && el("include-tags").checked;
  const reuse = el("reuse-zip").checked && !el("reuse-option").hidden;
  if (startMode === "year" && !daily && files.length === 1 && OuraArchive.csvName(files[0].name) === "workout.csv") {
    alertUser("");
    previewAddress("workouts");
    workouts.show();
    return workouts.load(files);
  }
  let reopen = startMode === "report" || (files.length === 1 && /\.html?$/i.test(files[0].name));
  if (!reopen && startMode === "year" && !daily && files.length === 1 && /^heartrate(?:_\d+)?\.csv$/i.test(files[0].name)) {
    alertUser("");
    previewAddress("pulse");
    pulse.show();
    return pulse.load(files);
  }
  if (!reopen && files.some((file) => /(^|_)sleepData\.json$/i.test(file.name))) return alertUser(t(
    "Open your Oura export first. Under Compare with another device, choose Open Garmin nights.",
    "Ouvrez d’abord votre export Oura. Sous Comparer avec un autre appareil, choisissez Ouvrir les nuits Garmin.",
  ));
  if (reopen && files.length !== 1) return alertUser(reportError("NOT_REPORT"));
  const group = daily && files.length > 1 ? DailyReadings.selectCSVs(files, OuraArchive.csvName) : null;
  const selection = daily ? el("csv-set").textContent : "";
  const dailyNames = Object.values(DaySheet.files);
  const names = files.length <= dailyNames.length + 1 ? files.map(file => OuraArchive.csvName(file.name)) : [];
  const unique = names.length > 0 && new Set(names).size === names.length;
  const dailyOnly = unique && names.every(name => dailyNames.includes(name));
  // These files belong to the daily table. Suggest it before reading any CSV,
  // without passing files or checking an option for the reader.
  if (unique && (names.includes(DaySheet.files.stress) || names.includes(DaySheet.files.spo2)) &&
      names.every(name => name === "sleepmodel.csv" || dailyNames.includes(name))) {
    return alertUser(t(
      "In Daily scores and steps, check stress and recovery or SpO₂. For sleepmodel.csv, check Add nights too. Then select your files again.",
      "Dans Scores et pas par jour, cochez le stress et la récupération ou la SpO₂. Pour sleepmodel.csv, cochez aussi Ajouter les nuits. Reprenez ensuite vos fichiers.",
    ), "DAILY_ONLY");
  }
  function missingSleep() {
    alertUser(t(
      "The sleep file is missing. To open these daily CSVs without sleepmodel.csv, choose Daily scores and steps.",
      "Il manque le fichier des nuits. Pour ouvrir ces CSV sans sleepmodel.csv, choisissez Scores et pas par jour.",
    ) + (selection ? " " + selection : ""), "DAILY_ONLY");
  }
  function selectionError() {
    let reason = t(
      "Choose one Oura ZIP or keep the original names of the CSVs.",
      "Choisissez un ZIP Oura ou gardez les noms d’origine des CSV.",
    );
    if (files.length > 4)
      reason = t("Choose up to four CSVs at once.", "Choisissez au plus quatre CSV à la fois.");
    else if (names.length && !unique)
      reason = t("Use one copy of each file.", "Utilisez un seul exemplaire de chaque fichier.");
    else if (names.length && names.every(name => name.startsWith("daily")))
      reason = t("The sleep file is missing.", "Il manque le fichier des nuits.");
    alertUser(reason + " " + selection);
  }
  if (files.length !== 1 && !group) {
    if (dailyOnly) return missingSleep();
    if (daily) return selectionError();
    if (["trace", "stages", "log"].includes(startMode)) return alertUser(t(
      "Choose just the original Oura ZIP or sleepmodel.csv. Other Oura CSVs aren’t needed here.",
      "Choisissez uniquement le ZIP Oura d’origine ou sleepmodel.csv. Les autres CSV Oura sont inutiles ici.",
    ));
    alertUser(
      t(
        "Choose one ZIP or sleep CSV at a time. For several Oura CSVs, check “Add scores and previous-day steps” first.",
        "Choisissez un seul fichier ZIP ou CSV à la fois. Pour plusieurs CSV Oura, cochez d’abord « Ajouter les scores et les pas de la veille ».",
      ),
    );
    return;
  }
  const file = group ? group.sleep : files[0];
  if (/\.xlsx$/i.test(file.name)) return alertUser(t(
    "Open the XLSX in Excel or LibreOffice Calc. To read nights here, choose your original export or a CSV with time asleep.",
    "Ouvrez le XLSX dans Excel ou LibreOffice Calc. Ici, choisissez votre export d’origine ou un CSV avec la durée du sommeil.",
  ));
  if (!reopen && /\.xml$/i.test(file.name)) return offerHealth(file);
  busy = true;
  el("tools").disabled = true;
  alertUser("");
  el("choose").disabled = true;
  const burn = daily && el("include-burn").checked;
  el("reuse-zip").disabled = true;
  el("include-burn").disabled = el("include-daily").disabled = el("include-tags").disabled = true;
  el("activity").hidden = false;
  put("activity", t("Reading on your device…", "Lecture sur votre appareil…"));
  let isZip = false;
  try {
    const header = await file.slice(0, 64).text();
    isZip = header.startsWith("PK") || /\.zip$/i.test(file.name);
    if (reopen && isZip) return alertUser(reportError("ZIP"));
    // Some file managers add .txt or remove the suffix. Read HTML as text only.
    if (!group && !isZip && /^\s*<!doctype html>/i.test(header)) reopen = true;
    if (reopen) {
      openReport(await SavedYear.read(file), "report");
      return;
    }
    if (group && isZip) return selectionError();
    const csv = isZip ? await OuraArchive.read(file) : file;
    const payload = await OuraRecords.read(csv, NightTrace, { membershipOnly: isZip, clockContext: true });
    if (group && payload.source !== "membership") return selectionError();
    if (daily) {
      const open = isZip ? (key) => OuraArchive.readDaily(file, key) : group?.open;
      await DailyReadings.attach(payload, open, OuraRecords, { burn });
    }
    // Only inspect names for a chosen Oura ZIP. A failed lookup must not
    // keep a readable report from opening. Other files stay compressed.
    const tools = reuse && isZip
      ? await OuraArchive.sleepTools(file).catch(() => []) : [];
    const keep = tools.length > 0 && el("reuse-zip").checked;
    openReport(payload, "import", withTags && isZip && el("include-tags").checked ? file : null, {
      separate: Boolean(group), reuseUnavailable: !isZip && reuse,
    });
    if (keep) {
      toolZip = { file, tools };
      for (const key of tools) el(key + "-reuse").hidden = false;
      el("current-zip").hidden = false;
    }
  } catch (error) {
    if (reopen) return alertUser(reportError(error.code));
    if (error.code === "ASK_HEALTH") return offerHealth(file);
    if (!isZip && !group && dailyOnly) return missingSleep();
    const sleepProvided = daily && !isZip && OuraArchive.csvName(file.name) === "sleepmodel.csv";
    alertUser(yearFileMessage(error.message, fr, selection, sleepProvided), isZip && error.code);
  } finally {
    busy = false;
    el("tools").disabled = false;
    el("choose").disabled = false;
    // A failed read never sets toolZip. Keep the user's choice for the retry.
    el("reuse-zip").disabled = false;
    el("include-burn").disabled = el("include-daily").disabled = el("include-tags").disabled = false;
    el("activity").hidden = true;
    // Disabling the opener during a read can leave keyboard focus on the page.
    if (!el("notice").hidden && document.activeElement === document.body) {
      el("choose").focus({ preventScroll: true });
    }
    resumeGuide();
  }
}
el("picker").onchange = () => {
  const files = Array.from(el("picker").files);
  el("picker").value = "";
  if (files.length) loadFiles(files);
};
let dropTimer;
function hideDropHint() {
  clearTimeout(dropTimer);
  el("drop").hidden = true;
  el("quick-drop").hidden = true;
  for (const [id] of fileDialogs) el(id).classList.remove("dragging");
}
function anotherFileHint() {
  const change = needsCopy() ? t(
    "First save your entries, then choose Clear.",
    "Enregistrez vos saisies, puis Effacer.",
  ) : t(
    "To open another file, choose Clear first.",
    "Autre fichier ? Choisissez Effacer.",
  );
  return el("source-comparison").hidden ? change : change + t(
    " Compare via Tools → Two devices.",
    " Comparer ? Outils → Deux appareils.",
  );
}
function editingDrop() {
  if (!el("quick-dialog").open || el("discard-dialog").open) return false;
  el("quick-drop").hidden = false;
  clearTimeout(dropTimer);
  dropTimer = setTimeout(hideDropHint, 4000);
  return true;
}
for (const type of ["pointerdown", "keydown"])
  window.addEventListener(type, () => {
    if (!el("drop").hidden || !el("quick-drop").hidden) hideDropHint();
  });
window.addEventListener("dragover", (e) => {
  if (!e.dataTransfer.types.includes("Files")) return;
  e.preventDefault();
  // An external drag can be cancelled without sending dragleave or drop.
  clearTimeout(dropTimer);
  if (editingDrop()) {
    e.dataTransfer.dropEffect = "none";
    return;
  }
  dropTimer = setTimeout(hideDropHint, model ? 4000 : 2000);
  for (const [id, picker] of fileDialogs) {
    if (!el(id).open) continue;
    const ready = picker.accepts();
    e.dataTransfer.dropEffect = ready ? "copy" : "none";
    el(id).classList.toggle("dragging", ready);
    return;
  }
  const blocked = busy || !!document.querySelector("dialog[open]:not(#help-dialog)");
  e.dataTransfer.dropEffect = model || blocked ? "none" : "copy";
  // With a forbidden drop, the browser may send only dragover and dragleave.
  if (model && !blocked && el("drop").hidden) put("drop", anotherFileHint());
  el("drop").hidden = blocked;
});
window.addEventListener("dragleave", (e) => {
  // A rejected drop can end with only dragleave. Leave the explanation up briefly.
  if (!e.relatedTarget && el("quick-drop").hidden && !(model && !el("drop").hidden)) hideDropHint();
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  if (e.dataTransfer.types.includes("Files") && editingDrop()) return;
  hideDropHint();
  if (!e.dataTransfer.files.length) return;
  for (const [id, picker] of fileDialogs) {
    if (!el(id).open) continue;
    if (picker.accepts()) picker.load(Array.from(e.dataTransfer.files));
    return;
  }
  if (model && !document.querySelector("dialog[open]")) return alertUser(anotherFileHint());
  el("help-dialog").close();
  loadFiles(Array.from(e.dataTransfer.files));
});

function download(blob, name) {
  const link = node("a", "");
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
function savePage(content, name) {
  download(new Blob([content], { type: "text/html;charset=utf-8" }), name + ".html");
}
for (const id of ["save-tool", "offline-copy"])
  action(id, () => {
    savePage(emptyPage, "oura-sleep-viewer");
    el("privacy-dialog").close();
  });
for (const id of ["quick-save", "quick-retry-save"]) action(id, () => el("export").click());
action("quick-verified", () => {
  manualState(null);
  el("quick-edit").focus();
});
const tagHistory = tagPicker({
  activityLabels: strings.filter(([label]) => label.hasAttribute("data-workout")),
  canReuse: key => toolZip?.tools.includes(key),
  el, node, put, t, download, format: () => fmt, address: () => addressFor("tags"),
  reportDay: () => model && !model.manual && !model.apple && !model.demo ? el("date").value : null,
});
const ranges = periodPicker({ el, node, put, tags: tagHistory, showPoster, download,
  unmarked: report => workbook(model, data.year, !el("source-result").hidden, report),
});
// Browsers may keep this exact page alive for Back. Drop the optional tag
// selection and both sets of marks, without touching a report or manual entries.
let returnToTags = false;
window.addEventListener("pagehide", event => {
  // A discarded document needs no cleanup. Don't move focus or close a
  // dialog as WebKit tears the tab down.
  if (!event.persisted) return;
  // A search may include a file name or a personal question. Reset the
  // visible results too, so Back cannot reveal the previous selection.
  if (el("tools-dialog").open) {
    toolFilter.value = "";
    filterTools();
  }
  // An independent file can belong to a different person. Clear the
  // result synchronously, before the cached page can be shown again.
  if (["steps", "crowns", "naps", "marks", "days"].includes(posterKind)) {
    el("poster-dialog").close();
    resetPoster();
  }
  for (const [id, picker] of fileDialogs) if (el(id).open) picker.dismiss?.();
  releaseZip();
  returnToTags = !model && el("tag-dialog").open;
  tagHistory.close();
  el("include-tags").checked = false;
  if (rangeChoices.marking || rangeChoices.marks?.size || rangeChoices.before?.size) {
    if (!el("sheet-excluded").hidden) el("sheet-dialog").close();
    el("ranges-dialog").close();
    const { periods, marking } = rangeChoices;
    rangeChoices = { periods, marking };
  }
});
window.addEventListener("pageshow", event => {
  if (event.persisted && returnToTags && !model && location.hash === "#tag-dates") tagHistory.open();
  returnToTags = false;
});
function openRanges() {
  if (model) return ranges(model, fmt, !el("source-result").hidden, rangeChoices, startMode === "marks");
}
action("choose-periods", openRanges);
const sleepLog = sleepLogPicker({ el, node, put });
function openSleepLog() {
  if (!model || !data) return;
  el("save-dialog").close();
  const selected = pin >= 0 ? data.days[pin].day : month >= 0 ? data.months[month].days[0].day : data.last;
  sleepLog(model, selected, fmt, !el("source-result").hidden);
}
for (const id of ["save-log", "night-log"]) action(id, openSleepLog);
const workbook = workbookPicker({ el, node, put, download, format: () => fmt });
function openWorkbook() {
  if (!model || !data) return;
  el("save-dialog").close();
  workbook(model, data.year, !el("source-result").hidden);
}
for (const id of ["save-sheet", "night-sheet", "totals-range"]) action(id, openWorkbook);
action("export", () => {
  put("file-info", fmt.nights(model.days.size) + " · " + model.years.join(", "));
  el("save-marks").hidden = !rangeChoices.marks?.size;
  el("save-origin").hidden = !model.separateCSVs;
  put("save-origin", model.separateCSVs ? el("csv-origin").textContent : "");
  el("save-dialog").showModal();
});
action("save-report", () => {
  // Store only normalized nights, counts and the controls needed to reopen this view.
  const payload = {
    source: model.demo ? "demo" : model.apple ? "apple-health" : model.manual ? "manual" : "dashboard",
    ...model.apple,
    // Keep the generic category of A so a second Oura copy can still be flagged.
    ...(model.apple && model.device !== "unknown" ? { device: model.device } : {}),
    ...(model.daily ? { daily: model.daily } : {}),
    hiddenClocks: model.hiddenClocks,
    ...(model.checkMinutes ? { checkMinutes: true } : {}),
    assumedClocks: model.assumedClocks,
    ...(model.partialImport ? { partialImport: true } : {}),
    ...(model.separateCSVs ? { separateCSVs: true } : {}),
    view: { ...currentView(), ...(model.weekEnd ? { weekEnd: model.weekEnd } : {}) },
    ...(model.unread ? { unread: model.unread } : {}),
    skipped: model.skipped,
    nights: [...model.days.values()],
  };
  const stored = "<" + 'template id="oura-year-data">' + btoa(JSON.stringify(payload)) + "</template>";
  const label = model.years.length === 1 ? data.year : model.years.at(-1) + "-" + model.years[0];
  const name = model.manual
    ? "manual-sleep-" + label + "-" + new Date().toISOString().replace(/[-:.]/g, "")
    : (model.demo ? "oura-demo-" : "oura-") + "sleep-year-" + label;
  savePage(emptyPage.replace(marker, () => stored), name);
  el("save-dialog").close();
  if (model.manual && needsCopy()) {
    manualState("requested");
    el("quick-verified").focus();
  }
});

// Print the same clean destination as Copy link, even when the image travels alone.
function posterAddress(tool = "viewer") {
  return addressFor(tool).replace(/^https:\/\//, "").replace(/\/$/, "");
}
function posterSource() {
  if (model.demo) return t("SYNTHETIC TEST DATA", "DONNÉES FICTIVES DE TEST");
  if (model.apple) return t("APPLE HEALTH · ESTIMATE", "APPLE SANTÉ · ESTIMATION");
  if (model.manual) return t("ENTERED BY HAND", "SAISIE MANUELLE");
  return "OURA DASHBOARD";
}
function sourceNote() {
  if (model.apple) return t("Marked as an Apple Health estimate. ", "L’image porte la mention « Apple Santé · estimation ». ");
  if (model.manual) return t("Marked as entered by hand. ", "L’image porte la mention « Saisie manuelle ». ");
  return "";
}
function drawPoster() {
  const detailed = el("detailed").checked;
  const comparison = changeStats();
  const measured = fmt.nights(data.valid.length);
  let caption = "";
  let detail = fmt.span(data.first, data.last) + " · " + measured;
  const comparable = comparison?.change != null || comparison?.uncertain;
  const annual = Number.isInteger(baseline) && comparable;
  if (annual) {
    const { selected, earlier, change } = comparison;
    caption = el("matched").checked
      ? data.year + " / " + baseline + " · " + selected.count + t(" matching dates", " dates communes")
      : data.year + " (" + fmt.nights(selected.count) + ") / " + baseline + " (" +
        fmt.nights(earlier.count) + t(") · Dates may differ", ") · Dates non appariées");
    detail = t("Medians ", "Médianes ") + groupValue(selected) + " / " + groupValue(earlier) +
      " · " + changeLabel(change, comparison.uncertain);
  } else if (baseline === null && comparable) {
    caption = t("Second half vs. first", "Seconde moitié par rapport à la première");
    detail = changeLabel(comparison.change, comparison.uncertain) + " · " + fmt.nights(comparison.selected.count) +
      " / " + fmt.nights(comparison.earlier.count);
  }
  const title = t("My year in sleep", "Mon année de sommeil");
  YearArt.poster(
    el("print"),
    data,
    fmt.labels,
    {
      top: posterSource(),
      title: detailed ? title + " · " + data.year : title,
      label: fmt.metricLabels[data.key],
      value: groupValue({ median: data.median, count: data.valid.length }),
      count: data.median == null ? measured : t("Median", "Médiane") + " · " + measured,
      caption, detail,
      distribution: t(
        "Each stroke is a night, arranged by value.",
        "Chaque trait représente une nuit, classée par valeur.",
      ),
      credit: posterAddress(),
    },
    detailed,
  );
  put(
    "poster-warning",
    sourceNote() + (detailed
      ? t(
          "This poster shows personal measurements and dates. Review the preview before sharing.",
          "Cette affiche indique des dates et des mesures personnelles. Vérifiez l’aperçu avant toute diffusion.",
        ) + (annual ? " " + caption + ". " + detail + "." : "")
      : t(
          "The strokes reflect your readings, sorted by value. Dates and numbers are hidden.",
          "Les traits représentent vos relevés classés par valeur. Les chiffres et les dates sont masqués.",
        )),
  );
}
function canSharePoster() {
  if (!window.isSecureContext || !navigator.share || !navigator.canShare) return false;
  try {
    // Test support before a click without reading or encoding the private canvas.
    return navigator.canShare({ files: [new File([], "poster.png", { type: "image/png" })] });
  } catch {
    return false;
  }
}
function posterFile() {
  const prefix = model?.demo ? "oura-demo-" : "oura-";
  const title = posterKind === "steps" ? `steps-${el("poster-period").value}.png`
    : posterKind === "crowns" ? `crowns-${el("crowns-year").value}.png`
    : posterKind === "naps" ? `naps-${el("naps-year").value}.png`
    : ["dates", "marks"].includes(posterKind) ? "sleep-comparison.png"
    : posterKind === "days" ? "totals.png"
    : posterKind === "source" ? "sleep-gaps.png"
    : posterKind === "totals" ? `sleep-totals-${data.year}.png`
    : posterKind === "timing" ? `sleep-clock-${data.year}.png`
    : posterKind === "calendar" ? `sleep-calendar-${data.year}.png`
      : el("detailed").checked ? "sleep-details.png" : "sleep-poster.png";
  const name = prefix + title;
  // Encode at the click to keep the user gesture active, even on a busy browser.
  const png = el("print").toDataURL("image/png");
  if (!png.startsWith("data:image/png;base64,")) throw new Error("PNG unavailable");
  const bytes = SavedYear.decodeBytes(png.slice(png.indexOf(",") + 1));
  return new File([bytes], name, { type: "image/png" });
}
function zoomPoster(zoom) {
  const frame = el("print-frame");
  el("zoom-poster").setAttribute("aria-pressed", String(zoom));
  frame.classList.toggle("zoomed", zoom);
  frame.tabIndex = zoom ? 0 : -1;
  frame.scrollLeft = (frame.scrollWidth - frame.clientWidth) / 2;
  frame.scrollTop = (frame.scrollHeight - frame.clientHeight) / 2;
}
action("zoom-poster", () => zoomPoster(!el("print-frame").classList.contains("zoomed")));
let posterKind = "art";
// A private report can open the preview from any starting URL.
const refreshPosterLink = publicLinks({
  copy: el("poster-copy"),
  status: el("poster-link-status"),
  address: () => addressFor(posterKind === "art" ? "viewer" : posterKind),
  copied: () => t("Link to the empty tool copied.", "Lien de l’outil vide copié."),
});
function drawStepCard() {
  const period = el("poster-period").value;
  const item = steps.cards().find(c => c.period === period);
  if (!item) return;
  put("poster-status", "");
  YearArt.stepsPoster(el("print"), {
    ...item,
    title: t("My steps · ", "Mes pas · ") + item.label,
    link: posterAddress("steps"),
  });
  put("poster-warning", [item.label, item.total, item.count, item.average].join(" · ") + t(
    ". The arc shows the share of days recorded. Check the card before sharing. With one day, the total is that day’s count.",
    ". L’arc indique la part des jours mesurés. Vérifiez la carte avant de la partager. Avec un seul jour, le total révèle les pas de ce jour.",
  ));
}
el("poster-period").oninput = drawStepCard;
function resetPoster() {
  el("detailed").checked = false;
  refreshPosterLink();
  el("gap-code").onchange = null;
  el("gap-code").checked = false;
  el("gap-code-row").hidden = true;
  el("poster-period").replaceChildren();
  el("poster-period-row").hidden = true;
  put("poster-warning", "");
  put("poster-caution", "");
  el("poster-caution").hidden = true;
  put("poster-status", "");
  el("print").width = el("print").width;
  posterKind = "art";
}
el("poster-dialog").onclose = () => {
  if (!el("poster-dialog").open) resetPoster();
};
function showPoster(kind, options) {
  posterKind = kind;
  // Checks belong in the preview, outside the values sent to the PNG renderer.
  const { caution = kind === "naps" ? el("naps-warnings").textContent : "", ...comparison } = options ?? {};
  put("poster-caution", caution);
  el("poster-caution").hidden = !caution;
  refreshPosterLink();
  el("detailed").checked = false;
  el("detailed").closest("label").hidden = kind !== "art";
  el("gap-code-row").hidden = kind !== "source" && kind !== "days";
  el("gap-code").checked = false;
  el("gap-code").onchange = null;
  el("share-poster").hidden = !canSharePoster();
  put("poster-status", "");
  el("poster-period-row").hidden = kind !== "steps";
  if (kind === "steps") {
    const cards = steps.cards();
    if (!cards.length) return;
    el("poster-period").replaceChildren(...cards.map(c => new Option(c.label, c.period)));
    drawStepCard();
  } else if (kind === "days") {
    const { dates, rows, description } = comparison;
    const code = el("gap-code");
    code.onchange = () => {
      put("poster-status", "");
      YearArt.dailyPoster(el("print"), {
        title: t("My Oura totals", "Mon bilan Oura"), dates, rows,
        link: posterAddress(kind),
        invite: t("Make your own", "Créez votre carte"),
        code: code.checked ? ctx => drawCode(ctx, addressFor("days"), 5) : null,
      });
    };
    code.onchange();
    put("poster-warning", description + t(
      ". Rings show dates with readings. Review the dates and totals before sharing. Only the longest main sleep counts each day.",
      ". Les anneaux indiquent la part de dates mesurées. Vérifiez les dates et les totaux avant de partager. Seul le plus long sommeil principal de chaque jour compte.",
    ));
  } else if (kind === "source") {
    const code = el("gap-code");
    code.onchange = () => {
      put("poster-status", "");
      YearArt.gapPoster(el("print"), {
        ...comparison,
        link: posterAddress(kind),
        invite: t("Compare your nights", "Comparez vos nuits"),
        // The card uses a 2× context, so every module is 11 whole pixels.
        code: code.checked ? ctx => drawCode(ctx, addressFor("source"), 5.5) : null,
      });
    };
    code.onchange();
    const { measure, nights, label, value, bands, footer } = comparison;
    const counts = bands.map(({ name, count }) => name + " · " + count);
    put("poster-warning", [measure, nights, label + " · " + value, ...counts, footer.join(" ")].join(". ") + t(
      " Review the numbers before sharing. The card omits dates, source names and individual nights.",
      " Vérifiez les chiffres avant de partager. La carte omet les dates, les noms des sources et le détail des nuits.",
    ));
  } else if (kind === "dates" || kind === "marks") {
    YearArt.comparisonPoster(el("print"), { ...comparison, source: posterSource(), link: posterAddress(kind) });
    const groups = comparison.groups.map(g => g.label + " · " + g.value + " · " + g.count);
    put("poster-warning", sourceNote() + [comparison.title, ...groups, comparison.change, comparison.scale].join(". ") + t(
      ". Review the figures before sharing. The image leaves out dates, tags and individual nights.",
      ". Vérifiez les chiffres avant de partager. Les dates, les tags et le détail des nuits restent privés.",
    ));
  } else if (kind === "crowns") {
    const card = crowns.card();
    if (!card) return;
    YearArt.crownPoster(el("print"), { ...card, link: posterAddress(kind) });
    const byScore = card.breakdown.map(pair => pair.join(" · "));
    put("poster-warning", [card.year, card.total + " " + card.label, card.dates, ...byScore, card.triple, card.caption].filter(Boolean).join(" · ") + t(
      ". With one date these counts describe that day. Check the image before sharing.",
      ". Pour une seule date, ces chiffres décrivent cette journée. Vérifiez l’image avant de la partager.",
    ));
  } else if (kind === "naps") {
    const summary = naps.card();
    if (!summary) return;
    const { coverage, ...card } = summary;
    YearArt.napPoster(el("print"), { ...card, link: posterAddress(kind) });
    put("poster-warning", card.year + " · " + card.count + " " + card.label + ". " + coverage + t(
      ". Only the year and count are shown. Review the card before sharing.",
      ". La carte indique uniquement l’année et le nombre de siestes. Vérifiez-la avant de la partager.",
    ));
  } else if (kind === "totals") {
    const totals = SleepTotals.summarize(model, data.year);
    YearArt.totalsPoster(el("print"), {
      top: posterSource(),
      title: t("My sleep in ", "Mon sommeil en ") + data.year,
      mean: totals.mean,
      clock: SleepTotals.duration(totals.mean, fmt),
      count: t(totals.count + " of " + data.days.length + " nights", fmt.nights(totals.count) + " sur " + data.days.length),
      average: t("Average per night", "Moyenne par nuit"),
      caption: t("Total time asleep", "Sommeil cumulé"),
      total: SleepTotals.duration(totals.seconds, fmt),
      link: posterAddress(kind),
    });
    put("poster-warning", sourceNote() + t(
      "This card shows the year, recorded nights, total and average sleep. The count is out of the full year, including future dates. The arc shows the average out of 24 hours.",
      "La carte indique l’année, les nuits mesurées, le total et la moyenne. Le décompte porte sur l’année entière, dates à venir comprises. L’arc montre la moyenne sur 24 h.",
    ));
  } else if (kind === "timing") {
    const { counts, content } = clockView.current();
    YearArt.sleepClockPoster(el("print"), counts, {
      ...content,
      top: posterSource(),
      credit: posterAddress(kind),
    });
    put("poster-warning", sourceNote() + t(
      "This image shows the year, time distribution and counts. Your routine may be recognizable even without individual dates. Review it before sharing.",
      "L’image indique l’année, la répartition des horaires et les effectifs. Même sans dates précises, on peut reconnaître vos habitudes. Vérifiez-la avant de la partager.",
    ));
  } else if (kind === "calendar") {
    const { calendar: counts, limit } = calendarView.current();
    YearArt.calendarPoster(el("print"), fmt.labels, counts, {
      top: posterSource(),
      title: t("My sleep in ", "Mon sommeil en ") + data.year,
      result: el("calendar-count").textContent + " · " + fmt.span(counts.first, counts.last),
      key: [t("At least ", "Au moins ") + limit, t("Shorter", "Plus courte"), t("No reading", "Sans mesure")],
      run: el("calendar-longest").textContent + (counts.runs.length > 1
        ? " (" + counts.runs.length + t(" times)", " fois)")
        : ""),
      credit: posterAddress(kind),
    });
    put("poster-warning", sourceNote() + t(
      "This image shows which dates reached your chosen duration. Empty squares mark gaps between your first and last readings of the year. Check it before sharing.",
      "L’image montre les dates où vous avez atteint la durée choisie. Un carré vide indique une lacune entre le premier et le dernier relevé de l’année. Vérifiez-la avant de la partager.",
    ));
  } else drawPoster();
  el("poster-dialog").showModal();
  zoomPoster(false);
}
action("poster", () => showPoster("art"));
action("totals-poster", () => showPoster("totals"));
action("steps-poster", () => showPoster("steps"));
action("naps-poster", () => showPoster("naps"));
action("crowns-poster", () => showPoster("crowns"));
action("timing-poster", () => showPoster("timing"));
action("calendar-poster", () => showPoster("calendar"));
el("detailed").onchange = () => {
  put("poster-status", "");
  drawPoster();
};
action("save-poster", () => {
  put("poster-status", "");
  try {
    const file = posterFile();
    download(file, file.name);
  } catch {
    put(
      "poster-status",
      t("The browser could not save this image.", "Le navigateur n’a pas pu enregistrer l’image."),
    );
  }
});
action("share-poster", async () => {
  const button = el("share-poster");
  button.disabled = true;
  put("poster-status", "");
  try {
    await navigator.share({ files: [posterFile()] });
  } catch (error) {
    if (error?.name !== "AbortError")
      put(
        "poster-status",
        t(
          "Sharing is unavailable. Use Save PNG to keep the image.",
          "Partage indisponible. Utilisez « Enregistrer le PNG » pour garder l’image.",
        ),
      );
  } finally {
    button.disabled = false;
  }
});

const pulse = pulsePicker({ el, node, t, download, address: () => addressFor("pulse") });
const naps = napPicker({ el, node, t, download, format: () => fmt, address: () => addressFor("naps") });
const workouts = workoutPicker({ el, node, t, download, clock: PulseTime.clock, format: () => fmt, address: () => addressFor("workouts") });
const steps = stepPicker({ el, node, t, download, format: () => fmt, address: () => addressFor("steps") });
const crowns = crownPicker({ el, node, t, download, format: () => fmt, address: () => addressFor("crowns") });
const dailySheet = daySheetPicker({
  el, node, t, download, format: () => fmt, address: () => addressFor("days"),
  openSteps: steps.show, openCrowns: crowns.show, showPoster,
});
const zipCheck = coveragePicker({
  el, node, t, format: () => fmt, address: () => addressFor("coverage"),
  openSleep(file, keep) {
    dailyChoice = false;
    el("reuse-zip").checked = keep;
    showStart("year");
    loadFiles([file]);
  },
  openDaily(files, excluded, includeNights) {
    dailySheet.show({ includeNights });
    dailySheet.load(files, excluded);
  },
});
// These tools keep their results separate. The export checker can replace
// the sleep report, so it is only offered on the welcome screen.
const separateTools = new Map([
  ["days", dailySheet.show], ["crowns", crowns.show], ["steps", steps.show], ["workouts", workouts.show],
  ["naps", naps.show], ["pulse", pulse.show], ["tags", tagHistory.open],
]);
const fileDialogs = [
  ["workouts-dialog", workouts], ["pulse-dialog", pulse], ["crowns-dialog", crowns], ["tag-dialog", tagHistory],
  ["steps-dialog", steps], ["naps-dialog", naps], ["days-dialog", dailySheet], ["coverage-dialog", zipCheck],
];
// A File is only held by this tab. Never add it to the model or a saved view.
function releaseZip() {
  toolZip = null;
  el("reuse-zip").checked = false;
  el("reuse-note").hidden = true;
  el("current-zip").hidden = true;
  for (const button of all(".use-zip")) button.hidden = true;
}
action("forget-zip", () => {
  releaseZip();
  el("tool-filter").focus();
});
for (const [id, picker] of fileDialogs) {
  const key = id.replace(/-dialog$/, "");
  const button = el(key + "-reuse");
  if (!button) continue;
  button.onclick = () => {
    if (!toolZip || button.hidden || !picker.accepts()) return;
    if (picker === tagHistory) picker.load([toolZip.file], { besideSleep: true });
    else picker.load([toolZip.file]);
  };
}
action("totals-naps", () => {
  previewAddress("naps");
  naps.showFor(data.year);
});
action("totals-combined", () => {
  previewAddress("days");
  dailySheet.show({ year: data.year });
});
action("daily-only", () => {
  alertUser("");
  previewAddress("days");
  dailySheet.show();
});
action("check-missing", () => {
  alertUser("");
  zipCheck.show();
});
action("check-help", () => {
  el("help-dialog").close();
  zipCheck.show();
});
// Build the list on demand. Reuse the translated tool names, never the
// report's selected dates, file name or private URL.
const toolFilter = el("tool-filter");
let toolGroups = [];
function scheduleHint(metrics) {
  const hours = ["bed", "wake"].filter(key => !metrics || metrics.includes(key));
  if (!hours.length) return t(
    "This report has no bedtimes or wake-up times. Duration alone cannot show how your schedule varies.",
    "Ce bilan ne contient pas d’horaires. Les durées seules ne permettent pas de voir si les heures varient.",
  );
  const names = hours.map(key => fmt.metricLabels[key]).join(t(" or ", " ou "));
  return t(
    "Suggestion · In Trends, choose " + names + ", then Last 90 days. Compare individual nights on the same chart.",
    "Suggestion · Dans Tendances, choisissez " + names + ", puis 90 derniers jours. Comparez les nuits sur un même graphique.",
  );
}

function activityHint(key, missing) {
  const calories = key === "burn";
  const lead = missing
    ? calories ? t("No active calorie readings in this report. In a new tab, ", "Les calories actives manquent dans ce bilan. Dans un nouvel onglet, ")
               : t("No step counts in this report. In a new tab, ", "Le nombre de pas manque dans ce bilan. Dans un nouvel onglet, ")
    : t("Suggestion · ", "Suggestion · ");
  return lead + (missing ? t("select ", "cochez ") : t("Select ", "Cochez ")) +
    (calories ? t("scores and steps, then active calories", "les scores et les pas, puis les calories actives")
              : t("scores and steps", "les scores et les pas")) +
    t(" before opening your Oura ZIP.", " avant d’ouvrir votre ZIP Oura.");
}

function filterTools() {
  const query = toolFilter.value.trim();
  const list = el("tools-list");
  el("current-zip").hidden = !toolZip || !!query;
  const metrics = model && [...el("trend-primary").options].map(option => option.value);
  const { matches, twoExports, dailyExtra, temperature, weekly, stepChecks, regularity, hrvSpan, sleepCurve, daytime, highs, month, picks, combined, peak, minimum, trained, omit, suggested, homeTool, activity, dated, stageTime, samples, movement, duration, missingHrv, missingBed, range, mean, watchEntry, years } = ToolSearch.search(list, toolGroups, query, OuraArchive.csvName, metrics,
    !lastStageDate && !el("open-trace").hidden && traces?.get(el("date").value)?.phases);
  const totals = list.querySelector("[data-tool=totals]");
  if (totals && totals.hasAttribute("data-picks") !== picks) {
    totals.toggleAttribute("data-picks", picks);
    totals.textContent = picks ? SleepTotals.highlightsLabel(t)
      : el("link-to").querySelector("[value=totals]").textContent;
  }
  el("tool-count").classList.toggle("sr", !!matches.length && !suggested);
  put("tool-count", !query ? "" : omit
    ? t("Suggestion · Mark nights to see your average without them or leave them out of a spreadsheet. Your report stays intact.",
        "Suggestion · Marquez les nuits à écarter de la moyenne ou du tableur. Votre bilan reste intact.")
    : combined
    ? t("Suggestion · In Naps, open your Oura ZIP and choose Sleep including naps and split nights.",
        "Suggestion · Dans Siestes, ouvrez le ZIP Oura et choisissez Sommeil avec siestes et nuits fractionnées.")
    : suggested && matches[0]?.dataset.tool === "latest"
    ? t("Suggestion · Check the date. Your last recorded night may be earlier than last night.",
        "Suggestion · Vérifiez la date. La dernière nuit enregistrée peut être plus ancienne que la nuit dernière.")
    : picks
    ? t("Suggestion · Check the date below the months. Your data may end before last night.",
        "Suggestion · Vérifiez la date sous les mois. Vos données peuvent s’arrêter avant la nuit dernière.")
    : peak
    ? model && !metrics.includes("peakHrv")
      ? t("No nightly HRV high in this report. Check the 5 min readings in your original Oura ZIP.",
          "Aucun maximum de VFC dans ce bilan. Vérifiez les relevés à 5 min dans votre ZIP Oura d’origine.")
      : t("Suggestion · Open the original Oura ZIP and choose Highest HRV (5 min) in Trends.",
          "Suggestion · Ouvrez le ZIP Oura d’origine et choisissez VFC maximale (5 min) dans Tendances.")
    : minimum
    ? model && !metrics.includes("low")
      ? t("This report has no nightly minimum heart rate. Trends lists the available measures.",
          "Ce bilan ne contient aucun pouls minimum par nuit. Tendances indique les mesures disponibles.")
      : t("Suggestion · In Trends, choose Lowest heart rate for the minimum recorded during each main sleep.",
          "Suggestion · Dans Tendances, choisissez Pouls minimum pour le minimum enregistré pendant le sommeil principal.")
    : trained
    ? missingHrv
      ? t("No HRV readings in this report. You can still compare sleep after workouts.",
          "Ce bilan ne contient aucun relevé de VFC. Vous pouvez comparer le sommeil après vos séances.")
      : t("Suggestion · Open Mark nights, then Use Oura workouts. Choose the first night for each activity date.",
          "Suggestion · Ouvrez Marquer des nuits, puis Utiliser mes séances Oura. Choisissez la première nuit de chaque séance.")
    : twoExports
    ? t("Suggestion · Open the newer ZIP first, then choose Compare two Oura exports to check sleep durations.",
        "Suggestion · Ouvrez le ZIP le plus récent, puis choisissez Comparer deux exports Oura pour vérifier les durées de sommeil.")
    : activity && (!model || homeTool)
    ? activityHint(activity, !!model)
    : dailyExtra
    ? t("Suggestion · Choose stress and recovery time or average SpO₂ before opening the ZIP or daily CSV.",
        "Suggestion · Cochez les durées de stress et de récupération ou la SpO₂ moyenne avant d’ouvrir le ZIP ou le CSV quotidien.")
    : temperature
    ? t("Suggestion · Check Add temperature deviation before opening the Oura ZIP or dailyreadiness.csv.",
        "Suggestion · Cochez Ajouter l’écart de température avant d’ouvrir le ZIP Oura ou dailyreadiness.csv.")
    : daytime
    ? t("Suggestion · Choose Daily mean · awake for readings labeled awake. Group by day, week or month.",
        "Suggestion · Choisissez Moyenne par jour · awake pour les relevés classés awake. Regroupez-les par jour, semaine ou mois.")
    : regularity
    ? scheduleHint(metrics)
    : stepChecks
    ? t("Suggestion · Open “Why are some step counts missing?” A blank alone cannot confirm a day without the ring.",
        "Suggestion · Ouvrez « Pourquoi manque-t-il des pas ? ». Une case vide ne suffit pas à confirmer une journée sans bague.")
    : weekly
    ? t("Suggestion · Open Weekly steps and daily counts. Weeks cover all years in the file.",
        "Suggestion · Ouvrez Pas par semaine et détail des 7 jours. Les semaines couvrent toutes les années du fichier.")
    : highs
    ? t("Suggestion · Open My highest scores. To include older scores, check All years in these files.",
        "Suggestion · Ouvrez Mes meilleurs scores. Pour inclure les scores plus anciens, cochez Toutes les années de ces fichiers.")
    : month === "sheet" || month === "log"
    ? t("Suggestion · Choose the month and year under Month. Check both dates before saving.",
        "Suggestion · Choisissez le mois et l’année dans Mois. Vérifiez les deux dates avant d’enregistrer.")
    : dated === "days" || month === "days"
    ? t("Suggestion · Steps stay on the activity date. For sleep or HRV, select Add nights before opening your Oura ZIP.",
        "Suggestion · Les pas gardent la date de l’activité. Pour le sommeil ou la VFC, cochez Ajouter les nuits avant d’ouvrir votre ZIP Oura.")
    : dated && homeTool
    ? activityHint("steps", true)
    : dated && model
    ? t("Suggestion · Each night uses the previous day’s steps.",
        "Suggestion · Chaque nuit reprend les pas de la veille.")
    : dated
    ? t("Suggestion · Select Add scores and previous-day steps before opening the ZIP.",
        "Suggestion · Cochez Ajouter les scores et les pas de la veille avant d’ouvrir le ZIP.")
    : homeTool === "annual" || (matches[0]?.dataset.tool === "annual" && suggested)
    ? t("Find Oura’s Year in Review or make your own from the first recorded night.",
        "Retrouvez le bilan annuel d’Oura ou créez le vôtre dès la première nuit mesurée.")
    : homeTool === "stages"
    ? t("Saved reports keep nightly totals. Open your Oura ZIP or sleepmodel.csv with stage readings for at least two nights in a new tab.",
        "Un bilan enregistré garde les totaux par nuit. Dans un nouvel onglet, ouvrez votre ZIP Oura ou sleepmodel.csv avec le détail des phases d’au moins deux nuits.")
    : homeTool === "night"
    ? t("No overnight chart for the selected date. Try your original Oura ZIP or sleepmodel.csv in a new tab.",
        "Aucun graphique nocturne pour la date choisie. Essayez votre ZIP Oura ou sleepmodel.csv d’origine dans un nouvel onglet.")
    : movement
    ? model && !traces?.get(el("date").value)?.movement
      ? t("No usable 30 s movement series for this night.", "Aucun code de mouvement utilisable pour cette nuit (30 s).")
      : t("Choose Movement if your Oura file includes a full series of 30 s codes. Times are estimated from bedtime.",
          "Choisissez Mouvements si votre fichier Oura contient une série complète de codes de 30 s. Horaires estimés depuis le coucher.")
    : samples
    ? t("Suggestion · Choose a measure, then Several nights in one UTC CSV below the chart.",
        "Suggestion · Choisissez la mesure, puis CSV de plusieurs nuits (UTC) sous le graphique.")
    : stageTime
    ? t("Suggestion · Check the stages on the overnight chart. Choose Awake times if Oura recorded any.",
        "Suggestion · Consultez les phases de la nuit. Choisissez Plages d’éveil si Oura en a enregistré.")
    : !matches.length
    ? model && homeTool
      ? t("That tool is on the home screen. You can keep your report open here.",
          "Cet outil se trouve sur l’accueil. Vous pouvez garder votre bilan ouvert ici.")
      : duration ? t("No readings for this stage in this report.", "Aucun relevé pour cette phase dans ce bilan.")
      : t("No match. Try naps, print or Excel.", "Aucun résultat. Essayez siestes, imprimer ou Excel.")
    : watchEntry
      ? t("Suggestion · Enter your watch’s sleep times by hand. Its original export won’t open here.",
          "Suggestion · Saisissez les durées de la montre à la main. Son export d’origine ne s’ouvre pas ici.")
    : mean === "year"
      ? t("Suggestion · Choose Report year to see the average per recorded night.",
          "Suggestion · Choisissez Année du bilan pour voir la moyenne par nuit mesurée.")
    : mean === "month"
      ? t("Suggestion · Choose Monthly averages to see all months in your report.",
          "Suggestion · Choisissez Moyennes mensuelles pour voir tous les mois du bilan.")
    : range
      ? t("Suggestion · Pick dates in the spreadsheet tool to see your total and average without downloading.",
          "Suggestion · Choisissez vos dates dans le tableur pour voir le total et la moyenne sans téléchargement.")
    : years && missingHrv
      ? t("No HRV readings in this report. The comparison uses the selected measure.",
          "Ce bilan ne contient aucun relevé de VFC. La comparaison porte sur la mesure sélectionnée.")
    : years && missingBed
      ? t("No confirmed time in bed in this report. The comparison uses the selected measure.",
          "Ce bilan ne contient aucun temps au lit confirmé. La comparaison porte sur la mesure sélectionnée.")
    : years
      ? t("Suggestion · Choose the measure on your report to compare matching dates.",
          "Suggestion · Choisissez la mesure dans le bilan pour comparer les dates communes.")
    : matches[0]?.dataset.tool === "weekday" && suggested
      ? missingHrv
        ? t("No HRV readings in this report. Choose another measure for Monday to Sunday.",
            "Ce bilan ne contient aucun relevé de VFC. Choisissez une autre mesure pour voir du lundi au dimanche.")
        : t("Suggestion · Choose a measure on the report to see its median for each day of the week.",
            "Suggestion · Choisissez une mesure dans le bilan pour voir sa médiane chaque jour de la semaine.")
    : missingBed
      ? t("No confirmed time in bed in this report. Trends shows the measures you have.",
          "Ce bilan ne contient aucun temps au lit confirmé. Tendances affiche les mesures disponibles.")
    : missingHrv
      ? t("No HRV readings in this report. Trends shows the measures you have.",
          "Ce bilan ne contient aucun relevé de VFC. Tendances affiche les mesures disponibles.")
    : sleepCurve
      ? t("Suggestion · In Trends, choose Each night and set From and To.",
          "Suggestion · Dans Tendances, choisissez Chaque nuit et réglez Du et Au.")
    : hrvSpan
      ? t("Suggestion · Set From and To in Trends. Read the average for those nights above the chart or choose By month for medians.",
          "Suggestion · Réglez Du et Au dans Tendances. Lisez la VFC moyenne au-dessus du graphique ou choisissez Par mois pour les médianes.")
    : duration && matches[0].dataset.tool === "trends"
      ? t("Suggestions. Choose a stage in Trends for its nightly average and share of time asleep.",
          "Suggestions. Choisissez une phase dans Tendances pour voir sa durée moyenne par nuit et sa part du sommeil.")
    : suggested ? t("Suggestions. Choose a tool below.", "Suggestions. Choisissez un outil ci-dessous.")
    : matches.length === 1 ? t("1 result", "1 résultat") : matches.length + t(" results", " résultats"));
  const home = el("tool-home");
  home.hidden = !(model && !matches.length && homeTool);
  if (home.hidden) {
    home.removeAttribute("href");
    home.textContent = "";
  } else {
    home.href = addressFor(homeTool);
    const title = el("link-to").querySelector('[value="' + homeTool + '"]').textContent;
    home.textContent = title + t(" · New tab", " · Nouvel onglet");
  }
  el("tool-reset").hidden = !query || !!matches.length;
  list.scrollTop = 0;
  // A suggested tool needs a deliberate choice, even on repeated Enter.
  return suggested ? [] : matches;
}
action("tool-reset", () => {
  toolFilter.value = "";
  filterTools();
  toolFilter.focus();
});
toolFilter.oninput = filterTools;
toolFilter.onkeydown = event => {
  if (event.isComposing) return;
  if (event.key === "Escape" && toolFilter.value) {
    event.preventDefault();
    toolFilter.value = "";
    filterTools();
  } else if (event.key === "Enter") {
    event.preventDefault();
    const matches = filterTools();
    // Never open another page just because a query found one guide.
    if (matches.length === 1 && !matches[0].target) matches[0].click();
    else matches[0]?.focus();
  }
};

// Holding Enter can activate the control that receives focus when a dialog closes.
let ignoreEnterRepeat = false;
document.addEventListener("keydown", event => {
  if (event.key !== "Enter" || event.isComposing) return;
  if (!event.repeat) {
    ignoreEnterRepeat = event.target === el("sheet-download") ||
      event.target === el("tools") || el("tools-dialog").contains(event.target);
  } else if (ignoreEnterRepeat) {
    event.preventDefault();
    event.stopPropagation();
  }
}, true);
document.addEventListener("keyup", event => {
  if (event.key === "Enter") ignoreEnterRepeat = false;
}, true);

function chooseTool(event) {
  if (busy) return;
  const dialog = el("tools-dialog");
  const list = el("tools-list");
  list.replaceChildren();
  put("tools-title", model ? t("Explore this report", "Explorer ce bilan") : t("Choose a tool", "Choisir un outil"));
  toolFilter.value = "";
  toolFilter.placeholder = model ? t("Search this menu", "Filtrer ce menu") : t("Find a tool", "Chercher un outil");
  const english = new Map(strings);

  const share = ["share", () => {
    el("link-to").focus({ preventScroll: true });
    el("recommend").scrollIntoView({ block: "center" });
  }, t("Share the empty tool", "Recommander l’outil vide")];

  const privacy = ["privacy", () => el("privacy-dialog").showModal(), t("Privacy", "Confidentialité")];
  const offline = ["offline", () => {
    el("privacy-dialog").showModal();
    el("offline-copy").focus();
  }, t("Save the tool for offline use", "Enregistrer l’outil hors ligne")];
  const sync = ["sync", destinations.get("sync")];

  function group(title, items, keywords = "") {
    const box = node("section", "");
    box.append(node("h3", title));
    for (const [key, go, name] of items) {
      if (!go) continue;
      const option = el("link-to").querySelector('[value="' + key + '"]');
      const item = node(typeof go === "function" ? "button" : "a", name ?? option.textContent);
      item.dataset.tool = key;
      ToolSearch.add(item, english.get(option), option?.dataset.fr, keywords);
      if (Array.isArray(go)) {
        item.href = addressFor(key);
        item.rel = "noreferrer";
        item.target = "_blank";
        item.setAttribute("aria-description", t("Opens in a new tab", "Ouvre un nouvel onglet"));
        item.append(document.querySelector(".repo svg").cloneNode(true));
        box.append(item);
        continue;
      }
      if (typeof go === "string") item.href = go;
      item.onclick = (event) => {
        // Only a new destination replaces a Back or Forward action waiting for Clear.
        if (typeof go === "string") pendingGuide = false;
        dialog.close();
        if (typeof go === "function") {
          if (destinations.has(key)) previewAddress(key);
          if (model && item.hasAttribute("data-picks")) jumpToNights();
          else go();
        } else repeatLink(event, go);
      };
      box.append(item);
    }
    if (box.childElementCount > 1) list.append(box);
  }

  if (!model) {
    const start = (key) => [key, destinations.get(key)];
    group(t("Get started", "Pour commencer"), [
      ["viewer", "#welcome", t("Sleep year", "Bilan annuel")],
      ...["export", "enter", "apple", "reopen", "coverage"].map(start), privacy, offline, share,
    ]);
    group(t("Sleep", "Sommeil"), ["totals", "latest", "naps", "timing", "weekday", "calendar", "night", "stages"].map(start));
    group(t("Compare", "Comparer"), ["dates", "years", "marks", "tags", "trends", "measures", "source"].map(start), "compare comparer comparison comparaison");
    group(t("Export", "Exporter"), ["sheet", "healthsheet", "days", "pulse", "steps", "workouts", "crowns", "log"].map(start), "export exporter");
    group(t("Try without a file", "Essayer sans fichier"), ["goal", "week", "watch", "garmin", "healthguide"].map(start), "without a file sans fichier");
    group(t("Oura guides", "Guides Oura"), ["seconds", "files", "stamp", "timeline", "tagguide", "membership", "desktop", "annual"].map(start).concat([sync]));
  } else {
    const panel = (id) => !el(id).hidden && (() => openPanel(id));
    const periods = (marking) => () => {
      rangeChoices.marking = marking;
      openRanges();
    };
    group(t("Sleep", "Sommeil"), [
      ["totals", panel("totals")], ["latest", openLatest], ["timing", panel("timing")], ["weekday", panel("week-profile")],
      ["calendar", panel("calendar")], ["night", !el("open-trace").hidden && openTrace],
      ["stages", lastStageDate && openStageMap],
      ["table", panel("night-table"), t("Nights by date", "Nuits par date")],
    ]);
    group(t("Compare", "Comparer"), [
      ["dates", periods(false)], ["years", matchYears], ["marks", periods(true)], ["trends", panel("trends")],
      ["measures", panel("relations")],
      ["source", panel("source-comparison")],
    ], "compare comparer comparison comparaison");
    group(t("Export", "Exporter"), [
      ["sheet", openWorkbook], ["log", openSleepLog],
      ["poster", () => showPoster("art"), t("Year poster", "Affiche annuelle")],
      ["save", () => el("export").click(), t("Private HTML report", "Bilan HTML privé")],
    ], "export exporter");
    group(t("Other tools for your files", "Autres outils pour vos fichiers"), separateTools);
    group(t("About this report", "À propos du bilan"), [
      ["method", panel("method"), t("How it works", "Détail des calculs")],
      privacy, offline, sync, share,
    ]);
  }
  toolGroups = ToolSearch.groups(list);
  filterTools();
  dialog.showModal();
  dialog.scrollTop = 0;
  // A tap should leave the list visible above the on-screen keyboard.
  if (event?.detail === 0 || openedByMouse) toolFilter.focus();
  openedByMouse = false;
}
let openedByMouse = false;
el("tools").addEventListener("pointerdown", event => { openedByMouse = event.pointerType === "mouse"; });
action("tools", chooseTool);
el("tools-dialog").onclose = () => {
  if (el("tools-dialog").open) return;
  toolFilter.value = "";
  put("tool-count", "");
  el("tool-home").hidden = el("tool-reset").hidden = true;
  el("tool-home").removeAttribute("href");
  put("tool-home", "");
  toolGroups = [];
  el("tools-list").replaceChildren();
};

// Back or Forward can change the URL while a report, edit or file
// operation still owns the screen. Apply the latest destination once free.
function resumeGuide() {
  if (pendingGuide) showGuide();
}
function showGuide() {
  pendingGuide = !!(model || busy || document.querySelector("dialog[open]"));
  if (pendingGuide) return;
  // Only an exact match can preselect a tool. Build the link from its public key.
  const key = routeKey();
  previewAddress(key);
  const separate = separateTools.get(key);
  if (separate) return separate();
  if (location.hash === "#check-export") return zipCheck.show();
  const mode = startRoutes.get(location.hash) ?? "year";
  if (startMode !== mode || location.hash === "#welcome" || startRoutes.has(location.hash)) {
    alertUser("");
    showStart(mode);
    window.scrollTo(0, 0);
    const button = el(mode === "source" ? "quick-start" : "choose");
    button.focus({ preventScroll: true });
    button.scrollIntoView({ block: "nearest" });
  }
  if (location.hash === "#apple-health" || location.hash === "#apple-spreadsheet") offerHealth(null);
  if (location.hash === "#enter-nights") enterNights(null);
  if (location.hash === "#oura-export") el("help-dialog").showModal();
  if (location.hash === "#find-tool") {
    // Give a direct visitor a useful focus target when the dialog closes.
    el("tools").focus({ preventScroll: true });
    chooseTool();
    toolFilter.focus();
  }
}
el("recommend").hidden = false;
translate();
// The controls can be painted before the rest of the HTML and the file handlers arrive.
el("opening").remove();
document.body.classList.remove("loading");
if (embedded !== undefined) {
  try {
    openReport(SavedYear.decode(embedded), "embedded");
  } catch {
    alertUser(
      t(
        "This saved report could not be opened. Try your original export.",
        "Ce bilan est illisible. Réessayez avec votre export d’origine.",
      ),
    );
  }
  embedded = null;
} else {
  showGuide();
}
// Following the current fragment won't fire hashchange. A second native
// jump to #welcome would also take focus back from the file button.
function repeatLink(event, hash) {
  if (location.hash !== hash || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  showGuide();
}
for (const link of all(".questions a[href^='#'], #start-year a, #days-shortcut, #reopen-start, a[href='#welcome']"))
  link.addEventListener("click", event => repeatLink(event, link.hash));
document.addEventListener("close", resumeGuide, true);
window.addEventListener("hashchange", showGuide);
YearArt.hero(el("art"));
