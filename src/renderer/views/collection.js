// Vues de collection : bibliothèque (titres / albums / artistes), album, playlist,
// coups de cœur, historique, fichiers locaux.
import { esc, plural, fmtTotal, norm, cmp, cardSize } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon } from '../ui/icons.js';
import { art, mosaic, albumCard, artistCard, hero, listMeta, playActions, linkBtn, sectionHead, pageHead, emptyState, qualityBadge } from '../ui/media.js';
import { collectionArt } from '../ui/mix-cover.js';
import { forgottenArt, paintSelections } from '../ui/selection-art.js';
import { TrackList } from '../ui/tracklist.js';
import { confirmBox, openMenuAt } from '../ui/overlays.js';
import { recapOpen } from '../state/recap.js';
import { taste, ago } from '../state/taste.js';
import { shareAlbum, sharePlaylist } from '../shell/links.js';
import { setPage, listen, combine } from './common.js';

const TABS = { tracks: tr('Titres'), albums: tr('Albums'), artists: tr('Artistes'), following: tr('Artistes suivis') };

// ---- Menu « Trier par » + mode d'affichage (image des réglages de liste) ----
// 'custom' = ordre naturel de la liste (ordre de la playlist, pistes de l'album, historique…).
const SORT_OPTS = [
  ['custom', tr('Tri personnalisé')],
  ['title', tr('Titre')],
  ['artist', tr('Artiste')],
  ['album', tr('Album')],
  ['recent', tr('Ajoutés récemment')],
  ['year', tr('Date de sortie')],
  ['duration', tr('Durée')],
];
const sortLabel = (k) => (SORT_OPTS.find(([x]) => x === k) || SORT_OPTS[0])[1];

// Tri mémorisé par liste : la bibliothèque et les fichiers locaux gardent la clé historique « sort » ;
// les autres listes utilisent un dictionnaire { type: mode } (vide = ordre naturel).
function getSort(type) {
  if (type === 'library' || type === 'local') return ctx.settings.get('sort');
  return (ctx.settings.get('listSort') || {})[type] || 'custom';
}
function setSort(type, mode) {
  if (type === 'library' || type === 'local') ctx.settings.set('sort', mode);
  else ctx.settings.set('listSort', { ...(ctx.settings.get('listSort') || {}), [type]: mode });
  ctx.router.refresh();
}
// Renvoie les ids triés selon le mode choisi ; 'custom' garde l'ordre d'origine.
function applySort(ids, type) {
  const mode = getSort(type);
  if (!mode || mode === 'custom') return ids;
  const tracks = ids.map((id) => ctx.lib.get(id)).filter(Boolean);
  return tracks.length === ids.length ? ctx.lib.sorted(mode, tracks) : ids;
}
// Bouton « Trier » (affiche le tri courant) à poser dans une .toolbar.
function sortBtn(type, { custom = true } = {}) {
  return `<button class="btn ghost sort-btn" data-sortmenu="${type}" data-custom="${custom ? 1 : 0}" title="${tr('Trier par')}">${icon('sliders')}<span>${esc(sortLabel(getSort(type)))}</span></button>`;
}
function openSortMenu(btn, e) {
  const type = btn.dataset.sortmenu;
  const allowCustom = btn.dataset.custom === '1';
  const cur = getSort(type);
  const dens = ctx.settings.get('density');
  const items = [{ label: tr('Trier par') }];
  for (const [k, v] of SORT_OPTS) {
    if (k === 'custom' && !allowCustom) continue;
    items.push({ text: v, checked: cur === k, run: () => setSort(type, k) });
  }
  items.push('-', { label: tr('Mode d’affichage') },
    { text: tr('Liste'), checked: dens !== 'compact', run: () => ctx.settings.set('density', 'comfort') },
    { text: tr('Compact'), checked: dens === 'compact', run: () => ctx.settings.set('density', 'compact') });
  openMenuAt(btn, items, e);
}
// Un seul écouteur délégué pour tous les boutons de tri des vues de collection.
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-sortmenu]');
  if (b) openSortMenu(b, e);
});

