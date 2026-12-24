// Statistiques d'écoute, semaine par semaine (du lundi au dimanche) : calculées sur l'ordinateur à partir du même
// journal que le bilan du mois (main/library/listen-log.js), dès la première écoute.
import { locale } from '../core/i18n.js';
import { dayDate, dayKey, recapOf } from './recap.js';

export const TOP = 10;

/** lundi (aaaa-mm-jj) de la semaine d'un jour : c'est l'identifiant de la semaine */
export function mondayOf(k) {
  const d = dayDate(k);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return dayKey(d);
}
/** semaine décalée de n semaines */
export function shiftWeek(week, n) { const d = dayDate(week); d.setDate(d.getDate() + 7 * n); return dayKey(d); }
export function weekRange(week) { const d = dayDate(week); d.setDate(d.getDate() + 6); return { from: week, to: dayKey(d) }; }

/** semaines où quelque chose a été écouté, la plus récente d'abord */
export const weeksOf = (data) => [...new Set(Object.keys(data.days).map(mondayOf))].sort().reverse();

/** « 14–20 décembre », avec l'année si ce n'est pas celle en cours */
export function weekName(week, now = new Date()) {
  const { from, to } = weekRange(week), y = now.getFullYear(), a = dayDate(from), b = dayDate(to);
  const same = a.getFullYear() === y && b.getFullYear() === y;
  return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'long', ...(same ? {} : { year: 'numeric' }) }).formatRange(a, b);
}

/** la semaine : { …recapOf, artists: [{ …, weeks }], tracks: [{ …, weeks }] } ; weeks : semaines d'affilée dans le top 10,
 *  celle-ci comprise (0 hors du top 10) */
export function weekStats(data, week) {
  const r = recapOf(data, weekRange(week));
  const ids = { artists: (a) => a.name, tracks: (t) => t.id };
  const run = { artists: new Map(), tracks: new Map() };
  let still = { artists: r.artists.slice(0, TOP).map(ids.artists), tracks: r.tracks.slice(0, TOP).map(ids.tracks) };
  for (let w = week, past = r; still.artists.length || still.tracks.length;) {
    for (const k of ['artists', 'tracks']) for (const id of still[k]) run[k].set(id, (run[k].get(id) || 0) + 1);
    w = shiftWeek(w, -1);
    past = recapOf(data, weekRange(w));
    const next = {};
    for (const k of ['artists', 'tracks']) { const top = new Set(past[k].slice(0, TOP).map(ids[k])); next[k] = still[k].filter((id) => top.has(id)); }
    still = next;
  }
  return {
    ...r,
    artists: r.artists.map((a) => ({ ...a, weeks: run.artists.get(a.name) || 0 })),
    tracks: r.tracks.map((t) => ({ ...t, weeks: run.tracks.get(t.id) || 0 })),
  };
}
