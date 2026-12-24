// Page web des liens de partage : https://link.tryrain.fun (GitHub Pages, dépôt trywaver/link : rien d'autre que cette page).
//   node community/link/build.mjs        → écrit community/link/dist, à publier tel quel, et waver-links.js (le service des
//                                          liens courts, en un seul fichier à coller dans Cloudflare : worker.mjs)
//   node community/link/build.mjs serve  → le montre sur http://localhost:8123 (mêmes adresses sans .html que GitHub Pages)
// Le format des liens est celui de l'application : renderer/core/share-link.js est repris sans ses commentaires.
import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '../..'), DIST = path.join(HERE, 'dist');
const KINDS = { album: 'An album', artist: 'An artist', track: 'A track', playlist: 'A playlist' };
const page = fs.readFileSync(path.join(HERE, 'site/page.html'), 'utf8');

fs.rmSync(DIST, { recursive: true, force: true });
fs.cpSync(path.join(HERE, 'site/assets'), path.join(DIST, 'assets'), { recursive: true });
for (const f of ['archivo-latin.woff2', 'archivo-latin-ext.woff2', 'LICENSE-Archivo.txt']) fs.copyFileSync(path.join(ROOT, 'src/renderer/assets/fonts', f), path.join(DIST, 'assets', f));
const format = fs.readFileSync(path.join(ROOT, 'src/renderer/core/share-link.js'), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n').replace(/; \/\/ .*$/gm, ';');
fs.writeFileSync(path.join(DIST, 'assets/share-link.js'), format);
// Les navigateurs gardent scripts et styles 4 heures (Cloudflare) : leur adresse porte une empreinte de leur contenu, sinon la
// nouvelle page tournerait avec l'ancien script
const CODE = ['link.css', 'link.js', 'sky.js', 'share-link.js'], asset = (f) => path.join(DIST, 'assets', f);
const v = crypto.createHash('sha256').update(CODE.map((f) => fs.readFileSync(asset(f), 'utf8')).join('\0')).digest('hex').slice(0, 8);
fs.writeFileSync(asset('link.js'), fs.readFileSync(asset('link.js'), 'utf8').replace(/from '(\.\/[\w-]+\.js)'/g, `from '$1?v=${v}'`));
const stamped = page.replace(/\/assets\/link\.(css|js)/g, `$&?v=${v}`);
for (const [kind, name] of Object.entries(KINDS)) fs.writeFileSync(path.join(DIST, `${kind}.html`), stamped.replaceAll('{{NAME}}', `${name} shared on Waver`).replaceAll('{{KIND}}', kind));
const home = '<!doctype html><meta charset="utf-8"><title>Waver</title><meta http-equiv="refresh" content="0;url=https://tryrain.fun/"><a href="https://tryrain.fun/">tryrain.fun</a>\n';
for (const f of ['index.html', '404.html']) fs.writeFileSync(path.join(DIST, f), home);
fs.writeFileSync(path.join(DIST, 'CNAME'), 'link.tryrain.fun\n');
fs.writeFileSync(path.join(DIST, '.nojekyll'), '');
const worker = fs.readFileSync(path.join(HERE, 'worker.mjs'), 'utf8').split('\n').filter((l) => !l.startsWith('import ') && !/^\s*\/\//.test(l)).join('\n');
fs.writeFileSync(path.join(HERE, 'waver-links.js'), `// Waver: short links for link.tryrain.fun (Cloudflare Worker)\n${format.replace(/^export /gm, '').trim()}\n${worker}`);
fs.writeFileSync(path.join(DIST, 'robots.txt'), 'User-agent: *\nAllow: /\n');
console.log(fs.readdirSync(DIST, { recursive: true }).join('  '));

if (process.argv[2] === 'serve') {
  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
  http.createServer((req, res) => {
    const p = path.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^[\\/]+/, '') || 'index.html';
    const file = [p, `${p}.html`].map((f) => path.join(DIST, f)).find((f) => f.startsWith(DIST) && fs.statSync(f, { throwIfNoEntry: false })?.isFile());
    res.writeHead(file ? 200 : 404, { 'Content-Type': TYPES[path.extname(file || '')] || 'text/plain' });
    res.end(file ? fs.readFileSync(file) : 'introuvable');
  }).listen(8123, '127.0.0.1', () => console.log('http://localhost:8123'));
}
