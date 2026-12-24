// Recommandations : « Pour toi », « À découvrir », « Parce que tu écoutes… », nouveautés et Daily Mix. Tout est calculé
// ici, sur l'ordinateur. Le catalogue (YouTube Music) sert à lire les pages d'artistes, leurs titres, et à les écouter :
// il ne choisit rien. Ni ses radios ni ses listes « pour toi » n'entrent dans ces sélections.
//
//   profile()          ce que l'utilisateur écoute, aime, garde et passe (collection.json, library.json, ce fichier)
//   taste.json         ce qu'il a déclaré : genres, artistes préférés, artistes suivis (library/taste-service.js)
//   artist-graph.js    la carte des artistes, qui grandit au fil des jours
//   taste-engine.js    le calcul : goûts → propagation sur la carte → note de chaque titre → choix équilibré
//
// 1. Profil. Chaque écoute dit quelque chose : un titre écouté jusqu'au bout compte plus qu'un titre coupé à la moitié,
//    et un titre passé au bout de quelques secondes compte contre lui (et un peu contre son artiste). Deux mémoires :
//    le goût de fond (demi-vie de 45 jours) et le moment (demi-vie de 7 jours). Un artiste qui revient beaucoup de jours
//    différents pèse plus qu'un artiste écouté une seule soirée.
// 2. « Pour toi » : des titres pas encore écoutés de ses artistes et d'artistes proches, et quelques titres aimés
//    laissés de côté depuis trois semaines. « À découvrir » : seulement des artistes jamais écoutés, un titre chacun.
//    « Parce que tu écoutes A » : les voisins de A sur la carte. Chaque titre garde sa raison (whys).
//    Waver se souvient de ce qu'il a déjà proposé : un titre montré hier a peu de chances de revenir aujourd'hui.
// 3. Daily Mix. Les artistes aimés sont regroupés par ressemblance (voisins sur la carte, genres, titres ensemble).
//    Chaque groupe donne un mix, qui garde son numéro d'un jour à l'autre mais change de contenu : titres connus tirés
//    au sort (moins souvent ceux d'hier), populaires du groupe, et titres d'artistes voisins.
// 4. Suite de la file (next) : quand la file se termine, Waver la prolonge autour du dernier titre. Là, la radio du
//    titre est une source de candidats parmi d'autres ; c'est la note de Waver qui les choisit et les range.
// 5. Radio d'un artiste (radio) : ses titres et ceux de ses voisins sur la carte. La même toute la journée.
//
// Le résultat est gardé sur disque : l'accueil s'affiche tout de suite, hors ligne compris ; à un nouveau jour, les
// recommandations précédentes restent affichées pendant que les nouvelles se calculent.
import { readJSON, writeJSON } from '../core/json-store.js';
import { pool } from '../core/http.js';
import { createArtistGraph } from './artist-graph.js';
import { GENRES } from './genre-table.js';
import { tasteOf, spread, rate, pick, alike, genreFit } from './taste-engine.js';
import { normName, splitArtists, primaryKey, songKey, light, seeded, sample, isStream, ODD } from './track-util.js';

const VERSION = 3;
const MAX_MIXES = 6;
const MIX_SIZE = 40;
const PICKS = 30, DISCOVER = 24, ROW = 18;
const RETRY_MS = 10 * 60_000;
const DAY_MS = 86400_000;
const MEMORY_DAYS = 14; // durée pendant laquelle Waver se souvient d'une suggestion déjà faite
const SKIP_DAYS = 45;   // … et d'un titre passé tout de suite
// teintes des pochettes de mix, dans l'ordre (s = saturation ; 0 : gris)
const TINTS = [{ h: 188, s: 72 }, { h: 46, s: 88 }, { h: 248, s: 52 }, { h: 220, s: 0 }, { h: 224, s: 78 }, { h: 18, s: 58 }];

const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayIndex = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY_MS) : NaN; };

// Ce qu'une écoute dit du goût : écoutée jusqu'au bout = aimée, coupée tôt = passée (compte contre).
// Les écoutes de moins de 5 s ne sont pas enregistrées (playback/player.js) ; celles reprises de Waver 1.x n'ont
// pas de durée : elles comptent à moitié.
function engagement(h, t) {
  const ms = Number(h.ms) || 0;
  if (!ms) return 0.5;
  const dur = Number(t?.duration) || 0;
  if (dur > 20 && dur < 4 * 3600) {
    const done = ms / (dur * 1000);
    return done >= 0.85 ? 1.2 : done >= 0.5 ? 0.9 : done >= 0.25 ? 0.35 : -0.6;
  }
  return ms >= 60_000 ? 1 : ms >= 30_000 ? 0.6 : -0.5;
}
// goût de fond + moment, tassé (racine) pour qu'un titre en boucle n'écrase pas tout ; les passages restent négatifs
const blend = (x) => { const s = x.long + 1.3 * x.short; return (s > 0 ? Math.pow(s, 0.8) : s) + x.base; };

// Pas deux fois de suite le même artiste : un titre qui suit un titre du même artiste est replacé là où ses deux voisins
// sont d'autres artistes, au plus près après sa place, sinon avant. Nulle part : il est retiré.
export function separate(list) {
  for (let i = 1; i < list.length; i++) {
    if (list[i].key !== list[i - 1].key) continue;
    const [c] = list.splice(i, 1);
    const free = (k) => list[k - 1].key !== c.key && list[k]?.key !== c.key;
    let k = i + 1;
    while (k <= list.length && !free(k)) k++;
    if (k > list.length) for (k = i - 1; k > 0 && !free(k); k--);
    if (k > 0) list.splice(k, 0, c);
    i--; // la place libérée est à revérifier
  }
  return list;
}

