// Work in calendar dates. A change of time zone or a 23-hour day must not move an entry.
export const QuickNights = (() => {
  const iso = (stamp) => new Date(stamp).toISOString().slice(0, 10);
  const pad = (n) => String(n).padStart(2, "0");

  function duration(h, m) {
    h = h.trim();
    m = m.trim();
    if (!h && !m) return null;
    if (!/^\d{1,2}$/.test(h) || Number(h) > 24) return "hours";
    if (!/^\d{1,2}$/.test(m) || Number(m) >= 60) return "minutes";
    const minutes = Number(h) * 60 + Number(m);
    return minutes > 0 && minutes <= 1440 ? minutes * 60 : "duration";
  }

  function weeks(end) {
    const last = Date.parse(end);
    return [13, 6].map((offset) => Array.from({ length: 7 }, (_, i) => iso(last - (offset - i) * 86400000)));
  }

  function compare(periods, readings, median) {
    const values = periods.map((dates) => dates.map((day) => readings.get(day)).filter(Number.isFinite));
    const counts = values.map((list) => list.length);
    const medians = values.map(median);
    const change = counts.every((n) => n >= 5) ? medians[1] - medians[0] : null;
    return { counts, medians, change };
  }

  function time(seconds) {
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const base = hours ? hours + " h " + pad(minutes % 60) : minutes + " min";
    if (!minutes) return "30 s";
    return seconds % 60 ? base + (hours ? " min 30 s" : " 30 s") : base;
  }

  function difference(change, t) {
    return change == null
      ? t("Enter at least five nights in each week to see the difference.", "L’écart apparaît dès cinq nuits par semaine.")
      : change === 0
        ? t("The two medians are equal.", "Les deux médianes sont égales.")
        : t(
            time(Math.abs(change)) + (change > 0 ? " more" : " less") + " in the later week.",
            time(Math.abs(change)) + (change > 0 ? " de plus" : " de moins") + " la deuxième semaine.",
          );
  }

  // Use the two exact seven-day windows from the editor even if their first
  // or last date was blank. Splitting just the measured dates would move the boundary.
  function report(model, year, median) {
    if (!model.manual || !model.weekEnd) return null;
    const periods = weeks(model.weekEnd);
    const days = periods.flat();
    if (!days.some((day) => day.startsWith(year + "-") && model.days.has(day))) return null;
    const readings = new Map(days.map((day) => [day, model.days.get(day)?.sleep]));
    const result = compare(periods, readings, median);
    return result.change == null ? null : { ...result, periods };
  }


  function setup({ el, node, put, t, format, median, showReport }) {
    const dialog = el("quick-dialog");
    const end = el("quick-end");
    const tabs = [el("quick-earlier"), el("quick-later")];
    const rows = el("quick-rows");
    const readings = new Map();
    let periods, selected, dates;

    function update() {
      const { counts, medians, change } = compare(periods, readings, median);
      const ceiling = Math.max(36000, ...periods.flat().map((day) => readings.get(day) || 0));
      tabs.forEach((button, i) => {
        button.setAttribute("aria-pressed", String(i === selected));
        const days = periods[i];
        button.querySelector(".quick-period").textContent = dates.formatRange
          ? dates.formatRange(new Date(days[0]), new Date(days[6]))
          : format().span(days[0], days[6], true);
        button.querySelector("b").textContent = medians[i] == null ? "–" : time(medians[i]);
        button.querySelector("small").textContent = t("Median", "Médiane") + " · " + counts[i] + "/7";
        const bars = days.map((day) => {
          const bar = node("i", "");
          if (readings.has(day)) bar.style.height = (readings.get(day) / ceiling) * 100 + "%";
          return bar;
        });
        button.querySelector(".quick-bars").replaceChildren(...bars);
      });
      put("quick-change", difference(change, t));
      const outside = readings.size - counts[0] - counts[1];
      el("quick-outside").hidden = outside === 0;
      put(
        "quick-outside",
        outside
          ? t("Outside these two weeks · " + outside + " · Show", "Hors de ces deux semaines · " + outside + " · Voir")
          : "",
      );
      put("quick-count", readings.size ? format().nights(readings.size) : "");
    }

    function warn(message = "") {
      for (const box of rows.querySelectorAll("[aria-invalid]")) {
        box.removeAttribute("aria-invalid");
        box.removeAttribute("aria-describedby");
      }
      put("quick-error", message);
      el("quick-error").hidden = !message;
    }

    function ready() {
      for (const row of rows.children) {
        const [h, m] = row.querySelectorAll("input");
        const error = duration(h.value, m.value);
        if (typeof error !== "string") continue;
        const message = {
          hours: t("Enter whole hours from 0 to 24.", "Saisissez un nombre entier d’heures de 0 à 24."),
          minutes: t("Enter minutes from 0 to 59.", "Saisissez les minutes de 0 à 59."),
          duration: t("Enter 1 min to 24 h, or leave both boxes empty.", "Indiquez de 1 min à 24 h ou laissez les deux cases vides."),
        };
        row.append(el("quick-error"));
        warn(row.querySelector("time").textContent + " · " + message[error]);
        const box = error === "minutes" ? m : h;
        box.setAttribute("aria-invalid", "true");
        box.setAttribute("aria-describedby", "quick-error");
        box.focus({ preventScroll: true });
        row.scrollIntoView({ block: "center" });
        return false;
      }
      return true;
    }

    function paint(index) {
      selected = index;
      warn();
      rows.after(el("quick-error"));
      rows.replaceChildren();
      for (const day of periods[index].slice().reverse()) {
        const row = node("div", "");
        const label = node("time", format().date(day));
        const fields = node("div", "");
        label.dateTime = day;
        const minutes = readings.get(day) / 60;
        const box = (name, value) => {
          const input = node("input", "");
          input.type = "text";
          input.autocomplete = "off";
          input.inputMode = "numeric";
          input.enterKeyHint = "next";
          input.setAttribute("aria-label", format().date(day, true) + " · " + name);
          if (Number.isFinite(value)) input.value = value;
          fields.append(input);
          return input;
        };
        row.append(label, fields);
        const h = box(t("Hours", "Heures"), Math.floor(minutes / 60));
        fields.append(node("span", "h"));
        const m = box("Minutes", minutes % 60);
        if (m.value) m.value = pad(m.value);
        fields.append(node("span", "min"));
        row.oninput = () => {
          if (row.contains(el("quick-error"))) warn();
          const value = duration(h.value, m.value);
          if (Number.isFinite(value)) readings.set(day, value);
          else readings.delete(day);
          update();
        };
        row.onpaste = (event) => {
          const match = event.clipboardData?.getData("text").trim().match(/^(\d{1,2})\s*[:h]\s*(\d{2})(?:\s*min)?$/i);
          if (!match) return;
          event.preventDefault();
          h.value = match[1];
          m.value = match[2];
          row.oninput();
        };
        row.onkeydown = (event) => {
          if (event.key !== "Enter" && !(event.key === ":" && event.target === h)) return;
          event.preventDefault();
          const next = event.target === h ? m : row.nextElementSibling?.querySelector("input");
          (next || el("quick-view")).focus();
        };
        rows.append(row);
      }
      update();
    }

    function move(date) {
      if (!ready()) {
        end.value = periods[1][6];
        return;
      }
      periods = weeks(date);
      if (end.value !== date) end.value = date;
      paint(1);
    }
    // Some browsers emit a change for each digit of the year. Wait until
    // the field loses focus before restoring an incomplete date.
    end.onblur = () => {
      if (periods && (!end.value || !end.validity.valid)) end.value = periods[1][6];
    };
    end.onchange = () => {
      if (end.value && end.validity.valid) move(end.value);
    };
    tabs.forEach((button, i) => {
      button.onclick = () => {
        if (ready()) paint(i);
      };
    });
    el("quick-outside").onclick = () => {
      const other = [...readings.keys()]
        .filter((day) => day < periods[0][0] || day > periods[1][6])
        .sort()
        .at(-1);
      if (!other) return;
      move(other < end.min ? end.min : other);
      if (el("quick-outside").hidden) tabs[1].focus();
    };
    el("quick-view").onclick = () => {
      if (!ready()) return;
      if (!readings.size) {
        rows.firstElementChild.append(el("quick-error"));
        warn(t("Enter a night first.", "Saisissez d’abord une nuit."));
        rows.querySelector("input").focus();
        return;
      }
      const nights = [...readings].sort(([a], [b]) => a.localeCompare(b)).map(([day, sleep]) => ({ day, sleep }));
      dialog.close();
      showReport({ source: "manual", nights, view: { weekEnd: periods[1][6] } });
    };

    function empty() {
      readings.clear();
      rows.after(el("quick-error"));
      rows.replaceChildren();
      end.value = end.max = "";
      for (const tab of tabs) {
        for (const child of tab.querySelectorAll(".quick-period, b, small, .quick-bars")) child.replaceChildren();
      }
      for (const name of ["quick-change", "quick-count", "quick-outside"]) put(name, "");
      warn();
      periods = null;
    }
    dialog.addEventListener("close", () => {
      if (!dialog.open) empty();
    });

    return (model) => {
      empty();
      if (model) for (const { day, sleep } of model.days.values()) readings.set(day, sleep);
      dates = new Intl.DateTimeFormat(t("en-US", "fr-CA"), {
        month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
      });
      const now = new Date();
      const today = iso(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
      const last = [...readings.keys()].sort().at(-1);
      end.max = last > today ? last : today;
      end.value = model?.weekEnd || "";
      if (!end.value || !end.validity.valid) end.value = last && last < end.min ? end.min : last || today;
      periods = weeks(end.value);
      paint(1);
      dialog.showModal();
      dialog.scrollTop = 0;
    };
  }

  return { duration, weeks, compare, difference, time, report, setup };
})();
