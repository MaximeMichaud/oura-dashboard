// Copy the static public address even from a local file or a URL with extra parameters.
{
  const button = document.getElementById("copy-guide");
  const notice = document.getElementById("guide-status");
  const link = document.querySelector('link[rel="canonical"]').href;
  const fr = document.documentElement.lang === "fr";
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(link);
      notice.textContent = fr ? "Lien copié sans vos saisies." : "Link copied without your entries.";
    } catch {
      notice.textContent = link;
    }
  };
  window.addEventListener("pageshow", () => { notice.textContent = ""; });
  button.hidden = false;
}
