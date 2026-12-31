export const pulsePaths = { en: "oura-heart-rate-csv/", fr: "fr/frequence-cardiaque-oura-csv/" };

export function pulseGuide({ t, fr, viewer, arrow, sharing }) {
  const title = t("Export Oura heart rate to CSV with local times", "Exporter la fréquence cardiaque Oura en CSV à l’heure locale");
  const description = t(
    "Find Oura Ring heart rate readings for a workout, a night or a week. Open your ZIP offline and save the timestamps in UTC and the time zone you choose.",
    "Retrouvez les relevés de fréquence cardiaque Oura d’une séance, d’une nuit ou d’une semaine. Exportez-les hors ligne en heure locale et en UTC.",
  );
  const imageAlt = t(
    "Two clocks compare an Oura reading in UTC and local time.",
    "Deux cadrans indiquent un relevé Oura en temps universel et à l’heure locale.",
  );
  const help = "https://support.ouraring.com/hc/" + (fr ? "fr" : "en-us") + "/articles/";
  const main = `<section class="hero">
 <div>
  <p class="eyebrow">${t("Oura Ring · CSV export", "Oura Ring · Export CSV")}</p>
  <h1>${t("Oura heart rate", "Fréquence cardiaque Oura")} <em>${t("in local time", "à l’heure locale")}</em></h1>
  <p class="lead">${t(
    "Look up a workout or follow your daytime heart rate over 30 days. Save each reading in local time and UTC, or get a CSV of daily means.",
    "Retrouvez un entraînement ou suivez votre pouls en journée sur 30 jours. Exportez les relevés en heure locale et en UTC ou les moyennes quotidiennes en CSV.",
  )}</p>
  <a id="convert" href="${viewer}#heart-rate-csv">${t("Open the heart rate tool", "Ouvrir les relevés")} ${arrow}</a>
  <p class="note">${t("Beta · Your files stay on this device. No API key.", "Bêta · Vos fichiers restent sur cet appareil. Aucune clé API.")}</p>
 </div>
 <section class="calculator stamp" aria-labelledby="single">
  <h2 id="single">${t("What time was one reading?", "À quelle heure était ce relevé ?")}</h2>
  <p>${t(
    'Copy just one <code>timestamp</code> from <code>heartrate.csv</code>. A final Z means UTC.',
    'Copiez une seule valeur de la colonne <code>timestamp</code> de <code>heartrate.csv</code>. Le Z final signifie UTC.',
  )}</p>
  <noscript>${t("Turn on JavaScript to convert the time.", "Activez JavaScript pour convertir l’heure.")}</noscript>
  <div id="check" hidden>
   <label for="stamp">${t("Date and time with Z or UTC offset", "Date et heure avec Z ou décalage UTC")}</label>
   <input id="stamp" type="text" spellcheck="false" autocomplete="off" autocapitalize="off" inputmode="text" aria-describedby="problem" enterkeyhint="done">
   <p id="problem" role="alert"></p>
   <label for="zone">${t("Time zone for this reading", "Fuseau pour ce relevé")}</label>
   <select id="zone"></select>
   <output for="stamp zone" id="times" tabindex="-1" hidden>
    <span>${t("Local time", "Heure locale")}</span>
    <strong id="local"></strong>
    <span id="difference"></span>
    <span id="utc"></span>
   </output>
   <button id="clear">${t("Clear the time", "Effacer l’heure")}</button>
  </div>
 </section>
</section>
${sharing}
<section class="steps">
 <h2>${t("From your ring to a spreadsheet", "De la bague au tableur")}</h2>
 <ol>
  <li><h3>${t("Get your Oura ZIP", "Obtenir le ZIP Oura")}</h3>
   <p>${t(
    'Sign in to <a href="https://membership.ouraring.com/">Membership Hub</a> and select <b>Export data</b>. <a href="' + help + '360025441594">Oura allows up to ten days</a> to prepare your download.',
    'Dans l’<a href="https://membership.ouraring.com/">Espace abonnement</a>, choisissez <b>Exporter des données</b>. <a href="' + help + '360025441594">Oura prévoit jusqu’à dix jours</a> pour préparer le fichier.',
   )}</p>
  </li>
  <li><h3>${t("Find the time window", "Choisir les heures")}</h3>
   <p>${t(
    'Open the ZIP or the <code>heartrate.csv</code> file in App Data. Choose the time zone where you were, then <b>Dates and times</b>. The last minute is included.',
    'Ouvrez le ZIP ou <code>heartrate.csv</code> dans App Data. Choisissez le fuseau du lieu où vous étiez, puis <b>Dates et heures</b>. La dernière minute est incluse.',
   )}</p>
  </li>
  <li><h3>${t("Save the readings", "Enregistrer les relevés")}</h3>
   <p>${t(
    'Select <b>Save CSV</b> for commas or <b>Semicolon CSV</b>. Each row has the instant in UTC, local time, UTC offset, bpm, source and a flag for shared instants. Keep the file private.',
    'Choisissez <b>Enregistrer le CSV</b> ou <b>CSV avec point-virgule</b>. Chaque ligne donne l’heure UTC, l’heure locale, le décalage, la fréquence, la source et un indicateur de relevés simultanés. Gardez le fichier privé.',
   )}</p>
  </li>
 </ol>
</section>
<section class="questions">
 <h2>${t("Reading the times", "Comprendre les heures")}</h2>
 <div>
  <details><summary>${t("Why does a time appear twice?", "Pourquoi une heure apparaît-elle deux fois ?")}</summary>
   <p>${t(
    'When clocks go back, the same local minute can refer to two instants. Check <code>utc_offset</code>. If two different readings share the very same instant, the tool marks both in amber and sets <code>same_instant</code> to 1. It keeps only one copy of identical readings.',
    'Au retour à l’heure d’hiver, la même minute peut désigner deux instants. Comparez les valeurs <code>utc_offset</code>. L’outil indique en ambre les relevés différents d’un même instant et inscrit 1 dans <code>same_instant</code>. Il garde un seul exemplaire des relevés identiques.',
   )}</p>
  </details>
  <details><summary>${t("Why are there gaps?", "Pourquoi des points manquent-ils ?")}</summary>
   <p>${t(
    'The tool shows the readings available in your file. Their spacing can vary. <a href="' + help + '4410656562579">Oura explains some common gaps</a>. If your CSV has a number in its name, open the ZIP to check for other parts. The file and its columns can vary by export.',
    'L’outil montre les relevés du fichier. Leur espacement peut varier. <a href="' + help + '4410656562579">Oura explique certaines interruptions</a>. Si le nom du CSV comporte un numéro, ouvrez le ZIP pour retrouver les autres parties. Les fichiers et les colonnes peuvent varier selon l’export.',
   )}</p>
  </details>
  <details id="daytime"><summary>${t("How can I see my Oura daytime heart rate trend?", "Comment suivre mon pouls en journée avec Oura ?")}</summary>
   <p>${t(
    'Open the <a href="' + viewer + '#heart-rate-csv">heart rate tool</a> with your ZIP. Check the time zone, then choose <b>30 days</b> and <b>Daily mean · awake</b>. Move through the dots for the median, low, high and number of readings each day.',
    'Ouvrez votre ZIP dans <a href="' + viewer + '#heart-rate-csv">l’outil de fréquence cardiaque</a>. Vérifiez le fuseau, puis choisissez <b>30 jours</b> et <b>Moyenne par jour · awake</b>. Parcourez les points pour lire la médiane, le minimum, le maximum et le nombre de relevés du jour.',
   )}</p>
   <p>${t(
    'Only readings Oura labels <code>awake</code> count. Gaps can remain even when you wore the ring. Hours with more readings weigh more in the daily mean. For a longer view, choose weekly or monthly means. Each measured day counts equally. The CSV includes the number of days measured.',
    'Seuls les relevés qu’Oura classe dans <code>awake</code> comptent. Il peut rester des trous même si vous portiez la bague. Les heures avec plus de relevés pèsent davantage dans la moyenne du jour. Par semaine ou par mois, chaque jour mesuré a le même poids. Le CSV indique le nombre de jours mesurés.',
   )}</p>
  </details>
  <details id="monthly"><summary>${t("How can I compare my average heart rate and HRV by month?", "Comment comparer mon pouls moyen et ma VFC par mois ?")}</summary>
   <p>${t(
    'Open <a href="' + viewer + '#sleep-trends">Sleep trends</a> with your Oura ZIP or <code>sleepmodel.csv</code>. Choose <b>Average heart rate (file)</b> and <b>HRV</b> (or <b>Average HRV</b>), then <b>By month</b>. Each point is the median of that month’s nightly values.',
    'Ouvrez les <a href="' + viewer + '#sleep-trends">tendances du sommeil</a> avec votre ZIP Oura ou <code>sleepmodel.csv</code>. Choisissez <b>Pouls moyen (fichier)</b> et <b>VFC</b> (ou <b>VFC moyenne</b>), puis <b>Par mois</b>. Chaque point indique la médiane des valeurs nocturnes du mois.',
   )}</p>
   <p>${t(
    'For one average over the whole period, set <b>From</b> and <b>To</b>. Read <b>Average HRV for selected nights</b> above the chart. Each night with a reading counts once, even when you group by month.',
    'Pour obtenir une moyenne sur toute la période, réglez <b>Du</b> et <b>Au</b>. Lisez <b>VFC moyenne des nuits retenues</b> au-dessus du graphique. Chaque nuit mesurée compte une fois, même si vous regroupez les nuits par mois.',
   )}</p>
   <p>${t(
    'Check <b>Use the same nights for both charts</b> to keep only nights with both readings. The nightly average comes from <code>average_heart_rate</code>. It can differ from the app, which averages five-minute blocks.',
    'Cochez <b>Utiliser les mêmes nuits pour les deux courbes</b> pour garder les nuits où les deux mesures sont présentes. Le pouls moyen de chaque nuit vient de <code>average_heart_rate</code>. Il peut différer de celui de l’application, qui fait la moyenne de blocs de cinq minutes.',
   )}</p>
  </details>
  <details><summary>${t("When was my HRV highest?", "Quand ma VFC a-t-elle été la plus élevée ?")}</summary>
   <p>${t(
    'In <a href="' + viewer + '#sleep-trends">Sleep trends</a>, open your original ZIP and set <b>From</b> and <b>To</b>. Choose <b>Average and highest HRV</b> or <b>Highest HRV (5 min)</b> if the file has only samples. To include nights without an average, clear the same-night filter.',
    'Dans <a href="' + viewer + '#sleep-trends">Tendances</a>, ouvrez le ZIP d’origine puis réglez <b>Du</b> et <b>Au</b>. Choisissez <b>VFC moyenne et maximale</b> ou <b>VFC maximale (5 min)</b> si le fichier ne contient que les relevés. Pour inclure les nuits sans moyenne, décochez le filtre des nuits communes.',
   )}</p>
   <p>${t(
    'In <b>By week</b> view with several weeks on the chart, <b>Highest HRV for selected nights</b> above it opens the largest five-minute reading across them. The button below the chart follows the week you select. Gaps can hide a higher reading. Without five-minute samples, the viewer can only show the nightly average if recorded.',
    'En mode <b>Par semaine</b>, si plusieurs semaines apparaissent, <b>VFC maximale des nuits retenues</b> au-dessus du graphique ouvre le plus haut relevé de cinq minutes de la période. Le bouton du bas suit la semaine choisie. Il peut manquer un relevé plus élevé. Sans relevés de cinq minutes, seule la moyenne nocturne peut apparaître si elle est disponible.',
   )}</p>
  </details>
  <details><summary>${t("Can I see HRV and sleep stages?", "Puis-je aussi voir la VFC et les phases du sommeil ?")}</summary>
   <p>${t(
    'For heart rate variability or sleep stages, <a href="' + viewer + '#overnight">open one night</a> from your ZIP or <code>sleepmodel.csv</code>. Choose <b>Look up a time</b> to see the nearest readings on either side, or <b>Highest</b> for the largest reading that night. Check the times for gaps. For several nights, choose a measure on a night that has it. Open <b>Several nights in one UTC CSV</b> below the chart and select your dates. Match devices using <code>time_utc</code>. If <code>assumed_start</code> is 1, the times are estimates from bedtime.',
    'Pour la variabilité de la fréquence cardiaque ou les phases du sommeil, <a href="' + viewer + '#overnight">ouvrez une nuit</a> depuis le ZIP ou <code>sleepmodel.csv</code>. Choisissez <b>Chercher une heure précise</b> pour voir les relevés les plus proches avant et après, ou <b>Maximum</b> pour la plus haute valeur de la nuit. Vérifiez les horaires pour repérer les lacunes. Pour plusieurs nuits, choisissez la mesure sur une nuit où elle est disponible. Ouvrez <b>CSV de plusieurs nuits (UTC)</b> sous le graphique et choisissez vos dates. Rapprochez deux appareils avec <code>time_utc</code>. Si <code>assumed_start</code> vaut 1, les heures sont estimées à partir du coucher.',
   )}</p>
  </details>
 </div>
</section>`;
  return { title, description, imageAlt, main };
}
