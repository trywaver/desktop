// Service de flux : transforme un identifiant de titre en octets audio pour le moteur de lecture.
//  - fichier local → lecture disque avec prise en charge des « Range » (déplacement dans le titre)
//  - titre de catalogue → résolution de l'URL directe (cache, expiration) puis relais HTTP
//  - flux découpé (HLS, SoundCloud) → morceaux servis comme un seul fichier (hls.js)
// Le moteur audio du renderer ne voit qu'une URL waver://app/track/<id> : il ignore d'où vient le son.
//
// Démarrage instantané : un titre préparé (survol, titres suivants, page ouverte) a déjà son URL ET ses premiers
// 256 Ko en mémoire. Le lecteur reçoit ces octets tout de suite, la suite du flux est demandée pendant qu'il joue.
// Les URLs résolues (valables quelques heures) sont gardées sur disque : après un redémarrage, pas de yt-dlp à relancer.
import fs from 'node:fs';
import { net } from 'electron';
import { BoundedMap } from '../core/http.js';
import { sendFile } from '../core/send-file.js';
import { debouncedWriter } from '../core/json-store.js';
import { refusal, replaceable } from '../providers/refusal.js';
import { isHls, openHls } from './hls.js';

const HEAD = 256 * 1024;
const WEB = /^https?:\/\//;
// SoundCloud donne la raison d'un refus dans « code » ; YouTube, dans son message
const reasonOf = (e) => (['locked', 'region', 'gone'].includes(e?.code) ? e.code : refusal(e?.message));

// « bytes=a-b » → { start, end } (end inclus) ; sans en-tête : tout le fichier
function parseRange(header, total) {
  if (!header) return { start: 0, end: total - 1, full: true };
  const m = /bytes=(\d*)-(\d*)/.exec(header);
  if (!m) return null;
  let start = m[1] ? parseInt(m[1], 10) : 0, end = m[2] ? parseInt(m[2], 10) : total - 1;
  if (!m[1] && m[2]) { start = total - parseInt(m[2], 10); end = total - 1; }
  end = Math.min(end, total - 1);
  return start > end || start >= total ? null : { start, end, open: !m[2] };
}

