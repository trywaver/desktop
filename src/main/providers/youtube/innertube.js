// Client minimal de l'API web interne de YouTube Music (« InnerTube ») : recherche, radio, playlists.
// API non documentée : si la réponse change, les fonctions renvoient [] et Waver retombe sur yt-dlp.
// Les textes renvoyés (auditeurs, lectures…) suivent la langue de l'interface (hl).
import { getLang } from '../../core/lang.js';

const CLIENT = { clientName: 'WEB_REMIX', clientVersion: '1.20251110.01.00', hl: 'fr', gl: 'FR' };
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
const SONGS_ONLY = 'EgWKAQIIAWoMEA4QChADEAQQCRAF';
const ARTISTS_ONLY = 'EgWKAQIgAWoMEA4QChADEAQQCRAF';
const CHANNEL_ID = /^UC[\w-]{22}$/;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export function createInnerTube(fetchFn) {
  // visitor : numéro de visite anonyme donné par YouTube dans ses réponses ; sans lui, il refuse la suite d'une longue liste
  let visitor = '';
  async function call(endpoint, body, signal, query = '') {
    const res = await fetchFn(`https://music.youtube.com/youtubei/v1/${endpoint}?prettyPrint=false${query}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json', 'User-Agent': UA,
        Origin: 'https://music.youtube.com', Referer: 'https://music.youtube.com/',
        'X-YouTube-Client-Name': '67', 'X-YouTube-Client-Version': CLIENT.clientVersion,
      },
      body: JSON.stringify({ context: { client: { ...CLIENT, hl: getLang(), ...(query && visitor ? { visitorData: visitor } : {}) } }, ...body }),
      signal,
    });
    if (!res.ok) throw new Error(`YouTube Music HTTP ${res.status}`);
    const json = await res.json();
    visitor = json?.responseContext?.visitorData || visitor;
    return json;
  }
  return {
    // Paroles (texte, sans minutage) : onglet « Paroles » de la page d'écoute, toutes langues
    async lyrics(videoId, signal) {
      if (!VIDEO_ID.test(videoId || '')) return null;
      const nx = await call('next', { videoId, isAudioOnly: true, enablePersistentPlaylistPanel: true }, signal);
      const tab = findFirst(nx, (o) => typeof o?.browseEndpoint?.browseId === 'string' && o.browseEndpoint.browseId.startsWith('MPLY'));
      if (!tab) return null;
      const page = await call('browse', { browseId: tab.browseEndpoint.browseId }, signal);
      const shelf = findFirst(page, (o) => o?.musicDescriptionShelfRenderer)?.musicDescriptionShelfRenderer;
      const text = (shelf?.description?.runs || []).map((r) => r.text).join('').trim();
      return text ? { text, source: 'youtube-music', synced: false } : null;
    },
    async searchSongs(query, limit = 24, signal) {
      return parseItems(await call('search', { query, params: SONGS_ONLY }, signal)).slice(0, limit);
    },
    async radio(videoId, signal) {
      return parsePanel(await call('next', {
        videoId, playlistId: `RDAMVM${videoId}`, isAudioOnly: true,
        enablePersistentPlaylistPanel: true, tunerSettingValue: 'AUTOMIX_SETTING_NORMAL',
      }, signal));
    },
    // Titres par leurs identifiants (playlist reçue par un lien) ; ceux que YouTube n'a plus manquent à la réponse
    async queue(videoIds, signal) {
      return parsePanel(await call('music/get_queue', { videoIds }, signal));
    },
    async playlist(listId, signal) {
      return parseItems(await call('browse', { browseId: listId.startsWith('VL') ? listId : `VL${listId}` }, signal));
    },
    // Playlist entière (pages suivantes comprises), au plus `max` titres : « tous les titres » d'un artiste
    async playlistAll(listId, max = 300, signal) {
      let json = await call('browse', { browseId: listId.startsWith('VL') ? listId : `VL${listId}` }, signal);
      const out = parseItems(json), seen = new Set(out.map((e) => e.id));
      for (let page = 0; page < 6 && out.length < max; page++) {
        const token = findFirst(json, (o) => typeof o?.continuationCommand?.token === 'string')?.continuationCommand.token;
        if (!token) break;
        json = await call('browse', { continuation: token }, signal);
        const more = parseItems(json).filter((e) => !seen.has(e.id));
        if (!more.length) break;
        for (const e of more) { seen.add(e.id); out.push(e); }
      }
      return out.slice(0, max);
    },
    // Vidéos d'une playlist (« Vidéos » d'un artiste), avec leur type : clip officiel, mise en ligne d'un fan…
    async videos(listId, signal) {
      return parseItems(await call('browse', { browseId: listId.startsWith('VL') ? listId : `VL${listId}` }, signal));
    },
    // Recherche générale : artistes correspondant à la requête (et l'artiste « meilleur résultat » s'il y en a un)
    async searchArtists(query, signal) {
      return parseSearchArtists(await call('search', { query }, signal));
    },
    // Page d'artiste : bandeau, auditeurs, titres populaires, artistes proches.
    // Sans identifiant de chaîne, on cherche l'artiste par son nom et on refuse un résultat qui ne lui ressemble pas.
    // Artiste par son nom (recherche seule, sans charger sa page) : { id, name, avatar } ou null
    async findArtist(name, id = '', signal) {
      return pickArtist(await call('search', { query: name, params: ARTISTS_ONLY }, signal), name, CHANNEL_ID.test(id || '') ? id : '');
    },
    // channels : à défaut d'artiste, accepte un simple compte de ce nom
    async artist({ name, browseId, channels = true }, signal) {
      let id = CHANNEL_ID.test(browseId || '') ? browseId : null;
      let avatar = '';
      if (!id) {
        const hit = pickArtist(await call('search', { query: name, params: ARTISTS_ONLY }, signal), name)
          || (channels ? pickChannel(await call('search', { query: name }, signal), name) : null);
        if (!hit) return null;
        ({ id, avatar } = hit);
      }
      const load = async () => parseArtistPage(await call('browse', { browseId: id }, signal), id, avatar);
      const page = await load();
      // YouTube Music oublie parfois la rubrique des titres : une page d'artiste sans titres est relue une fois
      return page && !page.channel && !page.top.length ? (await load().catch(() => null)) || page : page;
    },
    // Discographie complète (« Tout afficher » des albums ou des singles d'un artiste)
    async discography(browseId, params, signal) {
      let json = await call('browse', { browseId, params }, signal);
      const out = collect(json, 'musicTwoRowItemRenderer', parseRelease), seen = new Set(out.map((r) => r.browseId));
      // 100 sorties par page
      for (let page = 0; page < 20; page++) {
        const token = encodeURIComponent(findFirst(json, (o) => o?.nextContinuationData?.continuation)?.nextContinuationData.continuation || '');
        if (!token) break;
        json = await call('browse', {}, signal, `&ctoken=${token}&continuation=${token}&type=next`).catch(() => null);
        const more = collect(json, 'musicTwoRowItemRenderer', parseRelease).filter((r) => !seen.has(r.browseId));
        if (!more.length) break;
        for (const r of more) { seen.add(r.browseId); out.push(r); }
      }
      return out;
    },
    // Album, single ou EP : en-tête + titres (les titres d'album n'ont pas d'image : celle de l'album)
    // YouTube Music garde parfois deux versions du même nom (« GOTY EDITION » : 8 titres, et 15 titres) et la page de
    // l'artiste peut mener à la plus courte : la version complète est prise à sa place.
    async album(browseId, signal) {
      const load = async (id) => parseAlbumPage(await call('browse', { browseId: id }, signal), id);
      const al = await load(browseId);
      if (!al) return null;
      const others = await Promise.all(al.versions.slice(0, 3).map((id) => load(id).catch(() => null)));
      const full = others.reduce((best, v) => (v && v.tracks.length > best.tracks.length && isFuller(v, al) ? v : best), al);
      const out = full === al ? al : mergeVersions(al, full);
      return { ...out, tracks: await repairTwins(out.tracks, signal) };
    },
    // Le même morceau sous d'autres identifiants officiels (album remis en ligne, sorti aussi en single) : la recherche
    // « Titres » d'abord (la version audio ; jamais une copie de fan), puis la page de l'album, qui mène parfois au clip.
    // Même titre, même artiste principal, même durée si elle est connue, et jamais la version censurée d'un titre explicite
    async sameSong(t, vid) {
      const lead = t.artists?.[0] || { name: String(t.artist || '').split(',')[0].trim(), id: '' };
      if (!trackKey(t.title) || !normName(lead.name)) return [];
      const byLead = (e) => (lead.id && e.artists.some((a) => a.id === lead.id)) || normName(e.artist).includes(normName(lead.name));
      const [al, songs] = await Promise.all([
        /^MPREb_/.test(t.albumId || '') ? this.album(t.albumId).catch(() => null) : null,
        this.searchSongs(`${t.title} ${t.artist}`, 12).catch(() => []),
      ]);
      // durée inconnue : celle de la piste de l'album fait foi
      const ref = { title: t.title, duration: t.duration || al?.tracks.find((e) => sameTrack(e, t))?.duration || 0 };
      const ok = [...songs, ...(al?.tracks || [])].filter((e) => e.id !== vid && sameTrack(e, ref) && byLead(e) && (e.explicit || !t.explicit));
      return [...new Set(ok.map((e) => e.id))].slice(0, 3);
    },
  };

  // Deux pistes différentes avec le même identifiant vidéo (erreur de YouTube Music : « u » et « For Sale? » de
  // Kendrick Lamar) : chacune est retrouvée par la recherche (même titre, même artiste, même durée). Introuvable :
  // seule la première est gardée (le même morceau ne passe pas deux fois).
  async function repairTwins(tracks, signal) {
    const count = new Map();
    for (const t of tracks) count.set(t.id, (count.get(t.id) || 0) + 1);
    const taken = new Set(tracks.filter((t) => count.get(t.id) === 1).map((t) => t.id));
    const twins = tracks.filter((t) => count.get(t.id) > 1).slice(0, 12);
    if (!twins.length) return tracks;
    const found = new Map(await Promise.all(twins.map(async (t) => {
      const lead = t.artists[0]?.name || t.artist;
      const hits = parseItems(await call('search', { query: `${t.title} ${lead}`, params: SONGS_ONLY }, signal).catch(() => null));
      const ok = hits.filter((h) => sameTrack(h, t) && normName(h.artist).includes(normName(lead)) && !taken.has(h.id));
      return [t, (ok.find((h) => normName(h.album) === normName(t.album)) || ok[0])?.id || ''];
    })));
    const out = [];
    for (const t of tracks) {
      const id = found.get(t) || t.id;
      if (found.has(t) && taken.has(id)) continue;
      taken.add(id);
      out.push(id === t.id ? t : { ...t, id });
    }
    return out;
  }
}

const text = (x) => (x?.runs || []).map((r) => r.text).join('').trim() || x?.simpleText || '';
const lastUrl = (list) => (Array.isArray(list) && list.length ? list[list.length - 1].url || '' : '');
const sized = (url, size) => url.replace(/=w\d+-h\d+[^?#]*$/, `=${size}-p-l90-rj`);
// lettres de toutes les écritures (un nom d'artiste en cyrillique ne doit pas devenir une chaîne vide)
const normName = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// « 벤자민 (Benzamin) », « 아이유 (IU) » : le nom d'origine et le nom latin entre parenthèses. Le titre peut
// donner l'un, la chaîne de l'artiste l'autre (la chaîne de 벤자민 s'appelle « Benzamin »).
function nameVariants(name) {
  const full = normName(name);
  const m = /^(.+?)\s*[(（]([^()（）]+)[)）]\s*$/.exec(String(name || '').trim());
  return [...new Set([full, ...(m ? [normName(m[1]), normName(m[2])] : [])].filter(Boolean))];
}

// id : la chaîne de l'artiste quand le titre la connaît (la bonne, même si le nom s'écrit autrement)
// « 69,6 M auditeurs/mois », « 1.41K subscribers », « 23,1 k abonnés », « 1,2 Md » → un nombre
export function audience(text) {
  const m = /([\d][\d\s\u00a0\u202f.,]*)\s*(md|bn|b|m|k|млрд|млн|тыс)?/i.exec(String(text || ''));
  if (!m) return 0;
  const unit = { md: 1e9, bn: 1e9, b: 1e9, 'млрд': 1e9, m: 1e6, 'млн': 1e6, k: 1e3, 'тыс': 1e3 }[(m[2] || '').toLowerCase()] || 1;
  const n = m[1].replace(/[\s\u00a0\u202f]/g, '');
  return unit === 1 ? +n.replace(/[.,]/g, '') || 0 : (parseFloat(n.replace(',', '.')) || 0) * unit;
}
// un nom qui en prolonge un autre sans être quelqu'un d'autre : « Prince & The Revolution », « Bill Evans Trio »
const sameAct = (long, short) => long.startsWith(`${short} `) && /^(?:and|et|the|trio|quartet|quintet|band|orchestra)\b/.test(long.slice(short.length + 1));
function pickArtist(json, name, id = '') {
  const found = collect(json, 'musicResponsiveListItemRenderer', (r) => {
    const nav = r.navigationEndpoint?.browseEndpoint;
    if (!CHANNEL_ID.test(nav?.browseId || '') || !/ARTIST/.test(pageType({ navigationEndpoint: r.navigationEndpoint }))) return null;
    return { id: nav.browseId, name: runsOf(r.flexColumns?.[0]).map((x) => x.text).join('').trim(), avatar: sized(lastUrl(r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails), 'w544-h544'), fans: audience(runsOf(r.flexColumns?.[1]).map((x) => x.text).join('').split('•').slice(1).join(' ')) };
  });
  const byId = id && found.find((a) => a.id === id);
  if (byId) return byId;
  const want = nameVariants(name);
  if (!want.length) return null;
  // homonymes : le premier résultat, sauf s'il n'a presque personne à côté d'un autre du même nom (« Tony Allen » : 22
  // abonnés, et le vrai, 23 000) ; ou si le premier résultat est le même artiste avec son groupe (« Prince & The Revolution »)
  const exact = found.filter((a) => want.includes(normName(a.name)));
  const most = exact.reduce((x, a) => (!x || a.fans > x.fans ? a : x), null);
  const one = exact[0] && exact[0].fans * 50 < most.fans ? most : exact[0];
  const first = found[0] && found[0] !== one && want.some((w) => { const n = normName(found[0].name.replace(/&/g, ' and ')), k = normName(name.replace(/&/g, ' and ')); return sameAct(n, w) || sameAct(k, n); }) ? found[0] : null;
  if (first && (!one || one.fans * 100 < first.fans)) return first;
  return one
    || found.slice(0, 3).find((a) => { const n = normName(a.name); return n && (n.startsWith(want[0]) || want[0].startsWith(n)); })
    || null;
}

// Compte qui publie des titres sans avoir de page d'artiste (beatmakers, chaînes) : le nom exact, vu dans les résultats
function pickChannel(json, name) {
  const want = normName(name);
  const run = want && findFirst(json, (o) => typeof o.text === 'string' && /USER_CHANNEL/.test(pageType(o))
    && CHANNEL_ID.test(o.navigationEndpoint.browseEndpoint.browseId || '') && normName(o.text) === want);
  return run ? { id: run.navigationEndpoint.browseEndpoint.browseId, avatar: '' } : null;
}

export function parseArtistPage(json, id, avatar = '') {
  const h = json?.header?.musicImmersiveHeaderRenderer || json?.header?.musicVisualHeaderRenderer;
  if (!h) return null;
  const sections = json.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [];
  const shelf = sections.find((c) => c.musicShelfRenderer)?.musicShelfRenderer;
  // « Tous les titres » : la playlist derrière le titre de la rubrique des titres populaires
  const songsNav = (shelf?.title?.runs?.[0]?.navigationEndpoint || shelf?.bottomEndpoint)?.browseEndpoint;
  const songsId = /^VL[\w-]+$/.test(songsNav?.browseId || '') ? songsNav.browseId : '';
  const related = [], releases = [], videos = [], playlists = [], filmed = [];
  let videosId = '';
  for (const c of sections) {
    const car = c.musicCarouselShelfRenderer;
    if (!car) continue;
    // Albums puis « Singles et EP » : des carrousels d'albums (repérés par leur contenu, pas par leur titre traduit)
    const items = (car.contents || []).map((it) => parseRelease(it.musicTwoRowItemRenderer)).filter(Boolean);
    if (items.length) {
      const head = car.header?.musicCarouselShelfBasicHeaderRenderer;
      const nav = (head?.moreContentButton?.buttonRenderer?.navigationEndpoint || head?.title?.runs?.[0]?.navigationEndpoint)?.browseEndpoint;
      const more = /^MPAD/.test(nav?.browseId || '') && nav.params ? { browseId: nav.browseId, params: decodeURIComponent(nav.params) } : null;
      releases.push({ items, more });
      continue;
    }
    // « Vidéos » (clips, mises en ligne) : les seuls sons d'un artiste qui n'a pas de titres officiels
    const clips = (car.contents || []).map((it) => parseVideo(it.musicTwoRowItemRenderer)).filter(Boolean);
    if (clips.length) {
      filmed.push(clips); // « Vidéos », puis « Concerts »
      const nav = car.header?.musicCarouselShelfBasicHeaderRenderer?.title?.runs?.[0]?.navigationEndpoint?.browseEndpoint;
      if (!videos.length && /^VL[\w-]+$/.test(nav?.browseId || '')) videosId = nav.browseId;
      videos.push(...clips.filter((v) => !videos.some((x) => x.id === v.id)));
      continue;
    }
    // ses propres playlists (leur sous-titre porte son nom), pas celles où il est seulement cité
    const lists = (car.contents || []).map((it) => it.musicTwoRowItemRenderer).filter((r) => /^VL[\w-]+$/.test(r?.navigationEndpoint?.browseEndpoint?.browseId || ''));
    if (lists.length) {
      playlists.push(...lists.filter((r) => text(r.subtitle).split(/\s+•\s+/).some((x) => normName(x) === normName(text(h.title)))).map((r) => r.navigationEndpoint.browseEndpoint.browseId));
      continue;
    }
    if (related.length) continue; // un seul carrousel d'artistes : « Vous aimerez peut-être aussi »
    for (const it of car.contents || []) {
      const r = it.musicTwoRowItemRenderer;
      const nav = r?.navigationEndpoint?.browseEndpoint;
      if (!r || !CHANNEL_ID.test(nav?.browseId || '') || nav.browseId === id || !/ARTIST/.test(pageType({ navigationEndpoint: r.navigationEndpoint }))) continue;
      related.push({ browseId: nav.browseId, name: text(r.title), sub: text(r.subtitle), thumb: sized(lastUrl(r.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails), 'w320-h320') });
    }
  }
  // deux carrousels : albums puis singles ; un seul : des singles si leurs sous-titres portent un type (« Single • 2021 »)
  let albums = null, singles = null;
  if (releases.length >= 2) [albums, singles] = releases;
  else if (releases.length === 1) {
    const r = releases[0];
    if (r.items.filter((x) => x.type).length > r.items.length / 2) singles = r; else albums = r;
  }
  const banner = lastUrl(h.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails);
  const immersive = !!json.header.musicImmersiveHeaderRenderer;
  return {
    browseId: id,
    name: text(h.title),
    banner: immersive && banner ? sized(banner, 'w1920-h800') : '',
    avatar: avatar || (json.header.musicVisualHeaderRenderer ? sized(lastUrl(h.foregroundThumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails), 'w544-h544') : ''),
    // version carrée du bandeau (recadrée au centre par le serveur d'images) : photo de secours
    portrait: immersive && banner ? sized(banner, 'w544-h544') : '',
    listeners: text(h.monthlyListenerCount),
    subscribers: text(h.subscriptionButton?.subscribeButtonRenderer?.subscriberCountText),
    description: text(h.description).slice(0, 800),
    top: shelf ? parseItems(shelf) : [],
    songsId, videos, videosId, playlists, channel: !immersive,
    clips: filmed[0] || [], lives: filmed.slice(1).flat(),
    albums: albums?.items || [], albumsMore: albums?.more || null,
    singles: singles?.items || [], singlesMore: singles?.more || null,
    related: related.slice(0, 12),
  };
}

// Type d'une vidéo, d'après YouTube Music : OMV (clip officiel), UGC (mise en ligne par un internaute), ATV (version audio)…
const videoKind = (w) => String(w?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType || '').replace('MUSIC_VIDEO_TYPE_', '');

// Vidéo d'un carrousel : titre et compte bruts (« Artiste - Titre (Clip) »), à nettoyer comme ceux de YouTube
function parseVideo(r) {
  const id = r?.navigationEndpoint?.watchEndpoint?.videoId;
  if (!VIDEO_ID.test(id || '') || !text(r.title)) return null;
  const parts = text(r.subtitle).split(/\s+•\s+/);
  return { id, title: text(r.title), artist: parts[0] || '', plays: parts.slice(1).find((x) => /\d/.test(x)) || '', known: false, kind: videoKind(r.navigationEndpoint.watchEndpoint) };
}

// Album / single / EP d'un carrousel ou d'une grille : { browseId, title, type, year, thumb }
function parseRelease(r) {
  const nav = r?.navigationEndpoint?.browseEndpoint;
  if (!r || !/^MPREb_[\w-]+$/.test(nav?.browseId || '') || !/ALBUM/.test(pageType({ navigationEndpoint: r.navigationEndpoint }))) return null;
  const parts = text(r.subtitle).split(/\s+•\s+/).map((x) => x.trim()).filter(Boolean);
  const year = parts.find((x) => /^\d{4}$/.test(x)) || '';
  return {
    id: nav.browseId, browseId: nav.browseId, title: text(r.title),
    type: parts.length > 1 && !/^\d{4}$/.test(parts[0]) ? parts[0] : '', year,
    thumb: sized(lastUrl(r.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails), 'w544-h544'),
    explicit: !!r.subtitleBadges?.some((b) => b.musicInlineBadgeRenderer?.icon?.iconType === 'MUSIC_EXPLICIT_BADGE'),
  };
}

// titre sans « (avec X) » ni « [feat. X] » : une version cite les invités, l'autre non
const trackKey = (t) => normName(String(t || '').replace(/\s*[([](?:avec|feat\.?|ft\.?|featuring|with|при участии)\s[^)\]]*[)\]]/gi, ''));
const sameTrack = (a, b) => trackKey(a.title) === trackKey(b.title) && (!a.duration || !b.duration || Math.abs(a.duration - b.duration) <= 3);
// `full` est le même album en plus complet : même artiste, tous les titres de `al`, et pas une version censurée
const isFuller = (full, al) => (normName(full.artist) === normName(al.artist) || full.artists.some((a) => al.artists.some((b) => a.id === b.id)))
  && al.tracks.every((t) => full.tracks.some((x) => sameTrack(x, t)))
  && full.tracks.filter((t) => t.explicit).length >= al.tracks.filter((t) => t.explicit).length;
// La version complète, avec les pistes déjà connues de la version demandée : les titres enregistrés, aimés ou
// téléchargés restent reconnus, et l'album ne se retrouve pas en double dans la bibliothèque.
function mergeVersions(al, full) {
  const left = [...al.tracks];
  const tracks = full.tracks.map((x) => {
    const i = left.findIndex((t) => sameTrack(x, t));
    const t = i < 0 ? x : left.splice(i, 1)[0];
    return { ...t, album: full.title, albumId: al.browseId, thumb: x.thumb };
  });
  return { ...full, browseId: al.browseId, tracks };
}

export function parseAlbumPage(json, browseId) {
  const h = findFirst(json, (o) => o?.musicResponsiveHeaderRenderer)?.musicResponsiveHeaderRenderer
    || findFirst(json, (o) => o?.musicDetailHeaderRenderer)?.musicDetailHeaderRenderer;
  if (!h) return null;
  const parts = text(h.subtitle).split(/\s+•\s+/).map((x) => x.trim()).filter(Boolean);
  const by = h.straplineTextOne?.runs || h.subtitle?.runs || [];
  const artists = by.map((r) => ({ name: String(r.text || '').trim(), id: r.navigationEndpoint?.browseEndpoint?.browseId || '' }))
    .filter((a) => a.name && CHANNEL_ID.test(a.id));
  const thumb = sized(lastUrl(h.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || h.thumbnail?.croppedSquareThumbnailRenderer?.thumbnail?.thumbnails), 'w544-h544');
  const title = text(h.title);
  const artist = artists.map((a) => a.name).join(', ') || text(h.straplineTextOne);
  const shelf = findFirst(json, (o) => o?.musicShelfRenderer)?.musicShelfRenderer;
  const explicit = !!h.subtitleBadge?.some((b) => b.musicInlineBadgeRenderer?.icon?.iconType === 'MUSIC_EXPLICIT_BADGE');
  // « Autres versions » : seulement celles du même nom (une édition Deluxe a sa propre page), jamais la version censurée
  const versions = collect(json, 'musicTwoRowItemRenderer', parseRelease)
    .filter((r) => r.browseId !== browseId && normName(r.title) === normName(title) && (r.explicit || !explicit)).map((r) => r.browseId);
  const tracks = (shelf ? parseItems(shelf, { twins: true }) : []).map((e) => ({
    ...e, album: title, albumId: browseId, thumb: e.thumb || thumb,
    ...(e.artists.length ? {} : { artist: artist || e.artist, artists }),
  }));
  return {
    browseId, title, artist, artists, thumb, tracks, versions,
    type: parts.length > 1 && !/^\d{4}$/.test(parts[0]) ? parts[0] : '',
    year: parts.find((x) => /^\d{4}$/.test(x)) || '',
    meta: text(h.secondSubtitle),
    list: /[?&]list=(OLAK5uy_[\w-]+)/.exec(json.microformat?.microformatDataRenderer?.urlCanonical || '')?.[1] || '', // l'album vu comme une playlist
  };
}

// Artistes d'une recherche générale, dans l'ordre de pertinence ; `top` : l'artiste mis en avant par YouTube Music
export function parseSearchArtists(json) {
  const avatarOf = (r) => sized(lastUrl(r?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails), 'w544-h544');
  const subOf = (s) => { const p = s.split(/\s+•\s+/); return (p.length > 1 ? p.slice(1) : p).join(' · '); };
  let top = null;
  const card = findFirst(json, (o) => o?.musicCardShelfRenderer)?.musicCardShelfRenderer;
  const cardNav = card?.title?.runs?.[0]?.navigationEndpoint;
  if (card && CHANNEL_ID.test(cardNav?.browseEndpoint?.browseId || '') && /ARTIST/.test(pageType({ navigationEndpoint: cardNav }))) {
    top = { id: cardNav.browseEndpoint.browseId, name: text(card.title), avatar: avatarOf(card), sub: subOf(text(card.subtitle)) };
  }
  const list = collect(json, 'musicResponsiveListItemRenderer', (r) => {
    const nav = r.navigationEndpoint?.browseEndpoint;
    if (!CHANNEL_ID.test(nav?.browseId || '') || !/ARTIST/.test(pageType({ navigationEndpoint: r.navigationEndpoint }))) return null;
    return { id: nav.browseId, name: runsOf(r.flexColumns?.[0]).map((x) => x.text).join('').trim(), avatar: avatarOf(r), sub: subOf(runsOf(r.flexColumns?.[1]).map((x) => x.text).join('').trim()) };
  });
  const artists = top ? [top, ...list.filter((a) => a.id !== top.id)] : list;
  return { top, artists: artists.filter((a) => a.name).slice(0, 8) };
}

// twins : garde aussi les lignes de même identifiant (pistes d'un album)
function collect(json, key, fn, { twins = false } = {}) {
  const out = [], seen = new Set(), stack = [json];
  let guard = 0;
  while (stack.length && guard++ < 300000) {
    const o = stack.pop();
    if (!o || typeof o !== 'object') continue;
    if (Array.isArray(o)) { for (let i = o.length - 1; i >= 0; i--) stack.push(o[i]); continue; }
    if (o[key]) {
      const t = fn(o[key]);
      if (t && (twins || !seen.has(t.id))) { seen.add(t.id); out.push(t); }
      continue;
    }
    const keys = Object.keys(o);
    for (let i = keys.length - 1; i >= 0; i--) stack.push(o[keys[i]]);
  }
  return out;
}

const toSec = (s) => String(s || '').split(':').reduce((a, n) => a * 60 + (parseInt(n, 10) || 0), 0);
const runsOf = (col) => col?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
const pageType = (run) => run?.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || '';
// Artistes d'une ligne (un lien par artiste) : [{ name, id }] ; id = chaîne YouTube Music, ou '' (profil sans page)
const artistRuns = (runs) => runs.filter((x) => /ARTIST|USER_CHANNEL/.test(pageType(x)) && String(x.text || '').trim())
  .map((x) => ({ name: x.text.trim(), id: CHANNEL_ID.test(x.navigationEndpoint?.browseEndpoint?.browseId || '') && /ARTIST/.test(pageType(x)) ? x.navigationEndpoint.browseEndpoint.browseId : '' }));
const albumIdOf = (run) => { const id = run?.navigationEndpoint?.browseEndpoint?.browseId || ''; return /^MPREb_[\w-]+$/.test(id) ? id : ''; };
const TYPE_LABEL = /^(titre|titres|song|songs|chanson|vidéo|video|single|ep|album|épisode|episode|трек|песня|видео|сингл|альбом|эпизод|мини-альбом)$/i;
function bigThumb(list) {
  let thumb = Array.isArray(list) && list.length ? list[list.length - 1].url || '' : '';
  if (/googleusercontent\.com|ggpht\.com/.test(thumb)) thumb = thumb.replace(/=w\d+-h\d+[^?#]*$/, '=w544-h544-l90-rj');
  return thumb;
}

export function parsePanel(json) {
  return collect(json, 'playlistPanelVideoRenderer', (r) => {
    const id = r.videoId || r.navigationEndpoint?.watchEndpoint?.videoId;
    if (!id || !VIDEO_ID.test(id)) return null;
    const title = (r.title?.runs || []).map((x) => x.text).join('').trim() || r.title?.simpleText || '';
    if (!title) return null;
    const by = r.longBylineText?.runs || r.shortBylineText?.runs || [];
    const artists = artistRuns(by);
    const albumRun = by.find((x) => /ALBUM/.test(pageType(x)));
    return {
      id, title, artist: artists.map((a) => a.name).join(', ') || (by[0]?.text || '').trim() || 'Artiste inconnu', artists,
      album: albumRun?.text?.trim() || '', albumId: albumIdOf(albumRun),
      duration: toSec(r.lengthText?.runs?.[0]?.text || r.lengthText?.simpleText), thumb: bigThumb(r.thumbnail?.thumbnails), known: true,
      explicit: !!r.badges?.some((b) => b.musicInlineBadgeRenderer?.icon?.iconType === 'MUSIC_EXPLICIT_BADGE'),
    };
  });
}

export function parseItems(json, opts) {
  return collect(json, 'musicResponsiveListItemRenderer', (r) => {
    const c0 = runsOf(r.flexColumns?.[0]);
    const c1 = runsOf(r.flexColumns?.[1]);
    const id = r.playlistItemData?.videoId || c0[0]?.navigationEndpoint?.watchEndpoint?.videoId
      || r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId;
    if (!id || !VIDEO_ID.test(id)) return null;
    const title = c0.map((x) => x.text).join('').trim();
    if (!title) return null;
    const texts = c1.map((x) => String(x.text || ''));
    const artists = artistRuns(c1);
    const albumRun = (r.flexColumns || []).flatMap(runsOf).find((x) => /ALBUM/.test(pageType(x)));
    let artist = artists.map((a) => a.name).join(', ');
    if (!artist) artist = texts.map((t) => t.trim()).find((t) => t && t !== '•' && !TYPE_LABEL.test(t) && !/^\d/.test(t)) || '';
    const durTxt = [...texts].reverse().find((t) => /^\d{1,2}:\d{2}(:\d{2})?$/.test(t.trim()))
      || r.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text?.runs?.[0]?.text || '';
    return {
      id, title, artist: artist || 'Artiste inconnu', artists, album: albumRun?.text?.trim() || '', albumId: albumIdOf(albumRun),
      kind: videoKind(c0[0]?.navigationEndpoint?.watchEndpoint || r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint),
      duration: toSec(durTxt.trim()), thumb: bigThumb(r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails), known: true,
      explicit: !!r.badges?.some((b) => b.musicInlineBadgeRenderer?.icon?.iconType === 'MUSIC_EXPLICIT_BADGE'),
      plays: (r.flexColumns || []).flatMap(runsOf).map((x) => String(x.text || '').trim()).find((t) => /\d.*(lectures?|plays?|vues?|views?|прослушивани[йяе]|просмотр(ов|а)?)$/i.test(t)) || '',
    };
  }, opts);
}

// Premier objet de la réponse qui vérifie `test`, quelle que soit sa profondeur.
function findFirst(json, test) {
  const stack = [json];
  let guard = 0;
  while (stack.length && guard++ < 300000) {
    const o = stack.pop();
    if (!o || typeof o !== 'object') continue;
    if (!Array.isArray(o) && test(o)) return o;
    const vals = Array.isArray(o) ? o : Object.values(o);
    for (let i = vals.length - 1; i >= 0; i--) stack.push(vals[i]);
  }
  return null;
}
