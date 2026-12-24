// Imports de playlists : un travail par playlist, quelle que soit sa longueur.
//
//   lecture de la liste (lien ou fichier) → correspondance titre par titre → enregistrement en une fois
//
// Un travail tourne dans le processus principal : l'interface reste libre, et le quitter des yeux ne l'arrête pas.
//   - L'ordre est celui de la liste d'origine ; un morceau retrouvé deux fois n'est gardé qu'une fois (compté à part).
//   - Rien n'est perdu en silence : chaque titre non repris est listé avec sa raison, et peut être retenté.
//   - Réseau coupé ou service qui refuse un moment : le travail attend (10 s, 20 s… 60 s au plus) et reprend où il en
//     était. Waver fermé en plein milieu : l'avancement est dans imports.json, il continue au lancement suivant.
//   - Un seul import à la fois, les autres attendent leur tour (les services n'aiment pas les rafales).
// L'interface crée la playlist (elle seule tient les playlists) : elle réclame chaque résultat une fois (claim), y
// compris celui d'un import fini pendant qu'elle n'était pas là.
import crypto from 'node:crypto';
import { readJSON, writeJSON } from '../core/json-store.js';

const AT_ONCE = 6;          // recherches simultanées
const KEEP = 12;            // comptes rendus gardés
const WAITS = [10, 20, 40, 60]; // secondes d'attente après une panne du réseau
const ACTIVE = new Set(['queued', 'reading', 'matching', 'waiting', 'saving', 'downloading']);

