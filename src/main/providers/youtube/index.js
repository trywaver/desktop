// Provider « youtube » : catalogue externe (recherche, radio, rubriques, flux, téléchargement).
// Implémente le contrat CatalogProvider décrit dans docs/ARCHITECTURE.md.
//
// ⚠ Ce provider s'appuie sur yt-dlp et sur une API interne non documentée de YouTube Music.
// C'est un pont temporaire, pas une base pour une plateforme publique (conditions d'utilisation,
// droits d'auteur). Il est isolé ici pour pouvoir être remplacé par des catalogues sous licence.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createInnerTube } from './innertube.js';
import { cleanMeta, sameName, youtubeId } from './clean-meta.js';
import { cropLetterbox, THUMB_HOSTS } from '../../library/covers.js';
import { sideFile } from '../../library/side-file.js';
import { downloadFile } from '../../core/http.js';
import { replaceable } from '../refusal.js';
import { pickSong } from './pick-song.js';
import { pickClips } from './clips.js';

export function createYouTubeProvider({ fetch, ytdlp, covers }) {
  const itube = createInnerTube(fetch);

  // Entrée brute → ProviderEntry normalisée
  const entry = (e) => {
    const vid = youtubeId(e.id || e.url);
    if (!vid) return null;
    const meta = e.known ? { title: e.title, artist: e.artist } : cleanMeta(e.title, e.artist || e.uploader);
    let thumb = THUMB_HOSTS.test(e.thumb || '') ? e.thumb : '';
    if (!/googleusercontent|ggpht/.test(thumb)) thumb = ''; // la miniature vidéo est reprise via coverCandidates
    // artistes un par un (avec leur chaîne YouTube Music) : seulement si le nom affiché vient d'eux
    const artists = e.known && Array.isArray(e.artists) && e.artists.length ? e.artists.slice(0, 8) : undefined;
    return {
      provider: 'youtube', providerId: vid, url: `https://www.youtube.com/watch?v=${vid}`,
      title: meta.title, artist: meta.artist, ...(artists ? { artists } : {}), album: e.album || '', albumId: e.albumId || '',
      duration: e.duration || 0, thumb, explicit: !!e.explicit,
    };
  };
  const entries = (list) => list.map(entry).filter(Boolean);
  // vidéos d'un artiste : le nom est parfois à la fin (« Titre - Artiste »). Celles d'un simple compte sont à son nom,
  // titre tel quel, comme dans la recherche (« [FREE] Untel Type Beat - … » n'est pas un artiste)
  const clips = (list, name, channel = false) => list.map((e) => {
    const en = entry(channel ? { ...e, artist: name, artists: [], known: true } : { ...e, known: false });
    return en && { ...en, ...(sameName(en.title, name) ? { title: en.artist, artist: en.title } : {}), plays: e.plays || '' };
  }).filter(Boolean);
  const oembed = (page) => fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/${page}`)}`, { signal: AbortSignal.timeout(5000) })
    .then((r) => (r.ok ? r.json() : null)).catch(() => null);

  return {
    id: 'youtube',
    label: 'YouTube Music',
    ownsUrl: (url) => /(youtube\.com|youtu\.be)\//i.test(url),
    ownsTrackId: (id) => /^yt_[A-Za-z0-9_-]{11}$/.test(id),
    trackId: (e) => `yt_${e.providerId}`,
    pageFor: (id) => (/^yt_([A-Za-z0-9_-]{11})$/.test(id) ? `https://www.youtube.com/watch?v=${id.slice(3)}` : null),

    async search(query, { limit = 30, signal } = {}) {
      let list = [];
      try { list = entries(await itube.searchSongs(query, limit, signal)); } catch (e) { if (signal?.aborted) throw e; }
      if (!list.length && !signal?.aborted) list = entries(await ytdlp.search(query, Math.min(limit, 24)).catch(() => []));
      return list;
    },
    // Titres par leurs identifiants, 100 à la fois
    async tracks(videoIds) {
      const parts = [];
      for (let i = 0; i < videoIds.length; i += 100) parts.push(videoIds.slice(i, i + 100));
      return (await Promise.all(parts.map((p) => itube.queue(p)))).flatMap(entries);
    },
    // Titre et artiste d'une vidéo que YouTube Music ne décrit plus (page coupée) : oEmbed les donne encore
    async describe(videoId) {
      const d = await oembed(`watch?v=${videoId}`);
      const title = String(d?.title || '').trim();
      return title ? { title, artist: String(d.author_name || '').replace(/ - Topic$/, '').trim() } : null;
    },
    // Version audio du premier titre d'un album (sa miniature est la pochette), d'après sa playlist ; '' si inconnue
    async albumVideo(listId) {
      const d = listId ? await oembed(`playlist?list=${listId}`) : null;
      return /\/vi\/([A-Za-z0-9_-]{11})\//.exec(d?.thumbnail_url || '')?.[1] || '';
    },
    // pour le chercheur de paroles
    lyricsFor: (videoId) => itube.lyrics(videoId),
    songsFor: (query, limit = 5) => itube.searchSongs(query, limit),
    async findOne({ title, artist }) {
      const q = `${title} ${artist || ''}`.trim();
      const hit = (await itube.searchSongs(q, 1).catch(() => []))[0] || (await ytdlp.search(`${q} audio`, 1).catch(() => []))[0];
      return hit ? entry(hit) : null;
    },
    // Le morceau demandé (import de playlist), ou null s'il n'y est pas. Une panne du réseau est une erreur, pas un
    // « introuvable » : l'import attend et redemande (catalog/import-jobs.js).
    async match(want) {
      const q = `${want.title} ${want.artist || ''}`.trim();
      const hit = pickSong(await itube.searchSongs(q, 8), want);
      if (hit) return entry(hit);
      // absent des titres officiels : une vidéo qui porte ce titre et cet artiste
      const clips = entries(await ytdlp.search(q, 5).catch(() => []));
      return pickSong(clips, want);
    },
    // Page d'artiste (YouTube Music) ; les titres populaires deviennent des ProviderEntry + nombre de lectures
    async artist({ name, browseId, channels }) {
      const page = await itube.artist({ name, browseId, channels });
      if (!page) return null;
      const keep = (u) => (THUMB_HOSTS.test(u || '') ? u : '');
      const rel = (list) => list.map((r) => ({ ...r, thumb: keep(r.thumb) }));
      return {
        ...page, banner: keep(page.banner), avatar: keep(page.avatar), portrait: keep(page.portrait),
        top: page.top.map((e) => { const en = entry(e); return en && { ...en, plays: e.plays || '' }; }).filter(Boolean),
        videos: clips(page.videos, page.name, page.channel),
        clips: pickClips(page.clips, page.name), lives: pickClips(page.lives, page.name),
        albums: rel(page.albums), singles: rel(page.singles),
        related: rel(page.related),
      };
    },
    // Tous les titres d'un artiste (sa playlist « Titres », triée par popularité)
    async artistSongs(listId, max = 300) {
      return entries(await itube.playlistAll(listId, max));
    },
    // Toutes ses vidéos : la playlist derrière la rubrique « Vidéos » ; un simple compte n'en a pas, yt-dlp lit sa chaîne
    async artistVideos({ videosId, browseId, name }, max = 100) {
      if (videosId) return clips(await itube.playlistAll(videosId, max), name);
      return clips((await ytdlp.listPlaylist(`https://www.youtube.com/channel/${browseId}/videos`, max)).entries, name, true);
    },
    // Tous les clips d'un artiste (clips.js : vidéos officielles seulement)
    async artistClips(listId, name) {
      return pickClips(await itube.videos(listId), name);
    },
    // Flux d'un clip : l'image et le son, séparés (c'est ainsi que YouTube donne la HD) ; { url, mime, width, height }
    async videoStreams(videoId, height = 1080) {
      const d = await ytdlp.info(`https://www.youtube.com/watch?v=${videoId}`, `bv[ext=mp4][vcodec^=avc1][height<=${height}][protocol^=http]+ba[ext=m4a][protocol^=http]`);
      const [v, a] = d.requested_formats || [];
      if (!v?.url || !a?.url) throw new Error('Clip illisible');
      return { title: d.title || '', duration: Number(d.duration) || 0,
        video: { url: v.url, mime: `video/mp4; codecs="${v.vcodec}"`, width: v.width || 0, height: v.height || 0 }, audio: { url: a.url, mime: `audio/mp4; codecs="${a.acodec}"` } };
    },
    // Discographie complète (albums ou singles et EP)
    async discography(browseId, params) {
      const keep = (u) => (THUMB_HOSTS.test(u || '') ? u : '');
      return (await itube.discography(browseId, params)).map((r) => ({ ...r, thumb: keep(r.thumb) }));
    },
    // Album, single ou EP et ses titres
    async album(browseId) {
      const al = await itube.album(browseId);
      if (!al) return null;
      return { ...al, thumb: THUMB_HOSTS.test(al.thumb || '') ? al.thumb : '', tracks: entries(al.tracks) };
    },
    // Artistes trouvés par une recherche (la photo passe par le même filtre d'hôtes que les pochettes)
    async searchArtists(query, signal) {
      const res = await itube.searchArtists(query, signal);
      const keep = (a) => a && { ...a, avatar: THUMB_HOSTS.test(a.avatar || '') ? a.avatar : '' };
      return { top: keep(res.top), artists: res.artists.map(keep) };
    },
    // Photo d'un artiste (bulle de la présence Discord), sans charger toute sa page
    async artistPhoto(name, id = '') {
      const hit = await itube.findArtist(name, id).catch(() => null);
      return hit && THUMB_HOSTS.test(hit.avatar || '') ? hit.avatar : null;
    },
    async radio(seed) {
      let vid = seed.providerId || (await this.findOne(seed))?.providerId;
      if (!vid) return [];
      let list = entries(await itube.radio(vid).catch(() => []));
      if (!list.length) {
        const pl = await ytdlp.listPlaylist(`https://www.youtube.com/watch?v=${vid}&list=RD${vid}`, 30).catch(() => null);
        list = entries(pl?.entries || []);
      }
      return list.filter((e) => e.providerId !== vid);
    },
    // Rubrique de l'accueil : une recherche de playlist (ou un lien direct) → titres
    async discover(query) {
      if (/^https?:\/\//.test(query)) {
        const pl = await ytdlp.listPlaylist(query, 40);
        return { source: pl.title, entries: entries(pl.entries) };
      }
      for (const l of await ytdlp.searchPlaylists(query, 3)) {
        const listId = (() => { try { return new URL(l.url).searchParams.get('list'); } catch { return null; } })();
        if (listId) {
          const songs = await itube.playlist(listId).catch(() => []);
          // classements « Top 100 … » : la liste entière (100 titres) ; les autres catégories : les 40 premiers
          if (songs.length >= 8) return { source: l.title, entries: entries(songs.slice(0, /^top 100 /i.test(query) ? 100 : 40)) };
        }
        const pl = await ytdlp.listPlaylist(l.url, 40).catch(() => null);
        if (pl?.entries?.length >= 8) return { source: pl.title, entries: entries(pl.entries) };
      }
      return { source: '', entries: entries(await ytdlp.search(query, 24).catch(() => [])) };
    },
    async listPlaylist(url) {
      const pl = await ytdlp.listPlaylist(url);
      // vidéo retirée ou privée : gardée à sa place dans la liste, pour être signalée au lieu d'être importée
      return { title: pl.title, announced: pl.count, entries: pl.entries.flatMap((e) => { const en = entry(e); return en ? [/^\[(?:private|deleted) video\]$/i.test(e.title) ? { ...en, gone: true } : en] : []; }) };
    },
    resolveStream: (page, quality) => ytdlp.directUrl(page, quality),
    // Autres pages officielles du même morceau, quand la sienne a été retirée
    async sameSong(track, page) {
      return (await itube.sameSong(track, youtubeId(page))).map((vid) => `https://www.youtube.com/watch?v=${vid}`);
    },

    coverCandidates(id, hint) {
      const out = [];
      if (hint && THUMB_HOSTS.test(hint)) out.push({ url: hint });
      const vid = id.slice(3);
      for (const q of ['hq720', 'maxresdefault', 'mqdefault']) out.push({ url: `https://i.ytimg.com/vi/${vid}/${q}.jpg`, transform: cropLetterbox });
      return out;
    },

    // Téléchargement pour l'écoute hors ligne : fichier audio + pochette + « .waver.json »
    // track : le titre demandé ; sa page n'est plus disponible → le même morceau, sur une autre page officielle
    async download(urlOrQuery, outDir, onProgress, track = null) {
      let swapped = false;
      const { filepath, info } = await ytdlp.download(urlOrQuery, outDir, onProgress).catch(async (e) => {
        if (track && replaceable(e?.message)) for (const page of await this.sameSong(track, urlOrQuery).catch(() => [])) {
          try { const got = await ytdlp.download(page, outDir, onProgress); swapped = true; return got; } catch { /* suivante */ }
        }
        throw e;
      });
      let cover = null;
      const thumbUrl = info.thumbnail || info.thumbnails?.slice(-1)[0]?.url;
      if (thumbUrl) {
        try {
          const tmp = path.join(outDir, `.thumb-${info.id}`);
          await downloadFile(thumbUrl, tmp);
          const data = cropLetterbox(await fsp.readFile(tmp));
          await fsp.unlink(tmp).catch(() => {});
          cover = await covers.save({ data, format: 'jpg' });
        } catch { /* pochette optionnelle */ }
      }
      const clean = swapped ? { title: track.title, artist: track.artist } : info.track && info.artist
        ? { title: info.track, artist: String(info.artist).split(',')[0].trim() }
        : cleanMeta(info.title || path.basename(filepath), info.uploader || info.channel || info.uploader_id);
      const meta = {
        title: clean.title, artist: clean.artist, album: info.album || clean.title,
        year: info.upload_date ? parseInt(String(info.upload_date).slice(0, 4), 10) || 0 : 0,
        duration: info.duration || 0, cover, source: 'youtube', url: (!swapped && info.webpage_url) || urlOrQuery,
      };
      await fsp.writeFile(sideFile(filepath), JSON.stringify(meta));
      return { filepath, meta };
    },
    searchQueryFor: ({ title, artist }) => `ytsearch1:${title} ${artist || ''} audio`.trim(),
  };
}
