// Pochettes : stockage par empreinte (dédoublonnées), pochettes de dossier, photos de playlist,
// et pochettes distantes (catalogues externes) téléchargées à la première demande.
import { nativeImage, net } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const IMG_EXT = /\.(jpe?g|png|webp|gif|bmp)$/i;
const FOLDER_COVER = /^(cover|folder|front|album)\.(jpe?g|png|webp)$/i;
// Seuls des hôtes d'images connus sont suivis.
export const THUMB_HOSTS = /^https:\/\/(lh3\.googleusercontent\.com|yt3\.googleusercontent\.com|yt3\.ggpht\.com|i\.ytimg\.com|i\d?\.sndcdn\.com)\//;
export const REMOTE_COVER = /^rt_[A-Za-z0-9_-]+\.jpg$/;
// Images d'artiste (bandeau, photo) : « ar_<empreinte de l'URL>.jpg », téléchargées à la première demande
export const ARTIST_IMAGE = /^ar_[a-f0-9]{20}\.jpg$/;

export function createCoverStore({ dir }) {
  const folderCache = new Map();
  const remoteJobs = new Map();

  async function save(pic) {
    if (!pic?.data) return null;
    const hash = crypto.createHash('sha1').update(pic.data).digest('hex').slice(0, 20);
    const ext = /png/i.test(pic.format) ? '.png' : /webp/i.test(pic.format) ? '.webp' : '.jpg';
    const name = hash + ext;
    const file = path.join(dir(), name);
    if (!fs.existsSync(file)) {
      await fsp.mkdir(dir(), { recursive: true });
      await fsp.writeFile(file, pic.data);
    }
    return name;
  }

  // « cover.jpg » / « folder.jpg » à côté des fichiers audio
  async function fromFolder(folder) {
    if (folderCache.has(folder)) return folderCache.get(folder);
    let found = null;
    try {
      const hit = (await fsp.readdir(folder)).find((n) => FOLDER_COVER.test(n));
      if (hit) found = await save({ data: await fsp.readFile(path.join(folder, hit)), format: path.extname(hit) });
    } catch { /* dossier illisible */ }
    folderCache.set(folder, found);
    return found;
  }

  // Image choisie par l'utilisateur → carrée, max 800 px
  async function fromImageFile(file) {
    try {
      if (!file || !IMG_EXT.test(file)) return null;
      const st = await fsp.stat(file);
      if (!st.isFile() || st.size > 25 * 1024 * 1024) return null;
      const img = nativeImage.createFromPath(file);
      if (img.isEmpty()) return save({ data: await fsp.readFile(file), format: path.extname(file).slice(1) });
      const { width: w, height: h } = img.getSize();
      const side = Math.min(w, h), size = Math.min(side, 800);
      const sq = img.crop({ x: Math.floor((w - side) / 2), y: Math.floor((h - side) / 2), width: side, height: side })
        .resize({ width: size, height: size, quality: 'best' });
      return save({ data: sq.toJPEG(90), format: 'jpg' });
    } catch { return null; }
  }

  // Fond d'écran : proportions gardées (pas de recadrage carré), 2560 px de large au plus
  async function wallpaper(file) {
    try {
      if (!file || !IMG_EXT.test(file)) return null;
      const st = await fsp.stat(file);
      if (!st.isFile() || st.size > 40 * 1024 * 1024) return null;
      const img = nativeImage.createFromPath(file);
      if (img.isEmpty()) return save({ data: await fsp.readFile(file), format: path.extname(file).slice(1) });
      const { width: w } = img.getSize();
      const out = w > 2560 ? img.resize({ width: 2560, quality: 'best' }) : img;
      return save({ data: out.toJPEG(88), format: 'jpg' });
    } catch { return null; }
  }

  // Pochette distante « rt_<idTitre>.jpg » : candidates = URLs fournies par le catalogue (find : adresse à demander).
  // Mise en cache sur disque, un seul téléchargement simultané par pochette.
  function remote(name, candidates) {
    const file = path.join(dir(), name);
    if (fs.existsSync(file)) return Promise.resolve(file);
    if (remoteJobs.has(name)) return remoteJobs.get(name);
    const job = (async () => {
      for (const { url, find, transform } of candidates) {
        try {
          const src = url || await find();
          if (!src) continue;
          const r = await net.fetch(src);
          if (!r.ok) continue;
          let buf = Buffer.from(await r.arrayBuffer());
          if (buf.length < 2000) continue; // image « indisponible »
          if (transform) buf = transform(buf);
          await fsp.mkdir(dir(), { recursive: true });
          await fsp.writeFile(file, buf);
          return file;
        } catch { /* candidate suivante */ }
      }
      return null;
    })().finally(() => remoteJobs.delete(name));
    remoteJobs.set(name, job);
    return job;
  }

  // Miniature (listes, file d'attente, barre latérale, lecteur, et cartes en 320 ou 480) : la pochette réduite une fois pour toutes et gardée
  // sur disque (covers/thumbs/<taille>/). Sans elle, une vignette de 40 px oblige à décoder une image de 700 à
  // 1280 px, gardée telle quelle en mémoire (1 à 4 Mo chacune, contre 0,1 Mo). Les réductions passent une par une :
  // nativeImage travaille sur le fil principal, qui respire entre deux.
  const smallEnough = new Set();
  const thumbJobs = new Map();
  let thumbQueue = Promise.resolve();
  function thumb(file, size) {
    if (!THUMB_SIZES.has(size) || !file || !fs.existsSync(file)) return Promise.resolve(file);
    const out = path.join(dir(), 'thumbs', String(size), `${path.basename(file).replace(/\.\w+$/, '')}.jpg`);
    if (smallEnough.has(out)) return Promise.resolve(file);
    if (fs.existsSync(out)) return Promise.resolve(out);
    if (thumbJobs.has(out)) return thumbJobs.get(out);
    const job = (thumbQueue = thumbQueue.then(async () => {
      try {
        const img = nativeImage.createFromPath(file);
        if (img.isEmpty()) { smallEnough.add(out); return file; } // format que nativeImage ne lit pas : l'original
        const { width: w, height: h } = img.getSize();
        if (Math.min(w, h) <= size * 1.25) { smallEnough.add(out); return file; }
        // le petit côté à la taille voulue : la vignette recadre (object-fit: cover)
        const quality = size > 160 ? 'best' : 'good';
        const small = img.resize(w >= h ? { height: size, quality } : { width: size, quality });
        await fsp.mkdir(path.dirname(out), { recursive: true });
        await fsp.writeFile(out, small.toJPEG(size > 160 ? 90 : 86));
        return out;
      } catch { return file; }
    })).finally(() => thumbJobs.delete(out));
    thumbJobs.set(out, job);
    return job;
  }

  return { wallpaper, save, fromFolder, fromImageFile, remote, thumb, clearFolderCache: () => folderCache.clear(), file: (name) => path.join(dir(), path.basename(name)) };
}

