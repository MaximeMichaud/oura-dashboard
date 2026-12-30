export const garminPaths = { en: "oura-vs-garmin/", fr: "fr/oura-et-garmin/" };

export function garminGuide({ fr, t, viewer, arrow, sharing }) {
  const title = t("Oura Ring vs Garmin sleep comparison by night", "Oura Ring et Garmin, comparer le sommeil nuit par nuit");
  const description = t(
    "Does your Garmin record more sleep than your Oura Ring? Compare up to seven nights by hand or match your Oura ZIP with Garmin Connect sleep files locally.",
    "Votre montre Garmin compte-t-elle plus de sommeil que votre bague Oura ? Comparez jusqu’à sept nuits ici ou ouvrez les deux exports sur votre appareil.",
  );
  const imageAlt = t("A Garmin watch and Oura Ring with two aligned sleep timelines.", "Une montre Garmin et une bague Oura avec deux lignes de sommeil alignées.");
  const days = t(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
    ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"]);
  const rows = days.map((day) => {
    const input = device => `
      <span class="entry-day" aria-hidden="true">${day.slice(0, 3)} · ${device}</span>
      <input aria-label="${day} · ${device}" type="text" autocomplete="off" spellcheck="false" autocorrect="off" aria-describedby="units problem">
      <span class="entry-error" aria-hidden="true"></span>`;
    return `<tr>
     <th scope="row"><abbr title="${day}">${day.slice(0, 3)}</abbr></th>
     <td>${input("Oura")}</td><td>${input("Garmin")}</td><td class="gap"></td>
    </tr>`;
  }).join("\n    ");
  const main = `<section class="hero">
 <div>
  <p class="eyebrow">Oura Ring · Garmin Connect</p>
  <h1>${t("Which one records", "Qui compte")} <em>${t("more sleep?", "plus de sommeil ?")}</em></h1>
  <p class="lead">${t(
    "Start with a night you wore both devices. Compare a week to see how often the watch recorded more sleep than the ring, and by how much.",
    "Choisissez une nuit où vous portiez la montre et la bague. Ajoutez quelques nuits pour voir si l’un des deux appareils relève souvent plus de sommeil et de combien.",
  )}</p>
  <p class="manual"><a href="#week-title">${t("Enter a night without files", "Saisir une nuit sans fichier")} ${arrow}</a></p>
  <a id="convert" href="${viewer}#compare-devices">${t("Compare my exports", "Comparer mes exports")} ${arrow}</a>
  <p class="note">${t("For longer histories, open Oura first and add Garmin sleep files (beta). Your readings stay on this device.",
    "Pour tout l’historique, ouvrez d’abord Oura puis ajoutez les nuits Garmin (bêta). Vos mesures restent sur cet appareil.")}</p>
 </div>
 <section class="calculator" aria-labelledby="week-title">
  <h2 id="week-title" tabindex="-1">${t("Try one night or a week", "Comparer une nuit ou une semaine")}</h2>
  <p id="units">${t("Enter time asleep for the same wake day, like 7:05 or 425 min. Leave missing readings blank. Leaving this page, reloading or switching languages clears your entries.",
    "Entrez le sommeil du même jour de réveil, par exemple 7 h 05 ou 425 min. Laissez les cases sans mesure vides. Quitter la page, la recharger ou changer de langue efface vos saisies.")}</p>
  <noscript>${t("Enable JavaScript to compare your readings.", "Activez JavaScript pour comparer vos mesures.")}</noscript>
  <div id="week" hidden>
   <p class="key"><span>${t("+ More on Garmin", "+ Plus sur Garmin")}</span><span>${t("− More on Oura", "− Plus sur Oura")}</span></p>
   <table aria-labelledby="week-title">
    <thead><tr><th scope="col">${t("Day", "Jour")}</th><th scope="col">Oura</th><th scope="col">Garmin</th><th scope="col">${t("Gap", "Écart")}</th></tr></thead>
    <tbody>${rows}</tbody>
   </table>
   <div class="actions"><button type="button" id="erase">${t("Clear entries", "Effacer les durées")}</button></div>
   <p id="problem" role="alert"></p>
   <div role="status" aria-atomic="true">
    <p id="count"></p><p id="split"></p>
    <div id="result" hidden>
     <p>${t("Median difference", "Écart médian")}<strong id="typical"></strong></p>
     <p>${t("Median absolute difference", "Écart absolu médian")}<strong id="distance"></strong></p>
    </div>
   </div>
   <p class="note">${t("Medians need five matching nights.", "Il faut cinq nuits communes pour calculer les médianes.")}</p>
  </div>
 </section>
</section>
${sharing}
<section class="steps">
 <h2>${t("Compare your Oura and Garmin exports", "Comparer les exports Oura et Garmin")}</h2>
 <ol>
  <li><h3>${t("Start with Oura", "Commencez par Oura")}</h3>
   <p><a href="${viewer}#compare-devices">${t("Open the viewer", "Ouvrez le lecteur")}</a>${t(
    " and select your Oura ZIP, sleepmodel.csv or saved HTML report. If a warning appears, read it and choose <b>Add another device</b>.",
    " puis choisissez le ZIP Oura, sleepmodel.csv ou le bilan HTML enregistré. Si un avertissement apparaît, lisez-le puis choisissez <b>Ajouter un autre appareil</b>.",
   )}</p>
   <p><a href="${viewer}#oura-export">${t("Get your Oura ZIP", "Obtenir le ZIP Oura")} ${arrow}</a></p>
  </li>
  <li><h3>${t("Add your Garmin nights", "Ajoutez vos nuits Garmin")}</h3>
   <p>${t("Extract your", "Décompressez votre")} <a href="https://support.garmin.com/${fr ? "fr-FR" : "en-US"}/?faq=W1TvTPW8JZ6LfJSfK512Q8">${t("Garmin account export", "export de compte Garmin")}</a>.
    ${t("In <code>DI_CONNECT/DI-Connect-Wellness</code>, find the files ending in <code>_sleepData.json</code>. Choose <b>Open Garmin nights</b> and select those files from one profile.",
     "Dans <code>DI_CONNECT/DI-Connect-Wellness</code>, repérez les fichiers dont le nom finit par <code>_sleepData.json</code>. Cliquez sur <b>Ouvrir les nuits Garmin</b> et choisissez ceux d’un seul profil.")}</p>
  </li>
  <li><h3>${t("Check the dates", "Vérifiez les dates")}</h3>
   <p>${t("Check a few nights against both apps, especially after a trip or a nap. Choose <b>All years</b> to include December and January together. The differences CSV contains both devices. Your saved HTML keeps only the first.",
    "Vérifiez quelques nuits dans les deux applis, surtout après un voyage ou une sieste. Choisissez <b>Toutes les années</b> pour réunir décembre et janvier. Le CSV des écarts contient les deux appareils. Le bilan HTML garde seulement le premier.")}</p>
  </li>
 </ol>
</section>
<section class="questions">
 <h2>${t("Reading the gaps", "Lire les écarts")}</h2>
 <div>
  <details open>
   <summary>${t("What do the two medians tell me?", "Que disent les deux médianes ?")}</summary>
   <p>${t("Each gap is Garmin minus Oura for one night. A positive median means Garmin usually recorded more sleep. The absolute difference ignores the sign. If the devices take turns recording more, the first median can be near zero even when individual nights differ considerably.",
     "L’écart d’une nuit est la durée Garmin moins la durée Oura. Une médiane positive indique que Garmin mesure généralement plus de sommeil. L’écart absolu ignore le signe. Si la durée la plus longue passe d’un appareil à l’autre, la première médiane peut approcher zéro malgré des écarts importants.")}</p>
   <p>${t("A difference alone cannot tell you which device is more accurate.", "L’écart seul ne permet pas de savoir quel appareil est le plus précis.")}</p>
  </details>
  <details>
   <summary>${t("How often are Oura and Garmin within 15 minutes of each other?", "Combien de nuits à 15 minutes près entre Oura et Garmin ?")}</summary>
   <p>${t('Open your files in the <a href="' + viewer + '#compare-devices">device comparison</a> and choose a period with at least five shared dates. <b>Preview my sleep gap card</b> shows how many sleep durations are within 5, 15 and 30 minutes. The PNG leaves out dates, device names and individual nights.',
     'Ouvrez vos fichiers dans le <a href="' + viewer + '#compare-devices">comparateur</a> et choisissez une période avec au moins cinq dates communes. <b>Voir ma carte des écarts</b> indique combien de durées de sommeil concordent à 5, 15 et 30 minutes près. Le PNG omet les dates, les noms des appareils et les nuits individuelles.')}</p>
  </details>
  <details>
   <summary>${t("Why are some dates missing?", "Pourquoi certaines dates manquent-elles ?")}</summary>
   <p>${t("The Oura file contributes the main sleep for each date. For Garmin the reader needs a confirmed night with sleep stages and awake time that add up to the full interval. It counts deep, light and REM sleep and leaves out awake time. Older files can have very few usable dates.",
    "Le fichier Oura fournit le sommeil principal de chaque date. Pour Garmin, il faut une nuit confirmée dont les phases et l’éveil couvrent tout l’intervalle. Le lecteur additionne les sommeils profond, léger et paradoxal et exclut l’éveil. Les anciens fichiers peuvent avoir très peu de dates utilisables.")}</p>
   <p>${t("Review <b>Skipped Garmin dates</b>. The viewer skips conflicting dates and any shared interval assigned to two dates. A nearby reading never replaces a missing one. You can still compare the durations you see in the apps above.",
    "Consultez <b>Dates Garmin écartées</b>. Le lecteur écarte les dates en conflit et les périodes identiques attribuées à deux dates. Il ne reprend jamais la mesure d’un jour voisin. Vous pouvez toujours recopier les durées des applis dans le tableau ci-dessus.")}</p>
  </details>
  <details>
   <summary>${t("Can I paste a week?", "Puis-je coller une semaine ?")}</summary>
   <p>${t("Copy seven rows from a spreadsheet, Monday first. Use one column per device, Oura on the left. Paste both into the first Oura box, or one column into the corresponding Monday box. Keep blanks in place and omit headings. In a single column, use a hyphen (-) for a blank Sunday so it cannot be mistaken for the end of Saturday’s row.",
     "Copiez sept lignes d’un tableur en commençant par lundi. Prévoyez une colonne par appareil, Oura à gauche. Collez les deux dans la première case Oura ou une seule dans la case du lundi correspondante. Gardez les cases vides à leur place et omettez les en-têtes. Dans une colonne seule, mettez un tiret (-) si le dimanche est vide pour le distinguer de la fin de la ligne du samedi.")}</p>
  </details>
 </div>
</section>
`;
  return { title, description, imageAlt, main };
}
