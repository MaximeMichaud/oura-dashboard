// Recreate the guide link previews offline. The drawings contain no measurements.
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { hostingPaths } from "../web/year/hosting-guide.mjs";
import { tagPaths } from "../web/year/tag-guide.mjs";
import { filePaths } from "../web/year/file-guide.mjs";
import { pulsePaths } from "../web/year/pulse-guide.mjs";
import { goalPaths } from "../web/year/goal-guide.mjs";
import { healthPaths } from "../web/year/health-guide.mjs";
import { garminPaths } from "../web/year/garmin-guide.mjs";
import { stepPaths } from "../web/year/step-guide.mjs";
import { stagePaths } from "../web/year/stage-guide.mjs";
import { annualPaths } from "../web/year/annual-guide.mjs";
import { guidePaths } from "../web/year/export-guide.mjs";
import { membershipPaths } from "../web/year/membership-guide.mjs";
import { desktopPaths } from "../web/year/desktop-guide.mjs";
import { watchPaths } from "../web/year/watch-guide.mjs";

const sheet = `
<g transform="rotate(6 235 240)">
 <rect x="99" y="74" width="334" height="367" rx="24" fill="#102833" stroke="#47747b" stroke-width="3"/>
 <g transform="translate(49 27)">
  <rect width="340" height="377" rx="26" fill="#10222d" stroke="#8debd5" stroke-width="5"/>
  <path d="M0 74H340M0 150H340M0 226H340M0 302H340M125 74V376" fill="none" stroke="#365660" stroke-width="3"/>
  <g fill="#8debd5"><circle cx="35" cy="37" r="7"/><circle cx="61" cy="37" r="7"/><circle cx="87" cy="37" r="7"/></g>
  <g stroke="#b7c6cc" stroke-width="9" stroke-linecap="round">
   <path d="M34 112H91M34 188H73M34 264H84M34 340H93"/>
  </g>
  <g fill="#8debd5">
   <rect x="151" y="100" width="118" height="24" rx="12"/>
   <rect x="151" y="176" width="157" height="24" rx="12"/>
   <rect x="151" y="252" width="91" height="24" rx="12"/>
   <rect x="151" y="328" width="137" height="24" rx="12"/>
  </g>
 </g>
</g>`;
const watch = `
<g transform="rotate(12 283 208)" fill="#102833" stroke="#8debd5" stroke-width="6">
 <rect x="215" y="8" width="145" height="406" rx="45" stroke="#4d8a88"/>
 <rect x="171" y="91" width="233" height="247" rx="60"/>
 <path d="M420 154V191" stroke-width="11" stroke-linecap="round"/>
 <rect x="188" y="108" width="199" height="213" rx="46" fill="#0a141d" stroke="none"/>
 <path d="M286 145A67 67 0 1 0 353 232A57 57 0 0 1 286 145" fill="#8debd5" stroke-linejoin="round"/>
 <path d="M335 143V175M319 159H351" stroke-linecap="round" stroke="#ffda9a"/>
 <circle cx="314" cy="189" r="4" fill="#ffda9a" stroke="none"/>
</g>
<g transform="rotate(-25 139 330)" fill="#10222d" stroke-width="6" stroke="#ffda9a">
 <ellipse cx="139" cy="334" rx="113" ry="96"/>
 <ellipse cx="139" cy="334" rx="84" ry="69" fill="#0a141d" stroke="#c59c60"/>
 <path d="M56 341Q139 230 222 341" fill="none" stroke="#c59c60" stroke-width="4"/>
 <path d="M113 289Q139 280 165 289" fill="none" stroke-linecap="round" stroke-width="12"/>
</g>`;

