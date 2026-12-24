// Sauvegarde et restauration de toutes les données de Waver dans un seul fichier (.waverbackup : JSON compressé gzip).
//
// Dedans : la bibliothèque, les playlists, les coups de cœur et l'historique, les recommandations, les genres,
// la couleur du cadre de la fenêtre, les logos d'artistes enregistrés, et les réglages de l'interface
// (localStorage « waver:* », envoyés par le renderer). Pas dedans : les fichiers de musique eux-mêmes (la bibliothèque
// garde leurs chemins), les pochettes (recréées), les caches et yt-dlp.
//
// Restauration en deux temps, parce que les services gardent leurs données en mémoire et les réécrivent :
//   1. stage() vérifie le fichier, fait une copie des données actuelles (backups/avant-restauration-….waverbackup),
//      puis dépose le contenu dans restore-pending/ ; Waver redémarre ;
//   2. applyPendingRestore() remplace les fichiers au démarrage, avant qu'aucun service ne les lise, et laisse les
//      réglages de l'interface dans restore-local.json, que boot.js remet en place avant de les charger.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { renameLocal } from './old-name.js';

const gzip = promisify(zlib.gzip), gunzip = promisify(zlib.gunzip);

export const FORMAT = 'waver-backup';
export const EXT = 'waverbackup';
export const OLD_EXT = 'rainbackup'; // sauvegardes faites avant le changement de nom : toujours lues
const FORMATS = [FORMAT, 'rain-backup'];
const FILES = ['library.json', 'playlists.json', 'collection.json', 'listens.json', 'recommend.json', 'taste.json', 'genres.json', 'window.json'];
const WM_FILE = /^wordmarks\/(?:index\.json|\d{1,15}\.webp)$/;
const LOCAL_KEY = /^(?:waver|rain):[\w.:-]{1,80}$/;
const MAX_BYTES = 300 * 1024 * 1024; // une fois décompressé
const allowed = (rel) => FILES.includes(rel) || WM_FILE.test(rel);
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');

function cleanLocal(local) {
  const out = {};
  for (const [k, v] of Object.entries(local && typeof local === 'object' ? local : {})) {
    if (LOCAL_KEY.test(k) && typeof v === 'string' && v.length < 4e6) { const [key, val] = renameLocal(k, v); out[key] = val; }
  }
  return out;
}

