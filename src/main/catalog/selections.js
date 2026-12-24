// Playlists prêtes à écouter derrière les pochettes « Les indispensables », « Radio » et « Hits » :
//   essentials  les titres les plus écoutés d'un artiste, dans l'ordre de sa page au catalogue, une seule fois chacun
//   radio       un artiste et ses voisins, choisis par le moteur de Waver (recommend-service.js → radio)
//   hits        une des listes de Waver (hits-table.js), lisible sans rien demander au réseau
import { HITS } from './hits-table.js';
import { normName, splitArtists, songKey, ODD, TAKE } from './track-util.js';

const SIZE = 50;

export function createSelections({ catalog, recommend }) {
  async function essentials(name, id = '') {
    const page = await catalog.artist(name, id).catch(() => null);
    if (!page) return null;
    const all = page.songsId ? await catalog.artistSongs(page.songsId).catch(() => null) : null;
    const who = normName(page.name || name), seen = new Set(), songs = [], takes = [];
    for (const t of [...(page.top || []), ...(all || [])]) {
      const key = songKey(t), lead = splitArtists(t)[0];
      if (!t?.id || seen.has(key) || ODD.test(t.title)) continue;
      if (lead && normName(lead.name) !== who && !(lead.id && lead.id === page.browseId)) continue; // il n'est qu'invité
      if (TAKE.test(t.title)) { takes.push([key, t]); continue; } // en concert, remix : seulement s'il n'y a pas mieux
      seen.add(key); songs.push(t);
    }
    for (const [key, t] of takes) if (songs.length < 15 && !seen.has(key)) { seen.add(key); songs.push(t); }
    return songs.length ? { name: page.name || name, id: page.browseId || id, tracks: await catalog.withDurations(songs.slice(0, SIZE)) } : null;
  }
  const hits = (id) => (HITS.has(id) ? { id, tracks: HITS.get(id).map(catalog.toTrack) } : null);
  // listes où figure un artiste (sa page : « Avec Sia »)
  const listsWith = (artistId) => (artistId ? [...HITS].filter(([, l]) => l.some((t) => t.artists.some((a) => a.id === artistId))).map(([id]) => id) : []);
  return { essentials, hits, listsWith, radio: (name, id, again) => recommend.radio(name, id, again) };
}