const history = `
<g transform="rotate(-6 183 221)" stroke-linejoin="round">
 <path d="M50 103 Q50 82 71 82 H157 L193 121 H360 Q380 121 380 141 V336 H50Z" fill="#102833" stroke="#568784" stroke-width="5"/>
 <path d="M42 169 H369 Q389 169 389 189 L369 344 Q367 364 346 364 H72 Q53 364 51 344 L24 189 Q22 169 42 169Z" fill="#13343d" stroke="#8debd5" stroke-width="6"/>
 <path d="M71 216 H148" stroke="#8debd5" stroke-linecap="round" stroke-width="10"/>
</g>
<g transform="rotate(8 283 280)" stroke="#8debd5" stroke-width="6" stroke-linecap="round">
 <rect x="166" y="153" width="248" height="242" rx="29" fill="#0a141d"/>
 <path d="M166 215 H414 M227 133 V173 M353 133 V173"/>
 <g fill="#8debd5" stroke="none">
  <circle cx="219" cy="260" r="10"/><circle cx="267" cy="260" r="10"/><circle cx="316" cy="260" r="10"/><circle cx="364" cy="260" r="10"/>
  <circle cx="219" cy="305" r="10"/><circle cx="267" cy="305" r="10"/>
  <circle cx="219" cy="350" r="10"/><circle cx="267" cy="350" r="10"/>
 </g>
 <g stroke="#ffda9a" stroke-linejoin="round">
  <circle cx="365" cy="350" r="63" fill="#122a31"/>
  <path d="M334 351L356 372L395 327" stroke-width="10" fill="none"/>
 </g>
</g>`;
const servers = `
<g stroke="#8debd5" stroke-linecap="round" stroke-linejoin="round" fill="none">
 <path d="M72 120Q11 120 11 182V275Q11 342 76 342M356 342Q444 342 444 278V192Q444 120 376 120" stroke-width="4" stroke-dasharray="4 13"/>
 <rect x="76" y="29" width="308" height="187" rx="24" fill="#0b1b25" stroke-width="6"/>
 <path d="M78 80H380" stroke-width="4"/>
 <g fill="#8debd5" stroke="none"><circle cx="105" cy="56" r="6"/><circle cx="127" cy="56" r="6"/><circle cx="149" cy="56" r="6"/></g>
 <path d="M123 116L162 147L123 178M188 178H237" stroke="#ffda9a" stroke-width="10"/>
 <path d="M230 217V249M230 318V342" stroke-width="6"/>
 <g fill="#112c36" stroke-width="5">
  <rect x="46" y="250" width="368" height="73" rx="18"/>
  <rect x="46" y="345" width="368" height="73" rx="18"/>
 </g>
 <g stroke="none" fill="#ffda9a"><circle cx="87" cy="286" r="10"/><circle cx="87" cy="381" r="10"/></g>
 <path d="M131 286H195M131 381H195M319 277V295M339 277V295M359 277V295M319 372V390M339 372V390M359 372V390" stroke-width="7"/>
</g>`;

const desktop = `
<g transform="rotate(6 225 220)" stroke="#8debd5" stroke-linecap="round" stroke-linejoin="round">
 <path d="M182 284L171 377H287L276 284" fill="#16343c" stroke="#568784" stroke-width="5"/>
 <path d="M134 377H324" fill="none" stroke-width="8"/>
 <rect x="18" y="64" width="424" height="254" rx="24" fill="#102833" stroke-width="6"/>
 <rect x="37" y="84" width="386" height="202" rx="9" fill="#0a141d" stroke="none"/>
 <path d="M222 117A71 71 0 1 0 310 203A62 62 0 0 1 222 117" fill="#8debd5" stroke-width="3"/>
 <path d="M281 118V158M261 138H301M147 110V126M139 118H155" stroke="#ffda9a" stroke-width="7"/>
 <circle cx="337" cy="207" r="5" stroke="none" fill="#ffda9a"/>
 <circle cx="230" cy="302" r="4" stroke="none" fill="#8debd5"/>
</g>`;

// One star for each month. No values or individual dates are encoded.
const year = `
<g transform="translate(230 230)">
 <circle r="188" stroke="#438188" stroke-width="2" fill="#0e222e" stroke-dasharray="3 13.41"/>
 <circle r="151" stroke="#2e5662" stroke-width="2" fill="none"/>
 <circle r="119" stroke="#47787e" stroke-width="2" fill="none"/>
 ${Array.from({ length: 12 }, (_, i) =>
    `<g transform="rotate(${i * 30}) translate(0 -188)">
      <circle r="17" fill="#102630"/>
      <path d="M0 -20Q2 -3 17 0Q2 3 0 20Q-2 3 -17 0Q-2 -3 0 -20" fill="${i % 3 === 0 ? "#ffda9a" : "#8debd5"}"/>
    </g>`).join("")}
 <path d="M-10 -88A89 89 0 1 0 88 10A74 74 0 0 1 -10 -88" fill="#8debd5"/>
 <path d="M39 -79Q42 -52 63 -49Q42 -46 39 -19Q36 -46 15 -49Q36 -52 39 -79" fill="#ffda9a"/>
 <circle cx="72" cy="-20" r="5" fill="#ffda9a"/>
</g>`;

