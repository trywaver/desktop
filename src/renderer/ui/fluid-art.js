// Affiches en dégradés fluides des « Playlists sur mesure » (docs/DESIGN.md §17) : Daily Mix et collections.
// À part de ui/mix-cover.js, qui charge des listes de titres traduites dès son import : l'écran de bienvenue
// (shell/welcome-preview.js) dessine ces affiches avant que la langue soit choisie.
// Comme un tissu de couleur : de larges bandes fondues (quatre teintes d'une même famille) en diagonale, un pli
// soyeux (une crête claire, un creux sombre), le titre centré en grand, les artistes en bas à gauche, la marque Waver en
// haut à droite. Le sens et la place des bandes dépendent du mix (graine) : chaque carte a sa composition.
import { esc } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { waverMark } from './icons.js';

const FLUIDS = [
  { a: '#14b8c8', b: '#2fd6a0', c: '#1e6fe0', d: '#0b4fa8' }, // lagon
  { a: '#ff4f6d', b: '#ff9db0', c: '#ff2d55', d: '#c8163c' }, // corail
  { a: '#ffc21a', b: '#ff8a00', c: '#ff4b2b', d: '#e0301e' }, // soleil
  { a: '#5b3df5', b: '#9a4dff', c: '#ff5fa8', d: '#2a1cb0' }, // violet
  { a: '#1fc28f', b: '#8af0c4', c: '#14a3b8', d: '#0a6b5a' }, // menthe
  { a: '#ff7a59', b: '#ffb36b', c: '#ff3d8b', d: '#7c2bd9' }, // aurore
  { a: '#e0244f', b: '#ff6a5c', c: '#a3157a', d: '#6d0f3f' }, // rubis
  { a: '#3aa0ff', b: '#7fd3ff', c: '#4b5cff', d: '#1b2f9e' }, // azur
];
const ANGLES = [165, 200, 140, 220];
const hash = (s) => [...String(s)].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0, 2166136261);

/** affiche n° `k` de la palette, composée d'après `seed` ; `names` : les artistes, en bas */
export function fluidArt(k, seed, title, names = []) {
  const f = FLUIDS[k % FLUIDS.length], h = hash(seed);
  const pos = (i) => `${((h >>> (i * 5)) % 71) + 15}%`;
  const L = [...title].length, ts = L <= 7 ? 18 : L <= 12 ? 15 : L <= 18 ? 12.5 : 11;
  const who = names.length > 1 ? tr('{names}, et bien d’autres', { names: names.join(', ') }) : names[0] || '';
  return `<div class="mix-art pz" style="--a:${f.a};--b:${f.b};--c:${f.c};--d:${f.d};--x1:${pos(0)};--x2:${pos(2)};--ang:${ANGLES[h % 4]}deg;--rot:${(h % 50) - 25}deg;--ts:${ts}cqw">
    <span class="pz-brand">${waverMark({ size: 12 })}<b>waver</b></span><p class="pz-title">${esc(title)}</p>${who ? `<p class="pz-names">${esc(who)}</p>` : ''}</div>`;
}
