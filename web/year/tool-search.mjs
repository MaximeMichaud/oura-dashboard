// Match only the menu labels and public vocabulary, never the open report.
// Include export column names for people coming from a spreadsheet.
export const ToolSearch = (() => {
  const terms = {
    viewer: "annual bilan",
    enter: "manual by hand without a file no zip saisir entrer mes nuits manuel sans fichier",
    reopen: "saved ouvrir enregistré",
    export: "download membership hub télécharger",
    coverage: "verify contents dates files missing contenu fichiers manquants",
    apple: "xml iphone",
    share: "qr code public link copy partager recommander copier lien",
    totals: "yearly hours total_sleep_duration totaux heures",
    naps: "late_nap",
    timing: "bedtime wake up hours coucher lever réveil",
    calendar: "goal streak objectif série",
    night: "heart rate pulse hrv bpm stages rem pouls fréquence cardiaque vfc phases",
    stages: "rem deep profond paradoxal hypnogramme",
    table: "tableau nights by date nuits par date",
    dates: "dates weeks comparer semaines",
    marks: "tags tag.csv enhancedtag.csv labels étiquettes marquer",
    tags: "how often counts tag.csv enhancedtag.csv customtagtype.csv étiquettes combien de fois",
    trends: "hrv vfc steps pas bedtime wake coucher lever active calories actives kcal",
    measures: "correlations pearson spearman hrv vfc steps pas active calories actives kcal activity burn",
    source: "apple watch garmin connect compare comparer montre",
    sheet: "spreadsheet xlsx tableur hrv vfc",
    healthsheet: "spreadsheet xlsx tableur",
    days: "excel xlsx csv readiness activity préparation activité",
    pulse: "heartrate.csv bpm pulse pouls",
    steps: "dailyactivity.csv total",
    crowns: "triple 85 scores daily sleep readiness activity sommeil préparation activité monthly yearly mois an",
    log: "pdf",
    poster: "png image poster affiche",
    save: "save private html report enregistrer bilan privé",
    method: "method calculations méthode calculs",
    tagguide: "tag days dates guide habits habitudes",
    stamp: "utc time zone fuseau horaire timestamp heartrate.csv",
    timeline: "sleep_phase_5_min stages deep rem profond paradoxal",
    goal: "sleep need besoin",
    watch: "compare comparer montre",
    garmin: "connect compare comparer semaine week",
    membership: "membership adhésion",
    desktop: "desktop browser navigateur",
  };

  const words = text => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) || [];

  const index = new WeakMap();

  function add(item, english, french, group) {
    const labels = [item.textContent, english, french, group, terms[item.dataset.tool]];
    index.set(item, words(labels.join(" ")));
  }

  function search(list, query) {
    const tokens = words(query).filter(word => word !== "oura");
    const matches = [];
    for (const group of list.children) {
      const before = matches.length;
      for (const item of group.querySelectorAll("[data-tool]")) {
        const keywords = index.get(item);
        item.hidden = !tokens.every(token => keywords.some(word => word.startsWith(token)));
        if (!item.hidden) matches.push(item);
      }
      group.hidden = before === matches.length;
    }
    return matches;
  }

  return { add, search };
})();
