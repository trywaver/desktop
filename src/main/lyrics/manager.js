// Paroles — orchestration des sources en ligne : ordre configurable, cache, déduplication, annulation.
// Le moteur ne connaît que l'interface commune (find → LyricsResult) : ajouter une source = ajouter
// un provider à la liste et son id dans l'ordre, rien d'autre.
//
// Choix : on interroge les sources dans l'ordre ; une source qui donne le mot à mot (ou la syllabe) arrête
// tout. Une version ligne par ligne est gardée, et on continue seulement tant qu'on n'a pas mieux que `stopAt`.
// Entre deux résultats, le plus précis gagne ; à précision égale, la source la mieux placée dans l'ordre.
// Une correspondance douteuse (LRCLIB accepte parfois un autre artiste) n'arrête pas la recherche : elle ne sert
// que si aucune source n'a mieux.
import { ERR, SYNC_RANK } from './types.js';
import { createInflight } from './cache.js';
import { parseLrc, syncLevelOf, flatWords } from './parsers.js';
import { norm, scoreCandidate, splitArtists, DEFAULT_MATCH } from './matcher.js';

export function createLyricsManager({ providers, order, cache, stopAt = 'line_level', log = () => {} }) {
  const byId = new Map(providers.map((p) => [p.id, p]));
  let sequence = (order?.length ? order : providers.map((p) => p.id)).filter((id) => byId.has(id));
  const inflight = createInflight();
  let current = null; // { key, ctrl } : la recherche « au premier plan » (titre en cours)

  const keyOf = (w) => [norm(w.artist), norm(w.title), Math.round((w.durationMs || 0) / 3000)].join('\u0001');

  // une entrée de cache par titre ET par source : changer de source ne relance pas les autres recherches
  // v2 : les résultats LRCLIB portent leur pourcentage de correspondance (les anciennes entrées n'en avaient pas)
  const pKey = (key, id) => `${key}\u0002${id}\u0002v2`;
  const prefKey = (key) => `${key}\u0002@choix`; // { pick: source choisie à la main, rejected: sources signalées }

  // en cache, une version compacte (texte LRC) ; les lignes et mots sont recalculés à la lecture
  const compact = (r) => r && { provider: r.provider, syncLevel: r.syncLevel, confidence: r.confidence, matchedTrack: r.matchedTrack, format: r.lyrics?.format, text: r.text, translation: r.translation, source: r.source, synced: r.synced };
  function expand(c, providerId) {
    if (!c) return null;
    const lines = c.synced ? parseLrc(c.text).lines : undefined;
    return {
      providerId, provider: c.provider, syncLevel: c.syncLevel, confidence: c.confidence, matchedTrack: c.matchedTrack,
      lyrics: { format: c.syncLevel === 'word_level' || c.syncLevel === 'syllable_level' ? 'lrc-enhanced' : c.format || 'lrc', content: c.text },
      lines: lines?.map(({ timeMs, endMs, text }) => ({ timeMs, endMs, text })),
      words: lines && (c.syncLevel === 'word_level' || c.syncLevel === 'syllable_level') ? flatWords(lines) : undefined,
      translation: c.translation, text: c.text, source: c.source, synced: c.synced,
    };
  }

  /** Résultat d'UNE source pour ce titre (cache, déduplication). → { r } | { r: null, transient } | { aborted } */
  function fromProvider(want, key, id, signal) {
    const k = pKey(key, id);
    return inflight(k, async () => {
      const c = await cache.get(k);
      if (c.hit) return { r: expand(c.value, id) };
      try {
        const r = await byId.get(id).find(want, { signal });
        const ok = r?.text ? r : null;
        await cache.set(k, compact(ok));
        return { r: ok && { ...ok, providerId: id } };
      } catch (e) {
        if (e?.code === ERR.ABORTED || signal?.aborted) return { aborted: true };
        log(id, e?.code || 'ERROR', e?.message || String(e));
        // réseau, limitation, source en panne, erreur inattendue : ne pas mémoriser « introuvable »
        const transient = !e?.code || [ERR.NETWORK_ERROR, ERR.RATE_LIMITED, ERR.PROVIDER_UNAVAILABLE].includes(e.code);
        if (!transient) await cache.set(k, null);
        return { r: null, transient, code: e?.code };
      }
    });
  }

  const prefOf = async (key) => ({ pick: null, rejected: [], ...((await cache.get(prefKey(key))).value || {}) });
  const savePref = (key, p) => (p.pick || p.rejected.length ? cache.set(prefKey(key), p) : cache.delete(prefKey(key)));

  const isSure = (r) => r.confidence == null || r.confidence >= DEFAULT_MATCH.accept;
  const better = (a, b) => (isSure(a) !== isSure(b) ? isSure(a) : SYNC_RANK[a.syncLevel] > SYNC_RANK[b.syncLevel]);

  async function run(want, key, signal, pref) {
    // source choisie à la main : elle seule
    if (pref.pick && byId.has(pref.pick)) {
      const o = await fromProvider(want, key, pref.pick, signal);
      return o.aborted ? { aborted: true } : { best: o.r };
    }
    let best = null;
    for (const id of sequence) {
      if (signal.aborted) return { aborted: true };
      if (pref.rejected.includes(id)) continue;
      const o = await fromProvider(want, key, id, signal);
      if (o.aborted || signal.aborted) return { aborted: true };
      const r = o.r;
      if (!r?.text) continue;
      if (!best || better(r, best)) best = r;
      if (!isSure(best)) continue;
      if (SYNC_RANK[best.syncLevel] >= SYNC_RANK.word_level) break;
      if (SYNC_RANK[best.syncLevel] >= SYNC_RANK[stopAt]) break;
    }
    return { best };
  }

  // un nouveau titre rend la recherche précédente inutile : on l'annule (rien n'est mis en cache pour elle)
  // (posé tout de suite, sans attendre : deux titres demandés coup sur coup se voient l'un l'autre)
  function foreground(key) {
    if (current && current.key !== key) current.ctrl.abort();
    if (!current || current.key !== key) current = { key, ctrl: new AbortController() };
    return current;
  }

  const api = {
    /**
     * @param {import('./types.js').WantedTrack} want
     * @param {{ provider?: string, refresh?: boolean }} [opts] provider : la source choisie (retenue pour ce titre) ;
     *   refresh : oublie le cache et les choix de ce titre, puis cherche à nouveau
     * @returns {Promise<import('./types.js').LyricsResult|null>}
     */
    async get(want, opts = {}) {
      const key = keyOf(want);
      if (opts.refresh) await Promise.all([...byId.keys(), '@choix'].map((id) => cache.delete(id === '@choix' ? prefKey(key) : pKey(key, id))));
      const pref = await prefOf(key);
      if (opts.provider && byId.has(opts.provider) && pref.pick !== opts.provider) {
        pref.pick = opts.provider;
        pref.rejected = pref.rejected.filter((x) => x !== opts.provider);
        await savePref(key, pref);
      }
      const me = foreground(key);
      try {
        const { best, aborted } = await run(want, key, me.ctrl.signal, pref);
        return aborted ? null : best;
      } finally { if (current === me) current = null; }
    },
    /** « Paroles incorrectes » : écarte cette source pour ce titre et cherche ailleurs. */
    async reject(want, id) {
      const key = keyOf(want);
      const pref = await prefOf(key);
      if (pref.pick === id) pref.pick = null;
      if (byId.has(id) && !pref.rejected.includes(id)) pref.rejected.push(id);
      await savePref(key, pref);
      return api.get(want);
    },
    /** Source choisie à la main pour ce titre (null = automatique). */
    async pickOf(want) { return (await prefOf(keyOf(want))).pick; },
    async setPick(want, id) {
      const key = keyOf(want), pref = await prefOf(key);
      pref.pick = id && byId.has(id) ? id : null;
      await savePref(key, pref);
    },
    /** État de chaque source pour ce titre (interroge celles qui ne l'ont pas encore été), dans l'ordre de priorité. */
    async sources(want) {
      const key = keyOf(want), pref = await prefOf(key);
      return Promise.all(sequence.map(async (id) => {
        const o = await fromProvider(want, key, id);
        return { id, available: o.aborted || o.transient ? null : !!o.r, syncLevel: o.r?.syncLevel || null, confidence: o.r?.confidence ?? null, rejected: pref.rejected.includes(id), picked: pref.pick === id };
      }));
    },
    /** Nouvel ordre de priorité (ids des providers), par ex. ['netease', 'qq', 'kugou', 'lyrics-finder']. */
    setOrder(ids) { sequence = ids.filter((id) => byId.has(id)); },
    get order() { return [...sequence]; },
  };
  return api;
}

