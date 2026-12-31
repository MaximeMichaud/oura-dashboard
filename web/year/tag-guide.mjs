export const tagPaths = { en: "oura-tags/", fr: "fr/tags-oura/" };

export function tagGuide({ t, viewer, arrow, sharing }) {
  const title = t("Find Oura tags by date and compare sleep", "Retrouver ses tags Oura par date et comparer ses nuits");
  const description = t(
    "Export Oura Ring tags to Excel or save one tag’s dates as CSV. Count days by month or compare nights after a tag. Your ZIP stays on your device.",
    "Exportez vos tags Oura vers Excel ou les dates d’un tag en CSV. Comptez les jours par mois ou comparez les nuits. Le ZIP reste sur votre appareil.",
  );
  const imageAlt = t(
    "A calendar with a tag and a crescent moon. Find your Oura tags by date.",
    "Un calendrier, une étiquette et un croissant de lune. Vos tags Oura par date.",
  );
  const main = `<section class="hero">
 <div>
  <p class="eyebrow">${t("Oura Ring · Tag history", "Oura Ring · Historique des tags")}</p>
  <h1>${t("When did I use <em>this tag?</em>", "Quand ai-je utilisé <em>ce tag ?</em>")}</h1>
  <p class="lead">${t(
    "Find tags by date in your Oura ZIP or tag files. See a tag’s dates by month, download them as CSV or save all your tags in Excel.",
    "Retrouvez vos tags par date dans le ZIP Oura ou les fichiers de tags. Consultez les dates d’un tag par mois, téléchargez-les en CSV ou enregistrez tous vos tags dans Excel.",
  )}</p>
  <a id="convert" href="${viewer}#tag-dates">${t("Find my tag dates", "Retrouver mes dates")} ${arrow}</a>
  <p class="note">${t("Beta · Your browser reads the file on your device.", "Bêta · Le navigateur lit le fichier sur votre appareil.")}</p>
 </div>
 <div class="calculator">
  <h2>${t("Do I sleep longer after an evening walk?", "Est-ce que je dors plus après une marche du soir ?")}</h2>
  <p>${t(
    "To compare nights, first check <b>Show my tags if I open an Oura ZIP</b>. Then choose your ZIP once for both nights and tags.",
    "Pour comparer vos nuits, cochez d’abord <b>Afficher mes tags si j’ouvre un ZIP Oura</b>. Choisissez ensuite votre ZIP une seule fois pour les nuits et les tags.",
  )}</p>
  <a id="compare-tags" href="${viewer}#mark-nights">${t("Compare nights by tag", "Comparer mes nuits par tag")} ${arrow}</a>
  <p class="note"><a href="${viewer}#oura-export">${t("How do I get the ZIP?", "Comment obtenir le ZIP ?")}</a></p>
 </div>
</section>
${sharing}
<section class="steps" id="night">
 <h2>${t("Which night goes with the tag?", "À quelle nuit associer le tag ?")}</h2>
 <ol>
  <li><h3>${t("Before bed", "Avant de dormir")}</h3>
   <p>${t(
    "You tagged a walk on <b>December 31, 2026</b> and Oura lists the night under <b>January 1, 2027</b>. Choose <b>Next day</b>.",
    "Vous avez marqué une marche le <b>31 décembre 2026</b>. Oura classe la nuit au <b>1er janvier 2027</b>. Choisissez <b>Lendemain</b>.",
   )}</p></li>
  <li><h3>${t("After midnight", "Après minuit")}</h3>
   <p>${t(
    "If the tag and the night both say <b>January 1</b>, choose <b>Same date</b>. Check the dates in the preview even when you remember the event as part of the previous evening.",
    "Si le tag et la nuit portent tous les deux la date du <b>1er janvier</b>, choisissez <b>Même date</b>. Vérifiez l’aperçu même si vous associez l’événement à la veille au soir.",
   )}</p></li>
  <li><h3>${t("Check the group", "Vérifiez le groupe")}</h3>
   <p>${t(
    "Open <b>Compare just this tag with my other nights</b> to see sleep, HRV and other readings side by side. Choose another tag to update the table. Your calendar stays as it was.",
    "Ouvrez <b>Comparer ce tag seul à mes autres nuits</b> pour voir le sommeil, la VFC et les autres mesures. Choisissez un autre tag pour actualiser le tableau. Votre calendrier reste intact.",
   )}</p>
   <p>${t(
    "To mark these nights on the calendar, check both columns of dates and choose <b>Add</b>. The calendar groups the new marks with any you already had.",
    "Pour marquer ces nuits dans le calendrier, vérifiez les deux colonnes de dates puis choisissez <b>Ajouter</b>. Le calendrier regroupe les nouvelles marques avec les précédentes.",
   )}</p></li>
 </ol>
</section>
<section class="questions">
 <h2>${t("Reading the results", "Lire les résultats")}</h2>
 <div>
  <details open>
   <summary>${t("How do I compare the next three nights?", "Comment comparer les trois nuits suivantes ?")}</summary>
   <p>${t(
    "For an evening walk on December 31, choose <b>Next day</b> and set <b>Consecutive nights</b> to <b>3</b>. Check January 1, 2 and 3 in the preview. If January 2 is missing, January 4 won’t take its place.",
    "Pour une marche le soir du 31 décembre, choisissez <b>Lendemain</b> et réglez <b>Nuits consécutives</b> sur <b>3</b>. Vérifiez les 1er, 2 et 3 janvier dans l’aperçu. Si le 2 manque, le 4 ne le remplace pas.",
   )}</p>
   <p>${t(
    "You can choose one to seven nights. The viewer groups all marked nights together. Two walks can point to the same night. Both walk dates appear on one row and the night counts once.",
    "Vous pouvez choisir entre une et sept nuits. Le lecteur regroupe toutes les nuits marquées. Si deux marches correspondent à la même nuit, leurs dates figurent sur une seule ligne et la nuit compte une fois.",
   )}</p>
  </details>
  <details open>
   <summary>${t("What does the difference mean?", "Que signifie l’écart ?")}</summary>
   <p>${t(
    "The viewer compares the median time asleep on marked nights with the median on other recorded nights. You need five nights in each group. The initial window covers up to 28 days. You can include your full sleep history in the preview.",
    "Le lecteur compare la durée médiane des nuits marquées à celle des autres nuits enregistrées. Il faut cinq nuits par groupe. La période initiale couvre jusqu’à 28 jours. Vous pouvez l’étendre à tout votre historique dans l’aperçu.",
   )}</p>
   <p>${t(
    "An unmarked night could follow a walk you forgot to tag. A difference between the groups can’t tell you whether the walk caused it.",
    "Vous pouvez avoir oublié de marquer une marche. Un écart entre les groupes ne permet pas d’en attribuer la cause à la marche.",
   )}</p>
  </details>
  <details>
   <summary>${t("How do I save all my Oura tags in Excel?", "Comment enregistrer tous mes tags Oura dans Excel ?")}
   <p>${t(
    "Open <b>Find my tag dates</b> and choose your ZIP. If you see two histories, choose one. Each can have dates the other lacks. Use <b>Change file</b> to check the other. Open <b>Excel · All tags in this history</b>, then <b>Save names and dates (XLSX)</b>.",
    "Ouvrez <b>Retrouver mes dates</b> et choisissez votre ZIP. Si vous voyez deux historiques, choisissez-en un. Les dates peuvent différer. Utilisez <b>Changer de fichier</b> pour vérifier l’autre. Ouvrez <b>Excel · Tous les tags de cet historique</b>, puis <b>Enregistrer les noms et les dates (XLSX)</b>.",
   )}</p>
   <p>${t(
    "Keep <code>oura-tags.xlsx</code> private. It includes all years and names, even when you filter the list. Filter <b>Date</b> to see every tag that started that day. Repeated tags appear once per date. The workbook leaves out comments, identifiers and sleep records.",
    "Gardez <code>oura-tags.xlsx</code> privé. Il contient toutes les années et tous les noms, même si vous filtrez la liste. Filtrez <b>Date</b> pour retrouver les tags qui ont commencé ce jour-là. Un même tag ne figure qu’une fois par date. Le classeur exclut les commentaires, les identifiants et les relevés de sommeil.",
   )}</p>
  </details>
  <details>
   <summary>${t("How do I export one tag to a spreadsheet?", "Comment exporter un tag vers un tableur ?")}</summary>
   <p>${t(
    "Below the calendar, download the CSV for the selected year or choose <b>All years</b>. The single <code>start_day</code> column lists each start date once, including dates without sleep. A walk on December 31 stays on December 31 even if you mark the next night.",
    "Sous le calendrier, téléchargez le CSV de l’année choisie ou sélectionnez <b>Toutes les années</b>. L’unique colonne <code>start_day</code> donne les dates de début distinctes, même sans nuit mesurée. Une marche du 31 décembre reste au 31 décembre même si vous marquez la nuit suivante.",
   )}</p>
   <p>${t(
    "For sleep after a tag, add your marks and open <b>Check the dates counted</b>. Choose one measure and download the comparison CSV. It shows marked and other nights, including missing readings. Both CSVs omit tag names and notes. Keep them private.",
    "Pour étudier le sommeil après un tag, ajoutez vos marques, puis ouvrez <b>Vérifier les dates comptées</b>. Choisissez une mesure et téléchargez le CSV de comparaison. Il indique les nuits marquées et les autres, même sans relevé. Les deux CSV omettent noms de tags et notes. Gardez-les privés.",
   )}</p>
  </details>
  <details>
   <summary>${t("Why is a date missing?", "Pourquoi manque-t-il une date ?")}</summary>
   <p>${t(
    "The viewer trims spaces at both ends of a custom name. It groups equivalent spellings of the same accented letter, but keeps <b>Café</b>, <b>café</b> and <b>Cafe</b> separate. It skips names over 160 UTF-16 units. Some emoji count as two or more.",
    "Le lecteur retire les espaces au début et à la fin des noms personnalisés. Il regroupe les écritures équivalentes d’une même lettre accentuée, mais distingue <b>Café</b>, <b>café</b> et <b>Cafe</b>. Il écarte les noms de plus de 160 unités UTF-16. Certains émojis comptent pour deux unités ou plus.",
   )}</p>
   <p>${t(
    "Only the start of an event counts. A trip that lasted a week may have just one start date. A date can appear in the tag history and still be outside the comparison window or have no recorded night.",
    "Seul le début d’un événement compte. Un voyage d’une semaine peut avoir une seule date de début. Une date peut figurer dans l’historique des tags et rester hors de la période de comparaison ou sans nuit mesurée.",
   )}</p>
   <p>${t(
    "If your ZIP offers both <b>tag.csv</b> and <b>enhancedtag.csv</b>, try each separately. For extracted files, choose <b>customtagtype.csv</b> with <b>tag.csv</b> to include custom names. Check the warnings for skipped records.",
    "Si le ZIP propose <b>tag.csv</b> et <b>enhancedtag.csv</b>, essayez chaque fichier séparément. Pour des fichiers extraits, choisissez <b>customtagtype.csv</b> avec <b>tag.csv</b> pour retrouver les noms personnalisés. Lisez les avis sur les lignes écartées.",
   )}</p>
  </details>
  <details>
   <summary>${t("What can I share?", "Que puis-je partager ?")}</summary>
   <p>${t(
    "The guide link opens this page without your data. The optional comparison card shows counts, medians and the difference. It leaves out dates and tag names. Check the preview first. Keep your Oura ZIP and HTML report private.",
    "Le lien du guide ouvre cette page sans vos données. La carte de comparaison montre les effectifs, les médianes et l’écart. Elle omet les dates et les noms des tags. Vérifiez l’aperçu avant de la partager. Gardez le ZIP et le bilan HTML pour vous.",
   )}</p>
  </details>
 </div>
</section>`;
  return { title, description, main, imageAlt };
}
