// Couleurs tirées des pochettes : palette (fond du lecteur plein écran), fond flouté pré-calculé.
const paletteCache = new Map();
const backdropCache = new Map();

function loadImage(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}
// cache LRU : un résultat redemandé repasse en tête (la pochette du titre en cours n'est pas évincée par la navigation)
const recall = (cache, key) => { const v = cache.get(key); cache.delete(key); cache.set(key, v); return v; };
const remember = (cache, key, job, max) => {
  cache.set(key, job);
  if (cache.size > max) cache.delete(cache.keys().next().value);
  return job;
};

// Jusqu'à trois couleurs marquantes d'une pochette, de la plus présente à la moins présente,
// suffisamment différentes entre elles. Chaque couleur : [r, g, b].
export function palette(url) {
  if (!url) return Promise.resolve([]);
  if (paletteCache.has(url)) return recall(paletteCache, url);
  return remember(paletteCache, url, loadImage(url).then((img) => {
    if (!img) return [];
    try {
      const c = document.createElement('canvas');
      c.width = c.height = 32;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0, 32, 32);
      const d = g.getImageData(0, 0, 32, 32).data;
      const buckets = new Map();
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], gr = d[i + 1], b = d[i + 2];
        const max = Math.max(r, gr, b), min = Math.min(r, gr, b);
        const sat = max ? (max - min) / max : 0, lum = (max + min) / 510;
        if (lum < 0.1 || lum > 0.94) continue;
        const key = ((r >> 5) << 6) | ((gr >> 5) << 3) | (b >> 5);
        const e = buckets.get(key) || { r: 0, g: 0, b: 0, n: 0, sat: 0 };
        e.r += r; e.g += gr; e.b += b; e.n++; e.sat += sat;
        buckets.set(key, e);
      }
      const ranked = [...buckets.values()]
        .map((e) => ({ c: [e.r / e.n, e.g / e.n, e.b / e.n].map(Math.round), s: e.n * (0.25 + e.sat / e.n) }))
        .sort((a, b) => b.s - a.s);
      const out = [];
      for (const { c: col } of ranked) {
        if (out.every((o) => Math.hypot(o[0] - col[0], o[1] - col[1], o[2] - col[2]) > 70)) out.push(col);
        if (out.length === 3) break;
      }
      return out;
    } catch { return []; }
  }), 200);
}
export const dominantColor = (url) => palette(url).then((p) => p[0] || null);

// Couleurs du dégradé de fond (shell/stage-mesh.js) : les teintes qui occupent VRAIMENT la pochette, pondérées
// par leur surface (un petit détail rouge ne colore pas tout l'écran), ramenées à une luminosité de fond
// (ni blanc ni noir pur, pour que les paroles restent lisibles). → [{ rgb: [r, g, b], w: part 0-1 }], 5 au plus.
const meshCache = new Map();
export function meshPalette(url) {
  if (!url) return Promise.resolve([]);
  if (meshCache.has(url)) return recall(meshCache, url);
  return remember(meshCache, url, loadImage(url).then((img) => {
    if (!img) return [];
    try {
      const N = 48, c = document.createElement('canvas');
      c.width = c.height = N;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0, N, N);
      const d = g.getImageData(0, 0, N, N).data;
      const buckets = new Map();
      for (let i = 0; i < d.length; i += 4) {
        const key = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
        const e = buckets.get(key) || { r: 0, g: 0, b: 0, n: 0 };
        e.r += d[i]; e.g += d[i + 1]; e.b += d[i + 2]; e.n++;
        buckets.set(key, e);
      }
      // regroupe les teintes proches, de la plus présente à la moins présente
      const groups = [];
      for (const e of [...buckets.values()].sort((a, b) => b.n - a.n)) {
        const col = [e.r / e.n, e.g / e.n, e.b / e.n];
        const near = groups.find((x) => Math.hypot(x.c[0] - col[0], x.c[1] - col[1], x.c[2] - col[2]) < 52);
        if (near) { near.c = near.c.map((v, k) => (v * near.n + col[k] * e.n) / (near.n + e.n)); near.n += e.n; }
        else groups.push({ c: col, n: e.n });
      }
      const total = N * N;
      const out = groups.sort((a, b) => b.n - a.n).filter((x, i) => i === 0 || x.n / total >= 0.05).slice(0, 5);
      return out.map(({ c: [r, gg, b], n }) => {
        // en TSL : saturation un peu relevée, luminosité bornée (fond, pas aplat blanc ou noir)
        r /= 255; gg /= 255; b /= 255;
        const max = Math.max(r, gg, b), min = Math.min(r, gg, b), l0 = (max + min) / 2, dd = max - min;
        let h = 0, s = 0;
        if (dd) {
          s = dd / (1 - Math.abs(2 * l0 - 1));
          h = max === r ? ((gg - b) / dd + 6) % 6 : max === gg ? (b - r) / dd + 2 : (r - gg) / dd + 4;
        }
        s = Math.min(1, s * 1.1);
        const l = Math.min(0.52, Math.max(0.08, l0 * 0.9));
        const ch = (1 - Math.abs(2 * l - 1)) * s, x = ch * (1 - Math.abs((h % 2) - 1)), m = l - ch / 2;
        const [R, G, B] = h < 1 ? [ch, x, 0] : h < 2 ? [x, ch, 0] : h < 3 ? [0, ch, x] : h < 4 ? [0, x, ch] : h < 5 ? [x, 0, ch] : [ch, 0, x];
        return { rgb: [R + m, G + m, B + m].map((v) => Math.round(v * 255)), w: n / total };
      });
    } catch { return []; }
  }), 200);
}
// Une photo presque grise n'a pas de teinte à elle : l'artiste en reçoit une, toujours la même (choisies à la main).
const HUES = [214, 14, 262, 148, 42, 338, 190];
const hueOf = (name) => HUES[[...String(name)].reduce((a, c) => (Math.imul(a, 31) + c.codePointAt(0)) >>> 0, 7) % HUES.length];
/** aplat franc tiré d'une couleur (pochettes « Radio ») : sa teinte, vive mais claire : l'encre noire s'y lit toujours */
export function flat([r, g, b], name = '') {
  const [h, s] = toHsl(r, g, b), gray = s < 0.18;
  return `hsl(${Math.round(gray ? hueOf(name) : h)} ${gray ? 62 : Math.round(Math.min(0.78, Math.max(0.5, s)) * 100)}% 73%)`;
}
/** aplat clair tiré d'une couleur (pochettes « Les indispensables ») : sa teinte, peu saturée, très claire */
export function pastel([r, g, b]) {
  const [h, s] = toHsl(r, g, b);
  return `hsl(${Math.round(h)} ${Math.round(Math.min(0.5, s) * 100)}% 80%)`;
}

