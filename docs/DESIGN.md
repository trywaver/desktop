# Waver — direction artistique

> **Version 6 (décembre 2026) : direction éditoriale.** Les pochettes générées deviennent de vraies compositions
> (six familles, palettes choisies à la main, bandeau de magazine), les métaphores de l'eau disparaissent (vague des
> mix, « ondes » de secours), les titres de page passent en bas de casse à largeur normale, les tuiles de catégories
> prennent les palettes des pochettes. Ce qui suit reste valable sauf là où la v6 le remplace (§4, §9, §13, §15).

> Version 4 (décembre 2026). Les lecteurs de bureau (Liner, Riff…) se ressemblaient tous, Waver compris :
> rail à gauche, lecteur en bas, néons. La version 4 change de famille : un **lecteur de bureau calme,
> façon Apple Music**, avec le lecteur en haut dans un petit « écran », une navigation sobre à gauche, des
> pages qui prennent la couleur de ce qu'elles montrent, une palette et une typographie propres à Waver, et des
> Daily Mix qui ont chacun leur pochette.
> Moins de néon : plus aucune lueur décorative.

## 1. Diagnostic

| Version | Problème relevé | Correction en version 4 |
|---|---|---|
| 2.0-alpha | Couleur décorative partout, boîtes dans des boîtes, effets sans intention | (corrigé en v2) |
| 2 | Trop petit, trop immobile | (corrigé en v3) |
| 3 | Ressemblait aux autres lecteurs : tuiles néon dans le rail, lecteur en bas, halos bleus | Lecteur en haut (§7), rail sobre (§8), lueurs supprimées (§3) |
| 3 | Accueil en bandeau « logo en pixels » + salutation géante | Accueil en cartes « Pour toi » teintées par leur image (§9) |
| 3 | Pas de mini-lecteur, rien au survol de l'icône dans la barre des tâches | Mini-lecteur et boutons de miniature (§12) |
| 3 | Pages album / playlist plates | Halo animé aux couleurs de la pochette, retiré depuis (§11) |

## 2. Intention

**Waver se fait oublier, la musique prend la place.** Fond neutre, une seule couleur d'état, et chaque page
emprunte les couleurs de son contenu : la pochette d'un album, la photo d'un artiste, la teinte d'une
catégorie.

1. **Le contenu d'abord.** Graphite neutre ; les pochettes et les photos apportent la couleur.
2. **Une seule couleur d'état.** L'accent du thème (`--accent` : blanc en Béton, bleu en Waver, encre en Blanc) signifie
   toujours *ce qui joue, ce qui est actif, ce qui est choisi*. Les favoris restent un cœur.
3. **Pas de néon.** Aucune lueur colorée (`box-shadow`/`drop-shadow` d'accent) : des ombres neutres, des
   dégradés tirés des images.
4. **Une grille, une échelle.** Base de 4 px, valeurs tirées d'échelles fermées (`tokens.css`).
5. **Le mouvement guide.** Chaque animation montre une arrivée ou un changement d'état. Tout se coupe avec
   « Réduire les animations ».

## 3. Couleur

Trois thèmes (`state/settings.js` → `THEMES`) : **Béton**, noir, par défaut ; **Waver**, bleu nuit, les couleurs du
logo ; **Blanc** (clé `papier`, gardée pour les réglages déjà enregistrés). Un ancien réglage Nuit ou Brume repasse à Béton.

| Rôle | Béton (défaut) | Waver | Blanc | Usage |
|---|---|---|---|---|
| `--chrome` | `#000000` | `#060911` | `#e7e8ed` | Cadre : rail, barre du lecteur, marges, bordure de la fenêtre |
| `--bg` | `#0a0a0a` | `#0b101c` | `#ffffff` | Page : une carte arrondie (16 px) posée dans le cadre |
| `--bg-raised` / `--bg-overlay` | `#161616` / `#1c1c1c` | `#131827` / `#181d2c` | `#f1f2f5` / `#ffffff` | Champs, cartes / menus, modales |
| `--accent` / `--accent-ink` | `#ffffff` / `#0a0a0a` | `#5c90ff` / `#ffffff` | `#0e0f13` / `#ffffff` | **État uniquement** / texte posé dessus |
| `--accent-fill` | = `--accent` | `#2a62f6` | = `--accent` | Aplats d'état : boutons, interrupteurs, curseurs |
| `--danger` | `#ff5a5f` | `#ff6469` | `#d92d3a` | Actions destructrices |

- **Le cadre est d'une seule couleur.** En Béton il est noir pur, d'un bord à l'autre : pas de voile derrière la barre,
  pas de filet entre la barre et le rail, et la bordure dessinée par Windows est noire aussi
  (`main/window-effects.js` → `FRAMES` : fond et filet de la fenêtre suivent le thème).
- **En Waver, un seul bleu vif.** Les surfaces sont une encre bleu nuit très peu saturée (un gris qui penche vers le bleu) ;
  le bleu du logo ne marque que l'état. Le cadre garde la lumière du logo, en haut à gauche, sous la marque
  (`--frame-light`) : c'est le seul dégradé de l'interface. La couleur vient toujours des pochettes.
- **En Blanc, c'est le blanc qui ressort, pas le gris.** Le cadre est un gris froid franc ; tout ce qui flotte dessus
  est blanc : la page, la file d'attente, l'écran du lecteur, l'entrée du rail en cours (`--lift` : filet très fin et
  ombre courte).
