// Waver s'appelait Rain jusqu'à la version 1.1.1. Tout ce qui permet à un Rain déjà installé de devenir Waver sans rien
// perdre est ici, ou s'appuie sur ces noms.
//
//   dossier de données   %APPDATA%\Rain reste en place s'il existe : l'identifiant d'un titre du PC vient de son chemin,
//                        déplacer les téléchargements viderait playlists et coups de cœur
//   réglages             localStorage dépend du protocole : ceux de rain://app sont repris une fois sous waver://app
//   sauvegardes, liens   les fichiers .rainbackup et les liens rain://open/… restent lus
import fs from 'node:fs';
import path from 'node:path';

export const OLD_NAME = 'Rain';
export const OLD_SCHEME = 'rain';

const STORAGE = 'Local Storage'; // créé par Chromium dès la première ouverture

// Dossier de données à utiliser : celui de Rain s'il a servi et que Waver n'a encore jamais été ouvert ailleurs
export function pickDataDir(appData, own) {
  const old = path.join(appData, OLD_NAME);
  return fs.existsSync(path.join(old, STORAGE)) && !fs.existsSync(path.join(own, STORAGE)) ? old : own;
}

export const newTheme = (theme) => (theme === 'rain' ? 'waver' : theme);

// Réglage de l'interface enregistré par Rain → [clé, valeur] de Waver
export function renameLocal(key, value) {
  if (!key.startsWith('rain:')) return [key, value];
  const k = `waver:${key.slice(5)}`;
  if (k !== 'waver:settings') return [k, value];
  try {
    const s = JSON.parse(value);
    return [k, JSON.stringify({ ...s, theme: newTheme(s.theme) })];
  } catch { return [k, value]; }
}

// Réglages de rain://app, déposés une seule fois dans restore-local.json : boot.js les remet en place comme ceux d'une
// sauvegarde. Les anciens ne sont pas effacés. readOld : lit l'ancien localStorage (old-settings.js)
export async function importOldSettings(dataDir, readOld) {
  const done = path.join(dataDir, 'renamed.json'), target = path.join(dataDir, 'restore-local.json');
  if (fs.existsSync(done)) return 0;
  const old = fs.existsSync(path.join(dataDir, STORAGE)) && !fs.existsSync(target) ? await readOld() : {};
  const entries = Object.entries(old).filter(([k]) => k.startsWith('rain:')).map(([k, v]) => renameLocal(k, v));
  if (entries.length) fs.writeFileSync(target, JSON.stringify(Object.fromEntries(entries)));
  fs.writeFileSync(done, JSON.stringify({ settings: entries.length, at: new Date().toISOString() }));
  return entries.length;
}
