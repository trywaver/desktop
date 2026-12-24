// Pont IPC : seul point d'entrée de l'interface vers les services. Chaque entrée est validée ici.
import { ipcMain, dialog, shell, app, clipboard, ClipboardItem } from 'electron';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { RENDERER_DIR } from './core/paths.js';
import { setLang, mt } from './core/lang.js';
import { AUDIO_EXT } from './library/metadata.js';
import { EXT, OLD_EXT } from './backup.js';
import { ARTIST_ID } from './catalog/catalog-service.js';
import { parseTrackFile, decodeText, FILE_EXT } from './providers/import/track-file.js';

const AUDIO_EXTS = [...AUDIO_EXT].map((e) => e.slice(1));

const str = (v, max = 500) => String(v ?? '').slice(0, max);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const arr = (v, max = 5000) => (Array.isArray(v) ? v.slice(0, max) : []);
// artistes d'un titre venus de l'interface : [{ name, id }] bornés et vérifiés
const artistList = (v) => arr(v, 8).filter((a) => a && typeof a === 'object' && a.name)
  .map((a) => ({ name: str(a.name, 200), id: ARTIST_ID.test(str(a.id, 110)) ? str(a.id, 110) : '' }));

export function registerIpc({ getWindow, links, library, collection, catalog, selections, streams, lyrics, genres, imports, importJobs, taste, clips, covers, presence, recommend, updater, life, wordmarks, effects, backup }) {
  const send = (ch, data) => getWindow()?.webContents.send(ch, data);
  // Seules les pages de Waver (waver://app/, cadre principal) peuvent parler au processus principal : une page web
  // chargée par erreur, ou un cadre intégré, n'a accès à rien (bibliothèque, fichiers, Discord, mises à jour…).
  const trusted = (e) => {
    const f = e.senderFrame;
    return !!f && !f.parent && String(f.url || '').startsWith('waver://app/');
  };
  const handle = (ch, fn) => ipcMain.handle(ch, (e, ...args) => {
    if (!trusted(e)) throw new Error('refusé');
    return fn(...args);
  });
  const on = (ch, fn) => ipcMain.on(ch, (e, ...args) => { if (trusted(e)) fn(e, ...args); });

  // Un titre de catalogue ne peut être enregistré que s'il a été produit par un provider,
  // ou reconstruit à partir de champs simples et d'un identifiant valide.
  function savable(item) {
    const id = str(typeof item === 'string' ? item : item?.id, 40);
    const known = catalog.known(id) || library.get(id);
    if (known) return known;
    if (!item || typeof item !== 'object') return null;
    const yt = /^yt_([A-Za-z0-9_-]{11})$/.exec(id);
    const st = /^st_([0-9a-f]{16})$/.exec(id);
    const url = str(item.url, 1000);
    if (!yt && !(st && /^https?:\/\//.test(url))) return null;
    return catalog.toTrack({
      provider: yt ? 'youtube' : 'web', providerId: (yt || st)[1],
      url: yt ? `https://www.youtube.com/watch?v=${yt[1]}` : url,
      title: str(item.title, 300) || 'Sans titre', artist: str(item.artist, 300) || 'Artiste inconnu', album: str(item.album, 300),
      artists: artistList(item.artists), albumId: str(item.albumId, 60),
      duration: num(item.duration), thumb: str(item.thumb, 1000), explicit: !!item.explicit,
    });
  }

  // Sélecteur de fichiers : ouvert dans le dernier dossier choisi pour ce genre de fichier, sinon Musique, Images…
  // (sans dossier donné, Electron ouvre toujours Téléchargements : Windows ne retient plus le dernier)
  const lastDirs = new Map();
  async function pick(kind, options) {
    let defaultPath = lastDirs.get(kind);
    try { defaultPath ||= app.getPath(kind); } catch { /* dossier absent de ce PC : celui par défaut */ }
    const r = await dialog.showOpenDialog(getWindow(), { ...(defaultPath ? { defaultPath } : {}), ...options });
    if (!r.canceled && r.filePaths?.[0]) lastDirs.set(kind, path.dirname(r.filePaths[0]));
    return r;
  }

  // ---- Bibliothèque ----
  handle('library:get', () => library.snapshot());
  handle('library:addFolders', async (paths) => {
    let folders = arr(paths, 50).map((p) => str(p, 2000));
    if (!folders.length) {
      const r = await pick('music', { title: mt('Ajouter un dossier de musique'), properties: ['openDirectory', 'multiSelections'] });
      if (r.canceled) return library.snapshot();
      folders = r.filePaths;
    }
    return library.addFolders(folders);
  });
  handle('library:removeFolder', (dir) => library.removeFolder(str(dir, 2000)));
  handle('library:rescan', () => library.scan());
  handle('library:showInFolder', (id) => { const f = library.pathOf(str(id, 40)); if (f) shell.showItemInFolder(f); });
  handle('library:saveTracks', async (items) => imports.saveTracks(arr(items, 50000).map(savable).filter(Boolean)));
  handle('library:removeTracks', (ids) => library.removeStreams(arr(ids, 50000).map((x) => str(x, 40))));
  handle('library:download', async (items) => {
    const tracks = arr(items, 20000).map(savable).filter(Boolean);
    return imports.downloadTracks(tracks, (p) => send('download:progress', p));
  });

  // ---- Collection ----
  // Ajouter des fichiers audio un par un (sélecteur de fichiers si aucun chemin n'est fourni)
  handle('library:addFiles', async (paths) => {
    let files = arr(paths, 2000).map((p) => str(p, 2000));
    if (!files.length) {
      const r = await pick('music', {
        title: mt('Ajouter des fichiers'),
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: mt('Musique'), extensions: AUDIO_EXTS }],
      });
      if (r.canceled) return library.snapshot();
      files = r.filePaths;
    }
    return library.addFiles(files);
  });
  // Retirer des titres locaux de la bibliothèque (le fichier reste sur le disque)
  handle('library:removeLocal', (ids) => library.removeLocal(arr(ids, 50000).map((x) => str(x, 40))));

  // Infos locales d'un titre (pochette / artiste / titre / album), via « <fichier>.waver.json »
  handle('library:setLocalMeta', (id, patch) => {
    const p = patch && typeof patch === 'object' ? patch : {};
    const clean = {};
    for (const k of ['title', 'artist', 'album']) if (p[k] != null) clean[k] = str(p[k], 300);
    if (p.cover != null) clean.cover = str(p.cover, 120);
    return library.applyLocalMeta(str(id, 40), clean);
  });
  // Choisir un dossier et récupérer ses titres (playlist depuis un dossier / ajout à une playlist)
  handle('library:pickFolderTracks', async () => {
    const r = await pick('music', { title: mt('Choisir un dossier de musique'), properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths?.length) return null;
    const folder = r.filePaths[0];
    await library.addFolders([folder]);
    return { name: path.basename(folder) || folder, ids: library.tracksIn(folder) };
  });

  handle('collection:get', () => collection.get());
  handle('collection:savePlaylists', (pls) => collection.savePlaylists(arr(pls, 2000)));
  handle('collection:setLikes', (ids) => collection.setLikes(arr(ids, 50000)));
  handle('collection:addPlay', (e) => collection.addPlay({
    id: str(e?.id, 40), at: num(e?.at), ms: num(e?.ms),
    track: e?.track ? {
      ...Object.fromEntries(['id', 'title', 'artist', 'album', 'albumId', 'duration', 'cover', 'url', 'provider', 'videoId', 'stream', 'explicit', 'thumb']
        .filter((k) => e.track[k] != null && typeof e.track[k] !== 'object').map((k) => [k, typeof e.track[k] === 'string' ? str(e.track[k], 1000) : e.track[k]])),
      ...(Array.isArray(e.track.artists) && e.track.artists.length ? { artists: artistList(e.track.artists) } : {}),
    } : null,
  }));
  handle('collection:clearHistory', () => collection.clearHistory());
  handle('collection:listens', () => collection.listens());
  handle('collection:forgotten', () => collection.forgotten());
  handle('collection:importLegacy', (d) => collection.importLegacy({ likes: arr(d?.likes, 50000), recent: arr(d?.recent, 500) }));

  // ---- Pochettes de playlist ----
  handle('covers:pick', async () => {
    const r = await pick('pictures', {
      title: mt('Choisir une image'), properties: ['openFile'],
      filters: [{ name: mt('Images'), extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'] }],
    });
    return r.canceled ? null : covers.fromImageFile(r.filePaths[0]);
  });
  handle('covers:fromPath', (file) => covers.fromImageFile(str(file, 2000)));

  // ---- Fond d'écran ----
  handle('wallpaper:pick', async () => {
    const r = await pick('pictures', {
      title: mt('Choisir une image de fond'), properties: ['openFile'],
      filters: [{ name: mt('Images'), extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'] }],
    });
    return r.canceled ? null : covers.wallpaper(r.filePaths[0]);
  });
  handle('wallpaper:fromPath', (file) => covers.wallpaper(str(file, 2000)));

  // ---- Catalogue externe ----
  handle('catalog:search', (q, source) => {
    const query = str(q, 200).trim();
    return source === 'soundcloud' ? catalog.searchSoundCloud(query, (items) => send('catalog:firstResults', { q: query, items })) : catalog.search(query);
  });
  handle('catalog:artists', (q) => (str(q, 100).trim().length < 2 ? [] : catalog.searchArtists(str(q, 100).trim())));
  // la file se termine : des titres proches du dernier, choisis par Waver (catalog/recommend-service.js → next)
  handle('recommend:next', async (o) => {
    if (!o || typeof o !== 'object') return [];
    const seed = { providerId: /^[A-Za-z0-9_-]{11}$/.test(o.providerId || '') ? o.providerId : null, title: str(o.title, 200), artist: str(o.artist, 200) };
    const radio = await catalog.radio(seed).catch(() => []);
    return recommend.next(seed, radio || []).catch((e) => { console.warn('[recommandations]', e); return radio || []; });
  });
  handle('catalog:discover', (query, force) => catalog.discoverRow(str(query, 300), !!force));
  handle('catalog:artist', (name, browseId) => {
    const id = str(browseId, 110);
    return catalog.artist(str(name, 200).trim(), ARTIST_ID.test(id) ? id : null);
  });
  // tous les titres d'un artiste (sa playlist « Titres », ou son profil SoundCloud), discographie complète, album / single / EP
  handle('catalog:artistSongs', (listId) => { const id = str(listId, 110); return /^(?:VL[\w-]{10,70}|sc:[\w-]{1,100}|more:[0-9a-f]{16})$/.test(id) ? catalog.artistSongs(id) : null; });
  handle('catalog:findArtist', (name) => { const n = str(name, 200).trim(); return n ? catalog.findArtist(n) : null; });
  handle('catalog:discography', (browseId, params) => {
    const id = str(browseId, 40), p = str(params, 120);
    return /^MPADUC[\w-]{22}$/.test(id) && /^[\w%=+/-]+$/.test(p) ? catalog.discography(id, p) : null;
  });
  handle('catalog:artistClips', (listId, name) => { const id = str(listId, 80); return /^VL[\w-]{10,70}$/.test(id) ? catalog.artistClips(id, str(name, 200)) : null; });
  handle('clip:open', (id) => clips.open(str(id, 11)));
  // ---- Goûts : artistes suivis, genres et artistes choisis (library/taste-service.js) ----
  handle('taste:get', () => taste.get());
  handle('taste:follow', (a, on) => taste.follow(a && typeof a === 'object' ? { name: str(a.name, 200), id: str(a.id, 110), image: str(a.image, 60) } : null, on === true));
  handle('taste:set', (o) => taste.set({ genres: Array.isArray(o?.genres) ? arr(o.genres, 60) : null, artists: Array.isArray(o?.artists) ? arr(o.artists, 200) : null }));
  handle('catalog:album', (browseId) => { const id = str(browseId, 60); return /^MPREb_[\w-]{6,50}$/.test(id) ? catalog.album(id) : null; });
  // titres reçus par un lien de partage (renderer/core/share-link.js), vérifiés de nouveau ici
  handle('catalog:tracks', (items) => {
    const ok = (Array.isArray(items) ? items : []).slice(0, 2000).map((i) => {
      const info = { title: str(i?.title, 200), artist: str(i?.artist, 200) || 'Artiste inconnu', duration: num(i?.duration) };
      if (/^[A-Za-z0-9_-]{11}$/.test(i?.id || '')) return { id: i.id, ...info };
      return /^[\w-]{1,80}\/[\w-]{1,200}$/.test(i?.sc || '') && info.title ? { sc: i.sc, ...info } : null;
    }).filter(Boolean);
    return catalog.tracks(ok);
  });
  handle('catalog:albumVideo', (browseId) => { const id = str(browseId, 60); return /^MPREb_[\w-]{6,50}$/.test(id) ? catalog.albumVideo(id) : ''; });
  handle('catalog:imageUrl', (name) => catalog.imageUrl(str(name, 60)));
  handle('link:take', () => links.take());
  handle('link:short', (url) => links.short(str(url, 20001)));
  handle('link:long', (id) => (/^[A-Za-z0-9]{7}$/.test(str(id, 10)) ? links.long(id) : ''));
  handle('link:copy', (url) => links.copy(str(url, 20001)));
  handle('recommend:get', (force) => recommend.get({ force: !!force }));
  handle('recommend:skip', (o) => recommend.skip({ title: str(o?.title, 300), artist: str(o?.artist, 300) }));
  handle('recommend:suggest', (g) => recommend.suggest((Array.isArray(g) ? g : []).slice(0, 60).map((x) => str(x, 40))));
  handle('recommend:dislike', (o) => recommend.dislike({ title: str(o?.title, 300), artist: str(o?.artist, 300), whole: !!o?.whole }));
  // ---- Pochettes « Les indispensables », « Radio » et « Hits » (catalog/selections.js) ----
  const channelId = (v) => (ARTIST_ID.test(str(v, 110)) ? str(v, 110) : '');
  handle('selections:essentials', (name, id) => { const n = str(name, 200).trim(); return n ? selections.essentials(n, channelId(id)) : null; });
  handle('selections:radio', (name, id, again) => { const n = str(name, 200).trim(); return n ? selections.radio(n, channelId(id), again === true) : null; });
  handle('selections:hits', (id) => selections.hits(str(id, 20)));
  handle('selections:listsWith', (id) => selections.listsWith(channelId(id)));
  // ---- Imports de playlists (catalog/import-jobs.js) ----
  const jobId = (v) => (/^[0-9a-f]{12}$/.test(str(v, 12)) ? str(v, 12) : '');
  const lists = new Map(); // fichier choisi → ses playlists, le temps de choisir lesquelles importer
  handle('import:link', (url, mode) => {
    const link = str(url, 2000).trim();
    return /^https?:\/\//i.test(link) ? importJobs.importLink(link, str(mode, 10)) : { ok: false, error: 'Lien invalide' };
  });
  handle('import:openFile', async () => {
    const r = await pick('downloads', { title: mt('Choisir une liste de titres'), properties: ['openFile'], filters: [{ name: mt('Liste de titres'), extensions: FILE_EXT }] });
    if (r.canceled || !r.filePaths?.[0]) return { canceled: true };
    return readList(r.filePaths[0]);
  });
  handle('import:readFile', (file) => readList(str(file, 2000)));
  async function readList(file) {
    if (!FILE_EXT.includes(path.extname(file).slice(1).toLowerCase())) return { error: 'format' };
    try {
      if ((await fsp.stat(file)).size > 40e6) return { error: 'format' };
      const found = parseTrackFile(file, decodeText(await fsp.readFile(file)));
      if (!found.length) return { error: 'empty' };
      const token = randomUUID();
      lists.clear(); lists.set(token, found);
      return { token, lists: found.map((l) => ({ name: l.name, count: l.items.length })) };
    } catch { return { error: 'read' }; }
  }
  handle('import:lists', (token, which, mode) => {
    const found = lists.get(str(token, 40));
    lists.delete(str(token, 40));
    return found ? Promise.all(arr(which, 500).map((i) => found[i]).filter(Boolean).map((l) => importJobs.importList(l, str(mode, 10)))) : [];
  });
  handle('import:state', () => importJobs.state());
  handle('import:stop', (id, keep) => importJobs.stop(jobId(id), keep === true));
  handle('import:retry', (id) => importJobs.retry(jobId(id)));
  handle('import:forget', (id) => importJobs.forget(jobId(id)));
  handle('import:claim', (id) => importJobs.claim(jobId(id)));
  handle('import:linkPlaylist', (id, playlistId) => importJobs.link(jobId(id), str(playlistId, 40)));

  // ---- Flux ----
  on('stream:prefetch', (_e, id) => streams.prefetch(str(id, 40)));
  handle('stream:why', (id) => streams.why(str(id, 40)));
  on('stream:quality', (_e, q) => streams.setQuality(str(q, 20)));


  // ---- Paroles ----
  const lyrMeta = (meta) => (meta && typeof meta === 'object' ? { title: str(meta.title, 300), artist: str(meta.artist, 300), duration: num(meta.duration) } : null);
  const lyrOpts = (o) => (o && typeof o === 'object' ? { provider: str(o.provider, 40) || undefined, reject: str(o.reject, 40) || undefined, refresh: o.refresh === true } : {});
  handle('lyrics:get', (id, meta, opts) => lyrics.get(str(id, 40), lyrMeta(meta), lyrOpts(opts)));
  handle('lyrics:sources', (id, meta) => lyrics.sources(str(id, 40), lyrMeta(meta)));

  // ---- Genre d'un morceau (EQ automatique) ----
  handle('genre:artist', (name) => genres.artist(str(name, 300)));
  handle('genre:get', (meta) => (meta && typeof meta === 'object' ? genres.lookup({ title: str(meta.title, 300), artist: str(meta.artist, 300) }) : null));

  // ---- Présence Discord ----
  on('discord:configure', (_e, o) => presence.configure(o && typeof o === 'object' ? o : {}));
  const presenceState = (s) => (s && typeof s === 'object' && s.title ? {
    id: str(s.id, 40), title: str(s.title, 300), artist: str(s.artist, 300), album: str(s.album, 300),
    duration: num(s.duration), time: num(s.time), playing: !!s.playing,
  } : null);
  on('discord:update', (_e, s) => presence.update(presenceState(s)));
  handle('discord:preview', (s, o) => presence.preview(presenceState(s), { hasCover: !!o?.hasCover, online: o?.online !== false }));
  handle('discord:status', () => presence.status);
  handle('discord:scan', () => presence.scan());
  // dossier des images de la présence (à déposer dans l'application Discord)
  handle('discord:openImages', () => shell.openPath(path.join(RENDERER_DIR, 'assets', 'discord')));
  // page « Art Assets » de l'application Discord utilisée (ID validé : chiffres seulement)
  handle('discord:openPortal', () => {
    const id = String(presence.clientId || '');
    if (/^\d{17,20}$/.test(id)) shell.openExternal(`https://discord.com/developers/applications/${id}/rich-presence/assets`);
  });

  // ---- Fenêtre & application ----
  on('window:minimize', () => getWindow()?.minimize());
  on('window:maximize', () => { const w = getWindow(); if (w) w.isFullScreen() ? w.setFullScreen(false) : w.isMaximized() ? w.unmaximize() : w.maximize(); });
  on('window:close', () => getWindow()?.close());
  // couvre aussi la barre des tâches ; auto : seulement si la fenêtre est agrandie (une petite fenêtre le reste)
  on('window:fullscreen', (_e, on, auto) => { const w = getWindow(); if (w && !(on && auto && !w.isMaximized()) && w.isFullScreen() !== !!on) w.setFullScreen(!!on); });
  // thème de l'interface : le fond et le filet de la fenêtre prennent la couleur du cadre
  on('window:setTheme', (_e, t) => { effects.setTheme(str(t, 10)); });
  on('app:lang', (_e, l) => { setLang(str(l, 5)); life.refreshTasks(); });
  // démarrage avec l'ordinateur et croix qui réduit (voir lifecycle.js)
  on('app:configure', (_e, o) => life.configure(o && typeof o === 'object' ? o : {}));
  handle('app:startup', () => life.getStartup());
  handle('app:setStartup', (on) => life.setStartup(on === true));
  on('app:quit', () => life.quit());
  handle('app:info', () => ({ platform: process.platform, version: app.getVersion(), electron: process.versions.electron }));

  // ---- Logos d'artistes (Apple Music Custom Artist Wordmarks) ----
  const artistId = (v) => (/^\d{1,12}$/.test(str(v, 12)) ? str(v, 12) : '');
  handle('wordmarks:list', () => wordmarks.list());
  handle('wordmarks:search', (name) => wordmarks.search(str(name, 200)));
  handle('wordmarks:detect', (o) => wordmarks.detect({
    artistId: artistId(o?.artistId), name: str(o?.name, 200), storefront: /^[a-z]{2}$/.test(str(o?.storefront, 2)) ? str(o.storefront, 2) : 'us',
    force: o?.force === true, q: str(o?.q, 200),
  }));
  handle('wordmarks:save', async (id) => { try { return { ok: true, check: await wordmarks.save(artistId(id)) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } });
  handle('wordmarks:validate', async (id, ok) => { try { return { ok: true, check: await wordmarks.validate(artistId(id), ok === true) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } });
  handle('wordmarks:remove', (id) => wordmarks.remove(artistId(id)));
  handle('wordmarks:clearHistory', () => wordmarks.clearHistory());
  handle('wordmarks:scan', (names) => wordmarks.scan(arr(names, 400).map((n) => str(n, 200))));
  handle('wordmarks:cancelScan', () => wordmarks.cancelScan());
  handle('wordmarks:auto', (name, o) => wordmarks.auto(str(name, 200), { titles: arr(o?.titles, 6).map((t) => str(t, 200)) }));

  // Sauvegarde / restauration de toutes les données (backup.js). Le renderer joint ses réglages (localStorage waver:*).
  const today = () => new Date().toISOString().slice(0, 10);
  const backupFilter = [{ name: mt('Sauvegarde Waver'), extensions: [EXT, OLD_EXT] }];
  handle('data:backup', async (local) => {
    const r = await dialog.showSaveDialog(getWindow(), { title: mt('Sauvegarder mes données'), defaultPath: path.join(app.getPath('documents'), `Waver-sauvegarde-${today()}.waverbackup`), filters: backupFilter });
    if (r.canceled || !r.filePath) return { canceled: true };
    try { return { ok: true, path: r.filePath, ...(await backup.write(r.filePath, local)) }; } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });
  handle('data:restore', async (local) => {
    const r = await pick('documents', { title: mt('Restaurer une sauvegarde'), properties: ['openFile'], filters: backupFilter });
    if (r.canceled || !r.filePaths?.[0]) return { canceled: true };
    let st;
    try { st = await backup.stage(r.filePaths[0], local); } catch (e) { return { ok: false, error: String(e.message || e) }; }
    // redémarrage : la restauration s'applique avant le chargement des données
    setTimeout(() => { app.relaunch({ args: process.argv.slice(1).filter((a) => a !== '--minimized') }); life.quit(); }, 900);
    return { ok: true, ...st };
  });
  handle('data:pendingLocal', () => backup.takeLocal());

  // ---- Images à partager (carte de paroles, bilan) : dessinées par l'interface, en PNG ----
  const png = (v) => {
    const b = v instanceof Uint8Array ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : null;
    if (!b || b.length < 100 || b.length > 40e6 || b.readUInt32BE(0) !== 0x89504e47) throw new Error('image refusée');
    return b;
  };
  handle('image:copy', async (bytes) => { await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png(bytes)], { type: 'image/png' }) })]); return true; });
  handle('image:save', async (name, bytes) => {
    const b = png(bytes), file = str(name, 120).replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim() || 'Waver';
    const r = await dialog.showSaveDialog(getWindow(), { title: mt('Enregistrer l’image'), defaultPath: path.join(app.getPath('pictures'), `${file}.png`), filters: [{ name: 'PNG', extensions: ['png'] }] });
    if (r.canceled || !r.filePath) return { canceled: true };
    try { await fsp.writeFile(r.filePath, b); return { ok: true }; } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  // ---- Mises à jour ----
  handle('update:state', () => updater?.state || null);
  handle('update:check', () => updater?.check() || null);
  handle('update:install', () => !!updater?.installNow());
}
