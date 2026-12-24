// WAV compressés en ADPCM (IMA/DVI 0x11, Microsoft 0x02) : fréquents dans les sons de jeux (exports Unreal,
// UEFN…). Chromium ne sait pas les lire (« no supported streams »). On les décode ici en PCM 16 bits, une fois,
// dans un cache disque ; le fichier décodé est ensuite servi comme n'importe quel WAV (avec les « Range »).
//   playableFile(chemin) → chemin à servir (l'original, ou sa version décodée)
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const IMA = 0x11, MS = 0x02, EXTENSIBLE = 0xfffe;
const CACHE_MAX = 400 * 1048576; // au-delà, les plus anciens fichiers décodés sont effacés

const IMA_STEPS = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97,
  107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963,
  1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484,
  7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767];
const IMA_INDEX = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8];
const MS_ADAPT = [230, 230, 230, 230, 307, 409, 512, 614, 768, 614, 512, 409, 307, 230, 230, 230];
const MS_COEFS = [[256, 0], [512, -256], [0, 0], [192, 64], [240, 0], [460, -208], [392, -232]];
const clamp16 = (v) => (v > 32767 ? 32767 : v < -32768 ? -32768 : v);

// En-tête WAV : { tag, channels, sampleRate, blockAlign, extra, data: [début, fin], frames }
export function parseWav(buf) {
  if (buf.length < 12 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') return null;
  const out = { frames: 0 };
  for (let o = 12; o + 8 <= buf.length;) {
    const id = buf.toString('latin1', o, o + 4), len = buf.readUInt32LE(o + 4), body = o + 8;
    if (id === 'fmt ' && body + 16 <= buf.length) {
      out.tag = buf.readUInt16LE(body); out.channels = buf.readUInt16LE(body + 2); out.sampleRate = buf.readUInt32LE(body + 4);
      out.blockAlign = buf.readUInt16LE(body + 12);
      const cb = len > 16 && body + 18 <= buf.length ? buf.readUInt16LE(body + 16) : 0;
      out.extra = buf.subarray(body + 18, Math.min(buf.length, body + 18 + cb));
      if (out.tag === EXTENSIBLE && out.extra.length >= 8) out.tag = out.extra.readUInt16LE(6); // sous-format (GUID)
    } else if (id === 'fact' && body + 4 <= buf.length) {
      out.frames = buf.readUInt32LE(body);
    } else if (id === 'data') {
      out.data = [body, Math.min(buf.length, body + len)];
      break;
    }
    o = body + len + (len & 1);
  }
  return out.tag && out.data && out.channels > 0 && out.channels <= 8 && out.blockAlign > 0 ? out : null;
}
export const isAdpcm = (w) => !!w && (w.tag === IMA || w.tag === MS);

function decodeIma(src, w, push) {
  const C = w.channels, B = w.blockAlign;
  if (B < 4 * C + 4 * C) return;
  const per = ((B - 4 * C) * 8) / (4 * C) + 1; // échantillons par canal et par bloc
  const pred = new Int32Array(C), idx = new Int32Array(C), block = new Int16Array(per * C);
  for (let b = 0; b + B <= src.length; b += B) {
    for (let c = 0; c < C; c++) {
      pred[c] = src.readInt16LE(b + 4 * c); idx[c] = Math.min(88, src[b + 4 * c + 2]);
      block[c] = pred[c];
    }
    let o = b + 4 * C, n = 1;
    while (o + 4 * C <= b + B) {
      for (let c = 0; c < C; c++) {
        for (let k = 0; k < 8; k++) {
          const byte = src[o + 4 * c + (k >> 1)], nib = k & 1 ? byte >> 4 : byte & 15;
          const step = IMA_STEPS[idx[c]];
          let diff = step >> 3;
          if (nib & 1) diff += step >> 2;
          if (nib & 2) diff += step >> 1;
          if (nib & 4) diff += step;
          pred[c] = clamp16(nib & 8 ? pred[c] - diff : pred[c] + diff);
          idx[c] = Math.max(0, Math.min(88, idx[c] + IMA_INDEX[nib]));
          block[(n + k) * C + c] = pred[c];
        }
      }
      o += 4 * C; n += 8;
    }
    push(block.subarray(0, n * C));
  }
}

function decodeMs(src, w, push) {
  const C = w.channels, B = w.blockAlign, ex = w.extra;
  const per = ex.length >= 2 ? ex.readUInt16LE(0) : ((B - 7 * C) * 8) / (4 * C) + 2;
  const nCoef = ex.length >= 4 ? ex.readUInt16LE(2) : 7;
  const coefs = [];
  for (let i = 0; i < nCoef; i++) coefs.push(ex.length >= 4 + 4 * (i + 1) ? [ex.readInt16LE(4 + 4 * i), ex.readInt16LE(6 + 4 * i)] : MS_COEFS[i] || [0, 0]);
  if (B < 7 * C || per < 2) return;
  const block = new Int16Array(per * C);
  const c1 = new Int32Array(C), c2 = new Int32Array(C), delta = new Int32Array(C), s1 = new Int32Array(C), s2 = new Int32Array(C);
  for (let b = 0; b + B <= src.length; b += B) {
    let o = b;
    for (let c = 0; c < C; c++) { const k = coefs[Math.min(src[o + c], coefs.length - 1)] || [0, 0]; c1[c] = k[0]; c2[c] = k[1]; }
    o += C;
    for (let c = 0; c < C; c++) delta[c] = src.readInt16LE(o + 2 * c);
    o += 2 * C;
    for (let c = 0; c < C; c++) s1[c] = src.readInt16LE(o + 2 * c);
    o += 2 * C;
    for (let c = 0; c < C; c++) s2[c] = src.readInt16LE(o + 2 * c);
    o += 2 * C;
    for (let c = 0; c < C; c++) { block[c] = s2[c]; block[C + c] = s1[c]; }
    let i = 2 * C;
    const end = b + B, total = per * C;
    for (; o < end && i < total; o++) {
      for (const nib of [src[o] >> 4, src[o] & 15]) {
        if (i >= total) break;
        const c = i % C;
        let p = ((s1[c] * c1[c]) + (s2[c] * c2[c])) >> 8;
        p = clamp16(p + (nib & 8 ? nib - 16 : nib) * delta[c]);
        s2[c] = s1[c]; s1[c] = p;
        delta[c] = Math.max(16, (MS_ADAPT[nib] * delta[c]) >> 8);
        block[i++] = p;
      }
    }
    push(block.subarray(0, i));
  }
}

// Tout le fichier décodé en WAV PCM 16 bits
export function decodeToWav(buf) {
  const w = parseWav(buf);
  if (!isAdpcm(w)) return null;
  const src = buf.subarray(w.data[0], w.data[1]);
  const parts = [];
  let total = 0;
  const push = (s) => { const b = Buffer.from(new Int16Array(s).buffer); parts.push(b); total += b.length; };
  (w.tag === IMA ? decodeIma : decodeMs)(src, w, push);
  // « fact » donne la vraie longueur : le dernier bloc est souvent complété de silence
  if (w.frames) total = Math.min(total, w.frames * w.channels * 2);
  const pcm = Buffer.concat(parts, total);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(w.channels, 22); h.writeUInt32LE(w.sampleRate, 24);
  h.writeUInt32LE(w.sampleRate * w.channels * 2, 28); h.writeUInt16LE(w.channels * 2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

export function createAdpcmCache({ dir }) {
  const jobs = new Map();
  async function prune() {
    const list = [];
    for (const f of await fsp.readdir(dir()).catch(() => [])) {
      const st = await fsp.stat(path.join(dir(), f)).catch(() => null);
      if (st?.isFile()) list.push({ f, size: st.size, t: st.mtimeMs });
    }
    let total = list.reduce((a, x) => a + x.size, 0);
    for (const x of list.sort((a, b) => a.t - b.t)) {
      if (total <= CACHE_MAX) break;
      await fsp.rm(path.join(dir(), x.f), { force: true }).catch(() => {});
      total -= x.size;
    }
  }
  // Fichier à servir pour ce titre local : l'original, sauf un WAV ADPCM (décodé une fois, puis réutilisé)
  async function playableFile(file) {
    if (path.extname(file).toLowerCase() !== '.wav') return file;
    let st, head;
    try {
      st = await fsp.stat(file);
      const fh = await fsp.open(file, 'r');
      try { head = Buffer.alloc(Math.min(st.size, 4096)); await fh.read(head, 0, head.length, 0); } finally { await fh.close(); }
    } catch { return file; }
    const w = parseWav(head);
    if (!isAdpcm(w)) return file;
    const key = crypto.createHash('sha1').update(`${file}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 20);
    const out = path.join(dir(), `${key}.wav`);
    if (fs.existsSync(out)) return out;
    if (!jobs.has(out)) {
      jobs.set(out, (async () => {
        const wav = decodeToWav(await fsp.readFile(file));
        if (!wav) return file;
        await fsp.mkdir(dir(), { recursive: true });
        await fsp.writeFile(`${out}.part`, wav);
        await fsp.rename(`${out}.part`, out);
        prune().catch(() => {});
        return out;
      })().catch(() => file).finally(() => jobs.delete(out)));
    }
    return jobs.get(out);
  }
  return { playableFile };
}
