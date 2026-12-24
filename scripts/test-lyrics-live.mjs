// Tests EN CONDITIONS RÉELLES du provider NetEase (vrais appels réseau, aucune réponse simulée).
// node scripts/test-lyrics-live.mjs   — affiche un tableau ; n'imprime jamais le texte des paroles.
// Requêtes espacées (1,2 s) pour rester un client poli ; la limitation (RATE_LIMITED) n'est volontairement
// pas provoquée ici : elle est couverte par les tests unitaires.
import { createNetEaseProvider } from '../src/main/lyrics/providers/netease.js';
import { createLyricsManager } from '../src/main/lyrics/manager.js';
import { createLyricsCache } from '../src/main/lyrics/cache.js';
import { splitArtists } from '../src/main/lyrics/matcher.js';

const UA = 'Waver/live-test (lecteur de musique de bureau)';
const want = (title, artist, durationMs) => ({ title, artist, artists: splitArtists(artist), durationMs });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CASES = [
  ['correspondance exacte', want('Blinding Lights', 'The Weeknd', 200045), { ok: true }],
  ['variante (remix)', want('Blinding Lights (Major Lazer Remix)', 'The Weeknd, Major Lazer', 197961), { ok: true, title: /remix/i }],
  ['plusieurs artistes', want('Señorita', 'Shawn Mendes & Camila Cabello', 190800), { ok: true }],
  ['durée légèrement différente (+4 s)', want('Blinding Lights', 'The Weeknd', 204000), { ok: true }],
  ['durée très différente (+60 s)', want('Blinding Lights', 'The Weeknd', 260000), { ok: false }],
  ['mauvais artiste', want('Blinding Lights', 'Totally Unknown Artist Xyz', 200045), { ok: false }],
  ['titre chinois (LRC)', want('起风了', '买辣椒也用券', 325868), { ok: true }],
  ['morceau inexistant', want('Zzqv Nonexistent Song 93817', 'Nobody Qq', 180000), { ok: false }],
];

const provider = createNetEaseProvider({ fetch, userAgent: UA });
const rows = [];
let failures = 0;
for (const [label, w, expect] of CASES) {
  const t0 = performance.now();
  let row;
  try {
    const r = await provider.find(w);
    row = { cas: label, résultat: 'OK', niveau: r.syncLevel, format: r.lyrics.format, lignes: r.lines?.length ?? 0, mots: r.words?.length ?? 0, titre: `${r.matchedTrack.title} — ${r.matchedTrack.artists.join(', ')}`, confiance: r.confidence?.toFixed(2), traduction: r.translation ? 'oui' : 'non' };
    if (!expect.ok || (expect.title && !expect.title.test(r.matchedTrack.title))) { row.attendu = 'ÉCHEC'; failures++; }
  } catch (e) {
    row = { cas: label, résultat: e.code || 'ERREUR', détail: e.message };
    if (expect.ok) { row.attendu = 'ÉCHEC'; failures++; }
  }
  row.ms = Math.round(performance.now() - t0);
  rows.push(row);
  await sleep(1200);
}

// erreur réseau réelle : nom de domaine qui n'existe pas
{
  const broken = createNetEaseProvider({ fetch: (url, o) => fetch(String(url).replace('music.163.com', 'music.163.invalid'), o), userAgent: UA, timeoutMs: 4000 });
  const t0 = performance.now();
  try { await broken.find(want('Blinding Lights', 'The Weeknd', 200045)); rows.push({ cas: 'erreur réseau', résultat: 'OK ?!', attendu: 'ÉCHEC' }); failures++; } catch (e) {
    const ok = e.code === 'NETWORK_ERROR';
    rows.push({ cas: 'erreur réseau', résultat: e.code, ms: Math.round(performance.now() - t0), ...(ok ? {} : { attendu: 'ÉCHEC' }) });
    if (!ok) failures++;
  }
}

// cache : 2e demande du même titre sans réseau
{
  const m = createLyricsManager({ providers: [provider], cache: createLyricsCache() });
  const w = want('Blinding Lights', 'The Weeknd', 200045);
  let t0 = performance.now(); const a = await m.get(w); const first = Math.round(performance.now() - t0);
  t0 = performance.now(); const b = await m.get(w); const second = Math.round(performance.now() - t0);
  rows.push({ cas: 'cache (1re / 2e demande)', résultat: a && b && a.text === b.text ? 'OK' : 'ÉCHEC', ms: `${first} / ${second}` });
  if (!(a && b && a.text === b.text)) failures++;
}

console.table(rows);
console.log(failures ? `${failures} cas inattendu(s)` : 'Tous les cas réels se comportent comme prévu.');
process.exitCode = failures ? 1 : 0;