function libraryEmpty() {
  return emptyState({
    ic: 'library', title: tr('Ta bibliothèque est vide'),
    text: tr('Ajoute un dossier de musique, importe une playlist, ou garde des titres depuis la recherche avec +.'),
    actions: `<button class="btn" data-action="add-folder">${icon('folder')}${tr('Ajouter un dossier')}</button><button class="btn" data-action="add-files">${icon('plus')}${tr('Ajouter des fichiers')}</button><button class="btn" data-go="import">${icon('import')}${tr('Importer')}</button>`,
  });
}

// Carte d'une playlist (rangée « Playlists » de la bibliothèque) : son image, sinon les pochettes de ses titres
function playlistCard(p) {
  return `<article class="card" data-go="playlist" data-arg="${esc(p.id)}">
    <div class="card-art">${p.cover ? art(p.cover, { name: p.name, size: cardSize() }) : mosaic(ctx.col.playlistCovers(p), p.name)}</div>
    <div class="card-title">${esc(p.name)}</div>
    <div class="card-sub">${plural(p.ids.length, 'titre', 'titres')}</div></article>`;
}

// Artistes suivis (state/taste.js), par nom ou par activité récente : la dernière écoute, sinon le jour où on l'a suivi
const followCard = (a, played) => `<article class="card artist" data-artist="${esc(a.name)}"${a.id ? ` data-artist-id="${esc(a.id)}"` : ''}>
    <div class="card-art round">${art(a.image || ctx.lib.artistByName.get(a.name)?.cover, { name: a.name, round: true, size: cardSize() })}</div>
    <div class="card-title">${esc(a.name)}</div><div class="card-sub">${played ? tr('Écouté {when}', { when: ago(played) }) : tr('artiste::Suivi {when}', { when: ago(a.at) })}</div></article>`;
const followSort = () => (ctx.settings.get('listSort') || {}).following || 'recent';
function followed(sort) {
  const seen = taste.lastPlayed(), played = (a) => seen.get(norm(a.name).trim()) || 0;
  return [...taste.follows].sort((a, b) => (sort === 'name' ? cmp(a.name, b.name) : Math.max(played(b), b.at) - Math.max(played(a), a.at))).map((a) => followCard(a, played(a)));
}
function renderFollowing(view) {
  setPage([]);
  const draw = () => {
    const sort = followSort(), list = followed(sort);
    const seg = `<div class="seg" role="group" aria-label="${tr('Trier par')}"><button data-follow-sort="recent" class="${sort === 'recent' ? 'on' : ''}">${tr('Activité récente')}</button><button data-follow-sort="name" class="${sort === 'name' ? 'on' : ''}">${tr('Ordre alphabétique')}</button></div>`;
    view.innerHTML = pageHead(TABS.following, { sub: list.length ? plural(list.length, 'artiste', 'artistes') : '', extra: list.length > 1 ? seg : '' })
      + (list.length ? `<div class="grid">${list.join('')}</div>` : emptyState({ ic: 'user', title: tr('Tu ne suis aucun artiste'), text: tr('Le bouton « Suivre », sur la page d’un artiste, l’ajoute ici.') }));
  };
  draw();
  return combine(taste.on('change', draw), listen(view, 'click', (e) => {
    const b = e.target.closest('[data-follow-sort]');
    if (b) { ctx.settings.set('listSort', { ...(ctx.settings.get('listSort') || {}), following: b.dataset.followSort }); draw(); }
  }));
}

