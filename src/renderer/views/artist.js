// Page d'artiste, pour n'importe quel artiste (dans la bibliothèque ou non). Comme un profil de lecteur de bureau :
// grande photo plein cadre, nom centré en très grand, boutons À propos · Lecture · Aléatoire ; la photo floutée
// continue derrière toute la page (un dégradé de ses couleurs). Puis des onglets : Aperçu (dernière sortie et classement
// des titres, sorties populaires, clips, tous ses titres, ta bibliothèque, artistes similaires, à propos), Sorties,
// Albums, Singles et EP, Vidéos. Un onglet n'existe que si l'artiste a de quoi le remplir.
// Hors ligne, la page reste utilisable avec ta bibliothèque.
import { esc, coverUrl, plural, fmtTime, THUMB, cardSize } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon } from '../ui/icons.js';
import { playingBars } from '../ui/now-bars.js';
import { art, sectionHead, explicitTag, emptyState } from '../ui/media.js';
import { TrackList, rowHeight } from '../ui/tracklist.js';
import { artistLinks, artistIdOf, rememberArtist, byArtist, isSoundCloudArtist, soundCloudUser, onlineArtistCard } from '../ui/artists.js';
import { wordmarkInfo } from '../ui/wordmark.js';
import { autoWordmark } from '../shell/wordmark-auto.js';
import { palette, glow, blurredBackdrop } from '../core/color.js';
import { openModal, closeModal, openMenu, toast } from '../ui/overlays.js';
import { shareArtist } from '../shell/links.js';
import { playClips, clipType } from '../shell/clips.js';
import { allReleases, byPopularity, byYear } from '../state/releases.js';
import { taste } from '../state/taste.js';
import { selectionCard, paintSelections } from '../ui/selection-art.js';
import { hitsLists } from '../state/selections.js';
import { setPage, listen, combine, playTransient } from './common.js';

const online = new Map(); // artiste → données en ligne déjà reçues (retour arrière instantané)
const songsCache = new Map(); // playlist « Titres » → titres
const places = new Map(); // artiste → { tab, kind, sort } : l'onglet où on était, au retour d'un album
const TOP = 6, MORE = 12, FOLD = 10, POPULAR = 10, CLIPS = 8;

// ---- onglets et filtres ----
const TABS = [['home', tr('Aperçu')], ['releases', tr('Sorties')], ['albums', tr('Albums')], ['singles', tr('Singles et EP')], ['videos', tr('Vidéos')]];
const KINDS = [['all', tr('Tout')], ['album', tr('Albums')], ['single', tr('Singles')], ['ep', tr('EP')], ['compilation', tr('Compilations')]];
const KIND_NAME = { album: tr('Album'), single: tr('Single'), ep: tr('EP'), compilation: tr('Compilation') };
// filtres : seulement les sortes de sorties que l'artiste a vraiment
const kindPills = (list, on, where) => {
  const have = new Set(list.map((r) => r.kind)), shown = KINDS.filter(([k]) => k === 'all' || have.has(k));
  return shown.length < 3 ? '' : `<div class="pills" role="group" aria-label="${tr('Filtrer les sorties')}">${shown.map(([k, label]) => `<button class="pill${k === on ? ' on' : ''}" data-kind="${k}" data-where="${where}" aria-pressed="${k === on}">${label}</button>`).join('')}</div>`;
};
const ofKind = (list, k) => (k === 'all' ? list : list.filter((r) => r.kind === k));

const listeners = (d) => (d?.listeners ? esc(d.listeners.replace(/\/mois$/, ' par mois')) : d?.subscribers ? tr('{n} abonnés', { n: esc(d.subscribers) }) : '');
const stats = (data, mine) => [
  listeners(data),
  mine.length ? tr('{n} dans ta bibliothèque', { n: plural(mine.length, 'titre', 'titres') }) : '',
].filter(Boolean).join('<span class="dot">·</span>');
const cleanPlays = (p) => String(p || '').replace(/\s*(?:de\s+)?(lectures?|plays?|vues?|views?|прослушивани[йяе]|просмотр(ов|а)?)$/i, '');

