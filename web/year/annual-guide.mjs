export const annualPaths = { en: "oura-year-in-review/", fr: "fr/bilan-annuel-oura/" };

export function annualGuide({ t, viewer, arrow, sharing }) {
  const title = t("Where is my Oura Year in Review? Find your sleep totals",
    "Où trouver mon bilan annuel Oura et mes heures de sommeil ?");
  const description = t(
    "Find Oura’s Yearly Report in the app. If it’s missing, use your export to count recorded nights, add up sleep by month and make a private year card.",
    "Retrouvez votre rapport annuel dans l’appli Oura. S’il manque, utilisez votre export pour compter vos nuits, additionner vos heures de sommeil et créer une carte.",
  );
  const imageAlt = t("A crescent moon inside a circle of twelve stars beside the words Your Oura year in sleep.",
    "Un croissant de lune entouré de douze étoiles à côté du titre Votre année de sommeil Oura.");
  const score = "https://support.ouraring.com/hc/" + t("en-us", "fr") + "/articles/360025589793";
  const reports = "https://support.ouraring.com/hc/" + t("en-us", "fr") + "/articles/360046061373";
  const main = `<section class="hero">
 <div>
  <p class="eyebrow">${t("Oura Ring · Yearly Report", "Oura Ring · Rapport annuel")}</p>
  <h1>${t("Where is my Oura <em>Year in Review?</em>", "Où est mon <em>bilan annuel Oura ?</em>")}</h1>
  <p class="lead">${t(
    'In the Oura app, open the menu at the top left of <b>Today</b>. Choose <b>Reports</b>, then <b>Yearly</b>. You can find the report there even if you dismissed the card in December.',
    'Dans l’appli Oura, ouvrez le menu en haut à gauche de l’onglet <b>Aujourd’hui</b>. Choisissez <b>Rapports</b>, puis <b>Annuel</b>. Vous y retrouverez le bilan même si vous avez fermé la carte en décembre.',
  )}</p>
  <a href="#missing">${t("Why is my report missing?", "Pourquoi mon rapport manque-t-il ?")}</a>
 </div>
 <div class="calculator">
  <h2>${t("How many hours did I sleep?", "Combien d’heures ai-je dormi ?")}</h2>
  <p>${t("Open your Oura ZIP or sleep CSV to see your total, average and night count for each month. Even one recorded night is enough to start.",
    "Ouvrez votre ZIP Oura ou votre CSV de sommeil pour voir le total, la moyenne et le nombre de nuits de chaque mois. Une seule nuit mesurée suffit.")}</p>
  <a id="convert" href="${viewer}#sleep-totals">${t("Add up my sleep", "Calculer mon total")} ${arrow}</a>
  <p class="note">${t("This independent viewer reads your file on your device. No upload, installation or API key.",
    "Ce lecteur indépendant lit votre fichier sur votre appareil. Aucun envoi, aucune installation ni clé API.")}</p>
 </div>
</section>
${sharing}
<section class="steps" id="missing">
 <h2>${t("Why can’t I see my Yearly Report?", "Pourquoi mon bilan n’apparaît-il pas ?")}</h2>
 <ol>
  <li><h3>${t("Check the date", "Vérifiez la date")}</h3>
   <p>${t('Oura shows yearly reports in December. Its <a href="' + reports + '">report guide</a> lists an October 1 cutoff for account activation. If you got your first ring for the holidays, you may have started too late for that year.',
     'Oura affiche les bilans en décembre. Son <a href="' + reports + '">guide des rapports</a> précise que le compte doit être activé avant le 1er octobre. Une première bague reçue aux fêtes arrive donc trop tard pour le bilan de cette année-là.')}</p></li>
  <li><h3>${t("Count recorded nights", "Comptez les nuits mesurées")}</h3>
   <p>${t('Oura asks for <b>more than 60 nights</b> of data that year. A month with no readings contributes nothing. The count in an older export stops at its last recorded night.',
     'Oura demande <b>plus de 60 nuits</b> de données dans l’année. Un mois sans relevé n’en ajoute aucune. Si vous ouvrez un ancien export, le décompte s’arrête à sa dernière nuit mesurée.')}</p></li>
  <li><h3>${t("Check your ring", "Vérifiez votre bague")}</h3>
   <p>${t('Reports are available on Gen2 and, with an active membership, Gen3 and newer rings. <a href="' + reports + '">Oura also warns</a> that a ring first linked to another account may miss the yearly report.',
     'Les rapports sont disponibles avec une Gen2 ou, avec un abonnement actif, une Gen3 ou une bague plus récente. <a href="https://support.ouraring.com/hc/en-us/articles/360046061373" hreflang="en">Oura signale aussi</a> qu’une bague liée d’abord à un autre compte peut être exclue du bilan annuel.')}</p></li>
 </ol>
</section>
<section class="questions">
 <h2>${t("Make your own sleep recap", "Créez votre bilan de sommeil")}</h2>
 <div>
  <details open>
   <summary>${t("Can I start without the ZIP?", "Puis-je commencer sans ZIP ?")}</summary>
   <p>${t(
     'If the app shows your sleep durations, <a href="' + viewer + '#enter-nights">enter your nights</a> by wake date. If Oura already sent your sleep to Health on iPhone, <a href="' + viewer + '#apple-health">open your Apple Health export</a> and choose Oura. A sleep score alone can’t tell you the duration.',
     'Si l’appli affiche vos durées de sommeil, <a href="' + viewer + '#enter-nights">saisissez vos nuits</a> à la date du réveil. Si Oura avait déjà transmis vos nuits à Santé sur iPhone, <a href="' + viewer + '#apple-health">ouvrez votre export Apple Santé</a> et choisissez Oura. Le score seul ne donne pas la durée.',
   )}</p>
   <p>${t('You can <a href="' + viewer + '#oura-export">request your ZIP from Oura</a>. Already saved an HTML report here? <a href="' + viewer + '#reopen">Reopen it in the current viewer</a>.',
     'Vous pouvez <a href="' + viewer + '#oura-export">demander votre ZIP à Oura</a>. Si vous avez déjà enregistré un bilan HTML ici, <a href="' + viewer + '#reopen">rouvrez-le dans le lecteur actuel</a>.')}</p>
  </details>
  <details>
   <summary>${t("What counts toward the total?", "Quelles nuits entrent dans le calcul ?")}</summary>
   <p>${t(
     'Open <b>Monthly totals</b> and choose <b>Report year</b>. For a list across years, choose <b>Monthly averages</b>. For an Oura ZIP, the viewer adds the longest main sleep on each date with a usable duration. Separate naps stay out. The average uses only recorded nights. Missing dates never count as zero.',
     'Ouvrez <b>Détail par mois</b>, puis choisissez l’<b>Année du bilan</b>. Pour voir tous les mois de toutes les années, choisissez <b>Moyennes mensuelles</b>. Pour un ZIP Oura, le lecteur retient le plus long sommeil principal de chaque date avec une durée utilisable. Il écarte les siestes distinctes. Seules les nuits mesurées comptent dans la moyenne. Une date vide ne vaut jamais zéro.',
   )}</p>
   <p>${t('To count nights that reached a duration of your choice, open the <a href="' + viewer + '#sleep-calendar">sleep calendar</a>.',
     'Pour compter les nuits qui atteignent une durée de votre choix, ouvrez le <a href="' + viewer + '#sleep-calendar">calendrier de sommeil</a>.')}</p>
  </details>
  <details id="missed-night">
   <summary>${t("Did one incomplete night change my average?", "Une nuit incomplète a-t-elle changé ma moyenne ?")}</summary>
   <p>${t(
     'If a night is missing entirely, it already stays out of the average. If the ring recorded only part of it, <a href="' + viewer + '#mark-nights">open the marking calendar</a>. Under <b>Change dates</b>, pick the year if your file spans more than one. Check the range and mark just that night using its date in the report.',
     'Une nuit sans relevé est déjà exclue de la moyenne. Si la bague a enregistré une partie de la nuit, <a href="' + viewer + '#mark-nights">ouvrez le calendrier des marques</a>. Sous <b>Changer les dates</b>, choisissez l’année si le fichier en couvre plusieurs. Vérifiez la période et marquez seulement la date de cette nuit dans le bilan.',
   )}</p>
   <p>${t(
     'Compare <b>All nights</b> with <b>Without marked nights</b>. You need at least one recorded night left. Nothing changes in Oura or your original report.',
     'Comparez <b>Toutes les nuits</b> à <b>Sans les nuits marquées</b>. Il doit rester au moins une nuit mesurée. Vos données Oura et le bilan d’origine restent intacts.',
   )}</p>
  </details>
  <details id="weekdays">
   <summary>${t("How much sleep do I get before Monday?", "Combien de temps est-ce que je dors du dimanche au lundi ?")}</summary>
   <p>${t(
     '<a href="' + viewer + '#sleep-by-weekday">See sleep by day of the week</a>. A Sunday night usually shows up on Monday. Check the date in your report. Each dot is one night and the white line is the median. Compare the counts too, especially if you wear your ring less often on weekends.',
     '<a href="' + viewer + '#sleep-by-weekday">Comparez les nuits par jour de la semaine</a>. La nuit du dimanche au lundi apparaît en général le lundi. Vérifiez la date du bilan. Chaque point représente une nuit et le trait blanc, la médiane. Comparez aussi le nombre de nuits, surtout si vous portez moins la bague la fin de semaine.',
   )}</p>
  </details>
  <details>
   <summary>${t("Did I sleep longer on the same dates last year?", "Ai-je dormi plus longtemps aux mêmes dates l’an dernier ?")}</summary>
   <p>${t(
     'Open a file covering two years to <a href="' + viewer + '#compare-years">compare the same dates</a>. If a night is missing from either year, it drops out of both medians. Check the years shown and the number of nights. You need five shared dates to see a difference.',
     'Ouvrez un fichier couvrant deux années pour <a href="' + viewer + '#compare-years">comparer les mêmes dates</a>. Une nuit absente d’une année est écartée des deux médianes. Vérifiez les années et le nombre de nuits. L’écart s’affiche à partir de cinq dates communes.',
   )}</p>
  </details>
  <details open>
   <summary>${t("Can I put sleep and steps on one card?", "Puis-je réunir sommeil et pas sur une carte ?")}</summary>
   <p>${t(
     'Open <a href="' + viewer + '#daily-csv">Daily scores and steps</a>. Check <b>Add nights</b> before opening your Oura ZIP. Pick a year, then choose <b>Preview my totals as a PNG</b>. You need two totals. You can also include active calories and triple crowns.',
     'Ouvrez <a href="' + viewer + '#daily-csv">Scores et pas par jour</a>. Cochez <b>Ajouter les nuits</b> avant d’ouvrir le ZIP Oura. Choisissez une année, puis <b>Aperçu de mes totaux en PNG</b>. Il faut deux totaux. Vous pouvez aussi inclure les calories actives et les triples couronnes.',
   )}</p>
   <p>${t("Each ring shows how many dates had readings. Check the dates and totals on the card before sharing it.", "Chaque anneau indique la part de dates avec des relevés. Vérifiez les dates et les totaux sur la carte avant de la partager.")}</p>
  </details>
  <details>
   <summary>${t("Can I check naps, steps and crowns with one ZIP?", "Puis-je voir mes siestes, mes pas et mes couronnes avec un seul ZIP ?")}</summary>
   <p>${t(
     'Check <b>Keep my ZIP in this tab</b> before opening your sleep report. In <b>Tools</b>, choose naps, steps or crowns, then <b>Use report ZIP</b>. Pick the same year in each tool.',
     'Cochez <b>Garder mon ZIP dans cet onglet</b> avant d’ouvrir votre bilan de sommeil. Dans <b>Outils</b>, choisissez les siestes, les pas ou les couronnes, puis <b>Utiliser le ZIP du bilan</b>. Choisissez la même année dans chaque outil.',
   )}</p>
  </details>
  <details id="best-scores">
   <summary>${t("When did I get my highest Oura Sleep Score?", "Quand ai-je obtenu mon meilleur score de sommeil Oura ?")}</summary>
   <p>${t('Open <a href="' + viewer + '#crowns">Scores and crowns</a> with your ZIP and choose <b>My highest scores</b>. Pick a date if several days tied. For a record across years, check <b>All years in these files</b>. Only days with a score in this export count.',
     'Ouvrez <a href="' + viewer + '#crowns">Scores et couronnes</a> avec votre ZIP puis choisissez <b>Mes meilleurs scores</b>. En cas d’égalité, choisissez une date. Pour rechercher un record sur plusieurs années, cochez <b>Toutes les années de ces fichiers</b>. Seuls les jours avec un score dans cet export comptent.')}</p>
  </details>
  <details>
   <summary>${t("How many Oura crowns did I earn?", "Combien de couronnes Oura ai-je obtenues ?")}</summary>
   <p>${t('Use your ZIP to <a href="' + viewer + '#crowns">count crowns by month</a> and find the dates with all three. Oura awards a <a href="' + score + '">crown for each score of 85 or higher</a>. Choose <b>Preview year card</b> to see crowns out of available scores in each category. You can also compare the three median scores by week or month. The viewer counts crowns by calendar year. Your Oura report can cover different dates.',
     'Ouvrez votre ZIP pour <a href="' + viewer + '#crowns">compter les couronnes par mois</a> et retrouver les jours où vous en avez obtenu trois. Oura attribue <a href="' + score + '">une couronne pour chaque score de 85 ou plus</a>. Choisissez <b>Aperçu de la carte annuelle</b> pour voir les couronnes obtenues sur le nombre de scores de chaque catégorie. Vous pouvez aussi comparer les trois scores médians par semaine ou par mois. Le lecteur compte les couronnes par année civile. Le rapport Oura peut couvrir d’autres dates.')}</p>
  </details>
  <details>
   <summary>${t("How many naps did I take this year?", "Combien de siestes ai-je faites cette année ?")}</summary>
   <p>${t('Open your ZIP or sleep CSV to <a href="' + viewer + '#naps">count naps by month and year</a>. For the combined time asleep, choose <b>Sleep including naps and split nights</b>. Check any dates set aside before using the subtotal. The card shows just the year and nap count. Short sleeps can include part of a split night, so the count may differ from Oura’s report.',
     'Ouvrez le ZIP ou le CSV de sommeil pour <a href="' + viewer + '#naps">compter vos siestes par mois et par an</a>. Pour additionner les durées, choisissez <b>Sommeil avec siestes et nuits fractionnées</b>. Vérifiez les dates écartées avant d’utiliser le sous-total. La carte montre seulement l’année et le nombre de siestes. Un sommeil court peut faire partie d’une nuit fractionnée. Le nombre de siestes peut donc différer du bilan Oura.')}</p>
  </details>
  <details>
   <summary>${t("Can I share the result without the dates?", "Puis-je partager le résultat sans les dates ?")}</summary>
   <p>${t(
     'Under <b>Monthly totals</b>, choose <b>Make a year card</b>. The PNG shows the year, count, total and average. With one night the total reveals its duration. Preview the image before sharing. Keep the ZIP and your private HTML report to yourself.',
     'Sous <b>Détail par mois</b>, choisissez <b>Créer ma carte annuelle</b>. L’image PNG montre l’année, le nombre de nuits, le total et la moyenne. Avec une seule nuit, le total révèle sa durée. Vérifiez l’image avant de la partager. Gardez le ZIP et le bilan HTML privés.',
   )}</p>
  </details>
 </div>
</section>
`;
  return { title, description, main, imageAlt };
}
