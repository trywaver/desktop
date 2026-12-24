// Explorer : deux grandes affiches faites pour l'utilisateur (« Pour toi » et « À découvrir », ou les proches d’un de
// ses artistes ; les hits tant que Waver ne connaît pas ses goûts), « Parcourir les catégories » (tuiles
// 16:9 en bichromie, ui/mix-cover.js), puis quelques catégories en étagères. Page d'une catégorie : en-tête (affiche
// « genre » ou « Top », halo de sa couleur) et ses titres.
import { esc, plural, coverUrl } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon } from '../ui/icons.js';
import { art, trackCard, sectionHead, pageHead, hero, playActions, emptyState, explicitTag } from '../ui/media.js';
import { categoryTile, categoryArt, chartArt, setTileImage, revealDuo, duoDefs } from '../ui/mix-cover.js';
import { prefs } from '../core/prefs.js';
import { artistPhoto, knownPhoto } from '../state/photos.js';
import { recommend, rowTitle } from '../state/recommend.js';
import { blurredBackdrop } from '../core/color.js';
import { TrackList } from '../ui/tracklist.js';
import { artistLinks, artistsOf } from '../ui/artists.js';
import { CATEGORIES, CHARTS, category } from '../state/categories.js';
import { selectionCard, paintSelections } from '../ui/selection-art.js';
import { hitsLists } from '../state/selections.js';
import { setPage, listen, combine, playTransient } from './common.js';

const rows = new Map(); // id de catégorie → { items, done, job }

// Charge les titres d'une catégorie (une fois ; les suivantes viennent du cache)
export function loadCategory(c, force = false) {
  const cur = rows.get(c.id);
  if (!force && cur?.job) return cur.job;
  const job = ctx.api.catalog.discover(c.query, force).catch(() => null)
    .then((r) => { const items = r?.items || []; ctx.lib.addTransient(items); rows.set(c.id, { items, done: true, job }); return items; });
  rows.set(c.id, { items: cur?.items || [], done: false, job });
  return job;
}
const itemsOf = (id) => rows.get(id)?.items || [];
const coverOf = (id) => itemsOf(id).find((t) => t.cover)?.cover || '';

// Image d'une tuile : la photo d'un artiste de la catégorie, le premier de ses titres qui n'illustre pas déjà une autre
// tuile (gardé d'un lancement à l'autre) ; sans photo au catalogue, la pochette du premier titre.
const catArtists = prefs.get('catArtists', {});
const tileSrc = (c) => knownPhoto(catArtists[c.id])?.wide || '';
function tilePhoto(c) {
  if (catArtists[c.id]) return artistPhoto(catArtists[c.id]).then((p) => p?.wide || coverOf(c.id));
  return loadCategory(c).then(() => {
    const taken = new Set(Object.values(catArtists));
    const a = itemsOf(c.id).slice(0, 15).map((t) => artistsOf(t)[0]).find((x) => x?.name && !taken.has(x.name));
    if (!a) return coverOf(c.id);
    return artistPhoto(a.name, a.id).then((p) => {
      if (!p?.wide) return coverOf(c.id);
      catArtists[c.id] = a.name; prefs.set('catArtists', catArtists);
      return p.wide;
    });
  });
}

// ---------- tuiles ----------
export const categoryGrid = () => `${duoDefs(CATEGORIES)}<div class="ptiles">${CATEGORIES.map((c) => categoryTile(c, tileSrc(c))).join('')}</div>`;
// Les tuiles visibles chargent leur catégorie ; la pochette reçue se lève en fondu dans la tuile
export function wireTiles(view) {
  revealDuo(view);
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      const c = category(e.target.dataset.cat);
      if (!c || tileSrc(c)) continue;
      tilePhoto(c).then((src) => { if (src && e.target.isConnected) setTileImage(e.target, src); });
    }
  }, { root: view, rootMargin: '200px' });
  view.querySelectorAll('.ptile[data-cat]').forEach((el) => io.observe(el));
  const onClick = (e) => {
    const t = e.target.closest('.ptile[data-cat]');
    if (t) ctx.router.go('category', t.dataset.cat);
  };
  view.addEventListener('click', onClick);
  return () => { io.disconnect(); view.removeEventListener('click', onClick); };
}

// ---------- Explorer ----------
const HITS = ['hits', 'rapfr'];           // les deux affiches de quelqu'un dont Waver ne connaît pas encore les goûts
const SHELVES = ['pop', 'electro', 'chill']; // les étagères sous les tuiles

