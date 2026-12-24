// Pochettes des sélections (state/selections.js, docs/DESIGN.md) : « Les indispensables », « Radio » et « Hits ».
//   this   un bandeau clair en haut (teinte tirée de la photo), « Les indispensables » et la marque Waver, puis la photo,
//          bord net, à la même hauteur sur toutes les cartes
//   radio  un aplat à la teinte de la photo, l'artiste au centre, deux de ses voisins derrière lui
//   lost   « Aimés mais oubliés » : la photo d'un artiste en noir sur un aplat abricot, comme une vieille affiche, et le
//          titre en grand dessous
//   hits   trois bandes inclinées, une couleur et un artiste chacune (photo en noir sur la couleur, comme une
//          sérigraphie), et le thème en très grand
// Les photos viennent du catalogue (state/photos.js) quand la pochette approche de l'écran ; en attendant, l'initiale.
import { esc, coverUrl, cardSize } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { icon, waverMark } from './icons.js';
import { artistPhoto, knownPhoto, photoTone } from '../state/photos.js';
import { pastel, flat } from '../core/color.js';
import { selectionArg, selectionTitle, withNames } from '../state/selections.js';

const photo = (src) => `<img src="${esc(coverUrl(src, cardSize()))}" alt="" decoding="async" draggable="false">`;
function face(a, cls = '') {
  const src = knownPhoto(a.name)?.square;
  return `<span class="sel-face ${cls}" data-face="${esc(a.name)}" data-face-id="${esc(a.id || a.browseId || '')}">${src ? photo(src) : `<i aria-hidden="true">${esc([...String(a.name || '?')][0])}</i>`}</span>`;
}
const top = (label) => `<div class="sel-top">${waverMark({ size: 12 })}<b>${esc(label)}</b></div>`;
// taille du nom : il tient sur une ligne jusqu'à une quinzaine de lettres, puis passe sur deux (big2), sans couper un mot
function size(s, big, big2, width) {
  const n = [...s].length, one = width / Math.max(1, n);
  if (n <= 15 || !/\s/.test(s)) return Math.min(big, Math.max(5.4, one));
  const word = Math.max(...s.split(/\s+/).map((w) => [...w].length));
  return Math.max(5.4, Math.min(big2, width / Math.max(word, n / 2 + 3)));
}
const tone = (name, fn) => { const c = knownPhoto(name)?.tone; return c ? `--sel:${fn(c, name)};` : ''; };

export function essentialsArt(a) {
  return `<div class="mix-art sel sel-this" data-tone="${esc(a.name)}" style="${tone(a.name, pastel)}">
    ${face(a, 'lead')}<p class="sel-head">${esc(tr('Les indispensables'))}</p><span class="sel-brand">${waverMark({ size: 12 })}<b>waver</b></span></div>`;
}
export function radioArt(a, sides = []) {
  return `<div class="mix-art sel sel-radio" data-tone="${esc(a.name)}" style="${tone(a.name, flat)}--ns:${size(a.name, 15.5, 11, 165).toFixed(1)}cqw">
    ${top(tr('affiche::Radio'))}${sides.slice(0, 2).map((s, i) => face(s, i ? 'right' : 'left')).join('')}${face(a, 'lead')}<p class="sel-name">${esc(a.name)}</p></div>`;
}
export function forgottenArt(name) {
  return `<div class="mix-art sel sel-lost"><div class="sel-print">${face({ name: name || 'Waver' }, 'lead')}</div>
    ${top(tr('Coups de cœur'))}<p class="sel-name">${esc(tr('Aimés mais oubliés'))}</p></div>`;
}
// taille du mot d'une liste : il remplit la largeur de la pochette, quelle que soit la langue (mesuré une fois par mot).
// Mesuré avant l'arrivée de la police (première page affichée), il serait trop grand ou trop petit : repris à son arrivée
const fits = new Map();
document.fonts.addEventListener('loadingdone', () => {
  fits.clear();
  for (const el of document.querySelectorAll('.sel-hits')) el.style.setProperty('--ws', `${wordSize(el.querySelector('.sel-word').textContent, el.classList.contains('wide')).toFixed(1)}cqw`);
});
function wordSize(word, wide) {
  if (!fits.has(word)) {
    const p = document.createElement('p');
    p.className = `sel-word probe${wide ? ' wide' : ''}`; p.textContent = word; p.style.setProperty('--ws', '100px');
    document.body.append(p);
    const w = p.offsetWidth; p.remove();
    if (!w) return 24;
    fits.set(word, Math.min(wide ? 46 : 34, 9000 / w));
  }
  return fits.get(word);
}
export function hitsArt(h) {
  const wide = [...h.word].length <= 5; // un mot court s'étale, un mot long se resserre
  return `<div class="mix-art sel sel-hits${wide ? ' wide' : ''}" style="--b:${h.b};--i:${h.i};--ws:${wordSize(h.word, wide).toFixed(1)}cqw">
    <div class="sel-strips">${h.faces.map(([name, id], i) => `<span style="--c:${h.c[i]}">${face({ name, id })}</span>`).join('')}</div>
    ${top(h.kicker)}<p class="sel-word">${esc(h.word)}</p></div>`;
}

/** carte d'étagère ; kind : this | radio | hits */
export function selectionCard(kind, a, { sides = [] } = {}) {
  const arg = selectionArg(kind, a), title = selectionTitle({ kind, id: a.id, name: a.name });
  const artHtml = kind === 'hits' ? hitsArt(a) : kind === 'radio' ? radioArt(a, sides) : essentialsArt(a);
  const sub = kind === 'hits' ? withNames(a.faces) : kind === 'radio' ? withNames(sides) || tr('Ses titres et ceux d’artistes proches') : tr('Ses titres les plus écoutés, réunis dans une playlist.');
  return `<article class="card sel-card" data-go="selection" data-arg="${esc(arg)}"><div class="card-art">${artHtml}<button class="card-play" data-play-sel="${esc(arg)}" title="${tr('Lire')}" aria-label="${esc(tr('Lire {name}', { name: title }))}">${icon('play-card')}</button></div>
    <div class="card-title">${esc(title)}</div><div class="card-sub two">${esc(sub)}</div></article>`;
}

/** pose les photos et les teintes des pochettes d'une page quand elles approchent de l'écran → fonction d'arrêt */
export function paintSelections(root, view = root) {
  const fill = (art) => {
    for (const el of art.querySelectorAll('.sel-face')) {
      if (el.querySelector('img')) continue;
      artistPhoto(el.dataset.face, el.dataset.faceId).then((p) => {
        if (!p?.square || !el.isConnected || el.querySelector('img')) return;
        const img = new Image();
        img.alt = ''; img.decoding = 'async'; img.draggable = false; img.className = 'late';
        img.onload = () => { el.replaceChildren(img); requestAnimationFrame(() => img.classList.add('in')); };
        img.src = coverUrl(p.square, cardSize());
      });
    }
    if (art.dataset.tone) {
      const f = art.querySelector('.sel-face.lead');
      artistPhoto(art.dataset.tone, f?.dataset.faceId).then(() => photoTone(art.dataset.tone)).then((c) => { if (c && art.isConnected) art.style.setProperty('--sel', (art.classList.contains('sel-radio') ? flat : pastel)(c, art.dataset.tone)); });
    }
  };
  const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { io.unobserve(e.target); fill(e.target); } }, { root: view, rootMargin: '300px' });
  const watch = (el = root) => el.querySelectorAll('.sel').forEach((x) => { if (!x.dataset.seen) { x.dataset.seen = '1'; io.observe(x); } });
  watch();
  return { watch, stop: () => io.disconnect() };
}
