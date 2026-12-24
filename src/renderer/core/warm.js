// Premier affichage sans à-coup.
//
// La carte graphique prépare ses effets (icônes, coins arrondis, dégradés, flou) la première fois qu'elle les dessine,
// à chaque lancement : jusqu'à 150 ms d'arrêt, pile au premier clic sur le plein écran ou les réglages. Waver les fait
// donc dessiner une fois, juste après le démarrage, dans un moment creux : l'écran est posé pour de vrai mais invisible
// (opacité 0,001, styles .warm de base.css), sans clic ni focus possible, puis retiré.
import { afterStart } from './start.js';

const HOLD = 220;   // ms : le temps de quelques images
const CALM = 700;   // ms sans geste avant de commencer : jamais pendant un défilement ou un clic
let lastInput = 0;
const touched = () => { lastInput = performance.now(); };
for (const e of ['pointerdown', 'wheel', 'keydown', 'scroll']) addEventListener(e, touched, { passive: true, capture: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const idle = () => new Promise((r) => requestIdleCallback(() => r(), { timeout: 2000 }));

async function calm(ms = CALM) {
  for (;;) {
    const rest = ms - (performance.now() - lastInput);
    if (rest <= 0 && !document.hidden) return idle();
    await wait(document.hidden ? 1500 : rest);
  }
}

/** Les éléments d'une page dessinés seulement à l'approche (content-visibility) : préparés un par un dans les moments
    creux, sans attendre qu'on défile jusqu'à eux. Au moindre geste, ça attend ; page quittée, ça s'arrête. */
export async function drawAhead(items) {
  await wait(900); // l'entrée de la page d'abord
  for (const el of items) {
    await calm(300);
    if (!el.isConnected) return;
    el.style.contain = 'layout style'; // hauteurs et marges inchangées ; sans 'paint', dont la découpe coûte au défilement
    el.style.contentVisibility = 'visible';
    await wait(60);
  }
}

/** steps : fonctions qui posent un écran invisible et rendent de quoi le retirer (ou rien, s'il n'y a rien à faire). */
export function warmUp(steps) {
  afterStart(async () => {
    for (const step of steps) {
      await calm();
      let undo = null;
      try { undo = step(); await wait(HOLD); } catch (e) { console.warn('[préparation]', e); } finally { undo?.(); }
    }
  });
}
