// Waver — démarrage de l'interface.
//   core/      utilitaires (DOM, couleurs, préférences, événements)
//   engine/    moteur audio (decks, chaîne DSP, égaliseur) — indépendant de l'interface
//   playback/  file de lecture et contrôleur (enchaînement, radio, session, historique)
//   state/     bibliothèque, collection, réglages côté interface
//   ui/        composants (icônes, listes, menus, modales, curseurs)
//   shell/     cadre de l'application (barre latérale, lecteur, panneau, plein écran)
//   views/     pages
import { $, debounce, coverUrl } from './core/dom.js';
import { tr, translateStatic, getLang } from './core/i18n.js';
import { ctx } from './context.js';
import { markStarted } from './core/start.js';
import { warmUp } from './core/warm.js';
import { LibraryStore } from './state/library.js';
import { CollectionStore } from './state/collection.js';
import { settings } from './state/settings.js';
import { Player } from './playback/player.js';
import { Router } from './router.js';
import { hydrateIcons } from './ui/icons.js';
import { toast } from './ui/overlays.js';
import { TrackList } from './ui/tracklist.js';
import { createActions } from './shell/actions.js';
import { initSidebar } from './shell/sidebar.js';
import { initDock } from './shell/dock.js';
import { initPanel } from './shell/panel.js';
import { initStage } from './shell/stage.js';
import { initEqPop } from './shell/eq-pop.js';
import { initInput } from './shell/input.js';
import { initPalette } from './shell/palette.js';
import { createLyrics } from './shell/lyrics-service.js';
import { initDiscord } from './shell/discord.js';
import { initUpdater } from './shell/updater.js';
import { wallTone, wallHue } from './shell/wall-tone.js';
import { renderHome } from './views/home.js';
import { renderSearch, rememberQuery, playBestOnline, bestOnline, getScope, setScope } from './views/search.js';
import { renderExplore, renderCategory } from './views/explore.js';
import { initMini } from './shell/mini.js';
import { renderLibrary, renderAlbum, renderPlaylist, renderLiked, renderRecent, renderLocal, renderEssentials, renderForgotten } from './views/collection.js';
import { renderArtist } from './views/artist.js';
import { renderRelease, playRelease } from './views/release.js';
import { renderShared } from './views/shared.js';
import { initLinks, openLink } from './shell/links.js';
import { renderMix } from './views/mix.js';
import { recommend } from './state/recommend.js';
import { openArtistFrom, soundCloudUser } from './ui/artists.js';
import { renderImport } from './views/import.js';
import { renderSelection, playSelection } from './views/selection.js';
import { imports } from './state/imports.js';
import { taste } from './state/taste.js';
import { renderSound } from './views/sound.js';
import { renderSettings, openSettings, warmSettings } from './views/settings.js';
import { renderRecap } from './views/recap.js';
import { renderStats } from './views/stats.js';
import { renderWordmarks } from './views/wordmarks.js';
import { setWordmarkIndex } from './ui/wordmark.js';
import { initWordmarkAuto } from './shell/wordmark-auto.js';
import { initWhatsNew } from './shell/whats-new.js';
import { initNowBars } from './ui/now-bars.js';

const api = window.waver;
api.app.setLang?.(getLang()); // boîtes de dialogue et réponses de YouTube Music dans la langue de Waver
const view = $('#view');

// ---------- assemblage ----------
const lib = new LibraryStore();
const col = new CollectionStore(api.collection, lib, (tracks) => api.library.saveTracks(tracks));
const player = new Player({ getTrack: lib.get, hasTrack: lib.has });
const router = new Router(view, {
  home: renderHome, search: renderSearch, explore: renderExplore, category: renderCategory, library: renderLibrary, album: renderAlbum, artist: renderArtist,
  playlist: renderPlaylist, liked: renderLiked, recent: renderRecent, local: renderLocal, essentials: renderEssentials, forgotten: renderForgotten, release: renderRelease, shared: renderShared, mix: renderMix, selection: renderSelection,
  import: renderImport, sound: renderSound, settings: renderSettings, wordmarks: renderWordmarks, recap: renderRecap, stats: renderStats,
});
Object.assign(ctx, { api, lib, col, player, router, settings, page: { ids: [] } });
router.modalRoutes = { settings: (pane) => openSettings(pane || undefined) };
ctx.actions = createActions();
// logos d'artistes : index local reçu du processus principal, puis ses mises à jour (aucune requête au changement de
// morceau ; la page « Logos d'artistes » et les en-têtes s'abonnent à ctx.wmListeners)
ctx.wmListeners = new Set();
const onWordmarks = (snap) => {
  if (!snap || !Array.isArray(snap.items)) return;
  ctx.wmSnap = snap;
  setWordmarkIndex(snap);
  ctx.wmListeners.forEach((f) => { try { f(snap); } catch (e) { console.error('[wordmarks]', e); } });
};
api.wordmarks.onUpdated(onWordmarks);
api.wordmarks.list().then(onWordmarks, (e) => console.error('[wordmarks] index', e));
initWordmarkAuto();

