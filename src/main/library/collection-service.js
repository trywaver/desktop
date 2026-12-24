// Collection personnelle : playlists, coups de cœur, historique d'écoute.
// Waver 1.x gardait les coups de cœur et l'historique dans le localStorage de l'interface,
// et les playlists sur disque : tout est désormais au même endroit, côté process principal,
// ce qui prépare les statistiques d'écoute et une future synchronisation.
import { readJSON, debouncedWriter, writeJSON } from '../core/json-store.js';

const HISTORY_MAX = 2000;
const DAY = 86400_000;
const FORGOTTEN_DAYS = 30, FORGOTTEN_MAX = 100;

export function createCollection({ playlistsFile, collectionFile, listens = null }) {
  let playlists = [];
  // likedAt : date des coups de cœur ajoutés depuis la 1.1.1 ; likesSince : date prise pour les autres, quand rien ne dit
  // s'ils ont été écoutés (« Aimés mais oubliés »)
  let data = { version: 1, likes: [], likedAt: {}, history: [], migratedFromLocalStorage: false };
  const writer = debouncedWriter(collectionFile, () => data, 500);

  const clean = (pl) => ({
    id: String(pl.id || Math.random().toString(36).slice(2, 10)).slice(0, 40),
    name: String(pl.name || 'Playlist').slice(0, 120),
    ids: Array.isArray(pl.ids) ? pl.ids.map(String).slice(0, 20000) : [],
    created: Number(pl.created) || Date.now(),
    updated: Number(pl.updated) || Date.now(),
    cover: pl.cover ? String(pl.cover).slice(0, 80) : null,
  });

  return {
    async load() {
      const pls = await readJSON(playlistsFile, []);
      playlists = Array.isArray(pls) ? pls.map(clean) : [];
      data = { ...data, ...(await readJSON(collectionFile, {})) };
      if (!Array.isArray(data.likes)) data.likes = [];
      if (!Array.isArray(data.history)) data.history = [];
      if (!data.likedAt || typeof data.likedAt !== 'object' || Array.isArray(data.likedAt)) data.likedAt = {};
      // pas d'écriture ici : la date part avec le prochain enregistrement (un fichier illisible ne doit pas être remplacé)
      if (!(data.likesSince > 0)) data.likesSince = Date.now();
      // première écoute connue (ouverture du bilan du mois)
      if (!data.since) for (const h of data.history) if (h?.ms > 0 && h.at > 0 && (!data.since || h.at < data.since)) data.since = h.at;
    },
    get: () => ({ playlists, likes: data.likes, history: data.history, since: data.since || 0, migrated: data.migratedFromLocalStorage }),

    async savePlaylists(list) {
      playlists = Array.isArray(list) ? list.map(clean) : playlists;
      await writeJSON(playlistsFile, playlists);
    },
    setLikes(ids) {
      const had = new Set(data.likes), now = Date.now(), at = {};
      data.likes = [...new Set((ids || []).map(String))].slice(0, 50000);
      for (const id of data.likes) { const t = had.has(id) ? data.likedAt[id] : now; if (t) at[id] = t; }
      data.likedAt = at;
      return writer.schedule();
    },
    // Une écoute = { id, at, ms } + un instantané léger du titre pour l'afficher même s'il
    // a quitté la bibliothèque. Base des futures statistiques.
    addPlay(entry) {
      if (!entry?.id) return;
      const e = {
        id: String(entry.id), at: Number(entry.at) || Date.now(), ms: Number(entry.ms) || 0,
        track: entry.track && typeof entry.track === 'object' ? entry.track : null,
      };
      // le journal d'abord : à sa création, il reprend l'historique tel qu'il était avant cette écoute
      const before = data.history.slice();
      listens?.add(e, () => before).catch(() => {});
      if (!data.since || e.at < data.since) data.since = e.at;
      data.history.unshift(e);
      if (data.history.length > HISTORY_MAX) data.history.length = HISTORY_MAX;
      return writer.schedule();
    },
    // sans historique, plus aucun titre ne peut passer pour oublié avant un nouveau délai complet
    clearHistory() { data.history = []; data.since = 0; data.likesSince = Date.now(); listens?.clear().catch(() => {}); return writer.schedule(); },
    listens: () => (listens ? listens.all(() => data.history) : null),

    /** « Aimés mais oubliés » : coups de cœur ni écoutés ni ajoutés depuis 30 jours, du plus ancien au plus récent.
     *  L'historique donne l'heure exacte ; le journal, qui remonte à 13 mois, prend le relais au-delà de 2 000 écoutes. */
    async forgotten(now = Date.now()) {
      const liked = new Set(data.likes), last = new Map();
      if (!liked.size) return [];
      const seen = (id, at) => { if (liked.has(id) && at > (last.get(id) || 0)) last.set(id, at); };
      for (const h of data.history) if (h?.id) seen(String(h.id), Number(h.at) || 0);
      const log = listens ? await listens.all(() => data.history).catch(() => null) : null;
      for (const [key, d] of Object.entries(log?.days || {})) {
        const [y, m, j] = key.split('-').map(Number), end = new Date(y, m - 1, j + 1).getTime() - 1;
        for (const id in d.t) seen(id, end);
      }
      const limit = now - FORGOTTEN_DAYS * DAY, out = [];
      for (const id of liked) {
        const heard = last.get(id) || 0, added = data.likedAt[id] || 0;
        const at = heard ? Math.max(heard, added) : Math.max(added, data.likesSince);
        if (at < limit) out.push({ id, at });
      }
      return out.sort((a, b) => a.at - b.at).slice(0, FORGOTTEN_MAX).map((x) => x.id);
    },

    // Reprise des données de Waver 1.x (localStorage de l'interface), une seule fois
    async importLegacy({ likes, recent }) {
      if (data.migratedFromLocalStorage) return false;
      if (Array.isArray(likes)) data.likes = [...new Set([...data.likes, ...likes.map(String)])];
      if (Array.isArray(recent)) {
        const now = Date.now();
        data.history.push(...recent.slice(0, 200).map((t, i) => ({ id: String(t.id), at: now - i * 1000, ms: 0, track: t })));
      }
      data.migratedFromLocalStorage = true;
      await writer.schedule();
      return true;
    },
  };
}
