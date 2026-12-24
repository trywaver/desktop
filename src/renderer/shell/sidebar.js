// Rail de navigation : icônes (infobulle au survol), déplié par le bouton Menu en un panneau avec les libellés
// et le nom des playlists ; glisser-déposer : des titres sur une playlist, ou une playlist pour la ranger ; avatar (réglages).
import { $, $$, esc, plural, THUMB } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { mosaic, avatarInner } from '../ui/media.js';
import { waverMark } from '../ui/icons.js';
import { toast } from '../ui/overlays.js';

export function initSidebar() {
  const { col, router, actions, settings } = ctx;
  const side = $('#sidebar');
  $('#brandMark').innerHTML = `${waverMark({ size: 24, tile: true })}<span>Waver</span>`;

  // avatar : initiale du pseudo (sinon la marque), nom dans le rail déplié
  function renderMe() {
    const pseudo = String(settings.get('pseudo') || '').trim();
    const av = $('#meAvatar');
    av.innerHTML = avatarInner(settings);
    av.classList.toggle('photo', !!settings.get('avatar'));
    $('#meName').textContent = pseudo || tr('Réglages');
  }

  function renderPlaylists() {
    $('#sidePlaylists').innerHTML = col.playlists.map((p) => `
      <a class="nav-item pl" draggable="true" data-pl="${esc(p.id)}" data-tip="${esc(p.name)} · ${plural(p.ids.length, 'titre', 'titres')}" aria-label="${esc(p.name)}">
        <span class="pl-thumb">${mosaic(col.playlistCovers(p), p.name, THUMB)}</span><span class="nav-label">${esc(p.name)}</span></a>`).join('');
    markActive();
  }

  // data-match : « route » ou « route:argument » (ex. library:albums) ; par défaut, la route du lien
  function markActive() {
    const { name, arg } = router.route;
    const here = (tok) => {
      const [r, a] = tok.split(':');
      return r === name && (a === undefined || a === (arg || (name === 'library' ? 'tracks' : '')));
    };
    $$('.sidebar .nav-item[data-route]').forEach((el) => {
      el.classList.toggle('active', (el.dataset.match || el.dataset.route).split(' ').some(here));
    });
    $$('#sidePlaylists .nav-item').forEach((el) => el.classList.toggle('active', name === 'playlist' && el.dataset.pl === arg));
    document.body.classList.toggle('route-search', name === 'search');
  }

  // ---- menu : rail déplié par-dessus la page ----
  const expanded = () => side.classList.contains('expanded');
  function setExpanded(on) {
    side.classList.toggle('expanded', on);
    document.body.classList.toggle('flyout', on);
    hideTip();
  }
  $('#flyoutScrim').onclick = () => setExpanded(false);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && expanded()) { e.stopPropagation(); setExpanded(false); } }, true);

  side.addEventListener('click', (e) => {
    const r = e.target.closest('[data-route]');
    if (r) { e.preventDefault(); setExpanded(false); return router.go(r.dataset.route, r.dataset.arg ?? null); }
    const p = e.target.closest('[data-pl]');
    if (p) { setExpanded(false); return router.go('playlist', p.dataset.pl); }
  });
  side.addEventListener('contextmenu', (e) => {
    const p = e.target.closest('[data-pl]');
    if (!p) return;
    e.preventDefault();
    actions.playlistMenu(e, col.playlist(p.dataset.pl));
  });
  $('#newPlaylist').onclick = (e) => { setExpanded(false); actions.newPlaylistMenu(e.currentTarget, e); };

  // glisser des titres sur une playlist
  const host = $('#sidePlaylists');
  host.addEventListener('dragover', (e) => {
    if (!e.dataTransfer.types.includes('application/x-waver-ids')) return;
    const pl = e.target.closest('[data-pl]');
    $$('.drop-target', host).forEach((x) => x !== pl && x.classList.remove('drop-target'));
    if (pl) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; pl.classList.add('drop-target'); }
  });
  host.addEventListener('dragleave', (e) => e.target.closest('[data-pl]')?.classList.remove('drop-target'));
  host.addEventListener('drop', (e) => {
    const el = e.target.closest('[data-pl]');
    const raw = e.dataTransfer.getData('application/x-waver-ids');
    el?.classList.remove('drop-target');
    if (!el || !raw) return;
    e.preventDefault();
    const pl = col.playlist(el.dataset.pl);
    const n = col.addToPlaylist(pl, JSON.parse(raw));
    toast(n ? tr('{n} à « {name} »', { n: plural(n, 'titre ajouté', 'titres ajoutés'), name: pl.name }) : tr('Déjà dans la playlist'));
  });

  // glisser une playlist pour la ranger : un trait montre où elle ira
  const PL = 'application/x-waver-playlist';
  const unmark = () => $$('.drop-before, .drop-after', host).forEach((x) => x.classList.remove('drop-before', 'drop-after'));
  // première playlist dont le milieu est sous le pointeur : celle qui sera juste après (aucune : à la fin)
  const below = (y) => [...$$('[data-pl]', host)].find((x) => { const r = x.getBoundingClientRect(); return y < r.top + r.height / 2; });
  host.addEventListener('dragstart', (e) => {
    const el = e.target.closest('[data-pl]');
    if (!el) return;
    hideTip();
    e.dataTransfer.setData(PL, el.dataset.pl);
    e.dataTransfer.effectAllowed = 'move';
    el.classList.add('dragging');
  });
  host.addEventListener('dragover', (e) => {
    if (!e.dataTransfer.types.includes(PL)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    unmark();
    const next = below(e.clientY);
    if (next) next.classList.add('drop-before'); else host.lastElementChild?.classList.add('drop-after');
  });
  host.addEventListener('dragleave', (e) => { if (!host.contains(e.relatedTarget)) unmark(); });
  host.addEventListener('drop', (e) => {
    const id = e.dataTransfer.getData(PL);
    unmark();
    if (!id) return;
    e.preventDefault();
    col.movePlaylist(id, below(e.clientY)?.dataset.pl ?? null);
  });
  host.addEventListener('dragend', () => { unmark(); $$('.dragging', host).forEach((x) => x.classList.remove('dragging')); });

  // infobulles du rail replié : la première après 400 ms, les suivantes aussitôt tant que le pointeur reste sur le rail
  const tip = $('#railTip');
  let cur = null, timer = 0;
  function hideTip() { clearTimeout(timer); tip.classList.remove('show'); }
  side.addEventListener('pointerover', (e) => {
    const el = e.target.closest('[data-tip]');
    if (!el || el === cur) return;
    cur = el;
    const wasShown = tip.classList.contains('show');
    hideTip();
    if (expanded()) return;
    const show = () => {
      if (cur !== el || expanded()) return;
      const r = el.getBoundingClientRect();
      tip.textContent = el.dataset.tip;
      tip.style.top = `${r.top + r.height / 2}px`;
      tip.style.left = `${r.right + 14}px`;
      tip.classList.add('show');
    };
    if (wasShown) show(); else timer = setTimeout(show, 400);
  });
  side.addEventListener('pointerleave', () => { cur = null; hideTip(); });
  side.addEventListener('pointerdown', hideTip);
  side.addEventListener('scroll', hideTip, true);

  col.on('playlists', renderPlaylists);
  col.on('change', renderPlaylists);
  ctx.lib.on('change', renderPlaylists);
  router.on('change', markActive);
  settings.on('change', (k) => { if (k === 'pseudo' || k === 'avatar' || k === '*') renderMe(); });
  renderPlaylists();
  renderMe();
}
