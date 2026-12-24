// Plantage de l'interface : la page est rechargée, et le plantage noté sur ce PC (plantages.json, jamais envoyé).
//
// Quand le processus qui dessine une fenêtre s'arrête, Electron laisse la fenêtre ouverte, vide : écran noir, sans musique,
// jusqu'à ce que Waver soit quitté à la main. Chromium relance seul ses autres processus (carte graphique, son, réseau) :
// leurs plantages sont seulement notés, ils précèdent parfois celui de l'interface.
import os from 'node:os';
import { readJSON, writeJSON } from './core/json-store.js';

const KEEP = 30; // plantages gardés dans le fichier
const MAX = 3, SPAN_MS = 5 * 60_000; // au-delà de 3 rechargements en 5 minutes, recharger ne répare rien : on s'arrête
const DELAY_MS = 300; // le processus mort finit de se fermer
const MB = 1024 * 1024;

// context : état de Waver à noter (fenêtre réduite, mini-lecteur…), sans titre ni artiste
// onReload : appelé juste avant de recharger la page principale ; first = premier plantage de la période
export function createCrashGuard({ app, file, build = '', context = () => ({}), onReload = () => {}, now = Date.now, wait = setTimeout }) {
  const started = now();
  let quitting = false, reloads = [], saving = Promise.resolve();
  app.on('before-quit', () => { quitting = true; });

  function note(what) {
    let extra = {};
    try {
      extra = {
        ...context(), freeMB: Math.round(os.freemem() / MB),
        processes: app.getAppMetrics().map((p) => ({ type: p.type, MB: Math.round((p.memory?.privateBytes || 0) / 1024) })),
      };
    } catch { /* l'essentiel est déjà dans what */ }
    const line = { at: new Date(now()).toISOString(), build, minutes: Math.round((now() - started) / 60_000), ...what, ...extra };
    console.error('[plantage]', JSON.stringify(line));
    saving = saving.then(async () => {
      const list = await readJSON(file, []);
      await writeJSON(file, [...(Array.isArray(list) ? list : []), line].slice(-KEEP));
    }).catch((e) => console.error('[plantage] enregistrement', e));
  }

  app.on('render-process-gone', (_e, wc, d) => {
    if (quitting || d.reason === 'clean-exit') return;
    const page = /\/mini\.html/.test(wc.getURL()) ? 'mini' : 'main';
    reloads = reloads.filter((t) => now() - t < SPAN_MS);
    const reload = reloads.length < MAX;
    note({ page, reason: d.reason, code: d.exitCode, reload });
    if (!reload) return;
    const first = !reloads.length;
    reloads.push(now());
    wait(() => {
      if (quitting || wc.isDestroyed()) return;
      if (page === 'main') onReload({ first });
      wc.reload();
    }, DELAY_MS);
  });
  app.on('child-process-gone', (_e, d) => {
    if (quitting || d.reason === 'clean-exit') return;
    note({ page: '', process: d.name || d.serviceName || d.type, reason: d.reason, code: d.exitCode, reload: false });
  });

  return { saved: () => saving };
}
