export const guidePaths = { en: "oura-export/", fr: "fr/export-oura/" };

export function exportGuide({ t, viewer, arrow, sharing, github }) {
  const support = "https://support.ouraring.com/hc/" + t("en-us", "fr") + "/articles/360025441594";
  const excel = "https://support.microsoft.com/" + t("en-gb", "fr-fr") + "/excel/review-guidelines-for-customizing-a-number-format";
  const title = t("Convert your Oura Ring export to Excel or CSV", "Convertir un export Oura Ring en Excel ou CSV");
  const description = t(
    "Turn an Oura ZIP into one row per night. Choose dates and measurements, convert seconds to hours and keep the file on your device.",
    "Obtenez une ligne par nuit à partir de votre ZIP Oura. Choisissez vos dates et mesures, convertissez les secondes et gardez le fichier sur votre appareil.",
  );
  const main = ` <section class="hero">
  <div>
   <p class="eyebrow">${t("Oura Ring data export", "Export des données Oura Ring")}</p>
   <h1>${t("Your Oura nights", "Vos nuits Oura")} <em>${t("in Excel or CSV.", "dans Excel ou en CSV.")}</em></h1>
   <p class="lead">${t(
      "Open your Oura ZIP and choose dates and columns. Get one row per night, with the option to add steps from the day before.",
      "Ouvrez votre ZIP Oura et choisissez vos dates et vos colonnes. Vous obtenez une ligne par nuit, avec les pas de la veille en option.",
    )}</p>
   <a id="convert" href="${viewer}#spreadsheet">${t("One row per night", "Une ligne par nuit")} ${arrow}</a>
   <p class="note">${t("To keep steps on the day you walked, choose", "Pour garder les pas à la date de la marche, choisissez")} <a id="convert-daily" href="${viewer}#daily-csv">${t("one row per day", "une ligne par jour")}</a>. ${t("Select <b>Add nights</b> to include sleep.", "Cochez <b>Ajouter les nuits</b> pour inclure le sommeil.")}</p>
   <p class="note">${t("Your file stays on this device. No installation or API key.", "Le fichier reste sur cet appareil. Aucune installation ni clé API.")}</p>
  </div>
  <section class="calculator" aria-labelledby="try">
   <h2 id="try">${t("Try one sleep duration", "Convertir une durée de sommeil")}</h2>
   <label for="seconds" id="seconds-label">${t("Seconds in", "Secondes dans")} <code>total_sleep_duration</code></label>
   <div class="field">
    <input id="seconds" inputmode="numeric" type="text" value="25230" autocomplete="off" spellcheck="false" aria-describedby="problem">
    <button id="example" type="button">${t("Reset example", "Revoir l’exemple")}</button>
   </div>
   <p id="problem" role="alert" hidden>${t("Enter 1 to 86,400 whole seconds. Use digits only.", "Indiquez une durée de 1 à 86 400 secondes en chiffres entiers, sans espaces.")}</p>
   <div class="readings" aria-live="polite" aria-atomic="true">
    <div><span>Excel · h:mm:ss</span><strong id="duration">7:00:30</strong></div>
    <div><span>CSV · minutes</span><strong id="minutes">${t("420.5", "420,5")}</strong></div>
   </div>
   <noscript>${t("Enable JavaScript to change the example.", "Activez JavaScript pour modifier l’exemple.")}</noscript>
  </section>
 </section>
 ${sharing}
 <section class="steps">
  <h2>${t("From Oura ZIP to spreadsheet", "Du ZIP Oura au tableur")}</h2>
  <ol>
   <li><h3>${t("Get your export", "Obtenir votre export")}</h3>
    <p>${t(
      'Sign in to the <a href="https://membership.ouraring.com/">Oura Membership Hub</a>. Choose <b>Export data</b>, then <b>Request your data</b>.',
      'Connectez-vous à <a href="https://membership.ouraring.com/">l’espace abonnement Oura</a>. Choisissez <b>Exporter des données</b>, puis <b>Demander vos données</b>.',
    )}</p>
    <p>${t(
      'Oura can take <a href="' + support + '">up to 10 days</a> to prepare your export. If your membership has ended, <a href="' + viewer + '#check-export">check which dates your ZIP covers</a>.',
      'Oura peut prendre <a href="' + support + '">jusqu’à dix jours</a> pour préparer votre export. Si votre abonnement a pris fin, <a href="' + viewer + '#check-export">vérifiez les dates de votre ZIP</a>.',
    )}</p></li>
   <li><h3>${t("Choose your nights", "Choisir vos nuits")}</h3>
    <p>${t(
      'In the <a href="' + viewer + '#spreadsheet">converter</a>, check <b>Add scores and previous-day steps</b> if you want them. Open the ZIP as it is.',
      'Dans le <a href="' + viewer + '#spreadsheet">convertisseur</a>, cochez <b>Ajouter les scores et les pas de la veille</b> si vous les voulez. Ouvrez le ZIP tel quel.',
    )}</p>
    <p>${t(
      "Pick a <b>Month</b>, keep the selected year, choose <b>All years</b> or set two dates. Check the night count next to each measurement.",
      "Choisissez un mois dans <b>Mois</b>, gardez l’année du bilan, sélectionnez <b>Toutes les années</b> ou saisissez deux dates. Vérifiez le nombre de nuits pour chaque mesure.",
    )}</p></li>
   <li><h3>${t("Download your file", "Télécharger votre fichier")}</h3>
    <p>${t(
      "Pick <b>XLSX</b> for Excel or LibreOffice Calc. Dates and durations are numeric, so you can sort the nights and average time asleep.",
      "Choisissez <b>XLSX</b> pour Excel ou LibreOffice Calc. Les dates et les durées sont numériques. Vous pouvez trier les nuits et calculer la durée moyenne de sommeil.",
    )}</p>
    <p>${t(
      "Choose <b>CSV</b> for minutes. A decimal point goes with commas between columns. A decimal comma goes with semicolons.",
      "Pour les durées en minutes, choisissez <b>CSV</b>. La virgule décimale va avec le point-virgule entre les colonnes, le point décimal avec la virgule.",
    )}</p></li>
  </ol>
 </section>
 <section class="questions">
  <h2>${t("Reading your export", "Comprendre votre export")}</h2>
  <div>
   <details open id="month"><summary>${t("Can I export one calendar month?", "Puis-je exporter un seul mois civil ?")}</summary>
    <p>${t(
      'Yes. To export March alone, open the <a href="' + viewer + '#spreadsheet">nightly spreadsheet</a> and choose March with the year under <b>Month</b>. Check the dates and keep the columns you want. A month with 28 recorded nights gives you 28 rows.',
      'Oui. Pour obtenir uniquement le mois de mars, ouvrez le <a href="' + viewer + '#spreadsheet">tableur des nuits</a> et choisissez mars avec l’année dans <b>Mois</b>. Vérifiez les dates et cochez les colonnes voulues. Si vous avez 28 nuits enregistrées, vous obtenez 28 lignes.',
    )}</p>
    <p>${t(
      'Need all dates, even without sleep? Use the <a href="' + viewer + '#daily-csv">daily table</a> and check <b>Add nights</b> before opening the ZIP. The first and last month stop at the file boundaries. For a PDF, <a href="' + viewer + '#sleep-log">print a monthly sleep log</a>.',
      'Pour garder toutes les dates, même sans nuit, ouvrez le <a href="' + viewer + '#daily-csv">tableau quotidien</a> et cochez <b>Ajouter les nuits</b> avant de choisir le ZIP. Le premier et le dernier mois restent limités aux dates des fichiers. Pour un PDF, <a href="' + viewer + '#sleep-log">imprimez le journal mensuel</a>.',
    )}</p>
   </details>
   <details open><summary>${t("Why does Excel show a number like 25230?", "Pourquoi Excel affiche-t-il un nombre comme 25230 ?")}</summary>
    <p>${t(
      'The original <code>sleepmodel.csv</code> gives sleep duration in seconds. If cell A2 holds a numeric duration, divide it by the 86,400 seconds in a day. This formula leaves blank or zero totals empty.',
      'Dans le fichier <code>sleepmodel.csv</code> d’origine, la durée de sommeil est en secondes. Si A2 contient une durée numérique, divisez-la par les 86 400 secondes d’une journée. Cette formule laisse la cellule vide si le total est absent ou nul.',
    )}</p>
    <code class="formula">${t('=IF(A2&gt;0,A2/86400,"")', '=SI(A2&gt;0;A2/86400;"")')}</code>
    <p>${t(
      'Use the <a href="' + excel + '">custom format</a> <code>[h]:mm:ss</code> in desktop Excel. The converter’s XLSX file already uses durations. Its CSV file uses minutes.',
      'Dans Excel pour ordinateur, utilisez le <a href="' + excel + '">format personnalisé</a> <code>[h]:mm:ss</code>. Le classeur XLSX du convertisseur contient déjà des durées et son CSV, des minutes.',
    )}</p>
   </details>
   <details><summary>${t("Why is everything in one column?", "Pourquoi tout se retrouve-t-il dans une seule colonne ?")}</summary>
    <p>${t(
      "Open the XLSX or import the CSV as UTF-8 text. For <b>420,5 min</b>, separate columns with a semicolon and choose a language that uses a decimal comma, such as French. For <b>420.5 min</b>, choose a comma and English (US). Check that durations are numbers before averaging them.",
      "Ouvrez le fichier XLSX ou importez le CSV en texte UTF-8. Pour <b>420,5 min</b>, choisissez le point-virgule entre les colonnes et le français comme langue d’import. Pour <b>420.5 min</b>, choisissez la virgule et Anglais (États-Unis). Vérifiez que les durées sont des nombres avant de calculer une moyenne.",
    )}</p></details>
   <details open><summary>${t("How do I keep steps on the day I walked?", "Comment garder les pas au jour de la marche ?")}</summary>
    <p>${t(
      'Open <a id="daily-export" href="' + viewer + '#daily-csv">daily scores and steps (beta)</a> with your Oura ZIP. December 31 steps stay on December 31. You get one row per date, even without a recorded night. For HRV and sleep duration in the same table, check <b>Add nights</b> before opening the file. Choose dates and columns, then Excel or CSV.',
      'Ouvrez <a id="daily-export" href="' + viewer + '#daily-csv">les scores et les pas par jour (bêta)</a> avec votre ZIP Oura. Les pas du 31 décembre restent au 31 décembre. Chaque date a sa ligne, même sans nuit enregistrée. Pour inclure la VFC et la durée du sommeil, cochez <b>Ajouter les nuits</b> avant d’ouvrir le ZIP. Choisissez les dates et les colonnes, puis Excel ou CSV.',
    )}</p></details>
   <details><summary>${t("Which night gets which measurements?", "Quelles mesures vont avec quelle nuit ?")}</summary>
    <p>${t(
      "Each Oura date uses the longest main sleep with a valid duration. A nap alone adds no row. Sleep and readiness scores use that date. Steps come from the previous day, so a January 1 row can include December 31 steps. Missing readings stay blank.",
      "Pour chaque date Oura, le lecteur garde le sommeil principal le plus long avec une durée valide. Une sieste seule ne crée aucune ligne. Les scores de sommeil et de préparation portent la date de la nuit. Les pas viennent de la veille, donc du 31 décembre pour la nuit du 1er janvier. Une mesure absente reste vide.",
    )}</p></details>
   <details><summary>${t("Missing Oura HRV in Intervals.icu?", "Il manque des jours de VFC Oura dans Intervals.icu ?")}</summary>
    <p>${t(
      'Open the <a href="' + viewer + '#daily-csv">daily table</a>. Check <b>Add nights</b> before opening your ZIP. Pick one missing date, expand <b>Fill a gap in Intervals.icu</b> and select HRV. The local Wellness CSV contains just the Oura date and your average HRV in ms.',
      'Ouvrez le <a href="' + viewer + '#daily-csv">tableau quotidien</a>. Cochez <b>Ajouter les nuits</b> avant d’ouvrir le ZIP. Choisissez une date manquante, ouvrez <b>Compléter mon historique Intervals.icu</b> et choisissez la VFC. Le CSV Wellness local contient seulement la date Oura et votre VFC moyenne en ms.',
    )}</p>
    <p>${t(
      "This experimental download uses the main sleep only. It does not sync. Back up your existing readings before any manual import, which can replace values.",
      "Ce téléchargement expérimental porte sur le sommeil principal. Aucun envoi automatique. Sauvegardez vos relevés avant tout import manuel, qui peut remplacer des valeurs.",
    )}</p></details>
   <details id="zip-cli"><summary>${t("How do I convert an Oura ZIP to CSV in the terminal?", "Comment convertir mon ZIP Oura en CSV dans le terminal ?")}</summary>
    <p>${t(
      'From the current <code>main</code> branch of Oura Dashboard, use Node.js 22.17 or later. Replace <code>export.zip</code> with the path to your ZIP.',
      'Dans le dossier d’Oura Dashboard, sur la branche <code>main</code> à jour, utilisez Node.js 22.17 ou une version ultérieure. Remplacez <code>export.zip</code> par le chemin du ZIP.',
    )}</p>
    <p><code>./oura zip export.zip --columns sleep_seconds,hrv_ms,steps</code></p>
    <p>${t(
      "Each date gets one row with sleep in seconds, average nightly HRV in ms and steps. Missing readings stay blank.",
      "Chaque ligne donne le sommeil en secondes, la VFC moyenne de la nuit en ms et les pas de la journée. Les mesures absentes restent vides.",
    )} <a href="${github}/blob/main/docs/cli.md#read-an-oura-zip-offline" target="_blank" rel="noreferrer">${t("Choose dates and columns or get JSON", "Choisir les dates, les colonnes ou le format JSON (en anglais)")}</a>.</p>
   </details>
   <details><summary>${t("Can I open an extracted file offline?", "Puis-je ouvrir un fichier décompressé hors ligne ?")}</summary>
    <p>${t(
      'In the viewer choose <b>Save offline HTML</b>. Disconnect, open that copy and pick <b>Convert my export to Excel or CSV</b>. Choose <code>App Data/sleepmodel.csv</code> for sleep alone. Keep the original ZIP for scores and steps.',
      'Dans le lecteur, choisissez <b>Enregistrer l’outil HTML</b>. Déconnectez-vous, ouvrez cette copie et choisissez <b>Convertir mon export en Excel ou CSV</b>. Ouvrez <code>App Data/sleepmodel.csv</code> pour le sommeil seul. Gardez le ZIP pour les scores et les pas.',
    )}</p></details>
  </div>
 </section>
`;
  const imageAlt = t(
    "A spreadsheet beside the words Your Oura nights in Excel or CSV.",
    "Un tableur et le titre Vos nuits Oura dans Excel ou en CSV.",
  );
  return { title, description, main, imageAlt };
}
