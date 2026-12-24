// Détection automatique du logo d'un artiste, toujours active (plus d'option depuis 2.0.0-alpha.3) :
//   - l'artiste dont on ouvre la page (views/artist.js → autoWordmark), dès que ses titres sont connus ;
//   - l'artiste en cours d'écoute, après 15 s du même titre (un titre passé tout de suite ne déclenche rien).
// S'il a déjà un logo (enregistré ou fourni avec Waver), rien ne part sur le réseau. Sinon une détection en arrière-plan
// (wordmarks:auto), aux mêmes règles que l'analyse de bibliothèque : homonymes départagés par ses titres (jamais
// devinés), seuls les logos vérifiés sont enregistrés, et affichés aussitôt (page d'artiste, plein écran).
// Un artiste n'est redemandé qu'après un délai (un mois s'il n'a pas de logo, quelques jours si on n'a pas pu trancher,
// un jour après une erreur réseau) : la liste est gardée sur cet ordinateur.
import { ctx } from '../context.js';
import { wordmarkForTrack, wordmarkInfo, leadArtist, normName } from '../ui/wordmark.js';

const LISTEN_MS = 15000;
const DAY = 86400e3;
const RETRY = { unverified: 3 * DAY, error: DAY }; // autres issues (trouvé, absent, déjà connu) : 30 jours
const KEY = 'waver:wordmark-auto-tried';
const MAX = 600;
const UNKNOWN = /^(artiste inconnu|unknown artist|неизвестный исполнитель)$/i;

const load = () => { try { const o = JSON.parse(localStorage.getItem(KEY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch { return {}; } };
function remember(k, retryMs) {
  const o = load();
  o[k] = Date.now() + retryMs; // date à partir de laquelle on peut redemander
  const keys = Object.keys(o);
  if (keys.length > MAX) keys.sort((a, b) => o[a] - o[b]).slice(0, keys.length - MAX).forEach((x) => delete o[x]);
  try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { /* stockage plein : on redemandera */ }
}

// Cherche le logo de cet artiste s'il n'en a pas. `titles` : quelques-uns de ses titres, pour reconnaître le bon
// artiste parmi des homonymes (« Prince », « Future »…). Résout l'issue ({ status }) ou null si rien n'est demandé.
export async function autoWordmark(name, { titles = [] } = {}) {
  const api = ctx.api;
  name = String(name || '').trim();
  const k = normName(name);
  if (!api?.wordmarks?.auto || !k || UNKNOWN.test(name) || wordmarkInfo(name)) return null;
  if ((load()[k] || 0) > Date.now()) return null;
  let r;
  try { r = await api.wordmarks.auto(name, { titles: titles.filter(Boolean).slice(0, 6) }); } catch { r = { status: 'error' }; }
  if (r?.status === 'skipped') return r; // une analyse de bibliothèque était en cours : on retentera plus tard
  remember(k, RETRY[r?.status] || 30 * DAY);
  return r;
}

export function initWordmarkAuto() {
  const { player } = ctx;
  let timer = 0, trackId = null;
  function check() {
    timer = 0;
    const t = player.current;
    if (!t || t.id !== trackId || !player.playing || wordmarkForTrack(t)) return;
    autoWordmark(leadArtist(t), { titles: [t.title] });
  }
  player.on('track', () => {
    clearTimeout(timer);
    trackId = player.current?.id ?? null;
    timer = trackId != null ? setTimeout(check, LISTEN_MS) : 0;
  });
}
