{
  const el = id => document.getElementById(id);
  const fields = [el("slept"), el("target"), el("need")];
  const fr = document.documentElement.lang === "fr";
  const t = (en, french) => fr ? french : en;

  function difference(delta) {
    if (delta === 0) return t("Exact match", "Durée exacte");
    const n = Math.abs(delta);
    const h = Math.floor(n / 3600), m = Math.floor(n / 60) % 60, s = n % 60;
    const duration = [h && h + " h", m && m + " min", s && s + " s"].filter(Boolean).join(" ");
    return duration + (delta < 0 ? t(" short", " de moins") : t(" over", " de plus"));
  }

  function compare(id, duration, reference) {
    const row = el(id);
    row.hidden = !Number.isFinite(duration) || !Number.isFinite(reference);
    row.querySelector("strong").textContent = row.hidden ? "" : difference(duration - reference);
  }

  function update() {
    const values = fields.map(field => {
      const value = seconds(field.value, false);
      const invalid = Number.isNaN(value);
      field.setAttribute("aria-invalid", String(invalid));
      el(field.id + "-error").textContent = invalid
        ? t("Use 7:05 or 425 min. Enter more than zero, up to 24 h.",
          "Utilisez 7 h 05 ou 425 min. Entrez plus de zéro et au plus 24 h.") : "";
      return value;
    });
    compare("own", values[0], values[1]);
    compare("estimate", values[0], values[2]);
  }

  function clear() {
    for (const field of fields) field.value = "";
    update();
  }

  fields.forEach((field, index) => {
    field.oninput = update;
    field.onkeydown = event => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      if (field.getAttribute("aria-invalid") === "true") return;
      if (fields[index + 1]) {
        if (field.value.trim()) fields[index + 1].focus();
      } else if (!el("own").hidden || !el("estimate").hidden) {
        el("results").focus();
        el("results").scrollIntoView({ block: "nearest" });
      }
    };
  });
  el("clear").onclick = () => { clear(); fields[0].focus(); };
  window.addEventListener("pagehide", clear);
  window.addEventListener("pageshow", clear);
  el("check").hidden = false;
}
