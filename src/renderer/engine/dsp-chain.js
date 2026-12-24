// Chaîne de traitement du signal (Web Audio) :
//   entrée → préampli (− marge auto) → coupe-subsonique → EQ 10 bandes → basses → sets Equalizer APO → mode de son
//          → rehausseur → largeur stéréo → égaliseur de volume → anti-saturation des basses → limiteur → écrêtage doux → analyseur
// Tous les changements sont lissés (setTargetAtTime) : aucun « clic » audible. Les sets APO et le mode de son,
// qui changent de structure, sont reconstruits à côté puis échangés en fondu (15 ms).
import { EQ_BANDS, bandQ, eqResponse } from './eq.js';
import { buildApo, apoResponse, apoSignature, activeSets, mixOf } from './apo.js';
import { BASS_SHELF, BASS_PUNCH, bassResponse, modeOf, modeKey, modeSets, modeResponse } from './modes.js';

const dbToGain = (db) => Math.pow(10, db / 20);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const BASS_RANGE = [-12, 12];
const ENH_LOW = 1.5, ENH_AIR = 3.5; // dB ajoutés par le rehausseur à fond
// Égaliseur de volume : −14 LUFS comme Spotify (« Normal »), YouTube et Tidal. Un titre calme peut remonter
// de 6 dB (le limiteur tient les crêtes), un titre fort descendre de 12 dB.
const LOUD_TARGET = -14, LOUD_UP = 6, LOUD_DOWN = -12;
const MEMO_MAX = 400;
const HR_FREQS = Float32Array.from({ length: 48 }, (_, i) => 20 * Math.pow(1000, i / 47));
// Web Audio lit le Q des passe-haut / passe-bas en dB (résonance), pas en valeur linéaire :
// Q = 0,707 y donnait une bosse d'environ +0,7 dB par filtre, +7 dB au croisement du garde-basses.
// −3,01 dB correspond au vrai Butterworth (0,707 linéaire), parfaitement plat.
const BUTTERWORTH_Q_DB = 20 * Math.log10(Math.SQRT1_2);

// Le compresseur de Chromium (DynamicsCompressorNode) ajoute de lui-même un gain de rattrapage :
// (1 / gain de sa courbe à 0 dBFS)^0,6. Sur l'anti-saturation des basses (seuil −20 dB, ratio 4), cela
// faisait environ +7 dB sur tout le grave : le son « imbibé de basses ». On calcule ce gain comme Chromium
// (même courbe de genou) pour l'annuler juste après chaque compresseur.
export function chromiumMakeupDb(thresholdDb, kneeDb, ratio) {
  const lin = (db) => Math.pow(10, db / 20), slope = 1 / ratio;
  let yKneeDb = thresholdDb;
  if (kneeDb > 0) {
    const xT = lin(thresholdDb), xK = lin(thresholdDb + kneeDb);
    const curve = (k) => xT + (1 - Math.exp(-k * (xK - xT))) / k;
    const slopeAt = (k) => (xK * Math.exp(-k * (xK - xT))) / curve(k); // pente en dB au bout du genou
    let lo = 0.1, hi = 10000;
    for (let i = 0; i < 60; i++) { const m = Math.sqrt(lo * hi); if (slopeAt(m) > slope) lo = m; else hi = m; }
    yKneeDb = 20 * Math.log10(curve(Math.sqrt(lo * hi)));
  }
  const fullRangeDb = yKneeDb + slope * (0 - (thresholdDb + kneeDb));
  return -fullRangeDb * 0.6;
}
function compressor(ctx, { threshold, knee, ratio, attack, release }) {
  const c = ctx.createDynamicsCompressor();
  c.threshold.value = threshold; c.knee.value = knee; c.ratio.value = ratio;
  c.attack.value = attack; c.release.value = release;
  const trim = ctx.createGain();
  trim.gain.value = dbToGain(-chromiumMakeupDb(threshold, knee, ratio));
  c.connect(trim);
  return { node: c, out: trim };
}

