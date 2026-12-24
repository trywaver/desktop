// Utilitaires DOM et texte.
import { tr, plural } from './i18n.js';
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// Relance une animation CSS sur un élément
export function replay(el, cls) {
  if (!el) return;
  el.classList.remove(cls);
  // relance l'animation en recalculant seulement le style (pas offsetWidth, qui forçait toute la mise en page
  // de la fenêtre, plusieurs fois à chaque changement de titre)
  void getComputedStyle(el).animationName;
  el.classList.add(cls);
}

export function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
export function fmtTotal(sec) {
  if (sec > 0 && sec < 60) return tr('< 1 min');
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return h ? tr('{h} h {m} min', { h, m }) : tr('{m} min', { m });
}
export { plural };

// Normalise pour la recherche (accents, casse)
export const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const collator = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
export const cmp = (a, b) => collator.compare(a || '', b || '');

// size : miniature carrée faite par le processus principal (THUMB), pour les petites vignettes
export const THUMB = 160;
export const TILE = 480; // tuiles de catégorie : 273 px de haut au plus en 2560 px de large, 430 en 4K
// Cartes (217 px environ) : une image de 544 à 1280 px y prendrait 1 à 4 Mo décodée, et autant dans la carte graphique,
// contre 0,4 Mo ici. Écran agrandi à plus de 150 % : la taille au-dessus, pour rester net.
export const cardSize = () => (devicePixelRatio > 1.5 ? 480 : 320);
export const coverUrl = (c, size = 0) => (c ? `waver://app/cover/${encodeURIComponent(c)}${size ? `?s=${size}` : ''}` : '');
export const trackUrl = (id) => `waver://app/track/${encodeURIComponent(id)}`;

export function greeting(d = new Date()) {
  const h = d.getHours();
  return h < 5 ? tr('Bonne nuit') : h < 12 ? tr('matin::Bonjour') : h < 18 ? tr('Bon après-midi') : tr('Bonsoir');
}
