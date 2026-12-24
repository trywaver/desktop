// Mise à jour automatique (Windows, Waver installé avec Waver-Setup.exe, installateur NSIS d'electron-builder).
//
// Waver lit un petit fichier version.json publié en ligne (adresse : « waver.updateUrl » dans package.json, ou la
// variable WAVER_UPDATE_URL). scripts/build-exe.mjs écrit ce fichier à côté de release\Waver-Setup.exe : pour publier
// une version, il suffit de déposer ces DEUX fichiers au même endroit (n'importe quel hébergement en https).
//
//   { "version": "2.0.0", "build": "2.0.0-20261203-101500", "url": "Waver-Setup.exe", "sha256": "…", "size": 123 }
//
// Une version est nouvelle si son numéro est plus grand ou, à numéro égal, si elle a été construite après la nôtre
// (une simple reconstruction compte) : voir update-version.js. Le nouvel installateur est téléchargé en arrière-plan, vérifié
// (taille, SHA-256), puis lancé en mode silencieux : tout de suite si on clique « Redémarrer », sinon à la
// fermeture de Waver. Les données (%APPDATA%\Waver) ne sont jamais touchées.
import { app, net } from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { UPDATE_PUBLIC_KEY } from './update-key.js';
import { verifyManifest } from './update-signature.js';
import { isNewer } from './update-version.js';
import { isInstalled } from './taskbar.js';

const FIRST_CHECK = 25_000;             // après le démarrage : laisse Waver s'ouvrir tranquillement
const EVERY = 4 * 3600_000;             // puis toutes les 4 heures

function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }

export function createUpdater({ onStatus = () => {} } = {}) {
  const appDir = app.getAppPath();
  const pkg = readJson(path.join(appDir, 'package.json')) || {};
  const own = { version: app.getVersion(), build: readJson(path.join(appDir, 'build.json'))?.build || '' };
  const feed = (process.env.WAVER_UPDATE_URL || pkg.waver?.updateUrl || '').trim();

  const installed = isInstalled();

  let state = { status: 'idle', version: own.version, build: own.build, available: null, progress: 0, error: '' };
  let timer = 0, busy = false, readyFile = null, readyHash = '', installing = false;
  const set = (patch) => { state = { ...state, ...patch }; onStatus(state); };

  const enabled = () => !!feed && /^https:\/\//i.test(feed) && (installed || process.env.WAVER_UPDATE_TEST === '1');
  const tempDir = () => path.join(app.getPath('temp'), 'WaverUpdate');

  async function fetchManifest() {
    const res = await net.fetch(`${feed}${feed.includes('?') ? '&' : '?'}t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const m = await res.json();
    if (!m?.version || !m?.url) throw new Error('version.json incomplet');
    // signé avec la clé privée de Waver (scripts/release-key.mjs) : un version.json modifié, ou un SHA-256 qui
    // désignerait un autre installateur, est refusé avant tout téléchargement
    if (!verifyManifest(m, UPDATE_PUBLIC_KEY)) throw new Error('mise à jour non signée par Waver : refusée');
    return { ...m, url: new URL(m.url, feed).href };
  }

  async function download(m) {
    await fsp.mkdir(tempDir(), { recursive: true });
    const name = `WaverSetup-${String(m.build || m.version).replace(/[^\w.-]/g, '-')}.exe`;
    const file = path.join(tempDir(), name);
    // déjà téléchargé et intact : rien à refaire
    if (fs.existsSync(file) && await sha256(file) === m.sha256.toLowerCase()) return file;
    const res = await net.fetch(m.url);
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const total = Number(res.headers.get('content-length')) || m.size || 0;
    const part = `${file}.part`;
    const out = fs.createWriteStream(part);
    let got = 0, lastSent = 0;
    try {
      for await (const chunk of res.body) {
        got += chunk.length;
        if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
        const now = Date.now();
        if (total && now - lastSent > 250) { lastSent = now; set({ progress: Math.min(0.99, got / total) }); }
      }
    } finally { await new Promise((r) => out.end(r)); }
    if (got !== m.size) throw new Error('téléchargement incomplet');
    if (await sha256(part) !== m.sha256.toLowerCase()) throw new Error('fichier corrompu (SHA-256)');
    await fsp.rm(file, { force: true });
    await fsp.rename(part, file);
    // anciens installateurs téléchargés
    for (const f of await fsp.readdir(tempDir()).catch(() => [])) if (f !== name) fsp.rm(path.join(tempDir(), f), { force: true }).catch(() => {});
    return file;
  }

  async function check({ manual = false } = {}) {
    if (!enabled()) { if (manual) set({ status: feed ? 'portable' : 'off' }); return state; }
    if (busy || installing || state.status === 'ready') return state;
    busy = true;
    try {
      set({ status: 'checking', error: '' });
      const m = await fetchManifest();
      if (!isNewer(m, own)) { set({ status: 'latest', available: null }); return state; }
      set({ status: 'downloading', available: { version: m.version, build: m.build || '', notes: m.notes || '' }, progress: 0 });
      readyFile = await download(m);
      readyHash = m.sha256.toLowerCase();
      set({ status: 'ready', progress: 1 });
    } catch (e) {
      set({ status: 'error', error: String(e?.message || e).slice(0, 160) });
    } finally { busy = false; }
    return state;
  }

  // Lance l'installateur (NSIS, electron-builder) en silencieux, détaché de Waver : il attend la fermeture de Waver,
  // remplace l'installation, puis relance Waver si demandé (--force-run).
  function runSetup(relaunch) {
    if (!readyFile || installing) return false;
    // revérifié juste avant de le lancer : le fichier du dossier temporaire n'a pas pu être échangé entre-temps
    if (!readyHash || hashSync(readyFile) !== readyHash) { readyFile = null; set({ status: 'error', error: 'installateur modifié : refusé' }); return false; }
    installing = true;
    const args = ['/S', '--updated'];
    if (relaunch) args.push('--force-run');
    const child = spawn(readyFile, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return true;
  }

  return {
    get state() { return state; },
    start() {
      if (!enabled()) { set({ status: feed ? 'portable' : 'off' }); return; }
      setTimeout(() => check(), FIRST_CHECK);
      timer = setInterval(() => check(), EVERY);
    },
    check: () => check({ manual: true }),
    // « Redémarrer et mettre à jour »
    installNow() {
      if (state.status !== 'ready') return false;
      if (!runSetup(true)) return false;
      set({ status: 'installing' });
      setTimeout(() => app.quit(), 300);
      return true;
    },
    // à la fermeture : une mise à jour prête s'installe sans rien demander (Waver se rouvrira à jour)
    onQuit() {
      clearInterval(timer);
      if (state.status === 'ready' && !installing) runSetup(false);
    },
  };
}

function hashSync(file) {
  try { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch { return ''; }
}
function sha256(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}
