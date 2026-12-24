// Comparaison EN CONDITIONS RÉELLES des sources de paroles (vrais appels réseau, aucune réponse simulée).
// node scripts/compare-lyrics-live.mjs   — n'imprime jamais le texte des paroles.
// Pour chaque titre : niveau, correspondance, nombre de lignes, gros mots masqués (« *** »), temps ; puis l'écart
// médian des heures par rapport à NetEase sur les lignes communes (les minutages se valident entre eux).
import { createNetEaseProvider } from '../src/main/lyrics/providers/netease.js';
import { createQQMusicProvider } from '../src/main/lyrics/providers/qq.js';
import { createKugouProvider } from '../src/main/lyrics/providers/kugou.js';
import { createLyricsFinderProvider } from '../src/main/providers/lyrics-finder.js';
import { createLyricsManager, adaptLegacyFinder } from '../src/main/lyrics/manager.js';
import { createLyricsCache } from '../src/main/lyrics/cache.js';
import { splitArtists, norm } from '../src/main/lyrics/matcher.js';

const userAgent = 'Waver/live-test (lecteur de musique de bureau)';
const want = (title, artist, durationMs) => ({ title, artist, artists: splitArtists(artist), durationMs });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LRCLIB = 'lyrics-finder';
const providers = [createNetEaseProvider({ fetch, userAgent }), adaptLegacyFinder(createLyricsFinderProvider({ fetch, youtube: null, userAgent })), createQQMusicProvider({ fetch, userAgent }), createKugouProvider({ fetch, userAgent })];

// [titre, sources dont on ATTEND des paroles ligne par ligne au moins ; null = on observe seulement]
const CASES = [
  [want('Blinding Lights', 'The Weeknd', 200045), ['netease', 'qq', 'kugou']],
  [want('poster boy', '2hollis', 121129), ['qq', 'kugou']],
  [want('Hotline Bling', 'Drake', 267066), ['qq', 'kugou']],
  [want('Señorita', 'Shawn Mendes & Camila Cabello', 190800), ['kugou']], // absent de la recherche rapide de QQ,
  [want("Don't Stop Me Now", 'Queen', 209413), ['qq', 'kugou']],
  [want('晴天', '周杰伦', 269000), ['qq', 'kugou']],
  [want('Bohemian Rhapsody - Remastered 2011', 'Queen', 354320), ['qq', 'kugou']],
  [want('Jefe', 'Ninho', 177000), null],
  [want('Blinding Lights', 'Totally Unknown Artist Xyz', 200045), []],
  [want('Zzqv Nonexistent Song 93817', 'Nobody Qq', 180000), []],
];
const rows = [];
let failures = 0;
for (const [w, expect] of CASES) {
  const got = await Promise.all(providers.map(async (p) => {
    const t0 = performance.now();
    try { const r = await p.find(w); return { id: p.id, r, ms: Math.round(performance.now() - t0) }; } catch (e) { return { id: p.id, code: e.code || String(e.message), ms: Math.round(performance.now() - t0) }; }
  }));
  const ref = got.find((g) => g.id === 'netease')?.r?.lines;
  // lignes chantées une seule fois (un refrain répété fausserait la comparaison)
  const once = (ls) => { const m = new Map(); for (const l of ls || []) { const k = norm(l.text); if (k) m.set(k, m.has(k) ? NaN : l.timeMs); } return new Map([...m].filter(([, t]) => !Number.isNaN(t))); };
  const at = once(ref);
  for (const g of got) {
    const r = g.r, ok = !!r?.lines?.length;
    const diffs = g.id !== 'netease' && ok ? [...once(r.lines)].filter(([k]) => at.has(k)).map(([k, t]) => Math.abs(t - at.get(k))).sort((a, b) => a - b) : [];
    const sorted = !ok || r.lines.every((l, i) => Number.isFinite(l.timeMs) && l.endMs >= l.timeMs && (!i || l.timeMs >= r.lines[i - 1].timeMs));
    const row = { titre: `${w.title} — ${w.artist}`.slice(0, 34), source: g.id, résultat: r ? r.syncLevel : g.code || 'rien', 'corresp.': r?.confidence != null ? (r.confidence * 100).toFixed(1) + ' %' : '', lignes: r?.lines?.length ?? '', mots: r?.words?.length ?? '', masqués: r ? (r.text.match(/\*{2,}/g) || []).length : '', 'écart méd.': diffs.length > 4 ? `${diffs[diffs.length >> 1]} ms` : '', ms: g.ms };
    const wrong = !sorted || (expect && (expect.includes(g.id) ? !ok : !expect.length && !!r && !(r.confidence < 0.72)));
    if (wrong) { row.attendu = 'ÉCHEC'; failures++; }
    rows.push(row);
  }
  await sleep(1200);
}
console.table(rows);

// le moteur complet : meilleure source, puis cache
const m = createLyricsManager({ providers, order: ['netease', LRCLIB, 'qq', 'kugou'], cache: createLyricsCache() });
for (const [w] of CASES.slice(0, 9)) {
  let t0 = performance.now(); const a = await m.get(w); const first = Math.round(performance.now() - t0);
  t0 = performance.now(); const b = await m.get(w); const again = Math.round(performance.now() - t0);
  console.log(`${w.title} — ${w.artist} : ${a?.providerId || 'rien'} (${a?.syncLevel || '-'}) ${first} ms, puis ${again} ms (cache)`);
  if ((a?.text || '') !== (b?.text || '')) failures++;
}
console.log(failures ? `${failures} cas inattendu(s)` : 'Tous les cas réels se comportent comme prévu.');
process.exitCode = failures ? 1 : 0;
