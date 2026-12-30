export const watchPaths = { en: "oura-vs-apple-watch/", fr: "fr/oura-et-apple-watch/" };

export function watchGuide({ t, viewer, arrow, sharing }) {
  const title = t("Oura Ring vs Apple Watch sleep comparison", "Comparer le sommeil sur Oura Ring et Apple Watch");
  const description = t(
    "Compare time asleep, deep sleep and REM on your own Oura Ring and Apple Watch. Enter one night or open an Apple Health export to compare many nights offline.",
    "Comparez vos durées de sommeil total, profond et paradoxal sur Oura Ring et Apple Watch. Saisissez une nuit ou ouvrez un export Apple Santé hors ligne.",
  );
  const health = "https://support.apple.com/" + t("guide/iphone/share-your-health-data-iph5ede58c3d/ios", "fr-ca/guide/iphone/iph5ede58c3d/ios");
  const watch = "https://support.apple.com/" + t("", "fr-ca/") + "guide/watch/crpxel1lvun9/watchos";
  const connection = "https://support.ouraring.com/hc/" + t("en-us", "fr") + "/articles/360025438734";
  const fields = [
    ["sleep", t("Time asleep", "Temps de sommeil")],
    ["deep", t("Deep sleep", "Sommeil profond")],
    ["rem", t("REM sleep", "Sommeil paradoxal")],
  ].map(([key, name]) => `
   <fieldset id="${key}">
    <legend>${name}</legend>
    <div class="devices">
     <label>Oura Ring<input id="${key}-ring" type="text" placeholder="h:mm" autocomplete="off" spellcheck="false" aria-describedby="format ${key}-error"></label>
     <label>Apple Watch<input id="${key}-watch" type="text" placeholder="h:mm" autocomplete="off" spellcheck="false" aria-describedby="format ${key}-error"></label>
    </div>
    <p id="${key}-error" class="issue" hidden></p>
    <output for="${key}-ring ${key}-watch" id="${key}-gap"></output>
   </fieldset>`).join("");
  const main = ` <section class="hero">
  <div>
   <p class="eyebrow">${t("Oura Ring vs Apple Watch", "Oura Ring et Apple Watch")}</p>
   <h1>${t("Two devices,", "Deux appareils,")} <em>${t("same numbers?", "mêmes chiffres ?")}</em></h1>
   <p class="lead">${t(
     'Compare one night here or <a href="' + viewer + '#compare-devices">enter a week by hand</a> to compare time asleep. For deep and REM sleep across nights, open your Health export.',
     'Comparez une nuit ici ou <a href="' + viewer + '#compare-devices">saisissez une semaine</a> pour comparer le temps de sommeil. Pour suivre aussi le sommeil profond et paradoxal, ouvrez votre export Santé.',
   )}</p>
   <a id="convert" href="${viewer}#apple-health">${t("Open Apple Health export", "Ouvrir un export Santé")} ${arrow}</a>
   <p class="note">${t("Your file stays on this device. No installation or API key.", "Le fichier reste sur cet appareil. Aucune installation ni clé API.")}</p>
  </div>
  <section class="calculator watch" aria-labelledby="try">
   <h2 id="try">${t("Check one night", "Comparer une nuit")}</h2>
   <p class="note" id="format">${t(
     "Choose the same wake date in both apps. Enter 7:05, 7 hr 5 min or 425 min. For seconds, use 7:05:30. Leave unknowns blank.",
     "Choisissez la même date de réveil dans les deux applis. Saisissez 7 h 05 ou 425 min. Pour inclure les secondes, écrivez 7:05:30. Laissez les cases vides si vous n’avez pas la mesure.",
   )}</p>
   <div id="inputs" hidden>${fields}
    <p class="issue" id="problem" role="alert" hidden></p>
    <button type="button" id="reset">${t("Clear durations", "Effacer les durées")}</button>
   </div>
   <noscript>${t("Enable JavaScript to calculate the difference here.", "Activez JavaScript pour calculer les écarts ici.")}</noscript>
  </section>
 </section>
 ${sharing}
 <section class="steps">
  <h2>${t("Use your Apple Health history", "Utiliser votre historique Santé")}</h2>
  <ol>
   <li><h3>${t("Save the Health ZIP", "Enregistrer le ZIP Santé")}</h3>
    <p>${t(
      'If both devices already save sleep to Health, you need one file. On iPhone, open Health, tap your picture or initials and choose <a href="' + health + '">Export All Health Data</a>. Save the ZIP in Files.',
      'Si vos deux appareils enregistrent déjà le sommeil dans Santé, un fichier suffit. Sur l’iPhone, ouvrez Santé, touchez votre photo ou vos initiales puis <a href="' + health + '">Exporter toutes les données Santé</a>. Enregistrez le ZIP dans Fichiers.',
    )}</p>
    <p>${t(
      'This file contains your whole Health history. Keep it private. For offline use, choose <b>Save offline HTML</b> in the <a href="' + viewer + '">viewer</a> and disconnect before opening the ZIP.',
      'Ce fichier contient tout votre historique Santé. Gardez-le privé. Pour travailler hors ligne, choisissez <b>Enregistrer l’outil HTML</b> dans le <a href="' + viewer + '">lecteur</a> et déconnectez-vous avant d’ouvrir le ZIP.',
    )}</p></li>
   <li><h3>${t("Choose your ring and watch", "Choisir la bague et la montre")}</h3>
    <p>${t(
      'Open the <a href="' + viewer + '#apple-health">Health ZIP or XML</a>. Pick Oura first (A), then your Apple Watch (B). Choose <b>See my nights</b>. Only A goes into your saved HTML report.',
      'Ouvrez le <a href="' + viewer + '#apple-health">ZIP ou le XML Santé</a>. Choisissez d’abord Oura (A), puis votre Apple Watch (B). Sélectionnez <b>Voir mes nuits</b>. Seule la source A figure dans le bilan HTML enregistré.',
    )}</p>
    <p>${t(
      'If Oura is missing, open your <a href="' + viewer + '#oura-export">Oura ZIP</a> first. Expand <b>Compare with another device</b> and pick your watch from the Health export.',
      'Si Oura manque, ouvrez d’abord votre <a href="' + viewer + '#oura-export">ZIP Oura</a>. Dépliez <b>Comparer avec un autre appareil</b> et choisissez votre montre dans l’export Santé.',
    )}</p></li>
   <li><h3>${t("Read the differences", "Lire les écarts")}</h3>
    <p>${t(
      'Choose the measure and period. A positive <b>B − A</b> means your watch recorded more. Select any point to see the two readings. Save the differences as a private CSV in seconds.',
      'Choisissez la mesure et la période. Un écart <b>B − A</b> positif indique une durée plus longue sur la montre. Sélectionnez un point pour voir les deux durées. Enregistrez les écarts en secondes dans un CSV privé.',
    )}</p>
    <p>${t(
      "Five comparable dates give you a median. Use <b>All years</b> to include December and January together. Each stage uses its own set of dates.",
      "Cinq dates comparables donnent une médiane. Choisissez <b>Toutes les années</b> pour réunir décembre et janvier. Chaque phase a ses propres dates.",
    )}</p>
    <p>${t(
      "A nap can share a date with a night. Check the UTC times on rows marked <b>No overlap</b>. Both durations stay in your CSV, but the difference is blank and the card skips that date. Reopen the original files to check times if you see <b>Date only</b>.",
      "Une sieste et une nuit peuvent porter la même date. Vérifiez les heures UTC des lignes <b>Sans chevauchement</b>. Le CSV garde les deux durées, l’écart reste vide et la carte exclut cette date. Si vous voyez <b>Date seule</b>, rouvrez les fichiers d’origine pour vérifier les horaires.",
    )}</p></li>
  </ol>
 </section>
 <section class="questions">
  <h2>${t("When the numbers differ", "Quand les chiffres diffèrent")}</h2>
  <div>
   <details open><summary>${t("Why do my sleep totals differ?", "Pourquoi les durées diffèrent-elles ?")}</summary>
    <p>${t(
      "Compare time asleep on the same night. Check whether one device included a nap, counted more time awake or used another wake date after travel. For Health, the viewer joins sleep intervals up to 90 minutes apart and keeps the longest sleep per wake date. An Oura ZIP uses the longest main sleep. A difference alone cannot tell you which device is more accurate.",
      "Comparez le temps de sommeil pour la même nuit. Vérifiez si un appareil a inclus une sieste, compté plus de temps éveillé ou changé la date de réveil après un voyage. Pour Santé, le lecteur regroupe les périodes séparées de 90 minutes au plus et retient le sommeil le plus long par date de réveil. Pour un ZIP Oura, il retient le sommeil principal le plus long. Un écart seul ne dit pas quel appareil est le plus précis.",
    )}</p></details>
   <details><summary>${t("What if I see only one device?", "Où est l’autre appareil ?")}</summary>
    <p>${t(
      'Check <a href="' + connection + '">Oura’s Health integration</a> and <a href="' + watch + '">sleep tracking on Apple Watch</a>. Oura lists Gen2 and, with an active membership, Gen3 and later rings. You can open a separate Oura export without an active membership.',
      'Vérifiez <a href="' + connection + '">l’intégration Santé d’Oura</a> et <a href="' + watch + '">le suivi du sommeil sur Apple Watch</a>. Oura indique la Gen2 et, avec un abonnement actif, la Gen3 et les suivantes. Vous pouvez ouvrir un export Oura séparé sans abonnement actif.',
    )}</p></details>
   <details><summary>${t("Why are some stages blank?", "Pourquoi certaines phases restent-elles vides ?")}</summary>
    <p>${t(
      "A Health record can say you slept without identifying the stage. If any time asleep has unknown or conflicting stages, that night still counts for total sleep but its stages stay blank. When every second has one stage and none is deep, deep sleep is zero. The viewer keeps Oura light sleep and Apple Core separate.",
      "Santé peut indiquer du sommeil sans en préciser la phase. Si des phases manquent ou se contredisent, le sommeil total reste disponible et les phases restent vides. Si chaque seconde a une phase et qu’aucune n’est profonde, le sommeil profond est nul. Le lecteur distingue le sommeil léger d’Oura du sommeil lent ou fondamental d’Apple.",
    )}</p></details>
   <details><summary>${t("How often do my Apple Watch and Oura agree within 15 minutes?", "Combien de nuits à 15 minutes près entre ma montre et ma bague ?")}</summary>
    <p>${t(
      'In the <a href="' + viewer + '#compare-devices">device comparison</a>, choose time asleep or a sleep stage. From five comparable dates, <b>Preview my sleep gap card</b> shows the counts within 5, 15 and 30 minutes. Review the numbers before sharing. The PNG omits dates, device names and individual nights.',
      'Dans le <a href="' + viewer + '#compare-devices">comparateur</a>, choisissez le temps de sommeil ou une phase. Dès cinq dates comparables, <b>Voir ma carte des écarts</b> indique combien de nuits concordent à 5, 15 et 30 minutes près. Vérifiez les chiffres avant de partager. Le PNG omet les dates, les noms des appareils et les nuits individuelles.',
    )}</p></details>
   <details><summary>${t("Can the median hide a big difference?", "La médiane peut-elle cacher un grand écart ?")}</summary>
    <p>${t(
      "Yes. If the watch records more on some dates and the ring on others, the median difference can be near zero. The median absolute difference compares the size of the gaps regardless of direction.",
      "Oui. Si la durée est plus longue tantôt sur la montre, tantôt sur la bague, l’écart médian peut être proche de zéro. L’écart absolu médian mesure l’ampleur des écarts quel que soit leur sens.",
    )}</p></details>
  </div>
 </section>
`;
  const imageAlt = t(
    "An Oura ring and a watch beside the title Oura Ring vs Apple Watch. Compare sleep.",
    "Une bague et une montre près du titre Oura Ring et Apple Watch. Comparer le sommeil.",
  );
  return { title, description, main, imageAlt };
}