translateStatic();
hydrateIcons();
if (navigator.userAgent.includes('Mac')) document.body.classList.add('mac');

// ---------- réglages d'apparence ----------
function applySettings() {
  const r = document.documentElement;
  r.dataset.density = settings.get('density');
  r.style.setProperty('--stage-blur', `${settings.get('stageBlur')}px`);
  document.body.classList.toggle('lyrics-focus', !!settings.get('lyricsFocus'));
  r.style.setProperty('--lyrics-size', `${settings.get('lyricsSize')}px`);
  document.body.classList.toggle('reduce-motion', !!settings.get('reduceMotion'));
  // fond d'écran : image floutée derrière l'appli
  const wall = settings.get('wall');
  document.body.classList.toggle('has-wall', !!wall);
  if (wall) {
    r.style.setProperty('--wall-img', `url("${coverUrl(wall)}")`);
    r.style.setProperty('--wall-glass', (1 - settings.get('wallGlass') / 100).toFixed(2));
    r.style.setProperty('--wall-blur', `${settings.get('wallBlur')}px`);
    r.style.setProperty('--wall-dim', (settings.get('wallDim') / 100).toFixed(2));
  }
  updateWallTone();
  updateCoverSync();
}
// Icônes posées sur le fond d'écran : blanches, ou noires si le fond visible derrière elles est clair
let toneSeq = 0;
async function updateWallTone() {
  const wall = settings.get('wall'), b = document.body, my = ++toneSeq;
  const clear = () => { delete b.dataset.wallLeft; delete b.dataset.wallRight; };
  if (!wall) return clear();
  const bgRgb = getComputedStyle(document.documentElement).getPropertyValue('--bg-rgb').trim().split(/\s+/).map(Number);
  try {
    const t = await wallTone(coverUrl(wall), {
      glass: 1 - settings.get('wallGlass') / 100, dim: settings.get('wallDim') / 100, blur: settings.get('wallBlur'), bgRgb,
    });
    if (my !== toneSeq) return;
    b.dataset.wallLeft = t.left;
    b.dataset.wallRight = t.right;
  } catch { if (my === toneSeq) clear(); }
}
window.addEventListener('resize', debounce(updateWallTone, 250));
// Pochettes aux couleurs du fond : teinte dominante du fond d'écran → --sync-h / --sync-s (styles/artwork.css)
let syncSeq = 0;
async function updateCoverSync() {
  const wall = settings.get('wall'), on = !!(wall && settings.get('wallSync')), r = document.documentElement, my = ++syncSeq;
  if (!on) { document.body.classList.remove('cover-sync'); return; }
  try {
    const { h, s } = await wallHue(coverUrl(wall));
    if (my !== syncSeq) return;
    r.style.setProperty('--sync-h', h);
    // un fond presque gris donne des pochettes sobres, un fond très coloré des pochettes franches
    r.style.setProperty('--sync-s', Math.max(0.12, Math.min(1, s * 1.6)).toFixed(2));
    document.body.classList.add('cover-sync');
  } catch { if (my === syncSeq) document.body.classList.remove('cover-sync'); }
}
// la croix réduit Waver : réglage transmis au processus principal, qui décide à la fermeture
const pushLifecycle = () => api.app.configure?.({ closeMinimizes: !!settings.get('closeMinimizes') });
pushLifecycle();
settings.on('change', (k) => {
  applySettings();
  if (k === 'closeMinimizes' || k === '*') pushLifecycle();
  if (k === 'density' || k === '*') router.refresh();
});
applySettings();