const stages = `
<rect x="16" y="64" width="428" height="332" rx="42" fill="#102633" stroke="#3f5e69" stroke-width="3"/>
<path d="M60 123H400 M60 184H400 M60 245H400 M60 306H400" stroke="#365360" stroke-width="2"/>
<path d="M60 123 H90 V245 H125 V306 H181 V245 H216 V184 H246 V123 H276 V245 H316 V184 H371 V245 H400" fill="none" stroke="#789ba0" stroke-width="4"/>
<g stroke-width="16" stroke-linecap="round">
 <path d="M60 123H90 M246 123H276" stroke="#ffb18d"/>
 <path d="M90 245H125 M181 245H216 M276 245H316 M371 245H400" stroke="#86c6fd"/>
 <path d="M125 306H181" stroke="#b4a6ff"/>
 <path d="M216 184H246 M316 184H371" stroke="#91f2d8"/>
</g>
<path d="M261 95V346" stroke="#eff5f6" stroke-width="3"/>
<circle cx="261" cy="123" r="13" stroke="#eff5f6" stroke-width="5" fill="#ffb18d"/>
<path d="M60 355H400" stroke="#65818e" stroke-width="4" stroke-linecap="round"/>
<circle cx="261" cy="355" r="9" fill="#91f2d8"/>`;

const footprint = `<path d="M-7-126C24-128 53-92 52-57C50-19 21 6 24 48C26 70 40 91 30 110C16 138 -33 130 -38 97C-44 61 -27 35 -41-14C-63-83 -42-123 -7-126Z"/>`;
const steps = `<defs>
 <linearGradient id="trail" x2=".25" y2="1"><stop stop-color="#adffe4"/><stop offset="1" stop-color="#76c9ff"/></linearGradient>
 <linearGradient id="print" x2=".75" y2="1"><stop stop-color="#89e5f1"/><stop offset="1" stop-color="#bba2ff"/></linearGradient>
 <clipPath id="sole">${footprint}</clipPath>
 <g id="treads" clip-path="url(#sole)" fill="none" stroke="#0e2530" stroke-width="6">
  ${Array.from({ length: 15 }, (_, i) => `<path d="M-64 ${-127 + i * 19}l59 21 69-21"/>`).join("")}
 </g>
</defs>
<circle cx="230" cy="230" r="196" fill="none" stroke="url(#print)" stroke-width="8"/>
<circle cx="230" cy="230" r="217" fill="none" stroke="#618b99" stroke-width="13" stroke-dasharray="2 9.36"/>
<g transform="translate(169 260) rotate(-10) scale(.93)" fill="url(#print)">${footprint}<use href="#treads"/></g>
<g transform="translate(291 200) rotate(10) scale(-.93 .93)" fill="url(#trail)">${footprint}<use href="#treads"/></g>`;

