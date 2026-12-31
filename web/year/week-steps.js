(() => {
  const fr = document.documentElement.lang === "fr";
  const t = (english, french) => fr ? french : english;
  const get = (id) => document.getElementById(id);
  const fields = [...get("week-days").querySelectorAll("input")];
  const format = new Intl.NumberFormat(t("en-US", "fr-FR")).format;

  function read(raw) {
    const value = raw.trim();
    if (!value) return null;
    const groups = fr ? /^\d{1,3}(?:[ \u00a0\u202f]\d{3})+$/ : /^\d{1,3}(?:,\d{3})+$/;
    if (!/^\d+$/.test(value) && !groups.test(value)) return NaN;
    const n = Number(value.replace(/\D/g, ""));
    return Number.isSafeInteger(n) ? n : NaN;
  }

  function update() {
    let count = 0;
    let total = 0;
    let problem = "";
    for (const field of fields) {
      const n = read(field.value);
      if (Number.isNaN(n)) {
        const day = field.previousElementSibling.textContent;
        problem ||= t("For " + day + ", enter a whole number of steps or leave the field blank.",
          "Pour " + day.toLowerCase() + ", entrez un nombre entier de pas ou laissez la case vide.");
        field.setAttribute("aria-invalid", "true");
      } else {
        field.removeAttribute("aria-invalid");
        if (n !== null) {
          count++;
          total += n;
        }
      }
    }
    if (!Number.isSafeInteger(total)) problem ||= t("The total is too large.", "Le total est trop élevé.");
    get("problem").textContent = problem;
    const show = count && !problem;
    get("week-total").textContent = show ? format(total) : "–";
    get("week-average").textContent = show ? format(Math.round(total / count)) : "–";
    get("week-count").textContent = problem ? "" : t(
      count + (count === 1 ? " day entered out of 7" : " days entered out of 7"),
      count + (count === 1 ? " jour saisi sur 7" : " jours saisis sur 7"),
    );
  }

  function clear() {
    for (const field of fields) field.value = "";
    update();
  }

  // A single-line input would silently join several rows into one number.
  function paste(event) {
    const text = event.clipboardData?.getData("text/plain");
    if (!text || !/[\r\n\t]/.test(text)) return;
    event.preventDefault();
    const lines = text.replace(/\r\n?/g, "\n").split("\n");
    // A trailing line ending terminates the last cell, even after six days.
    if (lines.at(-1) === "") lines.pop();
    const row = lines.length === 1 ? lines[0].split("\t") : lines;
    const cells = row.map(value => row.length > 1 && value.trim() === "-" ? "" : value);
    const problem = get("problem");
    if (cells.length === 1 && !Number.isNaN(read(cells[0]))) {
      const field = event.currentTarget;
      field.setRangeText(cells[0].trim(), field.selectionStart, field.selectionEnd, "end");
      update();
    } else if (event.currentTarget !== fields[0] || cells.length !== fields.length ||
               cells.some(s => s.includes("\t") || Number.isNaN(read(s)))) {
      problem.textContent = t("No change. Paste seven rows starting on Monday. If Sunday is blank, put a hyphen (-) in that cell before copying.",
        "Aucun changement. Collez sept lignes à partir du lundi. Si le dimanche est vide, mettez un tiret (-) dans cette case avant de copier.");
    } else if (fields.some(field => field.value.trim())) {
      problem.textContent = t("Clear the current week before pasting a new one.",
        "Effacez la semaine en cours avant d’en coller une autre.");
    } else {
      fields.forEach((field, i) => { field.value = cells[i].trim(); });
      update();
    }
  }

  fields.forEach((field, i) => {
    field.addEventListener("input", update);
    field.addEventListener("paste", paste);
    field.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing || !fields[i + 1]) return;
      event.preventDefault();
      fields[i + 1].focus();
      fields[i + 1].select();
    });
  });
  get("reset-week").onclick = () => {
    clear();
    fields[0].focus();
  };
  window.addEventListener("pagehide", clear);
  window.addEventListener("pageshow", (event) => { if (event.persisted) clear(); });
  clear();
  protectEntries(fields, t);
  get("week").hidden = false;
})();
