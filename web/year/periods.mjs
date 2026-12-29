// Keep date choices with this open report only. The offline file contains
// neither a comparison nor a list of the dates the reader investigated.
export const periodPicker = ({ el, node, put }) => {
  const box = el("ranges-dialog");
  const get = (id) => el("ranges-" + id);
  const inputs = ["a-start", "a-end", "b-start", "b-end"].map(el);
  const body = get("table").tBodies[0];
  const chosen = new WeakMap();
  const select = get("key");
  const audit = get("audit");
  const list = get("list");
  const prev = get("prev");
  const next = get("next");
  const size = 14;
  const reset = () => {
    body.replaceChildren();
    list.replaceChildren();
    select.replaceChildren();
    for (const key of ["first", "second", "state", "page"]) put("ranges-" + key, "");
    get("result").hidden = true;
  };
  box.onclose = () => {
    if (box.open) return;
    reset();
    for (const input of inputs) {
      input.value = "";
      input.oninput = null;
    }
    put("ranges-extent", "");
    audit.open = false;
    audit.ontoggle = prev.onclick = next.onclick = select.onchange = null;
    get("week").onclick = get("month").onclick = null;
  };

  return (model, fmt, twoSources) => {
    const { t, date, nights, span, groupValue, change, metricLabels } = fmt;
    const days = [...model.days.keys()].sort();
    const flags = healthFlags(model.apple, t);
    const weekly = OuraYear.latestRanges(model, 7);
    const longer = OuraYear.latestRanges(model, 28);
    let report;
    let offset = 0;
    const source = twoSources ? t("First device only. ", "Premier appareil seulement. ") : "";
    put("ranges-extent", source + t("Nights available", "Nuits disponibles") + " · " + span(days[0], days.at(-1), true));
    function review() {
      list.replaceChildren();
      if (!audit.open || !report?.results?.length) return;
      const key = select.value;
      const { first, second } = report;
      const length = Math.max(first.length, second.length);
      const stop = Math.min(offset + size, length);
      for (const [code, part] of [["A", first], ["B", second]]) {
        const group = node("section", "");
        group.append(node("h3", code + " · " + nights(part.nights.filter((r) => r[key] != null).length)));
        for (let i = offset; i < Math.min(stop, part.length); i++) {
          const day = new Date(Date.parse(part.from) + i * 86400000).toISOString().slice(0, 10);
          const line = node("div", "");
          const value = model.days.get(day)?.[key];
          const when = node("time", date(day, true));
          when.dateTime = day;
          line.append(when, node("span", value == null ? t("Missing", "Absente") : fmt.value(key, value)));
          if (flags.has(day)) line.append(node("small", flags.get(day)));
          group.append(line);
        }
        list.append(group);
      }
      get("pages").hidden = length <= size;
      put("ranges-page", (offset + 1) + " – " + stop + " / " + length);
      prev.disabled = !offset;
      next.disabled = stop === length;
    }
    prev.onclick = () => { offset -= size; review(); };
    next.onclick = () => { offset += size; review(); };
    audit.ontoggle = review;
    let measure;
    select.onchange = () => {
      measure = select.value;
      review();
    };

    function render() {
      const bounds = inputs.map((input) => input.value);
      report = OuraYear.ranges(model, bounds);
      offset = 0;
      reset();
      const state = (text) => put("ranges-state", text);
      for (const [id, preset] of [["week", weekly], ["month", longer]])
        get(id).setAttribute("aria-pressed", String(preset.every((day, i) => bounds[i] === day)));
      const { error, first, second, results } = report;
      if (error === "dates") return state(t("Enter four dates from 2000 to 2100.", "Entrez les quatre dates entre 2000 et 2100."));
      if (error === "order") return state(t("A start date comes after its end date.", "Une date de début dépasse la date de fin."));
      if (error === "overlap") return state(t("B must start after the last day of A.", "B doit commencer après le dernier jour de A."));
      chosen.set(model, bounds);
      function count(part) {
        const length = part.length;
        return nights(part.nights.length) + t(" in ", " sur ") + length +
          t(length === 1 ? " day" : " days", length === 1 ? " jour" : " jours");
      }
      // Native date inputs follow the device locale even when the viewer does not.
      for (const [id, part] of [["first", first], ["second", second]]) {
        get(id).replaceChildren(node("span", span(part.from, part.to, true)), count(part));
      }
      if (!results.length) return state(t("No recorded nights on these dates.", "Aucune nuit enregistrée à ces dates."));
      if (!first.nights.length || !second.nights.length)
        state(t("One period has no nights. Check its dates.", "Une période ne contient aucune nuit. Vérifiez ses dates."));
      else if (results.every((r) => r.change == null))
        state(t("Try longer periods to compare the medians.", "Essayez des périodes plus longues pour comparer les médianes."));
      const cell = (name, text, coverage) => {
        const entry = node("td", "");
        const label = node("span", name);
        label.setAttribute("aria-hidden", "true");
        entry.append(label, node("b", text));
        if (coverage) entry.append(node("small", coverage));
        return entry;
      };
      get("clock").hidden = !results.some((r) => r.earlier.ambiguous || r.selected.ambiguous);
      for (const { key, earlier, selected, change: difference, ambiguous } of results) {
        const tr = body.insertRow();
        tr.dataset.measure = key;
        const name = node("th", metricLabels[key]);
        name.scope = "row";
        const gap = difference != null ? change(key, difference) :
          ambiguous ? t("Varies", "Variable") : t("Too few readings", "Relevés insuffisants");
        tr.append(name,
          cell("A", groupValue(key, earlier), earlier.count + " / " + first.length),
          cell("B", groupValue(key, selected), selected.count + " / " + second.length),
          cell("B − A", gap));
        if (difference != null) tr.className = "comparable";
        select.append(new Option(metricLabels[key], key));
      }
      if (results.some((r) => r.key === measure)) select.value = measure;
      get("result").hidden = false;
      review();
    }
    function apply(dates) {
      inputs.forEach((input, i) => { input.value = dates[i]; });
      render();
    }
    for (const input of inputs) {
      input.min = "2000-01-01";
      input.max = "2100-12-31";
      input.oninput = render;
    }
    get("week").onclick = () => apply(weekly);
    get("month").onclick = () => apply(longer);
    apply(chosen.get(model) ?? weekly);
    box.showModal();
    box.scrollTop = 0;
  };
};
