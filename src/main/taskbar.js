// Icône de Waver dans Windows : fenêtre, barre des tâches, menu Démarrer.
//
// Windows choisit l'icône du bouton au moment où il le crée, et n'y revient plus. Or une mise à jour remplace Waver.exe
// puis relance Waver deux secondes après : l'icône demandée à ce moment-là pouvait manquer, et une feuille blanche
// restait à sa place. Rien ne venait la corriger : la fenêtre ne déclarait pas son icône, et le raccourci du menu
// Démarrer (par lequel Windows relie l'identifiant APP_ID à une icône) n'est jamais recréé une fois supprimé.
// Waver s'en occupe donc à chaque démarrage :
//   ensureShortcut()  raccourci du menu Démarrer de Waver installé : créé s'il manque, corrigé s'il pointe ailleurs
//   dressWindow()     la fenêtre déclare elle-même son icône (.ico, de 16 à 256 px), sa commande de relance et son nom
//   settleIcon()      juste après une installation ou une réparation, le bouton est redessiné une fois
import fs from 'node:fs';
import path from 'node:path';
import { app, nativeImage, shell } from 'electron';
import { ICON_FILE } from './core/paths.js';

// Ne change pas : c'est par lui que l'installateur retrouve un Rain déjà installé et le remplace.
export const APP_ID = 'app.rain.player';

const win32 = process.platform === 'win32';
const ICO = path.join(path.dirname(ICON_FILE), 'icon.ico');

// Waver en un seul fichier : release\Waver.exe décompresse le moteur dans %LOCALAPPDATA%\Waver\moteur et le lance en
// donnant son propre chemin (WAVER_LAUNCHER). C'est lui qu'il faut épingler et relancer (toujours la dernière version).
function launcher() {
  const f = process.env.WAVER_LAUNCHER;
  return win32 && f && /\.exe$/i.test(f) && fs.existsSync(f) ? f : '';
}

// Fichier d'icône lisible par Windows : il doit exister sur le disque (Windows ne sait pas lire dans app.asar).
// L'installateur le pose dans resources\icon.ico (package.json → build.win.extraResources).
function iconOnDisk() {
  return [path.join(process.resourcesPath || '', 'icon.ico'), ICO].find((f) => !/\.asar[\\/]/.test(f) && fs.existsSync(f)) || process.execPath;
}

// Waver installé avec Waver-Setup.exe (installation par utilisateur de NSIS), et non une version portable ou de test
export function isInstalled() {
  const dir = path.join(process.env.LOCALAPPDATA || '', 'Programs').toLowerCase();
  const own = path.dirname(process.execPath).toLowerCase();
  return win32 && app.isPackaged && ['waver', 'rain'].some((n) => own === path.join(dir, n)); // un Rain mis à jour garde son dossier
}

export const windowIcon = () => nativeImage.createFromPath(win32 && fs.existsSync(ICO) ? ICO : ICON_FILE);

export function dressWindow(win) {
  if (!win32) return;
  const exe = launcher();
  const command = exe ? `"${exe}"` : `"${process.execPath}"${app.isPackaged ? '' : ` "${app.getAppPath()}"`}`;
  // relaunchCommand et relaunchDisplayName vont ensemble : sans l'un, Windows ignore l'autre
  win.setAppDetails({ appId: APP_ID, appIconPath: exe || iconOnDisk(), appIconIndex: 0, relaunchCommand: command, relaunchDisplayName: 'Waver' });
}

let repaired = false;
export function ensureShortcut() {
  if (!isInstalled()) return;
  const file = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Waver.lnk');
  const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
  let current = null;
  try { current = shell.readShortcutLink(file); } catch { /* absent ou illisible : à créer */ }
  if (current && same(current.target, process.execPath) && current.appUserModelId === APP_ID) return;
  repaired = shell.writeShortcutLink(file, 'create', {
    target: process.execPath, cwd: path.dirname(process.execPath), description: 'Waver', icon: process.execPath, iconIndex: 0, appUserModelId: APP_ID,
  });
  if (!repaired) console.error('[barre des tâches] raccourci du menu Démarrer non créé', file);
}

const JUST_INSTALLED = 2 * 60_000; // Waver.exe posé depuis moins de deux minutes
export function settleIcon(win) {
  if (!isInstalled()) return;
  let fresh = repaired;
  try { fresh ||= Date.now() - fs.statSync(process.execPath).birthtimeMs < JUST_INSTALLED; } catch { /* date illisible */ }
  if (!fresh) return;
  repaired = false;
  // le temps que Windows voie le raccourci et relise Waver.exe ; le bouton disparaît une seconde, puis revient à jour
  win.once('show', () => setTimeout(() => {
    if (win.isDestroyed()) return;
    win.setSkipTaskbar(true);
    setTimeout(() => { if (!win.isDestroyed()) win.setSkipTaskbar(false); }, 1000);
  }, 4000));
}
