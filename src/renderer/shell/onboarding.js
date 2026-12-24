// Bienvenue : l'écran du premier lancement. Langue, pseudo et photo, genres, artistes préférés, intensité, thème,
// playlists, puis Waver s'ouvre. Les goûts sont facultatifs et se changent dans Réglages → Tes goûts ; dès qu'ils sont
// donnés, Waver calcule une première sélection (main/catalog/recommend-service.js), qui apparaît dans la miniature.
// Il s'affiche par-dessus la fenêtre AVANT le chargement du reste de l'interface (voir boot.js) : la langue
// choisie vaut donc pour tous les textes de l'appli, même ceux calculés au chargement des modules.
//
// À gauche, le formulaire ; à droite, Waver en miniature et en direct (shell/welcome-preview.js). Un seul grand
// mouvement par étape : la « caméra » se rapproche de ce qu'on est en train de régler (styles/onboarding.css,
// data-step). À la fin, la miniature grandit jusqu'à remplir la fenêtre : c'est l'appli.
// Rien ne bloque jamais la saisie : on peut cliquer ou taper pendant n'importe quelle animation.
//
// Une playlist importée ici est reprise par l'appli à son démarrage (shell/first-import.js) ; un import en cours
// n'empêche pas d'entrer. Revoir cet écran : Réglages → Général → « Revoir l'écran de bienvenue ».
import { settings, defaultRows, isDefaultRows } from '../state/settings.js';
import { tr, tIn, LANGS, getLang, setLang } from '../core/i18n.js';
import { esc, coverUrl, plural } from '../core/dom.js';
import { icon, waverMark } from '../ui/icons.js';
import { themeCards, markTheme } from '../ui/theme-cards.js';
import { createPreview, coverMosaic } from './welcome-preview.js';
import { importPlaylist } from './first-import.js';
import { createTastePicker } from '../ui/taste-picker.js';

const STEPS = ['lang', 'you', 'genres', 'artists', 'levels', 'theme', 'import'];
const PSEUDO_MAX = 24;
const ZOOM_MS = 900; // = la durée du dernier mouvement (styles/onboarding.css : .ob.enter-app .ob-app)
const cleanPseudo = (v) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, PSEUDO_MAX);
// services dont les playlists se lisent depuis un lien (mêmes adresses que main/providers/import/link-import.js)
const SERVICES = [
  ['Apple Music', /music\.apple\.com/i], ['Spotify', /open\.spotify\.com/i], ['YouTube', /youtube\.com|youtu\.be/i],
  ['Deezer', /deezer\.com/i], ['SoundCloud', /soundcloud\.com/i],
];
const isLink = (v) => /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(v);

