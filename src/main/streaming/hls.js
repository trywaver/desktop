// Flux HLS (liste .m3u8 de petits morceaux : SoundCloud) présenté comme UN fichier audio ordinaire.
// Le lecteur <audio> de Chromium refuse une liste HLS, mais lit très bien ses morceaux mis bout à bout : il suffit de
// connaître la taille de chacun pour répondre aux requêtes « Range » (déplacement dans le titre) sans rien télécharger
// d'avance ni réencoder.
//
//   fichier virtuel = en-tête (init.mp4) + index « sidx » fabriqué ici + morceaux
//
// L'index donne la position de chaque morceau : se déplacer au milieu d'un mix de 2 h ne lit que l'endroit voulu.
// Chaque morceau apporte son propre « sidx », qui contredirait le nôtre : il est neutralisé (renommé « free »).
import { BoundedMap, pool } from '../core/http.js';

const MAX_SEGMENTS = 10000;
const PROBE = 256; // premiers octets de chaque morceau : sa taille (Content-Range) et la place de ses boîtes
const PROBES_AT_ONCE = 32;

const fail = (message, status = 0) => Object.assign(new Error(message), { status });

export function isHls(url) {
  try { return /\.m3u8$/i.test(new URL(url).pathname); } catch { return false; }
}

// Texte de la liste → { init, segments: [{ url, duration }] }. Une liste chiffrée (DRM) est refusée, pas contournée.
export function parsePlaylist(text, base) {
  if (!/^\uFEFF?#EXTM3U/.test(text)) throw fail('Liste HLS illisible');
  let init = null, duration = 0;
  const segments = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXT-X-STREAM-INF')) throw fail('Liste HLS à plusieurs qualités non prise en charge');
    if (line.startsWith('#EXT-X-BYTERANGE')) throw fail('Liste HLS par plages non prise en charge');
    if (line.startsWith('#EXT-X-KEY') && !/METHOD=NONE/.test(line)) throw Object.assign(fail('Titre protégé (DRM)'), { code: 'locked' });
    if (line.startsWith('#EXT-X-MAP')) {
      const uri = /URI="([^"]+)"/.exec(line)?.[1];
      if (!uri || init) throw fail('Liste HLS non prise en charge');
      init = new URL(uri, base).toString();
    } else if (line.startsWith('#EXTINF:')) duration = parseFloat(line.slice(8)) || 0;
    else if (!line.startsWith('#')) { segments.push({ url: new URL(line, base).toString(), duration }); duration = 0; }
  }
  if (!segments.length || segments.length > MAX_SEGMENTS) throw fail('Liste HLS vide ou trop longue');
  return { init, segments };
}

// Boîtes MP4 de premier niveau présentes dans buf : [{ type, at, size }]
export function topBoxes(buf) {
  const out = [];
  for (let at = 0; at + 8 <= buf.length;) {
    const size = buf.readUInt32BE(at);
    if (size < 8) break;
    out.push({ type: buf.toString('latin1', at + 4, at + 8), at, size });
    at += size;
  }
  return out;
}

// Échelle de temps de la piste (boîte mdhd de l'en-tête), en unités par seconde
export function timescaleOf(init) {
  const at = init.indexOf('mdhd', 0, 'latin1');
  if (at < 0) return 0;
  const p = at + 4 + (init[at + 4] === 1 ? 20 : 12);
  return p + 4 <= init.length ? init.readUInt32BE(p) : 0;
}

// Index « sidx » (ISO/IEC 14496-12) : une entrée par morceau. lead : octets entre la fin de l'index et le premier « moof ».
export function buildSidx(entries, timescale, lead = 0) {
  const b = Buffer.alloc(40 + 12 * entries.length);
  b.writeUInt32BE(b.length, 0);
  b.write('sidx', 4, 'latin1');
  b.writeUInt32BE(0x01000000, 8);        // version 1 : temps et décalage sur 64 bits
  b.writeUInt32BE(1, 12);                // piste
  b.writeUInt32BE(timescale, 16);
  b.writeBigUInt64BE(BigInt(lead), 28);
  b.writeUInt16BE(entries.length, 38);
  let seconds = 0, ticks = 0;
  entries.forEach(({ size, duration }, i) => {
    // durées tirées du temps cumulé : les arrondis ne s'additionnent pas
    const next = Math.round((seconds += duration) * timescale);
    b.writeUInt32BE(size, 40 + i * 12);
    b.writeUInt32BE(next - ticks, 44 + i * 12);
    b.writeUInt32BE(0x80000000, 48 + i * 12); // commence par un point d'accès
    ticks = next;
  });
  return b;
}