// Mode de son (voir modes.js) : filtres façon APO, puis compression douce (nuit) ou réflexions croisées (casque 3D)
function buildMode(ctx, id) {
  const m = modeOf(id);
  const input = ctx.createGain(), output = ctx.createGain();
  input.channelCount = 2; input.channelCountMode = 'explicit'; input.channelInterpretation = 'speakers';
  let node = input;
  const sets = modeSets(id);
  if (sets.length) { const g = buildApo(ctx, sets); node.connect(g.input); node = g.output; }
  if (m.night) {
    // les passages forts sont tenus (seuil −30 dB, 3,5:1), puis l'ensemble remonte de 6 dB : les calmes ressortent
    const c = compressor(ctx, { threshold: -30, knee: 12, ratio: 3.5, attack: 0.008, release: 0.3 });
    const up = ctx.createGain(); up.gain.value = dbToGain(6);
    node.connect(c.node); c.out.connect(up); node = up;
  }
  node.connect(output);
  if (m.room) {
    // de légères réflexions, adoucies (passe-bas 4,5 kHz) : croisées à 11 et 15 ms, du même côté et inversées
    // à 19 et 23 ms. Le son sort de la tête au casque, sans écho audible.
    const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
    node.connect(split);
    [[0, 1, 0.011, 0.2], [1, 0, 0.015, 0.2], [0, 0, 0.019, -0.12], [1, 1, 0.023, -0.12]].forEach(([from, to, d, k]) => {
      const dl = ctx.createDelay(0.05); dl.delayTime.value = d;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 4500; lp.Q.value = BUTTERWORTH_Q_DB;
      const g = ctx.createGain(); g.gain.value = k;
      split.connect(dl, from); dl.connect(lp); lp.connect(g); g.connect(merge, 0, to);
    });
    merge.connect(output);
  }
  return { input, output };
}

// Écrêtage doux : linéaire jusqu'à 0,86 puis arrondi (un pic qui passe encore ne « craque » pas)
const SOFT_CLIP = (() => {
  const N = 4096, curve = new Float32Array(N), knee = 0.86;
  for (let i = 0; i < N; i++) {
    const x = (i / (N - 1)) * 2 - 1, ax = Math.abs(x);
    curve[i] = ax <= knee ? x : Math.sign(x) * (knee + (1 - knee) * Math.tanh((ax - knee) / (1 - knee)));
  }
  return curve;
})();

