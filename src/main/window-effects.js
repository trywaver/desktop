// Fenêtre principale : couleur du cadre selon le thème (fond de la fenêtre et filet dessiné par Windows).
//
// Le thème est gardé ici (window.json) et relu avant l'ouverture de la fenêtre : elle a la bonne couleur dès sa
// création, sans passer par une autre une seconde plus tôt.
import { readJSON, writeJSON } from './core/json-store.js';
import { newTheme } from './old-name.js';

// Fond de la fenêtre, derrière l'interface : la couleur du cadre de chaque thème (--chrome, styles/tokens.css).
// On le voit au démarrage, sur les bords pendant un redimensionnement, et sur le filet d'un pixel que Windows 11
// dessine autour de la fenêtre : noir en Béton, bleu nuit en Waver, gris clair en Blanc, sans trait d'une autre couleur.
export const FRAMES = { beton: '#000000', waver: '#060911', papier: '#e7e8ed' };

export function createWindowEffects({ file, getWindow }) {
  let theme = 'beton';
  const frame = () => FRAMES[theme];

  // options du constructeur de la fenêtre principale
  const windowOptions = () => ({ backgroundColor: frame(), ...(process.platform === 'win32' ? { accentColor: frame() } : {}) });

  // Filet d'un pixel dessiné par Windows 11 autour de la fenêtre. Electron retient la couleur donnée à la création mais
  // ne la pose pas : Windows gardait son gris jusqu'au premier changement de thème. On la pose donc nous-mêmes, et de
  // nouveau quand la fenêtre apparaît ou change d'état (active, inactive, rétablie).
  function paintBorder(win) {
    if (process.platform === 'win32' && win && !win.isDestroyed()) win.setAccentColor(frame());
  }
  function attach(win) {
    paintBorder(win);
    for (const ev of ['show', 'focus', 'blur', 'restore']) win.on(ev, () => paintBorder(win));
  }

  async function load() {
    const d = await readJSON(file, null);
    const saved = newTheme(d?.theme);
    if (Object.hasOwn(FRAMES, saved)) theme = saved;
  }
  // thème de l'interface : couleur du fond et du filet de la fenêtre, gardée pour le prochain démarrage
  async function setTheme(next) {
    if (!Object.hasOwn(FRAMES, next) || next === theme) return;
    theme = next;
    const win = getWindow();
    if (win && !win.isDestroyed()) { win.setBackgroundColor(frame()); paintBorder(win); }
    await writeJSON(file, { theme }).catch((e) => console.error('[fenêtre] enregistrement', e));
  }

  return { load, windowOptions, attach, setTheme };
}
