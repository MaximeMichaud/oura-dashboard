export const stagePaths = { en: "oura-sleep-stages/", fr: "fr/phases-sommeil-oura/" };

export function stageGuide({ t, viewer, arrow, sharing }) {
  const title = t("Export Oura sleep stages, heart rate and HRV to CSV",
    "Exporter les phases de sommeil, le pouls et la VFC Oura en CSV");
  const description = t(
    "Find the times your Oura Ring marked you awake. Decode the sleep stage numbers in sleepmodel.csv or save timed readings from your ZIP, all on your device.",
    "Retrouvez les heures où Oura indique un éveil. Déchiffrez les chiffres de sleepmodel.csv ou téléchargez vos relevés avec leurs horaires, sur votre appareil.",
  );
  const imageAlt = t("A chart of Oura sleep stages with a wake period highlighted.",
    "Les phases de sommeil Oura avec un repère sur une plage d’éveil.");
  const main = `<section class="hero">
 <div>
  <p class="eyebrow">Oura Ring · sleepmodel.csv</p>
  <h1>${t("When did Oura <em>mark me awake?</em>", "Mes heures <em>d’éveil selon Oura</em>")}</h1>
  <p class="lead">${t(
    "Look up a time in your Oura ZIP or sleep CSV. See which stage your ring recorded and the heart rate and HRV readings on either side. Save each series as a CSV.",
    "Cherchez une heure dans votre ZIP Oura ou le CSV des nuits. Retrouvez la phase de sommeil enregistrée et les relevés de pouls et de VFC autour de cet instant. Chaque série a son propre CSV.",
  )}</p>
  <a id="convert" href="${viewer}#overnight">${t("Explore one night", "Explorer une nuit")} ${arrow}</a>
  <p class="note">${t("Your file stays on this device. No installation or API key.",
    "Votre fichier reste sur cet appareil. Sans installation ni clé API.")}</p>
  <p><a href="${viewer}#sleep-stages">${t("Compare the same hour across nights", "Comparer plusieurs nuits à la même heure")} ${arrow}</a></p>
 </div>
 <section class="calculator" aria-labelledby="decode">
  <h2 id="decode">${t("Read a sleep stage code", "Déchiffrer une suite de phases")}</h2>
  <p>${t("Already looking at the CSV? Choose the column and paste the digits from a single cell. Each digit represents one interval.",
    "Vous avez le CSV sous les yeux ? Choisissez la colonne et collez les chiffres d’une seule cellule. Chaque chiffre correspond à un intervalle.")}</p>
  <noscript>${t("Enable JavaScript for the calculator, or use the key below.", "Activez JavaScript pour le calcul ou consultez la légende ci-dessous.")}</noscript>
  <div id="decoder" hidden>
   <label for="column">${t("Column in sleepmodel.csv", "Colonne de sleepmodel.csv")}</label>
   <select id="column" autocomplete="off">
    <option value="">${t("Choose a column", "Choisissez une colonne")}</option>
    <option value="300">sleep_phase_5_min · 5 min</option>
    <option value="30">sleep_phase_30_sec · 30 s</option>
   </select>
   <label for="codes">${t("One sequence of digits from 1 to 4", "Une suite de chiffres de 1 à 4")}</label>
   <textarea id="codes" inputmode="numeric" rows="2" spellcheck="false" autocomplete="off" autocorrect="off" aria-describedby="problem"></textarea>
   <button id="reset-codes">${t("Clear", "Effacer")}</button>
   <p id="problem" role="status"></p>
   <div id="sequence" hidden>
    <p>${t("Time covered", "Durée couverte")} <strong id="total-slots"></strong></p>
    <div id="strip" aria-hidden="true"></div>
    <label for="position">${t("Time from the first interval", "Temps depuis le premier intervalle")}</label>
    <input type="range" id="position" min="0" max="0" value="0" step="1" autocomplete="off">
    <p id="reading"></p>
    <div class="readings" id="durations"></div>
    <p class="note">${t(
      "This counts every digit, including awake time. Your ZIP has the timestamps needed to stop at wake-up. The last interval may be shorter.",
      "Ce calcul compte chaque chiffre, éveil compris. Le ZIP contient les horaires qui permettent de s’arrêter au lever. Le dernier intervalle peut être plus court.",
    )}</p>
   </div>
  </div>
  <p class="note">${t("Calculated here. The guide link never includes your entries.", "Calcul sur cet appareil. Le lien du guide exclut vos saisies.")}</p>
 </section>
</section>
${sharing}
<section class="steps">
 <h2>${t("How to export timed readings", "Exporter les relevés avec leurs horaires")}</h2>
 <ol>
  <li><h3>${t("Open your original export", "Ouvrez le fichier d’origine")}</h3>
   <p>${t(
    'Use your ZIP or <code>App Data/sleepmodel.csv</code>. The viewer opens the latest night with a timeline. Use the arrows beside the date to see other nights with the same series. To pick a specific date, choose it under the circle and select <b>Explore this night</b>.',
    'Utilisez le ZIP ou <code>App Data/sleepmodel.csv</code>. Le lecteur ouvre la dernière nuit avec un tracé. Les flèches à côté de la date parcourent les nuits qui ont la même série. Pour une date précise, choisissez-la sous le cercle puis touchez <b>Explorer cette nuit</b>.',
   )}</p>
   <a href="${viewer}#oura-export">${t("How to get the ZIP", "Comment obtenir le ZIP")} ${arrow}</a>
  </li>
  <li><h3>${t("Find the time", "Repérez l’heure")}</h3>
   <p>${t(
    'Choose <b>Awake times</b> if Oura recorded any. Pick a start time to find that stretch on the chart, or hover over a stage to see its start and end. Awake can include time before you fell asleep and after you woke up.',
    'Choisissez <b>Plages d’éveil</b> si Oura en a enregistré. Touchez une heure de début pour situer la plage ou survolez une phase pour lire son début et sa fin. L’éveil peut inclure le temps avant de vous endormir et après votre réveil.',
   )}</p>
  </li>
  <li><h3>${t("Choose what to save", "Choisissez les relevés à garder")}</h3>
   <p>${t(
    'Select <b>Heart rate</b>, <b>HRV</b> or <b>Stages</b>, then <b>Download CSV</b>. The stage file includes every stage recorded for this night, even if you filtered the table. These private files contain dates and individual readings.',
    'Choisissez <b>Pouls</b>, <b>VFC</b> ou <b>Phases</b>, puis <b>Télécharger le CSV</b>. Le fichier des phases inclut toutes celles de la nuit, même si vous avez filtré le tableau. Ces fichiers privés contiennent les dates et les relevés individuels.',
   )}</p>
  </li>
 </ol>
</section>
<section class="questions">
 <h2>${t("Reading the numbers", "Comprendre les chiffres")}</h2>
 <div>
  <details open>
   <summary>${t("What do 1, 2, 3 and 4 mean?", "Que signifient les chiffres 1, 2, 3 et 4 ?")}</summary>
   <p>${t(
    'The viewer reads <b>1</b> as deep sleep, <b>2</b> as light sleep, <b>3</b> as REM sleep and <b>4</b> as awake. For example, <code>4112</code> in <code>sleep_phase_5_min</code> represents 5 minutes awake, 10 minutes of deep sleep and 5 minutes of light sleep. In <code>sleep_phase_30_sec</code> the same digits cover just 2 minutes.',
    'Le lecteur interprète <b>1</b> comme du sommeil profond, <b>2</b> comme du sommeil léger, <b>3</b> comme du sommeil paradoxal et <b>4</b> comme de l’éveil. Par exemple, <code>4112</code> dans <code>sleep_phase_5_min</code> donne 5 minutes d’éveil, 10 de sommeil profond et 5 de sommeil léger. Dans <code>sleep_phase_30_sec</code>, la même suite couvre seulement 2 minutes.',
   )}</p>
  </details>
  <details id="stage-share">
   <summary>${t("What percentage of my sleep was deep or REM this month?", "Ce mois-ci, quelle part de mon sommeil était profonde ou paradoxale ?")}</summary>
   <p>${t(
    'Open <a href="' + viewer + '#sleep-trends">Trends</a> with your Oura ZIP. Set <b>From</b> and <b>To</b> to the start and end of the month. Choose <b>Deep sleep</b> or <b>REM sleep</b>. Above the chart you’ll see the average duration per night, the percentage of time asleep and the number of nights with a reading.',
    'Ouvrez <a href="' + viewer + '#sleep-trends">Tendances</a> avec votre ZIP Oura. Entrez le premier et le dernier jour du mois dans <b>Du</b> et <b>Au</b>. Choisissez <b>Sommeil profond</b> ou <b>Sommeil paradoxal</b>. Au-dessus de la courbe, vous verrez la durée moyenne par nuit, la part du sommeil en pourcentage et le nombre de nuits mesurées.',
   )}</p>
   <p>${t(
    'To compare deep and REM sleep, choose one on each chart and check <b>Use the same nights for both charts</b>. A night with either stage missing drops out of both percentages.',
    'Pour comparer le sommeil profond au sommeil paradoxal, choisissez une phase par courbe et cochez <b>Utiliser les mêmes nuits pour les deux courbes</b>. Si une phase manque, la nuit sort des deux calculs.',
   )}</p>
   <p>${t(
    'To check the result, choose the month in the <a href="' + viewer + '#spreadsheet">spreadsheet tool</a>. Keep <b>Time asleep</b>, <b>Deep sleep</b> and <b>REM sleep</b>. With the box unchecked, add up deep sleep in the XLSX, then divide by total time asleep on just the nights with a deep sleep reading. Keep measured zeros. Do the same for REM sleep using its own nights.',
    'Pour vérifier le résultat, choisissez le mois dans le <a href="' + viewer + '#spreadsheet">tableur</a>. Gardez <b>Sommeil</b>, <b>Sommeil profond</b> et <b>Sommeil paradoxal</b>. Si la case est décochée, additionnez dans le XLSX le sommeil profond, puis divisez par le sommeil total des seules nuits où le sommeil profond est mesuré. Gardez les zéros mesurés. Refaites le calcul sur les nuits où le sommeil paradoxal est mesuré.',
   )}</p>
   <p>${t(
    'For rows 2 through 8 with time asleep in B and deep sleep in C, format this result as a percentage.',
    'Pour les lignes 2 à 8, avec le sommeil en B et le sommeil profond en C, affichez le résultat en pourcentage.',
   )}</p>
   <p><code>${t('=SUM(C2:C8)/SUMIF(C2:C8,"&lt;&gt;",B2:B8)', '=SOMME(C2:C8)/SOMME.SI(C2:C8;"&lt;&gt;";B2:B8)')}</code></p>
   <p>${t(
    'Change all three 8s to the last row. For REM in D, use D instead of C both times. If there are no readings for a stage, its share is unknown.',
    'Remplacez les trois 8 par le numéro de la dernière ligne. Pour le sommeil paradoxal en D, remplacez chaque C par D. Sans aucun relevé pour une phase, sa part est inconnue.',
   )}</p>
   <p>${t(
    'With the box checked, keep the same dates in the XLSX and use this formula for deep sleep. For REM, replace only the first C2:C8 with D2:D8. You need at least one night with both readings.',
    'Si la case est cochée, gardez les mêmes dates dans le XLSX et utilisez cette formule pour le sommeil profond. Pour le sommeil paradoxal, remplacez seulement le premier C2:C8 par D2:D8. Il faut au moins une nuit avec les deux mesures.',
   )}</p>
   <p><code>${t('=SUMIFS(C2:C8,C2:C8,"&lt;&gt;",D2:D8,"&lt;&gt;")/SUMIFS(B2:B8,C2:C8,"&lt;&gt;",D2:D8,"&lt;&gt;")', '=SOMME.SI.ENS(C2:C8;C2:C8;"&lt;&gt;";D2:D8;"&lt;&gt;")/SOMME.SI.ENS(B2:B8;C2:C8;"&lt;&gt;";D2:D8;"&lt;&gt;")')}</code></p>
  </details>
  <details id="movement">
   <summary>${t("Can I see when the ring detected movement?", "Quand la bague a-t-elle détecté des mouvements ?")}</summary>
   <p>${t(
    'Choose <b>Movement</b> in <a href="' + viewer + '#overnight">one night</a> if your file has a complete <code>movement_30_sec</code> series. Then look up a time to see the movement code alongside the stage. The first interval is assumed to start at bedtime, so movement times are estimates. A movement code cannot tell you whether you were awake.',
    'Choisissez <b>Mouvements</b> dans le <a href="' + viewer + '#overnight">détail d’une nuit</a> si la série <code>movement_30_sec</code> est complète. Cherchez une heure pour voir le code de mouvement à côté de la phase. Les heures de mouvement sont estimées à partir du coucher, début supposé de la série. Un mouvement ne permet pas de savoir si vous étiez éveillé.',
   )}</p>
  </details>
  <details id="one-time">
   <summary>${t("What did Oura record at 2:25 am?", "Que dit ma bague à 2 h 25 du matin ?")}</summary>
   <p>${t(
    'On the chart, choose <b>Look up a time</b> and enter <b>0225</b>. Stage times are estimated from bedtime. You’ll see the stage and any nearby readings, up to one interval before and after, within 15 minutes. If the chart shows time since bedtime, 0225 means 2 hours and 25 minutes after bed.',
    'Sous le graphique, choisissez <b>Chercher une heure précise</b> et tapez <b>0225</b>. Les horaires des phases sont estimés depuis le coucher. Vous verrez la phase et les relevés proches, jusqu’à un intervalle avant et après, dans la limite de 15 minutes. Si le graphique indique une durée depuis le coucher, 0225 signifie 2 h 25 après le coucher.',
   )}</p>
  </details>
  <details>
   <summary>${t("Can I compare several nights at 3 a.m.?", "Puis-je comparer plusieurs nuits à 3 h du matin ?")}</summary>
   <p>${t(
    'Open <a href="' + viewer + '#sleep-stages">Compare sleep stages</a> with at least two nights of stage readings. Choose 7, 14 or 28 dates and <b>Local time</b>. Pick 03:00 if it falls in the displayed hours. To include nights with an unknown local time or a change in UTC offset, use <b>From bedtime</b>. The CSV includes the stages for all strips shown.',
    'Ouvrez <a href="' + viewer + '#sleep-stages">Comparer les phases</a> avec les phases d’au moins deux nuits. Choisissez 7, 14 ou 28 dates et <b>Heure locale</b>. Sélectionnez 03:00 si cette heure figure sur l’axe. Pour inclure les nuits sans heure locale connue ou avec changement de décalage UTC, choisissez <b>Depuis le coucher</b>. Le CSV contient les phases de toutes les bandes affichées.',
   )}</p>
  </details>
  <details>
   <summary>${t("Where do the rows before midnight belong?", "Où vont les relevés avant minuit ?")}</summary>
   <p>${t(
    'The <code>day</code> column uses Oura’s date for the whole night. Sort by <code>day</code> and <code>elapsed_seconds</code> to keep readings in order across midnight. The viewer leaves <code>local_time</code> empty when the clock is uncertain.',
    'La colonne <code>day</code> garde la date Oura pour toute la nuit. Triez par <code>day</code> puis par <code>elapsed_seconds</code> pour conserver l’ordre des relevés à minuit. La colonne <code>local_time</code> reste vide si l’heure est incertaine.',
   )}</p>
  </details>
  <details>
   <summary>${t("Why are some charts missing?", "Pourquoi certains tracés manquent-ils ?")}</summary>
   <p>${t(
    'A nightly total can’t tell you when a stage occurred. The chart needs a usable sequence and times in your original export. Averages alone can’t supply individual heart rate or HRV readings. Private HTML reports and spreadsheets of nightly totals omit these series.',
    'Un total par nuit ne donne pas l’heure d’une phase. Il faut une série et des horaires utilisables dans votre export d’origine. Une moyenne ne donne pas les relevés individuels de pouls ou de VFC. Les bilans HTML privés et les tableaux de totaux par nuit omettent ces séries.',
   )}</p>
  </details>
 </div>
</section>
`;
  return { title, description, main, imageAlt };
}
