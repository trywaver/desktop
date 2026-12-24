# Architecture de Waver 2

Ce document décrit comment Waver est découpé, pourquoi, et comment le faire évoluer vers un vrai moteur
musical. Principe directeur : **trois domaines séparés qui ne se connaissent qu'à travers des contrats** —
le moteur de lecture, la bibliothèque, et les services de catalogue externes.

```
┌──────────────────────────── renderer (interface) ────────────────────────────┐
│  vues (home, search, collection, artist, release, mix, import, sound, …)     │
│  shell (rail, lecteur, panneau, plein écran, actions, clavier, discord)      │
│  state  : LibraryStore · CollectionStore · settings                          │
│  playback : Player ── Queue                                                  │
│  engine : AudioEngine ── DspChain (EQ, basses, rehausseur, garde, limiteur)  │
└───────────────▲──────────────────────────────────────────────▲───────────────┘
                │ window.waver (preload, IPC typé)              │ waver://app/track/<id>
┌───────────────┴──────────────── main (Node) ─────────────────┴───────────────┐
│  library/   LibraryService · CollectionService · metadata · covers           │
│  catalog/   CatalogService (providers) · imports · recommandations · sélections │
│  providers/ youtube · web (SoundCloud…) · import (liens Apple/Spotify/Deezer)│
│             soundcloud · genres · apple-music (logos d'artistes)             │
│  streaming/ StreamService (résout un id → fichier local ou flux distant)     │
│  lyrics/    LyricsService (.lrc local → tags → sources, voir LYRICS.md)      │
│  integrations/ présence Discord (RPC sur canal nommé local)                  │
│  wordmarks/ WordmarkService · image-check (logos d'artistes)                 │
│  core/      paths · json-store · http · send-file                            │
│  protocol.js (waver://) · ipc.js · window.js · window-effects.js              │
│  index.js (composition)                                                      │
└──────────────────────────────────────────────────────────────────────────────┘
```

`src/main/index.js` est la **seule** racine de composition : il crée chaque service et lui injecte ses
dépendances. Aucun service n'importe un autre service directement, ce qui les rend testables isolément et
remplaçables.

## 1. Moteur de lecture (renderer/engine, renderer/playback)

| Couche | Fichier | Rôle |
|---|---|---|
| `AudioEngine` | `engine/audio-engine.js` | Deux « platines » `<audio>` → gains par platine → `DspChain` → sortie. Chargement, lecture, pause douce, seek, fondu enchaîné à puissance constante, choix de la sortie (`setSinkId`). Émet `state`, `time`, `ended`, `error`, `buffer`. |
| `DspChain` | `engine/dsp-chain.js` | Préampli, coupe-subsonique 25 Hz (Butterworth), EQ 10 bandes (biquads), **basses** ±12 dB (plateau 100 Hz), rehausseur (grave léger, air, largeur stéréo M/S), égaliseur de volume (AGC), **garde-basses** (séparation LR4 à 120 Hz, compresseur sur le grave, aigus retardés de 6 ms pour rester en phase), limiteur, écrêtage doux, analyseur. Marge automatique (`autoHeadroom`) selon les réglages. Le gain de rattrapage que Chromium ajoute à chaque compresseur est annulé (`chromiumMakeupDb`) et le Q des passe-haut / passe-bas est donné en dB, comme Web Audio l'attend : chaîne plate à réglages neutres (neutre par défaut). |
| Enchaînements | `engine/decks-worklet.js` | Module audio entre les platines et leurs gains, branché seulement si « Lecture sans blanc » ou « Transitions façon DJ » est actif. Le titre suivant démarre un peu avant, ses premiers échantillons sont retenus, puis relâchés à l'échantillon où l'autre finit (sans blanc) ou sur un temps fort choisi (DJ). Le retard qui en reste est retiré de `engine.time`. |
| `Dj` | `engine/dj.js`, `beats.js`, `beats-worker.js` | Analyse des deux titres dans un worker (tempo, grille des temps, premier temps de mesure), puis plan du mélange : point de départ, écart de tempo (±7 % au plus), échange des basses. Tempo peu sûr ou trop différent : reprise sur un temps, sans étirer. |
| `eq.js` | `engine/eq.js` | Bandes, préréglages, réponse en fréquence (pour la courbe), préampli automatique anti-saturation. |
| `Queue` | `playback/queue.js` | File pure (sans audio) : ordre original / aléatoire, répétition, insertion, déplacement. Sérialisable. |
| `Player` | `playback/player.js` | Orchestration : file + moteur + session (reprise au redémarrage) + suivi d'écoute (≥ 5 s) + Media Session (touches multimédia, contrôles système). |

