// The Health XML contains many types of sensitive data. Read it only in this dialog.
// The report receives daily numbers from a single source. Keep an optional second series
// separate for comparison and discard source names on close.
export const AppleImport = (() => {
  function errorText(code, t) {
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

  function setup({ el, t, openReport, compare, ready, clearNotice }) {
    const dialog = el("apple-dialog");
    const source = el("apple-source");
    const second = el("apple-second");
    const fileInput = el("apple-file");
    const error = el("apple-error");
    let active = null;
    let pending = null;
    let options = [];
    let skipped = 0;
    let comparing = false;

    function screen(name, msg = "") {
      for (const view of ["info", "reading", "choose"]) el("apple-" + view).hidden = name !== view;
      el("apple-confirm").hidden = !pending;
      el("apple-open").hidden = !!pending;
      error.textContent = msg;
      error.hidden = !msg;
      dialog.scrollTop = 0;
    }
    function discard() {
      active?.abort();
      active = pending = null;
      fileInput.value = "";
      source.replaceChildren();
      second.replaceChildren();
      comparing = false;
      options = [];
      skipped = 0;
    }
    function offer(file, asComparison = false) {
      if (dialog.open) return;
      discard();
      clearNotice();
      pending = file;
      comparing = asComparison;
      el("apple-primary-help").hidden = comparing;
      el("apple-comparison-help").hidden = !comparing;
      el("apple-show").textContent = comparing
        ? t("Compare time asleep", "Comparer les durées")
        : t("See my nights", "Voir mes nuits");
      screen("info");
      dialog.showModal();
    }
    function listOtherSources() {
      const keep = second.value;
      second.replaceChildren(new Option(t("No second source", "Aucune autre source"), ""));
      el("apple-second-choice").hidden = comparing || options.length < 2;
      if (comparing) return;
      for (const [index, [name]] of options.entries()) {
        if (index !== source.selectedIndex)
          second.append(new Option(name, String(index), false, keep === String(index)));
      }
    }
    function collect(index) {
      const { rows, revisions } = AppleWrites.select(...options[index]);
      const result = AppleNights.collect(rows);
      return {
        ...result,
        source: "apple-health",
        skipped: skipped + result.skipped,
        revisions,
        zoned: rows.every((s) => s.zoned),
      };
    }
    function show() {
      if (!options[source.selectedIndex]) return;
      try {
        const report = collect(source.selectedIndex);
        const other = !comparing && second.value ? collect(Number(second.value)) : null;
        if (!report.nights.length || (other && !other.nights.length)) {
          screen("choose", errorText("UNUSABLE", t));
          return;
        }
        const addToReport = comparing;
        discard();
        dialog.close();
        if (!addToReport) openReport(report, false);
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
        skipped = records.skipped;
        options = [...records.sources]
          .filter(([, rows]) => rows.some((r) => r.stage !== "awake"))
          .sort(([a], [b]) => Number(AppleWrites.isRing(b)) - Number(AppleWrites.isRing(a)) || a.localeCompare(b));
        if (!options.length) {
          screen("info", errorText(skipped ? "UNUSABLE" : "EMPTY", t));
          return;
        }
        source.replaceChildren(...options.map(([name], index) => new Option(name, String(index))));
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
