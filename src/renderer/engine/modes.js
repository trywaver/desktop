// Carte « Basses » : le réglage des graves et les modes de son, indépendants de l'égaliseur.
//  - Basses : les graves sous 120 Hz (plateau) avec du punch vers 55 Hz (cloche) ; la valeur affichée est
//    à peu près le gain au sommet, vers 55 Hz.
//  - Modes : un caractère d'ensemble, décrit en filtres Equalizer APO (même moteur que les sets), plus
//    une scène élargie avec de légères réflexions (casque 3D) ou une compression douce (nuit).
import { apoResponse, filterResponse } from './apo.js';

export const BASS_SHELF = { f: 120, k: 0.56 };
export const BASS_PUNCH = { f: 55, q: 0.9, k: 0.46 };

export function bassResponse(db, freqs) {
  const out = new Float32Array(freqs.length);
  if (!db) return out;
  const a = filterResponse({ type: 'LSC', f: BASS_SHELF.f, gain: db * BASS_SHELF.k }, freqs);
  const b = filterResponse({ type: 'PK', f: BASS_PUNCH.f, q: BASS_PUNCH.q, gain: db * BASS_PUNCH.k }, freqs);
  for (let i = 0; i < out.length; i++) out[i] = a[i] + b[i];
  return out;
}

export const SOUND_MODES = {
  neutral: { apo: '' },
  heavy: {
    apo: `Filter: ON LSC Fc 90 Hz Gain 4 dB
Filter: ON PK Fc 50 Hz Gain 3 dB Q 1
Filter: ON PK Fc 280 Hz Gain -1.5 dB Q 1`,
  },
  club: {
    apo: `Filter: ON PK Fc 62 Hz Gain 4.5 dB Q 1.2
Filter: ON PK Fc 350 Hz Gain -2 dB Q 0.9
Filter: ON PK Fc 3000 Hz Gain 1 dB Q 1
Filter: ON HSC Fc 10000 Hz Gain 2.5 dB`,
    width: 1.1,
  },
  vocals: {
    apo: `Filter: ON LSC Fc 120 Hz Gain -2.5 dB
Filter: ON PK Fc 250 Hz Gain -2 dB Q 1
Filter: ON PK Fc 2800 Hz Gain 3 dB Q 0.9
Filter: ON PK Fc 5000 Hz Gain 1.5 dB Q 1.4`,
  },
  space: {
    apo: `Filter: ON PK Fc 3500 Hz Gain 1 dB Q 0.8
Filter: ON HSC Fc 9000 Hz Gain 1.5 dB`,
    width: 1.3, room: true,
  },
  night: {
    apo: `Filter: ON LSC Fc 110 Hz Gain -4 dB
Filter: ON PK Fc 2500 Hz Gain 1.5 dB Q 0.8`,
    night: true,
  },
};

export const modeOf = (id) => SOUND_MODES[id] || SOUND_MODES.neutral;
// identifiant du bloc audio du mode ('' : rien à construire)
export const modeKey = (id) => (SOUND_MODES[id] && id !== 'neutral' ? id : '');
export const modeSets = (id) => { const m = modeOf(id); return m.apo ? [{ on: true, text: m.apo }] : []; };
// réponse des filtres du mode (la compression de « Nuit » dépend du morceau : hors courbe)
export const modeResponse = (id, freqs) => apoResponse(modeSets(id), freqs);