// tailles de miniature servies (waver://app/cover/<nom>?s=160) ; toute autre taille donne l'original
// 160 : petites vignettes ; 480 : tuiles de catégorie (photos d'artiste de 1920×800, soit 6 Mo chacune une fois décodées)
export const THUMB_SIZES = new Set([160, 320, 480]);

// Miniature 16:9 d'un « titre audio » = pochette carrée au centre + bandes unies : on recadre.
// Une vraie image de clip est gardée entière.
export function cropLetterbox(buf) {
  try {
    const img = nativeImage.createFromBuffer(buf);
    const { width: w, height: h } = img.getSize();
    if (!w || !h || w / h < 1.2) return buf;
    const px = img.toBitmap(); // BGRA
    const side = Math.floor((w - h) / 2);
    const flat = (x0, x1) => {
      let n = 0, sum = 0, sq = 0;
      for (let y = 4; y < h - 4; y += 6) for (let x = x0; x < x1; x += 6) {
        const i = (y * w + x) * 4, l = 0.299 * px[i + 2] + 0.587 * px[i + 1] + 0.114 * px[i];
        sum += l; sq += l * l; n++;
      }
      if (!n) return false;
      const m = sum / n;
      return Math.sqrt(Math.max(0, sq / n - m * m)) < 7;
    };
    if (side > 16 && flat(4, side - 6) && flat(w - side + 6, w - 4)) return img.crop({ x: side, y: 0, width: h, height: h }).toJPEG(92);
  } catch { /* gardée telle quelle */ }
  return buf;
}
