// Lecture des métadonnées d'un fichier audio local → objet Track.
// Ajoute les informations de format (codec, fréquence, résolution, lossless) : base de la gestion
// des qualités audio (badge Lossless / Hi-Res, choix futur d'un moteur bit-perfect).
import { readSide } from './side-file.js';
import { parseFile } from 'music-metadata';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';

export const AUDIO_EXT = new Set(['.mp3', '.flac', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.wav', '.webm', '.aiff', '.aif']);
export const TRACK_SCHEMA = 3; // incrémenté quand Track gagne des champs lus au scan → relecture (3 : ADPCM n'est plus « lossless »)
export const trackId = (file) => crypto.createHash('sha1').update(file).digest('hex').slice(0, 16);

const LOSSLESS_CODECS = /flac|alac|pcm|wav|aiff|wavpack|ape|tta/i;
// Compressés avec perte malgré le conteneur WAV (et « PCM » dans le nom) : jamais « Lossless »
const LOSSY_WAV_CODECS = /adpcm|mulaw|µ-law|u-law|alaw|a-law|gsm|g\.?72\d/i;

// Qualité perçue d'un format : 'hires' (lossless > 16 bit / 48 kHz), 'lossless', 'high', 'standard', 'low'
export function qualityTier(f) {
  if (!f) return null;
  if (f.lossless) return (f.bitDepth > 16 || f.sampleRate > 48000) ? 'hires' : 'lossless';
  if (!f.bitrate) return null;
  const kbps = f.bitrate / 1000;
  return kbps >= 256 ? 'high' : kbps >= 128 ? 'standard' : 'low';
}

function formatInfo(fmt, ext) {
  const codec = fmt.codec || '';
  const lossless = !LOSSY_WAV_CODECS.test(codec) && (fmt.lossless ?? LOSSLESS_CODECS.test(codec));
  const f = {
    codec: codec || ext.slice(1).toUpperCase(),
    container: fmt.container || '',
    sampleRate: fmt.sampleRate || 0,
    bitDepth: fmt.bitsPerSample || 0,
    bitrate: Math.round(fmt.bitrate || 0),
    channels: fmt.numberOfChannels || 0,
    lossless: !!lossless,
  };
  f.tier = qualityTier(f);
  return f;
}

export async function readTrack(file, stat, covers) {
  const ext = path.extname(file).toLowerCase();
  const base = path.basename(file, ext);
  const t = {
    id: trackId(file), kind: 'local', schema: TRACK_SCHEMA, path: file, mtime: stat.mtimeMs, size: stat.size,
    title: base, artist: 'Artiste inconnu', album: 'Album inconnu', albumArtist: '',
    trackNo: 0, disc: 0, year: 0, genre: '', duration: 0, cover: null, format: null,
  };
  try {
    const mm = await parseFile(file, { duration: false, skipPostHeaders: true });
    const c = mm.common;
    t.title = c.title || base;
    t.artist = c.artist || c.albumartist || t.artist;
    t.album = c.album || t.album;
    t.albumArtist = c.albumartist || '';
    t.trackNo = c.track?.no || 0;
    t.disc = c.disk?.no || 0;
    t.year = c.year || 0;
    t.genre = c.genre?.[0] || '';
    t.duration = mm.format.duration || 0;
    t.format = formatInfo(mm.format, ext);
    t.cover = await covers.save(c.picture?.[0]);
  } catch { /* fichier illisible : on garde le nom de fichier */ }

  // Titres téléchargés depuis un catalogue externe : métadonnées propres dans le fichier compagnon
  try {
    const side = await readSide(file);
    for (const k of ['title', 'artist', 'album', 'year', 'cover']) if (side[k]) t[k] = side[k];
    if (side.duration && !t.duration) t.duration = side.duration;
    if (side.source) { t.source = side.source; t.url = side.url || ''; }
  } catch { /* pas de fichier compagnon */ }

  if (!t.cover) t.cover = await covers.fromFolder(path.dirname(file));
  return t;
}

// Paroles embarquées dans le fichier (tags USLT / SYLT…) ou fichier .lrc/.txt à côté
export async function readEmbeddedLyrics(file) {
  const base = file.slice(0, -path.extname(file).length);
  for (const ext of ['.lrc', '.LRC', '.txt']) {
    try {
      const text = await fsp.readFile(base + ext, 'utf8');
      if (text.trim()) return { text, source: 'file' };
    } catch { /* absent */ }
  }
  try {
    const mm = await parseFile(file, { skipCovers: true });
    const lyr = mm.common.lyrics?.[0];
    if (lyr?.syncText?.length) {
      const stamp = (ms) => { const s = ms / 1000; return `[${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(2).padStart(5, '0')}]`; };
      return { text: lyr.syncText.map((l) => stamp(l.timestamp ?? 0) + l.text).join('\n'), source: 'tag' };
    }
    if (lyr?.text) return { text: lyr.text, source: 'tag' };
  } catch { /* rien */ }
  return null;
}
