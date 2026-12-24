// Paroles — correspondance entre le titre écouté et les résultats d'une source.
// Jamais « le premier résultat » : chaque candidat reçoit un score de confiance (titre, artistes, durée) ;
// en dessous du seuil → no_match, deux morceaux DIFFÉRENTS trop proches → ambiguous_match. Dans le doute,
// pas de paroles plutôt que de mauvaises paroles.

/** Pondérations et seuils : réglables (createNetEaseProvider({ match })). */
export const DEFAULT_MATCH = Object.freeze({
  weights: { title: 0.45, artist: 0.35, duration: 0.2 },
  accept: 0.72,           // score minimal pour accepter
  ambiguityGap: 0.04,     // deux morceaux différents à moins de 0,04 l'un de l'autre → ambigu
  maxDurationDiffMs: 25000, // au-delà : autre enregistrement (live, version longue…), rejeté
});

// minuscules, sans accents ni ponctuation ; NFKC d'abord (pleine chasse → normale), lettres de toutes les écritures
export const norm = (s) => String(s || '').normalize('NFKC').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// versions d'un même titre : à comparer, pas à effacer
const VARIANTS = [
  ['remix', /\b(?:remix|rmx|bootleg|flip|vip mix)\b|混音/i],
  ['live', /\b(?:live|en direct|concert)\b|现场|現場/i],
  ['acoustic', /\b(?:acoustic|acoustique|unplugged)\b|原声吉他/i],
  ['instrumental', /\b(?:instrumental|instru|karaoke|off vocal|backing track)\b|伴奏|纯音乐|純音樂/i],
  ['sped', /\b(?:sped up|speed up|nightcore)\b|加速/i],
  ['slowed', /\b(?:slowed|reverb)\b|降速/i],
  ['cover', /\b(?:cover|reprise)\b|翻唱|翻自/i],
  ['demo', /\bdemo\b/i],
];
export const variantsOf = (title) => new Set(VARIANTS.filter(([, re]) => re.test(String(title || ''))).map(([k]) => k));

// « Titre (feat. X) [Remastered 2011] - Radio Edit » → « titre »
export function baseTitle(t) {
  const s = String(t || '')
    .replace(/\s*[([（【][^)\]）】]*[)\]）】]/g, ' ')
    .replace(/\s+[-–—]\s+.*(?:remaster|version|edit|mix|live|mono|stereo|remix|from|bonus).*$/i, '')
    .replace(/\s+(?:feat\.?|ft\.?|featuring|avec|with|w\/)\s+.+$/i, '');
  return norm(s) || norm(t);
}

// « A x B & C, D feat. E » / « A / B » → [A, B, C, D, E]
export function splitArtists(a) {
  if (Array.isArray(a)) return a.map((x) => String(x || '').trim()).filter(Boolean);
  return String(a || '').split(/\s*(?:,|&|;|\/|\+|、|，|\s[xX×]\s|\bfeat\.?\s|\bft\.?\s|\bfeaturing\s|\bwith\s|\bet\s|\band\s|\bvs\.?\s)\s*/)
    .map((s) => s.trim()).filter(Boolean);
}

const tokens = (s) => new Set(norm(s).split(' ').filter(Boolean));
function dice(a, b) {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const x of A) if (B.has(x)) n++;
  return (2 * n) / (A.size + B.size);
}

/** 0…1 ; 0 = autre morceau. Les alias / titres traduits de la source comptent aussi. */
export function titleScore(wantTitle, cand) {
  const w = baseTitle(wantTitle);
  let best = 0;
  for (const name of [cand.title, ...(cand.aliases || [])]) {
    const c = baseTitle(name);
    if (!c || !w) continue;
    let s;
    // identique au caractère près = 100 % ; même titre écrit autrement (casse, accents, « - Remastered ») un peu moins
    if (c === w) s = String(name).trim() === String(wantTitle).trim() ? 1 : norm(name) === norm(wantTitle) ? 0.99 : 0.96;
    // contenu en mots entiers seulement : « night drive » n'est pas dans « midnight driver »
    else if (Math.min(c.length, w.length) > 3 && (` ${c} `.includes(` ${w} `) || ` ${w} `.includes(` ${c} `))) s = 0.85;
    else { const d = dice(c, w); s = d >= 0.5 ? d * 0.8 : 0; }
    best = Math.max(best, s);
  }
  if (!best) return 0;
  // versions : un live, un remix, un instrumental… ne sont pas l'original (le remaster, si)
  const vw = variantsOf(wantTitle), vc = new Set([...variantsOf(cand.title), ...(cand.aliases || []).flatMap((a) => [...variantsOf(a)])]);
  if (vc.has('instrumental') && !vw.has('instrumental')) return 0; // pas de paroles à afficher
  // une autre version n'a pas le même minutage (ni toujours les mêmes paroles) : jamais acceptée à la place
  // (relevé en réel : l'original demandé avec une durée fausse tombait sur un remix de même durée)
  const same = vw.size === vc.size && [...vw].every((v) => vc.has(v));
  return same ? best : 0;
}