const fieldWatch = `
<defs>
 <linearGradient id="edge" x2=".8" y2="1">
  <stop stop-color="#d7f6f6"/><stop offset=".42" stop-color="#5b9797"/><stop offset="1" stop-color="#97e1d5"/>
 </linearGradient>
 <linearGradient id="band" x2=".75" y2="1">
  <stop stop-color="#ffefcc"/><stop offset=".43" stop-color="#d59b63"/><stop offset="1" stop-color="#ffda94"/>
 </linearGradient>
</defs>
<g transform="rotate(12 284 221)">
 <rect x="212" y="5" width="144" height="445" rx="32" fill="#16333c" stroke="#467680" stroke-width="4"/>
 <path d="M230 25H338 M230 41H338 M230 57H338 M230 391H338 M230 406H338 M230 421H338" stroke="#244e58" stroke-width="8" stroke-linecap="round"/>
 <path d="M440 190V221 M134 173V198 M134 259V284" stroke="#80adad" stroke-width="13" stroke-linecap="round"/>
 <circle cx="284" cy="224" r="149" stroke="url(#edge)" stroke-width="9" fill="#142e38"/>
 <circle cx="284" cy="224" r="133" stroke="#507982" stroke-width="2" fill="#0a141d"/>
 <circle cx="284" cy="224" r="118" stroke="#80adae" stroke-dasharray="2.35 10" stroke-width="9" fill="none"/>
 <path d="M293 135A29 29 0 1 0 321 174A35 35 0 0 1 293 135Z" fill="#e1f9f0"/>
 <g stroke-width="13" stroke-linecap="round">
  <path d="M208 226H250 M277 226H365" stroke="#8debd5"/>
  <path d="M210 257H250 M277 257H341" stroke="#ffd794"/>
 </g>
</g>
<g transform="rotate(-28 120 319)">
 <ellipse cx="113" cy="337" rx="92" ry="79" fill="#102831" stroke="#916842" stroke-width="24"/>
 <ellipse cx="110" cy="305" rx="91" ry="77" fill="#112731" stroke="url(#band)" stroke-width="21"/>
 <ellipse cx="110" cy="305" rx="77" ry="64" fill="#0a151d" stroke="#986b47" stroke-width="5"/>
 <g fill="#92e2d3"><circle cx="72" cy="345" r="6"/><circle cx="110" cy="354" r="6"/><circle cx="148" cy="345" r="6"/></g>
</g>`;

const healthSheet = `
<g transform="translate(126 11) scale(.76)">${sheet}</g>
<g transform="translate(25 74) rotate(-8 108 182)">
 <rect width="217" height="361" rx="38" fill="#091a26" stroke="#debf94" stroke-width="6"/>
 <rect x="78" y="15" width="61" height="12" rx="6" fill="#416773"/>
 <path d="M105 59A34 34 0 1 0 142 99A42 42 0 0 1 105 59" fill="#8debd5"/>
 <path d="M140 51V73M129 62H151M67 99V115M59 107H75" stroke="#ffda9a" stroke-width="5" stroke-linecap="round"/>
 <g stroke-linecap="round" stroke-width="13">
  <path d="M28 198H49M91 198H121M163 198H189" stroke="#86c6fd"/>
  <path d="M49 235H91" stroke="#b4a6ff"/>
  <path d="M121 161H163" stroke="#91f2d8"/>
 </g>
 <g stroke="#608690" stroke-width="2"><path d="M49 207V226M91 226V207M121 189V170M163 170V189"/></g>
 <rect x="29" y="277" width="159" height="16" rx="8" fill="#78efdb"/>
 <path d="M79 342H138" stroke="#c5d5de" stroke-width="5" stroke-linecap="round"/>
</g>`;

const pairedClocks = `
<g stroke-linecap="round">
 ${[[138, 147, "#8debd5", -50], [322, 313, "#ffda9a", 61]].map(([x, y, ink, h]) => `
 <g transform="translate(${x} ${y})">
  <circle r="120" fill="#0d222c" stroke="#376362" stroke-width="3"/>
  ${Array.from({ length: 60 }, (_, i) => `<path d="M0 -104V${i % 5 ? -98 : -89}" transform="rotate(${i * 6})" stroke="${i % 5 ? "#476775" : ink}" stroke-width="${i % 5 ? 2 : 4}"/>`).join("")}
  <path d="M${h} -27L0 0L29 -68" fill="none" stroke="${ink}" stroke-width="8"/>
  <circle r="8" fill="${ink}"/>
 </g>`).join("")}
 <path d="M300 70Q381 74 391 149M69 311Q79 386 160 390" fill="none" stroke="#a8dacf" stroke-width="9" stroke-dasharray="1 20"/>
</g>`;

