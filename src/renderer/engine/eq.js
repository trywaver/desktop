// Égaliseur paramétrique 10 bandes : définition, préréglages, réponse en fréquence.
export const EQ_BANDS = [
  { f: 32, type: 'lowshelf', label: '32' },
  { f: 64, type: 'peaking', label: '64' },
  { f: 125, type: 'peaking', label: '125' },
  { f: 250, type: 'peaking', label: '250' },
  { f: 500, type: 'peaking', label: '500' },
  { f: 1000, type: 'peaking', label: '1k' },
  { f: 2000, type: 'peaking', label: '2k' },
  { f: 4000, type: 'peaking', label: '4k' },
  { f: 8000, type: 'peaking', label: '8k' },
  { f: 16000, type: 'highshelf', label: '16k' },
];
export const bandQ = (b) => (b.type === 'peaking' ? 1.1 : 0.7);

export const EQ_PRESETS = {
  'Plat': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Basses+': [6, 5, 3.5, 1.5, 0, 0, 0, 0, 0, 0],
  'Rap / Hip-hop': [5, 4.5, 2.5, 0.5, -1, -0.5, 0.5, 1.5, 2, 2.5],
  'Drill / Trap': [6.5, 5.5, 2, -0.5, -1.5, -0.5, 1, 2, 2.5, 3],
  'R&B': [3, 4.5, 3.5, 1, -1, -0.5, 1, 1.5, 2, 2],
  'Pop': [-0.5, 0.5, 1.5, 2.5, 3, 2, 0.5, 0, 0.5, 1],
  'Rock': [4, 3, 1.5, 0, -1, -0.5, 1.5, 3, 3.5, 4],
  'Électro': [5, 4, 1, 0, -1.5, 0.5, 1, 2, 4, 4.5],
  'Voix': [-2, -1.5, -0.5, 1, 3, 4, 3.5, 2.5, 1, 0],
  'Acoustique': [2.5, 2.5, 1.5, 1, 1.5, 1.5, 2, 2.5, 2, 1.5],
  'Soirée': [6, 4, 0.5, -1, -2, -1, 0, 2, 4, 5.5],
  'Casque — clarté': [1, 1, 0, -0.5, 0, 1, 2, 3, 3, 2],
  'Graves réduits': [-6, -5, -3, -1, 0, 0, 0, 0, 0, 0],
};

// Préréglages rangés par onglets (shell/eq-pop.js) ; « Perso » : ceux de l'utilisateur
export const EQ_TABS = {
  genres: ['Rap / Hip-hop', 'Drill / Trap', 'R&B', 'Pop', 'Rock', 'Électro', 'Acoustique'],
  plus: ['Plat', 'Basses+', 'Voix', 'Soirée', 'Casque — clarté', 'Graves réduits'],
};

// Anciens réglages à 5 bandes (Waver < 1.5) → 10 bandes
export function normalizeGains(g) {
  if (Array.isArray(g) && g.length === 10) return g.map((v) => Number(v) || 0);
  if (Array.isArray(g) && g.length === 5) {
    const [a, b, c, d, e] = g.map(Number);
    return [a, a, (a + b) / 2, b, (b + c) / 2, c, (c + d) / 2, d, (d + e) / 2, e];
  }
  return Array(10).fill(0);
}

// Marge de préampli conseillée pour éviter la saturation
export const autoPreamp = (g) => -Math.round(Math.max(0, ...g) * 0.5 * 2) / 2;

// Réponse (dB) aux fréquences données, calculée par de vrais filtres Web Audio
let offline = null;
export function eqResponse(gains, preamp, on, freqs) {
  offline ||= new OfflineAudioContext(1, 128, 48000);
  const n = freqs.length, mag = new Float32Array(n), ph = new Float32Array(n);
  const total = new Float32Array(n).fill(on ? preamp : 0);
  if (!on) return total;
  EQ_BANDS.forEach((b, i) => {
    if (!gains[i]) return;
    const f = offline.createBiquadFilter();
    f.type = b.type; f.frequency.value = b.f; f.Q.value = bandQ(b); f.gain.value = gains[i];
    f.getFrequencyResponse(freqs, mag, ph);
    for (let k = 0; k < n; k++) total[k] += 20 * Math.log10(mag[k] || 1e-6);
  });
  return total;
}
