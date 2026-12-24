// Journal d'écoute par jour, pour le bilan du mois. L'historique (collection.json) ne garde que les 2 000 dernières
// écoutes et voyage à chaque lancement ; ici, chaque jour tient en quelques lignes (temps et nombre d'écoutes par titre),
// gardées 13 mois, et lues seulement quand on ouvre le bilan. Tout reste sur l'ordinateur.
//   { v, first, days: { '2026-12-17': { h: { 22: ms }, t: { id: [écoutes, ms] } } }, meta: { id: { … , first } } }
import { readJSON, debouncedWriter } from '../core/json-store.js';

const KEEP_DAYS = 400;
const day = (at) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export function createListenLog({ file }) {
  let data = null, loading = null;
  const writer = debouncedWriter(file, () => data, 2000);

  function put({ id, at, ms, track }) {
    const key = day(at), d = (data.days[key] ||= { h: {}, t: {} }), hour = new Date(at).getHours(), t = (d.t[id] ||= [0, 0]);
    t[0]++; t[1] += ms;
    d.h[hour] = (d.h[hour] || 0) + ms;
    if (!data.first || at < data.first) data.first = at;
    const m = data.meta[id];
    if (track && !m) data.meta[id] = { ...track, first: at };
    else if (m && at < m.first) m.first = at;
  }
  function prune() {
    const limit = day(Date.now() - KEEP_DAYS * 86400_000), used = new Set();
    for (const k of Object.keys(data.days)) if (k < limit) delete data.days[k]; else for (const id in data.days[k].t) used.add(id);
    for (const id of Object.keys(data.meta)) if (!used.has(id)) delete data.meta[id];
  }
  // première fois : les écoutes déjà dans l'historique comptent (celles reprises de Waver 1.x n'ont ni date ni durée)
  const load = (history) => (loading ||= readJSON(file, null).then((d) => {
    if (d?.days && d.meta) { data = d; prune(); return; }
    data = { v: 1, first: 0, days: {}, meta: {} };
    for (const h of history()) if (h?.id && h.ms > 0) put(h);
    return writer.schedule();
  }));

  return {
    async add(entry, history) { await load(history); put(entry); return writer.schedule(); },
    async all(history) { await load(history); return data; },
    clear() { loading = Promise.resolve(); data = { v: 1, first: 0, days: {}, meta: {} }; return writer.schedule(); },
  };
}
