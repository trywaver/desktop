// Waver — recherche de paroles, dans toutes les langues (repris de Waver 1.x).
// 1) LRCLIB (paroles synchronisées) : plusieurs tentatives, du plus précis au plus large, avec un score
//    pour choisir la bonne version (titre, artiste, durée).
// 2) YouTube Music (paroles non synchronisées, très large catalogue international) en secours.

// minuscules, sans accents ni ponctuation — garde les lettres de toutes les écritures (cyrillique, arabe, japonais…)
export const norm = (s) => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// « Titre (Remix) [Clip] feat. X » → « Titre » ; garde « Remix »/« Live » etc. pour une 2e tentative
export function cleanTitle(t) {
  return String(t || '')
    .replace(/\s*[([](?:feat|ft|with|avec|prod|official|lyrics?|paroles|audio|video|vid[ée]o|clip|visuali[sz]er|explicit|hd|4k)[^)\]]*[)\]]/gi, '')
    .replace(/\s+(?:feat\.?|ft\.?|featuring|avec|w\/)\s+.+$/i, '')
    .replace(/\s*[([][^)\]]*[)\]]\s*$/g, '')
    .replace(/\s{2,}/g, ' ').trim() || String(t || '').trim();
}
// « A x B & C, D feat. E » → [A, B, C, D, E]
export function splitArtists(a) {
  return String(a || '').split(/\s*(?:,|&|;|\/|\+|\s[xX×]\s|\bfeat\.?\s|\bft\.?\s|\bfeaturing\s|\bet\s|\band\s|\bvs\.?\s)\s*/)
    .map((s) => s.trim()).filter(Boolean);
}

function score(cand, want) {
  const ct = norm(cand.trackName || cand.name), ca = norm(cand.artistName);
  const wt = norm(want.title), wa = want.artists.map(norm);
  const titleOk = ct === wt || (wt.length > 3 && (ct.startsWith(wt) || wt.startsWith(ct)));
  const titleNear = titleOk || (wt.length > 3 && (ct.includes(wt) || wt.includes(ct)));
  const artistOk = wa.some((a) => a && (ca.includes(a) || a.includes(ca)));
  const dd = want.duration && cand.duration ? Math.abs(cand.duration - want.duration) : null;
  if (!titleNear && !(artistOk && dd != null && dd <= 2)) return -1; // pas le même morceau
  let s = 0;
  if (titleOk) s += 4; else if (titleNear) s += 2;
  if (artistOk) s += 4;
  if (dd != null) s += dd <= 2 ? 4 : dd <= 6 ? 2 : dd > 20 ? -4 : 0;
  if (cand.syncedLyrics) s += 3;
  // à correspondance égale, la version minutée mot par mot (LRC enrichi) passe devant
  if (/<\d+:\d+/.test(cand.syncedLyrics || '')) s += 1;
  if (cand.instrumental) s -= 6;
  return s;
}
const matchOf = (c) => ({ title: c.trackName || c.name || '', artist: c.artistName || '', durationMs: c.duration ? Math.round(c.duration * 1000) : undefined });
const pickLyrics = (c, source) => (c?.syncedLyrics ? { text: c.syncedLyrics, source, synced: true, match: matchOf(c) }
  : c?.plainLyrics ? { text: c.plainLyrics, source, synced: false, match: matchOf(c) } : null);

