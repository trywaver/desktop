// Accueil : « Pour toi » (grandes cartes : coups de cœur, Daily Mix, écouter à nouveau, suggestion), écoutés
// récemment, « Pour toi » et « À découvrir » (recommandations personnelles), rubriques du catalogue, ajouts récents, artistes.
// Sans écoute ni goût déclaré, la grille du haut montre la première rubrique (tendances), et une invitation à dire ses goûts.
import { esc, fmtTime, greeting, plural, THUMB, $$, cardSize } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { drawAhead } from '../core/warm.js';
import { ctx } from '../context.js';
import { icon } from '../ui/icons.js';
import { playingBars } from '../ui/now-bars.js';
import { art, albumCard, artistCard, trackCard, sectionHead, explicitTag, featureCard, paintFeatureCards } from '../ui/media.js';
import { artistLinks, artistsOf } from '../ui/artists.js';
import { mixArt, collectionArt } from '../ui/mix-cover.js';
import { selectionCard, forgottenArt, paintSelections } from '../ui/selection-art.js';
import { leadArtist } from './collection.js';
import { recommend, rowTitle as persTitle, whyText } from '../state/recommend.js';
import { taste } from '../state/taste.js';
import { openWhy, openTastes } from './why.js';
import { hitsLists } from '../state/selections.js';
import { onMixNames, topStyle } from '../state/mix-names.js';
import { CHARTS } from '../state/categories.js';
import { isDefaultRows } from '../state/settings.js';
import { albumKey } from '../state/library.js';
import { mixTitle } from './mix.js';
import { recapOpen } from '../state/recap.js';
import { setPage, listen, playTransient, combine } from './common.js';

const rows = new Map(); // requête → { loading, items }
let homeRowsNow = [];   // rubriques du catalogue affichées (catalogRows)

// Hauteur de chaque rubrique à la dernière visite (styles/views.css, content-visibility) : celles qui sont hors de
// l'écran gardent leur place exacte sans être mises en page. Oubliées quand la largeur de la page change.
const SECTIONS = ':scope > section, :scope > #persRows > section';
let heights = { width: 0, list: [] };
function keepHeights(view) { heights = { width: view.clientWidth, list: $$(SECTIONS, view).map((s) => s.offsetHeight) }; }
function reserveHeights(view) {
  if (!heights.list.length || heights.width !== view.clientWidth) return;
  $$(SECTIONS, view).forEach((s, i) => { if (heights.list[i]) s.style.containIntrinsicBlockSize = `auto ${heights.list[i]}px`; });
}

// Rubriques du catalogue : celles des réglages. Avec des recommandations, celles par défaut (classements et genres
// génériques, les mêmes pour tout le monde) laissent la place à « Ton style » et au classement de ton pays, tout en
// bas, sous les rubriques tirées de tes goûts. Des rubriques modifiées à la main restent telles quelles.
const TZ_CHART = { 'Europe/Paris': 'top-fr', 'Europe/Brussels': 'top-fr', 'Europe/Zurich': 'top-fr', 'Europe/Luxembourg': 'top-fr', 'Europe/London': 'top-gb', 'Europe/Dublin': 'top-gb', 'Europe/Madrid': 'top-es', 'Europe/Rome': 'top-it', 'Europe/Berlin': 'top-de', 'Europe/Vienna': 'top-de' };
function localChart() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  const id = TZ_CHART[tz] || (tz.startsWith('America/') ? 'top-us' : 'top-global');
  return CHARTS.find((c) => c.id === id) || CHARTS[0];
}
function catalogRows(mine) {
  const set = ctx.settings.get('homeRows');
  if (!mine || !isDefaultRows(set)) return { list: set, auto: false };
  const list = [], st = topStyle(), ch = localChart();
  if (st) list.push({ title: tr('Ton style : {style}', { style: st.title }), query: st.query });
  list.push({ title: tr('En ce moment : {place}', { place: ch.place }), query: ch.query });
  return { list, auto: true };
}

// ---- rubriques tirées de tes goûts (moteur de recommandations : artistes proches des tiens, nouveautés) ----
const releaseCard = (r) => `<article class="card" data-go="release" data-arg="${esc(r.browseId)}">
    <div class="card-art">${art(r.image, { name: r.title, size: cardSize() })}</div>
    <div class="card-title">${esc(r.title)}${explicitTag(r)}</div>
    <div class="card-sub">${esc([r.artist, r.y || r.year].filter(Boolean).join(' · '))}</div></article>`;
