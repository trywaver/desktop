// Goûts déclarés : artistes suivis, genres et artistes choisis. Enregistrés sur cet ordinateur par le processus principal
// (main/library/taste-service.js) ; ils nourrissent les recommandations de Waver.
import { Emitter } from '../core/emitter.js';
import { ctx } from '../context.js';
import { norm } from '../core/dom.js';
import { tr, locale } from '../core/i18n.js';
import { artistsOf, rememberArtist } from '../ui/artists.js';

const same = (a, name, id) => (id && a.id ? a.id === id : norm(a.name).trim() === norm(name).trim());

class TasteStore extends Emitter {
  data = { follows: [], genres: [], artists: [], at: 0 };
  async load() { this.#set(await ctx.api.taste.get().catch(() => null)); }
  #set(d) {
    if (!d) return;
    this.data = d;
    for (const a of [...d.follows, ...d.artists]) rememberArtist(a.name, a.id);
    this.emit('change');
  }
  get follows() { return this.data.follows; }
  isFollowed(name, id = '') { return this.follows.some((a) => same(a, name, id)); }
  // { name, id, image } ; l'état change tout de suite à l'écran, l'enregistrement suit
  async follow(artist, on) {
    const list = this.follows.filter((a) => !same(a, artist.name, artist.id));
    this.data = { ...this.data, follows: on ? [{ ...artist, at: Date.now() }, ...list] : list };
    this.emit('change');
    this.#set(await ctx.api.taste.follow(artist, on).catch(() => null));
  }
  async set(patch) { this.#set(await ctx.api.taste.set(patch)); }

  // dernière écoute de chaque artiste, d'après l'historique : nom normalisé → date
  lastPlayed() {
    const out = new Map();
    for (const h of ctx.col.history) for (const a of artistsOf(h.track || ctx.lib.get(h.id))) {
      const k = norm(a.name).trim();
      if (!(out.get(k) >= h.at)) out.set(k, h.at);
    }
    return out;
  }
}
export const taste = new TasteStore();

const STEPS = [[60, 'second', 1], [3600, 'minute', 60], [86400, 'hour', 3600], [86400 * 7, 'day', 86400], [86400 * 30, 'week', 86400 * 7], [86400 * 365, 'month', 86400 * 30], [Infinity, 'year', 86400 * 365]];
/** « il y a 3 jours », « hier » : dans la langue de Waver */
export function ago(at) {
  const s = Math.max(0, (Date.now() - at) / 1000);
  if (s < 60) return tr('à l’instant');
  const [, unit, div] = STEPS.find(([max]) => s < max);
  return new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' }).format(-Math.round(s / div), unit);
}
