// Compare one wake date in minutes. All fields are optional. Require
// explicit units so a bare 7 cannot silently turn into seven minutes.
const field = (id) => document.getElementById(id);
const t = (en, fr) => document.documentElement.lang === "fr" ? fr : en;
const inputs = [...document.querySelectorAll("#inputs input")];
const names = ["sleep", "deep", "rem"];

function minutes(raw, allowZero) {
  const value = raw.trim();
  if (!value) return null;
  const time = /^(\d{1,2})\s*:\s*(\d{2})$/.exec(value)
    ?? /^(\d{1,2})\s*h(?:\s*(\d{1,2})(?:\s*m(?:in)?)?)?$/i.exec(value);
  const duration = /^(\d{1,4})\s*m(?:in)?$/i.exec(value);
  const m = time && Number(time[2] ?? 0) < 60
    ? Number(time[1]) * 60 + Number(time[2] ?? 0)
    : duration ? Number(duration[1]) : NaN;
  return m <= 1440 && (allowZero || m > 0) ? m : NaN;
}

function difference(a, b) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return "";
  if (a === b) return t("Same duration", "Même durée");
  const amount = Math.abs(b - a);
  return amount + (b > a
    ? t(" min more on Apple Watch", " min de plus sur l’Apple Watch")
    : t(" min more on Oura", " min de plus sur Oura"));
}

function read(device) {
  return names.map((name) => {
    const box = field(name + "-" + device);
    const value = minutes(box.value, name !== "sleep");
    if (Number.isNaN(value)) box.setAttribute("aria-invalid", "true");
    else box.removeAttribute("aria-invalid");
    return value;
  });
}

function exceeds([total, deep, rem]) {
  const known = (n) => Number.isFinite(n) ? n : 0;
  return known(deep) + known(rem) > (Number.isFinite(total) ? total : 1440);
}

function calculate() {
  const ring = read("ring");
  const watch = read("watch");
  const conflicts = [];
  if (exceeds(ring)) conflicts.push("Oura");
  if (exceeds(watch)) conflicts.push("Apple Watch");
  field("problem").hidden = !conflicts.length;
  field("problem").textContent = conflicts.length
    ? t("Check the stages on ", "Vérifiez les phases sur ") + conflicts.join(t(" and ", " et ")) +
      t(". Deep and REM together exceed the total or 24 hours.", ". Leur somme dépasse le sommeil total ou 24 h.")
    : "";
  names.forEach((name, i) => {
    const bad = Number.isNaN(ring[i]) || Number.isNaN(watch[i]);
    const issue = field(name + "-error");
    issue.hidden = !bad;
    issue.textContent = bad
      ? i === 0
        ? t("Use 0:01 to 24:00, or 1 to 1440 min.", "Utilisez 0:01 à 24:00 ou 1 à 1440 min.")
        : t("Use 0:00 to 24:00, or 0 to 1440 min.", "Utilisez 0:00 à 24:00 ou 0 à 1440 min.")
      : "";
    const result = field(name + "-gap");
    const message = i && conflicts.length ? "" : difference(ring[i], watch[i]);
    if (result.value !== message) result.value = message;
  });
}

function clearDurations() {
  for (const input of inputs) input.value = "";
  calculate();
}

field("inputs").addEventListener("input", calculate);
field("reset").onclick = () => {
  clearDurations();
  field("sleep-ring").focus();
};
window.addEventListener("pagehide", clearDurations);
window.addEventListener("pageshow", clearDurations);
field("inputs").hidden = false;
