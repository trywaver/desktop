// Vérification d'une image de logo d'artiste (fonctions pures, sans réseau ni Electron).
//
// Une ressource n'est pas déclarée « wordmark » parce qu'elle est accessible, ni parce qu'elle est transparente :
//   1. format réel lu dans les octets (signature RIFF/WEBP, PNG), pas dans l'extension ni l'en-tête HTTP ;
//   2. dimensions lues dans le fichier, cohérentes avec celles annoncées par la page ;
//   3. canal alpha déclaré (VP8X / VP8L pour le WebP, type de couleur pour le PNG) ;
//   4. transparence réelle mesurée sur les pixels (déclinaison PNG décodée par l'appelant, BGRA) :
//      fond transparent (coins, bords), contenu présent, cadre du contenu plus large que haut ou presque carré,
//      peu de couleurs (un logo typographique est fait d'une ou deux encres, une photo détourée de mille nuances),
//      et des alternances plein / vide le long des lignes (les lettres d'un mot).
// Verdict : valid (tout concorde) · suspect (doute : validation visuelle proposée) · invalid (pas un logo).

export function sniff(buf) {
  if (!buf || buf.length < 16) return null;
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.toString('ascii', 0, 3) === 'GIF') return 'gif';
  return null;
}

// En-tête WebP : VP8X (étendu : drapeaux alpha / animation, taille du canevas), VP8L (sans perte), VP8 (avec perte)
export function webpInfo(buf) {
  if (sniff(buf) !== 'webp') return null;
  const riffSize = buf.readUInt32LE(4);
  const chunk = buf.toString('ascii', 12, 16);
  const out = { format: 'webp', chunk, width: 0, height: 0, alpha: false, animated: false, truncated: riffSize + 8 > buf.length };
  if (chunk === 'VP8X' && buf.length >= 30) {
    const flags = buf[20];
    out.alpha = !!(flags & 0x10);
    out.animated = !!(flags & 0x02);
    out.width = 1 + buf.readUIntLE(24, 3);
    out.height = 1 + buf.readUIntLE(27, 3);
  } else if (chunk === 'VP8L' && buf.length >= 25 && buf[20] === 0x2f) {
    const b = buf.readUInt32LE(21);
    out.width = 1 + (b & 0x3fff);
    out.height = 1 + ((b >> 14) & 0x3fff);
    out.alpha = !!((b >> 28) & 1);
  } else if (chunk === 'VP8 ' && buf.length >= 30) {
    out.width = buf.readUInt16LE(26) & 0x3fff;
    out.height = buf.readUInt16LE(28) & 0x3fff;
    out.alpha = false; // VP8 simple : jamais de transparence
  }
  return out;
}

// En-tête PNG (IHDR) + présence d'un bloc tRNS
export function pngInfo(buf) {
  if (sniff(buf) !== 'png' || buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  const colorType = buf[25];
  let trns = false;
  for (let o = 8; o + 8 <= buf.length;) {
    const len = buf.readUInt32BE(o), type = buf.toString('ascii', o + 4, o + 8);
    if (type === 'tRNS') { trns = true; break; }
    if (type === 'IDAT' || type === 'IEND') break;
    o += 12 + len;
  }
  return { format: 'png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bitDepth: buf[24], colorType, alpha: colorType === 4 || colorType === 6 || trns };
}

// Mesures sur les pixels. bitmap : BGRA (nativeImage.toBitmap() sous Windows), largeur, hauteur.
export function analyzePixels(bitmap, width, height) {
  const n = width * height;
  if (!bitmap || n <= 0 || bitmap.length < n * 4) return null;
  const A = (x, y) => bitmap[(y * width + x) * 4 + 3];
  let transparent = 0, opaque = 0, partial = 0;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  // couleurs des pixels pleins : luminance, saturation, histogramme grossier (4 niveaux par canal = 64 cases)
  let lumSum = 0, lumSq = 0, satSum = 0, solid = 0;
  const bins = new Uint32Array(64);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4, a = bitmap[i + 3];
      if (a < 16) { transparent++; continue; }
      if (a >= 200) opaque++; else partial++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (a >= 200) {
        // valeurs prémultipliées par l'alpha dans un bitmap Skia : on les ramène à la couleur pleine
        const k = 255 / a, b = Math.min(255, bitmap[i] * k), g = Math.min(255, bitmap[i + 1] * k), r = Math.min(255, bitmap[i + 2] * k);
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        lumSum += lum; lumSq += lum * lum; solid++;
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        satSum += mx ? (mx - mn) / mx : 0;
        bins[((r >> 6) << 4) | ((g >> 6) << 2) | (b >> 6)]++;
      }
    }
  }
  const visible = opaque + partial;
  // coins : carrés de 4 % du plus petit côté
  const c = Math.max(2, Math.round(Math.min(width, height) * 0.04));
  const corner = (cx, cy) => { let s = 0; for (let y = cy; y < cy + c; y++) for (let x = cx; x < cx + c; x++) s += A(x, y); return s / (c * c); };
  const corners = [corner(0, 0), corner(width - c, 0), corner(0, height - c), corner(width - c, height - c)];
  // bords de l'image : part des pixels transparents sur le pourtour
  let edge = 0, edgeT = 0;
  for (let x = 0; x < width; x++) { edge += 2; if (A(x, 0) < 16) edgeT++; if (A(x, height - 1) < 16) edgeT++; }
  for (let y = 1; y < height - 1; y++) { edge += 2; if (A(0, y) < 16) edgeT++; if (A(width - 1, y) < 16) edgeT++; }
  // alternances plein / vide le long des lignes du cadre du contenu (médiane sur 15 lignes)
  const runs = [];
  if (x1 >= x0) {
    for (let k = 1; k <= 15; k++) {
      const y = Math.round(y0 + ((y1 - y0) * k) / 16);
      let t = 0, prev = A(x0, y) >= 64;
      for (let x = x0 + 1; x <= x1; x++) { const on = A(x, y) >= 64; if (on !== prev) { t++; prev = on; } }
      runs.push(t);
    }
    runs.sort((a, b) => a - b);
  }
  const bw = x1 >= x0 ? x1 - x0 + 1 : 0, bh = y1 >= y0 ? y1 - y0 + 1 : 0;
  const lumMean = solid ? lumSum / solid : 0;
  const top = [...bins].sort((a, b) => b - a);
  const top4 = solid ? (top[0] + top[1] + top[2] + top[3]) / solid : 0;
  const r3 = (v) => Math.round(v * 1000) / 1000;
  return {
    width, height,
    transparentRatio: r3(transparent / n), opaqueRatio: r3(opaque / n), partialRatio: r3(partial / n),
    corners: corners.map((v) => Math.round(v)), edgeTransparent: r3(edge ? edgeT / edge : 0),
    bbox: { x: x0 < width ? x0 : 0, y: y0 < height ? y0 : 0, w: bw, h: bh },
    bboxAspect: bh ? r3(bw / bh) : 0, fill: bw && bh ? r3(visible / (bw * bh)) : 0,
    rowTransitions: runs.length ? runs[runs.length >> 1] : 0,
    lumMean: Math.round(lumMean), lumStd: Math.round(solid ? Math.sqrt(Math.max(0, lumSq / solid - lumMean * lumMean)) : 0),
    saturation: r3(solid ? satSum / solid : 0), paletteTop4: r3(top4),
  };
}

