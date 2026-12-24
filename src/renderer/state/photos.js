// Photos d'artistes pour les affiches (tuiles de catégories, « Les indispensables ») : celles du catalogue (le grand
// bandeau pour les formats larges, le portrait pour les carrés, sinon l'avatar), gardées 3 jours dans les préférences
// pour s'afficher tout de suite au lancement suivant, avec leur couleur dominante. Une seule requête par artiste et par session.
import { ctx } from '../context.js';
import { prefs } from '../core/prefs.js';
import { artistIdOf } from '../ui/artists.js';
import { coverUrl } from '../core/dom.js';
import { dominantColor } from '../core/color.js';

const TTL = 3 * 86400_000;
const store = prefs.get('artistPhotos', {});
const jobs = new Map();
let saveT = 0;
const save = () => { clearTimeout(saveT); saveT = setTimeout(() => prefs.set('artistPhotos', store), 500); };

/** photo déjà connue : { wide, square } ou null */
export function knownPhoto(name) {
  const e = name && store[name];
  return e && Date.now() - e.at < TTL ? e : null;
}
/** photo d'un artiste (catalogue) ; null s'il n'en a pas */
export function artistPhoto(name, id = '') {
  if (!name) return Promise.resolve(null);
  const hit = knownPhoto(name);
  if (hit) return Promise.resolve(hit);
  if (!jobs.has(name)) {
    jobs.set(name, ctx.api.catalog.artist(name, id || artistIdOf(name)).catch(() => null).then((d) => {
      const wide = d?.banner || d?.portrait || d?.avatar || '', square = d?.portrait || d?.avatar || d?.banner || '';
      if (!wide) return null;
      store[name] = { wide, square, at: Date.now() };
      const names = Object.keys(store);
      if (names.length > 160) delete store[names[0]];
      save();
      return store[name];
    }));
  }
  return jobs.get(name);
}
/** couleur dominante du portrait d'un artiste déjà connu : [r, g, b] ou null */
export async function photoTone(name) {
  const e = knownPhoto(name);
  if (!e?.square) return null;
  if (!e.tone) { e.tone = await dominantColor(coverUrl(e.square)); if (e.tone) save(); }
  return e.tone;
}
