// Paroles — provider QQ Music (QQ音乐). Points d'accès NON officiels (aucune documentation publique de Tencent),
// observés et vérifiés le 15/12/2026, sans compte ni clé, avec l'identité honnête de Waver (User-Agent) :
//   GET  https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?format=json&key=…
//        → data.song.itemlist[] { id, mid, name, singer } : 4 morceaux au plus, sans durée. Recherche stricte : un
//        accent ou « - Remastered 2011 » en trop peut suffire à ne rien trouver (requêtes nettoyées, puis sans accents)
//   GET  https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?songmid=mid1,mid2&format=json
//        → data[] { id, mid, title, singer[], album, interval (s) } : les fiches complètes, en une requête
//   POST https://u.y.qq.com/cgi-bin/musicu.fcg  module music.musichallSong.PlayLyricInfo / GetPlayLyricInfo
//        param { songMID, songID, crypt: 0, qrc: 0, trans: 1 } → lyric et trans : LRC en clair (base64)
// Hors service ce jour-là : search_for_qq_cp et client_search_cp (HTTP 500), DoSearchForQQMusic* (liste vide).
//
// QRC (mot à mot) : avec qrc=1 la réponse est CHIFFRÉE, même en demandant crypt=0. La déchiffrer demanderait la clé
// extraite du client de QQ Music : ce serait contourner une protection, Waver ne le fait pas. Le meilleur niveau
// disponible en clair est donc la ligne ; il est annoncé comme tel.
import { ERR } from '../types.js';
import { DEFAULT_MATCH } from '../matcher.js';
import { createHttp, createSearchCache, decodeText, lrcResult, findWith } from './kit.js';

const SEARCH = 'https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg';
const SONGS = 'https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg';
const MUSICU = 'https://u.y.qq.com/cgi-bin/musicu.fcg';
// codes de musicu.fcg. 24001 (morceau inconnu) est observé ; 1000 (connexion demandée) et 2001 (trop de requêtes)
// viennent de projets tiers et n'ont pas été rencontrés pendant les essais
const NOT_FOUND = 24001, AUTH = 1000, LIMIT = 2001;

export function createQQMusicProvider({ fetch, userAgent, match = DEFAULT_MATCH, now, ...net }) {
  const id = 'qq';
  const http = createHttp({ id, name: 'QQ Music', fetch, now, headers: { 'User-Agent': userAgent || 'Waver' }, ...net });
  const { fail } = http;
  const cached = createSearchCache({ now });

  /** Recherche → candidats normalisés, avec leur durée. */
  const search = (query, signal) => cached(query, async () => {
    const found = await http.json(`${SEARCH}?format=json&key=${encodeURIComponent(query)}`, { signal });
    if (Number(found.code) !== 0) throw fail(ERR.PROVIDER_UNAVAILABLE, `recherche, code ${found.code}`);
    const mids = (found.data?.song?.itemlist || []).map((s) => String(s?.mid || '')).filter((m) => /^[A-Za-z0-9]+$/.test(m));
    if (!mids.length) return [];
    const full = await http.json(`${SONGS}?songmid=${mids.join(',')}&format=json`, { signal });
    if (Number(full.code) !== 0) throw fail(ERR.PROVIDER_UNAVAILABLE, `fiches, code ${full.code}`);
    return (Array.isArray(full.data) ? full.data : []).map((s) => ({
      id: String(s?.mid || ''), songId: Number(s?.id) || 0,
      title: String(s?.title || s?.name || ''),
      aliases: [s?.name, s?.subtitle].map((x) => String(x || '')).filter((x) => x && x !== s.title),
      artists: (s?.singer || []).map((a) => String(a?.name || '')).filter(Boolean),
      album: s?.album?.name || '',
      durationMs: Number(s?.interval) * 1000 || undefined,
    })).filter((s) => s.id && s.title);
  });

  /** LRC en clair d'un morceau → { lyric, trans } (textes déjà décodés). */
  async function lyricsOf(cand, signal) {
    const body = JSON.stringify({
      comm: { ct: 24, cv: 0, format: 'json' },
      req: { module: 'music.musichallSong.PlayLyricInfo', method: 'GetPlayLyricInfo', param: { songMID: cand.id, songID: cand.songId || 0, crypt: 0, qrc: 0, trans: 1, roma: 0 } },
    });
    const json = await http.json(MUSICU, { method: 'POST', body, signal, headers: { 'Content-Type': 'application/json' } });
    const code = Number(json.req?.code ?? json.code);
    if (code === LIMIT) throw http.limited(`code ${code}`);
    if (code === AUTH) throw fail(ERR.AUTH_REQUIRED, `code ${code}`);
    if (code === NOT_FOUND) throw fail(ERR.LYRICS_NOT_AVAILABLE, 'pas de paroles');
    if (code !== 0) throw fail(ERR.PROVIDER_UNAVAILABLE, `paroles, code ${code}`);
    const d = json.req?.data;
    if (!d || typeof d !== 'object') throw fail(ERR.UNSUPPORTED_FORMAT, 'réponse inattendue');
    // QRC : suite hexadécimale chiffrée. Jamais demandé (qrc: 0), mais si le service l'impose un jour, on le dit
    if (Number(d.qrc) === 1 || Number(d.crypt) === 1) throw fail(ERR.UNSUPPORTED_FORMAT, 'paroles chiffrées (QRC)');
    const lyric = decodeText(d.lyric, fail);
    let trans = '';
    try { trans = decodeText(d.trans, fail); } catch { /* une traduction abîmée ne prive pas des paroles */ }
    return { lyric, trans };
  }

  async function lyrics(cand, confidence, want, signal) {
    const { lyric, trans } = await lyricsOf(cand, signal);
    return lrcResult({ id, fail, content: lyric, cand, confidence, translation: trans });
  }

  /** @returns {Promise<import('../types.js').LyricsResult>} */
  const find = (want, { signal } = {}) => findWith({ want, signal, search, lyrics, fail, match, unaccented: true });

  return { id, find, search, lyricsOf };
}