export function createBackup({ dataDir, version = '', build = '' }) {
  const p = (...x) => path.join(dataDir(), ...x);

  async function collect(local) {
    const files = {};
    for (const f of FILES) {
      try { files[f] = { text: await fsp.readFile(p(f), 'utf8') }; } catch { /* fichier pas encore créé */ }
    }
    for (const name of await fsp.readdir(p('wordmarks')).catch(() => [])) {
      const rel = `wordmarks/${name}`;
      if (!WM_FILE.test(rel)) continue; // pas les aperçus en attente (pending/)
      const buf = await fsp.readFile(p('wordmarks', name)).catch(() => null);
      if (buf) files[rel] = name.endsWith('.json') ? { text: buf.toString('utf8') } : { b64: buf.toString('base64') };
    }
    return { format: FORMAT, v: 1, createdAt: new Date().toISOString(), app: { version, build }, files, local: cleanLocal(local) };
  }

  // écrit une sauvegarde complète dans `file`
  async function write(file, local) {
    const doc = await collect(local);
    const buf = await gzip(Buffer.from(JSON.stringify(doc), 'utf8'));
    await fsp.writeFile(`${file}.tmp`, buf);
    await fsp.rename(`${file}.tmp`, file);
    return { size: buf.length, files: Object.keys(doc.files).length, settings: Object.keys(doc.local).length };
  }

  // lit et vérifie une sauvegarde : seulement les fichiers connus, JSON valides, aucun chemin ailleurs
  async function read(file) {
    const raw = await fsp.readFile(file);
    let text;
    try { text = (await gunzip(raw, { maxOutputLength: MAX_BYTES })).toString('utf8'); } catch { throw new Error('fichier illisible : ce n’est pas une sauvegarde de Waver'); }
    let doc;
    try { doc = JSON.parse(text); } catch { throw new Error('sauvegarde abîmée (contenu illisible)'); }
    if (!FORMATS.includes(doc?.format) || doc.v !== 1 || !doc.files || typeof doc.files !== 'object') throw new Error('ce fichier n’est pas une sauvegarde de Waver');
    const files = {};
    for (const [rel, e] of Object.entries(doc.files)) {
      if (!allowed(rel)) continue;
      if (typeof e?.text === 'string') {
        if (rel.endsWith('.json')) { try { JSON.parse(e.text); } catch { throw new Error(`sauvegarde abîmée (${rel})`); } }
        files[rel] = Buffer.from(e.text, 'utf8');
      } else if (typeof e?.b64 === 'string' && rel.endsWith('.webp')) files[rel] = Buffer.from(e.b64, 'base64');
    }
    return { files, local: cleanLocal(doc.local), createdAt: String(doc.createdAt || ''), app: doc.app || {} };
  }

  // prépare la restauration (appliquée au prochain démarrage) après avoir copié les données actuelles
  async function stage(file, currentLocal) {
    const doc = await read(file);
    if (!Object.keys(doc.files).length && !Object.keys(doc.local).length) throw new Error('sauvegarde vide');
    await fsp.mkdir(p('backups'), { recursive: true });
    const safety = p('backups', `avant-restauration-${stamp()}.${EXT}`);
    await write(safety, currentLocal);
    const dir = p('restore-pending');
    await fsp.rm(dir, { recursive: true, force: true });
    await fsp.mkdir(path.join(dir, 'wordmarks'), { recursive: true });
    for (const [rel, buf] of Object.entries(doc.files)) await fsp.writeFile(path.join(dir, ...rel.split('/')), buf);
    // le manifeste en dernier : sans lui, rien n'est appliqué (dépôt interrompu = ignoré)
    await fsp.writeFile(path.join(dir, 'restore.json'), JSON.stringify({ files: Object.keys(doc.files), local: doc.local, createdAt: doc.createdAt }));
    return { safety, createdAt: doc.createdAt, version: String(doc.app?.version || ''), files: Object.keys(doc.files).length };
  }

  // réglages de l'interface restaurés, remis une seule fois au renderer (boot.js)
  function takeLocal() {
    const f = p('restore-local.json');
    try { const o = JSON.parse(fs.readFileSync(f, 'utf8')); fs.rmSync(f, { force: true }); return cleanLocal(o); } catch { return null; }
  }

  return { write, read, stage, takeLocal };
}

// Au démarrage, avant les services : applique une restauration déposée par stage(). Synchrone et sans dépendance.
export function applyPendingRestore(dataDir) {
  const dir = path.join(dataDir, 'restore-pending');
  const man = path.join(dir, 'restore.json');
  if (!fs.existsSync(man)) { if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true }); return null; }
  try {
    const m = JSON.parse(fs.readFileSync(man, 'utf8'));
    const list = (Array.isArray(m.files) ? m.files : []).filter((rel) => typeof rel === 'string' && allowed(rel) && fs.existsSync(path.join(dir, ...rel.split('/'))));
    // logos : ceux de la sauvegarde remplacent ceux enregistrés ici
    if (list.some((rel) => rel.startsWith('wordmarks/'))) {
      const wm = path.join(dataDir, 'wordmarks');
      for (const n of fs.existsSync(wm) ? fs.readdirSync(wm) : []) if (WM_FILE.test(`wordmarks/${n}`)) fs.rmSync(path.join(wm, n), { force: true });
    }
    for (const rel of list) {
      const dst = path.join(dataDir, ...rel.split('/'));
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(dir, ...rel.split('/')), dst);
    }
    fs.writeFileSync(path.join(dataDir, 'restore-local.json'), JSON.stringify(cleanLocal(m.local)));
    fs.rmSync(dir, { recursive: true, force: true });
    return { files: list.length };
  } catch (e) {
    console.error('[sauvegarde] restauration impossible', e);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* rien */ }
    return { error: String(e.message || e) };
  }
}
