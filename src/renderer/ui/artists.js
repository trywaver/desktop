// Artistes d'un titre : un lien par artiste (« Shakira, Burna Boy » = deux profils), vers sa page Waver.
// Le catalogue fournit souvent l'identifiant de la chaîne de chaque artiste : on le garde ici pour ouvrir
// directement la bonne page, sans recherche ambiguë par le nom. N'importe quel artiste a un profil, qu'il soit
// dans la bibliothèque ou non. Un artiste de SoundCloud a le sien : « sc:<nom dans son adresse> ».
import { esc, norm, cardSize } from '../core/dom.js';
import { ctx } from '../context.js';

const ids = new Map(); // nom affiché → chaîne YouTube Music, ou profil SoundCloud
const UNKNOWN = new Set(['Artiste inconnu', 'Unknown artist', 'Неизвестный исполнитель']);
const ARTIST_ID = /^(?:UC[\w-]{22}|sc:[\w-]{1,100})$/;
export const isSoundCloudArtist = (id) => /^sc:/.test(id || '');

export function rememberArtist(name, id) {
  if (name && ARTIST_ID.test(id || '')) ids.set(name, id);
}
// artiste vu dans une liste : ne remplace pas le profil connu sur l'autre service (seul un clic choisit)
function noticeArtist(name, id) {
  const now = ids.get(name);
  if (!now || isSoundCloudArtist(now) === isSoundCloudArtist(id)) rememberArtist(name, id);
}
export const artistIdOf = (name) => ids.get(name) || '';

// compte SoundCloud qui a publié un titre (il est dans l'adresse du titre) ; '' si le titre vient d'ailleurs
export function soundCloudUser(t) {
  const m = /^https:\/\/(?:www\.|m\.)?soundcloud\.com\/([\w-]{1,100})\/[\w-]/i.exec(t?.url || '');
  return m ? `sc:${m[1]}` : '';
}

// [{ name, id }] : ceux que le catalogue a séparés, sinon le nom découpé (« A, B », « A feat. B »)
export function artistsOf(t) {
  if (!t) return [];
  if (Array.isArray(t.artists) && t.artists.length) {
    const list = t.artists.filter((a) => a?.name);
    for (const a of list) noticeArtist(a.name, a.id);
    return list.map((a) => ({ name: a.name, id: a.id || ids.get(a.name) || '' }));
  }
  const names = String(t.artist || '').split(/\s*(?:,|;|\s\/\s|\s(?:feat\.?|ft\.?|featuring)\s)\s*/i).map((n) => n.trim()).filter(Boolean);
  return names.map((name) => ({ name, id: ids.get(name) || (names.length === 1 ? soundCloudUser(t) : '') }));
}

// le titre est-il de cet artiste (seul ou avec d'autres) ?
export function byArtist(t, name) {
  const want = norm(name).trim();
  return artistsOf(t).some((a) => norm(a.name).trim() === want);
}

// Liens « Artiste A, Artiste B » ; un artiste inconnu reste du texte
export function artistLinks(t) {
  const list = artistsOf(t);
  if (!list.length) return esc(t?.artist || '');
  return list.map((a) => (UNKNOWN.has(a.name) ? esc(a.name)
    : `<a data-artist="${esc(a.name)}"${a.id ? ` data-artist-id="${esc(a.id)}"` : ''}>${esc(a.name)}</a>`)).join(', ');
}

export function openArtist(name, id) {
  if (!name) return;
  rememberArtist(name, id);
  ctx.router.go('artist', name);
}
// clic sur un lien d'artiste (data-artist / data-artist-id)
export function openArtistFrom(el) { openArtist(el.dataset.artist, el.dataset.artistId); }

// Carte d'un artiste du catalogue (recherche, artistes similaires) : { name, browseId, image, sub }
export function onlineArtistCard(a, { art, fallbackSub = '' }) {
  rememberArtist(a.name, a.browseId);
  return `<article class="card artist" data-artist="${esc(a.name)}"${a.browseId ? ` data-artist-id="${esc(a.browseId)}"` : ''}>
    <div class="card-art round">${art(a.image, { name: a.name, round: true, size: cardSize() })}</div>
    <div class="card-title">${esc(a.name)}</div><div class="card-sub">${esc(a.sub || fallbackSub)}</div></article>`;
}