**Interface stable de l'`AudioEngine`** : `load(url, {autoplay, at})`, `play()`, `pause()`, `seek(s)`,
`crossfadeTo(url, s)`, `setVolume(v)`, `setMuted(b)`, `configure(dspPatch, gains)`, `setOutput(id)`, et les
getters `playing`, `time`, `duration`, `analyser`, `outputRate`.

### Évolution prévue : moteur natif
Le moteur Web Audio rééchantillonne vers la fréquence de la sortie et passe par le mélangeur du système : il
ne peut pas être *bit-perfect*. L'étape suivante est un **moteur natif** (module Node-API en Rust ou C++ —
par ex. Symphonia/FFmpeg pour le décodage, WASAPI exclusif / CoreAudio hog mode / ALSA direct pour la sortie)
qui implémentera **la même interface** que `AudioEngine`. Le `Player`, la file et toute l'interface restent
inchangés ; on choisit le moteur au démarrage selon la plateforme et le réglage « sortie exclusive ».
Cela débloque : lecture bit-perfect, DSD (DoP), gapless exact (décodage continu), ReplayGain lu dans les tags,
EQ paramétrique en 64 bits.

## 2. Bibliothèque (main/library)

- **`metadata.js`** lit les tags (music-metadata) et produit un `Track` normalisé, avec un bloc `format`
  (`codec`, `container`, `sampleRate`, `bitDepth`, `bitrate`, `channels`, `lossless`, `tier`).
  `tier` ∈ `hires` (lossless > 16 bit ou > 48 kHz) · `lossless` · `high` · `standard` · `low`.
- **`library-service.js`** : dossiers surveillés, analyse incrémentale (seuls les fichiers modifiés sont
  relus), titres en ligne enregistrés (`streams`), migrations de schéma. Écriture atomique et différée.
- **`collection-service.js`** : playlists, coups de cœur, historique d'écoute horodaté (2000 entrées) —
  base des statistiques et, plus tard, des recommandations.
- **`listen-log.js`** (`listens.json`) : temps et nombre d'écoutes par titre et par jour, sur 13 mois, pour le bilan du
  mois (`renderer/state/recap.js`, `views/recap.js`). Lu seulement quand le bilan s'ouvre ; celui-ci reste fermé tant
  que la première écoute (`since`, dans `collection.json`) n'a pas un mois. Effacer l'historique le remet à zéro.
- **`covers.js`** : pochettes intégrées, `cover.jpg`/`folder.jpg` du dossier, images choisies par
  l'utilisateur, pochettes distantes mises en cache (`rt_<id>.jpg`).

### Le modèle `Track` (schéma 2)
```js
{
  id,            // local : sha1(chemin)[0..16] · YouTube : "yt_<videoId>" · web : "st_<hash>"
  kind,          // 'local' | 'stream'
  title, artist, album, albumArtist, year, trackNo, disc, genre, duration,
  cover,         // nom de fichier dans covers/
  path, mtime, size, format, // local uniquement (format : voir ci-dessus)
  provider, providerId, url, explicit, // stream uniquement
  schema: 2,
}
```
Les identifiants sont restés compatibles avec Waver 1.x : coups de cœur, playlists et historique existants
restent valides.

