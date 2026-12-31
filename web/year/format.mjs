// The same units and rounding are used in the chart, comparison, table and PNG.
export const YearFormat = (french, apple = false) => {
  const t = (english, fr) => (french ? fr : english);
  const locale = t("en-US", "fr-CA");
  const metricLabels = {
    sleep: t("Time asleep", "Sommeil"),
    inBed: t("Time in bed", "Temps au lit"),
    deep: t("Deep sleep", "Sommeil profond"),
    light: t("Light sleep", "Sommeil léger"),
    core: t("Core sleep", "Sommeil lent"),
    rem: t("REM sleep", "Sommeil paradoxal"),
    hrv: t("HRV", "VFC"),
    peakHrv: t("Highest HRV (5 min)", "VFC maximale (5 min)"),
    low: t("Lowest heart rate", "Pouls minimum"),
    avgHr: t("Average heart rate (file)", "Pouls moyen (fichier)"),
    sleepScore: t("Sleep score", "Score de sommeil"),
    readiness: t("Readiness", "Préparation"),
    steps: t("Previous day’s steps", "Pas de la veille"),
    burn: t("Previous day’s active calories", "Calories actives de la veille"),
    bed: apple ? t("Sleep start", "Début du sommeil") : t("Bedtime", "Coucher"),
    wake: apple ? t("Sleep end", "Fin du sommeil") : t("Wake-up", "Lever"),
  };
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const two = (n) => String(n).padStart(2, "0");
  const dates = (opts) => new Intl.DateTimeFormat(locale, { ...opts, timeZone: "UTC" });
  const short = dates({ month: "short", day: "numeric" });
  const full = dates({ month: "short", day: "numeric", year: "numeric" });
  const monthName = dates({ month: "long" });
  const monthAbbreviation = dates({ month: "short" });
  const monthDates = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2024, i, 1)));
  const months = monthDates.map((d) => monthName.format(d));
  const labels = monthDates.map((d) => monthAbbreviation.format(d).replace(".", "").slice(0, 3).toUpperCase());
  if (french) {
    labels[5] = "JUIN";
    labels[6] = "JUIL";
  }
  const date = (day, year = false) => (year ? full : short).format(new Date(day));
  const nights = (n) => number.format(n) + " " + t(n === 1 ? "night" : "nights", n < 2 ? "nuit" : "nuits");
  const span = (first, last, year = false) =>
    first === last ? date(first, year) : date(first, year) + " – " + date(last, year);
  const minutes = (n) => (n < 60 ? n + " min" : Math.floor(n / 60) + " h " + two(n % 60));
  function value(key, n) {
    if (n == null) return "-";
    if (OuraYear.isClock(key)) {
      const m = OuraYear.wrap(Math.round(n));
      return two(Math.floor(m / 60)) + ":" + two(m % 60);
    }
    if (OuraYear.isDuration(key)) return minutes(Math.round(n / 60));
    if (key === "burn") return number.format(n) + " kcal";
    if (key === "steps") return number.format(n) + t(n === 1 ? " step" : " steps", " pas");
    if (key === "sleepScore" || key === "readiness") return number.format(n) + (n === 1 ? " pt" : " pts");
    return number.format(Math.round(n * 10) / 10) + (key === "low" || key === "avgHr" ? " bpm" : " ms");
  }
  function groupValue(key, stats) {
    if (stats.ambiguous || (stats.count && stats.median == null)) return t("Varies", "Variable");
    return value(key, stats.median);
  }
  function change(key, n) {
    if (n == null) return "";
    if (n === 0) return t("No change", "Aucun écart");
    const amount = Math.abs(n);
    if (!OuraYear.isClock(key) && !OuraYear.isDuration(key))
      return (n > 0 ? "+" : "−") + value(key, amount);
    const clock = OuraYear.isClock(key);
    // Half a turn is equally far in both directions, even when the years are swapped.
    if (clock && amount === 12 * 60) return t("12 hours apart", "12 h d’écart");
    const direction =
      n > 0
        ? clock
          ? t("later", "plus tard")
          : t("longer", "de plus")
        : clock
          ? t("earlier", "plus tôt")
          : t("less", "de moins");
    return minutes(amount) + " " + direction;
  }
  function csvConflict(duplicate, checking = false) {
    const reason = duplicate ? t(
      "More than one CSV matches " + duplicate + ". ",
      "Plusieurs CSV correspondent à " + duplicate + ". ",
    ) : t("The files are in different folders. ", "Les fichiers sont dans des dossiers différents. ");
    return reason + (checking ? t(
      "Choose one original ZIP or one copy of each CSV from the same App Data folder.",
      "Choisissez un seul ZIP d’origine ou un exemplaire de chaque CSV d’un même dossier App Data.",
    ) : t(
      "Extract any ZIP first. Select one copy of each CSV from the same App Data folder.",
      "Décompressez le ZIP si nécessaire. Sélectionnez un exemplaire de chaque CSV d’un même dossier App Data.",
    ));
  }
  const endDate = (day) => t("Ended on ", "Fin le ") + date(day, true);
  const zone = (offset) => "UTC" + (offset < 0 ? "−" : "+") +
    two(Math.floor(Math.abs(offset) / 60)) + ":" + two(Math.abs(offset) % 60);
  const clockChange = (offsets) => offsets ? offsets.map(zone).join(" → ") : "";
  function offsetNote(changes, plan) {
    if (!changes || !plan?.keys.some((key) => key === "bed" || key === "wake")) return "";
    const affected = plan.rows.filter(({ day }) => changes.has(day));
    if (!affected.length) return "";
    const dates = affected.slice(0, 3).map(({ day }) => date(day, true)).join(" · ");
    return t("UTC offset changed between bedtime and wake-up", "Décalage UTC différent au coucher et au lever") +
      " · " + nights(affected.length) + " (" + dates + (affected.length > 3 ? "…" : "") + "). " +
      t("The export leaves out the offsets. Use the recorded durations.",
        "Les décalages ne figurent pas dans le fichier exporté. Utilisez les durées enregistrées.");
  }
  return { t, nights, date, endDate, span, months, labels, value, groupValue, change, metricLabels, csvConflict,
    zone, clockChange, offsetNote };
};

