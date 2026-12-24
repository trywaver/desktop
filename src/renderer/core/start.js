// Ce qui n'est pas nécessaire au premier affichage attend que la page soit à l'écran, puis un moment creux.
let open;
const shown = new Promise((r) => { open = r; });

/** La première page est en place (app.js). */
export const markStarted = () => requestAnimationFrame(() => setTimeout(open, 0));

/** Lance fn une fois Waver affiché, dès que l'interface n'a rien de mieux à faire (3 s au plus tard). */
export const afterStart = (fn) => shown.then(() => requestIdleCallback(() => fn(), { timeout: 3000 }));
