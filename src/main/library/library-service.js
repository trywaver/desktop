// Gestionnaire de bibliothèque : SOURCE DE VÉRITÉ des titres possédés par l'utilisateur.
//  - fichiers locaux (dossiers surveillés, scan incrémental)
//  - titres de catalogues externes « enregistrés » (streams), sans fichier
// Ne sait rien de la lecture audio ni des services externes : il stocke et indexe.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { readJSON, debouncedWriter } from '../core/json-store.js';
import { AUDIO_EXT, TRACK_SCHEMA, readTrack } from './metadata.js';
import { sideFile, oldSideFile, readSide } from './side-file.js';

const LIBRARY_VERSION = 2;
const SCAN_CONCURRENCY = 6;

async function* walk(dir) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
  // dossier déjà normalisé (path.resolve) : même chemin qu'avec path.join, sans tout ré-analyser à chaque fichier
  const base = dir.endsWith(path.sep) ? dir : dir + path.sep;
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const full = base + e.name;
    if (e.isDirectory()) yield* walk(full);
    else if (e.isFile() && AUDIO_EXT.has(path.extname(e.name).toLowerCase())) yield full;
  }
}

export const isWithin = (root, p) => {
  const rel = path.relative(root, p);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
};
// Même dossier ou même fichier : sous Windows, « C:Musique » et « c:musique » sont un seul dossier
// (sans ça, un dossier ajouté deux fois avec une casse différente faisait apparaître chaque titre en double)
const pathKey = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
const contains = (root, p) => pathKey(root) === pathKey(p) || isWithin(root, p);
// Liste de dossiers sans doublon ni dossier déjà inclus dans un autre
function tidyFolders(list) {
  const out = [];
  for (const raw of list) {
    if (typeof raw !== 'string' || !raw) continue;
    const dir = path.resolve(raw);
    if (out.some((x) => contains(x, dir))) continue;
    for (let i = out.length - 1; i >= 0; i--) if (contains(dir, out[i])) out.splice(i, 1);
    out.push(dir);
  }
  return out;
}

