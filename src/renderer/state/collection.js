// Collection de l'utilisateur côté interface : playlists, coups de cœur, historique.
// Persistance déléguée au process principal (window.waver.collection).
import { Emitter } from '../core/emitter.js';
import { prefs } from '../core/prefs.js';
import { tr } from '../core/i18n.js';

const compact = (t) => t && ({
  id: t.id, title: t.title, artist: t.artist, album: t.album, duration: t.duration, cover: t.cover,
  url: t.url, provider: t.provider, videoId: t.videoId, stream: !!t.stream, explicit: !!t.explicit, thumb: t.thumb,
  // artistes un par un (profils, recommandations) et album en ligne
  ...(Array.isArray(t.artists) && t.artists.length ? { artists: t.artists.slice(0, 8).map((a) => ({ name: a.name, id: a.id || '' })) } : {}),
  ...(t.albumId ? { albumId: t.albumId } : {}),
});

export class CollectionStore extends Emitter {
  constructor(api, lib, saveTracks) {
    super();
    this.api = api;
    this.lib = lib;
    this.saveTracks = saveTracks; // enregistre des titres de passage dans la bibliothèque
    this.playlists = [];
    this.likes = new Set();
    this.history = [];
    this.forgotten = null;        // « Aimés mais oubliés » : null tant que rien n'est calculé
  }

  async load() {
    let data = await this.api.get();
    // Reprise unique des données de Waver 1.x (coups de cœur et récents dans localStorage)
    if (!data.migrated) {
      const likes = prefs.get('likes', null), recent = prefs.get('recent', null);
      if (await this.api.importLegacy({ likes: likes || [], recent: recent || [] })) {
        prefs.remove('likes'); prefs.remove('recent');
        data = await this.api.get();
      }
    }
    this.playlists = data.playlists || [];
    this.likes = new Set(data.likes || []);
    this.history = data.history || [];
    this.since = data.since || 0; // première écoute (ouverture du bilan du mois)
    // les titres de l'historique restent lisibles même s'ils ne sont pas enregistrés
    this.lib.addTransient(this.history.map((h) => h.track).filter((t) => t?.stream));
    this.emit('change');
  }

