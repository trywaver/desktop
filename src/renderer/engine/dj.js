// Transitions façon DJ : écoute les deux titres à l'avance (beats.js), puis décide du mélange.
//   - tempos proches : le suivant entre sur le premier temps d'une mesure, à la vitesse du premier ; à mi-chemin les
//     basses changent de platine, puis le tempo revient doucement au sien ;
//   - tempos trop différents : même départ sur le temps, mélange plus court, chacun à sa vitesse ;
//   - pas de rythme net, titre trop long ou illisible : fondu enchaîné ordinaire.
const RATE = 11025;      // Hz : assez pour le rythme, et peu de mémoire
const MAX_S = 720;       // au-delà de 12 minutes, pas d'analyse
const STRETCH = 0.07;    // on ne change jamais un tempo de plus de 7 %
const SURE = 4;          // netteté du rythme (grille régulière comparée à la moyenne)
const KEEP = 24;         // analyses gardées
const PIECE = 512 * 1024; // un titre en ligne est lu par morceaux : demandé d'un bloc, YouTube le bride (mesuré)

async function readAll(url) {
  const parts = [];
  let at = 0, total = Infinity;
  while (at < total) {
    const res = await fetch(url, { headers: { Range: `bytes=${at}-${at + PIECE - 1}` } });
    if (!res.ok) return null;
    const b = new Uint8Array(await res.arrayBuffer());
    if (res.status === 200) return b.buffer; // servi entier
    total = Number(res.headers.get('content-range')?.split('/')[1]) || 0;
    if (!b.length || total > 160e6) return null;
    parts.push(b); at += b.length;
  }
  const all = new Uint8Array(at);
  at = 0;
  for (const b of parts) { all.set(b, at); at += b.length; }
  return all.buffer;
}

export class Dj {
  constructor() { this.known = new Map(); this.worker = null; this.waiting = new Map(); this.chain = Promise.resolve(); }

  // undefined : pas encore prêt ; null : pas analysable
  result(url) { const r = this.known.get(url); return r === 'pending' ? undefined : r; }

  prepare(url, duration) {
    if (this.known.has(url)) return;
    if (!(duration > 45 && duration < MAX_S)) { this.#keep(url, null); return; }
    this.#keep(url, 'pending');
    this.chain = this.chain.then(() => this.#analyse(url)).then((r) => this.#keep(url, r), () => this.#keep(url, null));
  }
  #keep(url, r) {
    this.known.delete(url); this.known.set(url, r);
    if (this.known.size > KEEP) this.known.delete(this.known.keys().next().value);
  }
  async #analyse(url) {
    const bytes = await readAll(url);
    if (!bytes) return null;
    const audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes);
    const x = audio.getChannelData(0).slice();
    if (audio.numberOfChannels > 1) { const r = audio.getChannelData(1); for (let i = 0; i < x.length; i++) x[i] = (x[i] + r[i]) / 2; }
    if (!this.worker) {
      this.worker = new Worker(new URL('./beats-worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = ({ data }) => { this.waiting.get(data.key)?.(data.out); this.waiting.delete(data.key); };
      this.worker.onerror = () => { for (const done of this.waiting.values()) done(null); this.waiting.clear(); this.worker = null; };
    }
    return new Promise((done) => { this.waiting.set(url, done); this.worker.postMessage({ key: url, x, sr: RATE }, [x.buffer]); });
  }

  // Le mélange de a vers b. outAt : où il commence dans a ; inAt : où b démarre ; length : sa durée (s) ; rate : vitesse de b
  plan(a, b, duration) {
    const A = this.result(a), B = this.result(b);
    if (A === undefined || B === undefined) return undefined;
    return planMix(A, B, duration);
  }
}

export function planMix(A, B, duration) {
  const o = A?.outro, i = B?.intro;
  if (!o || !i || o.sure < SURE) return null;
  const end = Math.min(duration - 0.3, Math.max(A.fade, A.end - 25)); // fin du titre plein ; jamais plus de 25 s coupées
  const bar = o.beat * 4, onBar = (t) => o.first + Math.floor((t - o.first) / bar + 0.02) * bar;
  let ratio = i.sure < SURE ? 0 : o.bpm / i.bpm;
  if (ratio > 1.4) ratio /= 2; else if (ratio && ratio < 0.7) ratio *= 2;
  const match = Math.abs(ratio - 1) <= STRETCH;
  // quatre mesures si les tempos s'accordent (6 à 12 s), une ou deux sinon
  let bars = match ? 4 : 2;
  while (bars > 1 && bars * bar > (match ? 12 : 5)) bars /= 2;
  if (match && bars * bar < 6) bars *= 2;
  const length = bars * bar, outAt = onBar(end - length);
  if (outAt < duration * 0.5 || outAt + length > duration - 0.1) return null;
  // b entre sur le premier temps de sa première mesure audible ; une longue intro calme est raccourcie (12 s au plus)
  const from = Math.max(B.start, Math.min(B.full - (match ? length / 2 : 0), B.start + 12));
  const inBar = i.beat * 4;
  let inAt = i.sure < SURE ? B.start : i.first + Math.ceil((from - i.first) / inBar - 0.05) * inBar;
  if (inAt < 0) inAt += inBar;
  return { outAt, inAt: Math.max(0, inAt), length, rate: match ? ratio : 1, match, beat: o.beat };
}