// Ouvre la liste → { total, type, warm(), stream(start, end) }.
// renew : redonne une URL de liste valide quand celle-ci a expiré (titre long, reprise après une longue pause).
export async function openHls(url, { fetch, renew = null }) {
  const get = async (u, opts) => {
    const res = await fetch(u, opts);
    if (res.ok) return res;
    res.body?.cancel().catch(() => {});
    throw fail('flux indisponible', res.status);
  };
  const bytes = async (res) => Buffer.from(await res.arrayBuffer());
  const readPlaylist = async (u) => parsePlaylist(await (await get(u)).text(), u);

  const playlist = await readPlaylist(url);
  let urls = playlist.segments.map((s) => s.url);
  const [init, parts] = await Promise.all([
    playlist.init ? get(playlist.init).then(bytes) : Buffer.alloc(0),
    pool(playlist.segments, PROBES_AT_ONCE, async ({ url: u, duration }) => {
      const res = await get(u, { headers: { Range: `bytes=0-${PROBE - 1}` } });
      const size = Number((res.headers.get('content-range') || '').split('/')[1]);
      if (res.status !== 206 || !(size > 0)) { res.body?.cancel().catch(() => {}); throw fail('flux indisponible'); }
      const boxes = playlist.init ? topBoxes(await bytes(res)) : [];
      if (!playlist.init) res.body?.cancel().catch(() => {});
      const moof = boxes.find((b) => b.type === 'moof');
      return { size, duration, moof: moof ? moof.at : 0, sidx: boxes.filter((b) => b.type === 'sidx').map((b) => b.at) };
    }),
  ]);

  let head = init;
  if (playlist.init) {
    const ts = timescaleOf(init);
    // de « moof » en « moof » : le dernier va jusqu'à la fin du fichier
    const entries = parts.map((p, i) => ({ duration: p.duration, size: p.size - p.moof + (parts[i + 1]?.moof || 0) }));
    if (ts) head = Buffer.concat([init, buildSidx(entries, ts, parts[0].moof)]);
  }
  let total = head.length;
  for (const p of parts) { p.at = total; total += p.size; }

  let renewing = null;
  const renewUrls = () => (renewing ||= (async () => {
    const next = (await readPlaylist(await renew())).segments;
    if (next.length !== parts.length) throw fail('flux modifié');
    urls = next.map((s) => s.url);
  })().finally(() => { renewing = null; }));

  // Octets [from, to] (inclus) du morceau i
  async function readPart(i, from, to, signal, retry = true) {
    const p = parts[i];
    const start = from < PROBE ? 0 : from; // l'en-tête du morceau est toujours relu entier, pour y neutraliser « sidx »
    let res;
    try { res = await get(urls[i], { headers: { Range: `bytes=${start}-${to}` }, signal }); } catch (e) {
      if (!retry || !renew || (e.status !== 403 && e.status !== 410)) throw e;
      await renewUrls();
      return readPart(i, from, to, signal, false);
    }
    // une autre version du titre (qualité changée entre-temps) n'a pas les mêmes tailles : jamais mélangée à celle-ci
    if (res.status !== 206 || Number((res.headers.get('content-range') || '').split('/')[1]) !== p.size) {
      res.body?.cancel().catch(() => {});
      throw fail('flux modifié');
    }
    const buf = await bytes(res);
    if (buf.length !== to - start + 1) throw fail('flux interrompu');
    if (start === 0) for (const at of p.sidx) if (at + 8 <= buf.length) buf.write('free', at + 4, 'latin1');
    return from > start ? buf.subarray(from - start) : buf;
  }

  // Morceaux entiers récents (le premier est préparé au survol) : le lecteur y revient souvent
  const recent = new BoundedMap(3);
  async function part(i, from, to, signal) {
    const hit = recent.get(i);
    if (hit) return (await hit).subarray(from, to + 1);
    if (from > 0 || to < parts[i].size - 1) return readPart(i, from, to, signal);
    const buf = await readPart(i, from, to, signal);
    recent.set(i, buf);
    return buf;
  }

  return {
    total,
    type: playlist.init ? 'audio/mp4' : 'audio/mpeg',
    // premier morceau en mémoire, pour un démarrage sans attente
    async warm() {
      if (recent.has(0)) return;
      const job = readPart(0, 0, parts[0].size - 1);
      recent.set(0, job);
      try { await job; } catch (e) { if (recent.get(0) === job) recent.delete(0); throw e; }
    },
    stream(start, end) {
      const abort = new AbortController();
      let pos = start, i = 0;
      while (i < parts.length - 1 && parts[i + 1].at <= start) i++;
      return new ReadableStream({
        async pull(ctrl) {
          try {
            let chunk;
            if (pos < head.length) chunk = head.subarray(pos, Math.min(head.length, end + 1));
            else {
              const p = parts[i];
              chunk = await part(i, pos - p.at, Math.min(end, p.at + p.size - 1) - p.at, abort.signal);
              if (pos + chunk.length >= p.at + p.size) i++;
            }
            pos += chunk.length;
            ctrl.enqueue(new Uint8Array(chunk)); // copie : le tampon d'origine peut rester en mémoire (recent)
            if (pos > end) ctrl.close();
          } catch (e) { if (!abort.signal.aborted) ctrl.error(e); }
        },
        cancel() { abort.abort(); },
      });
    },
  };
}
