// Écoute d'un titre (module pur, lancé dans un worker par beats-worker.js) : où le son commence et finit vraiment, tempo
// et position des temps au début et à la fin. x : le titre en mono, sr : sa fréquence (11 025 Hz suffisent).
const N = 512, HOP_S = 0.01; // fenêtre de 46 ms, une mesure toutes les 10 ms
// pour trouver le premier temps de la mesure : la grosse caisse, la caisse claire (2e et 4e temps), et les notes
const LOW = [30, 160], SNARE = 1800, NOTES = [5, 61]; // Hz, Hz, cases (100 à 1 300 Hz)

// transformée de Fourier rapide, sur place
const COS = new Float32Array(N / 2), SIN = new Float32Array(N / 2), REV = new Uint16Array(N), WIN = new Float32Array(N);
for (let i = 0; i < N / 2; i++) { COS[i] = Math.cos((2 * Math.PI * i) / N); SIN[i] = Math.sin((2 * Math.PI * i) / N); }
for (let i = 0, j = 0; i < N; i++) { REV[i] = j; let b = N >> 1; while (j & b) { j ^= b; b >>= 1; } j |= b; WIN[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N); }
function fft(re, im) {
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size;
    for (let a = 0; a < N; a += size) for (let k = 0, t = 0; k < half; k++, t += step) {
      const p = a + k, q = p + half, r = re[q] * COS[t] + im[q] * SIN[t], i = im[q] * COS[t] - re[q] * SIN[t];
      re[q] = re[p] - r; im[q] = im[p] - i; re[p] += r; im[p] += i;
    }
  }
}

// attaques : à chaque instant, de combien le son augmente (toutes les fréquences, puis le grave seul), et son niveau
function listen(x, sr) {
  const hop = sr * HOP_S, n = Math.max(0, Math.floor((x.length - N) / hop)), all = new Float32Array(n), low = new Float32Array(n), high = new Float32Array(n), level = new Float32Array(n);
  const K = NOTES[1] - NOTES[0], notes = new Float32Array(n * K);
  const re = new Float32Array(N), im = new Float32Array(N), bins = N / 2, prev = new Float32Array(bins);
  const lo = Math.max(1, Math.floor((LOW[0] * N) / sr)), hi = Math.ceil((LOW[1] * N) / sr), sn = Math.floor((SNARE * N) / sr);
  for (let t = 0; t < n; t++) {
    const a = Math.round(t * hop);
    let e = 0;
    for (let i = 0; i < N; i++) { const v = x[a + REV[i]] * WIN[REV[i]]; re[i] = v; im[i] = 0; e += v * v; }
    level[t] = e / N;
    fft(re, im);
    for (let k = 1; k < bins; k++) {
      const m = Math.log1p(200 * Math.hypot(re[k], im[k]) / N), d = m - prev[k];
      prev[k] = m;
      if (k >= NOTES[0] && k < NOTES[1]) notes[t * K + k - NOTES[0]] = m;
      if (d > 0 && t) { all[t] += d; if (k >= lo && k <= hi) low[t] += d; else if (k >= sn) high[t] += d; }
    }
  }
  return { all: sharpen(all), low: sharpen(low), high: sharpen(high), level, notes, K };
}
// garde ce qui dépasse la moyenne des 0,4 s autour
function sharpen(o) {
  const n = o.length, w = 20, out = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < Math.min(w, n); i++) sum += o[i];
  for (let t = 0; t < n; t++) {
    if (t + w < n) sum += o[t + w];
    if (t - w - 1 >= 0) sum -= o[t - w - 1];
    out[t] = Math.max(0, o[t] - sum / (Math.min(n - 1, t + w) - Math.max(0, t - w) + 1));
  }
  return out;
}

// écart entre deux temps, en mesures de 10 ms
function tempo(all, from, to, whole = 0) {
  // répétitions : de 60 à 190 battements par minute
  const min = 31, max = 100, ac = new Float32Array(max * 8 + 9);
  for (let lag = min; lag < ac.length && lag < to - from - 100; lag++) { let s = 0; for (let i = from; i + lag < to; i++) s += all[i] * all[i + lag]; ac[lag] = s / (to - from - lag); }
  const peak = (l, w = 1) => { const i = Math.round(l); let m = 0; for (let j = i - w; j <= i + w; j++) m = Math.max(m, ac[j] || 0); return m; };
  let best = 0, period = 0;
  for (let lag = min; lag <= max; lag++) {
    const bpm = 6000 / lag, taste = Math.exp(-0.5 * (Math.log2(bpm / 118) / 0.75) ** 2); // on bat plutôt la mesure vers 118
    // la mesure (4 temps) et deux mesures pèsent le plus : un rythme pointé (reggaeton, trap) répète aussi à 3/4 du vrai
    // temps, mais pas sa mesure
    let s = (peak(lag) * 0.8 + peak(lag * 2) * 0.6 + peak(lag * 4, 2) * 1.1 + peak(lag * 8, 4) * 1.1) * taste;
    if (whole && Math.abs(lag / whole - 1) < 0.03) s *= 1.6;
    if (s > best) { best = s; period = lag; }
  }
  return period;
}

