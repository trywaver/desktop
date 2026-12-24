// Lecture de playlists publiques par lien (Apple Music, Spotify, Deezer) : on n'en extrait que
// « titre + artiste ». La correspondance audio est ensuite cherchée dans un catalogue de lecture.
// Pages web non documentées : ces parseurs peuvent casser si les sites changent.
import { fetchText, decodeEntities as decode } from '../../core/http.js';

export function detectService(url) {
  const u = String(url).toLowerCase();
  if (/music\.apple\.com/.test(u)) return 'apple';
  if (/open\.spotify\.com/.test(u)) return 'spotify';
  if (/deezer\.com/.test(u)) return 'deezer';
  if (/(youtube\.com|youtu\.be)/.test(u)) return 'youtube';
  if (/soundcloud\.com/.test(u)) return 'soundcloud';
  return 'unknown';
}

async function apple(url, get) {
  const html = await get(url);
  const name = decode(html.match(/<meta property="og:title" content="([^"]+)"/i)?.[1] || 'Playlist Apple Music')
    .replace(/\s*[-–]\s*(playlist|liste de lecture).*$/i, '').replace(/\s+(?:on|sur|в)\s+Apple\s+Music$/i, '').trim();
  // données de la page : chaque titre avec son artiste (la liste ld+json, elle, ne donne plus que les titres, et chercher
  // « Ordinary » sans artiste ramène n'importe quoi)
  const rich = [];
  try {
    const walk = (o) => {
      if (!o || typeof o !== 'object') return;
      if (Array.isArray(o)) return o.forEach(walk);
      if (typeof o.title === 'string' && typeof o.artistName === 'string' && o.artistName) rich.push({ title: decode(o.title), artist: decode(o.artistName) });
      else Object.values(o).forEach(walk);
    };
    walk(JSON.parse(html.match(/<script[^>]+id="serialized-server-data"[^>]*>([\s\S]*?)<\/script>/i)?.[1] || 'null'));
  } catch { /* format changé : on garde ld+json */ }
  const items = [];
  for (const m of html.matchAll(/<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    let j; try { j = JSON.parse(m[1]); } catch { continue; }
    const tracks = j.track || j.tracks || (Array.isArray(j['@graph']) ? j['@graph'].flatMap((g) => g.track || []) : null);
    if (!Array.isArray(tracks)) continue;
    for (const t of tracks) {
      const artist = t.byArtist?.name || (Array.isArray(t.byArtist) ? t.byArtist[0]?.name : '') || '';
      if (t.name) items.push({ title: decode(t.name), artist: decode(artist) });
    }
  }
  // nombre de titres que la page annonce (elle n'affiche pas toujours toute une longue liste)
  const announced = Number(html.match(/<meta property="music:song_count" content="(\d+)"/i)?.[1]) || 0;
  if (rich.length >= items.length && rich.length) return { name, items: rich, announced };
  // liste plus longue que ce que la page affiche : ses artistes sont repris là où on les connaît
  const artistOf = new Map(rich.map((t) => [t.title, t.artist]));
  for (const t of items) t.artist ||= artistOf.get(t.title) || '';
  if (!items.length) {
    const seen = new Set();
    const re = /"(?:title|name)"\s*:\s*"((?:[^"\\]|\\.)+)"[^{}]*?"(?:artistName|subtitleLinks|artist)"\s*:\s*"((?:[^"\\]|\\.)+)"/g;
    let m;
    while ((m = re.exec(html))) {
      let title, artist;
      try { title = decode(JSON.parse(`"${m[1]}"`)); artist = decode(JSON.parse(`"${m[2]}"`)); } catch { continue; }
      const key = `${title}\u0001${artist}`;
      if (title && !seen.has(key)) { seen.add(key); items.push({ title, artist }); }
    }
  }
  return { name, items, announced };
}

// La page publique de Spotify (son lecteur à intégrer) ne contient que les 100 premiers titres, et ne dit pas combien il
// y en a en tout. Une liste de 100 tout juste est donc signalée comme peut-être incomplète ; la suite s'importe depuis
// un fichier (track-file.js).
const SPOTIFY_SHOWN = 100;
async function spotify(url, get) {
  const id = url.match(/playlist\/([A-Za-z0-9]+)/)?.[1];
  if (!id) throw new Error('Lien Spotify non reconnu');
  const html = await get(`https://open.spotify.com/embed/playlist/${id}`);
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!m) throw new Error('Playlist Spotify illisible (privée ?)');
  const j = JSON.parse(m[1]);
  const entity = j?.props?.pageProps?.state?.data?.entity || j?.props?.pageProps?.entity;
  if (!entity) throw new Error('Playlist Spotify illisible');
  const items = (entity.trackList || entity.content?.items || []).map((t) => ({
    title: decode(t.title || t.name || ''),
    artist: decode((t.subtitle || t.artists?.map((a) => a.name).join(', ') || '').split(',')[0]),
  })).filter((x) => x.title);
  return { name: decode(entity.name || entity.title || 'Playlist Spotify'), items, limited: items.length >= SPOTIFY_SHOWN ? SPOTIFY_SHOWN : 0 };
}