// ---------- shell ----------
const lyrics = createLyrics();
const stage = initStage({ lyrics });
initEqPop();
const panel = initPanel({ lyrics, onTab: () => queueMicrotask(startLoop) });
const mini = initMini();
const dock = initDock({ toggleStage: () => stage.toggle(), togglePanel: (t) => panel.toggle(t), toggleMini: () => mini.toggle() });
// halos des en-têtes (pochette floutée et ses couleurs) : peints dès qu'une page les pose
initSidebar();
ctx.discord = initDiscord();
ctx.updater = initUpdater();
initWhatsNew();
const takeLink = initLinks({ stage });

// ---------- recherche ----------
const search = $('#search');
// le champ n'existe qu'en haut de la page Recherche : on y va d'abord, puis on le sélectionne
function focusSearch() {
  if (router.route.name !== 'search') router.go('search', null);
  requestAnimationFrame(() => { search.focus(); search.select(); });
}
ctx.actions.search = (q) => { search.value = q; runSearch(q, true); };
function runSearch(q, push = false) {
  q = q.trim();
  if (openLink(q)) { search.value = ''; return; } // lien de Waver collé dans la recherche
  if (router.route.name === 'search' && !push) { router.route.arg = q; router.refresh(); }
  else router.go('search', q);
}
search.addEventListener('input', debounce(() => runSearch(search.value), 90));
search.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { search.value = ''; search.blur(); runSearch(''); }
  if (e.key === 'Enter') {
    const q = search.value.trim();
    rememberQuery(q);
    if (bestOnline()) playBestOnline();
    else if (ctx.page.ids.length) player.playList(ctx.page.ids, 0, ctx.page.context);
  }
});
// barre transparente en haut de page, verre dès que les résultats passent dessous (voir .search-bar.stuck)
const searchBar = $('#searchBar');
const syncSearchBar = () => searchBar.classList.toggle('stuck', view.scrollTop > 4);
view.addEventListener('scroll', syncSearchBar, { passive: true });
router.on('change', () => requestAnimationFrame(syncSearchBar));
router.on('change', (r) => {
  if (document.activeElement === search || router.quiet) return;
  search.value = r.name === 'search' ? r.arg || '' : '';
  if (r.name === 'search' && !r.arg) requestAnimationFrame(() => search.focus());
});
// portée : « En ligne », « SoundCloud » ou « Ta bibliothèque »
const scopeBox = $('#searchScope');
const markScope = () => scopeBox.querySelectorAll('[data-scope]').forEach((b) => b.classList.toggle('on', b.dataset.scope === getScope()));
scopeBox.addEventListener('click', (e) => {
  const b = e.target.closest('[data-scope]');
  if (!b || b.dataset.scope === getScope()) return;
  setScope(b.dataset.scope);
  markScope();
  if (router.route.name === 'search') router.refresh();
});
markScope();
ctx.actions.refreshHome = () => { router.go('home'); };

initInput({ stage, panel, focusSearch, palette: initPalette({ stage, panel, mini, lyrics }) });

