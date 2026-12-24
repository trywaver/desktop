// Petits outils sur les titres, partagés par le moteur de recommandations et la carte des artistes.
import { UNKNOWN_ARTIST } from '../core/lang.js';

export const normName = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const isStream = (t) => !!t && (t.kind === 'stream' || t.stream || /^(yt|st)_/.test(t.id));

// Artistes d'un titre : ceux que le catalogue a séparés, sinon le nom découpé (« A, B », « A feat. B »). Les
// recommandations viennent de YouTube Music : un artiste vu sur SoundCloud (« sc:… ») y est cherché par son nom
export function splitArtists(t) {
  if (Array.isArray(t?.artists) && t.artists.length) return t.artists.filter((a) => a?.name).map((a) => ({ name: a.name, id: /^UC/.test(a.id || '') ? a.id : '' }));
  return String(t?.artist || '').split(/\s*(?:,|;|\s\/\s|\s(?:feat\.?|ft\.?|featuring)\s)\s*/i)
    .map((n) => n.trim()).filter((n) => n && !UNKNOWN_ARTIST.includes(n)).map((name) => ({ name, id: '' }));
}
export const primaryKey = (t) => normName(splitArtists(t)[0]?.name || t.artist);
// même chanson sous un autre identifiant (clip, version « lyrics »…) : artiste principal + titre sans parenthèses
export const songKey = (t) => `${primaryKey(t)}|${normName(String(t.title || '').replace(/\s*[([].*?[)\]]/g, '').replace(/\s+-\s+.*$/, ''))}`;

// versions qu'on ne propose pas : accélérées, ralenties, karaoké, interludes parlés
export const ODD = /\b(?:sped[- ]?up|slowed|nightcore|8d audio|karaoke|commentary|interview|skit|a ?cappella|made famous|tribute to)\b|^(?:intro|outro|interlude)(?:$|[\s(:-])/i;
// enregistrement qui n'est pas la version studio (« Titre (Live) », « Titre - Demo », pas « Live Forever ») : passe après elle
export const TAKE = /(?:[([][^)\]]*|\s-\s.*)\b(?:live|en concert|demo|rehearsal|colors show|sessions?|acoustic|acoustique|instrumental|remix(?:ed)?)\b|\blive (?:at|from|@)\b/i;

// version légère d'un titre pour le disque (les titres locaux sont relus dans la bibliothèque)
export function light(t) {
  if (!isStream(t)) return { id: t.id, kind: 'local', title: t.title, artist: t.artist };
  const out = {};
  for (const k of ['id', 'kind', 'stream', 'provider', 'service', 'providerId', 'videoId', 'url', 'thumb', 'title', 'artist', 'artists', 'album', 'albumId', 'explicit', 'duration', 'cover']) {
    if (t[k] != null && t[k] !== '') out[k] = t[k];
  }
  out.kind = 'stream'; out.stream = true;
  if (!out.cover) out.cover = `rt_${t.id}.jpg`;
  return out;
}

// hasard reproductible : même jour, mêmes choix (la page ne change pas à chaque ouverture)
export function seeded(str) {
  let h = 2166136261;
  for (const ch of String(str)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return () => { h = (h + 0x6d2b79f5) >>> 0; let r = Math.imul(h ^ (h >>> 15), 1 | h); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
}
// tirage pondéré sans remise : les plus aimés sortent plus souvent, mais pas toujours les mêmes
export function sample(list, n, rng, weight = (e) => e.score) {
  const pool = list.map((e) => ({ e, k: Math.pow(rng() || 1e-9, 1 / Math.max(1e-6, weight(e))) }));
  return pool.sort((a, b) => b.k - a.k).slice(0, n).map((x) => x.e);
}