const DEEZER_PAGE = 100, DEEZER_MAX = 20000;
// une page qui ne vient pas est redemandée ; sans elle, la liste serait coupée sans que personne ne le sache
async function again(fn, tries = 4) {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) { if (i >= tries) throw e; await new Promise((r) => { setTimeout(r, 400 * i); }); }
  }
}
async function deezer(url, get) {
  // catalogue public de Deezer, page par page : la page web ne contient que les 40 premiers titres
  // lien de partage (link.deezer.com/s/…) : le numéro de la playlist est dans la page où il mène
  let html = '';
  const id = url.match(/playlist\/(\d+)/)?.[1] || (html = await get(url)).match(/deezer\.com\/(?:[a-z]{2}\/)?playlist\/(\d+)/)?.[1];
  if (id) {
    // Deezer répond « error » avec un code 200 quand on va trop vite
    const api = (path) => again(async () => {
      const j = JSON.parse(await get(`https://api.deezer.com/playlist/${id}${path}`));
      if (j.error && j.error.code === 4) throw new Error('Deezer demande de patienter');
      return j;
    });
    const head = await api('?limit=1').catch(() => null);
    if (head?.nb_tracks) {
      const items = [], total = Math.min(head.nb_tracks, DEEZER_MAX);
      for (let at = 0; at < total; at += DEEZER_PAGE) {
        const page = (await api(`/tracks?limit=${DEEZER_PAGE}&index=${at}`)).data || [];
        if (!page.length) break;
        items.push(...page.map((t) => ({ title: t.title || '', artist: t.artist?.name || '', duration: Number(t.duration) || 0 })).filter((t) => t.title));
      }
      if (items.length) return { name: head.title || 'Playlist Deezer', items, announced: head.nb_tracks };
    }
  }
  html ||= await get(url);
  const m = html.match(/window\.__DZR_APP_STATE__\s*=\s*(\{[\s\S]*?\});?\s*<\/script>/i) || html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!m) throw new Error('Playlist Deezer illisible');
  const j = JSON.parse(m[1]);
  const items = (j?.SONGS?.data || []).map((s) => ({ title: decode(s.SNG_TITLE), artist: decode(s.ART_NAME) })).filter((x) => x.title);
  return { name: decode(j?.DATA?.TITLE || 'Playlist Deezer'), items, announced: Number(j?.SONGS?.total) || 0 };
}

const PARSERS = { apple, spotify, deezer };

// Renvoie { service, name, items:[{title, artist}] } — ou null si le service n'est pas un « lecteur de liste ».
export async function readPlaylistLink(url, get = fetchText) {
  const service = detectService(url);
  const parse = PARSERS[service];
  if (!parse) return null;
  const res = await parse(url, get);
  if (!res.items.length) throw new Error('Aucun titre trouvé (playlist privée ?)');
  return { service, ...res };
}
