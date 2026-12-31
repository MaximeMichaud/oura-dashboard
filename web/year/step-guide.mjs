export const stepPaths = { en: "oura-steps/", fr: "fr/pas-oura/" };

export function stepGuide({ t, viewer, arrow, sharing }) {
  const title = t("Oura Ring step totals by week, month and year",
    "Total des pas Oura Ring par semaine, par mois et par an");
  const description = t(
    "Add up a week of steps here or open your Oura ZIP for weekly, monthly and yearly totals. Check how many days counted and save a card or CSV. No upload or API key.",
    "Additionnez vos pas de la semaine ou ouvrez votre ZIP Oura pour les totaux par semaine, mois et année. Vérifiez les jours mesurés et gardez une carte ou un CSV.",
  );
  const imageAlt = t("Two shoe prints inside a ring on the Oura step counter.",
    "Deux empreintes de chaussures dans un cercle sur le compteur de pas Oura.");
  const names = t(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
    ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"]);
  const main = `<section class="hero">
 <div>
  <p class="eyebrow">Oura Ring · dailyactivity.csv</p>
  <h1>${t("How many steps <em>did I take?</em>", "Combien de pas <em>ai-je faits ?</em>")}</h1>
  <p class="lead">${t(
    "Open your Oura ZIP to see your total for each week, month, year and the whole file. Check how many days your ring recorded, even if you have no sleep data.",
    "Ouvrez votre ZIP Oura pour voir vos pas par semaine, par mois, par année et sur tout l’historique. Retrouvez le nombre de jours mesurés, même sans données de sommeil.",
  )}</p>
  <a id="convert" href="${viewer}#step-totals">${t("See my step totals", "Voir les totaux de pas")} ${arrow}</a>
  <p class="note">${t("Your file stays on this device. No installation or API key.",
    "Votre fichier reste sur cet appareil. Sans installation ni clé API.")}</p>
  <p><a href="${viewer}#oura-export">${t("How to get your ZIP", "Comment obtenir le ZIP")} ${arrow}</a></p>
 </div>
 <section class="calculator" aria-labelledby="week-title">
  <h2 id="week-title">${t("Add up a week of steps", "Mes pas de la semaine")}</h2>
  <p id="week-note">${t(
    "No ZIP yet? Enter daily steps or paste seven cells into the Monday field. Leave missing days blank. If you copy a week with no reading for Sunday, put a hyphen (-) in that cell. Zero counts as a recorded day.",
    "Sans ZIP, entrez vos pas ou collez sept cellules dans « Lundi ». Laissez les jours inconnus vides. Si vous copiez une semaine sans mesure le dimanche, mettez un tiret (-) dans cette case. Un zéro compte comme un jour mesuré.",
  )}</p>
  <noscript>${t("Enable JavaScript to use the calculator.", "Activez JavaScript pour faire le calcul.")}</noscript>
  <div id="week" hidden>
   <div id="week-days">
    ${names.map(day => `<label><span>${day}</span><input type="text" inputmode="numeric" autocomplete="off" autocorrect="off" spellcheck="false" aria-describedby="problem"></label>`).join("\n    ")}
    <button id="reset-week" type="button">${t("Clear", "Effacer")}</button>
   </div>
   <div role="status" aria-atomic="true">
    <p id="problem"></p>
    <div class="readings">
     <span>${t("Total steps", "Total des pas")}<strong id="week-total"></strong></span>
     <span>${t("Average per day", "Moyenne par jour")}<strong id="week-average"></strong></span>
    </div>
    <p id="week-count" class="note"></p>
   </div>
   <p class="note">${t("The average is rounded to the nearest step. The guide link opens an empty calculator.",
     "Moyenne arrondie au pas près. Le lien du guide ouvre une calculatrice vide.")}</p>
  </div>
 </section>
</section>
${sharing}
<section class="steps">
 <h2>${t("Find your steps for a month or year", "Retrouver les pas d’un mois ou d’une année")}</h2>
 <ol>
  <li><h3>${t("Choose your export", "Choisissez votre export")}</h3>
   <p>${t("Open the ZIP from Oura Membership Hub. If you already extracted it, select <code>dailyactivity.csv</code> from App Data. The reader needs the day and steps columns.",
     "Ouvrez le ZIP de l’Espace abonnement Oura. Si vous l’avez déjà décompressé, choisissez <code>dailyactivity.csv</code> dans App Data. Le lecteur utilise les colonnes day et steps.")}</p>
  </li>
  <li><h3>${t("Look at the days", "Vérifiez les jours")}</h3>
   <p>${t("Choose a year. If a month shows 25/31, its total and average cover 25 days. The reader adds up daily counts. Multiplying a rounded average by 31 could include days you never measured.",
     "Choisissez l’année. Si un mois affiche 25/31, le total et la moyenne portent sur 25 jours. Le lecteur additionne les pas relevés. Multiplier une moyenne arrondie par 31 risquerait de compter des jours sans mesure.")}</p>
  </li>
  <li><h3>${t("Keep a card or a CSV", "Gardez une carte ou un CSV")}</h3>
   <p>${t("Save the 12 months as CSV or preview a PNG for one month, one year or all years. All years covers the first to the last reading in the file. The image shows total steps, average per recorded day and days measured. Check it before sharing.",
     "Enregistrez les 12 mois en CSV ou affichez une carte PNG d’un mois, d’une année ou de toutes les années. Ce dernier choix va du premier au dernier relevé du fichier. La carte montre le total, la moyenne par jour mesuré et le nombre de jours mesurés. Vérifiez-la avant de la partager.")}</p>
  </li>
 </ol>
</section>
<section class="questions">
 <h2>${t("Checking your total", "Vérifier le total")}</h2>
 <div>
  <details open>
   <summary>${t("How can I check a specific week from my ZIP?", "Comment vérifier une semaine précise dans le ZIP ?")}</summary>
   <p>${t(
     'Open <strong>Weekly steps and daily counts</strong> in the step counter above. Choose a week to see all seven days, Monday through Sunday. The weekly CSV covers all years. For a different start day, open <a href="' + viewer + '#daily-csv">Daily scores and steps</a> with the same ZIP. Select Last 7 days or choose your own dates. Keep Steps checked to see the total, recorded days and average above the table. The shortcut ends on the latest date in the files, which can be incomplete.',
     'Ouvrez <strong>Pas par semaine et détail des 7 jours</strong> dans le compteur ci-dessus. Choisissez une semaine pour voir les sept jours, du lundi au dimanche. Le CSV des semaines couvre toutes les années. Pour commencer un autre jour, ouvrez <a href="' + viewer + '#daily-csv">Scores et pas par jour</a> avec le même ZIP. Choisissez les 7 derniers jours ou vos propres dates. Gardez la case Pas cochée pour voir le total, les jours mesurés et la moyenne au-dessus du tableau. Le raccourci se termine à la dernière date des fichiers, qui peut être incomplète.',
   )}</p>
  </details>
  <details>
   <summary>${t("What about missing days and zeros?", "Que deviennent les jours absents et les zéros ?")}</summary>
   <p>${t(
    "In the export, a date counts once. Conflicting counts and days with at least 24 hours of reported non-wear stay blank. Zero steps count when the file also reports some wear time. Open “Why are some step counts missing?” to check the dates. A blank alone cannot confirm a day without the ring. The last day can be incomplete.",
    "Dans l’export, chaque date compte une fois. Les mesures contradictoires et les jours avec au moins 24 h de non-port restent vides. Le lecteur garde un zéro si le fichier indique aussi que la bague a été portée. Ouvrez « Pourquoi manque-t-il des pas ? » pour vérifier les dates. Une case vide ne suffit pas à confirmer une journée sans bague. La dernière journée peut être incomplète.",
   )}</p>
  </details>
  <details>
   <summary>${t("Why does the sleep report show different dates?", "Pourquoi les dates du bilan de sommeil diffèrent-elles ?")}</summary>
   <p>${t(
    "Activity totals use the date Oura wrote in the activity file. December 31 steps count in December. When comparing activity with the following sleep, the sleep report puts those same steps beside the night dated January 1.",
    "Le compteur utilise la date du fichier d’activité Oura. Les pas du 31 décembre comptent en décembre. Pour les comparer au sommeil qui suit, le bilan de sommeil les place sur la ligne de la nuit datée du 1er janvier.",
   )}</p>
  </details>
  <details>
   <summary>${t("Where can I find the numbers in the app?", "Où chercher les chiffres dans l’application ?")}</summary>
   <p>${t(
    'Check Activity for your daily steps. Oura documents <a href="https://support.ouraring.com/hc/en-us/articles/360025576833">step tracking</a> and <a href="https://support.ouraring.com/hc/en-us/articles/360055983614">Trends</a> for Gen2 and for newer rings with an active membership. You can still <a href="../oura-without-subscription/index.html">check what your ZIP contains</a> after a membership ends.',
    'Consultez la rubrique Activité pour les pas du jour. Oura indique que le <a href="https://support.ouraring.com/hc/fr/articles/360025576833">suivi des pas</a> et les <a href="https://support.ouraring.com/hc/fr/articles/360055983614">tendances</a> sont proposés avec la Gen2 et avec les bagues plus récentes sur abonnement actif. Après son expiration, vous pouvez encore <a href="../oura-sans-abonnement/index.html">vérifier le contenu du ZIP</a>.',
   )}</p>
  </details>
 </div>
</section>
`;
  return { title, description, main, imageAlt };
}
