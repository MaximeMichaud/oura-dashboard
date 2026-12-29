export const publicViewer = "https://maximemichaud.github.io/oura-dashboard/";

// Only the viewer handles files. A guide can do a small calculation on this device.
export function buildGuide(lang, guidePaths, content, css, js, digest) {
  const fr = lang === "fr";
  const t = (en, french) => fr ? french : en;
  const other = t("fr", "en");
  const base = publicViewer;
  const root = t("../", "../../");
  const viewer = root + "index.html?lang=" + lang;
  const github = "https://github.com/MaximeMichaud/oura-dashboard";
  const arrow = '<span aria-hidden="true">→</span>';
  const { title, description, main, imageAlt } = content({ fr, t, viewer, arrow });
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0a141d">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'"> <!-- pragma: allowlist secret (public script digest) -->
<title>${title} | Oura Dashboard</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${base + guidePaths[lang]}">
<link rel="alternate" hreflang="en" href="${base + guidePaths.en}">
<link rel="alternate" hreflang="fr" href="${base + guidePaths.fr}">
<meta property="og:type" content="website">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${base + guidePaths[lang]}">
<meta property="og:image" content="${base + guidePaths[lang]}preview.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:type" content="image/png">
<meta property="og:image:alt" content="${imageAlt}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'%3E%3Crect width='48' height='48' rx='14' fill='%230a141d'/%3E%3Ccircle cx='24' cy='24' r='15' fill='none' stroke='%238debd5' stroke-width='4' stroke-dasharray='2 2'/%3E%3C/svg%3E">
<style>
${css}</style>
</head>
<body>
<header>
 <a class="brand" href="${viewer}">Oura Dashboard</a>
 <a id="alternate" lang="${other}" hreflang="${other}" href="${root + guidePaths[other]}index.html">${t("Français", "English")}</a>
 <a href="${github}">GitHub</a>
</header>
<main>
${main}</main>
<footer>
 <span>${t("Independent project, unaffiliated with Oura.", "Projet indépendant sans affiliation avec Oura.")}</span>
 <button id="copy-guide" hidden>${t("Copy guide link", "Copier le lien du guide")}</button>
 <button id="share-guide" hidden>${t("Share link", "Partager le lien")}</button>
 <a href="${github}/blob/main/docs/sleep-year${fr ? ".fr" : ""}.md">${t("Full guide", "Guide complet")}</a>
 <a href="${github}">${t("View the source on GitHub", "Code source sur GitHub")} ${arrow}</a>
 <span id="guide-status" role="status"></span>
</footer>
<script>${js}</script>
</body>
</html>
`;
}