// titre du classement : pochette (lecture au survol), titre, album, « + », « … »
function topItem(t, i) {
  const cur = ctx.player.current?.id === t.id;
  const saved = ctx.lib.isSaved(t.id);
  const sub = [t.album && t.album !== t.title ? esc(t.album) : '', cleanPlays(t.plays) ? esc(cleanPlays(t.plays)) : ''].filter(Boolean).join(' · ') || artistLinks(t);
  return `<div class="quick${cur ? ' current' : ''}" data-top="${i}" data-id="${esc(t.id)}">
    <div class="quick-art">${art(t.cover, { name: t.title, size: THUMB })}<span class="quick-play">${icon('play')}</span>${playingBars()}</div>
    <div class="tt"><div class="t-title">${esc(t.title)}${explicitTag(t)}</div><div class="t-sub">${sub}</div></div>
    <button class="icon-btn xs${saved ? ' on' : ''}" data-save="${i}" title="${saved ? tr('Dans ta bibliothèque') : tr('Ajouter à ta bibliothèque')}">${icon(saved ? 'check' : 'plus')}</button>
    <button class="icon-btn xs more" data-tmore="${i}" title="${tr('Plus')}">${icon('more')}</button></div>`;
}
const skTop = (n = TOP) => `<div class="top-grid" style="--rows:${Math.ceil(n / 2)}">${Array.from({ length: n }, () => '<div class="quick sk"><div class="quick-art"></div><div class="tt"><div class="bar"></div><div class="bar short"></div></div></div>').join('')}</div>`;
const skGrid = (n = 10) => `<div class="grid">${Array.from({ length: n }, () => '<div class="card sk"><div class="card-art"></div><div class="bar"></div><div class="bar short"></div></div>').join('')}</div>`;
const skShelf = () => `<div class="shelf">${Array.from({ length: 5 }, () => '<div class="card sk"><div class="card-art"></div><div class="bar"></div><div class="bar short"></div></div>').join('')}</div>`;

function releaseCard(r) {
  return `<article class="card" data-go="release" data-arg="${esc(r.browseId)}">
    <div class="card-art">${art(r.image, { name: r.title, size: cardSize() })}
      <button class="card-play" data-play-release="${esc(r.browseId)}" title="${tr('Lire')}" aria-label="${tr('Lire {name}', { name: esc(r.title) })}">${icon('play-card')}</button></div>
    <div class="card-title">${esc(r.title)}${explicitTag(r)}</div>
    <div class="card-sub">${esc([r.year, KIND_NAME[r.kind] || r.type].filter(Boolean).join(' · '))}</div></article>`;
}
function clipCard(c, from, i) {
  return `<article class="card clip" data-clip="${from}" data-i="${i}" tabindex="0" role="button" aria-label="${tr('Lire le clip {name}', { name: esc(c.title) })}">
    <div class="card-art wide">${art(c.image, { name: c.title, size: cardSize() })}<span class="card-play" aria-hidden="true">${icon('play-card')}</span>${c.duration ? `<span class="clip-time num">${fmtTime(c.duration)}</span>` : ''}</div>
    <div class="card-title">${esc(c.title)}</div><div class="card-sub">${esc([c.artist, clipType(c) || c.views].filter(Boolean).join(' · '))}</div></article>`;
}
// dernière sortie : le single ou l'album le plus récent
function latest(data) {
  const a = data?.albums?.[0], s = data?.singles?.[0];
  if (!a) return s || null;
  if (!s) return a;
  return (+s.year || 0) >= (+a.year || 0) ? s : a;
}

