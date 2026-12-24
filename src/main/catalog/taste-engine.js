// Le moteur de recommandations de Waver, en fonctions pures : des goûts et une carte d'artistes entrent, des titres notés
// en sortent, chacun avec sa raison. Aucun appel réseau, aucun serveur ; le calcul est le même à chaque fois pour les
// mêmes données et le même jour.
//
// 1. Goûts (tasteOf). Chaque artiste a un poids de 0 à 1 : écoutes, coups de cœur, titres gardés (recommend-service.js →
//    profile), plus ce que l'utilisateur a déclaré : artistes préférés, artistes suivis. Chaque genre aussi : ceux
//    choisis, et ceux des artistes vraiment écoutés. Plus Waver a d'écoutes, moins le déclaré pèse face à l'observé ;
//    un genre dont les titres sont souvent passés descend.
// 2. Propagation (spread). Depuis les artistes aimés, un peu de poids passe à leurs voisins sur la carte, puis aux
//    voisins de ces voisins ; chaque genre aimé en donne aussi à ses artistes de référence et à ceux des genres
//    proches. Un artiste atteint par plusieurs chemins monte. Le plus fort chemin devient la raison affichée.
// 3. Note d'un titre (rate) : proximité de l'artiste, accord avec les genres, place du titre chez son artiste ; moins
//    s'il a déjà été proposé ces derniers jours, ou passé.
// 4. Choix (pick). Les mieux notés, sans répéter un artiste, et en gardant la proportion des genres de l'utilisateur :
//    quelqu'un qui aime surtout le metal et un peu le jazz n'a pas trente titres de metal.
import { GENRES } from './genre-table.js';
import { normName, songKey, splitArtists, TAKE } from './track-util.js';

const squash = (x, half) => (x > 0 ? x / (x + half) : 0);
const add = (map, k, v) => map.set(k, (map.get(k) || 0) + v);

/** p : profile() de recommend-service.js ; declared : taste.json ; → { artists: Map(clé → { key, name, id, w, said }), genres: Map(id → 0..1) } */
export function tasteOf(p, declared, graph) {
  const said = Math.max(0.35, 1 / (1 + (p.plays || 0) / 250)); // poids du déclaré, au fil des écoutes
  const artists = new Map();
  const put = (a, w, how) => {
    const key = normName(a.name);
    if (!key || p.avoid.has(key)) return;
    const e = artists.get(key) || { key, name: a.name, id: a.id || '', raw: 0, said: '' };
    e.raw += w; e.id ||= a.id || ''; if (how) e.said = e.said || how;
    artists.set(key, e);
  };
  for (const a of p.artists) put(a, a.score, '');
  for (const a of declared.artists || []) put(a, (a.level === 1 ? 3.5 : 7) * said, 'loved');
  for (const a of declared.follows || []) put(a, 3.5 * Math.max(said, 0.6), 'followed');
  for (const a of artists.values()) a.w = squash(a.raw, 3.5);

  const genres = new Map(), chosen = new Map();
  for (const g of declared.genres || []) if (GENRES.has(g.id)) chosen.set(g.id, g.level === 1 ? 0.45 : 1);
  // genres observés : ceux des artistes écoutés, chacun partageant son poids entre ses genres
  const seen = new Map();
  for (const a of [...artists.values()].filter((x) => graph.has(x)).sort((x, y) => y.w - x.w).slice(0, 40)) {
    const n = graph.peek(a.name, a.id);
    const gs = graph.genresOf(n), sum = [...gs.values()].reduce((x, y) => x + y, 0);
    for (const [g, v] of gs) add(seen, g, (a.w * v) / sum);
  }
  for (const [key, n] of p.skipped || []) { // artistes passés : leurs genres baissent un peu
    const node = graph.peek(key);
    if (node?.songs.length) for (const [g, v] of graph.genresOf(node)) add(seen, g, -0.12 * v * Math.min(4, n));
  }
  const top = Math.max(0.001, ...seen.values());
  for (const [g, v] of chosen) add(genres, g, v * (0.45 + 0.55 * said));
  for (const [g, v] of seen) add(genres, g, (v / top) * (chosen.size ? 1 - 0.5 * said : 1));
  const max = Math.max(0.001, ...genres.values());
  return { artists, genres: new Map([...genres].map(([g, v]) => [g, v / max]).filter(([, v]) => v > 0.04).sort((a, b) => b[1] - a[1])) };
}

/** poids reçu par chaque artiste de la carte : Map(clé → { key, name, id, act, why: { artist } | { genre, near? }, hops }) */
export function spread(taste, graph, { from = null, hops = 2 } = {}) {
  const out = new Map();
  const give = (a, v, why, hop) => {
    if (v <= 0.004) return;
    const e = out.get(a.key) || { key: a.key, name: a.name, id: a.id || '', act: 0, best: 0, why: null, hops: hop };
    e.act += v; e.id ||= a.id || ''; e.hops = Math.min(e.hops, hop);
    if (v > e.best) { e.best = v; e.why = why; }
    out.set(a.key, e);
  };
  const own = from ? [from] : [...taste.artists.values()].filter((a) => graph.has(a)).sort((a, b) => b.w - a.w).slice(0, 40);
  for (const a of own) {
    const n = graph.peek(a.name, a.id);
    if (n) for (const r of graph.near(n).values()) give(r, 0.7 * a.w * r.w, { artist: a.name }, 1);
  }
  if (hops > 1) {
    const first = [...out.values()].filter((e) => !taste.artists.has(e.key)).sort((a, b) => b.act - a.act).slice(0, 30);
    for (const e of first) {
      const n = graph.peek(e.name, e.id);
      if (n) for (const r of graph.near(n).values()) give(r, 0.22 * Math.min(1, e.act) * r.w, e.why, 2);
    }
  }
  if (!from) {
    for (const [id, w] of taste.genres) {
      const g = GENRES.get(id);
      if (!g) continue;
      g.artists.forEach((a, i) => give(a, 0.42 * w * (1 - (0.55 * i) / g.artists.length), { genre: id }, 1));
      for (const [k, v] of Object.entries(g.near)) GENRES.get(k)?.artists.slice(0, 8).forEach((a, i) => give(a, 0.16 * w * v * (1 - i / 12), { genre: id, near: true }, 2));
    }
  }
  return out;
}

