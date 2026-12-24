// Service de catalogue : orchestre les providers externes (recherche, radio, rubriques, import).
// Il transforme les ProviderEntry en Track Waver, gère les caches et ne lit jamais d'audio.
import crypto from 'node:crypto';
import { readJSON, writeJSON } from '../core/json-store.js';
import { BoundedMap, pool } from '../core/http.js';
import { readPlaylistLink, detectService } from '../providers/import/link-import.js';
import { artistSlug } from '../providers/soundcloud/index.js';

const DISCOVER_TTL = 12 * 3600_000;
const normName = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const ARTIST_ID = /^(?:UC[\w-]{22}|sc:[\w-]{1,100})$/;
// artistes d'un titre : [{ name, id }] (id = cha\u00eene YouTube Music, profil SoundCloud « sc:… » ou '') ; rien si le provider ne les s\u00e9pare pas
const cleanArtists = (list) => (Array.isArray(list) ? list : [])
  .map((a) => ({ name: String(a?.name || '').trim().slice(0, 200), id: ARTIST_ID.test(a?.id || '') ? a.id : '' }))
  .filter((a) => a.name).slice(0, 8);

export function createCatalog({ providers, soundcloud = null, discoverFile }) {
  const { youtube, web } = providers;
  const list = [youtube, web];
  const hints = new BoundedMap(5000); // id → URL de pochette connue (titres pas encore enregistrés)
  const known = new BoundedMap(10000); // id → Track produit par un provider (seuls ceux-ci peuvent être enregistrés)

  const providerForTrack = (id) => list.find((p) => p.ownsTrackId(id)) || null;

  function toTrack(e) {
    const p = providers[e.provider] || youtube;
    const id = p.trackId(e);
    const t = {
      id, kind: 'stream', stream: true, provider: e.provider, service: e.service || e.provider, providerId: e.providerId,
      videoId: e.provider === 'youtube' ? e.providerId : null, // champ de Waver 1.x
      url: e.url, thumb: e.thumb || '', title: e.title, artist: e.artist, album: e.album || e.title, albumArtist: '',
      ...(e.artists?.length ? { artists: cleanArtists(e.artists) } : {}), ...(/^MPREb_[\w-]+$/.test(e.albumId || '') ? { albumId: e.albumId } : {}),
      explicit: !!e.explicit, trackNo: 0, disc: 0, year: 0, genre: '', duration: e.duration || 0,
      cover: `rt_${id}.jpg`, mtime: Date.now(), size: 0, path: null, cleanV: 2, format: null,
    };
    if (t.thumb) hints.set(id, t.thumb);
    known.set(id, t);
    return t;
  }

  // ---- Recherche : une nouvelle frappe annule la précédente ----
  // Titres et artistes en parallèle : { items, artists, top } (top : l'artiste mis en avant par le catalogue)
  const searchCache = new BoundedMap(60);
  let searchAbort = null;
  async function search(q) {
    if (q.length < 2) return { items: [], artists: [], top: null };
    const key = q.toLowerCase();
    const hit = searchCache.get(key);
    if (hit && Date.now() - hit.at < 15 * 60_000) return hit.res;
    searchAbort?.abort();
    const ctrl = new AbortController();
    searchAbort = ctrl;
    const [items, found] = await Promise.all([
      youtube.search(q, { limit: 30, signal: ctrl.signal }).then((l) => l.map(toTrack)).catch(() => []), // annulée ou hors ligne
      youtube.searchArtists(q, ctrl.signal).catch(() => null),
    ]);
    if (ctrl.signal.aborted) return null; // une recherche plus récente a pris le relais
    const artistOf = (a) => ({ name: a.name, browseId: a.id, sub: a.sub || '', image: imageName(a.avatar) });
    const res = { items, artists: (found?.artists || []).map(artistOf), top: found?.top ? artistOf(found.top) : null };
    if (items.length) searchCache.set(key, { at: Date.now(), res });
    return res;
  }

  // Recherche SoundCloud : titres seulement. yt-dlp met quelques secondes : onFirst reçoit les premiers résultats
  // dès qu'il y en a assez pour remplir le haut de la page.
  const FIRST = 8;
  async function searchSoundCloud(q, onFirst) {
    if (q.length < 2) return { items: [], artists: [], top: null };
    const key = `soundcloud:${q.toLowerCase()}`;
    const hit = searchCache.get(key);
    if (hit && Date.now() - hit.at < 15 * 60_000) return hit.res;
    searchAbort?.abort();
    const ctrl = new AbortController();
    searchAbort = ctrl;
    const items = [];
    const complete = await soundcloud.search(q, {
      signal: ctrl.signal,
      onEntry: (e) => { if (items.push(toTrack(e)) === FIRST && !ctrl.signal.aborted) onFirst?.([...items]); },
    }).then(() => true, (e) => { if (!ctrl.signal.aborted) console.warn('[soundcloud] recherche', e.message); return false; });
    if (ctrl.signal.aborted) return null;
    const res = { items, artists: [], top: null };
    if (complete && items.length) searchCache.set(key, { at: Date.now(), res });
    return res;
  }

  // ---- Page d'artiste : cache 6 h ; les images passent par waver:// (« ar_<empreinte>.jpg ») ----
  const artistCache = new BoundedMap(80);
  const images = new BoundedMap(2000); // nom de fichier → URL d'origine
  const imageName = (url) => {
    if (!url) return null;
    const name = `ar_${crypto.createHash('sha1').update(url).digest('hex').slice(0, 20)}.jpg`;
    images.set(name, url);
    return name;
  };
  const release = (r) => ({ browseId: r.browseId, title: r.title, type: r.type, year: r.year, explicit: !!r.explicit, image: imageName(r.thumb) });
  const clip = (v) => ({ ...v, image: imageName(`https://i.ytimg.com/vi/${v.id}/hq720.jpg`) });
  // Profil SoundCloud du compte qui a publié le titre. Ce compte (label, remix) ne porte pas toujours le nom de
  // l'artiste : YouTube Music passe alors d'abord, et le compte reste le dernier recours.
  async function soundcloudArtist(name, slug) {
    const page = await soundcloud.artist(slug).catch(() => null), want = normName(name);
    if (hasSongs(page) && (!want || normName(page.name) === want)) return page;
    const other = want ? await youtube.artist({ name, browseId: null, channels: !hasSongs(page) }).catch(() => null) : null;
    // une page sans aucun son ne passe jamais devant une page qui en a
    const found = [other && (!page || normName(other.name) === want) ? other : null, page].filter(Boolean);
    return found.find(hasSongs) || found[0] || null;
  }
  const hasSongs = (p) => !!p && (p.top.length + p.albums.length + p.singles.length + (p.videos?.length || 0) > 0 || !!p.songsId);

  // Artiste sans rubrique « Titres » sur YouTube Music (rien d'officiel, ou seulement des singles) : ses sons sont
  // réunis à la demande, quand sa page est affichée. « more:<empreinte> » → de quoi les chercher
  const finders = new BoundedMap(500);
  function finderId(raw) {
    const id = `more:${crypto.createHash('sha1').update(`${raw.browseId}|${raw.name}`).digest('hex').slice(0, 16)}`;
    finders.set(id, { name: raw.name, browseId: raw.browseId, releases: [...raw.albums, ...raw.singles].map((r) => r.browseId), videos: raw.videos, videosId: raw.videosId, channel: raw.channel, playlist: raw.playlists?.[0] || '' });
    return id;
  }
  async function findSongs({ name, browseId, releases, videos, videosId, channel, playlist }) {
    const [albums, hits, all] = await Promise.all([
      pool(releases.slice(0, 8), 4, (id) => youtube.album(id).catch(() => null)),
      youtube.search(name, { limit: 24 }).catch(() => []),
      videosId || (channel && videos.length) ? youtube.artistVideos({ videosId, browseId, name }).catch(() => []) : [],
    ]);
    // la recherche ramène aussi des homonymes : seulement les titres liés à sa chaîne
    const own = hits.filter((e) => e.artists?.some((a) => a.id === browseId));
    const clips = [...all, ...videos.filter((v) => !all.some((e) => e.providerId === v.providerId))];
    // les versions officielles d'abord ; un clip n'est gardé que si son titre n'y est pas déjà
    const official = [...albums.flatMap((al) => al?.tracks || []), ...own], ids = new Set(), titles = new Set(), out = [];
    for (const e of official.length && releases.length ? [...official, ...clips] : [...clips, ...own]) {
      const title = normName(e.title);
      if (ids.has(e.providerId) || (title && titles.has(title))) continue;
      ids.add(e.providerId); titles.add(title); out.push(e);
    }
    if (out.length) return out;
    // un compte qui ne fait que des sélections : sa première playlist
    const picks = playlist ? await youtube.artistSongs(playlist, 100).catch(() => []) : [];
    return picks.length ? picks : soundcloudSongs(name);
  }
  // Titres SoundCloud d'un artiste dont on n'a que le nom (le nom exact, pas un titre qui le cite)
  async function soundcloudSongs(name) {
    const want = normName(name);
    return soundcloud && want ? (await soundcloud.search(name).catch(() => [])).filter((e) => normName(e.artist) === want) : [];
  }
  // Dernier recours de la page d'artiste, quand YouTube Music ne connaît pas ce nom : son compte SoundCloud, sinon les
  // titres SoundCloud à son nom. À part de artist() : les photos et les recommandations n'ont pas à attendre yt-dlp.
  const findArtist = (name) => cached(`find:${normName(name)}`, async () => {
    const songs = await soundcloudSongs(name);
    const slug = artistSlug(songs.find((e) => e.artists?.[0]?.id)?.artists[0].id);
    const page = slug ? await soundcloud.artist(slug).catch(() => null) : null;
    if (hasSongs(page)) return pageData(page);
    return songs.length ? pageData({ name, browseId: '', top: songs, songsId: '', albums: [], singles: [], related: [] }) : null;
  });
  function pageData(raw) {
    // ni titres populaires, ni album, ni single : ses vidéos tiennent lieu de classement
    const top = raw.top.length || raw.albums.length + raw.singles.length ? raw.top : raw.videos || [];
    return {
      name: raw.name, browseId: raw.browseId, listeners: raw.listeners || '', subscribers: raw.subscribers || '', description: raw.description || '',
      banner: imageName(raw.banner), avatar: imageName(raw.avatar), portrait: imageName(raw.portrait),
      top: top.map((e) => ({ ...toTrack(e), plays: e.plays })),
      songsId: raw.songsId || (raw.videos && !raw.top.length ? finderId(raw) : ''),
      albums: raw.albums.map(release), albumsMore: raw.albumsMore || null, singles: raw.singles.map(release), singlesMore: raw.singlesMore || null,
      clips: (raw.clips || []).map(clip), lives: (raw.lives || []).map(clip), clipsId: raw.clips?.length ? raw.videosId || '' : '',
      related: raw.related.map((r) => ({ name: r.name, browseId: r.browseId, sub: r.sub, image: imageName(r.thumb) })),
    };
  }
  // strict : une coupure réseau lève une erreur, au lieu d'être confondue avec « introuvable » (catalog/artist-graph.js)
  async function artist(name, browseId, { strict = false } = {}) {
    const slug = soundcloud ? artistSlug(browseId) : '';
    const key = (slug ? `${browseId}|${normName(name)}` : browseId || normName(name)).toLowerCase();
    if (!key) return null;
    const hit = artistCache.get(key);
    if (hit && Date.now() - hit.at < (hit.data.top.length ? 6 * 3600_000 : 10 * 60_000)) return hit.data;
    const raw = slug ? await soundcloudArtist(name, slug) : await youtube.artist({ name, browseId }).catch((e) => { if (strict) throw e; return null; });
    if (!raw) return null;
    const data = pageData(raw);
    artistCache.set(key, { at: Date.now(), data });
    if (raw.browseId && raw.browseId.toLowerCase() !== key) artistCache.set(raw.browseId.toLowerCase(), { at: Date.now(), data });
    return data;
  }

  // ---- Tous les titres d'un artiste, discographie complète, albums : cache 6 h ----
  const pageCache = new BoundedMap(120);
  async function cached(key, fn) {
    const hit = pageCache.get(key);
    if (hit && Date.now() - hit.at < 6 * 3600_000) return hit.data;
    const data = await fn().catch(() => null);
    if (data) pageCache.set(key, { at: Date.now(), data });
    return data;
  }
  const artistSongs = (listId) => cached(`songs:${listId}`, async () => {
    if (listId.startsWith('more:')) {
      const from = finders.get(listId), found = from ? await findSongs(from) : [];
      return found.length ? found.map(toTrack) : null;
    }
    const slug = soundcloud ? artistSlug(listId) : '';
    // la liste de SoundCloud n'a ni pochette ni durée : un titre déjà vu ailleurs (recherche, classement) est plus complet
    const seen = (e) => { const t = known.get(web.trackId(e)); return t?.duration ? t : toTrack(e); };
    const list = slug ? (await soundcloud.songs(slug)).map(seen) : (await youtube.artistSongs(listId)).map(toTrack);
    return list.length ? list : null;
  });
  const discography = (browseId, params) => cached(`disco:${browseId}:${params}`, async () => {
    const list = await youtube.discography(browseId, params);
    return list.length ? list.map(release) : null;
  });
  const artistClips = (listId, name) => cached(`clips:${listId}`, async () => {
    const list = await youtube.artistClips(listId, name);
    return list.length ? list.map(clip) : null;
  });
  const album = (browseId) => cached(`album:${browseId}`, async () => {
    const al = await youtube.album(browseId);
    if (!al?.tracks.length) return null;
    return {
      browseId, title: al.title, type: al.type, year: al.year, meta: al.meta, image: imageName(al.thumb), list: al.list,
      artist: al.artist, artists: cleanArtists(al.artists), tracks: al.tracks.map(toTrack),
    };
  });

  // ---- Titres d'un lien de partage, dans l'ordre : { id } (YouTube), ou { id | sc, title, artist, duration } ----
  // Un titre coupé par YouTube est gardé avec son nom : au moment de le lire, stream-service.js prend une autre version
  // officielle du même morceau.
  async function tracks(items) {
    const ids = [...new Set(items.map((i) => i.id).filter(Boolean))];
    const found = new Map((ids.length ? await youtube.tracks(ids) : []).map((e) => [e.providerId, toTrack(e)]));
    await pool(items.filter((i) => i.id && !i.title && !found.has(i.id)).slice(0, 60), 6, async (i) => Object.assign(i, await youtube.describe(i.id)));
    return items.map((i) => {
      if (i.sc) return toTrack(web.describe({ ...i, url: `https://soundcloud.com/${i.sc}`, service: 'soundcloud' }));
      return found.get(i.id) || (i.title ? toTrack({ provider: 'youtube', providerId: i.id, url: `https://www.youtube.com/watch?v=${i.id}`, title: i.title, artist: i.artist, duration: i.duration }) : null);
    }).filter(Boolean);
  }

  // Durées manquantes (les titres d'une page d'artiste n'en ont pas), demandées d'un coup et posées sur ces titres-là.
  // Hors ligne : ils restent sans durée.
  async function withDurations(list) {
    const ask = (list || []).filter((t) => t && !t.duration && t.provider === 'youtube' && t.providerId);
    if (!ask.length) return list;
    const found = new Map((await youtube.tracks([...new Set(ask.map((t) => t.providerId))].slice(0, 400)).catch(() => [])).map((e) => [e.providerId, e.duration]));
    for (const t of ask) {
      const d = found.get(t.providerId), k = known.get(t.id);
      if (!d) continue;
      t.duration = d;
      if (k && !k.duration) k.duration = d;
    }
    return list;
  }

  // Titre qui désigne cet album dans un lien de partage ; gardé seulement si YouTube Music le rattache bien à cet album
  async function albumVideo(browseId) {
    const video = await youtube.albumVideo((await album(browseId))?.list);
    return video && (await youtube.tracks([video]))[0]?.albumId === browseId ? video : '';
  }

  // ---- Radio : titres de la même vibe pour prolonger la file ----
  const radioCache = new BoundedMap(50);
  async function radio(seed) {
    const key = seed.providerId || `${seed.artist}\u0001${seed.title}`;
    const hit = radioCache.get(key);
    if (hit && Date.now() - hit.at < 30 * 60_000) return hit.items;
    const items = (await youtube.radio(seed).catch(() => [])).map(toTrack);
    if (items.length) radioCache.set(key, { at: Date.now(), items });
    return items;
  }

  // ---- Rubriques de l'accueil : cache disque 12 h, au plus 2 chargements simultanés ----
  let discover = null;
  let slots = 2;
  const waiters = [];
  const refreshing = new Set();
  async function withSlot(fn) {
    if (slots > 0) slots--; else await new Promise((r) => waiters.push(r));
    try { return await fn(); } finally { const next = waiters.shift(); if (next) next(); else slots++; }
  }
  async function fetchRow(query, previous) {
    let row = null;
    try {
      const res = await youtube.discover(query);
      if (res.entries.length) row = { at: Date.now(), source: res.source, items: res.entries.map(toTrack) };
    } catch { /* hors ligne */ }
    if (!row) return previous || { at: 0, items: [], source: '' };
    discover[query] = row;
    writeJSON(discoverFile, discover).catch(() => {});
    return row;
  }
  async function discoverRow(query, force = false) {
    discover ||= await readJSON(discoverFile, {});
    const hit = discover[query];
    if (!force && hit?.items?.length) {
      for (const t of hit.items) { if (t.thumb) hints.set(t.id, t.thumb); known.set(t.id, t); }
      if (Date.now() - hit.at > DISCOVER_TTL && !refreshing.has(query)) {
        refreshing.add(query);
        withSlot(() => fetchRow(query, hit)).finally(() => refreshing.delete(query));
      }
      return hit;
    }
    return withSlot(() => fetchRow(query, hit));
  }

  // ---- Lien de playlist → sa liste complète (la correspondance et l'enregistrement : import-jobs.js) ----
  //   { name, service, entries } : titres déjà lisibles (YouTube, SoundCloud…) ; gone : retiré ou privé
  //   { name, service, items }   : titre + artiste, à retrouver dans le catalogue de lecture
  //   limited : le service n'en montre pas plus ; announced : nombre de titres qu'il annonce
  async function readLink(url) {
    const service = detectService(url);
    if (service === 'youtube') {
      const pl = await youtube.listPlaylist(url);
      if (!pl.entries.length) throw new Error('Playlist vide ou illisible');
      return { name: pl.title, service, entries: pl.entries, announced: pl.announced || 0 };
    }
    const read = await readPlaylistLink(url);
    if (read) return read;
    // SoundCloud et autres sites connus de yt-dlp
    const pl = await web.listPlaylist(url, service).catch(() => null);
    if (pl?.entries?.length) return { name: pl.title, service, entries: pl.entries };
    throw new Error('Lien non reconnu');
  }

  // Artistes seuls (choix des artistes préférés, ui/taste-picker.js) : une seule requête, sans les titres
  async function searchArtists(q) {
    const r = await youtube.searchArtists(q);
    return [...(r.top ? [r.top] : []), ...r.artists.filter((a) => a.id !== r.top?.id)].map((a) => ({ name: a.name, browseId: a.id, sub: a.sub || '', image: imageName(a.avatar) }));
  }

  // Titres déjà produits (cache disque des recommandations) : pochettes connues, enregistrables
  function remember(tracks) {
    for (const t of tracks || []) {
      if (!t?.id || t.kind !== 'stream' || !providerForTrack(t.id)) continue;
      if (t.thumb) hints.set(t.id, t.thumb);
      known.set(t.id, t);
    }
  }

  return {
    providers: list,
    providerForTrack,
    toTrack,
    remember,
    searchArtists,
    imageName,
    imageUrl: (name) => images.get(name) || '', // adresse d'origine d'une image (photo d'artiste d'un lien de partage)
    tracks,
    withDurations,
    albumVideo,
    hintFor: (id) => hints.get(id) || '',
    known: (id) => known.get(id) || null,
    search,
    searchSoundCloud,
    radio,
    artist,
    artistSongs,
    findArtist,
    discography,
    album,
    // adresses possibles d'une image ; une vignette de clip qui n'existe pas en grand est prise plus petite
    imageSources: (name) => { const u = images.get(name), id = /^https:\/\/i\.ytimg\.com\/vi\/([\w-]{11})\//.exec(u || '')?.[1]; return !u ? [] : id ? ['maxresdefault', 'hq720', 'mqdefault'].map((q) => ({ url: `https://i.ytimg.com/vi/${id}/${q}.jpg` })) : [{ url: u }]; },
    artistClips,
    discoverRow,
    readLink,
  };
}
