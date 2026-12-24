// Pilote de l'outil externe yt-dlp (binaire téléchargé au premier usage dans <userData>/bin).
// Toutes les commandes yt-dlp de Waver passent par ici.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { downloadFile, fetchText } from '../../core/http.js';

const BIN_NAME = process.platform === 'win32' ? 'yt-dlp.exe' : process.platform === 'darwin' ? 'yt-dlp_macos' : 'yt-dlp';
const BIN_URL = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${BIN_NAME}`;
// Empreintes publiées par yt-dlp avec chaque version : un programme téléchargé n'est gardé (et lancé) que si
// son SHA-256 y figure. Un fichier abîmé ou remplacé en route est supprimé sans jamais être exécuté.
const SUMS_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS';

async function fileHash(file) {
  const h = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}
// Télécharge url vers dest et vérifie son empreinte. « latest » peut changer entre les deux requêtes (nouvelle
// version publiée à ce moment-là) : en cas d'écart, un second essai relit les empreintes.
async function verifiedDownload(url, dest, opts = {}) {
  const name = decodeURIComponent(new URL(url).pathname.split('/').pop());
  for (let attempt = 0; attempt < 2; attempt++) {
    const sums = await fetchText(SUMS_URL, { timeout: 20000 });
    const line = sums.split('\n').map((l) => l.trim().split(/\s+\*?/)).find(([, n]) => n === name);
    const expected = /^[0-9a-f]{64}$/i.test(line?.[0] || '') ? line[0].toLowerCase() : '';
    if (!expected) throw new Error(`Empreinte de ${name} introuvable`);
    await downloadFile(url, dest, opts);
    if (await fileHash(dest) === expected) return dest;
    await fsp.rm(dest, { force: true });
  }
  throw new Error(`${name} : empreinte SHA-256 incorrecte, fichier refusé`);
}

// onLine : lignes de la sortie d'erreur (progression) ; onOut : lignes de la sortie standard dès qu'elles arrivent
// (fiches JSON) ; signal : arrête yt-dlp (recherche remplacée par une plus récente)
function run(bin, args, onLine, { onOut, signal } = {}) {
  return new Promise((resolve, reject) => {
    const cp = spawn(bin, args, { windowsHide: true, signal });
    let stdout = '', stderr = '', buf = '', line = '';
    cp.stdout.setEncoding('utf8');
    cp.stderr.setEncoding('utf8');
    cp.stdout.on('data', (d) => {
      stdout += d;
      if (!onOut) return;
      const parts = (line + d).split('\n');
      line = parts.pop();
      parts.forEach(onOut);
    });
    cp.stderr.on('data', (d) => {
      stderr += d; buf += d;
      let nl;
      while ((nl = buf.search(/[\r\n]/)) >= 0) { const line = buf.slice(0, nl); buf = buf.slice(nl + 1); if (line.trim()) onLine?.(line); }
    });
    cp.on('error', reject);
    cp.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}
const errorLine = (stderr, fallback) => stderr.split('\n').reverse().find((l) => /error/i.test(l))?.trim() || fallback;

export function pickThumb(list) {
  if (!Array.isArray(list) || !list.length) return '';
  return [...list].sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0))[0]?.url || '';
}
const flatEntry = (e) => ({
  id: e.id || '', url: e.url || (e.id ? `https://www.youtube.com/watch?v=${e.id}` : ''),
  title: e.title || e.id || '', uploader: e.uploader || e.channel || e.uploader_id || '',
  duration: e.duration || 0, thumb: pickThumb(e.thumbnails),
});

// max : Opus en priorité (itag 251, 48 kHz, plein spectre), puis le plus haut débit, sans les pistes « DRC »
//       à dynamique compressée. Trier d'abord par débit choisissait l'AAC 140 (130 kb/s contre 129) : même débit
//       mais aigus coupés vers 16 kHz et 44,1 kHz rééchantillonné. À débit égal, l'Opus sonne nettement mieux. · standard : AAC 128 kb/s · eco : le plus léger
const FORMATS = {
  max: 'bestaudio[format_id!*=drc]/bestaudio/best',
  standard: 'bestaudio[ext=m4a]/bestaudio[acodec=opus]/bestaudio/best',
  eco: 'worstaudio[abr>=40]/worstaudio/bestaudio',
};

