// Lecteur de clips : toute la fenêtre, l'image au centre, les commandes qui s'effacent quand on ne bouge plus.
// La musique se met en pause à l'ouverture et reprend à la fermeture si elle jouait. Le volume est celui de Waver.
import { $, esc, fmtTime, coverUrl } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon, setIcon } from '../ui/icons.js';
import { makeSlider, setSlider } from '../ui/slider.js';
import { ClipSource } from '../engine/clip-source.js';
import { prefs } from '../core/prefs.js';

const TYPES = { lyrics: () => tr('Vidéo avec paroles'), visualizer: () => tr('Visualizer') };
export const clipType = (c) => TYPES[c?.type]?.() || '';
const WHY = { age: () => tr('Ce clip est réservé aux adultes par YouTube.'), region: () => tr('Ce clip est bloqué dans ton pays.'), gone: () => tr('Ce clip n’est plus disponible.') };

let el = null, video = null, source = null, list = [], at = 0, resume = false, hideTimer = 0, seq = 0, rescued = 0, off = [], backTo = null;

const markup = () => `
  <div class="clip-amb" aria-hidden="true"></div>
  <video class="clip-video" playsinline></video>
  <div class="clip-wait" aria-hidden="true"></div>
  <div class="clip-err" role="alert" hidden></div>
  <div class="clip-top">
    <button class="icon-btn" data-c="close" title="${tr('Fermer (Échap)')}" aria-label="${tr('Fermer')}">${icon('chevD')}</button>
    <span class="clip-drag"></span>
    <button class="icon-btn" data-c="list" title="${tr('Liste des clips (L)')}" aria-pressed="false">${icon('queue')}</button>
  </div>
  <div class="clip-bar">
    <div class="clip-meta"><b></b><span></span></div>
    <div class="clip-seek"><span class="num" data-t="cur">0:00</span><div class="slider seekbar" data-s="seek"><div class="clip-buf"></div><div class="rail"><div class="fill"></div></div><div class="knob"></div></div><span class="num" data-t="dur">0:00</span></div>
    <div class="clip-ctl">
      <div class="clip-vol"><button class="icon-btn" data-c="mute" title="${tr('Muet (M)')}">${icon('vol')}</button><div class="slider volbar" data-s="vol"><div class="rail"><div class="fill"></div></div><div class="knob"></div></div></div>
      <div class="clip-mid"><button class="icon-btn" data-c="prev" title="${tr('Clip précédent')}">${icon('prev')}</button><button class="play-btn" data-c="play" title="${tr('Lecture / pause (Espace)')}">${icon('pause')}</button><button class="icon-btn" data-c="next" title="${tr('Clip suivant')}">${icon('next')}</button></div>
      <div class="clip-end"><span class="clip-q num"></span><button class="icon-btn" data-c="full" title="${tr('Plein écran (F)')}">${icon('expand')}</button></div>
    </div>
  </div>
  <div class="tb-controls clip-win">
    <button data-win="minimize" title="${tr('Réduire')}"><svg viewBox="0 0 10 10"><path d="M0 5h10"/></svg></button>
    <button data-win="maximize" title="${tr('Agrandir')}"><svg viewBox="0 0 10 10"><rect x=".5" y=".5" width="9" height="9"/></svg></button>
    <button data-win="close" class="close" title="${tr('Fermer')}"><svg viewBox="0 0 10 10"><path d="M0 0l10 10M10 0 0 10"/></svg></button>
  </div>
  <aside class="clip-list" aria-hidden="true"><h3>${tr('Clips')}</h3><div class="clip-rows scroller"></div></aside>`;

const q = (s) => el.querySelector(s);
export const clipOpen = () => !!el?.classList.contains('open');

