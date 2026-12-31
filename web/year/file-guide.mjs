// A guide to the viewer’s inputs. Each column links to its description without
// putting a file name supplied by a visitor or their search text in a URL.
export const filePaths = { en: "oura-export-files/", fr: "fr/fichiers-export-oura/" };

export function fileGuide({ t, viewer, arrow, sharing, github }) {
  const title = t("Oura Ring ZIP files and CSV columns explained", "Fichiers du ZIP Oura Ring et colonnes des CSV");
  const description = t(
    "Find the CSV, column and unit for sleep, HRV, heart rate, workouts, steps, scores or tags in an Oura Ring export. See which date to use and open the right tool offline.",
    "Retrouvez le fichier, la colonne et l’unité du sommeil, de la VFC, du pouls, des séances, des pas, des scores ou des tags dans votre ZIP Oura. Vérifiez la date à utiliser.",
  );
  const imageAlt = t("An index of CSV files in an Oura Ring export.", "Répertoire des fichiers CSV d’un export Oura Ring.");
  const support = "https://support.ouraring.com/hc/" + t("en-us", "fr") + "/articles/360025441594";
  const days = "https://partnersupport.ouraring.com/hc/en-us/articles/29160913203219";
  const link = (target, label) => `<a href="${viewer}#${target}">${label} ${arrow}</a>`;
  const field = (columns, label, note, words = "", action) =>
    ({ columns: columns.split(" "), label, note, words, action });
  const day = field("day", t("Oura date", "Date Oura"),
    t("Keep the date as written, even when another time zone would give a different date.",
      "Gardez la date du fichier, même si un changement de fuseau donnerait une autre date."));
  const id = field("id", t("Record ID", "Identifiant du relevé"),
    t("When present, helps identify copies or conflicting versions of a record.",
      "S’il est présent, il aide à repérer les copies ou les versions contradictoires d’un relevé."));
  const bpm = t("Beats per minute", "Battements par minute");
  const seconds = t("Seconds", "Secondes");
  const dateScore = [
    day,
    field("score", t("Daily score", "Score quotidien"), t(
      "From 1 to 100. The viewer treats zero as missing. A score of 85 or more counts as a crown.",
      "De 1 à 100. Le lecteur traite un zéro comme une absence de mesure. Un score de 85 ou plus compte pour une couronne.",
    ), "crown couronne"),
  ];
  const daily = [link("daily-csv", t("View daily scores", "Voir les scores par jour")),
    link("crowns", t("Count crowns", "Compter les couronnes"))];

  const dailySheet = link("daily-csv", t("Choose daily columns", "Choisir les colonnes par jour"));
  const napTotals = link("naps", t("Count naps", "Compter mes siestes"));
  const overnight = link("overnight", t("Explore one night", "Explorer une nuit"));
  const stepTotals = link("step-totals", t("Add up my steps", "Additionner mes pas"));
  const compareActivity = link("correlations", t("Compare activity and sleep", "Comparer activité et sommeil"));
  const includeSteps = t(
    "To compare steps with sleep, select <b>Add scores and previous-day steps</b> before opening the ZIP.",
    "Pour comparer vos pas au sommeil, cochez <b>Ajouter les scores et les pas de la veille</b> avant d’ouvrir le ZIP.",
  );
  const includeTags = t(
    "To mark nights with the same ZIP, select <b>Show my tags if I open an Oura ZIP</b> before opening it.",
    "Pour marquer des nuits avec le même ZIP, cochez <b>Afficher mes tags si j’ouvre un ZIP Oura</b> avant l’ouverture.",
  );
  const files = [
    {
      name: "sleepmodel", label: t("Sleep and naps", "Sommeil et siestes"), alias: "sleep.csv",
      about: t(
        "Start with <code>day</code>, <code>type</code> and <code>total_sleep_duration</code>. The viewer also accepts <code>sleep.csv</code> in <code>App Data</code>.",
        "Cherchez d’abord <code>day</code>, <code>type</code> et <code>total_sleep_duration</code>. Le lecteur accepte aussi <code>sleep.csv</code> dans <code>App Data</code>.",
      ),
      fields: [
        day,
        field("type", t("Kind of sleep", "Type de sommeil"), t(
          "The report keeps the longest valid <code>long_sleep</code> on each date. For naps, look for <code>sleep</code> and <code>late_nap</code>. The nap counter checks their times for overlaps.",
          "Le bilan garde le plus long <code>long_sleep</code> valide de chaque date. Pour les siestes, repérez <code>sleep</code> et <code>late_nap</code>. Le compteur vérifie si leurs horaires se chevauchent.",
        ), "naps siestes long_sleep late_nap", napTotals),
        field("total_sleep_duration", t("Time asleep", "Temps de sommeil"), t(
          "Seconds asleep. Divide by 60 for minutes. Time awake in bed is excluded.",
          "Secondes de sommeil. Divisez par 60 pour obtenir les minutes. Le temps éveillé au lit est exclu.",
        ), "sleep duration sleep time hours slept seconds minutes durée temps sommeil heures dormi secondes",
        link("sleep-totals", t("Total my sleep", "Calculer mon temps de sommeil"))),
        field("time_in_bed", t("Time in bed", "Temps au lit"), t(
          "Seconds in bed, including time awake. For the main sleep, the viewer checks this duration against both timestamps and their UTC offsets. Compare it with time asleep in Trends.",
          "Secondes au lit, temps éveillé compris. Pour le sommeil principal, le lecteur vérifie la durée avec les deux horodatages et leurs décalages UTC. Comparez-la à la durée du sommeil dans Tendances.",
        ), "time bed temps lit secondes seconds"),
        field("bedtime_start bedtime_end", t("Bedtime and wake-up", "Coucher et lever"), t(
          "Timestamps. Keep the UTC offsets when calculating time in bed, especially across a clock change. Naps need both timestamps.",
          "Horodatages. Gardez les décalages UTC pour calculer le temps au lit, surtout lors d’un changement d’heure. Les siestes demandent les deux heures.",
        ), "timestamp UTC réveil heures siestes naps",
        link("sleep-clock", t("See my sleep schedule", "Voir mes horaires"))),
        field("deep_sleep_duration light_sleep_duration rem_sleep_duration", t("Sleep stages", "Phases du sommeil"),
          t("Seconds of deep, light and REM sleep, respectively.", "Secondes de sommeil profond, léger et paradoxal, dans cet ordre."),
          "deep light rem profond léger paradoxal secondes seconds",
          link("sleep-stages", t("View sleep stages", "Voir les phases"))),
        field("average_hrv", t("Average HRV", "VFC moyenne"),
          t("Milliseconds for the main sleep. Use this column to compare nights.", "Millisecondes pour le sommeil principal. Choisissez cette colonne pour comparer vos nuits."),
          "ms vfc hrv variability variabilité cardiaque"),
        field("average_heart_rate", t("Average heart rate", "Pouls moyen"),
          bpm + t(". The average in the file can differ from the one in the app.", ". La moyenne du fichier peut différer de celle de l’application."),
          "bpm pulse fréquence cardiaque moyenne"),
        field("lowest_heart_rate", t("Lowest heart rate", "Pouls le plus bas"),
          bpm + t(" for the lowest rate reported in the file.", " pour la valeur la plus basse indiquée par le fichier."),
          "bpm pulse minimum fréquence cardiaque minimale repos resting"),
        field("hrv heart_rate", t("Overnight readings", "Relevés nocturnes"), t(
          "Separate JSON series. HRV is in milliseconds and heart rate in beats per minute. Keep the interval and empty slots to preserve the times.",
          "Deux séries JSON. La VFC est en millisecondes et le pouls en battements par minute. Gardez l’intervalle et les cases vides pour conserver les horaires.",
        ), "vfc hrv variability variabilité cardiaque bpm ms pouls pulse samples intervalles", overnight),
        field("sleep_phase_30_sec sleep_phase_5_min", t("Stage timeline", "Déroulement des phases"), t(
          "One digit per 30 seconds or 5 minutes, depending on the column. Times are estimated from bedtime.",
          "Un chiffre par tranche de 30 secondes ou 5 minutes, selon la colonne. Les heures sont estimées depuis le coucher.",
        ), "hypnogram hypnogramme stages phases", overnight),
        field("movement_30_sec", t("Movement", "Mouvements"), t(
          "If present, choose <b>Movement</b> in a night. The viewer needs one digit per 30 seconds in bed. Times are estimated from bedtime. Sleep stages use different codes.",
          "Si la colonne est présente, choisissez <b>Mouvements</b> dans une nuit. Il faut un chiffre par tranche de 30 secondes au lit. Les heures sont estimées depuis le coucher. Les phases ont leurs propres codes.",
        ), "movement movements motion mouvement mouvements", overnight),
        id,
      ],
      tools: [link("sleep-trends", t("Chart my nights", "Tracer mes tendances")), overnight, napTotals],
    },
    {
      name: "dailysleep", label: t("Sleep score", "Score de sommeil"),
      about: t("One score per Oura date. For hours slept, use <code>sleepmodel.csv</code>.",
        "Un score par date Oura. Pour les heures de sommeil, utilisez <code>sleepmodel.csv</code>."),
      fields: dateScore, tools: daily,
    },
    {
      name: "dailyreadiness", label: t("Readiness score", "Score de préparation"), alias: "readiness récupération",
      about: t("Use the date in this file to match the score with a night.",
        "Rapprochez ce score de la nuit qui porte la même date dans le fichier."),
      fields: [
        ...dateScore,
        field("temperature_deviation", t("Temperature deviation", "Écart de température"), t(
          "Difference from your Oura baseline in °C. Check <b>Add temperature deviation</b> before opening your file.",
          "Écart en °C par rapport à votre référence Oura. Cochez <b>Ajouter l’écart de température</b> avant d’ouvrir le fichier.",
        ), "celsius", dailySheet),
      ],
      tools: daily,
    },
    {
      name: "dailyactivity", label: t("Activity, steps and calories", "Activité, pas et calories"),
      about: t(
        "The daily spreadsheet keeps the activity date. For night comparisons, the viewer pairs steps and active calories with the next date.",
        "Le tableur quotidien garde la date de l’activité. Pour comparer les nuits, le lecteur associe les pas et les calories actives à la date suivante.",
      ) + " " + includeSteps,
      fields: [
        ...dateScore,
        field("steps", t("Step count", "Nombre de pas"), t(
          "Use this count for monthly totals. A date with no activity reading stays blank.",
          "Utilisez ce nombre pour les totaux mensuels. Une date sans relevé d’activité reste vide.",
        ) + " " + includeSteps, "walking marche pas", stepTotals),
        field("active_calories", t("Active calories", "Calories actives"), t(
          "For kcal on each activity date, select <b>Add active calories</b> before opening the ZIP in the daily spreadsheet. To compare with sleep instead, select <b>Add scores and previous-day steps</b>, then <b>Add the previous day’s active calories</b>.",
          "Pour les kcal au jour de l’activité, cochez <b>Ajouter les calories actives</b> avant d’ouvrir le ZIP dans le tableur quotidien. Pour la nuit suivante, cochez <b>Ajouter les scores et les pas de la veille</b> puis <b>Ajouter les calories actives de la veille</b> dans le bilan.",
        ), "kcal burn", link("daily-csv", t("View kcal by day", "Voir les kcal par jour"))),
        field("non_wear_time", t("Time without the ring", "Temps sans la bague"),
          seconds + t(". The viewer skips steps and active calories at 86,400 or more. It keeps a zero count only with a valid shorter non-wear time.",
            ". À partir de 86 400, le lecteur écarte les pas et calories actives. Pour conserver un zéro, il exige une durée de non-port valide et inférieure à ce seuil."),
          "non port wear time"),
      ],
      tools: [daily[0], stepTotals, compareActivity],
    },
    {
      name: "dailystress", label: t("Daytime stress and recovery", "Stress et récupération en journée"),
      about: t(
        "Check <b>Stress and recovery time</b> before opening your file. Keep zeroes when adding up seconds. Leave missing readings blank.",
        "Cochez <b>Stress et récupération (s)</b> avant d’ouvrir le fichier. Gardez les zéros dans vos calculs et laissez les mesures absentes vides.",
      ),
      fields: [
        day,
        field("stress_high", t("High stress", "Stress élevé"), t(
          "Seconds in the high stress zone. Divide by 60 for minutes.",
          "Secondes dans la zone de stress élevé. Divisez par 60 pour obtenir des minutes.",
        ), "stress_high_seconds duration durée"),
        field("recovery_high", t("High recovery", "Récupération élevée"), t(
          "Seconds in the high recovery zone on the same Oura date.",
          "Secondes dans la zone de récupération élevée à la même date Oura.",
        ), "recovery_high_seconds duration durée"),
      ],
      tools: [dailySheet],
    },
    {
      name: "dailyspo2", label: t("Overnight oxygen", "Oxygène pendant la nuit"), alias: "SpO₂",
      about: t(
        "Check <b>Average overnight SpO₂</b> before opening your file. The average cannot tell you when a reading changed.",
        "Cochez <b>SpO₂ moyenne de la nuit</b> avant d’ouvrir le fichier. La moyenne ne permet pas de dater une variation.",
      ),
      fields: [
        day,
        field("spo2_percentage", t("Average SpO₂", "SpO₂ moyenne"), t(
          "The viewer reads the percentage in <code>average</code> or a plain percentage. If the file says 97.5, the spreadsheet stores 97.5.",
          "Le lecteur reprend le pourcentage dans <code>average</code> ou la valeur numérique seule. Si le fichier indique 97,5, la cellule contient 97,5.",
        ), "spo2 oxygen oxygène spo2_average_percent"),
      ],
      tools: [dailySheet],
    },
    {
      name: "workout", label: t("Workouts by activity", "Entraînements par activité"),
      alias: "workouts exercise training séances sport",
      about: t(
        "Count your runs or look up the dates and lengths of past yoga sessions. The viewer reads only <code>workout.csv</code> for this tool. It skips GPS routes and private labels.",
        "Comptez vos courses à pied ou retrouvez les dates et durées de vos séances de yoga. Cet outil lit seulement <code>workout.csv</code>. Il ignore les tracés GPS et les noms privés.",
      ),
      fields: [
        day,
        field("activity", t("Activity type", "Type d’activité"), t(
          "A type such as <code>cycling</code> or <code>yoga</code>. The downloaded CSV keeps the original code.",
          "Un type comme <code>cycling</code> ou <code>yoga</code>. Le CSV téléchargé garde le code d’origine.",
        ), "yoga running cycling walking vélo marche course"),
        field("start_datetime end_datetime", t("Start and finish", "Début et fin"), t(
          "Elapsed seconds between these timestamps include any breaks. Keep both UTC offsets, especially when clocks change.",
          "Le nombre de secondes entre ces deux instants inclut les pauses. Gardez les deux décalages UTC, en particulier au changement d’heure.",
        ), "duration seconds durée secondes"),
        id,
      ],
      tools: [link("workouts", t("Find my workouts", "Retrouver mes entraînements")),
        link("heart-rate-csv", t("Check pulse by time", "Voir le pouls par heure"))],
    },
    {
      name: "heartrate", label: t("Heart rate by time", "Pouls horodaté"), alias: "heartrate_0.csv fréquence cardiaque",
      about: t(
        "Look here for readings beyond the main night, including workouts. The ZIP can contain numbered parts starting at <code>heartrate_0.csv</code>. Expect gaps.",
        "Cherchez ici les relevés en dehors du sommeil principal, y compris les entraînements. Le ZIP peut contenir des parties numérotées à partir de <code>heartrate_0.csv</code>. Il peut manquer des relevés.",
      ),
      fields: [
        field("timestamp", t("Time of the reading", "Instant du relevé"), t(
          "Use a timestamp with Z or an explicit UTC offset. Choose a display time zone in the viewer to see local dates.",
          "Utilisez un horodatage avec Z ou un décalage UTC explicite. Choisissez un fuseau dans le lecteur pour afficher les dates locales.",
        ), "utc timezone fuseau zone"),
        field("bpm", t("Heart rate", "Fréquence cardiaque"), bpm + ".", "pulse pouls workout entraînement"),
        field("source", t("Oura label", "Libellé Oura"), t(
          "A label such as <code>awake</code> or <code>workout</code>. It cannot tell you the exact start and end of sleep.",
          "Une indication comme <code>awake</code> ou <code>workout</code>. Elle ne suffit pas à délimiter précisément le sommeil.",
        ), "workout awake"),
      ],
      tools: [link("heart-rate-csv", t("View times and readings", "Voir les heures et le pouls"))],
    },
    {
      name: "tag", label: t("Tag dates", "Dates des tags"), alias: "tags labels étiquettes",
      about: t("Use this file when the tag codes are grouped in one cell. Some exports use <code>enhancedtag.csv</code> instead.",
        "Utilisez ce fichier si les codes sont réunis dans une cellule. Certains exports utilisent plutôt <code>enhancedtag.csv</code>.") + " " + includeTags,
      fields: [
        field("day", t("Date of the tag", "Date du tag"), t(
          "Choose whether to mark the night on this date or on the next date. Check the preview before applying.",
          "Choisissez la nuit de cette date ou du lendemain. Vérifiez l’aperçu avant d’ajouter les marques.",
        )),
        field("tags", t("List of codes", "Liste des codes"), t(
          "A JSON array of preset codes and sometimes custom identifiers. Free-text notes stay out of the list.",
          "Un tableau JSON de codes prédéfinis et parfois d’identifiants personnalisés. Les notes libres restent hors de la liste.",
        )),
        id,
      ],
      tools: [link("tag-dates", t("Look up a tag", "Chercher un tag")), link("mark-nights", t("Mark nights", "Marquer des nuits"))],
    },
    {
      name: "customtagtype", label: t("Custom tag names", "Noms des tags personnalisés"),
      about: t("Open this file with <code>tag.csv</code> to look up custom names. On its own, it has no tag dates.",
        "Ouvrez ce fichier avec <code>tag.csv</code> pour retrouver les noms. Il ne donne aucune date à lui seul."),
      fields: [
        field("id name", t("Identifier and name", "Identifiant et nom"), t(
          "The viewer matches UUIDs to names. Two IDs with the same name are left out to avoid mixing them.",
          "Le lecteur relie les UUID aux noms. Il écarte les identifiants qui portent le même nom pour éviter de les confondre.",
        ), "uuid"),
      ],
      tools: [link("tag-dates", t("Read both files", "Lire les deux fichiers"))],
    },
    {
      name: "enhancedtag", label: t("Tag start dates", "Dates de début des tags"), alias: "tags labels étiquettes",
      about: t("Count each start date once for the chosen tag, even if it appears several times.",
        "Chaque date de début compte une fois pour le tag choisi, même si elle apparaît plusieurs fois.") + " " + includeTags,
      fields: [
        field("start_day end_day", t("Start and end dates", "Dates de début et de fin"), t(
          "The viewer uses the start date. An optional later end date flags a longer event. Days in between are never added automatically.",
          "Le lecteur utilise la date de début. Une date de fin ultérieure signale un événement plus long. Les jours intermédiaires ne sont jamais ajoutés automatiquement.",
        )),
        field("tag_type_code custom_name", t("Tag code and custom name", "Code du tag et nom personnalisé"), t(
          "For code <code>custom</code>, the name identifies the tag. A name without a code is skipped.",
          "Pour le code <code>custom</code>, le nom identifie le tag. Un nom sans code est écarté.",
        )),
        id,
      ],
      tools: [link("tag-dates", t("Count dates", "Compter les dates")), link("mark-nights", t("Compare nights", "Comparer les nuits"))],
    },
  ];
  const directory = files.map(({ name, label, about, fields, tools, alias = "" }) => `
 <section class="export-file" aria-labelledby="${name}" data-alias="${alias}">
  <div>
   <h2 id="${name}" tabindex="-1"><code>${name}.csv</code></h2>
   <h3>${label}</h3>
   <p>${about}</p>
   <div class="file-actions">${tools.join("")}</div>
  </div>
  <dl>${fields.map(({ columns, label, note, words, action = tools[0] }) => `
   <div id="${name}-${columns[0]}" data-words="${words}" tabindex="-1">
    <dt>${columns.map(key => `<code>${key}</code>`).join(" ")}<b>${label}</b></dt>
    <dd>${note}<span class="field-action"><code>${name}.csv</code>${action}</span></dd>
   </div>`).join("")}
  </dl>
 </section>`).join("");

  const main = `<section class="hero file-hero">
 <div>
  <p class="eyebrow">Oura Ring · ${t("CSV reference", "Guide des CSV")}</p>
  <h1>${t("Which file in <em>my Oura ZIP?</em>", "Quel fichier dans <em>mon ZIP Oura ?</em>")}</h1>
  <p class="lead">${t(
    "Look in <code>App Data</code>. For time asleep, open <code>sleepmodel.csv</code>. For your sleep score, use <code>dailysleep.csv</code>.",
    "Ouvrez le dossier <code>App Data</code>. Pour la durée du sommeil, cherchez <code>sleepmodel.csv</code>. Pour le score de sommeil, prenez <code>dailysleep.csv</code>.",
  )}</p>
  <a id="convert" href="${viewer}#check-export">${t("Check my ZIP or CSVs", "Vérifier mon ZIP ou mes CSV")} ${arrow}</a>
  <p class="note">${t("Check dates for sleep, scores and steps. If you already have a folder, choose up to four CSVs from one export.", "Vérifiez les dates des nuits, des scores et des pas. Vous avez déjà un dossier ? Sélectionnez jusqu’à quatre CSV d’un seul export.")}</p>
 </div>
 <div class="calculator">
  <h2>${t("Find a column", "Trouver une colonne")}</h2>
  <div id="field-search" hidden>
   <label for="field-name">${t("Measure, filename or column", "Mesure, fichier ou colonne")}</label>
   <div class="field">
    <input type="search" id="field-name" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="90" placeholder="${t("HRV, steps, score…", "VFC, pas, score…")}">
    <button type="button" id="field-clear">${t("Clear", "Effacer")}</button>
   </div>
   <div class="field-examples">${[t("HRV", "VFC"), t("Steps", "Pas"), "Score", "Tags"].map(word =>
     `<button type="button">${word}</button>`).join("")}</div>
   <p id="field-count" role="status"></p>
   <ul id="field-matches"></ul>
  </div>
  <nav id="file-index" aria-label="${t("Files by topic", "Fichiers par sujet")}">${files.map(({ name, label }) =>
    `<a href="#${name}">${label}</a>`).join("")}</nav>
  <p class="note">${t("This list covers the columns used by the offline viewer. Your export may contain other files or omit some columns.",
    "Cette liste décrit les colonnes utilisées par le lecteur hors ligne. Votre export peut contenir d’autres fichiers ou omettre certaines colonnes.")}</p>
 </div>
</section>
${sharing}
${directory}
<section class="file-help">
 <h2>${t("Reading the original files", "Lire les fichiers d’origine")}</h2>
 <div>
  <h3>${t("How do I get the ZIP?", "Comment obtenir le ZIP ?")}</h3>
  <p>${t(
    `<a href="${viewer}#oura-export">Request your export</a> in Membership Hub. Keep the original ZIP. If you extract it, choose the original filenames from a single export. Some sleep and daily filenames end with two dates.`,
    `<a href="${viewer}#oura-export">Demandez votre export</a> dans l’espace membres. Gardez le ZIP d’origine. Après extraction, choisissez les fichiers d’un seul export sans les renommer. Certains noms de fichiers de sommeil et de données quotidiennes se terminent par deux dates.`,
  )}</p>
  <h3>${t("Can I join several CSVs by date?", "Puis-je réunir plusieurs CSV par date ?")}</h3>
  <p>${t(
    'Open the <a href="' + viewer + '#daily-csv">daily table</a>, check <b>Add nights</b> and select your ZIP. For repeat exports, use the',
    'Ouvrez le <a href="' + viewer + '#daily-csv">tableau quotidien</a>, cochez <b>Ajouter les nuits</b> et choisissez votre ZIP. Pour répéter l’export, utilisez la',
  )} <a href="${github}/blob/main/docs/cli.md#read-an-oura-zip-offline" target="_blank" rel="noreferrer">${t("offline ZIP command", "commande hors ligne (en anglais)")}</a>.</p>
  <h3>${t("Why do the dates differ?", "Pourquoi les dates diffèrent-elles ?")}</h3>
  <p>${t(
    `<a href="${days}">Oura groups sleep from 6 pm to 6 pm and activity from 4 am to 4 am</a>. Keep <code>day</code> as written. For example, the night labelled January 1 is paired with December 31 steps in a sleep report. The daily spreadsheet keeps those steps on December 31.`,
    `<a href="${days}">Oura regroupe le sommeil de 18 h à 18 h et l’activité de 4 h à 4 h</a>. Gardez la date <code>day</code>. Dans le bilan, la nuit du 1er janvier est associée aux pas du 31 décembre. Le tableur quotidien laisse ces pas au 31 décembre.`,
  )}</p>
  <h3>${t("Why is everything in one column?", "Pourquoi tout est-il dans une seule colonne ?")}</h3>
  <p>${t(
    "Open a copy as UTF-8. Choose semicolon, comma or tab to match the header. Keep dates and timestamps as text. A JSON cell can contain commas, so use a CSV reader.",
    "Ouvrez une copie en UTF-8. Selon l’en-tête, choisissez le point-virgule, la virgule ou la tabulation. Gardez les dates et heures en texte. Utilisez un lecteur CSV, car une cellule JSON peut contenir des virgules.",
  )}</p>
  <h3>${t("How do I convert a duration?", "Comment convertir une durée ?")}</h3>
  <p>${t(
    `<a href="${support}">Oura exports durations in seconds</a>. To get hours, divide by 3,600. The viewer’s own <code>sleep_minutes</code> is already in minutes. For definitions of Oura measurements, see <a href="https://cloud.ouraring.com/v2/docs">Oura’s API models</a>. The CSV layouts here describe what this viewer reads.`,
    `<a href="${support}">Oura exporte les durées en secondes</a>. Pour les heures, divisez par 3 600. La colonne <code>sleep_minutes</code> du lecteur est déjà en minutes. Pour les définitions des mesures, consultez les <a href="https://cloud.ouraring.com/v2/docs">modèles de l’API Oura</a>. Les formats CSV ci-dessus décrivent ce que lit cet outil.`,
  )}</p>
 </div>
</section>
`;
  return { title, description, main, imageAlt };
}