/** accord d'un artiste avec les genres aimés, 0..1 ; inconnu : un peu en dessous de la moitié */
export function genreFit(taste, gs) {
  let s = 0, n = 0;
  for (const [g, v] of gs) { s += v * (taste.genres.get(g) || 0); n += v; }
  return n ? s / n : 0.35;
}

/**
 * Titres notés d'une liste d'artistes.
 * heard(t) : déjà connu de l'utilisateur ; unwanted(t) ; freshness(t) : 0..1 (déjà proposé ces jours-ci) ; penalty(t) : titres passés
 */
export function rate({ taste, graph, artists, act, unwanted, freshness, penalty = () => 1, rng, perArtist = 6 }) {
  const out = [];
  for (const a of artists) {
    const n = graph.peek(a.name, a.id);
    if (!n?.songs?.length) continue;
    const mine = taste.artists.get(a.key) || taste.artists.get(n.key), s = act.get(a.key);
    const gs = graph.genresOf(n), fit = genreFit(taste, gs);
    const close = mine ? 0.5 + 0.5 * mine.w : squash(s?.act || 0, 0.5);
    const why = mine ? { own: n.name } : s?.why || null;
    let got = 0;
    n.songs.forEach((t, rank) => {
      if (got >= perArtist * 3 || unwanted(t)) return;
      // titre d'un autre, où cet artiste n'est qu'invité : il ne dit rien de ses goûts à lui
      const lead = splitArtists(t)[0];
      if (!lead || (normName(lead.name) !== n.key && normName(lead.name) !== a.key && !(lead.id && lead.id === n.id))) return;
      got++;
      // place chez l'artiste : compte pour un nouveau venu (ses titres connus le présentent bien), presque plus pour un
      // artiste déjà aimé, dont on connaît les tubes ; un enregistrement en concert ou une démo passe après la version studio
      const standing = (1 / (1 + rank * (mine ? 0.03 : 0.1))) * (TAKE.test(t.title) ? 0.2 : 1);
      const base = 0.5 * close + 0.28 * fit + 0.22 * standing;
      out.push({ t, key: a.key, name: n.name, known: !!mine, genres: gs, why, parts: { close, fit, standing }, score: base * freshness(t) * penalty(t) * (0.88 + rng() * 0.24) });
    });
  }
  return out.sort((a, b) => b.score - a.score);
}

/**
 * Choix final : n titres, au plus `per` par artiste, jamais deux fois la même chanson, et des genres dans la proportion
 * des goûts. `share(c)` : part visée d'une famille (connus, nouveaux…), 0 : exclue.
 */
export function pick(list, n, { taste, per = 2, quotas = null } = {}) {
  const out = [], songs = new Set(), count = new Map(), fam = new Map(), shown = new Map();
  const total = [...(taste?.genres?.values() || [])].reduce((a, b) => a + b, 0) || 1;
  const main = (c) => { let g = '', v = -1; for (const [k, x] of c.genres || []) { const w = x * (taste?.genres?.get(k) || 0.05); if (w > v) { v = w; g = k; } } return g; };
  const left = list.map((c) => ({ c, g: main(c), s: songKey(c.t) }));
  while (out.length < n && left.length) {
    let best = -1, top = -Infinity;
    for (let i = 0; i < left.length; i++) {
      const { c, g, s } = left[i];
      if (songs.has(s) || (count.get(c.key) || 0) >= per) continue;
      let v = c.score;
      if (quotas) { const want = quotas[c.family] ?? 0; if (!want) continue; v *= 1 + 0.9 * (want - (fam.get(c.family) || 0) / Math.max(1, out.length)); }
      if (g) { const want = (taste.genres.get(g) || 0.05) / total; v *= 1 + 0.5 * Math.max(-1, want - (shown.get(g) || 0) / Math.max(4, out.length)); }
      v *= count.get(c.key) ? 0.75 : 1;
      if (out.length && out.at(-1).key === c.key) v *= 0.35; // pas deux fois de suite le même artiste
      if (v > top) { top = v; best = i; }
    }
    if (best < 0) break;
    const [{ c, g, s }] = left.splice(best, 1);
    songs.add(s); add(count, c.key, 1); add(fam, c.family, 1); if (g) add(shown, g, 1);
    out.push(c);
  }
  return out;
}

/** ressemblance de deux fiches, 0..4 environ : voisins l'un de l'autre, voisins et genres en commun, titres ensemble */
export function alike(graph, A, B, together = 0) {
  const a = graph.near(A), b = graph.near(B);
  let s = (a.has(B.key) ? a.get(B.key).w : 0) + (b.has(A.key) ? b.get(A.key).w : 0) + (together ? 1 : 0);
  let shared = 0;
  for (const k of a.keys()) if (b.has(k)) shared++;
  s += Math.min(1, shared * 0.2);
  const ga = graph.genresOf(A), gb = graph.genresOf(B);
  let dot = 0, na = 0, nb = 0;
  for (const [g, v] of ga) { na += v * v; dot += v * (gb.get(g) || 0); }
  for (const v of gb.values()) nb += v * v;
  return s + (na && nb ? 1.1 * (dot / Math.sqrt(na * nb)) : 0);
}
