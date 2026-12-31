// Work in calendar dates. A change of time zone or a 23-hour day must not move an entry.
export const QuickNights = (() => {
  const iso = (stamp) => new Date(stamp).toISOString().slice(0, 10);
  const pad = (n) => String(n).padStart(2, "0");

  const clock = (value) => value?.trim().match(/^(\d{1,2}):(\d{2}):00$/)
    || value?.trim().match(/^(\d{1,2})\s*[:h]\s*(\d{1,2})(?:\s*m(?:in)?)?$/i);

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

  // Only match dates in the two displayed weeks. A slash date with a
  // trailing year needs one explicit order for the entire selection.
  function paste(text, periods, readings, order) {
    if (text.length > 2048) return { error: "limit" };
    const rows = text.replace(/(?:\r\n?|\n)$/, "").split(/\r\n?|\n/);
    const minutes = rows[0] === "day\tsleep_minutes";
    const header = minutes || /^Date\t(?:Time asleep|Sommeil)$/.test(rows[0]) ? 1 : 0;
    if (rows.length - header > 14) return { error: "limit" };
    const dates = periods.flat();
    const nights = [];
    const seen = new Set();
    for (let i = header; i < rows.length; i++) {
      const line = i + 1;
      const cells = rows[i].split("\t");
      if (cells.length !== 2) return { error: "columns", line };
      const [date, value] = cells.map(cell => cell.trim());
      const isoDay = date.match(/^(\d{4})([-/])(\d{1,2})\2(\d{1,2})$/);
      const local = date.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
      if (!isoDay && !local) return { error: "date", line };
      if (local && order !== "dmy" && order !== "mdy") return { error: "order" };
      const year = isoDay ? isoDay[1] : local[3];
      const month = isoDay ? isoDay[3] : local[order === "dmy" ? 2 : 1];
      const number = isoDay ? isoDay[4] : local[order === "dmy" ? 1 : 2];
      const suffix = year + "-" + pad(month) + "-" + pad(number);
      const day = dates.find(day => day.endsWith(suffix));
      if (!day) return { error: "date", line };
      if (seen.has(day)) return { error: "duplicate", line };
      seen.add(day);
      if (!value) continue;
      const match = clock(value);
      const sleep = minutes
        ? (/^\d{1,4}$/.test(value) ? Number(value) * 60 : null)
        : match && duration(match[1], match[2]);
      if (!Number.isFinite(sleep) || !sleep || sleep > 86400) return { error: "duration", line };
      if (!readings.has(day)) nights.push([day, sleep]);
      else if (readings.get(day) !== sleep) return { error: "conflict", line };
    }
    if (!nights.length) return { error: "empty" };
    return { nights: nights.sort(([a], [b]) => a.localeCompare(b)) };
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
      ? t("Compare with five nights in each week.", "Écart dès cinq nuits par semaine.")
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

  // Go back through every recorded date, then wrap to the most recent one.
  // On the way back to a previously viewed fortnight, keep its blank last days.
  function otherWindow(periods, readings, anchors, minimum) {
    let earlier = "", later = "";
    for (const day of readings.keys()) {
      if (day < periods[0][0] && day > earlier) earlier = day;
      if (day > periods[1][6] && day > later) later = day;
    }
    const day = earlier || later;
    if (!day) return null;
    for (const end of anchors) {
      if (end >= day && weeks(end)[0][0] <= day) return { day, end };
    }
    return { day, end: day < minimum ? minimum : day };
  }

  function setup({ el, node, put, t, format, median, showReport, setEditing, discard }) {
    const dialog = el("quick-dialog");
    const end = el("quick-end");
    const todayButton = el("quick-today");
    const tabs = [el("quick-earlier"), el("quick-later")];
    const rows = el("quick-rows");
    const readings = new Map();
    const anchors = new Set();
    const edits = new Set();
    const retry = el("quick-retry-date");
    let periods, selected, dates, weekday, original, lastKnown, reportEnd, choseWeeks, comparison;

    const summary = el("quick-summary");
    function showWeek(count) {
      summary.replaceChildren();
      // An unfinished entry isn't a missing night. Wait to show the average.
      summary.hidden = !!comparison || count < 2 || [...rows.children].some(row => {
        const [h, m] = row.querySelectorAll("input");
        return typeof duration(h.value, m.value) === "string";
      });
      if (summary.hidden) return;
      const days = periods[selected];
      const fmt = format();
      const { seconds, mean } = SleepTotals.readings(days.map(day => ({ sleep: readings.get(day) })));
      const header = node("div", "");
      header.append(node("span", fmt.span(days[0], days[6], true)), node("span", count + t(" / 7 nights", " / 7 nuits")));
      const values = node("div", "");
      for (const [title, value] of [
        [t("Total sleep", "Sommeil cumulé"), seconds],
        [t("Per recorded night", "Par nuit mesurée"), mean],
      ]) {
        const label = node("span", title);
        label.append(node("b", SleepTotals.duration(value, fmt)));
        values.append(label);
      }
      summary.append(header, values);
    }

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
      put("quick-change", comparison ? "" : difference(change, t));
      showWeek(counts[selected]);
      const outside = readings.size - counts[0] - counts[1];
      el("quick-outside").hidden = outside === 0;
      put(
        "quick-outside",
        outside
          ? t("Outside these two weeks · " + outside + " · Show", "Hors de ces deux semaines · " + outside + " · Voir")
          : "",
      );
      const starting = !original && !readings.size && !edits.size;
      el("quick-begin").hidden = !starting;
      el("quick-done").hidden = starting;
      if (comparison) {
        const matched = [...readings.keys()].filter(day => comparison.primary.days.has(day)).length;
        put("quick-count", readings.size ? t("Shared", "En commun") + " · " + matched + "/" + readings.size : "");
      } else put("quick-count", readings.size ? format().nights(readings.size) : "");
      el("quick-keep").hidden = !!comparison || reportEnd === periods[1][6];
      put("quick-keep-note", el("quick-keep").hidden ? "" :
        t("Report weeks end on ", "Les semaines du bilan se terminent le ") + format().date(reportEnd, true) + ".");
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

    function setReading(day, value) {
      if (Number.isFinite(value)) readings.set(day, value);
      else readings.delete(day);
      if (value === (original?.days.get(day)?.sleep ?? null)) edits.delete(day);
      else edits.add(day);
    }

    function pasteError({ error, line }) {
      const messages = {
        limit: t("Copy at most 14 rows of dates and durations.", "Copiez au plus 14 lignes de dates et de durées."),
        date: t("Paste one duration or use a wake date in these two weeks (YYYY-MM-DD). For other weeks, change Through first.",
          "Collez une seule durée ou indiquez une date de réveil de ces deux semaines (AAAA-MM-JJ). Pour d’autres dates, changez d’abord « Jusqu’au »."),
        columns: t("Paste one duration or two columns together, wake date and time asleep.",
          "Collez une seule durée ou deux colonnes ensemble, date du réveil et durée du sommeil."),
        duplicate: t("This wake date appears twice.", "Cette date de réveil apparaît deux fois."),
        conflict: t("A different duration is already entered for this date.",
          "Une autre durée est déjà saisie à cette date."),
        duration: t("Use whole minutes from 0:01 to 24:00. Check the seconds and the units. If you see AM or PM, format the cells as durations using [H]:MM:SS.",
          "Utilisez des minutes entières de 0 h 01 à 24 h. Vérifiez les secondes et les unités. Si le tableur affiche AM ou PM, choisissez le format de durée [H]:MM:SS."),
        empty: t("No new nights in these cells.", "Ces cases ne contiennent aucune nouvelle nuit."),
      };
      return t("No change. ", "Aucun changement. ")
        + (line ? t("Row ", "Ligne ") + line + " · " : "") + messages[error];
    }

    const review = el("quick-review");
    const order = el("review-order");
    const list = el("review-list");
    const add = el("review-add");
    let preview, choices;

    function showPreview(result) {
      preview = result?.nights;
      add.disabled = !preview;
      list.replaceChildren();
      put("review-status", !result ? "" : preview
        ? t("New nights · ", "Nuits à ajouter · ") + preview.length : pasteError(result));
      for (const [day, sleep] of preview || []) {
        const item = node("li", "");
        item.append(node("span", weekday.format(new Date(day)) + " " + format().date(day, true)), node("b", time(sleep)));
        list.append(item);
      }
    }
    function clearPreview() {
      choices = null;
      for (const radio of order.elements) radio.checked = false;
      showPreview(null);
    }
    review.onclose = () => { if (!review.open) clearPreview(); };
    review.oncancel = event => {
      event.preventDefault();
      review.close();
    };
    el("review-cancel").onclick = () => review.close();
    order.onchange = event => showPreview(choices?.[event.target.value]);
    window.addEventListener("pagehide", event => {
      if (event.persisted && review.open) {
        review.close();
        clearPreview();
      }
    });

    function reviewPaste(raw, row) {
      if (review.open || el("quick-values").disabled || !ready()) return;
      const result = paste(raw, periods, readings);
      if (result.error && result.error !== "order") {
        row.append(el("quick-error"));
        warn(pasteError(result));
        row.scrollIntoView({ block: "center" });
        return;
      }
      warn();
      // Keep only the checked dates and lengths, never the clipboard text.
      clearPreview();
      order.hidden = !result.error;
      if (result.error === "order") {
        choices = { dmy: paste(raw, periods, readings, "dmy"), mdy: paste(raw, periods, readings, "mdy") };
      } else showPreview(result);
      review.showModal();
      review.scrollTop = 0;
    }
    add.onclick = () => {
      if (!review.open || !preview) return;
      const nights = preview;
      review.close();
      clearPreview();
      for (const [day, sleep] of nights) setReading(day, sleep);
      setEditing(edits.size > 0);
      paint(nights.some(([day]) => periods[selected].includes(day)) ? selected : 1 - selected);
      tabs[selected].focus();
    };

    function paint(index) {
      refreshLimit();
      selected = index;
      warn();
      rows.after(el("quick-error"));
      rows.replaceChildren();
      for (const day of periods[index].slice().reverse()) {
        const row = node("div", "");
        const label = node("time", "");
        label.append(node("span", weekday.format(new Date(day)) + " "), format().date(day, true));
        if (comparison) {
          const { days, otherEndDates } = comparison.primary;
          const ended = otherEndDates?.get(day);
          const reading = SleepTotals.clock(days.get(day)?.sleep);
          label.append(node("span", "A · " + reading + (ended ? " · " + format().endDate(ended) : "")));
        }
        const fields = node("div", "");
        label.dateTime = day;
        const minutes = readings.get(day) / 60;
        const box = (name, value) => {
          const input = node("input", "");
          input.type = "text";
          input.autocomplete = "off";
          input.inputMode = "numeric";
          input.enterKeyHint = "next";
          input.setAttribute("aria-label", label.textContent + (comparison ? " · B · " : " · ") + name);
          if (Number.isFinite(value)) input.value = value;
          // After a touch scroll Chromium can focus an empty box without
          // placing a caret in it. The first keystroke would then disappear.
          input.onfocus = () => {
            if (!input.value) input.setSelectionRange(0, 0);
          };
          // On first contact, typing a correction should replace the old
          // number. Leave a drag selection or a second tap for caret editing.
          let replace;
          input.onpointerdown = () => {
            replace = document.activeElement !== input && !!input.value;
          };
          input.onclick = () => {
            if (replace && input.selectionStart === input.selectionEnd) input.select();
            replace = false;
          };
          fields.append(input);
          return input;
        };
        row.append(label, fields);
        const h = box(t("Hours", "Heures"), Math.floor(minutes / 60));
        fields.append(node("span", "h"));
        const m = box("Minutes", minutes % 60);
        if (m.value) m.value = pad(m.value);
        fields.append(node("span", "min"));
        // A keyboard can insert "1:05" without a paste or keydown. Never
        // rewrite a prefix such as "1:0" while the keyboard is still editing.
        row.onchange = event => {
          const match = clock(event.target.value);
          if (match) applyClock(match);
        };
        function applyClock(match) {
          h.value = match[1];
          m.value = pad(match[2]);
          row.oninput();
        }
        row.oninput = () => {
          if (row.contains(el("quick-error"))) warn();
          const value = duration(h.value, m.value);
          setReading(day, value);
          setEditing(edits.size > 0);
          update();
          // The summary can appear below the field being edited.
          if (!comparison && row.contains(document.activeElement)) document.activeElement.scrollIntoView({ block: "nearest" });
        };
        row.onpaste = (event) => {
          const raw = event.clipboardData?.getData("text/plain");
          if (!raw) return;
          // Accept one cell with its line ending. Never join adjacent cells
          // into a time or move readings between dates on the descending list.
          const value = raw.replace(/(?:\r\n?|\n)$/, "");
          if (/[\t\r\n]/.test(value)) {
            event.preventDefault();
            reviewPaste(raw, row);
            return;
          }
          const match = clock(value);
          if (!match) return;
          event.preventDefault();
          applyClock(match);
        };
        row.onkeydown = (event) => {
          if (event.isComposing) return;
          if (event.key !== "Enter" && !(/^[:h]$/i.test(event.key) && event.target === h)) return;
          event.preventDefault();
          const next = event.target === h ? m : row.nextElementSibling?.querySelector("input");
          (next || el("quick-view")).focus();
          next?.select();
        };
        rows.append(row);
      }
      update();
    }

    // A date field can send change events for valid intermediate months and years.
    // Leave the entry rows in place until an explicit click or Enter commits the date.
    const apply = el("quick-apply");
    const reset = el("quick-reset");
    function refreshLimit() {
      // An open tab can cross midnight. A saved report can also arrive from
      // a later time zone with a blank last day in the comparison.
      const now = new Date();
      const today = iso(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
      const limit = lastKnown > today ? lastKnown : today;
      // Even writing the same max can reset an unfinished native date field.
      if (end.max !== limit) end.max = limit;
      todayButton.hidden = !periods || !!comparison || end.value !== periods[1][6] || end.value >= today;
      return today;
    }
    function forgetRetry() {
      retry.hidden = true;
      retry.textContent = "";
      retry.onclick = null;
    }
    function pendingDate() {
      refreshLimit();
      forgetRetry();
      const pending = end.value !== periods[1][6];
      const invalid = pending && !end.validity.valid;
      el("quick-pending").hidden = !pending;
      el("quick-values").disabled = pending;
      el("quick-view").disabled = pending;
      apply.disabled = invalid;
      if (invalid) end.setAttribute("aria-invalid", "true");
      else end.removeAttribute("aria-invalid");
      put("quick-date-error", invalid
        ? t("Choose a date from ", "Choisissez une date dans la période ") + format().span(end.min, end.max, true) + "."
        : "");
    }
    function restoreDate() {
      end.value = periods[1][6];
      pendingDate();
    }
    function move(date, day) {
      restoreDate();
      if (!ready()) {
        retry.textContent = t("Show weeks through ", "Voir les semaines jusqu’au ") + format().date(date, true);
        retry.hidden = false;
        retry.onclick = () => move(date, day);
        return;
      }
      // Browsing earlier nights to correct them must not silently move an
      // existing comparison. Applying an explicit date chooses new weeks.
      if (!day || !original?.weekEnd) {
        reportEnd = date;
        choseWeeks = true;
      }
      end.value = date;
      periods = weeks(date);
      anchors.add(date);
      const index = periods[0].includes(day) ? 0 : 1;
      paint(index);
      tabs[index].focus({ preventScroll: true });
    }
    todayButton.onclick = () => move(refreshLimit());
    end.onfocus = refreshLimit;
    end.oninput = end.onchange = pendingDate;
    el("quick-compare").onclick = () => {
      reportEnd = periods[1][6];
      choseWeeks = true;
      update();
      el("quick-view").focus();
    };
    apply.onclick = () => {
      if (end.validity.valid) move(end.value);
    };
    reset.onclick = () => {
      restoreDate();
      end.focus();
    };
    end.onkeydown = (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      if (end.validity.valid) move(end.value);
      else pendingDate();
    };
    tabs.forEach((button, i) => {
      button.onclick = () => {
        if (ready()) paint(i);
      };
    });
    el("quick-outside").onclick = () => {
      const jump = otherWindow(periods, readings, anchors, end.min);
      if (jump) move(jump.end, jump.day);
    };
    el("quick-view").onclick = () => {
      if (!ready()) return;
      if (!readings.size) {
        const row = rows.firstElementChild;
        if (original) {
          row.append(el("quick-error"));
          warn(t("Enter a night first.", "Saisissez d’abord une nuit."));
        }
        row.querySelector("input").focus({ preventScroll: true });
        row.scrollIntoView({ block: "center" });
        return;
      }
      const nights = [...readings].sort(([a], [b]) => a.localeCompare(b)).map(([day, sleep]) => ({ day, sleep }));
      if (comparison) {
        const { commit } = comparison;
        finish();
        return commit(nights);
      }
      const weekEnd = reportEnd;
      const changed = edits.size > 0 || (!!original?.weekEnd && weekEnd !== original.weekEnd);
      // The chosen weeks can end on an empty January day or fall entirely
      // before the latest entry. Anchor them to their last recorded night.
      const last = choseWeeks && weeks(weekEnd).flat().reverse().find((day) => readings.has(day));
      const view = last ? { weekEnd, year: Number(last.slice(0, 4)) } : { weekEnd };
      finish();
      showReport({ source: "manual", nights, view }, changed);
    };

    function finish() {
      edits.clear();
      setEditing(false);
      dialog.close();
    }
    function closeEditor() {
      if (edits.size) discard(finish);
      else finish();
    }
    dialog.querySelector(".close").onclick = closeEditor;
    dialog.oncancel = (event) => {
      if (!event.cancelable) return;
      event.preventDefault();
      closeEditor();
    };

    function empty() {
      if (review.open) review.close();
      clearPreview();
      setEditing(false);
      comparison = original = lastKnown = reportEnd = null;
      forgetRetry();
      el("quick-keep").hidden = true;
      put("quick-keep-note", "");
      readings.clear();
      anchors.clear();
      edits.clear();
      rows.after(el("quick-error"));
      rows.replaceChildren();
      end.value = end.max = "";
      todayButton.hidden = true;
      end.removeAttribute("aria-invalid");
      el("quick-pending").hidden = true;
      el("quick-values").disabled = false;
      el("quick-view").disabled = false;
      put("quick-date-error", "");
      for (const tab of tabs) {
        for (const child of tab.querySelectorAll(".quick-period, b, small, .quick-bars")) child.replaceChildren();
      }
      summary.hidden = true;
      summary.replaceChildren();
      for (const name of ["quick-change", "quick-count", "quick-outside"]) put(name, "");
      warn();
      periods = null;
    }
    dialog.addEventListener("close", () => {
      if (dialog.open) return;
      // A new drag over the report can precede this queued event.
      el("quick-drop").hidden = true;
      // A second Escape or a system back gesture can close a dialog even
      // when cancel was prevented. Keep the draft until the user decides.
      if (edits.size) {
        dialog.showModal();
        closeEditor();
      } else empty();
    });

    return (model, watch = null) => {
      empty();
      comparison = watch;
      el("quick-report-note").hidden = el("quick-change").hidden = !!watch;
      el("quick-intro").hidden = !!model;
      el("quick-watch-note").hidden = !watch;
      put("quick-title", watch ? t("B · Watch nights", "B · Nuits de la montre") : t("Your nights", "Vos nuits"));
      put("quick-done", watch ? t("Compare", "Comparer") : t("View my report", "Voir mon bilan"));
      original = model;
      choseWeeks = !model;
      if (model) for (const { day, sleep } of model.days.values()) readings.set(day, sleep);
      const locale = t("en-US", "fr-CA");
      weekday = new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" });
      dates = new Intl.DateTimeFormat(locale, {
        month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
      });
      const last = [...readings.keys()].sort().at(-1) || watch?.through;
      lastKnown = model?.weekEnd > last ? model.weekEnd : last;
      if (watch?.through > lastKnown) lastKnown = watch.through;
      refreshLimit();
      end.value = model?.weekEnd || "";
      if (!end.value || !end.validity.valid) end.value = last && last < end.min ? end.min : last || end.max;
      reportEnd = end.value;
      periods = weeks(end.value);
      anchors.add(end.value);
      paint(1);
      dialog.showModal();
      dialog.scrollTop = 0;
      el("quick-panel").scrollTop = el("quick-scroll").scrollTop = 0;
    };
  }

  return { duration, weeks, paste, compare, difference, time, report, otherWindow, setup };
})();
