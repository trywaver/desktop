// Entrées globales : raccourcis clavier, glisser-déposer de dossiers / images, préchargement au survol.
import { $, debounce } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { toast, closeModal, closeMenu, menuOpen, modalOpen } from '../ui/overlays.js';
import { isStream } from '../state/library.js';
import { dropImage } from './actions.js';
import { TrackList } from '../ui/tracklist.js';
import { importFile } from '../views/import.js';
import { clipKey } from './clips.js';

export function initInput({ stage, panel, focusSearch, palette }) {
  const { player, router, api, lib, col, actions } = ctx;

  // ---- clavier ----
  document.addEventListener('keydown', (e) => {
    if (clipKey(e)) return; // un clip est ouvert : les touches sont pour lui
    const typing = !!e.target.matches?.('input, textarea, select');
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); closeMenu(); palette.show(); return; }
    if (mod && e.key === 'f') { e.preventDefault(); if (modalOpen()) closeModal(); stage.close(); focusSearch(); return; }
    // Ctrl+Q : quitte vraiment Waver (la croix peut ne faire que réduire la fenêtre)
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'q') { e.preventDefault(); api.app.quit?.(); return; }
    if (e.key === 'F11') { e.preventDefault(); if (!e.repeat) stage.toggleFull(); return; }
    if (e.key === 'Escape') {
      if (modalOpen()) closeModal(); else if (menuOpen()) closeMenu(); else if (stage.isOpen()) stage.close(); else if (panel.isOpen()) panel.close();
      else TrackList.active()?.clearSelection();
      return;
    }
    if (typing || modalOpen()) return;
    // Ctrl+A : tous les titres de la liste affichée ; Suppr : retire les fichiers locaux sélectionnés (bibliothèque
    // et « Sur cet ordinateur » seulement : dans une playlist, Suppr ne doit pas faire oublier un fichier à Waver)
    if (mod && e.key.toLowerCase() === 'a' && !stage.isOpen()) {
      const l = TrackList.active();
      if (l) { e.preventDefault(); l.selectAll(); }
      return;
    }
    if (e.key === 'Delete') {
      const l = TrackList.active();
      if (!l || !['local', 'library'].includes(l.opts.context?.type)) return;
      const locals = l.selectedIds().filter((id) => { const t = lib.get(id); return t && !isStream(t); });
      if (locals.length) { e.preventDefault(); actions.removeLocalTracks(locals, { ask: true }); }
      return;
    }
    if (e.altKey && e.key === 'ArrowLeft') { router.goBack(); return; }
    if (e.altKey && e.key === 'ArrowRight') { router.goForward(); return; }
    switch (e.key) {
      case ' ': e.preventDefault(); player.current ? player.toggle() : null; break;
      case 'ArrowRight': mod ? player.next() : player.seek(player.time + 5); break;
      case 'ArrowLeft': mod ? player.prev() : player.seek(player.time - 5); break;
      case 'ArrowUp': if (mod || !e.target.closest('.scroller')) { e.preventDefault(); player.setVolume(player.volume + 0.05); } break;
      case 'ArrowDown': if (mod || !e.target.closest('.scroller')) { e.preventDefault(); player.setVolume(player.volume - 0.05); } break;
      case 'm': player.toggleMute(); break;
      case 's': player.toggleShuffle(); break;
      case 'r': player.cycleRepeat(); break;
      case 'l': stage.isOpen() ? stage.toggleLyrics() : panel.toggle('lyrics'); break;
      case 'q': panel.toggle('queue'); break;
      case 'f': stage.toggle(); break;
      case 'Backspace': router.goBack(); break;
      default:
    }
  });
  window.addEventListener('mouseup', (e) => { if (e.button === 3) router.goBack(); if (e.button === 4) router.goForward(); });
  window.addEventListener('resize', debounce(() => TrackList.renderAll(), 50));

  // ---- glisser-déposer depuis l'explorateur ----
  const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    const paths = [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean);
    const img = paths.find((p) => /\.(jpe?g|png|webp|gif|bmp)$/i.test(p));
    if (img && (dropImage.handler || router.route.name === 'playlist')) {
      const c = await api.covers.fromPath(img);
      if (!c) return toast(tr('Image illisible'), { icon: 'warning' });
      if (dropImage.handler) return dropImage.handler(c);
      const pl = col.playlist(router.route.arg);
      if (pl) { col.updatePlaylist(pl, { cover: c }); toast(tr('Image de la playlist mise à jour'), { icon: 'check' }); }
      return;
    }
    const list = paths.length === 1 && paths.find((p) => /\.(csv|tsv|txt|json|m3u8?)$/i.test(p)); // liste de titres
    if (list) return importFile(list);
    if (paths.length) actions.addFolders(paths);
  });

  // ---- préchargement : survoler un titre en streaming prépare son flux ----
  let hoverTimer = 0, hoverId = '';
  document.addEventListener('pointerover', (e) => {
    const el = e.target.closest('[data-id]');
    const id = el?.dataset.id;
    if (!id || id === hoverId) return;
    hoverId = id;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => { if (id !== player.current?.id && isStream(lib.get(id))) api.stream.prefetch(id); }, 180);
  });
  // appui sur un titre : sa préparation part tout de suite, ~100 ms avant que le clic ne soit validé
  document.addEventListener('pointerdown', (e) => {
    const id = e.button === 0 && e.target.closest('[data-id]')?.dataset.id;
    if (id && id !== player.current?.id && isStream(lib.get(id))) { clearTimeout(hoverTimer); api.stream.prefetch(id); }
  }, true);

  // ---- contrôles de fenêtre (Windows / Linux) ----
  document.querySelectorAll('#winControls [data-win]').forEach((b) => b.addEventListener('click', () => api.window[b.dataset.win]()));
  $('#backBtn').onclick = () => router.goBack();
  router.on('change', () => { $('#backBtn').disabled = !router.back.length; });
}