export function renderArtist(view, name) {
  name = String(name || '');
  const { lib, player } = ctx;
  const asked = artistIdOf(name);
  // titres de la bibliothèque : ceux où l'artiste apparaît, seul ou avec d'autres
  const ar = lib.artistByName.get(name) || null;
  const own = lib.tracks.filter((t) => byArtist(t, name)), mine = own.map((t) => t.id);
  // ouvert par son nom seul (carte de la bibliothèque) : ses titres mènent à son profil
  const artistId = asked || artistIdOf(name) || own.map(soundCloudUser).find(Boolean) || '';
  const key = `${name}\u0001${artistId}`;
  let data = online.get(key) || null;
  let loading = !data;
  let songs = data?.songsId ? songsCache.get(data.songsId) || null : null;
  let expanded = false;            // « Voir plus » du classement
  const place = places.get(key) || { tab: 'home', kind: 'all', pop: 'all', sort: 'popular' };
  places.delete(key); places.set(key, place);
  if (places.size > 40) places.delete(places.keys().next().value);
  // discographie complète et liste entière des clips, chargées une fois par page
  let disco = data?.full || null, discoJob = null, clips = data?.allClips || null, clipsJob = null;
  const context = { type: 'artist', id: name, label: name };
  // logo de l'artiste : index local (enregistré, fourni avec Waver) ; s'il n'y en a pas, findLogo() le cherche
  let wm = wordmarkInfo(name);
  const wmImg = (w, alt) => `<img class="artist-wordmark${w.tone === 'dark' ? ' dark-ink' : ''}" src="${esc(w.url)}" alt="${esc(alt)}" data-wm-source="${esc(w.source)}">`;
  setPage(mine, context);

  view.innerHTML = `
    <div class="artist-backdrop" id="arBackdrop" aria-hidden="true"><div class="artist-blur" id="arBlur"></div><div class="artist-bg" id="arBg"></div></div>
    <header class="artist-hero" id="arHero">
      <div class="artist-avatar" id="arAvatar">${art(ar?.cover, { name, round: true })}</div>
      <h1 class="artist-name${wm ? ' has-wm' : name.length > 22 ? ' long' : ''}" id="arName">${wm ? wmImg(wm, data?.name || name) : esc(data?.name || name)}</h1>
      <div class="artist-actions">
        <div class="aa-side"><button class="glass-btn follow" id="arFollow"><span class="fl-off">${tr('Suivre')}</span><span class="fl-on">${icon('check')}${tr('artiste::Suivi')}</span></button>
          <button class="glass-btn" id="arInfo" title="${tr('À propos')}">${icon('info')}</button></div>
        <button class="hero-play" id="arPlay" title="${tr('Lire')}">${icon('play')}</button>
        <div class="aa-side"><button class="glass-btn" id="arShuffle" title="${tr('Lecture aléatoire')}">${icon('shuffle')}</button>
          <button class="glass-btn" id="arLink" title="${tr('Partager')}" aria-label="${tr('Partager')}">${icon('share')}</button></div>
      </div>
      <div class="artist-stats" id="arStats">${stats(data, mine)}</div>
    </header>
    <nav class="artist-tabs tabs" id="arTabs" role="tablist" aria-label="${tr('Rubriques de l’artiste')}"></nav>
    <section class="artist-lead" id="arLead" data-in="home"></section>
    <section id="arPopular" data-in="home"></section>
    <section id="arWith" data-in="home"></section>
    <section id="arClips" data-in="home"></section>
    <section id="arAll" data-in="home"></section>
    <section id="arMine" data-in="home"></section>
    <section id="arRelated" data-in="home"></section>
    <section id="arAbout" data-in="home"></section>
    <section id="arReleases" data-in="releases albums singles"></section>
    <section id="arVideos" data-in="videos"></section>
    <section id="arLives" data-in="videos"></section>`;
  view.classList.add('artist-page');
  const $ = (s) => view.querySelector(s);
  const backdrop = $('#arBackdrop'), hero = $('#arHero');
  let alive = true;

  // ---- dernière sortie + classement des titres (6, puis 12 avec « Voir plus », complétés par tous ses titres) ----
  // artiste sans titres populaires : le haut de la page montre les premiers de ses titres, dès qu'ils sont trouvés
  const ranked = () => (data?.top?.length ? data.top : songs || []);
  const searching = () => loading || (!!data?.songsId && !data.top.length && !songs);
  // la page d'artiste ne donne pas la durée des titres populaires : on la reprend de la liste complète
  const timed = () => {
    const dur = new Map((songs || []).map((t) => [t.id, t.duration]));
    return ranked().map((t) => (t.duration || !dur.get(t.id) ? t : { ...t, duration: dur.get(t.id) }));
  };
  const topList = () => {
    const top = timed();
    if (!expanded) return top.slice(0, TOP);
    const seen = new Set(top.map((t) => t.id));
    return [...top, ...(songs || []).filter((t) => !seen.has(t.id))].slice(0, MORE);
  };
  function paintLead() {
    const box = $('#arLead');
    const top = ranked();
    const rel = latest(data);
    const relHtml = rel ? `<div class="lead-release">${sectionHead(tr('Dernière sortie'))}
      <div class="release-tile" data-go="release" data-arg="${esc(rel.browseId)}">
        <div class="card-art">${art(rel.image, { name: rel.title })}<button class="card-play" data-play-release="${esc(rel.browseId)}" title="${tr('Lire')}">${icon('play-card')}</button></div>
        <div class="release-meta">${rel.year ? `<span class="release-year">${esc(rel.year)}</span>` : ''}<b>${esc(rel.title)}${explicitTag(rel)}</b><span>${esc(rel.type || '')}</span></div>
      </div></div>` : '';
    let topHtml = '';
    if (top.length) {
      const list = topList();
      const canMore = top.length > TOP || (!!data.songsId && !!data.top.length);
      const btn = canMore ? `<button class="text-btn" data-top-more>${expanded ? tr('Voir moins') : tr('Voir plus')}</button>` : '';
      topHtml = `<div class="lead-top">${sectionHead(data.top.length ? tr('Classement des titres') : tr('Titres'), btn)}<div class="top-grid" style="--rows:${Math.ceil(list.length / 2)}">${list.map(topItem).join('')}</div></div>`;
    } else if (searching()) topHtml = `<div class="lead-top">${sectionHead(data ? tr('Titres') : tr('Classement des titres'))}${skTop()}</div>`;
    else if (data && !rel && !mine.length && !data.clips?.length) topHtml = emptyState({ title: tr('Aucun titre à écouter'), text: tr('Waver n’a trouvé aucun titre de cet artiste en ligne.') });
    box.classList.toggle('solo', !relHtml);
    box.innerHTML = relHtml + topHtml;
  }

  // ---- onglets ----
  const releases = () => disco || (data ? allReleases(data.albums, data.singles) : []);
  const isLong = (r) => r.kind === 'album' || r.kind === 'compilation';
  function hasTab(id) {
    if (id === 'home') return true;
    if (id === 'videos') return !!(data?.clips?.length || data?.lives?.length);
    const r = releases(), long = r.some(isLong), short = r.some((x) => !isLong(x));
    return id === 'releases' ? long && short : id === 'albums' ? long : short;
  }
  function paintTabs() {
    const shown = TABS.filter(([id]) => hasTab(id)), nav = $('#arTabs');
    if (data && !shown.some(([id]) => id === place.tab)) place.tab = 'home';
    nav.classList.toggle('in', shown.length > 1);
    const ids = shown.map(([id]) => id).join();
    if (nav.dataset.ids !== ids) {
      nav.dataset.ids = ids;
      nav.innerHTML = shown.length > 1 ? shown.map(([id, label]) => `<button role="tab" data-tab="${id}">${label}</button>`).join('') : '';
    }
    nav.querySelectorAll('[data-tab]').forEach((b) => { const on = b.dataset.tab === place.tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; });
    view.querySelectorAll('section[data-in]').forEach((x) => { x.hidden = !x.dataset.in.split(' ').includes(place.tab); });
  }
  function setTab(id, { kind } = {}) {
    if (id === place.tab) return;
    place.kind = kind || 'all';
    place.tab = id;
    paintTabs(); paintTab();
    // la page reste où elle est, sauf si les onglets sont passés au-dessus de l'écran : on revient au début du contenu
    const gap = $('#arTabs').getBoundingClientRect().top - view.getBoundingClientRect().top - 96;
    if (gap < 0) view.scrollTop += gap;
    for (const x of view.querySelectorAll('section[data-in]:not([hidden])')) { x.classList.remove('tab-in'); void getComputedStyle(x).animationName; x.classList.add('tab-in'); }
    if (id === 'home') TrackList.renderAll();
  }
  function paintTab() { if (place.tab === 'videos') paintVideos(); else if (place.tab !== 'home') paintReleases(); }

  // toute la discographie (la suite des albums et des singles), demandée une fois
  function loadDisco() {
    if (disco || !data) return Promise.resolve();
    const all = (k) => { const more = data[`${k}More`]; return more ? ctx.api.catalog.discography(more.browseId, more.params).catch(() => null).then((l) => l || []) : []; };
    discoJob ||= Promise.all([all('albums'), all('singles')]).then(([al, si]) => {
      // la page d'un artiste peut citer une sortie que la liste complète n'a pas : on garde les deux
      disco = allReleases([...al, ...data.albums], [...si, ...data.singles]);
      data.full = disco;
    });
    return discoJob;
  }
  // ---- sorties populaires (Aperçu) ----
  let popReady = !!(disco && (songs || !data?.songsId));
  function paintPopular() {
    const box = $('#arPopular'), list = releases(), title = tr('Sorties populaires');
    if (loading || (!popReady && list.length)) { box.innerHTML = `${sectionHead(title)}${skShelf()}`; return; }
    if (!list.length) { box.innerHTML = ''; return; }
    const kinds = new Set(list.map((r) => r.kind)), kind = kinds.has(place.pop) ? place.pop : 'all';
    const shown = ofKind(byPopularity(list, songs || data.top), kind).slice(0, POPULAR);
    box.innerHTML = `${sectionHead(title, list.length > 5 ? `<button class="text-btn" data-all-releases>${tr('Tout afficher')}</button>` : '', { scroll: shown.length > 5 })}
      ${kindPills(list, kind, 'pop')}<div class="shelf">${shown.map(releaseCard).join('')}</div>`;
  }
  // ---- onglets Sorties, Albums, Singles et EP ----
  function paintReleases() {
    const box = $('#arReleases'), tab = place.tab, all = releases().filter((r) => tab === 'releases' || (tab === 'albums') === isLong(r));
    if (!disco && data) loadDisco().then(() => { if (alive) { paintTabs(); paintTab(); } });
    const kinds = new Set(all.map((r) => r.kind)), kind = kinds.has(place.kind) ? place.kind : 'all';
    const some = ofKind(all, kind), list = place.sort === 'recent' ? byYear(some) : byPopularity(some, songs || data?.top || []);
    const sort = `<div class="seg" role="group" aria-label="${tr('Trier par')}"><button data-sort="popular" class="${place.sort === 'popular' ? 'on' : ''}">${tr('Populaires')}</button><button data-sort="recent" class="${place.sort === 'recent' ? 'on' : ''}">${tr('Récentes')}</button></div>`;
    box.innerHTML = `${sectionHead(TABS.find(([t]) => t === tab)[1], `${disco ? `<span class="count">${list.length}</span>` : ''}${all.length > 2 ? sort : ''}`)}${kindPills(all, kind, 'tab')}${disco ? `<div class="grid">${list.map(releaseCard).join('')}</div>` : skGrid()}`;
  }

  // ---- clips ----
  const clipList = (from) => (from === 'lives' ? data?.lives || [] : clips || data?.clips || []);
  function paintClips() {
    const list = data?.clips || [];
    $('#arClips').innerHTML = list.length ? `${sectionHead(tr('Clips'), `<button class="text-btn" data-tab="videos">${tr('Tout afficher')}</button>`, { scroll: list.length > 3 })}<div class="shelf wide">${list.slice(0, CLIPS).map((c, i) => clipCard(c, 'home', i)).join('')}</div>` : '';
  }
  function paintVideos() {
    const list = clipList('clips'), lives = clipList('lives');
    $('#arVideos').innerHTML = list.length ? `${sectionHead(tr('Clips'), clips || !data.clipsId ? `<span class="count">${list.length}</span>` : '')}<div class="grid wide">${list.map((c, i) => clipCard(c, 'clips', i)).join('')}</div>` : '';
    $('#arLives').innerHTML = lives.length ? `${sectionHead(tr('En concert'), `<span class="count">${lives.length}</span>`)}<div class="grid wide">${lives.map((c, i) => clipCard(c, 'lives', i)).join('')}</div>` : '';
    if (clips || !data?.clipsId || clipsJob) return;
    clipsJob = ctx.api.catalog.artistClips(data.clipsId, data.name).catch(() => null).then((l) => {
      // ceux de la page d'abord (ils ont leur nombre de vues), puis le reste de la liste ; un concert n'est pas répété
      const seen = new Set([...data.clips, ...data.lives].map((c) => c.id)), time = new Map((l || []).map((c) => [c.id, c.duration]));
      clips = [...data.clips.map((c) => ({ ...c, duration: c.duration || time.get(c.id) || 0 })), ...(l || []).filter((c) => !seen.has(c.id))];
      if (l) data.allClips = clips;
      if (alive && place.tab === 'videos') paintVideos();
    });
  }

  // ---- suivre ----
  const who = () => ({ name: data?.name || name, id: data?.browseId || artistId, image: data?.avatar || data?.portrait || '' });
  function paintFollow() {
    const { name: n, id } = who(), on = taste.isFollowed(n, id) || taste.isFollowed(name, id), b = $('#arFollow');
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    b.title = on ? tr('Ne plus suivre {artist}', { artist: n }) : tr('Suivre {artist}', { artist: n });
    b.disabled = !data && !mine.length;
  }

  // ---- listes longues (tous les titres, bibliothèque) : 10 lignes, puis tout ----
  const folded = new Map(); // conteneur → TrackList
  function foldList(box, title, ids, { open: isOpen = false } = {}) {
    if (!ids.length) { box.innerHTML = ''; return; }
    const btn = ids.length > FOLD ? `<button class="text-btn" data-unfold>${isOpen ? tr('liste::Réduire') : tr('Afficher les {n}', { n: plural(ids.length, 'titre', 'titres') })}</button>` : '';
    box.innerHTML = `${sectionHead(title, `<span class="count">${ids.length}</span>`)}<div class="tl-fold${isOpen ? '' : ' folded'}"><div class="tl"></div></div>${btn}`;
    folded.get(box)?.destroy();
    const list = new TrackList(box.querySelector('.tl'), ids, { context });
    folded.set(box, list);
    const clip = box.querySelector('.tl-fold');
    if (!isOpen && ids.length > FOLD) clip.style.maxHeight = `${clip.querySelector('.thead').offsetHeight + FOLD * rowHeight()}px`;
    box.dataset.open = isOpen ? '1' : '';
  }
  const allIds = () => (songs || []).map((t) => t.id).filter(lib.has);
  function paintAll() {
    const box = $('#arAll');
    if (songs?.length) return foldList(box, tr('Tous les titres'), allIds(), { open: box.dataset.open === '1' });
    box.innerHTML = '';
  }
  function paintMine() { foldList($('#arMine'), tr('Dans ta bibliothèque'), mine, { open: $('#arMine').dataset.open === '1' }); }

  // « Avec Sia » : ses indispensables, sa radio, et les listes de Waver où il figure
  let covers = null;
  function paintWith() {
    const box = $('#arWith'), id = data?.browseId || '', who = { name: data?.name || name, id };
    if (!/^UC/.test(id) || data.top.length + (songs?.length || 0) < 5) { box.innerHTML = ''; delete box.dataset.of; return; }
    if (box.dataset.of === id) return; // déjà là : les photos ne sont pas reposées
    box.dataset.of = id;
    const sides = (data.related || []).filter((r) => r.browseId).slice(0, 3).map((r) => ({ name: r.name, id: r.browseId }));
    const cards = [selectionCard('this', who), ...(sides.length > 1 ? [selectionCard('radio', who, { sides })] : [])];
    const show = (lists) => {
      covers?.stop();
      box.innerHTML = `${sectionHead(tr('Avec {artist}', { artist: who.name }))}<div class="shelf">${[...cards, ...hitsLists().filter((h) => lists.includes(h.id)).slice(0, 4).map((h) => selectionCard('hits', h))].join('')}</div>`;
      covers = paintSelections(box, view);
    };
    show([]);
    ctx.api.selections.listsWith(id).then((lists) => { if (alive && lists?.length && box.dataset.of === id) show(lists); }).catch(() => {});
  }

  function paintRelated() {
    const list = data?.related || [];
    $('#arRelated').innerHTML = list.length
      ? `${sectionHead(tr('Artistes similaires'), '', { scroll: list.length > 5 })}<div class="shelf">${list.map((r) => onlineArtistCard(r, { art, fallbackSub: tr('Artiste') })).join('')}</div>`
      : '';
  }
  function paintAbout() {
    $('#arAbout').innerHTML = data?.description ? `${sectionHead(tr('À propos'))}<div class="artist-about" data-about>
      <div><p>${esc(data.description)}</p>${listeners(data) ? `<b class="num">${listeners(data)}</b>` : ''}</div>
      ${data.avatar || data.portrait ? `<div class="artist-about-art">${art(data.avatar || data.portrait, { name: data.name, round: true })}</div>` : ''}</div>` : '';
    $('#arInfo').hidden = !data?.description;
    $('#arLink').hidden = isSoundCloudArtist(data?.browseId || artistId); // un lien de partage ne sait ouvrir que YouTube Music
  }

  // Fiche « À propos » (façon Apple Music) : la photo en grand qui se fond dans la fiche, le nom posé dessus, les
  // chiffres en deux colonnes, puis le texte. Fond teinté de la couleur dominante de la photo
  function openAbout() {
    const pic = data.portrait || data.avatar || data.banner;
    const facts = [
      data.listeners && [tr('Audience'), esc(data.listeners.replace(/\/mois$/, ' par mois'))],
      data.subscribers && [tr('Abonnés'), esc(data.subscribers)],
    ].filter(Boolean);
    const card = openModal(`<div class="about-sheet${pic ? '' : ' no-pic'}">${pic ? '<div class="as-blur"></div>' : ''}
      <div class="as-hero">${pic ? `<img class="as-photo" src="${esc(coverUrl(pic))}" alt="">` : ''}
        <button class="as-close" title="${tr('Fermer')}" aria-label="${tr('Fermer')}">${icon('close')}</button>
        <h2 class="as-name">${esc(data.name || name)}</h2></div>
      <div class="as-body">${facts.length ? `<dl class="as-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` : ''}
        <h3>${tr('À propos')}</h3><p class="about-text">${esc(data.description)}</p></div></div>`, { cls: 'about-card' });
    card.querySelector('.as-close').onclick = closeModal;
    // la version floutée de la photo (calculée une fois) apparaît en fondu derrière la fiche
    if (pic) blurredBackdrop(coverUrl(pic), 70).then((u) => {
      const el = u && card.querySelector('.as-blur');
      if (el) { el.style.backgroundImage = `url('${u}')`; requestAnimationFrame(() => el.classList.add('in')); }
    });
    if (pic) palette(coverUrl(pic)).then((p) => { if (p[0] && card.querySelector('.about-sheet')) card.style.setProperty('--as-tone', glow(p[0], { light: 0.18, maxSat: 0.45 })); });
  }

  // Fond : la photo bandeau en grand si elle existe, sinon la photo ronde au-dessus du nom ; dans les deux cas,
  // la photo floutée (calculée une fois) continue derrière toute la page, teintée de sa couleur dominante
  function paintHero() {
    const banner = data?.banner, pic = data?.avatar || data?.portrait || ar?.cover;
    hero.classList.toggle('has-banner', !!banner);
    backdrop.classList.toggle('has-banner', !!banner);
    view.classList.toggle('has-banner', !!banner);
    if (data?.avatar || data?.portrait) $('#arAvatar').innerHTML = art(data.avatar || data.portrait, { name, round: true });
    if (banner) {
      const img = new Image();
      img.decoding = 'async'; img.alt = ''; img.className = 'artist-banner';
      img.onload = () => { if (alive) { $('#arBg').replaceChildren(img); requestAnimationFrame(() => img.classList.add('in')); } };
      img.src = coverUrl(banner);
    }
    const src = banner || pic;
    if (!src) return;
    blurredBackdrop(coverUrl(src), 70).then((u) => {
      if (!alive || !u) return;
      const el = $('#arBlur');
      el.style.backgroundImage = `url('${u}')`;
      requestAnimationFrame(() => el.classList.add('in'));
    });
    palette(coverUrl(src)).then((p) => { if (alive && p[0]) view.style.setProperty('--artist-tone', glow(p[0], { light: 0.2, maxSat: 0.5 })); });
  }

  function paintAll_() { paintTabs(); paintLead(); paintPopular(); paintWith(); paintClips(); paintTab(); paintFollow(); paintAll(); paintMine(); paintRelated(); paintAbout(); syncPlay(); }

  // les sorties populaires attendent la discographie et le classement des titres : elles ne se réordonnent pas sous les yeux
  function ready(songsJob) {
    if (popReady || !data) return;
    const done = () => { if (!alive || popReady) return; popReady = true; paintTabs(); paintPopular(); };
    Promise.all([loadDisco(), songsJob]).then(done);
    setTimeout(done, 6000);
  }
  function loadSongs() {
    const id = data?.songsId;
    if (!id || songs) return Promise.resolve();
    return ctx.api.catalog.artistSongs(id).catch(() => null).then((list) => {
      if (!alive) return;
      songs = list || [];
      if (songs.length) { songsCache.set(id, songs); if (songsCache.size > 30) songsCache.delete(songsCache.keys().next().value); }
      lib.addTransient(songs);
      paintAll(); paintLead(); syncPlay();
    });
  }

  // Pas de logo : Waver le cherche tout seul sur Apple Music, avec quelques titres de l'artiste pour reconnaître le bon
  // parmi des homonymes, et paintName l'affiche dès qu'il est enregistré. Rien s'il n'en a pas (ou s'il a déjà été
  // cherché récemment).
  function findLogo() {
    if (wm || !alive) return;
    const titles = [...(data?.top || []).map((t) => t.title), ...mine.map((id) => lib.get(id)?.title)].filter(Boolean);
    autoWordmark(data?.name || name, { titles: [...new Set(titles)].slice(0, 6) });
  }

  function applyOnline(d) {
    data = d; loading = false;
    if (d) {
      if (d.top.length || d.songsId) online.set(key, d);
      rememberArtist(d.name, d.browseId); rememberArtist(name, d.browseId);
      // la page a été ouverte sans l'identifiant de l'artiste : au retour elle l'aura, elle se retrouve sous les deux
      const full = `${name}\u0001${d.browseId}`;
      if (d.browseId && full !== key) { places.set(full, place); if (online.has(key)) online.set(full, d); }
      lib.addTransient(d.top);
      paintName();
      paintHero();
    }
    findLogo();
    if (!d && !mine.length) {
      $('#arLead').innerHTML = emptyState({ ic: 'user', title: tr('Artiste introuvable'), text: tr('Vérifie ta connexion, ou cherche l’artiste par un de ses titres.') });
      ['#arPopular', '#arAll'].forEach((s) => { $(s).innerHTML = ''; });
      paintTabs(); paintFollow();
      return;
    }
    $('#arStats').innerHTML = stats(d, mine);
    paintAll_();
    ready(loadSongs());
    // photo arrivée après le clic sur « Suivre » : elle rejoint la liste des artistes suivis
    const f = taste.follows.find((x) => x.name === name || x.name === d?.name);
    if (f && !f.image && who().image) taste.follow(who(), true);
  }

  // Bouton lecture : titres populaires (sinon tous ses titres, sinon ta bibliothèque) ; pause si c'est déjà lui
  const fromHere = () => player.queue.context?.type === 'artist' && player.queue.context.id === name;
  function syncPlay() {
    const b = $('#arPlay');
    const on = fromHere() && player.playing;
    b.innerHTML = icon(on ? 'pause' : 'play'); b.title = on ? tr('Pause') : tr('Lire');
    view.querySelectorAll('.quick[data-id]').forEach((el) => el.classList.toggle('current', el.dataset.id === player.current?.id));
  }

  // nom ou logo : relu dans l'index local (au chargement des données en ligne, et quand un logo est enregistré / retiré)
  function paintName() {
    const nm = data?.name || name, h = $('#arName');
    if (!h) return;
    wm = wordmarkInfo(name) || (nm !== name ? wordmarkInfo(nm) : null);
    const html = wm ? wmImg(wm, nm) : esc(nm);
    if (h._html === html) return;
    h._html = html;
    h.classList.toggle('has-wm', !!wm);
    h.classList.toggle('long', !wm && nm.length > 22);
    h.innerHTML = html;
  }
  ctx.wmListeners?.add(paintName);

  paintHero();
  paintAll_();
  if (loading) {
    ctx.api.catalog.artist(name, artistId).catch(() => null)
      .then((d) => d || (mine.length ? null : ctx.api.catalog.findArtist(name).catch(() => null))) // inconnu de YouTube Music
      .then((d) => { if (alive && ctx.router.is('artist', name)) applyOnline(d); });
  } else { lib.addTransient(data.top); if (songs) lib.addTransient(songs); ready(loadSongs()); findLogo(); }

  // (la parallaxe de la photo est une animation CSS liée au défilement : voir .artist-bg dans views.css)

  const onClick = (e) => {
    const top = topList();
    const tab = e.target.closest('[data-tab]');
    if (tab) return setTab(tab.dataset.tab);
    const pill = e.target.closest('[data-kind]');
    if (pill) {
      const pop = pill.dataset.where === 'pop';
      place[pop ? 'pop' : 'kind'] = pill.dataset.kind;
      (pop ? paintPopular : paintReleases)();
      return view.querySelector(`[data-kind="${pill.dataset.kind}"][data-where="${pill.dataset.where}"]`)?.focus({ preventScroll: true });
    }
    const sort = e.target.closest('[data-sort]');
    if (sort) { place.sort = sort.dataset.sort; return paintReleases(); }
    if (e.target.closest('[data-all-releases]')) return setTab(hasTab('releases') ? 'releases' : hasTab('albums') ? 'albums' : 'singles', { kind: place.pop });
    const clip = e.target.closest('[data-clip]');
    if (clip) return playClips(clipList(clip.dataset.clip), +clip.dataset.i);
    if (e.target.closest('#arFollow')) return taste.follow(who(), !$('#arFollow').classList.contains('on'));
    if (e.target.closest('#arPlay')) {
      if (fromHere()) return player.toggle();
      const best = timed(), list = [...best, ...(songs || []).filter((t) => !best.some((x) => x.id === t.id))];
      if (list.length) return playTransient(list, 0, context);
      if (mine.length) player.playList(mine, 0, context);
      return;
    }
    if (e.target.closest('#arLink')) {
      const id = data?.browseId || artistIdOf(name);
      return id ? shareArtist({ id, name: data?.name || name, image: data?.avatar || data?.portrait }) : toast(tr('Artiste introuvable'), { icon: 'warning' });
    }
    if (e.target.closest('#arShuffle')) {
      const ids = songs?.length ? allIds() : mine.length ? mine : (data?.top || []).map((t) => t.id);
      if (ids.length) ctx.actions.shuffleList(ids, context);
      return;
    }
    if (e.target.closest('#arInfo, [data-about]')) {
      if (!data?.description) return;
      return openAbout();
    }
    if (e.target.closest('[data-top-more]')) { expanded = !expanded; paintLead(); syncPlay(); if (expanded && !songs) loadSongs(); return; }
    const unfold = e.target.closest('[data-unfold]');
    if (unfold) {
      const box = unfold.closest('section');
      box.dataset.open = box.dataset.open === '1' ? '' : '1';
      if (box.id === 'arAll') paintAll(); else paintMine();
      if (box.dataset.open !== '1') box.scrollIntoView({ block: 'nearest' });
      return;
    }
    const save = e.target.closest('[data-save]');
    if (save) {
      e.stopPropagation();
      const t = top[+save.dataset.save];
      if (t && lib.isTransient(t.id)) { ctx.actions.saveToLibrary([t.id]); save.classList.add('on'); save.innerHTML = icon('check'); }
      return;
    }
    const more = e.target.closest('[data-tmore]');
    if (more) { e.stopPropagation(); const t = top[+more.dataset.tmore]; if (t) ctx.actions.trackMenu(e, [t.id]); return; }
    const row = e.target.closest('[data-top]');
    if (row) playTransient(top, +row.dataset.top, context);
  };
  // clavier : flèches entre les onglets, Entrée ou Espace sur un clip
  const onKey = (e) => {
    const clip = e.target.closest('[data-clip]'), tab = e.target.closest('#arTabs [data-tab]');
    if (clip && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); clip.click(); }
    if (tab && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault(); e.stopPropagation();
      const all = [...$('#arTabs').children], next = all[(all.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length];
      setTab(next.dataset.tab); next.focus({ preventScroll: true });
    }
  };
  const onMenu = (e) => {
    // clic droit sur le nom / logo : détecter (ou revérifier) le logo de l'artiste
    if (e.target.closest('#arName')) {
      e.preventDefault();
      return openMenu(e, [{ icon: 'sparkle', text: wm ? tr('Revérifier le logo') : tr('Détecter le logo'), run: () => ctx.router.go('wordmarks', data?.name || name) }]);
    }
    const row = e.target.closest('[data-top]');
    const t = row && topList()[+row.dataset.top];
    if (t) { e.preventDefault(); ctx.actions.trackMenu(e, [t.id]); }
  };
  return combine(
    listen(view, 'click', onClick), listen(view, 'contextmenu', onMenu), listen(view, 'keydown', onKey), taste.on('change', paintFollow),
    player.on('track', syncPlay), player.on('state', syncPlay),
    () => { alive = false; covers?.stop(); ctx.wmListeners?.delete(paintName); for (const l of folded.values()) l.destroy(); view.classList.remove('artist-page', 'has-banner'); view.style.removeProperty('--artist-tone'); },
  );
}