function persRowsHtml() {
  return recommend.rows.map((r, i) => {
    const k = `r${i}`, head = (n) => sectionHead(persTitle(r), '', { scroll: n > 5, ...(r.artist && r.kind !== 'news' ? { go: 'artist', arg: r.artist } : {}) });
    if (r.kind === 'news') return r.releases?.length ? `<section>${head(r.releases.length)}<div class="shelf">${r.releases.map(releaseCard).join('')}</div></section>` : '';
    const items = rowItems(k);
    return items.length ? `<section>${head(items.length)}<div class="shelf">${items.map((t, j) => trackCard(t, `data-row="${k}" data-i="${j}"`)).join('')}</div></section>` : '';
  }).join('');
}

function loadRow(k, force = false) {
  const row = homeRowsNow[k];
  if (!row) return;
  const cur = rows.get(row.query);
  if (!force && cur && (cur.loading || cur.items)) return;
  rows.set(row.query, { loading: true });
  patch(k);
  ctx.api.catalog.discover(row.query, force)
    .then((r) => { const items = r?.items || []; ctx.lib.addTransient(items); rows.set(row.query, { items, source: r?.source || '' }); })
    .catch(() => rows.set(row.query, { items: [] }))
    .finally(() => patch(k));
}
const rowItems = (k) => (k === 'p' ? recommend.picks : k === 'd' ? recommend.discover
  : String(k)[0] === 'r' ? recommend.rowTracks(recommend.rows[+String(k).slice(1)])
  : rows.get(homeRowsNow[k]?.query)?.items || []);
// recommandations disponibles (ou en cours de calcul) : elles remplacent la grille des tendances
// (avant la première réponse : dès qu'il y a des écoutes, des coups de cœur, des titres gardés ou des goûts déclarés)
const personal = () => {
  const d = recommend.data;
  if (!d) return ctx.col.history.length > 0 || ctx.col.likes.size > 0 || ctx.lib.saved.size > 0 || taste.data.genres.length > 0 || taste.data.artists.length > 0;
  return !d.cold && (d.picks?.length > 0 || recommend.loading);
};
function patch(k) {
  const el = document.getElementById(`drow-${k}`);
  if (el && ctx.router.is('home')) el.innerHTML = rowBody(k);
}

const rowKey = (k) => (k === 'p' || k === 'd' || String(k)[0] === 'r' ? k : +k);
const rowLabel = (k) => (k === 'p' ? tr('Pour toi') : k === 'd' ? tr('À découvrir') : String(k)[0] === 'r' ? persTitle(recommend.rows[+String(k).slice(1)]) : homeRowsNow[k]?.title || '');

// ligne de la grille de titres (comme la liste « Morceaux » d'un lecteur de bureau)
function quickItem(t, k, i) {
  const cur = ctx.player.current?.id === t.id;
  const why = k === 'p' ? whyText(t.id) : '';
  return `<div class="quick${cur ? ' current' : ''}" data-row="${k}" data-i="${i}" data-id="${esc(t.id)}"${why ? ` title="${esc(why)}"` : ''}>
    <div class="quick-art">${art(t.cover, { name: t.title, size: THUMB })}<span class="quick-play">${icon(cur && ctx.player.playing ? 'pause' : 'play')}</span>${playingBars()}</div>
    <div class="tt"><div class="t-title">${esc(t.title)}${explicitTag(t)}</div><div class="t-sub">${artistLinks(t)}</div></div>
    <span class="quick-dur">${t.duration ? fmtTime(t.duration) : ''}</span>
    <button class="icon-btn xs more" data-more="${k}:${i}" title="${tr('Plus d’options')}">${icon('more')}</button></div>`;
}
function skeleton(grid) {
  if (grid) return `<div class="quick-grid">${Array.from({ length: 9 }, () => '<div class="quick sk"><div class="quick-art"></div><div class="tt"><div class="bar"></div><div class="bar short"></div></div></div>').join('')}</div>`;
  return `<div class="shelf">${Array.from({ length: 6 }, () => '<div class="card sk"><div class="card-art"></div><div class="bar"></div><div class="bar short"></div></div>').join('')}</div>`;
}
// « À découvrir » : un titre par artiste jamais écouté, avec ce qui l'a amené là
function discoverHtml() {
  const items = recommend.discover;
  if (items.length < 4) return '';
  return `${sectionHead(tr('À découvrir'), `<button class="text-btn" data-playrow="d">${icon('play')}${tr('Tout lire')}</button>`, { scroll: items.length > 5 })}
    <div class="shelf">${items.map((t, i) => trackCard(t, `data-row="d" data-i="${i}"`, whyText(t.id))).join('')}</div>`;
}
// « Pour toi » : grille de titres recommandés (les 30 se lisent avec « Tout lire »)
function picksBody() {
  const items = recommend.picks;
  if (!items.length) {
    if (recommend.loading) return skeleton(true);
    return `<div class="row-empty">${icon('cloud')}<span>${tr('Recommandations indisponibles — vérifie ta connexion.')}</span><button class="text-btn" data-refresh="p">${icon('refresh')}${tr('Réessayer')}</button></div>`;
  }
  return `<div class="quick-grid">${items.slice(0, 12).map((t, i) => quickItem(t, 'p', i)).join('')}</div>`;
}

