// Mini-lecteur et boutons de la miniature de la barre des tâches (Windows).
//
// La fenêtre principale reste la seule à jouer la musique : elle envoie ici l'état du lecteur (titre, pochette,
// lecture/pause, position) et reçoit les commandes. Ce module relaie cet état
//   - au mini-lecteur : barre sans cadre, toujours au premier plan, avec les paroles synchronisées (waver://app/mini.html) ;
//   - aux boutons de la miniature (survol de l'icône Waver dans la barre des tâches) : ♥ ⏮ ▶ ⏭.
// Les icônes de ces boutons sont dessinées par l'interface (jeu d'icônes de Waver) et reçues en PNG.
import { BrowserWindow, ipcMain, nativeImage, screen, app } from 'electron';
import { PRELOAD_FILE } from './core/paths.js';
import { windowIcon } from './taskbar.js';

const str = (v, max = 500) => String(v ?? '').slice(0, max);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const COMMANDS = new Set(['toggle', 'next', 'prev', 'like', 'seek', 'shuffle', 'repeat']);
const ICONS = ['play', 'pause', 'prev', 'next', 'heart', 'heartFill'];
const LABELS = ['like', 'unlike', 'prev', 'play', 'pause', 'next', 'title'];
const COVER = /^waver:\/\/app\/cover\/[^/]+$/;
const RAISE_MS = 1000; // remontée régulière du mini-lecteur au-dessus des applis en plein écran
const RESUME_MS = 30_000; // après un plantage, la musique ne reprend plus toute seule passé ce délai
const W = 380, H_MIN = 68, H_MAX = 104; // largeur fixe ; la hauteur suit la présence de paroles

// paroles synchronisées : [{ t, text }], bornées
function cleanLyrics(o) {
  if (!o || typeof o !== 'object' || !Array.isArray(o.lines)) return { id: '', lines: [] };
  return {
    id: str(o.id, 40), pending: !!o.pending,
    lines: o.lines.slice(0, 600).map((l) => ({ t: Math.max(0, num(l?.t)), text: str(l?.text, 200) })),
  };
}

// état venu de l'interface, borné et vérifié
function clean(s) {
  if (!s || typeof s !== 'object') return null;
  const t = s.track && typeof s.track === 'object' ? s.track : null;
  return {
    track: t ? {
      id: str(t.id, 40), title: str(t.title, 300), artist: str(t.artist, 300), album: str(t.album, 300),
      cover: COVER.test(str(t.cover, 600)) ? str(t.cover, 600) : '',
    } : null,
    playing: !!s.playing, liked: !!s.liked, shuffle: !!s.shuffle, repeat: str(s.repeat, 8),
    time: num(s.time), duration: num(s.duration), at: num(s.at),
  };
}

