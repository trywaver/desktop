# Contributing to Waver

Thanks for helping! This guide covers how we work together. **Français : [CONTRIBUTING.fr.md](CONTRIBUTING.fr.md).**

## Before you start

- **Bugs and ideas** go in [Issues](../../issues/new/choose) — pick the right template and check that nobody opened
  the same one already.
- **Bigger changes** (new feature, new dependency, new online source, redesign of a screen): open an issue first so
  we agree on the approach before you spend time on it.
- Small fixes (typos, translations, obvious bugs) can go straight to a pull request.

## Set up

Requirements: [Node.js](https://nodejs.org) 20 or newer, Git.

```powershell
git clone https://github.com/trywaver/desktop.git
cd desktop
npm install
npm run dev
```

`npm run dev` runs Waver with an isolated profile in `.waver-dev/`. **Always develop with it** — it keeps your real
library, playlists and settings safe. Delete `.waver-dev/` to start again from a blank profile (you'll see the
welcome screen again).

## Workflow

1. Create a branch from `main`: `feat/short-name`, `fix/short-name`, `i18n/short-name` or `docs/short-name`.
2. Make focused commits (see below). One pull request = one topic.
3. Run `npm run check` (syntax + translations) and try your change in `npm run dev`.
4. Open a pull request against `main` and fill in the template. Add screenshots for anything visual.
5. At least **one review from another team member** is needed before merging. CI must be green.
6. We **squash and merge**, so the pull request title becomes the commit on `main` — make it clear.

Never push directly to `main`, and never force-push a branch someone else is working on.

### Commit messages

Short, in the imperative, prefixed with the type:

```
feat: add a sleep timer to the player bar
fix: keep the queue when switching language
i18n: improve Russian plural forms in the library
docs: explain the provider contract
```

Types: `feat`, `fix`, `i18n`, `ui`, `perf`, `refactor`, `docs`, `build`, `chore`.

## Code conventions

- **Plain JavaScript (ES modules), no framework, no build step** for the app itself. Keep dependencies to a minimum:
  discuss any new one in an issue first.
- 2-space indentation, LF line endings, UTF-8 (`.editorconfig` and `.gitattributes` take care of it).
- **Code comments are in French** — it's the project's working language. English comments are fine if you don't
  speak French; someone will translate them later.
- Where things go:
  - `src/main/` — main process: library, catalog, streaming, lyrics, IPC (`ipc.js`), Discord (`integrations/`).
    Online sources live in `src/main/providers/` behind a replaceable contract.
  - `src/preload/` — the only bridge between the interface and the system (`window.waver`). Keep it small and safe.
  - `src/renderer/` — the interface: `engine/` (audio), `playback/`, `state/`, `views/` (pages), `shell/` (panels,
    player bar, overlays), `ui/` (shared components), `styles/`, `i18n/`.
- **Design:** colors, sizes, spacing, radii and timings come from `src/renderer/styles/tokens.css`. Read
  [docs/DESIGN.md](docs/DESIGN.md) before changing a screen; don't hard-code a new color or size.
- **Security:** the renderer stays sandboxed (`contextIsolation`, no `nodeIntegration`). Anything that touches
  files, the network or the system goes through IPC in `src/main/ipc.js` with validated inputs.

## Translations (French, English, Russian)

Waver's interface is written in French, and **the French text is the translation key**:

```js
import { tr, plural } from '../core/i18n.js';

tr('Coups de cœur')                          // → "Liked songs" / "Любимые треки"
tr('Lecture depuis {name}', { name })        // variables between braces
plural(n, 'titre', 'titres')                 // → "12 tracks" / "12 треков"
tr('matin::Bonjour')                         // context, when the same French text needs different translations
```

When you add or change a text:

1. Wrap it in `tr(...)` (or `plural(...)`) — never leave a visible string unwrapped.
2. Add the translation to **both** `src/renderer/i18n/en.js` and `src/renderer/i18n/ru.js`.
   Plurals: `'titre|titres': 'track|tracks'` in English, **three** forms in Russian: `'трек|трека|треков'`.
3. Run `npm run check:i18n` — it lists missing keys, unused keys, variable mismatches and wrong plural forms.

Russian uses the informal «ты», like the French «tu». Native speakers' improvements are very welcome.

## Testing your change

There are no automated UI tests yet. Before opening a pull request:

- `npm run check` and the relevant tests (`npm run test:<name>`) pass;
- you tried the change in `npm run dev`, in at least two languages if it shows text;
- no new errors in the console: run `$env:ELECTRON_ENABLE_LOGGING=1; npm run dev` to see them in the terminal;
- for audio changes, you listened to it (and with the equalizer on).

## Releases

Maintainers run `npm run build:setup` (or `Construire Waver.cmd`), which builds
`release/Waver-Setup.exe` and signs `release/version.json`. **Both** files from the same build are attached to a GitHub
release of the public repository, without renaming them. Executables are never committed to the repository.

Never publish a `npm run build:exe` build: its `version.json` isn't signed, so installed copies
of Waver would refuse it.

## License

Waver's code is public, but all rights are reserved (see [LICENSE](LICENSE)): you may fork it to prepare a
contribution, not to publish your own version. By submitting a contribution (code, translation, artwork…), you confirm
you have the right to do so and you let Waver's authors use, modify, distribute and relicense it as part of Waver.