// Accueil de la bibliothèque (façon Apple Music) : des rangées plutôt qu'une longue liste de titres. Ajouts récents,
// playlists, artistes, albums ; Lire / Aléatoire jouent toute la bibliothèque, et la liste complète des titres reste à
// un clic (« Tous les titres »)
function renderLibraryHome(view) {
  const { lib, col } = ctx;
  setPage(lib.tracks.map((t) => t.id), { type: 'library', label: tr('Ta bibliothèque') });
  const head = pageHead(tr('Bibliothèque'), { sub: lib.tracks.length ? plural(lib.tracks.length, 'titre', 'titres') : '' });
  if (!lib.tracks.length && !col.playlists.length && !taste.follows.length) { view.innerHTML = head + libraryEmpty(); return; }
  const shelf = (title, items, card, go = {}) => (items.length
    ? `<section>${sectionHead(title, '', { ...go, scroll: items.length > 5 })}<div class="shelf">${items.map(card).join('')}</div></section>` : '');
  const recent = [...lib.albums].sort((a, b) => (b.added || 0) - (a.added || 0)).slice(0, 18);
  const artists = [...lib.artists].sort((a, b) => b.ids.length - a.ids.length).slice(0, 18);
  const albums = [...lib.albums].sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { sensitivity: 'base' })).slice(0, 18);
  const all = `<button class="btn" data-go="library" data-arg="tracks">${icon('list')}${tr('Tous les titres')}</button>`;
  view.innerHTML = head
    + (lib.tracks.length ? `<div class="toolbar">${playActions(all)}</div>` : '')
    + shelf(tr('Ajouts récents'), recent, albumCard, { go: 'library', arg: 'albums' })
    + shelf(tr('Playlists'), col.playlists, playlistCard)
    + shelf(TABS.following, followed('recent').slice(0, 18), (c) => c, { go: 'library', arg: 'following' })
    + shelf(tr('Tes artistes'), artists, artistCard, { go: 'library', arg: 'artists' })
    + shelf(tr('Albums'), albums, albumCard, { go: 'library', arg: 'albums' });
}

export function renderLibrary(view, tab) {
  const { lib } = ctx;
  // sans onglet : l'accueil de la bibliothèque ; « tracks », « albums », « artists » : les listes complètes
  if (!TABS[tab]) return renderLibraryHome(view);
  if (tab === 'following') return renderFollowing(view);
  const count = { tracks: plural(lib.tracks.length, 'titre', 'titres'), albums: plural(lib.albums.length, 'album', 'albums'), artists: plural(lib.artists.length, 'artiste', 'artistes') }[tab];
  const head = pageHead(TABS[tab], { sub: lib.tracks.length ? count : '' });
  if (!lib.tracks.length) { setPage([]); view.innerHTML = head + libraryEmpty(); return; }

  if (tab === 'albums') { setPage([]); view.innerHTML = head + `<div class="grid">${lib.albums.map(albumCard).join('')}</div>`; return; }
  if (tab === 'artists') { setPage([]); view.innerHTML = head + `<div class="grid">${lib.artists.map(artistCard).join('')}</div>`; return; }

  const sort = getSort('library');
  const ids = sort === 'custom' ? lib.tracks.map((t) => t.id) : lib.sorted(sort);
  setPage(ids, { type: 'library', label: tr('Ta bibliothèque') });
  view.innerHTML = pageHead(tr('Titres'), { sub: listMeta(lib, ids) })
    + `<div class="toolbar">${playActions()}${sortBtn('library')}</div>
    <div id="tl"></div>`;
  new TrackList(view.querySelector('#tl'), ids, { context: ctx.page.context });
}

export function renderAlbum(view, key) {
  const al = ctx.lib.albumByKey.get(key);
  if (!al) return ctx.router.go('library', 'albums', { replace: true });
  const context = { type: 'album', id: key, label: al.name };
  const ids = applySort(al.ids, 'album');
  setPage(ids, context);
  const first = ctx.lib.get(al.ids[0]);
  // titres ajoutés depuis un album en ligne : la bibliothèque n'a que ceux-là, sa page en ligne les a tous
  const online = al.ids.map((x) => ctx.lib.get(x)?.albumId).find(Boolean);
  view.innerHTML = hero({
    type: al.stream ? tr('Album · en ligne') : tr('Album'), title: al.name, artHtml: art(al.cover, { name: al.name }), glow: al.cover,
    meta: `<a data-go="artist" data-arg="${esc(al.artist)}">${esc(al.artist)}</a><span>${al.year ? `${al.year} · ` : ''}${listMeta(ctx.lib, al.ids)}</span>${qualityBadge(first)}`,
    actions: playActions(online ? `<button class="btn ghost" data-go="release" data-arg="${esc(online)}">${icon('disc')}${tr('Album complet')}</button>${linkBtn()}` : '') + sortBtn('album'),
  }) + '<div id="tl"></div>';
  new TrackList(view.querySelector('#tl'), ids, { numbering: 'track', thumbs: false, album: false, context });
  return listen(view, 'click', (e) => {
    if (e.target.closest('[data-link]')) shareAlbum({ id: online, title: al.name, artist: al.artist, tracks: al.ids.map(ctx.lib.get) });
  });
}

