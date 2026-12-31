// A language link loads a fresh page. Keep a second tab and its URL free of entries.
function protectEntries(fields, t) {
  const link = document.getElementById("alternate");
  const dialog = document.createElement("dialog");
  dialog.className = "calculator";
  dialog.setAttribute("aria-labelledby", "change-language");
  dialog.setAttribute("aria-describedby", "change-warning");
  const heading = document.createElement("h2");
  heading.id = "change-language";
  heading.textContent = t("Change language?", "Changer de langue ?");
  const notice = document.createElement("p");
  notice.id = "change-warning";
  notice.textContent = t("This will clear your entries.", "Vos saisies seront effacées.");
  const actions = document.createElement("div");
  actions.className = "field";
  const stay = document.createElement("button");
  stay.textContent = t("Stay here", "Rester ici");
  stay.autofocus = true;
  stay.onclick = () => dialog.close();
  const leave = document.createElement("button");
  leave.lang = link.lang;
  leave.textContent = t("Passer au français et effacer", "Switch to English and clear");
  leave.onclick = () => location.assign(link.href);
  actions.append(stay, leave);
  dialog.append(heading, notice, actions);
  document.body.append(dialog);
  link.addEventListener("click", event => {
    if (event.defaultPrevented || link.target || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!fields.some(field => field.value.trim())) return;
    event.preventDefault();
    link.focus();
    dialog.showModal();
  });
  window.addEventListener("pagehide", () => dialog.close());
}
