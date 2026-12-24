// Moteur de lecture audio de Waver.
// Ne connaît ni les titres, ni la file, ni l'interface : il lit des URLs et expose un état.
//
// Implémentation actuelle (backend « web ») : deux lecteurs <audio> (décodage Chromium : MP3, AAC,
// FLAC, Opus, Vorbis, WAV) branchés sur une chaîne Web Audio. Deux « decks » permettent le fondu
// enchaîné, la lecture sans blanc et les mélanges façon DJ (decks-worklet.js). Un backend natif (bit-perfect, WASAPI exclusif, ALAC/DSD…) pourra implémenter la même
// interface : voir docs/ARCHITECTURE.md.
import { Emitter } from '../core/emitter.js';
import { DspChain } from './dsp-chain.js';

const perceptual = (v) => Math.pow(v, 2);
// Au-delà de 100 % (possible « sans limiteur ») : gain linéaire, 200 % = +6 dB
const boostOf = (v) => Math.max(1, v);
const JOIN_LEAD = 0.25; // s : le titre suivant est lancé d'autant avant la fin, tenu, puis lâché à l'échantillon près
// s : la conversion de fréquence de Chromium (44,1 → 48 kHz) adoucit les deux bouts d'un titre ; posés l'un sur l'autre
// de cette durée, ils redonnent le signal d'origine (mesuré sur un son continu coupé en deux)
const EDGE = 0.00129;
const MIX_LEAD = 0.7;   // s : même chose pour un mélange (il faut aussi le temps d'atteindre le premier temps)
const BASS = { freq: 190, cut: -26 }; // mélange : une seule des deux platines garde le grave
const REST_MS = 60_000; // pause au bout de laquelle le graphe audio s'endort