export function createMiniPlayer({ getWindow }) {
  let mini = null;
  let state = { track: null, playing: false, liked: false, shuffle: false, repeat: 'off', time: 0, duration: 0, at: 0 };
  let lyrics = { id: '', lines: [] };
  let prefs = { onTop: true, auto: false };
  let resume = null; // interface rechargée après un plantage : position où reprendre la musique (crash-guard.js)
  let autoOpened = false; // ouvert tout seul à la réduction de Waver : refermé quand Waver revient
  const icons = {};
  const labels = {};
  const alive = () => (mini && !mini.isDestroyed() ? mini : null);
  const fromMain = (e) => e.sender === getWindow()?.webContents;
  const fromMini = (e) => e.sender === alive()?.webContents;

  function command(cmd, arg) {
    if (cmd === 'show-main') {
      const w = getWindow();
      if (w) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); }
      return;
    }
    if (cmd === 'close') { alive()?.close(); return; }
    if (cmd === 'height') {
      const m = alive();
      if (m) { const h = Math.round(Math.max(H_MIN, Math.min(H_MAX, num(arg)))); const [, cur] = m.getContentSize(); if (cur !== h) m.setContentSize(W, h); }
      return;
    }
    if (COMMANDS.has(cmd)) getWindow()?.webContents.send('mini:command', { cmd, arg: num(arg) });
  }

  // l'interface est revenue avec son titre, en pause : même position, et lecture si la musique jouait
  function takeUp() {
    const r = resume, page = getWindow()?.webContents;
    resume = null;
    if (!page || Date.now() - r.at > RESUME_MS) return;
    if (alive()) page.send('mini:open', true);
    if (state.playing) return;
    // autre titre : le plantage a suivi de près un changement de titre, l'interface n'avait gardé que le précédent
    if (state.track.id === r.id && r.time) page.send('mini:command', { cmd: 'seek', arg: r.time });
    if (r.playing) page.send('mini:command', { cmd: 'toggle', arg: 0 });
  }

  // boutons de la miniature : recalculés à chaque changement (icône lecture/pause, cœur plein/vide)
  function thumbar() {
    if (process.platform !== 'win32' || !icons.play) return;
    const flags = state.track ? [] : ['disabled'];
    const buttons = [
      { tooltip: state.liked ? labels.unlike : labels.like, icon: state.liked ? icons.heartFill : icons.heart, flags, click: () => command('like') },
      { tooltip: labels.prev, icon: icons.prev, flags, click: () => command('prev') },
      { tooltip: state.playing ? labels.pause : labels.play, icon: state.playing ? icons.pause : icons.play, flags, click: () => command('toggle') },
      { tooltip: labels.next, icon: icons.next, flags, click: () => command('next') },
    ];
    for (const w of [getWindow()]) {
      if (w && w.isVisible()) { try { w.setThumbarButtons(buttons); } catch { /* fenêtre en cours de fermeture */ } }
    }
  }

  // Toujours au premier plan, même devant une appli en plein écran : au niveau « floating », Windows le range derrière la
  // barre des tâches. Un jeu ou un lecteur vidéo qui se met lui aussi au premier plan passe devant en s'ouvrant : le
  // mini-lecteur remonte donc régulièrement, sans jamais prendre le clavier.
  let raising = 0;
  function pin() {
    clearInterval(raising);
    const m = alive();
    if (!m) return;
    m.setAlwaysOnTop(prefs.onTop, 'screen-saver');
    if (prefs.onTop) raising = setInterval(() => { const w = alive(); if (w?.isVisible() && !w.isMinimized()) w.moveTop(); }, RAISE_MS);
  }

  function open() {
    if (alive()) { mini.show(); mini.focus(); return; }
    const main = getWindow();
    const area = screen.getDisplayMatching(main ? main.getBounds() : screen.getPrimaryDisplay().bounds).workArea;
    // s'ouvre en haut de l'écran, centré ; on peut ensuite le déplacer en le faisant glisser
    const b = { width: W, height: H_MIN, x: Math.round(area.x + (area.width - W) / 2), y: area.y + 4 };
    mini = new BrowserWindow({
      ...b, useContentSize: true,
      title: labels.title || 'Mini-lecteur', icon: windowIcon(),
      frame: false, resizable: false, maximizable: false, minimizable: true, fullscreenable: false,
      alwaysOnTop: prefs.onTop, transparent: true, backgroundColor: '#00000000', hasShadow: false, show: false, roundedCorners: false, skipTaskbar: true,
      webPreferences: {
        preload: PRELOAD_FILE,
        contextIsolation: true, sandbox: true, nodeIntegration: false,
        backgroundThrottling: false, spellcheck: false,
        devTools: !app.isPackaged, // Waver installé : pas d'inspecteur dans le renderer
      },
    });
    pin();
    mini.setMenu(null);
    mini.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    mini.webContents.on('will-navigate', (e) => e.preventDefault());
    mini.once('ready-to-show', () => mini.showInactive());
    mini.on('closed', () => { clearInterval(raising); mini = null; autoOpened = false; getWindow()?.webContents.send('mini:open', false); });
    mini.loadURL('waver://app/mini.html');
    main?.webContents.send('mini:open', true);
  }

  ipcMain.on('mini:state', (e, s) => {
    if (!fromMain(e)) return;
    const next = clean(s);
    if (!next) return;
    state = next;
    alive()?.webContents.send('mini:state', state);
    thumbar();
    if (resume && state.track) takeUp();
  });
  ipcMain.on('mini:lyrics', (e, o) => {
    if (!fromMain(e)) return;
    lyrics = cleanLyrics(o);
    alive()?.webContents.send('mini:lyrics', lyrics);
  });
  ipcMain.on('mini:prefs', (e, o) => {
    if (!fromMain(e) || !o || typeof o !== 'object') return;
    prefs = { onTop: !!o.onTop, auto: !!o.auto };
    pin();
  });
  ipcMain.on('mini:icons', (e, o) => {
    if (!fromMain(e) || !o || typeof o !== 'object') return;
    for (const k of ICONS) {
      const url = str(o.icons?.[k], 20000);
      if (url.startsWith('data:image/png;base64,')) icons[k] = nativeImage.createFromDataURL(url);
    }
    for (const k of LABELS) labels[k] = str(o.labels?.[k], 80);
    alive()?.setTitle(labels.title || 'Mini-lecteur');
    thumbar();
  });
  ipcMain.on('mini:toggle', (e) => {
    if (!fromMain(e) && !fromMini(e)) return;
    try { if (alive()) mini.close(); else open(); } catch (err) { console.error('[mini-lecteur]', err); }
  });
  ipcMain.on('mini:command', (e, cmd, arg) => { if (fromMini(e)) command(str(cmd, 20), arg); });
  ipcMain.handle('mini:get', () => state);
  ipcMain.handle('mini:getLyrics', () => lyrics);

  return {
    // pour la trace d'un plantage : ce que Waver faisait, sans le titre
    context: () => ({ playing: state.playing, mini: !!alive() }),
    // la page principale va être rechargée après un plantage : ce qui jouait est retenu, puis affiché en pause
    reloading({ resume: again }) {
      const now = Date.now(), time = state.time + (state.playing ? Math.max(0, now - state.at) / 1000 : 0);
      resume = { at: now, id: state.track?.id, playing: again && state.playing, time: state.duration ? Math.min(time, state.duration) : time };
      state = { ...state, playing: false, time: resume.time, at: now };
      alive()?.webContents.send('mini:state', state);
      thumbar();
    },
    // la fenêtre principale réaffiche ses boutons quand elle réapparaît (Windows les oublie quand elle est cachée)
    attach(win) {
      win.on('show', thumbar);
      win.on('restore', thumbar);
      // ouverture automatique : Waver réduit pendant qu'un titre est chargé → mini-lecteur ; Waver revient → on le ferme
      win.on('minimize', () => {
        if (!prefs.auto || !state.track || alive()) return;
        try { open(); autoOpened = true; } catch (err) { console.error('[mini-lecteur]', err); }
      });
      const back = () => { if (autoOpened && alive()) mini.close(); autoOpened = false; };
      win.on('restore', back);
      win.on('focus', back);
      win.on('closed', () => alive()?.close());
    },
  };
}
