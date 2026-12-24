// Fenêtre principale.
import { BrowserWindow, shell, app } from 'electron';
import { PRELOAD_FILE } from './core/paths.js';
import { windowIcon, dressWindow } from './taskbar.js';

// hidden : ouverte par l'entrée de démarrage, la fenêtre apparaît réduite dans la barre des tâches
// effects : window-effects.js — couleur du cadre selon le thème, posée dès la création
export function createMainWindow({ hidden = false, effects = null } = {}) {
  const isMac = process.platform === 'darwin';
  const win = new BrowserWindow({
    width: 1320, height: 860, minWidth: 960, minHeight: 620,
    title: 'Waver', icon: windowIcon(),
    backgroundColor: '#000000', ...(effects ? effects.windowOptions() : {}), show: false,
    frame: isMac, titleBarStyle: isMac ? 'hiddenInset' : undefined,
    trafficLightPosition: { x: 18, y: 18 },
    webPreferences: {
      preload: PRELOAD_FILE,
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      backgroundThrottling: false, spellcheck: false,
      devTools: !app.isPackaged, // Waver installé : pas d'inspecteur dans l'interface
    },
  });
  dressWindow(win);
  effects?.attach(win);
  // Démarrage réduit (--minimized, ouverture de session) : minimize() sur une fenêtre jamais montrée la montre
  // réduite ET l'active (SW_SHOWMINIMIZED), ce qui vole le premier plan à l'application en cours. On la montre
  // d'abord sans l'activer, puis on la réduit : elle arrive dans la barre des tâches sans prendre le focus.
  win.once('ready-to-show', () => {
    if (!hidden) return win.show();
    win.showInactive();
    win.minimize();
  });
  win.on('maximize', () => win.webContents.send('window:state', { maximized: true }));
  win.on('unmaximize', () => win.webContents.send('window:state', { maximized: false }));
  win.on('enter-full-screen', () => win.webContents.send('window:state', { fullscreen: true }));
  win.on('leave-full-screen', () => win.webContents.send('window:state', { fullscreen: false }));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('waver://')) e.preventDefault(); });
  win.loadURL('waver://app/index.html');
  return win;
}