export class AudioEngine extends Emitter {
  constructor(cfg) {
    super();
    this.cfg = cfg;       // { eqOn, preamp, bass, bassGuard, enhancer, enhance, normalize, softPause, sinkId }
    this.gains = Array(10).fill(0);
    this.volume = 0.8;
    this.muted = false;
    this.ctx = null;
    this.dsp = null;
    this.fade = null;     // fondu enchaîné en cours
    this.pausing = false;
    this.pauseTimer = 0;
    this.levelTimer = 0;  // mesure de la sonie, seulement pendant la lecture
    this.resting = false; // graphe endormi après une longue pause
    this.restTimer = 0;
    this.decks = [0, 1].map(() => this.#makeDeck());
    this.active = 0;
    this.lag = [0, 0];    // retard de chaque platine après un enchaînement (decks-worklet.js), retiré de l'heure
    this.next = null;     // titre suivant déjà chargé sur l'autre platine : { url, at }
    this.join = null;     // enchaînement en cours : { url, deck, plan, timer, guard }
    this.glide = 0;       // après un mélange : le tempo revient doucement à celui du titre
  }

  #makeDeck() {
    const a = new Audio();
    a.crossOrigin = 'anonymous';
    a.preload = 'auto';
    a.volume = perceptual(Math.min(1, this.volume ?? 0.8));
    const on = (type, fn) => a.addEventListener(type, (e) => { if (a === this.el) fn(e); });
    on('play', () => this.emit('state'));
    on('pause', () => { if (!this.fade) this.emit('state'); });
    // avec un retard, le son finit un peu après le lecteur ; pendant un enchaînement, c'est lui qui décide de la suite
    on('ended', () => {
      const j = this.join, wait = this.lag[this.active] * 1000;
      if (j?.started && !j.plan) setTimeout(() => { if (this.join === j) this.#tell(j.deck, 'over'); }, wait + 30);
      else if (wait) setTimeout(() => { if (a === this.el && a.ended) this.emit('ended'); }, wait);
      else this.emit('ended');
    });
    on('loadedmetadata', () => this.emit('time'));
    on('seeked', () => this.emit('time'));
    on('timeupdate', () => this.emit('tick'));
    on('waiting', () => this.emit('buffer', true));
    on('playing', () => this.emit('buffer', false));
    on('canplay', () => this.emit('buffer', false));
    on('error', () => { this.emit('buffer', false); if (a.getAttribute('src')) this.emit('error', a.error); });
    return a;
  }

  get el() { return this.decks[this.active]; }
  get playing() { return !this.el.paused && !this.pausing; }
  get time() { return Math.max(0, (this.el.currentTime || 0) - this.lag[this.active]); }
  get duration() { return isFinite(this.el.duration) ? this.el.duration : 0; }
  get analyser() { return this.dsp?.analyser || null; }
  // Mesure de l'indicateur « en lecture » (ui/now-bars.js) : sans le lissage de l'analyseur du plein écran, sur les
  // 85 dernières millisecondes. Créée à la première demande.
  get meter() {
    if (!this.dsp || !this.ctx) return null;
    if (!this.meterNode) {
      const m = this.ctx.createAnalyser();
      m.fftSize = 4096; m.smoothingTimeConstant = 0;
      this.dsp.output.connect(m);
      this.meterNode = m;
    }
    return this.meterNode;
  }
  get outputRate() { return this.ctx?.sampleRate || 0; }
  get crossfading() { return !!this.fade || !!this.join; }
  get maxVolume() { return this.cfg.noLimit ? 2 : 1; }

  // Le graphe Web Audio est créé au premier « play » (politique d'autoplay de Chromium)
  #ensureGraph() {
    if (this.ctx) { this.#wake(); return; }
    try {
      const ctx = new AudioContext({ latencyHint: 'playback' });
      this.dsp = new DspChain(ctx);
      this.boost = ctx.createGain();
      this.boost.connect(this.dsp.input);
      this.deckGains = this.decks.map((a) => {
        const g = ctx.createGain();
        g.connect(this.boost);
        return g;
      });
      this.sources = this.decks.map((a, i) => { const n = ctx.createMediaElementSource(a); n.connect(this.deckGains[i]); return n; });
      this.#applyVolume(true);
      this.dsp.output.connect(ctx.destination);
      this.ctx = ctx;
      this.dsp.apply(this.cfg, this.gains, true);
      this.#wire();
      if (this.cfg.sinkId) this.setOutput(this.cfg.sinkId);
      this.on('state', () => this.#follow());
      this.emit('graph');
    } catch (e) { console.warn('Web Audio indisponible', e); }
  }
  // Enchaînements : branche (ou retire) le module du fil audio et les filtres de grave, seulement si un réglage s'en sert
  async #wire() {
    const { ctx } = this;
    if (!ctx) return;
    if ((this.cfg.gapless || this.cfg.dj) && !this.joiner && !this.wiring) {
      this.wiring = true;
      try {
        await ctx.audioWorklet.addModule(new URL('./decks-worklet.js', import.meta.url));
        const n = new AudioWorkletNode(ctx, 'waver-decks', { numberOfInputs: 2, numberOfOutputs: 2, outputChannelCount: [2, 2], channelCount: 2, channelCountMode: 'explicit' });
        n.port.onmessage = ({ data }) => this.#heard(data);
        n.onprocessorerror = () => { this.#unwire(); };
        this.sources.forEach((src, i) => { n.connect(this.deckGains[i], i); src.connect(n, 0, i); src.disconnect(this.deckGains[i]); });
        this.joiner = n;
      } catch (e) { console.warn('Enchaînements indisponibles', e); }
      this.wiring = false;
    } else if (!this.cfg.gapless && !this.cfg.dj && this.joiner) this.#unwire();
    if (this.cfg.dj && !this.lows) {
      this.lows = this.deckGains.map((g) => {
        const f = ctx.createBiquadFilter();
        f.type = 'lowshelf'; f.frequency.value = BASS.freq; f.gain.value = 0;
        f.connect(this.boost); g.connect(f); g.disconnect(this.boost);
        return f;
      });
    } else if (!this.cfg.dj && this.lows && !this.fade && !this.join) {
      this.deckGains.forEach((g, i) => { g.connect(this.boost); g.disconnect(this.lows[i]); this.lows[i].disconnect(); });
      this.lows = null;
    }
  }
  #unwire() {
    const n = this.joiner;
    if (!n) return;
    this.joiner = null;
    this.cancelJoin();
    this.sources.forEach((src, i) => { src.connect(this.deckGains[i]); src.disconnect(n); });
    n.disconnect();
    this.lag = [0, 0];
  }
  #tell(deck, type, more) { this.joiner?.port.postMessage({ deck, type, ...more }); }
  // plus de retard sur cette platine (déplacement, pause, nouveau titre)
  #flush(i = this.active) { if (this.lag[i]) { this.lag[i] = 0; this.#tell(i, 'flush'); } }

  // Lecture ou pause : la mesure de la sonie ne tourne que pendant la lecture ; et après une minute de pause, le graphe
  // s'endort. Sans ça il calculait du silence sans fin (4 % d'un cœur), gardait la carte son ouverte et empêchait
  // Windows de se mettre en veille. Rien ne change pendant la lecture.
  #follow() {
    const on = this.playing;
    // titre très long à charger : le graphe a pu s'endormir entre la demande de lecture et le premier son
    if (on && this.resting) { this.resting = false; this.ctx.resume(); }
    if (on && !this.levelTimer) this.levelTimer = setInterval(() => { if (this.cfg.normalize && this.playing) this.dsp.level(this.time); }, 100);
    else if (!on && this.levelTimer) { clearInterval(this.levelTimer); this.levelTimer = 0; }
    clearTimeout(this.restTimer);
    if (on || this.pausing || this.resting) return;
    this.restTimer = setTimeout(() => {
      if (this.playing || this.pausing || this.fade) return;
      this.resting = true;
      this.ctx.suspend();
    }, REST_MS);
  }
  // Réveil : à la lecture, et avant un réglage du son (il glisse jusqu'à sa valeur même en pause, comme avant)
  #wake() {
    if (!this.ctx) return;
    if (this.resting || this.ctx.state === 'suspended') { this.resting = false; this.ctx.resume(); this.#follow(); }
  }
  #gain(i = this.active) { return this.deckGains?.[i]?.gain; }

  // ---- Chargement / transport ----
  load(url, { autoplay = false, at = 0 } = {}) {
    this.cancelCrossfade();
    // titre déjà chargé sur l'autre platine : elle prend la suite, sans rien redemander
    const ready = url && !at && this.next?.url === url && !this.next.at;
    if (ready) { this.#empty(this.active); this.active = 1 - this.active; this.next = null; } else this.forget();
    const a = this.el;
    this.#flush(); this.#steady();
    this.dsp?.resetLevel(url || '');
    if (!url) { a.removeAttribute('src'); a.load(); return; }
    if (!ready) a.src = url;
    const g = this.#gain();
    if (g) { g.cancelScheduledValues(0); g.setValueAtTime(1, this.ctx.currentTime); }
    if (at) a.currentTime = at;
    // un nouveau titre démarre net (pas de fondu d'entrée) : le son arrive dès les premiers octets
    if (autoplay) { this.emit('buffer', true); this.fresh = true; this.play(); }
  }

  play() {
    if (!this.el.getAttribute('src')) return;
    this.#ensureGraph();
    const a = this.el, g = this.#gain();
    clearTimeout(this.pauseTimer);
    const wasPausing = this.pausing, fresh = this.fresh;
    this.pausing = false; this.fresh = false;
    if (g && this.cfg.softPause && !fresh && (a.paused || wasPausing)) {
      const t = this.ctx.currentTime;
      g.cancelScheduledValues(t);
      g.setValueAtTime(wasPausing ? g.value : 0.0001, t);
      g.linearRampToValueAtTime(1, t + 0.25);
    } else if (g) g.setValueAtTime(1, this.ctx.currentTime);
    a.play().catch(() => {});
    this.emit('state');
  }

  pause() {
    const a = this.el, g = this.#gain();
    this.cancelCrossfade();
    if (g && this.cfg.softPause && !a.paused) {
      // pause en douceur : extinction en 180 ms au lieu d'une coupure
      this.pausing = true;
      this.emit('state');
      const t = this.ctx.currentTime;
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(0.0001, t + 0.18);
      clearTimeout(this.pauseTimer);
      this.pauseTimer = setTimeout(() => {
        if (!this.pausing) return;
        this.#halt(a);
        this.pausing = false;
        g.setValueAtTime(1, this.ctx.currentTime);
        this.emit('state');
      }, 190);
    } else this.#halt(a);
  }
  // le lecteur est en avance sur ce qu'on entend (retard d'un enchaînement) : il revient au bon endroit pour la reprise
  #halt(a) {
    const heard = this.time;
    a.pause();
    if (this.lag[this.active]) { this.#flush(); a.currentTime = heard; }
    this.#steady();
  }

  seek(sec) {
    this.cancelCrossfade();
    this.#flush(); this.#steady();
    this.el.currentTime = Math.max(0, Math.min(sec, this.duration || sec));
    this.emit('time');
  }

  stop() { this.cancelCrossfade(); this.el.pause(); this.#flush(); this.#steady(); this.el.currentTime = 0; this.emit('state'); }

  // ---- Titre suivant : chargé d'avance sur l'autre platine ----
  prepare(url, at = 0) {
    if (this.join || this.fade || (this.next?.url === url && this.next.at === at)) return;
    const i = 1 - this.active, a = this.decks[i];
    this.next = { url, at };
    a.volume = perceptual(Math.min(1, this.volume)); a.muted = this.muted;
    a.playbackRate = 1;
    a.src = url;
    if (at) a.currentTime = at;
  }
  forget() {
    if (!this.next || this.join || this.fade) return;
    this.next = null;
    this.#empty(1 - this.active);
  }
  #empty(i) {
    const a = this.decks[i];
    a.pause(); a.removeAttribute('src'); a.load();
    a.playbackRate = 1;
    this.#flush(i);
  }
  #steady() { if (this.glide) { clearInterval(this.glide); this.glide = 0; } if (this.el.playbackRate !== 1) this.el.playbackRate = 1; }

  // ---- Lecture sans blanc : le titre suivant commence à l'échantillon où celui-ci finit ----
  // keep : même album, l'égaliseur de volume garde son réglage (pas de saut de niveau entre deux pistes d'un concert)
  // rates : fréquences des deux fichiers, si elles sont connues
  joinNext(url, { keep = false, rates = [] } = {}) {
    const b = this.decks[1 - this.active];
    if (!this.joiner || this.join || this.fade || this.next?.url !== url || this.next.at || b.readyState < 3) return false;
    const j = { url, deck: 1 - this.active, keep, overlap: rates.filter((r) => r && r !== this.ctx.sampleRate).length * EDGE / 2, started: false, timer: 0, guard: 0 };
    this.join = j;
    // bien avant le départ : le fil audio doit tenir la platine avant qu'elle ne donne son premier son
    this.#tell(j.deck, 'hold', { floor: 3e-5 * this.el.volume, overlap: j.overlap });
    j.timer = setTimeout(() => this.#startJoin(j), Math.max(40, (this.duration - this.time - JOIN_LEAD) * 1000));
    return true;
  }
  #startJoin(j) {
    if (this.join !== j) return;
    j.started = true;
    const g = this.deckGains[j.deck].gain, now = this.ctx.currentTime;
    g.cancelScheduledValues(0); g.setValueAtTime(1, now);
    this.decks[j.deck].play().catch(() => {});
    // rien n'est venu (réseau, fichier abîmé) : enchaînement ordinaire
    j.guard = setTimeout(() => { if (this.join === j) { this.cancelJoin(); this.emit('ended'); } }, 2500);
    if (this.el.ended) this.#tell(j.deck, 'over');
  }
  // nouvelles du fil audio
  #heard(m) {
    const j = this.join;
    if (!j || m.deck !== j.deck) return;
    if (m.type === 'live') { this.lag[m.deck] = m.lag; if (j.plan) this.#mixLive(j); else this.#joined(j); }
    else if (m.type === 'late') this.cancelJoin();
  }
  #joined(j) {
    clearTimeout(j.guard);
    const old = this.active;
    this.join = null; this.next = null;
    this.active = j.deck;
    this.#empty(old);
    this.dsp?.resetLevel(j.url, j.keep);
    this.emit('joined', j.url);
    this.emit('state');
  }
  cancelJoin() {
    const j = this.join;
    if (!j) return;
    clearTimeout(j.timer); clearTimeout(j.guard); clearInterval(j.clock);
    this.join = null; this.next = null;
    this.#restore(j.deck); this.#restore(1 - j.deck);
    this.#tell(j.deck, 'flush');
    this.#empty(j.deck);
  }
  // volume et grave d'une platine rendus à leur état normal
  #restore(i) {
    const now = this.ctx.currentTime;
    for (const [p, v] of [[this.deckGains?.[i]?.gain, 1], [this.lows?.[i]?.gain, 0]]) if (p) { p.cancelScheduledValues(0); p.setValueAtTime(v, now); }
  }