### Évolutions prévues
- Index de recherche persistant (SQLite + FTS5) dès que les bibliothèques dépassent ~50 000 titres ; le
  `LibraryService` garde la même API.
- Entités de premier rang `Artist` / `Album` / `Genre` (aujourd'hui dérivées côté interface dans
  `LibraryStore`), avec identifiants MusicBrainz quand les tags en contiennent.
- Surveillance des dossiers en temps réel (`fs.watch` + débounce) au lieu de l'analyse au démarrage.
- ReplayGain / analyse de sonie (EBU R128) au moment de l'analyse.

## 3. Catalogue et services externes (main/catalog, main/providers)

Chaque source en ligne est un **provider** qui respecte ce contrat :

```ts
interface CatalogProvider {
  id: string; label: string;
  ownsUrl(url): boolean;          ownsTrackId(id): boolean;
  trackId(entry): string;         pageFor(entry): string;
  search(q, { limit, signal }): Promise<Entry[]>;
  findOne?(q): Promise<Entry | null>;
  radio?(seed): Promise<Entry[]>;
  discover?(query): Promise<Entry[]>;
  listPlaylist?(url): Promise<{ name, entries }>;
  resolveStream(id, quality): Promise<{ url, headers? }>;
  coverCandidates?(id, hint): CoverCandidate[];
  download?(entry, dir, onProgress): Promise<string>;
}
```

