// Images à partager (carte de paroles, bilan du mois) : dessinées ici, dans un canvas, aux couleurs de la pochette.
import { coverUrl } from '../core/dom.js';
import { meshPalette } from '../core/color.js';
import { waverMark } from './icons.js';

export const FORMATS = { story: [1080, 1920], carre: [1080, 1080] };
const FONT = "Inter, 'Segoe UI', system-ui, sans-serif";
const font = (weight, size) => `${weight} ${size}px ${FONT}`;

const images = new Map();
export function picture(src) {
  if (!src) return Promise.resolve(null);
  if (!images.has(src)) {
    images.set(src, new Promise((done) => {
      const img = new Image();
      img.onload = () => done(img);
      img.onerror = () => { images.delete(src); done(null); };
      img.src = src;
    }));
    if (images.size > 24) images.delete(images.keys().next().value);
  }
  return images.get(src);
}
const markSrc = () => `data:image/svg+xml,${encodeURIComponent(waverMark({ size: 96 }).replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg" color="#fff"'))}`;

// fond : les couleurs de la pochette en grandes nappes floues, comme le plein écran, assombries pour le texte
async function backdrop(g, W, H, cover) {
  const colors = (await meshPalette(cover ? coverUrl(cover) : '')).map((c) => c.rgb);
  if (!colors.length) colors.push([38, 44, 66], [18, 22, 40]);
  const n = 90, h = Math.round((n * H) / W), c = document.createElement('canvas'), b = c.getContext('2d');
  c.width = n; c.height = h;
  const ink = (rgb, a = 1) => `rgb(${rgb.join(' ')} / ${a})`;
  b.fillStyle = ink(colors[0]); b.fillRect(0, 0, n, h);
  const spots = [[0.85, 0.1, 0.75], [0.1, 0.35, 0.8], [0.9, 0.62, 0.7], [0.2, 0.95, 0.85]];
  spots.forEach(([x, y, r], i) => {
    const rgb = colors[(i + 1) % colors.length], R = r * Math.max(n, h * 0.7), s = b.createRadialGradient(x * n, y * h, 0, x * n, y * h, R);
    s.addColorStop(0, ink(rgb, 0.95)); s.addColorStop(1, ink(rgb, 0));
    b.fillStyle = s; b.fillRect(0, 0, n, h);
  });
  g.save();
  g.imageSmoothingQuality = 'high';
  g.filter = 'blur(40px)';
  g.drawImage(c, -80, -80, W + 160, H + 160);
  g.restore();
  g.fillStyle = 'rgb(0 0 0 / .26)'; g.fillRect(0, 0, W, H);
  const v = g.createLinearGradient(0, 0, 0, H);
  v.addColorStop(0, 'rgb(0 0 0 / .16)'); v.addColorStop(0.5, 'rgb(0 0 0 / 0)'); v.addColorStop(1, 'rgb(0 0 0 / .3)');
  g.fillStyle = v; g.fillRect(0, 0, W, H);
}
// image rognée au centre, coins arrondis
export function tile(g, img, x, y, size, radius) {
  g.save();
  g.beginPath(); g.roundRect(x, y, size, size, radius);
  g.fillStyle = 'rgb(255 255 255 / .12)'; g.fill();
  g.clip();
  if (img) { const s = Math.min(img.width, img.height); g.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, x, y, size, size); }
  g.restore();
}
export function cut(g, text, width) {
  if (g.measureText(text).width <= width) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}…`).width > width) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}
export function wrap(g, text, width) {
  const out = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (g.measureText(next).width <= width || !line) line = next; else { out.push(line); line = word; }
    while (g.measureText(line).width > width && line.length > 1) { // langue sans espaces, ou mot très long
      let k = line.length - 1;
      while (k > 1 && g.measureText(line.slice(0, k)).width > width) k--;
      out.push(line.slice(0, k)); line = line.slice(k);
    }
  }
  if (line) out.push(line);
  return out;
}
async function signature(g, H, margin) {
  const m = await picture(markSrc());
  if (m) g.drawImage(m, margin - 6, H - margin - 58, 58, 58);
  g.font = font(700, 40); g.fillStyle = 'rgb(255 255 255 / .92)'; g.textBaseline = 'middle'; g.textAlign = 'left';
  g.fillText('Waver', margin + 64, H - margin - 28);
}

/** prépare l'image : fond et signature ; paint(g, W, H, marge) dessine le contenu. Les pochettes sont chargées avant. */
export async function makeCard(canvas, { format = 'story', cover = '', paint }) {
  const [W, H] = FORMATS[format], margin = 92;
  await document.fonts.load(font(700, 80));
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  await backdrop(g, W, H, cover);
  await paint(g, W, H, margin);
  await signature(g, H, margin);
  canvas.width = W; canvas.height = H; // d'un coup : l'aperçu ne clignote pas
  canvas.getContext('2d').drawImage(c, 0, 0);
  return canvas;
}

export async function lyricsCard(canvas, { track, lines, format }) {
  const art = await picture(track.cover ? coverUrl(track.cover) : '');
  return makeCard(canvas, {
    format, cover: track.cover,
    paint(g, W, H, M) {
      const size = 148, x = M + size + 34, w = W - x - M;
      tile(g, art, M, M, size, 22);
      g.textBaseline = 'alphabetic'; g.textAlign = 'left';
      g.font = font(700, 44); g.fillStyle = '#fff'; g.fillText(cut(g, track.title || '', w), x, M + 66);
      g.font = font(500, 38); g.fillStyle = 'rgb(255 255 255 / .7)'; g.fillText(cut(g, track.artist || '', w), x, M + 118);
      // paroles : aussi grandes que la place le permet, lignes séparées comme dans le plein écran
      const top = M + size + 70, room = H - M - 58 - 60 - top, width = W - 2 * M;
      let px = format === 'story' ? 104 : 84, rows = [], total = 0;
      for (; px > 34; px -= 2) {
        g.font = font(700, px);
        rows = lines.map((l) => wrap(g, l, width));
        total = rows.reduce((n, r) => n + r.length * px * 1.2, 0) + (rows.length - 1) * px * 0.42;
        if (total <= room) break;
      }
      let y = top + (format === 'story' ? (room - total) / 2 : Math.max(0, (room - total) / 2)) + px * 0.95;
      g.font = font(700, px); g.fillStyle = '#fff';
      for (const r of rows) { for (const t of r) { g.fillText(t, M, y); y += px * 1.2; } y += px * 0.42; }
    },
  });
}

export async function cardBytes(canvas) {
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

/** bilan : { title, minutes, sub, artists: [{ name, sub, photo }], tracks: [{ title, sub, cover }] } */
export async function recapCard(canvas, { format, heading, big, unit, sub, artistsTitle, tracksTitle, artists, tracks }) {
  // la pochette du premier titre : toujours carrée et nette (des photos d'artistes ont des bandes blanches)
  const lead = tracks[0]?.cover || artists[0]?.photo || '';
  const [hero, ...pics] = await Promise.all([lead, ...artists.map((a) => a.photo), ...tracks.map((t) => t.cover)].map((c) => picture(c ? coverUrl(c) : '')));
  return makeCard(canvas, {
    format, cover: lead,
    paint(g, W, H, M) {
      const tall = format === 'story', n = tall ? 5 : 3;
      g.textBaseline = 'alphabetic'; g.textAlign = 'left';
      let y = M;
      if (tall) { tile(g, hero, M, M, 500, 32); y += 500 + 104; } else { tile(g, hero, W - M - 270, M, 270, 24); y += 46; }
      const w = tall ? W - 2 * M : W - 2 * M - 310;
      const fit = (text, weight, size) => { while (size > 24 && (g.font = font(weight, size), g.measureText(text).width > w)) size -= 2; };
      fit(heading, 600, 44);
      g.fillStyle = 'rgb(255 255 255 / .78)'; g.fillText(cut(g, heading, w), M, y);
      y += tall ? 142 : 118;
      g.font = font(800, tall ? 150 : 122); g.fillStyle = '#fff'; g.fillText(big, M - 4, y);
      const bw = g.measureText(big).width;
      g.font = font(700, 48); g.fillText(cut(g, unit, w - bw - 24), M + bw + 20, y);
      y += 66;
      fit(sub, 500, 36); g.fillStyle = 'rgb(255 255 255 / .74)'; g.fillText(cut(g, sub, w), M, y);
      y += tall ? 120 : 104;
      const gap = 56, col = (W - 2 * M - gap) / 2, size = 92, step = 120;
      const list = (x, title, rows, images, round) => {
        g.font = font(700, 40); g.fillStyle = '#fff'; g.fillText(cut(g, title, col), x, y);
        rows.slice(0, n).forEach((r, i) => {
          const ty = y + 40 + i * step, tx = x + size + 24;
          tile(g, images[i], x, ty, size, round ? size / 2 : 14);
          g.font = font(700, 33); g.fillStyle = '#fff'; g.fillText(cut(g, r.name, col - size - 24), tx, ty + size / 2 - 4);
          g.font = font(500, 28); g.fillStyle = 'rgb(255 255 255 / .7)'; g.fillText(cut(g, r.sub, col - size - 24), tx, ty + size / 2 + 34);
        });
      };
      list(M, artistsTitle, artists, pics.slice(0, artists.length), true);
      list(M + col + gap, tracksTitle, tracks, pics.slice(artists.length), false);
    },
  });
}
