# Contribuer à Waver

Merci de ton aide ! Ce guide explique comment on travaille ensemble. **English: [CONTRIBUTING.md](CONTRIBUTING.md).**

## Avant de commencer

- **Bugs et idées** : dans les [Issues](../../issues/new/choose) — choisis le bon modèle et vérifie que personne
  n'a déjà ouvert la même.
- **Gros changements** (nouvelle fonctionnalité, nouvelle dépendance, nouvelle source en ligne, refonte d'un écran) :
  ouvre d'abord une issue pour se mettre d'accord sur l'approche avant d'y passer du temps.
- Les petites corrections (fautes, traductions, bugs évidents) peuvent aller directement en pull request.

## Installation

Prérequis : [Node.js](https://nodejs.org) 20 ou plus récent, Git.

```powershell
git clone https://github.com/trywaver/desktop.git
cd desktop
npm install
npm run dev
```

`npm run dev` lance Waver avec un profil isolé dans `.waver-dev/`. **Développe toujours avec** : ta vraie
bibliothèque, tes playlists et tes réglages restent intacts. Supprime `.waver-dev/` pour repartir d'un profil vierge
(l'écran de bienvenue réapparaît).

## Façon de travailler

1. Crée une branche depuis `main` : `feat/nom-court`, `fix/nom-court`, `i18n/nom-court` ou `docs/nom-court`.
2. Fais des commits ciblés (voir plus bas). Une pull request = un sujet.
3. Lance `npm run check` (syntaxe + traductions) et essaie ton changement dans `npm run dev`.
4. Ouvre une pull request vers `main` et remplis le modèle. Ajoute des captures pour tout ce qui est visuel.
5. Il faut **au moins une relecture d'un autre membre de l'équipe** avant de fusionner. La CI doit être verte.
6. On fusionne en **« squash and merge »** : le titre de la pull request devient le commit sur `main`, il doit être
   clair.

Ne pousse jamais directement sur `main` (seule exception : les sauvegardes complètes du projet, faites par son
propriétaire), et ne fais jamais de « force push » sur une branche où quelqu'un d'autre
travaille.

### Messages de commit

Courts, à l'impératif, précédés du type (en anglais, pour tout le monde) :

```
feat: add a sleep timer to the player bar
fix: keep the queue when switching language
i18n: improve Russian plural forms in the library
docs: explain the provider contract
```

Types : `feat`, `fix`, `i18n`, `ui`, `perf`, `refactor`, `docs`, `build`, `chore`.

## Conventions de code

- **JavaScript simple (modules ES), sans framework ni étape de compilation** pour l'appli. Le moins de dépendances
  possible : toute nouvelle dépendance se discute d'abord dans une issue.
- Indentation de 2 espaces, fins de ligne LF, UTF-8 (`.editorconfig` et `.gitattributes` s'en chargent).
- **Les commentaires du code sont en français**, la langue de travail du projet.
- Où ranger quoi :
  - `src/main/` — processus principal : bibliothèque, catalogue, flux, paroles, IPC (`ipc.js`), Discord
    (`integrations/`). Les sources en ligne sont dans `src/main/providers/`, derrière un contrat remplaçable.
  - `src/preload/` — le seul pont entre l'interface et le système (`window.waver`). Il reste petit et sûr.
  - `src/renderer/` — l'interface : `engine/` (audio), `playback/`, `state/`, `views/` (pages), `shell/` (panneaux,
    barre de lecture, surcouches), `ui/` (composants partagés), `styles/`, `i18n/`.
- **Design** : couleurs, tailles, espacements, rayons et durées viennent de `src/renderer/styles/tokens.css`. Lis
  [docs/DESIGN.md](docs/DESIGN.md) avant de toucher un écran ; pas de couleur ni de taille en dur.
- **Sécurité** : l'interface reste isolée (`contextIsolation`, pas de `nodeIntegration`). Tout ce qui touche aux
  fichiers, au réseau ou au système passe par l'IPC de `src/main/ipc.js`, avec des entrées vérifiées.

## Traductions (français, anglais, russe)

L'interface de Waver est écrite en français, et **le texte français sert de clé de traduction** :

```js
import { tr, plural } from '../core/i18n.js';

tr('Coups de cœur')                          // → « Liked songs » / « Любимые треки »
tr('Lecture depuis {name}', { name })        // variables entre accolades
plural(n, 'titre', 'titres')                 // → « 12 tracks » / « 12 треков »
tr('matin::Bonjour')                         // contexte, quand un même texte se traduit différemment
```

Quand tu ajoutes ou modifies un texte :

1. Entoure-le de `tr(...)` (ou `plural(...)`) — aucun texte visible ne doit rester brut.
2. Ajoute la traduction dans **les deux** fichiers `src/renderer/i18n/en.js` et `src/renderer/i18n/ru.js`.
   Pluriels : `'titre|titres': 'track|tracks'` en anglais, **trois** formes en russe : `'трек|трека|треков'`.
3. Lance `npm run check:i18n` : il liste les clés manquantes, inutilisées, les variables différentes et les
   pluriels mal formés.

Le russe tutoie (« ты »), comme le français. Les corrections de russophones sont les bienvenues.

## Tester son changement

Pas encore de tests automatiques de l'interface. Avant d'ouvrir une pull request :

- `npm run check` et les tests concernés (`npm run test:<nom>`) passent ;
- tu as essayé le changement dans `npm run dev`, dans au moins deux langues s'il affiche du texte ;
- aucune nouvelle erreur dans la console : lance `$env:ELECTRON_ENABLE_LOGGING=1; npm run dev` pour les voir dans le terminal ;
- pour l'audio, tu as écouté le résultat (aussi avec l'égaliseur activé).

## Versions

Les mainteneurs lancent `npm run build:setup` (ou `Construire Waver.cmd`), qui construit
`release/Waver-Setup.exe` et signe `release/version.json`. Les **deux** fichiers de la même construction sont joints à une
« release » GitHub du dépôt public, sans être renommés. Les exécutables ne sont jamais ajoutés au dépôt.

Ne publie jamais une construction de `npm run build:exe` : son `version.json` n'est pas signé,
donc les Waver installés la refuseraient.

## Licence

Le code de Waver est public, mais tous droits réservés (voir [LICENSE](LICENSE)) : tu peux en faire un fork pour préparer
une contribution, pas pour publier ta propre version. En proposant une contribution (code, traduction, graphisme…), tu
confirmes en avoir le droit et tu laisses les auteurs de Waver l'utiliser, la modifier, la distribuer et en changer la
licence dans Waver.
