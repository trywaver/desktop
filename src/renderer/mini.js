// Mini-lecteur : une pilule flottante (pochette floutée en fond) et la ligne de paroles chantée, posée dessous.
// Il n'a pas de lecteur à lui : il affiche l'état publié par la fenêtre principale et lui envoie ses commandes.
import { $, esc, fmtTime } from './core/dom.js';
import { tr, translateStatic } from './core/i18n.js';
import { hydrateIcons, setIcon, waverMark } from './ui/icons.js';

const api = window.waver.mini;
const H_SHORT = 68, H_LYRICS = 104, LINE = 32;
let shrinkTimer = 0;
let s = null;        // dernier état reçu
let seeking = null;
let lyr = { id: '', lines: [] };
let active = -2, nodes = [], words = [];
const bar = $('#mBar');

translateStatic();
hydrateIcons();
$('#mIdle').innerHTML = waverMark({ size: 22 });

// position estimée entre deux messages : l'état porte l'heure de son envoi
const position = () => {
  if (!s?.track) return 0;
  const t = s.playing ? s.time + (Date.now() - s.at) / 1000 : s.time;
  return Math.max(0, s.duration ? Math.min(s.duration, t) : t);
};
const replay = (el, cls) => { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };

// ---------- fond : fondu entre deux calques ----------
let bgFront = $('#mBgA'), bgBack = $('#mBgB');
function setBackground(src) {
  const next = bgBack;
  next.classList.remove('in');
  if (!src) { bgFront.classList.remove('in'); return; }
  next.onload = () => { next.classList.add('in'); bgFront.classList.remove('in'); [bgFront, bgBack] = [next, bgFront]; };
  next.src = src;
}

// ---------- état ----------
function render(next) {
  const prev = s;
  s = next;
  const t = s?.track;
  const changed = t?.id !== prev?.track?.id;
  document.body.classList.toggle('idle', !t);
  document.body.classList.toggle('paused', !s?.playing);
  if (changed || !t) {
    $('#mTitle').textContent = t ? t.title : tr('Rien en lecture');
    $('#mArtist').textContent = t ? t.artist : '';
    if (prev) replay($('.m-meta'), 'swap');
    const img = $('#mCover');
    img.classList.remove('in');
    if (t?.cover) { img.onload = () => img.classList.add('in'); img.src = t.cover; } else img.removeAttribute('src');
    document.body.classList.toggle('no-cover', !t?.cover);
    setBackground(t?.cover || '');
  }
  document.title = t ? `${t.title} — ${t.artist}` : tr('Mini-lecteur');

  const play = $('#mPlay');
  const icon = s?.playing ? 'pause' : 'play';
  if (play.dataset.state !== icon) { setIcon(play, icon); play.dataset.state = icon; if (prev) replay(play, 'flip'); }
  play.title = play.ariaLabel = s?.playing ? tr('Pause') : tr('Lire');

  const like = $('#mLike');
  if (!!prev?.liked !== !!s?.liked && prev && !changed) replay(like, 'pop');
  setIcon(like, s?.liked ? 'heartFill' : 'heart');
  like.classList.toggle('on', !!s?.liked);
  like.title = like.ariaLabel = s?.liked ? tr('Retirer des coups de cœur') : tr('Ajouter aux coups de cœur');
  for (const b of [play, like, $('#mPrev'), $('#mNext')]) b.disabled = !t;
  // autre titre : on retire les anciennes paroles en gardant la hauteur, le temps que les nouvelles arrivent
  if (lyr.id && lyr.id !== t?.id) setLyrics({ id: '', lines: [] }, !!t);
  tick();
}