  // ---- Transition façon DJ (plan : dj.js) ----
  // Le titre suivant, déjà posé sur son premier temps, entre exactement sur un premier temps de celui-ci. Ses basses
  // restent coupées jusqu'à mi-chemin, où les deux platines échangent leur grave ; puis le premier s'efface.
  mixNext(url, plan) {
    const deck = 1 - this.active, b = this.decks[deck];
    if (!this.joiner || !this.lows || this.join || this.fade || this.next?.url !== url || this.next.at !== plan.inAt || b.readyState < 3) return false;
    const j = { url, deck, plan, started: false, timer: 0, guard: 0, clock: 0, gaps: [] };
    this.join = j;
    // heure du titre ↔ horloge du son : l'une et l'autre avancent par paliers, la médiane de nombreuses mesures les relie
    j.clock = setInterval(() => {
      if (this.join !== j) return;
      j.gaps.push(this.el.currentTime - this.ctx.currentTime);
      if (plan.outAt - this.time > MIX_LEAD) return;
      clearInterval(j.clock);
      const gap = j.gaps.sort((x, y) => x - y)[j.gaps.length >> 1];
      this.#startMix(j, plan.outAt + this.lag[this.active] - gap);
    }, 7);
    return true;
  }
  #startMix(j, at) {
    const { plan, deck } = j, b = this.decks[deck], L = plan.length, half = at + L / 2, swap = Math.min(plan.beat / 2, 0.25);
    j.at = at;
    this.#tell(deck, 'hold', { floor: 0, at: Math.round(at * this.ctx.sampleRate) });
    const now = this.ctx.currentTime, inG = this.deckGains[deck].gain, outG = this.#gain(), inLow = this.lows[deck].gain, outLow = this.lows[1 - deck].gain;
    for (const p of [inG, inLow, outLow]) p.cancelScheduledValues(0);
    outG.cancelScheduledValues(now); outG.setValueAtTime(1, now); outLow.setValueAtTime(0, now); inG.setValueAtTime(0, now);
    const steps = 64, up = new Float32Array(steps), down = new Float32Array(steps);
    if (!plan.match) {
      // tempos trop différents pour jouer ensemble : le suivant prend la place sur le temps, le premier perd ses basses
      // d'un coup et s'éteint derrière
      for (let i = 0; i < steps; i++) down[i] = 0.7 * (1 - i / (steps - 1)) ** 2;
      inG.setValueAtTime(1, at); inLow.setValueAtTime(0, now);
      outG.setValueAtTime(1, at - 0.03); outG.linearRampToValueAtTime(0.7, at); outG.setValueCurveAtTime(down, at + 0.001, L);
      outLow.setValueAtTime(0, at - 0.03); outLow.linearRampToValueAtTime(BASS.cut, at);
    } else for (let i = 0; i < steps; i++) {
      const x = i / (steps - 1);
      up[i] = x < 0.5 ? 0.85 * Math.sin(x * Math.PI) : 0.85 + 0.15 * (2 * x - 1);
      down[i] = x < 0.5 ? 1 - 0.3 * x : 0.85 * Math.cos((x - 0.5) * Math.PI);
    }
    if (plan.match) {
      inG.setValueCurveAtTime(up, at, L); outG.setValueCurveAtTime(down, at, L);
      inLow.setValueAtTime(BASS.cut, now); inLow.setValueAtTime(BASS.cut, half - swap); inLow.linearRampToValueAtTime(0, half);
      outLow.setValueAtTime(0, half - swap); outLow.linearRampToValueAtTime(BASS.cut, half);
    }
    // la platine est tenue par le fil audio avant de partir
    j.timer = setTimeout(() => { if (this.join === j) { j.started = true; b.playbackRate = plan.rate; b.play().catch(() => {}); } }, 120);
    j.guard = setTimeout(() => { if (this.join === j) this.cancelJoin(); }, (at - now + 1) * 1000);
  }
  // le suivant vient d'entrer
  #mixLive(j) {
    clearTimeout(j.guard);
    const old = this.active, fade = { old: this.el, oldGain: this.#gain(), timer: 0, guard: 0 }, { plan } = j;
    this.join = null; this.next = null;
    this.active = j.deck;
    this.fade = fade;
    fade.timer = setTimeout(() => {
      this.#finishFade(fade);
      this.#restore(j.deck);
      if (plan.rate !== 1) this.#ease();
    }, (j.at + plan.length - this.ctx.currentTime) * 1000 + 60);
    this.dsp?.resetLevel(j.url);
    this.emit('joined', j.url);
    this.emit('state');
  }
  // le titre retrouve son tempo, si lentement que ça ne s'entend pas (0,6 % par seconde)
  #ease() {
    clearInterval(this.glide);
    const a = this.el;
    this.glide = setInterval(() => {
      const d = 1 - a.playbackRate;
      if (a !== this.el || Math.abs(d) < 0.0012) { clearInterval(this.glide); this.glide = 0; if (a === this.el) a.playbackRate = 1; } else a.playbackRate += Math.sign(d) * 0.0012;
    }, 200);
  }

  // ---- Fondu enchaîné (courbes à puissance constante) ----
  crossfadeTo(url, seconds) {
    if (!this.ctx) return false;
    this.cancelCrossfade();
    const old = this.el, oldGain = this.#gain();
    this.active = 1 - this.active;
    const a = this.el, g = this.#gain();
    a.volume = perceptual(Math.min(1, this.volume)); a.muted = this.muted;
    if (this.next?.url !== url || this.next.at) a.src = url;
    this.next = null;
    this.#flush();
    this.dsp?.resetLevel(url);
    g.cancelScheduledValues(0); g.setValueAtTime(0.0001, this.ctx.currentTime);
    const steps = 64, up = new Float32Array(steps), down = new Float32Array(steps);
    for (let i = 0; i < steps; i++) { const x = i / (steps - 1); up[i] = Math.sin(x * Math.PI / 2); down[i] = Math.cos(x * Math.PI / 2); }
    const fade = { old, oldGain, timer: 0, guard: 0 };
    this.fade = fade;
    a.addEventListener('playing', () => {
      if (this.fade !== fade) return;
      const now = this.ctx.currentTime;
      g.cancelScheduledValues(now); g.setValueCurveAtTime(up, now, seconds);
      oldGain.cancelScheduledValues(now); oldGain.setValueCurveAtTime(down, now, seconds);
      fade.timer = setTimeout(() => this.#finishFade(fade), seconds * 1000 + 120);
    }, { once: true });
    // si le titre suivant tarde à démarrer, on abandonne proprement le fondu
    fade.guard = setTimeout(() => { if (this.fade === fade && a.paused) this.cancelCrossfade(); }, 6000);
    a.play().catch(() => {});
    this.emit('state');
    return true;
  }
  #finishFade(fade) {
    if (this.fade !== fade) return;
    clearTimeout(fade.guard);
    const i = this.decks.indexOf(fade.old);
    this.fade = null;
    this.#empty(i);
    this.#restore(i);
  }
  cancelCrossfade() {
    this.cancelJoin();
    const f = this.fade;
    if (!f) return;
    clearTimeout(f.timer); clearTimeout(f.guard);
    const i = this.decks.indexOf(f.old);
    this.fade = null;
    this.#empty(i);
    this.#restore(i); this.#restore(1 - i);
  }

  // ---- Volume / sortie / traitement ----
  setVolume(v) {
    this.volume = Math.max(0, Math.min(this.maxVolume, v));
    this.muted = false;
    for (const a of this.decks) { a.muted = false; a.volume = perceptual(Math.min(1, this.volume)); }
    this.#applyVolume();
    this.emit('volume');
  }
  #applyVolume(instant = false) {
    if (!this.boost) return;
    this.#wake();
    const b = boostOf(this.volume);
    if (instant) this.boost.gain.value = b; else this.boost.gain.setTargetAtTime(b, this.ctx.currentTime, 0.03);
    this.dsp.volDb = 20 * Math.log10(Math.max(1e-4, perceptual(Math.min(1, this.volume)) * b));
  }
  setMuted(m) {
    this.muted = !!m;
    for (const a of this.decks) a.muted = this.muted;
    this.emit('volume');
  }
  configure(patch, gains, { glide = 0 } = {}) {
    Object.assign(this.cfg, patch);
    if (gains) this.gains = gains;
    if (this.volume > this.maxVolume) this.setVolume(this.maxVolume);
    this.#wake();
    this.dsp?.apply(this.cfg, this.gains, false, glide);
    if (patch && 'sinkId' in patch) this.setOutput(patch.sinkId);
    if (patch && ('gapless' in patch || 'dj' in patch)) this.#wire();
  }
  async setOutput(id) {
    try { if (this.ctx?.setSinkId) await this.ctx.setSinkId(id || ''); return true; } catch { return false; }
  }
}
