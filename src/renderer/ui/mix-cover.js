// Pochettes Waver : Daily Mix, collections, playlists sans image (docs/DESIGN.md §9).
//
// Ce qui fait une pochette Waver :
//   - un bandeau de tête, comme celui d'un magazine : l'étiquette (« DAILY MIX », « COLLECTION ») en capitales larges et
//     espacées à gauche, le numéro à droite derrière la barre inclinée de Waver (en couleur d'accent), un filet dessous ;
//   - une palette choisie à la main (aplat, encre, accent), jamais un dégradé au hasard ;
//   - un bloc de texte en Archivo gras (les artistes du mix, le nom de la collection), aligné sur la même marge ;
//   - un grain de papier très léger, fixe.
// Daily Mix : une seule composition, d'un mix à l'autre seule la palette change (la rangée se lit comme une série).
// Tout est en cqw (fraction de la largeur de la pochette) : la même composition sert de la vignette de 160 px à
// l'en-tête de 232 px de la page du mix. Rien n'est tiré au hasard à l'affichage : la palette dépend du numéro du
// mix, une pochette reste la même toute la journée.
// Les pochettes officielles (albums, titres) ne passent jamais par ici : elles sont affichées telles quelles.
import { esc, coverUrl, TILE } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { waverMark } from './icons.js';
import { fluidArt } from './fluid-art.js';
import { mixName } from '../state/mix-names.js';

// ---- palettes : aplat (f), encre (i), accent (a) ----
export const PALETTES = {
  outremer: { f: '#2335c8', i: '#f3f0e8', a: '#ff8a4c' },
  os:       { f: '#e8e2d6', i: '#17161a', a: '#d2432c' },
  abricot:  { f: '#f0a062', i: '#1d1612', a: '#2b3ec2' },
  sang:     { f: '#5c1e26', i: '#f2e6d8', a: '#f1b43f' },
  graphite: { f: '#17181c', i: '#f1f0ea', a: '#ff6b4f' },
  mousse:   { f: '#2b3a2b', i: '#e7eed8', a: '#d6ea70' },
  lilas:    { f: '#b9a8ea', i: '#1a1530', a: '#ff4f3a' },
  glace:    { f: '#d3e1e7', i: '#0f1f29', a: '#2346ff' },
  nuit:     { f: '#141a3c', i: '#e9ecff', a: '#7d95ff' },
};
// collections : une icône, une palette
const COLLECTIONS = {
  liked: { ic: 'heartFill', pal: 'sang', title: 'Coups de cœur', fluid: 6 },
  recent: { ic: 'clock', pal: 'glace', title: 'Historique', fluid: 7 },
  local: { ic: 'folder', pal: 'mousse', title: 'Sur cet ordinateur', fluid: 4 },
  essentials: { ic: 'star', pal: 'lilas', title: 'Tes indispensables', fluid: 3 },
};

const hash = (s) => [...String(s)].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0, 2166136261);
const vars = (p) => `--f:${p.f};--i:${p.i};--a:${p.a}`;

const pic = (src, pos = '') => `<img src="${esc(coverUrl(src))}" alt="" loading="lazy" decoding="async" draggable="false"${pos ? ` style="object-position:${pos}"` : ''}>`;

const mast = (label, no = '') => `<div class="ca-mast"><span class="ca-label">${esc(label)}</span>${no ? `<span class="ca-no"><i aria-hidden="true"></i>${esc(no)}</span>` : ''}</div>`;
const grain = '<span class="ca-grain" aria-hidden="true"></span>';

// ---- « Playlists sur mesure » : Daily Mix et collections en dégradés fluides (ui/fluid-art.js) ----
const MIX_FLUIDS = [0, 1, 2, 5, 4, 7];
/** Pochette d'un Daily Mix (carte de l'accueil, en-tête de sa page) */
export function mixArt(m) {
  const lead = m.lead?.name;
  const names = [...(lead ? [lead] : []), ...(m.artists || []).filter((x) => x !== lead)].slice(0, 5);
  return fluidArt(MIX_FLUIDS[(Math.max(1, m.n || 1) - 1) % MIX_FLUIDS.length], m.id || String(m.n), mixName(m), names);
}
/** Pochette d'une collection (coups de cœur, historique, fichiers locaux, indispensables) ; `names` : ses artistes */
export function collectionArt(id, names = []) {
  const c = COLLECTIONS[id] || COLLECTIONS.liked;
  return fluidArt(c.fluid, id, tr(c.title), names);
}

