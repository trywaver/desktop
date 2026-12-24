// Mises à jour : une pastille discrète au-dessus du lecteur quand une nouvelle version est prête
// (téléchargée en arrière-plan par le processus principal, src/main/updater.js).
// « Redémarrer » l'installe tout de suite ; sinon elle s'installe d'elle-même à la fermeture de Waver.
import { esc } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon } from '../ui/icons.js';

export function initUpdater() {
  const api = ctx.api.update;
  if (!api) return { state: () => null };
  let state = null, dismissed = '';
  const listeners = new Set();

  const pill = document.createElement('div');
  pill.className = 'update-pill';
  pill.setAttribute('role', 'status');
  document.body.appendChild(pill);

  function render() {
    const s = state;
    const show = s?.status === 'ready' && dismissed !== (s.available?.build || s.available?.version);
    if (show) {
      pill.innerHTML = `<span class="up-ic">${icon('download')}</span>
        <span class="up-txt"><b>${esc(tr('Mise à jour prête'))}</b><small>${esc(tr('Waver {v} s’installera à la fermeture', { v: s.available?.version || '' }))}</small></span>
        <button class="btn primary up-go" data-up="install">${esc(tr('Redémarrer'))}</button>
        <button class="icon-btn xs up-x" data-up="later" title="${esc(tr('Plus tard'))}" aria-label="${esc(tr('Plus tard'))}">${icon('close')}</button>`;
    }
    pill.classList.toggle('show', show);
  }

  pill.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-up]');
    if (!b) return;
    if (b.dataset.up === 'later') { dismissed = state?.available?.build || state?.available?.version || ''; render(); return; }
    b.disabled = true;
    b.textContent = tr('Redémarrage…');
    await api.install();
  });

  const apply = (s) => { state = s; render(); listeners.forEach((f) => f(s)); };
  api.onStatus(apply);
  api.state().then((s) => { if (s) apply(s); }).catch(() => {});

  return {
    state: () => state,
    check: () => api.check(),
    install: () => api.install(),
    onChange(f) { listeners.add(f); return () => listeners.delete(f); },
  };
}