- Le thème est posé avant le premier affichage (`core/first-paint.js`) : pas d'éclair noir au démarrage en Blanc.

Couleurs « de contenu », jamais utilisées pour l'état :

- **Halos d'en-tête** (album, playlist, mix, sortie, catégorie, collections) : la pochette floutée une fois
  (`blurredBackdrop`) et trois couleurs de la pochette (`palette()` → `glow()`), ou une teinte fixe pour les
  collections. Voir §11.
- **Cartes « Pour toi »** : le pied de la carte prend la couleur dominante de son image.
- **Page artiste** : la photo floutée prolonge ses couleurs derrière toute la page.
- **Fond du lecteur** : la pochette en cours, floutée, et deux de ses couleurs, derrière la barre du haut ;
  le même dégradé continue sous la barre et se fond dans le haut de la page (§7).
- **Tuiles de catégories** : une teinte par catégorie (`state/categories.js`), passée dans la palette Waver.

### Palette Waver

Pochettes des Daily Mix, collections (Coups de cœur, Historique, Sur cet ordinateur) et tuiles de catégories
partagent une palette : **six teintes de même clarté et de même saturation** (OKLCH `0.76 0.095 h`), pour
qu'aucune ne pèse plus qu'une autre, plus une **encre** et un **papier** communs pour ce qui est posé dessus.
Avant, chaque couleur avait sa saturation et sa clarté (un jaune à 88 %, un violet à 52 %, un gris à 0 %) :
elles allaient bien seules, mal ensemble.

| Nom | Teinte | Usage |
|---|---|---|
| Pluie | 250 | Daily Mix 1 |
| Ocre | 80 | Daily Mix 2 |
| Corail | 35 | Daily Mix 3, Historique |
| Brume | 200 | Daily Mix 4 |
| Lilas | 305 | Daily Mix 5, Coups de cœur |
| Mousse | 150 | Daily Mix 6, Sur cet ordinateur |

`--tone-l` / `--tone-c` (aplats), `--deep-l` / `--deep-c` (la même teinte en sombre : pieds des cartes),
`--ink`, `--paper` : `tokens.css`. Les teintes : `TONES` dans `ui/mix-cover.js`. Les tuiles de catégories
gardent leurs teintes, converties en OKLCH (`okHue`) avec une clarté et une saturation fixes.

## 4. Typographie

Deux voix, chacune son rôle :

| Famille | Rôle |
|---|---|
| **Archivo** | La voix de Waver : titres, intertitres, étiquettes, numéros, mot-symbole. Joue de sa largeur : titres à largeur normale (`--title-wdth`) et très gras, étiquettes larges (125 %) en capitales espacées, numéros des pochettes très étroits (62 %) |
| **Inter** | La voix du texte : tout ce qui se lit (morceaux, artistes, métadonnées, réglages) ; chiffres tabulaires pour les durées |
| **Roboto Flex** (cyrillique) | Lettres russes des textes en Archivo |

**Échelle** : 11 · 12 · 13 · 14 · 15 · 17 · 20 · 22 · 28 · 36 · 52 px, interlignes sur une grille de 4 px — plus
de demi-pixels (il y avait 23 tailles). **Graisses** : 400 texte · 500 titres de morceaux · 600 accents ·
700 intertitres et étiquettes · 800 titres (plus de 650 ni de 750). Styles nommés dans `base.css`, avec la liste
des composants qui portent chaque rôle.

| Style | Famille | Taille / interligne | Graisse | Usage |
|---|---|---|---|---|
| Display | Archivo 100 % | 52 / 56 (long : 36 / 40) | 800 | Titre d'album, de playlist, de mix, de catégorie |
| Nom d'artiste | Archivo 100 % | `clamp(44px, 6,2 cqw, 80px)` | 800 | Centré sur la photo |
| Titre de page | Archivo 100 %, bas de casse, −0,032 em | 40 / 44 | 800 | Accueil, Explorer… (v6 : plus de capitales très étroites) |
| Titre | Archivo 100 % | 28 / 34 | 800 | Volet des réglages, plein écran |
| Intertitre | Archivo 100 % | 22 / 28 | 700 | « Pour toi », titres des fenêtres, « Réglages » |
| Carte | Archivo 100 % | 17 / 22 | 700 | Cartes « Pour toi », tuiles de catégories, états vides |
| Étiquette | Archivo 125 %, capitales, +0,14 em | 11 / 14 | 700 | Type d'en-tête, accroches des cartes, en-têtes de liste, groupes des réglages, sections du rail — comme « DAILY MIX » sur les pochettes |
| Écran du lecteur | Inter | 15 / 20 · 13 / 18 | 600 · 400 | Titre · artiste — album |
| Corps | Inter | 14 / 20 · 13 / 18 | 400–500 | Listes, libellés · texte secondaire |

## 5. Grille, dimensions, formes

- Base **4 px**. Espacements : 4, 8, 12, 16, 20, 24, 32, 40, 48.
- Gabarit : rail **66 px** (292 px ouvert) · barre du lecteur **72 px** · panneau **380 px** · marge **40 px**.
- Contrôles : 30 / 36 / 40 px ; transport du haut 44 px, bouton lecture 54 px. Lignes de liste **56 px**
  (44 en compact) — `ui/tracklist.js` et `--row-h` doivent rester égales.
