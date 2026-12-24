// Ton du fond d'écran perso derrière les icônes posées dessus (rail et flèches à gauche, boutons de fenêtre
// en haut à droite) : « dark » → icônes blanches, « light » → icônes noires (styles/wall.css).
//
// On lit l'image une seule fois, réduite à 64 px, puis on refait le calcul à chaque réglage : cadrage « cover »
// de la fenêtre (image agrandie du flou, comme .wall-img), teinte de l'appli (Transparence) puis Assombrir.
// Les icônes passent en noir quand le blanc n'offre plus un contraste de 3:1 (minimum pour des icônes).
const SIZE = 64;
const LIGHT_ABOVE = 0.3; // luminance relative : 1,05 / (0,3 + 0,05) = 3:1 contre le blanc
let cache = { src: '', img: null };

function load(src) {
  if (cache.src === src && cache.img) return Promise.resolve(cache.img);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      const k = SIZE / Math.max(img.naturalWidth, img.naturalHeight);
      const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0, w, h);
      cache = { src, img: { data: g.getImageData(0, 0, w, h).data, w, h } };
      resolve(cache.img);
    };
    img.onerror = () => reject(new Error('image illisible'));
    img.src = src;
  });
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);

// Couleur moyenne de l'image sous une zone de la fenêtre (px), avec le cadrage « cover » centré de .wall-img
function average({ data, w, h }, zone, box) {
  const s = Math.max(box.w / w, box.h / h);
  const ox = box.x + (box.w - w * s) / 2, oy = box.y + (box.h - h * s) / 2;
  const x0 = clamp(Math.floor((zone.x - ox) / s), 0, w - 1), x1 = clamp(Math.ceil((zone.x + zone.w - ox) / s), x0 + 1, w);
  const y0 = clamp(Math.floor((zone.y - oy) / s), 0, h - 1), y1 = clamp(Math.ceil((zone.y + zone.h - oy) / s), y0 + 1, h);
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4, a = data[i + 3] / 255;
      r += data[i] * a; g += data[i + 1] * a; b += data[i + 2] * a; n++;
    }
  }
  return [r / n, g / n, b / n];
}

// src : adresse de l'image ; glass : opacité de la teinte (0–1) ; dim : assombrissement (0–1) ;
// blur : flou en px ; bgRgb : [r, g, b] du fond du thème
export async function wallTone(src, { glass, dim, blur, bgRgb }) {
  const img = await load(src);
  const W = window.innerWidth, H = window.innerHeight;
  const pad = blur * 2 + 4; // .wall-img déborde de la fenêtre de ce qu'il faut pour le flou
  const box = { x: -pad, y: -pad, w: W + pad * 2, h: H + pad * 2 };
  const seen = (rgb) => rgb.map((c, i) => (c * (1 - glass) + bgRgb[i] * glass) * (1 - dim));
  const tone = (zone) => (luminance(seen(average(img, zone, box))) > LIGHT_ABOVE ? 'light' : 'dark');
  return {
    left: tone({ x: 0, y: 0, w: 180, h: H }),           // rail et flèches Précédent / Suivant
    right: tone({ x: W - 150, y: 0, w: 150, h: 48 }),   // réduire, agrandir, fermer
  };
}

// Couleur dominante du fond d'écran, pour accorder les pochettes Waver (réglage « Pochettes aux couleurs du fond ») :
// moyenne circulaire des teintes, pondérée par la saturation et la luminosité de chaque pixel, pour que la couleur
// qui « se voit » l'emporte sur les gris et les noirs. Renvoie { h: 0–360, s: 0–1 } (s faible : fond presque gris).
export async function wallHue(src) {
  const { data } = await load(src);
  let x = 0, y = 0, wsum = 0, n = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), c = max - min;
    n++;
    if (c < 0.04) continue;
    let h = max === r ? ((g - b) / c) % 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4;
    h *= 60;
    const sat = c / (1 - Math.abs(max + min - 1) || 1);
    const w = sat * Math.min(1, max * 1.6) * c; // couleurs franches et assez claires d'abord
    x += Math.cos((h * Math.PI) / 180) * w; y += Math.sin((h * Math.PI) / 180) * w; wsum += w;
  }
  if (!wsum || !n) return { h: 230, s: 0 };
  const h = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  // force de la teinte : cohérence des couleurs × part de pixels colorés
  const s = clamp((Math.hypot(x, y) / wsum) * Math.min(1, (wsum / n) * 6), 0, 1);
  return { h: Math.round(h), s: +s.toFixed(2) };
}
