// Waver — process principal : assemble les services et ouvre la fenêtre.
//
//   library/    gestionnaire de bibliothèque (fichiers locaux + titres enregistrés)
//   catalog/    catalogues externes (recherche, radio, rubriques, import)
//   providers/  adaptateurs vers les services tiers (YouTube, web, LRCLIB, liens de playlists, genres iTunes)
//   streaming/  fournit les octets audio au moteur de lecture (waver://app/track/<id>)
//   lyrics/     paroles (locales puis en ligne)
//   integrations/ présence Discord
//   wordmarks/  logos d'artistes (Apple Music Custom Artist Wordmarks) : détection, vérification, stockage local
import { app, BrowserWindow, Menu, net, powerMonitor, nativeImage } from 'electron';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { configureDataDir, paths, RENDERER_DIR } from './core/paths.js';
import { createCoverStore } from './library/covers.js';
import { createLibrary } from './library/library-service.js';
import { createCollection } from './library/collection-service.js';
import { createListenLog } from './library/listen-log.js';
import { createTaste } from './library/taste-service.js';
import { createYtDlp } from './providers/youtube/ytdlp.js';
import { createYouTubeProvider } from './providers/youtube/index.js';
import { tidyLegacyTrack } from './providers/youtube/clean-meta.js';
import { createWebProvider } from './providers/web/index.js';
import { createSoundCloud } from './providers/soundcloud/index.js';
import { createLyricsFinderProvider } from './providers/lyrics-finder.js';
import { createCatalog } from './catalog/catalog-service.js';
import { createImportService } from './catalog/import-service.js';
import { createImportJobs } from './catalog/import-jobs.js';
import { createRecommender } from './catalog/recommend-service.js';
import { createSelections } from './catalog/selections.js';
import { createStreamService } from './streaming/stream-service.js';
import { createClipService } from './streaming/clip-service.js';
import { createAdpcmCache } from './library/adpcm.js';
import { createLyricsService } from './lyrics/lyrics-service.js';
import { createLyricsManager, adaptLegacyFinder } from './lyrics/manager.js';
import { createLyricsCache } from './lyrics/cache.js';
import { createNetEaseProvider } from './lyrics/providers/netease.js';
import { createQQMusicProvider } from './lyrics/providers/qq.js';
import { createKugouProvider } from './lyrics/providers/kugou.js';
import { createGenreService } from './providers/genres.js';
import { createDiscordPresence } from './integrations/discord-presence.js';
import { createAppleMusic } from './providers/apple-music.js';
import { createWordmarkService } from './wordmarks/wordmark-service.js';
import { createWindowEffects } from './window-effects.js';
import { registerScheme, registerProtocol } from './protocol.js';
import { registerIpc } from './ipc.js';
import { createLinks } from './links.js';
import { createBackup, applyPendingRestore } from './backup.js';
import { importOldSettings } from './old-name.js';
import { readOldSettings } from './old-settings.js';
import { createMainWindow } from './window.js';
import { APP_ID, ensureShortcut, settleIcon } from './taskbar.js';
import { createMiniPlayer } from './mini-player.js';
import { createUpdater } from './updater.js';
import { createCrashGuard } from './crash-guard.js';
import { createLifecycle, ARG_MINIMIZED, ARG_QUIT } from './lifecycle.js';

// Waver installé : pas de port de débogage (il donnerait la main sur l'appli à n'importe quel programme du PC).
// --inspect et NODE_OPTIONS sont déjà coupés par les fusibles d'Electron (package.json → build.electronFuses).
if (app.isPackaged && ['remote-debugging-port', 'remote-debugging-pipe', 'inspect', 'inspect-brk', 'js-flags'].some((s) => app.commandLine.hasSwitch(s))) {
  app.exit(1);
}

// Au premier son, Chromium prépare aussi l'encodeur vidéo de la carte graphique (appels vidéo, enregistrement) : 80 Mo pour
// rien, Waver n'encode jamais de vidéo. Le décodeur reste : les clips s'en servent.
app.commandLine.appendSwitch('disable-accelerated-video-encode');

configureDataDir();
app.setName('Waver');
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

// --quit (« Quitter Waver » de la barre des tâches) : transmis à l'instance ouverte, puis on s'arrête ; s'il n'y en
// a pas, il n'y a rien à quitter
if (!app.requestSingleInstanceLock() || process.argv.includes(ARG_QUIT)) {
  app.quit();
} else {
  registerScheme();
  app.whenReady().then(boot);
}

let win = null, links = null;
const getWindow = () => (win && !win.isDestroyed() ? win : null);

