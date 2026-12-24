// Lecteur plein écran : grande pochette, transport, volume, paroles synchronisées.
// Le fond vit avec la pochette : son image floutée (calculée une fois par titre) et trois halos de ses
// couleurs qui dérivent lentement. C'est le seul écran où la pochette colore l'interface.
import { $, esc, coverUrl, replay } from '../core/dom.js';
import { calmSystem } from '../core/frames.js';
import { afterStart } from '../core/start.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { art, formatLine, explicitTag, qualityBadge } from '../ui/media.js';
import { palette, glow, blurredBackdrop, meshPalette } from '../core/color.js';
import { createStageMesh } from './stage-mesh.js';
import { shareLyrics as openShare } from './share.js';
import { createCover3d } from './stage-cover3d.js';
import { LyricsView } from './lyrics-view.js';
import { toast } from '../ui/overlays.js';
import { artistsOf, openArtistFrom } from '../ui/artists.js';
import { prefs } from '../core/prefs.js';
import { wordmarkForTrack } from '../ui/wordmark.js';

const FALLBACK = ['hsl(0 0% 30%)', 'hsl(0 0% 22%)', 'hsl(0 0% 18%)'];

export function initStage({ lyrics }) {
  const { player } = ctx;
  const view = new LyricsView($('#lyrics'), (t) => { player.seek(t); if (!player.playing) player.play(); }, () => player.playing);
  lyrics.attach(view);
  const stage = $('#stage');
  let toneToken = 0, shownId = null;

  const isOpen = () => document.body.classList.contains('stage-open');
  // à la fermeture, le fond et la pochette continuent de bouger le temps du fondu
  let closingUntil = 0;
  // fond : dégradé fluide des couleurs de la pochette (WebGL) ; sans WebGL, ou s'il est perdu, la pochette floutée
  // créé à la première ouverture, ou après le démarrage dans un moment creux : préparer la carte graphique bloquait
  // l'interface plus de 100 ms au lancement, alors que cet écran est fermé
  let mesh = null, meshOn = false, meshReady = false;
  function prepareMesh() {
    if (meshReady) return;
    meshReady = true;
    mesh = createStageMesh($('#stageMesh'), {
      isActive: () => isOpen() || performance.now() < closingUntil,
      still: () => still(),
      onLost: () => { stage.classList.remove('mesh'); meshOn = false; applyTone(player.current); },
    });
    meshOn = !!mesh;
    stage.classList.toggle('mesh', meshOn);
  }
  afterStart(() => { if (!meshReady) { prepareMesh(); applyTone(player.current); } });

  // ---------- barre des paroles : source, recharger, décalage (retenu par titre), signaler ----------
  // NetEase Cloud Music · LRCLIB (+ YouTube Music) · QQ Music · Kugou
  const NAMES = { netease: 'Droplet', 'lyrics-finder': 'Nimbus', qq: 'Drizzle', kugou: 'Monsoon' };
  const PROVIDERS = Object.keys(NAMES);
  const nameOf = (id) => NAMES[id] || (id === 'local' ? tr('Fichier local') : String(id || ''));
  const LEVELS = { word_level: () => tr('Mot à mot'), syllable_level: () => tr('Syllabe'), line_level: () => tr('Par ligne'), plain: () => tr('Non synchronisées') };
  const levelOf = (l) => LEVELS[l]?.() || '';
  const bar = $('#lyrBar'), pop = $('#lyrPop');

  const offsets = prefs.get('lyricsOffsets', {});
  const offsetOf = (id) => offsets[id] || 0;
  const fmtOff = (off) => `${off > 0 ? '+' : off < 0 ? '−' : ''}${Math.abs(off).toFixed(1).replace('.', tr(','))}s`;
  const syncLabel = () => {
    const off = offsetOf(player.current?.id);
    $('#lyrSyncLabel').textContent = fmtOff(off);
    $('#lyrSync').classList.toggle('moved', !!off);
  };
  const nudge = (d) => {
    const id = player.current?.id;
    if (!id) return;
    const v = Math.round((offsetOf(id) + d) * 10) / 10;
    if (Math.abs(v) < 0.001) delete offsets[id]; else offsets[id] = Math.max(-10, Math.min(10, v));
    const keys = Object.keys(offsets);
    if (keys.length > 400) delete offsets[keys[0]];
    prefs.set('lyricsOffsets', offsets);
    syncLabel();
    if (!pop.hidden) renderPop();
    view.resync();
    view.update(player.time + offsetOf(id));
  };
  $('#lyrSyncMinus').onclick = () => nudge(-0.1);
  $('#lyrSyncPlus').onclick = () => nudge(0.1);
  $('#lyrSync .lb-off').addEventListener('dblclick', () => nudge(-offsetOf(player.current?.id)));
  view.onState = (state) => {
    const on = state === 'synced';
    $('#lyrSync').classList.toggle('off', !on);
    $('#lyrSyncMinus').disabled = $('#lyrSyncPlus').disabled = !on;
    syncLabel();
  };

  // menu des sources : s'ouvre tout de suite avec ce qu'on sait, puis se complète (les autres sources sont
  // interrogées à ce moment-là seulement, et leurs réponses restent en cache)
  let srcList = null, srcFor = null;
  function renderPop() {
    const d = lyrics.data, cur = d?.text ? d.providerId : null;
    const list = srcList || [
      ...(cur === 'local' ? [{ id: 'local', available: true, syncLevel: d.syncLevel }] : []),
      ...PROVIDERS.map((id) => (id === cur ? { id, available: true, syncLevel: d.syncLevel } : { id })),
    ];
    const rows = list.map((s) => {
      const st = s.id === cur ? 'on' : s.rejected ? 'bad' : s.available === true ? 'ok' : s.available === false ? 'no' : s.available === null ? 'unk' : 'wait';
      const tag = s.rejected ? tr('Signalées') : s.available === false ? tr('Rien trouvé') : levelOf(s.syncLevel);
      return `<button class="lb-opt ${st}" data-id="${esc(s.id)}" role="menuitemradio" aria-checked="${s.id === cur}"${s.available === false ? ' disabled' : ''}><i class="lb-dot"></i><span>${esc(nameOf(s.id))}</span><em>${esc(tag)}</em></button>`;
    }).join('');
    const match = d?.confidence != null ? tr('{n} % de correspondance', { n: (d.confidence * 100).toFixed(1).replace('.', tr(',')) })
      : cur === 'local' ? tr('Fichier du morceau') : '';
    const card = cur ? `<div class="lb-card"><b>${esc(nameOf(cur))}</b><span class="lb-sub">${esc([tr('Source'), match].filter(Boolean).join(' · '))}</span><div class="lb-card-row"><span class="lb-mono">${esc(tr('Décalage'))} : ${fmtOff(offsetOf(player.current?.id))}</span><em class="lb-badge">${esc(levelOf(d.syncLevel))}</em></div></div>` : '';
    pop.innerHTML = `<div class="lb-pop-h">${tr('Source')}</div>${rows}${card}`;
  }
  function closePop() { pop.hidden = true; bar.classList.remove('open'); $('#lyrSrc').setAttribute('aria-expanded', 'false'); }
  async function openPop() {
    srcList = null; renderPop();
    pop.hidden = false; bar.classList.add('open'); $('#lyrSrc').setAttribute('aria-expanded', 'true');
    const id = srcFor = player.current?.id;
    const list = await lyrics.sources();
    if (pop.hidden || srcFor !== id || player.current?.id !== id) return;
    srcList = list; renderPop();
  }
  $('#lyrSrc').onclick = () => (pop.hidden ? openPop() : closePop());
  pop.addEventListener('click', (e) => {
    const o = e.target.closest('.lb-opt');
    if (!o || o.disabled) return;
    closePop();
    if (o.dataset.id !== lyrics.data?.providerId || !lyrics.data?.text) lyrics.choose(o.dataset.id);
  });
  document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !bar.contains(e.target)) closePop(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { e.stopPropagation(); closePop(); } }, true);
  $('#lyrReload').onclick = () => { closePop(); lyrics.refresh(); };
  const goArtist = (e) => {
    const a = e.target.closest('[data-artist]');
    if (!a || (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    close();
    openArtistFrom(a);
  };
  $('#stageArtist').addEventListener('click', goArtist);
  // boutons de fenêtre du plein écran (la barre du haut de l'appli est dessous)
  stage.querySelectorAll('.stage-winctl [data-win]').forEach((b) => b.addEventListener('click', () => ctx.api.window[b.dataset.win]()));
  $('#stageArtist').addEventListener('keydown', goArtist);
  $('#lyrReport').onclick = () => { closePop(); toast(tr('Paroles signalées : Waver cherche une autre source')); lyrics.reject(); };
  lyrics.attach({
    loading() { bar.classList.add('loading'); $('#lyrSrcName').textContent = tr('Recherche…'); $('#lyrReport').disabled = $('#lyrShare').disabled = true; },
    set(d) {
      bar.classList.remove('loading');
      $('#lyrSrcName').textContent = d?.text ? nameOf(d.providerId) : tr('Aucune source');
      $('#lyrShare').disabled = !d?.text;
      $('#lyrReport').disabled = !d?.text || !d.providerId || d.providerId === 'local';
      if (!pop.hidden) { srcList = null; openPop(); }
    },
  });

  // carte à partager : les lignes du titre, la ligne chantée déjà choisie
  async function shareLyrics() {
    closePop();
    const t = player.current;
    if (!t) return;
    if (!lyrics.ready) await lyrics.load();
    if (player.current !== t) return;
    const lines = !lyrics.ready ? [] : view.synced ? view.lines.map((l) => l.text || '') : lyrics.data.text.split(/\r?\n/);
    const kept = lines.map((s, i) => [s.trim(), i]).filter(([s]) => s);
    const at = view.synced ? kept.findIndex(([, i]) => i >= view.active) : 0;
    openShare(t, kept.map(([s]) => s), at < 0 ? kept.length - 1 : at);
  }
  $('#lyrShare').onclick = shareLyrics;

  // ---------- afficher ou masquer les paroles ----------
  // Masquées : la pochette glisse au centre, les paroles s'effacent et la barre des paroles (source, décalage) remonte
  // dans le cadre ; rien n'est cherché ni calculé. Affichées : tout revient à sa place, les lignes arrivent en vague.
  // Le choix est retenu.
  let lyricsOn = prefs.get('stageLyrics', true);
  const loadLyrics = () => { if (lyricsOn) lyrics.load(); };
  const syncLyrics = () => {
    const b = $('#stLyrics');
    stage.classList.toggle('no-lyrics', !lyricsOn);
    b.setAttribute('aria-pressed', String(lyricsOn));
    b.title = lyricsOn ? tr('Masquer les paroles') : tr('Afficher les paroles');
    bar.inert = !lyricsOn;
  };
  function toggleLyrics() {
    lyricsOn = !lyricsOn;
    prefs.set('stageLyrics', lyricsOn);
    closePop();
    syncLyrics();
    cover3d.moved();
    setTimeout(() => cover3d.moved(), 750); // pochette arrivée
    if (!lyricsOn) return;
    loadLyrics();
    view.jump(player.time + offsetOf(player.current?.id), { reveal: true });
  }
  $('#stLyrics').onclick = toggleLyrics;
  syncLyrics();

  // « … » : le menu du titre en cours ; ce qui change de page ferme le plein écran
  $('#stMore').onclick = (e) => {
    const t = player.current;
    if (!t) return;
    const r = e.currentTarget.getBoundingClientRect();
    ctx.actions.trackMenu({ clientX: r.left, clientY: r.bottom + 8, timeStamp: e.timeStamp }, [t.id]);
  };
  ctx.router.on('change', () => { if (isOpen() && !ctx.router.quiet) close(); });

  async function applyTone(t) {
    if (!meshReady) return; // écran jamais ouvert, démarrage en cours : les couleurs suivent dès que le fond est prêt
    const tok = ++toneToken;
    const url = t?.cover ? coverUrl(t.cover) : null;
    const [pal, bg, mp] = url ? await Promise.all([palette(url), meshOn ? null : blurredBackdrop(url, ctx.settings.get('stageBlur'), 0.82), meshOn ? meshPalette(url) : null]) : [[], null, null];
    if (tok !== toneToken) return;
    if (meshOn) mesh.setColors(mp);
    const cols = pal.length ? pal.map((c) => glow(c)) : FALLBACK;
    ['--c1', '--c2', '--c3'].forEach((v, i) => stage.style.setProperty(v, cols[i] || cols[0]));
    const img = $('#stageImg');
    img.style.backgroundImage = bg ? `url("${bg}")` : 'none';
    replay(img, 'swap');
  }

  function update() {
    const t = player.current;
    const changed = shownId !== (t?.id || null);
    shownId = t?.id || null;
    if (changed) closePop();
    $('#stageCover').innerHTML = t ? art(t.cover, { name: t.title }) : '';
    $('#stageTitle').innerHTML = t ? esc(t.title || '') + explicitTag(t) : '';
    // logo de l'artiste principal s'il est dans l'index local (aucune requête au changement de morceau), sinon son nom
    const wm = wordmarkForTrack(t);
    // le nom de chaque artiste (ou le logo du principal) mène à son profil ; pas de photo à côté : la ligne est centrée
    // sous le titre, comme lui
    const people = t ? artistsOf(t).filter((a) => !/inconnu|unknown artist|неизвестный исполнитель/i.test(a.name)) : [];
    const attrs = (a) => (a ? ` data-artist="${esc(a.name)}"${a.id ? ` data-artist-id="${esc(a.id)}"` : ''} title="${esc(tr('Voir le profil de {name}', { name: a.name }))}"` : '');
    const who = wm
      ? `<img class="stage-wordmark${wm.tone === 'dark' ? ' dark-ink' : ''}${people[0] ? ' stage-artist-link' : ''}" src="${esc(wm.url)}" alt="${esc(t.artist)}"${people[0] ? `${attrs(people[0])} role="link" tabindex="0"` : ` title="${esc(t.artist)}"`}>`
      : people.length ? people.map((a) => `<span class="stage-artist-link" role="link" tabindex="0"${attrs(a)}>${esc(a.name)}</span>`).join(', ') : esc(t?.artist || '');
    $('#stageArtist').innerHTML = t
      ? `<span class="stage-artist-name${wm ? ' has-wm' : ''}">${who}${t.album && t.album !== t.title ? ` <span class="sep">—</span> ${esc(t.album)}` : ''}</span>`
      : '';
    $('#stageFormat').innerHTML = qualityBadge(t) || esc(t?.format ? formatLine(t.format) : '');
    const c = player.queue.context;
    $('#stageContext').innerHTML = c?.label ? tr('Lecture depuis {name}', { name: `<b>${esc(c.label)}</b>` }) : '';
    if (changed && isOpen()) { replay($('#stageCover'), 'swap'); replay($('#stageMeta'), 'swap'); }
    applyTone(t);
    syncLabel();
    if (isOpen()) loadLyrics();
  }
  // morph : la pochette de la barre du haut s'agrandit jusqu'à sa place dans le plein écran (450 ms, courbe des
  // feuilles iOS), et y retourne à la fermeture (300 ms, ease-out). Transform seulement : le compositeur s'en charge.
  // Sans pochette visible dans la barre, ou avec « réduire les animations », l'écran s'ouvre comme avant.
  let morphAnim = null, morphTimer = 0;
  const still = () => !!ctx.settings.get('reduceMotion') || calmSystem();
  // pochette 3D : flottement, inclinaison vers le pointeur, reflet, ombre mobile, recul à la pause
  // option « Pochette 3D » (Réglages → Apparence) : coupée, la pochette reste à plat et recule seulement à la pause
  const flat = () => still() || !ctx.settings.get('cover3d');
  const cover3d = createCover3d({
    area: $('#stageCover3d'), tilt: $('#stageTilt'), glare: $('#stageTilt .stage-glare i'), shadow: $('#stageCover3d .stage-shadow'),
    isActive: () => isOpen() || performance.now() < closingUntil, still: flat, playing: () => player.playing,
  });
  const barRect = () => { const r = $('#dockCover')?.getBoundingClientRect(); return r && r.width > 4 && r.height > 4 ? r : null; };
  const pose = (a, b) => `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width}, ${a.height / b.height})`;
  function morph(fromBar) {
    const cover = $('#stageCover'), bar = barRect(), r = cover.getBoundingClientRect();
    morphAnim?.cancel(); morphAnim = null;
    if (!bar || !r.width) return;
    const frames = [{ transformOrigin: '0 0', transform: pose(bar, r) }, { transformOrigin: '0 0', transform: 'none' }];
    morphAnim = fromBar
      ? cover.animate(frames, { duration: 450, easing: 'cubic-bezier(.32, .72, 0, 1)' })
      : cover.animate(frames.reverse(), { duration: 300, easing: 'cubic-bezier(.23, 1, .32, 1)', fill: 'forwards' });
  }
  // Une fois l'ouverture finie, l'application entière est cachée sous le plein écran, qui est opaque : elle n'est plus
  // dessinée ni recomposée (stage.css, body.stage-covered). Elle revient juste avant la fermeture, au même endroit.
  // Sans ça, chaque image du plein écran repassait aussi sur toutes les couches de la page du dessous.
  let coverTimer = 0, focused = null;
  function coverApp() {
    if (!isOpen()) return;
    const el = document.activeElement;
    // au clavier : le champ ou le bouton en cours (masqué, il perd le focus) le retrouve à la fermeture
    focused = el && el !== document.body && !stage.contains(el) && el.matches(':focus-visible') ? el : null;
    document.body.classList.add('stage-covered');
  }
  function uncoverApp() {
    clearTimeout(coverTimer);
    if (!document.body.classList.contains('stage-covered')) return;
    document.body.classList.remove('stage-covered');
    if (focused?.isConnected && !stage.contains(document.activeElement)) focused.focus({ preventScroll: true });
    focused = null;
  }
  // ---------- barre des tâches ----------
  // Fenêtre agrandie : l'écran couvre aussi la barre des tâches, et la rend à la fermeture. Le bouton (ou F11) change
  // d'avis ; le choix est retenu. Une fenêtre plus petite n'est jamais agrandie toute seule.
  let full = false, ours = false, fullTimer = 0, openedAt = 0;
  const fullBtn = $('#stageFull');
  function syncFull() {
    fullBtn.setAttribute('aria-pressed', String(full));
    fullBtn.title = `${full ? tr('Afficher la barre des tâches') : tr('Masquer la barre des tâches')} (F11)`;
  }
  syncFull();
  ctx.api.window.onState?.((st) => {
    if (typeof st?.fullscreen !== 'boolean') return;
    full = st.fullscreen;
    if (!full) ours = false;
    syncFull();
  });
  function setFull(on) {
    clearTimeout(fullTimer);
    if (isOpen()) { ours = on; ctx.settings.set('hideTaskbar', on); }
    ctx.api.window.fullscreen(on);
  }
  const toggleFull = () => setFull(!full);
  fullBtn.onclick = toggleFull;
  // la fenêtre change de taille pendant l'ouverture : la pochette continue son trajet vers sa nouvelle place
  addEventListener('resize', () => {
    if (!isOpen() || !morphAnim || performance.now() - openedAt > 430) return;
    const t = morphAnim.currentTime;
    morphAnim.cancel(); // sa place se mesure sans l'animation en cours
    morph(true);
    if (morphAnim) morphAnim.currentTime = t;
  });
  function open() {
    if (!player.current) return toast(tr('Lance un titre d’abord'));
    stage.classList.remove('warm');
    if (!isOpen()) {
      openedAt = performance.now();
      clearTimeout(fullTimer);
      if (!full && ctx.settings.get('hideTaskbar') && !document.body.classList.contains('mac')) { ours = true; ctx.api.window.fullscreen(true, true); }
    }
    prepareMesh();
    clearTimeout(morphTimer);
    clearTimeout(coverTimer);
    if (!isOpen()) coverTimer = setTimeout(coverApp, 700); // fondu (260 ms), glissement (420 ms) et morph (450 ms) terminés
    cover3d.reset();
    const morphing = !still() && !!barRect();
    stage.classList.toggle('morph', morphing);
    document.body.classList.add('stage-open');
    stage.setAttribute('aria-hidden', 'false');
    update();
    if (morphing) morph(true); else { morphAnim?.cancel(); morphAnim = null; }
    loadLyrics();
    mesh?.wake();
    cover3d.start();
    if (lyricsOn) requestAnimationFrame(() => view.jump(player.time + offsetOf(player.current?.id), { reveal: true }));
  }
  function close() {
    if (!isOpen()) return;
    uncoverApp();
    cover3d.reset();
    if (stage.classList.contains('morph') && !still()) morph(false);
    document.body.classList.remove('stage-open');
    clearTimeout(morphTimer);
    morphTimer = setTimeout(() => { stage.classList.remove('morph'); morphAnim?.cancel(); morphAnim = null; }, 360);
    stage.setAttribute('aria-hidden', 'true');
    closingUntil = performance.now() + 520;
    // la barre des tâches revient une fois l'écran refermé (la fenêtre change de taille : rien ne doit sauter)
    clearTimeout(fullTimer);
    if (ours) fullTimer = setTimeout(() => { if (full) ctx.api.window.fullscreen(false); ours = false; }, 340);
  }


  const sync3d = () => { $('#stageCover3d').classList.toggle('flat', !ctx.settings.get('cover3d')); cover3d.reset(); if (isOpen()) cover3d.start(); };
  sync3d();

  let blurTimer = 0;
  ctx.settings.on('change', (k) => {
    if (k === 'cover3d' || k === 'reduceMotion' || k === '*') sync3d();
    if (k !== 'stageBlur') return;
    clearTimeout(blurTimer); blurTimer = setTimeout(() => applyTone(player.current), 180);
  });

  $('#stageClose').onclick = close;
  // pointeur sur la flèche de fermeture : l'application est déjà redessinée dessous quand le clic arrive
  $('#stageClose').addEventListener('pointerenter', uncoverApp);
  $('#stageClose').addEventListener('pointerleave', () => { clearTimeout(coverTimer); if (isOpen()) coverTimer = setTimeout(coverApp, 700); });
  player.on('track', update);
  player.on('state', () => { if (isOpen()) cover3d.sync(); });
  // un logo enregistré pendant la lecture : l'en-tête du plein écran le prend tout de suite
  ctx.wmListeners?.add(() => { if (player.current && isOpen()) update(); });

  // l'écran posé invisible une fois après le démarrage (core/warm.js)
  function warm() {
    if (isOpen()) return null;
    prepareMesh();
    stage.classList.add('warm');
    mesh?.warm();
    return () => stage.classList.remove('warm');
  }

  return {
    warm,
    open, close, isOpen, toggleLyrics, shareLyrics, toggleFull, isFull: () => full,
    toggle: () => (isOpen() ? close() : open()),
    frame: (time) => { if (isOpen() && lyricsOn) view.update(time + offsetOf(player.current?.id)); },
  };
}