// Les deux affiches viennent des recommandations du jour (state/recommend.js) : des titres que l'utilisateur ne connaît
// pas encore. items vide : encore en calcul (squelette).
function features() {
  const d = recommend.data;
  const hits = (k) => { const c = category(HITS[k]), items = itemsOf(c.id).slice(0, 30); return { title: c.title, items, context: { type: 'category', id: c.id, label: c.title }, note: tr('Les {n} titres les plus écoutés en ce moment, à lire d’un clic.', { n: items.length }) }; };
  const picks = recommend.picks, wait = !d || recommend.loading || d.pending;
  if (!picks.length && !wait) return [hits(0), hits(1)]; // rien d'écouté, ou hors ligne
  const mine = { title: tr('Pour toi'), items: picks, context: { type: 'home', label: tr('Pour toi') },
    note: tr('{n} titres choisis d’après tes goûts, à lire d’un clic.', { n: picks.length }) };
  // « À découvrir » ; s'il est vide, les artistes proches d'un des siens (prêts un peu après « Pour toi »)
  const fresh = recommend.discover, r = fresh.length < 6 && recommend.rows.find((x) => x.kind === 'because' && recommend.rowTracks(x).length >= 6);
  if (fresh.length < 6 && !r) return [mine, wait || d?.mixesPending ? { title: '', items: [] } : hits(0)];
  let items = r ? recommend.rowTracks(r) : fresh;
  // l'affiche ne montre pas deux fois le même artiste
  const lead = picks.length ? artistsOf(picks[0])[0]?.name : '', i = items.findIndex((t) => artistsOf(t)[0]?.name !== lead);
  if (i > 0) items = [items[i], ...items.filter((_, j) => j !== i)];
  const title = r ? rowTitle(r) : tr('À découvrir');
  return [mine, { title, items, context: { type: 'home', label: title },
    note: r ? tr('{n} titres proches de {artist}, à lire d’un clic.', { n: items.length, artist: r.artist })
      : tr('{n} artistes que tu n’as jamais écoutés, un titre chacun.', { n: items.length }) }];
}

function featureHtml(f, k) {
  const t = f.items[0];
  if (!t) return `<div class="ex-feature sk"><div class="bar short"></div><div class="bar"></div><div class="ex-banner fcard-shape"></div></div>`;
  return `<div class="ex-feature" data-feat="${k}">
    <span class="ex-kicker">${esc(f.title)}</span>
    <b class="ex-title">${esc(t.title)}${explicitTag(t)}</b>
    <span class="ex-sub">${artistLinks(t)}</span>
    <div class="ex-banner" data-play-feat="${k}">
      <div class="ex-bg" data-bg="${esc(coverUrl(t.cover))}"></div>
      <div class="ex-cover">${art(t.cover, { name: t.title })}</div>
      <span class="ex-note">${esc(f.note)}</span>
      <span class="ex-play">${icon('play')}</span>
    </div></div>`;
}
function shelfBody(id) {
  const items = itemsOf(id);
  if (!items.length) return `<div class="shelf">${Array.from({ length: 6 }, () => '<div class="card sk"><div class="card-art"></div><div class="bar"></div><div class="bar short"></div></div>').join('')}</div>`;
  return `<div class="shelf">${items.slice(0, 18).map((t, i) => trackCard(t, `data-cat-row="${esc(id)}" data-i="${i}"`)).join('')}</div>`;
}
// « Top 100 du jour » : une carte par pays (pochette claire et grille du drapeau), lecture au survol
const chartCard = (c) => `<article class="card" data-go="category" data-arg="${esc(c.id)}">
    <div class="card-art">${chartArt(c)}<button class="card-play" data-play-chart="${esc(c.id)}" title="${tr('Lire')}" aria-label="${tr('Lire {name}', { name: esc(c.title) })}">${icon('play-card')}</button></div>
    <div class="card-title">${esc(c.title)}</div><div class="card-sub">Waver</div></article>`;
function paintBanners(view) {
  view.querySelectorAll('.ex-bg[data-bg]:not([data-done])').forEach((el) => {
    el.dataset.done = '1';
    blurredBackdrop(el.dataset.bg, 50).then((u) => { if (u && el.isConnected) { el.style.backgroundImage = `url('${u}')`; el.classList.add('in'); } });
  });
}

