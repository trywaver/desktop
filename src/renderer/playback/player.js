// Contrôleur de lecture : relie la file (quoi jouer) au moteur audio (comment le jouer).
// Gère l'enchaînement, le fondu, la radio, la reprise de session, l'historique d'écoute
// et les touches multimédia du système.
import { Emitter } from '../core/emitter.js';
import { prefs } from '../core/prefs.js';
import { trackUrl, coverUrl } from '../core/dom.js';
import { AudioEngine } from '../engine/audio-engine.js';
import { normalizeGains, autoPreamp } from '../engine/eq.js';
import { AUTO_CURVES, autoStyle } from '../engine/auto-eq.js';
import { Dj } from '../engine/dj.js';
import { Queue } from './queue.js';

export const AUDIO_DEFAULTS = {
  eqOn: true, preamp: 0, preset: 'Plat', custom: {},
  autoEq: false, autoPrev: null,   // EQ automatique selon le style du morceau ; autoPrev : l'EQ d'avant, rendu à l'arrêt
  // entre deux titres : un seul choix (off, gapless, crossfade, dj). Les trois drapeaux que lit le moteur en découlent
  // (TRANSITIONS) et ne se règlent jamais à part
  transition: 'gapless', gapless: true, crossfade: false, dj: false,
  xfade: 6,                        // durée du fondu enchaîné (s)
  // son neutre par défaut, comme Spotify ou Apple Music : aucun traitement, seulement l'égaliseur de volume
  bass: 0, bassGuard: false,       // réglage des basses (dB, −12 à +12) et anti-saturation
  bassMode: 'neutral',             // mode de son : neutral, heavy, club, vocals, space (casque 3D), night
  enhancer: false, enhance: 0.35,
  width: 1,                        // largeur stéréo : 0 mono, 1 mix d'origine, 2 très large
  noLimit: false,                  // sans limiteur ni écrêtage, volume jusqu'à 200 %
  normalize: true, softPause: true, autoplay: true,
  quality: 'max', sinkId: '',
  v: 3,
};
// fondu et mix DJ gardent le sans blanc pour les pistes qui se suivent dans un album
export const TRANSITIONS = {
  off: { gapless: false, crossfade: false, dj: false },
  gapless: { gapless: true, crossfade: false, dj: false },
  crossfade: { gapless: true, crossfade: true, dj: false },
  dj: { gapless: true, crossfade: false, dj: true },
};
const DJ_FADE = 6; // mix DJ impossible (rythme trop libre) : fondu ordinaire de cette durée
// deux pistes qui se suivent dans le même album (sans numéros de piste : dans la lecture de cet album)
const follows = (a, b, context) => !!(a && b && a.album && a.album === b.album && (a.albumArtist || a.artist) === (b.albumArtist || b.artist)
  && (a.trackNo && b.trackNo ? a.disc === b.disc && b.trackNo === a.trackNo + 1 : ['album', 'release'].includes(context?.type)));
const MIN_LISTEN_MS = 5000; // en dessous, une écoute n'est pas comptée

