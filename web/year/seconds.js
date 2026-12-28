// Work with the seconds in one total_sleep_duration cell. No file access.
const seconds = document.getElementById("seconds");
const problem = document.getElementById("problem");
const pad = (n) => String(n).padStart(2, "0");
const french = document.documentElement.lang === "fr";

function convert() {
  const input = seconds.value.trim();
  const n = /^[0-9]+$/.test(input) ? Number(input) : 0;
  const valid = n > 0 && n <= 86400;
  problem.hidden = valid || !input;
  seconds.setAttribute("aria-invalid", String(!problem.hidden));
  document.getElementById("duration").textContent = valid
    ? Math.floor(n / 3600) + ":" + pad(Math.floor(n / 60) % 60) + ":" + pad(n % 60)
    : "…";
  const minutes = valid ? String(Number((n / 60).toFixed(4))) : "…";
  document.getElementById("minutes").textContent = french ? minutes.replace(".", ",") : minutes;
}

function resetExample() {
  seconds.value = seconds.defaultValue;
  convert();
}
seconds.addEventListener("input", convert);
document.getElementById("example").addEventListener("click", resetExample);
window.addEventListener("pagehide", resetExample);
window.addEventListener("pageshow", resetExample);
convert();
