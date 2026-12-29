{
  const byId = id => document.getElementById(id);
  const inputs = [...document.querySelectorAll("#stages input")];
  const fr = document.documentElement.lang === "fr";
  const pad = n => String(n).padStart(2, "0");

  function update() {
    const values = inputs.map(input => seconds(input.value, true));
    const invalid = values.some(Number.isNaN);
    const complete = !invalid && !values.includes(null);
    const total = complete ? values.reduce((a, b) => a + b) : 0;
    const valid = total > 0 && total <= 86400;
    inputs.forEach((input, index) => input.setAttribute("aria-invalid", String(Number.isNaN(values[index]))));
    let message = "";
    if (invalid) message = fr ? "Utilisez 1 h 20, 80 min ou 1:20:30." : "Use 1:20, 80 min or 1:20:30.";
    if (complete && !valid) message = fr ? "Le total doit dépasser zéro sans dépasser 24 h." : "The total must be over zero and at most 24 hours.";
    byId("problem").textContent = message;
    byId("duration").textContent = valid ? Math.floor(total / 3600) + ":" + pad(Math.floor(total / 60) % 60) + ":" + pad(total % 60) : "–";
    // Match the viewer's CSV precision. Whole seconds round-trip in both formats.
    const minutes = String(Number((total / 60).toFixed(4)));
    byId("minutes").textContent = !valid ? "–" : fr ? minutes.replace(".", ",") : minutes;
  }

  function clear() {
    for (const input of inputs) input.value = "";
    update();
  }
  inputs.forEach((input, index) => {
    input.oninput = update;
    input.onkeydown = event => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      if (seconds(input.value, true) >= 0 && input.value.trim()) inputs[index + 1]?.focus();
    };
  });
  byId("reset").onclick = () => { clear(); inputs[0].focus(); };
  window.addEventListener("pagehide", clear);
  window.addEventListener("pageshow", clear);
  byId("check").hidden = false;
}
