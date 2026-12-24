// Outils partagés par les vues.
import { ctx } from '../context.js';

// Titres « de la page » : utilisés par les boutons Lire / Aléatoire
export function setPage(ids, context = null) { ctx.page = { ids, context }; }

// Écouteur attaché à la vue pour la durée de la page (retiré au changement de page)
export function listen(el, type, fn) {
  el.addEventListener(type, fn);
  return () => el.removeEventListener(type, fn);
}
export const combine = (...fns) => () => fns.forEach((f) => f?.());

// Joue une liste de titres « de passage » (accueil, recherche) après les avoir déclarés
export function playTransient(tracks, i, context = null) {
  if (!tracks[i]) return;
  if (ctx.player.current?.id === tracks[i].id) return ctx.player.toggle();
  ctx.lib.addTransient(tracks);
  ctx.player.playList(tracks.map((t) => t.id), i, context);
}
