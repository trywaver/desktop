// Sets Equalizer APO : lecture du texte de configuration, conception des filtres, réponse en fréquence
// et sous-graphe Web Audio équivalent.
//
// Pris en charge (comme dans APO) :
//   Preamp: -6.2 dB
//   Filter[ n]: ON PK|LP|LPQ|HP|HPQ|BP|NO|AP|LS|HS|LSC|HSC [6dB|12dB|x dB] Fc 100 Hz [Gain 3 dB] [Q 0.7 | BW Oct 1]
//   Filter: ON IIR Order 2 Coefficients b0 b1 b2 a0 a1 a2
//   GraphicEQ: 25 -2; 40 1.5; …          (filtre FIR à phase minimale, comme APO)
//   Channel: L R | ALL                    (les filtres qui suivent ne touchent que ces canaux)
// Ignorés (signalés à l'utilisateur) : VSTPlugin, Delay, Copy, Convolution, Loudness… ; sans effet : Device, Stage.
// Les filtres « biquad » suivent les formules de Robert Bristow-Johnson, celles qu'utilise APO.

const LN10_20 = Math.LN10 / 20;
const num = (s) => { const v = parseFloat(String(s ?? '').replace(',', '.')); return Number.isFinite(v) ? v : null; };
const bwToQ = (bw) => { const p = Math.pow(2, bw); return Math.sqrt(p) / (p - 1); };
const SILENT = new Set(['device', 'stage', 'include', 'if', 'elseif', 'else', 'endif']);

function parseChannels(arg) {
  const t = arg.toUpperCase().split(/[\s,]+/).filter(Boolean);
  if (!t.length || t.includes('ALL')) return null;
  const ch = [];
  if (t.some((x) => x === 'L' || x === '1')) ch.push('L');
  if (t.some((x) => x === 'R' || x === '2')) ch.push('R');
  return ch; // [] : canaux absents en stéréo (C, SUB, RL…) → filtres sans effet
}

function parseFilter(arg) {
  const t = arg.trim().split(/\s+/);
  let i = 0;
  const state = (t[0] || '').toUpperCase();
  if (state === 'OFF') return { off: true };
  if (state === 'ON') i++;
  const type = (t[i++] || '').toUpperCase();
  let slope = null;
  if (/^[\d.,]+dB$/i.test(t[i] || '')) slope = num(t[i++]);
  else if (num(t[i]) != null && /^dB$/i.test(t[i + 1] || '')) { slope = num(t[i]); i += 2; }
  const p = { type, slope, f: null, gain: 0, q: null };
  for (; i < t.length; i++) {
    const k = t[i].toLowerCase();
    if (k === 'fc') p.f = num(t[++i]);
    else if (k === 'gain') p.gain = num(t[++i]) ?? 0;
    else if (k === 'q') p.q = num(t[++i]);
    else if (k === 'bw') { if (/^oct/i.test(t[i + 1] || '')) i++; const bw = num(t[++i]); if (bw > 0) p.q = bwToQ(bw); }
    else if (k === 'coefficients') { p.coeffs = t.slice(i + 1).map(num).filter((v) => v != null); break; }
  }
  if (type === 'IIR') {
    const c = p.coeffs || [];
    if (c.length < 4 || c.length % 2 || c.length > 40) return null;
    const b = c.slice(0, c.length / 2), a = c.slice(c.length / 2);
    return a[0] ? { kind: 'iir', type, b, a } : null;
  }
  const known = ['PK', 'PEQ', 'MODAL', 'LP', 'LPQ', 'HP', 'HPQ', 'BP', 'NO', 'AP', 'LS', 'HS', 'LSC', 'HSC'];
  if (!known.includes(type) || !(p.f > 0)) return null;
  return { kind: 'iir', ...p };
}

function parseGraphic(arg) {
  const pts = arg.split(';').map((s) => s.trim().split(/\s+/).map(num)).filter((x) => x.length >= 2 && x[0] > 0 && x[1] != null).map(([f, g]) => [f, g]);
  pts.sort((a, b) => a[0] - b[0]);
  return pts.length ? { kind: 'graphic', pts } : null;
}

