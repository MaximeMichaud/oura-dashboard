// The guides explain the export and one duration. Only the shared viewer opens files.
export const guidePaths = { en: "oura-export/", fr: "fr/export-oura/" };

export function exportGuide(lang, css, js, digest) {
  const fr = lang === "fr";
  const t = (en, french) => fr ? french : en;
  const other = t("fr", "en");
  const base = "https://maximemichaud.github.io/oura-dashboard/";
  const root = t("../", "../../");
  const viewer = root + "index.html?lang=" + lang;
  const github = "https://github.com/MaximeMichaud/oura-dashboard";
  const support = "https://support.ouraring.com/hc/" + t("en-us", "fr") + "/articles/360025441594";
  const excel = "https://support.microsoft.com/" + t("en-gb", "fr-fr") + "/excel/review-guidelines-for-customizing-a-number-format";
  const title = t("Convert your Oura Ring export to Excel or CSV", "Convertir un export Oura Ring en Excel ou CSV");
  const description = t(
    "Turn an Oura ZIP into one row per night. Choose dates and measurements, convert seconds to hours and keep the file on your device.",
    "Obtenez une ligne par nuit à partir de votre ZIP Oura. Choisissez vos dates et mesures, convertissez les secondes et gardez le fichier sur votre appareil.",
  );
  const arrow = '<span aria-hidden="true">→</span>';
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0a141d">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'"> <!-- pragma: allowlist secret (public script digest) -->
<title>${title} | Oura Dashboard</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${base + guidePaths[lang]}">
<link rel="alternate" hreflang="en" href="${base + guidePaths.en}">
<link rel="alternate" hreflang="fr" href="${base + guidePaths.fr}">
<meta property="og:type" content="website">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${base + guidePaths[lang]}">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'%3E%3Crect width='48' height='48' rx='14' fill='%230a141d'/%3E%3Ccircle cx='24' cy='24' r='15' fill='none' stroke='%238debd5' stroke-width='4' stroke-dasharray='2 2'/%3E%3C/svg%3E">
<style>
${css}</style>
</head>
<body>
<header>
 <a class="brand" href="${viewer}">Oura Dashboard</a>
 <a id="alternate" lang="${other}" hreflang="${other}" href="${root + guidePaths[other]}index.html">${t("Français", "English")}</a>
 <a href="${github}">GitHub</a>
</header>
<main>
 <section class="hero">
  <div>
   <p class="eyebrow">${t("Oura Ring data export", "Export des données Oura Ring")}</p>
   <h1>${t("Your Oura nights", "Vos nuits Oura")} <em>${t("in Excel or CSV.", "dans Excel ou en CSV.")}</em></h1>
   <p class="lead">${t(
      "Open your Oura ZIP, pick the dates and measurements you need and get one row per night. Combine several years in one file.",
      "Ouvrez votre ZIP Oura et choisissez vos dates et vos mesures. Vous obtenez une ligne par nuit, même sur plusieurs années.",
    )}</p>
   <a id="convert" href="${viewer}#spreadsheet">${t("Open the converter", "Ouvrir le convertisseur")} ${arrow}</a>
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
 <section class="steps">
  <h2>${t("From Oura ZIP to spreadsheet", "Du ZIP Oura au tableur")}</h2>
  <ol>
   <li><h3>${t("Get your export", "Obtenir votre export")}</h3>
    <p>${t(
      'Sign in to the <a href="https://membership.ouraring.com/">Oura Membership Hub</a>. Choose <b>Export data</b>, then <b>Request your data</b>.',
      'Connectez-vous à <a href="https://membership.ouraring.com/">l’espace abonnement Oura</a>. Choisissez <b>Exporter des données</b>, puis <b>Demander vos données</b>.',
    )}</p>
    <p>${t(
      'An Oura account is enough, even without an active membership. The ZIP can take up to <a href="' + support + '">10 days</a> to arrive.',
      'Un compte Oura suffit, même sans abonnement actif. Le ZIP peut prendre jusqu’à <a href="' + support + '">dix jours</a> à arriver.',
    )}</p></li>
   <li><h3>${t("Choose your nights", "Choisir vos nuits")}</h3>
    <p>${t(
      'In the <a href="' + viewer + '#spreadsheet">converter</a>, check <b>Include scores and steps</b> if you want them. Open the ZIP as it is.',
      'Dans le <a href="' + viewer + '#spreadsheet">convertisseur</a>, cochez <b>Lire aussi les scores et les pas</b> si vous les voulez. Ouvrez le ZIP tel quel.',
    )}</p>
    <p>${t(
      "Keep the latest year, select <b>All years</b> or set two dates. Check the night count next to each measurement.",
      "Gardez l’année la plus récente, sélectionnez <b>Toutes les années</b> ou saisissez deux dates. Vérifiez le nombre de nuits pour chaque mesure.",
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
   <details><summary>${t("Which night gets which measurements?", "Quelles mesures vont avec quelle nuit ?")}</summary>
    <p>${t(
      "Each Oura date uses the longest main sleep with a valid duration. A nap alone adds no row. Sleep and readiness scores use that date. Steps come from the previous day, so a January 1 row can include December 31 steps. Missing readings stay blank.",
      "Pour chaque date Oura, le lecteur garde le sommeil principal le plus long avec une durée valide. Une sieste seule ne crée aucune ligne. Les scores de sommeil et de préparation portent la date de la nuit. Les pas viennent de la veille, donc du 31 décembre pour la nuit du 1er janvier. Une mesure absente reste vide.",
    )}</p></details>
   <details><summary>${t("Can I open an extracted file offline?", "Puis-je ouvrir un fichier décompressé hors ligne ?")}</summary>
    <p>${t(
      'In the viewer choose <b>Save offline HTML</b>. Disconnect, open that copy and pick <b>Convert my export to Excel or CSV</b>. Choose <code>App Data/sleepmodel.csv</code> for sleep alone. Keep the original ZIP for scores and steps.',
      'Dans le lecteur, choisissez <b>Enregistrer l’outil HTML</b>. Déconnectez-vous, ouvrez cette copie et choisissez <b>Convertir mon export en Excel ou CSV</b>. Ouvrez <code>App Data/sleepmodel.csv</code> pour le sommeil seul. Gardez le ZIP pour les scores et les pas.',
    )}</p></details>
  </div>
 </section>
</main>
<footer>
 <span>${t("Independent project, unaffiliated with Oura.", "Projet indépendant sans affiliation avec Oura.")}</span>
 <a href="${github}/blob/main/docs/sleep-year${fr ? ".fr" : ""}.md">${t("Full guide", "Guide complet")}</a>
 <a href="${github}">${t("View the source on GitHub", "Code source sur GitHub")} ${arrow}</a>
</footer>
<script>${js}</script>
</body>
</html>
`;
}
