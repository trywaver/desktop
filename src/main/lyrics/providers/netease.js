// Paroles — provider NetEase Cloud Music (网易云音乐).
// Endpoints publics, sans compte ni clé, appelés en direct depuis le processus principal (pas de CORS) avec
// l'identité honnête de Waver (User-Agent) — vérifiés le 14/12/2026 :
//   POST https://music.163.com/api/cloudsearch/pc       s, type=1, limit, offset  → result.songs[] (JSON en clair)
//   GET  https://music.163.com/api/song/lyric/v1?id=…&cp=false&lv=0&kv=0&tv=0&rv=0&yv=0&ytv=0&yrv=0
//        → lrc (LRC, lignes), yrc (mot à mot / syllabe), tlyric / ytlrc (traductions), romalrc, nolyric, uncollected
// Écarté : GET /api/search/get/web, dont la réponse est chiffrée (la déchiffrer serait contourner une protection).
// Aucun chiffrement weapi/eapi, aucun cookie, aucune contrefaçon de navigateur.
import { ERR, LyricsError } from '../types.js';
import { parseLrc, parseYrc, respace, syncLevelOf, toLrc, flatWords, isCredit } from '../parsers.js';
import { pickBest, splitArtists, DEFAULT_MATCH } from '../matcher.js';

const BASE = 'https://music.163.com';
// codes renvoyés dans le JSON (HTTP 200) : -460 / -462 « Cheating » = trop de requêtes
const RATE_CODES = new Set([-460, -462, 405, 406, 429]);
const AUTH_CODES = new Set([301, -301, 401, 403]);
const PLACEHOLDER = /^\s*(?:暂无歌词|暫無歌詞|纯音乐[，,]?\s*请欣赏|純音樂[，,]?\s*請欣賞|此歌曲为没有填词的纯音乐)/;

