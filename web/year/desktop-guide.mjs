export const desktopPaths = { en: "oura-on-the-web/", fr: "fr/oura-sur-ordinateur/" };

export function desktopGuide({ t, viewer, arrow, sharing }) {
  const title = t("After Oura on the Web, how can I see my sleep on a computer?",
    "Après Oura on the Web, comment voir mes nuits sur ordinateur ?");
  const description = t(
    "Open your Oura ZIP or an old Trends CSV offline. Compare sleep and HRV, check correlations and export to Excel. You can request a ZIP without an active membership.",
    "Ouvrez un ZIP Oura ou un ancien CSV de tendances hors ligne. Comparez sommeil et VFC, puis exportez vers Excel. On peut demander un ZIP sans abonnement actif.",
  );
  const imageAlt = t("A crescent moon on a computer screen beside the words Your Oura sleep on a computer.",
    "Un croissant de lune à l’écran avec le titre Vos nuits Oura sur ordinateur.");
  const support = "https://support.ouraring.com/hc/" + t("en-us", "fr") + "/articles/";
  const membership = support + "4409086524819";
  const download = support + "360025441594";
  const api = support + "4415266939155";
  const portal = "https://membership.ouraring.com/";
  const docker = "https://github.com/MaximeMichaud/oura-dashboard#keep-your-history-on-your-server";
  const choices = [
    ["zip", t("Oura ZIP", "ZIP Oura"), viewer, t("Open my ZIP", "Ouvrir mon ZIP"),
      t("Choose the original ZIP. To see readiness and steps too, tick <b>Add scores and previous-day steps</b> before opening it.",
        "Choisissez le ZIP d’origine. Pour voir aussi la préparation et les pas, cochez <b>Ajouter les scores et les pas de la veille</b> avant l’ouverture.")],
    ["trends", t("Old Trends CSV", "Ancien CSV Trends"), viewer, t("Open my CSV", "Ouvrir mon CSV"),
      t('Use the daily CSV you saved before the closure. Keep the original timestamps and durations. <a href="#columns">Check the five columns</a> if it won’t open.',
        'Prenez le CSV quotidien enregistré avant la fermeture. Gardez les dates, heures et durées d’origine. En cas de refus, <a href="#columns">vérifiez les cinq colonnes</a>.')],
    ["health", t("Apple Health", "Apple Santé"), viewer + "#apple-health", t("Open Apple Health data", "Ouvrir un export Santé"),
      t("If Oura already sent sleep to Apple Health, export your Health data on the iPhone. Choose the Oura source in the viewer. This route gives you sleep without Oura scores.",
        "Si Oura a déjà envoyé vos nuits à Santé, exportez vos données Santé sur l’iPhone. Choisissez la source Oura dans le lecteur. Vous verrez le sommeil sans les scores Oura.")],
    ["none", t("No file yet", "Aucun fichier"), viewer + "#oura-export", t("Get my Oura file", "Obtenir mon fichier"),
      t('Request your ZIP using the steps below. While you wait, you can <a href="' + viewer + '#enter-nights">enter nights by hand</a> if your app shows sleep durations.',
        'Demandez votre ZIP en suivant les étapes ci-dessous. En attendant, vous pouvez <a href="' + viewer + '#enter-nights">saisir des nuits</a> si votre application indique les durées de sommeil.')],
  ];
  const main = `<section class="hero">
 <div>
  <p class="eyebrow">${t("After Oura on the Web", "Après Oura on the Web")}</p>
  <h1>${t("Your Oura sleep <em>on a computer.</em>", "Vos nuits Oura <em>sur ordinateur.</em>")}</h1>
  <p class="lead">${t(
    'Oura <a href="' + membership + '">closed its web dashboard on October 5, 2026</a>. You can still open your sleep history, compare nights and save a spreadsheet in your browser.',
    'Oura a <a href="' + membership + '">fermé son tableau de bord en ligne le 5 octobre 2026</a>. Vous pouvez toujours consulter vos nuits, les comparer et en faire un tableau dans votre navigateur.',
  )}</p>
  <a href="#request">${t("Can I get my data without a membership?", "Puis-je obtenir mes données sans abonnement ?")}</a>
 </div>
 <div class="calculator">
  <fieldset id="route" hidden>
   <legend>${t("What do you have?", "Qu’avez-vous déjà ?")}</legend>
   <div class="files">${choices.map(([id, name], i) => `
    <label><input type="radio" name="source" value="${id}" autocomplete="off"${i ? "" : " checked"}>${name}</label>`).join("")}
   </div>
  </fieldset>
  <div id="routes" aria-live="polite">${choices.map(([id, name, href, caption, note]) => `
   <div id="from-${id}">
    <h2>${name}</h2>
    <p>${note}</p>
    <a class="start" href="${href}">${caption} ${arrow}</a>
   </div>`).join("")}
  </div>
  <p class="note">${t("The viewer reads files on your device. No upload, installation or API key.", "Le lecteur lit les fichiers sur votre appareil. Aucun envoi, aucune installation ni clé API.")}</p>
 </div>
</section>
${sharing}
<section class="steps" id="request">
 <h2>${t("Get an Oura export without a membership", "Obtenir un export Oura sans abonnement")}</h2>
 <p class="explain">${t(
   'You can <a href="' + download + '">request a copy from Oura</a> even without an active membership. Oura doesn’t specify which measurements you’ll receive after it ends. <a href="' + viewer + '#check-export">Check the dates for each measurement</a>.',
   'Vous pouvez <a href="' + download + '">demander une copie à Oura</a> même sans abonnement actif. Oura ne précise pas quelles mesures vous obtiendrez après son expiration. <a href="' + viewer + '#check-export">Vérifiez les dates pour chaque mesure</a>.',
 )}</p>
 <ol>
  <li>
   <h3>${t("Request the ZIP", "Demandez le ZIP")}</h3>
   <p>${t('Sign in to <a href="' + portal + '">Membership Hub</a>. Choose <b>Export data</b>, then <b>Request your data</b>.',
     'Connectez-vous à l’<a href="' + portal + '">Espace abonnement</a>. Choisissez <b>Exporter des données</b>, puis <b>Demander vos données</b>.')}</p>
  </li>
  <li>
   <h3>${t("Wait for the email", "Attendez le courriel")}</h3>
   <p>${t("Oura says this can take up to ten days. Return to Membership Hub to download your archive. Keep the original ZIP private.",
     "Oura annonce un délai maximal de dix jours. Revenez dans l’Espace abonnement pour télécharger votre archive. Gardez le ZIP d’origine privé.")}</p>
  </li>
  <li>
   <h3>${t("Open your nights", "Retrouvez vos nuits")}</h3>
   <p>${t('On your computer, <a href="' + viewer + '">open the viewer</a> and choose <b>Open my export</b>. To work offline, use <b>Save offline HTML</b> first and open that empty file.',
     'Sur votre ordinateur, <a href="' + viewer + '">ouvrez le lecteur</a> et choisissez <b>Ouvrir mon export</b>. Pour travailler hors ligne, choisissez d’abord <b>Enregistrer l’outil HTML</b> et ouvrez ce fichier vierge.')}</p>
  </li>
 </ol>
</section>
<section class="questions" id="columns">
 <h2>${t("Using your sleep history", "Utiliser votre historique")}</h2>
 <div>
  <details open>
   <summary>${t("Will my old Oura Trends CSV work?", "Mon ancien CSV de tendances Oura est-il compatible ?")}</summary>
   <p>${t("Look for these columns in the original daily file.", "Vérifiez ces colonnes dans le fichier quotidien d’origine.")}</p>
   <p class="columns"><code>Date</code><code>Total Sleep Duration</code><code>Total Bedtime</code><code>Bedtime Start</code><code>Bedtime End</code></p>
   <p>${t(
     'Older files use <code>Total Sleep Time</code>. For 7 h 12 of sleep, look for <b>25920</b> seconds. A value of 432 is in minutes and 7.2 is in hours. Check that each sleep stage is in seconds too.',
     'Les anciens fichiers portent parfois le titre <code>Total Sleep Time</code>. Pour 7 h 12 de sommeil, cherchez <b>25920</b> secondes. La valeur 432 correspond à des minutes et 7,2 à des heures. Vérifiez que chaque phase est aussi en secondes.',
   )}</p>
   <p>${t(
     'Open one file at a time. Keep dates like <code>2026-01-10</code> and timestamps with their UTC offsets, such as <code>2026-01-10T07:10:00-05:00</code>. The viewer checks elapsed time against <code>Total Bedtime</code>. It can also read deep, light and REM sleep, average HRV, and both average and lowest resting heart rate.',
     'Ouvrez un seul fichier à la fois. Gardez les dates comme <code>2026-01-10</code> et les horaires avec leur décalage UTC, par exemple <code>2026-01-10T07:10:00-05:00</code>. Le lecteur compare le temps écoulé à <code>Total Bedtime</code>. Il peut aussi lire le sommeil profond, léger et paradoxal, la VFC moyenne ainsi que le pouls moyen et minimum au repos.',
   )}</p>
   <p>${t(
     'If a spreadsheet changed the encoding, save a copy as CSV UTF-8. If columns are missing, <a href="#request">request a new ZIP</a>.',
     'Si un tableur a changé l’encodage, enregistrez une copie au format CSV UTF-8. Si des colonnes manquent, <a href="#request">demandez un nouveau ZIP</a>.',
   )}</p>
  </details>
  <details open>
   <summary>${t("Can I still see two trends on one screen?", "Comment suivre deux tendances sur le même écran ?")}</summary>
   <p>${t(
     'Open <a href="' + viewer + '#sleep-trends">sleep trends</a> and choose two measures such as time asleep and HRV. Compare individual nights or weekly and monthly medians across years. Select a point to check the dates and counts. For sleep and HRV, choose <strong>Explore correlations</strong> below the charts to see Pearson’s r on the individual nights with both readings. The dates and weekday filter carry over.',
     'Ouvrez <a href="' + viewer + '#sleep-trends">vos tendances</a> et choisissez deux mesures, par exemple le sommeil et la VFC. Suivez les nuits ou les médianes par semaine et par mois sur plusieurs années. Sélectionnez un point pour vérifier les dates et les effectifs. Pour le sommeil et la VFC, choisissez <strong>Voir les corrélations</strong> sous les courbes pour obtenir le r de Pearson sur les nuits ayant les deux mesures. Les dates et les jours de la semaine choisis sont conservés.',
   )}</p>
  </details>
  <details>
   <summary>${t("How can I see my highest HRV each night?", "Comment retrouver ma VFC maximale chaque nuit ?")}</summary>
   <p>${t(
     'Open <a href="' + viewer + '#sleep-trends">Trends</a> with the original Oura ZIP. Choose <strong>Highest HRV (5 min)</strong> and <strong>Each night</strong>. Select a date to check the sample count and open the highest reading. For a week, month or year, the chart shows the median of nightly highs. <strong>Open highest HRV</strong> takes you to the night with the highest reading in that group. An old Trends CSV contains no five-minute readings.',
     'Ouvrez <a href="' + viewer + '#sleep-trends">Tendances</a> avec le ZIP Oura d’origine. Choisissez <strong>VFC maximale (5 min)</strong> et <strong>Chaque nuit</strong>. Sélectionnez une date pour vérifier le nombre de relevés et voir l’heure du maximum. Par semaine, par mois ou par année, le graphique indique la médiane des maximums nocturnes. <strong>Ouvrir le maximum de VFC</strong> affiche la nuit du relevé le plus élevé de la période. Un ancien CSV de tendances ne fournit pas les relevés à cinq minutes.',
   )}</p>
  </details>
  <details open>
   <summary>${t("Where can I find correlations?", "Où retrouver les corrélations ?")}</summary>
   <p>${t(
     'Open <a href="' + viewer + '#correlations">two measurements</a>, such as <strong>Bedtime</strong> and <strong>REM sleep</strong>. Choose the same night to pair each bedtime with the REM duration from that night. You can also compare adjacent nights. Try the last 30 or 90 days. Compare the values with Pearson’s r or their ranks with Spearman’s ρ. Both need 14 pairs. Neither can tell you what caused a change.',
     'Comparez <a href="' + viewer + '#correlations">deux mesures</a> comme <strong>Coucher</strong> et <strong>Sommeil paradoxal</strong>. Choisissez la même nuit pour associer chaque coucher à la durée de sommeil paradoxal de cette nuit. Vous pouvez aussi décaler d’une nuit. Essayez les 30 ou 90 derniers jours. Comparez les valeurs avec le r de Pearson ou leurs rangs avec le ρ de Spearman. Chaque méthode demande 14 paires. Aucune ne permet d’établir une cause.',
   )}</p>
  </details>
  <details open>
   <summary>${t("Do I sleep longer after walking more?", "Est-ce que je dors plus longtemps quand je marche davantage ?")}</summary>
   <p>${t(
     'In <a href="' + viewer + '#correlations">Correlations</a>, select <b>Add scores and previous-day steps</b> before opening your Oura ZIP. Choose <b>Steps and sleep</b>. The chart pairs Monday’s steps with the night Oura dates Tuesday. Choose <b>Activity date</b> to see Monday’s sleep instead.',
     'Dans <a href="' + viewer + '#correlations">Corrélations</a>, cochez <b>Ajouter les scores et les pas de la veille</b> avant d’ouvrir le ZIP Oura. Choisissez <b>Pas et sommeil</b>. Le graphique associe les pas du lundi à la nuit qu’Oura date du mardi. Choisissez <b>Jour de l’activité</b> pour voir le sommeil du lundi.',
   )}</p>
   <p>${t(
     'To compare active calories with REM sleep, also check <b>Add the previous day’s active calories</b> before opening your ZIP. Then choose <b>Active calories and REM sleep</b>. The chart uses dates with both readings.',
     'Pour comparer les calories actives et le sommeil paradoxal, cochez aussi <b>Ajouter les calories actives de la veille</b> avant d’ouvrir le ZIP. Choisissez ensuite <b>Calories actives et sommeil paradoxal</b>. Le graphique utilise les dates avec les deux mesures.',
   )}</p>
  </details>
  <details open>
   <summary>${t("Can I export all three daily scores?", "Comment exporter les trois scores quotidiens ?")}</summary>
   <p>${t(
     'To <a href="' + viewer + '#crowns">compare all three Oura scores by week or month</a>, open the ZIP and select <b>My weekly or monthly scores</b>. See each median and its day count, switch to dates with all three scores or save the table as CSV.',
     'Pour <a href="' + viewer + '#crowns">comparer les trois scores Oura par semaine ou par mois</a>, ouvrez le ZIP et choisissez <b>Mes scores par semaine ou par mois</b>. Consultez les médianes et les jours retenus, limitez la comparaison aux jours communs ou enregistrez le tableau en CSV.',
   )}</p>
   <p>${t(
     'Use <a id="daily-export" href="' + viewer + '#daily-csv">daily scores and steps (beta)</a> with a new Oura ZIP. It combines sleep, readiness, activity and steps by Oura date, even on days without a night. For sleep duration and HRV in the same file, check <b>Add nights</b> before opening the ZIP. Choose dates and columns, then save as CSV or Excel.',
     'Ouvrez <a id="daily-export" href="' + viewer + '#daily-csv">les scores et les pas par jour (bêta)</a> avec un nouveau ZIP Oura. Vous retrouverez les scores de sommeil, de préparation et d’activité ainsi que les pas par date Oura, même les jours sans nuit. Pour inclure la durée du sommeil et la VFC, cochez <b>Ajouter les nuits</b> avant d’ouvrir le ZIP. Choisissez les dates et les colonnes, puis le format CSV ou Excel.',
   )}</p>
  </details>
  <details>
   <summary>${t("Can I get a smaller CSV or Excel file?", "Comment obtenir un fichier CSV ou Excel plus court ?")}</summary>
   <p>${t('Use <a href="' + viewer + '#spreadsheet">the spreadsheet export</a> to choose your dates and columns. For an overview on one page, <a href="' + viewer + '#sleep-log">print a sleep log</a> for up to 31 days.',
     'Utilisez <a href="' + viewer + '#spreadsheet">l’export pour tableur</a> pour choisir vos dates et colonnes. Pour un aperçu sur une page, <a href="' + viewer + '#sleep-log">imprimez le journal</a> sur 31 jours au maximum.')}</p>
  </details>
  <details>
   <summary>${t("What if the app only shows three scores?", "Et si l’application affiche seulement trois scores ?")}</summary>
   <p>${t('Without an active <a href="' + membership + '">Oura membership</a>, Gen3 and newer rings show daily scores for sleep, readiness and activity in the app. Oura doesn’t say how far back you can browse them. Those numbers alone cannot give you hours asleep. Gen2 does not require a membership.',
     'Sans <a href="' + membership + '">abonnement Oura actif</a>, pour la Gen3 et les modèles plus récents, l’application affiche les scores quotidiens de sommeil, de préparation et d’activité. Oura ne précise pas jusqu’où remonte cet affichage. Ces scores ne donnent pas la durée du sommeil. La Gen2 ne nécessite aucun abonnement.')}</p>
  </details>
  <details>
   <summary>${t("Will a new night appear automatically?", "La nuit suivante apparaîtra-t-elle automatiquement ?")}</summary>
   <p>${t('To add nights, request a fresh ZIP and open it on its own. Keep the previous ZIP until you <a id="check-new-zip" href="' + viewer + '#check-export">check the first and last dates</a> for each reading. For automatic updates, <a href="' + docker + '">run Oura Dashboard with Docker</a> and authorize the <a href="' + api + '">Oura API</a>. Gen3 and newer rings require an active membership for API access.',
     'Pour ajouter des nuits, demandez un nouveau ZIP et ouvrez-le seul. Gardez le précédent le temps de <a id="check-new-zip" href="' + viewer + '#check-export">vérifier les premières et dernières dates</a> de chaque mesure. Pour des mises à jour automatiques, <a href="' + docker + '">lancez Oura Dashboard avec Docker</a> et autorisez l’accès à l’<a href="' + api + '">API Oura</a>. À partir de la Gen3, cet accès demande un abonnement actif.')}</p>
  </details>
 </div>
</section>
`;
  return { title, description, main, imageAlt };
}
