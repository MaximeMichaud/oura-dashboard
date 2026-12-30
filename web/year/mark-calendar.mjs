// Marks are wake-up dates chosen by the reader. Only this open session has
// them. The optional tag picker sends confirmed dates without names or notes.
export const markCalendar = ({ el, node, put, tags }, model, fmt, span, prefs, refresh) => {
  const { t, date, months } = fmt;
  const get = (name) => el("mark-" + name);
  const grid = get("days");
  get("scope").open = window.matchMedia("(min-width: 826px)").matches;
  const select = get("month");
  const year = get("year");
  // Use the first and last recorded nights, just like the spreadsheet's year range.
  const years = new Map(model.years.map(y => {
    const days = model.byYear.get(y).map(row => row.day).sort();
    return [String(y), [days[0], days.at(-1)]];
  }));
  const custom = new Option(t("Other dates", "Autres dates"), "");
  custom.disabled = true;
  year.replaceChildren(custom, ...Array.from(years.keys(), y => new Option(y, y)));
  year.parentElement.hidden = years.size < 2;
  const from = get("from");
  const through = get("through");
  const iso = (stamp) => new Date(stamp).toISOString().slice(0, 10);
  const shift = (day, amount) => iso(Date.parse(day) + amount * 86400000);
  const recentStart = shift(span[1], -27);
  const recent = [recentStart < span[0] ? span[0] : recentStart, span[1]];
  const month = (day) => day.slice(0, 7);
  prefs.bounds ??= recent;
  prefs.marks ??= new Set();
  let range = false;
  let start = null;
  let cursor = prefs.cursor ?? prefs.bounds[1];
  const on = new AbortController();
  const bind = (n, event, fn) => get(n).addEventListener(event, fn, { signal: on.signal });
  for (const input of [from, through]) {
    input.min = "2000-01-01";
    input.max = "2100-12-31";
  }
  // A double tap can land on Clear or a date once the tag picker disappears.
  // The second click can have detail 1 even on touch screens. Only guard the
  // same spot on the newly exposed calendar, never a keyboard activation.
  let lastTap;
  el("tag-dialog").addEventListener("click", ({ detail, timeStamp, clientX, clientY }) => {
    lastTap = detail ? { timeStamp, clientX, clientY } : null;
  }, { signal: on.signal, capture: true });
  el("ranges-dialog").addEventListener("click", event => {
    const tap = lastTap;
    lastTap = null;
    if (event.detail && tap && event.timeStamp - tap.timeStamp < 500 &&
        Math.hypot(event.clientX - tap.clientX, event.clientY - tap.clientY) <= 20) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, { signal: on.signal, capture: true });
  function openTags(zip) {
    get("tags").focus({ preventScroll: true });
    tags.open({
      nights: model.days, prefs, span,
      apply(days, whole) {
        // Rebuild the month options before selecting a date outside the current range.
        if (whole) dates(span);
        cursor = days.at(-1);
        update(new Set([...prefs.marks, ...days]), false);
        get("tags").focus();
      },
    });
    if (zip) tags.load([zip], { besideSleep: true });
  }
  // Applying the dates returns focus here while Enter may still be held.
  bind("tags", "keydown", event => {
    if (event.key === "Enter" && event.repeat) event.preventDefault();
  });
  bind("tags", "click", () => openTags());
  const labels = t("Mo Tu We Th Fr Sa Su", "Lu Ma Me Je Ve Sa Di").split(" ");
  get("week").replaceChildren(...labels.map((label) => node("span", label)));

  function announce() {
    const text = start
      ? t("From " + date(start, true) + ". Choose the last date.", "Du " + date(start, true) + ". Choisissez la fin.")
      : range ? t("Choose the first date.", "Choisissez la première date.") : "";
    put("mark-instructions", text);
    get("stretch").setAttribute("aria-pressed", String(range));
    get("stretch").textContent = range
      ? t("Cancel range", "Annuler la période") : t("Mark a range", "Marquer une période");
    get("tags").disabled = range;
    get("undo").disabled = range || !prefs.before;
    get("clear").disabled = !prefs.marks.size;
  }
  function redraw(focus = false) {
    const active = month(cursor);
    select.value = active;
    put("mark-label", select.selectedOptions[0].textContent);
    get("prev").disabled = select.selectedIndex === 0;
    get("next").disabled = select.selectedIndex === select.length - 1;
    const first = active + "-01";
    const weekday = (new Date(first).getUTCDay() + 6) % 7;
    const contents = [];
    const [lo, hi] = prefs.bounds;
    for (let day = first; month(day) === active; day = shift(day, 1)) {
      const button = node("button", String(Number(day.slice(-2))));
      if (day === first) button.style.gridColumnStart = String(weekday + 1);
      button.dataset.day = day;
      button.disabled = day < lo || day > hi;
      button.tabIndex = cursor === day ? 0 : -1;
      const missing = !model.days.has(day);
      button.classList.toggle("absent", missing);
      button.classList.toggle("start", start === day);
      button.setAttribute("aria-label", date(day, true) + (missing ? t(", no night", ", nuit absente") : ""));
      button.setAttribute("aria-pressed", String(prefs.marks.has(day)));
      contents.push(button);
    }
    prefs.cursor = cursor;
    grid.replaceChildren(...contents);
    announce();
    if (focus) grid.querySelector('[tabindex="0"]').focus({ preventScroll: true });
  }
  function cancel() {
    range = false;
    start = null;
  }
  function update(next, focus) {
    prefs.before = prefs.marks;
    prefs.marks = next;
    cancel();
    redraw(focus);
    refresh();
  }
  bind("days", "click", (event) => {
    const day = event.target.dataset.day;
    if (!day || event.target.disabled) return;
    cursor = day;
    if (range && !start) {
      start = day;
      redraw(true);
      return;
    }
    const next = new Set(prefs.marks);
    if (start) {
      const [a, b] = [start, day].sort();
      for (let d = a; d <= b; d = shift(d, 1)) next.add(d);
    } else if (next.has(day)) next.delete(day);
    else next.add(day);
    update(next, true);
  });
  bind("days", "keydown", (event) => {
    const step = { ArrowLeft: -1, ArrowUp: -7, ArrowRight: 1, ArrowDown: 7 };
    if (!Object.hasOwn(step, event.key)) return;
    event.preventDefault();
    const day = shift(cursor, step[event.key]);
    if (day < prefs.bounds[0] || day > prefs.bounds[1]) return;
    cursor = day;
    redraw(true);
    document.activeElement.scrollIntoView({ block: "nearest" });
  });
  bind("stretch", "click", () => {
    range = !range;
    start = null;
    redraw(true);
  });
  bind("undo", "click", () => {
    const old = prefs.before;
    prefs.before = null;
    prefs.marks = old;
    cancel();
    redraw(true);
    refresh();
  });
  bind("clear", "click", () => update(new Set(), true));

  function turn(delta) {
    const next = select.options[select.selectedIndex + delta].value + "-01";
    cursor = next < prefs.bounds[0] ? prefs.bounds[0] : next;
    redraw();
    if (document.activeElement?.disabled) select.focus();
  }
  bind("month", "change", () => turn(0));
  bind("prev", "click", () => turn(-1));
  bind("next", "click", () => turn(1));
  function dates(bounds) {
    [from.value, through.value] = bounds;
    refresh();
  }
  for (const field of ["from", "through"]) bind(field, "input", refresh);
  bind("year", "change", () => dates(years.get(year.value)));
  bind("all", "click", () => dates(span));
  bind("recent", "click", () => dates(recent));
  [from.value, through.value] = prefs.bounds;

  function read() {
    const bounds = [from.value, through.value];
    const y = from.value.slice(0, 4);
    const limits = years.get(y);
    year.value = limits && limits[0] === from.value && limits[1] === through.value ? y : "";
    const report = OuraYear.marked(model, bounds, prefs.marks);
    get("calendar").hidden = get("counts").hidden = Boolean(report.error);
    if (report.error) {
      cancel();
      get("tags").disabled = true;
      select.replaceChildren();
      grid.replaceChildren();
      put("mark-label", "");
      put("mark-span", t("Check both dates", "Vérifiez les deux dates"));
      put("mark-other", "");
      put("mark-picked", "");
      put("mark-outside", "");
      return report;
    }
    const [a, b] = bounds;
    if (!select.length || a !== prefs.bounds[0] || b !== prefs.bounds[1]) {
      cancel();
      prefs.bounds = bounds;
      cursor = cursor < a || cursor > b ? b : cursor;
      put("mark-span", fmt.span(a, b, true));
      const options = [];
      for (let i = Number(a.slice(0, 4)); i <= Number(b.slice(0, 4)); i++) {
        for (let j = 0; j < 12; j++) {
          const id = i + "-" + String(j + 1).padStart(2, "0");
          if (id >= month(a) && id <= month(b)) options.push(new Option(months[j] + " " + i, id));
        }
      }
      select.replaceChildren(...options);
      redraw();
    }
    const n = report.outside;
    put("mark-outside", n ? t("Marks outside these dates · ", "Marques hors de ces dates · ") + n : "");
    return report;
  }
  function close() {
    tags.close();
    on.abort();
    from.value = through.value = "";
    grid.replaceChildren();
    select.replaceChildren();
    year.replaceChildren();
    for (const id of ["other", "picked", "span", "instructions", "outside", "label"]) put("mark-" + id, "");
    get("panel").hidden = true;
    get("scope").open = false;
  }
  return { read, close, openTags };
};
