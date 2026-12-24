// Genre d'un morceau, pour l'EQ automatique (renderer/engine/auto-eq.js).
// Source : la recherche publique du catalogue iTunes (sans clé, sans compte). Seuls le titre et l'artiste sont
// envoyés, comme pour les paroles (LRCLIB). On cherche « artiste titre » et on garde un résultat du même
// artiste : son genre (« Hip-Hop/Rap », « R&B/Soul », « Dance »…). Sinon, le genre de l'artiste lui-même.
// Tout est gardé sur disque (genres.json) : un morceau n'est demandé qu'une fois, un artiste connu sert à
// tous ses titres, et une absence de réponse n'est redemandée qu'après une semaine.
import { readJSON, debouncedWriter } from '../core/json-store.js';

const MAX_TRACKS = 8000, MAX_ARTISTS = 3000;
const RETRY_MS = 7 * 24 * 3600 * 1000;
const GAP_MS = 400;               // entre deux requêtes : le service limite à une vingtaine par minute
const PAUSE_MS = 15 * 60 * 1000;  // après un refus (403, 429) : on laisse le service tranquille un moment
const STORES = ['us', 'fr'];      // la boutique américaine connaît presque tout ; la française rattrape le reste

// comparaison souple : minuscules, sans accents ni ponctuation
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
// le titre sans « (feat. …) », « [Remix] », « - Remastered »
const bareTitle = (t) => String(t || '').replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s+[-–—]\s+.*$/, '').replace(/\s+(feat|ft)\.?\s.*$/i, '').trim();
// l'artiste principal : avant « , », « & », « feat. », « x »
const leadArtist = (a) => String(a || '').split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bx\b|\bet\b|\bwith\b)\s*/i)[0].trim();
const sameArtist = (a, b) => { const x = norm(a), y = norm(b); return !!x && !!y && (x === y || x.includes(y) || y.includes(x)); };

export function createGenreService({ fetch, file, userAgent }) {
  let loading = null, store = null;
  const load = () => (loading ||= readJSON(file(), null).then((d) => (d && d.v === 1 ? d : { v: 1, tracks: {}, artists: {} })));
  const writer = debouncedWriter(file(), () => store, 2000);
  const save = () => {
    const trim = (o, max) => { const k = Object.keys(o); for (const key of k.slice(0, Math.max(0, k.length - max))) delete o[key]; };
    trim(store.tracks, MAX_TRACKS); trim(store.artists, MAX_ARTISTS);
    writer.schedule().catch(() => {});
  };

  // une requête à la fois, espacées
  let chain = Promise.resolve(), pausedUntil = 0;
  const ask = (url) => {
    const job = chain.then(async () => {
      if (Date.now() < pausedUntil) return null;
      try {
        const r = await fetch(url, { headers: { 'User-Agent': userAgent, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
        if (r.status === 403 || r.status === 429) { pausedUntil = Date.now() + PAUSE_MS; return null; }
        return r.ok ? await r.json() : null;
      } catch { return null; } // hors ligne, délai dépassé
      finally { await new Promise((res) => setTimeout(res, GAP_MS)); }
    });
    chain = job.catch(() => null);
    return job;
  };
  const search = (params, country) => ask(`https://itunes.apple.com/search?${new URLSearchParams({ ...params, country, lang: 'en_us' })}`);

  async function songGenre(artist, title) {
    for (const country of STORES) {
      const j = await search({ term: `${artist} ${title}`, entity: 'song', limit: '15' }, country);
      if (!j) return undefined; // pas de réponse : on n'enregistre rien
      const mine = (j.results || []).filter((r) => r.primaryGenreName && sameArtist(r.artistName, artist));
      if (!mine.length) continue;
      const t = norm(title);
      const hit = mine.find((r) => norm(bareTitle(r.trackName)) === t) || mine.find((r) => norm(r.trackName).includes(t)) || mine[0];
      return hit.primaryGenreName;
    }
    return '';
  }
  async function artistGenre(artist) {
    for (const country of STORES) {
      const j = await search({ term: artist, entity: 'musicArtist', limit: '5' }, country);
      if (!j) return undefined;
      const hit = (j.results || []).find((r) => r.primaryGenreName && norm(r.artistName) === norm(artist))
        || (j.results || []).find((r) => r.primaryGenreName && sameArtist(r.artistName, artist));
      if (hit) return hit.primaryGenreName;
    }
    return '';
  }

  const pending = new Map();
  async function lookup({ title, artist }) {
    const lead = leadArtist(artist), song = bareTitle(title) || String(title || '');
    if (!norm(lead) || !norm(song) || /^artiste inconnu$/i.test(lead)) return null;
    store ||= await load();
    const tk = `${norm(lead)}|${norm(song)}`, ak = norm(lead);
    const fresh = (e) => e && (e.g || Date.now() - e.at < RETRY_MS);
    if (fresh(store.tracks[tk])) return store.tracks[tk].g ? { genre: store.tracks[tk].g, source: 'catalog' } : null;
    if (pending.has(tk)) return pending.get(tk);
    const job = (async () => {
      let g = await songGenre(lead, song);
      if (g === undefined) return null; // hors ligne : on réessaiera
      if (g) store.artists[ak] = { g, at: Date.now() };
      else if (fresh(store.artists[ak])) g = store.artists[ak].g;
      else {
        const a = await artistGenre(lead);
        if (a === undefined) return null;
        store.artists[ak] = { g: a, at: Date.now() };
        g = a;
      }
      store.tracks[tk] = { g, at: Date.now() };
      save();
      return g ? { genre: g, source: 'catalog' } : null;
    })().finally(() => pending.delete(tk));
    pending.set(tk, job);
    return job;
  }

  // ---- Genre d'un artiste (noms des Daily Mix) : la mémoire d'abord (remplie aussi par les titres de l'EQ), sinon une
  // seule requête « artiste » : bien plus rapide qu'un titre par titre ----
  async function artist(name) {
    const lead = leadArtist(name), ak = norm(lead);
    if (!ak || /^artiste inconnu$/i.test(lead)) return null;
    store ||= await load();
    const e = store.artists[ak];
    if (e && (e.g || Date.now() - e.at < RETRY_MS)) return e.g ? { genre: e.g } : null;
    const key = `a|${ak}`;
    if (pending.has(key)) return pending.get(key);
    const job = (async () => {
      const g = await artistGenre(lead);
      if (g === undefined) return null;
      store.artists[ak] = { g, at: Date.now() };
      save();
      return g ? { genre: g } : null;
    })().finally(() => pending.delete(key));
    pending.set(key, job);
    return job;
  }

  return { lookup, artist };
}
