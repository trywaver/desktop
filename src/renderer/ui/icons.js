// Jeu d'icônes Waver (24×24) + la marque Waver.
// Formes pleines et arrondies, découpes nettes, traits épais pour les actions. Signature : une barre inclinée
// à 13° revient dans le dessin (porte de la maison, reflet de la loupe, pistes du mixeur, guillemets
// des paroles, rayures de la corbeille, forme d'onde).
// Les tracés sont construits à partir de primitives (capsules, cercles, engrenage) pour des proportions exactes.
// Classes : « f » forme pleine, « fr » forme pleine aux angles adoucis ; sans classe : trait (épaisseur en CSS).
const T = Math.tan((13 * Math.PI) / 180); // inclinaison des barres
const n2 = (v) => +v.toFixed(2);

const f = (...d) => d.map((x) => `<path class="f" d="${x}"/>`).join(''); // formes unies
const fe = (...d) => `<path class="f" fill-rule="evenodd" d="${d.join('')}"/>`; // forme + découpes
const fr = (...d) => d.map((x) => `<path class="fr" d="${x}"/>`).join('');
const s = (...d) => d.map((x) => `<path d="${x}"/>`).join('');

// polygone aux angles adoucis (rayon r)
function rpoly(pts, r) {
  const at = (p, q) => { const d = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [n2(p[0] + ((q[0] - p[0]) / d) * r), n2(p[1] + ((q[1] - p[1]) / d) * r)]; };
  return pts.map((p, i) => {
    const a = at(p, pts[(i + pts.length - 1) % pts.length]), b = at(p, pts[(i + 1) % pts.length]);
    return `${i ? 'L' : 'M'}${a}Q${p} ${b}`;
  }).join('') + 'Z';
}
// capsule de (x1, y1) à (x2, y2), rayon r
function cap(x1, y1, x2, y2, r) {
  const L = Math.hypot(x2 - x1, y2 - y1) || 1, nx = (-(y2 - y1) / L) * r, ny = ((x2 - x1) / L) * r;
  return `M${n2(x1 + nx)} ${n2(y1 + ny)}L${n2(x2 + nx)} ${n2(y2 + ny)}A${r} ${r} 0 0 0 ${n2(x2 - nx)} ${n2(y2 - ny)}`
    + `L${n2(x1 - nx)} ${n2(y1 - ny)}A${r} ${r} 0 0 0 ${n2(x1 + nx)} ${n2(y1 + ny)}Z`;
}
// barre inclinée, centrée en (cx, cy), demi-hauteur h
const bar = (cx, cy, h, r) => cap(cx + T * h, cy - h, cx - T * h, cy + h, r);
const circle = (cx, cy, r) => `M${n2(cx - r)} ${cy}a${r} ${r} 0 1 0 ${n2(2 * r)} 0a${r} ${r} 0 1 0 ${n2(-2 * r)} 0Z`;
const rrect = (x, y, w, h, r) => `M${n2(x + r)} ${y}h${n2(w - 2 * r)}a${r} ${r} 0 0 1 ${r} ${r}v${n2(h - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${r}`
  + `h${n2(2 * r - w)}a${r} ${r} 0 0 1 ${-r} ${-r}v${n2(2 * r - h)}a${r} ${r} 0 0 1 ${r} ${-r}Z`;
// arc épais aux bouts ronds (reflets), angles en degrés, sens horaire
function arcCap(cx, cy, R, a0, a1, w) {
  const r = w / 2, rad = (a) => (a * Math.PI) / 180;
  const p = (rr, a) => `${n2(cx + rr * Math.cos(rad(a)))} ${n2(cy + rr * Math.sin(rad(a)))}`;
  return `M${p(R + r, a0)}A${R + r} ${R + r} 0 0 1 ${p(R + r, a1)}A${r} ${r} 0 0 1 ${p(R - r, a1)}`
    + `A${R - r} ${R - r} 0 0 0 ${p(R - r, a0)}A${r} ${r} 0 0 1 ${p(R + r, a0)}Z`;
}
// étoile à quatre branches aux flancs creusés
const star4 = (cx, cy, R, k) => `M${cx} ${n2(cy - R)}Q${n2(cx + k)} ${n2(cy - k)} ${n2(cx + R)} ${cy}Q${n2(cx + k)} ${n2(cy + k)} ${cx} ${n2(cy + R)}`
  + `Q${n2(cx - k)} ${n2(cy + k)} ${n2(cx - R)} ${cy}Q${n2(cx - k)} ${n2(cy - k)} ${cx} ${n2(cy - R)}Z`;