  // ---- titres de passage enregistrés automatiquement quand on les garde ----
  #persist(ids) {
    const list = ids.filter((id) => this.lib.isTransient(id)).map((id) => this.lib.get(id));
    if (list.length) this.saveTracks(list);
  }

  // ---- playlists ----
  #savePlaylists() { this.api.savePlaylists(this.playlists); this.emit('playlists'); }
  playlist(id) { return this.playlists.find((p) => p.id === id) || null; }
  createPlaylist(name, ids = [], cover = null) {
    this.#persist(ids);
    const pl = { id: Math.random().toString(36).slice(2, 10), name: name || tr('Playlist n°{n}', { n: this.playlists.length + 1 }), ids: [...ids], created: Date.now(), updated: Date.now(), cover };
    this.playlists.push(pl);
    this.#savePlaylists();
    return pl;
  }
  addToPlaylist(pl, ids) {
    const have = new Set(pl.ids);
    const add = ids.filter((id) => !have.has(id));
    this.#persist(add);
    pl.ids.push(...add);
    pl.updated = Date.now();
    this.#savePlaylists();
    return add.length;
  }
  removeFromPlaylist(pl, ids) {
    const rm = new Set(ids);
    pl.ids = pl.ids.filter((x) => !rm.has(x));
    pl.updated = Date.now();
    this.#savePlaylists();
  }
  updatePlaylist(pl, patch) { Object.assign(pl, patch, { updated: Date.now() }); this.#savePlaylists(); }
  // range une playlist juste avant une autre (sans « before » : à la fin) ; rend false si rien ne bouge
  movePlaylist(id, before = null) {
    const pl = this.playlist(id);
    if (!pl || id === before) return false;
    const rest = this.playlists.filter((x) => x !== pl);
    const at = before === null ? rest.length : rest.findIndex((x) => x.id === before);
    if (at < 0 || this.playlists[at] === pl) return false;
    rest.splice(at, 0, pl);
    this.playlists = rest;
    this.#savePlaylists();
    return true;
  }
  deletePlaylist(pl) { this.playlists = this.playlists.filter((x) => x !== pl); this.#savePlaylists(); }
  // pochettes d'une playlist : son image, sinon jusqu'à n pochettes différentes de ses titres (mosaïque)
  playlistCovers(pl, n = 4) {
    if (pl.cover) return [pl.cover];
    const out = [];
    for (const id of pl.ids) {
      const c = this.lib.get(id)?.cover;
      if (c && !out.includes(c) && out.push(c) === n) break;
    }
    return out;
  }
  playlistCover(pl) { return this.playlistCovers(pl, 1)[0] || null; }

  // ---- coups de cœur ----
  isLiked(id) { return this.likes.has(id); }
  toggleLike(id, force) {
    const on = force ?? !this.likes.has(id);
    if (on) { this.likes.add(id); this.#persist([id]); } else this.likes.delete(id);
    this.api.setLikes([...this.likes]);
    this.emit('likes', id);
    return on;
  }
  likedIds() { return [...this.likes].filter((id) => this.lib.has(id)).reverse(); }

  // « Aimés mais oubliés » : calculé par le processus principal (dates d'écoute), redemandé à l'ouverture d'une page
  async loadForgotten() {
    const ids = await this.api.forgotten().catch((e) => { console.error('[oubliés]', e); return null; });
    if (!ids || (this.forgotten && ids.join() === this.forgotten.join())) return;
    this.forgotten = ids;
    this.emit('forgotten');
  }
  forgottenIds() { return (this.forgotten || []).filter((id) => this.likes.has(id) && this.lib.has(id)); }

  // ---- historique ----
  recordListen({ id, at, ms, track }) {
    const snap = compact(track);
    this.since ||= at;
    this.history.unshift({ id, at, ms, track: snap });
    if (this.history.length > 2000) this.history.length = 2000;
    this.api.addPlay({ id, at, ms, track: snap });
    this.emit('history');
  }
  recentIds(limit = 200) {
    const seen = new Set(), out = [];
    for (const h of this.history) {
      if (seen.has(h.id) || !this.lib.has(h.id)) continue;
      seen.add(h.id); out.push(h.id);
      if (out.length >= limit) break;
    }
    return out;
  }
  clearHistory() { this.history = []; this.since = 0; this.api.clearHistory(); this.emit('history'); }

  // Titres les plus écoutés (« Tes indispensables ») : au moins deux écoutes en `days` jours, par nombre puis durée
  top(days = 90, limit = 50) {
    const since = Date.now() - days * 86400_000, by = new Map();
    for (const h of this.history) {
      if (!h.id || h.at < since) continue;
      const e = by.get(h.id) || { id: h.id, n: 0, ms: 0 };
      e.n++; e.ms += h.ms || 0;
      by.set(h.id, e);
    }
    return [...by.values()].filter((e) => e.n >= 2).sort((a, b) => b.n - a.n || b.ms - a.ms).slice(0, limit);
  }

  // Petites statistiques (base des futures recommandations)
  stats(days = 30) {
    const since = Date.now() - days * 86400_000;
    const plays = this.history.filter((h) => h.at >= since);
    const ms = plays.reduce((s, h) => s + (h.ms || 0), 0);
    const byArtist = new Map();
    for (const h of plays) {
      const a = h.track?.artist || this.lib.get(h.id)?.artist;
      if (a) byArtist.set(a, (byArtist.get(a) || 0) + (h.ms || 0));
    }
    const topArtists = [...byArtist.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, t]) => ({ name, ms: t }));
    return { plays: plays.length, ms, topArtists };
  }
}
