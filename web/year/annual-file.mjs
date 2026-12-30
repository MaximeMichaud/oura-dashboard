export const emptyToolLinks = (get, t, address) => publicLinks({
  copy: get("copy"), share: get("share"), status: get("status"), address,
  copied: () => t("Link to the empty tool copied.", "Lien de l’outil vide copié."),
  unavailable: () => t("Copy this address", "Copiez cette adresse"),
});

// These tools open one export at a time. Clear everything on close,
// and never let a late read from a previous selection populate this one.
export const annualFilePicker = ({ get, t, address, read, summarize, display, issue, clear }) => {
  const dialog = get("dialog");
  let task;
  const refresh = emptyToolLinks(get, t, address);

  function reset(retry = false) {
    task?.abort();
    task = null;
    dialog.classList.remove("dragging");
    get("start").hidden = false;
    get("error").hidden = get("progress").hidden = get("data").hidden = true;
    get("picker").value = "";
    for (const id of ["summary", "warnings", "error"]) get(id).replaceChildren();
    clear(retry);
    for (const details of dialog.querySelectorAll("details")) details.open = false;
    refresh();
  }

  function focus(target) {
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest" });
  }

  function fail(error) {
    get("error").textContent = issue(error);
    get("error").hidden = false;
    focus(get("error"));
  }

  function showData(report, nested) {
    display(report, nested);
    get("start").hidden = true;
    get("data").hidden = false;
    dialog.scrollTop = 0;
    focus(get("summary"));
  }

  async function load(files) {
    if (!dialog.open || task || !get("data").hidden || !files.length) return;
    const next = new AbortController();
    task = next;
    get("start").hidden = get("error").hidden = true;
    get("progress").hidden = false;
    try {
      const data = await read(files, OuraArchive, OuraRecords, next.signal);
      if (!dialog.open || next.signal.aborted) return;
      if (!data) {
        reset();
        focus(get("choose"));
        return;
      }
      get("progress").hidden = true;
      showData(data, false);
    } catch (error) {
      if (!dialog.open || next.signal.aborted) return;
      reset(true);
      fail(error);
    } finally {
      if (task === next) task = null;
    }
  }

  get("choose").onclick = () => get("picker").click();
  get("picker").onchange = () => {
    const files = Array.from(get("picker").files);
    get("picker").value = "";
    load(files);
  };
  get("clear").onclick = () => {
    reset();
    dialog.scrollTop = 0;
    focus(get("choose"));
  };
  dialog.onclose = () => { if (!dialog.open) reset(); };
  return {
    dismiss() {
      reset();
      dialog.close();
    },
    show(series) {
      reset();
      dialog.showModal();
      dialog.scrollTop = 0;
      if (series) {
        try {
          showData(summarize(series), true);
        } catch (error) {
          get("start").hidden = true;
          fail(error);
        }
      }
    },
    accepts: () => dialog.open && !task && !get("start").hidden,
    load,
  };
};
