// Sorties d'un artiste : leur genre (album, single, EP, compilation) et leur ordre de popularité.
// La popularité ne vient pas d'un chiffre inventé : c'est la place des titres de chaque sortie dans la liste « Tous les
// titres » de l'artiste, que YouTube Music classe du plus écouté au moins écouté.
import { norm } from '../core/dom.js';

const key = (s) => norm(s).replace(/\s*[([](?:feat|ft|avec|with)\.?\s[^)\]]*[)\]]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// « Compilation » n'est pas indiqué par le catalogue : seuls les titres qui le disent sont rangés là
const COMPILATION = /\bgreatest hits\b|\bbest of\b|\bvery best\b|\banthology\b|\bthe essential\b|\bessentials\b|\b(?:complete|ultimate|definitive|singles|platinum|gold) collection\b|\bcompilation\b|\bretrospective\b|\brarities\b|\bb[- ]sides\b|\bthe singles\b|\bles plus grands succ[eè]s\b/i;

/** kind d'une sortie ; from : la rubrique d'où elle vient (albums | singles) */
export function releaseKind(r, from) {
  const type = norm(r.type).trim();
  if (/^(ep|мини-альбом)$/.test(type)) return 'ep';
  if (/^(single|сингл)$/.test(type) || (from === 'singles' && !/^(album|альбом)$/.test(type))) return 'single';
  return COMPILATION.test(r.title) ? 'compilation' : 'album';
}

/** albums et singles → une liste sans doublon, chaque sortie avec son kind */
export function allReleases(albums = [], singles = []) {
  const seen = new Set(), out = [];
  for (const [from, list] of [['albums', albums], ['singles', singles]]) for (const r of list) {
    if (seen.has(r.browseId)) continue;
    seen.add(r.browseId);
    out.push({ ...r, kind: releaseKind(r, from) });
  }
  return out;
}

const byDate = (a, b) => (+b.year || 0) - (+a.year || 0);
/** les plus populaires d'abord : le meilleur rang de leurs titres, puis le nombre de titres classés ; le reste par date */
export function byPopularity(list, songs = []) {
  const ids = new Map(), titles = new Map();
  const add = (map, k, i) => { if (!k) return; const e = map.get(k) || { best: i, n: 0 }; e.n++; map.set(k, e); };
  songs.forEach((t, i) => { add(ids, t.albumId, i); if (t.album) add(titles, key(t.album), i); });
  const rank = new Map(list.map((r) => [r, ids.get(r.browseId) || titles.get(key(r.title)) || null]));
  return [...list].sort((a, b) => {
    const x = rank.get(a), y = rank.get(b);
    if (!x || !y) return (x ? -1 : 0) + (y ? 1 : 0) || byDate(a, b);
    return x.best - y.best || y.n - x.n || byDate(a, b);
  });
}
export const byYear = (list) => [...list].sort(byDate);
