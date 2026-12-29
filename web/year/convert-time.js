{
  const el = id => document.getElementById(id);
  const t = (en, fr) => document.documentElement.lang === "fr" ? fr : en;
  const stamp = el("stamp"), zone = el("zone");
  const current = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  for (const name of new Set([current, "UTC", ...(Intl.supportedValuesOf?.("timeZone") ?? [])])) {
    zone.add(new Option(name.replaceAll("_", " "), name));
  }
  function update() {
    const value = stamp.value.trim();
    const at = PulseTime.instant(value);
    el("times").hidden = true;
    for (const id of ["local", "difference", "utc", "problem"]) el(id).textContent = "";
    stamp.setAttribute("aria-invalid", "false");
    if (!value) return;
    if (at === null) {
      stamp.setAttribute("aria-invalid", "true");
      el("problem").textContent = t(
        "Enter one date and time ending in Z or an offset such as -05:00. Leave out the rest of the row.",
        "Entrez une date et une heure terminées par Z ou un décalage comme -05:00. Retirez le reste de la ligne.",
      );
      return;
    }
    try {
      const { time, offset } = PulseTime.zone(zone.value).local(at);
      el("local").textContent = time.replace("T", " ");
      el("difference").textContent = zone.value.replaceAll("_", " ") + " · UTC" + offset;
      el("utc").textContent = PulseTime.clock(at).replace("T", " ") + " UTC";
      el("times").hidden = false;
    } catch {
      el("problem").textContent = t("Choose another time zone or UTC.", "Choisissez un autre fuseau ou UTC.");
    }
  }

  function clear() {
    stamp.value = "";
    zone.value = current;
    update();
  }

  stamp.oninput = zone.onchange = update;
  stamp.onkeydown = event => {
    if (event.key === "Enter" && !event.isComposing && !el("times").hidden) el("times").focus();
  };
  el("clear").onclick = () => { clear(); stamp.focus(); };
  window.addEventListener("pagehide", clear);
  window.addEventListener("pageshow", clear);
  el("check").hidden = false;
}
