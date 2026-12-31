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
  // Compare only measured nights. Time above the goal on one night never
  // erases a shortfall on another, and the period may cross New Year.
  function goal(days, dates, threshold) {
    let measured = 0, met = 0, below = 0, above = 0;
    const rows = dates.map((day) => {
      const value = days.get(day)?.sleep ?? null;
      if (value == null) return { day, value, delta: null };
      measured++;
      const delta = value - threshold;
      if (delta < 0) below -= delta;
      else {
        met++;
        above += delta;
      }
      return { day, value, delta };
    });
    return { rows, measured, met, below, above };
  }
  return { count, goal };
})();

// A threshold changes only this open view. Reuse the report year and the existing
// night selection so counts still match when the chart shows HRV or a single month.
export const CalendarView = ({ el, t, node, put, selectYear, canExplore, explore }) => {
  const panel = el("calendar");
  const years = el("calendar-year");
  const hours = el("calendar-hours");
  const minutes = el("calendar-minutes");
  let preferredMinutes = "0";
  const grid = el("calendar-grid");
  const inspect = el("calendar-inspect");
  const end = el("goal-end");
  let state = null, selected = -1, twoWeeks = false, latest = "";
  const options = (n) => Array.from({ length: n }, (_, i) => new Option(String(i).padStart(2, "0"), String(i)));
  hours.replaceChildren(...options(25));
  minutes.replaceChildren(...options(60));

  function reset() {
    state = null;
    selected = -1;
    minutes.disabled = minutes.options[0].disabled = false;
    hours.value = "7";
    preferredMinutes = minutes.value = "0";
    panel.open = el("calendar-ties").open = false;
    el("calendar-ties").hidden = inspect.hidden = true;
    years.replaceChildren();
    latest = end.value = end.min = end.max = "";
    clearGoal();
    switchPeriod(false);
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
      const ordered = [...model.days.keys()].sort();
      end.min = ordered[0];
      latest = end.max = ordered.at(-1);
      if (model.weekEnd && model.weekEnd > end.max) end.max = model.weekEnd;
      if (model.weekEnd && model.weekEnd < end.min) end.min = model.weekEnd;
      el("goal-latest").hidden = end.min === end.max;
    }
    if (state?.model !== model || state?.year !== data.year) {
      const last = data.days.filter((d) => d.row).at(-1).day;
      end.value = model.weekEnd && QuickNights.weeks(model.weekEnd).flat().includes(last) ? model.weekEnd : last;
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
      if (value != null && canExplore(day)) {
        const button = node("button", "");
        button.setAttribute("aria-label", t("Explore this night", "Explorer cette nuit") + " · " + fmt.date(day, true));
        button.setAttribute("aria-haspopup", "dialog");
        button.append(time);
        button.onclick = () => {
          // A tap need not focus the button. Escape should return to this row.
          button.focus({ preventScroll: true });
          explore(day);
        };
        row.append(button);
      } else row.append(time);
      row.append(node("b", value == null ? "" : SleepLog.duration(value)), node("span", label));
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

  function switchPeriod(short) {
    twoWeeks = short;
    el("calendar-annual").setAttribute("aria-pressed", String(!short));
    el("calendar-two-weeks").setAttribute("aria-pressed", String(short));
    for (const key of ["year-pick", "results", "chart"]) el("calendar-" + key).hidden = short;
    el("goal-date").hidden = el("goal-results").hidden = !short;
    el("goal-chart").hidden = true;
    render();
  }

  function clearGoal() {
    for (const id of ["days", "caption", "count", "range", "missing", "week", "above", "below", "error", "night", "value", "target"])
      el("goal-" + id).replaceChildren();
    el("goal-error").hidden = el("goal-chart").hidden = el("goal-summary").hidden = true;
    el("goal-week").hidden = el("goal-one").hidden = true;
    el("goal-one").removeAttribute("style");
    end.removeAttribute("aria-invalid");
  }

  function renderGoal(seconds, limit) {
    clearGoal();
    const { fmt, model } = state;
    if (!end.value || !end.validity.valid) {
      end.setAttribute("aria-invalid", "true");
      el("goal-error").hidden = false;
      put("goal-error", t("Choose a date in this range", "Choisissez une date dans cette période") +
        " · " + fmt.span(end.min, end.max, true));
      return;
    }
    const dates = QuickNights.weeks(end.value).flat();
    const { measured, met, above, below, rows } = SleepCalendar.goal(model.days, dates, seconds);
    el("goal-summary").hidden = false;
    const total = (n) => SleepTotals.duration(Math.round(n), fmt) || "0 min";
    const span = fmt.span(dates[0], end.value, true);
    put("goal-range", t("At least ", "Au moins ") + limit + " · " + span);
    const missing = dates.length - measured;
    put("goal-missing", missing ? t("Dates without a reading", "Dates sans mesure") + " · " + missing : "");
    el("goal-differences").hidden = measured < 2;
    el("goal-chart").hidden = !measured;
    el("goal-table").hidden = measured === 1;
    if (measured === 1) {
      const { day, value, delta } = rows.find((r) => r.value != null);
      const single = el("goal-one");
      single.hidden = false;
      put("goal-count", delta === 0 ? t("Right on target", "Objectif atteint pile") :
        total(Math.abs(delta)) + (delta < 0 ? t(" less", " de moins") : t(" more", " de plus")));
      put("goal-range", t("Goal", "Objectif") + " · " + limit + " · " + span);
      put("goal-night", fmt.nights(1) + " · " + fmt.date(day, true));
      put("goal-value", total(value));
      put("goal-target", total(seconds));
      const longest = Math.max(value, seconds);
      single.style.setProperty("--actual", value / longest * 100 + "%");
      single.style.setProperty("--target", seconds / longest * 100 + "%");
      return;
    }
    put("goal-count", measured
      ? t(met + " of ", met + " sur ") + fmt.nights(measured)
      : t("No readings", "Aucune mesure"));
    if (!measured) return;
    put("goal-below", total(below));
    put("goal-above", total(above));
    // Take the seven calendar dates first. A missing reading must not pull in an older night.
    const week = rows.slice(-7).filter(row => row.value != null);
    if (week.length > 1) {
      const sum = week.reduce((s, r) => s + r.value, 0);
      const hits = week.filter(r => r.delta >= 0).length;
      const label = t("7 days", "7 jours") + " · " + fmt.span(dates.at(-7), end.value, true);
      el("goal-week").append(node("strong", label),
        t("Goal met on " + hits + " of ", "Objectif atteint · " + hits + " sur ") + fmt.nights(week.length) +
        " · " + total(sum) + t(" asleep", " de sommeil") +
        " · " + total(sum / week.length) + t(" per recorded night", " par nuit mesurée"));
      el("goal-week").hidden = false;
    }
    put("goal-caption", t("Compared with ", "Écart par rapport à ") + limit + " (h:mm:ss)");
    const scale = Math.max(1, ...rows.map(({ delta }) => Math.abs(delta)));
    for (const { day, value, delta } of rows.reverse()) {
      const row = node("tr", "");
      const date = node("th", "");
      date.scope = "row";
      const time = node("time", fmt.date(day));
      time.dateTime = day;
      date.append(time);
      row.append(date);
      if (delta == null) {
        const empty = node("td", t("No reading", "Sans mesure"));
        empty.colSpan = 2;
        row.append(empty);
      } else {
        const diff = node("td", "");
        const bar = node("span", "");
        bar.setAttribute("aria-hidden", "true");
        bar.style.setProperty("--size", Math.abs(delta) * 50 / scale + "%");
        const sign = delta < 0 ? "−" : delta > 0 ? "+" : "";
        diff.className = delta < 0 ? "under" : delta > 0 ? "over" : "equal";
        diff.append(bar, node("b", sign + SleepLog.duration(Math.abs(delta))));
        row.append(node("td", SleepLog.duration(value)), diff);
      }
      el("goal-days").append(row);
    }
  }

  function render() {
    if (!state || !panel.open) return;
    const h = Number(hours.value);
    // Typing 08 can select 00 first. Clamp the display at either end of
    // the range without replacing minutes the user chose for other hours.
    minutes.disabled = h === 24;
    minutes.options[0].disabled = h === 0;
    minutes.value = h === 24 ? "0" : h === 0 && preferredMinutes === "0" ? "1" : preferredMinutes;
    const seconds = (h * 60 + Number(minutes.value)) * 60;
    const { fmt, days, year } = state;
    const limit = fmt.value("sleep", seconds);
    if (twoWeeks) return renderGoal(seconds, limit);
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
  function showGoal() {
    // The manual editor can show an earlier fortnight or end on a blank day.
    if (state.model.weekEnd) end.value = state.model.weekEnd;
    switchPeriod(true);
  }
  el("calendar-annual").onclick = () => switchPeriod(false);
  el("calendar-two-weeks").onclick = () => switchPeriod(true);
  end.oninput = end.onchange = render;
  el("goal-latest").onclick = () => {
    end.value = latest;
    render();
  };
  panel.ontoggle = render;
  hours.onchange = render;
  minutes.onchange = () => {
    preferredMinutes = minutes.value;
    render();
  };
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
  return { update, reset, showGoal, current: () => state };
};
