# Votre année de sommeil

[Ouvrir le bilan](https://maximemichaud.github.io/oura-dashboard/) · [English](sleep-year.md) · [Tableau de bord complet](../README.md#quick-start)

**Avez-vous dormi plus longtemps qu’aux mêmes dates l’an dernier ?** Ouvrez votre export Oura
et choisissez deux années. Cochez **Garder les dates mesurées les deux années** pour écarter
de part et d’autre les nuits sans relevé. Le graphique fonctionne dès la première nuit enregistrée.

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

## Garder le contrôle de vos données

Pour tout faire hors ligne, choisissez **Enregistrer l’outil HTML** avant d’ouvrir votre export.
Déconnectez-vous, ouvrez `oura-sleep-viewer.html` dans un navigateur récent, puis choisissez votre fichier.

* La page publique est hébergée par [GitHub Pages](https://docs.github.com/fr/pages/getting-started-with-github-pages/what-is-github-pages),
  qui reçoit votre adresse IP lors de la visite. Votre navigateur traite le fichier sur votre appareil.
  Dans un ZIP, le lecteur consulte le répertoire et extrait uniquement `sleepmodel.csv`.
* **Enregistrer** crée un bilan HTML privé contenant **toutes les années ouvertes**, les dates et les mesures
  des nuits. Le fichier n’est pas chiffré. Les commentaires et identifiants de la bague sont exclus.
* **Créer une affiche** produit une image PNG. Par défaut, les traits sont classés par valeur, sans date
  ni chiffre. Leur répartition peut révéler des habitudes. Une option ajoute le calendrier, l’année et les
  résultats. Vérifiez l’aperçu avant de diffuser l’image. Le lecteur ne publie rien.
* **Effacer** retire les données de la vue. Les fichiers déjà enregistrés restent sur votre appareil.

## Lire le bilan

Chaque trait représente une nuit principale à sa date Oura. Un repère gris indique une mesure absente.
La couleur et la longueur sont relatives aux valeurs de l’année. Agrandissez un mois ou choisissez une
date avec les flèches. Les relevés existent aussi sous forme de tableau.

* Les mesures disponibles peuvent comprendre le temps endormi, le sommeil profond, la variabilité de
  la fréquence cardiaque (VFC), le pouls minimum et les heures de coucher et de lever.
  Pour chaque date de l’export Oura, la plus longue session `long_sleep` mesurée est retenue.
  Les siestes et les minutes d’éveil sont exclues du temps endormi.
* Chaque mesure a ses propres dates et son propre effectif. Les nuits absentes sont exclues des médianes.
  Zéro minute de sommeil profond reste une mesure. Une durée totale, un pouls ou une VFC à zéro restent vides.
* Le bilan utilise la première et la dernière date mesurées de l’année sélectionnée pour la mesure choisie.
  L’autre année couvre le même intervalle du calendrier. En mode dates communes, le 29 février ne peut
  correspondre qu’à un autre 29 février. Le cercle continue d’afficher toutes les nuits de l’année sélectionnée.
* Si une seule année est disponible, le bilan compare la seconde moitié de la période à la première.
  En cas de nombre impair de jours, le jour central rejoint la seconde moitié. Le samedi et le dimanche
  correspondent aux dates Oura de fin de semaine.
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
