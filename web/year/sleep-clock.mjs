// Keep only half-hour counts. A bedtime or a wake-up can be missing independently.
export const SleepClock = (() => {
  const time = (minutes) =>
    String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0");
  const range = (i) => time(30 * i) + "–" + time(30 * i + 29);

  function count(nights, key) {
    const bins = Array(48).fill(0);
    let total = 0;
    for (const night of nights) {
      if (night[key] == null) continue;
      bins[Math.floor(night[key] / 30)]++;
      total++;
    }
    const top = Math.max(...bins);
    const peaks = [];
    if (top) bins.forEach((n, i) => { if (n === top) peaks.push(i); });
    return { bins, total, peaks };
  }

  function summarize(model, year) {
    const nights = model.byYear.get(year);
    if (!nights?.length) return null;
    const bed = count(nights, "bed");
    const wake = count(nights, "wake");
    const max = Math.max(...bed.bins, ...wake.bins);
    return max ? { bed, wake, max } : null;
  }

  return { summarize, range };
})();

// The report year follows the night, even if its bedtime was on New Year's Eve.
export const SleepClockView = ({ el, t, put, node, selectYear }) => {
  const panel = el("timing");
  const picker = el("timing-year");
  const canvas = el("timing-chart");
  const slot = el("timing-slot");
  let chart = null;

  function summary(series, title, fmt) {
    const n = series.peaks.length;
    if (!n) return { title, focus: t("No times", "Sans horaire"), count: "" };
    const first = series.peaks[0];
    const focus = n === 1 ? SleepClock.range(first) : n + t(" slots tied", " ex æquo");
    const count = series.bins[first] + t(" of ", " sur ") + fmt.nights(series.total) + (n === 1 ? "" : t(" each", " chacun"));
    return { title, focus, count };
  }

  function inspect(i) {
    if (!chart) return;
    const { counts, content } = chart;
    const range = SleepClock.range(i);
    const label = (key) => content[key].title + " · " + (counts[key].total ? counts[key].bins[i] : t("No times", "Sans horaire"));
    const reading = label("bed") + " / " + label("wake");
    put("timing-reading", range + " · " + reading);
    slot.value = String(i);
    slot.setAttribute("aria-valuetext", range + ", " + reading);
    YearArt.clockChart(canvas, counts, content.year, i);
  }

  function clear() {
    chart = null;
    canvas.width = 0;
    slot.value = "0";
    slot.removeAttribute("aria-valuetext");
    el("timing-body").hidden = true;
    el("timing-table").open = false;
    el("timing-counts").replaceChildren();
    el("timing-peaks").replaceChildren();
    put("timing-reading", "");
    put("timing-coverage", "");
  }

  function reset() {
    clear();
    picker.replaceChildren();
    panel.open = false;
    panel.hidden = true;
  }

  function update(model, year, fmt, direct) {
    if (!picker.length) {
      const hasTimes = model.years.some((y) => model.byYear.get(y).some((r) => r.bed != null || r.wake != null));
      panel.hidden = !direct && !hasTimes;
      if (panel.hidden) return;
      picker.replaceChildren(...model.years.map((y) => new Option(String(y), String(y))));
      picker.disabled = picker.length === 1;
    }
    picker.value = String(year);
    const counts = SleepClock.summarize(model, year);
    el("timing-empty").hidden = Boolean(counts);
    if (!counts) return clear();
    const content = {
      year,
      title: t("My sleep clock", "Mon rythme de sommeil"),
      unit: "30 min",
      caption: model.apple ? t("Most frequent half hours", "Créneaux les plus fréquents") :
        t("Time in bed · Most frequent start and end times", "Temps au lit · Débuts et fins les plus fréquents"),
      bed: summary(counts.bed, fmt.metricLabels.bed, fmt),
      wake: summary(counts.wake, fmt.metricLabels.wake, fmt),
    };
    const sameYear = chart?.content.year === year;
    chart = { counts, content };
    el("timing-body").hidden = false;
    put("timing-coverage", fmt.nights(model.byYear.get(year).length) + t(
      " in the report. Each time is counted separately when available.",
      " dans le bilan. Chaque horaire disponible compte séparément.",
    ) + (model.apple ? "" : t(
      " Oura shows the start and end of time in bed. You may fall asleep later and wake up earlier.",
      " Le coucher et le lever délimitent le temps au lit. Vous pouvez vous endormir plus tard et vous réveiller plus tôt.",
    )));
    el("timing-peaks").replaceChildren(...["bed", "wake"].map((key) => {
      const { title, focus, count } = content[key];
      const group = document.createElement("div");
      group.append(node("h3", title), node("strong", focus), node("span", count));
      return group;
    }));
    put("timing-bed", content.bed.title);
    put("timing-wake", content.wake.title);
    el("timing-counts").replaceChildren(...counts.bed.bins.map((_, i) => {
      const row = document.createElement("tr");
      const th = node("th", SleepClock.range(i));
      th.scope = "row";
      row.append(th);
      for (const key of ["bed", "wake"]) {
        const { total, bins, peaks } = counts[key];
        const cell = node("td", total ? String(bins[i]) : "–");
        if (peaks.includes(i)) cell.className = "peak";
        row.append(cell);
      }
      return row;
    }));
    inspect(sameYear ? Number(slot.value) : counts.bed.peaks[0] ?? counts.wake.peaks[0]);
  }

  picker.onchange = () => selectYear(Number(picker.value));
  slot.oninput = () => inspect(Number(slot.value));
  canvas.onclick = (event) => {
    const box = canvas.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width - 0.5;
    const y = (event.clientY - box.top) / box.height - 0.5;
    if (Math.hypot(x, y) < 0.16) return;
    const angle = Math.atan2(x, -y);
    inspect((Math.floor(angle * 24 / Math.PI) + 48) % 48);
  };
  return { update, reset, current: () => chart };
};
