// Provider « web » : titres d'autres sites lisibles par yt-dlp (SoundCloud, Bandcamp…),
// importés depuis un lien de playlist. Identifiant « st_<empreinte de l'URL> ».
import crypto from 'node:crypto';
import { cleanMeta } from '../youtube/clean-meta.js';
import { THUMB_HOSTS } from '../../library/covers.js';

export const webId = (url) => crypto.createHash('sha1').update(url).digest('hex').slice(0, 16);

export function createWebProvider({ ytdlp, soundcloud = null }) {
  const entry = (e, service = 'web') => {
    if (!e?.url) return null;
    const meta = cleanMeta(e.title, e.uploader);
    return {
      provider: 'web', service, providerId: webId(e.url), url: e.url,
      title: meta.title, artist: meta.artist, album: '', duration: e.duration || 0,
      thumb: THUMB_HOSTS.test(e.thumb || '') ? e.thumb : '', explicit: false,
    };
  };
  return {
    id: 'web',
    label: 'Web',
    ownsUrl: () => true, // dernier recours
    ownsTrackId: (id) => /^st_[0-9a-f]{16}$/.test(id),
    trackId: (e) => `st_${e.providerId}`,
    pageFor: () => null, // une empreinte ne redonne pas l'URL : elle vient du titre (streaming/stream-service.js)
    // titre décrit par un lien de partage : rien à chercher
    describe: ({ url, service, title, artist, duration }) => ({ provider: 'web', service, providerId: webId(url), url, title, artist, album: '', duration, thumb: '', explicit: false }),
    async listPlaylist(url, service) {
      const pl = await ytdlp.listPlaylist(url);
      return { title: pl.title, entries: pl.entries.map((e) => entry(e, service)).filter(Boolean) };
    },
    resolveStream: (page, quality) => (soundcloud?.ownsUrl(page) ? soundcloud.resolveStream(page, quality) : ytdlp.directUrl(page, quality)),
    coverCandidates: (_id, hint, page) => [
      ...(hint && THUMB_HOSTS.test(hint) ? [{ url: hint }] : []),
      ...(soundcloud?.ownsUrl(page) ? [{ find: () => soundcloud.coverOf(page) }] : []),
    ],
  };
}