// Verdict à partir des en-têtes et des mesures. expected : { width, height } annoncés par la page (rapport d'aspect).
export function verdict({ stored, analysis, metrics, expected }) {
  const fail = [], doubt = [];
  if (!stored) fail.push('format de fichier non reconnu');
  else {
    if (stored.format !== 'webp' && stored.format !== 'png') fail.push(`format inattendu (${stored.format})`);
    if (stored.truncated) fail.push('fichier tronqué');
    if (stored.animated) doubt.push('image animée');
    if (!stored.width || !stored.height) fail.push('dimensions illisibles');
    if (!stored.alpha) fail.push('pas de canal alpha déclaré');
    if (stored.width > 4000 || stored.height > 4000) doubt.push('dimensions inhabituelles');
    if (expected?.width && expected?.height && stored.width && stored.height) {
      const a = expected.width / expected.height, b = stored.width / stored.height;
      if (Math.abs(a - b) / a > 0.04) fail.push(`proportions différentes de celles annoncées (${stored.width}×${stored.height})`);
    }
  }
  if (analysis && !analysis.alpha) fail.push('la déclinaison PNG n\'a pas de transparence');
  if (!metrics) doubt.push('pixels non analysés');
  else {
    if (metrics.transparentRatio < 0.05) fail.push('image presque entièrement opaque (photo ou bannière)');
    if (metrics.opaqueRatio + metrics.partialRatio < 0.004) fail.push('image vide');
    else if (metrics.transparentRatio > 0.985) doubt.push('contenu très réduit');
    // Beaucoup de vrais logos sont recadrés au ras des lettres et touchent coins et bords (SDM : 3 coins pleins,
    // 39 % de bords transparents ; Nirvana, BTS, Dean Martin…). Seul un fond plein (4 coins opaques, bords
    // presque tous couverts) est écarté ; des bords très couverts ne font qu'un doute.
    const cornersFull = metrics.corners.filter((v) => v > 200).length;
    if (cornersFull === 4 && metrics.edgeTransparent < 0.2) fail.push('fond opaque : coins et bords pleins');
    else if (metrics.edgeTransparent < 0.3) doubt.push('le contenu couvre presque tous les bords');
    if (metrics.bboxAspect && metrics.bboxAspect < 0.55) doubt.push('logo très haut et étroit');
    if (metrics.paletteTop4 < 0.55 && metrics.saturation > 0.35) doubt.push('beaucoup de couleurs (photo détourée ?)');
    if (metrics.rowTransitions < 2 && metrics.fill > 0.85) doubt.push('une seule forme pleine, sans lettres distinctes');
  }
  return { level: fail.length ? 'invalid' : doubt.length ? 'suspect' : 'valid', reasons: [...fail, ...doubt] };
}