export class DspChain {
  constructor(ctx) {
    this.ctx = ctx;
    this.input = ctx.createGain();  // signal brut (après le volume) : point de mesure « comme APO »
    this.trim = ctx.createGain();   // préampli − marge automatique
    this.input.connect(this.trim);
    // Coupe-subsonique (25 Hz, Butterworth) : retire le grondement inaudible sans toucher au grave audible
    this.sub = ctx.createBiquadFilter(); this.sub.type = 'highpass'; this.sub.frequency.value = 25; this.sub.Q.value = BUTTERWORTH_Q_DB;
    this.trim.connect(this.sub);
    let node = this.sub;
    this.filters = EQ_BANDS.map((b) => {
      const f = ctx.createBiquadFilter();
      f.type = b.type; f.frequency.value = b.f; f.Q.value = bandQ(b); f.gain.value = 0;
      node.connect(f); node = f;
      return f;
    });

    // Réglage « Basses » (−12 à +12 dB), indépendant de l'égaliseur : plateau sous 120 Hz + punch vers 55 Hz
    this.bass = ctx.createBiquadFilter(); this.bass.type = 'lowshelf'; this.bass.frequency.value = BASS_SHELF.f;
    this.punch = ctx.createBiquadFilter(); this.punch.type = 'peaking'; this.punch.frequency.value = BASS_PUNCH.f; this.punch.Q.value = BASS_PUNCH.q;
    this.punch.gain.value = 0;
    node.connect(this.bass); this.bass.connect(this.punch); node = this.punch;

    // Sets Equalizer APO, puis mode de son : blocs reconstruits quand leur contenu change (voir #swap)
    const slot = () => ({ in: ctx.createGain(), out: ctx.createGain(), sig: null, cur: null });
    this.apo = slot(); this.mode = slot();
    node.connect(this.apo.in); this.apo.out.connect(this.mode.in); node = this.mode.out;
    this.#swap(this.apo, '', null);
    this.#swap(this.mode, '', null);

    // Rehausseur : un peu de corps dans le grave (volontairement léger), de l'air dans l'aigu
    this.low = ctx.createBiquadFilter(); this.low.type = 'lowshelf'; this.low.frequency.value = 70;
    this.air = ctx.createBiquadFilter(); this.air.type = 'highshelf'; this.air.frequency.value = 9500;
    node.connect(this.low); this.low.connect(this.air); node = this.air;

    // Largeur stéréo (matrice mid/side) ; un signal mono est d'abord réparti sur deux canaux
    const st = ctx.createGain();
    st.channelCount = 2; st.channelCountMode = 'explicit'; st.channelInterpretation = 'speakers';
    const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
    this.wid = { ll: ctx.createGain(), lr: ctx.createGain(), rr: ctx.createGain(), rl: ctx.createGain() };
    node.connect(st); st.connect(split);
    split.connect(this.wid.ll, 0); split.connect(this.wid.lr, 0);
    split.connect(this.wid.rr, 1); split.connect(this.wid.rl, 1);
    this.wid.ll.connect(merge, 0, 0); this.wid.rl.connect(merge, 0, 0);
    this.wid.rr.connect(merge, 0, 1); this.wid.lr.connect(merge, 0, 1);
    node = merge;

    // Égaliseur de volume : on mesure avant de corriger — après les réglages (par défaut) ou sur le signal brut,
    // avant égaliseur et sets APO (« comme dans Equalizer APO », comme la normalisation de Spotify avant APO)
    // Mesure en LUFS comme Spotify (ITU-R BS.1770) : pondération K (plateau +4 dB au-dessus de 1,7 kHz, passe-haut
    // 38 Hz), puissance de chaque canal additionnée. Sans elle, un rap chargé en basses paraissait trop fort et
    // était trop baissé.
    const kwIn = ctx.createGain();
    kwIn.channelCount = 2; kwIn.channelCountMode = 'explicit'; kwIn.channelInterpretation = 'speakers';
    const kShelf = ctx.createBiquadFilter(); kShelf.type = 'highshelf'; kShelf.frequency.value = 1682; kShelf.gain.value = 4;
    const kHp = ctx.createBiquadFilter(); kHp.type = 'highpass'; kHp.frequency.value = 38; kHp.Q.value = 20 * Math.log10(0.5);
    const kSplit = ctx.createChannelSplitter(2);
    this.meters = [0, 1].map((ch) => { const m = ctx.createAnalyser(); m.fftSize = 4096; kSplit.connect(m, ch); return m; });
    this.meterBuf = new Float32Array(4096);
    kwIn.connect(kShelf); kShelf.connect(kHp); kHp.connect(kSplit);
    this.tapPre = ctx.createGain(); this.tapPost = ctx.createGain(); this.tapPre.gain.value = 0;
    this.input.connect(this.tapPre); node.connect(this.tapPost);
    this.tapPre.connect(kwIn); this.tapPost.connect(kwIn);
    this.memo = new Map(); // titre → { e, n } : sonie déjà mesurée, le gain est juste dès la reprise du titre
    this.levelKey = '';
    this.volDb = 0; // volume du lecteur, retiré de la mesure : l'égaliseur de volume ne doit pas le compenser
    this.agc = ctx.createGain();
    node.connect(this.agc);

    // Anti-saturation des basses : le grave (< 120 Hz, Linkwitz-Riley 24 dB/oct, la somme reste plate)
    // est compressé à part ; le reste du morceau n'est pas touché. Désactivée, le signal passe en direct.
    const lr4 = (type) => {
      const a = ctx.createBiquadFilter(), b = ctx.createBiquadFilter();
      for (const f of [a, b]) { f.type = type; f.frequency.value = 120; f.Q.value = BUTTERWORTH_Q_DB; }
      a.connect(b); return [a, b];
    };
    const [lpA, lpB] = lr4('lowpass'), [hpA, hpB] = lr4('highpass');
    // gain de rattrapage de Chromium annulé : le grave n'est jamais remonté, seulement ses crêtes tenues
    const bc = compressor(ctx, { threshold: -20, knee: 8, ratio: 4, attack: 0.012, release: 0.22 });
    this.bassComp = bc.node;
    this.guardWet = ctx.createGain(); this.guardDry = ctx.createGain();
    const sum = ctx.createGain();
    // le compresseur de Chromium anticipe de 6 ms : on retarde d'autant le haut du spectre pour rester en phase
    const align = ctx.createDelay(0.05); align.delayTime.value = 0.006;
    this.agc.connect(lpA); this.agc.connect(hpA); this.agc.connect(this.guardDry);
    lpB.connect(this.bassComp); bc.out.connect(this.guardWet); hpB.connect(align); align.connect(this.guardWet);
    this.guardWet.connect(sum); this.guardDry.connect(sum);

    // Limiteur de sécurité (sans rattrapage : il ne fait que retenir les crêtes), puis écrêtage doux (avec
    // l'anti-saturation). « Sans limiteur » : le signal passe tel quel, comme dans Equalizer APO.
    const lim = compressor(ctx, { threshold: -1.5, knee: 0, ratio: 20, attack: 0.003, release: 0.12 });
    this.limiter = lim.node;
    this.limWet = ctx.createGain(); this.limDry = ctx.createGain(); this.limDry.gain.value = 0;
    this.clipper = ctx.createWaveShaper(); this.clipper.oversample = '2x';
    sum.connect(this.limiter); lim.out.connect(this.limWet); sum.connect(this.limDry);
    this.limWet.connect(this.clipper); this.limDry.connect(this.clipper);

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.8;
    this.clipper.connect(this.analyser);
    this.output = this.analyser;
    this.le = 0; this.ln = 0; // sonie intégrée du titre : énergie moyenne (pondérée K) et nombre de mesures
    this.free = false;
    this.headroom = 0;
  }

