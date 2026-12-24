// Paroles — outils partagés par les providers QQ Music et Kugou (chacun reste indépendant : ses adresses, ses
// codes d'erreur et sa lecture des réponses sont dans son propre fichier).
//   createHttp   requête JSON : délai, une nouvelle tentative, pause après une limitation, annulation
//   decodeText   base64 → texte UTF-8, erreur nette si les données sont abîmées ou chiffrées
//   lrcResult    LRC en clair → LyricsResult (ligne par ligne, jamais plus que ce que la source donne)
//   findWith     recherche → correspondance → paroles, avec les doublons sûrs en secours
import { ERR, LyricsError } from '../types.js';
import { parseLrc, syncLevelOf, toLrc, flatWords, isCredit } from '../parsers.js';
import { pickBest, splitArtists, baseTitle, norm, DEFAULT_MATCH } from '../matcher.js';

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export function createHttp({ id, name, fetch, headers, timeoutMs = 8000, retries = 1, retryDelayMs = 400, cooldownMs = 60_000, now = () => Date.now() }) {
  let blockedUntil = 0;
  const fail = (code, msg, extra = {}) => new LyricsError(code, `${name} : ${msg}`, { provider: id, ...extra });
  const limited = (why) => { blockedUntil = now() + cooldownMs; return fail(ERR.RATE_LIMITED, why); };

  async function json(url, { method = 'GET', body, signal, headers: more } = {}) {
    if (now() < blockedUntil) throw fail(ERR.RATE_LIMITED, 'trop de requêtes, pause en cours');
    for (let attempt = 0; ; attempt++) {
      const timeout = AbortSignal.timeout(timeoutMs);
      const sig = signal ? AbortSignal.any([signal, timeout]) : timeout;
      const last = attempt >= retries;
      let res, text;
      try {
        res = await fetch(url, { method, body, signal: sig, headers: { ...headers, ...more } });
        text = await res.text();
      } catch (e) {
        if (signal?.aborted) throw fail(ERR.ABORTED, 'requête annulée');
        if (!last) { await pause(retryDelayMs * (attempt + 1)); continue; }
        throw fail(ERR.NETWORK_ERROR, timeout.aborted ? 'délai dépassé' : String(e?.message || e), { retryable: true });
      }
      if (res.status === 429) throw limited('HTTP 429');
      if (res.status === 401 || res.status === 403) throw fail(ERR.AUTH_REQUIRED, `HTTP ${res.status}`);
      if (res.status >= 500 && !last) { await pause(retryDelayMs * (attempt + 1)); continue; }
      if (!res.ok) throw fail(ERR.PROVIDER_UNAVAILABLE, `HTTP ${res.status}`, { retryable: res.status >= 500 });
      let data;
      try { data = JSON.parse(text); } catch { throw fail(ERR.PARSING_ERROR, 'réponse illisible (JSON attendu)'); }
      if (!data || typeof data !== 'object') throw fail(ERR.UNSUPPORTED_FORMAT, 'réponse inattendue');
      return data;
    }
  }
  return { json, fail, limited };
}

/** Petit cache en mémoire des recherches (métadonnées seulement, 1 h). */
export function createSearchCache({ now = () => Date.now(), ttlMs = 3600_000, max = 200 } = {}) {
  const map = new Map();
  return async (key, load) => {
    const hit = map.get(key);
    if (hit && now() - hit.at < ttlMs) return hit.value;
    const value = await load();
    map.set(key, { at: now(), value });
    if (map.size > max) map.delete(map.keys().next().value);
    return value;
  };
}

/**
 * base64 → texte. Des données abîmées (base64 invalide, octets qui ne sont pas de l'UTF-8) donnent DECODING_ERROR ;
 * jamais un texte approximatif.
 */
export function decodeText(b64, fail) {
  const s = String(b64 || '').replace(/\s+/g, '');
  if (!s) return '';
  if (s.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) throw fail(ERR.DECODING_ERROR, 'base64 invalide');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(s, 'base64')); } catch { throw fail(ERR.DECODING_ERROR, 'texte illisible (données abîmées ou chiffrées)'); }
}

const INSTRUMENTAL = /没有填词的纯音乐|沒有填詞的純音樂|纯音乐[，,\s]*请(?:您)?欣赏|純音樂[，,\s]*請(?:您)?欣賞/;
const NO_LYRICS = /^\s*(?:暂无歌词|暫無歌詞|该歌曲暂无歌词|歌词正在(?:搜索|制作)中?)/;
// générique : « 词：… », « 录音工程：… », « Guitar：… ». Le libellé doit nommer un métier : « 男：… » / « 女：… » (duo) ou
// « 他说：… » sont des paroles
const ROLE = /[词詞曲]|[编編]|制作|製作|[监監]|混音|[录錄]音|母[带帶]|和[声聲]|合[声聲]|配唱|吉他|[贝貝]斯|鼓|[键鍵][盘盤]|[钢鋼]琴|[弦絃]|提琴|笛|二胡|出品|[发發]行|企[划劃]|策[划劃]|[统統]筹|工程|助理|公司|版[权權]|^[OS]P$|ISRC|\bby\b|produc|compos|lyric|writ|arrang|\bmix|master|engineer|vocal|guitar|\bbass\b|drum|piano|keyboard|strings|program|publish|record|studio/i;
const isRole = (t) => { const i = t.indexOf('：'); return i > 0 && i <= 60 && ROLE.test(t.slice(0, i).trim()); };

/**
 * Retire l'en-tête que QQ et Kugou mettent au début : « Titre - Artiste », puis le générique (paroliers, musiciens,
 * ingénieurs du son). Seulement AVANT la première phrase chantée : ailleurs, rien n'est touché.
 */
