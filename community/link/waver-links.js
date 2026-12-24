// Waver: short links for link.tryrain.fun (Cloudflare Worker)
const LINK_SITE = 'https://link.tryrain.fun/';
const MAX_LINK = 20000;
const DISCORD_MAX = 2000;

const LINK = /^(?:https?:\/\/link\.tryrain\.fun|(?:waver|rain):\/\/open)\/(album|artist|track|playlist)\/?(?:\?([^#]*))?(?:#(.*))?$/i;
const SHORT = /^(?:https?:\/\/link\.tryrain\.fun|(?:waver|rain):\/\/open)\/([A-Za-z0-9]{7})\/?$/i;
const YT = /^[A-Za-z0-9_-]{11}$/;
const SC = /^[\w-]{1,80}\/[\w-]{1,200}$/;
const ALBUM = /^MPREb_[\w-]{6,50}$/;
const ARTIST = /^UC[\w-]{22}$/;
const PHOTO = /^https:\/\/(?:yt3|lh3)\.(?:googleusercontent|ggpht)\.com\/([\w/-]+)(?:=.*)?$/;
const cut = (s, n = 200) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const secs = (v) => { const n = Math.round(Number(v)); return n > 0 && n < 86400 ? n : 0; };

const shortId = (raw) => SHORT.exec(String(raw ?? '').trim())?.[1] || '';

function refOf(t) {
  if (/^yt_/.test(t?.id || '')) return YT.test(t.id.slice(3)) ? t.id.slice(3) : '';
  const m = /^https:\/\/(?:www\.)?soundcloud\.com\/([^?#]+?)\/?$/.exec(t?.url || '');
  return m && SC.test(m[1]) ? m[1] : '';
}

function make(kind, id, rest) {
  const h = new URLSearchParams();
  for (const [k, v] of Object.entries(rest)) if (v || v === 0) h.set(k, v);
  return `${LINK_SITE}${kind}${id ? `?id=${encodeURIComponent(id)}` : ''}${h.size ? `#${h}` : ''}`;
}
const photoPath = (url) => PHOTO.exec(url || '')?.[1] || '';
const albumLink = ({ id, title, artist, cover, video }) => (YT.test(video || '') ? make('album', video, { t: cut(title) })
  : ALBUM.test(id || '') ? make('album', id, { t: cut(title), a: cut(artist), p: photoPath(cover) }) : '');
const artistLink = ({ id, name, photo }) => (ARTIST.test(id || '') ? make('artist', id, { t: cut(name), p: photoPath(photo) }) : '');
function trackLink(t, full = false) {
  const ref = refOf(t);
  return ref ? make('track', ref, YT.test(ref) && !full ? {} : { t: cut(t.title), a: cut(t.artist), d: secs(t.duration), p: full ? photoPath(t.thumb) : '' }) : '';
}

function playlistLink(name, tracks, complete = false) {
  const online = tracks.filter(refOf), ids = [], full = [];
  online.forEach((t, i) => {
    const ref = refOf(t);
    if (YT.test(ref)) ids.push(ref);
    else full.push([i, secs(t.duration), ref, cut(t.title).replaceAll('|', ' '), cut(t.artist).replaceAll('|', ' ')].join('|'));
  });
  return { url: online.length ? make('playlist', '', { n: cut(name, 100), p: complete ? photoPath(online.find((t) => photoPath(t.thumb))?.thumb) : '', l: ids.join(''), x: full.join('\n') }) : '', left: tracks.length - online.length };
}

function parseLink(raw) {
  const s = String(raw ?? '').trim();
  const m = s.length <= MAX_LINK && LINK.exec(s);
  if (!m) return null;
  const kind = m[1].toLowerCase(), h = new URLSearchParams(m[3] || '');
  const id = new URLSearchParams(m[2] || '').get('id') || '';
  const title = cut(h.get('t')), artist = cut(h.get('a'));
  const item = (ref, o) => (YT.test(ref) ? { id: ref, ...o } : SC.test(ref) && o.title ? { sc: ref, ...o } : null);
  const photo = /^[\w/-]+$/.test(h.get('p') || '') ? `https://yt3.googleusercontent.com/${h.get('p')}=w800-h800-p-l90-rj` : '';
  if (kind === 'album') return ALBUM.test(id) ? { kind, id, title, artist, photo, video: '' } : YT.test(id) ? { kind, id: '', title, artist, photo, video: id } : null;
  if (kind === 'artist') return ARTIST.test(id) ? { kind, id, title, artist, photo } : null;
  if (kind === 'track') {
    const one = item(id, { title, artist, duration: secs(h.get('d')) });
    return one ? { kind, title, artist, photo, items: [one] } : null;
  }
  const items = (h.get('l') || '').match(/[A-Za-z0-9_-]{11}/g)?.map((ref) => ({ id: ref })) || [];
  for (const line of (h.get('x') || '').split('\n')) {
    const [at, duration, ref, t, a] = line.split('|');
    const one = item(ref || '', { title: cut(t), artist: cut(a), duration: secs(duration) });
    if (one) items.splice(Math.min(Math.max(0, at | 0), items.length), 0, one);
  }
  return items.length ? { kind, title: cut(h.get('n'), 100), artist: '', photo, items } : null;
}

const LETTERS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const SIZE = 7;
const KIND = { album: 'Album', artist: 'Artist', track: 'Track', playlist: 'Playlist' };
const text = (body, status = 200, cache = 'no-store') => new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' } });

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
