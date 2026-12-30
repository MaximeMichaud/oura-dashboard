// Match only the menu labels and public vocabulary, never the open report.
// Include export column names for people coming from a spreadsheet.
export const ToolSearch = (() => {
  const terms = {
    viewer: "annual year bilan annuel",
    enter: "manual by hand without a file no zip saisir entrer nuits manuel sans fichier",
    reopen: "saved backup ouvrir enregistré sauvegarde",
    export: "download membership hub file data télécharger demander trouver données fichier",
    coverage: "verify contents contains dates files missing contenu contient fichiers manquants",
    apple: "xml iphone",
    offline: "offline without internet save html enregistrer hors ligne sans connexion",
    sync: "docker setup install self host sync synchronize ring api serveur installer synchroniser synchronisation bague",
    share: "qr code public link copy partager recommander copier lien",
    totals: "sleep duration slept hours month year total_sleep_duration totaux heures dormi durée sommeil année",
    naps: "late_nap month year",
    timing: "bedtime time bed wake up hours heure coucher couche lever réveil",
    calendar: "goal streak hours seven 7 objectif nuits heures sept série",
    night: "overnight heart rate pulse hrv bpm stages rem pouls fréquence rythme cardiaque vfc phases",
    stages: "sleep sommeil compare rem deep comparer profond paradoxal hypnogramme",
    table: "tableau nights by date nuits par date",
    dates: "dates weeks two comparer semaines",
    marks: "tags tag.csv enhancedtag.csv labels étiquettes marquer plusieurs",
    tags: "often counts use tag.csv enhancedtag.csv customtagtype.csv étiquettes retrouver fois",
    trends: "sleep charts graphs graph plots trend hrv vfc steps pas bedtime wake coucher lever sommeil graphiques courbes évolution évolue active calories actives kcal",
    measures: "correlations pearson spearman hrv vfc steps pas active calories actives kcal activity burn sleep sommeil vs metrics two comparer",
    source: "apple watch garmin connect compare comparer montre ring bague",
    sheet: "nights nuits spreadsheet xlsx tableur hrv vfc",
    healthsheet: "spreadsheet xlsx tableur",
    days: "excel xlsx csv readiness activity préparation activité",
    pulse: "heartrate.csv bpm pulse pouls export exporter",
    steps: "dailyactivity.csv total month year annual année",
    crowns: "triple triples 85 scores daily sleep readiness activity sommeil préparation activité monthly yearly mois an historique",
    log: "pdf nights nuits",
    poster: "png image poster affiche",
    save: "save private html report enregistrer bilan privé sauvegarde",
    method: "method calculations méthode calculs",
    tagguide: "tag days dates guide habits habitudes",
    seconds: "total_sleep_duration",
    stamp: "utc time local date zone fuseau horaire timestamp heartrate.csv locale",
    timeline: "sleep_phase_5_min stages codes deep rem profond paradoxal",
    goal: "sleep need besoin sommeil",
    week: "weekly",
    watch: "compare comparer montre",
    garmin: "connect compare comparer semaine week",
    healthguide: "apple",
    membership: "membership adhésion cancel annuler",
    desktop: "desktop browser navigateur",
  };

  const words = text => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .replaceAll("œ", "oe").match(/[\p{L}\p{N}]+/gu) || [];
  const months = new Set(words(
    "janvier février mars avril mai juin juillet août septembre octobre novembre décembre " +
    "january february march april may june july august september october november december"
  ));
  const filler = new Set(words(
    "oura a an at and as between by do did for from go has have how i in is it many my of on per the this to what when where with " +
    "ai au aux avec ce cette combien comment d dans de des du en entre et j je l la le les ma me mes mon nombre ou par quelle que sur un une"
  ));
  const index = new WeakMap();
  // Prefer the dedicated tool over one that also mentions a common term.
  const focus = {
    steps: "steps pas",
    source: "garmin",
    trends: "hrv vfc",
    stages: "stages phases",
    tags: "use often",
    seconds: "total_sleep_duration",
    goal: "goal objectif",
    annual: "annual annuel",
  };

  function add(item, english, french, group) {
    const label = words([item.textContent, english, french].join(" "));
    const other = words([group, terms[item.dataset.tool]].join(" "));
    index.set(item, { label, other, primary: words(focus[item.dataset.tool] || "") });
  }

  // One missing, extra, substituted or transposed letter in a longer word.
  // Never guess filenames, column names or numbers.
  function close(word, token) {
    if (word.length < 5 || Math.abs(word.length - token.length) > 1) return false;
    let i = 0;
    while (i < token.length && word[i] === token[i]) i++;
    if (word.length > token.length) return word.slice(i + 1) === token.slice(i);
    if (word.length < token.length) return word.slice(i) === token.slice(i + 1);
    return word.slice(i + 1) === token.slice(i + 1) ||
      (word[i] === token[i + 1] && word[i + 1] === token[i] && word.slice(i + 2) === token.slice(i + 2));
  }

  function score(item, tokens, fuzzy) {
    const { label, other, primary } = index.get(item);
    let points = 0, corrections = 0;
    for (const token of tokens) {
      if (primary.includes(token)) points += 5;
      else if (label.includes(token)) points += 4;
      else if (other.includes(token)) points += 3;
      else if (label.some(w => w.startsWith(token))) points += 2;
      else if (other.some(w => w.startsWith(token))) points++;
      else if (fuzzy && token.length >= 4 && !corrections &&
          (label.some(w => close(w, token)) || other.some(w => close(w, token)))) corrections++;
      else return -1;
    }
    return points;
  }

  // Rank groups and their links in the same order for touch and keyboard.
  // Start from the original order so ties never depend on earlier keystrokes.
  function groups(list) {
    return [...list.children].map(section => ({ section, items: [...section.querySelectorAll("[data-tool]")] }));
  }

  function search(list, original, query) {
    const tokens = words(query).filter(word => !filler.has(word)).map(word => months.has(word) ? "mois" : word);
    const rank = fuzzy => original.map(({ section, items }) => {
      const rows = items.map(item => ({ item, points: query && !tokens.length ? -1 : score(item, tokens, fuzzy) }))
        .sort((a, b) => b.points - a.points);
      return { section, rows, best: rows[0].points };
    }).sort((a, b) => b.best - a.best);
    let ranked = rank(false);
    const suggested = ranked[0]?.best < 0 && tokens.length > 0 && !/[._\d]/.test(query);
    if (suggested) ranked = rank(true);
    const matches = [];
    for (const { section, rows, best } of ranked) {
      section.hidden = best < 0;
      for (const { item, points } of rows) {
        item.hidden = points < 0;
        if (!item.hidden) matches.push(item);
        section.append(item);
      }
      list.append(section);
    }
    return { matches, suggested: suggested && matches.length > 0 };
  }

  return { add, groups, search };
})();
