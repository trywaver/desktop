// SoundCloud : recherche et écoute via yt-dlp, profils d'artistes via leur page publique. L'écoute passe par
// streaming/hls.js : SoundCloud ne donne que des flux découpés.
// Les titres gardent le format « web » (st_<empreinte de l'URL>) : ceux déjà enregistrés restent valables. L'identifiant
// d'un artiste est « sc:<nom dans son adresse> » (sc:flume → soundcloud.com/flume).
// Les titres verrouillés par DRM ne sont pas lisibles : ils sont signalés (code « locked »), pas contournés.
import { fetchText, decodeEntities, BoundedMap } from '../../core/http.js';
import { getLang } from '../../core/lang.js';
import { THUMB_HOSTS } from '../../library/covers.js';
import { cleanMeta } from '../youtube/clean-meta.js';
import { pickThumb } from '../youtube/ytdlp.js';
import { webId } from '../web/index.js';

const SITE = 'https://soundcloud.com';
const MAX_SONGS = 500;
// Écoute : ni les extraits de 30 s (titres réservés aux abonnés), qui passeraient pour le titre entier, ni le fichier
// d'origine (parfois un WAV de plusieurs centaines de Mo), ni l'ancien Opus découpé en Ogg, dont les morceaux ne se
// recollent pas.
const STREAM = '[format_id!*=preview][format_id!=download][acodec!=?opus]';
// SoundCloud propose au mieux 160 et 96 kb/s : 160 pour « max » et « standard », 96 pour « eco ».
const STREAM_FORMATS = { max: `bestaudio${STREAM}`, eco: `worstaudio${STREAM}` };
// Durée annoncée pour un titre réservé aux abonnés : celle de son extrait, 30 s pile. Waver ne peut pas le lire.
const PREVIEW_SECONDS = 30;

export function isSoundCloud(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) && /(^|\.)soundcloud\.com$/i.test(u.hostname);
  } catch { return false; }
}
export const artistSlug = (id) => /^sc:([\w-]{1,100})$/.exec(id || '')?.[1] || '';
const slugOf = (url) => /^https:\/\/(?:www\.|m\.)?soundcloud\.com\/([\w-]{1,100})\/?$/i.exec(url || '')?.[1] || '';

// image à la taille voulue (l'originale peut peser plusieurs Mo) ; '' si elle ne vient pas de SoundCloud
export const artwork = (url, size = 't500x500') => {
  const u = String(url || '').replace(/-(?:original|large|crop|t\d+x\d+)\.\w+(?:\?.*)?$/, `-${size}.jpg`);
  return THUMB_HOSTS.test(u) ? u : '';
};

// fiche de yt-dlp ou titre d'un profil → ProviderEntry
export function toEntry(info) {
  const url = info.webpage_url || '', { title, artist } = cleanMeta(info.title, info.artist || info.uploader);
  // « Artiste - Titre » publié par un autre compte : le profil de ce compte n'est pas celui de l'artiste
  const slug = artist === String(info.uploader || '').trim() ? slugOf(info.uploader_url) : '';
  return {
    provider: 'web', service: 'soundcloud', providerId: webId(url), url,
    title, artist, ...(slug ? { artists: [{ name: artist, id: `sc:${slug}` }] } : {}), album: '',
    duration: info.duration || 0, thumb: artwork(info.thumbnail || pickThumb(info.thumbnails)), explicit: false,
  };
}

// Page publique d'un profil → { user, tracks } : le compte, et les dix titres de la page avec leur durée
export function parseProfile(html) {
  let user = null;
  try {
    const data = JSON.parse(/window\.__sc_hydration\s*=\s*(\[.*?\]);\s*<\/script>/s.exec(html)[1]);
    user = data.find((x) => x?.hydratable === 'user')?.data || null;
  } catch { /* page d'erreur, ou mise en page changée */ }
  const tracks = [];
  for (const [block] of String(html).matchAll(/<article[^>]*MusicRecording[^>]*>.*?<\/article>/gs)) {
    const a = /<a itemprop="url" href="(\/[\w-]+\/[\w-]+)">([^<]+)<\/a>/.exec(block);
    const d = /content="PT(\d+)H(\d+)M(\d+)S"/.exec(block);
    if (a) tracks.push({ webpage_url: SITE + a[1], title: decodeEntities(a[2]).trim(), duration: d ? d[1] * 3600 + d[2] * 60 + +d[3] : 0 });
  }
  return { user, tracks };
}

