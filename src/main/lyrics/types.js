// Paroles multi-sources — types communs et erreurs structurées.
// Tout tourne dans le processus principal d'Electron (net.fetch) : aucune contrainte CORS, aucun serveur
// intermédiaire, aucun secret. Chaque provider (NetEase, QQ Music, Kugou, LRCLIB) implémente
// la même interface et ne laisse jamais fuir ses particularités vers le moteur.

/**
 * Niveau de synchronisation RÉELLEMENT fourni par la source (jamais fabriqué en répartissant le temps d'une ligne).
 * @typedef {'word_level'|'syllable_level'|'line_level'|'plain'} SyncLevel
 */

/**
 * @typedef {{ timeMs: number, endMs: number, text: string }} TimedWord
 * @typedef {{ timeMs: number, endMs: number, text: string, words?: TimedWord[] }} TimedLine
 * @typedef {{ title: string, artist: string, artists: string[], durationMs?: number }} WantedTrack
 * @typedef {{ id: string|number, title: string, artists: string[], aliases?: string[], album?: string, durationMs?: number }} Candidate
 */

/**
 * Résultat normalisé, identique pour tous les providers.
 * `text` / `source` / `synced` : ce que l'interface de Waver affiche déjà (LRC, enrichi mot à mot si la source le permet).
 * @typedef {{
 *   provider: 'netease'|'qq'|'kugou'|'lrclib',
 *   syncLevel: SyncLevel,
 *   matchedTrack: { title: string, artists: string[], durationMs?: number, id?: string|number },
 *   confidence?: number,
 *   lyrics: { format: string, content: string },
 *   lines?: TimedLine[],
 *   words?: TimedWord[],
 *   translation?: string,
 *   text: string, source: string, synced: boolean,
 * }} LyricsResult
 */

/**
 * Interface commune d'un provider.
 * @typedef {{ id: string, find: (want: WantedTrack, opts?: { signal?: AbortSignal }) => Promise<LyricsResult> }} LyricsProvider
 */

export const ERR = Object.freeze({
  NETWORK_ERROR: 'NETWORK_ERROR',
  PROVIDER_UNAVAILABLE: 'PROVIDER_UNAVAILABLE',
  RATE_LIMITED: 'RATE_LIMITED',
  AUTH_REQUIRED: 'AUTH_REQUIRED',
  TRACK_NOT_FOUND: 'TRACK_NOT_FOUND',
  AMBIGUOUS_MATCH: 'AMBIGUOUS_MATCH',
  LYRICS_NOT_AVAILABLE: 'LYRICS_NOT_AVAILABLE',
  UNSUPPORTED_FORMAT: 'UNSUPPORTED_FORMAT',
  DECODING_ERROR: 'DECODING_ERROR', // base64 ou texte abîmé
  PARSING_ERROR: 'PARSING_ERROR',
  CORS_ERROR: 'CORS_ERROR', // impossible ici (processus principal) ; gardé pour un éventuel provider côté interface
  ABORTED: 'ABORTED',       // requête devenue inutile (l'utilisateur a changé de titre) : ni erreur, ni cache
});

export class LyricsError extends Error {
  /** @param {keyof typeof ERR} code @param {string} [message] @param {{ provider?: string, retryable?: boolean, detail?: any }} [info] */
  constructor(code, message = code, info = {}) {
    super(message);
    this.name = 'LyricsError';
    this.code = code;
    this.provider = info.provider || null;
    this.retryable = !!info.retryable;
    this.detail = info.detail;
  }
}

/** Précision d'un niveau : plus c'est haut, mieux c'est. Mot et syllabe sont aussi précis l'un que l'autre. */
export const SYNC_RANK = Object.freeze({ plain: 0, line_level: 1, word_level: 2, syllable_level: 2 });