export function renderPlaylist(view, id) {
  const pl = ctx.col.playlist(id);
  if (!pl) return ctx.router.go('home', null, { replace: true });
  const ids = applySort(pl.ids.filter(ctx.lib.has), 'playlist');
  const context = { type: 'playlist', id, label: pl.name };
  setPage(ids, context);
  const covers = ctx.col.playlistCovers(pl);
  view.innerHTML = hero({
    type: tr('Playlist'), title: pl.name,
    // image choisie par l'utilisateur : elle seule, en grand (pas la carte « Playlist » avec le nom)
    artHtml: `${pl.cover ? art(pl.cover, { name: pl.name }) : mosaic(covers, pl.name)}<button class="art-edit" data-pl-edit title="${tr('Modifier')}">${icon('edit')}${tr('Modifier')}</button>`,
    meta: ids.length ? listMeta(ctx.lib, ids) : tr('Vide'),
    actions: (ids.length ? playActions(linkBtn()) : '') + `<button class="icon-btn outline" data-pl-more title="${tr('Plus d’options')}">${icon('more')}</button>` + (ids.length ? sortBtn('playlist') : ''),
  }) + (ids.length ? '<div id="tl"></div>' : emptyState({ ic: 'list', title: tr('Playlist vide'), text: tr('Clic droit sur un titre, puis « Ajouter à une playlist ». Tu peux aussi glisser des titres sur son nom dans la barre latérale.') }));
  if (ids.length) new TrackList(view.querySelector('#tl'), ids, { playlistId: id, context });
  return listen(view, 'click', (e) => {
    if (e.target.closest('[data-pl-edit]')) return ctx.actions.renamePlaylist(pl);
    if (e.target.closest('[data-link]')) return sharePlaylist(pl);
    if (e.target.closest('[data-pl-more]')) ctx.actions.playlistMenu(e, pl);
  });
}

// La page suit les coups de cœur sans se refaire : la liste ajoute ou retire sa ligne, le compte change, la lecture et
// le défilement ne bougent pas (la file du lecteur est une copie). Elle n'est redessinée que pour passer de vide à
// remplie, et inversement.
export function renderLiked(view) {
  const context = { type: 'liked', label: tr('Coups de cœur') };
  const current = () => applySort(ctx.col.likedIds(), 'liked');
  let list = null;
  function draw(ids) {
    list?.destroy();
    view.innerHTML = hero({
      type: tr('Collection'), title: tr('Coups de cœur'), artHtml: collectionArt('liked'),
      meta: ids.length ? `<span data-liked-meta>${listMeta(ctx.lib, ids)}</span>` : '', actions: ids.length ? playActions() + sortBtn('liked') : '',
    }) + (ids.length ? '<div id="tl"></div>' : emptyState({ ic: 'heart', title: tr('Aucun coup de cœur'), text: tr('Le cœur, à côté de chaque titre, l’ajoute ici.') }));
    list = ids.length ? new TrackList(view.querySelector('#tl'), ids, { context }) : null;
  }
  function update(fresh) {
    const ids = current();
    setPage(ids, context);
    if (!list || !ids.length) return draw(ids);
    list.setIds(ids, { fresh });
    view.querySelector('[data-liked-meta]').innerHTML = listMeta(ctx.lib, ids);
  }
  const ids = current();
  setPage(ids, context);
  draw(ids);
  return combine(ctx.col.on('likes', () => update(false)), ctx.lib.on('change', () => update(true)));
}

