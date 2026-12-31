export const hostingPaths = { en: "self-host-oura-dashboard/", fr: "fr/heberger-oura-dashboard/" };

export function hostingGuide({ t, viewer, arrow, sharing }) {
  const title = t("How to self-host Oura Dashboard with Docker or a single HTML file",
    "Héberger Oura Dashboard avec Docker ou un seul fichier HTML");
  const description = t(
    "Sync your Oura Ring to PostgreSQL with Docker Compose, open CSVs in Streamlit for one session, or host the empty HTML viewer. See which option needs OAuth.",
    "Synchronisez votre bague Oura avec PostgreSQL et Docker Compose, ouvrez vos CSV dans Streamlit ou hébergez le lecteur HTML. Quand faut-il configurer OAuth ?",
  );
  const imageAlt = t("A terminal and two servers beside the title Host your Oura dashboard.",
    "Un terminal et deux serveurs à côté du titre Hébergez votre tableau Oura.");
  const docs = ref => "https://github.com/MaximeMichaud/oura-dashboard/blob/" + ref + "/docs/setup.md";
  const stable = docs("v0.6.0");
  const support = "https://support.ouraring.com/hc/" + t("en-us", "fr") + "/articles/";
  const choices = [
    ["sync", t("Automatic sync", "Synchronisation")],
    ["csv", t("CSV in Docker", "CSV dans Docker")],
    ["zip", t("My Oura ZIP", "Mon ZIP Oura")],
    ["site", t("Host the viewer", "Héberger le lecteur")],
  ];
  const main = `<section class="hero">
 <div>
  <p class="eyebrow">Oura Ring · Docker Compose</p>
  <h1>${t("Host your <em>Oura dashboard.</em>", "Hébergez votre <em>tableau Oura.</em>")}</h1>
  <p class="lead">${t(
    "Open a new ZIP for each update, or connect to the Oura API to sync automatically. With Docker, Streamlit and Grafana read your history from PostgreSQL.",
    "Ouvrez un nouveau ZIP à chaque mise à jour ou utilisez l’API Oura pour la synchronisation automatique. Avec Docker, Streamlit et Grafana lisent votre historique dans PostgreSQL.",
  )}</p>
  <a href="${viewer}">${t("Already have a ZIP? Open it in this browser", "Vous avez le ZIP ? Ouvrez-le dans ce navigateur")} ${arrow}</a>
 </div>
 <div class="calculator">
  <fieldset id="route" hidden>
   <legend>${t("How do you want to start?", "Comment voulez-vous commencer ?")}</legend>
   <div class="files">${choices.map(([id, name], i) => `
    <label><input type="radio" name="source" value="${id}" autocomplete="off"${i ? "" : " checked"}>${name}</label>`).join("")}
   </div>
  </fieldset>
  <div id="routes" aria-live="polite">
   <div id="from-sync">
    <h2>${choices[0][1]}</h2>
    <p>${t(
      'For a new installation on Linux or macOS, use Git, Make, Python 3.10+ and Docker Compose v2. You need an Oura account, an OAuth app and, for Gen3 and newer rings, <a href="' + support + '4415266939155">an active membership</a>.',
      'Pour une nouvelle installation sous Linux ou macOS, utilisez Git, Make, Python 3.10 ou plus et Docker Compose v2. Il faut un compte Oura, une application OAuth et, à partir de la Gen3, <a href="' + support + '4415266939155">un abonnement actif</a>.',
    )}</p>
    <p><a href="https://github.com/MaximeMichaud/oura-dashboard/blob/main/docs/images/grafana.png">${t(
      "Preview the Grafana dashboard", "Voir le tableau de bord Grafana",
    )} ${arrow}</a></p>
    <p><a href="${docs("main")}#run-on-a-home-server-over-ssh">${t(
      "Headless home server? Set up SSH first",
      "Serveur sans navigateur ? Configurez d’abord SSH (guide en anglais)",
    )} ${arrow}</a></p>
    <pre><code>git clone --branch v0.6.0 https://github.com/MaximeMichaud/oura-dashboard.git oura-home &amp;&amp;
cd oura-home &amp;&amp;
make setup</code></pre>
    <p class="note">${t("Stable release v0.6.0. Run these commands with Docker on this computer.",
      "Version stable v0.6.0. Exécutez ces commandes avec Docker sur cet ordinateur.")}</p>
    <a class="start" href="#connect">${t("Connect my ring", "Connecter ma bague")} ${arrow}</a>
   </div>
   <div id="from-csv">
    <h2>${choices[1][1]}</h2>
    <p>${t(
      "For one Streamlit session, start the container on your own computer. Your selected CSVs go to this local server. File mode needs no OAuth app or database.",
      "Pour une session Streamlit, lancez le conteneur sur votre ordinateur. Les CSV sélectionnés sont envoyés à ce serveur local. La lecture de fichiers ne demande ni application OAuth ni base de données.",
    )}</p>
    <pre><code>docker run --rm -p 127.0.0.1:8502:8501 ghcr.io/maximemichaud/oura-dashboard/streamlit:0.6.0</code></pre>
    <p>${t(
      'Visit <b>http://127.0.0.1:8502</b>. Choose <b>Open an Oura export (beta)</b>, select <b>sleepmodel.csv</b> from your extracted ZIP, then <b>Open selected CSVs</b>. Choose <b>Clear files</b> when done. Press Ctrl+C in the terminal to stop the container.',
      'Ouvrez <b>http://127.0.0.1:8502</b>. Choisissez <b>Open an Oura export (beta)</b>, puis <b>sleepmodel.csv</b> dans le ZIP décompressé et <b>Open selected CSVs</b>. À la fin, cliquez sur <b>Clear files</b>. Appuyez sur Ctrl+C dans le terminal pour arrêter le conteneur.',
    )}</p>
    <a class="start" href="${stable}#open-an-oura-export">${t("Other CSV files", "Autres fichiers CSV")} ${arrow}</a>
   </div>
   <div id="from-zip">
    <h2>${choices[2][1]}</h2>
    <p>${t(
      'You can <a href="' + support + '360025441594">request an export from Oura</a> even without an active membership. Open the original ZIP in the viewer. It reads your files on this device without uploading them. To update your history, open a new ZIP.',
      'Vous pouvez <a href="' + support + '360025441594">demander un export à Oura</a> même sans abonnement actif. Le lecteur ouvre le ZIP d’origine sur cet appareil, sans envoyer les fichiers. Pour mettre à jour votre historique, ouvrez un nouveau ZIP.',
    )}</p>
    <a class="start" href="${viewer}">${t("Open my ZIP", "Ouvrir mon ZIP")} ${arrow}</a>
   </div>
   <div id="from-site">
    <h2>${choices[3][1]}</h2>
    <p>${t(
      'Open the viewer and choose <b>Save offline HTML</b>. Rename that empty file to <b>index.html</b> and serve it from a dedicated directory on a web server you control. Each visitor starts with an empty viewer and picks their own file.',
      'Ouvrez le lecteur et choisissez <b>Enregistrer l’outil HTML</b>. Renommez ce fichier vide <b>index.html</b> et servez-le depuis un dossier dédié sur un serveur web que vous contrôlez. Chaque personne ouvre le lecteur vide et choisit son fichier.',
    )}</p>
    <p class="note">${t(
      'Keep ZIPs, CSVs and saved HTML reports private. A <a href="' + docs("main") + '#host-the-empty-viewer">static site</a> has no background sync.',
      'Gardez vos ZIP, CSV et bilans HTML privés. Un <a href="' + docs("main") + '#host-the-empty-viewer">site statique</a> ne se synchronise pas automatiquement.',
    )}</p>
    <a class="start" href="${viewer}">${t("Get the empty viewer", "Obtenir le lecteur vide")} ${arrow}</a>
   </div>
  </div>
  <p class="note">${t(
    'Using Docker Engine? Use <a href="https://docs.docker.com/engine/network/port-publishing/">version 28 or later</a> to keep localhost ports private from other machines on your network.',
    'Vous utilisez Docker Engine ? Choisissez la <a href="https://docs.docker.com/engine/network/port-publishing/">version 28 ou plus récente</a> pour garder les ports de localhost hors de portée des autres appareils du réseau.',
  )}</p>
 </div>
</section>
${sharing}
<section id="connect" class="steps">
 <h2>${t("Finish automatic sync setup", "Terminer la configuration de la synchronisation")}</h2>
 <p class="explain">${t(
   "Use a computer you trust. Keep the dashboards on localhost. Anyone who can reach them can see your data. Streamlit has no sign-in and Grafana allows anonymous viewing.",
   "Utilisez un ordinateur de confiance. Gardez les tableaux de bord sur localhost. Toute personne qui y accède peut voir vos données. Streamlit ne demande pas de connexion et Grafana permet la lecture anonyme.",
 )}</p>
 <ol>
  <li><h3>${t("Choose your time zone", "Choisissez votre fuseau horaire")}</h3><p>${t(
    "In the terminal, confirm the ports and local addresses. Leave port 8765 free. Enter <b>y</b> to create <code>.env</code>. It holds passwords and access credentials. Keep it private.",
    "Dans le terminal, confirmez les ports et les adresses locales. Laissez le port 8765 libre. Répondez <b>y</b> pour créer <code>.env</code>. Ce fichier contient des mots de passe et des identifiants. Gardez-le privé.",
  )}</p></li>
  <li><h3>${t("Register an Oura app", "Créez une application Oura")}</h3><p>${t(
    'In the <a href="https://developer.ouraring.com/">Oura developer portal</a>, set the redirect URI to <code>http://localhost:8765/callback</code>. Use the permissions printed in the terminal. Enter the client ID and secret in the local setup prompt. Open the consent link on the same computer.',
    'Dans le <a href="https://developer.ouraring.com/">portail développeur Oura</a>, indiquez <code>http://localhost:8765/callback</code> comme adresse de redirection. Reprenez les autorisations indiquées dans le terminal. Saisissez l’identifiant client et le secret dans l’assistant local. Ouvrez le lien de consentement sur le même ordinateur.',
  )}</p></li>
  <li><h3>${t("Check the first import", "Vérifiez le premier import")}</h3><p>${t(
    "Open the addresses printed by setup. In the project folder, run <code>./oura status</code> to check progress. The first import can take a while. Sync runs every 30 minutes by default. Use <code>make down</code> to stop the stack and keep the database.",
    "Ouvrez les adresses indiquées par l’assistant. Dans le dossier du projet, lancez <code>./oura status</code> pour suivre le premier import. Il peut prendre du temps. La synchronisation se lance ensuite toutes les 30 minutes par défaut. Utilisez <code>make down</code> pour arrêter les services et garder la base.",
  )}</p></li>
 </ol>
 <details id="oauth-scopes">
  <summary>${t("Which permissions do I need? What if Oura shows invalid_scope?",
    "Quelles autorisations choisir si Oura affiche invalid_scope ?")}</summary>
  <p>${t("The default setup requests these permissions from Oura.",
    "Par défaut, l’assistant demande ces autorisations à Oura.")}</p>
  <p><code class="scope-list">personal daily heartrate tag workout session spo2 ring_configuration stress heart_health</code></p>
  <p>${t(
    "Open the application for the client ID you used. Check each requested permission against the settings there. If you changed the list, use the one in your terminal. Save any corrections and start authorization again.",
    "Ouvrez l’application qui correspond à votre identifiant client. Vérifiez chaque autorisation dans ses réglages. Si vous avez changé la liste, utilisez celle du terminal. Enregistrez les corrections et relancez l’autorisation.",
  )}</p>
  <p><a href="${docs("main")}#if-oura-shows-invalid_scope">${t("Check the setup in Docker or Streamlit", "Vérifier la configuration dans Docker ou Streamlit")} ${arrow}</a></p>
 </details>
 <p class="explain"><a href="${stable}#finish-setup">${t("Full instructions and interrupted setup", "Instructions complètes et reprise après interruption")} ${arrow}</a></p>
</section>`;
  return { title, description, main, imageAlt };
}
