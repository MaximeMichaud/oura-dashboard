{
  const byId = id => document.getElementById(id);
  const input = byId("field-name");
  const choices = byId("field-matches");
  const count = byId("field-count");
  const fr = document.documentElement.lang === "fr";
  const fold = value => value.toLowerCase().replaceAll("₂", "2").normalize("NFD")
    .replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, " ").trim();

  // Index only the public vocabulary printed in this guide. Every link leads to
  // a fixed section, even if the search contains a date or a personal filename.
  const files = Array.from(document.querySelectorAll(".export-file"), section => {
    const name = section.querySelector("h2");
    const title = section.querySelector("h3").textContent;
    const file = name.textContent;
    const fields = Array.from(section.querySelectorAll("dl > div"), row => {
      const columns = Array.from(row.querySelectorAll("dt code"), item => item.textContent);
      const label = row.querySelector("b").textContent;
      return {
        id: row.id, file, label, columns, keys: columns.map(fold),
        words: fold(columns.join(" ") + " " + label + " " + row.dataset.words).split(" "),
      };
    });
    const alias = section.dataset.alias;
    return {
      id: name.id, file, label: title, fields,
      keys: [file, name.id, ...alias.split(" ").filter(key => key.endsWith(".csv"))].map(fold),
      words: fold(file + " " + title + " " + alias).split(" "),
    };
  });

  function matches(query) {
    const terms = query.split(" ");
    const includes = (words, term) => words.some(word => word.startsWith(term));
    const hits = [];
    for (const file of files) {
      if (file.keys.includes(query)) return [file];
      const rows = file.fields.filter(row => terms.some(term => includes(row.words, term)) &&
        terms.every(term => includes(row.words, term) || includes(file.words, term)));
      // A named column takes precedence over a word shared with the file
      // title, as in stress_high and recovery_high.
      const exact = rows.find(row => row.keys.some(key =>
        query === key || file.keys.some(name => query === name + " " + key)));
      if (exact) hits.push(exact);
      else if (rows.length) hits.push(...rows);
      else if (terms.every(term => includes(file.words, term))) hits.push(file);
    }
    return hits.sort((a, b) => Number(b.keys.includes(query)) - Number(a.keys.includes(query)));
  }

  function lookupKey(value) {
    // The sleep, daily and workout files support a two-date suffix.
    function validDay(day) {
      const date = new Date(day);
      return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
    }
    const text = value.trim().replace(/^App Data[\\/]/i, "")
      .replace(/\b(sleepmodel|sleep|dailysleep|dailyreadiness|dailyactivity|dailystress|dailyspo2|workout)_(\d{4}-\d\d-\d\d)_(\d{4}-\d\d-\d\d)\.csv\b/gi,
        (full, name, start, end) => start <= end && validDay(start) && validDay(end) ? name + ".csv" : full)
      .replace(/\bheartrate_(?:0|[1-9]\d{0,2})\.csv\b/gi, "heartrate.csv");
    const key = fold(text)
      .replace(/\bheart rate variability\b/g, "variability")
      .replace(/\bcardiaque au repos\b/, "cardiaque repos");
    // Put the nightly average first for HRV and VFC, ahead of the JSON series.
    if (key === "hrv") return "variability";
    if (/\bdormi\b/.test(key)) {
      return key.split(" ").filter(word => !/^(combien|de|d|j|je|ai)$/.test(word)).join(" ");
    }
    return key;
  }

  function search() {
    const query = lookupKey(input.value);
    const hits = query ? matches(query) : [];
    byId("file-index").hidden = hits.length > 0;
    choices.replaceChildren();
    for (const hit of hits) {
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.href = "#" + hit.id;
      const code = document.createElement("code");
      code.textContent = hit.file;
      link.append(hit.label, " ", code);
      if (hit.columns) {
        const columns = document.createElement("code");
        columns.textContent = hit.columns.join(" · ");
        link.append(" ", columns);
      }
      item.append(link);
      choices.append(item);
    }
    count.textContent = !query ? "" : hits.length
      ? hits.length + (fr ? (hits.length === 1 ? " résultat" : " résultats")
        : (hits.length === 1 ? " match" : " matches"))
      : (fr ? "Aucun résultat. Essayez une colonne ou choisissez un sujet."
        : "No matches. Try a column or choose a topic.");
  }

  function clear() {
    input.value = "";
    search();
  }

  input.addEventListener("input", search);
  input.addEventListener("keydown", event => {
    if (event.key === "Escape") clear();
    if (event.key === "Enter" && choices.childElementCount === 1) {
      event.preventDefault();
      choices.querySelector("a").click();
    }
  });
  byId("field-clear").addEventListener("click", () => {
    clear();
    input.focus();
  });
  for (const button of document.querySelectorAll(".field-examples button")) {
    button.addEventListener("click", () => {
      input.value = button.textContent;
      search();
    });
  }
  const alternate = byId("alternate");
  function keepSection() {
    // Both guides use the same public IDs. Never copy arbitrary URL fragments.
    const id = location.hash.slice(1);
    alternate.hash = files.some(file => file.id === id || file.fields.some(row => row.id === id)) ? id : "";
  }
  window.addEventListener("hashchange", keepSection);
  keepSection();
  window.addEventListener("pagehide", clear);
  byId("field-search").hidden = false;
  search();
}
