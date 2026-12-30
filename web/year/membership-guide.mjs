export const membershipPaths = { en: "oura-without-subscription/", fr: "fr/oura-sans-abonnement/" };

export function membershipGuide({ t, viewer, arrow, sharing }) {
  const title = t("Can I export my Oura Ring data without a subscription?",
    "Comment exporter mes données Oura Ring sans abonnement ?");
  const description = t(
    "Request an Oura ZIP after your membership ends. Check the last dates for sleep, HRV, scores and steps, then save a CSV or Excel file on your device.",
    "Demandez votre ZIP Oura après la fin de votre abonnement. Vérifiez les dates du sommeil, de la VFC, des scores et des pas avant de créer un fichier CSV ou Excel.",
  );
  const imageAlt = t("An open folder and a calendar beside the words Oura data without a subscription.",
    "Un dossier ouvert et un calendrier à côté du titre Vos données Oura sans abonnement.");
  const support = "https://support.ouraring.com/hc/" + t("en-us", "fr") + "/articles/";
  const exportHelp = support + "360025441594";
  const membership = support + "4409086524819";
  const api = support + "4415266939155";
  const hub = "https://membership.ouraring.com/";
  const main = `<section class="hero">
 <div>
  <p class="eyebrow">${t("Oura Ring export", "Export Oura Ring")}</p>
  <h1>${t("Your Oura data <em>without a subscription.</em>", "Vos données Oura <em>sans abonnement.</em>")}</h1>
  <p class="lead">${t(
    'Yes, you can <a href="' + exportHelp + '">request your data from Oura</a> after your membership ends. Oura doesn’t specify which details you’ll get for nights recorded after that date.',
    'Vous pouvez toujours <a href="' + exportHelp + '">demander vos données à Oura</a> après la fin de votre abonnement. Oura ne précise pas quelles mesures vous obtiendrez pour les nuits suivantes.',
  )}</p>
  <a href="#get-zip">${t("How do I get the ZIP?", "Comment obtenir le ZIP ?")}</a>
 </div>
 <div class="calculator">
  <h2>${t("Already have a ZIP?", "Vous avez déjà le ZIP ?")}</h2>
  <p>${t("See how far each measurement goes. Choose your first day without a membership to count readings from that day on.",
    "Repérez la dernière date de chaque mesure. Choisissez votre premier jour sans abonnement pour compter les jours avec des relevés depuis cette date.")}</p>
  <a id="convert" href="${viewer}#check-export">${t("Check my ZIP or CSVs", "Vérifier mon ZIP ou mes CSV")} ${arrow}</a>
  <p class="note">${t("The viewer checks up to four CSV files in your ZIP or App Data folder. Nothing is uploaded. No API key or installation required.",
    "Le lecteur vérifie jusqu’à quatre CSV du ZIP ou du dossier App Data sur votre appareil. Aucun envoi, aucune clé API ni installation.")}</p>
 </div>
</section>
${sharing}
<section class="steps" id="get-zip">
 <h2>${t("Where to find your export", "Où trouver votre export")}</h2>
 <ol>
  <li><h3>${t("Make a request", "Faire la demande")}</h3>
   <p>${t('Sign in to <a href="' + hub + '">Oura Membership Hub</a> with your Oura account. In the menu, choose <b>Export data</b>, then <b>Request your data</b>.',
     'Connectez-vous à l’<a href="' + hub + '">Espace abonnement</a> avec votre compte Oura. Dans le menu, choisissez <b>Exporter des données</b>, puis <b>Demander vos données</b>.')}</p></li>
  <li><h3>${t("Watch for the email", "Attendre le courriel")}</h3>
   <p>${t('Oura can take <a href="' + exportHelp + '">up to 10 days</a> to prepare the export. It emails the address on your account when the file is ready.',
     'La préparation peut prendre <a href="' + exportHelp + '">jusqu’à dix jours</a>. Oura vous prévient à l’adresse courriel de votre compte dès que le fichier est prêt.')}</p></li>
  <li><h3>${t("Save the ZIP", "Garder le ZIP")}</h3>
   <p>${t('Return to <a href="' + hub + '">Membership Hub</a> and select the export to download it. Keep the original ZIP private. Open it directly in the viewer.',
     'Retournez dans l’<a href="' + hub + '">Espace abonnement</a> et sélectionnez l’export pour le télécharger. Gardez le ZIP original privé. Ouvrez-le tel quel dans le lecteur.')}</p></li>
 </ol>
</section>
<section class="questions">
 <h2>${t("What can I get back?", "Que puis-je retrouver ?")}</h2>
 <div>
  <details open>
   <summary>${t("My sleep score is there, but where are my hours?", "J’ai mon score de sommeil. Où sont mes heures ?")}</summary>
   <p>${t(
     'A sleep score alone cannot tell you how long you slept. <b>View my nights</b> needs a main sleep with a duration in the sleep CSV, usually <code>sleepmodel.csv</code>. A night can have a duration even if its stages, heart rate or HRV are missing.',
     'Le score ne permet pas de calculer la durée du sommeil. <b>Voir mes nuits</b> demande un sommeil principal avec une durée dans le CSV des nuits, généralement <code>sleepmodel.csv</code>. La durée peut être présente même si les phases, le pouls ou la VFC manquent.',
   )}</p>
   <p>${t(
     'If the daily files contain scores or steps, <a href="' + viewer + '#daily-csv">save those dates to CSV or Excel</a> (beta). You can keep days without a sleep record. An empty cell means the viewer found no usable value.',
     'Si les fichiers quotidiens contiennent des scores ou des pas, <a href="' + viewer + '#daily-csv">exportez ces dates en CSV ou Excel</a> (bêta). Vous pouvez garder les jours sans nuit. Une case vide indique que le lecteur n’a trouvé aucune valeur utilisable.',
   )}</p>
  </details>
  <details>
   <summary>${t("What changes when my membership ends?", "Que se passe-t-il à la fin de mon abonnement ?")}</summary>
   <p>${t(
     'For Gen3 and newer rings, <a href="' + membership + '">Oura says</a> the app still shows your three daily scores for sleep, readiness and activity. It doesn’t say how far back you can browse them. The <a href="' + api + '">Oura API</a> needs an active membership for automatic updates. Gen2 doesn’t require a membership.',
     'À partir de la Gen3, <a href="' + membership + '">Oura indique</a> que l’application affiche encore les trois scores quotidiens de sommeil, de préparation et d’activité. Oura ne précise pas jusqu’où remonte cet affichage. Les mises à jour automatiques par l’<a href="' + api + '">API Oura</a> exigent un abonnement actif. La Gen2 ne nécessite aucun abonnement.',
   )}</p>
  </details>
  <details>
   <summary>${t("Does cancellation erase my history?", "La résiliation efface-t-elle mon historique ?")}</summary>
   <p>${t(
     'If you cancel a paid plan, you retain access until the end of the billing period. <a href="' + membership + '">Oura keeps your history</a> if you keep your account. You can access it again if you renew. An older ZIP only covers the dates in that copy.',
     'Si vous résiliez un abonnement payant, vous gardez votre accès jusqu’à la fin de la période facturée. <a href="' + membership + '">Oura conserve votre historique</a> tant que vous gardez votre compte. Vous le retrouverez en vous réabonnant. Un ancien ZIP s’arrête aux dates présentes dans cette copie.',
   )}</p>
  </details>
  <details>
   <summary>${t("What if the ZIP is missing recent nights?", "Et si les dernières nuits manquent dans le ZIP ?")}</summary>
   <p>${t(
     'Check the messages below the dates. They distinguish a missing file from one the viewer couldn’t read. The ZIP can’t tell you why a reading is missing. On iPhone, if Oura already sent those nights to Health, you can <a href="' + viewer + '#apple-health">open an Apple Health export</a> and select the Oura source.',
     'Consultez les messages sous les dates. Ils distinguent un fichier absent d’un fichier illisible. Le ZIP ne permet pas de savoir pourquoi une mesure manque. Sur iPhone, si Oura a déjà envoyé ces nuits à Santé, vous pouvez <a href="' + viewer + '#apple-health">ouvrir un export Apple Santé</a> et choisir la source Oura.',
   )}</p>
  </details>
 </div>
</section>
`;
  return { title, description, main, imageAlt };
}