export function createLibrary({ file, covers, onProgress, onChange, migrate }) {
  let state = { version: LIBRARY_VERSION, folders: [], tracks: [], streams: [], files: [], hidden: [] };
  let byPath = new Map(); // id → chemin
  let byId = new Map();   // id → track (local + stream)
  const writer = debouncedWriter(file, () => state, 250);

  function reindex() {
    byPath = new Map(state.tracks.map((t) => [t.id, t.path]));
    byId = new Map([...state.tracks, ...state.streams].map((t) => [t.id, t]));
  }
  const snapshot = () => ({ folders: state.folders, tracks: [...state.tracks, ...state.streams] });
  const changed = () => { reindex(); onChange?.(snapshot()); return writer.schedule(); };

  async function load() {
    const raw = await readJSON(file, null);
    if (raw) state = { version: LIBRARY_VERSION, folders: raw.folders || [], tracks: raw.tracks || [], streams: raw.streams || [], files: raw.files || [], hidden: raw.hidden || [] };
    // Waver 1.x : pas de champ « kind »
    for (const t of state.tracks) t.kind = 'local';
    for (const t of state.streams) { t.kind = 'stream'; t.stream = true; }
    // dossiers enregistrés en double par une version précédente (casse différente, dossier dans un autre)
    const folders = tidyFolders(state.folders);
    const tidied = folders.length !== state.folders.length || folders.some((f, i) => f !== state.folders[i]);
    if (tidied) state.folders = folders;
    const touched = migrate ? migrate(state) : false;
    reindex();
    if (touched || tidied || raw?.version !== LIBRARY_VERSION) writer.now();
    if (tidied) scan().catch(() => {});
  }

  function ensureFolder(dir) {
    dir = path.resolve(dir);
    if (state.folders.some((x) => contains(x, dir))) return false;
    state.folders = state.folders.filter((x) => !contains(dir, x));
    state.folders.push(dir);
    foldersMoved = true;
    return true;
  }

  // Scan incrémental : un fichier n'est relu que si sa date/taille change ou si le schéma évolue.
  // Un scan demandé pendant un autre est replanifié (Waver 1.x renvoyait l'ancien scan,
  // un dossier ajouté pendant une analyse n'était donc pas lu).
  // background : analyse du démarrage. Si rien n'a bougé sur le disque, elle s'arrête là : ni bibliothèque réécrite, ni
  // page d'accueil entièrement refaite pour rien une seconde après l'ouverture.
  let running = null, again = false, foldersMoved = false;
  function scan({ background = false } = {}) {
    if (running) { again = true; return running; }
    running = (async () => {
      do {
        again = false;
        await runScan(background);
        background = false;
      } while (again);
      return snapshot();
    })().finally(() => { running = null; });
    return running;
  }

  async function runScan(background) {
    covers.clearFolderCache();
    const old = new Map(state.tracks.map((t) => [t.path, t]));
    const files = [];
    const seen = new Set();
    const hidden = new Set(state.hidden || []);
    const add = (f) => { const k = pathKey(f); if (!seen.has(k) && !hidden.has(k)) { seen.add(k); files.push(f); } };
    for (const folder of state.folders) {
      for await (const f of walk(folder)) add(f);
    }
    // fichiers ajoutés un par un (hors dossiers surveillés)
    for (const f of (state.files || [])) if (AUDIO_EXT.has(path.extname(f).toLowerCase())) add(f);
    const out = new Array(files.length);
    let done = 0, i = 0;
    const report = () => onProgress?.({ done, total: files.length });
    const worker = async () => {
      while (i < files.length) {
        const idx = i++;
        const f = files[idx];
        try {
          const st = await fsp.stat(f);
          const prev = old.get(f);
          const fresh = prev && prev.mtime === st.mtimeMs && prev.size === st.size && prev.schema === TRACK_SCHEMA;
          out[idx] = fresh ? prev : await readTrack(f, st, covers);
        } catch { out[idx] = null; }
        if (++done % 25 === 0) report();
      }
    };
    await Promise.all(Array.from({ length: SCAN_CONCURRENCY }, worker));
    const tracks = out.filter(Boolean);
    report();
    if (background && !foldersMoved && tracks.length === state.tracks.length && tracks.every((t, k) => t === state.tracks[k])) return;
    foldersMoved = false;
    state.tracks = tracks;
    await changed();
  }

  return {
    load,
    scan,
    snapshot,
    get: (id) => byId.get(id) || null,
    pathOf: (id) => byPath.get(id) || null,
    folders: () => [...state.folders],
    findByUrl: (url) => state.tracks.find((t) => t.url === url) || null,

    async addFolders(list) {
      for (const f of list) {
        let dir = f;
        try { if (!(await fsp.stat(f)).isDirectory()) dir = path.dirname(f); } catch { continue; }
        ensureFolder(dir);
      }
      return scan();
    },
    async removeFolder(dir) {
      state.folders = state.folders.filter((x) => x !== dir);
      return scan();
    },
    ensureFolder,

    // Ajouter des fichiers audio un par un (hors dossiers surveillés)
    async addFiles(list) {
      state.files = state.files || [];
      const existing = new Set(state.files.map(pathKey));
      const hidden = new Set(state.hidden || []);
      for (const f of list) {
        const p = path.resolve(f);
        if (!AUDIO_EXT.has(path.extname(p).toLowerCase())) continue;
        const k = pathKey(p);
        hidden.delete(k); // un fichier ré-ajouté réapparaît
        if (!existing.has(k)) { existing.add(k); state.files.push(p); }
      }
      state.hidden = [...hidden];
      return scan();
    },
    // Retirer des titres locaux de la bibliothèque SANS toucher au fichier sur le disque :
    // on les masque pour qu'ils ne reviennent pas au prochain scan.
    async removeLocal(ids) {
      const keys = new Set(ids.map((id) => byPath.get(id)).filter(Boolean).map(pathKey));
      if (!keys.size) return snapshot();
      state.hidden = [...new Set([...(state.hidden || []), ...keys])];
      state.files = (state.files || []).filter((f) => !keys.has(pathKey(f)));
      state.tracks = state.tracks.filter((t) => !t.path || !keys.has(pathKey(t.path)));
      await changed();
      return snapshot();
    },

    // Identifiants des titres locaux situés dans un dossier (ou ses sous-dossiers)
    tracksIn: (dir) => {
      const root = path.resolve(dir);
      return state.tracks.filter((t) => t.path && contains(root, t.path)).map((t) => t.id);
    },

    // Métadonnées locales choisies par l'utilisateur (pochette / artiste / titre / album) :
    // écrites dans « <fichier>.waver.json » (relu à chaque scan) puis le titre est relu tout de suite,
    // car changer ce fichier ne modifie pas la date du fichier audio (le scan incrémental le croirait à jour).
    async applyLocalMeta(id, patch) {
      const file = byPath.get(id);
      if (!file || !patch || typeof patch !== 'object') return null;
      let data = {};
      try { const j = await readSide(file); if (j && typeof j === 'object') data = j; } catch { /* pas de fichier compagnon */ }
      for (const k of ['title', 'artist', 'album', 'cover']) {
        if (!(k in patch) || patch[k] == null) continue;
        const v = String(patch[k]).trim();
        if (v) data[k] = v; else delete data[k]; // champ vide = on retire la surcharge
      }
      try {
        if (Object.keys(data).length) await fsp.writeFile(sideFile(file), JSON.stringify(data));
        else await fsp.unlink(sideFile(file)).catch(() => {});
        await fsp.unlink(oldSideFile(file)).catch(() => {}); // repris dans le nouveau
      } catch { /* dossier en lecture seule : on met au moins à jour l'affichage */ }
      try {
        const st = await fsp.stat(file);
        const t = await readTrack(file, st, covers);
        const idx = state.tracks.findIndex((x) => x.id === id);
        if (idx >= 0) state.tracks[idx] = t; else state.tracks.push(t);
        await changed();
        return t;
      } catch { return null; }
    },

    // Titres de catalogue enregistrés (sans fichier)
    async addStreams(list) {
      const ids = [];
      for (const t of list) {
        if (!byId.has(t.id)) { state.streams.push(t); byId.set(t.id, t); }
        ids.push(t.id);
      }
      await changed();
      return ids;
    },
    async removeStreams(ids) {
      const rm = new Set(ids);
      state.streams = state.streams.filter((t) => !rm.has(t.id));
      await changed();
    },
  };
}
