// Les cartes de thème (Réglages → Apparence et écran de bienvenue) : une miniature de l'interface et son nom.
import { tr } from '../core/i18n.js';
import { THEMES } from '../state/settings.js';
import { icon } from './icons.js';

export const themeCards = (current) => `<div class="theme-grid" role="radiogroup" aria-label="${tr('Thème')}">${Object.entries(THEMES).map(([k, name]) => `
  <button class="theme-card${current === k ? ' on' : ''}" data-theme-pick="${k}" role="radio" aria-checked="${current === k}" aria-label="${tr('Thème {name}', { name: tr(name) })}">
    <span class="tc-prev tc-${k}" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></span>
    <span class="tc-name">${tr(name)}<span class="tc-check">${icon('check')}</span></span></button>`).join('')}</div>`;

export function markTheme(root, current) {
  root.querySelectorAll('[data-theme-pick]').forEach((b) => {
    const on = b.dataset.themePick === current;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', on);
  });
}
