// Petits utilitaires HTTP du process principal (sans dépendance).
import https from 'node:https';
import fs from 'node:fs';
import fsp from 'node:fs/promises';

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';

function get(url, { headers = {}, timeout = 20000 } = {}, redirects = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'fr,en;q=0.8', ...headers } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirects <= 0) return reject(new Error('Trop de redirections'));
        return resolve(get(new URL(res.headers.location, url).toString(), { headers, timeout }, redirects - 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode}`)); }
      resolve(res);
    });
    req.on('error', reject);
    req.setTimeout(timeout, () => req.destroy(new Error('Délai dépassé')));
  });
}

export async function fetchText(url, opts) {
  const res = await get(url, opts);
  res.setEncoding('utf8');
  let body = '';
  for await (const chunk of res) body += chunk;
  return body;
}

// Télécharge vers un fichier (écrit d'abord dans « .part », renommé à la fin).
export async function downloadFile(url, dest, opts = {}) {
  const res = await get(url, { timeout: 60000, ...opts });
  const tmp = `${dest}.part`;
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(tmp);
    res.pipe(out);
    out.on('finish', resolve);
    out.on('error', reject);
    res.on('error', reject);
  }).catch(async (e) => { await fsp.unlink(tmp).catch(() => {}); throw e; });
  await fsp.rename(tmp, dest);
  return dest;
}

export const decodeEntities = (s) => String(s || '')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
  .replace(/&#x27;/gi, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&apos;/g, "'");

// Exécute fn sur chaque élément avec au plus n appels simultanés, en gardant l'ordre.
export async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  const worker = async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

// Map plafonnée (LRU simple) pour les caches mémoire.
export class BoundedMap extends Map {
  constructor(max) { super(); this.max = max; }
  set(k, v) {
    if (this.has(k)) this.delete(k);
    super.set(k, v);
    while (this.size > this.max) this.delete(this.keys().next().value);
    return this;
  }
}