function build() {
  el = document.createElement('section');
  el.className = 'clip-stage'; el.id = 'clipStage';
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
  el.innerHTML = markup();
  document.body.append(el);
  video = q('video');
  el.addEventListener('click', onClick);
  el.addEventListener('pointermove', wake);
  q('.clip-drag').addEventListener('dblclick', () => ctx.api.window.maximize());
  video.addEventListener('dblclick', toggleFull);
  for (const e of ['play', 'pause', 'playing', 'waiting', 'canplay']) video.addEventListener(e, paintState);
  video.addEventListener('timeupdate', paintTime);
  video.addEventListener('progress', paintTime);
  // image perdue (pilote graphique qui redémarre, sortie de veille) : le clip reprend où il en était ; deux fois de suite, on le dit
  video.addEventListener('error', () => {
    if (!source || !clipOpen()) return;
    if (Date.now() - rescued < 20_000) return fail();
    rescued = Date.now();
    load(at, video.currentTime);
  });
  video.addEventListener('ended', () => { if (at < list.length - 1) load(at + 1); else { wake(); paintState(); } });
  const seek = q('[data-s="seek"]');
  makeSlider(seek, { step: 0.01, get: () => video.currentTime / (video.duration || 1),
    onInput: (p) => { setSlider(seek, p); q('[data-t="cur"]').textContent = fmtTime(p * (video.duration || 0)); wake(); },
    onCommit: (p) => { if (video.duration) video.currentTime = p * video.duration; } });
  makeSlider(q('[data-s="vol"]'), { get: () => Math.min(1, ctx.player.volume), onInput: (p) => { ctx.player.setVolume(p); wake(); } });
  document.addEventListener('fullscreenchange', () => { el.classList.toggle('full', !!document.fullscreenElement); setIcon(q('[data-c="full"]'), document.fullscreenElement ? 'collapse' : 'expand'); });
}

// commandes visibles quand la souris bouge, effacées après un moment sans rien faire (jamais en pause)
function wake() {
  el.classList.remove('idle');
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { if (!video.paused && !el.querySelector('.slider.drag, .clip-list:hover, :focus-visible')) el.classList.add('idle'); }, 2600);
}
function paintState() {
  const playing = !video.paused && !video.ended;
  setIcon(q('[data-c="play"]'), playing ? 'pause' : 'play');
  el.classList.toggle('loading', !!source && !source.closed && video.readyState < 3 && !video.ended);
  if ('mediaSession' in navigator && clipOpen()) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  if (!playing) wake();
}
function paintTime() {
  const dur = video.duration || list[at]?.duration || 0, seek = q('[data-s="seek"]');
  if (!seek.classList.contains('drag')) { setSlider(seek, dur ? video.currentTime / dur : 0); q('[data-t="cur"]').textContent = fmtTime(video.currentTime); }
  q('[data-t="dur"]').textContent = fmtTime(dur);
  q('.clip-buf').style.setProperty('--b', dur && source ? source.ready / dur : 0);
}
function paintVolume() {
  const { volume, muted } = ctx.player;
  video.volume = Math.min(1, volume); video.muted = muted;
  setSlider(q('[data-s="vol"]'), muted ? 0 : Math.min(1, volume));
  setIcon(q('[data-c="mute"]'), muted || !volume ? 'mute' : volume < 0.5 ? 'volLow' : 'vol');
}
function paintList() {
  q('.clip-rows').innerHTML = list.map((c, i) => `<button class="clip-row${i === at ? ' on' : ''}" data-i="${i}"><span class="clip-thumb"><img src="${esc(coverUrl(c.image))}" alt="" loading="lazy">${c.duration ? `<i class="num">${fmtTime(c.duration)}</i>` : ''}</span><span class="clip-rt"><b>${esc(c.title)}</b><small>${esc([c.artist, clipType(c)].filter(Boolean).join(' · '))}</small></span></button>`).join('');
  const on = q('.clip-row.on'), box = q('.clip-rows');
  if (on && (on.offsetTop < box.scrollTop || on.offsetTop + on.offsetHeight > box.scrollTop + box.clientHeight)) box.scrollTop = on.offsetTop - 70;
  for (const [k, ok] of [['prev', at > 0], ['next', at < list.length - 1]]) q(`[data-c="${k}"]`).disabled = !ok;
}

async function load(i, from = 0) {
  const c = list[i], my = ++seq;
  if (!c) return;
  at = i;
  source?.close(); source = null;
  q('.clip-err').hidden = true;
  q('.clip-meta b').textContent = c.title;
  q('.clip-meta span').textContent = [c.artist, clipType(c)].filter(Boolean).join(' · ');
  q('.clip-q').textContent = '';
  q('.clip-amb').style.backgroundImage = c.image ? `url("${coverUrl(c.image)}")` : '';
  q('[data-t="cur"]').textContent = '0:00';
  el.classList.add('loading');
  paintList(); paintTime(); wake();
  const ms = navigator.mediaSession;
  if (ms) ms.metadata = new MediaMetadata({ title: c.title, artist: c.artist });
  const info = await ctx.api.clip.open(c.id).catch(() => ({ ok: false }));
  if (my !== seq || !clipOpen()) return;
  if (!info.ok) return fail(info.why);
  q('.clip-q').textContent = info.video.height >= 1080 ? '1080p' : info.video.height ? `${info.video.height}p` : '';
  source = new ClipSource(video, info, `waver://app/clip/${c.id}`, (e) => { if (my === seq) { console.warn('[clip]', e?.message || e); fail(); } });
  if (from > 1) video.addEventListener('loadedmetadata', () => { if (my === seq) video.currentTime = from; }, { once: true });
  paintVolume();
  video.play().catch(() => {});
}
function fail(why = '') {
  el.classList.remove('loading');
  const box = q('.clip-err');
  box.innerHTML = `<p>${esc(WHY[why]?.() || (navigator.onLine ? tr('Ce clip ne se lance pas.') : tr('Pas de connexion.')))}</p><div><button class="btn" data-c="retry">${icon('refresh')}${tr('Réessayer')}</button>${at < list.length - 1 ? `<button class="btn ghost" data-c="next">${tr('Clip suivant')}</button>` : ''}</div>`;
  box.hidden = false;
  wake();
}

