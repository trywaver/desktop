// Clips vidéo : waver://app/clip/<id>/v (image) et waver://app/clip/<id>/a (son), relayés par morceaux.
// L'interface demande de petites plages d'octets et les assemble elle-même (renderer/engine/clip-source.js) : rien n'est
// écrit sur le disque, et un clip quitté ne télécharge plus rien.
import { net } from 'electron';
import { BoundedMap } from '../core/http.js';
import { refusal } from '../providers/refusal.js';

const ID = /^[A-Za-z0-9_-]{11}$/;
const HEIGHTS = { max: 1080, standard: 720, eco: 480 }; // qualité choisie pour le son (Son → Qualité) : la même idée pour l'image

export function createClipService({ youtube, quality = () => 'max' }) {
  const cache = new BoundedMap(40); // id → { data, exp } | Promise

  function resolve(id) {
    const height = HEIGHTS[quality()] || 1080, key = `${id}|${height}`, c = cache.get(key);
    if (c?.then) return c;
    if (c && c.exp - Date.now() > 10 * 60_000) return Promise.resolve(c.data);
    const job = youtube.videoStreams(id, height).then((data) => {
      cache.set(key, { data, exp: (Number(new URL(data.video.url).searchParams.get('expire')) * 1000) || Date.now() + 2 * 3600_000 });
      return data;
    }, (e) => { cache.delete(key); throw e; });
    cache.set(key, job);
    return job;
  }
  const forget = (id) => { for (const k of [...cache.keys()]) if (k.startsWith(`${id}|`)) cache.delete(k); };

  return {
    // { ok, duration, video: { mime, width, height }, audio: { mime } } ou { ok: false, why: age | region | gone | '' }
    async open(id) {
      if (!ID.test(id)) return { ok: false, why: '' };
      try {
        const d = await resolve(id);
        return { ok: true, duration: d.duration, video: { mime: d.video.mime, width: d.video.width, height: d.video.height }, audio: { mime: d.audio.mime } };
      } catch (e) { return { ok: false, why: refusal(e?.message) || '' }; }
    },
    async respond(id, kind, request, retry = true) {
      const range = /^bytes=\d+-\d+$/.exec(request.headers.get('range') || '')?.[0];
      if (!ID.test(id) || !['v', 'a'].includes(kind) || !range) return new Response('introuvable', { status: 404 });
      try {
        const d = await resolve(id);
        const res = await net.fetch(d[kind === 'v' ? 'video' : 'audio'].url, { headers: { Range: range }, signal: request.signal });
        if ((res.status === 403 || res.status === 410) && retry) { forget(id); return this.respond(id, kind, request, false); }
        if (res.status !== 206) return new Response('flux indisponible', { status: 502 });
        return new Response(res.body, { status: 206, headers: { 'content-type': 'application/octet-stream', 'content-range': res.headers.get('content-range') || '', 'content-length': res.headers.get('content-length') || '' } });
      } catch { return new Response('flux indisponible', { status: 502 }); }
    },
  };
}
