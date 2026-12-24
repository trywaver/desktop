// Démarrage avec l'ordinateur (réduit) et croix qui réduit Waver au lieu de le quitter.
//
//   « Lancer Waver au démarrage » : entrée de démarrage de Windows (élément d'ouverture de session sur macOS) qui
//     lance Waver avec --minimized : la fenêtre s'ouvre réduite dans la barre des tâches, prête à jouer.
//     Activé par défaut : au premier lancement de Waver installé, l'entrée est créée une fois (repère startup.json) ;
//     coupée ensuite dans les Réglages (ou le Gestionnaire des tâches), elle le reste.
//   « La croix réduit Waver » (réglage de l'interface, envoyé ici) : fermer la fenêtre la réduit, la musique continue.
//     Pour quitter : Ctrl+Q, ou « Quitter Waver » dans le menu de Waver sur la barre des tâches (clic droit). Ce
//     raccourci relance Waver avec --quit : l'instance ouverte le reçoit (second-instance) et se ferme.
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { mt } from './core/lang.js';

export const ARG_MINIMIZED = '--minimized';
export const ARG_QUIT = '--quit';

const win32 = process.platform === 'win32';
const mac = process.platform === 'darwin';
const quote = (s) => (/\s/.test(s) ? `"${s}"` : s);

// Programme à lancer : le lanceur portable (release\Waver.exe, qui démarre toujours le bon moteur) s'il y en a un,
// sinon cet exécutable ; en développement (electron .), le dossier de l'application en premier argument.
function target() {
  const launcher = process.env.WAVER_LAUNCHER;
  if (win32 && launcher && /\.exe$/i.test(launcher) && fs.existsSync(launcher)) return { exe: launcher, args: [] };
  return { exe: process.execPath, args: app.isPackaged ? [] : [path.resolve(process.argv[1] || '.')] };
}

export function createLifecycle({ markerFile = '' } = {}) {
  let quitting = false;
  let closeMinimizes = true;
  let tasksTimer = 0;
  const startupSupported = win32 || mac;
  // Windows : la valeur « app.rain.player » de HKCU\…\Run (nom par défaut d'Electron : l'AppUserModelId)
  const login = () => { const t = target(); return { path: t.exe, args: [...t.args, ARG_MINIMIZED] }; };
  app.on('before-quit', () => { quitting = true; });

  const life = {
    target,
    // ouvert par l'entrée de démarrage : la fenêtre s'ouvre réduite
    startHidden: process.argv.includes(ARG_MINIMIZED) || (mac && !!app.getLoginItemSettings().wasOpenedAtLogin),

    getStartup() {
      if (!startupSupported) return { supported: false, on: false };
      const s = win32 ? app.getLoginItemSettings(login()) : app.getLoginItemSettings();
      // désactivée depuis le Gestionnaire des tâches (onglet Démarrage) : affichée comme coupée
      return { supported: true, on: !!s.openAtLogin && s.executableWillLaunchAtLogin !== false };
    },
    setStartup(on) {
      if (startupSupported) app.setLoginItemSettings(win32 ? { openAtLogin: !!on, enabled: !!on, ...login() } : { openAtLogin: !!on });
      return life.getStartup();
    },
    configure(o) { if (typeof o.closeMinimizes === 'boolean') closeMinimizes = o.closeMinimizes; },
    quit() { quitting = true; app.quit(); },

    // menu de Waver sur la barre des tâches (clic droit) : « Quitter Waver », dans la langue de l'interface. Windows met
    // environ 60 ms à l'enregistrer, pendant lesquels rien d'autre n'avance : fait une fois Waver affiché, et une seule
    // fois au démarrage (l'interface donne sa langue juste après). Le menu du lancement précédent reste là d'ici là.
    refreshTasks() {
      if (!win32) return;
      clearTimeout(tasksTimer);
      tasksTimer = setTimeout(() => life.writeTasks(), 4000);
    },
    writeTasks() {
      const t = target();
      try {
        app.setUserTasks([{
          program: t.exe, arguments: [...t.args.map(quote), ARG_QUIT].join(' '), iconPath: t.exe, iconIndex: 0,
          title: mt('Quitter Waver'), description: mt('Ferme Waver et arrête la musique'),
        }]);
      } catch { /* liste de raccourcis indisponible : Ctrl+Q reste possible */ }
    },

    attach(win) {
      win.on('close', (e) => {
        if (quitting || !closeMinimizes || mac) return; // macOS : la croix garde déjà Waver ouvert
        e.preventDefault();
        win.minimize();
      });
      // arrêt de l'ordinateur ou fermeture de session : la fenêtre doit pouvoir se fermer
      win.on('query-session-end', () => { quitting = true; });
      win.on('session-end', () => { quitting = true; });
    },
  };
  life.refreshTasks();
  // l'entrée de démarrage d'un ancien Rain vise Rain.exe, qui n'existe plus : refaite pour Waver si elle était active
  if (win32 && app.isPackaged) {
    const old = app.getLoginItemSettings({ path: path.join(path.dirname(process.execPath), 'Rain.exe'), args: [ARG_MINIMIZED] });
    if (old.openAtLogin && old.executableWillLaunchAtLogin !== false) life.setStartup(true);
  }
  // démarrage avec l'ordinateur activé par défaut, une seule fois (pas en développement : « electron . »)
  if (startupSupported && markerFile && app.isPackaged && !fs.existsSync(markerFile)) {
    try {
      life.setStartup(true);
      fs.mkdirSync(path.dirname(markerFile), { recursive: true });
      fs.writeFileSync(markerFile, JSON.stringify({ startupDefault: true, at: new Date().toISOString() }));
    } catch (e) { console.error('[démarrage] réglage par défaut', e); }
  }
  return life;
}