// ---------- paroles ----------
// durée « chantée » d'une ligne (même règle que la vue des paroles de l'app)
function lineSpan(i) {
  const L = lyr.lines, cur = L[i];
  const next = L[i + 1]?.t ?? cur.t + 6;
  return Math.max(0.35, Math.min(next - cur.t, 0.5 + Math.max(1, cur.text.length) * 0.085));
}
function setLyrics(o, keepHeight = false) {
  lyr = { id: o?.id || '', lines: Array.isArray(o?.lines) ? o.lines : [] };
  const has = lyr.lines.some((l) => l.text);
  // titre en cours de chargement (liste vide envoyée au changement) : on ne replie pas la fenêtre tout de suite
  const pending = keepHeight || (!has && lyr.id && lyr.id === s?.track?.id && o?.pending);
  if (!pending) expand(has);
  const box = $('#mLines');
  box.innerHTML = has ? lyr.lines.map((l) => (l.text
    ? `<div class="m-line"><span class="t">${l.text.split(/(\s+)/).map((w) => (/^\s+$/.test(w) ? w : `<span class="w">${esc(w)}</span>`)).join('')}</span></div>`
    : '<div class="m-line gap"><i></i><i></i><i></i></div>')).join('') : '';
  nodes = [...box.children];
  words = nodes.map((n) => {
    const ws = [...n.querySelectorAll('.w')];
    const total = ws.reduce((a, w) => a + w.textContent.length, 0) || 1;
    let acc = 0;
    return ws.map((w) => { const a = acc / total; acc += w.textContent.length; return { el: w, a, b: acc / total, f: -1 }; });
  });
  active = -2;
  tick();
}
// ouverture : la fenêtre grandit d'abord, puis la carte s'ouvre ; fermeture : la carte se replie, puis la fenêtre
function expand(on) {
  clearTimeout(shrinkTimer);
  if (on) {
    api.command('height', H_LYRICS);
    shrinkTimer = setTimeout(() => document.body.classList.add('has-lyr'), 30);
  } else if (document.body.classList.contains('has-lyr')) {
    document.body.classList.remove('has-lyr');
    shrinkTimer = setTimeout(() => api.command('height', H_SHORT), 480);
  } else api.command('height', H_SHORT);
}
// une ligne trop longue est un peu réduite plutôt que coupée
function fit(n) {
  const t = n?.querySelector('.t');
  if (!t || t.dataset.fit) return;
  t.dataset.fit = '1';
  const over = t.scrollWidth / Math.max(1, n.clientWidth);
  if (over > 1) t.style.fontSize = `${Math.max(11, 13.5 / over)}px`;
}
function lyrics(time) {
  if (!nodes.length) return;
  const L = lyr.lines;
  let i = -1;
  for (let k = 0; k < L.length && L[k].t <= time + 0.05; k++) i = k;
  if (i !== active) {
    active = i;
    nodes.forEach((n, k) => { n.classList.toggle('on', k === i); n.classList.toggle('past', k < i); });
    // une seule ligne visible : celle qui est chantée
    $('#mLines').style.transform = `translateY(${-Math.max(0, i) * LINE}px)`;
    fit(nodes[i]);
    words.forEach((ws, k) => { if (k !== i) ws.forEach((w) => { if (w.f !== (k < i ? 1 : 0)) { w.f = k < i ? 1 : 0; w.el.style.setProperty('--f', w.f); } }); });
  }
  const ws = words[i];
  if (!ws?.length) return;
  const p = Math.max(0, Math.min(1, (time - L[i].t) / lineSpan(i)));
  for (const w of ws) {
    const f = Math.round(Math.max(0, Math.min(1, (p - w.a) / Math.max(0.0001, w.b - w.a))) * 60) / 60;
    if (f !== w.f) { w.f = f; w.el.style.setProperty('--f', f); }
  }
}

// ---------- progression ----------
const fill = $('#mFill'), FILL_STEPS = 3040; // barre de 380 px au plus, écran à 200 %
let shownX = -1, shownTip = null;
function tick() {
  const d = s?.track ? s.duration : 0;
  const p = seeking ?? position();
  const f = d ? Math.min(1, p / d) : 0;
  // au quart de pixel près : entre deux pas, la fenêtre n'a rien à redessiner
  const x = Math.round(f * FILL_STEPS) / FILL_STEPS, tip = d ? `${fmtTime(p)} / ${fmtTime(d)}` : '';
  if (x !== shownX) { shownX = x; fill.style.transform = `scaleX(${x})`; }
  if (tip !== shownTip) bar.title = shownTip = tip;
  lyrics(p);
}
// boucle d'affichage : seulement pendant la lecture ou un déplacement dans la barre (rien du tout à l'arrêt)
let raf = 0;
const loop = () => { raf = 0; tick(); if (s?.playing || seeking != null) raf = requestAnimationFrame(loop); };
const wake = () => { if (!raf) raf = requestAnimationFrame(loop); };

// ---------- commandes ----------
const cmd = (c, arg) => api.command(c, arg);
$('#mPlay').onclick = () => cmd('toggle');
$('#mPrev').onclick = () => cmd('prev');
$('#mNext').onclick = () => cmd('next');
$('#mLike').onclick = () => cmd('like');
$('#mClose').onclick = () => cmd('close');
$('#mArt').onclick = () => cmd('show-main');
document.addEventListener('keydown', (e) => {
  if (e.key === ' ' || e.key === 'k') { e.preventDefault(); cmd('toggle'); }
  else if (e.key === 'ArrowRight' && e.ctrlKey) cmd('next');
  else if (e.key === 'ArrowLeft' && e.ctrlKey) cmd('prev');
  else if (e.key === 'ArrowRight' && s?.track) cmd('seek', Math.min(s.duration, position() + 5));
  else if (e.key === 'ArrowLeft' && s?.track) cmd('seek', Math.max(0, position() - 5));
  else if (e.key === 'l') cmd('like');
  else if (e.key === 'Escape') cmd('close');
});

// barre de progression : clic ou glisser
const at = (e) => { const r = bar.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (s?.duration || 0); };
bar.addEventListener('pointerdown', (e) => {
  if (!s?.track || !s.duration) return;
  bar.setPointerCapture(e.pointerId);
  bar.classList.add('drag');
  seeking = at(e);
  wake();
});
bar.addEventListener('pointermove', (e) => { if (seeking != null) seeking = at(e); });
const endSeek = () => {
  if (seeking == null) return;
  cmd('seek', seeking);
  Object.assign(s, { time: seeking, at: Date.now() });
  seeking = null;
  active = -2;
  bar.classList.remove('drag');
  tick();
};
bar.addEventListener('pointerup', endSeek);
bar.addEventListener('pointercancel', endSeek);

api.onState((st) => { render(st); wake(); });
api.onLyrics?.((l) => { setLyrics(l); wake(); });
api.get().then((st) => { if (!s) render(st); });
api.getLyrics?.().then((o) => { if (!lyr.id && o?.id) setLyrics(o); });
