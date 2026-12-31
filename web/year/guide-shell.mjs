import { annualPaths } from "./annual-guide.mjs";
import { desktopPaths } from "./desktop-guide.mjs";
import { guidePaths as exportPaths } from "./export-guide.mjs";
import { hostingPaths } from "./hosting-guide.mjs";
import { tagPaths } from "./tag-guide.mjs";
import { filePaths } from "./file-guide.mjs";
import { pulsePaths } from "./pulse-guide.mjs";
import { goalPaths } from "./goal-guide.mjs";
import { healthPaths } from "./health-guide.mjs";
import { garminPaths } from "./garmin-guide.mjs";
import { membershipPaths } from "./membership-guide.mjs";
import { stagePaths } from "./stage-guide.mjs";
import { stepPaths } from "./step-guide.mjs";
import { watchPaths } from "./watch-guide.mjs";

// Each page has two next steps, with the destination in the reader’s language.
const related = new Map([
  [annualPaths, [stepPaths, membershipPaths]],
  [stepPaths, [annualPaths, exportPaths]],
  [goalPaths, [annualPaths, stagePaths]],
  [exportPaths, [pulsePaths, filePaths]],
  [filePaths, [desktopPaths, exportPaths]],
  [pulsePaths, [stagePaths, exportPaths]],
  [membershipPaths, [exportPaths, watchPaths]],
  [desktopPaths, [hostingPaths, tagPaths]],
  [hostingPaths, [stepPaths, exportPaths]],
  [tagPaths, [annualPaths, exportPaths]],
  [stagePaths, [watchPaths, goalPaths]],
  [watchPaths, [garminPaths, healthPaths]],
  [healthPaths, [watchPaths, exportPaths]],
  [garminPaths, [watchPaths, desktopPaths]],
]);

const labels = new Map([
  [hostingPaths, { en: "Set up Docker or host the viewer", fr: "Configurer Docker ou héberger le lecteur" }],
  [tagPaths, { en: "Find tag dates and compare nights", fr: "Retrouver les dates d’un tag et comparer ses nuits" }],
  [filePaths, { en: "Find a file or column in your Oura ZIP", fr: "Trouver un fichier ou une colonne dans son ZIP Oura" }],
  [pulsePaths, { en: "Export Oura heart rate in local time", fr: "Exporter la fréquence cardiaque Oura à l’heure locale" }],
  [goalPaths, { en: "Compare one night with your sleep goal", fr: "Comparer une nuit à votre objectif de sommeil" }],
  [annualPaths, { en: "Add up your sleep for the year", fr: "Additionner les heures de sommeil de l’année" }],
  [stepPaths, { en: "Count steps by week, month or year", fr: "Compter les pas par semaine, mois ou année" }],
  [membershipPaths, { en: "Check your Oura ZIP after your subscription ends", fr: "Vérifier le contenu du ZIP après la fin de l’abonnement" }],
  [exportPaths, { en: "Convert Oura sleep data to Excel or CSV", fr: "Exporter ses nuits Oura vers Excel ou en CSV" }],
  [desktopPaths, { en: "View your Oura history on a computer", fr: "Consulter son historique Oura sur ordinateur" }],
  [stagePaths, { en: "Find when Oura marked you awake", fr: "Retrouver les heures d’éveil relevées par Oura" }],
  [watchPaths, { en: "Compare Oura and Apple Watch on the same nights", fr: "Comparer Oura et Apple Watch sur les mêmes nuits" }],
  [healthPaths, { en: "Export Apple Health sleep to Excel or CSV", fr: "Exporter ses nuits Apple Santé vers Excel ou en CSV" }],
  [garminPaths, { en: "Compare a week of Oura and Garmin sleep", fr: "Comparer une semaine de sommeil entre Oura et Garmin" }],
]);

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
  const sharing = `<div class="guide-links">
 <div class="guide-actions">
  <button id="copy-guide" hidden>${t("Copy guide link", "Copier le lien du guide")}</button>
  <button id="share-guide" hidden>${t("Share link", "Partager le lien")}</button>
  <span class="clean-link">${t("Your entries stay out of the link.", "Le lien ne contient aucune saisie.")}</span>
 </div>
 <a id="star-guide" href="${github}" target="_blank" rel="noreferrer"><span aria-hidden="true">☆</span><span>${t("Star the project on GitHub", "Ajouter une étoile sur GitHub")}</span></a>
 <span id="guide-status" role="status"></span>
</div>`;
  const { title, description, main, imageAlt } = content({ fr, t, viewer, arrow, sharing, github });
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0a141d">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="max-image-preview:large">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'"> <!-- pragma: allowlist secret (public script digest) -->
<title>${title} | Oura Dashboard</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${base + guidePaths[lang]}">
<link rel="alternate" hreflang="en" href="${base + guidePaths.en}">
<link rel="alternate" hreflang="fr" href="${base + guidePaths.fr}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Oura Dashboard">
<meta property="og:locale" content="${t("en_US", "fr_CA")}">
<meta property="og:locale:alternate" content="${t("fr_CA", "en_US")}">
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
 <a href="${github}" target="_blank" rel="noreferrer">GitHub</a>
</header>
<main>
${main}
<nav class="related" aria-labelledby="related-title">
 <h2 id="related-title">${t("More Oura guides", "Autres guides Oura")}</h2>
 <div>
${related.get(guidePaths).map(path => `  <a href="${root + path[lang]}">${labels.get(path)[lang]} ${arrow}</a>`).join("\n")}
 </div>
</nav>
</main>
<footer>
 <span>${t("Independent project, unaffiliated with Oura.", "Projet indépendant sans affiliation avec Oura.")}</span>
 <a href="${github}/blob/main/docs/sleep-year${fr ? ".fr" : ""}.md">${t("Full guide", "Guide complet")}</a>
 <a href="${github}/tree/main/web/year" target="_blank" rel="noreferrer">${t("View the source on GitHub", "Code source sur GitHub")} ${arrow}</a>
</footer>
<script>${js}</script>
</body>
</html>
`;
}
