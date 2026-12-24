// Partager une image : choisir quelques lignes de paroles (ou le bilan du mois), voir l'aperçu, copier ou enregistrer.
import { $, esc } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon } from '../ui/icons.js';
import { openModal, toast } from '../ui/overlays.js';
import { cardBytes, lyricsCard } from '../ui/share-card.js';

const MAX_LINES = 5; // un extrait, pas la chanson entière
let format = 'story';

/** fenêtre commune : aperçu, format, copier, enregistrer. draw(canvas, format) dessine ; side : colonne de choix */
function shareBox({ title, side = '', name, draw, ready = () => true }) {
  const card = openModal(`<h2>${esc(title)}</h2>
    <div class="share${side ? '' : ' solo'}">${side ? `<div class="share-side">${side}</div>` : ''}
      <div class="share-view"><canvas class="share-canvas" width="1080" height="1920"></canvas></div></div>
    <div class="modal-foot share-foot">
      <div class="seg" role="radiogroup" aria-label="${tr('Format')}">${[['story', tr('Story')], ['carre', tr('Carré')]].map(([k, n]) => `<button data-fmt="${k}" role="radio" aria-checked="${k === format}" class="${k === format ? 'on' : ''}">${n}</button>`).join('')}</div>
      <button class="btn ghost" data-share="copy">${tr('Copier l’image')}</button>
      <button class="btn primary" data-share="save">${icon('download')}${tr('Enregistrer')}</button>
    </div>`, { cls: 'share-card' });
  const canvas = $('.share-canvas', card);
  let seq = 0, done = Promise.resolve();
  const redraw = () => {
    const n = ++seq, on = ready();
    card.querySelectorAll('[data-share]').forEach((b) => { b.disabled = !on; });
    canvas.classList.toggle('carre', format === 'carre');
    canvas.style.opacity = on ? '' : '.25';
    if (on) done = done.then(() => (n === seq ? draw(canvas, format) : null)).catch((e) => console.error('[partage]', e));
    return done;
  };
  card.addEventListener('click', async (e) => {
    const f = e.target.closest('[data-fmt]');
    if (f) {
      format = f.dataset.fmt;
      card.querySelectorAll('[data-fmt]').forEach((b) => { b.classList.toggle('on', b === f); b.setAttribute('aria-checked', b === f); });
      redraw();
      return;
    }
    const b = e.target.closest('[data-share]');
    if (!b || b.disabled) return;
    await done;
    const bytes = await cardBytes(canvas);
    if (b.dataset.share === 'copy') {
      try { await ctx.api.image.copy(bytes); toast(tr('Image copiée'), { icon: 'check' }); } catch { toast(tr('Copie impossible'), { icon: 'warning' }); }
      return;
    }
    const r = await ctx.api.image.save(name, bytes).catch(() => null);
    if (r?.ok) toast(tr('Image enregistrée'), { icon: 'check' }); else if (!r?.canceled) toast(tr('Enregistrement impossible'), { icon: 'warning' });
  });
  redraw();
  return { card, redraw };
}

/** lines : toutes les lignes du titre ; at : la ligne chantée, choisie d'avance */
export function shareLyrics(track, lines, at = 0) {
  const texts = lines.map((l) => l.trim()).filter(Boolean);
  if (!track || !texts.length) { toast(tr('Pas de paroles à partager'), { icon: 'info' }); return; }
  const here = Math.max(0, Math.min(texts.length - 1, at));
  let from = here, to = Math.min(texts.length - 1, here + 1);
  const side = `<p class="share-hint">${tr('Choisis jusqu’à {n} lignes qui se suivent.', { n: MAX_LINES })}</p>
    <div class="share-lines" role="listbox" aria-multiselectable="true">${texts.map((t, i) => `<button role="option" data-l="${i}">${esc(t)}</button>`).join('')}</div>`;
  const { card, redraw } = shareBox({
    title: tr('Partager les paroles'), side, name: `${track.artist} - ${track.title}`,
    ready: () => to >= from,
    draw: (c, f) => lyricsCard(c, { track, lines: texts.slice(from, to + 1), format: f }),
  });
  const list = $('.share-lines', card), mark = () => [...list.children].forEach((b, i) => { const on = i >= from && i <= to; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
  mark();
  list.children[here]?.scrollIntoView({ block: 'center' });
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-l]');
    if (!b) return;
    const i = +b.dataset.l;
    if (from === to && i === from) { to = from - 1; }                                      // plus rien de choisi
    else if (to < from) { from = to = i; }
    else if (i === from) from++;                                                           // une extrémité : elle sort
    else if (i === to) to--;
    else if (i > from && i < to) { from = to = i; }
    else if (i < from && to - i < MAX_LINES) from = i;                                     // une ligne voisine : elle entre
    else if (i > to && i - from < MAX_LINES) to = i;
    else from = to = i;
    mark(); redraw();
  });
}

export function shareImage(title, name, draw) { shareBox({ title, name, draw }); }
