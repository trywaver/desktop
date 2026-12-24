// Partager un lien (album, artiste, titre, playlist) et ouvrir un lien reçu. Le format : core/share-link.js
import { plural } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { toast, closeModal } from '../ui/overlays.js';
import { openArtist } from '../ui/artists.js';
import { albumLink, artistLink, trackLink, playlistLink, parseLink, refOf, shortId, DISCORD_MAX, MAX_LINK } from '../core/share-link.js';

// full : le lien complet, que le service raccourcit ; own() : le lien qui se passe du service, s'il ne répond pas
async function copy(full, own, left = 0) {
  if (!full) return toast(tr('Aucun titre en ligne à partager'), { icon: 'warning' });
  const url = await ctx.api.links.short(full).catch(() => '') || await own();
  if (url.length > MAX_LINK || !await ctx.api.links.copy(url)) return toast(tr('Playlist trop longue pour tenir dans un lien'), { icon: 'warning' });
  const notes = [tr('Lien copié')];
  if (left) notes.push(tr('{n} de ton ordinateur non inclus', { n: plural(left, 'titre', 'titres') }));
  if (url.length > DISCORD_MAX) notes.push(tr('trop long pour un message Discord'));
  return toast(notes.join(' · '), { icon: 'link' });
}

export const canShare = (t) => !!refOf(t);
export const shareTrack = (t) => copy(trackLink(t, true), () => trackLink(t));
export function shareAlbum({ id, title, artist, tracks }) {
  const full = albumLink({ id, title, artist, cover: tracks.find((t) => t?.thumb)?.thumb });
  return copy(full, async () => { const video = await ctx.api.catalog.albumVideo(id).catch(() => ''); return video ? albumLink({ title, video }) : full; });
}
export async function shareArtist({ id, name, image }) {
  const full = artistLink({ id, name, photo: image ? await ctx.api.catalog.imageUrl(image).catch(() => '') : '' });
  return copy(full, () => full);
}
export function sharePlaylist(pl) {
  const tracks = pl.ids.map(ctx.lib.get).filter(Boolean), { url, left } = playlistLink(pl.name, tracks, true);
  return copy(url, () => playlistLink(pl.name, tracks).url, left);
}

// Vrai si le texte est un lien de Waver (ouvert), faux sinon
export function openLink(raw) {
  const id = shortId(raw);
  if (id) {
    ctx.api.links.long(id).catch(() => null).then((full) => {
      if (!full || !openLink(full)) toast(full === null ? tr('Vérifie ta connexion, puis réessaie.') : tr('Ce lien n’est pas valide'), { icon: 'warning' });
    });
    return true;
  }
  const l = parseLink(raw);
  if (!l) return false;
  closeModal();
  if (l.kind === 'album') {
    if (l.id) ctx.router.go('release', l.id);
    else ctx.api.catalog.tracks([{ id: l.video }]).catch(() => null).then((r) => (r?.[0]?.albumId ? ctx.router.go('release', r[0].albumId) : toast(tr('Album introuvable'), { icon: 'warning' })));
  }
  else if (l.kind === 'artist') {
    if (l.title) openArtist(l.title, l.id);
    else ctx.api.catalog.artist('', l.id).catch(() => null).then((a) => (a ? openArtist(a.name, l.id) : toast(tr('Artiste introuvable'), { icon: 'warning' })));
  } else ctx.router.go('shared', String(raw).trim());
  return true;
}

// Lien ouvert depuis le navigateur : pris au démarrage, puis à chaque fois que le processus principal en reçoit un
export function initLinks({ stage }) {
  const take = async () => {
    const raw = await ctx.api.links.take();
    if (!raw) return;
    if (stage.isOpen()) stage.close();
    if (!openLink(raw)) toast(tr('Ce lien n’est pas valide'), { icon: 'warning' });
  };
  ctx.api.links.onOpen(take);
  return take;
}
