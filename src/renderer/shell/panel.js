// Panneau latéral droit : file d'attente (réordonnable) et paroles.
import { $, $$, esc, fmtTime, THUMB } from '../core/dom.js';
import { tr, plural } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon } from '../ui/icons.js';
import { playingBars } from '../ui/now-bars.js';
import { art } from '../ui/media.js';
import { LyricsView } from './lyrics-view.js';

export function initPanel({ lyrics, onTab }) {
  const { player, lib } = ctx;
  let tab = 'queue';
  const panelLyrics = new LyricsView($('#panelLyrics'), (t) => { player.seek(t); if (!player.playing) player.play(); }, () => player.playing);
  lyrics.attach(panelLyrics);

  // panel-show : le panneau est visible (il glisse) · panel-open : la grille lui réserve sa colonne.
  // On ouvre la colonne APRÈS l'arrivée du panneau et on la ferme AVANT son départ : la page se réorganise
  // pendant qu'elle est cachée dessous, donc rien ne saute à l'écran.
  const body = document.body;
  const isOpen = () => body.classList.contains('panel-show');
  let gridTimer = 0;
  function open(which) {
    if (which) tab = which;
    clearTimeout(gridTimer);
    body.classList.add('panel-show');
    gridTimer = setTimeout(() => body.classList.add('panel-open'), ctx.settings.get('reduceMotion') ? 0 : 380);
    $('#panel').setAttribute('aria-hidden', 'false');
    sync();
  }
  function close() {
    clearTimeout(gridTimer);
    body.classList.remove('panel-open');
    // une image plus tard : la page s'est élargie sous le panneau, il peut partir
    requestAnimationFrame(() => body.classList.remove('panel-show'));
    $('#panel').setAttribute('aria-hidden', 'true');
    sync();
  }
  function toggle(which) {
    if (isOpen() && tab === which) close(); else open(which);
  }
  function sync() {
    $$('#panelTabs [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    $('#panelQueue').hidden = tab !== 'queue';
    $('#panelLyrics').hidden = tab !== 'lyrics';
    $('#queueBtn').classList.toggle('on', isOpen() && tab === 'queue');
    $('#lyricsBtn').classList.toggle('on', isOpen() && tab === 'lyrics');
    onTab?.();
    if (!isOpen()) return;
    if (tab === 'queue') renderQueue();
    else { lyrics.load(); requestAnimationFrame(() => panelLyrics.jump(player.time)); }
  }

  function renderQueue() {
    if (!isOpen() || tab !== 'queue') return;
    const q = player.queue, i = q.index;
    const item = (id, k) => {
      const t = lib.get(id);
      if (!t) return '';
      const cur = k === i;
      return `<div class="q-item${cur ? ' current' : ''}" data-k="${k}" data-id="${esc(t.id)}" draggable="${!cur}">
        <div class="q-thumb">${art(t.cover, { name: t.title, size: THUMB })}${cur ? playingBars(true) : ''}</div>
        <div class="tt"><div class="t-title">${esc(t.title)}</div><div class="t-sub">${esc(t.artist)}</div></div>
        <span class="q-dur">${t.duration ? fmtTime(t.duration) : ''}</span>
        ${cur ? '' : `<button class="icon-btn xs q-rm" data-rm="${k}" title="${tr('Retirer')}">${icon('close')}</button>`}</div>`;
    };
    const upcoming = q.ids.slice(i + 1, i + 301).map((id, n) => item(id, i + 1 + n)).join('');
    const more = q.ids.length - (i + 301);
    const ctxLabel = q.context?.label ? ` <span class="q-ctx">${tr('depuis {name}', { name: esc(q.context.label) })}</span>` : '';
    $('#panelQueue').innerHTML = (i >= 0 ? `<div class="q-label now">${tr('En lecture')}${ctxLabel}</div>${item(q.ids[i], i)}` : '')
      + `<div class="q-label">${tr('À suivre')}${q.ids.length - i - 1 > 0 ? `<button class="text-btn" id="clearQueue">${tr('Vider')}</button>` : ''}</div>`
      + (upcoming || `<div class="q-empty">${player.cfg.autoplay ? tr('La lecture automatique enchaînera sur des titres proches.') : tr('Rien après ce titre.')}</div>`)
      + (more > 0 ? `<div class="q-empty">+ ${plural(more, 'autre titre', 'autres titres')}</div>` : '');
  }

  // ---- interactions ----
  $('#panelTabs').onclick = (e) => { const b = e.target.closest('[data-tab]'); if (b) { tab = b.dataset.tab; sync(); } };
  $('#panelClose').onclick = close;
  const list = $('#panelQueue');
  list.addEventListener('click', (e) => {
    if (e.target.closest('#clearQueue')) return player.clearUpcoming();
    const rm = e.target.closest('[data-rm]');
    if (rm) return player.removeAt(+rm.dataset.rm);
    const it = e.target.closest('.q-item');
    if (it && !it.classList.contains('current')) player.playIndex(+it.dataset.k);
  });
  list.addEventListener('contextmenu', (e) => {
    const it = e.target.closest('.q-item');
    if (!it) return;
    e.preventDefault();
    ctx.actions.trackMenu(e, [it.dataset.id]);
  });
  let dragK = null;
  list.addEventListener('dragstart', (e) => { const it = e.target.closest('.q-item'); dragK = it ? +it.dataset.k : null; it?.classList.add('dragging'); });
  list.addEventListener('dragover', (e) => {
    if (dragK == null) return;
    e.preventDefault();
    $$('.drop-before', list).forEach((x) => x.classList.remove('drop-before'));
    e.target.closest('.q-item')?.classList.add('drop-before');
  });
  list.addEventListener('drop', (e) => {
    const it = e.target.closest('.q-item');
    if (dragK != null && it && +it.dataset.k > player.queue.index) player.move(dragK, +it.dataset.k);
    dragK = null;
  });
  list.addEventListener('dragend', () => { dragK = null; renderQueue(); });

  player.on('queue', renderQueue);
  player.on('track', () => { if (isOpen() && tab === 'lyrics') lyrics.load(); });
  const wantsFrames = () => isOpen() && tab === 'lyrics';
  return { open, close, toggle, isOpen, wantsFrames, frame: (time) => { if (wantsFrames()) panelLyrics.update(time); } };
}