// ---- « Tes playlists sur mesure » : coups de cœur, Daily Mix, cet ordinateur, en affiches (dégradés fluides) ----
// La carte est la pochette : titre au centre, artistes principaux en bas. (« Écouter à nouveau » et la première
// recommandation, qui étaient aussi ici, restent dans « Écoutés récemment » et « Pour toi ».)
function topArtists(ids, n = 5) {
  const count = new Map();
  for (const id of ids) { const a = ctx.lib.get(id)?.artist; if (a) count.set(a, (count.get(a) || 0) + 1); }
  return [...count].sort((x, y) => y[1] - x[1]).slice(0, n).map(([a]) => a);
}
function forYouCards() {
  const { col, lib } = ctx;
  const cards = [];
  if (col.likes.size) {
    cards.push(featureCard({
      attrs: 'data-go="liked"', poster: true, artHtml: collectionArt('liked', topArtists([...col.likes])),
      title: tr('Coups de cœur'), sub: `${tr('Créée par toi')} · ${plural(col.likes.size, 'titre', 'titres')}`,
    }));
  }
  for (const m of recommend.mixes.slice(0, 4)) {
    cards.push(featureCard({
      attrs: `data-mix="${esc(m.id)}"`, poster: true, artHtml: mixArt(m),
      play: `<button class="card-play" data-mix-play="${esc(m.id)}" title="${tr('Lire')}">${icon('play-card')}</button>`,
      title: mixTitle(m), sub: `${plural(m.tracks?.length || 0, 'titre', 'titres')} · ${tr('mis à jour chaque jour')}`,
    }));
  }
  const top = col.top(90, 50);
  if (top.length >= 10) {
    cards.push(featureCard({
      attrs: 'data-go="essentials"', poster: true, artHtml: collectionArt('essentials', topArtists(top.map((e) => e.id))),
      title: tr('Tes indispensables'), sub: `${tr('Tes titres les plus écoutés')} · ${plural(top.length, 'titre', 'titres')}`,
    }));
  }
  const lost = col.forgottenIds();
  if (lost.length >= 5) {
    cards.push(featureCard({
      attrs: 'data-go="forgotten"', poster: true, artHtml: forgottenArt(leadArtist(lost)),
      title: tr('Aimés mais oubliés'), sub: plural(lost.length, 'titre', 'titres'),
    }));
  }
  if (lib.localTracks.length) {
    cards.push(featureCard({
      attrs: 'data-go="local"', poster: true, artHtml: collectionArt('local', topArtists(lib.localTracks.map((t) => t.id))),
      title: tr('Sur cet ordinateur'), sub: plural(lib.localTracks.length, 'titre', 'titres'),
    }));
  }
  return cards;
}
// ---- « Les indispensables » : une pochette par artiste parmi les plus écoutés (90 jours) ----
const NO_ARTIST = /^(artiste inconnu|unknown artist|неизвестный исполнитель)$/i;
function essentialArtists(n = 8) {
  const since = Date.now() - 90 * 86400_000, by = new Map();
  for (const h of ctx.col.history) {
    if (h.at < since) continue;
    const a = artistsOf(h.track || ctx.lib.get(h.id))[0];
    if (!a?.name || NO_ARTIST.test(a.name)) continue;
    const e = by.get(a.name) || { name: a.name, id: '', ms: 0 };
    e.ms += h.ms || 30_000; e.id = e.id || a.id || '';
    by.set(a.name, e);
  }
  return [...by.values()].sort((x, y) => y.ms - x.ms).slice(0, n);
}
// complétés par ceux choisis dans « Tes goûts », tant que l'historique est court
function essentialsHtml() {
  const list = essentialArtists(), have = new Set(list.map((a) => a.name.toLowerCase()));
  for (const r of recommend.radios) if (list.length < 8 && !have.has(r.name.toLowerCase())) { have.add(r.name.toLowerCase()); list.push(r); }
  return list.length < 3 ? '' : `${sectionHead(tr('Les indispensables'), '', { scroll: list.length > 5 })}<div class="shelf">${list.map((a) => selectionCard('this', a)).join('')}</div>`;
}
// « Radios » : un artiste aimé et ses voisins, choisis par le moteur de Waver
function radiosHtml() {
  const list = recommend.radios;
  return list.length < 3 ? '' : `${sectionHead(tr('Radios d’artistes'), '', { scroll: list.length > 5 })}<div class="shelf">${list.map((r) => selectionCard('radio', r, { sides: r.with })).join('')}</div>`;
}

