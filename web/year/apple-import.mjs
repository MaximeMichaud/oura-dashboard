// The Health XML contains many types of sensitive data. Read it only in this dialog.
// The report receives daily numbers from a single source. Keep an optional second series
// separate for comparison and discard source names on close.
export const AppleImport = (() => {
  function errorText(code, t) {
    if (code === "UNREADABLE")
      return t(
        "Your browser cannot read this file. Check that it is available on this device and choose it again.",
        "Le navigateur ne peut pas lire ce fichier. Vérifiez qu’il est disponible sur cet appareil et sélectionnez-le à nouveau.",
      );
    if (code === "HEALTH_ZIP")
      return t(
        "Choose the original Health ZIP, or unzip it and choose export.xml. The CDA file is a separate summary.",
        "Choisissez le ZIP original de Santé ou extrayez le fichier export.xml. Le fichier CDA est un résumé distinct.",
      );
    if (code === "LIMIT")
      return t(
        "This export is too large. The XML limit is 3 GiB and two million sleep records. Try your Oura sleep CSV instead.",
        "Cet export est trop volumineux. Le XML est limité à 3 Gio et à deux millions de relevés de sommeil. Essayez le CSV de sommeil Oura.",
      );
    if (code === "OVERLONG")
      return t(
        "The sleep records joined into a period longer than 24 hours. Check the source in Health or try your Oura export.",
        "Les relevés de sommeil forment une période de plus de 24 heures. Vérifiez la source dans Santé ou essayez l’export Oura.",
      );
    if (code === "UNUSABLE")
      return t(
        "Sleep records were found, but none yielded a usable night. Try a different source or your Oura export.",
        "Des relevés de sommeil existent, mais aucune nuit n’a pu être calculée. Essayez une autre source ou votre export Oura.",
      );
    if (code === "EMPTY")
      return t(
        "No sleep intervals were found. Check the sleep sources in Health. Time in bed alone cannot tell us when you slept.",
        "Aucune période de sommeil trouvée. Vérifiez les sources de sommeil dans Santé. Le temps au lit seul ne permet pas de savoir quand vous avez dormi.",
      );
    return t(
      "Could not read this Health export. Try a new ZIP or the original XML from the Health app.",
      "Impossible de lire cet export Santé. Essayez un nouveau ZIP ou le fichier XML original de l’application Santé.",
    );
  }

  function setup({ el, t, openReport, compare, ready, clearNotice, primaryIsRing, primary, format, forSheet }) {
    const dialog = el("apple-dialog");
    const source = el("apple-source");
    const second = el("apple-second");
    const fileInput = el("apple-file");
    const error = el("apple-error");
    const dates = el("apple-dates");
    let active = null;
    let pending = null;
    let options = [];
    let unassigned = 0;
    let comparing = false;

    function screen(name, msg = "") {
      for (const view of ["info", "reading", "choose"]) el("apple-" + view).hidden = name !== view;
      el("apple-confirm").hidden = !pending;
      el("apple-open").hidden = !!pending;
      error.textContent = msg;
      error.hidden = !msg;
      dialog.scrollTop = msg ? dialog.scrollHeight : 0;
      if (msg) {
        // The previous control is hidden while reading. Keep the retry and the
        // alert together even when the instructions fill a small phone screen.
        (name === "choose" ? source : el("apple-open")).focus({ preventScroll: true });
      }
    }
    function discard() {
      active?.abort();
      active = pending = null;
      fileInput.value = "";
      source.replaceChildren();
      second.replaceChildren();
      el("apple-same-ring").hidden = true;
      dates.textContent = "";
      dates.hidden = true;
      comparing = false;
      options = [];
      unassigned = 0;
    }
    function offer(file, asComparison = false) {
      if (dialog.open) return;
      discard();
      clearNotice();
      pending = file;
      comparing = asComparison;
      const sheet = !comparing && forSheet();
      el("apple-sheet-intro").hidden = !sheet;
      el("apple-year-intro").hidden = sheet || comparing;
      el("apple-sheet-help").hidden = !sheet;
      el("apple-primary-help").hidden = comparing || sheet;
      el("apple-comparison-help").hidden = !comparing;
      el("apple-show").textContent = comparing
        ? t("Compare sleep", "Comparer le sommeil")
        : t("See my nights", "Voir mes nuits");
      screen("info");
      dialog.showModal();
    }
    // A name can identify a person. Only a generic device category leaves the chooser.
    function device(index) {
      const name = options[index]?.name;
      if (!name) return "unknown";
      if (AppleWrites.isRing(name)) return "ring";
      if (/\bApple\s*Watch\b/i.test(name)) return "watch";
      return "unknown";
    }
    function describeSource(letter, { nights, skipped, zoned }) {
      if (!nights.length) return letter + " · " + t("No usable nights", "Aucune nuit utilisable");
      const fmt = format();
      return [
        fmt.nights(nights.length) + " · " + fmt.span(nights[0].day, nights.at(-1).day, true),
        healthSkipped(skipped, t),
        !zoned && t("Some records lack a time zone.", "Certains relevés sont sans fuseau."),
      ].filter(Boolean).map(line => letter + " · " + line).join("\n");
    }
    function previewDates() {
      if (source.value === "") return "";
      const selected = collect(Number(source.value));
      const lines = [describeSource(comparing ? "B" : "A", selected)];
      if (comparing || second.value !== "") {
        const a = comparing ? primary() : selected;
        const days = comparing ? a.days : new Set(a.nights.map(n => n.day));
        const b = comparing ? selected : collect(Number(second.value));
        if (!comparing) lines.push(describeSource("B", b));
        const shared = b.nights.filter(n => days.has(n.day)).length;
        const apart = b.nights.filter(n => SourceDifferences.overlap(n.day, a.windows, b.windows) === false).length;
        lines.push(shared
          ? t("Shared wake dates", "Dates de réveil communes") + " · " + shared
          : t("No shared wake dates. Check your sources.", "Aucune date de réveil commune. Vérifiez les sources."));
        if (apart) lines.push(t("No overlap", "Sans chevauchement") + " · " + apart);
      }
      if (unassigned)
        lines.push(t("Rows outside the listed sources", "Lignes sans source proposée") + " · " + unassigned +
          t(". Excluded from reports.", ". Ces lignes restent hors du bilan."));
      return lines.join("\n");
    }
    function checkPair() {
      const a = comparing ? primaryIsRing() : device(source.value) === "ring";
      const b = comparing ? source.value : second.value;
      el("apple-show").disabled = source.value === "";
      el("apple-same-ring").hidden = !a || device(b) !== "ring";
      error.textContent = "";
      error.hidden = true;
      dates.textContent = previewDates();
      dates.hidden = !dates.textContent;
    }
    function listOtherSources() {
      const keep = second.value;
      second.replaceChildren(new Option(t("No second source", "Aucune autre source"), ""));
      el("apple-second-choice").hidden = comparing || options.length < 2;
      if (!comparing) {
        for (const { value, textContent } of source.options) {
          if (value !== source.value) second.append(new Option(textContent, value, false, keep === value));
        }
      }
      checkPair();
    }
    function collect(index) {
      const { name, samples, rejected, skipped, report } = options[index];
      if (report) return report;
      const { rows, revisions } = AppleWrites.select(name, samples, rejected);
      const result = AppleNights.collect(rows, { withFlags: true, withStages: true, withWindows: true });
      const summary = {
        ...result,
        source: "apple-health",
        device: device(index),
        skipped: skipped + result.skipped,
        revisions,
        zoned: rows.every((s) => s.zoned || !AppleNights.readable(s)),
      };
      // Reuse the very same nights for the preview and the report. Drop the raw samples.
      options[index] = { name, report: summary };
      return summary;
    }
    function show() {
      if (source.value === "" || !options[source.value]) return;
      try {
        const report = collect(Number(source.value));
        const other = !comparing && second.value ? collect(Number(second.value)) : null;
        const empty = [report, other].find((source) => source && !source.nights.length);
        if (empty) {
          screen("choose", errorText(empty.overlong ? "OVERLONG" : "UNUSABLE", t));
          return;
        }
        const addToReport = comparing;
        discard();
        dialog.close();
        if (!addToReport) openReport(report);
        if (addToReport || other) compare(other ?? report);
      } catch {
        if (dialog.open) screen("choose", errorText("FORMAT", t));
      }
    }

    async function read(file) {
      if (!file || active || !dialog.open) return;
      pending = null;
      const controller = new AbortController();
      active = controller;
      screen("reading");
      const progress = el("apple-progress");
      progress.value = 0;
      el("apple-percent").textContent = "0%";
      el("apple-stop").focus({ preventScroll: true });
      const parser = AppleSleepXml.create();
      try {
        await OuraArchive.readHealth(
          file,
          (chunk, size, total) => {
            parser.push(chunk);
            const percent = Math.floor((size / total) * 100);
            if (percent !== progress.value) {
              progress.value = percent;
              el("apple-percent").textContent = percent + "%";
            }
          },
          controller.signal,
        );
        if (!dialog.open || controller.signal.aborted) return;
        const records = parser.finish();
        options = [...records.sources]
          .filter(([, rows]) => rows.some((r) => r.stage !== "awake"))
          .sort(([a], [b]) => Number(AppleWrites.isRing(b)) - Number(AppleWrites.isRing(a)) || a.localeCompare(b))
          .map(([name, samples]) => ({
            name, samples, rejected: records.rejected.get(name), skipped: records.skippedBySource.get(name) ?? 0,
          }));
        // Only the chooser may mention rows with no name or no usable source.
        unassigned = records.skipped - options.reduce((n, option) => n + option.skipped, 0);
        if (!options.length) {
          screen("info", errorText(records.skipped ? "UNUSABLE" : "EMPTY", t));
          return;
        }
        // Prefix lookalikes consistently in both menus. Never merge or change the original names.
        const labels = options.map(({ name }) => name.normalize("NFKC").toLowerCase()
          .replace(/\p{Default_Ignorable_Code_Point}/gu, "").replace(/\s+/g, " ").trim());
        const number = new Set(labels).size < labels.length;
        source.replaceChildren(...options.map(({ name }, i) => new Option(number ? (i + 1) + " · " + name : name, String(i))));
        if (comparing) {
          const prompt = new Option(t("Choose source B", "Choisissez la source B"), "");
          prompt.disabled = true;
          source.prepend(prompt);
          source.value = "";
        }
        listOtherSources();
        screen("choose");
        source.focus({ preventScroll: true });
      } catch (e) {
        if (dialog.open && !controller.signal.aborted) screen("info", errorText(e?.code, t));
      } finally {
        if (active === controller) active = null;
      }
    }
    el("apple-start").onclick = () => {
      if (ready()) offer(null);
    };
    el("apple-confirm").onclick = () => read(pending);
    el("apple-open").onclick = () => fileInput.click();
    el("apple-stop").onclick = () => {
      discard();
      dialog.close();
    };
    el("apple-show").onclick = show;
    source.onchange = listOtherSources;
    second.onchange = checkPair;
    fileInput.onchange = () => {
      const file = fileInput.files[0];
      fileInput.value = "";
      read(file);
    };
    dialog.addEventListener("close", () => {
      if (!dialog.open) discard();
    });
    return offer;
  }

  return { setup };
})();