// metaOf : id → titre, artiste, album, page… (bibliothèque, catalogue, historique) : pour retrouver ailleurs un morceau
// retiré, et la page d'un titre qui n'est pas enregistré
export function createStreamService({ library, catalog, file, decoded = null, metaOf = () => null }) {
  const cache = new BoundedMap(300); // id → { url, exp } | Promise
  const heads = new BoundedMap(24);  // id → { url, bytes, total, type } | { url, hls, total, type } | Promise
  const refused = new BoundedMap(300); // id → { why, until } : refus du service d'origine, gardé un moment (pas de yt-dlp pour rien)
  const pages = new BoundedMap(500);   // id → page d'un titre du web déjà lu (son identifiant ne la redonne pas), gardée sur disque
  const swaps = new BoundedMap(500);   // id → page de remplacement : autre version officielle d'un titre retiré, gardée sur disque
  let quality = 'max';
  const prefetchState = { running: 0, queue: [] };

  const pageFor = (id) => {
    const provider = catalog.providerForTrack(id);
    const url = library.get(id)?.url || provider?.pageFor(id) || (provider && (metaOf(id)?.url || pages.get(id)));
    return WEB.test(url || '') ? url : null;
  };
  const fresh = (c) => c && !c.then && c.exp - Date.now() > 10 * 60_000;

  // ---- cache disque des URLs ----
  // FORMAT_V : change quand le choix du format change (v2 : Opus avant AAC, v3 : SoundCloud sans extraits),
  // les anciennes URLs sont oubliées
  const FORMAT_V = 3;
  const disk = file && debouncedWriter(file, () => {
    const items = {};
    for (const [id, c] of cache) if (fresh(c)) items[id] = { url: c.url, exp: c.exp };
    return { quality, v: FORMAT_V, items, swaps: Object.fromEntries(swaps), pages: Object.fromEntries(pages) };
  }, 2000);
  if (file) {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (['max', 'standard', 'eco'].includes(saved.quality)) quality = saved.quality;
      for (const [id, page] of Object.entries(saved.swaps || {})) if (/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(page)) swaps.set(id, page);
      for (const [id, page] of Object.entries(saved.pages || {})) if (/^st_/.test(id) && WEB.test(page)) pages.set(id, page);
      if (saved.v === FORMAT_V) for (const [id, c] of Object.entries(saved.items || {})) if (typeof c?.url === 'string' && fresh(c)) cache.set(id, { url: c.url, exp: c.exp });
    } catch { /* premier lancement */ }
  }
  const forget = (id) => { cache.delete(id); heads.delete(id); };

  // URL audio du titre. Page retirée ou bloquée dans ce pays : le même morceau est pris sur une autre page officielle
  async function locate(id, page, provider) {
    const swap = swaps.get(id);
    if (swap) { try { return await provider.resolveStream(swap, quality); } catch { swaps.delete(id); } }
    try { return await provider.resolveStream(page, quality); } catch (e) {
      const t = replaceable(e?.message) && provider.sameSong ? metaOf(id) : null;
      for (const other of t ? await provider.sameSong(t, page).catch(() => []) : []) {
        try { const url = await provider.resolveStream(other, quality); swaps.set(id, other); return url; } catch { /* suivante */ }
      }
      throw e;
    }
  }

  // refus définitif (pas une panne passagère) : retenu pour l'expliquer, et ne pas redemander à chaque survol
  function refuse(id, e) {
    const why = reasonOf(e);
    if (why) refused.set(id, { why, until: Date.now() + (why === 'age' ? 60 : 10) * 60_000 });
  }

  function resolve(id) {
    const c = cache.get(id);
    if (fresh(c)) return Promise.resolve(c.url);
    if (c?.then) return c;
    if (refused.get(id)?.until > Date.now()) return Promise.reject(new Error('Titre refusé'));
    const page = pageFor(id);
    const provider = catalog.providerForTrack(id);
    if (!page || !provider) return Promise.reject(new Error('Titre introuvable'));
    const job = locate(id, page, provider).then((url) => {
      let exp = 0;
      try { const q = new URL(url).searchParams; exp = Number(q.get('expire') || q.get('expires')) * 1000; } catch { /* pas de paramètre */ }
      cache.set(id, { url, exp: exp || Date.now() + 2 * 3600_000 });
      if (!provider.pageFor(id)) pages.set(id, page);
      disk?.schedule().catch(() => {});
      return url;
    }).catch((e) => {
      cache.delete(id);
      refuse(id, e);
      throw e;
    });
    cache.set(id, job);
    return job;
  }

  // Premiers octets du flux, gardés en mémoire pour un démarrage sans attente réseau
  function fetchHead(id) {
    const h = heads.get(id), c = cache.get(id);
    if (h?.then) return h;
    if (h && fresh(c) && h.url === c.url) return Promise.resolve(h);
    const job = resolve(id).then(async (url) => {
      if (isHls(url)) {
        const hls = await openHls(url, { fetch: (u, o) => net.fetch(u, o), renew: () => { cache.delete(id); return resolve(id); } });
        hls.warm().catch(() => {}); // redemandé à la lecture s'il manque
        const head = { url, hls, total: hls.total, type: hls.type };
        heads.set(id, head);
        return head;
      }
      const res = await net.fetch(url, { headers: { Range: `bytes=0-${HEAD - 1}` } });
      const total = Number((res.headers.get('content-range') || '').split('/')[1]);
      if (res.status !== 206 || !total) { res.body?.cancel().catch(() => {}); throw new Error('début de flux indisponible'); }
      const head = { url, total, bytes: new Uint8Array(await res.arrayBuffer()), type: res.headers.get('content-type') || 'audio/webm' };
      heads.set(id, head);
      return head;
    }).catch((e) => { if (heads.get(id) === job) heads.delete(id); if (e.code === 'locked') refuse(id, e); throw e; });
    heads.set(id, job);
    return job;
  }

  // Suite du flux à partir d'un octet donné (une seconde résolution si l'URL a expiré entre-temps)
  async function upstream(id, from, to, signal, retry = true) {
    const url = await resolve(id);
    const res = await net.fetch(url, { headers: { Range: `bytes=${from}-${to ?? ''}` }, signal });
    if ((res.status === 403 || res.status === 410) && retry) { forget(id); return upstream(id, from, to, signal, false); }
    if (res.status !== 206 && !(res.status === 200 && from === 0)) throw new Error('flux indisponible');
    return res;
  }

  // Réponse servie depuis le début en mémoire, puis relayée depuis YouTube
  function fromHead(id, head, r) {
    const abort = new AbortController();
    let reader = null;
    const cut = Math.min(r.end + 1, head.bytes.length);
    const body = new ReadableStream({
      start(ctrl) { ctrl.enqueue(head.bytes.slice(r.start, cut)); },
      async pull(ctrl) {
        try {
          if (!reader) {
            if (cut > r.end) { ctrl.close(); return; }
            const res = await upstream(id, cut, r.open ? null : r.end, abort.signal);
            reader = res.body.getReader();
          }
          const { value, done } = await reader.read();
          if (done) ctrl.close(); else ctrl.enqueue(value);
        } catch (e) { if (!abort.signal.aborted) ctrl.error(e); }
      },
      cancel() { abort.abort(); reader?.cancel().catch(() => {}); },
    });
    const h = new Headers({ 'content-type': head.type, 'accept-ranges': 'bytes', 'content-length': String(r.end - r.start + 1) });
    if (!r.full) h.set('content-range', `bytes ${r.start}-${r.end}/${head.total}`);
    return new Response(body, { status: r.full ? 200 : 206, headers: h });
  }

  // Réponse tirée d'un flux découpé, présenté comme un fichier
  function fromHls(head, range) {
    const r = parseRange(range, head.total);
    if (!r) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${head.total}` } });
    const h = new Headers({ 'content-type': head.type, 'accept-ranges': 'bytes', 'content-length': String(r.end - r.start + 1) });
    if (!r.full) h.set('content-range', `bytes ${r.start}-${r.end}/${head.total}`);
    return new Response(head.hls.stream(r.start, r.end), { status: r.full ? 200 : 206, headers: h });
  }

  async function proxy(id, request, retry = true) {
    try {
      const direct = await resolve(id);
      const range = request.headers.get('range');
      if (isHls(direct)) return fromHls(await fetchHead(id), range);
      const head = heads.get(id);
      if (head && !head.then && head.url === direct) {
        const r = parseRange(range, head.total);
        if (r && r.start < head.bytes.length) return fromHead(id, head, r);
      }
      const res = await net.fetch(direct, { headers: range ? { Range: range } : {} });
      if ((res.status === 403 || res.status === 410) && retry) { forget(id); return proxy(id, request, false); }
      if (!res.ok) return new Response('flux indisponible', { status: 502 });
      const h = new Headers();
      for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges']) { const v = res.headers.get(k); if (v) h.set(k, v); }
      if (!h.has('accept-ranges')) h.set('accept-ranges', 'bytes');
      return new Response(res.body, { status: res.status, headers: h });
    } catch (e) {
      if (retry && (e.status === 403 || e.status === 410)) { forget(id); return proxy(id, request, false); }
      return new Response('flux indisponible', { status: 502 });
    }
  }

  function pump() {
    while (prefetchState.running < 3 && prefetchState.queue.length) {
      const id = prefetchState.queue.pop();
      prefetchState.running++;
      fetchHead(id).catch(() => {}).finally(() => { prefetchState.running--; pump(); });
    }
  }

  return {
    // Réponse HTTP pour waver://app/track/<id>
    respond(id, request) {
      const file = library.pathOf(id);
      // un WAV que Chromium ne sait pas lire (ADPCM des sons de jeux) est servi décodé
      if (file) return decoded ? decoded.playableFile(file).then((f) => sendFile(f, request)) : sendFile(file, request);
      return pageFor(id) ? proxy(id, request) : new Response('introuvable', { status: 404 });
    },
    // Pourquoi un titre ne se lance pas : 'age' · 'region' · 'gone' · 'locked' (DRM, abonnés SoundCloud), ou ''
    // (panne passagère)
    why: (id) => refused.get(id)?.why || '',
    // Prépare un titre à venir (survol, clic, titres suivants, page ouverte) : URL + premiers octets,
    // 3 à la fois, les demandes les plus récentes d'abord
    prefetch(id) {
      if (library.pathOf(id) || !pageFor(id)) return;
      const c = cache.get(id), h = heads.get(id);
      if (h && (h.then || (fresh(c) && h.url === c.url))) return;
      prefetchState.queue = prefetchState.queue.filter((x) => x !== id);
      prefetchState.queue.push(id);
      if (prefetchState.queue.length > 8) prefetchState.queue.shift();
      pump();
    },
    get quality() { return quality; },
    setQuality(q) {
      const next = ['max', 'standard', 'eco'].includes(q) ? q : 'max';
      if (next !== quality) { quality = next; cache.clear(); heads.clear(); disk?.schedule().catch(() => {}); }
    },
  };
}