// Windows : yt-dlp.exe « un seul fichier » se décompresse dans %TEMP% (et repasse à l'antivirus) à CHAQUE lancement,
// soit ~1,5 s perdue avant même de contacter YouTube. La version « dossier » (yt-dlp_win.zip) démarre tout de suite.
// Elle est installée en tâche de fond à côté de l'exe, qui reste le secours (et la référence de version : il se met
// à jour avec -U, la version dossier ne le sait pas). WAVER_YTDLP_ONEFILE=1 force l'exe seul.
const FAST_DIR = 'yt-dlp_win';
const FAST_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_win.zip';
const useFast = process.platform === 'win32' && !process.env.WAVER_YTDLP_ONEFILE;

async function findExe(dir, depth = 2) {
  const list = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  if (list.some((d) => d.isFile() && d.name.toLowerCase() === 'yt-dlp.exe')) return path.join(dir, 'yt-dlp.exe');
  if (depth > 0) for (const d of list) if (d.isDirectory() && d.name !== '_internal') { const f = await findExe(path.join(dir, d.name), depth - 1); if (f) return f; }
  return null;
}
// tar.exe de Windows (bsdtar, Windows 10 1803+) sait ouvrir les .zip ; sinon PowerShell
async function unzip(zip, dest) {
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  if (fs.existsSync(tar) && (await run(tar, ['-xf', zip, '-C', dest]).catch(() => ({ code: 1 }))).code === 0) return;
  const ps = ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${dest.replace(/'/g, "''")}' -Force`];
  const r = await run('powershell.exe', ps);
  if (r.code !== 0) throw new Error('Décompression impossible');
}
const versionOf = async (bin) => {
  const r = await run(bin, ['--version']).catch(() => null);
  return r?.code === 0 ? r.stdout.trim() : '';
};

export function createYtDlp({ binDir }) {
  const binPath = () => path.join(binDir(), BIN_NAME);
  let ready = null;
  let fast = null;       // chemin de la version dossier, une fois vérifiée
  let installing = null;

  function ensure() {
    ready ||= (async () => {
      await fsp.mkdir(binDir(), { recursive: true });
      if (useFast) fast = await findExe(path.join(binDir(), FAST_DIR));
      const bin = binPath();
      if (!fast && !fs.existsSync(bin)) {
        await verifiedDownload(BIN_URL, bin);
        if (process.platform !== 'win32') await fsp.chmod(bin, 0o755);
      }
      return bin;
    })().catch((e) => { ready = null; throw e; });
    return ready.then((bin) => fast || bin);
  }

  // Installe (ou remplace) la version dossier : téléchargée et testée à part, puis échangée d'un coup
  function installFast() {
    installing ||= (async () => {
      const dir = binDir(), tmp = path.join(dir, `${FAST_DIR}.new`), zip = path.join(dir, `${FAST_DIR}.zip`);
      await fsp.rm(tmp, { recursive: true, force: true });
      await fsp.mkdir(tmp, { recursive: true });
      try {
        await verifiedDownload(FAST_URL, zip, { timeout: 120000 });
        await unzip(zip, tmp);
        const exe = await findExe(tmp);
        if (!exe || !(await versionOf(exe))) throw new Error('yt-dlp (dossier) ne démarre pas');
        const final = path.join(dir, FAST_DIR), old = path.join(dir, `${FAST_DIR}.old`);
        fast = null; // pendant l'échange, on repasse par l'exe
        await fsp.rm(old, { recursive: true, force: true });
        if (fs.existsSync(final)) await fsp.rename(final, old);
        await fsp.rename(tmp, final);
        await fsp.rm(old, { recursive: true, force: true }).catch(() => {});
        fast = await findExe(final);
      } finally {
        await fsp.rm(zip, { force: true }).catch(() => {});
        await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
      }
    })().catch(async () => { fast = await findExe(path.join(binDir(), FAST_DIR)); }).finally(() => { installing = null; });
    return installing;
  }

  async function json(args) {
    const { code, stdout, stderr } = await run(await ensure(), ['-J', '--flat-playlist', '--no-warnings', ...args]);
    if (code !== 0) throw new Error(errorLine(stderr, 'yt-dlp a échoué'));
    try { return JSON.parse(stdout); } catch { throw new Error('Réponse illisible'); }
  }

  return {
    ensure,
    // mise à jour silencieuse (YouTube change souvent) ; la version dossier suit la version de l'exe
    async selfUpdate() {
      if (fs.existsSync(binPath())) await run(binPath(), ['-U', '--no-warnings']).catch(() => {});
      if (!useFast) return;
      await ensure().catch(() => {});
      if (!fast) { await installFast(); return; }
      if (!fs.existsSync(binPath())) return;
      const [want, have] = await Promise.all([versionOf(binPath()), versionOf(fast)]);
      if (want && have && want !== have) await installFast();
    },

    async search(query, limit = 20) {
      const data = await json([`ytsearch${limit}:${query}`]);
      return (data.entries || []).filter((e) => e?.id).map(flatEntry);
    },
    async searchPlaylists(query, limit = 5) {
      const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=EgIQAw%253D%253D`;
      const data = await json(['--playlist-end', String(limit), url]).catch(() => ({ entries: [] }));
      return (data.entries || []).filter((e) => e?.url && /list=/.test(e.url))
        .map((e) => ({ url: e.url, title: e.title || '', uploader: e.uploader || e.channel || '' }));
    },
    async listPlaylist(url, limit = 0) {
      const data = await json([...(limit > 0 ? ['--playlist-end', String(limit)] : []), url]);
      const entries = (data.entries || []).filter((e) => e && (e.id || e.url)).map((e) => ({ ...flatEntry(e), extractor: e.ie_key || e.extractor_key || '' }));
      return { title: data.title || data.playlist_title || 'Playlist', entries, count: Number(data.playlist_count) || 0 };
    },
    // Fiche de chaque titre d'un lien ou d'une recherche, transmise à onItem au fur et à mesure.
    // Un titre illisible n'arrête pas les autres ; sans aucun titre, l'erreur de yt-dlp est levée.
    async details(url, args = [], onItem, signal) {
      const items = [];
      const onOut = (line) => {
        if (!line.startsWith('{')) return;
        try { items.push(JSON.parse(line)); } catch { return; }
        onItem?.(items.at(-1));
      };
      const { stderr } = await run(await ensure(), ['-j', '--ignore-errors', '--no-warnings', ...args, '--', url], null, { onOut, signal });
      if (!items.length) throw new Error(errorLine(stderr, 'Aucun titre trouvé'));
      return { items };
    },
    // Fiche d'une vidéo avec le format choisi (requested_formats : une piste image et une piste son)
    async info(url, format) {
      const { code, stdout, stderr } = await run(await ensure(), ['-J', '-f', format, '--no-playlist', '--no-warnings', '--', url]);
      if (code !== 0) throw new Error(errorLine(stderr, 'Vidéo introuvable'));
      try { return JSON.parse(stdout); } catch { throw new Error('Réponse illisible'); }
    },
    // URL audio directe (expire au bout de quelques heures). format : remplace le choix prévu pour YouTube
    async directUrl(url, quality = 'max', { format = '', args = [] } = {}) {
      const sort = !format && (quality || 'max') === 'max' ? ['-S', 'acodec:opus,abr,asr'] : [];
      const { code, stdout, stderr } = await run(await ensure(), ['-f', format || FORMATS[quality] || FORMATS.max, ...sort, '-g', '--no-playlist', '--no-warnings', ...args, '--', url]);
      const direct = stdout.split('\n').map((l) => l.trim()).find((l) => /^https?:\/\//.test(l));
      if (code !== 0 || !direct) throw new Error(errorLine(stderr, 'Flux introuvable'));
      return direct;
    },
    // Télécharge l'audio (sans réencodage) dans outDir ; renvoie { filepath, info }
    async download(url, outDir, onProgress) {
      await fsp.mkdir(outDir, { recursive: true });
      const { code, stdout, stderr } = await run(await ensure(), [
        '-f', 'bestaudio[ext=m4a]/bestaudio/best', '--no-playlist', '--no-simulate', '--dump-json', '--newline', '--no-warnings',
        '-o', path.join(outDir, '%(title).180B [%(id)s].%(ext)s'), url,
      ], (line) => { const m = /\[download\]\s+([\d.]+)%/.exec(line); if (m) onProgress?.(parseFloat(m[1])); });
      if (code !== 0) throw new Error(errorLine(stderr, 'Téléchargement échoué'));
      let info;
      try { info = JSON.parse(stdout.trim().split('\n').pop()); } catch { throw new Error('Métadonnées illisibles'); }
      const filepath = info.requested_downloads?.[0]?.filepath || info._filename || info.filepath;
      if (!filepath || !fs.existsSync(filepath)) throw new Error('Fichier introuvable après téléchargement');
      return { filepath, info };
    },
  };
}