export const healthFlags = (meta, t) => {
  const labels = new Map();
  for (const [days, label] of [
    [meta?.revisedDays, t("Revised", "Révisée")],
    [meta?.overlapDays, t("Check stages", "Vérifier les phases")],
    [meta?.extraDays, t("Other sleep excluded", "Autre période écartée")],
    [meta?.uncertainDays, t("Check versions", "Vérifier les versions")],
  ]) {
    for (const day of days ?? []) {
      labels.set(day, labels.has(day) ? labels.get(day) + " · " + label : label);
    }
  }
  return labels;
};

export const healthSkipped = (count, t) =>
  count ? t("Records or periods skipped", "Relevés ou périodes écartés") + " · " + count : "";

export const healthQuality = (meta, t) => {
  if (meta.fromCsv)
    return t(
      "This CSV keeps the estimated times. Open the original Health export to check time zones and overlaps.",
      "Ce CSV conserve les heures estimées. Ouvrez l’export Santé d’origine pour vérifier les fuseaux et les chevauchements.",
    );
  const notes = [];
  if (meta.overlong)
    notes.push(
      t(
        "We skipped sleep periods longer than 24 hours. A single long record can join two nights. Check the original dates in Health.",
        "Les périodes de plus de 24 heures sont écartées. Un seul relevé trop long peut réunir deux nuits. Vérifiez les dates dans Santé.",
      ),
    );
  if (meta.uncertainDays?.length)
    notes.push(
      t(
        "Possible Oura rewrites on overlapping dates. We kept the intervals from both versions. Check the marked dates",
        "Des versions Oura semblent se superposer. Les intervalles des deux versions sont conservés. Vérifiez les dates signalées",
      ) +
        " · " +
        meta.uncertainDays.length +
        ".",
    );
  if (meta.revisions)
    notes.push(
      t(
        "Likely rewrites where we kept the latest sequence of stages",
        "Réécritures probables pour lesquelles la dernière série de phases a été retenue",
      ) +
        " · " +
        meta.revisions +
        ".",
    );
  if (meta.overlaps)
    notes.push(
      t(
        "Some stages overlap. Check those nights against the original app.",
        "Certaines phases se superposent. Vérifiez ces nuits dans l’application d’origine.",
      ),
    );
  if (!meta.zoned)
    notes.push(
      t(
        "Some records lack a time zone. File offsets can shift times or dates across clock changes or travel.",
        "Certains relevés sont sans fuseau. Le décalage inscrit peut déplacer les heures ou les dates lors d’un changement d’heure ou d’un voyage.",
      ),
    );
  return notes.join(" ");
};

