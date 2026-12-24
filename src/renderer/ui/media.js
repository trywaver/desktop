// Briques visuelles partagées : pochettes (réelles ou génératives), cartes, en-têtes, badges.
import { esc, coverUrl, cardSize, plural, fmtTotal } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { palette, glow } from '../core/color.js';
import { icon, waverMark } from './icons.js';
import { PALETTES, playlistArt } from './mix-cover.js';

// ---------- pochettes génératives : « Formes » ----------
// Sans image, Waver compose une petite affiche abstraite, déclinée par nom : l'aplat d'une palette Waver
// (ui/mix-cover.js), un grand disque d'accent placé d'après le nom, fendu par une barre inclinée à 13°.
// La même grammaire que la famille « abstract » des pochettes de mix, lisible de 40 à 240 px.
// (Avant : des « ondes » et une lune, une métaphore de l'eau qui revenait partout.)
const GEN_PALETTES = Object.values(PALETTES);
const genCache = new Map();

const hashOf = (s) => [...String(s || 'waver')].reduce((a, ch) => Math.imul(a ^ ch.charCodeAt(0), 16777619) >>> 0, 2166136261);

export function generativeArt(seed) {
  const key = String(seed || '');
  if (genCache.has(key)) return genCache.get(key);
  const h = hashOf(key), p = GEN_PALETTES[h % GEN_PALETTES.length];
  const cx = 34 + ((h >>> 4) % 36), cy = 38 + ((h >>> 9) % 30), r = 27 + ((h >>> 14) % 12);
  const x = cx + 6 - ((h >>> 19) % 12), lean = 23; // tan(13°) × 100 : la pente de la barre sur toute la hauteur
  const svg = `<svg class="gen" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice" aria-hidden="true">`
    + `<rect width="100" height="100" fill="${p.f}"/><circle cx="${cx}" cy="${cy}" r="${r}" fill="${p.a}"/>`
    + `<path d="M${x + lean / 2} 0h4.2L${x - lean / 2 + 4.2} 100h-4.2Z" fill="${p.f}"/></svg>`;
  genCache.set(key, svg);
  if (genCache.size > 500) genCache.delete(genCache.keys().next().value);
  return svg;
}

// Playlist sans image : mosaïque 2 × 2 des pochettes de ses titres (dès quatre pochettes différentes) ; sinon une
// pochette Waver à son nom (playlistArt), ou, en vignette, sa première pochette.
export function mosaic(covers, name = '', size = 0) {
  if (covers.length < 4) return size ? art(covers[0], { name, size }) : playlistArt(name, covers);
  return `<div class="mosaic">${covers.slice(0, 4).map((c) => `<img loading="lazy" decoding="async" src="${coverUrl(c, size || cardSize())}" alt="">`).join('')}</div>`;
}

function monogram(name) {
  const letter = String(name || '').trim()[0]?.toUpperCase() || '?';
  const p = GEN_PALETTES[hashOf(name) % GEN_PALETTES.length];
  return `<div class="gen mono" style="--f:${p.f};--i:${p.i}"><span>${esc(letter)}</span></div>`;
}

// Pochette : image si disponible, sinon pochette générative (ou monogramme pour un artiste).
// size : THUMB pour les petites vignettes, cardSize() pour les cartes : la miniature au lieu de l'image entière
export function art(c, { name = '', round = false, size = 0 } = {}) {
  if (c) return `<img loading="lazy" decoding="async" src="${coverUrl(c, size)}" alt="">`;
  return round ? monogram(name) : generativeArt(name);
}

