// Surcouches : notifications, menus contextuels, fenêtres modales.
import { $, esc } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { icon } from './icons.js';

// ---- Notifications ----
let toastTimer = 0;
// action : { text, run } : un bouton dans la bulle, qui reste alors plus longtemps
export function toast(msg, { icon: ic = null, action = null } = {}) {
  const el = $('#toast');
  el.innerHTML = `${ic ? icon(ic) : ''}<span>${esc(msg)}</span>${action ? `<button class="toast-act">${esc(action.text)}</button>` : ''}`;
  el.classList.add('show');
  el.classList.toggle('can', !!action);
  const hide = () => el.classList.remove('show', 'can');
  if (action) el.querySelector('.toast-act').onclick = () => { hide(); action.run(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hide, action ? 7000 : 2400);
}

// ---- Menus ----
// items : { icon, text, run, danger, checked } | '-' | { label }
const menuEl = () => $('#menu');
let menuStamp = '';
export function openMenu(at, items) {
  const el = menuEl();
  el.innerHTML = items.map((it, k) => {
    if (it === '-') return '<hr>';
    if (it.label && !it.run) return `<div class="menu-label">${esc(it.label)}</div>`;
    return `<button data-k="${k}" class="${it.danger ? 'danger' : ''}${it.checked ? ' checked' : ''}">
      ${it.art ? `<span class="menu-art">${it.art}</span>` : it.icon ? icon(it.icon) : '<span class="ico"></span>'}<span>${esc(it.text)}</span>${it.checked ? icon('check', 'tick') : ''}</button>`;
  }).join('');
  menuStamp = String(at.timeStamp ?? '');
  el.classList.add('open');
  // taille de mise en page (offsetWidth) : getBoundingClientRect la donnerait réduite par l'animation d'ouverture
  const x = Math.max(8, Math.min(at.clientX, innerWidth - el.offsetWidth - 8));
  const y = Math.max(8, Math.min(at.clientY, innerHeight - el.offsetHeight - 8));
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  // le menu grandit depuis le pointeur, même retourné contre un bord de l'écran
  el.style.transformOrigin = `${at.clientX - x}px ${at.clientY - y}px`;
  el.onclick = (ev) => {
    const b = ev.target.closest('button[data-k]');
    if (!b) return;
    closeMenu();
    items[+b.dataset.k].run();
  };
}
export const closeMenu = () => menuEl()?.classList.remove('open');
export const menuOpen = () => menuEl()?.classList.contains('open');
// Menu ancré sous un bouton
export function openMenuAt(btn, items, e) {
  const r = btn.getBoundingClientRect();
  openMenu({ clientX: r.left, clientY: r.bottom + 6, timeStamp: e?.timeStamp }, items);
}
document.addEventListener('click', (e) => {
  if (!e.target.closest('#menu') && menuStamp !== String(e.timeStamp)) closeMenu();
}, true);
// défiler la page ferme le menu ; défiler DANS le menu (longue liste de playlists) le laisse ouvert
document.addEventListener('scroll', (e) => { if (!(e.target instanceof Element && e.target.closest('#menu'))) closeMenu(); }, true);

// ---- Modales ----
let modalTimer = 0;
let onModalClose = null;
export function openModal(html, { wide = false, cls = '', onClose = null } = {}) {
  const m = $('#modal'), card = $('#modalCard');
  clearTimeout(modalTimer);
  if (m.classList.contains('open') && onModalClose) { const cb = onModalClose; onModalClose = null; cb(); }
  m.classList.remove('closing');
  card.className = 'modal-card' + (wide ? ' wide' : '') + (cls ? ' ' + cls : '');
  card.onclick = card.onchange = card.oninput = null;
  card.innerHTML = html;
  m.classList.add('open');
  onModalClose = onClose;
  return card;
}
export function closeModal() {
  const m = $('#modal');
  if (!m.classList.contains('open') || m.classList.contains('closing')) return;
  m.classList.add('closing');
  const cb = onModalClose; onModalClose = null;
  cb?.();
  modalTimer = setTimeout(() => { m.classList.remove('open', 'closing'); const c = $('#modalCard'); c.innerHTML = ''; c.className = 'modal-card'; }, 240);
}
export const modalOpen = () => $('#modal').classList.contains('open');

// Boîte de confirmation
export function confirmBox({ title, body = '', ok = tr('Confirmer'), danger = false }) {
  return new Promise((resolve) => {
    const card = openModal(`<h2>${esc(title)}</h2>${body ? `<p class="modal-text">${body}</p>` : ''}
      <div class="modal-foot"><button class="btn ghost" data-m="no">${tr('Annuler')}</button><button class="btn ${danger ? 'danger' : 'primary'}" data-m="yes">${esc(ok)}</button></div>`,
    { onClose: () => resolve(false) });
    card.onclick = (e) => {
      const m = e.target.closest('[data-m]')?.dataset.m;
      if (!m) return;
      onModalClose = null;
      resolve(m === 'yes');
      closeModal();
    };
  });
}

// Saisie d'un nom
export function promptText({ title, value = '', placeholder = '', ok = tr('Valider') }) {
  return new Promise((resolve) => {
    const card = openModal(`<h2>${esc(title)}</h2>
      <input class="input" type="text" id="promptInput" value="${esc(value)}" placeholder="${esc(placeholder)}" maxlength="80">
      <div class="modal-foot"><button class="btn ghost" data-m="no">${tr('Annuler')}</button><button class="btn primary" data-m="yes">${esc(ok)}</button></div>`,
    { onClose: () => resolve(null) });
    const input = $('#promptInput');
    input.focus(); input.select();
    const done = (v) => { onModalClose = null; resolve(v); closeModal(); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(input.value.trim()); });
    card.onclick = (e) => {
      const m = e.target.closest('[data-m]')?.dataset.m;
      if (m === 'yes') done(input.value.trim()); else if (m === 'no') done(null);
    };
  });
}

$('#modal')?.addEventListener('mousedown', (e) => { if (e.target.id === 'modal') closeModal(); });
