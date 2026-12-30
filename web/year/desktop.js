// Keep all four routes readable as plain HTML if scripts are unavailable.
{
  const field = document.getElementById("route");
  const paths = document.querySelectorAll("#routes > div");
  function showChoice() {
    const key = field.querySelector(":checked").value;
    for (const path of paths) {
      path.hidden = path.id !== "from-" + key;
      path.querySelector("h2").hidden = true;
    }
  }
  for (const command of document.querySelectorAll("#routes pre code")) {
    const fr = document.documentElement.lang === "fr";
    enableManualCopy(command, fr ? "Commande à copier dans le terminal" : "Command to copy into your terminal");
  }
  field.onchange = showChoice;
  window.addEventListener("pageshow", showChoice);
  showChoice();
  field.hidden = false;
}
