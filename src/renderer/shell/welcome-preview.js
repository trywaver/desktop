// La miniature de Waver sur l'écran de bienvenue (shell/onboarding.js) : l'accueil de l'appli, en direct.
// Ce n'est pas une image : le même cadre, les mêmes classes et les mêmes mesures que la vraie interface
// (styles/shell.css, views.css), posés dans un calque de la taille de la fenêtre puis réduit. Elle parle la langue
// choisie, porte le pseudo, la photo et le thème, et reçoit la playlist importée. Quand on entre dans Waver, le calque
// est simplement ramené à sa taille : il tombe exactement sur l'appli qui vient de se charger derrière.
// Pas d'identifiants ni de data-route ici : rien ne doit être pris pour la vraie interface.
import { tr } from '../core/i18n.js';
import { esc, greeting, coverUrl, plural } from '../core/dom.js';
import { icon, waverMark } from '../ui/icons.js';
import { fluidArt } from '../ui/fluid-art.js';
import { dominantColor, glow } from '../core/color.js';

const OUT = 'cubic-bezier(.23, 1, .32, 1)', MOVE = 'cubic-bezier(.77, 0, .175, 1)'; // --ease-out, --ease-in-out
const item = (off, on = '', cls = '') => `<span class="nav-item${cls}">${on ? icon(off, 'off') + icon(on, 'on') : icon(off)}</span>`;
const tool = (name, cls = '') => `<span class="icon-btn${cls}">${icon(name)}</span>`;
const pic = (c, size) => `<img src="${esc(coverUrl(c, size))}" alt="" decoding="async">`;
/** mosaïque de 4 pochettes, une seule s'il n'y en a pas assez */
export const coverMosaic = (covers, size = 160) => (covers.length >= 4
  ? `<span class="mosaic">${covers.slice(0, 4).map((c) => pic(c, size)).join('')}</span>` : covers[0] ? pic(covers[0], size) : '');

