// Liens de partage de Waver : https://link.tryrain.fun/album?id=…, /playlist, /artist, /track.
//
//   Lien court (celui que Waver copie) : https://link.tryrain.fun/<7 caractères>. Le service community/link/worker.mjs garde
//   le lien complet derrière. Si le service ne répond pas, Waver copie un lien qui se suffit à lui-même, au plus court :
//   après le « ? », l'identifiant ; après le « # », ce que la page et Waver ne peuvent pas retrouver seuls.
//   Le bouton de la page ouvre le même lien dans Waver : waver://open/…
//
//   track?id=<vidéo>            titre, artiste et pochette : YouTube les donne (oEmbed) ; lien complet : t, a, d durée, p
//   album?id=<vidéo>#t=<titre>  la version audio d'un titre de l'album : sa miniature est la pochette, et YouTube Music dit
//                               à quel album elle appartient. Sinon album?id=MPREb_… avec t titre, a artiste, p pochette
//   artist?id=UC…#t=<nom>&p=<photo>
//   playlist#n=<nom>&l=<identifiants de 11 caractères, collés>&x=<titres SoundCloud : position|durée|chemin|titre|artiste>
//
// Module sans dépendance : la page du site (dépôt « link ») lit le même format.
export const LINK_SITE = 'https://link.tryrain.fun/';
export const MAX_LINK = 20000;
export const DISCORD_MAX = 2000; // longueur d'un message Discord

const LINK = /^(?:https?:\/\/link\.tryrain\.fun|(?:waver|rain):\/\/open)\/(album|artist|track|playlist)\/?(?:\?([^#]*))?(?:#(.*))?$/i;
const SHORT = /^(?:https?:\/\/link\.tryrain\.fun|(?:waver|rain):\/\/open)\/([A-Za-z0-9]{7})\/?$/i;
const YT = /^[A-Za-z0-9_-]{11}$/;
const SC = /^[\w-]{1,80}\/[\w-]{1,200}$/;
const ALBUM = /^MPREb_[\w-]{6,50}$/;
const ARTIST = /^UC[\w-]{22}$/;
const PHOTO = /^https:\/\/(?:yt3|lh3)\.(?:googleusercontent|ggpht)\.com\/([\w/-]+)(?:=.*)?$/;
const cut = (s, n = 200) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const secs = (v) => { const n = Math.round(Number(v)); return n > 0 && n < 86400 ? n : 0; };

// Identifiant d'un lien court ; '' si ce n'en est pas un
export const shortId = (raw) => SHORT.exec(String(raw ?? '').trim())?.[1] || '';

// Ce qui désigne un titre en ligne : son identifiant YouTube, ou son adresse SoundCloud ; '' pour un fichier
export function refOf(t) {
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
export const albumLink = ({ id, title, artist, cover, video }) => (YT.test(video || '') ? make('album', video, { t: cut(title) })
  : ALBUM.test(id || '') ? make('album', id, { t: cut(title), a: cut(artist), p: photoPath(cover) }) : '');
export const artistLink = ({ id, name, photo }) => (ARTIST.test(id || '') ? make('artist', id, { t: cut(name), p: photoPath(photo) }) : '');
export function trackLink(t, full = false) {
  const ref = refOf(t);
  return ref ? make('track', ref, YT.test(ref) && !full ? {} : { t: cut(t.title), a: cut(t.artist), d: secs(t.duration), p: full ? photoPath(t.thumb) : '' }) : '';
}

// Renvoie { url, left } : left, le nombre de titres qui ne peuvent pas être partagés (fichiers de l'ordinateur)
export function playlistLink(name, tracks, complete = false) {
  const online = tracks.filter(refOf), ids = [], full = [];
  online.forEach((t, i) => {
    const ref = refOf(t);
    if (YT.test(ref)) ids.push(ref);
    else full.push([i, secs(t.duration), ref, cut(t.title).replaceAll('|', ' '), cut(t.artist).replaceAll('|', ' ')].join('|'));
  });
  return { url: online.length ? make('playlist', '', { n: cut(name, 100), p: complete ? photoPath(online.find((t) => photoPath(t.thumb))?.thumb) : '', l: ids.join(''), x: full.join('\n') }) : '', left: tracks.length - online.length };
}

// Lien → { kind, id, title, artist, items, video, photo } ; null si ce n'est pas un lien de Waver. Tout est vérifié : il
// vient d'ailleurs. Un album est désigné par id, ou par video (un de ses titres) ; photo : l'image de la page du site
export function parseLink(raw) {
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