const toggle = () => { if (video.ended) video.currentTime = 0; if (video.paused) video.play().catch(() => {}); else video.pause(); };
function toggleFull() { if (document.fullscreenElement) document.exitFullscreen(); else el.requestFullscreen().catch(() => {}); }
function toggleList(on = !el.classList.contains('listing')) {
  el.classList.toggle('listing', on);
  q('.clip-list').setAttribute('aria-hidden', String(!on));
  q('[data-c="list"]').setAttribute('aria-pressed', String(on));
  prefs.set('clipList', on);
  wake();
}
function onClick(e) {
  const row = e.target.closest('.clip-row'), win = e.target.closest('[data-win]');
  if (row) return load(+row.dataset.i);
  if (win) return ctx.api.window[win.dataset.win]();
  const c = e.target.closest('[data-c]')?.dataset.c;
  if (!c) { if (e.target === video) toggle(); return undefined; }
  return { close: closeClips, list: () => toggleList(), play: toggle, retry: () => load(at), prev: () => load(at - 1), next: () => load(at + 1), full: toggleFull, mute: () => ctx.player.toggleMute() }[c]?.();
}
/** raccourcis pendant un clip ; true : la touche est pour lui */
export function clipKey(e) {
  if (!clipOpen()) return false;
  if (e.ctrlKey && e.key.toLowerCase() === 'q') return false;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const run = { Escape: () => (document.fullscreenElement ? document.exitFullscreen() : closeClips()), ' ': toggle, k: toggle, f: toggleFull, F11: toggleFull, m: () => ctx.player.toggleMute(), l: () => toggleList(),
    ArrowRight: () => (e.ctrlKey ? load(at + 1) : (video.currentTime = Math.min(video.duration || 0, video.currentTime + 5))), ArrowLeft: () => (e.ctrlKey ? load(at - 1) : (video.currentTime = Math.max(0, video.currentTime - 5))),
    ArrowUp: () => ctx.player.setVolume(Math.min(1, ctx.player.volume + 0.05)), ArrowDown: () => ctx.player.setVolume(ctx.player.volume - 0.05) }[k];
  if (k === 'Tab' || ((k === ' ' || k === 'Enter') && e.target.closest?.('#clipStage button'))) return true; // navigation au clavier dans le lecteur
  if (run) { e.preventDefault(); run(); wake(); }
  return true;
}

/** ouvre le lecteur sur une liste de clips ({ id, title, artist, image, type, duration }) */
export function playClips(clips, i = 0) {
  if (!el) build();
  list = clips;
  const { player } = ctx;
  if (!clipOpen()) {
    resume = player.playing;
    backTo = document.activeElement;
    player.pause();
    off = [player.on('volume', paintVolume), player.on('state', () => { if (player.playing) video.pause(); })]; // la musique relancée d'ailleurs : le clip se tait
    player.mediaKeys({ play: toggle, pause: toggle, prev: () => load(at - 1), next: () => load(at + 1), seek: (s) => { video.currentTime = s; } });
    el.classList.add('open');
    document.body.classList.add('clip-on');
    toggleList(prefs.get('clipList', false) && list.length > 1);
    q('[data-c="play"]').focus({ preventScroll: true });
  }
  q('[data-c="list"]').hidden = list.length < 2;
  return load(i);
}
export function closeClips() {
  if (!clipOpen()) return;
  seq++;
  clearTimeout(hideTimer);
  if (document.fullscreenElement) document.exitFullscreen();
  video.pause();
  source?.close(); source = null;
  off.forEach((f) => f?.()); off = [];
  el.classList.remove('open', 'loading', 'idle');
  document.body.classList.remove('clip-on');
  ctx.player.mediaKeys();
  if (resume) ctx.player.play();
  backTo?.focus?.({ preventScroll: true });
}