export function createPreview({ still }) {
  const el = document.createElement('div');
  el.className = 'ob-app';
  el.inert = true;
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = `
    <div class="sidebar">
      <div class="rail-top">${item('arrowL', '', ' dim')}<span class="rail-brand">${waverMark({ size: 24, tile: true })}</span></div>
      <div class="nav">${item('searchLine', 'search')}${item('homeLine', 'home', ' active')}${item('gridLine', 'grid')}${item('libraryLine', 'library')}</div>
      <div class="nav">${item('heart', 'heartFill')}${item('clockLine', 'clock')}${item('folderLine', 'folder')}</div>
      <div class="nav-section">${item('plus')}<div class="playlists" data-p="rail"></div></div>
      <div class="nav foot">${item('importLine', 'import')}${item('soundLine', 'sound')}<span class="nav-item"><span class="avatar" data-p="face"></span></span></div>
    </div>
    <div class="topbar">
      <div class="tb-left"><div class="transport">${tool('shuffle', ' oa-960')}${tool('prev', ' dim')}${tool('play', ' play-btn')}${tool('next', ' dim')}${tool('repeat', ' oa-960')}</div></div>
      <div class="lcd"><span class="lcd-cover"></span><div class="lcd-body"><div class="lcd-idle">${waverMark({ size: 30 })}</div></div></div>
      <div class="tb-right">${tool('vol')}${tool('sliders')}${tool('cast', ' oa-1180')}${tool('lyrics')}${tool('queue')}${tool('mini', ' oa-1180')}</div>
    </div>
    <div class="main"><div class="view">
      <div class="page-head"><div><div class="type-page" data-p="hello"></div><p class="page-sub" data-p="sub"></p></div></div>
      <section><div class="section-head"><h2 class="type-section" data-p="mine"></h2></div><div class="shelf fshelf" data-p="posters"></div></section>
      <section><div class="section-head"><h2 class="type-section" data-p="recent"></h2></div><div class="shelf" data-p="tracks"></div></section>
    </div></div>`;
  const at = (k) => el.querySelector(`[data-p="${k}"]`);
  const who = { pseudo: '', avatar: '' };
  const lists = []; // playlists importées, la dernière en tête : { key, name, covers, count, tint }
  let localCount = 0, picked = false; // picked : la première sélection de Waver est affichée

  // une rangée de vrais titres (première sélection, playlist importée), posée en vague
  function paintTracks(tracks, delay = 0) {
    at('tracks').innerHTML = tracks.map((t) => `<div class="card"><div class="card-art">${pic(t.cover, 320)}</div><div class="card-title">${esc(t.title)}</div><div class="card-sub">${esc(t.artist || '')}</div></div>`).join('');
    // de moins en moins espacés
    [...at('tracks').children].forEach((x, i) => x.animate([{ opacity: 0, transform: still() ? 'none' : 'translateY(14px)' }, { opacity: 1, transform: 'none' }],
      { duration: 480, delay: delay + 180 * (1 - 0.75 ** i), easing: OUT, fill: 'backwards' }));
  }

  const poster = (k, seed, title) => `<div class="fcard poster" data-k="${seed}"><div class="fcard-art">${fluidArt(k, seed, title)}</div></div>`;
  const listCard = (p) => `<div class="fcard toned" data-k="${p.key}"${p.tint ? ` style="--fc:${p.tint}"` : ''}><div class="fcard-art">${coverMosaic(p.covers, 320)}</div>
    <div class="fcard-foot"><b class="fcard-title">${esc(p.name)}</b><span class="fcard-sub">${plural(p.count, 'titre', 'titres')}</span></div></div>`;
  const posters = () => [
    ...lists.map(listCard),
    poster(6, 'liked', tr('Coups de cœur')),
    ...(localCount ? [poster(4, 'local', tr('Sur cet ordinateur'))] : []),
    poster(0, 'mix-1', tr('Pop')), poster(5, 'mix-4', tr('Électro')), poster(2, 'mix-3', tr('Rock')), poster(7, 'mix-6', tr('Chill')),
  ].slice(0, 6).join('');

  // une nouvelle affiche arrive : elle se pose, les autres glissent d'un cran depuis leur place
  function paintPosters(animate) {
    const box = at('posters');
    const from = new Map([...box.children].map((c) => [c.dataset.k, c.offsetLeft]));
    box.innerHTML = posters();
    if (!animate) return;
    for (const c of box.children) {
      const x = from.get(c.dataset.k), fresh = x === undefined;
      if (fresh) c.animate([{ opacity: 0, transform: still() ? 'none' : 'scale(.94)' }, { opacity: 1, transform: 'none' }], { duration: 620, easing: OUT });
      else if (!still() && x !== c.offsetLeft) c.animate([{ transform: `translateX(${x - c.offsetLeft}px)` }, { transform: 'none' }], { duration: 620, easing: MOVE });
    }
  }
  const blank = '<div class="card sk"><div class="card-art"></div><div class="bar"></div><div class="bar short"></div></div>';
  const helloText = () => (who.pseudo ? tr('{greeting}, {name}', { greeting: greeting(), name: who.pseudo }) : greeting());

  return {
    el,
    /** tous les textes, dans la langue en cours */
    texts(animate = false) {
      at('hello').textContent = helloText();
      at('sub').textContent = tr('Ta musique, tes rubriques, et ce qui sort en ce moment.');
      at('mine').textContent = tr('Tes playlists sur mesure');
      at('recent').textContent = picked ? tr('Pour toi') : tr('Ajouts récents');
      paintPosters(false);
      if (!at('tracks').children.length) at('tracks').innerHTML = blank.repeat(6);
      if (animate) for (const k of ['hello', 'sub', 'mine', 'posters', 'recent']) at(k).animate({ opacity: [0, 1] }, { duration: 320, easing: 'ease-out' });
    },
    /** pseudo et photo : la salutation et l'avatar du rail */
    who(next) {
      Object.assign(who, next);
      at('hello').textContent = helloText();
      const f = at('face');
      f.classList.toggle('photo', !!who.avatar);
      f.innerHTML = who.avatar ? pic(who.avatar, 80) : who.pseudo ? esc([...who.pseudo][0]) : waverMark({ size: 14 });
    },
    /** import en cours : les cases vides d'« Ajouts récents » scintillent */
    busy(on) { el.classList.toggle('busy', on); },
    /** playlist importée : une affiche, une vignette dans le rail et ses premiers titres */
    async addPlaylist({ name, covers, count, tracks }) {
      const c = covers[0] && await dominantColor(coverUrl(covers[0], 80)).catch(() => null);
      lists.unshift({ key: `pl-${lists.length}`, name, covers, count, tint: c ? glow(c, { light: 0.3, maxSat: 0.6 }) : '' });
      paintPosters(true);
      at('rail').innerHTML = lists.map((p) => `<span class="nav-item pl"><span class="pl-thumb">${coverMosaic(p.covers, 80)}</span></span>`).join('');
      at('rail').firstElementChild.animate([{ opacity: 0, transform: still() ? 'none' : 'translateY(-10px)' }, { opacity: 1, transform: 'none' }], { duration: 380, easing: OUT });
      const shown = tracks.filter((t) => t.cover).slice(0, 6);
      if (shown.length < 3) return;
      picked = false;
      at('recent').textContent = tr('Ajouts récents');
      paintTracks(shown, 120); // l'affiche d'abord, puis ses titres
    },
    /** première sélection calculée par Waver d'après les goûts choisis */
    picks(tracks) {
      const shown = tracks.filter((t) => t.cover).slice(0, 6);
      if (shown.length < 3 || lists.length) return; // une playlist importée garde la place
      picked = true;
      at('recent').textContent = tr('Pour toi');
      paintTracks(shown);
    },
    /** dossiers de l'ordinateur : la collection « Sur cet ordinateur » */
    local(n) { const first = n && !localCount; localCount = n; paintPosters(!!first); },
  };
}
