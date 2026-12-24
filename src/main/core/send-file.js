// Réponse HTTP pour un fichier disque, avec prise en charge des requêtes « Range ».
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.webm': 'audio/webm', '.aiff': 'audio/aiff', '.aif': 'audio/aiff',
};

// Petit fichier servi d'un bloc (interface, miniatures) : ouvrir un flux par fichier coûtait plus cher que le lire,
// et le démarrage en demande une centaine d'un coup.
export async function sendWhole(file, { cache = true } = {}) {
  const ext = path.extname(file).toLowerCase();
  let body;
  try { body = await fsp.readFile(file); } catch { return new Response('introuvable', { status: 404 }); }
  return new Response(body, {
    headers: { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': String(body.length), 'Cache-Control': cache && ext !== '.html' ? 'max-age=31536000' : 'no-cache' },
  });
}

export function sendFile(file, request, { cache = true } = {}) {
  const ext = path.extname(file).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  let size;
  try { size = fs.statSync(file).size; } catch { return new Response('introuvable', { status: 404 }); }
  const m = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') || '');
  if (m) {
    let start = m[1] ? parseInt(m[1], 10) : 0;
    let end = m[2] ? parseInt(m[2], 10) : size - 1;
    if (!m[1] && m[2]) { start = size - parseInt(m[2], 10); end = size - 1; }
    end = Math.min(end, size - 1);
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), {
      status: 206,
      headers: { 'Content-Type': type, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes' },
    });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file)), {
    headers: { 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes', 'Cache-Control': cache && ext !== '.html' ? 'max-age=31536000' : 'no-cache' },
  });
}
