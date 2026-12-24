// L'analyse d'un titre tourne à part : l'interface ne ralentit jamais.
import { analyse } from './beats.js';

self.onmessage = ({ data: { key, x, sr } }) => {
  let out = null;
  try { out = analyse(x, sr); } catch { /* titre inanalysable : fondu ordinaire */ }
  self.postMessage({ key, out });
};
