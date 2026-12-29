// Iterate through the viewer's complete calendar, including days without a reading.
// The selected metric can be sparse. Only the duration from the main night counts.
export const SleepCalendar = (() => {
  function count(days, threshold) {
    const months = Array.from({ length: 12 }, () => ({ days: [], total: 0, atLeast: 0 }));
    let total = 0, atLeast = 0, longest = 0, length = 0;
    let first, last, start;
    const runs = [];
    for (const { day, month, row } of days) {
      const value = row?.sleep ?? null;
      const met = value == null ? null : value >= threshold;
      const group = months[month];
      group.days.push({ day, value, met });
      if (value != null) {
        first ??= day;
        last = day;
        total++;
        group.total++;
      }
      if (!met) {
        length = 0;
        continue;
      }
      group.atLeast++;
      atLeast++;
      if (!length) start = day;
      length++;
      if (length > longest) {
        longest = length;
        runs.length = 0;
      }
      if (length === longest) runs.push([start, day]);
    }
    return { months, total, atLeast, longest, runs, first, last };
  }
  return { count };
})();

// A threshold changes only this open view. Reuse the report year and the existing
// night selection so counts still match when the chart shows HRV or a single month.
export const CalendarView = ({ el, t, node, put, selectYear }) => {
  const panel = el("calendar");
  const years = el("calendar-year");
  const hours = el("calendar-hours");
  const minutes = el("calendar-minutes");
  const grid = el("calendar-grid");
  const inspect = el("calendar-inspect");
  let state = null, selected = -1;
  const options = (n) => Array.from({ length: n }, (_, i) => new Option(String(i).padStart(2, "0"), String(i)));
  hours.replaceChildren(...options(25));
  minutes.replaceChildren(...options(60));

  function reset() {
    state = null;
    selected = -1;
    minutes.disabled = minutes.options[0].disabled = false;
    hours.value = "7";
    minutes.value = "0";
    panel.open = el("calendar-ties").open = false;
    el("calendar-ties").hidden = inspect.hidden = true;
    years.replaceChildren();
    for (const id of ["count", "duration", "longest", "runs", "all", "key", "coverage", "grid", "days", "title"])
      el("calendar-" + id).replaceChildren();
  }

  function update(model, data, fmt) {
    if (state?.model === model && state.year === data.year && state.fmt === fmt) return;
    if (state?.year !== data.year) {
      selected = -1;
      el("calendar-ties").open = false;
    }
    if (state?.model !== model) {
      years.replaceChildren(...model.years.map((year) => new Option(String(year), String(year))));
      years.disabled = model.years.length === 1;
    }
    years.value = String(data.year);
    state = { model, year: data.year, days: data.days, fmt };
    if (panel.open) render();
  }

  function inspectMonth(index) {
    selected = index;
    Array.from(grid.children).forEach((button, i) => button.setAttribute("aria-expanded", String(i === index)));
    inspect.hidden = index < 0;
    const list = el("calendar-days");
    list.replaceChildren();
    if (inspect.hidden) {
      put("calendar-title", "");
      return;
    }
    const { fmt, year, calendar } = state;
    put("calendar-title", fmt.months[index] + " " + year + " · " + t("Time asleep", "Sommeil") + " (h:mm:ss)");
    for (const { day, met, value } of calendar.months[index].days) {
      const row = node("li", "");
      const time = node("time", fmt.date(day));
      time.dateTime = day;
      const label = met === null ? t("No reading", "Sans mesure") :
        met ? t("At least ", "Au moins ") + state.limit : t("Shorter", "Plus courte");
      row.append(time, node("b", value == null ? "" : SleepLog.duration(value)), node("span", label));
      list.append(row);
    }
  }

  function monthRow(group, i) {
    const { fmt, limit } = state;
    const button = node("button", "");
    button.setAttribute("aria-controls", "calendar-inspect");
    const hits = group.total ? group.atLeast + " / " + group.total : "–";
    const counts = group.total ? t(
      group.atLeast + " of " + fmt.nights(group.total) + " at least " + limit,
      group.atLeast + " sur " + fmt.nights(group.total) + " d’au moins " + limit,
    ) : t("No readings", "Aucune mesure");
    button.setAttribute("aria-description", fmt.months[i] + ", " + counts);
    const cells = node("span", "");
    cells.setAttribute("aria-hidden", "true");
    for (const { met } of group.days) {
      const mark = node("i", "");
      mark.className = met == null ? "cal-missing" : met ? "cal-met" : "cal-short";
      cells.append(mark);
    }
    button.append(node("span", fmt.labels[i]), cells, node("span", hits));
    button.onclick = () => {
      inspectMonth(selected === i ? -1 : i);
      if (selected !== -1) el("calendar-title").focus();
    };
    return button;
  }

  function render() {
    if (!state || !panel.open) return;
    const h = Number(hours.value);
    if (h === 24) minutes.value = "0";
    minutes.disabled = h === 24;
    minutes.options[0].disabled = h === 0;
    if (h === 0 && minutes.value === "0") minutes.value = "1";
    const seconds = (h * 60 + Number(minutes.value)) * 60;
    const { fmt, days, year } = state;
    const limit = fmt.value("sleep", seconds);
    const calendar = SleepCalendar.count(days, seconds);
    Object.assign(state, { calendar, limit });
    const { total, atLeast, runs, longest, first, last } = calendar;
    put("calendar-count", t(atLeast + " of ", atLeast + " sur ") + fmt.nights(total));
    put("calendar-duration", t("At least ", "Au moins ") + limit + " · " + year);
    put("calendar-key", t("At least ", "Au moins ") + limit);
    put("calendar-coverage", t("Recorded span", "Période mesurée") + " · " + fmt.span(first, last, true));
    const dates = (pair) => fmt.span(...pair);
    let best = "";
    if (longest) {
      best = t("Longest run", "Plus longue série") + " · " + fmt.nights(longest);
      if (runs.length === 1) best += " · " + dates(runs[0]);
    }
    put("calendar-longest", best);
    const ties = el("calendar-ties");
    ties.hidden = runs.length < 2;
    if (ties.hidden) ties.open = false;
    put("calendar-all", t("Equally long runs", "Séries de même longueur") + " · " + runs.length);
    el("calendar-runs").replaceChildren(...(ties.hidden ? [] : runs.map((p) => node("li", dates(p)))));
    grid.replaceChildren(...calendar.months.map(monthRow));
    inspectMonth(selected);
  }
  panel.ontoggle = render;
  hours.onchange = minutes.onchange = render;
  years.onchange = () => selectYear(Number(years.value));
  el("calendar-back").onclick = () => {
    const button = grid.children[selected];
    inspectMonth(-1);
    button?.focus();
  };
  for (const day of [1, 5, 10, 15, 20, 25, 31]) {
    const tick = node("span", String(day));
    tick.style.gridColumn = String(day);
    el("calendar-axis").append(tick);
  }
  reset();
  return { update, reset, current: () => state };
};
