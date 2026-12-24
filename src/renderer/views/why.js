// « Comment Waver choisit » : ce que le moteur a vraiment retenu des goûts de l'utilisateur au dernier calcul (recommend.data.taste :
// genres et artistes, avec leur poids), et les règles qu'il applique. Rien n'y est inventé : sans calcul, rien ne s'affiche.
import { esc } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { openModal, closeModal } from '../ui/overlays.js';
import { genreName } from '../state/genres.js';
import { recommend } from '../state/recommend.js';

export const openTastes = () => import('./settings.js').then((m) => m.openSettings('taste'));

export function openWhy() {
  const t = recommend.data?.taste || { genres: [], artists: [] };
  const genres = t.genres.filter((g) => genreName(g.id)).slice(0, 6);
  const said = { loved: tr('choisi par toi'), followed: tr('suivi') };
  const card = openModal(`<h2>${tr('Comment Waver choisit')}</h2>
    <p class="why-lead">${tr('Les choix sont faits ici, sur ton ordinateur, à partir de ce que tu écoutes et de ce que tu as dit aimer. YouTube Music fournit les pages des artistes et ceux qui se ressemblent ; Waver choisit les titres et leur ordre.')}</p>
    ${genres.length ? `<h3>${tr('Tes styles en ce moment')}</h3><div class="why-genres">${genres.map((g) => `<div class="why-genre"><span>${esc(genreName(g.id))}</span><i style="--w:${Math.max(0.04, Math.min(1, g.w))}"></i></div>`).join('')}</div>` : ''}
    ${t.artists.length ? `<h3>${tr('Les artistes qui comptent le plus')}</h3><p class="why-artists">${t.artists.map((a) => `${esc(a.name)}${said[a.said] ? ` <small>(${said[a.said]})</small>` : ''}`).join(', ')}</p>` : ''}
    <h3>${tr('Ce qui change la sélection')}</h3>
    <ul class="why-rules">
      <li>${tr('Les titres écoutés en entier, les coups de cœur et les artistes suivis font monter un style ou un artiste.')}</li>
      <li>${tr('Un titre passé dans les premières secondes les fait baisser.')}</li>
      <li>${tr('Un titre proposé ces derniers jours laisse sa place à un autre.')}</li>
      <li>${tr('« Pas intéressé », dans le menu d’un titre, l’écarte pour de bon.')}</li>
    </ul>
    <div class="modal-foot"><button class="btn ghost" data-m="close">${tr('Fermer')}</button><button class="btn primary" data-m="tastes">${tr('Modifier mes goûts')}</button></div>`, { cls: 'why' });
  card.onclick = (e) => {
    const m = e.target.closest('[data-m]')?.dataset.m;
    if (m === 'close') closeModal();
    if (m === 'tastes') openTastes();
  };
}