async function boot() {
  Menu.setApplicationMenu(process.platform === 'darwin'
    ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
  await fsp.mkdir(paths.covers(), { recursive: true });
  // restauration d'une sauvegarde déposée avant le redémarrage : appliquée avant que les services lisent leurs fichiers
  const restored = applyPendingRestore(paths.data());
  if (restored) console.log('[sauvegarde] restauration', restored);
  await importOldSettings(paths.data(), readOldSettings).catch((e) => console.error('[réglages] reprise de Rain', e));

  const send = (ch, data) => getWindow()?.webContents.send(ch, data);
  const fetch = (url, opts) => net.fetch(url, opts);

  // --- Bibliothèque ---
  const covers = createCoverStore({ dir: paths.covers });
  const library = createLibrary({
    file: paths.library(), covers,
    onProgress: (p) => send('library:progress', p),
    onChange: (snap) => send('library:updated', snap),
    migrate: (state) => {
      let touched = false;
      for (const t of [...state.tracks, ...state.streams]) if ((t.stream || t.source === 'youtube') && tidyLegacyTrack(t)) touched = true;
      return touched;
    },
  });
  const collection = createCollection({ playlistsFile: paths.playlists(), collectionFile: paths.collection(), listens: createListenLog({ file: paths.listens() }) });
  await Promise.all([library.load(), collection.load()]);

  // --- Providers & catalogue ---
  const ytdlp = createYtDlp({ binDir: paths.bin });
  const youtube = createYouTubeProvider({ fetch, ytdlp, covers });
  const soundcloud = createSoundCloud({ ytdlp });
  const web = createWebProvider({ ytdlp, soundcloud });
  const catalog = createCatalog({ providers: { youtube, web }, soundcloud, discoverFile: paths.discover() });
  const imports = createImportService({ library, youtube, downloadsDir: paths.downloads });
  // playlists importées : en tâche de fond, reprises si Waver a été fermé en plein milieu
  const importJobs = createImportJobs({ catalog, library, youtube, imports, file: paths.imports(),
    onProgress: (p) => send('import:progress', p), onFinished: (r) => send('import:finished', r) });
  importJobs.load().catch((e) => console.error('[import]', e));
  setTimeout(() => importJobs.resume().catch((e) => console.error('[import]', e)), 4000);
  // genre d'un titre ou d'un artiste (catalogue public iTunes) : égaliseur automatique, recommandations
  const genres = createGenreService({ fetch, file: paths.genres, userAgent: `Waver/${app.getVersion()} (lecteur de musique de bureau)` });
  const taste = createTaste({ file: paths.taste(), imageUrl: catalog.imageUrl, imageName: catalog.imageName, onChange: (kind) => recommend.tasteChanged(kind) });
  await taste.load();
  // recommandations (« Pour toi », « À découvrir », Daily Mix) : calculées ici, mises à jour envoyées à l'interface
  const recommend = createRecommender({ catalog, collection, library, taste, genres, file: paths.recommend(), graphFile: paths.graph(), onUpdate: (d) => send('recommend:updated', d) });
  const streams = createStreamService({ library, catalog, file: paths.streamCache(), decoded: createAdpcmCache({ dir: paths.decoded }),
    metaOf: (id) => library.get(id) || catalog.known(id) || collection.get().history.find((h) => h.id === id && h.track)?.track || null });
  const clips = createClipService({ youtube, quality: () => streams.quality });
  // paroles : sources locales d'abord (lyrics-service), puis les sources en ligne dans cet ordre de priorité.
  // NetEase en tête (mot à mot) ; QQ Music et Kugou à la fin : en clair ils ne donnent que la ligne, et ils masquent les
  // gros mots (« **** »), ce que LRCLIB ne fait pas.
  const lyricsUA = `Waver/${app.getVersion()} (lecteur de musique de bureau)`;
  const lyrics = createLyricsService({
    library,
    manager: createLyricsManager({
      providers: [
        createNetEaseProvider({ fetch, userAgent: lyricsUA }),
        adaptLegacyFinder(createLyricsFinderProvider({ fetch, youtube, userAgent: lyricsUA })), // LRCLIB puis YouTube Music
        createQQMusicProvider({ fetch, userAgent: lyricsUA }),
        createKugouProvider({ fetch, userAgent: lyricsUA }),
      ],
      order: ['netease', 'lyrics-finder', 'qq', 'kugou'],
      cache: createLyricsCache({ file: paths.lyricsCache() }),
      log: (src, code, msg) => console.warn(`[paroles] ${src} : ${code} — ${msg}`),
    }),
  });


  // logos d'artistes : pages publiques Apple Music, gardés dans <données>/wordmarks (aucune requête au changement de morceau)
  const wordmarks = createWordmarkService({
    apple: createAppleMusic({ fetch, userAgent: `Waver/${app.getVersion()} (lecteur de musique de bureau)` }),
    dir: paths.wordmarks, bundledDir: path.join(RENDERER_DIR, 'assets', 'wordmarks'),
    // déclinaison PNG décodée pour l'analyse des pixels (nativeImage ne lit pas le WebP)
    decodePng: (buf) => {
      const img = nativeImage.createFromBuffer(buf);
      if (img.isEmpty()) return null;
      const { width, height } = img.getSize();
      return { width, height, bitmap: img.toBitmap() };
    },
    onUpdate: (snap) => send('wordmarks:updated', snap),
    onProgress: (p) => send('wordmarks:progress', p),
  });

  // couleur du cadre selon le thème, relue avant d'ouvrir la fenêtre
  const effects = createWindowEffects({ file: paths.window(), getWindow });
  await effects.load();

  // en développement : WAVER_DISCORD_PIPE vise un faux Discord (la présence, toujours active, irait sinon sur le vrai)
  const fakePipe = !app.isPackaged && process.env.WAVER_DISCORD_PIPE;
  const presence = createDiscordPresence({ catalog, library, youtube, onStatus: (st) => send('discord:status', st), pipe: fakePipe ? (i) => `${fakePipe}${i}` : undefined });
  app.on('before-quit', () => presence.close());

  // Le dossier des téléchargements fait toujours partie de la bibliothèque
  await fsp.mkdir(paths.downloads(), { recursive: true }).catch(() => {});
  library.ensureFolder(paths.downloads());

  // démarrage avec l'ordinateur (réduit), croix qui réduit, « Quitter Waver » dans la barre des tâches
  const life = createLifecycle({ markerFile: paths.startup() });
  registerProtocol({ streams, clips, covers, catalog, library, wordmarks });
  // mises à jour automatiques (Waver installé avec Waver-Setup.exe)
  const updater = createUpdater({ onStatus: (st) => send('update:status', st) });
  app.on('before-quit', () => updater.onQuit());

  const backup = createBackup({ dataDir: paths.data, version: app.getVersion(), build: updater.state?.build || '' });
  links = createLinks({ send: (ch) => getWindow()?.webContents.send(ch), target: life.target, fetch });
  links.receive(process.argv); // Waver ouvert par un lien
  const selections = createSelections({ catalog, recommend });
  registerIpc({ getWindow, links, library, collection, catalog, selections, streams, lyrics, genres, imports, importJobs, taste, clips, covers, presence, recommend, updater, life, wordmarks, effects, backup });
  const mini = createMiniPlayer({ getWindow });
  // l'interface plante : page rechargée au lieu d'une fenêtre noire, et la musique reprend (une fois, pas en boucle)
  createCrashGuard({
    app, file: paths.crashes(), build: updater.state?.build || app.getVersion(),
    context: () => ({ minimized: !!getWindow()?.isMinimized(), focused: !!getWindow()?.isFocused(), ...mini.context() }),
    onReload: ({ first }) => mini.reloading({ resume: first }),
  });
  ensureShortcut(); // avant la fenêtre : la barre des tâches prend l'icône de Waver en créant son bouton
  // nouveau jour pendant que Waver est ouvert : Daily Mix et suggestions refaits au réveil, au retour dans la fenêtre
  const open = (hidden = false) => { win = createMainWindow({ hidden, effects }); settleIcon(win); life.attach(win); mini.attach(win); win.on('focus', () => recommend.wake()); };
  powerMonitor.on('resume', () => recommend.wake());
  powerMonitor.on('unlock-screen', () => recommend.wake());
  open(life.startHidden);

  app.on('second-instance', (_e, argv) => {
    if (argv.includes(ARG_QUIT)) { life.quit(); return; }
    links?.receive(argv); // lien waver://open/… ouvert depuis le navigateur
    if (argv.includes(ARG_MINIMIZED) || !win) return; // entrée de démarrage alors que Waver est déjà ouvert
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) open(); });

  // Tâches de fond : nouveaux fichiers, mise à jour de yt-dlp
  setTimeout(() => library.scan({ background: true }).catch(() => {}), 2500);
  setTimeout(() => ytdlp.selfUpdate(), 30_000);
  updater.start();
  setTimeout(() => links.register(), 3000);
}

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
