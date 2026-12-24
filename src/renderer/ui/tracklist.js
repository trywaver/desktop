// Liste de titres virtualisée : seules les lignes visibles existent dans le DOM
// (fluide avec des bibliothèques de dizaines de milliers de titres).
import { esc, fmtTime, THUMB } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon } from './icons.js';
import { playingBars } from './now-bars.js';
import { art, qualityBadge, explicitTag } from './media.js';
import { albumKey } from '../state/library.js';
import { artistLinks, openArtistFrom } from './artists.js';

const live = new Set();
// Album d'un titre : celui de la bibliothèque, sinon sa page en ligne (titre de passage), sinon du texte
function albumLink(t) {
  if (!t.album) return '';
  if (ctx.lib.isSaved(t.id) && ctx.lib.albumByKey.has(albumKey(t))) return `<a data-album="${esc(albumKey(t))}">${esc(t.album)}</a>`;
  if (t.albumId) return `<a data-release="${esc(t.albumId)}">${esc(t.album)}</a>`;
  return `<span>${esc(t.album)}</span>`;
}
export const rowHeight = () => (ctx.settings.get('density') === 'compact' ? 44 : 56); // = --row-h (tokens.css)

// défilement : lignes gardées d'avance hors de l'écran, et taille des groupes ajoutés
const OVER = 13, GROUP = 5;