// ---------- badges ----------
// Badge de qualité : seulement pour les fichiers Lossless et Hi-Res (icône « onde » + libellé). Les formats
// compressés (Opus, AAC, MP3…) n'ont plus de puce : elle n'apprenait rien.
export function qualityBadge(t) {
  const f = t?.format;
  if (!f?.tier) return '';
  const title = esc(formatLine(f));
  const wave = icon('waveform', 'qico');
  if (f.tier === 'hires') return `<span class="qbadge hires" title="${title}">${wave}Hi-Res</span>`;
  if (f.tier === 'lossless') return `<span class="qbadge lossless" title="${title}">${wave}Lossless</span>`;
  return '';
}
export function formatLine(f) {
  if (!f) return '';
  const parts = [f.codec];
  if (f.bitDepth) parts.push(`${f.bitDepth} bit`);
  if (f.sampleRate) parts.push(`${(f.sampleRate / 1000).toFixed(f.sampleRate % 1000 ? 1 : 0)} kHz`);
  if (!f.lossless && f.bitrate) parts.push(`${Math.round(f.bitrate / 1000)} kb/s`);
  return parts.join(' · ');
}
export const explicitTag = (t) => (t?.explicit ? `<span class="xtag" title="${tr('Explicite')}">E</span>` : '');

// ---------- cartes ----------
export function albumCard(al) {
  return `<article class="card" data-go="album" data-arg="${esc(al.key)}">
    <div class="card-art">${art(al.cover, { name: al.name, size: cardSize() })}
      <button class="card-play" data-play-album="${esc(al.key)}" title="${tr('Lire')}" aria-label="${tr('Lire {name}', { name: esc(al.name) })}">${icon('play-card')}</button></div>
    <div class="card-title">${esc(al.name)}</div>
    <div class="card-sub">${esc(al.artist)}${al.year ? ` · ${al.year}` : ''}</div></article>`;
}
export function artistCard(ar) {
  return `<article class="card artist" data-go="artist" data-arg="${esc(ar.name)}">
    <div class="card-art round">${art(ar.cover, { name: ar.name, round: true, size: cardSize() })}</div>
    <div class="card-title">${esc(ar.name)}</div>
    <div class="card-sub">${plural(ar.ids.length, 'titre', 'titres')}</div></article>`;
}
export function trackCard(t, attrs, why = '') {
  return `<article class="card" ${attrs} data-id="${esc(t.id)}">
    <div class="card-art">${art(t.cover, { name: t.title, size: cardSize() })}
      <button class="card-play" ${attrs} title="${tr('Lire')}">${icon('play-card')}</button></div>
    <div class="card-title">${esc(t.title)}${explicitTag(t)}</div>
    <div class="card-sub">${esc(t.artist)}</div>${why ? `<div class="card-why" title="${esc(why)}">${esc(why)}</div>` : ''}</article>`;
}

// ---------- en-têtes ----------
// Titre de page (Accueil, Bibliothèque, Son…)
export function pageHead(title, { sub = '', extra = '' } = {}) {
  return `<header class="page-head"><div><h1 class="type-page">${esc(title)}</h1>${sub ? `<p class="page-sub">${sub}</p>` : ''}</div>${extra ? `<div class="page-extra">${extra}</div>` : ''}</header>`;
}
// En-tête des pages de collection (album, playlist, mix…), sur le fond neutre de l'application (comme Apple Music).
// `glow` (albums) : la pochette, floutée, déborde doucement autour d'elle-même.
export function hero({ type, title, meta = '', artHtml = '', round = false, actions = '', glow = '' }) {
  const cover = `<div class="hero-art${round ? ' round' : ''}">${artHtml}</div>`;
  return `<header class="hero">
    ${glow ? `<div class="hero-cover"><img class="hero-glow" decoding="async" src="${coverUrl(glow)}" alt="" aria-hidden="true">${cover}</div>` : cover}
    <div class="hero-body">
      <div class="hero-type">${type}</div>
      <h1 class="type-display hero-title${title.length > 26 ? ' long' : ''}">${esc(title)}</h1>
      ${meta ? `<div class="hero-meta">${meta}</div>` : ''}
      ${actions ? `<div class="hero-actions">${actions}</div>` : ''}
    </div></header>`;
}
export const listMeta = (lib, ids) => { const n = plural(ids.length, 'titre', 'titres'), d = lib.knownDuration(ids); return d ? `${n}, ${fmtTotal(d)}` : n; };
export function playActions(extra = '') {
  return `<button class="btn primary" data-action="play-all">${icon('play')}${tr('Lire')}</button>
    <button class="btn" data-action="shuffle-all">${icon('shuffle')}${tr('Aléatoire')}</button>${extra}`;
}
// Copier le lien de partage de la page (shell/links.js)
export const linkBtn = () => `<button class="icon-btn outline" data-link title="${tr('Partager')}" aria-label="${tr('Partager')}">${icon('share')}</button>`;
// Titre de section ; `go` en fait un lien (« Titre › ») ; `scroll` ajoute les flèches d'une étagère horizontale
export function sectionHead(title, extra = '', { scroll = false, go = '', arg = '' } = {}) {
  const arrows = scroll ? `<button class="icon-btn sm" data-shelf="-1" title="${tr('Précédent')}">${icon('chevL')}</button><button class="icon-btn sm" data-shelf="1" title="${tr('Suivant')}">${icon('chevR')}</button>` : '';
  const name = go ? `<span data-go="${esc(go)}"${arg ? ` data-arg="${esc(arg)}"` : ''}>${esc(title)}${icon('chevR')}</span>` : esc(title);
  return `<div class="section-head"><h2 class="type-section">${name}</h2>${extra || arrows ? `<div class="section-extra">${extra}${arrows}</div>` : ''}</div>`;
}

