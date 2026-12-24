// Emplacements de l'application : code embarqué et données utilisateur.
import { app } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pickDataDir } from '../old-name.js';

const MAIN_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const SRC_DIR = path.dirname(MAIN_DIR);
export const RENDERER_DIR = path.join(SRC_DIR, 'renderer');
export const PRELOAD_FILE = path.join(SRC_DIR, 'preload', 'index.cjs');
export const ICON_FILE = path.join(SRC_DIR, '..', 'assets', 'icon.png');

// Données utilisateur : %APPDATA%\Waver (Windows), ~/Library/Application Support/Waver, ~/.config/Waver ;
// un ancien Rain garde son dossier (old-name.js).
// WAVER_DATA_DIR permet de travailler sur un profil de développement isolé.
export function configureDataDir() {
  app.setPath('userData', process.env.WAVER_DATA_DIR ? path.resolve(process.env.WAVER_DATA_DIR) : pickDataDir(app.getPath('appData'), app.getPath('userData')));
}

const data = (...p) => path.join(app.getPath('userData'), ...p);
export const paths = {
  data: () => data(),
  covers: () => data('covers'),
  library: () => data('library.json'),
  playlists: () => data('playlists.json'),
  collection: () => data('collection.json'),
  listens: () => data('listens.json'),
  discover: () => data('discover.json'),
  recommend: () => data('recommend.json'),
  imports: () => data('imports.json'), // imports de playlists en cours, et leurs comptes rendus (catalog/import-jobs.js)
  taste: () => data('taste.json'), // artistes suivis, genres et artistes choisis (library/taste-service.js)
  graph: () => data('artist-graph.json'), // carte des artistes du moteur de recommandations (catalog/artist-graph.js)
  bin: () => data('bin'),
  streamCache: () => data('stream-cache.json'),
  genres: () => data('genres.json'),
  lyricsCache: () => data('lyrics-cache.json'), // paroles trouvées en ligne (lyrics/cache.js)
  decoded: () => data('decoded'),   // WAV ADPCM décodés pour la lecture (library/adpcm.js)
  wordmarks: () => data('wordmarks'), // logos d'artistes détectés sur Apple Music (wordmarks/wordmark-service.js)
  window: () => data('window.json'),  // couleur du cadre de la fenêtre (thème), lue avant de l'ouvrir
  startup: () => data('startup.json'), // repère : « Lancer Waver au démarrage » déjà activé une fois par défaut (lifecycle.js)
  crashes: () => data('plantages.json'), // plantages de l'interface, sur ce PC seulement (crash-guard.js)
  downloads: () => data('YouTube'), // nom conservé : compatibilité avec Waver 1.x
};
