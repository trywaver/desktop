// Album, single ou EP en ligne (page d'artiste, lien d'album d'un titre de passage) : en-tête, titres jouables,
// « Ajouter à ta bibliothèque ». Les albums de la bibliothèque gardent leur propre page (views/collection.js).
import { esc, plural } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon } from '../ui/icons.js';
import { art, hero, listMeta, playActions, linkBtn, emptyState } from '../ui/media.js';
import { artistLinks } from '../ui/artists.js';
import { TrackList } from '../ui/tracklist.js';
import { toast } from '../ui/overlays.js';
import { shareAlbum } from '../shell/links.js';
import { setPage, listen, combine } from './common.js';

const albums = new Map(); // identifiant → album déjà chargé (retour arrière instantané)

// Lecture directe depuis une carte (bouton ▶ d'un album de la page d'artiste)
export async function playRelease(id) {
  let al = albums.get(id);
  if (!al) {
    al = await ctx.api.catalog.album(id).catch(() => null);
    if (!al) return toast(tr('Album introuvable'), { icon: 'warning' });
    albums.set(id, al);
  }
  ctx.lib.addTransient(al.tracks);
  const ids = al.tracks.map((t) => t.id).filter(ctx.lib.has);
  if (ids.length) ctx.player.playList(ids, 0, { type: 'release', id, label: al.title });
}

function skeleton() {
  return `<header class="hero sk"><div class="hero-art"></div><div class="hero-body"><div class="bar"></div><div class="bar short"></div></div></header>`;
}

export function renderRelease(view, id) {
  id = String(id || '');
  let alive = true;
  const show = (al) => {
    if (!al) {
      setPage([]);
      view.innerHTML = emptyState({ ic: 'disc', title: tr('Album introuvable'), text: tr('Vérifie ta connexion, puis réessaie.') });
      return;
    }
    ctx.lib.addTransient(al.tracks);
    const ids = al.tracks.map((t) => t.id).filter(ctx.lib.has);
    const context = { type: 'release', id, label: al.title };
    setPage(ids, context);
    const unsaved = ids.filter((x) => ctx.lib.isTransient(x)).length;
    view.innerHTML = hero({
      type: esc(al.type || tr('Album')), title: al.title, artHtml: art(al.image, { name: al.title }), glow: al.image,
      meta: `<span class="hero-artists">${artistLinks({ artist: al.artist, artists: al.artists })}</span><span>${al.year ? `${esc(al.year)} · ` : ''}${listMeta(ctx.lib, ids)}</span>`,
      actions: playActions(unsaved ? `<button class="btn ghost" data-save-all>${icon('plus')}${tr('Ajouter à ta bibliothèque')}</button>` : '') + linkBtn(),
    }) + '<div id="tl"></div>';
    new TrackList(view.querySelector('#tl'), ids, { numbering: 'index', thumbs: false, album: false, context });
  };

  if (albums.has(id)) show(albums.get(id));
  else {
    setPage([]);
    view.innerHTML = skeleton();
    ctx.api.catalog.album(id).catch(() => null).then((al) => {
      if (al) albums.set(id, al);
      if (albums.size > 40) albums.delete(albums.keys().next().value);
      if (alive && ctx.router.is('release', id)) show(al);
    });
  }
  return combine(listen(view, 'click', (e) => {
    if (e.target.closest('[data-link]')) { const al = albums.get(id); if (al) shareAlbum({ ...al, id }); return; }
    const b = e.target.closest('[data-save-all]');
    if (!b) return;
    const n = ctx.actions.saveToLibrary(ctx.page.ids);
    if (n) { b.remove(); toast(tr('{n} à ta bibliothèque', { n: plural(n, 'titre ajouté', 'titres ajoutés') }), { icon: 'check' }); }
  }), () => { alive = false; });
}
