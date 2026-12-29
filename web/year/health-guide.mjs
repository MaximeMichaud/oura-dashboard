export const healthPaths = { en: "apple-health-sleep-csv/", fr: "fr/sommeil-apple-sante-csv/" };

export function healthGuide({ t, fr, viewer, arrow, sharing }) {
  const title = t("Apple Health sleep to Excel or CSV | Oura and Apple Watch",
    "Sommeil Apple Santé vers Excel ou CSV | Oura et Apple Watch");
  const description = t(
    "Get one row per night from Apple Health on iPhone. Pick Oura or Apple Watch, check the dates and export time asleep and stages to Excel or CSV on your device.",
    "Obtenez une ligne par nuit depuis Santé sur iPhone. Choisissez Oura ou l’Apple Watch, vérifiez les dates et exportez le sommeil et ses phases en Excel ou CSV.",
  );
  const imageAlt = t("A phone showing sleep stages beside a spreadsheet in Oura Dashboard.",
    "Un téléphone montre les phases de sommeil à côté d’un tableau de nuits dans Oura Dashboard.");
  const apple = "https://support.apple.com/" + (fr ? "fr-fr/" : "") + "guide/iphone/iph5ede58c3d/ios";
  const watch = "https://support.apple.com/" + t("en-us", "fr-fr") + "/108906";
  const fields = [["core", t("Core", "Lent (fondamental)")], ["deep", t("Deep", "Profond")], ["rem", t("REM", "Paradoxal")]]
    .map(([id, label]) => `
    <div><label for="${id}">${label}</label><input id="${id}" type="text" autocomplete="off" autocorrect="off" spellcheck="false" aria-describedby="format problem"></div>`).join("");

  const main = `<section class="hero">
 <div>
  <p class="eyebrow">${t("Apple Health · iPhone", "Apple Santé · iPhone")}</p>
  <h1>${t("Your sleep from Apple Health", "Vos nuits dans Santé")} <em>${t("in Excel or CSV.", "dans Excel ou en CSV.")}</em></h1>
  <p class="lead">${t(
    "Turn your Health export into one row per night. Pick Oura or Apple Watch, then choose a date range and the columns to keep.",
    "Obtenez une ligne par nuit depuis votre export Santé. Choisissez Oura ou l’Apple Watch, puis la période et les colonnes à garder.",
  )}</p>
  <a id="convert" href="${viewer}#apple-spreadsheet">${t("Open my Health export", "Ouvrir mon export Santé")} ${arrow}</a>
  <p class="note">${t("Your ZIP or XML stays on this device. No installation or API key.",
    "Le ZIP ou le XML reste sur cet appareil. Aucune installation ni clé API.")}</p>
 </div>
 <section class="calculator health" aria-labelledby="try">
  <h2 id="try">${t("Check one night by hand", "Vérifier une nuit à la main")}</h2>
  <p class="note" id="format">${t(
    "Have all three stages? Use one device and one night. Enter each duration as 1:20, 80 min or 1:20:30. Use 0:00 only for a measured zero. Leave out awake time.",
    "Vous avez les trois phases pour une même nuit sur un seul appareil ? Écrivez par exemple 1 h 20, 80 min ou 1:20:30. Réservez 0:00 aux vrais zéros. Laissez de côté l’éveil.",
  )}</p>
  <div id="check" hidden>
   <div id="stages">${fields}
   </div>
   <p id="problem" role="status"></p>
   <div class="readings" aria-live="polite" aria-atomic="true">
    <div><span>Excel · h:mm:ss</span><strong id="duration">–</strong></div>
    <div><span>CSV · minutes</span><strong id="minutes">–</strong></div>
   </div>
   <button id="reset">${t("Clear durations", "Effacer les durées")}</button>
   <p class="note">${t(
    "Rounding each stage can change the total slightly. Leaving this page clears your entries.",
    "Si l’appli arrondit chaque phase, le total peut varier légèrement. Quitter cette page efface les durées.",
   )}</p>
  </div>
  <noscript>${t("Add the three durations to check your total, or enable JavaScript to calculate it here.",
    "Additionnez les trois durées pour vérifier le total, ou activez JavaScript pour le calculer ici.")}</noscript>
 </section>
</section>
${sharing}
<section class="steps">
 <h2>${t("From iPhone to spreadsheet", "De l’iPhone au tableur")}</h2>
 <ol>
  <li><h3>${t("Save the Health ZIP", "Enregistrez le ZIP Santé")}</h3>
   <p>${t(
    'In Health, tap your picture or initials, then <a href="' + apple + '">Export All Health Data</a>. Keep the ZIP private. It contains your full Health history.',
    'Dans Santé, touchez votre photo ou vos initiales, puis <a href="' + apple + '">Exporter toutes les données Santé</a>. Gardez le ZIP en lieu sûr. Il contient tout votre historique Santé.',
   )}</p>
  </li>
  <li><h3>${t("Check the wake dates", "Vérifiez les dates de réveil")}</h3>
   <p>${t(
    'Open the ZIP or <code>export.xml</code>. Check the dates shown for each watch or ring. Only the first source (A) goes into the spreadsheet. Choose <b>See my nights</b>.',
    'Ouvrez le ZIP ou <code>export.xml</code>. Vérifiez les dates de chaque montre ou bague. Seule la première source (A) ira dans le tableau. Touchez <b>Voir mes nuits</b>.',
   )}</p>
  </li>
  <li><h3>${t("Choose your columns", "Choisissez vos colonnes")}</h3>
   <p>${t(
    'Pick the dates and readings you need. Choose <b>XLSX</b> for durations you can average in Excel. For minutes in CSV, match the decimal point or comma to your spreadsheet settings.',
    'Sélectionnez les dates et les mesures. Choisissez <b>XLSX</b> pour calculer la moyenne des durées dans Excel. En CSV, choisissez le point ou la virgule selon le séparateur décimal de votre tableur.',
   )}</p>
  </li>
 </ol>
</section>
<section class="questions">
 <h2>${t("Check your first row", "Vérifier la première ligne")}</h2>
 <div>
  <details open><summary>${t("Which night counts?", "Quelle nuit est retenue ?")}</summary>
   <p>${t(
    "Look for the wake date. The viewer estimates sleep by joining segments up to 90 minutes apart. It excludes awake time and gaps, counts overlaps once and keeps the longest sleep for each wake date. A lone nap can count. Check the time zone warning after a trip.",
    "Repérez la date de réveil. Le lecteur regroupe les phases espacées de 90 minutes au plus pour estimer le sommeil. Il exclut l’éveil et les pauses, compte chaque seconde une fois et garde le plus long sommeil par date de réveil. Une sieste isolée peut compter. Après un voyage, vérifiez l’avis sur le fuseau horaire.",
   )}</p>
  </details>
  <details><summary>${t("Why are my stages missing?", "Pourquoi manque-t-il des phases ?")}</summary>
   <p>${t(
    'Health can hold time asleep without a full set of <a href="' + watch + '">sleep stages</a>. The viewer leaves stages blank when they overlap or cover only part of the sleep. Time in bed alone cannot establish time asleep.',
    'Santé peut indiquer le sommeil total sans détailler toutes les <a href="' + watch + '">phases</a>. Le lecteur laisse les phases vides si elles se chevauchent ou ne couvrent qu’une partie du sommeil. Le temps au lit seul ne donne pas la durée du sommeil.',
   )}</p>
  </details>
  <details><summary>${t("Where are heart rate and HRV?", "Où sont le pouls et la VFC ?")}</summary>
   <p>${t(
    'This importer reads only sleep from Health. For nightly heart rate or HRV from your ring, <a href="' + viewer + '#spreadsheet">open your original Oura ZIP</a> and check the available columns.',
    'Le lecteur extrait uniquement le sommeil de Santé. Pour le pouls ou la VFC de la bague, <a href="' + viewer + '#spreadsheet">ouvrez le ZIP Oura d’origine</a> et vérifiez les colonnes disponibles.',
   )}</p>
  </details>
  <details><summary>${t("Can I skip the full export?", "Puis-je éviter l’export complet ?")}</summary>
   <p>${t(
    'For a few nights, <a href="' + viewer + '#enter-nights">enter your sleep durations by hand</a>. Open the report, then choose <b>Save</b> and pick the spreadsheet option. No need to move your Health archive.',
    'Pour quelques nuits, <a href="' + viewer + '#enter-nights">saisissez vos durées de sommeil</a>. Ouvrez le bilan, puis choisissez <b>Enregistrer</b> et l’option du tableur. Vous pouvez ainsi garder votre archive Santé sur l’iPhone.',
   )}</p>
  </details>
 </div>
</section>`;
  return { title, description, imageAlt, main };
}