export function renderRecent(view) {
  const ids = applySort(ctx.col.recentIds(), 'recent');
  const context = { type: 'recent', label: tr('Historique') };
  setPage(ids, context);
  const s = ctx.col.stats(30);
  view.innerHTML = hero({
    type: tr('Collection'), title: tr('Historique'), artHtml: collectionArt('recent'),
    meta: s.plays ? tr('{n} en 30 jours · {time} d’écoute', { n: plural(s.plays, 'écoute', 'écoutes'), time: fmtTotal(s.ms / 1000) }) : '',
    actions: ids.length ? playActions(`<button class="btn ghost" data-go="stats">${icon('waveform')}${tr('Statistiques')}</button>${recapOpen() ? `<button class="btn ghost" data-go="recap">${icon('sparkle')}${tr('Bilan du mois')}</button>` : ''}<button class="btn ghost" data-clear-history>${icon('trash')}${tr('Effacer')}</button>`) + sortBtn('recent') : '',
  }) + (s.topArtists.length ? `<div class="stat-strip">${s.topArtists.map((a, i) => `<div class="stat"><span class="stat-rank">${String(i + 1).padStart(2, '0')}</span><b>${esc(a.name)}</b><small>${fmtTotal(a.ms / 1000)}</small></div>`).join('')}</div>` : '')
    + (ids.length ? '<div id="tl"></div>' : emptyState({ ic: 'clock', title: tr('Rien pour l’instant'), text: tr('Les titres écoutés plus de quelques secondes apparaîtront ici.') }));
  if (ids.length) new TrackList(view.querySelector('#tl'), ids, { context });
  return listen(view, 'click', async (e) => {
    if (!e.target.closest('[data-clear-history]')) return;
    if (!await confirmBox({ title: tr('Effacer l’historique ?'), body: tr('Ton bilan du mois et tes statistiques repartent aussi de zéro. C’est définitif.'), ok: tr('Effacer'), danger: true })) return;
    ctx.col.clearHistory();
    ctx.router.refresh();
  });
}

/** artiste le plus présent d'une liste de titres (photo de la pochette « Aimés mais oubliés ») */
export function leadArtist(ids) {
  const count = new Map();
  for (const id of ids) { const t = ctx.lib.get(id), a = t?.artists?.[0]?.name || t?.artist; if (a) count.set(a, (count.get(a) || 0) + 1); }
  return [...count].sort((x, y) => y[1] - x[1])[0]?.[0] || '';
}

// « Aimés mais oubliés » : coups de cœur pas écoutés depuis un mois. La liste ne bouge pas pendant qu'on l'écoute :
// elle est refaite à la prochaine ouverture de la page.
export function renderForgotten(view) {
  const context = { type: 'forgotten', label: tr('Aimés mais oubliés') };
  let covers = null, list = null;
  function draw() {
    const ids = ctx.col.forgottenIds(), ready = !!ctx.col.forgotten;
    setPage(ids, context);
    covers?.stop(); list?.destroy();
    view.innerHTML = hero({
      type: tr('Playlist sur mesure'), title: tr('Aimés mais oubliés'), artHtml: forgottenArt(leadArtist(ids)),
      meta: ids.length ? `${tr('Tes coups de cœur pas écoutés depuis un mois, les plus anciens d’abord.')} · ${plural(ids.length, 'titre', 'titres')}` : '',
      actions: ids.length ? playActions('') : '',
    }) + (ids.length ? '<div id="tl"></div>' : ready ? emptyState({ ic: 'heart', title: tr('Rien pour l’instant'), text: tr('Un coup de cœur que tu n’as pas écouté depuis un mois apparaîtra ici.') }) : '');
    list = ids.length ? new TrackList(view.querySelector('#tl'), ids, { context }) : null;
    covers = paintSelections(view);
  }
  draw();
  const off = ctx.col.on('forgotten', draw);
  ctx.col.loadForgotten();
  return combine(off, () => covers?.stop());
}