export class Player extends Emitter {
  constructor({ getTrack, hasTrack }) {
    super();
    this.getTrack = getTrack;
    this.hasTrack = hasTrack;
    this.radio = null;    // (seed, exclude:Set) => Promise<ids>
    this.onSkip = null;   // (track) : passé par l'utilisateur dans les premières secondes
    this.onListen = null; // ({ id, at, ms, track }) => void
    this.genreOf = null;  // (track) => Promise<{ genre } | null> : genre en ligne, pour l'EQ automatique
    this.autoState = null; // { id, from, genre, pending, trackId } : style appliqué par l'EQ automatique
    this.autoSeq = 0;
    this.radioJob = null;
    this.errors = 0;
    this.listen = null;
    this.mixer = new Dj();

    const saved = prefs.get('audio', {});
    // retirés en 1.0.2 : sets Equalizer APO, « comme dans Equalizer APO », basses et caractère du son. Ils n'ont plus
    // de réglage à l'écran : les anciennes valeurs sont oubliées, rien ne reste actif en cachette
    this.cfg = { ...AUDIO_DEFAULTS, ...saved, apo: [], apoLike: false, bass: 0, bassMode: 'neutral', bassGuard: false };
    // v2 : l'ancienne anti-saturation remontait le grave d'environ 7 dB (gain automatique du compresseur de
    // Chromium, désormais annulé). On repart d'un son neutre : sans rehausseur ni anti-saturation, basses à 0.
    if ((saved.v || 1) < 2) {
      Object.assign(this.cfg, { enhancer: false, bassGuard: false, bass: 0 });
    }
    // v3 : trois interrupteurs deviennent un choix ; le rehausseur n'élargit plus la stéréo (c'est le rôle de « Largeur
    // stéréo », qui reprend la même largeur : le son ne change pas)
    if ((saved.v || 1) < 3) {
      const c = this.cfg;
      c.transition = saved.dj ? 'dj' : saved.crossfade ? 'crossfade' : saved.gapless === false ? 'off' : 'gapless';
      if (c.enhancer) c.width = Math.min(2, Math.round((c.width ?? 1) * (1 + Math.max(0, Math.min(1, c.enhance)) * 0.45) * 20) / 20);
    }
    if (!Object.hasOwn(TRANSITIONS, this.cfg.transition)) this.cfg.transition = 'gapless';
    Object.assign(this.cfg, TRANSITIONS[this.cfg.transition], { v: 3 });
    prefs.set('audio', this.cfg);
    this.eqGains = normalizeGains(prefs.get('eq', null));
    // le préampli suit la courbe (il n'a plus de curseur)
    if (this.cfg.preset === 'Manuel') this.cfg.preamp = autoPreamp(this.eqGains);
    this.queue = new Queue({ shuffle: prefs.get('shuffle', false), repeat: prefs.get('repeat', 'off') });
    this.engine = new AudioEngine(this.cfg);
    this.engine.gains = this.eqGains;
    this.engine.setVolume(prefs.get('volume', 0.8));

    const e = this.engine;
    e.on('state', () => { this.emit('state'); if (!e.playing) this.saveSession(); });
    e.on('time', () => this.emit('time'));
    e.on('buffer', (b) => this.emit('buffer', b));
    e.on('volume', () => this.emit('volume'));
    e.on('ended', () => this.#onEnded());
    e.on('joined', (url) => this.#onJoined(url));
    e.on('error', () => this.#onError());
    e.on('tick', () => { if (e.time > 0) this.errors = 0; this.#countListen(); this.#checkNext(); this.emit('tick'); });

    window.addEventListener('beforeunload', () => { this.#finishListen(); this.saveSession(); });
    setInterval(() => { if (this.playing) this.saveSession(); }, 10000);
    this.#setupMediaSession();
  }

  // ---- état ----
  get current() { return this.getTrack(this.queue.current); }
  get playing() { return this.engine.playing; }
  get time() { return this.engine.time; }
  get duration() { return this.engine.duration || this.current?.duration || 0; }
  get volume() { return this.engine.volume; }
  get maxVolume() { return this.engine.maxVolume; }
  get muted() { return this.engine.muted; }
  get shuffle() { return this.queue.shuffle; }
  get repeat() { return this.queue.repeat; }
  get analyser() { return this.engine.analyser; }
  get meter() { return this.engine.meter; }

  // ---- lecture ----
  playList(ids, start = 0, context = null) {
    const list = ids.filter(this.hasTrack);
    if (!list.length) return;
    const startId = ids[start];
    this.errors = 0;
    this.queue.set(list, Math.max(0, list.indexOf(startId)), context);
    this.#load(true);
  }
  playIndex(i) { this.errors = 0; if (this.queue.go(i)) this.#load(true); }
  toggle() { if (!this.current) return; this.playing ? this.engine.pause() : this.engine.play(); }
  play() { this.engine.play(); }
  pause() { this.engine.pause(); }
  seek(sec) { if (this.current) this.engine.seek(sec); }

  next(auto = false) {
    if (!this.queue.ids.length) return;
    if (!auto) {
      this.errors = 0;
      // entendu une à cinq secondes, puis passé : un avis. Moins d'une seconde : l'utilisateur parcourt sa file
      const ms = this.listen?.ms || 0;
      if (ms >= 1000 && ms < MIN_LISTEN_MS && this.current) this.onSkip?.(this.current);
    }
    const n = this.queue.nextIndex();
    if (n >= 0) { this.queue.go(n); this.#load(true); return; }
    const job = this.#ensureRadio();
    if (job) {
      this.emit('buffer', true);
      job.then(() => {
        if (!this.queue.atEnd) { this.queue.go(this.queue.index + 1); this.#load(true); } else this.#stopAtEnd(auto);
      });
      return;
    }
    this.#stopAtEnd(auto);
  }
  prev() {
    if (this.time > 3 || this.queue.index <= 0) { this.seek(0); if (!this.playing) this.play(); return; }
    this.queue.go(this.queue.index - 1);
    this.#load(true);
  }

  #load(autoplay, at = 0) {
    this.#finishListen();
    const t = this.current;
    this.engine.load(t ? trackUrl(t.id) : null, { autoplay, at });
    this.#afterChange();
  }
  #afterChange() {
    const t = this.current;
    if (t) this.listen = { id: t.id, at: Date.now(), ms: 0, last: this.engine.time };
    this.emit('track', t);
    this.emit('queue');
    this.refreshAutoEq();
    this.#updateMediaSession();
    this.saveSession();
    if (this.queue.atEnd) this.#ensureRadio();
  }
  #stopAtEnd(auto) {
    this.emit('buffer', false);
    if (!auto && this.queue.ids.length) { this.queue.go(0); this.#load(true); return; }
    this.engine.stop();
  }
  #onEnded() {
    if (this.queue.repeat === 'one') { this.engine.seek(0); this.engine.play(); return; }
    this.next(true);
  }
  // titre qui ne se lance pas : on passe au suivant (ou aux titres proches, en lecture automatique) ; rien après, ou
  // cinq échecs de suite sans une seconde de son : le lecteur s'arrête
  #onError() {
    const t = this.current;
    this.emit('error', t);
    if (++this.errors >= 5) { this.engine.stop(); return; }
    setTimeout(() => { if (this.current === t) this.next(true); }, 300);
  }

  // ---- enchaînement avec le titre suivant : décidé ici, exécuté par le moteur ----
  //   un seul choix (cfg.transition) ; avec le fondu ou le mix DJ, deux pistes qui se suivent dans un album (concert,
  //   album mixé) restent enchaînées sans blanc
  #checkNext() {
    const c = this.cfg, e = this.engine;
    if (e.crossfading || e.pausing || this.queue.repeat === 'one' || !this.playing) return;
    const d = e.duration, left = d - e.time;
    if (!isFinite(d) || d < 3) return;
    const n = this.queue.nextIndex(), a = this.current, b = n >= 0 ? this.getTrack(this.queue.ids[n]) : null;
    if (!b) { if (left < 40) this.#ensureRadio(); return; }
    const url = trackUrl(b.id), album = c.gapless && follows(a, b, this.queue.context);
    if (c.dj && !album && d >= 45) {
      const url0 = trackUrl(a.id);
      if (e.time > 12 || left < 90) { this.mixer.prepare(url0, d); this.mixer.prepare(url, b.duration); }
      const plan = this.mixer.plan(url0, url, d), wait = plan ? plan.outAt - e.time : -1;
      if (wait > 1.2) {
        if (wait < 25) e.prepare(url, plan.inAt);
        if (wait < 2.6) e.mixNext(url, plan);
        return;
      }
    }
    if ((c.crossfade || c.dj) && !album && d >= 20) {
      const xf = Math.min(c.dj ? DJ_FADE : c.xfade, d / 3);
      if (left < xf + 15) e.prepare(url);
      if (left <= xf) this.#fadeTo(n, xf);
    } else if (c.gapless) {
      if (left < 25) e.prepare(url);
      if (left < 1.5) e.joinNext(url, { keep: album, rates: [a.format?.sampleRate, b.format?.sampleRate] });
    }
  }
  #fadeTo(n, seconds) {
    this.#finishListen();
    this.queue.go(n);
    if (this.engine.crossfadeTo(trackUrl(this.current.id), seconds)) this.#afterChange();
  }
  // le moteur est déjà passé au titre suivant
  #onJoined(url) {
    this.#finishListen();
    const is = (i) => i >= 0 && trackUrl(this.queue.ids[i]) === url, n = this.queue.nextIndex();
    const i = is(n) ? n : this.queue.ids.findIndex((_, k) => is(k));
    if (i < 0) { this.next(true); return; } // retiré de la file entre-temps
    this.queue.go(i);
    this.#afterChange();
  }

  // ---- radio : prolonge la file avec des titres proches ----
  #ensureRadio() {
    const q = this.queue;
    if (!this.cfg.autoplay || !this.radio || q.repeat === 'one' || (q.repeat === 'all' && q.ids.length > 1) || !q.atEnd) return null;
    if (this.radioJob) return this.radioJob;
    const seed = this.current;
    if (!seed) return null;
    this.radioJob = Promise.resolve(this.radio(seed, new Set(q.ids)))
      .then((ids) => {
        const fresh = (ids || []).filter((id) => !q.ids.includes(id) && this.hasTrack(id)).slice(0, 25);
        if (fresh.length) { q.append(fresh); this.emit('queue'); }
        return fresh.length;
      })
      .catch(() => 0)
      .finally(() => { this.radioJob = null; });
    return this.radioJob;
  }

  // ---- file ----
  playNext(ids) { if (!this.current) return this.playList(ids); this.queue.insertNext(ids.filter(this.hasTrack)); this.emit('queue'); }
  enqueue(ids) { if (!this.current) return this.playList(ids); this.queue.append(ids.filter(this.hasTrack)); this.emit('queue'); }
  removeAt(i) { this.queue.removeAt(i); this.emit('queue'); }
  move(from, to) { this.queue.move(from, to); this.emit('queue'); }
  clearUpcoming() { this.queue.clearUpcoming(); this.emit('queue'); }
  // la bibliothèque a changé : on retire de la file les titres disparus
  syncLibrary() { this.queue.retain(this.hasTrack); this.emit('queue'); }

  toggleShuffle() { this.queue.toggleShuffle(); prefs.set('shuffle', this.queue.shuffle); this.emit('mode'); this.emit('queue'); }
  cycleRepeat() { this.queue.cycleRepeat(); prefs.set('repeat', this.queue.repeat); this.emit('mode'); }
  setVolume(v) { this.engine.setVolume(v); prefs.set('volume', this.engine.volume); }
  toggleMute() { this.engine.setMuted(!this.engine.muted); }

  // ---- réglages du son ----
  setAudio(patch) {
    if (patch.transition) patch = { ...patch, ...TRANSITIONS[patch.transition] };
    Object.assign(this.cfg, patch);
    prefs.set('audio', this.cfg);
    this.engine.configure(patch);
    this.emit('audio');
  }
  // interrupteurs de la page Son et de Ctrl+K ; « limiter » : protection anti-saturation (cfg.noLimit, à l'envers)
  audioOn(key) { return key === 'limiter' ? !this.cfg.noLimit : !!this.cfg[key]; }
  toggleAudio(key) { this.setAudio(key === 'limiter' ? { noLimit: this.audioOn(key) } : { [key]: !this.cfg[key] }); return this.audioOn(key); }
  setEq(i, db) { this.eqGains[i] = Math.max(-12, Math.min(12, db)); this.#saveEq(); }
  setEqAll(gains) { this.eqGains = normalizeGains(gains); this.#saveEq(); }
  #saveEq() { prefs.set('eq', this.eqGains); this.engine.configure(null, this.eqGains); this.emit('audio'); }

  // ---- EQ automatique : une courbe par style de morceau (engine/auto-eq.js) ----
  setAutoEq(on) {
    if (!!on === !!this.cfg.autoEq) return;
    if (on) {
      const prev = { gains: [...this.eqGains], preamp: this.cfg.preamp, preset: this.cfg.preset, eqOn: this.cfg.eqOn };
      Object.assign(this.cfg, { autoEq: true, autoPrev: prev, preset: 'Auto', eqOn: true });
      prefs.set('audio', this.cfg);
      this.autoState = null;
      this.emit('autoeq', null);
      this.refreshAutoEq();
      return;
    }
    const p = this.cfg.autoPrev;
    this.autoSeq++; this.autoState = null;
    Object.assign(this.cfg, { autoEq: false, autoPrev: null }, p ? { preamp: p.preamp, preset: p.preset, eqOn: p.eqOn } : {});
    prefs.set('audio', this.cfg);
    if (p) this.eqGains = normalizeGains(p.gains);
    prefs.set('eq', this.eqGains);
    this.engine.configure(null, this.eqGains, { glide: 0.15 });
    this.emit('audio'); this.emit('autoeq', null);
  }
  // l'utilisateur reprend la main (bande tirée, préréglage choisi) : la courbe actuelle reste, l'automatique s'arrête
  leaveAutoEq() {
    if (!this.cfg.autoEq) return false;
    this.autoSeq++; this.autoState = null;
    Object.assign(this.cfg, { autoEq: false, autoPrev: null });
    prefs.set('audio', this.cfg);
    this.emit('autoeq', null);
    return true;
  }
  refreshAutoEq() {
    if (!this.cfg.autoEq) return;
    const t = this.current, seq = ++this.autoSeq;
    if (!t) return;
    const quick = autoStyle(t); // mots du titre, genre du fichier
    if (quick.from !== 'none' || !this.genreOf) { this.#applyStyle(t, quick); return; }
    // en attendant le catalogue, la courbe du morceau d'avant reste
    this.autoState = { ...(this.autoState || { id: 'neutral', from: 'none', genre: '' }), pending: true, trackId: t.id };
    this.emit('autoeq', this.autoState);
    const timeout = new Promise((r) => setTimeout(() => r(null), 6000));
    Promise.race([this.genreOf(t).catch(() => null), timeout]).then((g) => {
      if (seq === this.autoSeq && this.cfg.autoEq) this.#applyStyle(t, autoStyle(t, g));
    });
  }
  #applyStyle(t, st) {
    const gains = AUTO_CURVES[st.id] || AUTO_CURVES.neutral;
    this.autoState = { ...st, pending: false, trackId: t.id };
    this.eqGains = [...gains];
    prefs.set('eq', this.eqGains);
    Object.assign(this.cfg, { preset: 'Auto', preamp: autoPreamp(gains), eqOn: true });
    prefs.set('audio', this.cfg);
    this.engine.configure(null, this.eqGains, { glide: 0.4 }); // la courbe glisse en une seconde environ
    this.emit('audio'); this.emit('autoeq', this.autoState);
    // le morceau suivant : son genre est demandé d'avance
    const next = this.getTrack(this.queue.upcoming[0]);
    if (next && this.genreOf && autoStyle(next).from === 'none') this.genreOf(next).catch(() => {});
  }

  // ---- historique d'écoute ----
  #countListen() {
    const l = this.listen;
    if (!l || !this.playing) { if (l) l.last = this.engine.time; return; }
    const t = this.engine.time, dt = t - l.last;
    if (dt > 0 && dt < 2) l.ms += dt * 1000;
    l.last = t;
  }
  #finishListen() {
    const l = this.listen;
    this.listen = null;
    if (!l || l.ms < MIN_LISTEN_MS) return;
    this.onListen?.({ id: l.id, at: l.at, ms: Math.round(l.ms), track: this.getTrack(l.id) });
  }

  // ---- session ----
  saveSession() { prefs.set('session', { ...this.queue.serialize(), time: this.time }); }
  restoreSession() {
    const s = prefs.get('session', null);
    if (!s) return;
    // compatibilité Waver 1.x : { queue, index, time }
    const data = s.ids ? s : { ids: s.queue || [], index: s.index, time: s.time };
    if (!this.queue.restore(data, this.hasTrack)) return;
    const t = this.current;
    this.engine.load(trackUrl(t.id), { autoplay: false, at: data.ids[data.index] === t.id ? data.time || 0 : 0 });
    this.listen = null;
    this.emit('track', t);
    this.emit('queue');
    this.#updateMediaSession();
  }

  // ---- touches multimédia / système ----
  #setupMediaSession() { this.mediaKeys(); }
  // over : les touches multimédia pilotent autre chose (un clip, shell/clips.js) ; sans argument, elles reviennent à la musique
  mediaKeys(over = null) {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession, to = over || { play: () => this.play(), pause: () => this.pause(), prev: () => this.prev(), next: () => this.next(), seek: (s) => this.seek(s) };
    const back = this.keysTaken && !over;
    this.keysTaken = !!over;
    ms.setActionHandler('play', () => to.play());
    ms.setActionHandler('pause', () => to.pause());
    ms.setActionHandler('previoustrack', () => to.prev());
    ms.setActionHandler('nexttrack', () => to.next());
    ms.setActionHandler('seekto', (d) => to.seek(d.seekTime));
    if (back) { ms.playbackState = 'none'; this.#updateMediaSession(); }
  }
  #updateMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const t = this.current;
    if (!t || this.keysTaken) return;
    const meta = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album });
    navigator.mediaSession.metadata = meta;
    // le système n'accepte pas le schéma waver:// : on lui passe la pochette en blob
    if (!t.cover) return;
    fetch(coverUrl(t.cover)).then((r) => (r.ok ? r.blob() : null)).then((b) => {
      if (!b || navigator.mediaSession.metadata !== meta) return;
      if (this.artUrl) URL.revokeObjectURL(this.artUrl);
      this.artUrl = URL.createObjectURL(b);
      meta.artwork = [{ src: this.artUrl, sizes: '512x512', type: b.type || 'image/jpeg' }];
    }).catch(() => {});
  }
}
