// Lecteur (barre du haut) : transport à gauche, « écran » au centre (pochette, titre, artiste — album,
// progression ; le logo Waver quand rien ne joue), outils à droite (volume, sortie audio, paroles, file, mini-lecteur).
import { $, esc, fmtTime, replay, THUMB } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { setIcon, waverMark } from '../ui/icons.js';
import { art, qualityBadge, explicitTag } from '../ui/media.js';
import { makeSlider, setSlider } from '../ui/slider.js';
import { openMenu, toast } from '../ui/overlays.js';
import { albumKey } from '../state/library.js';
import { artistLinks, openArtistFrom } from '../ui/artists.js';

export const canChooseOutput = () => !!navigator.mediaDevices?.enumerateDevices && 'setSinkId' in AudioContext.prototype;
export async function listOutputs() {
  if (!canChooseOutput()) return [];
  try {
    return (await navigator.mediaDevices.enumerateDevices())
      .filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications')
      .map((d, i) => ({ id: d.deviceId, name: d.label || tr('Sortie audio {n}', { n: i + 1 }) }));
  } catch { return []; }
}
const showAlbum = (t) => !!t.album && t.album !== 'Singles' && t.album !== t.title;
const albumAnchor = (t) => (!ctx.lib.isTransient(t.id) && ctx.lib.albumByKey.has(albumKey(t)) ? `<a data-album="${esc(albumKey(t))}">${esc(t.album)}</a>`
  : t.albumId ? `<a data-release="${esc(t.albumId)}">${esc(t.album)}</a>` : `<span>${esc(t.album)}</span>`);

// écrit un texte seulement s'il change : réécrire le même refait quand même la mise en page (4 fois par seconde ici)
const put = (el, text) => { if (el.textContent !== text) el.textContent = text; };

