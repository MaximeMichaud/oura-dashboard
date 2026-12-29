export const goalPaths = { en: "oura-sleep-goal/", fr: "fr/objectif-sommeil-oura/" };

export function goalGuide({ t, fr, viewer, arrow, sharing }) {
  const title = t("Oura sleep goal calculator | Compare your target and Sleep Need",
    "Objectif de sommeil Oura | Comparer votre durée et votre besoin");
  const description = t(
    "Compare last night’s sleep with your own goal and Oura’s Sleep Need. Enter durations by hand or check 14 days from your Oura Ring export on this device.",
    "Comparez votre nuit à votre objectif et au besoin estimé par Oura. Saisissez vos durées ou examinez 14 jours de votre export Oura sur cet appareil.",
  );
  const imageAlt = t("A crescent moon and two marks on a dial for your goal and Oura’s estimate.",
    "Un croissant de lune et deux repères sur un cadran pour votre objectif et l’estimation Oura.");
  const source = "https://support.ouraring.com/hc/" + (fr ? "fr" : "en-us") + "/articles/46233324892691";
  const field = (id, name, hint) => `<div class="goal-field">
    <label for="${id}">${name}</label>
    <input id="${id}" type="text" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="${hint}"
      aria-describedby="format ${id}-error" enterkeyhint="${id === "need" ? "done" : "next"}">
    <span class="issue" id="${id}-error"></span>
   </div>`;
  const main = `<section class="hero goal-hero">
 <div class="goal-intro">
  <p class="eyebrow">${t("Oura Ring · Sleep goal calculator", "Oura Ring · Calcul du sommeil")}</p>
  <h1>${t("Did I reach", "Ai-je atteint")} <em>${t("my sleep goal?", "mon objectif de sommeil ?")}</em></h1>
  <p class="lead">${t(
    "Compare your sleep with your own target and Oura’s estimate. No file needed.",
    "Comparez votre nuit à votre objectif et à l’estimation d’Oura, sans fichier.",
  )}</p>
 </div>
 <section class="calculator goal" aria-labelledby="try">
  <h2 id="try">${t("Check one night", "Vérifier une nuit")}</h2>
  <noscript><p>${t("Turn on JavaScript to compare your durations.", "Activez JavaScript pour comparer vos durées.")}</p></noscript>
  <div id="check" hidden>
   <p id="format" class="note">${t("Enter a duration like 7:05 or 425 min.", "Saisissez une durée comme 7 h 05 ou 425 min.")}</p>
   ${field("slept", t("Time asleep", "Temps de sommeil"), "h:mm")}
   ${field("target", t("My goal", "Mon objectif"), "h:mm")}
   ${field("need", t("Oura Sleep Need (optional)", "Besoin selon Oura (facultatif)"), "h:mm")}
   <div id="results" role="status" aria-atomic="true" tabindex="-1">
    <div id="own" hidden>
     <span>${t("My goal", "Mon objectif")}</span><strong></strong>
    </div>
    <div id="estimate" hidden>
     <span>${t("Oura Sleep Need", "Besoin selon Oura")}</span><strong></strong>
    </div>
   </div>
   <button type="button" id="clear">${t("Clear durations", "Effacer les durées")}</button>
   <p class="note">${t("Your entries stay in this tab and clear when you leave. Nothing changes in Oura.", "Vos saisies restent dans cet onglet et s’effacent à votre départ. Rien ne change dans Oura.")}</p>
  </div>
 </section>
 <div class="goal-calendar">
  <a id="convert" href="${viewer}#sleep-calendar">${t("Open my sleep calendar", "Ouvrir mon calendrier de sommeil")} ${arrow}</a>
  <p class="note">${t("Check the past 14 days with an Oura export or enter nights by hand.", "Vérifiez les 14 derniers jours avec un export Oura ou saisissez vos nuits à la main.")}</p>
 </div>
</section>
${sharing}
<section class="steps">
 <h2>${t("Compare the same night two ways", "Deux repères pour une même nuit")}</h2>
 <ol>
  <li><h3>${t("Read your duration", "Relevez votre durée")}</h3>
   <p>${t(
    "Use the time asleep for one night, in hours and minutes. Leave the field blank if you only have a score or time in bed.",
    "Utilisez le temps de sommeil d’une nuit, en heures et en minutes. Laissez la case vide si vous avez seulement un score ou le temps passé au lit.",
   )}</p>
  </li>
  <li><h3>${t("Set your own goal", "Choisissez votre objectif")}</h3>
   <p>${t(
    "Enter the duration you wanted to sleep. Change it to see how the gap changes. The calculator uses the same night each time.",
    "Indiquez combien de temps vous souhaitiez dormir. Modifiez la durée pour voir comment l’écart évolue. La nuit reste la même.",
   )}</p>
  </li>
  <li><h3>${t("Add Oura’s estimate", "Ajoutez l’estimation d’Oura")}</h3>
   <p>${t(
    'If your app shows <b>Sleep Need</b> under Sleep Health, enter that duration in the last field. <a href="' + source + '">Where Oura shows Sleep Need</a>.',
    'Si votre appli affiche le <b>Besoin de sommeil</b> dans la rubrique Qualité du sommeil, indiquez cette durée dans la dernière case. <a href="' + source + '">Où trouver le besoin estimé par Oura</a>.',
   )}</p>
  </li>
 </ol>
</section>
<section class="questions">
 <h2>${t("What the gap means", "Comprendre l’écart")}</h2>
 <div>
  <details open><summary>${t("Can one night be above one target and below the other?", "Une même nuit peut-elle dépasser un repère sans atteindre l’autre ?")}</summary>
   <p>${t(
    "Yes. For example, 7 h 30 of sleep is 30 minutes below an 8-hour goal and 15 minutes above a 7 h 15 estimate. Each difference uses the time you slept.",
    "Oui. Par exemple, avec 7 h 30 de sommeil, il manque 30 minutes pour atteindre un objectif de 8 h. La même nuit dépasse de 15 minutes une estimation de 7 h 15. Chaque écart part du temps dormi.",
   )}</p>
  </details>
  <details><summary>${t("Why does Oura’s Sleep Debt look different?", "Pourquoi le déficit de sommeil d’Oura est-il différent ?")}</summary>
   <p>${t(
    'This page compares one night with the durations you enter. <a href="' + source + '">Oura’s Sleep Debt</a> uses an estimated need and at least five days of readings in the past 14 days. It includes short sleep sessions and gives more weight to recent days.',
    'Cette page compare une nuit aux durées saisies. <a href="' + source + '">Le déficit de sommeil d’Oura</a> repose sur un besoin estimé et au moins cinq jours de mesures sur les 14 derniers jours. Oura inclut les courtes périodes de sommeil et donne plus de poids aux jours récents.',
   )}</p>
  </details>
  <details><summary>${t("How often do I reach my own goal?", "Combien de nuits ai-je atteint mon objectif ?")}</summary>
   <p>${t(
    'Open the <a href="' + viewer + '#sleep-calendar">sleep calendar</a> with your Oura ZIP or <a href="' + viewer + '#enter-nights">enter nights by hand</a> and choose <b>View my report</b>, then <b>Compare with my goal</b>. For a file, select <b>14-day goal</b>. Set the goal again in the viewer. Only the main sleep counts. A blank day stays out of the count.',
    'Ouvrez le <a href="' + viewer + '#sleep-calendar">calendrier de sommeil</a> avec votre ZIP Oura ou <a href="' + viewer + '#enter-nights">saisissez vos nuits</a> et choisissez <b>Voir mon bilan</b>, puis <b>Comparer à mon objectif</b>. Avec un fichier, choisissez <b>Objectif sur 14 jours</b>. Réglez à nouveau votre objectif dans le lecteur. Seul le sommeil principal compte. Une date sans mesure est exclue du calcul.',
   )}</p>
  </details>
 </div>
</section>`;
  return { title, description, main, imageAlt };
}
