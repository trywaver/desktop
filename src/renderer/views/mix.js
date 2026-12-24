// Daily Mix : une playlist générée chaque jour autour d'une « vibe » (un groupe d'artistes proches que tu écoutes),
// mélange de titres que tu connais et de découvertes. Jouable comme une playlist, enregistrable.
import { esc } from '../core/dom.js';
import { mixName } from '../state/mix-names.js';
import { tr, locale } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon } from '../ui/icons.js';
import { hero, listMeta, playActions, emptyState } from '../ui/media.js';
import { mixArt } from '../ui/mix-cover.js';
import { TrackList } from '../ui/tracklist.js';
import { toast } from '../ui/overlays.js';
import { recommend } from '../state/recommend.js';
import { setPage, listen, combine } from './common.js';

// le style du mix (« Rap FR », « Rock »…), sinon « Daily Mix n » (state/mix-names.js)
export const mixTitle = (m) => mixName(m);

export function renderMix(view, id) {
  const m = recommend.mix(id);
  if (!m) {
    setPage([]);
    if (!recommend.data || recommend.loading) {
      view.innerHTML = `<header class="hero sk"><div class="hero-art"></div><div class="hero-body"><div class="bar"></div><div class="bar short"></div></div></header>`;
      recommend.load();
    } else {
      view.innerHTML = emptyState({ ic: 'list', title: tr('Ce mix n’existe plus'), text: tr('Les Daily Mix changent chaque jour : retrouve ceux d’aujourd’hui sur l’accueil.'), actions: `<button class="btn" data-go="home">${icon('home')}${tr('Accueil')}</button>` });
    }
    return recommend.on('change', () => { if (recommend.mix(id) && ctx.router.is('mix', id)) ctx.router.refresh(); });
  }
  const ids = recommend.mixIds(m);
  const title = mixTitle(m);
  const context = { type: 'mix', id, label: title };
  setPage(ids, context);
  view.innerHTML = hero({
    type: tr('Daily Mix · mis à jour chaque jour'), title,
    artHtml: mixArt(m),
    meta: `<span class="hero-artists">${m.artists.slice(0, 4).map((a) => `<a data-artist="${esc(a)}">${esc(a)}</a>`).join(', ')}</span><span>${listMeta(ctx.lib, ids)}</span>`,
    actions: playActions(`<button class="btn ghost" data-mix-save>${icon('plus')}${tr('Enregistrer en playlist')}</button>`),
  }) + `<p class="mix-note">${tr('Des titres que tu écoutes souvent et des découvertes de la même vibe.')}</p><div id="tl"></div>`;
  view.classList.add('mix-page');
  new TrackList(view.querySelector('#tl'), ids, { context });

  const onClick = (e) => {
    if (!e.target.closest('[data-mix-save]')) return;
    const pl = ctx.col.createPlaylist(`${title} · ${new Date().toLocaleDateString(locale())}`, ids);
    toast(tr('Playlist « {name} » créée', { name: pl.name }), { icon: 'check' });
  };
  return combine(
    listen(view, 'click', onClick),
    recommend.on('change', () => { if (ctx.router.is('mix', id)) ctx.router.refresh(); }),
    () => view.classList.remove('mix-page'),
  );
}
