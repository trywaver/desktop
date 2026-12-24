<div align="center">

<img src="assets/icon.png" width="96" alt="Waver" />

# Waver

**Un lecteur de musique pour Windows, avec les paroles mot par mot, un vrai réglage du son et ta propre bibliothèque.**

[![CI](https://img.shields.io/github/actions/workflow/status/trywaver/desktop/ci.yml?branch=main&label=CI&style=flat-square&labelColor=0d0d10&logo=githubactions&logoColor=white)](https://github.com/trywaver/desktop/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/trywaver/desktop?label=release&style=flat-square&labelColor=0d0d10&color=f55300)](https://github.com/trywaver/desktop/releases/latest) [![Downloads](https://img.shields.io/github/downloads/trywaver/desktop/total?label=downloads&style=flat-square&labelColor=0d0d10&color=ff8a00)](https://github.com/trywaver/desktop/releases) [![Platform](https://img.shields.io/badge/platform-Windows%2010%20%C2%B7%2011-ffca1f?style=flat-square&labelColor=0d0d10)](https://github.com/trywaver/desktop/releases/latest) [![Discord](https://img.shields.io/badge/discord-join-5865f2?style=flat-square&labelColor=0d0d10&logo=discord&logoColor=white)](https://discord.gg/waver) [![License](https://img.shields.io/badge/license-source--available-f55300?style=flat-square&labelColor=0d0d10)](LICENSE)

[English](README.md) · **Français**

[Aperçu](#aperçu) • [Fonctions](#fonctions) • [Télécharger](#télécharger) • [Architecture](#architecture) • [Développer](#développer) • [Contribuer](#contribuer) • [Licence](#licence)

<br/>

<img src="docs/images/fr/home.webp" alt="L'accueil de Waver" width="100%" />

</div>

---

## Aperçu

<div align="center">
  <table>
    <tr>
      <td align="center" width="50%">
        <img src="docs/images/fr/album.webp" alt="Album" />
        <br/>
        <sub><b>Album</b></sub>
      </td>
      <td align="center" width="50%">
        <img src="docs/images/fr/lyrics.webp" alt="Paroles en plein écran" />
        <br/>
        <sub><b>Paroles en plein écran</b></sub>
      </td>
    </tr>
    <tr>
      <td align="center" width="50%">
        <img src="docs/images/fr/artist.webp" alt="Artiste" />
        <br/>
        <sub><b>Artiste</b></sub>
      </td>
      <td align="center" width="50%">
        <img src="docs/images/fr/explore.webp" alt="Explorer" />
        <br/>
        <sub><b>Explorer</b></sub>
      </td>
    </tr>
  </table>
</div>

---

## Fonctions

- **Des paroles qui suivent la voix** : mot par mot quand elles existent, dans le panneau ou en plein écran
- **Tes fichiers et le catalogue en ligne ensemble** : MP3, FLAC, ALAC, OGG, Opus, WAV et AIFF, avec détection Lossless et Hi-Res
- **Des playlists sur mesure**, calculées sur ton PC d'après ce que tu écoutes
- **Le son comme tu veux** : égaliseur 10 bandes, volume égalisé, enchaînement sans blanc, fondu et mix DJ
- **Import de tes playlists** Spotify, Apple Music et Deezer
- **Présence Discord**, mini-lecteur, liens de partage, trois thèmes
- **Français, anglais et russe**

---

## Télécharger

1. Télécharge **`Waver-Setup.exe`** dans la [dernière version](https://github.com/trywaver/desktop/releases/latest).
2. Ouvre-le. Pas besoin de droits administrateur, et Waver se met ensuite à jour tout seul.

Waver n'est pas encore signé, Windows peut donc afficher une alerte : clique sur **Informations complémentaires**, puis
**Exécuter quand même**.

> [!NOTE]
> Waver s'appelait **Rain**. Si tu as Rain, installe Waver une fois à la main : il remplace Rain et garde ta musique, tes
> playlists et tes réglages.

---

## Architecture

Electron et des modules JavaScript simples : pas de framework, pas d'étape de construction pour l'interface.

```
desktop/
├── src/
│   ├── main/             # Processus principal : bibliothèque, catalogue, flux, paroles, mises à jour, protocole waver://
│   │   ├── catalog/      # Recherche, recommandations, import de playlists
│   │   ├── lyrics/       # Sources de paroles et choix de la bonne
│   │   ├── providers/    # Sources en ligne, derrière un contrat remplaçable
│   │   └── integrations/ # Présence Discord
│   ├── preload/          # Le seul pont entre l'interface et le processus principal
│   └── renderer/         # Interface : moteur audio, lecture, vues, styles, traductions
├── community/link/       # Page des liens de partage et service des liens courts
├── docs/                 # Architecture, design et paroles
└── scripts/              # Tests et construction de l'installateur
```

Le détail est dans [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Développer

Il faut Windows 10 ou 11 et [Node.js](https://nodejs.org) 20 ou plus récent.

```bash
git clone https://github.com/trywaver/desktop.git
cd desktop
npm install
npm run dev
```

`npm run dev` utilise son propre profil (`.waver-dev/`) : ta vraie bibliothèque n'est jamais touchée.

| Commande | Rôle |
|---|---|
| `npm run check` | Vérifie la syntaxe de tous les fichiers et les traductions |
| `npm run test:<nom>` | Lance une suite de tests hors ligne : `lyrics`, `backup`, `imports`, `discord`… (voir `package.json`) |
| `npm run build:setup` | Construit et signe l'installateur. Réservé aux mainteneurs : il faut la clé de signature |

---

## Contribuer

Bugs, corrections, idées et traductions sont les bienvenus. Lis d'abord [CONTRIBUTING.fr.md](CONTRIBUTING.fr.md) et le
[code de conduite](CODE_OF_CONDUCT.md). Pour une faille de sécurité, voir [SECURITY.md](SECURITY.md).

---

## Catalogue en ligne

Waver accède à YouTube Music (par InnerTube et [yt-dlp](https://github.com/yt-dlp/yt-dlp)), à SoundCloud et aux pages
publiques de playlists Spotify, Apple Music et Deezer de façon non officielle. Cela contrevient aux conditions
d'utilisation de ces services, et télécharger des titres protégés peut être illégal là où tu vis. **Tu es responsable de
l'usage que tu en fais.** Waver n'est affilié à aucun de ces services.

---

## Licence

Le code de Waver est public, mais Waver **n'est pas un logiciel libre** : tous droits réservés.

- **Permis** : lire le code, le construire pour ton usage personnel et contribuer à ce dépôt.
- **Interdit** : copier le code ou le design dans un autre projet, publier ta propre version de Waver, la vendre, ou
  utiliser son nom ou son logo.

Tous les détails sont dans [LICENSE](LICENSE).
