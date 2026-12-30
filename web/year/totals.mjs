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

  // Both pickers use seconds. Only the daily sheet includes rows for missing dates.
  function selection(plan, first, last, fmt) {
    if (!plan?.keys.includes("sleep")) return "";
    const days = 1 + (Date.parse(last) - Date.parse(first)) / 86400000;
    if (!Number.isInteger(days) || days < 1) return "";
    let count = 0, seconds = 0;
    for (const { sleep } of plan.rows) {
      if (sleep == null) continue;
      count++;
      seconds += sleep;
    }
    const { t } = fmt;
    const number = n => n.toLocaleString(t("en-US", "fr-CA"));
    const coverage = number(count) + " / " + number(days) +
      (days === 1 ? t(" night recorded", " nuit mesurée") : t(" nights recorded", " nuits mesurées"));
    if (!count) return t("No sleep readings", "Aucune mesure de sommeil") + " · " + coverage;
    const totals = stats({ count, seconds });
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

  function csv({ year, months }) {
    const rows = months.map(({ count, seconds, mean }, i) => [year + "-" + two(i + 1), count, seconds, mean].join(","));
    return ["month,recorded_nights,total_sleep_seconds,mean_sleep_seconds", ...rows, ""].join("\r\n");
  }

  function render(model, year, fmt, { el, put, node, selectYear, download }) {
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
  return { clock, duration, summarize, selection, csv, render };
})();