export function createLyricsFinder({ getJson, ytm }) {
  const cache = new Map(); // clé → { at, value }

  async function lrclib(want) {
    const base = 'https://lrclib.net/api/';
    const tries = [];
    const main = want.artists[0] || want.artist;
    // 1. correspondance exacte (titre + artiste + durée)
    if (want.duration) {
      for (const [title, artist] of [[want.rawTitle, want.artist], [want.title, main]]) {
        const q = new URLSearchParams({ track_name: title, artist_name: artist, duration: String(Math.round(want.duration)) });
        tries.push(() => getJson(base + 'get?' + q).then((c) => (c && !c.statusCode ? [c] : [])));
      }
    }
    // 2. recherches de plus en plus larges
    tries.push(() => getJson(base + 'search?' + new URLSearchParams({ track_name: want.title, artist_name: main })));
    tries.push(() => getJson(base + 'search?' + new URLSearchParams({ q: `${want.title} ${main}` })));
    tries.push(() => getJson(base + 'search?' + new URLSearchParams({ track_name: want.title })));
    let best = null, bestScore = -1;
    for (const t of tries) {
      let list;
      try { list = await t(); } catch { continue; }
      for (const c of Array.isArray(list) ? list.slice(0, 30) : []) {
        if (!c?.syncedLyrics && !c?.plainLyrics) continue;
        const s = score(c, want);
        if (s > bestScore) { best = c; bestScore = s; }
      }
      // version synchronisée et sûre : inutile de chercher plus loin
      if (best?.syncedLyrics && bestScore >= 9) break;
    }
    return bestScore >= 4 ? pickLyrics(best, 'lrclib') : null;
  }

  async function youtubeMusic(want) {
    if (!ytm?.lyrics) return null;
    let vid = want.videoId;
    if (!vid && ytm.searchSongs) {
      try {
        const hits = await ytm.searchSongs(`${want.title} ${want.artists[0] || want.artist}`, 5);
        const hit = hits.find((h) => score({ trackName: h.title, artistName: h.artist, duration: h.duration }, want) >= 4);
        vid = hit?.id || null;
      } catch { /* rien */ }
    }
    if (!vid) return null;
    try { return await ytm.lyrics(vid); } catch { return null; }
  }

  // t = { title, artist, duration?, videoId? }
  async function find(t) {
    const key = norm(t.artist) + '\u0001' + norm(t.title);
    const hit = cache.get(key);
    // trouvé : gardé pour la session ; introuvable : on réessaiera dans 10 min (réseau, nouvelles paroles…)
    if (hit && (hit.value || Date.now() - hit.at < 10 * 60_000)) return hit.value;
    const want = {
      rawTitle: String(t.title || ''), title: cleanTitle(t.title), artist: String(t.artist || ''),
      artists: splitArtists(t.artist), duration: Number(t.duration) || 0, videoId: t.videoId || null,
    };
    let value = null;
    try { value = await lrclib(want); } catch { /* hors ligne */ }
    // pas de version synchronisée sur LRCLIB : YouTube Music a souvent le texte, dans la langue d'origine
    if (!value || !value.text.includes('[')) {
      const y = await youtubeMusic(want);
      if (y && !value) value = y;
    }
    cache.set(key, { at: Date.now(), value });
    if (cache.size > 300) cache.delete(cache.keys().next().value);
    return value;
  }
  return { find };
}

// Deux fiches désignent-elles le même morceau ? (titre proche + un artiste en commun + durée cohérente)
export function sameSong(a, b) {
  const ta = norm(cleanTitle(a.title)), tb = norm(cleanTitle(b.title));
  if (!ta || !tb) return false;
  const titleOk = ta === tb || (Math.min(ta.length, tb.length) > 3 && (ta.startsWith(tb) || tb.startsWith(ta)));
  if (!titleOk) return false;
  const aa = splitArtists(a.artist).map(norm), ab = splitArtists(b.artist).map(norm);
  const artistOk = aa.some((x) => x && ab.some((y) => y && (x.includes(y) || y.includes(x))));
  if (!artistOk) return false;
  // un clip peut avoir une intro : on tolère 25 s d'écart
  return !(a.duration && b.duration && Math.abs(a.duration - b.duration) > 25);
}

// Provider pour le LyricsService : { id, find({ title, artist, duration, videoId }) }
export function createLyricsFinderProvider({ fetch, userAgent, youtube }) {
  const headers = { 'User-Agent': userAgent };
  const getJson = async (url) => {
    const r = await fetch(url, { headers });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`LRCLIB HTTP ${r.status}`);
    return r.json();
  };
  const ytm = youtube?.lyricsFor ? { lyrics: youtube.lyricsFor, searchSongs: youtube.songsFor } : null;
  const finder = createLyricsFinder({ getJson, ytm });
  return { id: 'lyrics-finder', find: (t) => finder.find(t) };
}
