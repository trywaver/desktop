// Bilan du mois : calculé sur l'ordinateur à partir du journal d'écoute (main/library/listen-log.js).
// Il ne s'ouvre qu'un mois après la première écoute : avant, il n'y aurait pas grand-chose à raconter.
import { locale, tr } from '../core/i18n.js';
import { ctx } from '../context.js';

/** date d'ouverture (ms), ou 0 si rien n'a encore été écouté */
export function recapOpensAt() {
  const { since } = ctx.col;
  if (!since) return 0;
  const d = new Date(since);
  d.setHours(0, 0, 0, 0);
  d.setMonth(d.getMonth() + 1);
  return +d;
}
export const recapOpen = () => { const at = recapOpensAt(); return at > 0 && Date.now() >= at; };

export const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const dayDate = (k) => new Date(`${k}T12:00:00`);
export const dayName = (k) => dayDate(k).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });

/** périodes proposées : les 30 derniers jours, puis chaque mois écouté (12 au plus) */
export function periods(data) {
  const months = [...new Set(Object.keys(data.days).map((k) => k.slice(0, 7)))].sort().reverse().slice(0, 12);
  const from = new Date();
  from.setDate(from.getDate() - 29);
  const year = String(new Date().getFullYear());
  return [
    { id: 'last', name: tr('30 derniers jours'), from: dayKey(from), to: dayKey(new Date()) },
    ...months.map((m) => {
      const s = dayDate(`${m}-01`).toLocaleDateString(locale(), m.startsWith(year) ? { month: 'long' } : { month: 'long', year: 'numeric' });
      return { id: m, name: s[0].toUpperCase() + s.slice(1), from: `${m}-01`, to: `${m}-31` };
    }),
  ];
}

export function recapOf(data, { from, to }) {
  const tracks = new Map(), artists = new Map(), hours = new Array(24).fill(0), days = [];
  let ms = 0, plays = 0;
  for (const k of Object.keys(data.days).sort()) {
    if (k < from || k > to) continue;
    const d = data.days[k];
    let total = 0;
    for (const [h, v] of Object.entries(d.h)) hours[+h] += v;
    for (const [id, [n, t]] of Object.entries(d.t)) {
      const meta = data.meta[id] || { id, title: '', artist: '' };
      const e = tracks.get(id) || { id, track: meta, n: 0, ms: 0 };
      e.n += n; e.ms += t; tracks.set(id, e);
      const who = meta.artists?.[0] || { name: meta.artist, id: '' };
      if (who.name) {
        const a = artists.get(who.name) || { name: who.name, id: who.id || '', n: 0, ms: 0, cover: meta.cover };
        a.n += n; a.ms += t; artists.set(who.name, a);
      }
      total += t; plays += n;
    }
    ms += total;
    days.push([k, total]);
  }
  // série : le plus grand nombre de jours d'affilée avec de la musique
  let streak = 0, run = 0, prev = 0;
  for (const [k] of days) { const n = Math.round(dayDate(k) / 86400_000); run = n - prev === 1 ? run + 1 : 1; prev = n; streak = Math.max(streak, run); }
  const born = (at) => dayKey(new Date(at));
  const fresh = [...tracks.values()].filter((e) => e.track.first && born(e.track.first) >= from && born(e.track.first) <= to).length;
  return {
    ms, plays, streak, hours,
    tracks: [...tracks.values()].sort((a, b) => b.n - a.n || b.ms - a.ms),
    artists: [...artists.values()].sort((a, b) => b.ms - a.ms),
    peak: ms ? hours.indexOf(Math.max(...hours)) : -1,
    best: [...days].sort((a, b) => b[1] - a[1])[0] || null,
    // « découvertes » : seulement si l'on écoutait déjà avant (sinon tout serait une découverte)
    fresh: data.first && born(data.first) < from ? fresh : 0,
  };
}