// tempo et temps forts d'un passage [from, to[ (en mesures de 10 ms) : la grille régulière qui tombe le mieux sur les
// attaques. null si aucune ne ressort (tempo libre, nappe, voix seule).
// whole : tempo du titre entier, préféré si le passage hésite (triolets, intro sans batterie)
function grid({ all, low, high, notes, K }, from, to, whole = 0) {
  const n = to - from;
  if (n < 1200) return null;
  let mean = 0;
  for (let i = from; i < to; i++) mean += all[i];
  mean /= n;
  if (mean <= 0) return null;
  const period = tempo(all, from, to, whole);
  if (!period) return null;
  const at = (arr, p) => { const i = Math.floor(p), f = p - i; return arr[i] * (1 - f) + (arr[i + 1] || 0) * f; };
  const score = (p, ph) => { let s = 0, c = 0; for (let t = from + ph; t < to - 1; t += p) { s += at(all, t); c++; } return s / c; };
  let top = { s: 0, p: period, ph: 0 };
  const search = (p0, p1, dp, h0, h1, dh) => { for (let p = p0; p <= p1; p += dp) for (let h = h0; h < h1; h += dh) { const ph = ((h % p) + p) % p, s = score(p, ph); if (s > top.s) top = { s, p, ph }; } };
  search(period * 0.97, period * 1.03, period * 0.0012, 0, period, 1.5);
  const c = top;
  search(c.p * 0.998, c.p * 1.002, c.p * 0.0002, c.ph - 3, c.ph + 3, 0.25);
  // premier temps de la mesure : grosse caisse sans caisse claire, et les notes changent (accord, basse)
  const kick = [0, 0, 0, 0], snare = [0, 0, 0, 0], change = [0, 0, 0, 0], a = new Float32Array(K), b = new Float32Array(K);
  const chord = (out, t0, t1) => { out.fill(0); for (let t = Math.round(t0); t < t1; t++) for (let j = 0; j < K; j++) out[j] += notes[t * K + j]; };
  for (let t = from + top.ph, k = 0; t + top.p < to - 1; t += top.p, k++) {
    kick[k % 4] += at(low, t); snare[k % 4] += at(high, t);
    if (t - top.p < from) continue;
    chord(a, t - top.p * 0.75, t - top.p * 0.1); chord(b, t + top.p * 0.25, t + top.p * 0.9);
    let d = 0;
    for (let j = 0; j < K; j++) d += Math.abs(a[j] - b[j]);
    change[k % 4] += d;
  }
  const share = (v) => { const m = v.reduce((x, y) => x + y, 0) / 4 || 1; return v.map((x) => x / m - 1); };
  const [kk, ss, cc] = [share(kick), share(snare), share(change)], rank = kk.map((v, j) => v - ss[j] * 0.7 + cc[j] * 2.5);
  const down = rank.indexOf(Math.max(...rank));
  return { bpm: 6000 / top.p, beat: top.p * HOP_S, first: (from + top.ph + down * top.p) * HOP_S + N / 2 / 11025, sure: top.s / mean };
}

export function analyse(x, sr) {
  const o = listen(x, sr), { level } = o, n = level.length;
  if (n < 1500) return null;
  // niveau lissé sur une seconde, comparé au niveau habituel du titre
  const soft = new Float32Array(n);
  let s = 0;
  for (let i = 0; i < n; i++) { s += level[i]; if (i >= 100) s -= level[i - 100]; soft[Math.max(0, i - 50)] = s / Math.min(i + 1, 100); }
  const usual = [...soft].sort((a, b) => a - b)[Math.floor(n * 0.6)] || 1e-9;
  const edge = (ratio, dir) => { let i = dir > 0 ? 0 : n - 51; while (i >= 0 && i < n && soft[i] < usual * ratio) i += dir; return Math.max(0, Math.min(n - 1, i)) * HOP_S; };
  const part = Math.min(6000, n), whole = tempo(o.all, 0, n); // part : une minute
  return {
    start: edge(0.0003, 1), end: edge(0.0003, -1) + 0.5,        // premier et dernier son audible
    full: edge(0.09, 1), fade: edge(0.09, -1) + 0.5,            // début et fin du titre « plein » (−10 dB)
    intro: grid(o, 0, part, whole), outro: grid(o, n - part, n, whole),
  };
}