export function createRecommender({ catalog, collection, library, taste = null, genres = null, file, graphFile, onUpdate }) {
  let cache = null;      // { version, day, salt, cold, picks, discover, whys, rows, mixes, mixesDay, shown, met, skips, no, tasteAt, at }
  let loaded = null;
  let computing = null;
  let mixesPending = false;
  let failedAt = 0;
  let timer = null, retaste = null;
  const graph = createArtistGraph({ catalog, genres, file: graphFile });
  const declared = () => taste?.raw?.() || { genres: [], artists: [], follows: [], at: 0 };
  const blank = (more = {}) => ({ version: VERSION, day: '', cold: false, picks: [], discover: [], mixes: [], shown: {}, at: 0, ...more });

  async function load() {
    loaded ||= Promise.all([readJSON(file, null), graph.load()]).then(([c]) => {
      // un autre calcul (version précédente) : « Pas intéressé » et la numérotation des mix sont gardés
      cache = c && c.version !== VERSION ? blank({ mixes: c.mixes || [], shown: c.shown || {}, no: c.no }) : c;
      if (!cache) return;
      catalog.remember([...(cache.picks || []), ...(cache.discover || [])].filter(isStream));
      for (const m of cache.mixes || []) { catalog.remember(m.tracks); if (m.imageUrl) m.image = catalog.imageName(m.imageUrl); }
      for (const r of cache.rows || []) { if (r.tracks) catalog.remember(r.tracks); for (const x of r.releases || []) if (x.imageUrl) x.image = catalog.imageName(x.imageUrl); }
    });
    return loaded;
  }

  // ---- 1. profil de goût ----
  function profile() {
    const { likes, history } = collection.get();
    const now = Date.now();
    const artists = new Map(), tracks = new Map(), co = new Map(), skipped = new Map();
    let plays = 0;
    const entry = (t) => {
      let e = tracks.get(t.id);
      if (!e) tracks.set(t.id, (e = { t, long: 0, short: 0, base: 0, last: 0, plays: 0, liked: false }));
      return e;
    };
    // les artistes d'un titre, un par un : l'artiste principal compte entièrement, les invités un peu moins
    const credit = (t, fn) => splitArtists(t).forEach((a, i) => {
      const key = normName(a.name);
      if (!key) return;
      let ar = artists.get(key);
      if (!ar) artists.set(key, (ar = { key, name: a.name, id: '', long: 0, short: 0, base: 0, plays: 0, skips: 0, days: new Set() }));
      if (!ar.id && a.id) ar.id = a.id;
      fn(ar, i === 0 ? 1 : 0.6);
    });
    for (const h of history) {
      const t = library.get(h.id) || (h.track && { ...h.track, id: h.id });
      if (!t?.id) continue;
      const days = Math.max(0, (now - h.at) / DAY_MS);
      const w = engagement(h, t), long = Math.pow(0.5, days / 45) * w, short = Math.pow(0.5, days / 7) * w;
      const e = entry(t);
      e.long += long; e.short += short; e.last = Math.max(e.last, h.at || 0);
      if (w > 0) { e.plays++; plays++; }
      credit(t, (ar, k) => { ar.long += long * k; ar.short += short * k; if (w > 0) { ar.plays++; if (days < 60) ar.days.add(Math.floor(days)); } else if (w < 0) ar.skips++; });
    }
    // titres passés tout de suite (moins de cinq secondes : absents de l'historique), oubliés après SKIP_DAYS jours
    const quick = new Map();
    for (const [s, x] of Object.entries(cache?.skips || {})) {
      const age = (now - x.at) / DAY_MS;
      if (age > SKIP_DAYS) continue;
      quick.set(s, x.n);
      const ar = artists.get(x.a), k = Math.pow(0.5, age / 20) * Math.min(3, x.n);
      if (ar) { ar.base -= 0.25 * k; ar.skips += x.n * 0.5; }
      skipped.set(x.a, (skipped.get(x.a) || 0) + k);
    }
    for (const id of likes) {
      const t = library.get(id);
      if (!t) continue;
      const e = entry(t);
      e.base += 3; e.liked = true;
      credit(t, (ar, k) => { ar.base += 3 * k; });
    }
    // titres gardés : un peu d'intérêt chacun, mais une grosse discothèque locale ne doit pas tout écraser
    const perArtist = new Map();
    for (const t of library.snapshot().tracks) {
      entry(t).base += 0.15;
      credit(t, (ar, k) => { ar.base += 0.15 * k; });
      const k = primaryKey(t);
      if (k) perArtist.set(k, (perArtist.get(k) || 0) + 1);
    }
    for (const [k, n] of perArtist) { const ar = artists.get(k); if (ar) ar.base += Math.log2(1 + n) * 0.8; }
    for (const e of tracks.values()) e.score = blend(e);
    // plusieurs jours différents : jusqu'à 80 % de plus
    for (const ar of artists.values()) { const s = blend(ar); ar.score = s > 0 ? s * (1 + 0.08 * Math.min(10, Math.max(0, ar.days.size - 1))) : s; }
    // artistes qui chantent ensemble
    for (const { t } of tracks.values()) {
      const ks = [...new Set(splitArtists(t).map((a) => normName(a.name)).filter(Boolean))];
      for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) {
        const k = ks[i] < ks[j] ? `${ks[i]}|${ks[j]}` : `${ks[j]}|${ks[i]}`;
        co.set(k, (co.get(k) || 0) + 1);
      }
    }
    for (const ar of artists.values()) if (ar.skips > ar.plays) skipped.set(ar.key, Math.max(skipped.get(ar.key) || 0, ar.skips - ar.plays));
    // artistes écartés des découvertes : score négatif, ou passés bien plus souvent qu'écoutés ; jamais ceux qu'il a choisis
    const d = declared(), chosen = new Set([...(d.artists || []), ...(d.follows || [])].map((a) => normName(a.name)));
    const avoid = new Set([...artists.values()].filter((a) => !chosen.has(a.key) && (a.score < 0 || (a.skips >= 3 && a.skips > a.plays * 1.5))).map((a) => a.key));
    for (const [k, n] of skipped) if (!artists.has(k) && n >= 2.5 && !chosen.has(k)) avoid.add(k);
    // « Pas intéressé » (menu d'un titre) : l'artiste, ou le titre, ne revient plus
    for (const k of Object.keys(cache?.no?.a || {})) avoid.add(k);
    // ce que l'utilisateur connaît déjà (titres passés compris) : écarté des découvertes
    const knownIds = new Set([...tracks.keys()]);
    const knownSongs = new Set([...tracks.values()].map((e) => songKey(e.t)));
    for (const s of Object.keys(cache?.no?.s || {})) knownSongs.add(s);
    const signal = history.length + likes.length * 3 + library.snapshot().tracks.length * 0.2;
    const liked = [...artists.values()].filter((a) => a.score > 0 && !avoid.has(a.key));
    return {
      empty: (signal < 1 || !liked.length) && !d.genres?.length && !chosen.size,
      artists: liked.sort((a, b) => b.score - a.score), plays, skipped: [...skipped], quick,
      tracks: [...tracks.values()].filter((e) => e.score > 0).sort((a, b) => b.score - a.score),
      co, avoid, knownIds, knownSongs,
    };
  }
  const isKnown = (p, t) => p.knownIds.has(t.id) || p.knownSongs.has(songKey(t));
  const unwanted = (p, t) => ODD.test(t.title) || (p.quick.get(songKey(t)) || 0) >= 2 || isKnown(p, t) || p.avoid.has(primaryKey(t)) || splitArtists(t).some((a) => cache?.no?.a?.[normName(a.name)]);
  const penalty = (p) => (t) => (p.quick.has(songKey(t)) ? 0.3 : 1);

  // ---- mémoire des suggestions déjà faites ----
  const daysSince = (d, day) => (d ? dayIndex(day) - dayIndex(d) : null);
  const tired = (ago) => (ago == null ? 1 : ago <= 1 ? 0.12 : ago <= 3 ? 0.35 : ago <= 6 ? 0.65 : 0.9);
  const keep = (map, day) => Object.fromEntries(Object.entries(map || {}).filter(([, d]) => dayIndex(d) > dayIndex(day) - MEMORY_DAYS));

  // ---- fiches des artistes utiles au calcul, puis goûts et propagation ----
  const ranked = (t) => [...t.artists.values()].sort((a, b) => b.w - a.w);
  async function survey(p, rng) {
    await graph.load();
    // ses artistes, du plus aimé au moins aimé ; certains n'existent pas au catalogue (fichiers locaux) : on descend plus bas
    const own = ranked(tasteOf(p, declared(), graph)).filter((a) => !graph.missing(a));
    for (let i = 0, found = 0; i < Math.min(own.length, 72) && found < 14; i += 18) {
      const got = await pool(own.slice(i, i + 18), 5, (a) => graph.get(a.name, a.id, { deep: true }));
      found += got.filter(Boolean).length;
      if (!got.some(Boolean) && !got.some((_, k) => graph.missing(own[i + k]))) break; // rien ne répond : hors ligne
    }
    const t = tasteOf(p, declared(), graph);
    // artistes nouveaux à regarder aujourd'hui : tirés au sort parmi les plus proches, en deux vagues (la deuxième part
    // de ce que la première a appris)
    for (const n of [24, 20]) {
      const far = [...spread(t, graph).values()].filter((e) => !t.artists.has(e.key) && !p.avoid.has(e.key) && !graph.peek(e.name, e.id)).sort((a, b) => b.act - a.act).slice(0, 80);
      await pool(sample(far, n, rng, (e) => e.act * e.act), 6, (e) => graph.get(e.name, e.id));
    }
    return { taste: t, act: spread(t, graph) };
  }

  // titres choisis : en version légère, et connus du catalogue (lecture, pochette, enregistrement)
  const ready = (list) => { const out = list.map((c) => light(c.t || c)); catalog.remember(out.filter(isStream)); return out; };
  const timed = async (...lists) => { await catalog.withDurations?.(lists.flat()).catch(() => {}); };

  // ---- 2. « Pour toi » et « À découvrir » ----
  async function computePicks(p, rng, day) {
    const { taste: t, act } = await survey(p, rng);
    const own = ranked(t).filter((a) => graph.has(a)).slice(0, 30);
    const fresh = [...act.values()].filter((e) => !t.artists.has(e.key) && !p.avoid.has(e.key) && graph.has(e)).sort((a, b) => b.act - a.act).slice(0, 110);
    const common = { taste: t, graph, act, unwanted: (x) => unwanted(p, x), penalty: penalty(p), rng };
    const shown = (x) => tired(daysSince(cache?.shown?.[songKey(x)], day));
    const known = rate({ ...common, artists: own, freshness: shown, perArtist: 5 }).map((c) => ({ ...c, family: 'known' }));
    const nova = rate({ ...common, artists: fresh, freshness: (x) => shown(x) * Math.max(0.2, tired(daysSince(cache?.met?.[primaryKey(x)], day))), perArtist: 3 })
      .filter((c) => !t.artists.has(primaryKey(c.t))).map((c) => ({ ...c, family: 'new' }));
    // titres aimés, plus écoutés depuis trois semaines
    const ago = Date.now() - 21 * DAY_MS;
    const back = sample(p.tracks.filter((e) => e.last && e.last < ago && (e.liked || e.plays >= 2)).slice(0, 60), 12, rng)
      .map((e) => ({ t: e.t, key: primaryKey(e.t), genres: new Map(), why: { back: true }, family: 'back', score: 0.6 * shown(e.t) }));
    const picks = pick([...known, ...nova.slice(0, 120), ...back], PICKS, { taste: t, per: 2, quotas: { known: 0.5, new: 0.38, back: 0.12 } });
    const taken = new Set(picks.filter((c) => c.family === 'new').map((c) => c.key));
    const discover = pick(nova.filter((c) => !taken.has(c.key)), DISCOVER, { taste: t, per: 1 });
    const whys = Object.fromEntries([...picks, ...discover].map((c) => [c.t.id, c.why]));
    return { picks: ready(picks), discover: ready(discover), whys, taste: t };
  }
  // ce que Waver a retenu des goûts, tel quel, pour l'afficher (« Comment Waver choisit »)
  const summary = (t) => ({
    genres: [...t.genres].slice(0, 8).map(([id, w]) => ({ id, w: Math.round(w * 100) / 100 })),
    artists: ranked(t).slice(0, 8).map((a) => ({ name: a.name, said: a.said })),
  });

  // ---- 3. Daily Mix ----
  async function computeMixes(p, rng, prev, day) {
    const t = tasteOf(p, declared(), graph);
    const top = ranked(t).filter((a) => a.raw >= 0.8 && !graph.missing(a)).slice(0, 18);
    const nodes = await pool(top, 4, (a) => graph.get(a.name, a.id, { deep: true }));
    const info = top.map((a, i) => ({ ...a, score: a.raw, id: nodes[i]?.id || a.id, node: nodes[i] })).filter((a) => a.node?.songs.length);
    const rows = await computeRows(p, t, info, rng, day);
    if (!info.length) return { mixes: [], rows };
    const sims = new Map();
    const sim = (A, B) => {
      const k = A.key < B.key ? `${A.key}|${B.key}` : `${B.key}|${A.key}`;
      if (!sims.has(k)) sims.set(k, alike(graph, A.node, B.node, p.co.get(k) || 0));
      return sims.get(k);
    };
    // regroupement glouton : l'artiste le plus écouté encore libre ouvre un mix et attire les plus proches,
    // les artistes que tu écoutes vraiment avant ceux qui ne sont qu'invités sur un de leurs titres
    // seul un artiste principal d'au moins un de tes titres ouvre un mix (un invité rejoint celui de son hôte)
    const leads = new Set([...p.tracks.map((e) => primaryKey(e.t)), ...info.filter((a) => a.said).map((a) => a.key)]);
    const used = new Set(), clusters = [];
    for (let i = 0; i < info.length && clusters.length < MAX_MIXES; i++) {
      if (used.has(i) || !leads.has(info[i].key)) continue;
      const c = [i];
      used.add(i);
      while (c.length < 5) {
        let best = -1, bestSim = 0;
        for (let j = 0; j < info.length; j++) {
          if (used.has(j)) continue;
          const weight = 0.55 + 0.45 * Math.min(1, info[j].score / (info[i].score || 1));
          const s = weight * c.reduce((acc, k) => acc + sim(info[k], info[j]), 0) / c.length;
          if (s > bestSim) { bestSim = s; best = j; }
        }
        if (best < 0 || bestSim < 0.6) break;
        c.push(best); used.add(best);
      }
      clusters.push(c.map((k) => info[k]));
    }
    // un artiste resté seul (mix pleins, ou plus de place pour un nouveau mix) rejoint le mix dont un membre
    // lui est vraiment proche : ses titres y entrent, au lieu de disparaître des Daily Mix
    for (let j = 0; j < info.length; j++) {
      if (used.has(j)) continue;
      let home = null, bestSim = 1;
      for (const c of clusters) {
        const s = Math.max(...c.map((a) => sim(a, info[j])));
        if (s >= bestSim) { bestSim = s; home = c; }
      }
      if (home) { home.push(info[j]); used.add(j); }
    }
    // chaque groupe retrouve le mix d'hier qui lui ressemble le plus (artistes en commun) : même numéro, même
    // pochette, contenu renouvelé. Les groupes nouveaux viennent après ; la numérotation reste continue.
    const prevOf = clusters.map(() => null), taken = new Set(), pairs = [];
    clusters.forEach((g, gi) => {
      const keys = new Set(g.map((a) => a.key));
      for (const m of prev) {
        const before = new Set(m.keys || []);
        const inter = [...keys].filter((k) => before.has(k)).length;
        if (inter) pairs.push({ gi, m, s: inter / (keys.size + before.size - inter) + (before.has(g[0].key) ? 0.5 : 0) });
      }
    });
    for (const { gi, m, s } of pairs.sort((a, b) => b.s - a.s)) {
      if (s < 0.2 || prevOf[gi] || taken.has(m)) continue;
      prevOf[gi] = m; taken.add(m);
    }
    const order = clusters.map((g, gi) => ({ g, prev: prevOf[gi] }))
      .sort((a, b) => (a.prev?.n ?? Infinity) - (b.prev?.n ?? Infinity));
    const mixes = [];
    for (const { g, prev: before } of order) {
      const mix = await buildMix(p, t, g, rng, new Set((before?.tracks || []).map((x) => x.id)));
      if (mix) mixes.push(mix);
    }
    return { mixes: mixes.map((m, i) => ({ ...m, n: i + 1, id: `mix${i + 1}`, day, tint: TINTS[i % TINTS.length] })), rows };
  }

  // ---- rubriques de l'accueil (avec les mix, une fois par jour) ----
  // « Parce que tu écoutes A » : trois artistes aimés, tirés au sort, d'autres que la veille ; « Nouveautés de tes
  // artistes » : leurs sorties de l'année, les artistes suivis d'abord.
  async function computeRows(p, t, info, rng, day) {
    const rows = [], used = new Set([...(cache?.picks || []), ...(cache?.discover || [])].map(songKey));
    const before = new Set(cache?.seeds || []), seeds = [];
    for (const s of sample(info.slice(0, 14), 14, rng, (a) => a.w * (before.has(a.key) ? 0.15 : 1))) {
      if (rows.length >= 3) break;
      const near = [...spread(t, graph, { from: { name: s.node.name, id: s.node.id, w: 1 } }).values()].filter((e) => e.key !== s.key && e.key !== s.node.key && !p.avoid.has(e.key)).sort((a, b) => b.act - a.act).slice(0, 26);
      await pool(sample(near, 14, rng, (e) => e.act).filter((e) => !graph.peek(e.name, e.id)), 5, (e) => graph.get(e.name, e.id));
      const list = rate({ taste: { ...t, artists: new Map() }, graph, act: new Map(near.map((e) => [e.key, e])), artists: near, unwanted: (x) => unwanted(p, x) || used.has(songKey(x)), penalty: penalty(p), freshness: (x) => tired(daysSince(cache?.shown?.[songKey(x)], day)), rng, perArtist: 2 });
      const tracks = ready(pick(list, ROW, { taste: t, per: 2 }));
      if (tracks.length < 6) continue;
      tracks.forEach((x) => used.add(songKey(x)));
      seeds.push(s.key);
      // choisi par l'utilisateur, mais pas encore écouté dans Waver : « Parce que tu aimes… »
      const heard = p.artists.some((a) => a.key === s.key && a.plays);
      rows.push({ kind: 'because', artist: s.node.name, artistId: s.node.id || '', ...(heard ? {} : { liked: true }), tracks });
    }
    const news = await freshReleases(t);
    if (news.length >= 4) rows.splice(1, 0, { kind: 'news', releases: news });
    if (cache) cache.seeds = seeds;
    return rows;
  }
  async function freshReleases(t) {
    const follows = new Set((declared().follows || []).map((a) => normName(a.name)));
    const who = ranked(t).filter((a) => !graph.missing(a)).sort((a, b) => follows.has(b.key) - follows.has(a.key) || b.w - a.w).slice(0, 26);
    const pages = await pool(who, 4, (a) => catalog.artist(a.name, a.id).catch(() => null));
    const year = new Date().getFullYear(), all = [];
    who.forEach((a, i) => {
      for (const r of [...(pages[i]?.singles || []), ...(pages[i]?.albums || [])]) {
        if (!r.browseId || !(+r.year >= year - 1)) continue;
        all.push({ ...r, artist: pages[i]?.name || a.name, y: +r.year, rank: i, imageUrl: r.image ? catalog.imageUrl(r.image) || '' : '' });
      }
    });
    // celles de l'année, sinon depuis l'an dernier ; deux au plus par artiste
    const thisYear = all.filter((r) => r.y >= year);
    const recent = (thisYear.length >= 6 ? thisYear : all).sort((x, y) => y.y - x.y || x.rank - y.rank);
    const releases = [], per = new Map(), seen = new Set();
    for (const { rank, ...r } of recent) {
      if (seen.has(r.browseId) || (per.get(rank) || 0) >= 2) continue;
      seen.add(r.browseId); per.set(rank, (per.get(rank) || 0) + 1); releases.push(r);
      if (releases.length >= 18) break;
    }
    return releases;
  }

  async function buildMix(p, t, group, rng, yesterday) {
    const keys = new Set(group.flatMap((a) => [a.key, a.node.key]));
    const mine = p.tracks.filter((e) => splitArtists(e.t).some((a) => keys.has(normName(a.name))));
    const taken = new Set(), songs = new Set();
    const take = (x) => {
      if (!x?.id || taken.has(x.id) || songs.has(songKey(x))) return false;
      taken.add(x.id); songs.add(songKey(x));
      return true;
    };
    const recent = Date.now() - DAY_MS;
    // titres connus : tirés au sort parmi les plus aimés ; ceux écoutés dans les dernières 24 h ou déjà dans le
    // mix d'hier sortent moins souvent, pour que le mix change vraiment d'un jour à l'autre
    const fresh = (e) => e.score * (e.last > recent ? 0.5 : 1) * (yesterday.has(e.t.id) ? 0.5 : 1);
    const familiar = sample(mine.slice(0, 50), 14, rng, fresh).map((e) => e.t).filter(take);
    // populaires du groupe : dans les premiers titres de chaque artiste, pas toujours les mêmes ; plus nombreux tant
    // que l'utilisateur a peu écouté ces artistes
    const tops = group.flatMap((a) => a.node.songs.slice(0, 14).map((x, i) => ({ t: x, w: (1 / (1 + i * 0.25)) * (yesterday.has(x.id) ? 0.4 : 1) })));
    const popular = sample(tops.filter((x) => !unwanted(p, x.t)), 40, rng, (x) => x.w).map((x) => x.t).filter(take).slice(0, Math.max(8, 20 - familiar.length));
    // découvertes : artistes voisins du groupe sur la carte, trois titres au plus chacun
    const near = new Map();
    for (const a of group) for (const e of spread(t, graph, { from: { name: a.node.name, id: a.node.id, w: 1 } }).values()) {
      if (keys.has(e.key) || p.avoid.has(e.key)) continue;
      const x = near.get(e.key);
      if (x) x.act += e.act; else near.set(e.key, { ...e });
    }
    const close = [...near.values()].sort((a, b) => b.act - a.act).slice(0, 40);
    const chosen = sample(close, 14, rng, (e) => e.act * (graph.peek(e.name, e.id) ? 1.2 : 1));
    await pool(chosen.filter((e) => !graph.peek(e.name, e.id)), 5, (e) => graph.get(e.name, e.id));
    const rated = rate({ taste: t, graph, act: near, artists: chosen, unwanted: (x) => unwanted(p, x), penalty: penalty(p), freshness: (x) => (yesterday.has(x.id) ? 0.3 : 1), rng, perArtist: 3 });
    const discovery = pick(rated, MIX_SIZE, { taste: t, per: 3 }).map((c) => c.t).filter(take);
    // assemblage : un connu, puis des découvertes et des populaires, en revenant régulièrement au connu
    const out = [], lists = { f: familiar, p: popular, d: discovery };
    const pattern = ['f', 'd', 'p', 'd', 'f', 'd', 'd', 'p'];
    for (let i = 0; out.length < MIX_SIZE && (lists.f.length || lists.p.length || lists.d.length); i++) {
      const want = pattern[i % pattern.length];
      const from = lists[want].length ? lists[want] : lists.d.length ? lists.d : lists.f.length ? lists.f : lists.p;
      out.push(from.shift());
    }
    // pas deux fois de suite le même artiste
    for (let i = 1; i < out.length; i++) {
      if (primaryKey(out[i]) !== primaryKey(out[i - 1])) continue;
      const j = out.findIndex((t, k) => k > i && primaryKey(t) !== primaryKey(out[i - 1]));
      if (j > 0) [out[i], out[j]] = [out[j], out[i]];
    }
    if (out.length < 12) return null;
    // artistes affichés : ceux du groupe (les plus écoutés d'abord), puis les plus présents dans le mix
    const count = new Map();
    for (const x of out) for (const a of splitArtists(x)) { const k = normName(a.name); if (!keys.has(k)) count.set(a.name, (count.get(a.name) || 0) + 1); }
    const sorted = [...group].sort((a, b) => b.score - a.score);
    const names = [...sorted.map((a) => a.node.name), ...[...count.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n)];
    const lead = group[0];
    return {
      artists: [...new Set(names)].slice(0, 6),
      keys: sorted.map((a) => a.key), // pour retrouver ce mix demain
      lead: { name: lead.node.name, browseId: lead.id || '' },
      image: lead.node.photo ? catalog.imageName(lead.node.photo) : out.find((x) => x.cover)?.cover || null,
      imageUrl: lead.node.photo || '',
      tracks: ready(out),
    };
  }

  // ---- 4. la file se termine : des titres proches du dernier, choisis par Waver ----
  async function next(seed, radio = []) {
    await load(); await graph.load();
    const p = profile(), lead = splitArtists(seed)[0];
    const out = (x) => ODD.test(x.title) || (p.quick.get(songKey(x)) || 0) >= 2 || p.avoid.has(primaryKey(x)) || !!cache?.no?.s?.[songKey(x)];
    const node = lead && await graph.get(lead.name, lead.id, { deep: true }).catch(() => null);
    if (!node) return radio.filter((x) => !out(x));
    const rng = seeded(`${seed.title}|${seed.artist}|${Date.now() >> 22}`), t = tasteOf(p, declared(), graph);
    const near = spread(t, graph, { from: { name: node.name, id: node.id, w: 1 } });
    // la radio du titre dit quels artistes sonnent comme ce titre-là : ils sont regardés en plus des voisins
    const heard = new Map();
    radio.forEach((x, i) => { const k = primaryKey(x); if (k) heard.set(k, Math.max(heard.get(k) || 0, 1 - i / 60)); });
    const close = [...near.values()].filter((e) => !p.avoid.has(e.key)).sort((a, b) => b.act - a.act).slice(0, 24);
    await pool(sample(close, 8, rng, (e) => e.act).filter((e) => !graph.peek(e.name, e.id)), 5, (e) => graph.get(e.name, e.id));
    const like = { genres: graph.genresOf(node), artists: new Map() }, same = songKey(seed), slow = penalty(p);
    const own = rate({ taste: like, graph, act: near, artists: [{ key: node.key, name: node.name, id: node.id }, ...close], unwanted: (x) => out(x) || songKey(x) === same, freshness: () => 1, penalty: slow, rng, perArtist: 5 })
      .map((c) => ({ ...c, score: c.score * (1 + 0.25 * (heard.get(c.key) || 0)) * (c.key === node.key ? 1.15 : 1) }));
    const extra = radio.filter((x) => !out(x) && songKey(x) !== same).map((x, i) => {
      const a = splitArtists(x)[0], k = primaryKey(x), n = a && graph.peek(a.name, a.id), gs = n ? graph.genresOf(n) : new Map();
      const closeness = Math.min(1, (near.get(k)?.act || 0) + 0.35), standing = 1 - i / Math.max(20, radio.length);
      return { t: x, key: k, genres: gs, score: (0.42 * closeness + 0.28 * genreFit(like, gs) + 0.22 * standing) * slow(x) * (0.9 + rng() * 0.2) };
    });
    return ready(pick([...own, ...extra].sort((a, b) => b.score - a.score).slice(0, 160), 40, { taste: like, per: 3 }));
  }

  // ---- 5. radio d'un artiste ----
  // ses voisins affichés (pochette, « Avec A, B, C… ») : les premiers de sa page, sans ceux que l'utilisateur a écartés
  const circle = (n, avoid) => (n?.rel || []).filter((r) => r.id && !avoid.has(normName(r.name))).slice(0, 3).map((r) => ({ name: r.name, id: r.id }));
  const radios = new Map(); // artiste → { day, salt, name, id, with, tracks }
  async function radio(name, id = '', again = false) {
    await load();
    const n = await graph.get(name, id, { deep: true }).catch(() => null);
    if (!n?.songs.length) return null;
    const day = today(), before = radios.get(n.key);
    if (before?.day === day && !again) return before;
    const salt = again && before ? before.salt + 1 : 0, rng = seeded(`${day}|radio|${n.key}|${salt}`);
    const p = profile(), t = tasteOf(p, declared(), graph), like = { genres: graph.genresOf(n), artists: new Map() };
    const act = spread(t, graph, { from: { name: n.name, id: n.id, w: 1 } }), self = { key: n.key, name: n.name, id: n.id };
    const close = [...act.values()].filter((e) => e.key !== n.key && !p.avoid.has(e.key)).sort((a, b) => b.act - a.act).slice(0, 30);
    const shownWith = circle(n, p.avoid), first = new Set(shownWith.map((r) => normName(r.name)));
    const go = [...close.filter((e) => first.has(e.key)), ...sample(close.filter((e) => !first.has(e.key)), 16, rng, (e) => e.act)];
    await pool(go.filter((e) => !graph.peek(e.name, e.id)), 6, (e) => graph.get(e.name, e.id));
    const out = (x) => ODD.test(x.title) || (p.quick.get(songKey(x)) || 0) >= 2 || !!cache?.no?.s?.[songKey(x)];
    const seen = new Set((again && before?.tracks || []).map(songKey));
    const common = { taste: like, graph, act, unwanted: out, freshness: (x) => (seen.has(songKey(x)) ? 0.4 : 1), penalty: penalty(p), rng };
    const songs = (who, per) => rate({ ...common, artists: who, perArtist: per });
    const own = pick(songs([self], 14), 9, { taste: like, per: 9 });
    own.sort((a, b) => b.parts.standing - a.parts.standing); // un de ses titres les plus connus ouvre la radio
    // les voisins affichés sont vraiment dans la radio : deux titres chacun, puis les autres
    const named = pick(songs(go.filter((e) => first.has(e.key)), 4), 6, { taste: like, per: 2 }), taken = new Set(named.map((c) => c.t.id));
    const rest = pick(songs(go, 5).filter((c) => !taken.has(c.t.id) && !(first.has(c.key) && c.parts.standing < 0.5)), 50 - own.length - named.length, { taste: like, per: 4 });
    const others = sample([...named, ...rest], 60, rng, (c) => c.score);
    // l'artiste ouvre sa radio, puis revient tous les cinq ou six titres
    const list = [], step = Math.max(3, Math.round((own.length + others.length) / Math.max(1, own.length)));
    while (own.length || others.length) list.push(own.length && (list.length % step === 0 || !others.length) ? own.shift() : others.shift());
    separate(list);
    const has = new Set(list.map((c) => c.key));
    const r = { day, salt, name: n.name, id: n.id, with: shownWith.filter((a) => has.has(normName(a.name))), tracks: ready(list) };
    if (r.tracks.length < 8) return null; // hors ligne : rien de gardé, on réessaiera
    await timed(r.tracks);
    radios.delete(n.key); radios.set(n.key, r);
    if (radios.size > 30) radios.delete(radios.keys().next().value);
    return r;
  }
  // radios proposées sur l'accueil : celles des artistes préférés déjà sur la carte
  function offered() {
    if (!cache || cache.cold) return [];
    const p = profile();
    return ranked(tasteOf(p, declared(), graph)).map((a) => graph.peek(a.name, a.id)).filter((n) => n?.id && n.songs.length && n.rel?.length >= 2)
      .slice(0, 10).map((n) => ({ name: n.name, id: n.id, with: circle(n, p.avoid) }));
  }

  // ---- calcul et cache ----
  const view = () => ({
    radios: offered(),
    day: cache?.day || '', cold: !!cache?.cold, picks: cache?.picks || [], discover: cache?.discover || [], whys: cache?.whys || {},
    mixes: cache?.mixes || [], rows: cache?.rows || [], taste: cache?.taste || null,
    pending: !!computing, mixesPending: mixesPending || (!!computing && !cache?.mixes?.length),
  });
  const emit = () => onUpdate?.(view());
  const save = () => writeJSON(file, cache).catch(() => {});
  const stale = (p) => !cache || cache.day !== today() || cache.mixesDay !== today() || (cache.cold && !p.empty) || (!cache.cold && p.empty)
    || (!cache.cold && !p.empty && !cache.rows) || (cache.tasteAt || 0) !== (declared().at || 0);

  function start({ picksOnly = false } = {}) {
    if (computing) return computing;
    computing = (async () => {
      const day = today(), tasteAt = declared().at || 0;
      const p = profile();
      const always = () => ({ no: cache?.no, skips: cache?.skips });
      if (p.empty) { cache = blank({ day, salt: 0, cold: true, mixesDay: day, rows: [], ...always(), shown: cache?.shown || {}, tasteAt, at: Date.now() }); return; }
      const salt = picksOnly && cache?.day === day ? (cache.salt || 0) + 1 : 0;
      const r = await computePicks(p, seeded(`${day}|${salt}|${tasteAt}`), day);
      await timed(r.picks, r.discover);
      const prev = cache && !cache.cold ? cache : null, ok = r.picks.length > 0;
      if (!ok) failedAt = Date.now(); // hors ligne : on garde les précédentes et on réessaiera
      const shown = keep(cache?.shown, day), met = keep(cache?.met, day);
      for (const x of [...r.picks, ...r.discover]) shown[songKey(x)] = day;
      for (const x of r.discover) met[primaryKey(x)] = day;
      const retuned = !!prev && (prev.tasteAt || 0) !== tasteAt; // goûts modifiés : les mix sont refaits aussi
      cache = {
        version: VERSION, salt, cold: false, ...always(), at: Date.now(), rows: prev?.rows, seeds: prev?.seeds, mixes: prev?.mixes || [], mixesDay: retuned ? '' : prev?.mixesDay || '',
        ...(ok ? { day, tasteAt, picks: r.picks, discover: r.discover, whys: r.whys, taste: summary(r.taste), shown, met }
          : { day: prev?.day || '', tasteAt: prev?.tasteAt || 0, picks: prev?.picks || [], discover: prev?.discover || [], whys: prev?.whys || {}, taste: prev?.taste || null, shown: cache?.shown || {}, met: cache?.met || {} }),
      };
      if (!ok || (cache.mixesDay === day && cache.mixes.length && cache.rows)) return;
      mixesPending = true;
      emit();
      const res = await computeMixes(p, seeded(`${day}|mix|${tasteAt}`), cache.mixes, day).catch((e) => { console.warn('[recommandations]', e); return null; });
      if (res) await timed(...res.mixes.map((m) => m.tracks), ...res.rows.map((x) => x.tracks || []));
      // aucun mix alors qu'il y en avait (hors ligne ?) : on garde ceux d'avant et on réessaiera plus tard
      if (res && (res.mixes.length || !cache.mixes.length)) Object.assign(cache, { mixes: res.mixes, mixesDay: day, rows: res.rows });
      else failedAt = Date.now();
      // genres des artistes écoutés que la table ne connaît pas : demandés doucement, ils serviront au prochain calcul
      const t = tasteOf(p, declared(), graph);
      (async () => { for (const a of ranked(t).slice(0, 24)) await graph.askGenre(graph.peek(a.name, a.id)); })().catch(() => {});
    })().catch((e) => { console.warn('[recommandations]', e); failedAt = Date.now(); }).finally(() => { computing = null; mixesPending = false; save(); emit(); });
    return computing;
  }

  // Nouveau jour : on refait tout, sans attendre que l'utilisateur rouvre l'accueil. Vérifié à minuit passé, au
  // réveil de l'ordinateur, et au moins toutes les trois heures (les minuteries dorment avec l'ordinateur).
  function refreshIfStale() {
    if (!cache || computing || Date.now() - failedAt < RETRY_MS) return;
    if (stale(profile())) start();
  }
  function arm() {
    clearTimeout(timer);
    const now = new Date(), midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 30);
    timer = setTimeout(() => { refreshIfStale(); arm(); }, Math.min(midnight - now, 3 * 3600_000));
    timer.unref?.();
  }

  // genres ou artistes préférés changés (accueil, réglages) : tout est refait, une seule fois si plusieurs changements
  // se suivent. Suivre un artiste compte dès le prochain calcul, sans changer la page sous les yeux.
  function tasteChanged(kind = 'set') {
    if (!loaded) return;
    clearTimeout(retaste);
    retaste = setTimeout(() => {
      if (computing) { computing.then(() => tasteChanged(kind)); return; }
      if (kind === 'set' || cache?.cold || !cache?.picks?.length) { failedAt = 0; start(); }
    }, 900);
    retaste.unref?.();
  }

  return {
    // Données du jour (ou de la veille pendant le calcul) ; le calcul se fait en tâche de fond et la mise à jour
    // est envoyée par onUpdate. `force` : nouvelles suggestions (« Pour toi », « À découvrir »).
    async get({ force = false } = {}) {
      await load();
      if (!timer) arm();
      const p = profile();
      if (force) start({ picksOnly: true });
      else if (stale(p) && Date.now() - failedAt > RETRY_MS) start();
      // premier calcul : on attend « Pour toi » (quelques secondes), les mix suivent
      if (!cache?.picks?.length && !cache?.cold && computing) await Promise.race([computing, new Promise((r) => { const t = setInterval(() => { if (cache?.picks?.length || !computing) { clearInterval(t); r(); } }, 150); })]);
      return view();
    },
    next,
    radio,
    tasteChanged,
    // titre passé tout de suite : il compte contre lui, un peu contre son artiste et ses genres
    async skip({ title = '', artist = '' } = {}) {
      await load();
      if (!title || !artist) return;
      cache ||= blank();
      const t = { title, artist }, s = songKey(t), all = (cache.skips ||= {});
      all[s] = { n: Math.min(9, (all[s]?.n || 0) + 1), at: Date.now(), a: primaryKey(t) };
      const list = Object.entries(all);
      if (list.length > 800) cache.skips = Object.fromEntries(list.sort((a, b) => b[1].at - a[1].at).slice(0, 600));
      save();
    },
    // « Pas intéressé » : un titre (whole = false) ou tout son artiste ne sera plus proposé ; retiré tout de suite des
    // suggestions, des rubriques et des mix du jour, et gardé sur disque avec les recommandations
    async dislike({ title = '', artist = '', whole = false } = {}) {
      await load();
      cache ||= blank();
      radios.clear();
      const no = (cache.no ||= { a: {}, s: {} }), t = { title, artist };
      const ak = primaryKey(t), sk = songKey(t);
      if (whole && ak) no.a[ak] = 1; else if (title) no.s[sk] = 1;
      const out = (x) => (whole ? primaryKey(x) === ak : songKey(x) === sk);
      cache.picks = (cache.picks || []).filter((x) => !out(x));
      cache.discover = (cache.discover || []).filter((x) => !out(x));
      cache.mixes = (cache.mixes || []).map((m) => ({ ...m, tracks: (m.tracks || []).filter((x) => !out(x)) }));
      if (cache.rows) cache.rows = cache.rows.map((r) => (r.tracks ? { ...r, tracks: r.tracks.filter((x) => !out(x)) } : r));
      save(); emit();
      return view();
    },
    // artistes proposés à l'accueil et dans les réglages : les références des genres choisis, à tour de rôle
    suggest(genreIds = [], max = 40) {
      const lists = genreIds.map((g) => GENRES.get(g)?.artists || []).filter((l) => l.length), out = new Map();
      const base = lists.length ? lists : ['pop', 'rap', 'rock', 'rnb', 'electronic', 'rap-fr'].map((g) => GENRES.get(g).artists);
      for (let i = 0; i < 24 && out.size < max; i++) for (const l of base) if (l[i] && out.size < max) out.set(l[i].id, { name: l[i].name, id: l[i].id });
      return [...out.values()];
    },
    // l'ordinateur sort de veille, ou l'application revient au premier plan : la date a peut-être changé
    wake() { if (loaded) { refreshIfStale(); arm(); } },
  };
}
