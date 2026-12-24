// Actions de l'application partagées par les vues : menu d'un titre, playlists, dossiers…
import { $, esc, coverUrl, plural } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon } from '../ui/icons.js';
import { toast, openMenu, openMenuAt, openModal, closeModal, confirmBox } from '../ui/overlays.js';
import { albumKey, isStream } from '../state/library.js';
import { mosaic } from '../ui/media.js';
import { artistsOf, openArtist } from '../ui/artists.js';
import { recommend } from '../state/recommend.js';
import { canShare, shareTrack, sharePlaylist } from './links.js';

export function createActions() {
  const { api, lib, col, player, router } = ctx;

  async function addFolders(paths) {
    setStatus(tr('Analyse de la bibliothèque…'));
    const snap = await api.library.addFolders(paths);
    lib.setSnapshot(snap);
    setStatus('');
    const n = lib.localTracks.length;
    if (n) toast(tr('{n} sur cet ordinateur', { n: plural(n, 'titre', 'titres') }), { icon: 'folder' });
  }
  async function addFiles(paths) {
    setStatus(tr('Analyse de la bibliothèque…'));
    const snap = await api.library.addFiles(paths || []);
    lib.setSnapshot(snap);
    setStatus('');
    const n = lib.localTracks.length;
    if (n) toast(tr('{n} sur cet ordinateur', { n: plural(n, 'titre', 'titres') }), { icon: 'folder' });
  }
  // Retire des titres locaux de la bibliothèque (les fichiers restent sur le disque). `ask` : confirmation d'abord
  // (plusieurs titres d'un coup, « Tout sélectionner », touche Suppr)
  async function removeLocalTracks(ids, { ask = false } = {}) {
    if (!ids.length) return false;
    if (ask && !await confirmBox({
      title: ids.length > 1 ? tr('Retirer {n} de la bibliothèque ?', { n: plural(ids.length, 'titre', 'titres') }) : tr('Retirer ce titre de la bibliothèque ?'),
      body: tr('Les fichiers restent sur ton ordinateur : seul Waver les oublie.'), ok: tr('Retirer'), danger: true,
    })) return false;
    const snap = await api.library.removeLocal(ids);
    lib.setSnapshot(snap);
    toast(ids.length > 1 ? tr('{n} retirés de la bibliothèque', { n: plural(ids.length, 'titre', 'titres') }) : tr('Retiré de la bibliothèque'), { icon: 'check' });
    return true;
  }
  function setStatus(text) { $('#status').textContent = text; }

  function saveToLibrary(ids) {
    const list = ids.filter((id) => lib.isTransient(id)).map((id) => lib.get(id));
    if (list.length) api.library.saveTracks(list);
    return list.length;
  }

  async function download(tracks) {
    toast(tracks.length > 1 ? tr('Téléchargement de {n}…', { n: plural(tracks.length, 'titre', 'titres') }) : tr('Téléchargement…'), { icon: 'download' });
    const ids = await api.library.download(tracks);
    toast(ids.length ? tr('{n} hors ligne', { n: plural(ids.length, 'titre disponible', 'titres disponibles') }) : tr('Téléchargement impossible'), { icon: ids.length ? 'check' : 'warning' });
  }

  // ---- Créer / modifier une playlist (nom + image) ----
  function editPlaylist(pl, done) {
    let photo = pl?.cover || null;
    const fallback = pl ? col.playlistCovers({ ...pl, cover: null }) : [];
    const card = openModal(`<h2>${pl ? tr('Modifier la playlist') : tr('Nouvelle playlist')}</h2>
      <div class="pl-edit">
        <button class="pl-photo" id="plPhoto" data-label="${tr('Choisir une image')}" title="${tr('Choisir une image (ou glisse-la ici)')}"></button>
        <div class="pl-fields">
          <label class="field-label" for="plName">${tr('Nom')}</label>
          <input class="input" type="text" id="plName" value="${esc(pl?.name || '')}" placeholder="${esc(tr('Ma playlist'))}" maxlength="80">
          <div class="pl-photo-actions"><button class="text-btn" id="plPick">${icon('edit')}${tr('Choisir une image')}</button>
            <button class="text-btn" id="plClear">${icon('trash')}${tr('Retirer')}</button></div>
        </div>
      </div>
      <div class="modal-foot"><button class="btn ghost" data-m="no">${tr('Annuler')}</button><button class="btn primary" data-m="yes">${pl ? tr('Enregistrer') : tr('Créer')}</button></div>`,
    { onClose: () => { dropImage.handler = null; } });
    const box = $('#plPhoto'), input = $('#plName');
    const paint = () => {
      box.innerHTML = photo ? `<img src="${coverUrl(photo)}" alt="">` : mosaic(fallback, input.value.trim() || pl?.name || tr('Nouvelle playlist'));
      box.classList.toggle('has', !!(photo || fallback.length));
      $('#plClear').hidden = !photo;
    };
    paint();
    const pick = async () => { const c = await api.covers.pick(); if (c) { photo = c; paint(); } };
    box.onclick = pick;
    $('#plPick').onclick = pick;
    $('#plClear').onclick = () => { photo = null; paint(); };
    dropImage.handler = (c) => { photo = c; paint(); };
    input.focus(); input.select();
    const ok = () => { const name = input.value.trim(); closeModal(); done(name, photo); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
    // sans image, l'aperçu est le motif dérivé du nom : celui que la playlist affichera
    input.addEventListener('input', () => { if (!photo && !fallback.length) paint(); });
    card.onclick = (e) => {
      const m = e.target.closest('[data-m]')?.dataset.m;
      if (m === 'yes') ok(); else if (m === 'no') closeModal();
    };
  }
  const newPlaylist = (ids = [], open = !ids.length) => editPlaylist(null, (name, cover) => {
    const pl = col.createPlaylist(name, ids, cover);
    toast(tr('« {name} » créée', { name: pl.name }), { icon: 'check' });
    if (open) router.go('playlist', pl.id);
  });
  const renamePlaylist = (pl) => editPlaylist(pl, (name, cover) => col.updatePlaylist(pl, { name: name || pl.name, cover }));
  async function deletePlaylist(pl) {
    if (!await confirmBox({ title: tr('Supprimer « {name} » ?', { name: pl.name }), body: tr('Les titres restent dans ta bibliothèque, seule la playlist disparaît.'), ok: tr('Supprimer'), danger: true })) return;
    col.deletePlaylist(pl);
    if (router.is('playlist', pl.id)) router.go('home', null, { replace: true });
  }

  // ---- Playlist depuis un dossier / ajout d'un dossier ----
  async function playlistFromFolder() {
    const r = await api.library.pickFolderTracks();
    if (!r) return;
    if (!r.ids.length) { toast(tr('Aucun titre dans ce dossier')); return; }
    const pl = col.createPlaylist(r.name, r.ids, null);
    toast(tr('« {name} » créée', { name: pl.name }), { icon: 'check' });
    router.go('playlist', pl.id);
  }
  async function addFolderToPlaylist(pl) {
    const r = await api.library.pickFolderTracks();
    if (!r) return;
    if (!r.ids.length) { toast(tr('Aucun titre dans ce dossier')); return; }
    const n = col.addToPlaylist(pl, r.ids);
    toast(n ? tr('{n} à « {name} »', { n: plural(n, 'titre ajouté', 'titres ajoutés'), name: pl.name }) : tr('Déjà dans la playlist'));
  }
  // Menu du bouton « + » : playlist vide ou depuis un dossier
  function newPlaylistMenu(btn, e) {
    openMenuAt(btn, [
      { icon: 'plus', text: tr('Playlist vide'), run: () => newPlaylist() },
      { icon: 'folder', text: tr('Depuis un dossier…'), run: () => playlistFromFolder() },
    ], e);
  }

  // ---- Modifier les infos d'un titre local (pochette, titre, artiste) ----
  function editLocalTrack(t) {
    let photo = t.cover || null;
    const card = openModal(`<h2>${tr('Modifier les infos')}</h2>
      <div class="pl-edit">
        <button class="pl-photo" id="ltPhoto" data-label="${tr('Choisir une image')}" title="${tr('Choisir une image (ou glisse-la ici)')}"></button>
        <div class="pl-fields">
          <label class="field-label" for="ltTitle">${tr('Titre')}</label>
          <input class="input" type="text" id="ltTitle" value="${esc(t.title || '')}" maxlength="300">
          <label class="field-label" for="ltArtist">${tr('Artiste')}</label>
          <input class="input" type="text" id="ltArtist" value="${esc(t.artist || '')}" maxlength="300">
          <div class="pl-photo-actions"><button class="text-btn" id="ltPick">${icon('edit')}${tr('Choisir une image')}</button></div>
        </div>
      </div>
      <div class="modal-foot"><button class="btn ghost" data-m="no">${tr('Annuler')}</button><button class="btn primary" data-m="yes">${tr('Enregistrer')}</button></div>`,
    { onClose: () => { dropImage.handler = null; } });
    const box = $('#ltPhoto'), title = $('#ltTitle');
    const paint = () => { box.innerHTML = photo ? `<img src="${coverUrl(photo)}" alt="">` : mosaic([], title.value.trim() || t.title || ''); box.classList.add('has'); };
    paint();
    const pick = async () => { const c = await api.covers.pick(); if (c) { photo = c; paint(); } };
    box.onclick = pick;
    $('#ltPick').onclick = pick;
    dropImage.handler = (c) => { photo = c; paint(); };
    title.focus(); title.select();
    const ok = async () => {
      const patch = { title: title.value.trim(), artist: $('#ltArtist').value.trim(), cover: photo || '' };
      closeModal();
      await api.library.setLocalMeta(t.id, patch);
      toast(tr('Infos mises à jour'), { icon: 'check' });
    };
    card.onclick = (e) => {
      const m = e.target.closest('[data-m]')?.dataset.m;
      if (m === 'yes') ok(); else if (m === 'no') closeModal();
    };
  }

  // ---- Menu contextuel d'un ou plusieurs titres ----
  function trackMenu(e, ids, opts = {}) {
    if (!ids.length) return;
    const t = lib.get(ids[0]);
    const many = ids.length > 1;
    const liked = !many && col.isLiked(t.id);
    const items = [
      { icon: 'play', text: many ? tr('Lire {n}', { n: plural(ids.length, 'titre', 'titres') }) : tr('Lire'), run: () => player.playList(ids) },
      { icon: 'next', text: tr('Lire ensuite'), run: () => { player.playNext(ids); toast(tr('Lu juste après'), { icon: 'next' }); } },
      { icon: 'queue', text: tr('Ajouter à la file'), run: () => { player.enqueue(ids); toast(tr('Ajouté à la file'), { icon: 'queue' }); } },
      { icon: liked ? 'heartFill' : 'heart', text: liked ? tr('Retirer des coups de cœur') : tr('Ajouter aux coups de cœur'), run: () => ids.forEach((id) => col.toggleLike(id, many ? true : undefined)) },
      '-', { label: tr('Ajouter à une playlist') },
      // les dix dernières créées : l'ordre de la liste est celui choisi dans la barre de gauche
      ...col.playlists.filter((p) => p.id !== opts.playlistId).reverse().sort((a, b) => b.created - a.created).slice(0, 10).map((p) => ({
        icon: 'list', text: p.name, run: () => { const n = col.addToPlaylist(p, ids); toast(n ? tr('{n} à « {name} »', { n: plural(n, 'titre ajouté', 'titres ajoutés'), name: p.name }) : tr('Déjà dans la playlist')); },
      })),
      { icon: 'plus', text: tr('Nouvelle playlist…'), run: () => newPlaylist(ids, false) },
    ];
    if (opts.playlistId) {
      const pl = col.playlist(opts.playlistId);
      items.push({ icon: 'trash', text: tr('Retirer de cette playlist'), run: () => col.removeFromPlaylist(pl, ids) });
    }
    if (!many && t) {
      items.push('-');
      // album : celui de la bibliothèque, sinon sa page en ligne ; artistes : toujours (un par artiste)
      if (!lib.isTransient(t.id) && lib.albumByKey.has(albumKey(t))) items.push({ icon: 'disc', text: tr('Aller à l’album'), run: () => router.go('album', albumKey(t)) });
      else if (t.albumId) items.push({ icon: 'disc', text: tr('Aller à l’album'), run: () => router.go('release', t.albumId) });
      const artists = artistsOf(t).slice(0, 4);
      if (artists.length === 1) items.push({ icon: 'user', text: tr('Aller à l’artiste'), run: () => openArtist(artists[0].name, artists[0].id) });
      else for (const a of artists) items.push({ icon: 'user', text: tr('Aller à {name}', { name: a.name }), run: () => openArtist(a.name, a.id) });
      if (!isStream(t)) {
        items.push({ icon: 'edit', text: tr('Modifier les infos'), run: () => editLocalTrack(t) });
        items.push({ icon: 'folder', text: tr('Afficher dans le dossier'), run: () => api.library.showInFolder(t.id) });
      }
    }
    if (!many && canShare(t)) items.push('-', { icon: 'share', text: tr('Partager'), run: () => shareTrack(t) });
    const streams = ids.map((id) => lib.get(id)).filter(isStream);
    if (streams.length) {
      const unsaved = streams.filter((x) => lib.isTransient(x.id));
      const saved = streams.filter((x) => !lib.isTransient(x.id));
      items.push('-');
      if (unsaved.length) items.push({ icon: 'plus', text: tr('Ajouter à ma bibliothèque'), run: () => { saveToLibrary(unsaved.map((x) => x.id)); toast(tr('Ajouté à ta bibliothèque'), { icon: 'check' }); } });
      items.push({ icon: 'download', text: tr('Télécharger pour l’écoute hors ligne'), run: () => download(streams) });
      if (!many && streams[0].url) items.push({ icon: 'globe', text: tr('Ouvrir la source'), run: () => window.open(streams[0].url) });
      if (saved.length) items.push({ icon: 'trash', text: tr('Retirer de ma bibliothèque'), danger: true, run: () => api.library.removeTracks(saved.map((x) => x.id)) });
    }
    const locals = ids.map((id) => lib.get(id)).filter((x) => x && !isStream(x));
    if (locals.length) items.push('-', { icon: 'trash', text: tr('Retirer de la bibliothèque'), danger: true, run: () => removeLocalTracks(locals.map((x) => x.id), { ask: locals.length > 1 }) });
    // « Pas intéressé » : ce titre, ou tout son artiste, ne sera plus proposé (accueil, suggestions, mix)
    if (!many && t) {
      const a = artistsOf(t)[0]?.name;
      items.push('-', { icon: 'close', text: tr('Pas intéressé par ce titre'), run: () => recommend.dislike(t, false).then(() => toast(tr('Ce titre ne te sera plus proposé'))) });
      if (a) items.push({ icon: 'close', text: tr('Pas intéressé par {name}', { name: a }), run: () => recommend.dislike(t, true).then(() => toast(tr('{name} ne te sera plus proposé', { name: a }))) });
    }
    if (opts.extra?.length) items.push('-', ...opts.extra);
    openMenu(e, items);
  }

  function playlistMenu(e, pl) {
    openMenu(e, [
      { icon: 'play', text: tr('Lire'), run: () => player.playList(pl.ids, 0, { type: 'playlist', id: pl.id, label: pl.name }) },
      { icon: 'shuffle', text: tr('Lecture aléatoire'), run: () => shuffleList(pl.ids, { type: 'playlist', id: pl.id, label: pl.name }) },
      '-',
      { icon: 'edit', text: tr('Modifier'), run: () => renamePlaylist(pl) },
      { icon: 'folder', text: tr('Ajouter un dossier…'), run: () => addFolderToPlaylist(pl) },
      { icon: 'share', text: tr('Partager'), run: () => sharePlaylist(pl) },
      { icon: 'trash', text: tr('Supprimer'), danger: true, run: () => deletePlaylist(pl) },
    ]);
  }

  function shuffleList(ids, context = null) {
    const list = ids.filter(lib.has);
    if (!list.length) return;
    if (!player.shuffle) player.toggleShuffle();
    player.playList(list, Math.floor(Math.random() * list.length), context);
  }

  return { addFolders, addFiles, removeLocalTracks, setStatus, saveToLibrary, download, editPlaylist, newPlaylist, newPlaylistMenu, playlistFromFolder, addFolderToPlaylist, editLocalTrack, renamePlaylist, deletePlaylist, trackMenu, playlistMenu, shuffleList };
}

// Image déposée pendant l'édition d'une playlist
export const dropImage = { handler: null };
