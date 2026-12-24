// Choix du bon morceau parmi les résultats d'une recherche, pour les imports de playlists : « titre + artiste » (et la
// durée, si la liste la donne) contre ce que YouTube Music propose. Mieux vaut dire « introuvable » que ranger un autre
// morceau à la place : le premier résultat n'est plus pris les yeux fermés.
const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/(?<![\p{L}\p{N}])(?:\p{L}\.){2,}\p{L}?(?![\p{L}\p{N}])/gu, (m) => m.replace(/\./g, '')) // « Y.M.C.A. » = « YMCA »
  .replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// sans ce qui varie d'un service à l'autre : « (feat. X) », « - 2011 Remaster », « [Explicit] », « - Radio Edit »
const bare = (s) => plain(String(s || '').replace(/\s*[([][^)\]]*(?:feat|ft\.|featuring|with|avec|remaster|explicit|deluxe|bonus|version originale|from )[^)\]]*[)\]]/gi, '')
  .replace(/\s+(?:feat\.?|ft\.?|featuring)\s.*$/i, '').replace(/\s+-\s+(?:.*remaster.*|radio edit|single version|album version|original mix|from .*|bande originale.*)$/i, ''));
const words = (s) => new Set(s.split(' ').filter(Boolean));
const share = (a, b) => { const A = words(a), B = words(b); if (!A.size || !B.size) return 0; let n = 0; for (const w of A) if (B.has(w)) n++; return n / Math.max(A.size, B.size); };
// autre version du morceau : gardée seulement si c'est elle qui est demandée
const VARIANTS = /\b(live|remix|karaoke|instrumental|acoustic|acoustique|cover|sped up|slowed|nightcore|reverb|8d|demo|unplugged|a cappella|acapella|tribute|lofi|lo fi)\b/g;
const variants = (s) => new Set(plain(s).match(VARIANTS) || []);
const latin = (s) => /[a-z0-9]/.test(s);

export function scoreSong(hit, want) {
  const t1 = bare(hit.title), t2 = bare(want.title);
  let title = t1 && t1 === t2 ? 1 : Math.max(share(t1, t2), t1 && t2 && t1.length > 3 && t2.length > 3 && (t1.startsWith(`${t2} `) || t2.startsWith(`${t1} `)) ? 0.8 : 0);
  const names = plain([hit.artist, ...(hit.artists || []).map((a) => a?.name)].join(' ')), who = plain(want.artist);
  const artist = !who ? 0.5 : names.includes(who) || (names && who.includes(plain(hit.artist))) ? 1 : share(names, who);
  // écritures différentes (titre japonais contre romaji) : l'artiste et la durée tranchent
  const gap = want.duration && hit.duration ? Math.abs(want.duration - hit.duration) : null;
  if (!title && who && artist === 1 && (latin(t1) !== latin(t2) || (gap != null && gap <= 2))) title = 0.5;
  if (title < 0.5 || (who && artist < 0.34 && title < 1)) return 0;
  if (who && artist < 0.34 && !(gap != null && gap <= 3)) return 0; // même titre, autre artiste
  let s = title * 2 + artist * 1.5;
  if (gap != null) s += gap <= 3 ? 1 : gap <= 8 ? 0.5 : gap > 45 ? -1 : 0;
  // reprise à l'identique par un groupe « hommage » ou un karaoké, rangée sous un nom qui contient celui de l'artiste
  if (/\b(?:tribute|karaoke|cover band|made famous)\b/.test(names) && !/\b(?:tribute|karaoke|cover band)\b/.test(who)) return 0;
  const a = variants(hit.title), b = variants(want.title);
  for (const v of a) if (!b.has(v)) s -= 1.2;
  for (const v of b) if (!a.has(v)) s -= 0.6;
  return Math.max(0, s);
}
/** le meilleur résultat, ou null si aucun n'est ce morceau */
export function pickSong(hits, want) {
  let best = null, top = 0;
  hits.forEach((h, i) => { const s = scoreSong(h, want) - i * 0.04; if (s > top) { top = s; best = h; } }); // à égalité, l'ordre de la recherche
  return best;
}
