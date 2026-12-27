# Votre année de sommeil

[Ouvrir le bilan](https://maximemichaud.github.io/oura-dashboard/) · [Synchroniser ma bague](#synchroniser-ma-bague) · [English](sleep-year.md)

**Avez-vous dormi plus longtemps qu’aux mêmes dates l’an dernier ?** Ouvrez votre export Oura
et choisissez deux années. Le lecteur conserve par défaut les dates mesurées les deux années.
Le graphique fonctionne dès la première nuit enregistrée.

## Obtenir le fichier

1. Connectez-vous au [portail Oura](https://membership.ouraring.com/) avec votre compte Oura.
2. Dans le menu, choisissez **Exporter des données**, puis **Demander vos données**.
   [Oura indique](https://support.ouraring.com/hc/fr/articles/360025441594) que la demande est
   possible même sans abonnement actif. Le courriel peut mettre jusqu’à dix jours à arriver.
3. Téléchargez le ZIP depuis le portail. Dans [le lecteur](https://maximemichaud.github.io/oura-dashboard/),
   choisissez **Ouvrir mon export** ou déposez le ZIP sur la page. S’il est déjà décompressé,
   ouvrez `App Data/sleepmodel.csv`. Le bouton **FR** en haut de la page permet de passer au français.

Le lecteur utilise les mesures présentes dans votre fichier. Vous n’avez besoin ni de Docker ni de clé API.
La synchronisation automatique du [tableau de bord complet](setup.md#authorize-oura) demande un compte Oura
et une application OAuth.

Sur Android, utilisez le ZIP du portail Oura. La
[sauvegarde Health Connect](https://support.google.com/android/answer/15323271?hl=fr)
sert au transfert des données entre appareils Android. Le lecteur laisse cette base de données fermée.

## Utiliser un export Apple Santé

Si [Oura enregistre déjà votre sommeil dans Santé](https://support.ouraring.com/hc/fr/articles/360025438734),
vous pouvez consulter ces relevés en attendant votre export Oura. Cette option est réservée au lecteur
dans le navigateur.

1. Dans Santé sur l’iPhone, touchez votre photo ou vos initiales, puis
   [Exporter toutes les données Santé](https://support.apple.com/fr-ca/guide/iphone/iph5ede58c3d/ios).
   Enregistrez le ZIP dans un dossier privé. **Il contient l’ensemble de vos données Santé.**
2. Dans [le lecteur](https://maximemichaud.github.io/oura-dashboard/), choisissez **Ouvrir un export Apple Santé**.
   Sélectionnez le ZIP ou le fichier XML principal extrait de l’archive. Le navigateur parcourt le XML
   sur votre appareil et ne retient que les périodes de sommeil. Vous pouvez aussi utiliser
   [le lecteur hors ligne](#garder-le-contrôle-de-vos-données).
3. Choisissez une seule source, par exemple Oura, puis **Voir mes nuits**. Les autres appareils
   restent séparés. Le bilan enregistré exclut les noms des sources et les relevés bruts.

Le lecteur **estime** le temps de sommeil en regroupant les phases espacées de 90 minutes ou moins.
Les intervalles sans mesure et les éveils n’ajoutent aucune durée. Chaque seconde compte une seule fois.
Pour chaque date de réveil, il retient la période la plus longue, même si le seul relevé est une sieste.
Les heures correspondent au début et à la fin du sommeil mesuré. En voyage, le décalage horaire du fichier
peut différer du décalage d’origine. Le calcul du sommeil profond exige des phases complètes et cohérentes.
Le lecteur ne calcule ni la VFC ni le pouls à partir des autres mesures de Santé.

La limite est de 3 Gio de XML et de deux millions de relevés de sommeil. **Annuler** interrompt la lecture.
Si le ZIP est incompatible, ouvrez le XML principal après extraction. Le fichier CDA est un résumé distinct.
Si Santé indique uniquement le temps au lit, utilisez votre export Oura.

## Garder le contrôle de vos données

Pour tout faire hors ligne, choisissez **Enregistrer l’outil HTML** avant d’ouvrir votre export.
Déconnectez-vous, ouvrez `oura-sleep-viewer.html` dans un navigateur récent, puis choisissez votre fichier.

* La page publique est hébergée par [GitHub Pages](https://docs.github.com/fr/pages/getting-started-with-github-pages/what-is-github-pages),
  qui reçoit votre adresse IP lors de la visite. Votre navigateur traite le fichier sur votre appareil.
  Dans un ZIP Oura, le lecteur consulte le répertoire et extrait uniquement `sleepmodel.csv`.
* **Enregistrer** crée un bilan HTML privé contenant **toutes les années ouvertes**, les dates et les mesures
  des nuits. Il conserve aussi la langue, la mesure, l’année, la comparaison, le niveau de zoom et la
  nuit sélectionnée. Le fichier n’est pas chiffré. Les commentaires et identifiants de la bague sont exclus.
* **Créer une affiche** produit une image PNG. Par défaut, les traits sont classés par valeur, sans date
  ni chiffre. Leur répartition peut révéler des habitudes. Une option ajoute le calendrier, l’année et les
  résultats. Vérifiez l’aperçu avant de diffuser l’image. **Partager le PNG** ouvre le menu de
  partage de l’appareil avec cette seule image. Choisissez une destination ou annulez. Le destinataire
  peut en conserver une copie. Si votre navigateur ne propose pas ce menu, utilisez **Enregistrer le PNG**
  pour garder l’image ou la joindre vous-même. Gardez le bilan HTML privé.
* **Effacer** retire les données de la vue. Les fichiers déjà enregistrés restent sur votre appareil.

## Lire le bilan

Chaque trait représente une nuit principale à sa date Oura ou, pour Apple Santé, la période retenue à sa date
de réveil. Un repère gris indique une mesure absente.
La couleur et la longueur sont relatives aux valeurs de l’année. Agrandissez un mois ou choisissez une
date avec les flèches. Les relevés existent aussi sous forme de tableau.

* Les mesures disponibles peuvent comprendre le temps endormi, le sommeil profond, la variabilité de
  la fréquence cardiaque (VFC), le pouls minimum et les heures de coucher et de lever.
  Pour chaque date de l’export Oura, la plus longue session `long_sleep` mesurée est retenue.
  Les siestes et les minutes d’éveil sont exclues du temps endormi.
* Chaque mesure a ses propres dates et son propre effectif. Les nuits absentes sont exclues des médianes.
  Zéro minute de sommeil profond reste une mesure. Une durée totale, un pouls ou une VFC à zéro restent vides.
* Pour comparer deux années, le lecteur ne retient par défaut que les dates mesurées les deux années.
  Le 29 février ne peut correspondre qu’à un autre 29 février. Le cercle montre toute l’année sélectionnée.
  Décochez **Garder les dates mesurées les deux années** pour utiliser tous les relevés entre la première
  et la dernière date mesurées de l’année choisie. Des dates manquantes différentes peuvent inverser l’écart.
* Avec une seule année ou moins de cinq dates communes au départ, le bilan compare les deux moitiés
  de l’historique de la mesure, même à cheval sur deux années. Le jour central d’une période d’un nombre
  impair de jours rejoint la seconde moitié. Si plusieurs années sont disponibles, le menu de comparaison
  permet de choisir une année ou **Historique**. L’affiche représente uniquement l’année choisie.
* L’écart utilise les médianes arrondies et nécessite cinq nuits mesurées de chaque côté. Il ne suffit pas à
  établir une cause. Un coucher à 00 h 10 est vingt minutes plus tard qu’un coucher à 23 h 50.

## Formats et dépannage

Un CSV de sommeil peut peser jusqu’à 64 Mio. En cas de ZIP protégé, de ZIP64 ou de format non pris en
charge, décompressez le ZIP et choisissez le CSV d’origine. Un tableur peut modifier les dates ou les unités.
Les [formats acceptés](sleep-year.md#other-formats-and-troubleshooting) incluent aussi le CSV des nuits du
tableau de bord et certains anciens fichiers Trends.

Avec Streamlit, ouvrez **Your sleep year** sur la page d’accueil. Cochez **Include previous year** pour
inclure l’année précédente. Le [terminal](cli.md#save-your-sleep-year) propose `./oura year --previous`.
Lors d’un signalement, gardez vos fichiers et vos dates privées.

## Synchroniser ma bague

Pour retrouver vos nuits, vos pas et vos scores automatiquement dans le tableau de bord, il faut un compte
Oura et une application OAuth. À partir de la troisième génération de bagues,
[Oura exige un abonnement actif pour accéder à son API](https://support.ouraring.com/hc/en-us/articles/4415266939155-The-Oura-API).
Un export déjà téléchargé reste consultable dans le [lecteur](https://maximemichaud.github.io/oura-dashboard/).

Pour une **première installation** sur Linux ou macOS, utilisez Git, Docker Compose v2, Make et
Python 3.10 ou une version plus récente. Sur l’ordinateur où vous ouvrirez le lien d’autorisation, lancez

```bash
git clone https://github.com/MaximeMichaud/oura-dashboard.git
cd oura-dashboard
make setup
```

1. Confirmez votre fuseau horaire et les ports locaux. Tapez `y` pour créer le fichier privé `.env`.
   L’assistant génère les mots de passe des services.
2. Sur le [portail développeur Oura](https://developer.ouraring.com/), ajoutez une application avec
   l’adresse de retour `http://localhost:8765/callback` et les autorisations indiquées dans le terminal.
3. Entrez l’identifiant et le secret de l’application dans le terminal. Ouvrez le lien proposé,
   autorisez la connexion, puis ouvrez Streamlit ou Grafana à l’adresse affichée.
4. Vérifiez le premier import avec `./oura status`. Une fois les données arrivées, `./oura week`
   compare les sept derniers jours terminés aux sept précédents.

Conservez le fichier `.env` en lieu sûr. Si l’autorisation a été interrompue après sa création, continuez avec
`make oauth-setup`, puis `make up-full`. Pour une installation qui contient déjà vos données, consultez le
[guide de mise à jour](operations.md#upgrade-an-existing-installation).
