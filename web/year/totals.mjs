// Use all recorded sleep in the report year, even with a zoom or a sparse metric selected.
export const SleepTotals = (() => {
  const two = (n) => String(n).padStart(2, "0");
  function clock(seconds) {
    if (seconds == null) return "–";
    return Math.floor(seconds / 3600) + ":" + two(Math.floor(seconds / 60) % 60) + ":" + two(seconds % 60);
  }

  function duration(seconds, fmt) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;
    const parts = [];
    if (hours) parts.push(hours.toLocaleString(fmt.t("en-US", "fr-CA")) + " h");
    if (minutes) parts.push(minutes + " min");
    if (seconds % 60) parts.push((seconds % 60) + " s");
    return parts.join(" ");
  }

  // Round only after adding the original durations. Every night has the same weight.
  const stats = ({ count, seconds }) => ({
    count,
    seconds: count ? Math.round(seconds) : null,
    mean: count ? Math.round(seconds / count) : null,
  });

  function readings(rows) {
    let count = 0, seconds = 0;
    for (const { sleep } of rows) {
      if (sleep == null) continue;
      count++;
      seconds += sleep;
    }
    return stats({ count, seconds });
  }

  // Both pickers use seconds. Only the daily sheet includes rows for missing dates.
  function selection(plan, first, last, fmt, filtered = false) {
    if (!plan?.keys.includes("sleep")) return "";
    const days = 1 + (Date.parse(last) - Date.parse(first)) / 86400000;
    if (!Number.isInteger(days) || days < 1) return "";
    const totals = readings(plan.rows);
    const { count } = totals;
    const { t } = fmt;
    const number = n => n.toLocaleString(t("en-US", "fr-CA"));
    const coverage = number(count) + " / " + number(days) +
      (filtered ? t(" nights included", " nuits retenues") :
        days === 1 ? t(" night recorded", " nuit mesurée") : t(" nights recorded", " nuits mesurées"));
    if (!count) return t("No sleep readings", "Aucune mesure de sommeil") + " · " + coverage;
    return [
      duration(totals.seconds, fmt) + t(" asleep", " de sommeil"),
      duration(totals.mean, fmt) + t(" per recorded night", " par nuit mesurée"),
      coverage,
    ].join(" · ");
  }

  function summarize(model, year) {
    const nights = model.byYear.get(year);
    const months = Array.from({ length: 12 }, () => ({ count: 0, seconds: 0 }));
    let first = nights[0].day, last = first, total = 0;
    for (const { day, sleep } of nights) {
      if (day < first) first = day;
      if (day > last) last = day;
      const month = months[Number(day.slice(5, 7)) - 1];
      month.count++;
      month.seconds += sleep;
      total += sleep;
    }
    return {
      year, first, last,
      ...stats({ count: nights.length, seconds: total }),
      months: months.map(stats),
    };
  }

  const header = "month,recorded_nights,total_sleep_seconds,mean_sleep_seconds";
  const line = (date, { count, seconds, mean }) => [date, count, seconds, mean].join(",");

  function csv({ year, months }) {
    return [header, ...months.map((m, i) => line(year + "-" + two(i + 1), m)), ""].join("\r\n");
  }

  // Include empty months and whole missing years within the recorded span.
  // Keep the annual export and its January-to-December bounds independent.
  function history(model) {
    const rows = [];
    const first = model.years.at(-1), last = model.years[0];
    for (let year = first; year <= last; year++) {
      const summary = model.byYear.has(year) ? summarize(model, year) : null;
      const start = year === first ? Number(summary.first.slice(5, 7)) : 1;
      const end = year === last ? Number(summary.last.slice(5, 7)) : 12;
      for (let m = start; m <= end; m++) {
        const month = year + "-" + two(m);
        const days = new Date(Date.UTC(year, m, 0)).getUTCDate();
        const values = summary ? summary.months[m - 1] : stats({ count: 0, seconds: 0 });
        rows.push({ month, days, ...values });
      }
    }
    return rows;
  }

  function clearHistory(el) {
    el("months-list").replaceChildren();
    el("months-file").onclick = null;
  }

  function showHistory(model, fmt, { el, node, download }) {
    const dialog = el("months-dialog");
    const rows = history(model);
    const items = rows.map(({ month, count, days, mean }) => {
      const tr = node("tr", "");
      const label = node("th", fmt.months[Number(month.slice(5)) - 1] + " " + month.slice(0, 4));
      label.scope = "row";
      tr.append(label, node("td", count + "/" + days), node("td", clock(mean)));
      return tr;
    });
    el("months-list").replaceChildren(...items.reverse());
    el("months-file").onclick = () => {
      const text = [header, ...rows.map(row => line(row.month, row)), ""].join("\r\n");
      download(new Blob([text], { type: "text/csv;charset=utf-8" }),
        (model.demo ? "oura-demo-" : "oura-") + "sleep-months-all.csv");
    };
    dialog.onclose = () => { if (!dialog.open) clearHistory(el); };
    dialog.showModal();
    dialog.scrollTop = el("months-scroll").scrollTop = 0;
  }

  function highlights(nights) {
    const sorted = [...nights].sort((a, b) => a.day < b.day ? 1 : a.day > b.day ? -1 : 0);
    const { day, sleep } = sorted[0];
    const times = sorted.map(r => r.sleep);
    const longest = Math.max(...times), shortest = Math.min(...times);
    const latest = { day, sleep, recent: true, kind: "", count: 1 };
    if (shortest === longest && times.length > 1) {
      return [{ ...latest, kind: "same", count: times.length }];
    }
    const result = [latest];
    if (times.length > 1) {
      for (const [kind, seconds] of [["long", longest], ["short", shortest]]) {
        const matches = sorted.filter(r => r.sleep === seconds);
        const hit = { day: matches[0].day, sleep: seconds, recent: sleep === seconds, kind, count: matches.length };
        if (hit.recent) result[0] = hit;
        else result.push(hit);
      }
    }
    return result;
  }

  const highlightsLabel = t => t("Latest, longest and shortest nights", "Dernière nuit, plus longue et plus courte");

  function showHighlights(model, year, fmt, { el, node, seeNight }) {
    const { t } = fmt;
    const names = {
      long: t("Longest", "La plus longue"),
      short: t("Shortest", "La plus courte"),
      same: t("All nights equal", "Durées identiques"),
    };
    el("night-picks-title").textContent = t("Nights in ", "Nuits de ") + year;
    el("totals-picks").textContent = model.byYear.get(year).length === 1
      ? t("Check the recorded night", "Vérifier la nuit mesurée")
      : highlightsLabel(t);
    el("night-picks").replaceChildren(...highlights(model.byYear.get(year)).map(hit => {
      const button = node("button", "");
      const label = [hit.recent && t("Latest recorded night", "Dernière nuit mesurée"), names[hit.kind]].filter(Boolean);
      const date = node("time", fmt.date(hit.day, true));
      date.dateTime = hit.day;
      button.append(node("span", label.join(" · ")), node("strong", clock(hit.sleep)), date);
      if (hit.count > 1) button.append(node("small", fmt.nights(hit.count) +
        t(" tied · latest shown", " ex æquo · date la plus récente")));
      const end = model.otherEndDates?.get(hit.day);
      if (end) button.append(node("small", fmt.endDate(end)));
      button.onclick = () => seeNight(hit.day);
      return button;
    }));
  }

  function render(model, year, fmt, helpers) {
    const { el, put, node, selectYear, download } = helpers;
    showHighlights(model, year, fmt, helpers);
    const totals = summarize(model, year);
    const picker = el("totals-year");
    picker.replaceChildren(...model.years.map((y) => new Option(String(y), String(y))));
    picker.value = String(year);
    picker.disabled = model.years.length === 1;
    picker.onchange = () => selectYear(Number(picker.value));
    put("totals-span", fmt.span(totals.first, totals.last) + " · " + fmt.nights(totals.count));
    const total = duration(totals.seconds, fmt);
    put("totals-sum", total);
    const mean = duration(totals.mean, fmt);
    put("totals-mean", mean);
    // A single night gets its exact duration. A manual journal may span several years.
    const showReading = totals.count === 1 || model.manual;
    el("sleep-result").hidden = !showReading;
    put("sleep-reading", showReading ? mean : "");
    put("sleep-caption", !showReading ? "" : totals.count === 1
      ? fmt.t("asleep", "de sommeil")
      : fmt.t("per night on average", "par nuit en moyenne"));
    put("totals-label", fmt.t("Time asleep in ", "Sommeil en ") + year + " · " + total);
    const rows = totals.months.map(({ count, seconds, mean }, i) => {
      const row = node("tr", "");
      const label = node("th", fmt.months[i]);
      label.scope = "row";
      const average = node("td", clock(mean));
      if (mean != null) {
        const bar = node("i", "");
        bar.style.width = (mean / 86400) * 100 + "%";
        average.append(bar);
      }
      row.append(label, node("td", count), node("td", clock(seconds)), average);
      return row;
    });
    el("totals-rows").replaceChildren(...rows);
    el("totals-csv").onclick = () => download(
      new Blob([csv(totals)], { type: "text/csv;charset=utf-8" }),
      (model.demo ? "oura-demo-" : "oura-") + "sleep-months-" + year + ".csv",
    );
  }
  return { clock, duration, readings, summarize, selection, csv, highlights, highlightsLabel, render, history, showHistory, clearHistory };
})();
