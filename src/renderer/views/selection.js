// Page d'une sélection : « Les indispensables » ou la radio d'un artiste, une liste « Hits » de Waver. Jouable et
// enregistrable comme une playlist.
import { esc } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon } from '../ui/icons.js';
import { hero, listMeta, playActions, emptyState } from '../ui/media.js';
import { artistLinks } from '../ui/artists.js';
import { TrackList } from '../ui/tracklist.js';
import { toast } from '../ui/overlays.js';
import { essentialsArt, radioArt, hitsArt, paintSelections } from '../ui/selection-art.js';
import { parseSelection, selectionTitle, loadSelection, hitsOf, withNames } from '../state/selections.js';
import { setPage, listen, combine } from './common.js';

const contextOf = (arg, s) => ({ type: 'selection', id: arg, label: selectionTitle(s) });

/** lecture directe depuis une pochette */
export async function playSelection(arg, btn = null) {
  const s = parseSelection(arg), { player, lib } = ctx;
  if (!s) return;
  if (player.queue.context?.type === 'selection' && player.queue.context.id === arg) return player.toggle();
  btn?.classList.add('busy');
  const d = await loadSelection(arg);
  btn?.classList.remove('busy');
  const ids = (d?.tracks || []).map((t) => t.id).filter(lib.has);
  if (!ids.length) return toast(tr('Sélection indisponible : vérifie ta connexion.'), { icon: 'warning' });
  player.playList(ids, 0, contextOf(arg, s));
}

export function renderSelection(view, arg) {
  const s = parseSelection(arg);
  if (!s) return ctx.router.go('explore', null, { replace: true });
  const title = selectionTitle(s), context = contextOf(arg, s), who = { name: s.name, id: s.id };
  let alive = true, list = null, art = null;
  const link = s.kind === 'hits' ? '' : artistLinks({ artists: [who] });
  const note = s.kind === 'hits' ? tr('Une liste choisie par Waver, la même pour tout le monde.')
    : s.kind === 'radio' ? tr('Choisie par Waver : des titres de {artist} et d’artistes proches. Elle change chaque jour.', { artist: link })
      : tr('Les titres les plus écoutés de {artist}, une seule fois chacun, sans les versions live.', { artist: link });
  function show(d) {
    const ids = (d?.tracks || []).map((t) => t.id).filter(ctx.lib.has);
    setPage(ids, context);
    art?.stop(); list?.destroy();
    view.innerHTML = hero({
      type: s.kind === 'radio' ? tr('Radio d’artiste') : tr('Sélection de Waver'), title,
      artHtml: s.kind === 'hits' ? hitsArt(hitsOf(s.id)) : s.kind === 'radio' ? radioArt(who, d?.with || []) : essentialsArt(who),
      meta: ids.length ? `${s.kind === 'radio' && withNames(d.with) ? `<span class="hero-artists">${esc(withNames(d.with))}</span>` : ''}<span>${listMeta(ctx.lib, ids)}</span>` : '',
      actions: ids.length ? playActions(`<button class="btn ghost" data-sel-save>${icon('plus')}${tr('Enregistrer en playlist')}</button>${s.kind === 'radio' ? `<button class="icon-btn outline" data-sel-again title="${tr('Une autre sélection')}" aria-label="${tr('Une autre sélection')}">${icon('refresh')}</button>` : ''}`) : '',
    }) + (ids.length ? `<p class="mix-note">${note}</p><div id="tl"></div>`
      : d === undefined ? `<div class="plist">${'<div class="prow sk"><span></span><div class="prow-art"></div><div class="tt"><div class="bar"></div><div class="bar short"></div></div></div>'.repeat(8)}</div>`
        : emptyState({ ic: 'cloud', title: tr('Sélection indisponible'), text: tr('Vérifie ta connexion, puis réessaie.'), actions: `<button class="btn" data-sel-retry>${icon('refresh')}${tr('Réessayer')}</button>` }));
    art = paintSelections(view);
    list = ids.length ? new TrackList(view.querySelector('#tl'), ids, { context }) : null;
  }
  const load = (again = false) => loadSelection(arg, again).then((d) => { if (alive && ctx.router.is('selection', arg)) show(d); });
  let wait = setTimeout(() => show(undefined), 60); // déjà chargée : affichée d'un coup, sans squelette
  setPage([]);
  load().finally(() => clearTimeout(wait));
  view.classList.add('mix-page');
  return combine(listen(view, 'click', (e) => {
    if (e.target.closest('[data-sel-retry]')) { show(undefined); return load(); }
    const again = e.target.closest('[data-sel-again]');
    if (again) { again.disabled = true; again.classList.add('busy'); return load(true); }
    if (!e.target.closest('[data-sel-save]')) return;
    const pl = ctx.col.createPlaylist(title, ctx.page.ids);
    toast(tr('Playlist « {name} » créée', { name: pl.name }), { icon: 'check' });
  }), () => { alive = false; clearTimeout(wait); art?.stop(); list?.destroy(); view.classList.remove('mix-page'); });
}