/** Adapte l'ancien chercheur (LRCLIB puis YouTube Music) à l'interface commune. */
export function adaptLegacyFinder(finder, id = 'lyrics-finder') {
  return {
    id,
    async find(want) {
      const r = await finder.find({ title: want.title, artist: want.artist, duration: (want.durationMs || 0) / 1000, videoId: want.videoId || null });
      if (!r?.text) return null;
      const parsed = r.synced ? parseLrc(r.text).lines : [];
      const syncLevel = r.synced && parsed.length ? syncLevelOf(parsed) : 'plain';
      // même calcul de correspondance que NetEase, sur la fiche que LRCLIB a renvoyée (YouTube Music : pas de fiche)
      const m = r.match && { title: r.match.title, artists: splitArtists(r.match.artist), durationMs: r.match.durationMs };
      const sc = m?.title ? scoreCandidate(want, m).score : -1;
      return {
        provider: r.source === 'lrclib' ? 'lrclib' : r.source || id, syncLevel,
        matchedTrack: m?.title ? m : { title: want.title, artists: want.artists || [] }, confidence: sc >= 0 ? sc : undefined,
        lyrics: { format: syncLevel === 'plain' ? 'plain' : 'lrc', content: r.text },
        lines: parsed.length ? parsed.map(({ timeMs, endMs, text }) => ({ timeMs, endMs, text })) : undefined,
        words: syncLevel === 'word_level' || syncLevel === 'syllable_level' ? flatWords(parsed) : undefined,
        text: r.text, source: r.source, synced: syncLevel !== 'plain',
      };
    },
  };
}