export function createNetEaseProvider({ fetch, userAgent, timeoutMs = 8000, retries = 1, cooldownMs = 60_000, match = DEFAULT_MATCH, now = () => Date.now() }) {
  const id = 'netease';
  const headers = { 'User-Agent': userAgent || 'Waver', Referer: BASE + '/' };
  let blockedUntil = 0;
  const searchCache = new Map(); // requête → { at, songs } (métadonnées, 1 h, en mémoire)

  const fail = (code, msg, extra = {}) => new LyricsError(code, `NetEase : ${msg}`, { provider: id, ...extra });

  async function request(path, { method = 'GET', body, signal } = {}) {
    if (now() < blockedUntil) throw fail(ERR.RATE_LIMITED, 'trop de requêtes, pause en cours');
    for (let attempt = 0; ; attempt++) {
      const timeout = AbortSignal.timeout(timeoutMs);
      const sig = signal ? AbortSignal.any([signal, timeout]) : timeout;
      let res, json;
      try {
        res = await fetch(BASE + path, {
          method, signal: sig, body,
          headers: body ? { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' } : headers,
        });
      } catch (e) {
        if (signal?.aborted) throw fail(ERR.ABORTED, 'requête annulée');
        const err = fail(ERR.NETWORK_ERROR, timeout.aborted ? 'délai dépassé' : String(e?.message || e), { retryable: true });
        if (attempt < retries) { await new Promise((r) => setTimeout(r, 400 * (attempt + 1))); continue; }
        throw err;
      }
      if (res.status === 429) { blockedUntil = now() + cooldownMs; throw fail(ERR.RATE_LIMITED, 'HTTP 429'); }
      if (res.status === 401 || res.status === 403) throw fail(ERR.AUTH_REQUIRED, `HTTP ${res.status}`);
      if (res.status >= 500) {
        if (attempt < retries) { await new Promise((r) => setTimeout(r, 400 * (attempt + 1))); continue; }
        throw fail(ERR.PROVIDER_UNAVAILABLE, `HTTP ${res.status}`, { retryable: true });
      }
      if (!res.ok) throw fail(ERR.PROVIDER_UNAVAILABLE, `HTTP ${res.status}`);
      try { json = await res.json(); } catch { throw fail(ERR.PARSING_ERROR, 'réponse illisible (JSON attendu)'); }
      if (!json || typeof json !== 'object') throw fail(ERR.UNSUPPORTED_FORMAT, 'réponse inattendue');
      const code = Number(json.code);
      if (RATE_CODES.has(code)) { blockedUntil = now() + cooldownMs; throw fail(ERR.RATE_LIMITED, `code ${code}`); }
      if (AUTH_CODES.has(code)) throw fail(ERR.AUTH_REQUIRED, `code ${code}`);
      if (code !== 200) throw fail(ERR.PROVIDER_UNAVAILABLE, `code ${json.code}`);
      return json;
    }
  }

  /** Recherche → candidats normalisés. */
  async function search(query, signal) {
    const hit = searchCache.get(query);
    if (hit && now() - hit.at < 3600_000) return hit.songs;
    const json = await request('/api/cloudsearch/pc', { method: 'POST', body: new URLSearchParams({ s: query, type: '1', limit: '20', offset: '0' }), signal });
    const songs = (json.result?.songs || []).map((s) => ({
      id: s.id,
      title: String(s.name || ''),
      artists: (s.ar || s.artists || []).map((a) => String(a?.name || '')).filter(Boolean),
      // alias et titres traduits : un même morceau peut être référencé en chinois et en anglais
      aliases: [...(s.alia || s.alias || []), ...(s.tns || s.transNames || [])].map(String).filter(Boolean),
      album: s.al?.name || s.album?.name || '',
      durationMs: Number(s.dt || s.duration) || undefined,
    })).filter((s) => s.id && s.title);
    searchCache.set(query, { at: now(), songs });
    if (searchCache.size > 200) searchCache.delete(searchCache.keys().next().value);
    return songs;
  }

  const lyricsOf = (songId, signal) => request(`/api/song/lyric/v1?id=${encodeURIComponent(songId)}&cp=false&lv=0&kv=0&tv=0&rv=0&yv=0&ytv=0&yrv=0`, { signal });

  /** Réponse brute de NetEase → résultat normalisé (ou erreur LYRICS_NOT_AVAILABLE). */
  function toResult(raw, cand, confidence) {
    if (raw.nolyric) throw fail(ERR.LYRICS_NOT_AVAILABLE, 'morceau instrumental', { detail: 'instrumental' });
    const lrc = raw.lrc?.lyric || '', yrc = raw.yrc?.lyric || '';
    if (raw.uncollected || (!lrc.trim() && !yrc.trim())) throw fail(ERR.LYRICS_NOT_AVAILABLE, 'pas de paroles');
    let lines = [], format = 'lrc', content = lrc;
    if (yrc.trim()) {
      try { lines = respace(parseYrc(yrc), lrc.trim() ? parseLrc(lrc).lines : []); format = 'yrc'; content = yrc; } catch { lines = []; }
    }
    if (lines.filter((l) => l.words?.length).length < 3) { // YRC absent ou trop pauvre : on garde le LRC
      const parsed = parseLrc(lrc);
      lines = parsed.lines; format = 'lrc'; content = lrc;
      if (!lines.length) {
        const plain = parsed.untimed.filter((l) => !isCredit(l)).join('\n').trim();
        if (!plain || PLACEHOLDER.test(plain)) throw fail(ERR.LYRICS_NOT_AVAILABLE, 'pas de paroles');
        return build({ syncLevel: 'plain', format: 'plain', content: lrc, text: plain }, cand, confidence, raw);
      }
    }
    const sung = lines.filter((l) => l.text);
    if (!sung.length || (sung.length <= 2 && sung.every((l) => PLACEHOLDER.test(l.text)))) {
      throw fail(ERR.LYRICS_NOT_AVAILABLE, sung.some((l) => /纯音乐|純音樂/.test(l.text)) ? 'morceau instrumental' : 'pas de paroles');
    }
    const syncLevel = syncLevelOf(lines);
    return build({ syncLevel, format, content, lines, text: toLrc(lines) }, cand, confidence, raw);
  }
  function build({ syncLevel, format, content, lines, text }, cand, confidence, raw) {
    const translation = [raw.ytlrc?.lyric, raw.tlyric?.lyric].find((t) => t && /\]\s*\S/.test(t)) || undefined;
    return {
      provider: id, syncLevel, confidence,
      matchedTrack: { id: cand.id, title: cand.title, artists: cand.artists, durationMs: cand.durationMs },
      lyrics: { format, content },
      lines: lines?.map(({ timeMs, endMs, text: t }) => ({ timeMs, endMs, text: t })),
      words: syncLevel === 'word_level' || syncLevel === 'syllable_level' ? flatWords(lines) : undefined,
      translation,
      text, source: id, synced: syncLevel !== 'plain',
    };
  }

  /**
   * @param {import('../types.js').WantedTrack} want
   * @returns {Promise<import('../types.js').LyricsResult>}
   */
  async function find(want, { signal } = {}) {
    const artists = want.artists?.length ? want.artists : splitArtists(want.artist);
    const w = { ...want, artists };
    const queries = [...new Set([[want.title, artists[0]].filter(Boolean).join(' '), want.title].filter(Boolean))];
    let pool = [], verdict = { status: 'no_match', alternatives: [] };
    for (const q of queries) {
      const songs = await search(q, signal);
      const seen = new Set(pool.map((s) => s.id));
      pool = pool.concat(songs.filter((s) => !seen.has(s.id)));
      verdict = pickBest(w, pool, match);
      if (verdict.status === 'match') break; // sûr : inutile d'élargir la recherche
    }
    if (verdict.status === 'ambiguous_match') throw fail(ERR.AMBIGUOUS_MATCH, 'plusieurs morceaux possibles', { detail: verdict.alternatives });
    if (verdict.status !== 'match') throw fail(ERR.TRACK_NOT_FOUND, 'aucun résultat assez sûr', { detail: verdict.alternatives });
    // le meilleur, puis ses doublons sûrs (même morceau sur un autre album) si le premier n'a pas de paroles
    const tries = [verdict.best, ...verdict.alternatives.filter((a) => a.id !== verdict.best.id && a.score >= match.accept)].slice(0, 3);
    let lastErr = null;
    for (const cand of tries) {
      try { return toResult(await lyricsOf(cand.id, signal), cand, cand.score ?? verdict.score); } catch (e) {
        if (e?.code !== ERR.LYRICS_NOT_AVAILABLE) throw e;
        lastErr = e;
      }
    }
    throw lastErr || fail(ERR.LYRICS_NOT_AVAILABLE, 'pas de paroles');
  }

  return { id, find, search, lyricsOf, toResult };
}
