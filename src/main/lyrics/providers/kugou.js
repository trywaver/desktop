// Paroles — provider Kugou (酷狗音乐). Points d'accès NON officiels (aucune documentation publique), observés et
// vérifiés le 15/12/2026, sans compte ni clé, avec l'identité honnête de Waver (User-Agent) :
//   GET https://mobiles.kugou.com/api/v3/search/song?format=json&keyword=…&page=1&pagesize=20
//       → data.info[] { hash, songname, singername (« A、B »), album_name, duration (s) }
//   GET https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=…&duration=ms&hash=…
//       → candidates[] { id, accesskey, song, singer, duration (ms), product_from } : plusieurs versions par morceau
//   GET https://lyrics.kugou.com/download?ver=1&client=pc&id=…&accesskey=…&fmt=lrc&charset=utf8
//       → content : LRC en clair (base64). L'« accesskey » est donnée par la recherche, ce n'est pas un secret.
//
// KRC (mot à mot) : avec fmt=krc le contenu commence par « krc18 » et il est CHIFFRÉ. Le déchiffrer demanderait la
// clé extraite du client de Kugou : ce serait contourner une protection, Waver ne le fait pas. Le meilleur niveau
// disponible en clair est donc la ligne ; il est annoncé comme tel.
import { ERR } from '../types.js';
import { scoreCandidate, DEFAULT_MATCH } from '../matcher.js';
import { createHttp, createSearchCache, decodeText, lrcResult, findWith } from './kit.js';

const SEARCH = 'https://mobiles.kugou.com/api/v3/search/song';
const LYRICS = 'https://lyrics.kugou.com';
const OFFICIAL = '官方'; // « 官方推荐歌词 » : version validée par Kugou, avant celles des utilisateurs (« ugc »)
const unexplicit = (t) => String(t || '').replace(/\s*[([（]\s*explicit\s*[)\]）]/ig, '').trim();
const people = (s) => String(s || '').split('、').map((x) => x.trim()).filter(Boolean);

export function createKugouProvider({ fetch, userAgent, match = DEFAULT_MATCH, now, ...net }) {
  const id = 'kugou';
  const http = createHttp({ id, name: 'Kugou', fetch, now, headers: { 'User-Agent': userAgent || 'Waver' }, ...net });
  const { fail } = http;
  const cached = createSearchCache({ now });

  /** Recherche → candidats normalisés. */
  const search = (query, signal) => cached(query, async () => {
    const json = await http.json(`${SEARCH}?format=json&keyword=${encodeURIComponent(query)}&page=1&pagesize=20`, { signal });
    if (Number(json.errcode) !== 0) throw fail(ERR.PROVIDER_UNAVAILABLE, `recherche, code ${json.errcode}`);
    return (json.data?.info || []).map((s) => ({
      id: String(s?.hash || ''), title: unexplicit(s?.songname), artists: people(s?.singername),
      album: unexplicit(s?.album_name), durationMs: Number(s?.duration) * 1000 || undefined,
    })).filter((s) => /^[0-9a-f]{32}$/i.test(s.id) && s.title);
  });

  /** Versions des paroles d'un morceau : celles qui correspondent vraiment, les officielles d'abord. */
  async function versionsOf(cand, want, signal) {
    const q = new URLSearchParams({ ver: '1', man: 'yes', client: 'pc', keyword: `${cand.artists.join('、')} - ${cand.title}`, duration: String(cand.durationMs || 0), hash: cand.id });
    const json = await http.json(`${LYRICS}/search?${q}`, { signal });
    if (Number(json.status) !== 200) throw fail(ERR.PROVIDER_UNAVAILABLE, `paroles, code ${json.errcode ?? json.status}`);
    return (json.candidates || []).map((c) => {
      const v = { id: String(c?.id || ''), key: String(c?.accesskey || ''), title: unexplicit(c?.song), artists: people(c?.singer), durationMs: Number(c?.duration) || undefined };
      return { ...v, official: String(c?.product_from || '').includes(OFFICIAL), score: scoreCandidate(want, v, match).score };
    }).filter((v) => v.id && v.key && v.score >= match.accept)
      .sort((a, b) => b.official - a.official || b.score - a.score);
  }

  /** LRC en clair d'une version. */
  async function download(v, signal) {
    const q = new URLSearchParams({ ver: '1', client: 'pc', id: v.id, accesskey: v.key, fmt: 'lrc', charset: 'utf8' });
    const json = await http.json(`${LYRICS}/download?${q}`, { signal });
    if (Number(json.status) === 403) throw fail(ERR.LYRICS_NOT_AVAILABLE, 'version refusée (Bad Accesskey)');
    if (Number(json.status) !== 200) throw fail(ERR.PROVIDER_UNAVAILABLE, `téléchargement, code ${json.error_code ?? json.status}`);
    // « krc1… » en base64 : contenu chiffré. Jamais demandé (fmt=lrc), mais jamais pris pour du texte non plus
    if (json.fmt === 'krc' || String(json.content || '').startsWith('a3JjM')) throw fail(ERR.UNSUPPORTED_FORMAT, 'paroles chiffrées (KRC)');
    return decodeText(json.content, fail);
  }

  async function lyrics(cand, confidence, want, signal) {
    const versions = await versionsOf(cand, want, signal);
    let lastErr = null;
    for (const v of versions.slice(0, 2)) {
      try { return lrcResult({ id, fail, content: await download(v, signal), cand, confidence }); } catch (e) {
        if (![ERR.LYRICS_NOT_AVAILABLE, ERR.UNSUPPORTED_FORMAT, ERR.DECODING_ERROR].includes(e?.code)) throw e;
        lastErr ||= e;
      }
    }
    throw lastErr || fail(ERR.LYRICS_NOT_AVAILABLE, 'pas de paroles');
  }

  /** @returns {Promise<import('../types.js').LyricsResult>} */
  const find = (want, { signal } = {}) => findWith({ want, signal, search, lyrics, fail, match });

  return { id, find, search, versionsOf, download };
}
