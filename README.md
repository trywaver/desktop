<div align="center">

<img src="assets/icon.png" width="96" alt="Waver" />

# Waver

**A desktop music player for Windows, with word-by-word lyrics, real sound controls and your own library.**

[![CI](https://img.shields.io/github/actions/workflow/status/trywaver/desktop/ci.yml?branch=main&label=CI&style=flat-square&labelColor=0d0d10&logo=githubactions&logoColor=white)](https://github.com/trywaver/desktop/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/trywaver/desktop?label=release&style=flat-square&labelColor=0d0d10&color=f55300)](https://github.com/trywaver/desktop/releases/latest) [![Downloads](https://img.shields.io/github/downloads/trywaver/desktop/total?label=downloads&style=flat-square&labelColor=0d0d10&color=ff8a00)](https://github.com/trywaver/desktop/releases) [![Platform](https://img.shields.io/badge/platform-Windows%2010%20%C2%B7%2011-ffca1f?style=flat-square&labelColor=0d0d10)](https://github.com/trywaver/desktop/releases/latest) [![Discord](https://img.shields.io/badge/discord-join-5865f2?style=flat-square&labelColor=0d0d10&logo=discord&logoColor=white)](https://discord.gg/waver) [![License](https://img.shields.io/badge/license-source--available-f55300?style=flat-square&labelColor=0d0d10)](LICENSE)

**English** · [Français](README.fr.md)

[Preview](#preview) • [Features](#features) • [Download](#download) • [Architecture](#architecture) • [Getting started](#getting-started) • [Contributing](#contributing) • [License](#license)

<br/>

<img src="docs/images/home.webp" alt="The home screen of Waver" width="100%" />

</div>

---

## Preview

<div align="center">
  <table>
    <tr>
      <td align="center" width="50%">
        <img src="docs/images/album.webp" alt="Album" />
        <br/>
        <sub><b>Album</b></sub>
      </td>
      <td align="center" width="50%">
        <img src="docs/images/lyrics.webp" alt="Full-screen lyrics" />
        <br/>
        <sub><b>Full-screen lyrics</b></sub>
      </td>
    </tr>
    <tr>
      <td align="center" width="50%">
        <img src="docs/images/artist.webp" alt="Artist" />
        <br/>
        <sub><b>Artist</b></sub>
      </td>
      <td align="center" width="50%">
        <img src="docs/images/explore.webp" alt="Explore" />
        <br/>
        <sub><b>Explore</b></sub>
      </td>
    </tr>
  </table>
</div>

---

## Features

- **Lyrics that follow the voice**: word by word when available, in the side panel or full screen
- **Your files and the online catalog together**: MP3, FLAC, ALAC, OGG, Opus, WAV and AIFF, with Lossless and Hi-Res detection
- **Playlists made for you**, worked out on your PC from what you listen to
- **Sound you control**: 10-band equalizer, volume normalization, gapless, crossfade and DJ mix
- **Import your playlists** from Spotify, Apple Music and Deezer
- **Discord presence**, mini player, share links, three themes
- **English, French and Russian**

---

## Download

1. Download **`Waver-Setup.exe`** from the [latest release](https://github.com/trywaver/desktop/releases/latest).
2. Open it. No admin rights needed, and Waver then updates itself.

Waver isn't signed yet, so Windows may show a warning: click **More info**, then **Run anyway**.

> [!NOTE]
> Waver used to be called **Rain**. If you have Rain, install Waver once by hand: it replaces Rain and keeps your
> music, playlists and settings.

---

## Architecture

Electron and plain JavaScript modules: no framework, no build step for the interface.

```
desktop/
├── src/
│   ├── main/             # Main process: library, catalog, streaming, lyrics, updates, waver:// protocol
│   │   ├── catalog/      # Search, recommendations, playlist imports
│   │   ├── lyrics/       # Lyrics providers and matching
│   │   ├── providers/    # Online sources, behind a replaceable contract
│   │   └── integrations/ # Discord Rich Presence
│   ├── preload/          # The only bridge between the interface and the main process
│   └── renderer/         # Interface: audio engine, playback, views, styles, translations
├── community/link/       # Share link page and short link service
├── docs/                 # Architecture, design and lyrics notes (in French)
└── scripts/              # Tests and installer build
```

More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Getting started

You need Windows 10 or 11 and [Node.js](https://nodejs.org) 20 or newer.

```bash
git clone https://github.com/trywaver/desktop.git
cd desktop
npm install
npm run dev
```

`npm run dev` uses its own profile (`.waver-dev/`): your real library is never touched.

| Command | What it does |
|---|---|
| `npm run check` | Checks the syntax of every file and the translations |
| `npm run test:<name>` | Runs one offline test suite: `lyrics`, `backup`, `imports`, `discord`… (see `package.json`) |
| `npm run build:setup` | Builds and signs the installer. Maintainers only: it needs the update signing key |

---

## Contributing

Bug reports, fixes, ideas and translations are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and the
[code of conduct](CODE_OF_CONDUCT.md) first. For a security issue, see [SECURITY.md](SECURITY.md).

---

## Online catalog

Waver reaches YouTube Music (through InnerTube and [yt-dlp](https://github.com/yt-dlp/yt-dlp)), SoundCloud and public
playlist pages from Spotify, Apple Music and Deezer in an unofficial way. This goes against those services' terms of use,
and downloading copyrighted tracks may be illegal where you live. **You are responsible for how you use it.** Waver is
not affiliated with any of these services.

---

## License

Waver's code is public, but Waver is **not free software**: all rights are reserved.

- **Allowed**: reading the code, building it for your own personal use, and contributing to this repository.
- **Not allowed**: copying the code or design into another project, publishing your own version of Waver, selling it, or
  using its name or logo.

See [LICENSE](LICENSE) for the full terms.