const tagCalendar = `
 <rect x="50" y="79" width="330" height="309" rx="42" fill="#102b36" stroke="#68939b" stroke-width="5"/>
 <path d="M50 161H380" stroke="#68939b" stroke-width="4"/>
 <path d="M128 52V104M302 52V104" stroke="#8debd5" stroke-width="15" stroke-linecap="round"/>
 <g fill="#416470">${Array.from({ length: 4 }, (_, r) =>
  Array.from({ length: 6 }, (_, c) => `<circle cx="${97 + c * 47}" cy="${199 + r * 47}" r="11"/>`).join("")
 ).join("")}</g>
 <circle cx="144" cy="246" r="22" fill="#12313c" stroke="#8debd5" stroke-width="6"/>
 <circle cx="144" cy="246" r="7" fill="#8debd5"/>
 <g transform="translate(214 220) rotate(-12 110 80)">
  <path d="M-9 72 49 13Q60 2 78 2H187Q212 2 212 28V132Q212 158 187 158H78Q61 158 49 147L-9 88Q-17 80-9 72Z" fill="#8debd5" stroke="#102b36" stroke-width="10"/>
  <circle cx="39" cy="80" r="13" fill="#102b36"/>
  <path d="M139 35A46 46 0 1 0 176 106A46 46 0 0 1 139 35Z" fill="#102b36"/>
  <path d="M170 36L175 50L189 55L175 60L170 74L165 60L151 55L165 50Z" fill="#102b36"/>
 </g>
`;

const goalDial = `
<g transform="translate(228 230)">
 <circle r="195" fill="#0a1d29" stroke="#376362" stroke-width="3"/>
 <circle r="177" fill="none" stroke="#629490" stroke-width="14" stroke-dasharray="2.4 16.14"/>
 <g fill="none" stroke-width="15">
  <circle r="139" stroke="#284950"/>
  <path d="M-98 98A139 139 0 1 1 138 -17" stroke="#8debd5" stroke-linecap="round"/>
  <path d="M138 -17A139 139 0 0 1 95 101" stroke="#ffda9a" stroke-dasharray="4 9"/>
 </g>
 <g fill="#10222d" stroke-width="6">
  <circle cx="138" cy="-17" r="13" stroke="#8debd5"/>
  <circle cx="95" cy="101" r="13" stroke="#ffda9a"/>
 </g>
 <path d="M-8-77A80 80 0 1 0 78 20A69 69 0 0 1-8-77Z" fill="#8debd5"/>
 <path d="M39-72V-28M17-50H61" stroke="#ffda9a" stroke-width="7" stroke-linecap="round"/>
 <circle cx="61" cy="-12" r="4" fill="#ffda9a"/>
</g>`;

const directory = `
<g fill="#102833" stroke="#47747b" stroke-width="3" stroke-linejoin="round">
 <path d="M53 346V98Q53 78 73 78H176L218 117H395Q415 117 415 137V346Z"/>
 <g transform="rotate(-6 220 220)">
  <rect x="96" y="110" width="276" height="233" rx="15" fill="#173b44" stroke="#8debd5"/>
  <path d="M96 168H372M96 211H372M96 254H372M183 169V274M293 169V274"/>
  <path d="M125 140H204M234 140H259M289 140H338" stroke="#8debd5" stroke-width="12" stroke-linecap="round"/>
 </g>
 <path d="M37 246Q35 225 56 225H411Q433 225 431 246L410 382Q408 401 389 401H80Q61 401 58 382Z" fill="#17353e" stroke="#8debd5"/>
</g>
<text x="123" y="338" text-anchor="start" fill="#f6f4ed" font-size="74" font-weight="650" letter-spacing="2">CSV</text>
<g fill="none" stroke="#ffda9a" stroke-width="14" stroke-linecap="round">
 <circle cx="334" cy="289" r="48"/><path d="M368 323L403 358"/>
</g>`;

