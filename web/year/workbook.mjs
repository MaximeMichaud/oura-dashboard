// A single worksheet. Only the explicit tag export includes personal labels.
// Never embed the import.
export const NightWorkbook = (() => {
  const durations = ["sleep", "inBed", "deep", "light", "core", "rem"];
  const keys = [...durations, "hrv", "low", "avgHr", "bed", "wake", "sleepScore", "readiness", "steps", "burn"];
  const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  const type = mime + ".sheet";
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

  function select(model, first, last, wanted = keys, excluded) {
    const source = model.demo ? "demo" : model.apple ? "apple-health" : model.manual ? "manual" : "oura";
    const rows = first && last
      ? [...model.days.values()].filter(({ day }) => day >= first && day <= last && !excluded?.has(day)).sort((a, b) => (a.day < b.day ? -1 : 1))
      : [];
    const counts = Object.fromEntries(keys.map((key) => [key, 0]));
    for (const row of rows) for (const key of keys) if (row[key] != null) counts[key]++;
    return { source, rows, counts, keys: keys.filter((key) => counts[key] && wanted.includes(key)) };
  }

  // All six parts have fixed ASCII names. Store them uncompressed so writing
  // works offline even in browsers without CompressionStream("deflate-raw").
  function zip(parts, archive) {
    const encoder = new TextEncoder();
    const files = [];
    const central = [];
    let size = 0;
    let directory = 0;
    for (const [path, content] of parts) {
      const name = encoder.encode(path);
      const data = encoder.encode(xml + content);
      const header = new DataView(new ArrayBuffer(30));
      header.setUint32(0, 0x04034b50, true);
      header.setUint16(4, 20, true);
      header.setUint16(12, 33, true); // 1980-01-01, no device time in the archive
      header.setUint32(14, archive.crc32(data), true);
      header.setUint32(18, data.length, true);
      header.setUint32(22, data.length, true);
      header.setUint16(26, name.length, true);
      files.push(header, name, data);
      const record = new DataView(new ArrayBuffer(46));
      record.setUint32(0, 0x02014b50, true);
      record.setUint16(4, 20, true);
      new Uint8Array(record.buffer, 6).set(new Uint8Array(header.buffer, 4));
      record.setUint32(42, size, true);
      central.push(record, name);
      directory += record.byteLength + name.length;
      size += header.byteLength + name.length + data.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, parts.length, true);
    end.setUint16(10, parts.length, true);
    end.setUint32(12, directory, true);
    end.setUint32(16, size, true);
    return new Blob([...files, ...central, end], { type });
  }

  function links(targets) {
    return (
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      targets.map(([kind, path], i) =>
        `<Relationship Id="rId${i + 1}" Type="${rel}/${kind}" Target="${path}"/>`).join("") +
      "</Relationships>"
    );
  }

  const types = `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    <Override PartName="/xl/workbook.xml" ContentType="${type}.main+xml"/>
    <Override PartName="/xl/worksheets/sheet1.xml" ContentType="${mime}.worksheet+xml"/>
    <Override PartName="/xl/styles.xml" ContentType="${mime}.styles+xml"/>
  </Types>`;

  const styles = `<styleSheet xmlns="${main}">
    <numFmts count="3">
      <numFmt numFmtId="164" formatCode="yyyy-mm-dd"/>
      <numFmt numFmtId="165" formatCode="[h]:mm:ss"/>
      <numFmt numFmtId="166" formatCode="hh:mm"/>
    </numFmts>
    <fonts count="2">
      <font><sz val="11"/><name val="Calibri"/></font>
      <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    </fonts>
    <fills count="3">
      <fill><patternFill patternType="none"/></fill>
      <fill><patternFill patternType="gray125"/></fill>
      <fill><patternFill patternType="solid"><fgColor rgb="FF15554F"/></patternFill></fill>
    </fills>
    <borders count="1"><border/></borders>
    <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
    <cellXfs count="5">
      <xf xfId="0"/>
      <xf xfId="0" fontId="1" fillId="2" applyFont="1" applyFill="1" applyAlignment="1">
        <alignment vertical="center"/>
      </xf>
      <xf xfId="0" numFmtId="164" applyNumberFormat="1"/>
      <xf xfId="0" numFmtId="165" applyNumberFormat="1"/>
      <xf xfId="0" numFmtId="166" applyNumberFormat="1"/>
    </cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
  </styleSheet>`;

  const text = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const column = (i) => String.fromCharCode(65 + i);

  function label(key, fmt) {
    if (key === "day") return "Date";
    if (key === "burn") return fmt.metricLabels[key] + " (kcal)";
    return fmt.metricLabels[key] + (key === "hrv" ? " (ms)" : key === "low" || key === "avgHr" ? " (bpm)" : "");
  }

  function cell(row, key, ref) {
    let value = row[key];
    if (value == null) return "";
    if (key === "tag" || key === "custom") {
      // Write literal text, including names that look like formulas or OOXML escapes.
      if (/[\ufffe\uffff]/.test(value)) throw new Error("Invalid label.");
      const name = text(value).replace(/_(?=x[0-9a-f]{4}_)/gi, "_x005F_");
      return `<c r="${ref}" t="inlineStr"><is><t>${name}</t></is></c>`;
    }
    // The 1900 date system counts calendar days from 1899-12-30 for all
    // supported dates (2000 onwards). Native time cells store fractions of a day.
    let style = 0;
    if (key === "day") {
      value = (Date.parse(row.day) - Date.UTC(1899, 11, 30)) / 86400000;
      style = 2;
    } else if (durations.includes(key)) {
      value /= 86400;
      style = 3;
    } else if (key === "bed" || key === "wake") {
      value = Math.round(value) / 1440;
      style = 4;
    }
    if (!Number.isFinite(value)) throw new Error("Invalid spreadsheet reading.");
    return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
  }

  function file(plan, fmt, archive) {
    if (!plan.keys.length || !plan.rows.length) throw new Error("Choose a measure with readings.");
    const names = {
      oura: "Oura",
      manual: fmt.t("Manual", "Saisie manuelle"),
      demo: fmt.t("Demo", "Démo"),
      "apple-health": "Apple Health",
    };
    const workbook = `<workbook xmlns="${main}" xmlns:r="${rel}">
      <sheets><sheet name="${names[plan.source]}" sheetId="1" r:id="rId1"/></sheets>
    </workbook>`;
    const fields = ["day", ...plan.keys];
    const area = "A1:" + column(fields.length - 1) + (plan.rows.length + 1);
    const titles = fields.map((key) => label(key, fmt));
    const widths = titles.map((title, i) =>
      `<col min="${i + 1}" max="${i + 1}" width="${Math.max(16, title.length + 7)}" customWidth="1"/>`);
    const header = titles.map((title, i) =>
      `<c r="${column(i)}1" s="1" t="inlineStr"><is><t>${text(title)}</t></is></c>`);
    const lines = plan.rows.map((row, i) => {
      const n = i + 2;
      const cells = fields.map((key, j) => cell(row, key, column(j) + n));
      return `<row r="${n}">${cells.join("")}</row>`;
    });
    const worksheet = `<worksheet xmlns="${main}">
      <dimension ref="${area}"/>
      <sheetViews><sheetView workbookViewId="0">
        <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
      </sheetView></sheetViews>
      <cols>${widths.join("")}</cols>
      <sheetData><row r="1" ht="24" customHeight="1">${header.join("")}</row>${lines.join("")}</sheetData>
      <autoFilter ref="${area}"/>
    </worksheet>`;
    return zip([
      ["[Content_Types].xml", types],
      ["_rels/.rels", links([["officeDocument", "xl/workbook.xml"]])],
      ["xl/workbook.xml", workbook],
      ["xl/_rels/workbook.xml.rels", links([["worksheet", "worksheets/sheet1.xml"], ["styles", "styles.xml"]])],
      ["xl/styles.xml", styles],
      ["xl/worksheets/sheet1.xml", worksheet],
    ], archive);
  }

  return { keys, label, select, file };
})();