  // Remplace le bloc d'un emplacement (sets APO, mode de son) par un nouveau, en fondu, si son contenu a changé
  #swap(slot, sig, build) {
    if (sig === slot.sig) return;
    slot.sig = sig;
    const ctx = this.ctx, t = ctx.currentTime;
    let graph = null;
    if (sig && build) try { graph = build(); } catch (e) { console.warn('Bloc audio inutilisable', e); }
    const fade = ctx.createGain();
    fade.gain.value = slot.cur ? 0 : 1;
    if (graph) { slot.in.connect(graph.input); graph.output.connect(fade); } else slot.in.connect(fade);
    fade.connect(slot.out);
    const old = slot.cur;
    slot.cur = { fade, graph };
    if (!old) return;
    fade.gain.setTargetAtTime(1, t, 0.015);
    old.fade.gain.setTargetAtTime(0, t, 0.015);
    setTimeout(() => {
      try { slot.in.disconnect(old.graph ? old.graph.input : old.fade); old.fade.disconnect(); old.graph?.output.disconnect(); } catch { /* déjà détaché */ }
    }, 200);
  }

  // cfg : { eqOn, preamp, bass, bassMode, bassGuard, enhancer, enhance, width, normalize, noLimit, apoLike, apo }, gains : 10 valeurs en dB
  // glide : constante de temps (s) d'un changement plus lent, pour l'EQ automatique d'un morceau à l'autre
  apply(cfg, gains, instant = false, glide = 0) {
    const t = this.ctx.currentTime, tau = instant ? 0.001 : glide || 0.06;
    const set = (p, v) => p.setTargetAtTime(v, t, tau);
    this.filters.forEach((f, i) => set(f.gain, cfg.eqOn ? gains[i] : 0));
    const lvl = cfg.enhancer ? clamp(cfg.enhance, 0, 1) : 0;
    const bass = clamp(cfg.bass || 0, ...BASS_RANGE);
    set(this.bass.gain, bass * BASS_SHELF.k);
    set(this.punch.gain, bass * BASS_PUNCH.k);
    set(this.low.gain, lvl * ENH_LOW);
    set(this.air.gain, lvl * ENH_AIR);
    this.#swap(this.apo, apoSignature(cfg.apo), () => buildApo(this.ctx, cfg.apo));
    // dosage de chaque set (sans reconstruire le graphe)
    const mixes = this.apo.cur?.graph?.mixes;
    if (mixes) activeSets(cfg.apo).forEach((s, i) => { const m = mixOf(s); if (mixes[i]) { set(mixes[i].wet.gain, m); set(mixes[i].dry.gain, 1 - m); } });
    const key = modeKey(cfg.bassMode);
    this.#swap(this.mode, key, () => buildMode(this.ctx, key));
    // largeur stéréo : 0 = mono, 1 = mix d'origine, 2 = très large ; certains modes l'élargissent
    const k = clamp(cfg.width ?? 1, 0, 2) * (modeOf(cfg.bassMode).width || 1);
    set(this.wid.ll.gain, (1 + k) / 2); set(this.wid.rr.gain, (1 + k) / 2);
    set(this.wid.lr.gain, (1 - k) / 2); set(this.wid.rl.gain, (1 - k) / 2);
    const guard = cfg.bassGuard !== false;
    set(this.guardWet.gain, guard ? 1 : 0); set(this.guardDry.gain, guard ? 0 : 1);
    const free = !!cfg.noLimit;
    set(this.limWet.gain, free ? 0 : 1); set(this.limDry.gain, free ? 1 : 0);
    this.clipper.curve = guard && !free ? SOFT_CLIP : null;
    // « comme dans Equalizer APO » : pas de marge automatique, c'est le Preamp qui la donne
    this.headroom = guard && !cfg.apoLike ? autoHeadroom(cfg, gains, lvl) : 0;
    set(this.trim.gain, dbToGain((cfg.eqOn ? cfg.preamp : 0) - this.headroom));
    if (!!cfg.apoLike !== this.apoLike) { this.apoLike = !!cfg.apoLike; this.le = 0; this.ln = 0; }
    this.free = free;
    // un réglage change le son mesuré : la mesure se refait sur les secondes qui suivent, pas sur tout le titre
    this.ln = Math.min(this.ln, 20);
    set(this.tapPre.gain, this.apoLike ? 1 : 0); set(this.tapPost.gain, this.apoLike ? 0 : 1);
    if (!cfg.normalize) { set(this.agc.gain, 1); this.le = 0; this.ln = 0; }
  }

  // Égaliseur de volume, comme la normalisation de Spotify : un gain par titre, pas un compresseur.
  // La sonie est intégrée sur tout le début du titre (puis sur ~30 s glissantes), en ignorant les passages
  // plus de 10 LU sous la moyenne (portes de BS.1770) : couplets et refrains gardent leur écart, le gain se
  // stabilise en quelques secondes et ne « pompe » plus. Un titre déjà écouté repart avec sa mesure.
  level() {
    let e = 0;
    const buf = this.meterBuf, n = buf.length;
    for (const m of this.meters) {
      m.getFloatTimeDomainData(buf);
      let s = 0;
      for (let i = 0; i < n; i++) s += buf[i] * buf[i];
      e += s / n;
    }
    if (e < 1e-9) return; // silence, pause ou volume à zéro
    e /= Math.pow(10, this.volDb / 10); // le volume du lecteur n'est pas compensé
    const lu = -0.691 + 10 * Math.log10(e);
    if (lu < -60) return;
    if (this.ln >= 10 && lu < this.lufs - 10) return;
    this.le += (e - this.le) * Math.max(1 / (this.ln + 1), 1 / 300);
    this.ln++;
    const up = this.apoLike || this.free ? 0 : LOUD_UP; // sans limiteur : on ne fait que baisser
    this.agc.gain.setTargetAtTime(dbToGain(clamp(LOUD_TARGET - this.lufs, LOUD_DOWN, up)), this.ctx.currentTime, this.ln < 30 ? 0.5 : 2);
  }
  get lufs() { return this.ln ? -0.691 + 10 * Math.log10(this.le + 1e-12) : null; }
  // keep : suite du même album, le niveau mesuré reste valable
  resetLevel(key = '', keep = false) {
    if (this.levelKey && this.ln >= 50) {
      this.memo.delete(this.levelKey);
      this.memo.set(this.levelKey, { e: this.le, n: this.ln });
      if (this.memo.size > MEMO_MAX) this.memo.delete(this.memo.keys().next().value);
    }
    this.levelKey = key;
    if (keep) return;
    const m = key && this.memo.get(key);
    this.le = m ? m.e : 0; this.ln = m ? Math.min(m.n, 300) : 0;
  }
}

// Marge automatique : si l'égaliseur, les sets APO, les basses, le mode de son ou le rehausseur poussent quelque part de +X dB,
// l'entrée baisse de 40 % de X pour que le signal garde de la place avant 0 dB. L'égaliseur de volume
// rattrape ensuite le niveau perçu.
export function autoHeadroom(cfg, gains, lvl = cfg.enhancer ? clamp(cfg.enhance, 0, 1) : 0) {
  const curve = eqResponse(gains, cfg.eqOn ? cfg.preamp : 0, cfg.eqOn, HR_FREQS);
  const apo = apoResponse(cfg.apo, HR_FREQS);
  const bass = bassResponse(clamp(cfg.bass || 0, ...BASS_RANGE), HR_FREQS);
  const mode = modeResponse(cfg.bassMode, HR_FREQS);
  let peak = 0;
  curve.forEach((db, i) => {
    const f = HR_FREQS[i];
    peak = Math.max(peak, db + apo[i] + bass[i] + mode[i] + (f < 120 ? lvl * ENH_LOW : f > 7000 ? lvl * ENH_AIR : 0));
  });
  return Math.round(Math.max(0, peak) * 0.4 * 10) / 10;
}