function render(fr, paths) {
  const t = (en, french) => fr ? french : en;
  const [title, detail, illustration] = new Map([
    [hostingPaths, [t("Host your Oura", "Hébergez votre"), t("dashboard.", "tableau Oura."), servers]],
    [tagPaths, [t("Your Oura tags", "Vos tags Oura"), t("by date.", "par date."), tagCalendar]],
    [filePaths, [t("Your Oura ZIP", "Votre ZIP Oura"), t("File by file.", "Fichier par fichier."), directory]],
    [pulsePaths, [t("Oura heart rate", "Votre pouls Oura"), t("in local time.", "à l’heure locale."), pairedClocks]],
    [goalPaths, [t("Your sleep", "Votre sommeil"), t("Your own goal.", "Votre objectif."), goalDial]],
    [healthPaths, [t("Apple Health<br>sleep", "Sommeil<br>Apple Santé"), t("to Excel or CSV.", "vers Excel ou CSV."), healthSheet]],
    [garminPaths, [t("Oura Ring<br>vs Garmin", "Oura Ring<br>et Garmin"), t("Night by night.", "Nuit par nuit."), fieldWatch]],
    [stepPaths, [t("Your Oura steps", "Vos pas Oura"), t("month by month.", "mois par mois."), steps]],
    [stagePaths, [t("Oura sleep", "Sommeil Oura"), t("stage by stage.", "phase par phase."), stages]],
    [annualPaths, [t("Your Oura year", "Votre année"), t("in sleep.", "de sommeil Oura."), year]],
    [membershipPaths, [t("Your Oura data", "Vos données Oura"), t("without a subscription.", "sans abonnement."), history]],
    [desktopPaths, [t("Your Oura sleep", "Vos nuits Oura"), t("on a computer.", "sur ordinateur."), desktop]],
    [watchPaths, [t("Oura Ring<br>vs Apple Watch", "Oura Ring<br>et Apple Watch"), t("Compare sleep.", "Comparer le sommeil."), watch]],
    [guidePaths, [t("Your Oura nights", "Vos nuits Oura"), t("in Excel or CSV.", "dans Excel ou en CSV."), sheet]],
  ]).get(paths);
  return `<!doctype html><html lang="${fr ? "fr" : "en"}"><meta charset="utf-8">
<style>
body {
 margin: 0; color: #f6f4ed; background: radial-gradient(ellipse at 82% 37%, #14353e, #0a141d 58%);
 font-family: system-ui, sans-serif;
}
main { height: 630px; padding: 0 72px; display: flex; align-items: center; justify-content: space-between; }
header, footer { position: absolute; display: flex; align-items: center; gap: 18px; }
header { top: 62px; font-size: 32px; letter-spacing: -.7px; font-weight: 620; }
header:before { content: ""; width: 34px; height: 34px; border: 6px dotted #8debd5; border-radius: 50%; }
h1 { margin: 0; font-size: ${paths === membershipPaths && fr ? 66 : 78}px; line-height: 1.08; font-weight: 550; letter-spacing: -.05em; white-space: nowrap; }
em { display: block; margin-top: 20px; color: #8debd5; font: italic 67px/1.04 "Liberation Serif", serif; letter-spacing: -.03em; }
svg { width: 430px; flex: none; }
footer { bottom: 66px; color: #b7c6cc; font-weight: 520; font-size: 29px; }
</style>
<main>
<header>Oura Dashboard</header>
<h1>${title}<em>${detail}</em></h1>
<svg viewBox="0 0 460 460">${illustration}</svg>
<footer>${paths === hostingPaths ? "Docker Compose · PostgreSQL · Grafana" : t("Works offline", "Fonctionne hors ligne")}</footer>
</main></html>`;
}

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 1200, height: 630 } });
  for (const paths of [guidePaths, watchPaths, desktopPaths, membershipPaths, annualPaths, stagePaths, stepPaths, garminPaths, healthPaths, goalPaths, pulsePaths, tagPaths, hostingPaths, filePaths]) {
    for (const [lang, folder] of Object.entries(paths)) {
      await page.setContent(render(lang === "fr", paths));
      const fits = await page.evaluate(() => {
        const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
        return rect("h1").right + 12 <= rect("svg").left && rect("svg").right <= innerWidth - 60
          && rect("header").bottom + 14 < rect("h1").top && rect("h1").bottom + 14 < rect("footer").top;
      });
      if (!fits) throw new Error("Check lettering and margins in " + folder);
      const path = fileURLToPath(new URL("../streamlit/year/" + folder + "preview.png", import.meta.url));
      await page.screenshot({ path });
    }
  }
} finally {
  await browser.close();
}