// engrenage aux dents arrondies (profil lissé), percé au centre
function gear(cx, cy, R, r, teeth, hole) {
  let d = '';
  const N = teeth * 12;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2 - Math.PI / 2;
    const t = Math.max(0, Math.min(1, (Math.cos(a * teeth) + 0.2) / 0.6));
    const rr = r + (R - r) * t * t * (3 - 2 * t);
    d += `${i ? 'L' : 'M'}${n2(cx + rr * Math.cos(a))} ${n2(cy + rr * Math.sin(a))}`;
  }
  return `${d}Z${circle(cx, cy, hole)}`;
}

const HOUSE = 'M10.62 3.75a2.2 2.2 0 0 1 2.76 0l6.3 5.1c.52.42.82 1.05.82 1.71v8.24A2.2 2.2 0 0 1 18.3 21H5.7a2.2 2.2 0 0 1-2.2-2.2v-8.24c0-.66.3-1.29.82-1.71z';
const HEART = 'M12 20.4c-.28 0-.55-.09-.77-.26C8.1 17.7 3 13.9 3 9.1 3 6.3 5.2 4 7.9 4c1.68 0 3.18.86 4.1 2.2C12.92 4.86 14.42 4 16.1 4 18.8 4 21 6.3 21 9.1c0 4.8-5.1 8.6-8.23 11.04-.22.17-.49.26-.77.26z';
const SPEAKER = 'M3.5 9.6c0-.6.5-1.1 1.1-1.1h2.6l4.1-3.6c.7-.6 1.7-.1 1.7.8v12.6c0 .9-1 1.4-1.7.8l-4.1-3.6H4.6c-.6 0-1.1-.5-1.1-1.1z';
const TRAY = 'M3 14.6c0-.55.45-1 1-1h3.4c.46 0 .86.31.97.76l.33 1.33c.11.45.51.76.97.76h4.66c.46 0 .86-.31.97-.76l.33-1.33c.11-.45.51-.76.97-.76H20c.55 0 1 .45 1 1V18a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z';
const FOLDER = 'M3 7.2C3 5.98 3.98 5 5.2 5h3.6c.58 0 1.14.23 1.55.64L11.8 7h7c1.22 0 2.2.98 2.2 2.2v8.6c0 1.22-.98 2.2-2.2 2.2H5.2C3.98 20 3 19.02 3 17.8z';
const BUBBLE = 'M5.5 3.8h13A2.5 2.5 0 0 1 21 6.3v8.2a2.5 2.5 0 0 1-2.5 2.5h-7.3l-4.3 3.5c-.65.53-1.4.07-1.4-.77V17A2.5 2.5 0 0 1 3 14.5V6.3a2.5 2.5 0 0 1 2.5-2.5z';
const BIN = 'M5.8 8.2h12.4l-.85 10.9A2.1 2.1 0 0 1 15.26 21H8.74a2.1 2.1 0 0 1-2.09-1.9z';
const FLOPPY = 'M3.5 6A2.5 2.5 0 0 1 6 3.5h9.4c.66 0 1.3.26 1.77.73l2.6 2.6c.47.47.73 1.1.73 1.77V18a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 18z';
const TRIANGLE = 'M10.27 4.2a2 2 0 0 1 3.46 0l7.5 13a2 2 0 0 1-1.73 3H4.5a2 2 0 0 1-1.73-3z';
const LETTER_E = 'M8.5 8.4c0-.77.63-1.4 1.4-1.4h4.6a1.1 1.1 0 0 1 0 2.2h-3.8v1.7h3.4a1.1 1.1 0 0 1 0 2.2h-3.4v1.7h3.8a1.1 1.1 0 0 1 0 2.2H9.9c-.77 0-1.4-.63-1.4-1.4z';
const HANDS = 'M13.15 6.8v4.56L16 13.12a1.15 1.15 0 0 1-1.2 1.96l-3.4-2.1A1.15 1.15 0 0 1 10.85 12V6.8a1.15 1.15 0 0 1 2.3 0z';
const REPEAT = 'M4 11.5V10a3.5 3.5 0 0 1 3.5-3.5h12M16.5 3.5l3 3-3 3M20 12.5V14a3.5 3.5 0 0 1-3.5 3.5h-12M7.5 20.5l-3-3 3-3';
const along = (cx, y) => cx - T * (y - 12); // abscisse d'une piste inclinée du mixeur à la hauteur y
// mixeur au trait : les trois pistes inclinées, coupées autour de leur bouton (anneau de rayon r)
function soundTracks(r) {
  const gap = (r + 1) / Math.hypot(1, T), out = [];
  for (const [cx, ky] of [[6, 15.4], [12, 8.2], [18, 13.4]]) {
    for (const [y0, y1] of [[4.4, ky - gap], [ky + gap, 19.6]]) {
      if (y1 - y0 >= 1.2) out.push(`M${n2(along(cx, y0))} ${n2(y0)}L${n2(along(cx, y1))} ${n2(y1)}`);
    }
  }
  return out;
}

