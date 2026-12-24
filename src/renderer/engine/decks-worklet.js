// Fil audio : les deux platines passent ici avant leur volume (audio-engine.js). À l'échantillon près, ce module
// enchaîne deux titres que les lecteurs <audio> ne savent démarrer qu'à quelques dizaines de millisecondes près :
// la platine suivante est lancée un peu en avance et « tenue » (gardée en mémoire depuis son premier son, sans être
// entendue), puis lâchée
//   - quand l'autre platine se tait : lecture sans blanc,
//   - ou à une date précise : mélange calé sur le temps.
// Ensuite elle joue avec ce petit retard, constant, que le moteur retire de l'heure affichée.
// Aucun traitement : le son est recopié tel quel, avec 128 échantillons de retard (2,7 ms). Cette avance permet de voir
// la fin d'un titre avant de la faire entendre, donc de poser le suivant exactement dessus.
const SIZE = Math.ceil((sampleRate * 2.5) / 128) * 128;
const AHEAD = 128;
const TAIL = 48; // échantillons muets de suite : la platine a fini (1 ms)

class Decks extends AudioWorkletProcessor {
  constructor() {
    super();
    this.decks = [0, 1].map(() => ({ l: new Float32Array(SIZE), r: new Float32Array(SIZE), lag: AHEAD, held: false, start: -1, at: -1, loud: -1, over: false, floor: 0, overlap: 0 }));
    this.watch = false; // une platine est tenue : on surveille la fin de l'autre
    this.port.onmessage = ({ data: m }) => {
      const d = this.decks[m.deck];
      if (m.type === 'hold') {
        // floor : « muet » à −90 dB près, selon le volume ; overlap : recouvrement des deux bords (s)
        Object.assign(d, { held: true, start: -1, at: m.at ?? -1, timed: m.at != null, over: false, lag: AHEAD, floor: m.floor || 0, overlap: Math.round((m.overlap || 0) * sampleRate) });
        this.decks[1 - m.deck].loud = -1;
      } else if (m.type === 'over') d.over = true; // l'autre platine a fini : lâcher dès que possible
      else if (m.type === 'flush') { d.held = false; d.lag = AHEAD; d.l.fill(0); d.r.fill(0); }
      this.watch = this.decks.some((x) => x.held);
    };
  }
  process(inputs, outputs) {
    const now = currentFrame, at = now % SIZE;
    for (let k = 0; k < 2; k++) {
      const d = this.decks[k], inL = inputs[k][0];
      if (!inL) { d.l.fill(0, at, at + 128); d.r.fill(0, at, at + 128); } else { d.l.set(inL, at); d.r.set(inputs[k][1] || inL, at); }
    }
    if (this.watch) for (let k = 0; k < 2; k++) if (this.decks[k].held) this.#hold(k, now, at);
    for (let k = 0; k < 2; k++) {
      const d = this.decks[k];
      if (d.held) continue;
      const [oL, oR] = outputs[k], from = d.from > now ? d.from - now : 0;
      for (let i = from, p = (now + from - d.lag + SIZE) % SIZE; i < 128; i++) {
        oL[i] = d.l[p]; oR[i] = d.r[p];
        if (++p === SIZE) p = 0;
      }
    }
    return true;
  }
  #hold(k, now, at) {
    const d = this.decks[k], o = this.decks[1 - k], quiet = d.floor;
    const heard = (x, i) => Math.abs(x.l[at + i]) > quiet || Math.abs(x.r[at + i]) > quiet;
    if (d.start < 0) {
      for (let i = 0; i < 128; i++) if (heard(d, i)) { d.start = now + i; break; }
      if (d.start >= 0) this.port.postMessage({ type: 'heard', deck: k, frame: d.start });
    }
    if (!d.timed && d.at < 0) {
      for (let i = 127; i >= 0; i--) if (heard(o, i)) { o.loud = now + i; break; }
      if (d.over) d.at = now;
      else if (d.start >= 0 && now + 128 - (o.loud + 1) >= TAIL) d.at = o.loud < 0 ? now : o.loud + 1 + o.lag - d.overlap;
    }
    if (d.at >= 0 && d.at < now + 128 && (d.start >= 0 || d.over)) {
      const from = Math.max(now, d.at, d.start);
      d.held = false; d.from = from;
      d.lag = d.start < 0 ? AHEAD : Math.max(AHEAD, from - d.start);
      this.port.postMessage({ type: 'live', deck: k, lag: d.lag / sampleRate, frame: from });
    } else if (d.start >= 0 && now - d.start > SIZE - 512) {
      d.held = false; d.lag = AHEAD;
      this.port.postMessage({ type: 'late', deck: k });
    }
    this.watch = this.decks.some((x) => x.held);
  }
}
registerProcessor('waver-decks', Decks);