// The comparison template can contain personal notes pasted by mistake.
// Quote only a line number, never a cell or a file name.
export const deviceMessage = ({ code, line }, t) => {
  const where = Number.isInteger(line) && line > 0 ? t("Line ", "Ligne ") + line + " · " : "";
  const messages = {
    SIZE: t("The CSV can be up to 1 MiB.", "Le CSV ne doit pas dépasser 1 Mio."),
    ROWS: t("Keep at most 20,000 dates.", "Gardez au plus 20 000 dates."),
    ACCESS: t(
      "Check that this file is available and choose it again.",
      "Vérifiez que le fichier est disponible et sélectionnez-le à nouveau.",
    ),
    ENCODING: t("Save the template as a UTF-8 CSV.", "Enregistrez le modèle en CSV UTF-8."),
    ONE_COLUMN: t(
      "Both headings are in the same cell. Import the template using a comma as the separator. Enter minutes in the second column.",
      "Les deux en-têtes sont dans la même cellule. Importez le modèle en choisissant la virgule comme séparateur. Saisissez les minutes dans la deuxième colonne.",
    ),
    COLUMNS: t(
      "Keep two columns. Use 405.5 or put a decimal comma in quotes.",
      "Gardez deux colonnes. Écrivez 405,5 entre guillemets ou séparez les colonnes par un point-virgule.",
    ),
    DATE: t(
      "Write the wake date as YYYY-MM-DD, from 2000 to 2100.",
      "Indiquez la date de réveil au format AAAA-MM-JJ, de 2000 à 2100.",
    ),
    DUPLICATE: t(
      "This date appears twice. Keep one row per date.",
      "Cette date apparaît deux fois. Gardez une seule ligne par date.",
    ),
    MINUTES: t(
      "Use 1 to 1440 minutes with at most two decimal places. Leave missing readings blank.",
      "Indiquez de 1 à 1440 minutes avec deux décimales au plus. Laissez les mesures absentes vides.",
    ),
    EMPTY: t(
      "Fill in sleep_minutes for at least one date.",
      "Remplissez sleep_minutes pour au moins une date.",
    ),
    HOURS: t(
      "These look like hours. Enter minutes, for example 405 for 6 h 45 min.",
      "Ces valeurs semblent être en heures. Indiquez les minutes, par exemple 405 pour 6 h 45.",
    ),
  };
  return (
    where +
    (messages[code] ??
      t(
        "Use the two-column template with day and sleep_minutes. A device’s original export may use a different format.",
        "Utilisez le modèle à deux colonnes day et sleep_minutes. L’export de votre appareil peut avoir un autre format.",
      ))
  );
};