// Only this open report can recall the last download. Keep the selection
// outside the report model so neither HTML nor CSV can carry it to a new one.
export const workbookPicker = ({ el, node, put, download, format }) => {
  const lastExport = new WeakMap();
  const dialog = el("sheet-dialog");
  const recall = el("sheet-recall");
  const defaults = el("sheet-defaults");
  const first = el("sheet-first");
  const last = el("sheet-last");
  const fields = el("sheet-columns");
  const save = el("sheet-download");
  const type = el("sheet-format");
  const picker = el("sheet-month");
  const current = el("sheet-year");
  const all = el("sheet-all");
  const recent = [7, 30].map(days => [el("sheet-" + days), days]);

  dialog.onclose = () => {
    if (dialog.open) return;
    for (const box of [first, last]) {
      box.value = "";
      box.removeAttribute("min");
      box.removeAttribute("max");
    }
    recall.hidden = true;
    put("sheet-recalled", "");
    defaults.onclick = null;
    current.textContent = "";
    el("sheet-sleep-guide").hidden = true;
    for (const [button] of recent) button.onclick = null;
    picker.replaceChildren();
    picker.onchange = null;
    for (const id of ["sheet-alerts", "sheet-history", "sheet-offsets", "sheet-sleep-sum", "sheet-excluded"]) {
      put(id, "");
      el(id).hidden = true;
    }
    fields.replaceChildren();
    type.value = "xlsx";
    type.onchange = null;
    el("sheet-csv").hidden = true;
    put("sheet-csv", "");
    put("sheet-xlsx", "");
    el("sheet-xlsx").hidden = true;
    put("sheet-summary", "");
    save.disabled = true;
    fields.onchange = first.oninput = last.oninput = current.onclick = all.onclick = save.onclick = null;
  };

  return (model, year, twoSources, marked) => {
    const fmt = format();
    const { t } = fmt;
    const dates = [...model.days.keys()].sort();
    const visible = dates.filter((day) => day.startsWith(year + "-"));
    const ranges = [[current, visible], [all, dates]];
    // The newest report date is the reference, even when the report opens on an earlier year.
    for (const [button, days] of recent) {
      const start = new Date(Date.parse(dates.at(-1)) - (days - 1) * 86400000).toISOString().slice(0, 10);
      button.hidden = start < "2000-01-01";
      if (!button.hidden) ranges.push([button, [start, dates.at(-1)]]);
    }
    // A one-off export from the calendar uses its fixed bounds and leaves the ordinary export untouched.
    const excluded = marked && new Set(marked.second.dates);
    el("sheet-period").hidden = el("sheet-dates").hidden = !!marked;
    el("sheet-excluded").hidden = !marked;
    put("sheet-excluded", marked ? fmt.span(marked.first.from, marked.first.to, true) + t(
      " · Marked nights excluded from every column · ",
      " · Nuits marquées exclues de toutes les colonnes · ",
    ) + fmt.nights(marked.second.nights.length) + t(". Your report is unchanged.", ". Le bilan reste intact.") : "");
    const previous = lastExport.get(model);
    const sameYear = previous?.year === year;
    recall.hidden = !previous || !!marked;
    if (previous && !marked) put("sheet-recalled", sameYear
      ? t("Dates, columns and format from your last export.", "Dates, colonnes et format du dernier export.")
      : t("Current year selection. Columns and format from your last export.", "Année sélectionnée. Colonnes et format du dernier export."));
    type.value = previous?.format ?? "xlsx";
    fields.replaceChildren();
    const boxes = new Map();
    for (const key of NightWorkbook.keys) {
      if (!dates.some((d) => model.days.get(d)[key] != null)) continue;
      const label = node("label", "");
      const box = node("input", "");
      box.type = "checkbox";
      box.id = "sheet-" + key;
      box.autocomplete = "off";
      box.checked = !previous || previous.columns.has(key);
      const count = node("small", "");
      label.append(box, node("span", NightWorkbook.label(key, fmt)), count);
      fields.append(label);
      boxes.set(key, { box, count });
    }

    const checkedKeys = () => [...boxes].filter(([, { box }]) => box.checked).map(([key]) => key);

    function update() {
      syncMonth();
      const a = marked ? marked.first.from : first.value;
      const b = marked ? marked.first.to : last.value;
      const valid = a && b && first.validity.valid && last.validity.valid;
      const plan = NightWorkbook.select(model, valid ? a : "", b, checkedKeys(), excluded);
      for (const [button, range] of ranges)
        button.setAttribute("aria-pressed", String(a === range[0] && b === range.at(-1)));
      for (const [key, { box, count }] of boxes) {
        const n = plan.counts[key];
        count.textContent = String(n);
        count.setAttribute("aria-label", fmt.nights(n));
        box.disabled = !n;
      }
      const csv = type.value !== "xlsx";
      const columns = plan.keys.length + (csv ? 2 : 1);
      const duration = plan.keys.some(OuraYear.isDuration);
      const clock = plan.keys.some((key) => key === "bed" || key === "wake");
      const summary = SleepTotals.selection(plan, a, b, fmt, !!marked);
      put("sheet-sleep-sum", summary);
      el("sheet-sleep-sum").hidden = !summary;
      el("sheet-sleep-guide").hidden = !plan.counts.sleep || !!summary;
      const offsets = fmt.offsetNote(model.offsetChanges, plan);
      put("sheet-offsets", offsets);
      el("sheet-offsets").hidden = !offsets;
      el("sheet-csv").hidden = !csv;
      el("sheet-xlsx").hidden = csv || !(duration || clock);
      const midnight = clock ? t(
        " A spreadsheet average of 23:50 and 00:10 gives noon. Use the viewer for typical times.",
        " Dans un tableur, la moyenne de 23 h 50 et 0 h 10 donne midi. Consultez les heures habituelles dans le bilan.",
      ) : "";
      put("sheet-xlsx", csv ? "" : (duration ? t(
        "Sleep durations use h:mm:ss.",
        "Les durées de sommeil sont au format h:mm:ss.",
      ) : "") + midnight);
      if (csv) {
        const separator = type.value === "csv-comma"
          ? t("Semicolon between columns.", "Colonnes séparées par un point-virgule.")
          : t("Comma between columns.", "Colonnes séparées par une virgule.");
        const reopen = plan.keys.includes("sleep") ? "" : t(
          " Include Time asleep to reopen this CSV here.",
          " Cochez « Sommeil » pour rouvrir ce CSV ici.",
        );
        put("sheet-csv", separator + t(
          " Durations in minutes. Includes the source type.",
          " Durées en minutes. Le type de source est inclus.",
        ) + reopen + midnight);
      } else put("sheet-csv", "");
      put("sheet-action", csv ? t("Download CSV", "Télécharger le CSV") : t("Download XLSX", "Télécharger le XLSX"));
      const message = !valid
        ? t("Enter two valid dates.", "Indiquez deux dates valides.")
        : a > b
          ? t("Start with the earlier date.", "Commencez par la date la plus ancienne.")
          : !plan.rows.length
            ? t("No nights in these dates.", "Aucune nuit dans cette période.")
            : !plan.keys.length
              ? t("Choose a measure with readings.", "Cochez une mesure disponible.")
              : "";
      save.disabled = !!message;
      el("sheet-summary").classList.toggle("error", !!message);
      put("sheet-summary", message || fmt.nights(plan.rows.length) + " · " + columns + t(" columns", " colonnes"));
      return plan;
    }

    function range(days) {
      first.value = days[0];
      last.value = days.at(-1);
      update();
    }

    for (const box of [first, last]) {
      box.min = "2000-01-01";
      box.max = "2100-12-31";
      box.oninput = update;
    }
    const months = new Set(dates.map((day) => day.slice(0, 7)));
    const syncMonth = exportMonthPicker(picker, first, last, months, fmt, update);
    fields.onchange = type.onchange = update;
    el("sheet-primary").hidden = !twoSources;
    const warnings = ["skipped", "unused-cells", "check-minutes", "hidden-clocks", "assumed-clocks", "partial-import", "daily-zip"]
      .map(el).filter((item) => !item.hidden).map((item) => item.textContent);
    const quality = model.apple && healthQuality(model.apple, t);
    if (quality) warnings.push(quality);
    const incomplete = DailyReadings.incompleteFiles(model);
    if (incomplete.length) warnings.push(
      t("Missing or incomplete files", "Fichiers absents ou incomplets") + " · " + incomplete.join(", "),
    );
    put("sheet-alerts", warnings.join("\n"));
    el("sheet-alerts").hidden = !warnings.length;
    all.hidden = model.years.length === 1;
    if (!all.hidden && !marked) {
      put("sheet-history", fmt.nights(dates.length) + " · " + model.years.at(-1) + " – " + model.years[0]);
      el("sheet-history").hidden = false;
    }
    current.textContent = all.hidden ? t("Reset dates", "Rétablir les dates") : String(year);
    for (const [button, days] of ranges) button.onclick = () => range(days);
    defaults.onclick = () => {
      type.value = "xlsx";
      for (const { box } of boxes.values()) box.checked = true;
      range(visible);
      recall.hidden = true;
      current.focus();
    };
    save.onclick = () => {
      if (!dialog.open) return;
      const plan = update();
      if (save.disabled) return;
      try {
        const xlsx = type.value === "xlsx";
        const file = xlsx
          ? NightWorkbook.file(plan, fmt, OuraArchive)
          : new Blob([OuraRecords.selectionCSV(plan, type.value === "csv-comma")], { type: "text/csv;charset=utf-8" });
        const name = plan.source === "demo" ? "oura-demo" : plan.source;
        const range = marked ? "unmarked-" + marked.first.from + "-" + marked.first.to : first.value + "-" + last.value;
        download(file, name + "-nights-" + range + (xlsx ? ".xlsx" : ".csv"));
        if (!marked) lastExport.set(model, {
          year, first: first.value, last: last.value, format: type.value,
          columns: new Set(checkedKeys()),
        });
        dialog.close();
      } catch {
        put("sheet-summary", t("Try a shorter period or another format.", "Essayez une période plus courte ou un autre format."));
      }
    };
    range(marked ? [marked.first.from, marked.first.to] : sameYear ? [previous.first, previous.last] : visible);
    dialog.showModal();
    dialog.scrollTop = 0;
  };
};
