// Ctrl+K : tout faire au clavier. Une seule ligne de recherche pour les pages, les actions, les réglages, les playlists,
// les titres et les artistes de la bibliothèque ; ce qui n'est pas trouvé se cherche en ligne.
// Entrée : l'action principale (lancer une playlist ou un titre, ouvrir une page) ; Ctrl+Entrée : l'autre (ouvrir la
// playlist, lire l'album).
import { $, esc, norm, plural, THUMB } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon } from '../ui/icons.js';
import { art, mosaic } from '../ui/media.js';
import { closeModal, openModal, toast } from '../ui/overlays.js';
import { openArtist } from '../ui/artists.js';
import { THEMES } from '../state/settings.js';
import { settingsPanes } from '../views/settings.js';
import { transitions } from '../views/sound.js';
import { recapOpen } from '../state/recap.js';
import { canShare, shareTrack } from './links.js';

const SHOWN = 9;
const TR_WORDS = { off: 'aucune none', gapless: 'gapless silence coupure', crossfade: 'crossfade fondu enchaine', dj: 'dj automix tempo rythme' };

/** stage, panel, mini, lyrics : les morceaux de l'interface que les actions pilotent */
export function initPalette({ stage, panel, mini, lyrics }) {
  const { player, router, col, lib, actions, settings, api } = ctx;
  let open = false;

  const item = (text, ic, run, o = {}) => ({ text, icon: ic, run, kind: tr('Action'), ...o });
  const page = (text, ic, name, words = '', arg = null) => item(text, ic, () => router.go(name, arg), { kind: tr('Page'), words });

  function commands() {
    const t = player.current, theme = settings.get('theme'), list = [];
    const add = (...x) => list.push(item(...x));
    if (t) {
      add(player.playing ? tr('Pause') : tr('Lire'), player.playing ? 'pause' : 'play', () => player.toggle(), { words: 'play pause lecture stop', sub: t.title, start: true });
      add(tr('Titre suivant'), 'next', () => player.next(), { words: 'next skip passer' });
      add(tr('Titre précédent'), 'prev', () => player.prev(), { words: 'previous' });
      add(col.isLiked(t.id) ? tr('Retirer des coups de cœur') : tr('Ajouter aux coups de cœur'), col.isLiked(t.id) ? 'heartFill' : 'heart', () => col.toggleLike(t.id), { words: 'like aimer favori', sub: t.title, start: true });
      add(tr('Partager les paroles'), 'lyrics', () => stage.shareLyrics(), { words: 'image carte share lyrics instagram discord', start: lyrics.ready });
      if (canShare(t)) add(tr('Partager le titre'), 'share', () => shareTrack(t), { words: 'lien link share copier discord', sub: t.title });
      add(stage.isOpen() ? tr('Quitter le plein écran') : tr('Plein écran'), 'expand', () => stage.toggle(), { words: 'fullscreen' });
    }
    add(tr('Aléatoire'), 'shuffle', () => player.toggleShuffle(), { words: 'shuffle melanger', state: player.shuffle });
    add(tr('Répétition'), 'repeat', () => player.cycleRepeat(), { words: 'repeat boucle loop' });
    add(tr('Couper le son'), 'mute', () => player.toggleMute(), { words: 'mute muet', state: !!player.engine.muted });
    add(tr('Paroles'), 'lyrics', () => (stage.isOpen() ? stage.toggleLyrics() : panel.toggle('lyrics')), { words: 'lyrics' });
    add(tr('File d’attente'), 'queue', () => { if (stage.isOpen()) stage.close(); panel.toggle('queue'); }, { words: 'queue suivants' });
    add(stage.isFull() ? tr('Afficher la barre des tâches') : tr('Masquer la barre des tâches'), 'monitor', () => stage.toggleFull(), { words: 'taskbar plein ecran f11 fullscreen' });
    add(tr('Mini-lecteur'), 'mini', () => mini.toggle(), { words: 'mini player' });
    add(tr('Nouvelle playlist'), 'plus', () => actions.newPlaylist(), { words: 'creer create playlist' });
    add(tr('Ajouter un dossier'), 'folder', () => actions.addFolders(), { words: 'musique fichiers files import' });
    for (const [k, name] of Object.entries(THEMES)) if (k !== theme) add(tr('Thème {name}', { name: tr(name) }), 'palette', () => settings.set('theme', k), { words: 'theme couleur sombre clair dark light white concrete bleu nuit blue navy', start: true });
    // mêmes noms et mêmes choix que la page Son
    for (const [k, name] of transitions()) add(`${tr('Transition')} · ${name}`, 'disc', () => { player.setAudio({ transition: k }); toast(`${tr('Transition')} · ${name}`, { icon: 'check' }); }, { kind: tr('Son'), words: `enchainement ${TR_WORDS[k]}`, ...(player.cfg.transition === k ? { state: true } : {}) });
    const sound = (key, text, words) => add(text, 'sound', () => toast(`${text} · ${player.toggleAudio(key) ? tr('activé') : tr('désactivé')}`, { icon: 'check' }), { kind: tr('Son'), words, state: player.audioOn(key) });
    sound('normalize', tr('Normalisation du volume'), 'egaliseur volume normalization');
    sound('limiter', tr('Protection anti-saturation'), 'limiteur limiter clipping 200');
    sound('enhancer', tr('Rehausseur'), 'enhancer clarte');
    sound('softPause', tr('Fondu à la pause'), 'douceur fade');
    sound('autoplay', tr('Lecture automatique'), 'autoplay radio');
    add(tr('Quitter Waver'), 'close', () => api.app.quit?.(), { words: 'quit fermer exit' });

    list.push(
      page(tr('Accueil'), 'home', 'home', 'home'), page(tr('Rechercher'), 'search', 'search', 'search'), page(tr('Explorer'), 'grid', 'explore', 'explore tendances'),
      page(tr('Bibliothèque'), 'library', 'library', 'library titres'), page(tr('Albums'), 'disc', 'library', 'albums bibliotheque', 'albums'), page(tr('Artistes'), 'user', 'library', 'artists bibliotheque', 'artists'),
      page(tr('Coups de cœur'), 'heart', 'liked', 'liked favoris'), page(tr('Tes indispensables'), 'sparkle', 'essentials', 'top'), page(tr('Aimés mais oubliés'), 'heart', 'forgotten', 'oublies forgotten'), page(tr('Historique'), 'clock', 'recent', 'history recents'),
      page(tr('Statistiques d’écoute'), 'waveform', 'stats', 'stats top artistes titres semaine listening'),
      page(tr('Sur cet ordinateur'), 'folder', 'local', 'local fichiers'), page(tr('Importer'), 'import', 'import', 'spotify deezer apple youtube'), page(tr('Son'), 'sound', 'sound', 'egaliseur equalizer basses'),
      page(tr('Logos d’artistes'), 'sparkle', 'wordmarks', 'wordmark'),
    );
    if (recapOpen()) list.push({ ...page(tr('Bilan du mois'), 'sparkle', 'recap', 'wrapped recap stats ecoute'), start: true });
    for (const p of settingsPanes()) list.push(item(p.name, p.icon, () => router.go('settings', p.id), { kind: tr('Réglages'), words: `reglages settings ${p.sub}` }));
    return list;
  }

  // 3 : le texte commence par la saisie ; 2 : chaque mot saisi commence un de ses mots ; 1,6 : un de ses synonymes (ou
  // l'artiste, l'album) ; 1 : tout est là quelque part ; 0 : non
  function score(text, words, q, terms) {
    const a = norm(text), all = `${a} ${norm(words || '')}`;
    if (!terms.every((t) => all.includes(t))) return 0;
    if (a.startsWith(q)) return 3;
    const begins = (s) => { const parts = s.split(/[\s'’(-]+/); return terms.every((t) => parts.some((p) => p.startsWith(t))); };
    return begins(a) ? 2 : begins(all) ? 1.6 : a.includes(q) ? 1.5 : 1;
  }

  const playlistItem = (p) => ({
    text: p.name, sub: plural(p.ids.length, 'titre', 'titres'), kind: tr('Playlist'), art: mosaic(col.playlistCovers(p), p.name, THUMB),
    run: () => (p.ids.length ? player.playList(p.ids, 0, { type: 'playlist', id: p.id, label: p.name }) : router.go('playlist', p.id)),
    alt: () => router.go('playlist', p.id), altText: tr('ouvrir'),
  });

  function results(raw) {
    const q = norm(raw).trim(), terms = q.split(/\s+/).filter(Boolean);
    const cmds = commands();
    if (!q) {
      const lists = [...col.playlists].sort((a, b) => b.updated - a.updated).slice(0, 4).map(playlistItem);
      return [...cmds.filter((c) => c.start), ...lists, ...cmds.filter((c) => ['liked', 'sound'].some((n) => c.kind === tr('Page') && c.text === (n === 'liked' ? tr('Coups de cœur') : tr('Son'))))].slice(0, SHOWN);
    }
    const out = [];
    const put = (it, s) => { if (s) out.push({ ...it, s }); };
    const vol = /^vol(?:ume)?\s*(\d{1,3})\s*%?$/.exec(q);
    if (vol) { const v = Math.min(100, +vol[1]); put(item(tr('Volume à {n} %', { n: v }), 'vol', () => player.setVolume(v / 100)), 9); }
    for (const c of cmds) put(c, score(c.text, c.words, q, terms) * 1.1);
    for (const p of col.playlists) put(playlistItem(p), score(p.name, 'playlist', q, terms) * 1.08);
    const hit = lib.search(q);
    for (const a of hit.artists.slice(0, 6)) put({ text: a.name, sub: plural(a.ids.length, 'titre', 'titres'), kind: tr('Artiste'), round: true, art: art(a.cover, { name: a.name, round: true, size: THUMB }), run: () => openArtist(a.name), alt: () => player.playList(a.ids, 0, { type: 'artist', id: a.name, label: a.name }), altText: tr('lire') }, score(a.name, '', q, terms) * 1.05);
    const ids = hit.tracks.slice(0, 200);
    ids.map(lib.get).map((t, i) => [t, i, score(t.title, `${t.artist} ${t.album}`, q, terms)]).sort((a, b) => b[2] - a[2]).slice(0, 6).forEach(([t, i, s]) => put({
      text: t.title, sub: t.artist, kind: tr('Titre'), art: art(t.cover, { name: t.title, size: THUMB }),
      run: () => player.playList(ids, i, { type: 'search', label: `« ${raw.trim()} »` }), alt: () => player.playNext([t.id]), altText: tr('lire ensuite'),
    }, s));
    for (const al of hit.albums.slice(0, 5)) put({ text: al.name, sub: al.artist, kind: tr('Album'), art: art(al.cover, { name: al.name, size: THUMB }), run: () => router.go('album', al.key), alt: () => player.playList(al.ids, 0, { type: 'album', id: al.key, label: al.name }), altText: tr('lire') }, score(al.name, al.artist, q, terms) * 0.98);
    const online = item(tr('Chercher « {q} » en ligne', { q: raw.trim() }), 'globe', () => actions.search(raw.trim()), { kind: tr('Recherche') });
    const best = out.sort((a, b) => b.s - a.s).slice(0, SHOWN - 1);
    // rien ne commence comme la saisie : c'est sans doute un titre à trouver, la recherche passe devant
    return !best.length || best[0].s < 1.5 ? [online, ...best] : [...best, online];
  }

  function show() {
    if (open) return closeModal();
    let list = [], at = 0, last = null;
    const card = openModal(`<div class="ck-in">${icon('search')}<input type="text" id="ckInput" placeholder="${tr('Une page, une action, un titre…')}" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="ckList" aria-label="${tr('Que veux-tu faire ?')}"></div>
      <div class="ck-list" id="ckList" role="listbox"></div>
      <div class="ck-foot"><span><kbd>↑</kbd><kbd>↓</kbd>${tr('choisir')}</span><span><kbd>${tr('Entrée')}</kbd>${tr('valider')}</span><span class="ck-alt" hidden><kbd>Ctrl</kbd><kbd>${tr('Entrée')}</kbd><em></em></span></div>`,
    { cls: 'cmdk', onClose: () => { open = false; last?.focus?.({ preventScroll: true }); } });
    last = document.activeElement;
    open = true;
    const input = $('#ckInput', card), box = $('#ckList', card), altHint = $('.ck-alt', card);
    const mark = () => {
      [...box.children].forEach((b, i) => { b.classList.toggle('on', i === at); b.setAttribute('aria-selected', i === at); });
      const cur = box.children[at];
      cur?.scrollIntoView({ block: 'nearest' });
      input.setAttribute('aria-activedescendant', cur?.id || '');
      altHint.hidden = !list[at]?.alt;
      if (list[at]?.alt) $('em', altHint).textContent = list[at].altText;
    };
    const draw = () => {
      list = results(input.value); at = 0;
      box.innerHTML = list.map((x, i) => `<button class="ck-row" role="option" tabindex="-1" id="ck-${i}" data-ck="${i}">
        ${x.art ? `<span class="ck-art${x.round ? ' round' : ''}">${x.art}</span>` : `<span class="ck-ico">${icon(x.icon)}</span>`}
        <span class="ck-t"><b>${esc(x.text)}</b>${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</span>
        ${x.state != null ? `<span class="ck-state${x.state ? ' on' : ''}">${x.state ? tr('activé') : tr('désactivé')}</span>` : ''}<span class="ck-kind">${esc(x.kind)}</span></button>`).join('');
      mark();
    };
    const go = (i, alt) => {
      const x = list[i], run = alt && x?.alt ? x.alt : x?.run;
      if (!run) return;
      last = null;
      closeModal();
      run();
    };
    input.addEventListener('input', draw);
    input.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey) ? 1 : e.key === 'ArrowUp' || e.key === 'Tab' ? -1 : 0;
      if (step) { e.preventDefault(); if (list.length) { at = (at + step + list.length) % list.length; mark(); } } else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); go(at, e.ctrlKey || e.metaKey); }
    });
    // la souris ne choisit une ligne que si elle bouge vraiment (pas quand la liste change sous elle)
    box.addEventListener('mousemove', (e) => {
      const b = e.target.closest('[data-ck]');
      if (b && +b.dataset.ck !== at && (e.movementX || e.movementY)) { at = +b.dataset.ck; mark(); }
    });
    box.addEventListener('click', (e) => { const b = e.target.closest('[data-ck]'); if (b) go(+b.dataset.ck, e.ctrlKey || e.metaKey); });
    draw();
    input.focus();
    return undefined;
  }
  return { show, isOpen: () => open };
}