function explain(e) {
  const m = String(e?.message || e);
  const fail = (code, text) => Object.assign(new Error(text), { code });
  if (/DRM protected/i.test(m)) return fail('locked', 'Titre protégé par SoundCloud (DRM)');
  if (/Requested format is not available/i.test(m)) return fail('locked', 'Titre réservé aux abonnés SoundCloud');
  if (/geo.?restrict|from your location/i.test(m)) return fail('region', 'Titre bloqué dans ce pays');
  if (/HTTP Error 404/i.test(m)) return fail('gone', 'Titre SoundCloud introuvable ou privé');
  return fail('failed', m);
}

export function createSoundCloud({ ytdlp, fetchPage = fetchText }) {
  const users = new BoundedMap(200); // nom dans l'adresse → nom affiché
  const page = async (slug, tab) => parseProfile(await fetchPage(`${SITE}/${slug}/${tab}`));
  const entryOf = (slug) => (t) => toEntry({ ...t, uploader: users.get(slug), uploader_url: `${SITE}/${slug}` });

  // Profil : nom, photo, bandeau, abonnés, description, titres les plus écoutés
  async function artist(slug) {
    let { user, tracks } = await page(slug, 'popular-tracks').catch(() => ({ user: null, tracks: [] }));
    // onglet « Populaires » vide (compte récent) ou sans réponse : l'onglet « Titres »
    if (!tracks.length) {
      const other = await page(slug, 'tracks').catch((e) => { if (!user) throw e; return { user, tracks }; });
      user = other.user || user; tracks = other.tracks;
    }
    if (!user?.username) return null;
    const name = String(user.username).trim();
    users.set(slug, name);
    const fans = Number(user.followers_count) || 0;
    return {
      name, browseId: `sc:${slug}`, listeners: '',
      subscribers: fans ? new Intl.NumberFormat(getLang(), { notation: 'compact', maximumFractionDigits: 1 }).format(fans) : '',
      description: String(user.description || '').trim().slice(0, 5000),
      banner: artwork(user.visuals?.visuals?.[0]?.visual_url, 't2480x520'), avatar: artwork(user.avatar_url), portrait: '',
      top: tracks.map(entryOf(slug)), songsId: user.track_count > 0 || tracks.length ? `sc:${slug}` : '',
      albums: [], albumsMore: null, singles: [], singlesMore: null, related: [],
    };
  }

  return {
    ownsUrl: isSoundCloud,
    artist,

    // Recherche de titres. yt-dlp vérifie la pochette de chaque résultat (0,1 à 0,2 s pièce) : onEntry les donne au
    // fur et à mesure, pour afficher les premiers sans attendre les derniers.
    async search(query, { limit = 24, signal, onEntry } = {}) {
      const seen = new Set(), out = [];
      const add = (info) => {
        const url = info.webpage_url;
        if (!isSoundCloud(url) || seen.has(url) || info.duration === PREVIEW_SECONDS) return;
        seen.add(url);
        out.push(toEntry(info));
        onEntry?.(out.at(-1));
      };
      await ytdlp.details(`scsearch${limit}:${query}`, ['--flat-playlist', '--lazy-playlist', '--socket-timeout', '15'], add, signal)
        .catch((e) => { if (signal?.aborted || !/Aucun titre trouvé/.test(e.message)) throw explain(e); });
      return out;
    },

    // Tous les titres d'un artiste, du plus récent au plus ancien. yt-dlp les liste sans leur durée : celle des dix
    // derniers vient de la page.
    async songs(slug) {
      const [list, recent] = await Promise.all([
        ytdlp.listPlaylist(`${SITE}/${slug}/tracks`, MAX_SONGS).catch(() => null), page(slug, 'tracks').catch(() => null), users.has(slug) ? null : artist(slug)]);
      const length = new Map((recent?.tracks || []).map((t) => [t.webpage_url, t.duration]));
      const all = (list?.entries || []).filter((e) => isSoundCloud(e.url));
      if (!all.length) return (recent?.tracks || []).map(entryOf(slug)); // yt-dlp n'a rien donné : au moins ceux de la page
      return all.map((e) => ({ webpage_url: e.url, title: e.title, duration: length.get(e.url) || 0 })).map(entryOf(slug));
    },

    // Pochette d'un titre dont on n'a que l'adresse (profil, lien de partage)
    async coverOf(url) {
      const info = JSON.parse(await fetchPage(`${SITE}/oembed?format=json&url=${encodeURIComponent(url)}`));
      return artwork(info?.thumbnail_url);
    },

    // Adresse du flux d'un titre (liste HLS, lue par streaming/hls.js)
    resolveStream: (url, quality) => ytdlp.directUrl(url, quality, {
      format: STREAM_FORMATS[quality] || STREAM_FORMATS.max, args: ['--socket-timeout', '15'],
    }).catch((e) => { throw explain(e); }),
  };
}
