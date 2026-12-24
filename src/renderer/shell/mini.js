// Côté fenêtre principale : publie l'état du lecteur pour le mini-lecteur et les boutons de la miniature de la
// barre des tâches, et exécute leurs commandes. Les icônes de ces boutons sont dessinées ici avec le jeu
// d'icônes de Waver, puis envoyées en PNG au processus principal.
import { ctx } from '../context.js';
import { coverUrl } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { afterStart } from '../core/start.js';
import { icon } from '../ui/icons.js';
import { parseLrc } from './lyrics-view.js';

const ICONS = ['play', 'pause', 'prev', 'next', 'heart', 'heartFill'];
const SVG_STYLE = 'path{fill:none;stroke:#fff;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}.f{fill:#fff;stroke:none}.fr{fill:#fff;stroke:#fff;stroke-width:1.2}';

function raster(name, size) {
  const svg = icon(name).replace('<svg class="ico "', `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"`)
    .replace('aria-hidden="true">', `aria-hidden="true"><style>${SVG_STYLE}</style>`);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = c.height = size;
      const g = c.getContext('2d', { willReadFrequently: true }); // dessiné en mémoire : relire une image de la carte graphique bloquait l'interface
      // marge : la barre des tâches affiche l'icône à 16 px, on la dessine un peu en retrait comme les icônes système
      const pad = Math.round(size * 0.1);
      g.drawImage(img, pad, pad, size - 2 * pad, size - 2 * pad);
      resolve(c.toDataURL('image/png'));
    };
    img.onerror = () => resolve('');
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}
async function thumbarIcons() {
  const size = Math.round(16 * Math.max(1, Math.min(3, window.devicePixelRatio || 1)));
  const urls = await Promise.all(ICONS.map((n) => raster(n, size)));
  return Object.fromEntries(ICONS.map((n, i) => [n, urls[i]]));
}

export function initMini() {
  const api = window.waver?.mini;
  if (!api) return { toggle() {} };
  const { player, col } = ctx;

  const snapshot = () => {
    const t = player.current;
    return {
      track: t ? { id: t.id, title: t.title, artist: t.artist, album: t.album || '', cover: t.cover ? coverUrl(t.cover) : '' } : null,
      playing: player.playing, liked: t ? col.isLiked(t.id) : false, shuffle: player.shuffle, repeat: player.repeat,
      time: player.time, duration: player.duration, at: Date.now(),
    };
  };
  let timer = 0;
  const push = () => { timer = 0; api.update(snapshot()); };
  const soon = () => { if (!timer) timer = setTimeout(push, 40); };
  player.on('track', soon);
  player.on('state', soon);
  player.on('mode', soon);
  player.on('time', soon); // chargement d'un titre, saut dans le titre
  col.on('likes', soon);

  api.onCommand(({ cmd, arg }) => {
    const t = player.current;
    if (cmd === 'toggle') player.toggle();
    else if (cmd === 'next') player.next();
    else if (cmd === 'prev') player.prev();
    else if (cmd === 'seek') player.seek(Math.max(0, Math.min(player.duration || 0, arg)));
    else if (cmd === 'like' && t) col.toggleLike(t.id);
    else if (cmd === 'shuffle') player.toggleShuffle();
    else if (cmd === 'repeat') player.cycleRepeat();
  });
  // paroles synchronisées du titre en cours, chargées seulement quand le mini-lecteur est ouvert
  let open = false, lyrId = null, lyrTok = 0;
  async function sendLyrics(force = false) {
    const t = player.current;
    if (!open || !api.setLyrics) return;
    if (!t) { lyrId = null; api.setLyrics({ id: '', lines: [] }); return; }
    if (!force && lyrId === t.id) return;
    lyrId = t.id;
    const tok = ++lyrTok;
    api.setLyrics({ id: t.id, lines: [], pending: true });
    let res = null;
    try { res = await ctx.api.lyrics.get(t.id, { title: t.title, artist: t.artist, duration: t.duration }); } catch { /* hors ligne */ }
    if (tok !== lyrTok || player.current?.id !== t.id) return;
    const lines = res?.text && ctx.settings.get('miniLyrics') ? parseLrc(res.text) : [];
    api.setLyrics({ id: t.id, lines });
  }
  player.on('track', () => sendLyrics());
  // réglages du mini-lecteur (Réglages → Mini-lecteur)
  const prefs = () => api.setPrefs?.({ onTop: !!ctx.settings.get('miniOnTop'), auto: !!ctx.settings.get('miniAuto') });
  prefs();
  ctx.settings.on('change', (k) => {
    if (k === 'miniOnTop' || k === 'miniAuto' || k === '*') prefs();
    if (k === 'miniLyrics' || k === '*') sendLyrics(true);
  });
  api.onOpen((on) => {
    open = !!on;
    document.getElementById('miniBtn')?.classList.toggle('on', open);
    if (open) sendLyrics(true);
  });

  const labels = () => ({
    like: tr('Ajouter aux coups de cœur'), unlike: tr('Retirer des coups de cœur'), prev: tr('Précédent'),
    play: tr('Lire'), pause: tr('Pause'), next: tr('Suivant'), title: tr('Mini-lecteur'),
  });
  // les boutons de la miniature n'apparaissent qu'au survol de la barre des tâches : dessinés après le démarrage
  afterStart(() => thumbarIcons().then((icons) => { api.setIcons({ icons, labels: labels() }); push(); }));
  ctx.settings.on('change', (k) => { if (k === 'lang' || k === '*') api.setIcons({ icons: {}, labels: labels() }); });

  return { toggle: () => api.toggle() };
}