// ---------- actions déclenchées par les pages (attributs data-*) ----------
view.addEventListener('click', (e) => {
  // nom d'un artiste (accueil, recherche, en-têtes…) : son profil, avant toute autre action de la ligne
  // (les listes de titres gèrent leurs propres liens)
  const ar = e.target.closest('[data-artist]');
  if (ar && !e.target.closest('.tlist')) { e.preventDefault(); e.stopImmediatePropagation(); return openArtistFrom(ar); }
  // flèches des étagères horizontales : défilement d'une page de cartes
  const sh = e.target.closest('[data-shelf]');
  if (sh) {
    const shelf = sh.closest('.section-head')?.parentElement.querySelector('.shelf');
    if (shelf) shelf.scrollBy({ left: Math.sign(+sh.dataset.shelf) * shelf.clientWidth, behavior: settings.get('reduceMotion') ? 'auto' : 'smooth' });
    return;
  }
  const g = e.target.closest('[data-go]');
  const playAlbum = e.target.closest('[data-play-album]');
  const playRel = e.target.closest('[data-play-release]');
  if (playRel) { e.stopImmediatePropagation(); return playRelease(playRel.dataset.playRelease); }
  const playSel = e.target.closest('[data-play-sel]');
  if (playSel) { e.stopImmediatePropagation(); return playSelection(playSel.dataset.playSel, playSel); }
  if (playAlbum) {
    e.stopPropagation();
    const al = lib.albumByKey.get(playAlbum.dataset.playAlbum);
    if (al) player.playList(al.ids, 0, { type: 'album', id: al.key, label: al.name });
    return;
  }
  if (g) return router.go(g.dataset.go, g.dataset.arg ?? null);
  const act = e.target.closest('[data-action]')?.dataset.action;
  if (!act) return;
  const { ids, context } = ctx.page;
  if (act === 'play-all') player.playList(ids, 0, context);
  else if (act === 'shuffle-all') ctx.actions.shuffleList(ids.length ? ids : [...lib.saved], context);
  else if (act === 'add-folder') ctx.actions.addFolders();
  else if (act === 'add-files') ctx.actions.addFiles();
  else if (act === 'open-stage') { if (!player.playing) player.play(); stage.open(); }
});

// ---------- lecteur ----------
player.radio = async (seed, exclude) => {
  const items = await api.recommend.next({ providerId: seed.providerId || seed.videoId, title: seed.title, artist: seed.artist });
  const recent = new Set(col.recentIds(40));
  const fresh = (items || []).filter((t) => !exclude.has(t.id) && !recent.has(t.id));
  const list = fresh.length >= 5 ? fresh : (items || []).filter((t) => !exclude.has(t.id));
  lib.addTransient(list);
  if (list[0]) api.stream.prefetch(list[0].id);
  return list.map((t) => t.id);
};
player.onListen = (l) => col.recordListen(l);
// passé dans les premières secondes : pas une écoute (rien dans l'historique), mais Waver en tient compte
player.onSkip = (t) => api.recommend.skip({ title: t.title, artist: t.artist }).catch(() => {});
// EQ automatique : le genre d'un titre sans genre dans ses tags vient du catalogue en ligne (main/providers/genres.js)
player.genreOf = (t) => api.genre.get({ title: t.title, artist: t.artist });
player.refreshAutoEq();
// titre qui ne se lance pas : la vraie raison quand YouTube ou SoundCloud la donne
player.on('error', async (t) => {
  const why = t?.stream ? await api.stream.why(t.id).catch(() => '') : '';
  const title = t?.title, onSoundCloud = !!soundCloudUser(t);
  toast(!title ? tr('Lecture impossible')
    : why === 'locked' ? tr('« {title} » : protégé (DRM) ou réservé aux abonnés SoundCloud', { title })
    : onSoundCloud && why === 'region' ? tr('« {title} » : bloqué dans ton pays par SoundCloud', { title })
    : onSoundCloud && why === 'gone' ? tr('« {title} » : indisponible sur SoundCloud', { title })
    : why === 'age' ? tr('« {title} » : réservé aux adultes par YouTube', { title })
      : why === 'region' ? tr('« {title} » : bloqué dans ton pays par YouTube', { title })
        : why === 'gone' ? tr('« {title} » : indisponible sur YouTube', { title })
          : tr('Lecture impossible : « {title} »', { title }), { icon: 'warning' });
});
// Préchargement des flux : le service traite d'abord la dernière demande, on envoie donc du plus lointain
// au plus proche (le titre suivant est prêt en premier).
const prefetchIds = (ids) => { for (const id of [...ids].reverse()) if (id && lib.get(id)?.stream) api.stream.prefetch(id); };
player.on('track', () => {
  // titres suivants (on passe vite au suivant) + le précédent (retour en arrière)
  const q = player.queue, i = q.index;
  prefetchIds([q.ids[i + 1], q.ids[i + 2], q.ids[i + 3], i > 0 ? q.ids[i - 1] : null]);
});
// une playlist / un album ouvert : ses premiers titres (URL + début du flux) sont prêts avant même le clic sur « Lire »
router.on('change', () => setTimeout(() => {
  const ids = ctx.page?.ids || [];
  if (ids.length && ['playlist', 'album', 'liked', 'recent', 'artist', 'release', 'mix', 'selection'].includes(router.route.name)) prefetchIds(ids.slice(0, 4));
}, 250));
let rowsRaf = 0;
const refreshRows = () => { if (!rowsRaf) rowsRaf = requestAnimationFrame(() => { rowsRaf = 0; TrackList.refreshAll(); }); };
player.on('track', refreshRows);
player.on('state', refreshRows);
col.on('likes', refreshRows);