function forYouHtml(recent) {
  const cards = forYouCards();
  if (!cards.length) return '';
  const loading = !recommend.mixes.length && (recommend.loading || recommend.data?.mixesPending) && personal();
  const sk = loading ? Array.from({ length: 2 }, () => '<div class="fcard sk"><div class="fcard-shape"></div></div>').join('') : '';
  return `${sectionHead(tr('Tes playlists sur mesure'), '', { scroll: cards.length > 4 })}<div class="shelf fshelf">${cards.join('')}${sk}</div>`;
}

function rowBody(k) {
  const d = rows.get(homeRowsNow[k]?.query);
  const grid = k === 0 && !personal();
  if (!d || d.loading) return skeleton(grid);
  if (!d.items.length) return `<div class="row-empty">${icon('cloud')}<span>${tr('Rubrique indisponible — vérifie ta connexion.')}</span><button class="text-btn" data-refresh="${k}">${icon('refresh')}${tr('Réessayer')}</button></div>`;
  if (grid) return `<div class="quick-grid">${d.items.slice(0, 12).map((t, i) => quickItem(t, k, i)).join('')}</div>`;
  return `<div class="shelf">${d.items.slice(0, 24).map((t, i) => trackCard(t, `data-row="${k}" data-i="${i}"`)).join('')}</div>`;
}

