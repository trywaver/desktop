// Service des liens courts de Waver : https://link.tryrain.fun/<7 caractères> (Cloudflare Workers, offre gratuite).
//
//   POST /new      le lien complet d'un album, d'un artiste, d'un titre ou d'une playlist → son lien court
//   GET  /new      « OK » si tout est en place
//   GET  /<id>     la page du lien, avec son titre et sa pochette dans l'aperçu (Discord…)
//   GET  /<id>?raw le lien complet, pour Waver
//   Le reste (album.html, assets…) : la page, toujours sur GitHub Pages ; le service la laisse passer.
//
// Gardé dans la base : le contenu du lien et sa date. Ni compte, ni adresse IP. L'identifiant vient de l'empreinte du
// contenu : partager deux fois la même chose donne le même lien. Seuls les liens de Waver sont acceptés (share-link.js).
// Si le service ne répond pas, Waver copie un lien complet, qui marche sans lui.
//   Mise en ligne : node community/link/build.mjs écrit waver-links.js, un seul fichier à coller dans l'éditeur de
//   Cloudflare (base D1 liée sous le nom DB, route link.tryrain.fun/*, enregistrement DNS « link » en nuage orange).
import { parseLink, LINK_SITE, MAX_LINK } from '../../src/renderer/core/share-link.js';

const LETTERS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const SIZE = 7;
const KIND = { album: 'Album', artist: 'Artist', track: 'Track', playlist: 'Playlist' };
const text = (body, status = 200, cache = 'no-store') => new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' } });

// 30 partages par minute et par adresse, comptés en mémoire seulement
const recent = new Map();
let minute = 0;
function tooMany(ip) {
  const now = Math.floor(Date.now() / 60000);
  if (now !== minute) { minute = now; recent.clear(); }
  recent.set(ip, (recent.get(ip) || 0) + 1);
  return recent.get(ip) > 30;
}
let table = null; // créée au premier appel
const ready = (env) => (table ||= env.DB.prepare('CREATE TABLE IF NOT EXISTS links (id TEXT PRIMARY KEY, link TEXT NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID').run().catch((e) => { table = null; throw e; }));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function fingerprint(s) {
  let n = 0n, out = '';
  for (const b of new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))) n = (n << 8n) | BigInt(b);
  for (; n > 0n; n /= 62n) out += LETTERS[Number(n % 62n)];
  return out.padEnd(SIZE * 4, '0');
}

async function save(request, env) {
  // en-tête propre à Waver : la page d'un autre site ne peut pas l'envoyer (CORS), ses visiteurs ne rempliront pas la base
  if (request.headers.get('X-Rain') !== '1') return text('refused', 403);
  if (tooMany(request.headers.get('CF-Connecting-IP') || '')) return text('slow down', 429);
  if (Number(request.headers.get('Content-Length')) > MAX_LINK) return text('too long', 413);
  const link = (await request.text()).trim();
  if (!link.startsWith(LINK_SITE) || !parseLink(link)) return text('not a Waver link', 400);
  const print = await fingerprint(link);
  for (let i = 0; i < 4; i++) { // deux contenus, même début d'empreinte : les 7 caractères suivants
    const id = print.slice(i * SIZE, (i + 1) * SIZE);
    let row = await env.DB.prepare('SELECT link FROM links WHERE id = ?1').bind(id).first();
    if (!row) {
      await env.DB.prepare('INSERT INTO links (id, link, at) VALUES (?1, ?2, ?3) ON CONFLICT (id) DO NOTHING').bind(id, link, Date.now()).run();
      row = await env.DB.prepare('SELECT link FROM links WHERE id = ?1').bind(id).first();
    }
    if (row?.link === link) return text(LINK_SITE + id);
  }
  return text('try again', 500);
}

async function show(url, id, env) {
  const row = await env.DB.prepare('SELECT link FROM links WHERE id = ?1').bind(id).first(), l = row && parseLink(row.link);
  if (url.searchParams.has('raw')) return l ? text(row.link, 200, 'public, max-age=86400') : text('not found', 404);
  if (!l) return Response.redirect('https://tryrain.fun/', 302);
  const title = [l.title || KIND[l.kind], l.artist].filter(Boolean).join(' · ');
  const about = l.kind === 'playlist' ? `Playlist · ${l.items.length} ${l.items.length > 1 ? 'tracks' : 'track'}` : KIND[l.kind];
  const video = l.video || l.items?.find((i) => i.id)?.id;
  const image = l.photo || (video ? `https://i.ytimg.com/vi/${video}/hqdefault.jpg` : 'https://tryrain.fun/assets/img/og.jpg');
  const put = { 'og:title': title, 'og:description': about, 'og:image': image, 'twitter:card': 'summary', description: about };
  let html = await (await fetch(`${url.origin}/${l.kind}`)).text(); // la page de GitHub
  html = html.replace(/(<html[^>]*)>/, (_, a) => `${a} data-link="${esc(row.link)}">`).replace(/<title>[^<]*/, () => `<title>${esc(title)}`)
    .replace(/(<meta (?:name|property)="([^"]+)" content=")[^"]*/g, (all, head, name) => (put[name] ? head + esc(put[name]) : all));
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=600', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url), id = /^\/([A-Za-z0-9]{7})\/?$/.exec(url.pathname)?.[1];
    if (!env.DB || (!id && url.pathname !== '/new')) return fetch(request);
    await ready(env);
    if (id) return request.method === 'GET' || request.method === 'HEAD' ? show(url, id, env) : text('not allowed', 405);
    return request.method === 'POST' ? save(request, env) : text('OK');
  },
};