export function renderExplore(view) {
  setPage([]);
  view.innerHTML = `${pageHead(tr('Explorer'))}
    <section class="ex-features">${features().map((f, k) => `<div id="exf-${k}">${featureHtml(f, k)}</div>`).join('')}</section>
    <section>${sectionHead(tr('Top 100 du jour'), '', { scroll: CHARTS.length > 5 })}<div class="shelf">${CHARTS.map(chartCard).join('')}</div></section>
    <section>${sectionHead(tr('Les grands classiques'), '', { scroll: true })}<div class="shelf">${hitsLists().map((h) => selectionCard('hits', h)).join('')}</div></section>
    <section>${sectionHead(tr('Parcourir les catégories'))}${categoryGrid()}</section>
    ${SHELVES.map((id) => `<section>${sectionHead(category(id).title, '', { go: 'category', arg: id })}<div id="exs-${id}">${shelfBody(id)}</div></section>`).join('')}`;
  paintBanners(view);
  const stopTiles = wireTiles(view), covers = paintSelections(view);
  let alive = true;
  // une affiche n'est redessinée que si son contenu a changé (les recommandations arrivent en deux fois)
  const key = (f) => `${f.title}|${f.items[0]?.id || ''}|${f.items.length}`;
  let shown = features(), hitsAsked = false;
  function paintFeatures() {
    if (!alive) return;
    const next = features();
    next.forEach((f, k) => {
      if (key(f) === key(shown[k])) return;
      view.querySelector(`#exf-${k}`).innerHTML = featureHtml(f, k);
    });
    shown = next;
    paintBanners(view);
    // hits à afficher, pas encore chargés
    if (!hitsAsked && next.some((f) => f.context?.type === 'category' && !f.items.length)) {
      hitsAsked = true;
      HITS.forEach((id) => loadCategory(category(id)).then(paintFeatures));
    }
  }
  const offRec = recommend.on('change', paintFeatures);
  if (!recommend.data) recommend.load();
  paintFeatures();
  SHELVES.forEach((id) => loadCategory(category(id)).then(() => {
    const box = view.querySelector(`#exs-${id}`);
    if (alive && box) box.innerHTML = shelfBody(id);
  }));
  const onClick = (e) => {
    const pc = e.target.closest('[data-play-chart]');
    if (pc) {
      e.stopPropagation();
      const c = category(pc.dataset.playChart);
      return loadCategory(c).then((items) => { if (items.length) playTransient(items, 0, { type: 'category', id: c.id, label: c.title }); });
    }
    const feat = e.target.closest('[data-play-feat]');
    if (feat) { const f = shown[+feat.dataset.playFeat]; return playTransient(f.items, 0, f.context); }
    const it = e.target.closest('[data-cat-row][data-i]');
    if (it) { e.stopPropagation(); const c = category(it.dataset.catRow); playTransient(itemsOf(c.id), +it.dataset.i, { type: 'category', id: c.id, label: c.title }); }
  };
  const onMenu = (e) => {
    const it = e.target.closest('[data-cat-row][data-i]');
    const t = it && itemsOf(it.dataset.catRow)[+it.dataset.i];
    if (t) { e.preventDefault(); ctx.actions.trackMenu(e, [t.id]); }
  };
  return combine(stopTiles, listen(view, 'click', onClick), listen(view, 'contextmenu', onMenu), offRec, () => { alive = false; covers.stop(); });
}

// ---------- page d'une catégorie ----------
export function renderCategory(view, id) {
  const c = category(id);
  if (!c) return ctx.router.go('explore', null, { replace: true });
  const context = { type: 'category', id: c.id, label: c.title };
  let list = null;
  function show() {
    const items = itemsOf(c.id);
    const ids = items.map((t) => t.id).filter(ctx.lib.has);
    setPage(ids, context);
    view.innerHTML = hero({
      type: c.chart ? tr('Classement du jour') : tr('Catégorie'), title: c.title, artHtml: categoryArt(c, tileSrc(c) || coverOf(c.id)),
      meta: ids.length ? `<span>${plural(ids.length, 'titre', 'titres')} · ${tr('mis à jour chaque jour')}</span>` : '',
      actions: ids.length ? playActions(`<button class="icon-btn outline" data-cat-refresh title="${tr('Actualiser')}">${icon('refresh')}</button>`) : '',
    }) + (ids.length ? '<div id="tl"></div>'
      : rows.get(c.id)?.done ? emptyState({ ic: 'cloud', title: tr('Catégorie indisponible'), text: tr('Vérifie ta connexion, puis réessaie.') })
        : `<div class="plist">${Array.from({ length: 8 }, () => '<div class="prow sk"><span></span><div class="prow-art"></div><div class="tt"><div class="bar"></div><div class="bar short"></div></div></div>').join('')}</div>`);
    revealDuo(view);
    list?.destroy();
    list = ids.length ? new TrackList(view.querySelector('#tl'), ids, { context }) : null;
  }
  let alive = true;
  show();
  if (!itemsOf(c.id).length) loadCategory(c).then(() => { if (alive && ctx.router.is('category', id)) show(); });
  return combine(listen(view, 'click', (e) => {
    if (!e.target.closest('[data-cat-refresh]')) return;
    loadCategory(c, true).then(() => { if (alive && ctx.router.is('category', id)) show(); });
  }), () => { alive = false; list?.destroy(); });
}