export function renderHome(view) {
  const { lib, player, col, settings } = ctx;
  const homeRows = settings.get('homeRows');
  const recent = col.recentIds(18).map(lib.get).filter(Boolean);
  const albums = [...lib.albums].sort((a, b) => b.added - a.added).slice(0, 18);
  // ordre stable dans la journée (Waver 1.x mélangeait à chaque rendu : la page « sautait »)
  const seed = new Date().toDateString();
  const hash = (s) => [...(s + seed)].reduce((a, c) => (a * 33 + c.charCodeAt(0)) >>> 0, 5381);
  const artists = [...lib.artists].sort((a, b) => hash(a.name) - hash(b.name)).slice(0, 18);
  const stats = col.stats(7);
  setPage(lib.sorted('artist'));
  view.classList.add('home');

  const pseudo = String(settings.get('pseudo') || '').trim();
  const hello = pseudo ? tr('{greeting}, {name}', { greeting: esc(greeting()), name: esc(pseudo) }) : esc(greeting());
  const week = stats.plays
    ? (stats.topArtists[0]
      ? tr('{n} cette semaine, surtout {artist}.', { n: plural(stats.plays, 'écoute', 'écoutes'), artist: `<b>${esc(stats.topArtists[0].name)}</b>` })
      : tr('{n} cette semaine.', { n: plural(stats.plays, 'écoute', 'écoutes') }))
    : tr('Ta musique, tes rubriques, et ce qui sort en ce moment.');
  const rowActions = (k) => `<button class="text-btn" data-playrow="${k}">${icon('play')}${tr('Tout lire')}</button>`;
  const mine = personal();
  // avec des recommandations, la première rubrique (tendances) laisse sa place à « Pour toi »
  const cat = catalogRows(mine);
  homeRowsNow = cat.list;
  const shown = cat.list.map((r, k) => ({ r, k })).filter(({ k }) => cat.auto || !(mine && k === 0));
  const staticHtml = shown.map(({ r, k }) => `
      <section>${sectionHead(r.title, k === 0 && !cat.auto ? rowActions(k) : '', { scroll: k !== 0 || cat.auto })}
        <div id="drow-${k}">${rowBody(k)}</div></section>`).join('');
  const picksHead = () => sectionHead(tr('Pour toi'), recommend.picks.length ? `<button class="icon-btn sm" data-why title="${tr('Comment Waver choisit')}" aria-label="${tr('Comment Waver choisit')}">${icon('info')}</button><button class="text-btn" data-playrow="p">${icon('play')}${tr('Tout lire')}</button><button class="icon-btn sm" data-refresh="p" title="${tr('Nouvelles suggestions')}">${icon('refresh')}</button>` : '');

  view.innerHTML = `
    <header class="page-head home-head"><div><h1 class="type-page">${hello}</h1><p class="page-sub">${week}${ctx.col.since ? ` <button class="text-btn recap-link" data-go="stats">${tr('Voir tes statistiques')}</button>` : ''}${recapOpen() ? ` <button class="text-btn recap-link" data-go="recap">${tr('Voir ton bilan du mois')}</button>` : ''}</p></div></header>
    <section id="forYou">${forYouHtml(recent)}</section>
    <section id="homeEss">${essentialsHtml()}</section>
    ${recent.length ? `<section>${sectionHead(tr('Écoutés récemment'), '', { go: 'recent', scroll: recent.length > 5 })}<div class="shelf">${recent.map((t, i) => trackCard(t, `data-recent="${i}"`)).join('')}</div></section>` : ''}
    ${mine ? `<section id="recPicksSec">${picksHead()}<div id="recPicks">${picksBody()}</div></section><section id="recDiscover">${discoverHtml()}</section><section id="homeRadios">${radiosHtml()}</section>`
      : recommend.data?.cold ? `<section class="home-cta"><div><b>${tr('Dis à Waver ce que tu aimes')}</b><p>${tr('Quelques styles et artistes, et cette page devient la tienne.')}</p></div>
      <div class="cta-actions"><button class="btn primary" data-tastes>${tr('Choisir mes goûts')}</button></div></section>` : ''}
    ${mine ? '' : `<section>${sectionHead(tr('Les grands classiques'), '', { scroll: true })}<div class="shelf">${hitsLists().map((h) => selectionCard('hits', h)).join('')}</div></section>`}
    <div id="persRows">${mine ? persRowsHtml() : ''}</div>
    ${cat.auto ? '' : staticHtml}
    ${albums.length ? `<section>${sectionHead(tr('Ajouts récents'), '', { go: 'library', arg: 'albums', scroll: albums.length > 5 })}<div class="shelf">${albums.map(albumCard).join('')}</div></section>` : ''}
    ${artists.length ? `<section>${sectionHead(tr('Tes artistes'), '', { go: 'library', arg: 'artists', scroll: artists.length > 5 })}<div class="shelf">${artists.map(artistCard).join('')}</div></section>` : ''}
    ${cat.auto ? staticHtml : ''}
    ${!lib.tracks.length ? `<section class="home-cta"><div><b>${tr('Ajoute ta musique')}</b><p>${tr('Un dossier de ton ordinateur, ou une playlist importée depuis un lien.')}</p></div>
      <div class="cta-actions"><button class="btn" data-action="add-folder">${icon('folder')}${tr('Ajouter un dossier')}</button><button class="btn" data-go="import">${icon('import')}${tr('Importer une playlist')}</button></div></section>` : ''}`;

  reserveHeights(view);
  shown.forEach(({ k }) => loadRow(k));
  drawAhead($$(SECTIONS, view)); // les rubriques sous l'écran, prêtes avant qu'on défile jusqu'à elles
  const paint =() => paintFeatureCards(view);
  paint();
  const covers = paintSelections(view);
  // les mix prennent le nom de leur style (« Rap FR », « Rock »…) dès qu'il est connu (state/mix-names.js)
  const offNames = onMixNames(() => {
    const fy = ctx.router.is('home') && view.querySelector('#forYou');
    if (fy) { fy.innerHTML = forYouHtml(recent); covers.watch(fy); paint(); }
  });
  // « Aimés mais oubliés » : calculé après l'affichage de la page
  const offLost = col.on('forgotten', () => {
    const fy = ctx.router.is('home') && view.querySelector('#forYou');
    if (fy) { fy.innerHTML = forYouHtml(recent); covers.watch(fy); paint(); }
  });
  col.loadForgotten();
  // recommandations mises à jour (calcul du jour terminé, nouvelles suggestions) : on remplace en place
  const offRec = recommend.on('change', () => {
    if (!ctx.router.is('home')) return;
    if (personal() !== mine) return ctx.router.refresh();
    const fy = view.querySelector('#forYou');
    if (fy) { fy.innerHTML = forYouHtml(recent); covers.watch(fy); }
    const pr = view.querySelector('#persRows');
    if (pr && mine) pr.innerHTML = persRowsHtml();
    const box = view.querySelector('#recPicksSec');
    if (box && mine) box.innerHTML = `${picksHead()}<div id="recPicks">${picksBody()}</div>`;
    const disc = view.querySelector('#recDiscover');
    if (disc) disc.innerHTML = discoverHtml();
    // pochettes : seulement si la liste d'artistes a changé (elles garderaient sinon leurs photos pour rien)
    for (const [sel, html] of [['#homeEss', essentialsHtml], ['#homeRadios', radiosHtml]]) {
      const el = view.querySelector(sel), args = (n) => [...n.querySelectorAll('[data-play-sel]')].map((b) => b.dataset.playSel).join();
      if (!el) continue;
      const next = document.createElement('div'); next.innerHTML = html();
      if (args(next) !== args(el)) { el.replaceChildren(...next.childNodes); covers.watch(el); }
    }
    paint();
  });

  const onClick = (e) => {
    const more = e.target.closest('[data-more]');
    if (more) { e.stopPropagation(); const [k, i] = more.dataset.more.split(':'); const t = rowItems(rowKey(k))[+i]; if (t) ctx.actions.trackMenu(e, [t.id]); return; }
    const refresh = e.target.closest('[data-refresh]');
    if (refresh) {
      if (refresh.dataset.refresh === 'p') { const box = view.querySelector('#recPicks'); if (box) box.innerHTML = skeleton(true); return recommend.load(true); }
      return loadRow(+refresh.dataset.refresh, true);
    }
    if (e.target.closest('[data-why]')) return openWhy();
    if (e.target.closest('[data-tastes]')) return openTastes();
    const mixPlay = e.target.closest('[data-mix-play]');
    if (mixPlay) {
      e.stopPropagation();
      const m = recommend.mix(mixPlay.dataset.mixPlay);
      if (!m) return;
      if (player.queue.context?.type === 'mix' && player.queue.context.id === m.id) return player.toggle();
      return player.playList(recommend.mixIds(m), 0, { type: 'mix', id: m.id, label: mixTitle(m) });
    }
    const mix = e.target.closest('[data-mix]');
    if (mix) return ctx.router.go('mix', mix.dataset.mix);
    const all = e.target.closest('[data-playrow]');
    if (all) { const k = rowKey(all.dataset.playrow); return playTransient(rowItems(k), 0, { type: 'home', label: rowLabel(k) }); }
    const rec = e.target.closest('[data-recent]');
    if (rec) { e.stopPropagation(); return playTransient(recent, +rec.dataset.recent, { type: 'recent', label: tr('Écouté récemment') }); }
    // « Écouter à nouveau » : la page de l'album (bibliothèque ou en ligne), sinon le titre
    if (e.target.closest('[data-again]')) {
      const t = recent.find((x) => x.cover);
      if (!t) return;
      if (!lib.isTransient(t.id) && lib.albumByKey.has(albumKey(t))) return ctx.router.go('album', albumKey(t));
      if (t.albumId) return ctx.router.go('release', t.albumId);
      return playTransient(recent, recent.indexOf(t), { type: 'recent', label: tr('Écouté récemment') });
    }
    const item = e.target.closest('[data-row][data-i]');
    if (item) { e.stopPropagation(); const k = rowKey(item.dataset.row); playTransient(rowItems(k), +item.dataset.i, { type: 'home', label: rowLabel(k) }); }
  };
  const onMenu = (e) => {
    const rec = e.target.closest('[data-recent]');
    if (rec) { e.preventDefault(); const t = recent[+rec.dataset.recent]; if (t) ctx.actions.trackMenu(e, [t.id]); return; }
    const item = e.target.closest('[data-row][data-i]');
    if (!item) return;
    e.preventDefault();
    const t = rowItems(rowKey(item.dataset.row))[+item.dataset.i];
    if (t) ctx.actions.trackMenu(e, [t.id]);
  };
  const sync = () => {
    const id = player.current?.id;
    view.querySelectorAll('.quick[data-id]').forEach((el) => el.classList.toggle('current', el.dataset.id === id));
  };
  const offTrack = player.on('track', sync);
  const offState = player.on('state', sync);
  return combine(listen(view, 'click', onClick), listen(view, 'contextmenu', onMenu), offTrack, offState, offRec, offNames, offLost, () => { covers.stop(); keepHeights(view); view.classList.remove('home'); });
}
