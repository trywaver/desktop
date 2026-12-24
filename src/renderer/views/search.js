// Recherche. Champ vide : recherches récentes et « Parcourir les catégories » (tuiles en trame de points).
// Avec une requête : trois portées — « En ligne » (catalogue : meilleurs résultats, artistes, titres), « SoundCloud »
// (titres) et « Ta bibliothèque » (artistes, albums, titres). Mise à jour pendant la frappe.
import { esc, fmtTime, THUMB } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { prefs } from '../core/prefs.js';
import { icon } from '../ui/icons.js';
import { playingBars } from '../ui/now-bars.js';
import { art, albumCard, artistCard, sectionHead, explicitTag, emptyState } from '../ui/media.js';
import { TrackList } from '../ui/tracklist.js';
import { artistLinks, onlineArtistCard } from '../ui/artists.js';
import { categoryGrid, wireTiles } from './explore.js';
import { setPage, listen, playTransient, combine } from './common.js';

// résultats en ligne affichés ; src : leur portée, partial : premiers résultats, la suite arrive
const online = { q: '', src: 'online', items: [], artists: [], top: null, loading: false, partial: false, timer: 0, token: 0, cache: new Map() };
const SCOPES = ['online', 'soundcloud', 'library'];
const EMPTY = { items: [], artists: [], top: null };
let recentQueries = prefs.get('recentSearches', []);
// ce qu'on a ouvert depuis la recherche (un artiste, un titre lu) : affiché en cartes quand le champ est vide
let recentHits = prefs.get('recentHits', []);
function rememberHit(h) {
  recentHits = [h, ...recentHits.filter((x) => x.key !== h.key)].slice(0, 8);
  prefs.set('recentHits', recentHits);
}
const slim = (t) => ({ id: t.id, title: t.title, artist: t.artist, album: t.album, albumId: t.albumId, artistId: t.artistId, cover: t.cover, duration: t.duration, explicit: t.explicit, stream: t.stream, providerId: t.providerId, videoId: t.videoId, thumb: t.thumb, provider: t.provider, url: t.url, artists: t.artists });
function recentCard(h, i) {
  if (h.k === 'a') return `<button class="rcard" data-artist="${esc(h.name)}"${h.id ? ` data-artist-id="${esc(h.id)}"` : ''}>
    <span class="rcard-art round">${art(h.img, { name: h.name, round: true, size: THUMB })}</span><span class="tt"><b>${esc(h.name)}</b><span>${tr('Artiste')}</span></span></button>`;
  const t = h.track;
  return `<button class="rcard" data-recent-hit="${i}">
    <span class="rcard-art">${art(t.cover, { name: t.title, size: THUMB })}</span><span class="tt"><b>${esc(t.title)}${explicitTag(t)}</b><span>${tr('Titre')} · ${esc(t.artist || '')}</span></span></button>`;
}
let scope = 'online';
const cacheKey = (q) => `${scope}:${q.toLowerCase()}`;

export function rememberQuery(q) {
  if (!q || q.length < 2) return;
  recentQueries = [q, ...recentQueries.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 8);
  prefs.set('recentSearches', recentQueries);
}
export const bestOnline = () => (scope === online.src && online.q === ctx.router.route.arg ? online.items[0] : null);
export const playBestOnline = () => playTransient(online.items, 0, { type: 'search', label: `« ${online.q} »` });
export const getScope = () => scope;
export function setScope(s) { scope = SCOPES.includes(s) ? s : 'online'; }

// titre en ligne : ligne de liste
function row(t, i) {
  const saved = ctx.lib.isSaved(t.id);
  const cur = ctx.player.current?.id === t.id;
  return `<div class="srow${cur ? ' current' : ''}" data-s="${i}" data-id="${esc(t.id)}">
    <div class="srow-art">${art(t.cover, { name: t.title, size: THUMB })}<span class="quick-play">${icon('play')}</span>${playingBars()}</div>
    <div class="tt"><div class="t-title">${esc(t.title)}${explicitTag(t)}</div>
      <div class="t-sub">${artistLinks(t)}${t.album && t.album !== t.title ? ` · ${esc(t.album)}` : ''}</div></div>
    <span class="quick-dur">${t.duration ? fmtTime(t.duration) : ''}</span>
    <button class="icon-btn xs${saved ? ' on' : ''}" data-save="${i}" title="${saved ? tr('Dans ta bibliothèque') : tr('Ajouter à ta bibliothèque')}">${icon(saved ? 'check' : 'plus')}</button>
    <button class="icon-btn xs more" data-smore="${i}" title="${tr('Plus')}">${icon('more')}</button></div>`;
}
// meilleur résultat : carte horizontale (pochette, titre, « Titre · Artiste »)
function hit(t, i) {
  const cur = ctx.player.current?.id === t.id;
  return `<div class="hit${cur ? ' current' : ''}" data-s="${i}" data-id="${esc(t.id)}">
    <div class="hit-art">${art(t.cover, { name: t.title, size: THUMB })}<span class="quick-play">${icon('play')}</span>${playingBars()}</div>
    <div class="tt"><div class="t-title">${esc(t.title)}${explicitTag(t)}</div><div class="t-sub">${tr('Titre')} · ${artistLinks(t)}</div></div></div>`;
}
const hitArtist = (a) => `<div class="hit artist" data-artist="${esc(a.name)}"${a.browseId ? ` data-artist-id="${esc(a.browseId)}"` : ''}>
    <div class="hit-art round">${art(a.image, { name: a.name, round: true, size: THUMB })}</div>
    <div class="tt"><div class="t-title">${esc(a.name)}</div><div class="t-sub">${tr('Artiste')}${a.sub ? ` · ${esc(a.sub)}` : ''}</div></div></div>`;
