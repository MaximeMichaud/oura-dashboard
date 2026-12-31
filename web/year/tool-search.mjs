// Match only the menu labels and public vocabulary, never the open report.
// Include export column names for people coming from a spreadsheet.
export const ToolSearch = (() => {
  const terms = {
    viewer: "annual year bilan annuel sleepmodel.csv sleep.csv",
    enter: "manual entry by hand without a file no zip yet waiting saisir entrer nuits manuel manuelle sans fichier attendre attends attendant",
    reopen: "saved backup ouvrir enregistré sauvegarde",
    export: "download request ask membership hub file data télécharger demander trouver données fichier",
    coverage: "verify contents contains dates files missing days getting started start first archive contenu contient fichiers manquants manque jours incomplet commencer débute unzipped extracted décompressé extrait",
    apple: "xml iphone",
    privacy: "privacy confidentialité",
    offline: "offline without internet save html enregistrer hors ligne sans connexion",
    sync: "docker setup install self host sync synchronize ring api server oauth grafana streamlit postgres automatic serveur installer synchroniser synchronisation automatique bague postgresql base",
    share: "qr code public link copy partager recommander copier lien",
    totals: "sleep duration slept hours month year total_sleep_duration totaux heures dormi dormies durée sommeil année",
    naps: "late_nap month year sleepmodel.csv sleep.csv nap sieste",
    timing: "bedtime time bed wake up hours heure coucher couche lever réveil cadran",
    calendar: "goal streak hours seven 7 objectif nuits heures sept série",
    night: "overnight heart rate pulse hrv bpm stages rem pouls fréquence rythme cardiaque cœur vfc phases",
    stages: "sleep sommeil compare rem deep comparer profond paradoxal hypnogramme",
    table: "tableau nights by date nuits par date",
    dates: "dates weeks two comparer semaines avant après before after vacation holiday vacances",
    marks: "tags tag.csv enhancedtag.csv labels étiquettes marquer plusieurs",
    tags: "often counts use tag.csv enhancedtag.csv customtagtype.csv étiquette étiquettes retrouver fois",
    trends: "sleep charts graphs graph plots trend yearly years années ans pluriannuel pluriannuelle hrv vfc avghr timeinbed steps pas bedtime wake coucher lever sommeil graphiques courbes évolution évolue active calories actives kcal weekend weekends weekdays week-end semaine samedi dimanche saturday sunday",
    measures: "correlation correlations pearson spearman hrv vfc steps pas active calories actives kcal activity burn sleep sommeil vs metrics two comparer",
    source: "apple watch garmin connect compare comparer montre ring bague connectée smartwatch di_connect folder sleepdata json",
    sheet: "nights nuits spreadsheet libreoffice calc xlsx tableur hrv vfc sleepmodel.csv sleep.csv",
    healthsheet: "spreadsheet xlsx tableur",
    days: "intervals.icu wellness restingHR avgSleepingHR sleepSecs excel xlsx csv readiness activity préparation activité dailysleep.csv dailyreadiness.csv dailyactivity.csv dailystress.csv dailyspo2.csv export exporter active calories actives kcal",
    pulse: "heartrate.csv bpm pulse pouls rythme export exporter",
    workouts: "workout.csv entraînement",
    steps: "dailyactivity.csv total count month year annual yearly année pedometer podomètre",
    crowns: "triple triples 85 scores daily sleep readiness activity sommeil préparation activité monthly yearly mois an historique week weekly month semaine hebdomadaires mensuels",
    log: "pdf nights nuits paper papier",
    poster: "png image poster affiche",
    save: "save private html report enregistrer bilan privé sauvegarde",
    method: "method calculations méthode calculs",
    tagguide: "tag days dates guide habits habitudes",
    seconds: "total_sleep_duration seconds secondes minutes hh mm",
    files: "columns units dictionary filenames headers definitions colonnes unités dictionnaire noms en-têtes définitions",
    stamp: "utc time local date zone fuseau horaire timestamp heartrate.csv locale",
    timeline: "sleep_phase_5_min stages codes deep rem profond paradoxal",
    goal: "sleep need besoin sommeil",
    week: "weekly",
    watch: "compare comparer montre",
    garmin: "connect compare comparer semaine week",
    healthguide: "apple",
    annual: "wrapped review récapitulatif",
    membership: "membership subscription adhésion cancel annuler résiliation résilié no",
    desktop: "desktop browser navigateur trends.csv",
  };

  const words = text => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .replaceAll("œ", "oe").match(/[\p{L}\p{N}]+/gu) || [];
  const months = new Set(words(
    "janvier février mars avril mai juin juillet août septembre octobre novembre décembre " +
    "january february march april may june july august september october november december"
  ));
  const filler = new Set(words(
    "oura a an at and as between by do did for from go has have how i in is it many my of on per the this to what when where with " +
    "can could does get had much please see show take taken took want was were which would you " +
    "ai au aux avec ce cette combien comment d dans de des du en entre et j je l la le les ma me mes mon nombre ou par quelle que sur un une " +
    "afficher c est fait moi peux puis quel quelles quels t voir voudrais"
  ));
  const index = new WeakMap();
  // Prefer the dedicated tool over one that also mentions a common term.
  const focus = {
    steps: "steps step pas dailyactivity",
    calendar: "hour hours heures",
    sheet: "excel csv libreoffice",
    dates: "compare comparer",
    days: "dailysleep dailyreadiness score readiness préparation",
    viewer: "sleepmodel",
    pulse: "heartrate",
    workouts: "workout entraînement",
    source: "garmin",
    trends: "hrv vfc",
    stages: "stages phases",
    tags: "use often tag enhancedtag customtagtype étiquette étiquettes",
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
    return (token.length > 5 && word.slice(i + 1) === token.slice(i + 1)) ||
      (word[i] === token[i + 1] && word[i + 1] === token[i] && word.slice(i + 2) === token.slice(i + 2));
  }

  // One of these terms can identify a tool even when the rest of a sentence
  // is unfamiliar. Avoid broad words such as "sleep", "pas" or "code".
  const subjects = new Set(words(
    "sieste siestes nap naps couronnes crowns steps hrv vfc hypnogramme hypnogram " +
    "phases stages bedtime coucher réveil wakeup deep paradoxal rem bpm pouls heartrate " +
    "readiness préparation streak calendrier calendar étiquette étiquettes tag tags " +
    "correlation correlations pearson spearman graphique graphiques courbe courbes trends tendances " +
    "excel xlsx spreadsheet tableur pdf garmin docker grafana oauth streamlit " +
    "attends attendant waiting vacances vacation holiday incomplet " +
    "archive serveur server libreoffice papier paper iphone récapitulatif"
  ));

  function score(item, tokens, mode) {
    const { label, other, primary } = index.get(item);
    let points = 0, corrections = 0, exact = 0, subject = false;
    for (const token of tokens) {
      if (primary.includes(token) || label.includes(token) || other.includes(token)) {
        points += primary.includes(token) ? 5 : label.includes(token) ? 4 : 3;
        // The file format and a month alone cannot identify the requested data.
        if (mode !== "partial" || !isMonth(token) || tokens.some(w => /^(sleep|sommeil|nuits?|nights?|scores?|steps?)$/.test(w))) exact++;
        if (subjects.has(token)) subject = true;
      } else if (label.some(w => w.startsWith(token))) points += 2;
      else if (other.some(w => w.startsWith(token))) points++;
      else if (mode === "spelling" && token.length >= 4 && !corrections &&
          (label.some(w => close(w, token)) || other.some(w => close(w, token)))) corrections++;
      else if (mode !== "partial") return -1;
    }
    if (mode === "partial" && !subject && exact < 2) return -1;
    return points;
  }

  // Rank groups and their links in the same order for touch and keyboard.
  // Start from the original order so ties never depend on earlier keystrokes.
  function groups(list) {
    return [...list.children].map(section => ({ section, items: [...section.querySelectorAll("[data-tool]")] }));
  }

  // Match the whole expression before looking at individual words.
  // A heart rate and its variability lead to different views.
  function question(text) {
    return words(text).join(" ")
      .replace(/\b(?:total|nombre|combien|compteur) de pas\b/g, "steps")
      .replace(/\bplus d abonnement\b/g, "sans abonnement")
      .replace(/\b(?:heart rate variability|variabilite (?:de la frequence )?cardiaque)\b/g, "hrv")
      .replace(/\b(?:(?:average|avg) (?:nightly )?(?:heart rate|hr)(?: bpm)?|pouls moyen|frequence cardiaque moyenne)\b/g, "avghr")
      .replace(/\b(?:time (?:spent )?in bed|temps (?:passe )?au lit|duree au lit)\b/g, "timeinbed")
      .replace(/\b(?:feuilles? de calcul|google sheets?)\b/g, "spreadsheet")
      .replace(/\bpas encore (?:de |recu )?(?=(?:(?:mon|le|un) )?(?:fichier|zip)\b)/g, "sans ");
  }

  // Phrases help only after the regular search fails. They suggest an
  // available menu action, never a file operation or a prefilled search.
  function intent(text, opened) {
    const has = re => re.test(text);
    if (has(/\b(?:highest|best) (?:sleep |activity |readiness |oura )?scores?\b|\bmeilleurs? scores?\b|\bscores? (?:de (?:sommeil|preparation) |d activite )?(?:les? )?plus eleves?\b/))
      return "crowns";
    if (has(/\b(?:(?:all three|weekly|monthly|trois) scores|scores (?:each|by|per) (?:week|month)|scores (?:par|chaque) (?:mois|semaine))\b/))
      return "crowns";
    if (has(/\b(close|shut|leave|ferme|fermer|quitte|quitter)\b/) && has(/\b(browser|tab|onglet|navigateur)\b/))
      return opened ? "save" : "privacy";
    if (has(/\b(erase|wipe|delete|remove|efface|effacer|supprime|supprimer)\b/) &&
        has(/\b(everything|my data|my info|mes donnees|mes informations|tout|ce bilan)\b/)) return "privacy";
    if (has(/\b(uploaded anywhere|sent anywhere|quelqu un d autre peut (?:les )?voir|qui d autre peut voir)\b/))
      return "privacy";
    if (has(/^(?:tell|send|envoyer|recommander|faire connaitre)(?: (?:it|to|a|an|my|mon|ma|un|une))* (?:friends?|amie?s?|colleagues?|collegues?|coworkers?|sister|soeur|brother|frere|mother|mere|father|pere)$/) ||
        (has(/\b(friends?|amie?s?|colleagues?|collegues?|sister|soeur|brother|frere|mother|mere|father|pere)\b/) &&
          has(/\b(try it|try this|try the tool|l essayer|essaie|essayer cet outil)\b/))) return "share";
    if (has(/\bapp data (?:folder|directory)\b|\bdossier app data\b/) ||
        has(/\b(zip|archive|csvs?|oura)\b/) && has(/\b(unzipped|extracted|decompressee?s?|extraits?|extraite?s?)\b/)) return "coverage";
    if (has(/\b(nuits?|nights?|days?|jours?|zip|csv|archive)\b/) &&
        has(/\b(missing|gaps?|manque|manquent|manquantes?|manquants?|absentes?|trous?|illisible|unreadable)\b/)) return "coverage";
    if (has(/\b(tool|outil|lien|link)\b/) && has(/\b(send|share|show|montrer|partager|envoyer)\b/)) return "share";
    if (has(/\b(data|donnees|files?|fichiers?|informations?|nuits?|nights?|bilan|rapport|report)\b/) &&
        has(/\b(who (?:else )?can|can anyone|qui peut|internet|uploaded|transmises|envoyees|confidentialite|privacy|gardez|do you store|reste sur|stay on)\b/))
      return "privacy";

    // A specific output takes precedence over a general request for a file.
    if (has(/\b(oura totals|totaux oura)\b/) && has(/\b(share|partager|card|carte|image|png)\b/)) return "days";
    if (has(/\b(card|carte|image|png)\b/) &&
        [/\b(sleep|sommeil)\b/, /\b(steps|mes pas|les pas|pas et|de pas)\b/, /\b(crowns|couronnes)\b/,
          /\b(calories|kcal)\b/].filter(has).length >= 2) return "days";
    const report = has(/\b(bilan|rapport|report|html)\b/);
    if (report && has(/\b(save|back up|make a backup|enregistrer|sauvegarder|faire une sauvegarde|garder une copie)\b/)) return "save";
    if (has(/\b(backup|sauvegarde|saved report|bilan enregistre)\b/) ||
        (report && has(/\b(open|reopen|rouvrir|ouvrir)\b/))) return "reopen";
    if (has(/\b(print|printed|imprimer|impression|pdf)\b/) &&
        has(/\b(nuits?|sommeil|bilan|nights?|sleep|journal|log)\b/)) return "log";
    if (has(/\b(steps|pas|active calories|calories actives|kcal)\b/) &&
        has(/\b(for each day|each day|by day|daily|chaque jour|par jour|jour par jour)\b/)) return "days";
    if (has(/\b(heart rate|pouls|bpm|frequence cardiaque)\b/) && has(/\b(workout|entrainement|running|course|minute)\b/))
      return "pulse";
    if (has(/\b(tableur|excel|spreadsheet|sheets|feuille de calcul)\b/) &&
        has(/\b(nuits?|sommeil|nights?|sleep|download|telecharger)\b/)) return "sheet";
    if (has(/\b(siestes?|naps?)\b/) && has(/\b(temps|duree|heures?|hours?|time|minutes?|long|csv)\b/)) return "naps";

    if (has(/\b(oura|zip|export)\b/) && has(/\b(pas encore|toujours rien|not yet|hasn t|haven t|still waiting)\b/) &&
        has(/\b(received|arrived|recu|envoye|delivered|mail|email)\b/)) return "enter";
    if (has(/\b(no|without|sans|pas de|pas encore de)\s+(?:a |un )?(?:file|fichier|zip)\b/) ||
        has(/\b(by hand|a la main|manuellement|manually)\b/)) return "enter";
    if (has(/\b(data|donnees|export|file|fichier|zip)\b/) &&
        has(/\b(download|request|telecharger?|demander?|get my data out|get my (?:file|zip)|trouver|obtenir|recuperer)\b/)) return "export";
    if (has(/\b(zip|archive|export)\b/) && has(/\b(received|got|recu|recevoir|commence|commencer|start|maintenant|now)\b/))
      return "coverage";

    if (has(/\b(doctor|physician|medecin|docteur)\b/) &&
        has(/\b(print|printed|imprimer|impression|apporter|hand|bring|show|montrer)\b/)) return "log";
    const night = has(/\b(sleep|slept|sleeping|night|nights|dors|dormi|dormir|sommeil|nuits?|soirs?)\b/);
    const habit = has(/\b(coffee|caffeine|cafe|cafeine|alcohol|alcool|drinks?|wine|vin|dinner|diner|repas)\b/);
    if (habit && (night || report || has(/\b(jours|days|evenings?)\b/)) &&
        has(/\b(i|my|me|mes|je|j|ma|mon|apres|after|avant|before|tagged|note|tag|etiquette)\b/)) {
      if (has(/\b(tag|tagged|note|etiquette)\b/) && has(/\b(which|what|quels|quelles)\b/)) return "tags";
      return "marks";
    }
    if (has(/\b(time (?:spent )?in bed|temps (?:passe )?au lit|duree au lit)\b/) &&
        has(/\b(chart|graph|plot|sleep|asleep|graphique|courbe|sommeil|dormi)\b/)) return "trends";
    if (night && has(/\b(weekends?|week end|fins? de semaine|samedis?|dimanches?|saturdays?|sundays?)\b/)) return "trends";
    if (has(/\b(calories (brulees|burned|burnt)|burned calories)\b/)) return "trends";
    if (has(/\b(weekdays?|weekends?|week end|semaine|fin de semaine)\b/) &&
        has(/\b(bedtimes?|wake up|coucher|lever|reveil)\b/)) return "trends";
    if (has(/\b(contre|against|vs|versus|compared|compare|comparer|next to|than last|que l an dernier)\b/) &&
        has(/\b(years?|an|annees?|mois|months?|two weeks|deux semaines|ete|hiver|winter|summer|autumn|spring|printemps|automne)\b/)) return "dates";
    if (has(/\b(couche tard|leve tot|night owl|early bird)\b/) ||
        (has(/\b(heure|time|when|quand)\b/) && has(/\b(fall asleep|fell asleep|nod off|endors|endormir|endormissement)\b/))) return "timing";
    if (night && has(/\b(i|my|je|j|mes|mon|dors|dormi|slept)\b/) &&
        has(/\b(how long (do|did|am|have) i|how many hours|combien (d heures|de temps))\b/)) return "totals";
    if (has(/\b(sleep (long )?enough|enough sleep|dors assez|assez dormi)\b/)) return "calendar";
  }

  // Stage totals and the five-minute timeline are separate parts of an export.
  function stageMetric(text) {
    if (/\b(sommeil (?:lent )?profond|deep sleep)\b/.test(text)) return "deep";
    if (/\b(sommeil paradoxal|rem)\b/.test(text)) return "rem";
    if (/\b(sommeil leger|light sleep)\b/.test(text)) return "light";
    if (/\b(sommeil lent|core sleep)\b/.test(text)) return "core";
  }

  const stageWords = new Set(words(
    "percent percentage proportion share average averages sleep deep light core rem time asleep over last past " +
    "day days night nights week weeks weekly month months monthly year years " +
    "pourcentage part moyenne moyennes sommeil profond léger lent paradoxal temps jour jours nuit nuits semaine " +
    "semaines mois année années dernier derniers dernière dernières"
  ));

  function stageStatistic(query, text, tokens) {
    if (!query.includes("%") && !/\b(percent(?:age)?|pourcentage|proportion|part|averages?|moyennes?|share of)\b/.test(text) &&
        !text.endsWith(" share")) return;
    if (!tokens.every(w => stageWords.has(w))) return;
    return stageMetric(text.replace(/\bsleep (?:is|was) (deep|light|core)\b/, "$1 sleep"));
  }

  function stageDuration(text) {
    if (/\b(heures?|hours?|minutes?|duree|duration|long|much|temps|averages?|moyennes?)\b/.test(text)) return stageMetric(text);
  }

  const knownFiles = new Set(Object.values(terms).join(" ").match(/\w+\.csv/g));

  // A wake-up in the middle of a night is a stage, distinct from
  // the person's usual get-up time or the total minutes in each stage.
  function stageTimes(text) {
    if (/\b(why|pourquoi|alarm|alarme|baby|bebe|should|devrais?|normal|usually|habituel\w*|souvent|often|minutes?|duration|duree|combien|how (?:much|many|long)|average|moyenne|csv|export|exporter|pdf|excel|spreadsheet|tableur|card|carte|download|telecharger|years?|annees?)\b/.test(text)) return false;
    if (/\b(awake times?|night awakenings?|plages? d eveil|heures? d eveil|reveils? (?:nocturnes?|la nuit))\b/.test(text)) return true;
    const time = /\b(what time|when|times? of|quand|quelle heure|quel moment|horaires?)\b/.test(text);
    if (time && /\b(awake|eveillee?|reveillee?|sleep stages?|phases? (?:de |du )?sommeil|deep sleep|sommeil profond|rem|sommeil paradoxal)\b/.test(text)) return true;
    return /\b(wake up|woke up)\b.*\b(during the night|middle of the night|last night)\b/.test(text);
  }

  // The night chart locates each tied low or high. A daytime summary and
  // a trend of nightly minima do not give the time within a night.
  const pulseTimeWords = new Set(words(
    "time lowest highest minimum maximum resting heart rate hr pulse rhr last night overnight during sleep sleeping " +
    "its hit reach point heure moment quand pouls fréquence rythme cardiaque repos plus bas basse haut haute élevé élevée " +
    "minimale maximale minimal maximal était il elle été atteint nuit pendant sommeil nocturne"
  ));
  function pulseTime(text) {
    return /\b(time|when|heure|quand|moment)\b/.test(text) &&
      /\b(heart rate|pulse|hr|rhr|pouls|(?:frequence|rythme) cardiaque)\b/.test(text) &&
      /\b(lowest|highest|minim(?:um|ale?)|maxim(?:um|ale?)|plus (?:bas|basse|haute?|elevee?))\b/.test(text) &&
      words(text).every(word => filler.has(word) || pulseTimeWords.has(word));
  }

  // Match the names of the charts even when the open report lacks samples.
  // Falling back to individual words can turn “several nights” into Mark nights.
  function overnightChart(text, hasStages) {
    if (pulseTime(text)) return "night";
    if (/^(?:inside (?:a|one) night|explore (?:this|one|a) night|(?:night|nightly) details?|details? (?:for|of) (?:one|a|this) night|(?:details? (?:d une|de (?:la|cette))|explorer (?:cette|une|la)) nuit)$/.test(text)) return "night";
    if (/^(?:(?:compare )?(?:sleep )?stages (?:across|for|over) (?:(?:several|multiple) )?nights|(?:comparer (?:les )?)?phases (?:de |du )?(?:sommeil )?(?:(?:de|sur) )?plusieurs nuits)$/.test(text)) return "stages";
    if (/^(?:(?:my )?(?:sleep )?stages|(?:(?:mes|les) )?phases(?: (?:de|du) sommeil)?|hypnogram(?:me)?)$/.test(text)) return hasStages ? "night" : "stages";
  }

  // A clock time can point to a chart. Don't open it or transfer the time.
  function timedReading(query) {
    const rest = query.replace(/\b(?:[01]?\d|2[0-3])(?::[0-5]\d(?::[0-5]\d)?|\s*h\s*[0-5]\d)(?:\s*[ap]m)?\b/i, " ");
    if (rest === query || /[\d_:]|\.[\p{L}\p{N}]/u.test(rest)) return;
    const text = question(rest);
    if (/\b(should|normal|devrait|signifie|alarm|alarme)\b/.test(text)) return;
    if (/\b(hrv|vfc|stages?|phases?|awake|eveil|asleep|endormi|endormie)\b/.test(text)) return ["night"];
    if (!/\b(pouls|heart rate|frequence cardiaque|bpm)\b/.test(text)) return;
    if (/\b(workout|running|entrainement|course|journee|daytime)\b/.test(text)) return ["pulse"];
    return ["night", "pulse"];
  }

  // A year comparison matches month and day. A pair of custom ranges does not.
  // Suggest the comparison without taking dates or changing a report while typing.
  const yearWords = new Set(words(
    "year years yearly annual annually matching same matched shared dates date days nights common last previous this vs versus " +
    "annee annees an ans annuel annuelle precedentes precedente dernier derniere memes meme communs communes nuits jours " +
    "sommeil dormir dormi dors plus moins longtemps sleep sleeping slept longer less better more deux two " +
    "compare compares compared comparing comparison comparer comparaison entre contre than par rapport to over how much " +
    "hrv vfc avghr timeinbed coucher lever bedtime bed going tot tard earlier later " +
    "am elle il mieux pire meilleure basse haute passe passee higher lower worse"
  ));
  function compareYears(tokens, text) {
    if (!tokens.every(token => yearWords.has(token))) return false;
    if (/\b((?:same|matching|matched|shared) dates|memes dates|dates communes)\b/.test(text)) return true;
    const compare = /\b(vs|versus|contre|compare|comparer|comparaison|comparison|compared|comparing|year over year|par rapport|than|que l (?:an|annee) (?:derniere?|passee?|precedente?))\b/.test(text);
    if ((text.match(/\b20\d\d\b/g) ?? []).length === 2 && compare) return true;
    return (compare && /\b(years?|yearly|annual|ans?|annees?|annuelle?)\b/.test(text)) ||
      /^(?:(?:l|my|mon) )?(?:(?:last|previous) year|(?:annee|an) (?:precedente|derniere?))$/.test(text);
  }

  // Short requests for monthly or yearly averages refer to recorded sleep only.
  // Do not redirect questions about stages, HRV or general health here.
  const meanWords = new Set(words(
    "sleep asleep slept sleeping total time hours hour duration monthly months month annual yearly year years annuel annuelle annuelles " +
    "durée sommeil heures heure dormi dors nuits mois mensuel mensuelle mensuelles annee annees " +
    "average averages avg mean moyenne moyennes each every night nights chaque dernier derniere last current across multiple plusieurs"
  ));
  function meanPeriod(tokens) {
    if (!tokens.some(token => /^(averages?|avg|mean|moyennes?)$/.test(token)) ||
        !tokens.every(token => meanWords.has(token))) return;
    if (tokens.some(token => /^(monthly|months?|mensuel|mensuelles?|mois)$/.test(token))) return "month";
    if (tokens.some(token => /^(annual|yearly|years?|annuelles?|annuel|annees?)$/.test(token))) return "year";
  }

  // The spreadsheet shows totals across years without a download.
  // In French, "pas" may just be a negation. Look for a count or the
  // name of a measure, not "je ne dors pas" or "pas de sommeil".
  // Only the activity file can flag a full day of non-wear. A missing
  // step count alone says nothing about when someone wore the ring.
  const checkWords = new Set(words(
    "why are steps step counts count day days daily dates missing excluded invalid empty blank conflicts conflict " +
    "without no zero 0 non wear ring not gaps " +
    "pourquoi il manque manquant manquants jour jours pas sans aucun zéro conflit vide vides écartés port bague"
  ));
  function checkSteps(text, tokens) {
    if (!tokens.every(w => checkWords.has(w))) return false;
    if (/\bnon (?:wear|port)\b/.test(text)) return true;
    if (/\b(?:days?|jours?|dates?)\b/.test(text) &&
        /\b(?:(?:without|not wear) (?:my |the )?(?:oura )?ring|sans (?:ma |la )?bague)\b/.test(text)) return true;
    return /\b(?:steps?|pas)\b/.test(text) &&
      /\b(?:0|zero|missing|gaps|excluded|invalid|empty|blank|conflicts?|no steps|manque|manquants?|conflit|vides?|ecartes|sans (?:aucun )?pas)\b/.test(text);
  }

  const stepWeekWords = new Set(words(
    "week weeks weekly steps step count each every last daily days day total totals average sum csv export download " +
    "pas semaine semaines hebdo hebdomadaire hebdomadaires chaque dernière dernières " +
    "jour jours faits totaux moyenne somme exporter télécharger " +
    "all year years history across several whole since tout tous toute toutes année années historique plusieurs depuis"
  ));
  function weeklySteps(text, tokens) {
    return /\b(steps?|pas (?:par|chaque|cette|la|de|hebdo(?:madaire)?s?|semaine)|(?:mes|les|de|des|semaine|hebdo) pas)\b/.test(text) &&
      !/\b(en semaine|pas de semaine)\b/.test(text) &&
      tokens.every(w => stepWeekWords.has(w));
  }

  const activityWords = new Set(words(
    "compare comparer versus vs correlate correlation lien matter affect longer more better less after if " +
    "pas steps step count walk walking marche marcher plus davantage mieux si apres veille active actives calories kcal activity burn " +
    "sleep sleeping slept asleep sommeil dors dormir dormi deep profond paradoxal rem light leger hrv vfc " +
    "nuit nuits night nights jour jours day days daily that same"
  ));
  function activityPair(text, tokens) {
    if (!/\b(sleep|sleeping|slept|asleep|sommeil|dors|dormir|dormi|rem|hrv|vfc)\b/.test(text) ||
        !tokens.every(word => activityWords.has(word))) return;
    const steps = /\b(steps?|walk(?:ing)? more|(?:mes|les|de) pas|pas (?:et|vs|versus|par jour)|marcher? (?:plus|davantage))\b/.test(text);
    const burn = /\b(active calories|calories actives|activity burn|kcal)\b/.test(text);
    if (steps !== burn) return steps ? "steps" : "burn";
  }

  function sleepRange(query, text) {
    const other = query.replace(/\b(?:7|30) (?:days|(?:derniers )?jours)\b/gi, " ");
    if (/[\d_:]|\.[\p{L}\p{N}]/u.test(other)) return false;
    return /\b(sleep|slept|asleep|sommeil|dormi)\b/.test(text) &&
      /\b(total|cumule|average|mean|moyenne|how many hours|how long|combien d heures|combien de temps)\b/.test(text) &&
      /\b(entre|between|dates|range|period|periode|(?:7|30) (?:days|(?:derniers )?jours))\b/.test(text) &&
      !/\b(should|dois|doit|devrait|goal|objectif|compared?|comparer|vs|stages?|phases?|profond|deep|rem|leger|light|paradoxal|siestes?|naps?|vfc|hrv|pouls|heart|hr|scores?|pas|steps|bed|lit|pdf|print|imprimer|doctor|medecin|apnea|apnee|medication)\b/.test(text);
  }

  // Keep steps on their Oura date unless the question explicitly links a
  // night to the day before. In French, "pas" can also negate a sentence.
  const sheetWords = new Set(words(
    "csv xlsx excel spreadsheet tableur fichier file table export exporter convert convertir download telecharger save vers " +
    "steps step count pas marche sleep nuit nuits nights sommeil readiness preparation activity activite scores score hrv vfc " +
    "same date dates meme day days jour jours daily quotidien quotidiens every each chaque row ligne one sur toutes tous " +
    "zip including inclure together ensemble last previous before yesterday s veille avant precedent"
  ));
  function datedSheet(text, tokens) {
    if (!tokens.every(w => sheetWords.has(w) || isMonth(w))) return;
    if (!tokens.some(w => /^(csv|xlsx|excel|spreadsheet|tableur|export|exporter)$/.test(w)) &&
        !/\b(row per (day|date)|ligne par (jour|date))\b/.test(text)) return;
    const steps = tokens.includes("steps") || /\bstep count\b/.test(text) ||
      (tokens.includes("pas") && !/\b(n|ne|pas (?:de(?! la veille)|mon|mes))\b/.test(text));
    if (steps && /\b(sleep|sommeil|nuits?|nights?|hrv|vfc)\b/.test(text) &&
        /\b(previous day|day before|yesterday|veille|jour d avant|jour precedent)\b/.test(text))
      return "sheet";
    if (tokens.some(isMonth)) return;
    if (steps || /\b(readiness|preparation|activity score|score d activite)\b/.test(text)) return "days";
  }

  // One high per recorded score. A question about the scale is different.
  const highWords = new Set(words(
    "score scores sleep readiness activity best highest high peak personal ever record maximum all over time career " +
    "day date dates days year years reach reached hit got earn earned 100 s " +
    "sommeil préparation activité note notes meilleur meilleurs meilleure élevée élevé élevés haut haute " +
    "plus déjà atteint eu obtenu jour jours date dates année années quand ai tout toute historique"
  ));
  function highScores(text, tokens) {
    if (!tokens.every(w => highWords.has(w)) || /^record (my|a|the|this)\b/.test(text)) return false;
    if (tokens.includes("100") && !/\b(ever|when|hit|got|reach(?:ed)?|deja|quand|obtenu|atteint|eu)\b/.test(text)) return false;
    return /\b(scores?|readiness|preparation|note de sommeil)\b/.test(text) &&
      /\b(best|highest|peak|(?:all time|career) high|record|maximum|100|meilleure?s?|plus (?:haute?|elevee?s?))\b/.test(text);
  }

  // A month names a range inside these tools. Never apply a date from a query.
  const monthWords = new Set(words(
    "month monthly mois mensuel mensuelle seul seule dernier dernière précédent précédente uniquement seulement pour veux " +
    "one single specific selected just only data données log journal pdf print imprimer rapport report " +
    "timeinbed avghr deep profond light léger rem paradoxal"
  ));
  const isMonth = w => /^(mois|month|monthly|mensuel|mensuelle)$/.test(w);
  function monthFile(query, text, tokens) {
    // Read one complete YYYY-MM or MM/YYYY here only. Never treat part of
    // a date, filename or path as a calendar month.
    const period = query.replace(/(^|\s)(?:20\d\d-(?:0[1-9]|1[012])|(?:0[1-9]|1[012])\/20\d\d)(?=\s|[.,?!]?$)/, " month");
    if (period !== query) tokens = question(period).split(" ").filter(w => !filler.has(w));
    if (!tokens.some(isMonth) || !tokens.every(w => sheetWords.has(w) || monthWords.has(w)) ||
        /\b(ne|sans|pas (de (donnees|fichier|sommeil|nuits?|csv|zip)|mon|mes)|may i|by month|per month|par mois|every|each|chaque|previous day|day before|veille|yesterday)\b/.test(text)) return;
    const daily = tokens.some(w => /^(steps?|pas|scores?|readiness|preparation|activity|activite)$/.test(w));
    if (/\b(pdf|print|imprimer|sleep log|journal (?:du |de )?sommeil)\b/.test(text))
      return daily || tokens.includes("timeinbed") || tokens.includes("avghr") ? undefined : "log";
    if (!tokens.some(w => /^(csv|excel|xlsx|tableur|spreadsheet|export|exporter|download|telecharger)$/.test(w))) return;
    return daily ? "days" : "sheet";
  }

  // Workout history has its own file. Leave pulse, sleep and tag questions to their tools.
  const workoutWords = new Set(words(
    "workout workouts exercise exercises activities activity training entraînement entraînements activités activité sessions " +
    "run runs running outside outdoor indoor ride rides cycling cycle bike yoga swimming walk walks walking hiking " +
    "vélo couru courir courses course pied marche randonnée sport nage natation musculation séance séances sorties sortie " +
    "logged log recorded records history list find filter search look up check total count often times past last all " +
    "length time duration date dates days day long year years week month most recent csv export " +
    "liste chercher rechercher retrouver compter total historique quand fois durée temps dates date jours jour " +
    "tous toutes dernière dernier passées passés passée passé année années mois semaine ou pour depuis télécharge exporter"
  ));
  // A recurring weekday is different from a single date, an activity or a
  // request to export nights. Only match a whole question about this plot.
  const weekdayWords = new Set(words(
    "sleep asleep sleeping slept night nights time hour hours bed bedtime bedtimes wake up rest heart rate resting hrv avghr timeinbed " +
    "deep light rem pulse weekday week day days " +
    "or compare comparing different vs versus than long longer longest shorter shortest least most more less late later latest high higher " +
    "lower early earlier earliest better best worse worst am through each every across by patterns average median name " +
    "sommeil dors dormi dormir durée nuit nuits heure heures coucher couchers lever levers réveil réveils horaires profond " +
    "paradoxal léger pouls vfc fréquence cardiaque jour jours semaine médiane médianes moyenne " +
    "soir matin matins selon tous chaque comparer contre ceux celles sont plus moins " +
    "mieux longtemps courte courtes longues tard tôt tu il"
  ));
  function byWeekday(text, tokens) {
    if (/\b(this|ce (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))\b/.test(text)) return false;
    const day = /^(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?$/;
    if (!tokens.some(w => day.test(w)) &&
        !/\b(weekday|(?:days?|nights?) of (?:the )?week|jours? de (?:la )?semaine|(?:which|what) days?|quels? jours?|le jour ou)\b/.test(text))
      return false;
    return tokens.every(w => weekdayWords.has(w) || day.test(w)) &&
      /\b(sleep|sleeping|asleep|slept|nights?|bedtimes?|bed|wake up|get up|hrv|heart rate|pulse|sommeil|dors|dormi|dormir|nuits?|couchers?|levers?|reveils?|vfc|pouls|frequence cardiaque)\b/.test(text);
  }

  // A question about the nights after a workout is different from a
  // request for session details or for the pulse during the workout.
  const training = /\b(workouts?|work(?:ed|ing)? out|exercises?|training|runs?|running|yoga|rides?|bike|cycling|swim|swimming|hike|hiking|walks?|walking|sport|entrainements?|musculation|velo|natation|je cours|courir|couru|courses? a pied|randonnees?)\b/;
  const nightMeasure = /\b(sleep|slept|sleeping|bedtime|asleep|nights?|hrv|vfc|sommeil|nuits?|dors|dormi|couche|coucher)\b/;
  const afterWords = new Set(words(
    "after work worked working out go change changes affect affects worse strength hike swim " +
    "après changent influencent influence elle suis couché cours randonnées"
  ));
  function afterWorkout(text, tokens) {
    if (!training.test(text) || !nightMeasure.test(text)) return false;
    if (!tokens.every(w => weekdayWords.has(w) || workoutWords.has(w) || afterWords.has(w))) return false;
    const [subject, target] = text.split(/\b(?:affects?|influence(?:nt)?)\b/);
    if (target) return training.test(subject) && nightMeasure.test(target);
    const after = text.match(/\b(?:after|apres|on (?:the )?(?:days|nights)|les (?:jours|nuits))\b(.*)/);
    return after ? training.test(after[1]) : /\b(?:workout|exercise|training) days\b/.test(text);
  }

  // First distinguish a single night from an extreme over the whole year.
  const nightTerms = new Set(words(
    "date sleep asleep slept night nights s time hours long latest last most least recent longest shortest recorded duration total year " +
    "nuit nuits sommeil dors dormir dormi heures durée temps dernière plus moins longtemps longue longues courte courtes petite enregistrée mesurée récente année quand"
  ));
  const referenceWords = new Set(words(
    "hrv deep compare compared comparison vs versus against previous past 28 days usual typical baseline median history " +
    "vfc profond comparer compare comparaison rapport contre précédents 28 jours habitudes habituelle habituels médiane historique"
  ));
  function recordedNight(text) {
    // In French, "montre" is also the watch someone wants to compare.
    const rest = words(text.replace(/^montre moi /, "")).filter(word => !filler.has(word) && !nightTerms.has(word));
    if (/\b(?:last year|l an dernier|annee derniere)\b/.test(text)) return;
    if (!rest.length && /\b(?:(?:longest|shortest)(?: recorded)? (?:sleep|nights?)|sleep the (?:least|most)|the (?:least|most) sleep|plus (?:courtes?|longues?|petite) nuits?|nuits? (?:la|les) plus (?:courtes?|longues?)|dormi le (?:plus|moins)|le (?:plus|moins) dormi)\b/.test(text)) return "totals";
    if (rest.every(word => referenceWords.has(word)) &&
        /\b(?:(?:last|latest|most recent) (?:recorded )?(?:night|sleep|time asleep)|derniere nuit|nuit (?:derniere|la plus recente)|cette nuit)\b/.test(text))
      return "latest";
  }

  // “All sleep” can mean the whole history. Require separate episodes or
  // an explicit request to include naps before overriding a general tool.
  function combinedSleep(text) {
    if (/\b(why|causes?|should|normal|pourquoi|devrais|dois|apnea|apnee|stages?|phases?|scores?|hrv|vfc|workouts?|sport|apple|sante|garmin|watch|montres?|steps?|pas|compare|comparer|heart|pouls|goal|objectif|bedtime|tags?|diary|journal|without|sans|hors|except|excluding)\b/.test(text)) return false;
    return /\b(?:split (?:sleep|nights?)|(?:nuits?|sommeils?) (?:fractionnee?s?|coupees?)|(?:dormi|dormir|sommeil) en deux fois|sleep in two (?:parts|shifts))\b/.test(text) ||
      /\b(?:two|both|2|second|multiple|all(?: of)?(?: my)?) (?:(?:long|main) sleeps?|(?:recorded )?sleeps|sleep (?:periods|sessions))\b/.test(text) ||
      /\b(?:(?:deux|plusieurs|deuxieme|tous les) (?:long sleep|sommeils?)|sommeil (?:principal )?supplementaire|toutes (?:mes|les) periodes de sommeil)\b/.test(text) ||
      /\b(?:naps?|siestes?)\b/.test(text) && /\b(?:include|including|incluses?|comprises?|avec|with|total|sommeil|nights?|nuits?)\b/.test(text);
  }

  // A nightly maximum needs the original series. Avoid interpreting
  // questions about causes, targets or health as requests for a chart.
  // Compare actual times on a single axis. A weekly median can hide
  // large changes from night to night, and a duration cannot locate them.
  const scheduleWords = new Set(words(
    "sleep slept sleeping schedule times time bedtime bedtimes bed wake up waking nights night going " +
    "regularity irregularity regular irregular regularly consistent consistency same variability vary more am are " +
    "daily every always each day now lately recently over year years " +
    "sommeil dors dormir dormi horaires horaire heures heure coucher couche lève lever réveil nuit nuits jours " +
    "régularité régulier régulière réguliers régulières irrégulier irrégulière irréguliers irrégulières régulièrement " +
    "varie varient variabilité change changent même mêmes me se toujours plus est sont suis ils elles elle il " +
    "chaque avant maintenant récemment dernièrement année années autre qu"
  ));
  function scheduleTrend(text, tokens) {
    if (!tokens.length || !tokens.every(w => scheduleWords.has(w))) return false;
    if (/^(regularity|regularite)$/.test(text)) return true;
    return /\b(sleep(?:ing)?|slept|schedule|bedtimes?|bed|wak(?:e|ing)|sommeil|dors|dormir|dormi|horaires?|couche[rs]?|leve[rs]?|reveil)\b/.test(text) &&
      /\b((?:ir)?regular(?:ity|ly)?|consisten(?:t|cy)|variability|vary|same time|(?:ir)?reguli(?:ers?|eres?|erement)|regularite|varie(?:nt)?|variabilite|change(?:nt)?|memes? heures?)\b/.test(text);
  }

  // An explicit daytime pulse belongs to heartrate.csv. “Awake” on its
  // own may mean the sleep stage, and a morning pulse may mean waking up.
  const pulseWords = new Set(words(
    "awake daytime heart rate hr pulse bpm avghr readings samples while during over time " +
    "average avg mean median minimum maximum low high lowest highest graph history trend trends change changed " +
    "day days daily week weeks weekly month months monthly year years several across " +
    "diurne journée jour jours semaine semaines mois année années plusieurs " +
    "pouls fréquence rythme cardiaque relevés éveil éveillé éveillée quand suis pendant moyenne moyennes " +
    "médiane médianes quotidien quotidienne quotidiennes graphique courbe tendance tendances évolution historique"
  ));
  function daytimePulse(text, tokens) {
    return /\b(awake|daytime|diurne|journee|de jour|eveil|eveillee?)\b/.test(text) &&
      /\b(heart rate|hr|bpm|pulse|pouls|(?:frequence|rythme) cardiaque|releves awake)\b/.test(text) &&
      tokens.every(w => pulseWords.has(w));
  }

  const highWord = w => /^(?:max(?:imum|ima|imal|imale|imales)?|peaks?|pics?|highest|elevee|haute)$/.test(w);
  const hrvHistoryWords = new Set(words(
    "hrv vfc average avg mean averages nightly daily charts chart graph graphs trend trends history over past last beyond " +
    "moyenne moyennes nocturne courbe graphique historique tendance tendances évolution depuis pendant derniers dernières " +
    "day days week weeks month months year years jour jours semaine semaines mois an ans année années"
  ));
  // Suggest Trends without assuming the window ends today or on the last reading.
  function hrvHistory(text, tokens) {
    return tokens.some(w => w === "hrv" || w === "vfc") &&
      text.match(/\d+/g)?.length === 1 &&
      /\b[1-9]\d{0,2} (?:(?:derniers|dernieres) )?(?:days?|weeks?|months?|years?|jours?|semaines?|mois|ans?|annees?)\b/.test(text) &&
      tokens.every(w => /^\d+$/.test(w) || hrvHistoryWords.has(w) || highWord(w));
  }

  const peakWords = new Set(words(
    "hrv vfc avghr average avg mean moyenne moyennes compare comparer versus vs max maximum maxima maximal maximale maximales " +
    "highest peak peaks point points pic pics plus elevee haute hauts valeur valeurs readings samples releves " +
    "chart charts plot graph graphs trends trend history graphique graphiques evolution courbe courbes tendances tendance historique " +
    "night nights nightly daily each nuit nuits nocturne chaque jour jours mois weekly monthly yearly export exporter csv extract extraire view"
  ));
  function peakTrend(tokens) {
    return tokens.some(w => w === "hrv" || w === "vfc") &&
      tokens.some(highWord) &&
      tokens.every(w => peakWords.has(w));
  }

  // Daily averages and the daytime heart rate CSV do not include sleep samples.
  const sampleWords = new Set(words(
    "download export save extract csv utc time times timestamps timestamped readings samples data 5 minute minutes min " +
    "hrv heart rate variability pulse sleep sleeping stages overnight during multiple several across all night nights " +
    "telecharger exporter enregistrer extraire heure heures horodatage horodates donnees releves valeurs " +
    "vfc pouls frequence cardiaque variabilite sommeil phases nocturne nocturnes pendant plusieurs toutes nuit nuits"
  ));
  function sampleExport(tokens) {
    const some = pattern => tokens.some(w => pattern.test(w));
    return some(/^(csv|utc|export|download|extract|exporter|telecharger|extraire)$/) &&
      some(/^(hrv|vfc|stages|phases|rate|pulse|pouls|cardiaque)$/) &&
      some(/^(hrv|vfc|variability|variabilite|stages|phases|nocturnes?|overnight|sleep|sleeping|nights?|sommeil|nuits?)$/) &&
      some(/^(samples|readings|releves|valeurs|utc|times|timestamps?|horodatage|horodates|nocturnes?|overnight|sleep|sleeping|nights?|nuits?|sommeil|5)$/) &&
      tokens.every(w => sampleWords.has(w));
  }

  function minimumTrend(text) {
    const measure = /\b(?:(?:lowest|resting) (?:heart rate|hr|pulse)|rhr|pouls (?:minimum|au repos)|frequence cardiaque (?:minimale|au repos))\b/;
    const period = /\b(?:trends?|graphs?|charts?|plot|history|over time|tendances?|courbes?|graphiques?|evolution|historique|sur la duree)\b/;
    return measure.test(text) && period.test(text) && words(text.replace(measure, "").replace(period, ""))
      .every(w => filler.has(w) || /^(?:changed|change|nightly|nocturne|evolue)$/.test(w));
  }

  function workoutHistory(text) {
    if (!/\b(workouts?|exercises?|activities|entrainements?|activites|runs?|running|rides?|cycling|cycle|yoga|swimming|hiking|velo|couru|courir|courses? a pied|natation|musculation|randonnee|seances? de sport|nombre de seances)\b/.test(text))
      return false;
    return text.split(" ").every(w => filler.has(w) || months.has(w) || workoutWords.has(w) || /^20\d\d$/.test(w));
  }

  // A request to leave specific nights out of a calculation or a copy.
  function unmarked(text) {
    if (!/\b(nuits?|nights?)\b/.test(text) ||
        /\b(appli|app|account|mon compte|du compte|should|why|pourquoi|weekends?|week end|night shifts?|travail de nuit)\b/.test(text) ||
        /\b(siestes?|naps?|hrv|vfc|reveils?|les pas|mes pas|steps|ne pas ignorer)\b/.test(text)) return false;
    if (/\b(unmarked nights?|nuits? non marquees?|without (?:the )?marked nights?)\b/.test(text)) return true;
    const report = /\b(average|mean|stats|moyenne|sommeil|marquees?|marked|incomplete|mal enregistree|csv|excel|tableur|export|recalculate)\b/.test(text);
    if (report && /\b(retirer|retirant|enlever|remove|dropping|sauf|except|without (this|one|that|the)|sans (une|la|cette|les) nuits?)\b/.test(text)) return true;
    const exclude = /\b(exclure|excluant|ecarter|ignore|ignorer|ignoring|omettre|exclude|excluding|skip|omit|filter out|leave [a-z ]*nights? out)\b/.test(text) ||
      /\b(ne pas compter|ne comptais pas|ne tenant pas compte|(?:don t|do not) (?:count|include))\b/.test(text);
    return exclude && (report || /\b(une|deux|cette|mes|ma|des|ces|les) (?:dernieres? )?nuits?\b|\bla nuit ou\b/.test(text) ||
      /\b(a|my|this|that|one|the|last|exclude) (?:bad |short )?nights?\b/.test(text));
  }

  // Direct questions about Oura’s own recap to the guide. An annual
  // spreadsheet, an HTML report or a measurement has its own destination.
  const reviewWords = new Set(words(
    "year yearly annual report wrapped review recap summary s missing no not yet got received find see can didn haven t " +
    "app why hasn make create own alternative instead replace end sent available doesn appear ring " +
    "année annuel annuelle bilan rapport récap récapitulatif revue rétrospective reçu eu trouvé trouver manque manquant absent " +
    "appli application pourquoi créer faire propre remplacer fin équivalent bague envoyé disponible apparaît " +
    "pas n ne m toujours encore sans rien introuvable"
  ));
  function yearReview(text, tokens) {
    if (!tokens.every(word => reviewWords.has(word))) return false;
    // French “pas” can negate a request or mean steps. A second occurrence
    // can still be the measurement, as in “pas de bilan de mes pas”.
    if (tokens.includes("pas") && (
      /\b(?:mes|les|des|de|vos|nos|tes|ses) pas\b|\bpas .+\bpas\b/.test(text) ||
      !/\b(?:n ai pas|n apparait pas|ne m a pas|pas (?:de|mon|encore|recu|eu|trouve))\b/.test(text)
    )) return false;
    return /\bwrapped\b/.test(text) ||
      (/\b(?:annual|yearly|year|annuel|annuelle|annee|20\d\d)\b/.test(text) &&
       /\b(?:report|review|recap|summary|bilan|rapport|recapitulatif|revue|retrospective)\b/.test(text)) ||
      (/\boura\b/.test(text) && (/\b(?:recap|recapitulatif|retrospective|bilan)\b/.test(text) ||
        /\b(?:annee|year)\b/.test(text) && /\b(?:apparait|appear|missing|introuvable)\b/.test(text)));
  }

  // Use the same date and file rules as import. A filename in a sentence
  // is a clue, never permission to take the user straight to a tool.

  function search(list, original, query, csvName, available, hasStages) {
    const files = query.match(/[\p{L}\p{N}\p{M}._-]+\.csv\b/giu);
    let tokens, hint = false;
    if (files) {
      const name = files[0];
      const csv = /^heartrate_(0|[1-9]\d{0,2})\.csv$/i.test(name) ? "heartrate.csv" : csvName(name);
      const known = files.length === 1 && knownFiles.has(csv) && !/\.csv\.[\p{L}\p{N}]/iu.test(query);
      tokens = known ? words(csv) : [];
      hint = words(query.replace(name, "")).length > 0;
    } else {
      // Years never select dates or search private readings.
      tokens = [...new Set(question(query).split(" ").filter(word => word && !filler.has(word) && !/^20\d\d$/.test(word))
        .map(word => months.has(word) ? "mois" : word))];
      // Recognised numbers can suggest a tool but never set a value.
      const numbers = tokens.filter(word => /\d/.test(word));
      if (numbers.length === 1 && !/_|\.[\p{L}\p{N}]/u.test(query)) {
        const hours = /^(?:[1-9]|1\d|2[0-4])$/.test(numbers[0]);
        const goal = tokens.includes("goal") || tokens.includes("objectif");
        if (hours && goal && tokens.some(w => /^(?:hour|heure)s?$/.test(w))) {
          tokens = ["calendar"];
          hint = true;
        } else if (/^(?:(?:last|past) (?:30|90) days|(?:30|90) derniers jours)$/.test(tokens.join(" "))) {
          tokens = ["trends"];
          hint = true;
        } else if (numbers[0] === "85" && tokens.some(w => /^scores?$/.test(w))) {
          tokens = ["crowns"];
          hint = true;
        }
      }
    }
    const text = words(query).join(" ");
    if (tokens.length === 1 && tokens[0] === "iphone" && text !== "iphone") hint = true;
    const definition = /\b(?:what is (?:heart rate variability|hrv)|que (?:veut dire|signifie) (?:la )?(?:variabilite cardiaque|vfc))\b/.test(text);
    if (definition) tokens = [];
    const activity = !files && !definition && !/[\d_:]|\.[\p{L}\p{N}]/u.test(query) && activityPair(text, tokens);
    const week = /\b(weeks?|weekly|semaines?|hebdo(?:madaire)?s?)\b/.test(text);
    const weekly = week && !files && !/[\d_:]|\.[\p{L}\p{N}]/u.test(query.replace(/\b20\d\d\b/g, "")) && weeklySteps(text, tokens);
    const table = !weekly && !files && !/[_:]|\.[\p{L}\p{N}]/u.test(query);
    const twoExports = table && /\b(?:two|2|deux) (?:oura )?(?:exports?|zips?|archives?)\b/.test(text) &&
      /\b(?:compare|comparer|differences?|comparaison)\b/.test(text) && !/\b(?:apple|garmin|watch|montre|steps|pas|scores?|hrv|vfc|stress|workouts?|seances?|zip codes?)\b/.test(text);
    const stressWeek = table && tokens.some(w => /^(stress|recovery|recuperation)$/.test(w)) &&
      /\b(week(?:days?|ends?| ends?)|fins? de semaine|samedis?|dimanches?|saturdays?|sundays?|day type|type de jour)\b/.test(text) &&
      tokens.every(w => /^(stress|daytime|high|higher|recovery|record(?:ed)?|time|daily|day|type|average|more|plus|temps|dure|durees?|il|longtemps|moyenne|recuperation|jours?|weeks?|ends?|weekends?|weekdays?|semaine|fins?|saturdays?|sundays?|samedis?|dimanches?|vs|than|compar(?:e|er))$/.test(w));
    const dailyExtra = files ? tokens.includes("dailystress") || tokens.includes("dailyspo2")
      : /^(?:stress_high|recovery_high)(?:_seconds)?$|^spo2_(?:percentage|average_percent)$/i.test(query.trim()) ||
      stressWeek || table && tokens.some(w => /^(stress|recovery|recuperation|spo2|spo₂|oxygen|oxygene)$/.test(w)) &&
      tokens.every(w => /^(stress|daytime|time|high|recovery|restored|daily|day|duration|temps|durees?|eleve|recuperation|quotidien|jour|journee|spo2|spo₂|oxygen|blood|average|overnight|night|oxygene|sanguin|moyenne|nuit|export|exporter|download|telecharger|csv|excel|xlsx|spreadsheet|tableur|month|mois)$/.test(w));
    const temperature = /^temperature_deviation(?:_c)?$/i.test(query.trim()) ||
      table && tokens.includes("temperature") && tokens.every(w =>
        /^(temperature|deviation|body|skin|daily|day|export|download|csv|excel|xlsx|spreadsheet|ecart|corporelle|cutanee|quotidienne|jour|exporter|telecharger|tableur)$/.test(w));
    const stepChecks = /^non_wear_time$/i.test(query.trim()) || table && checkSteps(text, tokens);
    // A series across nights, not a stage chart within a single night.
    const sleepCurve = table && /\b(sleep|slept|sommeil|nuits)\b/.test(text) &&
      !/\b(one|une|cette|last) (nuit|night)\b/.test(text) && !/\d[-/.:]/.test(query) &&
      (/\d/.test(text)
        ? text.match(/\d+/g).length === 1 && /\b[1-9]\d{0,2} (derniers? )?(days|jours|months|mois)\b/.test(text)
        : /\b(chart|graph|plot|graphique|courbe|tracer|evolution|diagramme)\b/.test(text)) &&
      tokens.every(w => /^(graph|chart|line|plot|sleep|slept|nightly|night|each|every|duration|time|hours|over|past|days?|months|courbe|graphique|diagramme|tracer|sommeil|temps|durees?|heures|nuits?|apres|evolution|derniers?|jours?|mois|ligne|\d+)$/.test(w));
    const hrvSpan = table && !/\d[-/.:]/.test(query) && hrvHistory(text, tokens);
    const regularity = table && scheduleTrend(text, tokens);
    const daytime = table && daytimePulse(text, tokens);
    const review = table && yearReview(text, tokens);
    const highs = table && highScores(text, tokens);
    const month = table && monthFile(query, text, tokens);
    const dated = table && datedSheet(text, tokens);
    const needed = dated === "sheet" ? "steps" : activity;
    const stage = table && stageStatistic(query, text, tokens);
    const missingStage = stage && available && !available.includes(stage);
    const missingActivity = needed && available && !available.includes(needed);
    const rank = (mode, tool, alternate) => original.map(({ section, items }) => {
      const rows = items.map(item => {
        // “Pas” can negate a question. Two matches on “pas” and “semaine”
        // alone must not send a sleep question to the step counter.
        if (missingStage || missingActivity || (!tool && mode === "partial" && week && !weekly && item.dataset.tool === "steps")) return { item, points: -1 };
        // A few generic matches on “year” or “report” do not identify a destination.
        if (!tool && mode === "partial" && ["annual", "viewer", "latest"].includes(item.dataset.tool)) return { item, points: -1 };
        if (tool) {
          const key = item.dataset.tool;
          return { item, points: key === tool ? 2 : key === alternate ? 1 : -1 };
        }
        return { item, points: query && !tokens.length ? -1 : score(item, tokens, mode) };
      })
        .sort((a, b) => b.points - a.points);
      return { section, rows, best: rows[0].points };
    }).sort((a, b) => b.best - a.best);
    // These watches are supported through transcription, never direct import.
    const watchEntry = !files && !/_|\.[\p{L}\p{N}]/u.test(query) &&
      /\b(fitbit|galaxy watch|pixel watch|samsung (?:health|watch))\b/.test(text) &&
      (/^(?:my |ma |mon )?(?:fitbit|galaxy watch|pixel watch|samsung (?:health|watch))$/.test(text) ||
        /\b(vs|versus|compare|comparer|contre|sleep|asleep|sommeil|nuits?|nights?)\b/.test(text));
    const stageTime = !files && !watchEntry && !/[\d_:]|\.[\p{L}\p{N}]/u.test(query) && stageTimes(text);
    const samples = !files && !definition && !/[_:]|\.[\p{L}\p{N}]/u.test(query) && sampleExport(tokens);
    const movement = /^movement_30_sec$/i.test(query.trim()) || table &&
      (tokens.some(w => /^(movements?|mouvements?)$/.test(w)) ||
        tokens.some(w => /^(agitation|bouge|move)$/.test(w)) &&
        tokens.some(w => /^(night|nighttime|overnight|sleep|sleeping|nuits?|nocturnes?|sommeil)$/.test(w))) &&
      tokens.every(w => /^(movements?|mouvements?|move|bouge|agitation|night|nighttime|overnight|sleep|during|sleeping|time|nuits?|nocturnes?|sommeil|pendant|heure|csv|utc)$/.test(w));
    const chart = movement ? "night" : table && overnightChart(text, hasStages);
    const timed = daytime ? ["pulse"] : chart ? [chart] : stageTime || samples ? ["night"] : !files && !watchEntry && timedReading(query);
    const omit = !timed && !watchEntry && !files && !definition && !/[\d_:]/.test(query) && unmarked(text);
    const range = !timed && !watchEntry && !files && !definition && !omit && sleepRange(query, text);
    const mean = !files && !range && !definition && !/[\d_:]|\.[\p{L}\p{N}]/u.test(query) && meanPeriod(tokens);
    const years = !files && !definition && !mean && !range && !timed && !watchEntry &&
      !/_|\.[\p{L}\p{N}]/u.test(query) && compareYears(tokens, text);
    const monthPair = !files && !/[_:]|\.[\p{L}\p{N}]/u.test(query) && tokens.includes("mois") &&
      tokens.every(token => token === "mois" || yearWords.has(token)) &&
      text.split(" ").filter(word => months.has(word)).length === 2 &&
      /\b(vs|versus|compare|comparer|compared|contre|comparaison|comparison)\b/.test(text);
    const tag = w => /^(tags?|etiquettes?)$/.test(w);
    const file = w => /^(csv|excel|xlsx|spreadsheet|tableur|export|exporter|download|telecharger|history|historique)$/.test(w);
    const tagCsv = !files && !/[\d_:]|\.[\p{L}\p{N}]/u.test(query) && tokens.some(tag) && tokens.some(file) &&
      tokens.every(w => tag(w) || file(w) || /^(custom|personnalisees?|personnalises?|dates?|days?|jours?|start|debut|save|enregistrer|vers|all|names?|tout(es)?|tous|noms?|pour|fichier|cet)$/.test(w));
    const tagDays = !files && !/[\d_:]|\.[\p{L}\p{N}]/u.test(query) &&
      /\b(?:(?:which|what) (?:dates?|days?|evenings?)|quels? (?:jours?|soirs?)|quelles? dates?)\b/.test(text) &&
      /\b(?:tag|tagged|etiquette)\b/.test(text);
    const trained = !activity && !files && !definition && !/[\d_:]|\.[\p{L}\p{N}]/u.test(query) && afterWorkout(text, tokens);
    const workouts = !files && !/[_:]|\.[\p{L}\p{N}]/u.test(query) && workoutHistory(text);
    const combined = !files && !definition && !/[:_]|\.[\p{L}\p{N}]/u.test(query.replace(/\blong_sleep\b/gi, "")) &&
      !tokens.some(w => /\d/.test(w) && w !== "2") && combinedSleep(text);
    const oneNight = !combined && table && !definition && !/\d/.test(query.replace(/\b28\b/g, "")) && recordedNight(text);
    const picks = oneNight === "totals";
    const peak = !definition && (hrvSpan ? tokens.some(highWord)
      : !files && !/[\d_:]|\.[\p{L}\p{N}]/u.test(query) && peakTrend(tokens));
    const minimum = !files && !/[\d_:]|\.[\p{L}\p{N}]/u.test(query) && minimumTrend(text);
    const weekday = !files && !definition && !/[\d_:]|\.[\p{L}\p{N}]/u.test(query) && byWeekday(text, tokens);
    if (twoExports || stage || dailyExtra || temperature || review || highs || month || weekly || stepChecks || regularity || hrvSpan || timed || omit || range || mean || watchEntry || years || monthPair || sleepCurve || tagCsv || tagDays || activity || trained || workouts || peak || minimum || oneNight || combined || dated || weekday) hint = true;
    let ranked = twoExports ? rank("partial", "coverage") : stage || sleepCurve ? rank("partial", "trends")
      : dailyExtra || temperature ? rank("partial", "days")
      : review ? rank("partial", "annual") : highs ? rank("partial", "crowns") : month ? rank("partial", month) : weekly || stepChecks ? rank("partial", "steps") : omit || trained ? rank("partial", "marks") : watchEntry ? rank("partial", "source") : timed ? rank("all", ...timed) : range ? rank("partial", "sheet")
      : combined ? rank("partial", "naps")
      : oneNight ? rank("partial", oneNight)
      : mean ? rank("partial", "totals") : years ? rank("partial", "years")
      : minimum || peak || regularity || hrvSpan ? rank("partial", "trends")
      : workouts ? rank("partial", "workouts") : monthPair ? rank("partial", "dates") : tagCsv || tagDays ? rank("partial", "tags")
      : weekday ? rank("partial", "weekday") : dated ? rank("partial", dated) : activity ? rank("partial", "measures", "trends") : rank("all");
    const suggested = !stage && ranked[0]?.best < 0 && tokens.length > 0 &&
      !/_|\.[\p{L}\p{N}]/u.test(query) && !tokens.some(word => /\d/.test(word));
    let homeTool, duration = stage;
    if (twoExports && available) homeTool = "coverage";
    else if (review && available) homeTool = "annual";
    else if (missingActivity) homeTool = dated || "measures";
    else if ((chart || stageTime || samples) && ranked[0]?.best < 0) homeTool = chart || "night";
    else if (suggested) {
      ranked = rank("spelling");
      const general = /\b(should|doit|devrait|veut dire|signifie|definition|conseillee?|what is a good|is it normal)\b/.test(text);
      if (ranked[0]?.best < 0 && text.includes(" ") && !general) {
        duration = stageDuration(text);
        const preferred = intent(text, Boolean(available));
        if (duration) {
          // A file can have daily totals, the timeline, both or neither.
          ranked = !available || available.includes(duration)
            ? rank("partial", "trends", "stages") : rank("partial", "stages");
        } else if (preferred) {
          ranked = rank("partial", preferred);
          if (ranked[0]?.best < 0 && ["export", "enter", "reopen", "coverage"].includes(preferred)) {
            homeTool = preferred;
          }
        }
        // Keep the home link for missing nights and manual entry. A weak
        // match on words like “several” and “nights” would hide that link.
        if (tokens.length > 1 && ranked[0]?.best < 0 && !duration && preferred !== "enter" && homeTool !== "coverage") {
          ranked = rank("partial");
        }
      }
    }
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
    const byMeasure = available && (trained || years || weekday || matches[0]?.dataset.tool === "trends");
    const missingHrv = byMeasure && !available.includes("hrv") && tokens.some(token => token === "hrv" || token === "vfc");
    const missingBed = byMeasure && !available.includes("inBed") && tokens.includes("timeinbed");
    return { matches, twoExports, dailyExtra, temperature, weekly, stepChecks, regularity, hrvSpan, sleepCurve, daytime, highs, month, picks, combined, peak, minimum, trained, omit, homeTool, activity, dated, stageTime, samples, movement, duration, missingHrv, missingBed, range, mean, watchEntry, years,
      suggested: (missingHrv || missingBed || hint || suggested) && matches.length > 0 };
  }

  return { add, groups, search };
})();