// texte → { ops, preamp, filters, graphic, vst, skipped, errors, off }
const parsed = new Map();
export function parseApo(text) {
  const key = String(text || '');
  if (parsed.has(key)) return parsed.get(key);
  const out = { ops: [], preamp: 0, preampSkipped: 0, filters: 0, graphic: 0, vst: [], skipped: [], errors: 0, off: 0 };
  let ch = null;
  for (const raw of key.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const m = /^([A-Za-z]+)\s*\d*\s*:\s*(.*)$/.exec(line);
    if (!m) { out.errors++; continue; }
    const cmd = m[1].toLowerCase(), arg = m[2];
    if (cmd === 'preamp') {
      const v = num(arg);
      if (v == null) out.errors++;
      else if (!ch || ch.length) { out.ops.push({ kind: 'gain', db: v, ch }); if (!ch) out.preamp += v; }
    } else if (cmd === 'filter') {
      const f = parseFilter(arg);
      if (!f) out.errors++;
      else if (f.off) out.off++;
      else if (!ch || ch.length) { out.ops.push({ ...f, ch }); out.filters++; }
    } else if (cmd === 'graphiceq') {
      const g = parseGraphic(arg);
      if (!g) out.errors++;
      else if (!ch || ch.length) { out.ops.push({ ...g, ch }); out.graphic++; }
    } else if (cmd === 'channel') ch = parseChannels(arg);
    else if (cmd === 'vstplugin') {
      const lib = /Library\s+(?:"([^"]+)"|(\S+))/i.exec(arg);
      out.vst.push((lib?.[1] || lib?.[2] || 'VST').replace(/\.(dll|vst3)$/i, '').replace(/\s*64\s*bit$/i, ''));
    } else if (!SILENT.has(cmd)) { const name = m[1]; if (!out.skipped.includes(name)) out.skipped.push(name); }
  }
  // Un Preamp positif dans un set à VST compense ce que retirent les plugins : sans eux (Waver ne les charge
  // pas), il ne ferait que pousser le son dans le rouge. On le laisse de côté ; un Preamp négatif reste (marge).
  if (out.vst.length) {
    const up = out.ops.filter((o) => o.kind === 'gain' && o.db > 0);
    if (up.length) {
      out.ops = out.ops.filter((o) => !up.includes(o));
      for (const o of up) { if (!o.ch) out.preamp -= o.db; out.preampSkipped += o.db; }
      out.preamp = Math.round(out.preamp * 100) / 100;
    }
  }
  if (parsed.size > 64) parsed.delete(parsed.keys().next().value);
  parsed.set(key, out);
  return out;
}

// Coefficients [b, a] d'un filtre à la fréquence d'échantillonnage fs
export function design(p, fs) {
  if (p.type === 'IIR') return [p.b, p.a];
  const f = Math.min(Math.max(p.f, 1), fs * 0.499);
  const w = (2 * Math.PI * f) / fs, cs = Math.cos(w), sn = Math.sin(w);
  const A = Math.pow(10, (p.gain || 0) / 40);
  const al = (q) => sn / (2 * q);
  const Q = p.q > 0 ? p.q : null;
  switch (p.type) {
    case 'PK': case 'PEQ': case 'MODAL': { const a = al(Q || 1); return [[1 + a * A, -2 * cs, 1 - a * A], [1 + a / A, -2 * cs, 1 - a / A]]; }
    case 'LP': case 'LPQ': { const a = al(Q || Math.SQRT1_2); return [[(1 - cs) / 2, 1 - cs, (1 - cs) / 2], [1 + a, -2 * cs, 1 - a]]; }
    case 'HP': case 'HPQ': { const a = al(Q || Math.SQRT1_2); return [[(1 + cs) / 2, -(1 + cs), (1 + cs) / 2], [1 + a, -2 * cs, 1 - a]]; }
    case 'BP': { const a = al(Q || Math.SQRT1_2); return [[a, 0, -a], [1 + a, -2 * cs, 1 - a]]; }
    case 'NO': { const a = al(Q || 30); return [[1, -2 * cs, 1], [1 + a, -2 * cs, 1 - a]]; }
    case 'AP': { const a = al(Q || Math.SQRT1_2); return [[1 - a, -2 * cs, 1 + a], [1 + a, -2 * cs, 1 - a]]; }
    default: break; // plateaux
  }
  const low = p.type === 'LS' || p.type === 'LSC';
  if (p.slope === 6) { // premier ordre, fréquence de coupure
    const K = Math.tan((Math.PI * f) / fs), G = A * A;
    return low ? [[K * G + 1, K * G - 1], [K + 1, K - 1]] : [[G + K, K - G], [1 + K, K - 1]];
  }
  let alpha;
  if (Q && p.slope == null) alpha = al(Q);
  else {
    const S = p.slope != null ? Math.max(0.05, p.slope / 12) : (p.type === 'LS' || p.type === 'HS') ? 0.9 : 1;
    alpha = (sn / 2) * Math.sqrt(Math.max(0, (A + 1 / A) * (1 / S - 1) + 2));
  }
  const r = 2 * Math.sqrt(A) * alpha;
  return low
    ? [[A * ((A + 1) - (A - 1) * cs + r), 2 * A * ((A - 1) - (A + 1) * cs), A * ((A + 1) - (A - 1) * cs - r)],
      [(A + 1) + (A - 1) * cs + r, -2 * ((A - 1) + (A + 1) * cs), (A + 1) + (A - 1) * cs - r]]
    : [[A * ((A + 1) + (A - 1) * cs + r), -2 * A * ((A - 1) + (A + 1) * cs), A * ((A + 1) + (A - 1) * cs - r)],
      [(A + 1) - (A - 1) * cs + r, 2 * ((A - 1) - (A + 1) * cs), (A + 1) - (A - 1) * cs - r]];
}