const P = {
  // navigation
  menu: s('M4 6.5h16M4 12h16M4 17.5h16'),
  arrowL: s('M19.5 12h-15M10.5 5.5 4 12l6.5 6.5'),
  grid: f(rrect(3.5, 3.5, 7.3, 7.3, 2), rrect(13.2, 3.5, 7.3, 7.3, 2), rrect(3.5, 13.2, 7.3, 7.3, 2), rrect(13.2, 13.2, 7.3, 7.3, 2)),
  mini: s(rrect(3, 4.5, 18, 15, 2.6)) + f(rrect(11.6, 11.4, 6.6, 5.4, 1.2)),
  cast: s('M7.2 17.5H5.6A2.6 2.6 0 0 1 3 14.9V6.6A2.6 2.6 0 0 1 5.6 4h12.8A2.6 2.6 0 0 1 21 6.6v8.3a2.6 2.6 0 0 1-2.6 2.6h-1.6') + fr('M12 13.4 16.4 19.6H7.6z'),
  home: fe(HOUSE, bar(12, 16.3, 2.3, 1.35)),
  // rail : chaque entrée a un dessin au trait (au repos) et un dessin plein (page en cours), même silhouette ;
  // la barre inclinée reste dans les deux (porte, livre penché, aiguille)
  homeLine: s(HOUSE, `M${n2(12 + T * 2.2)} 14.4L${n2(12 - T * 2.2)} 18.8`),
  gridLine: s(rrect(4.5, 4.5, 6, 6, 1.7), rrect(13.5, 4.5, 6, 6, 1.7), rrect(4.5, 13.5, 6, 6, 1.7), rrect(13.5, 13.5, 6, 6, 1.7)),
  libraryLine: s(`M${n2(7.4 + T * 7.4)} 4.6L${n2(7.4 - T * 7.4)} 19.4`, 'M12.6 4.6v14.8', 'M17.6 4.6v14.8'),
  clockLine: s(circle(12, 12, 8.6), 'M12 7.4V12l3.1 1.9'),
  folderLine: s(FOLDER, 'M7.4 10.8h9.2'),
  importLine: s(TRAY, 'M12 3.6v7.6', 'M8.6 8.2 12 11.6l3.4-3.4'),
  searchLine: s(circle(10.6, 10.6, 6.6), 'M15.5 15.5 20 20', `M${n2(9 + T * 1.5)} ${n2(9.4 - 1.5)}L${n2(9 - T * 1.5)} ${n2(9.4 + 1.5)}`),
  soundLine: s(...soundTracks(2.3), circle(along(6, 15.4), 15.4, 2.3), circle(along(12, 8.2), 8.2, 2.3), circle(along(18, 13.4), 13.4, 2.3)),
  search: fe(circle(10.6, 10.6, 7.3), circle(10.6, 10.6, 4.5)) + f(cap(16.2, 16.2, 19.9, 19.9, 1.75), bar(9.2, 9.4, 1.2, 0.8)),
  library: f(bar(6.7, 12, 6.6, 1.9), rrect(10.8, 3.5, 3.8, 17, 1.9), rrect(16.2, 3.5, 3.8, 17, 1.9)),
  import: f(TRAY, cap(12, 3.6, 12, 8.6, 1.3)) + fr('M8.4 8.3h7.2L12 12.2z'),
  sound: f(bar(6, 12, 7.6, 1), bar(12, 12, 7.6, 1), bar(18, 12, 7.6, 1),
    circle(along(6, 15.4), 15.4, 2.6), circle(along(12, 8.2), 8.2, 2.6), circle(along(18, 13.4), 13.4, 2.6)),
  gear: fe(gear(12, 12, 9.6, 7.3, 8, 3.1)),
  // bibliothèque
  note: f(circle(6.9, 17.6, 3.1), circle(16.9, 15.6, 3.1)) + fr('M8.5 17.6V6.6L20 4.3v11.3h-1.5V7.2L10 8.9v8.7z'),
  disc: fe(circle(12, 12, 9.3), circle(12, 12, 2.3), arcCap(12, 12, 6.3, 200, 250, 1.5), arcCap(12, 12, 6.3, 25, 55, 1.5)),
  mic: fe(rrect(8.4, 2.6, 7.2, 12.2, 3.6), bar(10.8, 7.6, 1.9, 0.62), bar(13.2, 7.6, 1.9, 0.62)) + s('M5.4 11.4a6.6 6.6 0 0 0 13.2 0M12 18v3'),
  user: f(circle(12, 7.9, 4.3), 'M3.8 19.5c0-3.5 3.7-6 8.2-6s8.2 2.5 8.2 6c0 .83-.67 1.5-1.5 1.5H5.3c-.83 0-1.5-.67-1.5-1.5z'),
  heart: s(HEART),
  heartFill: f(HEART),
  clock: fe(circle(12, 12, 9.3), HANDS),
  folder: fe(FOLDER, cap(6.6, 10.6, 17.4, 10.6, 0.7)),
  cloud: f(circle(7.5, 14.5, 4.5), circle(12.5, 10.5, 5.5), circle(16.5, 14.5, 4.5), 'M7.5 12.5h9V19h-9z'),
  // lecture
  // triangle aux coins arrondis du bouton Lecture des cartes (dessin fourni, sur une grille 32 × 28)
  'play-card': f('M10.345 23.287c.415 0 .763-.15 1.22-.407l12.742-7.404c.838-.481 1.178-.855 1.178-1.46 0-.599-.34-.972-1.178-1.462L11.565 5.158c-.457-.265-.805-.407-1.22-.407-.789 0-1.345.606-1.345 1.57V21.71c0 .971.556 1.577 1.345 1.577z'),
  play: f('M6.8 5.1v13.8c0 1.15 1.25 1.87 2.24 1.3l11.3-6.9a1.5 1.5 0 0 0 0-2.6L9.04 3.8C8.05 3.23 6.8 3.95 6.8 5.1z'),
  pause: f(rrect(6, 4.3, 4.4, 15.4, 1.7), rrect(13.6, 4.3, 4.4, 15.4, 1.7)),
  prev: f('M19.2 6.06v11.88c0 1.17-1.3 1.88-2.29 1.25l-8.4-5.94a1.5 1.5 0 0 1 0-2.5l8.4-5.94c1-.63 2.29.08 2.29 1.25z', rrect(4.8, 4.8, 2.4, 14.4, 1.2)),
  next: f('M4.8 6.06v11.88c0 1.17 1.3 1.88 2.29 1.25l8.4-5.94a1.5 1.5 0 0 0 0-2.5l-8.4-5.94c-1-.63-2.29.08-2.29 1.25z', rrect(16.8, 4.8, 2.4, 14.4, 1.2)),
  shuffle: s('M3.5 7.5h2.8c4.7 0 6.6 9 11.3 9h2.9M3.5 16.5h2.8c1.5 0 2.7-.9 3.7-2.2M14 9.7c1-1.3 2.2-2.2 3.7-2.2h2.8M18 5l2.5 2.5L18 10M18 14l2.5 2.5L18 19'),
  repeat: s(REPEAT),
  repeat1: s(REPEAT, 'M11.3 10.3l1.3-.7v4.8'),
  // lecteur plein écran : dessinées au pixel près pour leur taille (24 px = la case entière)
  'st-play': f(rpoly([[4.4, 2.9], [20.8, 12], [4.4, 21.1]], 1.7)),
  'st-pause': f(rrect(5.6, 3.6, 4.6, 16.8, 1.3), rrect(13.8, 3.6, 4.6, 16.8, 1.3)),
  'st-prev': f(rpoly([[12.3, 5.9], [.9, 12], [12.3, 18.1]], 1.1), rpoly([[22.7, 5.9], [11.3, 12], [22.7, 18.1]], 1.1)),
  'st-next': f(rpoly([[1.3, 5.9], [12.7, 12], [1.3, 18.1]], 1.1), rpoly([[11.7, 5.9], [23.1, 12], [11.7, 18.1]], 1.1)),
  'st-vol': s('M2.3 9.6h2.5l4.7-3.5v11.8l-4.7-3.5H2.3zM13 9.5a5.2 5.2 0 0 1 0 5M16.1 7.8a8.6 8.6 0 0 1 0 8.4M19.3 6a12 12 0 0 1 0 12'),
  'st-vol2': s('M2.3 9.6h2.5l4.7-3.5v11.8l-4.7-3.5H2.3zM13 9.5a5.2 5.2 0 0 1 0 5M16.1 7.8a8.6 8.6 0 0 1 0 8.4'),
  'st-vol1': s('M2.3 9.6h2.5l4.7-3.5v11.8l-4.7-3.5H2.3zM13 9.5a5.2 5.2 0 0 1 0 5'),
  'st-mute': s('M2.3 9.6h2.5l4.7-3.5v11.8l-4.7-3.5H2.3zM13.6 9.4l5.2 5.2M18.8 9.4l-5.2 5.2'),
  'st-more': f(circle(7.4, 12, 1.55), circle(12, 12, 1.55), circle(16.6, 12, 1.55)),
  'st-lyrics': s('M6.3 4.2h11.4a2.4 2.4 0 0 1 2.4 2.4v7a2.4 2.4 0 0 1-2.4 2.4h-6.6l-3.5 3.3V16H6.3a2.4 2.4 0 0 1-2.4-2.4v-7a2.4 2.4 0 0 1 2.4-2.4z')
    + f('M11.3 9.2a1.65 1.65 0 1 0-1.95 1.62c-.07.5-.36.9-.85 1.2l.5.75c1.45-.7 2.3-1.9 2.3-3.57z', 'M15.7 9.2a1.65 1.65 0 1 0-1.95 1.62c-.07.5-.36.9-.85 1.2l.5.75c1.45-.7 2.3-1.9 2.3-3.57z'),
  lyrics: fe(BUBBLE, bar(9.9, 10.4, 2.3, 1.1), bar(14.1, 10.4, 2.3, 1.1)),
  queue: s('M4 6.5h14M4 11.5h14M4 16.5h7.5') + fr('M15.6 14.3v5.4l4.5-2.7z'),
  vol: f(SPEAKER) + s('M16.2 9.3a3.8 3.8 0 0 1 0 5.4M18.8 6.7a7.5 7.5 0 0 1 0 10.6'),
  volLow: f(SPEAKER) + s('M16.2 9.3a3.8 3.8 0 0 1 0 5.4'),
  mute: f(SPEAKER) + s('m16.4 9.6 4.8 4.8M21.2 9.6l-4.8 4.8'),
  speaker: fe(rrect(5.4, 2.4, 13.2, 19.2, 3.2), circle(12, 14.7, 3.6), circle(12, 7.3, 1.35)) + f(circle(12, 14.7, 1.3)),
  headphones: s('M4.6 15.4V12a7.4 7.4 0 0 1 14.8 0v3.4') + f(rrect(3.2, 13.4, 5, 7.6, 2), rrect(15.8, 13.4, 5, 7.6, 2)),
  moon: f('M19.6 14.9A8.2 8.2 0 0 1 9.1 4.4a.6.6 0 0 0-.8-.72A8.6 8.6 0 1 0 20.32 15.7a.6.6 0 0 0-.72-.8z'),
  waveform: f(bar(4.5, 12, 2, 1.25), bar(8.25, 12, 4.5, 1.25), bar(12, 12, 7.5, 1.25), bar(15.75, 12, 5, 1.25), bar(19.5, 12, 2.5, 1.25)),
  expand: s('M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'),
  drop: s('M12 3.5c3.2 4 5.5 7.2 5.5 10.2a5.5 5.5 0 0 1-11 0c0-3 2.3-6.2 5.5-10.2Z'),
  bars: s('M5 20v-6M9.67 20V8M14.33 20v-9M19 20V5'),
  monitor: s('M3.5 5.5h17v11h-17zM9 20h6M12 16.5V20'),
  palette: s('M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.8-.8 1.8-1.7 0-1.3-1.3-1.6-1.3-2.8 0-1 .8-1.6 1.8-1.6h2.2a4 4 0 0 0 4-4c0-3.8-3.8-6.9-8.5-6.9ZM7.5 11.5h.01M10 7.5h.01M14.5 7.5h.01'),
  collapse: s('M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5'),
  // actions
  more: f(circle(5.5, 12, 1.9), circle(12, 12, 1.9), circle(18.5, 12, 1.9)),
  close: s('M6.5 6.5l11 11M17.5 6.5l-11 11'),
  plus: s('M12 5v14M5 12h14'),
  check: s('m5 12.5 4.5 4.5L19 7.5'),
  chevL: s('m15 5-7 7 7 7'),
  chevR: s('m9 5 7 7-7 7'),
  chevD: s('m5 9 7 7 7-7'),
  chevU: s('m5 15 7-7 7 7'),
  trash: f(cap(4.3, 5.8, 19.7, 5.8, 1.15), rrect(9.3, 2.4, 5.4, 3.4, 1.3)) + fe(BIN, bar(9.9, 14.6, 3.1, 0.8), bar(14.1, 14.6, 3.1, 0.8)),
  edit: s('M4.5 19.5h4L19 9l-4-4L4.5 15.5z', 'm13 7 4 4'),
  list: s('M9 6h11M9 12h11M9 18h11') + f(circle(4.8, 6, 1.3), circle(4.8, 12, 1.3), circle(4.8, 18, 1.3)),
  refresh: s('M19.5 11a7.5 7.5 0 0 0-13.6-4.3L4.5 8.5M4.5 4v4.5H9M4.5 13a7.5 7.5 0 0 0 13.6 4.3l1.4-1.8M19.5 20v-4.5H15'),
  download: s('M12 4v10.5M7.5 10l4.5 4.5 4.5-4.5M5 19.5h14'),
  link: s('M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1', 'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'),
  share: s('M13.2 5.2 20.4 12l-7.2 6.8v-4C8.6 14.8 5.7 16.1 3.6 19c.4-5.6 3.6-9.3 9.6-9.9z'),
  globe: s(circle(12, 12, 8.6), 'M3.5 12h17M12 3.5c2.5 2.6 3.6 5.4 3.6 8.5s-1.1 5.9-3.6 8.5c-2.5-2.6-3.6-5.4-3.6-8.5S9.5 6.1 12 3.5z'),
  sliders: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7.5 14h9"/>',
  sparkle: fr(star4(10.5, 13.5, 7.5, 1.2), star4(18.4, 5.6, 2.9, 0.5)),
  save: fe(FLOPPY, rrect(7, 12.2, 10, 5.3, 1.3), rrect(7.6, 6, 6.6, 3.4, 1)),
  sidebar: s(rrect(3.5, 4.5, 17, 15, 2.5)) + f(rrect(6, 7, 3.4, 10, 1.2)),
  info: fe(circle(12, 12, 9.3), cap(12, 11, 12, 16.4, 1.15), circle(12, 7.8, 1.3)),
  warning: fe(TRIANGLE, cap(12, 9.4, 12, 13.6, 1.1), circle(12, 16.8, 1.25)),
  explicit: fe(rrect(3.5, 3.5, 17, 17, 4), LETTER_E),
};

