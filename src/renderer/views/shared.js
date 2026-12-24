// Titre ou playlist reçus par un lien (link.tryrain.fun) : la liste, jouable tout de suite, à garder si elle plaît.
// Rien n'est ajouté à la bibliothèque sans un clic.
import { plural } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon } from '../ui/icons.js';
import { art, hero, listMeta, mosaic, playActions, emptyState } from '../ui/media.js';
import { artistLinks } from '../ui/artists.js';
import { TrackList } from '../ui/tracklist.js';
import { toast } from '../ui/overlays.js';
import { parseLink } from '../core/share-link.js';
import { setPage, listen, combine } from './common.js';

const loaded = new Map(); // lien → identifiants des titres déjà chargés (retour arrière instantané)

export function renderShared(view, raw) {
  const link = parseLink(raw), list = link?.kind === 'playlist';
  let alive = true;
  const none = (text) => { setPage([]); view.innerHTML = emptyState({ ic: 'link', title: list ? tr('Playlist introuvable') : tr('Titre introuvable'), text }); };
  const show = (ids) => {
    const name = link.title || (list ? tr('Playlist partagée') : ctx.lib.get(ids[0]).title);
    const context = { type: 'shared', id: raw, label: name };
    setPage(ids, context);
    const first = ctx.lib.get(ids[0]), covers = [...new Set(ids.map((id) => ctx.lib.get(id)?.cover).filter(Boolean))];
    const gone = link.items.length - ids.length;
    const unsaved = ids.some((x) => ctx.lib.isTransient(x));
    const keep = list ? `<button class="btn ghost" data-keep>${icon('plus')}${tr('Enregistrer la playlist')}</button>`
      : unsaved ? `<button class="btn ghost" data-keep>${icon('plus')}${tr('Ajouter à ta bibliothèque')}</button>` : '';
    view.innerHTML = hero({
      type: list ? tr('Playlist partagée') : tr('Titre partagé'), title: list ? name : first.title,
      artHtml: list ? mosaic(covers, name) : art(first.cover, { name: first.title }), glow: list ? '' : first.cover,
      meta: `${list ? '' : `<span class="hero-artists">${artistLinks(first)}</span>`}<span>${listMeta(ctx.lib, ids)}${gone > 0 ? ` · ${tr('{n} introuvables', { n: plural(gone, 'titre', 'titres') })}` : ''}</span>`,
      actions: playActions(keep),
    }) + '<div id="tl"></div>';
    new TrackList(view.querySelector('#tl'), ids, { context });
  };

  if (!link?.items) none(tr('Ce lien n’est pas valide'));
  else if (loaded.has(raw)) show(loaded.get(raw));
  else {
    setPage([]);
    view.innerHTML = `<header class="hero sk"><div class="hero-art"></div><div class="hero-body"><div class="bar"></div><div class="bar short"></div></div></header>`;
    ctx.api.catalog.tracks(link.items).catch(() => null).then((tracks) => {
      if (tracks) ctx.lib.addTransient(tracks);
      const ids = [...new Set((tracks || []).map((t) => t.id))].filter(ctx.lib.has);
      if (ids.length) loaded.set(raw, ids);
      if (loaded.size > 20) loaded.delete(loaded.keys().next().value);
      if (!alive) return;
      if (ids.length) show(ids); else none(tr('Vérifie ta connexion, puis réessaie.'));
    });
  }
  return combine(listen(view, 'click', (e) => {
    const b = e.target.closest('[data-keep]');
    if (!b) return;
    if (list) {
      const pl = ctx.col.createPlaylist(link.title || tr('Playlist partagée'), ctx.page.ids);
      toast(tr('« {name} » créée', { name: pl.name }), { icon: 'check' });
      ctx.router.go('playlist', pl.id);
    } else {
      ctx.actions.saveToLibrary(ctx.page.ids);
      b.remove();
      toast(tr('Ajouté à ta bibliothèque'), { icon: 'check' });
    }
  }), () => { alive = false; });
}