function magDb([b, a], f, fs) {
  const w = (2 * Math.PI * f) / fs;
  let br = 0, bi = 0, ar = 0, ai = 0;
  for (let k = 0; k < b.length; k++) { br += b[k] * Math.cos(k * w); bi -= b[k] * Math.sin(k * w); }
  for (let k = 0; k < a.length; k++) { ar += a[k] * Math.cos(k * w); ai -= a[k] * Math.sin(k * w); }
  return 10 * Math.log10((br * br + bi * bi) / (ar * ar + ai * ai || 1e-30) || 1e-30);
}
// GraphicEQ : interpolation linéaire en dB sur une échelle de fréquences logarithmique, plate aux extrémités
function graphicDb(pts, f) {
  if (f <= pts[0][0]) return pts[0][1];
  const last = pts[pts.length - 1];
  if (f >= last[0]) return last[1];
  let i = 1;
  while (pts[i][0] < f) i++;
  const [f0, g0] = pts[i - 1], [f1, g1] = pts[i];
  return g0 + ((g1 - g0) * Math.log(f / f0)) / Math.log(f1 / f0 || 1);
}

// Réponse (dB) d'un seul filtre décrit comme dans APO ({ type: 'LSC', f: 100, gain: 4 }…)
export function filterResponse(p, freqs, fs = 48000) {
  const c = design({ q: null, slope: null, gain: 0, ...p }, fs);
  return Float32Array.from(freqs, (f) => magDb(c, f, fs));
}

export const activeSets = (sets) => (sets || []).filter((s) => s?.on && s.text);
// dosage d'un set (« Mix ») : 0 le coupe, 1 l'applique en entier
export const mixOf = (s) => (Number.isFinite(s?.mix) ? Math.max(0, Math.min(1, s.mix)) : 1);
const hits = (op, c) => !op.ch || op.ch.includes(c);

// Réponse (dB) des sets actifs, chacun à son dosage ; si des canaux diffèrent, moyenne gauche / droite.
// Un set dosé à m mélange m × filtré + (1 − m) × direct : on additionne les amplitudes (en phase), ce qui
// majore légèrement la vraie courbe — sans risque pour la marge.
export function apoResponse(sets, freqs, fs = 48000) {
  const act = activeSets(sets).map((s) => ({ ops: parseApo(s.text).ops, m: mixOf(s) })).filter((s) => s.ops.length && s.m > 0);
  const n = freqs.length, out = new Float32Array(n);
  if (!act.length) return out;
  const split = act.some((s) => s.ops.some((o) => o.ch));
  const r = new Float32Array(n);
  for (const c of split ? ['L', 'R'] : [null]) {
    for (const { ops, m } of act) {
      r.fill(0);
      for (const op of ops) {
        if (c && !hits(op, c)) continue;
        const d = op.kind === 'iir' ? design(op, fs) : null;
        for (let k = 0; k < n; k++) r[k] += op.kind === 'gain' ? op.db : op.kind === 'graphic' ? graphicDb(op.pts, freqs[k]) : magDb(d, freqs[k], fs);
      }
      for (let k = 0; k < n; k++) {
        const v = m >= 1 ? r[k] : 20 * Math.log10(m * Math.pow(10, r[k] / 20) + 1 - m);
        out[k] += split ? v / 2 : v;
      }
    }
  }
  return out;
}
// identifiant du contenu actif : le graphe n'est reconstruit que s'il change
export const apoSignature = (sets) => (sets || []).filter((s) => s?.on && s.text).map((s) => s.text).join('\u0000');

