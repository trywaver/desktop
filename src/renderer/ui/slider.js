// Curseur horizontal (progression, volume) piloté au pointeur et au clavier.
// L'élément expose sa valeur via la variable CSS --p (0..1).
export function makeSlider(el, { onInput, onCommit, step = 0.05, get }) {
  const valAt = (e) => { const r = el.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
  el.tabIndex = 0;
  el.setAttribute('role', 'slider');
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    el.setPointerCapture(e.pointerId);
    el.classList.add('drag');
    onInput(valAt(e));
    const move = (ev) => onInput(valAt(ev));
    const up = (ev) => {
      el.classList.remove('drag');
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      onCommit?.(valAt(ev));
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  });
  // survol : position sous la souris (pour l'infobulle de temps)
  el.addEventListener('pointermove', (e) => el.style.setProperty('--h', valAt(e)));
  el.addEventListener('keydown', (e) => {
    if (!get) return;
    const d = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step }[e.key];
    if (d == null) return;
    e.preventDefault(); e.stopPropagation();
    const v = Math.max(0, Math.min(1, get() + d));
    onInput(v); onCommit?.(v);
  });
}
export const setSlider = (el, p) => {
  const v = String(Math.max(0, Math.min(1, p || 0)));
  if (el.style.getPropertyValue('--p') !== v) el.style.setProperty('--p', v);
};