// Boucle d'affichage : seulement quand quelque chose doit bouger à chaque image (plein écran, paroles du panneau
// pendant la lecture). Sinon l'écran du lecteur suit « tick » (timeupdate, ~4 fois par seconde) : on ne redessine
// pas la fenêtre 60 fois par seconde pour une barre de progression qui avance d'un pixel toutes les secondes.
let raf = 0, lastQuarter = -1;
const wantFrames = () => stage.isOpen() || (player.playing && panel.wantsFrames());
function frame() {
  const t = player.time, q = Math.floor(t * 4);
  if (q !== lastQuarter) { lastQuarter = q; dock.updateTime(); }
  stage.frame(t);
  panel.frame(t);
  raf = wantFrames() ? requestAnimationFrame(frame) : 0;
}
function startLoop() { if (!raf && wantFrames()) raf = requestAnimationFrame(frame); }
player.on('state', startLoop);
player.on('tick', () => { if (!raf) dock.updateTime(); });
// plein écran, panneau ouvert ou fermé (classes de body) : la boucle repart si elle est utile
new MutationObserver(startLoop).observe(document.body, { attributeFilter: ['class'] });
// Waver en arrière-plan (fenêtre sans le focus, réduite ou cachée) : les animations décoratives en boucle
// s'arrêtent (base.css : body.app-idle), la musique et le lecteur continuent
const syncIdle = () => document.body.classList.toggle('app-idle', document.hidden || !document.hasFocus());
initNowBars(player); // indicateur « en lecture » des listes
// Image introuvable (hors connexion, pochette retirée) : son cadre reste, sans l'icône d'image cassée. Retentée au retour
// de la connexion.
document.addEventListener('error', (e) => { if (e.target instanceof HTMLImageElement) e.target.classList.add('img-out'); }, true);
document.addEventListener('load', (e) => { if (e.target instanceof HTMLImageElement) e.target.classList.remove('img-out'); }, true);
window.addEventListener('online', () => document.querySelectorAll('img.img-out').forEach((i) => { i.src = i.src; })); // eslint-disable-line no-self-assign
window.addEventListener('focus', syncIdle);
window.addEventListener('blur', syncIdle);
document.addEventListener('visibilitychange', syncIdle);
syncIdle();
player.on('time', () => { dock.updateTime(); stage.frame(player.time); panel.frame(player.time); });

// ---------- données ----------
const refreshForData = debounce(() => {
  // (les coups de cœur se mettent à jour eux-mêmes : views/collection.js)
  if (['library', 'album', 'artist', 'local', 'playlist', 'recent', 'essentials', 'forgotten', 'home', 'release', 'mix', 'category'].includes(router.route.name)) router.refresh();
}, 120);
lib.on('change', () => { player.syncLibrary(); refreshForData(); });
col.on('playlists', () => { if (router.route.name === 'playlist') refreshForData(); });

api.library.onUpdated((snap) => lib.setSnapshot(snap));
api.library.onProgress(({ done, total }) => ctx.actions.setStatus(done < total ? tr('Analyse {done} / {total}', { done, total }) : ''));
api.library.onDownloadProgress((p) => ctx.actions.setStatus(p.state === 'downloading' ? tr('Téléchargement {n} %', { n: Math.round(p.percent) }) : ''));
// recommandations du jour : calculées en tâche de fond par le processus principal
api.recommend.onUpdated((d) => recommend.set(d));
api.stream.setQuality(player.cfg.quality);

async function boot() {
  lib.setSnapshot(await api.library.get());
  await col.load();
  imports.init();
  taste.load();
  recommend.load();
  player.restoreSession();
  router.render();
  takeLink();
  document.body.classList.add('ready');
  markStarted();
  warmUp([() => stage.warm(), warmSettings]);
}
boot();