const skHits = (n) => Array.from({ length: n }, () => '<div class="hit sk"><div class="hit-art srow-art"></div><div class="tt"><div class="bar"></div><div class="bar short"></div></div></div>').join('');
const skRows = (n) => Array.from({ length: n }, () => '<div class="srow sk"><div class="srow-art"></div><div class="tt"><div class="bar"></div><div class="bar short"></div></div></div>').join('');

const HITS = 8;
function topHtml(q) {
  const items = online.items;
  if (!items.length && !online.top) {
    if (online.loading) return `${sectionHead(tr('Les plus populaires'))}<div class="hits">${skHits(6)}</div>`;
    return emptyState({ ic: 'search', title: tr('Aucun résultat en ligne pour « {q} ».', { q: esc(q) }), text: tr('Vérifie l’orthographe, ou cherche dans ta bibliothèque.') });
  }
  const stale = online.q !== q ? ' stale' : '';
  const first = online.top ? [hitArtist(online.top)] : [];
  const tracks = items.slice(0, HITS - first.length).map(hit);
  return `${sectionHead(tr('Les plus populaires'))}<div class="hits${stale}">${[...first, ...tracks].join('')}</div>`;
}
// Artistes du catalogue (hors meilleur résultat) : leur profil en un clic
function artistsHtml(q) {
  const list = online.artists.filter((a) => a.browseId !== online.top?.browseId);
  if (!list.length) return '';
  return `${sectionHead(tr('Artistes'), '', { scroll: list.length > 6 })}<div class="shelf${online.q !== q ? ' stale' : ''}">${list.map((a) => onlineArtistCard(a, { art, fallbackSub: tr('Artiste') })).join('')}</div>`;
}
function moreHtml(q) {
  const from = HITS - (online.top ? 1 : 0);
  if (online.items.length <= from) return online.loading && (online.partial || !online.items.length) ? `${sectionHead(tr('Titres'))}<div class="s-more">${skRows(4)}</div>` : '';
  return `${sectionHead(tr('Titres'))}<div class="s-more${online.q !== q ? ' stale' : ''}">${online.items.slice(from).map((t, k) => row(t, k + from)).join('')}${online.partial ? skRows(4) : ''}</div>`;
}

let offFirst = null;
function query(q) {
  clearTimeout(online.timer);
  const tok = ++online.token, src = scope, key = cacheKey(q);
  if (q.length < 2) return;
  const cached = online.cache.get(key);
  if (cached) { Object.assign(online, { q, src, ...cached, loading: false, partial: false }); ctx.lib.addTransient(cached.items); return patch(q); }
  online.loading = true;
  // SoundCloud répond en quelques secondes : ses premiers résultats s'affichent avant les autres
  offFirst ||= ctx.api.catalog.onFirstResults((r) => {
    if (scope !== 'soundcloud' || !online.loading || !ctx.router.is('search', r.q)) return;
    Object.assign(online, { q: r.q, src: scope, items: r.items, artists: [], top: null, partial: true });
    ctx.lib.addTransient(online.items);
    patch(r.q);
  });
  online.timer = setTimeout(async () => {
    let res;
    try { res = await ctx.api.catalog.search(q, src); } catch { res = EMPTY; }
    if (tok !== online.token || res === null) return;
    const found = { items: res?.items || [], artists: res?.artists || [], top: res?.top || null };
    Object.assign(online, { q, src, ...found, loading: false, partial: false });
    if (found.items.length || found.artists.length) {
      online.cache.set(key, found);
      if (online.cache.size > 40) online.cache.delete(online.cache.keys().next().value);
    }
    ctx.lib.addTransient(online.items);
    patch(q);
  }, src === 'soundcloud' ? 450 : 200);
}
function patch(q) {
  if (!ctx.router.is('search', q) || scope !== online.src) return;
  const top = document.getElementById('sTop'), more = document.getElementById('sMore'), artists = document.getElementById('sArtists');
  if (top) top.innerHTML = topHtml(q);
  if (artists) artists.innerHTML = artistsHtml(q);
  if (more) more.innerHTML = moreHtml(q);
}