export function runOnboarding() {
  const choice = {
    lang: getLang(),
    pseudo: cleanPseudo(settings.get('pseudo')),
    avatar: settings.get('avatar') || '',
  };
  const still = () => !!settings.get('reduceMotion') || matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (still()) document.body.classList.add('reduce-motion');

  let step = 0, langPicked = !!settings.get('lang'), leaving = false, link = '';
  let tastes = createTastePicker({ api: window.waver, onChange: () => chrome() }), tastesSent = '[]';
  const jobs = []; // imports lancés ici, le dernier en tête : { state: busy | done | error, el, … }
  const importing = () => jobs.some((j) => j.state === 'busy');

  const el = document.createElement('div');
  el.className = 'ob intro';
  el.id = 'onboard';
  el.innerHTML = `
    <div class="ob-bar">
      <div class="ob-brand"><span class="ob-mark">${waverMark({ size: 32 })}</span><b>Waver</b></div>
      <div class="ob-steps" aria-hidden="true">${'<i></i>'.repeat(STEPS.length)}</div>
    </div>
    <div class="tb-controls">
      <button data-win="minimize"><svg viewBox="0 0 10 10"><path d="M0 5h10"/></svg></button>
      <button data-win="maximize"><svg viewBox="0 0 10 10"><rect x=".5" y=".5" width="9" height="9"/></svg></button>
      <button data-win="close" class="close"><svg viewBox="0 0 10 10"><path d="M0 0l10 10M10 0 0 10"/></svg></button>
    </div>
    <main class="ob-form">
      <div class="ob-body"></div>
      <div class="ob-foot"><button class="btn primary ob-btn" data-next></button><button class="btn ghost ob-btn" data-back></button></div>
    </main>`;
  const preview = createPreview({ still });
  el.prepend(preview.el);
  document.body.appendChild(el);
  const body = el.querySelector('.ob-body'), next = el.querySelector('[data-next]'), back = el.querySelector('[data-back]');
  const here = (sel) => body.querySelector(`.ob-step:not(.out) ${sel}`);

  // ---- étape 1 : « Bonjour » passe d'une langue à l'autre tant qu'aucune n'est choisie ----
  let shown = Math.max(0, LANGS.findIndex((l) => l.id === choice.lang)), cycle = 0;
  const helloWord = (i, cls = '') => `<span class="${cls}" lang="${LANGS[i].id}">${esc(tIn(LANGS[i].id, 'Bonjour'))}</span>`;
  // le mot `was` s'en va, le mot `shown` arrive
  function swapHello(was) {
    const box = here('.ob-hello');
    if (!box) return;
    if (still() || was === shown) { box.innerHTML = helloWord(shown); return; }
    box.innerHTML = helloWord(was, 'out') + helloWord(shown, 'in');
    box.firstElementChild.onanimationend = (e) => e.target.remove();
  }
  function startCycle() {
    clearInterval(cycle);
    if (langPicked || still()) return;
    cycle = setInterval(() => {
      if (step !== 0 || langPicked) return clearInterval(cycle);
      if (document.hidden) return;
      const was = shown;
      shown = (shown + 1) % LANGS.length;
      swapHello(was);
    }, 2400);
  }

  // ---- contenu des étapes ----
  const face = () => (choice.avatar ? `<img src="${esc(coverUrl(choice.avatar, 160))}" alt="">` : choice.pseudo ? esc([...choice.pseudo][0]) : icon('user'));
  const views = {
    lang: () => `
      <h1 class="ob-title ob-hello">${helloWord(shown)}</h1>
      <p class="ob-sub">${tr('Bienvenue dans Waver. Choisis ta langue pour commencer.')}</p>
      <div class="ob-langs" role="radiogroup" aria-label="${tr('Langue')}">${LANGS.map((l) => `
        <button class="ob-lang${l.id === choice.lang ? ' on' : ''}" data-lang="${l.id}" role="radio" aria-checked="${l.id === choice.lang}" lang="${l.id}">
          <b>${esc(l.name)}</b><span>${esc(tIn(l.id, 'Bonjour'))}</span>${icon('check')}</button>`).join('')}</div>`,
    you: () => `
      <h1 class="ob-title">${tr('Comment veux-tu qu’on t’appelle ?')}</h1>
      <div class="ob-who">
        <button class="ob-face${choice.avatar ? ' photo' : ''}" data-photo title="${tr('Choisir une photo')}" aria-label="${tr('Choisir une photo')}"><span class="ob-face-in">${face()}</span><span class="ob-face-add">${icon('plus')}</span></button>
        <input class="ob-input" id="obPseudo" type="text" maxlength="${PSEUDO_MAX}" value="${esc(choice.pseudo)}" placeholder="${tr('Ton pseudo')}" aria-label="${tr('Ton pseudo')}" spellcheck="false" autocomplete="off">
      </div>
      <p class="ob-sub">${tr('Le pseudo et la photo sont facultatifs. Tu pourras les changer dans Réglages.')}</p>`,
    genres: () => `
      <h1 class="ob-title">${tr('Qu’est-ce que tu écoutes ?')}</h1>
      <p class="ob-sub">${tr('Choisis autant de styles que tu veux. Waver part de là pour tes premières recommandations.')}</p>
      <div class="ob-scroll" data-taste="genres"></div>`,
    artists: () => `
      <h1 class="ob-title">${tr('Tes artistes préférés')}</h1>
      <p class="ob-sub">${tr('Facultatif, mais c’est ce qui aide le plus Waver à te connaître.')}</p>
      <div class="ob-artists" data-taste="artists"></div>`,
    levels: () => `
      <h1 class="ob-title">${tr('Beaucoup, ou de temps en temps ?')}</h1>
      <p class="ob-sub">${tr('Ce que tu adores passe souvent. Le reste revient par petites touches.')}</p>
      <div class="ob-scroll" data-taste="levels"></div>`,
    theme: () => `
      <h1 class="ob-title">${tr('Choisis ton thème')}</h1>
      <p class="ob-sub">${tr('Le thème habille toute l’appli. Tu pourras le changer quand tu veux.')}</p>
      ${themeCards(settings.get('theme'))}`,
    import: () => `
      <h1 class="ob-title">${tr('Ramène tes playlists.')}</h1>
      <p class="ob-sub">${tr('Colle le lien d’une playlist publique : Waver la recrée dans ta bibliothèque.')}</p>
      <div class="ob-import">
        <label class="ob-link">${icon('link')}<input id="obLink" type="url" placeholder="https://…" value="${esc(link)}" aria-label="${tr('Lien de la playlist')}" spellcheck="false" autocomplete="off">
          <button class="btn primary" data-import>${tr('Importer')}</button></label>
        <p class="ob-services">${SERVICES.map(([n]) => `<span data-service="${n}">${n}</span>`).join('')}</p>
        <div class="ob-jobs" aria-live="polite"></div>
        <button class="btn ghost ob-folder" data-folder>${icon('folder')}${tr('Ajouter un dossier')}</button>
      </div>`,
  };

  // ---- passage d'une étape à l'autre ----
  // L'étape quittée reste le temps de s'effacer, par-dessus la suivante déjà en place : pas d'attente, et plusieurs
  // clics d'affilée avancent d'autant d'étapes. En avant le texte part vers la gauche, en arrière vers la droite.
  function show(to, dir = 0) {
    step = to;
    const old = body.querySelector('.ob-step:not(.out)');
    if (old && dir && !still()) {
      old.classList.remove('in');
      old.classList.add('out');
      old.inert = true;
      setTimeout(() => old.remove(), 200);
    } else old?.remove();
    el.style.setProperty('--dir', dir < 0 ? -1 : 1);
    const s = document.createElement('section');
    s.className = `ob-step${dir ? ' in' : ''}`;
    s.setAttribute('role', 'group');
    s.setAttribute('aria-label', tr('Étape {n} sur {total}', { n: step + 1, total: STEPS.length }));
    s.innerHTML = views[STEPS[step]]();
    body.appendChild(s);
    if (dir && still()) s.animate({ opacity: [0, 1] }, 150);
    el.dataset.step = STEPS[step];
    if (step === 0) startCycle(); else clearInterval(cycle);
    if (STEPS[step] === 'import') { here('.ob-jobs').append(...jobs.map((j) => j.el)); paintLink(); }
    const box = here('[data-taste]');
    if (box) tastes[{ genres: 'mountGenres', artists: 'mountArtists', levels: 'mountLevels' }[box.dataset.taste]](box);
    chrome();
    const input = here('input');
    if (input) { input.focus({ preventScroll: true }); input.select(); } else (here('[role="radio"].on') || next).focus({ preventScroll: true });
    if (STEPS[step] === 'theme') sendTastes();
  }
  function go(d) {
    if (leaving) return;
    let to = step + d;
    if (STEPS[to] === 'levels' && tastes.genres < 2) to += d; // rien à départager
    if (to >= STEPS.length) return finish();
    if (to >= 0) show(to, d);
  }
  // barre du haut et boutons du bas : ils ne bougent pas d'une étape à l'autre, seuls leurs textes changent
  function chrome() {
    el.querySelectorAll('.ob-steps i').forEach((s, k) => s.classList.toggle('on', k <= step));
    for (const [k, t] of [['minimize', tr('Réduire')], ['maximize', tr('Agrandir')], ['close', tr('Fermer')]]) el.querySelector(`[data-win="${k}"]`).title = t;
    const last = step === STEPS.length - 1, has = jobs.some((j) => j.state !== 'error');
    const skip = (STEPS[step] === 'genres' && !tastes.genres) || (STEPS[step] === 'artists' && !tastes.artists);
    next.textContent = skip ? tr('Passer') : !last ? tr('Continuer') : has ? tr('Entrer dans Waver') : tr('Plus tard');
    next.classList.toggle('primary', !skip && (!last || has));
    back.textContent = tr('Retour');
    back.classList.toggle('off', step === 0);
    back.tabIndex = step === 0 ? -1 : 0;
  }

  // ---- goûts ----
  // Enregistrés en quittant ces étapes ; la première sélection se calcule pendant que l'utilisateur choisit son thème.
  function sendTastes() {
    const v = tastes.value(), key = JSON.stringify([v.genres, v.artists.map((a) => a.id || a.name)]);
    if (key === tastesSent || (tastesSent === '[]' && !v.genres.length && !v.artists.length)) return;
    tastesSent = key;
    window.waver.taste.set(v).then(() => window.waver.recommend.get(false)).then(showPicks).catch(() => {});
  }
  const showPicks = (d) => { if (!leaving && d?.picks?.length) preview.picks(d.picks); };
  const offPicks = window.waver?.recommend?.onUpdated?.(showPicks);
  // écran revu depuis les réglages : les goûts déjà donnés sont repris
  window.waver?.taste?.get?.().then((d) => {
    if (!d || (!d.genres.length && !d.artists.length) || step > 1) return;
    tastes = createTastePicker({ api: window.waver, genres: d.genres, artists: d.artists, onChange: () => chrome() });
    tastesSent = JSON.stringify([d.genres, d.artists.map((a) => a.id || a.name)]);
  }).catch(() => {});

  // ---- langue, thème, photo ----
  function pickLang(id) {
    if (!LANGS.some((l) => l.id === id)) return;
    langPicked = true;
    clearInterval(cycle);
    const was = shown;
    shown = LANGS.findIndex((l) => l.id === id);
    if (id === choice.lang) return was !== shown && swapHello(was);
    choice.lang = id;
    setLang(id);
    show(0);
    swapHello(was);
    preview.texts(true);
  }
  // le nouveau thème se découvre d'un trait, incliné (.ob-wipe dans styles/onboarding.css)
  let wipe = null;
  function pickTheme(t) {
    if (settings.get('theme') === t) return;
    const apply = () => { settings.set('theme', t); markTheme(el, t); };
    if (still() || !document.startViewTransition) return apply();
    const root = document.documentElement;
    root.classList.add('ob-wipe');
    const mine = wipe = document.startViewTransition(apply);
    mine.ready.catch(() => {}); // interrompu par un autre choix : le thème est posé quand même
    mine.finished.catch(() => {}).finally(() => { if (wipe === mine) root.classList.remove('ob-wipe'); });
  }
  function paintFace() {
    const f = here('.ob-face');
    if (f) { f.classList.toggle('photo', !!choice.avatar); f.firstElementChild.innerHTML = face(); }
    preview.who({ pseudo: choice.pseudo, avatar: choice.avatar });
  }
  async function pickPhoto() {
    const id = await window.waver.covers.pick().catch(() => null);
    if (id) { choice.avatar = id; paintFace(); }
    here('#obPseudo')?.focus();
  }

  // ---- playlists ----
  function paintLink() {
    const input = here('#obLink');
    if (!input) return;
    const on = SERVICES.find(([, re]) => re.test(link))?.[0] || '';
    const box = here('.ob-services');
    box.classList.toggle('found', !!on);
    box.querySelectorAll('span').forEach((s) => s.classList.toggle('on', s.dataset.service === on));
    input.readOnly = importing();
    here('[data-import]').disabled = importing() || !isLink(link.trim());
    here('[data-folder]').disabled = importing();
  }
  const dropJob = (j) => { if (j) { jobs.splice(jobs.indexOf(j), 1); j.el.remove(); } };
  function addJob(job) {
    dropJob(jobs.find((j) => j.state === 'error')); // un échec est remplacé par l'essai suivant
    job.el = document.createElement('div');
    job.el.innerHTML = '<span class="ob-job-art"></span><span class="ob-job-t"><b></b><small></small></span><span class="ob-job-ok"></span><span class="ob-job-bar"><i></i></span>';
    jobs.unshift(job);
    here('.ob-jobs')?.prepend(job.el);
    paintJob(job);
  }
  function paintJob(j) {
    const $ = (s) => j.el.querySelector(s);
    const busy = j.state === 'busy', bad = j.state === 'error';
    j.el.className = `ob-job ${j.state}${busy && !j.total ? ' wait' : ''}`;
    const artHtml = j.state === 'done' && j.covers?.length ? coverMosaic(j.covers, 80) : icon(bad ? 'warning' : j.ic);
    if (j.art !== artHtml) { j.art = artHtml; $('.ob-job-art').innerHTML = artHtml; }
    $('b').textContent = bad ? j.why : j.name || tr('Lecture de la playlist…');
    $('small').textContent = bad ? j.hint
      : busy ? (j.total ? [`${j.done} / ${j.total}`, j.title].filter(Boolean).join(' · ') : '')
        : j.missing ? tr('{n} titres retrouvés sur {total}', { n: j.count, total: j.count + j.missing }) : plural(j.count, 'titre', 'titres');
    if (j.state === 'done' && !$('.ob-job-ok .ico')) $('.ob-job-ok').innerHTML = icon('check');
    $('.ob-job-bar i').style.setProperty('--p', j.total ? j.done / j.total : 0);
    paintLink();
    chrome();
  }
  const offProgress = window.waver?.imports?.onProgress?.((p) => {
    const j = jobs.find((x) => x.state === 'busy' && x.ic === 'link');
    if (!j || ['error', 'done', 'canceled'].includes(p.state)) return;
    Object.assign(j, { name: p.name || j.name, done: p.done || 0, total: p.total || 0, title: p.title || j.title });
    paintJob(j);
  });
  async function startImport() {
    const url = link.trim();
    if (!isLink(url) || importing()) return;
    const job = { ic: 'link', state: 'busy', name: '', done: 0, total: 0, title: '' };
    addJob(job);
    preview.busy(true);
    const r = await importPlaylist(url);
    preview.busy(false);
    if (leaving) return; // l'appli a pris le relais (state/imports.js)
    if (!r.ok) {
      if (r.error) console.warn('Waver : import impossible', r.error);
      Object.assign(job, { state: 'error', why: tr('Waver n’a pas pu lire ce lien.'), hint: navigator.onLine ? tr('Vérifie que la playlist est publique, puis réessaie.') : tr('Vérifie ta connexion, puis réessaie.') });
      paintJob(job);
      return here('#obLink')?.select();
    }
    const snap = await window.waver.library.get().catch(() => null);
    const byId = new Map((snap?.tracks || []).map((t) => [t.id, t]));
    const tracks = r.ids.map((id) => byId.get(id)).filter(Boolean);
    const covers = [...new Set(tracks.map((t) => t.cover).filter(Boolean))].slice(0, 4);
    Object.assign(job, { state: 'done', name: r.name || tr('Playlist importée'), count: r.ids.length, missing: r.missing?.length || 0, covers });
    link = '';
    const input = here('#obLink');
    const focused = !!input && document.activeElement === input;
    if (input) input.value = '';
    paintJob(job);
    if (focused) next.focus({ preventScroll: true }); // Entrée ouvre Waver
    preview.addPlaylist({ name: job.name, covers, count: job.count, tracks });
  }
  async function addFolder() {
    if (importing()) return;
    const before = jobs.find((j) => j.ic === 'folder');
    const job = { ic: 'folder', state: 'busy', name: tr('Analyse de la bibliothèque…'), done: 0, total: 0 };
    addJob(job);
    const snap = await window.waver.library.addFolders().catch(() => null);
    const n = snap?.tracks?.filter((t) => t.kind === 'local').length || 0;
    if (leaving) return;
    if (!n || n === before?.count) { dropJob(job); paintLink(); return chrome(); } // choix annulé, ou dossier sans musique
    dropJob(before);
    Object.assign(job, { state: 'done', name: tr('Sur cet ordinateur'), count: n });
    paintJob(job);
    preview.local(n);
  }

  // ---- fin : on enregistre, la miniature grandit, l'appli se charge derrière ----
  let resolveDone, zoomAt = 0;
  const done = new Promise((r) => { resolveDone = r; });
  function finish() {
    sendTastes();
    leaving = true;
    clearInterval(cycle);
    settings.set('lang', choice.lang);
    settings.set('pseudo', choice.pseudo);
    settings.set('avatar', choice.avatar);
    if (isDefaultRows(settings.get('homeRows'))) settings.set('homeRows', defaultRows(choice.lang));
    settings.set('onboarded', true);
    endIntro();
    el.querySelector('.ob-form').inert = true;
    el.classList.add('enter-app');
    zoomAt = performance.now();
    // deux images d'avance : le mouvement est déjà confié au compositeur quand les modules de l'appli se chargent
    requestAnimationFrame(() => requestAnimationFrame(() => resolveDone(leave)));
  }
  // appelée une fois l'appli chargée : dès que son accueil est affiché derrière, la miniature s'efface dessus
  async function leave() {
    const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
    for (let i = 0; i < 80 && !document.body.classList.contains('ready'); i++) await wait(50); // 4 s au plus
    if (!still()) await wait(Math.max(0, ZOOM_MS - (performance.now() - zoomAt)));
    cleanup();
    el.style.pointerEvents = 'none';
    const fade = el.animate({ opacity: [1, 0] }, { duration: 320, easing: 'ease-out', fill: 'forwards' });
    await Promise.race([fade.finished.catch(() => {}), wait(800)]);
    el.remove();
  }

  // ---- interactions ----
  el.addEventListener('click', (e) => {
    const t = (sel) => e.target.closest(sel);
    if (t('[data-win]')) return window.waver?.window?.[t('[data-win]').dataset.win]?.();
    if (t('[data-next]')) return go(1);
    if (t('[data-back]')) return go(-1);
    if (t('[data-lang]')) return pickLang(t('[data-lang]').dataset.lang);
    if (t('[data-theme-pick]')) return pickTheme(t('[data-theme-pick]').dataset.themePick);
    if (t('[data-photo]')) return pickPhoto();
    if (t('[data-import]')) { e.preventDefault(); return startImport(); }
    if (t('[data-folder]')) return addFolder();
  });
  el.addEventListener('input', (e) => {
    if (e.target.id === 'obPseudo') { choice.pseudo = cleanPseudo(e.target.value); paintFace(); }
    if (e.target.id === 'obLink') { link = e.target.value; paintLink(); }
  });
  const onKey = (e) => {
    if (leaving || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.target.closest?.('.tp-search') && e.target.value.trim() && /^(?:Enter|Escape)$/.test(e.key)) return; // la recherche d'artistes s'en occupe
    const field = e.target.matches?.('input') ? e.target.id : '';
    if (e.key === 'Enter') {
      if (field === 'obLink') { e.preventDefault(); return startImport(); } // le champ importe, il ne fait jamais sortir
      if (e.target.closest?.('button') && !e.target.closest('[role="radio"]')) return;
      e.preventDefault();
      return go(1);
    }
    if (e.key === 'Escape' && step > 0) { e.preventDefault(); return go(-1); }
    const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!d || field) return;
    const radios = [...body.querySelectorAll('.ob-step:not(.out) [role="radio"]')];
    if (!radios.length) return;
    e.preventDefault();
    const k = radios.findIndex((r) => r.getAttribute('aria-checked') === 'true');
    const to = radios[(k + d + radios.length) % radios.length];
    if (to.dataset.lang) return pickLang(to.dataset.lang);
    pickTheme(to.dataset.themePick);
    to.focus({ preventScroll: true });
  };
  document.addEventListener('keydown', onKey, true);

  // ---- entrée : le logo tombe au centre, puis rejoint sa place, l'écran se découvre ----
  // Un clic ou une touche pendant ce temps passe directement à l'écran complet.
  function endIntro() {
    el.classList.remove('intro');
    window.removeEventListener('pointerdown', endIntro, true);
    window.removeEventListener('keydown', endIntro, true);
  }
  window.addEventListener('pointerdown', endIntro, true);
  window.addEventListener('keydown', endIntro, true);
  setTimeout(endIntro, still() ? 0 : 2200);

  function cleanup() {
    clearInterval(cycle);
    offProgress?.();
    offPicks?.();
    document.removeEventListener('keydown', onKey, true);
    endIntro();
  }

  preview.texts();
  preview.who({ pseudo: choice.pseudo, avatar: choice.avatar });
  show(0);
  return done;
}
