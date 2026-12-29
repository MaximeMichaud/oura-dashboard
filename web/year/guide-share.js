{
  const fr = document.documentElement.lang === "fr";
  const link = document.querySelector('link[rel="canonical"]').href;
  publicLinks({
    copy: document.getElementById("copy-guide"),
    share: document.getElementById("share-guide"),
    status: document.getElementById("guide-status"),
    address: () => link,
    copied: () => fr ? "Lien copié sans vos saisies." : "Link copied without your entries.",
    fallback: (url) => url,
    unavailable: (url) => (fr ? "Partage indisponible. Copiez ce lien" : "Sharing unavailable. Copy this link") + " · " + url,
  });
}
