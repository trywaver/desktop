// Lecture d'un clip : l'image et le son arrivent dans deux flux MP4 séparés (YouTube ne donne la HD qu'ainsi). Media
// Source les joue ensemble, parfaitement calés par Chromium, dans un seul <video>.
// Chaque flux commence par son index (boîte « sidx ») : on sait quel morceau demander pour chaque seconde, donc on ne
// charge que ce qui va être vu, et un déplacement va droit au bon endroit.
const AHEAD = 30, BEHIND = 20; // secondes gardées devant et derrière la lecture
const HEAD = 8 * 1024;

const u32 = (d, at) => d.getUint32(at);
const typeAt = (d, at) => String.fromCharCode(d.getUint8(at + 4), d.getUint8(at + 5), d.getUint8(at + 6), d.getUint8(at + 7));

/** En-tête d'un flux MP4 → { init: fin de l'en-tête, parts: [{ from, to, t0, t1 }] } ; need : octets manquants pour le lire */
export function readIndex(buf) {
  const d = new DataView(buf);
  for (let at = 0; ;) {
    if (at + 8 > buf.byteLength) return { need: at + HEAD };
    const size = u32(d, at), type = typeAt(d, at);
    if (size < 8) throw new Error('flux illisible');
    if (type !== 'sidx') { at += size; continue; }
    if (at + size > buf.byteLength) return { need: at + size };
    const v1 = d.getUint8(at + 8) === 1, scale = u32(d, at + 16);
    let p = at + 20, t, from;
    const big = (x) => u32(d, x) * 2 ** 32 + u32(d, x + 4);
    if (v1) { t = big(p); from = at + size + big(p + 8); p += 16; } else { t = u32(d, p); from = at + size + u32(d, p + 4); p += 8; }
    const n = d.getUint16(p + 2), parts = [];
    p += 4;
    for (let i = 0; i < n; i++, p += 12) {
      const len = u32(d, p) & 0x7fffffff, dur = u32(d, p + 4);
      parts.push({ from, to: from + len - 1, t0: t / scale, t1: (t + dur) / scale });
      from += len; t += dur;
    }
    return { init: at, parts };
  }
}

export class ClipSource {
  // onError(e) : le clip ne peut pas continuer
  constructor(video, info, base, onError) {
    this.video = video; this.info = info; this.base = base; this.onError = onError;
    this.abort = new AbortController();
    this.ms = new MediaSource();
    this.url = URL.createObjectURL(this.ms);
    this.tracks = [];
    this.kick = () => this.tracks.forEach((t) => this.#fill(t));
    video.addEventListener('timeupdate', this.kick);
    video.addEventListener('seeking', this.kick);
    this.ms.addEventListener('sourceopen', () => this.#open().catch((e) => this.#fail(e)), { once: true });
    video.src = this.url;
  }
  #fail(e) { if (!this.closed) { this.closed = true; this.onError?.(e); } }
  async #get(kind, from, to, tries = 3) {
    for (let i = 0; ; i++) {
      try {
        const r = await fetch(`${this.base}/${kind}`, { headers: { Range: `bytes=${from}-${to}` }, signal: this.abort.signal });
        if (!r.ok) throw new Error(`clip ${r.status}`);
        return await r.arrayBuffer();
      } catch (e) {
        if (this.abort.signal.aborted || i >= tries) throw e;
        await new Promise((ok) => { setTimeout(ok, 700 * (i + 1)); });
      }
    }
  }
  async #open() {
    URL.revokeObjectURL(this.url);
    const heads = await Promise.all([['v', this.info.video.mime], ['a', this.info.audio.mime]].map(async ([kind, mime]) => {
      let buf = await this.#get(kind, 0, HEAD - 1), ix = readIndex(buf);
      while (ix.need) { if (ix.need > 4e6) throw new Error('index illisible'); buf = await this.#get(kind, 0, ix.need - 1); ix = readIndex(buf); }
      return { kind, mime, init: buf.slice(0, ix.init), parts: ix.parts };
    }));
    if (this.closed || this.ms.readyState !== 'open') return;
    this.ms.duration = Math.max(...heads.map((h) => h.parts.at(-1).t1));
    // les deux tampons d'abord : Chromium n'en accepte plus une fois le premier en-tête lu
    const tracks = heads.map((h) => ({ ...h, sb: this.ms.addSourceBuffer(h.mime), busy: false }));
    await Promise.all(tracks.map((t) => this.#op(t, () => t.sb.appendBuffer(t.init))));
    this.tracks = tracks;
    this.kick();
  }
  // une opération à la fois sur un tampon
  #op(t, run) {
    return new Promise((ok, no) => {
      const end = (f) => () => { t.sb.removeEventListener('updateend', good); t.sb.removeEventListener('error', bad); f(); };
      const good = end(ok), bad = end(() => no(new Error('clip illisible')));
      t.sb.addEventListener('updateend', good); t.sb.addEventListener('error', bad);
      try { run(); } catch (e) { end(() => no(e))(); }
    });
  }
  #has(t, part) {
    const b = t.sb.buffered, mid = (part.t0 + part.t1) / 2;
    for (let i = 0; i < b.length; i++) if (b.start(i) <= mid && b.end(i) >= mid) return true;
    return false;
  }
  async #fill(t) {
    if (t.busy || this.closed) return;
    t.busy = true;
    try {
      for (;;) {
        const now = this.video.currentTime;
        const part = t.parts.find((p) => p.t1 > now - 0.01 && p.t0 < now + AHEAD && !this.#has(t, p));
        if (!part || this.closed) break;
        const data = await this.#get(t.kind, part.from, part.to);
        if (this.closed || this.ms.readyState === 'closed') return;
        const b = t.sb.buffered; // place : ce qui est loin derrière est oublié
        if (b.length && b.start(0) < now - BEHIND - 10) await this.#op(t, () => t.sb.remove(0, Math.max(0.1, now - BEHIND)));
        await this.#op(t, () => t.sb.appendBuffer(data));
      }
      if (this.ms.readyState === 'open' && this.tracks.length === 2 && this.tracks.every((x) => this.#has(x, x.parts.at(-1)) && (x === t || !x.busy)) && !this.tracks.some((x) => x.sb.updating)) this.ms.endOfStream();
    } catch (e) { if (!this.abort.signal.aborted) this.#fail(e); } finally { t.busy = false; }
  }
  // fin de la partie déjà chargée, à partir de l'instant lu
  get ready() { const v = this.video, b = v.buffered; for (let i = 0; i < b.length; i++) if (b.start(i) <= v.currentTime + 0.1 && b.end(i) >= v.currentTime) return b.end(i); return v.currentTime; }
  close() {
    this.closed = true;
    this.abort.abort();
    this.video.removeEventListener('timeupdate', this.kick);
    this.video.removeEventListener('seeking', this.kick);
    this.video.removeAttribute('src');
    this.video.load();
  }
}