// « Tes indispensables » : les titres les plus écoutés ces trois derniers mois, du plus écouté au moins écouté
export function renderEssentials(view) {
  const ids = ctx.col.top(90, 50).map((e) => e.id).filter((id) => ctx.lib.get(id));
  const context = { type: 'essentials', label: tr('Tes indispensables') };
  setPage(ids, context);
  const count = new Map();
  for (const id of ids) { const a = ctx.lib.get(id)?.artist; if (a) count.set(a, (count.get(a) || 0) + 1); }
  const names = [...count].sort((x, y) => y[1] - x[1]).slice(0, 5).map(([a]) => a);
  view.innerHTML = hero({
    type: tr('Playlist sur mesure'), title: tr('Tes indispensables'), artHtml: collectionArt('essentials', names),
    meta: ids.length ? `${tr('Les titres que tu écoutes le plus, ces trois derniers mois.')} · ${plural(ids.length, 'titre', 'titres')}` : '',
    actions: ids.length ? playActions('') : '',
  }) + (ids.length ? '<div id="tl"></div>' : emptyState({ ic: 'clock', title: tr('Rien pour l’instant'), text: tr('Les titres que tu écoutes souvent apparaîtront ici.') }));
  if (ids.length) new TrackList(view.querySelector('#tl'), ids, { context });
}

export function renderLocal(view) {
  const sort = getSort('local');
  const ids = sort === 'custom' ? ctx.lib.localTracks.map((t) => t.id) : ctx.lib.sorted(sort, ctx.lib.localTracks);
  const context = { type: 'local', label: tr('Sur cet ordinateur') };
  setPage(ids, context);
  const lossless = ctx.lib.localTracks.filter((t) => t.format?.lossless).length;
  view.innerHTML = hero({
    type: tr('Collection'), title: tr('Sur cet ordinateur'), artHtml: collectionArt('local'),
    meta: `${plural(ids.length, 'titre', 'titres')} · ${plural(ctx.lib.folders.length, 'dossier', 'dossiers')}${lossless ? ` · ${tr('{n} en lossless', { n: lossless })}` : ''}`,
    actions: (ids.length ? playActions() : '') + `<button class="btn ghost" data-action="add-folder">${icon('plus')}${tr('Ajouter un dossier')}</button><button class="btn ghost" data-action="add-files">${icon('plus')}${tr('Ajouter des fichiers')}</button>` + (ids.length ? sortBtn('local') : ''),
  }) + (ids.length ? `${selectionBar()}<div id="tl"></div>` : emptyState({ ic: 'folder', title: tr('Aucun fichier'), text: tr('Ajoute un dossier de musique, ou glisse-le dans la fenêtre.'), actions: `<button class="btn" data-action="add-folder">${icon('folder')}${tr('Ajouter un dossier')}</button><button class="btn" data-action="add-files">${icon('plus')}${tr('Ajouter des fichiers')}</button>` }));
  if (!ids.length) return;
  const bar = view.querySelector('#selBar');
  const paintBar = (n, l) => {
    bar.querySelector('[data-sel-all] span').textContent = l.allSelected ? tr('Tout désélectionner') : tr('Tout sélectionner');
    bar.querySelector('[data-sel-n]').textContent = n ? plural(n, 'titre sélectionné', 'titres sélectionnés') : '';
    bar.querySelector('[data-sel-remove]').hidden = !n;
    bar.classList.toggle('has-sel', !!n);
  };
  const list = new TrackList(view.querySelector('#tl'), ids, { context, onSelect: paintBar });
  return listen(bar, 'click', (e) => {
    if (e.target.closest('[data-sel-all]')) { if (list.allSelected) list.clearSelection(); else list.selectAll(); return; }
    if (e.target.closest('[data-sel-remove]')) ctx.actions.removeLocalTracks(list.selectedIds(), { ask: true });
  });
}

// Sélection de la liste des fichiers locaux : tout sélectionner (Ctrl+A), puis retirer d'un coup (Suppr)
function selectionBar() {
  return `<div class="toolbar sel-bar" id="selBar">
    <button class="btn ghost" data-sel-all title="Ctrl+A">${icon('check')}<span>${tr('Tout sélectionner')}</span></button>
    <span class="toolbar-meta" data-sel-n></span>
    <button class="btn danger" data-sel-remove hidden title="${tr('Suppr')}">${icon('trash')}<span>${tr('Retirer de la bibliothèque')}</span></button>
  </div>`;
}