/** 0…1, ou null si l'artiste recherché est inconnu (le critère ne compte alors pas). */
export function artistScore(wantArtists, candArtists) {
  const want = wantArtists.map(norm).filter(Boolean), cand = candArtists.map(norm).filter(Boolean);
  if (!want.length) return null;
  if (!cand.length) return 0;
  const hit = (a) => cand.some((c) => c === a || (Math.min(a.length, c.length) >= 3 && (c.includes(a) || a.includes(c))));
  const found = want.filter(hit).length;
  if (!found) return 0;
  // l'artiste principal présent suffit pour une collaboration présentée différemment
  return Math.max(found / want.length, hit(want[0]) ? 0.8 : 0.5);
}

/** 0…1, ou null si une des durées manque. */
export function durationScore(wantMs, candMs) {
  if (!wantMs || !candMs) return null;
  // courbe continue (plus de paliers) : 0,4 s d'écart ≈ 0,99 ; 1,5 s ≈ 0,93 ; 3 s ≈ 0,84 ; 6 s ≈ 0,59 ; 10 s ≈ 0,21 ; 12 s et plus = 0
  const d = Math.abs(wantMs - candMs) / 12000;
  return d >= 1 ? 0 : +(1 - d ** 1.3).toFixed(4);
}

/** Score combiné (pondérations renormalisées sur les critères connus), ou -1 si rejeté d'office. */
export function scoreCandidate(want, cand, cfg = DEFAULT_MATCH) {
  const t = titleScore(want.title, cand);
  if (!t) return { score: -1, parts: { title: 0 } };
  const a = artistScore(want.artists?.length ? want.artists : splitArtists(want.artist), cand.artists || []);
  const d = durationScore(want.durationMs, cand.durationMs);
  if (want.durationMs && cand.durationMs && Math.abs(want.durationMs - cand.durationMs) > cfg.maxDurationDiffMs) return { score: -1, parts: { title: t, artist: a, duration: 0 } };
  // aucun artiste en commun : seulement si titre identique ET durée à 2 s près (nom écrit autrement, autre alphabet)
  if (a === 0 && !(t >= 0.96 && want.durationMs && cand.durationMs && Math.abs(want.durationMs - cand.durationMs) <= 2000)) return { score: -1, parts: { title: t, artist: 0, duration: d } };
  const w = cfg.weights;
  let sum = w.title * t, total = w.title;
  if (a != null) { sum += w.artist * a; total += w.artist; }
  if (d != null) { sum += w.duration * d; total += w.duration; }
  return { score: +(sum / total).toFixed(4), parts: { title: t, artist: a, duration: d } };
}

// même morceau publié plusieurs fois (single, album, compilation : durées un peu différentes) : pas une ambiguïté.
// Il n'y a doute que si deux morceaux DIFFÉRENTS (autre titre ou aucun artiste en commun) sont aussi probables.
const sameSong = (x, y) => baseTitle(x.title) === baseTitle(y.title) && artistScore(x.artists || [], y.artists || []) > 0;

/**
 * @returns {{ status: 'match'|'ambiguous_match'|'no_match', best?: any, score?: number, alternatives: any[] }}
 */
export function pickBest(want, candidates, cfg = DEFAULT_MATCH) {
  const scored = candidates.map((c) => ({ cand: c, ...scoreCandidate(want, c, cfg) }))
    .filter((x) => x.score >= 0).sort((a, b) => b.score - a.score);
  const alternatives = scored.slice(0, 5).map((x) => ({ ...x.cand, score: x.score }));
  const top = scored[0];
  if (!top || top.score < cfg.accept) return { status: 'no_match', alternatives };
  const rival = scored.find((x) => x !== top && x.score >= cfg.accept && top.score - x.score < cfg.ambiguityGap && !sameSong(top.cand, x.cand));
  if (rival) return { status: 'ambiguous_match', best: top.cand, score: top.score, alternatives };
  return { status: 'match', best: top.cand, score: top.score, alternatives };
}