function browse(view) {
  view.innerHTML = `
    ${recentHits.length || recentQueries.length ? `<section>${sectionHead(tr('Recherches récentes'), `<button class="text-btn accent" data-clear-recent>${tr('Effacer')}</button>`)}
      ${recentHits.length ? `<div class="rcards">${recentHits.map(recentCard).join('')}</div>`
        : `<div class="chips">${recentQueries.map((q) => `<button class="chip" data-q="${esc(q)}">${icon('clock')}${esc(q)}</button>`).join('')}</div>`}</section>` : ''}
    <section>${sectionHead(tr('Parcourir les catégories'))}${categoryGrid()}</section>`;
  return combine(wireTiles(view), listen(view, 'click', (e) => {
    const b = e.target.closest('[data-q]');
    if (b) return ctx.actions.search(b.dataset.q);
    if (e.target.closest('[data-clear-recent]')) { recentQueries = []; recentHits = []; prefs.set('recentSearches', []); prefs.set('recentHits', []); ctx.router.refresh(); }
    const rh = e.target.closest('[data-recent-hit]');
    const h = rh && recentHits[+rh.dataset.recentHit];
    if (h?.track) playTransient([h.track], 0, { type: 'search', label: tr('Recherches récentes') });
  }));
}

function libraryResults(view, q) {
  const local = ctx.lib.search(q);
  setPage(local.tracks, { type: 'search', label: `« ${q} »` });
  if (!local.tracks.length && !local.artists.length && !local.albums.length) {
    view.innerHTML = emptyState({ ic: 'library', title: tr('Rien dans ta bibliothèque pour « {q} ».', { q: esc(q) }), text: tr('Essaie la recherche en ligne.') });
    return null;
  }
  view.innerHTML = `
    ${local.artists.length ? `<section>${sectionHead(tr('Artistes'), '', { scroll: local.artists.length > 6 })}<div class="shelf">${local.artists.map(artistCard).join('')}</div></section>` : ''}
    ${local.albums.length ? `<section>${sectionHead(tr('Albums'), '', { scroll: local.albums.length > 6 })}<div class="shelf">${local.albums.map(albumCard).join('')}</div></section>` : ''}
    ${local.tracks.length ? `<section>${sectionHead(tr('Titres'), `<span class="count">${local.tracks.length}</span>`)}<div id="tl"></div></section>` : ''}`;
  if (local.tracks.length) new TrackList(view.querySelector('#tl'), local.tracks, { context: { type: 'search', label: `« ${q} »` } });
  return null;
}

export function renderSearch(view, q) {
  q = (q || '').trim();
  if (!q) { setPage([]); return browse(view); }
  if (scope === 'library') return libraryResults(view, q);
  setPage(ctx.lib.search(q).tracks);
  const cached = online.cache.get(cacheKey(q));
  if (cached) Object.assign(online, { q, src: scope, ...cached, loading: false, partial: false });
  else {
    if (online.src !== scope) Object.assign(online, { q: '', src: scope, ...EMPTY }); // jamais les résultats d'une autre portée
    Object.assign(online, { loading: q.length >= 2, partial: false });
  }

  view.innerHTML = `
    <section id="sTop">${q.length >= 2 ? topHtml(q) : ''}</section>
    <section id="sArtists">${q.length >= 2 ? artistsHtml(q) : ''}</section>
    <section id="sMore">${q.length >= 2 ? moreHtml(q) : ''}</section>`;
  query(q);

  const ctxOf = () => ({ type: 'search', label: `« ${q} »` });
  const onClick = (e) => {
    const save = e.target.closest('[data-save]');
    if (save) {
      e.stopPropagation();
      const t = online.items[+save.dataset.save];
      if (t && ctx.lib.isTransient(t.id)) { ctx.actions.saveToLibrary([t.id]); save.classList.add('on'); save.innerHTML = icon('check'); }
      return;
    }
    const more = e.target.closest('[data-smore]');
    if (more) { e.stopPropagation(); const t = online.items[+more.dataset.smore]; if (t) ctx.actions.trackMenu(e, [t.id]); return; }
    const s = e.target.closest('[data-s]');
    if (s) { e.stopPropagation(); rememberQuery(q); const t = online.items[+s.dataset.s]; if (t) rememberHit({ key: `t:${t.id}`, k: 't', track: slim(t) }); playTransient(online.items, +s.dataset.s, ctxOf()); }
  };
  const onMenu = (e) => {
    const s = e.target.closest('[data-s]');
    if (!s) return;
    e.preventDefault();
    const t = online.items[+s.dataset.s];
    if (t) ctx.actions.trackMenu(e, [t.id]);
  };
  const offTrack = ctx.player.on('track', () => {
    const id = ctx.player.current?.id;
    view.querySelectorAll('.srow[data-id], .hit[data-id]').forEach((el) => el.classList.toggle('current', el.dataset.id === id));
  });
  // un artiste ouvert depuis les résultats (son clic est traité par app.js avant ce module) : retenu en phase de capture
  const onArtist = (e) => {
    const a = e.target.closest('[data-artist]');
    if (!a) return;
    const name = a.dataset.artist, info = [online.top, ...online.artists].find((x) => x?.name === name);
    rememberHit({ key: `a:${name.toLowerCase()}`, k: 'a', name, id: a.dataset.artistId || info?.browseId || '', img: info?.image || null });
  };
  view.addEventListener('click', onArtist, true);
  return combine(listen(view, 'click', onClick), listen(view, 'contextmenu', onMenu), offTrack, () => view.removeEventListener('click', onArtist, true));
}