export function dropHeader(lines, cand) {
  const title = baseTitle(cand.title);
  let i = 0;
  while (i < lines.length) {
    const t = lines[i].text;
    const isTitle = i < 3 && /\s[-–—]\s/.test(t) && !!title && ` ${norm(t)} `.includes(` ${title} `);
    if (t && !isTitle && !isRole(t) && !isCredit(t)) break;
    i++;
  }
  return lines.slice(i);
}

/** LRC en clair → résultat normalisé. Le niveau vient des données : une ligne minutée reste une ligne. */
export function lrcResult({ id, fail, content, cand, confidence, translation }) {
  if (!content.trim()) throw fail(ERR.LYRICS_NOT_AVAILABLE, 'pas de paroles');
  if (INSTRUMENTAL.test(content)) throw fail(ERR.LYRICS_NOT_AVAILABLE, 'morceau instrumental', { detail: 'instrumental' });
  const parsed = parseLrc(content.replace(/^\uFEFF/, ''));
  const lines = dropHeader(parsed.lines, cand);
  const sung = lines.filter((l) => l.text);
  const base = {
    provider: id, confidence,
    matchedTrack: { id: cand.id, title: cand.title, artists: cand.artists, durationMs: cand.durationMs },
    source: id, translation: translation && /\]\s*(?!\/\/)\S/.test(translation) ? translation : undefined,
  };
  // toutes les lignes à la même heure, ou aucune heure : c'est du texte, pas des paroles synchronisées
  const timed = new Set(sung.map((l) => l.timeMs)).size > 1;
  if (!timed) {
    const plain = (sung.length ? sung.map((l) => l.text) : parsed.untimed.filter((l) => !isCredit(l) && !isRole(l))).join('\n').trim();
    if (!plain || NO_LYRICS.test(plain) || plain.split('\n').length < 3) throw fail(ERR.LYRICS_NOT_AVAILABLE, 'pas de paroles');
    return { ...base, syncLevel: 'plain', lyrics: { format: 'plain', content }, text: plain, synced: false };
  }
  const syncLevel = syncLevelOf(lines);
  const words = syncLevel === 'word_level' || syncLevel === 'syllable_level';
  return {
    ...base, syncLevel, lyrics: { format: 'lrc', content },
    lines: lines.map(({ timeMs, endMs, text }) => ({ timeMs, endMs, text })),
    words: words ? flatWords(lines) : undefined,
    text: toLrc(lines), synced: true,
  };
}

const EXTRA = /\b(?:feat|ft|featuring|with|avec|remaster\w*|explicit|version|edit|mono|stereo|bonus|from)\b/i;
const unaccent = (s) => s.normalize('NFD').replace(/(?<=[A-Za-z])\p{M}+/gu, '').normalize('NFC');
/** « Titre (feat. X) - Remastered 2011 » → « Titre » pour la recherche ; un remix ou un live garde sa mention. */
export const searchTitle = (t) => String(t || '')
  .replace(/\s*[([（【]([^)\]）】]*)[)\]）】]/g, (m, inner) => (EXTRA.test(inner) ? '' : m))
  .replace(/\s+[-–—]\s+([^-–—]*)$/, (m, end) => (EXTRA.test(end) ? '' : m)).trim() || String(t || '').trim();
/** Requêtes, de la plus précise à la plus large. unaccented : ajoute la forme sans accents (recherches strictes). */
export function queriesOf(want, artists, { unaccented = false } = {}) {
  const title = searchTitle(want.title), full = [title, artists[0]].filter(Boolean).join(' ');
  return [...new Set((unaccented ? [full, unaccent(full), unaccent(title)] : [full, title]).filter(Boolean))];
}

/**
 * Déroulé commun : « titre + artiste », puis le titre seul si ce n'est pas sûr ; jamais le premier résultat sans
 * vérification. Si le meilleur n'a pas de paroles, ses doublons sûrs sont essayés (3 morceaux au plus).
 */
export async function findWith({ want, signal, search, lyrics, fail, match = DEFAULT_MATCH, unaccented = false }) {
  const artists = want.artists?.length ? want.artists : splitArtists(want.artist);
  const w = { ...want, artists };
  let pool = [], verdict = { status: 'no_match', alternatives: [] };
  for (const q of queriesOf(want, artists, { unaccented })) {
    const songs = await search(q, signal);
    const seen = new Set(pool.map((s) => s.id));
    pool = pool.concat(songs.filter((s) => !seen.has(s.id)));
    verdict = pickBest(w, pool, match);
    if (verdict.status === 'match') break;
  }
  if (verdict.status === 'ambiguous_match') throw fail(ERR.AMBIGUOUS_MATCH, 'plusieurs morceaux possibles', { detail: verdict.alternatives });
  if (verdict.status !== 'match') throw fail(ERR.TRACK_NOT_FOUND, 'aucun résultat assez sûr', { detail: verdict.alternatives });
  // doublon sûr : même morceau (même titre de base) au-dessus du seuil
  const twins = verdict.alternatives.filter((a) => a.id !== verdict.best.id && a.score >= match.accept && baseTitle(a.title) === baseTitle(verdict.best.title));
  let lastErr = null;
  for (const cand of [verdict.best, ...twins].slice(0, 3)) {
    try { return await lyrics(cand, cand.score ?? verdict.score, w, signal); } catch (e) {
      if (![ERR.LYRICS_NOT_AVAILABLE, ERR.UNSUPPORTED_FORMAT, ERR.DECODING_ERROR].includes(e?.code)) throw e;
      lastErr ||= e;
    }
  }
  throw lastErr || fail(ERR.LYRICS_NOT_AVAILABLE, 'pas de paroles');
}