export function initDock({ toggleStage, togglePanel, toggleMini }) {
  const { player, col, router } = ctx;
  let seeking = false;
  $('#lcdIdle').innerHTML = waverMark({ size: 30 });

  const bar = $('#dock'), root = document.body;
  const untint = () => { bar.classList.remove('tinted'); root.classList.remove('cover-tint'); };
  // Fond neutre, comme Apple Music : la pochette du titre en cours ne teinte plus l'application (ni le fond, ni la
  // barre). Elle reste visible dans l'écran du lecteur.
  function tintBar() { untint(); }

  // Changement de titre : l'ancienne pochette glisse et s'efface pendant que la nouvelle arrive (du côté d'où vient
  // le titre : la droite pour « suivant », la gauche pour « précédent ») ; le titre et l'artiste montent en fondu,
  // l'ancien texte s'en va par le haut ; la progression revient à zéro en glissant.
  let lastIndex = -1;
  function swapTrack(t) {
    const cov = $('#dockCover'), meta = $('#dockMeta'), idx = player.queue?.index ?? -1;
    const dir = idx >= 0 && lastIndex >= 0 && idx < lastIndex ? -1 : 1;
    lastIndex = idx;
    for (const old of cov.querySelectorAll('.lcd-art:not(.out)')) {
      old.classList.remove('in'); old.style.setProperty('--dir', dir); old.classList.add('out');
      setTimeout(() => old.remove(), 500);
    }
    if (t) {
      const a = document.createElement('div');
      a.className = 'lcd-art in'; a.style.setProperty('--dir', dir); a.innerHTML = art(t.cover, { name: t.title, size: THUMB });
      cov.append(a);
    }
    // le texte qui s'en va : une copie inerte posée exactement sur l'ancien
    if (meta.textContent.trim() && document.body.classList.contains('has-track')) {
      meta.parentElement.querySelectorAll('.lcd-ghost').forEach((g) => g.remove());
      const g = meta.cloneNode(true);
      g.removeAttribute('id'); g.querySelectorAll('[id]').forEach((e) => e.removeAttribute('id'));
      g.className = 'lcd-meta lcd-ghost'; g.setAttribute('aria-hidden', 'true'); g.inert = true;
      g.style.top = `${meta.offsetTop}px`;
      meta.after(g); setTimeout(() => g.remove(), 450);
    }
    replay(meta, 'swap');
    const seek = $('#seekBar');
    replay(seek, 'seek-reset'); clearTimeout(swapTrack.timer);
    swapTrack.timer = setTimeout(() => seek.classList.remove('seek-reset'), 700);
  }

  function updateTrack() {
    const t = player.current;
    const cov = $('#dockCover'), changed = cov.dataset.id !== (t?.id || '');
    if (changed) { cov.dataset.id = t?.id || ''; swapTrack(t); }
    $('#dockTitle').innerHTML = t ? esc(t.title) + explicitTag(t) : esc(tr('Rien en lecture'));
    $('#dockArtist').innerHTML = t ? `${artistLinks(t)}${showAlbum(t) ? ` <span class="sep">—</span> ${albumAnchor(t)}` : ''}` : '';
    tintBar(t);
    $('#dockQuality').innerHTML = qualityBadge(t);
    document.body.classList.toggle('has-track', !!t);
    updateLike();
    updateTime();
  }
  function updateLike() {
    const t = player.current, on = !!t && col.isLiked(t.id);
    for (const b of [$('#likeBtn'), $('#stLike')]) {
      b.classList.toggle('on', on);
      setIcon(b, on ? 'heartFill' : 'heart');
      b.title = on ? tr('Retirer des coups de cœur') : tr('Ajouter aux coups de cœur');
    }
  }
  function updateState() {
    const playing = player.playing;
    setIcon($('#playBtn'), playing ? 'pause' : 'play');
    setIcon($('#stPlay'), playing ? 'st-pause' : 'st-play');
    document.body.classList.toggle('playing', playing);
    document.title = playing && player.current ? `${player.current.title} · ${player.current.artist}` : 'Waver';
  }
  function updateModes() {
    for (const id of ['#shuffleBtn', '#stShuffle']) $(id).classList.toggle('on', player.shuffle);
    for (const id of ['#repeatBtn', '#stRepeat']) {
      const b = $(id);
      b.classList.toggle('on', player.repeat !== 'off');
      setIcon(b, player.repeat === 'one' ? 'repeat1' : 'repeat');
      b.title = { off: tr('Répéter : non'), all: tr('Répéter : tout'), one: tr('Répéter : ce titre') }[player.repeat];
    }
  }
  function updateVolume() {
    const v = player.muted ? 0 : player.volume;
    // « sans limiteur » : le curseur va jusqu'à 200 %
    for (const id of ['#volBar', '#stVol']) { setSlider($(id), v / player.maxVolume); $(id).title = `${Math.round(v * 100)} %`; }
    for (const id of ['#volBtn', '#muteBtn']) setIcon($(id), v === 0 ? 'mute' : v < 0.5 ? 'volLow' : 'vol');
    setIcon($('#stMute'), v === 0 ? 'st-mute' : v < 0.34 ? 'st-vol1' : v < 0.67 ? 'st-vol2' : 'st-vol');
  }
  const seekBars = [$('#seekBar'), $('#stSeek')], timeCur = $('#timeCur'), stTimeCur = $('#stTimeCur'), timeDur = $('#timeDur'), stTimeDur = $('#stTimeDur');
  function updateTime() {
    if (seeking) return;
    const d = player.duration, c = player.time, p = d ? c / d : 0;
    for (const el of seekBars) setSlider(el, p);
    const now = fmtTime(c);
    put(timeCur, now); put(stTimeCur, now);
    // l'écran montre le temps restant, comme un lecteur de bureau
    const left = d ? fmtTime(Math.max(0, d - c)) : '0:00';
    put(timeDur, d ? `−${left}` : left); put(stTimeDur, d ? `-${left}` : left);
  }

  // ---- branchements ----
  const bind = (ids, fn) => ids.forEach((id) => { $(id).onclick = fn; });
  bind(['#playBtn', '#stPlay'], () => (player.current ? player.toggle() : ctx.actions.shuffleList([...ctx.lib.saved])));
  bind(['#nextBtn', '#stNext'], () => player.next());
  bind(['#prevBtn', '#stPrev'], () => player.prev());
  bind(['#shuffleBtn', '#stShuffle'], () => player.toggleShuffle());
  bind(['#repeatBtn', '#stRepeat'], () => player.cycleRepeat());
  bind(['#muteBtn', '#stMute'], () => player.toggleMute());
  bind(['#likeBtn', '#stLike'], () => { const t = player.current; if (t) col.toggleLike(t.id); });
  $('#dockCover').onclick = () => toggleStage();
  $('#lyricsBtn').onclick = () => togglePanel('lyrics');
  $('#queueBtn').onclick = () => togglePanel('queue');
  $('#miniBtn').onclick = () => toggleMini();
  // « … » de l'écran : le menu du titre en cours, plus le plein écran et le mini-lecteur
  $('#lcdMore').onclick = (e) => {
    const t = player.current;
    if (!t) return;
    const r = e.currentTarget.getBoundingClientRect();
    const at = { clientX: r.right - 240, clientY: r.bottom + 8, timeStamp: e.timeStamp };
    ctx.actions.trackMenu(at, [t.id], {
      extra: [
        { icon: 'expand', text: tr('Lecteur plein écran'), run: () => toggleStage() },
        { icon: 'mini', text: tr('Mini-lecteur'), run: () => toggleMini() },
      ],
    });
  };
  $('#dockArtist').addEventListener('click', (e) => {
    // le profil d'un artiste s'ouvre toujours ; l'album : celui de la bibliothèque ou sa page en ligne
    const a = e.target.closest('[data-artist]'), al = e.target.closest('[data-album]'), rel = e.target.closest('[data-release]');
    if (a) openArtistFrom(a);
    else if (al) router.go('album', al.dataset.album);
    else if (rel) router.go('release', rel.dataset.release);
  });

  for (const id of ['#seekBar', '#stSeek']) {
    const el = $(id);
    makeSlider(el, {
      get: () => (player.duration ? player.time / player.duration : 0),
      step: 0.02,
      onInput: (p) => {
        seeking = true;
        for (const s of ['#seekBar', '#stSeek']) setSlider($(s), p);
        $('#timeCur').textContent = $('#stTimeCur').textContent = fmtTime(p * player.duration);
        $('#stTimeDur').textContent = `-${fmtTime(Math.max(0, (1 - p) * player.duration))}`;
      },
      onCommit: (p) => { seeking = false; player.seek(p * player.duration); },
    });
  }
  $('#seekBar').addEventListener('pointermove', (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    $('#hoverTime').textContent = fmtTime(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * player.duration);
  });
  for (const id of ['#volBar', '#stVol']) makeSlider($(id), { get: () => player.volume / player.maxVolume, onInput: (p) => player.setVolume(p * player.maxVolume) });
  // volume : l'icône ouvre (ou ferme) le panneau du curseur, qui reste ouvert pendant le réglage ; un clic ailleurs ou
  // Échap le ferme. Dans le panneau, l'icône de gauche coupe ou rétablit le son
  const vol = $('#volume');
  const setVolOpen = (on) => { vol.classList.toggle('open', on); $('#volBtn').setAttribute('aria-expanded', String(on)); };
  $('#volBtn').onclick = () => setVolOpen(!vol.classList.contains('open'));
  document.addEventListener('pointerdown', (e) => { if (vol.classList.contains('open') && !vol.contains(e.target)) setVolOpen(false); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && vol.classList.contains('open')) setVolOpen(false); });
  // molette sur le volume (icône ou curseur) et sur le curseur du plein écran
  for (const id of ['#volume', '.stage-vol']) {
    $(id).addEventListener('wheel', (e) => { e.preventDefault(); player.setVolume(player.volume - Math.sign(e.deltaY) * 0.05); }, { passive: false });
  }

  if (!canChooseOutput()) $('#outBtn').hidden = true;
  $('#outBtn').onclick = async (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const outs = await listOutputs();
    const cur = player.cfg.sinkId;
    const pick = (id, name) => { player.setAudio({ sinkId: id }); toast(tr('Son sur : {name}', { name }), { icon: 'speaker' }); };
    openMenu({ clientX: r.right - 280, clientY: r.bottom + 8, timeStamp: e.timeStamp }, [
      { label: tr('Sortie audio') },
      { icon: 'speaker', text: tr('Sortie du système'), checked: !cur, run: () => pick('', tr('sortie du système')) },
      ...outs.map((o) => ({ icon: 'speaker', text: o.name, checked: o.id === cur, run: () => pick(o.id, o.name) })),
    ]);
  };

  player.on('track', updateTrack);
  player.on('state', updateState);
  player.on('mode', updateModes);
  player.on('volume', updateVolume);
  player.on('audio', updateVolume);
  player.on('time', updateTime);
  player.on('buffer', (b) => document.body.classList.toggle('buffering', !!b));
  col.on('likes', updateLike);

  updateTrack(); updateState(); updateModes(); updateVolume();
  return { updateTime };
}