`CatalogService` agrège les providers (recherche avec annulation et cache, radio, rubriques de l'accueil
mises en cache 12 h, résolution de liens) et convertit leurs résultats en `Track` (`kind: 'stream'`).
`StreamService` sert l'audio à l'interface via `waver://app/track/<id>` : fichier local avec requêtes Range,
ou flux distant résolu par le provider (cache d'URL borné, nouvelle résolution automatique sur 403/410).

SoundCloud ne donne que des flux HLS : `streaming/hls.js` sert leurs morceaux comme un seul fichier, avec un index
`sidx` qui permet de se déplacer dans le titre. Les listes chiffrées (DRM) sont refusées.

Providers actuels : `youtube` (InnerTube + yt-dlp), `soundcloud` (recherche et écoute via yt-dlp, profils d'artistes
via leur page publique, identifiant `sc:<nom dans l'adresse>`), `web` (Bandcamp… via yt-dlp), `import`
(lecture des pages publiques de playlists Apple Music / Spotify / Deezer), `lrclib` (paroles).

`CatalogService.artist(name, browseId?)` renvoie la page d'un artiste (bannière, auditeurs, titres
populaires avec leurs écoutes, artistes similaires), mise en cache 6 h ; ses images passent par
`waver://app/cover/ar_<hash>.jpg` (la CSP n'autorise pas les images externes).

Un artiste n'a pas toujours de rubrique « Titres » sur YouTube Music. Sa page n'est alors jamais laissée vide : ses
vidéos tiennent lieu de classement, et `songsId` vaut `more:<empreinte>`. `artistSongs` réunit alors, seulement quand
la page est affichée, les titres de ses albums et singles, ceux de la recherche liés à sa chaîne, ses vidéos, puis sa
playlist ou SoundCloud en dernier recours. Une page sans aucun son ne passe jamais devant un compte SoundCloud qui en
a. `catalog.findArtist(name)` cherche sur SoundCloud un artiste inconnu de YouTube Music (page d'artiste uniquement :
les photos et les recommandations n'attendent pas yt-dlp). Tests : `npm run test:artists`.

Les petites vignettes (listes, file d'attente, barre latérale, lecteur) demandent `waver://app/cover/<nom>?s=160` :
le processus principal réduit la pochette une fois (`covers.thumb`, nativeImage) et la garde dans
`covers/thumbs/160/`. Une vignette de 40 px décode ainsi une image de 160 px au lieu de 700 à 1280 px
(environ 3 Mo d'images décodées par page au lieu de 50).

**Intégrations** (`main/integrations/`) : `discord-rpc.js` parle au client Discord local par son canal
nommé (poignée de main, `SET_ACTIVITY`, reconnexion, dédoublonnage) ; `discord-presence.js` transforme
l'état de lecture en activité « Écoute » selon les réglages (texte du statut, pochette en ligne, progression,
album, pause, fichiers du PC). Elle est toujours active. En développement, `WAVER_DISCORD_PIPE` (début du nom d'un canal)
vise un faux Discord : `scripts/test-discord.mjs`. Les fichiers locaux n'ont pas d'image en ligne : pas de pochette.

### Logos d'artistes (main/wordmarks, providers/apple-music.js)

Les « Custom Artist Wordmarks » d'Apple Music remplacent le nom de l'artiste (page artiste, plein écran) quand
un logo vérifié existe. Chaîne de détection, sources publiques uniquement (ni compte, ni jeton, ni API privée) :

1. **Identification** : API iTunes Search (`entity=musicArtist`) → Apple Artist ID. Les noms sont comparés
   normalisés (accents, casse, ponctuation, « The » initial) ; boutique `us` puis `fr` ; plusieurs artistes du
   même nom → **homonymes** : l'interface fait choisir, l'analyse automatique ne devine jamais.
2. **Page publique** `music.apple.com/<boutique>/artist/<id>` : ses données SSR
   (`<script id="serialized-server-data">`, `ArtistDetailPageIntent`, en-tête `artistDetailHeader`) donnent
   `artistLogo.dictionary.url`, un modèle `https://isN-ssl.mzstatic.com/image/thumb/<ressource>/{w}x{h}{c}.{f}`.
   L'adresse du CDN est construite depuis ce modèle, jamais inventée. Page lue sans `artistLogo` → `not_found` ;
   structure inconnue → `unverified` (rien n'est conclu).
3. **Image** : déclinaison `1200x400bb.webp` (celle qu'on garde, identique octet pour octet aux 39 logos fournis)
   et `600x200bb.png`, analysée pixel par pixel (nativeImage ne décode pas le WebP).
4. **Vérification** (`wordmarks/image-check.js`, pur) : format réel lu dans les octets, fichier complet, canal
   alpha déclaré, proportions annoncées, transparence mesurée, contenu présent, peu de teintes, formes
   distinctes. Verdict `valid` → `found` ; `suspect` → `unverified` avec validation visuelle ; `invalid` →
   écarté (ou `error` si le fichier est techniquement inutilisable). Les règles sont calibrées sur les 40 logos
   réels connus (beaucoup touchent les coins : seul un fond plein est rejeté).
5. **Stockage** : `<données>/wordmarks/index.json` (`items` rangés, `checks` par Apple Artist ID, `names` nom
   normalisé → ID, `history`), `<ID>.webp`, et `pending/<ID>.webp` pour l'aperçu d'un logo pas encore
   enregistré. L'Apple Artist ID est la clé : une entrée par artiste. Les logos fournis
   (`renderer/assets/wordmarks`) sont rattachés à leur ID par `assets/wordmarks/manifest.json`
   (`scripts/wordmarks-manifest.mjs`, seulement quand le SHA-256 est identique au fichier d'Apple) : même
   ressource ou même contenu → rien n'est retéléchargé.

Réseau : une file par hôte (iTunes 1,5 s entre deux appels, page 1,2 s, CDN 2 en parallèle), délais maximaux,
deux nouvelles tentatives sur erreur passagère, **pause de 10 minutes** après un refus 403/429 (l'analyse de
bibliothèque s'arrête), tailles maximales, cache des recherches 6 h, statuts mis en cache (`error` 10 min,
`unverified` 1 jour, `found`/`not_found` 30 jours). Si Apple change le format de ses pages, la lecture échoue
proprement au lieu de deviner. Tests hors ligne : `npm run test:wordmarks`.

Affichage : `ui/wordmark.js` tient un index local (`wordmarks:list`, puis les mises à jour poussées) ; priorité
au logo enregistré lié à l'ID Apple, puis au logo fourni vérifié, puis à l'ancienne correspondance par nom,
sinon le nom en texte. **Aucune requête réseau au changement de morceau.**

**Ces providers sont une passerelle transitoire**. Le contrat existe précisément pour pouvoir
les remplacer par des sources licenciées — API d'un distributeur, catalogue propre à NACR, serveur
personnel (Subsonic/Jellyfin), achats DRM-free — sans toucher au reste de l'application.

### Recommandations (main/catalog)

C'est Waver qui choisit et classe les titres. YouTube Music ne fournit que des faits : la page d'un artiste, ses titres, les
artistes qui lui ressemblent. Aucune « radio » ni liste toute faite n'entre dans les sélections (la radio YouTube reste un
candidat parmi d'autres pour la suite automatique de la file). Tout est calculé et gardé sur l'ordinateur.

| Module | Rôle | Fichier de données |
|---|---|---|
| `library/taste-service.js` | ce que l'utilisateur dit : genres, artistes préférés, artistes suivis | `taste.json` |
| `catalog/genre-table.js` | genres, genres voisins et artistes de référence, écrits à la main | — |
| `catalog/artist-graph.js` | carte des artistes croisés (voisins, titres), complétée peu à peu | `artist-graph.json` (se refait seul, hors sauvegarde) |
| `catalog/taste-engine.js` | fonctions pures : goûts → propagation sur la carte → note d'un titre → choix équilibré, avec la raison de chaque titre | — |
| `catalog/recommend-service.js` | « Pour toi », « À découvrir », Daily Mix, rangées, radios d'artistes ; refait chaque jour et quand les goûts changent ; titres passés ou « Pas intéressé » | `recommend.json` |
| `catalog/selections.js` | « Les indispensables » d'un artiste, sa radio, les listes « Hits » | — |
| `catalog/hits-table.js` | 8 listes « Hits » (Noël, décennies, chanson, été, soirée), choisies à la main, chaque titre vérifié | — |

Côté interface : `state/recommend.js`, `state/taste.js`, `state/selections.js`, `ui/taste-picker.js` (accueil de bienvenue et
Réglages → Tes goûts), `views/why.js` (« Comment Waver choisit » : les vrais poids du dernier calcul), `views/selection.js`.
Tests : `npm run test:recommend`.

### Imports de playlists (main/catalog/import-jobs.js)

Un import est un travail de fond, un à la fois : lecture de la liste entière (toutes les pages), correspondance de plusieurs
titres à la fois, enregistrement par lots. L'avancement est écrit dans `imports.json` au plus toutes les 2 s : Waver fermé en
plein milieu reprend où il en était, et les comptes rendus (importés, manquants et pourquoi, doublons regroupés) restent. Une
panne du réseau n'est jamais un « introuvable » : l'import attend et redemande. Un fichier (CSV, JSON, M3U, TXT) suit le même
chemin. La page publique de Spotify ne montre que 100 titres : Waver le dit et propose le fichier. L'interface
(`state/imports.js`) ne fait que suivre et créer la playlist. Tests : `npm run test:imports`.

### Clips (main/streaming/clip-service.js)

`waver://app/clip/<id>/v` et `/a` relaient l'image et le son par petites plages ; `engine/clip-source.js` les assemble
(MediaSource), `shell/clips.js` est le lecteur. Rien n'est écrit sur le disque, un clip quitté ne télécharge plus rien.

## 4. Interface (renderer)

- **`context.js`** : un unique objet `ctx` (api, lib, col, player, router, settings, actions) partagé par les
  modules de l'interface — pas de variables globales dispersées.
- **`state/`** : `LibraryStore` (titres, albums, artistes, recherche locale, tris), `CollectionStore`
  (playlists, likes, historique, statistiques), `settings` (préférences d'apparence). Les données métier
  vivent dans le processus principal ; l'interface n'en garde qu'une copie de travail.
- **`router.js`** : navigation par nom de page + argument, historique précédent/suivant.
- **`views/`** : une fonction `render(view, arg)` par page, qui renvoie sa fonction de nettoyage.
- **`ui/`** : composants sans état (icônes, cartes, en-têtes, liste de titres virtualisée, curseurs, menus,
  modales) ; `now-bars.js` (indicateur « en lecture » des listes, mesuré sur `player.meter`) ; `icons.js` (jeu d'icônes Waver, tracés construits à partir de primitives) ; `media.js` (pochettes :
  image, mosaïque 2 × 2 des playlists, pochettes génératives « Ondes ») ; `mix-cover.js` (pochettes des Daily
  Mix avec la vague Waver, tuiles des collections). Les affiches en dégradés fluides sont
  à part (`fluid-art.js`) : l'écran de bienvenue les dessine avant que la langue soit choisie.
- **Premier lancement** : `boot.js` affiche `shell/onboarding.js` (langue, pseudo et photo, goûts, thème, playlists) **avant** de
  charger `app.js`, pour que tous les textes soient dans la langue choisie ; `shell/welcome-preview.js` est la miniature
  en direct de l'appli. Une playlist importée là est gardée par `shell/first-import.js`, que `app.js` vide à son
  démarrage (`welcomeImports`) ; un import encore en cours continue, avec sa progression dans la pastille d'état.
- **Thème** : `core/first-paint.js` (script classique, dans `<head>`) le pose avant le premier affichage ; `boot.js` le
  suit ensuite et le transmet à la fenêtre (`window:setTheme` → fond et bordure, `main/window-effects.js`).
- **`views/artist.js`** : page de n'importe quel artiste, dans la bibliothèque ou non (bandeau qui se fond
  dans la couleur dominante, Populaires avec « Voir plus », albums, singles et EP avec la discographie
  complète à la demande, tous ses titres, bibliothèque, similaires, présentation). Alimentée par
  `catalog.artist`, `catalog.artistSongs` et `catalog.discography` (YouTube Music) et par la bibliothèque.
  On l'ouvre depuis chaque nom d'artiste (`ui/artists.js` : un lien par artiste, avec l'id de chaîne quand
  il est connu) et depuis la recherche, qui propose aussi des artistes (`catalog.search` → `{items, artists, top}`).
- **`views/release.js`** : album, single ou EP du catalogue (`catalog.album`), jouable et enregistrable.
- **`views/selection.js`** : page d'une sélection (`this:UC…:Sia`, `radio:UC…:Sia`, `hits:noel`), jouable et
  enregistrable en playlist ; pochettes dans `ui/selection-art.js`, photos et teintes dans `state/photos.js`.
- **`state/releases.js`** : genre (album, single, EP, compilation) et popularité des sorties d'un artiste, d'après la place
  de leurs titres dans ses titres les plus écoutés.
- **`shell/discord.js`** : envoie réglages et état de lecture au processus principal (envois regroupés,
  Discord limitant à 5 mises à jour par 20 s ; un saut dans le morceau recale le temps).
- **`shell/wall-tone.js`** : ton du fond d'écran perso derrière les icônes (rail, flèches, boutons de
  fenêtre) → `data-wall-left` / `data-wall-right` sur `body` ; icônes noires sur un fond clair.
- **`core/color.js`** : couleurs extraites des pochettes et fond flouté du plein écran (calculé une fois par
  pochette, mis en cache).
- **`views/wordmarks.js`** : page « Logos d'artistes » (recherche, choix parmi les homonymes, étapes de la
  détection, aperçu sur fond sombre/clair/damier, contrôles de la vérification, enregistrement, validation
  visuelle, bibliothèque de logos, analyse des artistes de la bibliothèque, historique). Accès : Réglages →
  Apparence, ou clic droit sur le nom d'un artiste (« Détecter / Revérifier le logo Apple Music »).
- **Icône Windows** (`main/taskbar.js`) : la fenêtre déclare son icône (.ico de 16 à 256 px), sa commande de relance et son
  nom ; le raccourci du menu Démarrer est recréé s'il manque ; le bouton de la barre des tâches est redessiné une fois
  après une installation (Windows gardait sinon une feuille blanche). L'installateur fait de même (`build/installer.nsh`).
- **Couleur du cadre** (`main/window-effects.js`) : fond de la fenêtre et filet de Windows à la couleur du thème, relus
  depuis `window.json` avant l'ouverture (pas de flash au démarrage).
- **`styles/`** : `tokens.css` (le design system : couleurs, typographie, rayons, mouvement, gabarit),
  `base.css`, `shell.css` (cadre), `components.css`, `views.css`, `stage.css` (plein écran et paroles).

### Identité visuelle
Résumé ; tout le détail (échelles, mouvement, règles) est dans [DESIGN.md](DESIGN.md).
Graphite neutre, un seul bleu d'état `#8fb3ff`, bleu de marque `#2f6bff`.
Titres en Archivo (largeur étendue), texte en Inter. Deux registres : *outil* sobre pour la bibliothèque et
les réglages, *scène* animée pour l'accueil et le lecteur plein écran (couleurs de la
pochette, paroles en très grand). Logo : un W blanc (`assets/logo.svg`), sur une tuile orange et jaune pour l'icône. La **diagonale à 13°** est le motif
signature : titres de rubrique, page en cours, jeu d'icônes. Navigation en rail d'icônes sans texte ; pochettes générées « Ondes ».

## 5. Sécurité

- Fenêtre `contextIsolation: true`, `sandbox: true`, pas de `nodeIntegration` ; l'interface n'a accès qu'à
  l'API `window.waver` du preload.
- Protocole `waver://` privilégié ; CSP stricte (`script-src 'self'`).
- `ipc.js` valide les entrées (chemins, titres à enregistrer) ; un fichier n'est servi que s'il appartient
  à la bibliothèque. Logos : Apple Artist ID `^\d{1,12}$`, boutique `^[a-z]{2}$` ; `waver://app/wordmark/<id>.webp`
  ne sert qu'un fichier du dossier `wordmarks/` ; les images ne sont demandées qu'au CDN `mzstatic.com`.

## 6. Feuille de route

Les numéros sont ceux de la refonte, d'avant le retour à la version 1.0.0 (13 décembre 2026). État au 21 décembre 2026.

| Étape | Contenu |
|---|---|
| **2.0** (fait) | Nouvelle architecture, nouvelle interface, badges de qualité, historique et statistiques, reprise des données 1.x |
| 2.1 (en partie) | Fait : mises à jour automatiques signées, 10 suites de tests, premier téléchargement de yt-dlp vérifié. Reste : tests de la file, de l'EQ et des métadonnées, mise à jour de yt-dlp vérifiée par Waver, signature Authenticode (écartée pour l'instant) |
| 2.2 | Index SQLite · entités Artiste/Album/Genre · surveillance temps réel · ReplayGain |
| 2.3 | Moteur audio natif (bit-perfect, exclusif, DSD, gapless) |
| 2.4 (en partie) | Fait : import de listes par fichier (CSV, JSON, M3U, TXT). Reste : hors ligne généralisé (file de téléchargement, quotas), iTunes XML |
| 3.0 (en partie) | Fait : recommandations à partir des goûts et des écoutes, sur l'ordinateur. Reste : comptes et synchronisation, catalogue licencié |