- Rayons : `--r-1` **5** (contrôles, lignes), `--r-2` **4** (pochettes, champs), `--r-3` **8** (cartes, menus) ; tuiles de catégories : 10. Cercles : artistes, boutons ronds.
- Étagères de 4 à 6 colonnes selon la largeur du contenu (requêtes de conteneur).

## 6. Mouvement

| Durée | Courbe | Usage |
|---|---|---|
| 140 ms | `--ease` | Survol, pression |
| 220 ms | `--ease` | Menus, notifications, onglets |
| 380 ms | `--ease-out` | Panneau, rail ouvert, apparition des pages |
| 620 ms | `--ease-out` | Lecteur plein écran |
| — | `--bounce` | Seul rebond de l'interface : le coup de cœur |

| Animation | Où | Ce qu'elle montre |
|---|---|---|
| Entrée en cascade | Chaque page | L'ordre de lecture |
| Parallaxe de la photo, haut de page qui s'assombrit (liés au défilement, sans JS) | Page artiste | La profondeur |
| Pochettes qui se croisent en glissant (du côté d'où vient le titre), titre et artiste qui montent en fondu, progression qui revient à zéro en glissant, fond qui se lève en fondu | Écran du lecteur, mini-lecteur | Le changement de morceau |
| Carte qui s'éclaire et contour qui ressort, bouton lecture qui apparaît en fondu dans le pied ; rien ne bouge (0,45 s) | Cartes « Pour toi » (survol) | Qu'on peut l'ouvrir |
| Trame de points qui s'allume (balayage à 13°, une fois) | Catégories, pochettes des Daily Mix | L'arrivée de l'image |
| Goutte d'accent qui tombe à sa place, icône qui se remplit | Rail (page en cours) | Où l'on est |
| Cinq barres fines à bouts ronds, centrées, qui suivent le son du titre ; en pause, elles se posent en cinq points | Titre en cours dans toutes les listes et la file d'attente | Que ce titre joue, et comment |
| Les lignes glissent avec un ressort : la ligne chantée mène, les suivantes la suivent en vague de plus en plus serrée (1 s, jusqu'à 1,8 fois plus vite dans un couplet rapide). Les mots tenus gonflent et s'éclairent lettre par lettre ; trois points se remplissent pendant un passage instrumental | Paroles, à chaque changement de ligne | Où l'on en est dans la chanson |
| La miniature de Waver se rapproche de ce qu'on règle, puis grandit jusqu'à remplir la fenêtre | Écran de bienvenue (§18) | Que ce qu'on choisit, c'est l'appli |

**Indicateur « en lecture »** (`ui/now-bars.js`). Une barre par bande du spectre, lue onze fois par seconde ; entre deux
lectures, une transition CSS linéaire sur `transform` fait le mouvement. Chaque bande est comparée à ce qu'elle fait
d'habitude dans le titre (le volume ne change rien), et la part commune aux cinq est réduite de moitié : les barres
gardent des hauteurs différentes, même sur un passage fort. Montée immédiate, descente freinée. Une barre = un trait qui
s'étire et deux bouts ronds qui s'écartent : jamais de bout écrasé. Couleur d'accent (blanche en Béton), blanche sur une
pochette. Waver en arrière-plan ou animations réduites : une forme d'onde fixe.

**Paroles : le glissement** (`shell/lyrics-view.js`). Le défilement est posé d'un coup, puis chaque ligne visible est
animée depuis sa place d'avant avec `translate` (technique FLIP, sur le compositeur) : aucune mise en page pendant le
mouvement. Les ressorts d'une même ligne s'additionnent : rattrapée par la suivante, elle garde sa position et sa
vitesse. Un saut plus long que la colonne se fait en fondu court, en vague. Avec « Réduire les animations », les lignes changent sans glisser.

**L'éclairage des mots** (`shell/lyrics-view.js`). Le lecteur annonce sa position par à-coups (pas de 0 à 42 ms) : `Clock`
la relie à l'horloge de l'écran. Au début d'une ligne, `#arm` mesure les mots une fois et trace le chemin de la lumière
(courbe monotone qui passe par chaque mot à son heure, sans changer de vitesse d'un coup) ; `#launch` confie chaque mot à la
carte graphique. La lumière est une copie blanche du mot vue à travers une fenêtre au bord adouci : deux `transform`
opposés, aucune peinture. Mesuré à 2560 × 1440 : 0 % d'images figées (64 % avant), 53 % d'un cœur (68 % avant).

**Plein écran : mesuré sur Apple Music** (`styles/stage.css`). Fenêtre de 2560 px : pochette 800 px, paroles en Inter 700 à
63,3 px (mêmes largeurs de ligne que SF Pro à 64 px), interligne 1,243, barre de 496 × 8 px, commandes sur une ligne de
616 × 32 px. `--u` suit la fenêtre (pochette, paroles), `--k` aussi mais jamais sous 0,82 (textes, boutons). Au repos,
rien d'autre à l'écran ; au survol : cœur, aléatoire, répéter, curseur de volume. Le bouton Paroles (touche L) décale
seulement le lecteur (`transform`) : pochette au centre, barre des paroles rentrée dans le cadre, choix retenu.

**Le coût des animations.** Une seule animation en boucle à l'écran oblige Chromium à recomposer la fenêtre à
chaque image (60 fois par seconde, GPU compris). D'où trois règles : les animations décoratives des pochettes
(vague, halo) ne tournent qu'au survol ; toutes les boucles décoratives s'arrêtent quand Waver n'a pas le focus,
est réduit ou caché (`body.app-idle`, base.css) ; la boucle d'images de app.js ne tourne que pour le lecteur plein
écran et les paroles synchronisées, la barre de progression avance au rythme du lecteur (4 fois par seconde).
Mesuré pendant la lecture, sur l'accueil : 80 % d'un cœur avec la vague et le halo en boucle, 15 % au premier
plan et 8 % en arrière-plan sans.
| Commandes qui apparaissent sur un voile | Mini-lecteur | Qu'on peut agir |

## 7. Lecteur en haut

```
┌─────┬──────────────────────────────────────────────────────────────────────────────────┐
│  ←  │ ⤨ ⏮ ▶ ⏭ ↻    ┌──────┬──────── Titre ────────┬──┐     🔊 ⧉ ❝ ≡ ▣      — ▢ ✕ │
│  ☰  │               │ ▣    │   Artiste — Album      │♥⋯│                              │
│  ⌕  │               └──────┴━━━━━━━━━━──────────────┴──┘                              │
```

- **Transport** à gauche, **écran** au centre (pochette 60 px, titre et artiste centrés, progression en
  trait fin le long du bord bas, temps au survol, ♥ et « Plus » à droite au survol), **volume** (curseur
  dans une bulle), sortie audio, paroles, file d'attente, mini-lecteur à droite.
- Rien en lecture : la **marque Waver** à la place de la pochette et du titre (comme la pomme d'Apple Music).
- Clic sur la pochette : lecteur plein écran.
- **Fond neutre** : la pochette en cours ne teinte ni la barre ni la page (§17). Elle ne colore que le plein écran.

## 8. Rail de navigation

Rail d'icônes de 66 px (icônes 24 px) ; **☰** l'ouvre à 292 px avec les libellés (voile sur la page, Échap pour fermer).

```
 ←  Retour
 ☰  Menu        (ouvre le rail : « Waver » + libellés)
 ⌕  Rechercher
 ⌂  Accueil       ← page en cours : fond sélectionné, icône pleine, barre d'accent inclinée à gauche
 ▦  Explorer
 ∥  Bibliothèque
 ─  Collection : ♥ Coups de cœur · ◷ Historique · ▭ Sur cet ordinateur
 ─  Playlists : + nouvelle · vignettes (dépôt de titres)
 ─  Importer · Son · Réglages (photo de profil, sinon l'initiale du pseudo)
```

Chaque entrée a **deux dessins de même silhouette** (`ui/icons.js`) : au trait au repos, plein sur la page en
cours (`<i data-icon="homeLine" data-icon-on="home">`). La barre inclinée du logo reste dans les deux (porte
de la maison, livre penché, reflet de la loupe, pistes du mixeur). La page en cours est marquée par une
**barre d'accent inclinée à 13°**, comme une barre du logo, qui tombe à sa place ; l'icône se remplit, sans
rebond. Au survol, l'icône monte d'un pixel. Rail replié : filets courts et centrés entre les groupes.

## 9. Accueil, Explorer, Recherche

- **Accueil** : « Bonsoir, ‹pseudo› » et l'écoute de la semaine, puis **Tes playlists sur mesure**, **Les indispensables**,
  **Écoutés récemment ›**, **Pour toi** (titres en trois colonnes séparées par des filets, la raison de chacun au survol),
  **À découvrir**, **Radios d'artistes**, rangées liées à ce qu'on écoute, ajouts récents, artistes. Sans écoute ni goût
  déclaré : une invitation à choisir ses goûts, **Les grands classiques** et les tendances. Une rangée sans contenu
  n'apparaît pas.
- **Explorer** : deux grandes affiches tirées des goûts (Hits du moment et Rap francophone tant que Waver ne les connaît
  pas) ; **Top 100 du jour** ; **Les grands classiques** ; **Parcourir les catégories**, puis quelques étagères.
- **Recherche** : champ en haut de la page avec la portée **En ligne / Ta bibliothèque** ; champ vide :
  recherches récentes et catégories ; résultats : **Les plus populaires** (cartes horizontales, l'artiste
  en premier), artistes, titres.

### Pochettes Waver (v6)

Un moteur (`ui/mix-cover.js`, styles `styles/artwork.css`), une grammaire commune :

- **Bandeau de tête** comme celui d'un magazine : l'étiquette (« DAILY MIX », « COLLECTION », « PLAYLIST ») en Archivo
  large, capitales espacées, à gauche ; le numéro à droite derrière la barre inclinée à l'accent ; un filet dessous.
- **Palettes choisies à la main** (`PALETTES`) : un aplat, une encre, un accent.
  Outremer, Os, Abricot, Sang, Graphite, Mousse, Lilas, Glace, Nuit. Jamais un dégradé au hasard.
- **Bloc de texte** en Archivo 800 sur la marge de 7 % : les artistes du mix, le nom de la collection ou de la playlist.
- **Grain de papier** fixe, très léger (une petite image SVG en surimpression), qui unifie photos et aplats.
- Tout en `cqw` : la même composition de la vignette à l'en-tête de page. Déterministe (numéro du mix, nom de
  l'artiste principal) : une pochette ne change pas d'un rendu à l'autre. Rien ne bouge, ni au repos ni au survol.

| Pochette | Composition | Usage |
|---|---|---|
| Minimal | Un aplat, une seule image posée à droite avec une ombre douce, du vide, le nom en bas à gauche | Playlists avec une à trois pochettes |

Les Daily Mix et les collections ne passent plus par ce moteur : ce sont des affiches en dégradés fluides
(`ui/fluid-art.js`, §17).

Cartes « Pour toi » : au survol, rien ne bouge (ni la carte, ni l'image) ; la carte s'éclaire doucement, son contour
ressort, et le bouton lecture apparaît en fondu **dans le pied**, à droite, jamais sur les textes de la pochette.

**Les pochettes officielles ne passent jamais par ce moteur** : albums et titres gardent leur image, recadrée sans
déformation. Sans aucune image, les « Formes » (`generativeArt`) : l'aplat d'une palette tirée du nom, un disque
d'accent fendu à 13°. Sur l'accueil, la carte d'un mix ne répète pas ses artistes (déjà sur la pochette) : son titre et
« 40 titres · mis à jour chaque jour » ; le pied a une hauteur fixe, la pochette carrée prend la largeur.

### Catégories

Une photo en bichromie, nom en bas à gauche : voir §17.

## 10. Page artiste

Comme un profil Apple Music : **photo plein cadre** (bannière YouTube Music, sinon portrait), **nom centré**
en très grand, **Suivre**, boutons ronds (infos, lecture blanc, aléatoire, partage), audience. La photo **floutée**
continue derrière la page et fond vers le graphite, teintée par sa couleur dominante. Puis **Dernière sortie**
à côté du **Classement des titres** (deux colonnes, « Voir plus »), **Sorties populaires** (filtres Albums, Singles, EP,
Compilations ; seuls ceux qui ont du contenu), clips et concerts, **Avec ‹artiste›** (indispensables, radio, listes Hits où
il figure), ta bibliothèque, artistes similaires, **À propos** (fiche complète en modale). Clips : toute la fenêtre, l'image
au centre, les commandes s'effacent ; la musique se met en pause et reprend à la fermeture.

## 11. Albums, playlists, mix

Fond neutre : le halo animé a été retiré. Seul l'album garde sa pochette floutée, qui déborde un peu autour d'elle.

## 12. Mini-lecteur et barre des tâches

- **Boutons de la miniature** (survol de l'icône Waver dans la barre des tâches Windows) : ♥ ⏮ ▶/⏸ ⏭.
  Les icônes sont celles de Waver, dessinées par l'interface et envoyées en PNG au processus principal
  (`shell/mini.js` → `main/mini-player.js`).
- **Mini-lecteur** (bouton ▣ en haut à droite, ou « Plus » de l'écran) : barre sans cadre de 380 px de
  large, toujours au premier plan, avec une ligne de paroles quand il y en a. Jamais le logo de l'artiste.
- Une seule fenêtre joue la musique : la fenêtre principale publie l'état, le mini-lecteur affiche et envoie
  des commandes (validées dans le processus principal).

## 13. Signature : la barre inclinée

La **diagonale à 13°** revient dans les titres de rubrique, le jeu d'icônes (`ui/icons.js`), la page en cours du rail et les bandes des pochettes « Hits ».

| Cas | Rendu |
|---|---|
| Titre, album avec image | l'image |
| Playlist sans image | mosaïque 2 × 2 des pochettes de ses titres |
| Daily Mix, collections | dégradé fluide avec un pli soyeux, titre centré (§17) |
| Playlist sans image, moins de quatre pochettes | pochette Waver à son nom (minimal, ou le nom seul) |
| Catégories | tuile 16:9 en bichromie ; en-tête : affiche « genre » ou « Top » (§17) |
| Reste sans image | « Formes » (`generativeArt`) : disque d'accent fendu à 13° sur un aplat |

## 14. Son : neutre par défaut

Comme Spotify ou Apple Music, Waver joue le morceau **tel qu'il a été mixé** : réglage « Basses » à 0,
rehausseur et garde-basses désactivés, égaliseur éteint. Seul l'égaliseur de volume reste actif ; il
baisse surtout les titres forts et ne remonte jamais un titre calme de plus de 3 dB.

| Réglage | Rôle |
|---|---|
| Filtre subsonique | passe-haut Butterworth à 25 Hz (−0,6 dB à 40 Hz, plat dès 60 Hz) |
| « Basses » | **−12 à +12 dB** (plateau à 100 Hz), curseur bipolaire + préréglages, double-clic = 0 |
| Rehausseur (option) | +1,5 dB à 70 Hz, +3,5 dB d'air à 9,5 kHz (la largeur stéréo se règle à part) |
| Garde-basses (option) | compresseur sur le grave seul (séparation Linkwitz-Riley à 120 Hz), aigus retardés de 6 ms pour rester en phase, écrêtage doux en sortie |

La marge (headroom) se calcule seule d'après les réglages ; l'égaliseur 10 bandes n'est pas touché.

### Le son « imbibé de basses » (corrigé)

Mesuré hors ligne (sinus à −24 dBFS, `OfflineAudioContext`), la chaîne d'avant ajoutait **+11 à +14 dB
entre 40 et 150 Hz** dès que le garde-basses était actif — et il l'était par défaut. Trois causes :

1. **Gain de rattrapage de Chromium.** `DynamicsCompressorNode` remonte tout seul le signal de
   (1 / gain de sa courbe à 0 dBFS)^0,6 : +7,4 dB pour le garde-basses (seuil −20, genou 8, ratio 4),
   +0,85 dB pour le limiteur. `chromiumMakeupDb()` recalcule ce gain avec la même courbe de genou et
   un gain d'annulation est placé après chaque compresseur.
2. **Q en dB.** Web Audio lit le Q des passe-haut / passe-bas en dB : la valeur 0,707 donnait une bosse
   de +7 dB au croisement du garde-basses (et +2,5 dB sous 50 Hz avec le subsonique). On passe −3,01 dB,
   le vrai Butterworth.
3. **Réglages par défaut** : garde-basses et rehausseur actifs. Ils sont désormais désactivés ; les
   réglages enregistrés avant la version 2 du format sont remis au neutre une fois (`audio.v`).

| Gain mesuré | 40 Hz | 100 Hz | 150 Hz | 1 kHz |
|---|---|---|---|---|
| Avant, garde-basses actif | +11,0 | +13,6 | +10,3 | +1,0 |
| Avant, « neutre » | +2,5 | +1,2 | +1,0 | +0,9 |
| Maintenant, neutre | −0,6 | 0,0 | 0,0 | 0,0 |
| Maintenant, garde-basses actif | −0,6 | 0,0 | 0,0 | 0,0 |

Avec un grave fort, le garde-basses ne fait plus que retenir les crêtes (−2 à −6 dB au lieu de +3 à
+10 dB).

## 15. Présence Discord

Réglages → Discord, sur le modèle de Music Presence. Deux boutons sous la carte : **Download Waver** (tryrain.fun) et
**Join the Community** (discord.gg/waver). **Rétablir par défaut** (en bas de la page) remet la carte de départ sans
toucher au compte Discord choisi.

**Toujours active** : pas d'interrupteur, ni dans les Réglages ni à la première ouverture. Les réglages changent ce que dit
la carte, jamais si elle existe. « Ne rien dire du morceau » et un fichier du PC non partagé donnent « Écoute Waver », sans
titre ni pochette. Qui avait éteint l'ancienne présence (`discordOn: false`) est passé sur « Ne rien dire du morceau ».

| Groupe | Options |
|---|---|
| Affichage | type d'activité (« Écoute » / « Joue à »), texte du statut (titre, artiste ou Waver) |
| Informations sur la musique | titre et artiste sur une ligne, artiste et album sur une ligne, inverser titre et artiste, « par » devant l'artiste, « sur » devant l'album, nom de l'album, l'album à la place d'un artiste manquant, progression, ne rien dire du morceau |
| Média en pause | rester visible ; puis icône de pause dans la bulle, barre figée, ou temps écoulé depuis la pause |
| Images | pochette (avec l'album au survol), **petite bulle** (Waver, photo de l'artiste via YouTube Music, lecture/pause, note, CD, aucune), image de remplacement d'une pochette manquante (Waver, note, CD, aucune) |
| Partage, Avancé | fichiers du PC, ID de l'application |

**Carte par défaut** : « Titre – Artiste » sur une ligne, l'album dessous (et au survol de la pochette), la photo
de l'artiste dans la petite bulle (logo de Waver s'il n'y en a pas), la barre de progression.

**L'aperçu est exact** : le processus principal construit l'activité avec le même code que pour Discord
(`buildActivity`), l'interface ne fait que l'afficher.

**Images.** Discord n'affiche que des images en ligne. Les cinq images de Waver (`src/renderer/assets/discord/` :
`waver`, `play`, `pause`, `note`, `cd`) sont des **formes blanches sans fond** : la carte de Discord se voit derrière.
Une seule famille : formes pleines, coins ronds, diagonale à 13° (le logo est le W de `waverMark`, la
pause deux barres inclinées, la croche ses hampes, le disque ses reflets découpés). Discord rogne la bulle en rond :
chaque forme tient dans le cercle. Une ombre très douce, invisible sur une carte sombre, la garde lisible quand
Discord est en thème clair.
Chacune existe aussi en PNG 1024 px
(`community/discord/assets/presence/`, hors de l'application pour ne pas alourdir l'installateur), le
format à déposer dans l'application Discord (Developer Portal → Rich Presence → Art Assets, mêmes noms ; bouton
« Ouvrir le Developer Portal » dans les réglages). Waver lit la liste publique des images de l'application : une
image déposée est envoyée par son nom, sinon rien (`IMAGE_URLS` peut donner des copies en ligne ; les liens files.catbox.moe essayés s'affichaient en « ? » sur Discord). Tant qu'il en manque, Waver relit la liste au plus une fois par minute : une image ajoutée dans le portail apparaît sans relancer l'app. **Jamais d'emoji**
à la place : sans image, la carte s'en passe, et l'aperçu (en SVG) montre exactement ce que voient les amis.

**Barre figée en pause.** Discord fait avancer la barre tout seul : en pause, Waver renvoie l'activité toutes
les 6 s avec un début recalé, pour qu'elle reste à la position de pause (Discord accepte 5 mises à jour
par 20 s).

## 16. Ce qui vient de Waver 2.0.1

La version 2.0.1 (sources fournies) a servi de référence pour : le fond flouté calculé une seule fois par
pochette et l'application Discord (son ID est réutilisé). L’extraction de trois couleurs de pochette est
propre à cette version. Le code a été réécrit dans l’architecture actuelle, rien n’a été copié tel quel.

## 17. Affiches et tuiles éditoriales (décembre 2026)

Référence de **qualité** : Apple Music (relevé sur music.apple.com, Explorer et Nouveautés, le 13/12/2026, et
captures fournies : « Vos playlists sur mesure », Top 100, classements par ville, « Parcourir les catégories »).
Ce qui en est retenu, ce sont des principes, pas une identité :

- la pochette porte le titre (une affiche se lit sans légende) ;
- une hiérarchie courte : titre, puis une ligne secondaire, rien de plus sur l'image ;
- des légendes calmes sous les vignettes (12/15, texte à 92 % puis 64 %), des coins de 10 px, 20 px entre les cartes ;
- le mouvement est presque absent au repos ; au survol, l'image avance un peu, rien ne saute.

Décembre 2026 : à la demande, les playlists sur mesure, les tuiles et les Top 100 suivent de près les compositions des captures de référence (marque Waver à la place de celle d'Apple). Fond neutre partout : plus de halo coloré derrière l'en-tête des pages, et la pochette du titre en cours ne teinte plus l'application. Ce qui reste propre à Waver : **Archivo étroit en capitales** (axe wdth 75 %, graisse 800) pour les titres d'affiche,
comme une affiche de concert ; la **barre inclinée à 13°** ; des **palettes choisies à la main**
(§9), jamais un dégradé au hasard. Aucun nuage ni goutte : la marque n'illustre pas son nom.

### Familles

| Famille | Où | Format | Composition |
|---|---|---|---|
| « Playlists sur mesure » (Daily Mix nommés par leur style — « Rap FR », « Rock », « Alternative »… —, coups de cœur, tes indispensables, cet ordinateur) | rangée de l'accueil, en-têtes | 3:4 en carte, carré en en-tête | tissu de couleur : larges bandes fondues en diagonale et pli soyeux (8 palettes : lagon, corail, soleil, violet, menthe, aurore, rubis, azur ; sens et place selon le mix) ; titre centré en Inter semi-gras ; « artistes…, et bien d'autres » en bas à gauche ; marque Waver en haut à droite |
| Catégorie, tuile | Explorer, Rechercher | 16:9 | la photo d'un artiste de la catégorie (sinon une pochette) sur toute la tuile, en bichromie claire par filtre SVG (ombres → teinte foncée, clairs → teinte vive, tons moyens relevés) ; nom en bas à gauche, Inter 15/20 semi-gras, à 12 px du bord |
| Catégorie « genre » | en-tête de la catégorie | carré | la même bichromie ; le nom en capitales étroites 17 cqw |
| Classement « Top 100 » | rangée « Top 100 du jour » d'Explorer (7 pays), en-tête des classements et de Hits du moment | carré, légende dessous | carte claire ; « Top 100 » et la marque en haut ; le pays en gras ; grille 6 × 4 de carrés aux couleurs du drapeau, plus sombres vers le bas |
| « Les indispensables » d'un artiste | accueil, page de l'artiste | carré, deux lignes de légende | un bandeau clair en haut (37 %, teinte pastel tirée de la photo) : « Les indispensables » en Inter semi-gras, marque Waver en haut à droite ; dessous, la photo bord à bord, à la même hauteur sur toutes les cartes. Le nom est sous la carte (version demandée par l'utilisateur le 2026-12-20, à la place d'une photo encadrée avec le nom) |
| « Radio » d'un artiste | accueil, page de l'artiste | carré | aplat vif à la teinte de la photo ; l'artiste dans un rond au centre, deux voisins vraiment présents dans la liste derrière lui ; « RADIO » en Archivo large en haut à droite |
| « Hits » (Noël, 80, 90, 2000, 2010, chanson, été, soirée) | accueil sans écoute, Explorer, page d'un artiste de la liste | carré | trois bandes à 13°, une couleur et un artiste chacune (photo noire sur la couleur, comme une sérigraphie) ; le thème en très grand, à la largeur de la pochette dans chaque langue |
| Playlists sans image | inchangées (§9) | carré | bandeau, pochette posée, nom en grand |

Ces trois pochettes (`ui/selection-art.js`) attendent la photo avec l'initiale de l'artiste ; hors connexion, elles restent
complètes sans elle. Sur une « Radio », une photo presque grise prend une teinte choisie à la main, jamais un gris sale.

Les pochettes officielles (albums, titres, photos d'artistes) ne sont jamais modifiées : seules les images créées par Waver
passent par ce système (`ui/mix-cover.js`, `styles/artwork.css`).

### Échelle et rythme

- Titres de page : Archivo 800, 40/44. Sections : Archivo 700, 22/28. Cartes : Archivo 700, 17/22. Légendes : Inter 12–13.
- Titres d'affiche : en cqw (fraction de la largeur de la pochette) : la même affiche sert de la vignette à l'en-tête.
- Formats : album et titre 1:1 ; affiche de mix 4:5 ; tuile de catégorie 16:9. Coins : 10 px (tuiles, cartes récentes).
- Espacement des grilles : 20 px.

### Mouvement

- Entrée d'une page : les blocs montent de 12 px en fondu, décalés de 40 ms (`.view.enter`).
- Survol d'une tuile : l'image avance de 5 % en 0,6 s (courbe ease-out) ; clic : la tuile s'enfonce à 98 %.
- Survol d'une playlist sur mesure : le tissu tourne de 6° et s'approche de 6 % en 1,8 s ; le bouton lecture apparaît en fondu.
- Images en bichromie : elles se lèvent en fondu une fois chargées, jamais de saut.
- « Réduire les animations » coupe tout (base.css).

## 18. Écran de bienvenue

Premier lancement : langue, pseudo et photo, **styles, artistes préférés et leur dosage** (« J'adore », « De temps en
temps »), thème, puis **une première playlist**. Rien n'est obligatoire ; tout se change dans Réglages → Tes goûts.

- **À droite, l'appli elle-même.** Pas d'illustration : l'accueil de Waver en miniature, avec ses vraies classes et ses
  vraies mesures (`shell/welcome-preview.js`), dans un calque de la taille de la fenêtre réduit par `transform`. Elle
  change de langue, salue par le pseudo, montre la photo, le thème et la playlist importée.
- **Un seul grand mouvement par étape** (760 ms, `--ease-in-out`) : le cadrage (`data-step`). Le reste est petit : le
  texte quitté part d'un bloc (160 ms), le suivant arrive en vague dont les écarts se resserrent (60, 45, 35 ms). En
  avant tout va vers la gauche, en arrière vers la droite.
- **Le thème se découvre en diagonale**, à 13°.
- **Entrer dans Waver** : la miniature reprend sa taille réelle (900 ms) et tombe exactement sur l'appli chargée derrière.
- Les boutons gardent leur place d'une étape à l'autre ; aucune animation n'empêche de cliquer ou de taper ; la première
  (le logo qui tombe) se passe d'un clic ou d'une touche. Au clavier : Entrée, Échap, flèches.
- **Import** : le service est reconnu pendant la saisie, la progression est réelle (titre par titre), une erreur garde le
  lien pour le corriger, et on peut entrer sans attendre la fin.

## 19. Ctrl+K et images à partager (décembre 2026)

- **Ctrl+K** (shell/palette.js) : une ligne, neuf réponses au plus, la meilleure déjà choisie. Entrée fait l'action
  principale, Ctrl+Entrée l'autre (annoncée en bas). Pas d'animation de plus de 120 ms : on l'appelle souvent, au clavier.
  Ctrl+F garde le champ de recherche.
- **Images** (ui/share-card.js, shell/share.js) : 1080 × 1920 ou 1080 × 1080, fond tiré des couleurs de la pochette,
  Inter gras blanc, le logo seul en signature. Paroles : cinq lignes au plus, un extrait et jamais la chanson entière.
- **Bilan du mois** (views/recap.js) : un grand chiffre, deux colonnes, quatre faits. Pas de graphique ni de diaporama.

## 20. Page Son : une question, un réglage

- **Transition entre les titres** est un choix unique (aucune, sans blanc, fondu, mix DJ), jamais plusieurs interrupteurs :
  deux options qui s'excluent ne s'affichent pas comme deux options libres. La description suit le choix, sans rien déplacer.
- Deux réglages n'agissent jamais sur la même chose : le rehausseur ne touche plus la largeur stéréo.
- Un interrupteur allumé veut toujours dire « cette fonction agit » : « Protection anti-saturation », pas « Sans limiteur ».
- Un curseur lié à un choix n'apparaît que quand il sert. Ctrl+K reprend les mêmes noms.

### Plein écran et barre des tâches

Fenêtre agrandie : l'écran de lecture couvre aussi la barre des tâches (`hideTaskbar`, shell/stage.js) et la rend une fois
refermé. Bouton en haut à droite et F11 ; le choix est retenu. Une petite fenêtre n'est jamais agrandie toute seule. La
fenêtre change de taille pendant l'ouverture : la pochette reprend son trajet au même instant, vers sa nouvelle place.

## Liens de partage

« Partager » (album, playlist, artiste, menu d'un titre) copie un lien court, `https://link.tryrain.fun/<7 caractères>`. Le
service `community/link/worker.mjs` (Cloudflare Workers, base D1) garde le lien complet et donne l'aperçu de Discord. Sans
le service, Waver copie un lien qui contient tout (`src/renderer/core/share-link.js`). La page est fixe (GitHub Pages,
dépôt public « link ») : `node community/link/build.mjs` écrit `community/link/dist` (à publier) et
`community/link/waver-links.js` (à coller dans Cloudflare) ; à refaire si le format des liens change. Son bouton ouvre
`waver://open/…` (`src/main/links.js`). Un lien se colle aussi dans la recherche.

La page (`community/link/site`) : la pochette en grand, le titre en Archivo, « Ouvrir dans Waver » puis « Copier le lien » ;
ailleurs que sur Windows, « Obtenir Waver » devient le bouton principal. Le fond (`assets/sky.js`) est un
fluide, de la même famille que le plein écran (`shell/stage-mesh.js`), fait avec la pochette (les quatre, pour une playlist) :
- **Couleurs** : six, trouvées sur la pochette (regroupement de ses points, les vives d'abord, sinon tout vire au gris), posées sur
  six hauteurs de lumière, du presque noir au lumineux. C'est ce relief qu'on voit couler. Pochette grise : fluide gris.
- **Mouvement** : cinq ondulations emboîtées qui ne se répètent pas, une lumière en diagonale (13°). À l'ouverture, les couleurs
  coulent depuis la pochette. La souris ou le doigt entraîne le fluide, avec de l'inertie ; un appui fait partir une onde.
- **Lisibilité** : plafond de lumière dans le dessin et voile sous le texte ; contraste mesuré de 5,3 au plus bas.
- **Coût** : WebGL en demi-taille (900 points au plus), 60 images/s, 130 ms de processeur sur 4 s, aucune mise en page. Un
  appareil qui peine dessine en plus petit. Sans carte graphique, ou si elle se coupe : les couleurs floues glissent (CSS).
« Réduire les animations » fige tout. Sans image : fond nuit uni et l'initiale.