// Couleur de halo pour un fond sombre : la teinte de la pochette, saturée mais jamais claire
// (le texte blanc reste lisible quelle que soit la pochette).
export function glow([r, g, b], { light = 0.34, minSat = 0.35, maxSat = 0.8 } = {}) {
  const [h, s] = toHsl(r, g, b);
  const sat = s < 0.08 ? s : Math.max(minSat, Math.min(s, maxSat)); // un gris reste gris
  return `hsl(${Math.round(h)} ${Math.round(sat * 100)}% ${Math.round(light * 100)}%)`;
}

// Fond flouté du plein écran : calculé UNE fois par pochette dans une petite image (méthode de Waver 2.0.1) ;
// un flou CSS de 80 px serait recalculé à chaque image de l'animation.
export function blurredBackdrop(url, blur = 60, bright = 0.55) {
  if (!url) return Promise.resolve(null);
  const key = `${url}|${Math.round(blur)}|${bright}`;
  if (backdropCache.has(key)) return recall(backdropCache, key);
  return remember(backdropCache, key, loadImage(url).then((img) => {
    if (!img) return null;
    try {
      // tout le flou est cuit ici, une seule fois : l'image affichée n'a plus aucun filtre CSS
      // (un flou CSS sur une couche plein écran ralentit l'ouverture du lecteur)
      const c = document.createElement('canvas');
      c.width = c.height = 256;
      // en mémoire, pas sur la carte graphique : toBlob devait y relire l'image et bloquait l'interface jusqu'à 150 ms
      const g = c.getContext('2d', { willReadFrequently: true });
      const r = 2 + blur * 0.09; // 1 px ici ≈ 7 px à l'écran
      g.filter = `blur(${r.toFixed(1)}px) saturate(1.5) brightness(${bright})`;
      const m = Math.ceil(r * 3);
      g.drawImage(img, -m, -m, 256 + 2 * m, 256 + 2 * m);
      // encodage JPEG asynchrone (toBlob, hors du fil de l'interface) au lieu de toDataURL qui bloque l'interface
      // pendant l'encodage ; le résultat reste une URL data: (libérée avec le cache, aucune URL blob à révoquer)
      return new Promise((done) => c.toBlob((b) => {
        if (!b) return done(null);
        const fr = new FileReader();
        fr.onload = () => done(fr.result);
        fr.onerror = () => done(null);
        fr.readAsDataURL(b);
      }, 'image/jpeg', 0.85));
    } catch { return null; }
  }), 40);
}

function toHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}
export const rgb = (c) => `rgb(${c[0]} ${c[1]} ${c[2]})`;