// ---- Catégories (Explorer, Rechercher) : la bichromie ----
// La photo d'un artiste de la catégorie (sinon une pochette) en deux tons, comme une sérigraphie : les ombres prennent
// la teinte foncée de la catégorie (jamais le noir), les clairs sa teinte vive, celle de l'aplat. Un filtre SVG par
// catégorie (luminance, puis table de couleurs) ; les tons moyens sont relevés pour que la tuile reste lumineuse.
const hsl2rgb = (h, s, l) => {
  s /= 100; l /= 100;
  const a = s * Math.min(l, 1 - l), f = (n) => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [f(0), f(8), f(4)];
};
const vivid = (c) => [c.h, Math.min(82, c.s + 16), 58];
export const catColor = (c) => { const [h, s, l] = vivid(c); return `hsl(${h} ${s}% ${l}%)`; };
const catVars = (c) => `--cat:${catColor(c)}`;
function duoFilter(c) {
  const lo = hsl2rgb(c.h, Math.min(70, c.s + 4), 22), hi = hsl2rgb(...vivid(c));
  const ch = (i) => [0, 0.42, 0.84, 1].map((t) => (lo[i] + (hi[i] - lo[i]) * t).toFixed(3)).join(' ');
  return `<filter id="duo-${esc(c.id)}" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${'.2126 .7152 .0722 0 0 '.repeat(3)}0 0 0 1 0"/><feComponentTransfer><feFuncR type="table" tableValues="${ch(0)}"/><feFuncG type="table" tableValues="${ch(1)}"/><feFuncB type="table" tableValues="${ch(2)}"/></feComponentTransfer></filter>`;
}
/** les filtres de bichromie d'une liste de catégories (une fois par page) */
export const duoDefs = (list) => `<svg class="duo-defs" aria-hidden="true" focusable="false">${list.map(duoFilter).join('')}</svg>`;
const duo = (src, id, size) => (src ? `<img class="duo" src="${esc(coverUrl(src, size))}" alt="" decoding="async" draggable="false" style="filter:url(#duo-${esc(id)})">` : '');
/** fait apparaître en fondu les images en bichromie d'un conteneur, une fois chargées */
export function revealDuo(root) {
  for (const img of root.querySelectorAll('img.duo:not(.in)')) {
    if (img.complete && img.naturalWidth) img.classList.add('in');
    else img.addEventListener('load', () => img.classList.add('in'), { once: true });
  }
}
/** Tuile 16:9 de « Parcourir les catégories » */
export function categoryTile(c, src = '') {
  return `<button class="ptile" data-cat="${esc(c.id)}" style="${catVars(c)}">${duo(src, c.id, TILE)}<span class="ptile-name">${esc(c.title)}</span></button>`;
}
/** Pose l'image d'une tuile affichée sans image (photo arrivée après coup) */
export function setTileImage(tile, src) {
  if (!src || tile.querySelector('img.duo')) return;
  tile.insertAdjacentHTML('afterbegin', duo(src, tile.dataset.cat, TILE));
  revealDuo(tile);
}
// ---- classements « Top 100 » : carte claire, « Top 100 » et la marque, le pays en gras, puis une grille de 6 × 4 carrés
// aux couleurs de son drapeau (de gauche à droite), un peu plus sombres vers le bas, avec un léger désordre fixe ----
const rgb = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
function chartCells(c) {
  const stops = (c.flag || ['#d92b3a', '#f27a84', '#fde3e5']).map(rgb), out = [];
  for (let r = 0; r < 4; r++) {
    for (let k = 0; k < 6; k++) {
      const x = (k / 5) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x)), t = x - i;
      const jitter = ((hash(`${c.id}:${r}:${k}`) % 100) / 100 - 0.5) * 0.14;
      const dark = r * 0.07 + jitter;
      const col = stops[i].map((v, n) => Math.round(Math.max(0, Math.min(255, (v + (stops[i + 1][n] - v) * t) * (1 - dark)))));
      out.push(`<i style="background:rgb(${col.join(' ')})"></i>`);
    }
  }
  return out.join('');
}
/** Pochette d'un classement (carte d'Explorer, en-tête de sa page) */
export function chartArt(c) {
  return `<div class="mix-art chart100"><div class="c100-head"><b>${esc(tr('Top 100'))}</b>${waverMark({ size: 12 })}</div>
    <p class="c100-place">${esc(c.place || c.title)}</p><div class="c100-grid" aria-hidden="true">${chartCells(c)}</div></div>`;
}
// Pochette d'une catégorie (en-tête de sa page) : un classement, ou la bichromie en carré avec le nom en grand
export function categoryArt(c, src = '') {
  if (c.chart) return chartArt(c);
  return `<div class="mix-art ed-genre" style="${catVars(c)}">${duoDefs([c])}${duo(src, c.id)}${mast(tr('Catégorie'))}<p class="ed-name">${esc(c.title)}</p>${grain}</div>`;
}

// Playlist sans image et sans quatre pochettes pour une mosaïque : une pochette Waver à son nom. Une pochette d'un de
// ses titres posée dans le vide (famille « minimal »), ou, playlist vide, son nom en grand. Palette tirée du nom.
const PLAYLIST_PALETTES = ['os', 'glace', 'abricot', 'lilas', 'outremer', 'mousse', 'sang', 'nuit', 'graphite'];
export function playlistArt(name, covers = []) {
  const pal = PLAYLIST_PALETTES[hash(name || 'playlist') % PLAYLIST_PALETTES.length], p = PALETTES[pal];
  const title = `<p class="ca-title${covers[0] ? ' beside' : ''}">${esc(name || tr('Playlist'))}</p>`;
  const frame = covers[0] ? `<div class="ca-frame">${pic(covers[0])}</div>` : '';
  return `<div class="mix-art ca ca-playlist${covers[0] ? ' ca-minimal' : ''}" data-pal="${pal}" style="${vars(p)}">${mast(tr('Playlist'))}${frame}${title}${grain}</div>`;
}
