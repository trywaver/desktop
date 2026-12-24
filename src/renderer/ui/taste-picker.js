// Choix des goûts : genres, artistes préférés, et pour chaque genre « j'adore » ou « de temps en temps ». Le même
// composant sert à l'écran de bienvenue (shell/onboarding.js) et dans Réglages → Tes goûts (views/settings.js).
// Il ne dépend pas de l'appli (pas de ctx) : à l'accueil, elle n'est pas encore chargée. api : window.waver.
import { esc, coverUrl } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { icon } from './icons.js';
import { genreName, genreIds } from '../state/genres.js';

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const photos = new Map(); // clé → nom d'image (ou '' : sans photo), le temps de la session

export function createTastePicker({ api, genres = [], artists = [], suggestions = 24, onChange = () => {} }) {
  const chosen = new Map(genres.filter((g) => genreName(g.id)).map((g) => [g.id, g.level === 1 ? 1 : 2]));
  let fans = artists.map((a) => ({ name: a.name, id: a.id || '', image: a.image || '', photo: a.photo || '' }));
  const isFan = (a) => fans.some((f) => (f.id && a.id ? f.id === a.id : norm(f.name) === norm(a.name)));
  const changed = () => onChange(value());
  const value = () => ({ genres: [...chosen].map(([id, level]) => ({ id, level })), artists: fans.map((f) => ({ ...f, level: 2 })) });

  // ---- genres ----
  function mountGenres(box) {
    box.innerHTML = `<div class="pills tp-genres" role="group" aria-label="${tr('Genres')}">${genreIds().map((id) => `<button class="pill${chosen.has(id) ? ' on' : ''}" data-genre="${id}" aria-pressed="${chosen.has(id)}">${esc(genreName(id))}</button>`).join('')}</div>`;
    box.firstElementChild.addEventListener('click', (e) => {
      const b = e.target.closest('[data-genre]');
      if (!b) return;
      const id = b.dataset.genre, on = !chosen.has(id);
      if (on) chosen.set(id, 2); else chosen.delete(id);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
      changed();
    });
  }

  // ---- intensité ----
  function mountLevels(box) {
    const opt = (id, l, t) => `<button data-level="${l}" class="${chosen.get(id) === l ? 'on' : ''}" aria-pressed="${chosen.get(id) === l}">${t}</button>`;
    box.innerHTML = `<div class="tp-levels">${[...chosen.keys()].map((id) => `<div class="tp-level" data-genre="${id}"><b>${esc(genreName(id))}</b>
      <div class="seg" role="group" aria-label="${esc(genreName(id))}">${opt(id, 2, tr('J’adore'))}${opt(id, 1, tr('De temps en temps'))}</div></div>`).join('')}</div>`;
    box.firstElementChild.addEventListener('click', (e) => {
      const b = e.target.closest('[data-level]');
      if (!b) return;
      chosen.set(b.closest('[data-genre]').dataset.genre, +b.dataset.level);
      for (const x of b.parentElement.querySelectorAll('[data-level]')) { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); }
      changed();
    });
  }

  // ---- artistes ----
  // La grille : les artistes choisis, puis les références des genres cochés ; pendant une recherche, ses résultats. Une
  // tuile cliquée reste à sa place : la grille ne bouge pas sous la souris.
  let field = null, grid = null, list = [], query = '', seq = 0, timer = 0;
  const tile = (a, i) => `<button class="tp-artist${isFan(a) ? ' on' : ''}" data-artist="${i}" aria-pressed="${isFan(a)}" title="${esc(a.name)}">
      <span class="tp-face">${a.image ? `<img src="${esc(coverUrl(a.image, 160))}" alt="" decoding="async">` : `<i>${esc([...a.name][0] || '')}</i>`}<span class="tp-ok">${icon('check')}</span></span><b>${esc(a.name)}</b></button>`;
  const skeleton = () => Array.from({ length: 8 }, () => '<span class="tp-artist sk"><span class="tp-face"></span><span class="bar"></span></span>').join('');
  function paint(items) {
    list = items.map((a) => ({ ...a, image: a.image || photos.get(norm(a.name)) || '' }));
    if (grid?.isConnected !== false && grid) grid.innerHTML = list.length ? list.map(tile).join('') : `<p class="tp-none">${navigator.onLine ? tr('Aucun artiste trouvé.') : tr('Pas de connexion : tu pourras les ajouter plus tard dans Réglages.')}</p>`;
    loadPhotos(seq);
  }
  async function base() {
    const my = ++seq;
    const sug = await api.recommend.suggest([...chosen].sort((a, b) => b[1] - a[1]).map(([id]) => id)).catch(() => []);
    if (my !== seq) return;
    paint([...fans, ...(sug || []).filter((a) => !isFan(a)).slice(0, suggestions)]);
  }
  async function search() {
    const q = query.trim(), my = ++seq;
    if (q.length < 2) return base();
    const found = await api.catalog.artists(q).catch(() => null);
    if (my !== seq || !grid?.isConnected) return undefined;
    return paint((found || []).slice(0, 12).map((a) => ({ name: a.name, id: a.browseId || '', image: a.image || '' })));
  }
  // photos des artistes affichés, quatre à la fois ; la page lue ici servira ensuite au calcul des recommandations
  async function loadPhotos(my) {
    const todo = list.map((a, i) => ({ a, i })).filter(({ a }) => !a.image && photos.get(norm(a.name)) === undefined);
    let k = 0;
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (k < todo.length && my === seq && grid?.isConnected) {
        const { a, i } = todo[k++];
        const d = await api.catalog.artist(a.name, a.id).catch(() => null);
        const image = d?.avatar || d?.portrait || '';
        if (d) photos.set(norm(a.name), image);
        if (!image) continue;
        for (const f of fans) if (norm(f.name) === norm(a.name) && !f.image) f.image = image;
        if (my !== seq || list[i]?.name !== a.name) continue;
        list[i].image = image;
        const face = grid.children[i]?.querySelector('.tp-face'), im = new Image();
        im.alt = ''; im.decoding = 'async'; im.onload = () => { im.className = 'in'; face?.querySelector('i')?.remove(); };
        im.onerror = () => im.remove();
        im.src = coverUrl(image, 160);
        face?.prepend(im);
      }
    }));
  }
  function toggle(i) {
    const a = list[i];
    if (!a) return;
    if (isFan(a)) fans = fans.filter((f) => !(f.id && a.id ? f.id === a.id : norm(f.name) === norm(a.name)));
    else fans = [...fans, { name: a.name, id: a.id || '', image: a.image || '', photo: a.photo || '' }];
    const b = grid.children[i];
    b?.classList.toggle('on', isFan(a));
    b?.setAttribute('aria-pressed', isFan(a));
    changed();
  }
  function mountArtists(box) {
    box.innerHTML = `<label class="tp-search">${icon('searchLine')}<input type="text" placeholder="${tr('Chercher un artiste')}" aria-label="${tr('Chercher un artiste')}" spellcheck="false" autocomplete="off"></label>
      <div class="tp-artists" role="group" aria-label="${tr('Artistes')}">${skeleton()}</div>`;
    field = box.querySelector('input'); grid = box.querySelector('.tp-artists');
    query = '';
    field.addEventListener('input', () => { query = field.value; clearTimeout(timer); timer = setTimeout(search, 260); });
    // Entrée : le premier résultat est choisi, et la recherche s'efface, prête pour le suivant
    field.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Escape' && field.value) { e.preventDefault(); e.stopPropagation(); clear(); }
      if (e.key !== 'Enter' || !field.value.trim()) return;
      e.preventDefault(); e.stopPropagation();
      clearTimeout(timer);
      search().then(() => { if (list[0] && query.trim()) { if (!isFan(list[0])) toggle(0); clear(); } });
    });
    grid.addEventListener('click', (e) => { const b = e.target.closest('[data-artist]'); if (b) toggle(+b.dataset.artist); });
    base();
  }
  function clear() { query = field.value = ''; base(); }

  return {
    mountGenres, mountLevels, mountArtists, value,
    get genres() { return chosen.size; },
    get artists() { return fans.length; },
    get searching() { return !!query.trim(); },
  };
}