// The reader messages use fixed phrases. Do not display filenames or raw exceptions.
export const yearFileMessage = (message, french, selection = "", sleepProvided = false) => {
  // An extracted ZIP can supply scores and steps too. Reuse the visible list of
  // original names so a retry never silently drops the optional files.
  const files = selection || (french ? "Choisissez App Data/sleepmodel.csv." : "Choose App Data/sleepmodel.csv.");
  const failure = french
    ? "Fichier illisible. Réessayez avec le ZIP Oura ou ses fichiers décompressés. " + files
    : "Could not read this file. Try the Oura ZIP or the extracted files. " + files;
  if (sleepProvided && message?.startsWith("This is not a supported sleep CSV"))
    return french
      ? "Le CSV de sommeil doit contenir les colonnes Oura day, type et total_sleep_duration. Sélectionnez le fichier d’origine."
      : "The sleep CSV needs the Oura columns day, type and total_sleep_duration. Select the original file.";
  if (selection && message?.startsWith("This is not a supported sleep CSV"))
    return (french ? "Il faut le fichier des nuits. " : "Include the sleep file. ") + selection;
  const errors = [
    [
      "This is a comparison template",
      "Ce modèle sert à comparer deux appareils. Ouvrez d’abord votre export Oura, puis choisissez « Comparer avec un autre appareil » et « Ouvrir le CSV rempli ».",
    ],
    [
      "To reopen these nights",
      "Pour rouvrir ces nuits, exportez à nouveau le CSV en cochant « Sommeil ».",
    ],
    [
      "The sleep CSV needs the Oura columns",
      "Le CSV de sommeil doit contenir les colonnes Oura day, type et total_sleep_duration. Choisissez l’export Oura d’origine ou son fichier sleepmodel.csv.",
    ],
    ["This file is empty", "Le fichier est vide."],
    ["This file is not UTF-8", "Ouvrez le CSV d’origine en UTF-8, sans le réenregistrer dans un tableur."],
    [
      "This file has two different",
      "Deux versions d’une même nuit figurent dans le fichier. Ouvrez un seul CSV d’origine.",
    ],
    ["This CSV repeats", "Une colonne est en double. Choisissez le fichier d’origine."],
    ["Use HH:MM", "Utilisez le format HH:MM pour les heures, par exemple 07:05. Si un tableur les a modifiées, rouvrez le CSV d’origine."],
    ["This CSV is damaged", "Le CSV est incomplet ou endommagé. Téléchargez-le à nouveau."],
    [
      "This is not a supported sleep CSV",
      "Choisissez sleepmodel.csv, un CSV des nuits d’Oura Dashboard ou un ancien fichier Trends.",
    ],
    [
      "This trends file",
      "Le fichier Trends doit inclure les colonnes Bedtime Start, Bedtime End et Total Bedtime pour confirmer les unités.",
    ],
    [
      "Check Bedtime Start",
      "Vérifiez Bedtime Start et Bedtime End dans ce CSV Trends. Chaque valeur doit indiquer la date, l’heure et un décalage UTC comme -05:00 ou Z.",
    ],
    [
      "The durations in this trends",
      "Les durées du fichier Trends ne correspondent pas aux horaires en secondes. Utilisez le fichier d’origine avec les durées en secondes.",
    ],
    [
      "The sleep rows have",
      "Le nombre de colonnes des nuits ne correspond pas à l’en-tête. Essayez un CSV des nuits non modifié ou un autre export.",
    ],
    [
      "No main sleep in this export",
      "Aucune nuit principale dans cet export. Demandez un nouvel export après la synchronisation d’une nuit complète.",
    ],
    ["No main sleep", "Aucune nuit principale avec une durée et une date au format AAAA-MM-JJ."],
    [
      "This is a Health Connect backup",
      "Ce ZIP est une sauvegarde Santé Connect (Health Connect). Pour lire vos données Oura, demandez un export dans le portail Oura et téléchargez le ZIP fourni par Oura.",
    ],
    [
      "This ZIP has more",
      "Ce ZIP contient plusieurs CSV de sommeil possibles. Décompressez-le et choisissez un seul fichier.",
      "This ZIP has more than one possible sleep CSV. Unzip it and choose one file.",
    ],
    [
      "This ZIP has no",
      "Le ZIP ne contient ni sleepmodel.csv ni autre CSV de sommeil reconnu dans App Data. Vous pouvez vérifier les scores et les pas séparément.",
    ],
    [
      "This ZIP is incomplete",
      "ZIP incomplet ou endommagé. Téléchargez-le à nouveau ou utilisez les fichiers déjà extraits.",
      "This ZIP is incomplete or damaged. Download it again or use the files you already extracted.",
    ],
    [
      "This file is not a ZIP",
      "Ce fichier n’est pas un ZIP. Ouvrez le ZIP d’origine ou utilisez les fichiers extraits.",
      "This file is not a ZIP. Open the original ZIP or use the extracted files.",
    ],
    [
      "This browser cannot open compressed",
      "Mettez votre navigateur à jour ou décompressez le ZIP.",
      "This browser cannot open compressed ZIP files. Update the browser or unzip the download.",
    ],
    [
      "This ZIP is protected",
      "Le ZIP est protégé par un mot de passe. Décompressez-le.",
      "This ZIP is protected by a password. Unzip it first.",
    ],
    [
      "This page cannot open this type",
      "Ce format ZIP n’est pas pris en charge. Décompressez le ZIP.",
      "This page cannot open this type of ZIP. Unzip it first.",
    ],
    ["The sleep CSV is over", "Le CSV des nuits dépasse la limite de 64 Mio."],
    ["Choose a file of 64", "Le CSV dépasse la limite de 64 Mio."],
    ["The browser could not", "Impossible de lire ce fichier. Vérifiez sa disponibilité et réessayez."],
  ];
  const entry = errors.find(([start]) => message?.startsWith(start));
  if (!entry) return failure;
  if (entry[2]) return (french ? entry[1] : entry[2]) + " " + files;
  return french ? entry[1] : message;
};
