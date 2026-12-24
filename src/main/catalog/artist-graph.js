// Carte des artistes : ce que Waver sait de chaque artiste croisé, gardé sur cet ordinateur (artist-graph.json). Pour
// chacun : les artistes qui lui ressemblent d'après sa page du catalogue, ses titres (les plus connus d'abord) et ses
// genres. La carte grandit au fil des recommandations ; une fiche de plus de dix jours est relue, les plus anciennes
// partent quand il y en a trop. C'est sur elle que le moteur calcule (taste-engine.js) : aucune liste « recommandé
// pour toi » ni radio de YouTube n'entre ici.
import { readJSON, debouncedWriter } from '../core/json-store.js';
import { tableGenres, fromCatalog } from './genre-table.js';
import { normName, splitArtists, light } from './track-util.js';

const FRESH_MS = 10 * 86400_000, MAX_NODES = 600, MAX_DEEP = 60;
const TOP = 8, DEEP = 30; // titres gardés par fiche : d'un artiste croisé, et d'un artiste écouté

export function createArtistGraph({ catalog, genres = null, file }) {
  let nodes = new Map(), ids = new Map(), loading = null;
  const writer = debouncedWriter(file, () => ({ v: 1, nodes: [...nodes.values()] }), 4000);
  const index = (n) => { nodes.set(n.key, n); if (n.id) ids.set(n.id, n.key); };
  const load = () => (loading ||= readJSON(file, null).then((d) => { if (d?.v === 1) for (const n of d.nodes || []) if (n?.key) index(n); }));
  function save() {
    const all = [...nodes.values()].sort((a, b) => b.used - a.used);
    if (all.length > MAX_NODES) { nodes = new Map(); ids = new Map(); all.slice(0, MAX_NODES).forEach(index); }
    all.filter((n) => n.deep).slice(MAX_DEEP).forEach((n) => { n.songs = n.songs.slice(0, TOP); n.deep = false; });
    writer.schedule().catch(() => {});
  }
  const peek = (name, id = '') => nodes.get((id && ids.get(id)) || normName(name)) || null;

  // fiche d'un artiste ; deep : avec une trentaine de ses titres au lieu de ses plus connus. null : introuvable
  const jobs = new Map();
  async function get(name, id = '', { deep = false } = {}) {
    await load();
    const key = normName(name), old = peek(name, id);
    if (old) old.used = Date.now();
    if (old && Date.now() - old.at < FRESH_MS && (!deep || old.deep || !old.songsId)) { catalog.remember(old.songs); return old.songs.length ? old : null; }
    if (!key) return old;
    const jk = `${key}|${deep}`;
    if (!jobs.has(jk)) jobs.set(jk, read(name, id, key, deep, old).finally(() => jobs.delete(jk)));
    return jobs.get(jk);
  }
  async function read(name, id, key, deep, old) {
    const page = await catalog.artist(name, /^UC/.test(id) ? id : '', { strict: true }).catch(() => undefined);
    if (!page?.top?.length && !page?.songsId) {
      if (old?.songs.length || page === undefined) return old; // coupure : on garde ce qu'on avait
      // introuvable au catalogue (fichier local mal nommé, artiste confidentiel) : noté, pour ne pas le rechercher chaque jour
      if (!page) { index({ key, id, name, at: Date.now(), used: Date.now(), deep: false, songsId: '', photo: '', rel: [], songs: [], genre: null }); save(); return null; }
    }
    const all = deep && page.songsId ? await catalog.artistSongs(page.songsId).catch(() => null) : null;
    const image = page.avatar || page.portrait || '';
    const n = {
      key, id: page.browseId || id, name: page.name || name, at: Date.now(), used: Date.now(), deep: !!all?.length, songsId: page.songsId || '',
      photo: image ? catalog.imageUrl(image) || '' : '',
      rel: (page.related || []).filter((r) => r.name).slice(0, 20).map((r) => ({ name: r.name, id: r.browseId || '' })),
      songs: (all?.length ? all.slice(0, DEEP) : page.top.slice(0, TOP)).map(light), genre: old?.genre ?? null,
    };
    if (!all?.length && old?.deep) { n.songs = old.songs; n.deep = true; }
    index(n); save();
    return n;
  }

  // genre d'un artiste écouté, demandé au catalogue une seule fois (providers/genres.js) ; les autres sont déduits
  async function askGenre(n) {
    if (!genres || !n || n.genre != null || tableGenres(n.key, n.id).length) return;
    const r = await genres.artist(n.name).catch(() => undefined);
    if (r === undefined) return;
    n.genre = fromCatalog(r?.genre);
    save();
  }
  // genres d'un artiste, de 0 à 1 : la table de Waver, sinon le catalogue, complétés par ceux des artistes qui lui ressemblent
  function genresOf(n) {
    const votes = new Map(), vote = (list, w) => list.forEach((g) => votes.set(g, (votes.get(g) || 0) + w));
    const mine = tableGenres(n.key, n.id);
    vote(mine, 4);
    if (!mine.length && n.genre) vote([n.genre], 4);
    for (const r of n.rel || []) vote(tableGenres(normName(r.name), r.id), mine.length ? 0.25 : 1);
    const max = Math.max(0, ...votes.values());
    return new Map([...votes].filter(([, v]) => v >= max * 0.2).map(([g, v]) => [g, v / max]));
  }
  // artistes voisins, du plus proche au plus lointain : ceux de sa page, puis ceux qui chantent avec lui
  function near(n) {
    const out = new Map();
    (n.rel || []).forEach((r, i) => { const k = normName(r.name); if (k && k !== n.key) out.set(k, { key: k, name: r.name, id: r.id, w: 1 - (0.6 * i) / Math.max(8, n.rel.length) }); });
    for (const t of n.songs || []) for (const a of splitArtists(t)) {
      const k = normName(a.name);
      if (!k || k === n.key || (n.id && a.id === n.id)) continue;
      const e = out.get(k);
      if (e) e.w = Math.min(1.2, e.w + 0.15); else out.set(k, { key: k, name: a.name, id: a.id, w: 0.4 });
    }
    return out;
  }

  return {
    load, get, peek, askGenre, genresOf, near,
    /** l'artiste a une fiche avec des titres */
    has: (a) => !!peek(a.name, a.id)?.songs.length,
    /** cherché, et absent du catalogue */
    missing: (a) => { const n = peek(a.name, a.id); return !!n && !n.songs.length; },
  };
}