export function createImportJobs({ catalog, library, youtube, imports, file, onProgress = () => {}, onFinished = () => {}, waits = WAITS }) {
  let jobs = [], running = null;
  // au plus une écriture toutes les 2 s, mais toujours une : les titres arrivent sans pause, un enregistrement qui
  // attendrait le calme n'aurait lieu qu'à la fin
  let saving = null;
  const save = () => {
    if (!file || saving) return;
    saving = setTimeout(() => {
      saving = null;
      writeJSON(file, { v: 1, jobs: jobs.filter((j) => j.items || j.url).map(({ stop, wake, ...j }) => j) }).catch((e) => console.error('[import] enregistrement', e.message));
    }, 2000);
  };
  const find = (id) => jobs.find((j) => j.id === id) || null;

  const progress = (j, extra = {}) => onProgress({
    id: j.id, state: j.state, name: j.name || '', done: j.done || 0, total: j.items?.length || 0, missing: j.lost || 0, mode: j.mode, error: j.error || '', ...extra,
  });
  // Ce que l'interface montre d'un import terminé
  const report = (j) => ({
    id: j.id, ok: j.state === 'done', name: j.name, url: j.url || '', ids: j.ids || [], total: j.items?.length || j.total || 0, at: j.at, playlistId: j.playlistId || '',
    duplicates: j.duplicates || 0, missing: j.missing || [], limited: j.limited || 0, announced: j.announced || 0, service: j.service || '', mode: j.mode, error: j.error || '',
  });

  function create({ url = '', list = null, mode }) {
    const j = {
      id: crypto.randomBytes(6).toString('hex'), url, mode: mode === 'download' ? 'download' : 'stream', at: Date.now(), state: 'queued', done: 0, lost: 0,
      name: list?.name || '', service: list?.service || '', items: list ? list.items : null, found: list ? list.items.map(() => null) : null, claimed: false,
    };
    jobs.unshift(j);
    const ended = jobs.filter((x) => !ACTIVE.has(x.state));
    for (const old of ended.slice(KEEP)) jobs.splice(jobs.indexOf(old), 1);
    return j;
  }

  // ---- lecture : la liste complète, ou ses titres déjà prêts (YouTube, SoundCloud) ----
  async function read(j) {
    if (j.items) return; // liste venue d'un fichier, ou déjà lue avant une coupure
    save(); // un lien pas encore lu se reprend aussi
    j.state = 'reading'; progress(j);
    const list = await catalog.readLink(j.url);
    Object.assign(j, { name: list.name, service: list.service, limited: list.limited || 0, announced: list.announced || 0 });
    if (list.entries) {
      j.items = list.entries.map((e) => ({ title: e.title, artist: e.artist, ...(e.gone ? { gone: true } : {}) }));
      j.found = list.entries.map((e) => (e.gone ? { why: 'gone' } : catalog.toTrack(e)));
    } else {
      j.items = list.items;
      j.found = list.items.map(() => null);
    }
    save();
  }

  // ---- correspondance ----
  const pause = (j, ms) => new Promise((res) => {
    const t = setTimeout(() => { j.wake = null; res(); }, ms);
    j.wake = () => { clearTimeout(t); j.wake = null; res(); };
  });
  async function match(j) {
    const left = j.found.flatMap((f, i) => (f ? [] : [i]));
    j.lost = j.found.filter((f) => f?.why).length;
    j.done = j.items.length - left.length;
    j.state = 'matching'; progress(j);
    let at = 0, down = 0, hold = null;
    // réseau en panne : tous les ouvriers attendent la même reprise
    const rest = (why) => (hold ||= (async () => {
      console.warn('[import] en attente :', why);
      j.state = 'waiting'; progress(j);
      await pause(j, waits[Math.min(down++, waits.length - 1)] * 1000);
      if (!j.stop) { j.state = 'matching'; progress(j); }
    })().finally(() => { hold = null; }));
    const worker = async () => {
      while (at < left.length && !j.stop) {
        const i = left[at++], item = j.items[i];
        for (let tries = 0; !j.stop; tries++) {
          try {
            const hit = await youtube.match(item);
            down = 0;
            // titre et artiste de la playlist d'origine : plus propres que ceux du catalogue
            j.found[i] = hit ? catalog.toTrack({ ...hit, title: item.title, artist: item.artist || hit.artist }) : { why: 'notfound' };
            break;
          } catch (e) {
            // une seule erreur : on retente aussitôt ; ensuite c'est le réseau (ou le service) qui ne répond plus
            if (tries >= 1) await rest(e.message);
          }
        }
        if (!j.found[i]) return; // arrêté
        j.done++;
        if (j.found[i].why) j.lost++;
        progress(j, { title: item.title });
        save();
      }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, left.length) }, worker));
  }

  // ---- fin : un morceau une seule fois, dans l'ordre ; les titres non repris avec leur raison ----
  async function finish(j) {
    const seen = new Set(), keep = [];
    j.duplicates = 0;
    for (const f of j.found) {
      if (!f || f.why) continue;
      if (seen.has(f.id)) { j.duplicates++; continue; }
      seen.add(f.id); keep.push(f);
    }
    j.state = j.mode === 'download' ? 'downloading' : 'saving'; progress(j, j.mode === 'download' ? { done: 0, total: keep.length } : {});
    if (j.mode === 'download') {
      const got = await imports.downloadEntries(keep, (p) => progress(j, p), () => j.stop === 'drop');
      j.ids = keep.map((t) => got.get(t.id)).filter(Boolean);
      for (const [i, f] of j.found.entries()) if (f && !f.why && !got.has(f.id)) j.found[i] = { why: 'download' };
    } else j.ids = keep.length ? await library.addStreams(keep) : [];
    j.missing = j.found.flatMap((f, i) => (!f || f.why ? [{ n: i + 1, title: j.items[i].title, artist: j.items[i].artist || '', why: f?.why || 'stopped' }] : []));
    // la suite n'a plus besoin des fiches complètes : seulement de l'ordre, pour un nouvel essai
    j.found = j.found.map((f) => (f && !f.why ? { id: f.id, ok: 1 } : f));
    j.state = 'done'; j.claimed = false; j.done = j.items.length;
    if (!j.ids.length) throw Object.assign(new Error('Aucun titre trouvé'), { report: true });
  }

  async function run(j) {
    try {
      await read(j);
      if (!j.items.length) throw new Error('Playlist vide ou illisible');
      if (j.stop !== 'drop') await match(j);
      if (j.stop === 'drop') { jobs = jobs.filter((x) => x !== j); j.state = 'canceled'; save(); progress(j); return { id: j.id, ok: false, canceled: true }; }
      await finish(j);
    } catch (e) {
      j.state = 'error'; j.error = String(e.message || e);
      if (!e.report) jobs = jobs.filter((x) => x !== j); // rien à garder : la liste n'a pas pu être lue
      save(); progress(j);
      return report(j);
    }
    save(); progress(j);
    const r = report(j);
    onFinished(r);
    return r;
  }

  // un à la fois, dans l'ordre des demandes
  function enqueue(j) {
    const prev = running || Promise.resolve();
    const mine = prev.then(() => run(j), () => run(j));
    running = mine.catch(() => {});
    progress(j);
    return mine;
  }

  // Un titre déjà trouvé ne garde que son identifiant après la fin : sa fiche revient de la bibliothèque
  const whole = (f) => (f?.ok ? library.get(f.id) || catalog.known(f.id) || null : f);

  // ce qui était là avant la fermeture de Waver : lu une fois, avant la première réponse à l'interface
  let before = null, old = [];
  const load = () => (before ||= (async () => {
    const d = file ? await readJSON(file, null) : null;
    if (d?.v !== 1 || !Array.isArray(d.jobs)) return;
    old = d.jobs.filter((j) => j?.id && (Array.isArray(j.items) && Array.isArray(j.found) ? true : ACTIVE.has(j.state) && j.url));
    jobs = [...jobs, ...old];
  })());

  return {
    load,
    // Travaux interrompus par la fermeture de Waver : repris
    async resume() {
      await load();
      for (const j of old.splice(0).reverse()) {
        if (!ACTIVE.has(j.state) || !jobs.includes(j)) continue;
        for (const f of j.found || []) if (f?.id && !f.ok) catalog.remember([f]);
        j.resumed = true;
        enqueue(j);
      }
    },
    importLink: (url, mode) => {
      const twin = jobs.find((j) => j.url === url && ACTIVE.has(j.state));
      if (twin) return Promise.resolve({ ok: false, busy: true, id: twin.id });
      return enqueue(create({ url, mode }));
    },
    importList: (list, mode) => enqueue(create({ list, mode })),
    // keep : garde ce qui est déjà retrouvé, le reste pourra être repris ; sinon l'import est oublié
    stop(id, keep) {
      const j = find(id);
      if (!j || !ACTIVE.has(j.state)) return false;
      j.stop = keep ? 'keep' : 'drop';
      j.wake?.();
      return true;
    },
    // nouvel essai des titres manquants ; la playlist créée est complétée à leur place
    retry(id) {
      const j = find(id);
      if (!j || ACTIVE.has(j.state)) return null;
      j.found = j.found.map((f) => (f?.why === 'gone' ? f : f?.why ? null : whole(f)));
      Object.assign(j, { state: 'queued', stop: null, error: '', missing: [] });
      return enqueue(j);
    },
    forget(id) { const j = find(id); if (j && !ACTIVE.has(j.state)) { jobs = jobs.filter((x) => x !== j); save(); } },
    // la première demande a le résultat, les suivantes non : une playlist n'est jamais créée deux fois
    claim(id) { const j = find(id); if (!j || j.state !== 'done' || j.claimed) return false; j.claimed = true; save(); return true; },
    link(id, playlistId) { const j = find(id); if (j) { j.playlistId = playlistId; save(); } },
    state: () => load().then(() => ({
      active: jobs.filter((j) => ACTIVE.has(j.state)).map((j) => ({ id: j.id, state: j.state, name: j.name, done: j.done, total: j.items?.length || 0, missing: j.lost, mode: j.mode, resumed: !!j.resumed })).reverse(),
      unclaimed: jobs.filter((j) => j.state === 'done' && !j.claimed).map(report).reverse(),
      reports: jobs.filter((j) => j.state === 'done' && j.claimed).map(report),
    })),
  };
}