// Grande carte de « Pour toi » : image en haut, un pied teinté par sa couleur (paintFeatureCards) avec une
// accroche, un titre et un sous-titre. `inset` : l'image est posée dans la carte (collections), sinon pleine.
// `tone` : teinte de la palette Waver (mix, collections) : le pied prend sa version sombre.
export function featureCard({ attrs = '', artHtml, kicker = '', title, sub = '', src = '', hue = null, foot = '', inset = false, play = '', poster = false }) {
  // affiche (Daily Mix) : le titre et les artistes sont sur la pochette, qui prend toute la carte ; le reste en info-bulle
  if (poster) return `<article class="fcard poster" ${attrs} aria-label="${esc(title)}" title="${esc(sub ? `${title} · ${sub}` : title)}"><div class="fcard-art">${artHtml}${play}</div></article>`;
  const fc = foot || (hue != null ? `hsl(${hue} 30% 26%)` : '');
  return `<article class="fcard${inset ? ' inset' : ''}${foot ? ' toned' : ''}" ${attrs}${src ? ` data-tint="${esc(coverUrl(src))}"` : ''}${fc ? ` style="--fc:${fc}"` : ''}>
    <div class="fcard-art">${artHtml}</div>
    <div class="fcard-foot${play ? ' has-play' : ''}">${kicker ? `<span class="fcard-kicker"><span>${esc(kicker)}</span></span>` : ''}
      <b class="fcard-title">${esc(title)}</b>${sub ? `<span class="fcard-sub">${esc(sub)}</span>` : ''}${play}</div></article>`;
}
export function paintFeatureCards(root) {
  for (const el of root.querySelectorAll('.fcard[data-tint]:not([data-painted])')) {
    el.dataset.painted = '1';
    palette(el.dataset.tint).then((p) => { if (p[0] && el.isConnected) el.style.setProperty('--fc', glow(p[0], { light: 0.3, maxSat: 0.6 })); });
  }
}
export function avatarInner(settings, markSize = 14) {
  const photo = settings.get('avatar'), pseudo = String(settings.get('pseudo') || '').trim();
  if (photo) return `<img src="${esc(coverUrl(photo))}" alt="" draggable="false">`;
  return pseudo ? esc([...pseudo][0]) : waverMark({ size: markSize });
}
export function emptyState({ ic = 'note', title, text = '', actions = '' }) {
  return `<div class="empty">${icon(ic)}<div class="empty-title">${esc(title)}</div>${text ? `<p>${text}</p>` : ''}${actions ? `<div class="empty-actions">${actions}</div>` : ''}</div>`;
}
