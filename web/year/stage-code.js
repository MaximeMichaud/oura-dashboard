// A single sequence has no timestamps. Keep the scale relative and count whole slots.
(() => {
  const byId = (id) => document.getElementById(id);
  const t = (en, fr) => document.documentElement.lang === "fr" ? fr : en;
  const labels = ["", t("Deep", "Profond"), t("Light", "Léger"), t("REM", "Paradoxal"), t("Awake", "Éveil")];
  const palette = ["", "#b4a6ff", "#86c6fd", "#91f2d8", "#ffb18d"];
  const input = byId("codes");
  const column = byId("column");
  const position = byId("position");
  const sequence = byId("sequence");
  const strip = byId("strip");
  const problem = byId("problem");
  const time = (n) => [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
    .map((v) => String(v).padStart(2, "0")).join(":");

  function point() {
    if (sequence.hidden) return;
    const code = input.value.trim();
    const index = Number(position.value);
    const step = Number(column.value);
    const reading = labels[code[index]] + " · " + time(index * step) + " – " + time((index + 1) * step);
    byId("reading").textContent = reading;
    position.setAttribute("aria-valuetext", reading);
    strip.style.setProperty("--point", (index + .5) * 100 / code.length + "%");
  }

  function refresh() {
    const code = input.value.trim();
    const step = Number(column.value);
    input.removeAttribute("aria-invalid");
    sequence.hidden = true;
    position.removeAttribute("aria-valuetext");
    position.max = position.value = "0";
    strip.removeAttribute("style");
    strip.replaceChildren();
    byId("reading").textContent = byId("total-slots").textContent = problem.textContent = "";
    byId("durations").replaceChildren();
    if (!code) return;
    if (!/^[1-4]+$/.test(code)) {
      input.setAttribute("aria-invalid", "true");
      problem.textContent = t("Copy the digits from just one cell, with no spaces or separators.",
        "Copiez les chiffres d’une seule cellule, sans espace ni séparateur.");
      return;
    }
    if (!step) {
      problem.textContent = t("Choose the column to set the interval.", "Choisissez la colonne pour fixer l’intervalle.");
      return;
    }
    if (code.length * step > 86400) {
      input.setAttribute("aria-invalid", "true");
      problem.textContent = t("Over 24 hours. Check the column and use just one night.",
        "Plus de 24 heures. Vérifiez la colonne et gardez une seule nuit.");
      return;
    }
    const counts = [0, 0, 0, 0, 0];
    const canvas = document.createElement("canvas");
    canvas.width = code.length;
    canvas.height = 1;
    const g = canvas.getContext("2d");
    for (let i = 0; i < code.length; i++) {
      counts[code[i]]++;
      g.fillStyle = palette[code[i]];
      g.fillRect(i, 0, 1, 1);
    }
    strip.append(canvas);
    for (let i = 1; i <= 4; i++) {
      const cell = document.createElement("div");
      const label = document.createElement("span");
      label.textContent = i + " · " + labels[i];
      const value = document.createElement("strong");
      value.textContent = time(counts[i] * step);
      value.style.color = palette[i];
      cell.append(label, value);
      byId("durations").append(cell);
    }
    byId("total-slots").textContent = time(code.length * step);
    position.max = String(code.length - 1);
    position.disabled = code.length === 1;
    sequence.hidden = false;
    point();
  }

  function clear() {
    input.value = column.value = "";
    refresh();
  }
  input.oninput = column.onchange = refresh;
  position.oninput = point;
  byId("reset-codes").onclick = () => { clear(); column.focus(); };
  window.addEventListener("pagehide", clear);
  clear();
  byId("decoder").hidden = false;
})();
