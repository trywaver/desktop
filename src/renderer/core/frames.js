// Horloge commune des animations lentes du plein écran : fond en dégradé, pluie, flottement de la pochette.
//
// Chacune avait sa propre cadence : sur un écran à 165 Hz, elles se redessinaient sur des images différentes et
// obligeaient l'écran entier à être recomposé 165 fois par seconde. Ici, toutes avancent sur les MÊMES images, au plus
// 60 par seconde et à intervalles réguliers (une image sur trois à 165 Hz) ; entre deux, rien n'est à redessiner.
// Les mouvements rapides (survol de la pochette, ressorts, paroles) gardent la cadence complète de l'écran.
const STEP = 14; // ms : 60 images/s sur un écran à 60 Hz, sans jamais sauter une image qui arrive un peu tôt
let last = 0, seen = -1, due = false;

/** now : l'heure reçue de requestAnimationFrame, la même pour toutes les boucles d'une image. */
export function steadyFrame(now) {
  if (now !== seen) {
    seen = now;
    due = now - last >= STEP;
    if (due) last = now;
  }
  return due;
}

const calm = matchMedia('(prefers-reduced-motion: reduce)');
/** « Réduire les animations » demandé par Windows (valeur toujours à jour, sans recréer la requête à chaque image). */
export const calmSystem = () => calm.matches;