// ---- GraphicEQ → FIR à phase minimale (méthode du cepstre) ----
function fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang), h = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < h; k++) {
        const p = i + k, q = p + h;
        const xr = re[q] * cr - im[q] * ci, xi = re[q] * ci + im[q] * cr;
        re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}
export function minPhaseFir(dbAt, fs, taps) {
  const M = taps * 4, re = new Float64Array(M), im = new Float64Array(M);
  for (let k = 0; k <= M / 2; k++) { const l = dbAt((k * fs) / M || 1) * LN10_20; re[k] = l; if (k) re[M - k] = l; }
  fft(re, im, true); // cepstre réel
  for (let k = 1; k < M / 2; k++) re[k] *= 2;
  for (let k = M / 2 + 1; k < M; k++) re[k] = 0;
  im.fill(0);
  fft(re, im);
  for (let k = 0; k < M; k++) { const m = Math.exp(re[k]), ph = im[k]; re[k] = m * Math.cos(ph); im[k] = m * Math.sin(ph); }
  fft(re, im, true);
  const h = new Float32Array(taps), fade = taps >> 3;
  for (let i = 0; i < taps; i++) h[i] = re[i] * (i < taps - fade ? 1 : 0.5 + 0.5 * Math.cos((Math.PI * (i - (taps - fade))) / fade));
  return h;
}

// ---- Sous-graphe Web Audio : entrée → un bloc par set (préampli, filtres, FIR, par canal si besoin) → sortie ----
// Chaque set a son dosage : m × filtré + (1 − m) × direct. mixes[i] (gains wet / dry) suit l'ordre des sets
// actifs, pour régler le dosage sans reconstruire le graphe.
export function buildApo(ctx, sets) {
  const fs = ctx.sampleRate;
  const stereo = (g) => { g.channelCount = 2; g.channelCountMode = 'explicit'; g.channelInterpretation = 'speakers'; return g; };
  const input = stereo(ctx.createGain()), output = ctx.createGain();
  const taps = 1 << Math.ceil(Math.log2(fs * 0.17)); // ~170 ms : 8192 points à 48 kHz
  const chain = (ops, c) => {
    let db = 0;
    const list = [];
    for (const op of ops) if (!c || hits(op, c)) { if (op.kind === 'gain') db += op.db; else list.push(op); }
    const head = ctx.createGain();
    head.gain.value = Math.exp(db * LN10_20);
    let last = head;
    for (const op of list) {
      let node;
      if (op.kind === 'iir') { const [b, a] = design(op, fs); node = ctx.createIIRFilter(b, a); }
      else {
        node = ctx.createConvolver(); node.normalize = false;
        const buf = ctx.createBuffer(1, taps, fs);
        buf.copyToChannel(minPhaseFir((f) => graphicDb(op.pts, f), fs, taps), 0);
        node.buffer = buf;
      }
      last.connect(node); last = node;
    }
    return [head, last];
  };
  const block = (ops) => {
    if (!ops.some((o) => o.ch)) return chain(ops, null);
    const inp = stereo(ctx.createGain()), split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
    inp.connect(split);
    ['L', 'R'].forEach((c, i) => { const [a, z] = chain(ops, c); split.connect(a, i); z.connect(merge, 0, i); });
    return [inp, merge];
  };
  const mixes = [];
  let node = input;
  for (const s of activeSets(sets)) {
    const m = mixOf(s), [a, z] = block(parseApo(s.text).ops);
    const wet = ctx.createGain(), dry = ctx.createGain(), sum = ctx.createGain();
    wet.gain.value = m; dry.gain.value = 1 - m;
    node.connect(a); z.connect(wet); wet.connect(sum);
    node.connect(dry); dry.connect(sum);
    mixes.push({ wet, dry });
    node = sum;
  }
  node.connect(output);
  return { input, output, mixes };
}
