(() => {
  const fr = document.documentElement.lang === "fr";
  const t = (en, french) => fr ? french : en;
  const el = id => document.getElementById(id);
  const rows = [...document.querySelectorAll("tbody tr")];
  const fields = [...el("week").querySelectorAll("input")];
  const time = value => seconds(value, false);
  const example = t("Try 7:05", "Ex. 7:05");

  function gap(value, signed) {
    if (!value) return "0 min";
    const amount = Math.abs(value);
    const minutes = Math.floor(amount / 60);
    const rest = amount % 60;
    const sign = signed ? (value < 0 ? "−" : "+") : "";
    return sign + [minutes && minutes + " min", rest && rest.toLocaleString(fr ? "fr-FR" : "en-US") + " s"]
      .filter(Boolean).join(" ");
  }

  function show(id, message) {
    if (el(id).textContent !== message) el(id).textContent = message;
  }

  function update() {
    const values = [];
    let invalid, partial = 0;
    for (const row of rows) {
      const [a, b] = [...row.querySelectorAll("input")].map(field => {
        const n = time(field.value);
        if (Number.isNaN(n)) {
          field.setAttribute("aria-invalid", "true");
          invalid ??= field;
        } else field.removeAttribute("aria-invalid");
        return n;
      });
      const cell = row.querySelector(".gap");
      if (Number.isFinite(a) && Number.isFinite(b)) {
        const delta = b - a;
        values.push(delta);
        cell.textContent = gap(delta, true);
        cell.dataset.more = delta > 0 ? "garmin" : delta < 0 ? "oura" : "same";
      } else if (Number.isNaN(a) || Number.isNaN(b)) {
        cell.textContent = example;
        cell.dataset.more = "invalid";
      } else {
        cell.textContent = "–";
        cell.removeAttribute("data-more");
        if (Number.isFinite(a) || Number.isFinite(b)) partial++;
      }
    }

    show("problem", invalid ? invalid.getAttribute("aria-label") + t(
      ". Enter a duration over zero and up to 24 hours, like 7:05 or 425 min.",
      ". Entrez une durée positive de 24 h maximum, par exemple 7 h 05 ou 425 min.") : "");
    const { paired, median, absolute } = SourceDifferences.summarize(invalid ? [] : values);
    const incomplete = partial ? t(" · One device only · ", " · Un seul appareil · ") + partial : "";
    show("count", invalid ? "" : t("Matching nights · ", "Nuits communes · ") + paired + "/7" + incomplete);
    const more = values.filter(v => v > 0).length;
    const less = values.filter(v => v < 0).length;
    show("split", paired ? t("Longer on Garmin · ", "Plus sur Garmin · ") + more +
      " / Oura · " + less + t(" / Ties · ", " / Égalités · ") + (paired - more - less) : "");
    show("typical", median === null ? "" : gap(median, true));
    show("distance", absolute === null ? "" : gap(absolute, false));
    el("result").hidden = median === null;
  }

  // Keep the weekday and device of each spreadsheet cell, including blanks.
  function paste(event) {
    const raw = event.clipboardData?.getData("text/plain");
    if (!raw || !/[\r\n\t]/.test(raw)) return;
    event.preventDefault();
    const lines = raw.replace(/\r\n?/g, "\n").split("\n");
    // A spreadsheet can terminate its last row with CRLF. Counting that
    // separator as a day would match Tuesday to Monday after a six-row copy.
    if (lines.at(-1) === "") lines.pop();
    const cells = lines.map(line => line.split("\t"));
    const start = fields.indexOf(event.target);
    const cols = cells[0].length;
    const single = cells.length === 1 && cols === 1;
    if (start < 0 || (!single && (lines.length !== 7 || start + cols > 2 ||
        cells.some(line => line.length !== cols)))) {
      show("problem", t("Paste seven rows into Monday. For two columns, start in Oura. If Sunday is blank, put a hyphen (-) in that cell before copying.",
        "Collez sept lignes à partir du lundi. Pour deux colonnes, commencez dans Oura. Si le dimanche est vide, mettez un tiret (-) dans cette case avant de copier."));
      return;
    }
    const writes = cells.flatMap((line, i) => line.map((cell, j) => {
      const value = cell.trim();
      return [fields[start + 2 * i + j], !single && value === "-" ? "" : value];
    }));
    if (!single && writes.some(([field]) => field.value.trim())) {
      show("problem", t("Paste into empty columns or clear the entries first.",
        "Collez dans des colonnes vides ou effacez d’abord les durées."));
      return;
    }
    for (const [field, value] of writes) field.value = value;
    update();
  }

  function clear() {
    for (const field of fields) field.value = "";
    update();
  }

  function showReading(field) {
    // Keep the weekday and difference with the input, including on reverse Tab.
    const row = field.closest("tr");
    const height = window.visualViewport?.height ?? innerHeight;
    const context = row.offsetHeight + 12 <= height ? row : field.closest("td");
    context.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  }

  for (const [index, field] of fields.entries()) {
    field.closest("td").querySelector(".entry-error").textContent = example;
    field.addEventListener("focus", () => {
      requestAnimationFrame(() => {
        if (field === document.activeElement) showReading(field);
      });
    });
    field.addEventListener("input", update);
    field.addEventListener("paste", paste);
    field.addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      const next = fields[index + (event.shiftKey ? -1 : 1)];
      if (Number.isNaN(time(field.value))) showReading(field);
      else if (next) {
        next.focus();
        next.select();
      }
    });
  }
  el("erase").onclick = () => {
    clear();
    fields[0].focus();
  };
  window.addEventListener("pagehide", clear);
  window.addEventListener("pageshow", clear);
  update();
  el("week").hidden = false;
})();