export const ICONS = Object.keys(P);
const VIEWBOX = { 'play-card': '0 0 32 28' }; // les autres icônes sont dessinées sur 24 × 24
export const icon = (name, cls = '') => `<svg class="ico ${cls}" viewBox="${VIEWBOX[name] || '0 0 24 24'}" aria-hidden="true">${P[name] || ''}</svg>`;
// <i data-icon="homeLine" data-icon-on="home"> : les deux dessins, le CSS montre le plein sur la page en cours
export function hydrateIcons(root = document) {
  root.querySelectorAll('i[data-icon]').forEach((el) => {
    const on = el.dataset.iconOn;
    el.outerHTML = on ? icon(el.dataset.icon, 'off') + icon(on, 'on') : icon(el.dataset.icon);
  });
}
export function setIcon(btn, name) {
  // ne remplace l'icône que si elle change : le remplacement rejoue son animation d'entrée
  if (btn.dataset.ic === name) return;
  btn.dataset.ic = name;
  const svg = btn.querySelector('svg.ico');
  if (svg) svg.outerHTML = icon(name); else btn.insertAdjacentHTML('afterbegin', icon(name));
}

// Le logo de Waver : un W d'un seul tenant (assets/logo.svg), de la couleur du texte.
// tile : le logo complet, comme l'icône de l'app (assets/icon.png), blanc sur une tuile orange et jaune
const W = 'M0 28A28 28 0 0 1 28 0L76 0A28 28 0 0 1 104 28L104 207.3A28 28 0 0 0 146.1 231.5L227.9 184A32 32 0 0 1 276 211.6L276 254.2A28 28 0 0 0 313.5 280.5L341.6 270.4A52 52 0 0 0 376 221.5L376 28A28 28 0 0 1 404 0L452 0A28 28 0 0 1 480 28L480 292.4A92 92 0 0 1 403.5 383.1L235.1 412A30 30 0 0 1 200 382.4L200 358.9A28 28 0 0 0 158.7 334.3L41.3 397.7A28 28 0 0 1 0 373.1Z';
let tileSeq = 0;
export function waverMark({ size = 28, tile = false } = {}) {
  const svg = (cls, body) => `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true">${body}</svg>`;
  if (!tile) return svg('waver-mark', `<path transform="translate(3 4.84) scale(.05417)" fill="currentColor" d="${W}"/>`);
  const id = `waver-tile-${++tileSeq}`;
  return svg('waver-mark tile', `<defs><linearGradient id="${id}" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#f55300"/><stop offset="1" stop-color="#ffca1f"/></linearGradient></defs>
    <rect width="32" height="32" rx="7.2" fill="url(#${id})"/><path transform="translate(7 8.27) scale(.0375)" fill="#fff" d="${W}"/>`);
}
