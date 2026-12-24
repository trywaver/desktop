// Paroles : d'abord les sources locales (fichier .lrc, tags), puis les sources en ligne (lyrics/manager.js :
// NetEase, LRCLIB, YouTube Music… dans l'ordre de priorité, avec cache et déduplication).
// Une source choisie à la main pour un titre passe avant les paroles locales ; « local » rend la main au fichier.
import { readEmbeddedLyrics } from '../library/metadata.js';
import { splitArtists } from './matcher.js';
import { parseLrc, syncLevelOf } from './parsers.js';

export function createLyricsService({ library, manager }) {
  function wantOf(id, meta) {
    const src = library.get(id) || meta;
    if (!src?.title) return null;
    // copie : on ne touche jamais à la fiche de la bibliothèque
    const artist = /inconnu|unknown artist|неизвестный исполнитель/i.test(src.artist || '') ? '' : String(src.artist || '');
    return {
      title: String(src.title), artist, artists: splitArtists(artist), durationMs: Math.round((Number(src.duration) || 0) * 1000) || undefined,
      videoId: /^yt_[A-Za-z0-9_-]{11}$/.test(id) ? id.slice(3) : undefined, // aide YouTube Music à trouver le texte
    };
  }
  async function local(id) {
    const file = library.pathOf(id);
    const r = file ? await readEmbeddedLyrics(file) : null;
    if (!r?.text) return null;
    let lines = [];
    try { lines = parseLrc(r.text).lines; } catch { /* texte brut */ }
    return { ...r, providerId: 'local', syncLevel: lines.length ? syncLevelOf(lines) : 'plain', synced: lines.length > 0 };
  }

  return {
    /** opts : { provider?: id | 'local', refresh?: boolean, reject?: id } */
    async get(id, meta, opts = {}) {
      const want = wantOf(id, meta);
      try {
        if (opts.provider === 'local' && want) await manager.setPick(want, null);
        const online = want && opts.provider !== 'local' ? (opts.provider || opts.reject || (await manager.pickOf(want))) : null;
        if (!online) { const l = await local(id); if (l) return l; }
        if (!want) return null;
        if (opts.reject) return (await manager.reject(want, opts.reject)) || (await local(id)); // rien d'autre en ligne : le fichier, s'il y en a un
        return await manager.get(want, { provider: opts.provider !== 'local' ? opts.provider : undefined, refresh: opts.refresh });
      } catch { return null; } // jamais d'erreur jusqu'à l'interface
    },
    /** Toutes les sources possibles pour ce titre : [{ id, available, syncLevel, confidence, rejected, picked }] */
    async sources(id, meta) {
      const want = wantOf(id, meta);
      const l = await local(id).catch(() => null);
      const online = want ? await manager.sources(want).catch(() => []) : [];
      return [...(l ? [{ id: 'local', available: true, syncLevel: l.syncLevel, confidence: null, rejected: false, picked: false }] : []), ...online];
    },
  };
}