export class TrackList {
  static focused = null; // dernière liste cliquée (voir active())
  // opts : { numbering: 'index'|'track', thumbs, album, context, playlistId, removable, onSelect(n) }
  constructor(host, ids, opts = {}) {
    this.host = host;
    this.ids = ids;
    this.opts = { thumbs: true, album: true, ...opts };
    this.rows = new Map();
    // sélection par position dans la liste (pas par ligne affichée) : elle tient au défilement, même sur
    // des milliers de titres dont seules les lignes visibles existent ; `anchor` : départ de Maj+clic
    this.sel = new Set();
    this.anchor = -1;
    this.scroller = host.closest('.scroller') || document.getElementById('view');
    this.rh = rowHeight();
    host.classList.add('tlist');
    host.classList.toggle('no-album', !this.opts.album);
    host.innerHTML = `<div class="thead"><span class="c-num">#</span><span>${tr('Titre')}</span><span class="c-album">${this.opts.album ? tr('Album') : ''}</span><span></span><span class="c-dur">${icon('clock')}</span><span></span></div><div class="tbody"></div>`;
    this.head = host.firstElementChild;
    this.body = host.lastElementChild;
    this.body.style.height = `${ids.length * this.rh}px`;
    this.onScroll = () => { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; if (this.#due()) this.render(); }); };
    this.scroller.addEventListener('scroll', this.onScroll, { passive: true });
    this.#bind();
    this.render();
    live.add(this);
  }
  destroy() { this.scroller.removeEventListener('scroll', this.onScroll); live.delete(this); if (TrackList.focused === this) TrackList.focused = null; }

  #row(i) {
    const t = ctx.lib.get(this.ids[i]);
    if (!t) return '';
    const cur = ctx.player.current?.id === t.id;
    const n = this.opts.numbering === 'track' ? t.trackNo || i + 1 : i + 1;
    const liked = ctx.col.isLiked(t.id);
    return `<div class="trow${i % 2 ? ' odd' : ''}${cur ? ' current' : ''}${this.sel.has(i) ? ' sel' : ''}" data-i="${i}" data-id="${esc(t.id)}" data-k="${this.#key(i)}" draggable="true" style="transform:translateY(${i * this.rh}px)">
      <div class="c-num"><span class="n">${n}</span>${cur ? playingBars(true) : ''}<button class="row-play" tabindex="-1">${icon(cur && ctx.player.playing ? 'pause' : 'play')}</button></div>
      <div class="c-main">${this.opts.thumbs ? `<div class="thumb">${art(t.cover, { name: t.title, size: THUMB })}</div>` : ''}
        <div class="tt"><div class="t-title">${esc(t.title)}${explicitTag(t)}</div>
        <div class="t-sub">${artistLinks(t)}</div></div></div>
      <div class="c-album">${this.opts.album ? albumLink(t) : ''}</div>
      <div class="c-badge">${qualityBadge(t)}</div>
      <div class="c-dur"><button class="like-btn${liked ? ' on' : ''}" tabindex="-1" title="${tr('Coup de cœur')}">${icon(liked ? 'heartFill' : 'heart')}</button><span>${t.duration ? fmtTime(t.duration) : '–'}</span></div>
      <button class="icon-btn sm more" tabindex="-1" title="${tr('Plus d’options')}">${icon('more')}</button></div>`;
  }

  // lignes à garder en place autour de ce qui est à l'écran (`over` lignes d'avance de chaque côté)
  #range(over) {
    const top = this.body.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top;
    return [Math.max(0, Math.floor(-top / this.rh) - over), Math.min(this.ids.length, Math.ceil((-top + this.scroller.clientHeight) / this.rh) + over)];
  }
  // Défilement : les lignes arrivent par petits groupes, quand l'avance descend sous 8. Une ligne à la fois, presque
  // chaque image avait sa mise en page à refaire et la cadence tombait de moitié sur un écran rapide.
  #due() {
    const [a, b] = this.#range(OVER - GROUP);
    return a < this.first || b > this.last;
  }
  render() {
    const [start, end] = this.#range(OVER);
    this.first = start; this.last = end;
    for (const [i, el] of this.rows) if (i < start || i >= end) { el.remove(); this.rows.delete(i); }
    let html = '';
    for (let i = start; i < end; i++) if (!this.rows.has(i)) html += this.#row(i);
    if (html) {
      const tpl = document.createElement('template');
      tpl.innerHTML = html;
      for (const el of tpl.content.children) this.rows.set(+el.dataset.i, el);
      this.body.append(tpl.content);
    }
  }
  // état d'une ligne qui change sans navigation : titre en cours (0 non, 1 en pause, 2 en lecture) et coup de cœur
  #key(i) {
    const id = this.ids[i], p = ctx.player;
    return `${p.current?.id === id ? (p.playing ? 2 : 1) : 0}${ctx.col.isLiked(id) ? 1 : 0}`;
  }
  // refait une ligne, en gardant sa vignette déjà décodée si l'image est la même
  #renew(el, i) {
    const tpl = document.createElement('template');
    tpl.innerHTML = this.#row(i);
    const next = tpl.content.firstElementChild;
    if (!next) { el.remove(); return null; }
    const thumb = el.querySelector('.thumb'), slot = next.querySelector('.thumb');
    const src = (x) => x?.querySelector('img')?.getAttribute('src') || x?.textContent || '';
    if (thumb && slot && src(thumb) === src(slot)) slot.replaceWith(thumb);
    el.replaceWith(next);
    return next;
  }
  // Met à jour les lignes affichées après un changement de titre, lecture/pause ou coup de cœur. Seules les lignes
  // dont l'état a changé sont refaites (en général deux : l'ancien et le nouveau titre en cours), et elles gardent
  // leur vignette déjà décodée : plus de reconstruction de toute la liste ni de rechargement des images à chaque titre.
  refresh() {
    for (const [i, el] of this.rows) {
      if (el.dataset.k === this.#key(i)) continue;
      const tpl = document.createElement('template');
      tpl.innerHTML = this.#row(i);
      const fresh = tpl.content.firstElementChild;
      if (!fresh) { el.remove(); this.rows.delete(i); continue; }
      const thumb = el.querySelector('.thumb');
      if (thumb) fresh.querySelector('.thumb')?.replaceWith(thumb);
      el.replaceWith(fresh);
      this.rows.set(i, fresh);
    }
    this.render();
  }

  // Change le contenu de la liste sans la refaire : les lignes des titres déjà affichés glissent à leur nouvelle place
  // avec leur vignette, la sélection et le défilement restent. `fresh` : les fiches des titres ont pu changer.
  setIds(ids, { fresh = false } = {}) {
    const old = this.ids, kept = new Map();
    const picked = new Set([...this.sel].map((i) => old[i])), anchor = old[this.anchor];
    for (const [i, el] of this.rows) if (kept.has(old[i])) el.remove(); else kept.set(old[i], [i, el]);
    this.ids = ids;
    this.sel = new Set(ids.flatMap((id, i) => (picked.has(id) ? [i] : [])));
    this.anchor = anchor == null ? -1 : ids.indexOf(anchor);
    this.body.style.height = `${ids.length * this.rh}px`;
    this.rows = new Map();
    const [start, end] = this.#range(OVER);
    for (let i = start; i < end; i++) {
      let [was, el] = kept.get(ids[i]) || [];
      if (!el) continue;
      kept.delete(ids[i]);
      if (fresh) { el = this.#renew(el, i); if (!el) continue; } else if (was !== i) {
        el.dataset.i = i;
        el.style.transform = `translateY(${i * this.rh}px)`;
        el.classList.toggle('odd', i % 2 === 1);
        if (this.opts.numbering !== 'track') el.querySelector('.n').textContent = i + 1;
      }
      this.rows.set(i, el);
    }
    for (const [, el] of kept.values()) el.remove();
    this.render();
    this.#paintSel();
  }

  // ---- sélection ----
  selectedIds() { return [...this.sel].sort((a, b) => a - b).map((i) => this.ids[i]).filter(Boolean); }
  get selectedCount() { return this.sel.size; }
  get allSelected() { return this.ids.length > 0 && this.sel.size === this.ids.length; }
  selectAll() { this.sel = new Set(this.ids.map((_, i) => i)); this.#paintSel(); }
  clearSelection() { if (!this.sel.size) return; this.sel.clear(); this.anchor = -1; this.#paintSel(); }
  #paintSel() {
    for (const [i, el] of this.rows) el.classList.toggle('sel', this.sel.has(i));
    this.opts.onSelect?.(this.sel.size, this);
  }
  // clic simple : ce titre seul (ou plus rien s'il l'était déjà) ; Ctrl : ajoute/retire ; Maj : plage depuis le dernier
  #select(i, e) {
    if (e.shiftKey && this.anchor >= 0) {
      if (!e.ctrlKey && !e.metaKey) this.sel.clear();
      const [a, b] = this.anchor < i ? [this.anchor, i] : [i, this.anchor];
      for (let k = a; k <= b; k++) this.sel.add(k);
    } else if (e.ctrlKey || e.metaKey) {
      if (this.sel.has(i)) this.sel.delete(i); else this.sel.add(i);
      this.anchor = i;
    } else {
      const only = this.sel.size === 1 && this.sel.has(i);
      this.sel.clear();
      if (!only) this.sel.add(i);
      this.anchor = i;
    }
    this.#paintSel();
  }

  #play(i) {
    const id = this.ids[i];
    if (ctx.player.current?.id === id) ctx.player.toggle();
    else ctx.player.playList(this.ids, i, this.opts.context || null);
  }

  #bind() {
    const h = this.host;
    h.addEventListener('dblclick', (e) => {
      const r = e.target.closest('.trow');
      if (r && !e.target.closest('a,button')) ctx.player.playList(this.ids, +r.dataset.i, this.opts.context || null);
    });
    h.addEventListener('click', (e) => {
      const r = e.target.closest('.trow');
      if (!r) return;
      const i = +r.dataset.i;
      const ar = e.target.closest('[data-artist]'), al = e.target.closest('[data-album]'), rel = e.target.closest('[data-release]');
      if (ar) return openArtistFrom(ar);
      if (al) return ctx.router.go('album', al.dataset.album);
      if (rel) return ctx.router.go('release', rel.dataset.release);
      if (e.target.closest('.row-play')) return this.#play(i);
      if (e.target.closest('.like-btn')) { ctx.col.toggleLike(this.ids[i]); return; }
      if (e.target.closest('.more')) return ctx.actions.trackMenu(e, this.sel.has(i) && this.sel.size > 1 ? this.selectedIds() : [this.ids[i]], this.opts);
      this.#select(i, e);
    });
    // la liste où l'on a cliqué en dernier reçoit Ctrl+A, Suppr et Échap (shell/input.js)
    h.addEventListener('pointerdown', () => { TrackList.focused = this; });
    h.addEventListener('contextmenu', (e) => {
      const r = e.target.closest('.trow');
      if (!r) return;
      e.preventDefault();
      const i = +r.dataset.i;
      if (!this.sel.has(i)) { this.sel = new Set([i]); this.anchor = i; this.#paintSel(); }
      ctx.actions.trackMenu(e, this.selectedIds(), this.opts);
    });
    h.addEventListener('dragstart', (e) => {
      const r = e.target.closest('.trow');
      if (!r) return;
      const ids = this.sel.has(+r.dataset.i) ? this.selectedIds() : [this.ids[+r.dataset.i]];
      e.dataTransfer.setData('application/x-waver-ids', JSON.stringify(ids));
      e.dataTransfer.effectAllowed = 'copy';
    });
  }

  // liste visée par le clavier : la dernière cliquée si elle est encore affichée, sinon la première de la page
  static active() {
    const f = TrackList.focused;
    if (f && live.has(f) && f.host.isConnected) return f;
    return [...live].find((l) => l.host.isConnected) || null;
  }
  static refreshAll() { for (const l of live) l.refresh(); }
  static renderAll() { for (const l of live) l.render(); }
  static destroyAll() { for (const l of [...live]) l.destroy(); }
}
