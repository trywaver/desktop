// Tests unitaires du moteur de paroles (node --test scripts/test-lyrics.mjs).
// Les textes sont neutres mais reprennent EXACTEMENT la structure des réponses réelles de NetEase
// (relevées le 14/12/2026) ; les vrais appels réseau sont dans scripts/test-lyrics-live.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { parseLrc, parseYrc, respace, normalizeLines, syncLevelOf, toLrc, flatWords } from '../src/main/lyrics/parsers.js';
import { pickBest, scoreCandidate, splitArtists, baseTitle } from '../src/main/lyrics/matcher.js';
import { createNetEaseProvider } from '../src/main/lyrics/providers/netease.js';
import { createQQMusicProvider } from '../src/main/lyrics/providers/qq.js';
import { createKugouProvider } from '../src/main/lyrics/providers/kugou.js';
import { decodeText, dropHeader, queriesOf } from '../src/main/lyrics/providers/kit.js';
import { createLyricsManager } from '../src/main/lyrics/manager.js';
import { createLyricsCache } from '../src/main/lyrics/cache.js';
import { ERR } from '../src/main/lyrics/types.js';

const want = (title, artist, durationMs) => ({ title, artist, artists: splitArtists(artist), durationMs });
const song = (id, title, artists, durationMs, aliases = []) => ({ id, title, artists, durationMs, aliases });

// ---------- correspondance ----------
test('correspondance exacte : le bon morceau, pas le premier résultat', () => {
  const r = pickBest(want('Night Drive', 'Aurora Lane', 200000), [
    song(1, 'Night Drive (Club Remix)', ['Aurora Lane', 'DJ Pulse'], 245000),
    song(2, 'Night Drive', ['Aurora Lane'], 200400),
    song(3, 'Night Drive (Live)', ['Aurora Lane'], 262000),
  ]);
  assert.equal(r.status, 'match');
  assert.equal(r.best.id, 2);
  assert.ok(r.score > 0.95);
});

test('variante demandée : la version live est choisie', () => {
  const r = pickBest(want('Night Drive (Live)', 'Aurora Lane', 262000), [song(2, 'Night Drive', ['Aurora Lane'], 200400), song(3, 'Night Drive (Live)', ['Aurora Lane'], 261500)]);
  assert.equal(r.best.id, 3);
  // l'original demandé, seul un remix de même durée existe : pas de paroles plutôt que les mauvaises
  assert.equal(pickBest(want('Night Drive', 'Aurora Lane', 262000), [song(4, 'Night Drive (Chromatics Remix)', ['Aurora Lane', 'Chromatics'], 262000)]).status, 'no_match');
});

test('remaster = même morceau ; casse, accents et pleine chasse ignorés', () => {
  assert.equal(baseTitle('Night Drive - Remastered 2011'), 'night drive');
  assert.equal(pickBest(want('Night Drive - Remastered 2011', 'Aurora Lane', 200000), [song(2, 'NIGHT DRIVE', ['Aurora Lane'], 200400)]).status, 'match');
  assert.equal(pickBest(want('Ｎｉｇｈｔ　Ｄｒｉｖｅ', 'aurora lane', 200000), [song(2, 'Night Drive', ['Aurora Lane'], 200400)]).status, 'match');
  assert.equal(pickBest(want('Café Noir', 'Élodie', 0), [song(9, 'Cafe Noir', ['Elodie'])]).status, 'match');
});

test('titre traduit : l’alias de la source suffit', () => {
  const r = pickBest(want('Rising Wind', 'Lin Yue', 325000), [song(7, '起风', ['Lin Yue'], 325500, ['Rising Wind'])]);
  assert.equal(r.status, 'match');
});

test('plusieurs artistes : collaboration complète ou partielle', () => {
  const w = want('Golden Hour', 'Aurora Lane & Milo Grey', 190000);
  assert.ok(scoreCandidate(w, song(1, 'Golden Hour', ['Aurora Lane', 'Milo Grey'], 190000)).score > 0.95);
  const partial = scoreCandidate(w, song(2, 'Golden Hour', ['Aurora Lane'], 190000)).score;
  assert.ok(partial >= 0.72 && partial < 0.95, `partiel ${partial}`);
  assert.deepEqual(splitArtists('A x B & C, D feat. E'), ['A', 'B', 'C', 'D', 'E']);
});

test('différence de durée : pénalisée, puis rejetée', () => {
  const w = want('Night Drive', 'Aurora Lane', 200000);
  const near = scoreCandidate(w, song(1, 'Night Drive', ['Aurora Lane'], 204000)).score;
  const far = scoreCandidate(w, song(1, 'Night Drive', ['Aurora Lane'], 212000)).score;
  assert.ok(near > far && far > 0);
  assert.equal(scoreCandidate(w, song(1, 'Night Drive', ['Aurora Lane'], 240000)).score, -1);
});

test('mauvais morceau : même titre, autre artiste → no_match', () => {
  const r = pickBest(want('Night Drive', 'Aurora Lane', 200000), [song(5, 'Night Drive', ['Somebody Else'], 230000), song(6, 'Midnight Driver', ['Aurora Lane'], 180000)]);
  assert.equal(r.status, 'no_match');
});

test('ambiguïté : deux morceaux différents aussi probables → ambiguous_match', () => {
  const r = pickBest(want('Home', '', 0), [song(1, 'Home', ['Band One']), song(2, 'Home', ['Band Two'])]);
  assert.equal(r.status, 'ambiguous_match');
  // même enregistrement publié deux fois : pas d'ambiguïté
  assert.equal(pickBest(want('Home', 'Band One', 180000), [song(1, 'Home', ['Band One'], 180000), song(2, 'Home', ['Band One'], 180500)]).status, 'match');
});

test('instrumental : jamais retenu pour des paroles', () => {
  assert.equal(pickBest(want('Night Drive', 'Aurora Lane', 200000), [song(1, 'Night Drive (Instrumental)', ['Aurora Lane'], 200000)]).status, 'no_match');
});

// ---------- formats ----------
test('LRC classique : plusieurs heures par ligne, décalage, balises ignorées', () => {
  const { lines } = parseLrc('[ar:Someone]\n[offset:+500]\n[00:10.00][00:40.00]chorus line\n[00:05.5]first line\n[00:20.123]second line');
  assert.deepEqual(lines.map((l) => [l.timeMs, l.text]), [[5000, 'first line'], [9500, 'chorus line'], [19623, 'second line'], [39500, 'chorus line']]);
  assert.equal(syncLevelOf(lines), 'line_level');
  assert.ok(lines.every((l, i) => l.endMs > l.timeMs && (!lines[i + 1] || l.endMs <= lines[i + 1].timeMs)));
});

test('LRC enrichi : vrais mots minutés, fin du dernier mot respectée', () => {
  const { lines } = parseLrc('[00:12.000]<00:12.000>hello <00:12.400>bright <00:12.900>world<00:13.600>\n[00:15.000]<00:15.000>next <00:15.500>one<00:16.000>');
  assert.equal(syncLevelOf(lines), 'word_level');
  assert.deepEqual(lines[0].words.map((w) => [w.timeMs, w.endMs, w.text]), [[12000, 12400, 'hello '], [12400, 12900, 'bright '], [12900, 13600, 'world']]);
});

const YRC = [
  '{"t":0,"c":[{"tx":"作词: "},{"tx":"Someone"}]}',
  '{"t":1000,"c":[{"tx":"Producer: "},{"tx":"Someone"}]}',
  '[23550,120](23550,120,0)Yeah',
  '[27360,1290](27360,240,0)I have (27600,90,0)been (27690,360,0)trying (28050,600,0)hard',
  '[190380,5280](190380,540,0)No(190920,0,0), (190920,120,0)I (191040,300,0)can (191340,870,0)stop',
  '',
].join('\n');

test('YRC NetEase (mot à mot) : lignes et mots en ms, crédits retirés', () => {
  const lines = parseYrc(YRC);
  assert.equal(lines.length, 3);
  assert.equal(syncLevelOf(lines), 'word_level');
  assert.deepEqual(lines[1].words.map((w) => [w.timeMs, w.endMs]), [[27360, 27600], [27600, 27690], [27690, 28050], [28050, 28650]]);
  assert.equal(lines[1].text, 'I have been trying hard');
  assert.ok(flatWords(lines).every((w, i, a) => w.endMs >= w.timeMs && (!a[i + 1] || w.timeMs <= a[i + 1].timeMs)));
});

test('YRC en chinois : niveau syllabe', () => {
  const lines = parseYrc('[1000,2000](1000,400,0)风(1400,400,0)吹(1800,400,0)起(2200,800,0)了\n[4000,1000](4000,500,0)天(4500,500,0)空');
  assert.equal(syncLevelOf(lines), 'syllable_level');
});

test('LRC produit pour l’interface : relu à l’identique (ms) + pause instrumentale', () => {
  const lines = parseYrc(YRC);
  const back = parseLrc(toLrc(lines)).lines.filter((l) => l.text);
  assert.deepEqual(back[1].words.map((w) => [w.timeMs, w.endMs]), lines[1].words.map((w) => [w.timeMs, w.endMs]));
  assert.ok(toLrc(lines).split('\n').some((l) => /^\[\d+:\d+\.\d+\]$/.test(l)), 'ligne vide pendant la longue pause');
});

test('texte sans minutage, format invalide, données manquantes', () => {
  const { lines, untimed } = parseLrc('just words\nno timestamps here');
  assert.equal(lines.length, 0);
  assert.equal(untimed.length, 2);
  assert.throws(() => parseYrc('totally <not> yrc'), (e) => e.code === ERR.UNSUPPORTED_FORMAT);
  assert.throws(() => parseLrc(null), (e) => e.code === ERR.PARSING_ERROR);
  const fixed = normalizeLines([{ timeMs: 5000, endMs: 99000, text: 'b' }, { timeMs: NaN, text: 'x' }, { timeMs: 1000, text: 'a' }]);
  assert.deepEqual(fixed.map((l) => [l.timeMs, l.endMs]), [[1000, 5000], [5000, 99000]]);
});

// ---------- provider NetEase (fetch injecté : erreurs et formats) ----------
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => (typeof body === 'string' ? JSON.parse(body) : body) });
const SEARCH = { code: 200, result: { songs: [
  { id: 11, name: 'Night Drive (Live)', ar: [{ name: 'Aurora Lane' }], al: { name: 'Live' }, dt: 262000 },
  { id: 12, name: 'Night Drive', ar: [{ name: 'Aurora Lane' }], al: { name: 'Roads' }, dt: 200400, alia: [], tns: [] },
] } };
function fakeFetch(routes) {
  const calls = [];
  const f = async (url, opts) => {
    calls.push(url);
    for (const [re, reply] of routes) if (re.test(url)) return typeof reply === 'function' ? reply(url, opts) : reply;
    throw new Error('route inconnue ' + url);
  };
  f.calls = calls;
  return f;
}
const provider = (fetch, extra = {}) => createNetEaseProvider({ fetch, userAgent: 'Waver/test', timeoutMs: 2000, ...extra });
const W = want('Night Drive', 'Aurora Lane', 200000);

test('NetEase : recherche + YRC → résultat mot à mot normalisé', async () => {
  const f = fakeFetch([[/cloudsearch/, json(SEARCH)], [/lyric\/v1\?id=12/, json({ code: 200, lrc: { lyric: '[00:23.550]Yeah' }, yrc: { lyric: YRC }, tlyric: { lyric: '[00:23.550]是的' } })]]);
  const r = await provider(f).find(W);
  assert.equal(r.provider, 'netease');
  assert.equal(r.syncLevel, 'word_level');
  assert.equal(r.matchedTrack.id, 12);
  assert.equal(r.lyrics.format, 'yrc');
  assert.ok(r.words.length >= 9 && r.lines.length === 3);
  assert.ok(r.translation.includes('是的'));
  assert.match(r.text, /^\[00:23\.550\]<00:23\.550>Yeah<00:23\.670>/);
});

test('NetEase : LRC seul → line_level, sans mots inventés', async () => {
  const f = fakeFetch([[/cloudsearch/, json(SEARCH)], [/lyric/, json({ code: 200, lrc: { lyric: '[00:00.000] 作词 : X\n[00:25.237]line one\n[00:28.592]line two' }, tlyric: { lyric: '' } })]]);
  const r = await provider(f).find(W);
  assert.equal(r.syncLevel, 'line_level');
  assert.equal(r.words, undefined);
  assert.deepEqual(r.lines.map((l) => l.text), ['line one', 'line two']);
});

test('NetEase : paroles indisponibles, instrumental, aucun résultat, mauvais morceau', async () => {
  const unavailable = fakeFetch([[/cloudsearch/, json(SEARCH)], [/lyric/, json({ code: 200, uncollected: true, lrc: { lyric: '[00:00.00]暂无歌词' } })]]);
  await assert.rejects(provider(unavailable).find(W), (e) => e.code === ERR.LYRICS_NOT_AVAILABLE);
  const instrumental = fakeFetch([[/cloudsearch/, json(SEARCH)], [/lyric/, json({ code: 200, nolyric: true })]]);
  await assert.rejects(provider(instrumental).find(W), (e) => e.code === ERR.LYRICS_NOT_AVAILABLE && e.detail === 'instrumental');
  const empty = fakeFetch([[/cloudsearch/, json({ code: 200, result: { songCount: 0 } })]]);
  await assert.rejects(provider(empty).find(W), (e) => e.code === ERR.TRACK_NOT_FOUND);
  const wrong = fakeFetch([[/cloudsearch/, json({ code: 200, result: { songs: [{ id: 1, name: 'Night Drive', ar: [{ name: 'Other' }], dt: 230000 }] } })]]);
  await assert.rejects(provider(wrong).find(W), (e) => e.code === ERR.TRACK_NOT_FOUND);
});

test('NetEase : erreur réseau → une seule nouvelle tentative puis NETWORK_ERROR', async () => {
  const f = fakeFetch([[/./, () => { throw new TypeError('fetch failed'); }]]);
  await assert.rejects(provider(f).find(W), (e) => e.code === ERR.NETWORK_ERROR);
  assert.equal(f.calls.length, 2);
});

test('NetEase : limitation (HTTP 429 ou code -460) → RATE_LIMITED puis pause sans requête', async () => {
  const f = fakeFetch([[/./, json({}, 429)]]);
  const p = provider(f);
  await assert.rejects(p.find(W), (e) => e.code === ERR.RATE_LIMITED);
  await assert.rejects(p.find(W), (e) => e.code === ERR.RATE_LIMITED);
  assert.equal(f.calls.length, 1, 'pendant la pause, aucune requête ne part');
  const cheat = fakeFetch([[/./, json({ code: -460, message: 'Cheating' })]]);
  await assert.rejects(provider(cheat).find(W), (e) => e.code === ERR.RATE_LIMITED);
});

test('NetEase : réponse illisible → PARSING_ERROR ; HTTP 403 → AUTH_REQUIRED', async () => {
  const bad = fakeFetch([[/./, { ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } }]]);
  await assert.rejects(provider(bad).find(W), (e) => e.code === ERR.PARSING_ERROR);
  await assert.rejects(provider(fakeFetch([[/./, json({}, 403)]])).find(W), (e) => e.code === ERR.AUTH_REQUIRED);
});

// ---------- orchestration, cache ----------
const fakeProvider = (id, result, log = []) => ({ id, find: async () => { log.push(id); if (result instanceof Error) throw result; return typeof result === 'function' ? result() : result; } });
const res = (provider, syncLevel) => ({ provider, syncLevel, text: syncLevel === 'plain' ? 'words' : '[00:01.00]x', synced: syncLevel !== 'plain', source: provider, matchedTrack: { title: 'x', artists: [] }, lyrics: { format: 'lrc', content: '' } });

test('ordre de priorité : arrêt dès une version synchronisée, le plus précis gagne', async () => {
  const log = [];
  const m = createLyricsManager({ providers: [fakeProvider('netease', res('netease', 'line_level'), log), fakeProvider('lyrics-finder', res('lrclib', 'line_level'), log)], order: ['netease', 'lyrics-finder'], cache: createLyricsCache() });
  assert.equal((await m.get(W)).provider, 'netease');
  assert.deepEqual(log, ['netease']);
  const log2 = [];
  const m2 = createLyricsManager({ providers: [fakeProvider('netease', res('netease', 'plain'), log2), fakeProvider('lyrics-finder', res('lrclib', 'line_level'), log2)], cache: createLyricsCache() });
  assert.equal((await m2.get(W)).provider, 'lrclib');
  m2.setOrder(['lyrics-finder', 'netease']);
  assert.deepEqual(m2.order, ['lyrics-finder', 'netease']);
});

test('cache : réutilisé, « introuvable » mémorisé, erreur réseau jamais mémorisée', async () => {
  const log = [];
  const ok = createLyricsManager({ providers: [fakeProvider('netease', res('netease', 'line_level'), log)], cache: createLyricsCache() });
  await ok.get(W); await ok.get(W);
  assert.equal(log.length, 1);
  const log2 = [];
  const none = createLyricsManager({ providers: [fakeProvider('netease', Object.assign(new Error('x'), { code: ERR.TRACK_NOT_FOUND }), log2)], cache: createLyricsCache() });
  assert.equal(await none.get(W), null); await none.get(W);
  assert.equal(log2.length, 1);
  const log3 = [];
  const net = createLyricsManager({ providers: [fakeProvider('netease', Object.assign(new Error('x'), { code: ERR.NETWORK_ERROR }), log3)], cache: createLyricsCache() });
  await net.get(W); await net.get(W);
  assert.equal(log3.length, 2);
});

test('requêtes simultanées dédupliquées ; recherche obsolète annulée', async () => {
  const log = [];
  const slow = { id: 'netease', find: (w, { signal }) => { log.push(w.title); return new Promise((ok, ko) => { const t = setTimeout(() => ok(res('netease', 'line_level')), 50); signal?.addEventListener('abort', () => { clearTimeout(t); ko(Object.assign(new Error('a'), { code: ERR.ABORTED })); }); }); } };
  const m = createLyricsManager({ providers: [slow], cache: createLyricsCache() });
  const [a, b] = await Promise.all([m.get(W), m.get(W)]);
  assert.equal(log.length, 1); assert.equal(a, b);
  const first = m.get(want('Other Song', 'Aurora Lane', 100000));
  const second = m.get(want('Third Song', 'Aurora Lane', 100000));
  assert.equal(await first, null, 'le titre précédent est abandonné');
  assert.ok(await second);
});

test('cache disque : relu après redémarrage, expiré au-delà de sa durée', async () => {
  const file = path.join(await fsp.mkdtemp(path.join(os.tmpdir(), 'waver-lyr-')), 'c.json');
  process.on('exit', () => fs.rmSync(path.dirname(file), { recursive: true, force: true }));
  let t = 1_000_000;
  const c1 = createLyricsCache({ file, saveDelayMs: 1, now: () => t, ttlMs: 1000 });
  await c1.set('k', { text: '[00:01.00]x' });
  await new Promise((r) => setTimeout(r, 40));
  const c2 = createLyricsCache({ file, now: () => t, ttlMs: 1000 });
  assert.equal((await c2.get('k')).value.text, '[00:01.00]x');
  t += 2000;
  assert.equal((await c2.get('k')).hit, false);
});

test('choix de source : retenu pour le titre, signalement → autre source, état des sources', async () => {
  const log = [];
  const m = createLyricsManager({ providers: [fakeProvider('netease', res('netease', 'word_level'), log), fakeProvider('lyrics-finder', res('lrclib', 'line_level'), log)], order: ['netease', 'lyrics-finder'], cache: createLyricsCache() });
  assert.equal((await m.get(W)).providerId, 'netease');
  assert.equal((await m.get(W, { provider: 'lyrics-finder' })).providerId, 'lyrics-finder');
  assert.equal((await m.get(W)).providerId, 'lyrics-finder', 'le choix est retenu');
  assert.equal(await m.pickOf(W), 'lyrics-finder');
  assert.equal((await m.reject(W, 'lyrics-finder')).providerId, 'netease', 'signalée → on repart sur l’autre');
  const st = await m.sources(W);
  assert.deepEqual(st.map((x) => [x.id, x.available, x.syncLevel, x.rejected]), [['netease', true, 'word_level', false], ['lyrics-finder', true, 'line_level', true]]);
  assert.deepEqual(log, ['netease', 'lyrics-finder'], 'chaque source interrogée une seule fois (cache par source)');
  assert.equal((await m.get(W, { refresh: true })).providerId, 'netease');
  assert.equal(log.length, 3, 'recharger oublie le cache');
});

test('rééditions du même morceau (durées un peu différentes) : pas une ambiguïté ; pourcentages continus', () => {
  const w = want('Night Drive', 'Aurora Lane', 200000);
  const r = pickBest(w, [song(1, 'Night Drive', ['Aurora Lane'], 200300), song(2, 'Night Drive', ['Aurora Lane'], 202900), song(3, 'Night Drive', ['Aurora Lane'], 204000)]);
  assert.equal(r.status, 'match');
  assert.equal(r.best.id, 1);
  const s = r.alternatives.map((a) => a.score);
  assert.ok(s[0] < 1 && s[0] > s[1] && s[1] > s[2], `scores ${s}`);
});

// ---------- QQ Music et Kugou ----------
// Textes neutres, MÊME STRUCTURE que les réponses relevées le 15/12/2026 (en-têtes, codes, champs).
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const text = (o, status = 200) => ({ status, ok: status < 400, text: async () => (typeof o === 'string' ? o : JSON.stringify(o)) });
// faux réseau : [motif, réponse | (url, options) => réponse] ; calls garde les adresses appelées
function net(routes) {
  const f = async (url, o = {}) => {
    f.calls.push(String(url)); f.bodies.push(o.body);
    if (o.signal?.aborted) throw new Error('aborted');
    const r = routes.find(([re]) => re.test(url));
    if (!r) throw new Error('route inattendue ' + url);
    const v = typeof r[1] === 'function' ? r[1](String(url), o) : r[1];
    if (v instanceof Error) throw v;
    return v;
  };
  f.calls = []; f.bodies = [];
  return f;
}
const quick = { retryDelayMs: 1, userAgent: 'Waver/test' };
const code = (c) => (e) => { assert.equal(e.code, c, e.message); return true; };
const LRC = '[ti:Night Drive]\n[ar:Aurora Lane]\n[by:]\n[offset:0]\n[00:00.00]Night Drive - Aurora Lane\n[00:01.69]Lyrics by：Someone\n[00:02.38]编曲：Someone\n[00:12.50]First line here\n[00:15.00]Second line here\n[00:18.25]Third line here';

const qqHit = (mid, id) => ({ id: String(id), mid, name: 'Night Drive', singer: 'Aurora Lane' });
const qqSong = (mid, id, title, singers, interval) => ({ id, mid, name: title, title, subtitle: '', interval, singer: singers.map((name) => ({ name })), album: { name: 'Album' } });
const qqRoutes = (lyric, { songs, trans = '', reqCode = 0, extra = {} } = {}) => net([
  [/smartbox_new/, text({ code: 0, data: { song: { itemlist: [qqHit('MIDREMIX', 1), qqHit('MIDGOOD', 2)] } } })],
  [/fcg_play_single_song/, text({ code: 0, data: songs || [qqSong('MIDREMIX', 1, 'Night Drive (Club Remix)', ['Aurora Lane', 'DJ Pulse'], 245), qqSong('MIDGOOD', 2, 'Night Drive', ['Aurora Lane'], 200)] })],
  [/musicu/, text({ code: 0, req: { code: reqCode, data: { qrc: 0, crypt: 0, lyric: b64(lyric), trans: b64(trans), ...extra } } })],
]);
const qq = (f, o = {}) => createQQMusicProvider({ fetch: f, ...quick, ...o });

test('QQ : recherche, fiches, LRC en clair → ligne par ligne, sans générique ni faux mot à mot', async () => {
  const f = qqRoutes(LRC, { trans: '[00:00.00]QQ\n[00:12.50]第一行' });
  const r = await qq(f).find(W);
  assert.equal(r.provider, 'qq');
  assert.equal(r.syncLevel, 'line_level');
  assert.equal(r.words, undefined, 'aucun minutage de mot inventé');
  assert.deepEqual(r.matchedTrack, { id: 'MIDGOOD', title: 'Night Drive', artists: ['Aurora Lane'], durationMs: 200000 });
  assert.deepEqual(r.lines.map((l) => [l.timeMs, l.text]), [[12500, 'First line here'], [15000, 'Second line here'], [18250, 'Third line here']]);
  assert.equal(r.lines[0].endMs, 15000);
  assert.equal(r.lyrics.format, 'lrc');
  assert.ok(r.translation.includes('第一行'));
  assert.equal(f.calls.length, 3);
  const p = JSON.parse(f.bodies[2]).req.param;
  assert.deepEqual([p.songMID, p.songID, p.qrc, p.crypt], ['MIDGOOD', 2, 0, 0], 'seule la version en clair est demandée');
});

test('QQ : plusieurs artistes, mauvaise correspondance, ambiguïté', async () => {
  const duo = qqRoutes(LRC, { songs: [qqSong('MIDDUO', 3, 'Golden Hour', ['Aurora Lane', 'Milo Grey'], 190)] });
  assert.equal((await qq(duo).find(want('Golden Hour', 'Aurora Lane & Milo Grey', 190400))).matchedTrack.id, 'MIDDUO');
  const other = qqRoutes(LRC, { songs: [qqSong('MIDX', 4, 'Night Drive', ['Somebody Else'], 230)] });
  await assert.rejects(qq(other).find(W), code(ERR.TRACK_NOT_FOUND));
  assert.ok(!other.calls.some((u) => /musicu/.test(u)), 'pas de paroles demandées pour un mauvais morceau');
  const two = qqRoutes(LRC, { songs: [qqSong('A1', 5, 'Home', ['Band One'], 0), qqSong('B1', 6, 'Home', ['Band Two'], 0)] });
  await assert.rejects(qq(two).find(want('Home', '', 0)), code(ERR.AMBIGUOUS_MATCH));
});

test('QQ : instrumental, vide, morceau inconnu, texte sans heures', async () => {
  await assert.rejects(qq(qqRoutes('[00:00:00]此歌曲为没有填词的纯音乐，请您欣赏')).find(W), (e) => e.code === ERR.LYRICS_NOT_AVAILABLE && e.detail === 'instrumental');
  await assert.rejects(qq(qqRoutes('')).find(W), code(ERR.LYRICS_NOT_AVAILABLE));
  await assert.rejects(qq(qqRoutes('', { reqCode: 24001 })).find(W), code(ERR.LYRICS_NOT_AVAILABLE));
  const r = await qq(qqRoutes('First line\nSecond line\nThird line')).find(W);
  assert.deepEqual([r.syncLevel, r.synced, r.text], ['plain', false, 'First line\nSecond line\nThird line']);
  const flat = await qq(qqRoutes('[00:00.00]First line\n[00:00.00]Second line\n[00:00.00]Third line')).find(W);
  assert.equal(flat.syncLevel, 'plain', 'toutes les lignes à 0 : pas une synchronisation');
});

test('QQ : paroles chiffrées refusées, données abîmées signalées, jamais affichées', async () => {
  await assert.rejects(qq(qqRoutes('', { extra: { qrc: 1, lyric: '2F22CBE598F4F5A0' } })).find(W), code(ERR.UNSUPPORTED_FORMAT));
  await assert.rejects(qq(qqRoutes('', { extra: { lyric: '%%%pas du base64' } })).find(W), code(ERR.DECODING_ERROR));
  await assert.rejects(qq(qqRoutes('', { extra: { lyric: Buffer.from([0xff, 0xfe, 0x80, 0x81, 0xc0, 0x00]).toString('base64') } })).find(W), code(ERR.DECODING_ERROR));
  // une traduction abîmée ne prive pas des paroles
  const r = await qq(qqRoutes(LRC, { extra: { trans: '%%%' } })).find(W);
  assert.deepEqual([r.syncLevel, r.translation], ['line_level', undefined]);
});

test('QQ : erreurs réseau, HTTP, limitation (pause), connexion demandée, annulation', async () => {
  let n = 0;
  await assert.rejects(qq(net([[/./, () => { n++; return new Error('ECONNRESET'); }]])).find(W), code(ERR.NETWORK_ERROR));
  assert.equal(n, 2, 'une nouvelle tentative, pas plus');
  await assert.rejects(qq(net([[/./, text('', 503)]])).find(W), code(ERR.PROVIDER_UNAVAILABLE));
  await assert.rejects(qq(net([[/./, text('<html>')]])).find(W), code(ERR.PARSING_ERROR));
  await assert.rejects(qq(qqRoutes('', { reqCode: 1000 })).find(W), code(ERR.AUTH_REQUIRED));
  let clock = 1000;
  const f = net([[/./, text('', 429)]]), p = qq(f, { now: () => clock });
  await assert.rejects(p.find(W), code(ERR.RATE_LIMITED));
  await assert.rejects(p.find(W), code(ERR.RATE_LIMITED));
  assert.equal(f.calls.length, 1, 'pendant la pause, aucune requête');
  clock += 61_000;
  await assert.rejects(p.find(W), code(ERR.RATE_LIMITED));
  assert.equal(f.calls.length, 2);
  const ctrl = new AbortController(); ctrl.abort();
  await assert.rejects(qq(qqRoutes(LRC)).find(W, { signal: ctrl.signal }), code(ERR.ABORTED));
});

const H1 = 'a'.repeat(32), H2 = 'b'.repeat(32);
const kgSong = (hash, songname, singername, duration) => ({ hash, songname, singername, duration, album_name: 'Album (Explicit)' });
const kgLyr = (id, o = {}) => ({ id, accesskey: 'KEY' + id, song: 'Night Drive', singer: 'Aurora Lane', duration: 200100, product_from: 'ugc', ...o });
const kgRoutes = ({ songs = [kgSong(H2, 'Night Drive (Live)', 'Aurora Lane', 262), kgSong(H1, 'Night Drive (Explicit)', 'Aurora Lane', 200)], versions = [kgLyr('1'), kgLyr('2', { product_from: '官方推荐歌词' })], files = {}, content = b64('\uFEFF' + LRC.replace(/\n/g, '\r\n')) } = {}) => net([
  [/api\/v3\/search\/song/, text({ status: 1, errcode: 0, data: { info: songs } })],
  [/lyrics\.kugou\.com\/search/, text({ status: 200, errcode: 200, candidates: versions })],
  [/lyrics\.kugou\.com\/download/, (u) => text(files[new URL(u).searchParams.get('id')] || { status: 200, error_code: 0, fmt: 'lrc', content })],
]);
const kg = (f, o = {}) => createKugouProvider({ fetch: f, ...quick, ...o });

test('Kugou : titre/artiste/durée, version officielle d’abord, LRC en clair → ligne par ligne', async () => {
  const f = kgRoutes();
  const r = await kg(f).find(W);
  assert.equal(r.provider, 'kugou');
  assert.equal(r.syncLevel, 'line_level');
  assert.equal(r.words, undefined);
  assert.deepEqual(r.matchedTrack, { id: H1, title: 'Night Drive', artists: ['Aurora Lane'], durationMs: 200000 });
  assert.deepEqual(r.lines.map((l) => [l.timeMs, l.text]), [[12500, 'First line here'], [15000, 'Second line here'], [18250, 'Third line here']]);
  const dl = new URL(f.calls.at(-1));
  assert.deepEqual([dl.searchParams.get('id'), dl.searchParams.get('accesskey'), dl.searchParams.get('fmt')], ['2', 'KEY2', 'lrc']);
  assert.ok(f.calls.every((u) => u.startsWith('https://')), 'HTTPS partout');
});

test('Kugou : collaboration « A、B », mauvais morceau, versions de paroles d’un autre artiste écartées', async () => {
  const duo = kgRoutes({ songs: [kgSong(H1, 'Golden Hour', 'Aurora Lane、Milo Grey', 190)], versions: [kgLyr('1', { song: 'Golden Hour', singer: 'Aurora Lane、Milo Grey', duration: 190000 })] });
  assert.deepEqual((await kg(duo).find(want('Golden Hour', 'Aurora Lane & Milo Grey', 190400))).matchedTrack.artists, ['Aurora Lane', 'Milo Grey']);
  await assert.rejects(kg(kgRoutes({ songs: [kgSong(H1, 'Night Drive', 'Somebody Else', 230)] })).find(W), code(ERR.TRACK_NOT_FOUND));
  const wrong = kgRoutes({ versions: [kgLyr('1', { singer: 'Somebody Else', duration: 230000, product_from: '官方推荐歌词' })] });
  await assert.rejects(kg(wrong).find(W), code(ERR.LYRICS_NOT_AVAILABLE));
  assert.ok(!wrong.calls.some((u) => /download/.test(u)));
});

test('Kugou : KRC chiffré refusé, données abîmées → version suivante, sinon erreur nette', async () => {
  const krc = { status: 200, fmt: 'krc', content: Buffer.from('krc18\x01\x02\x03').toString('base64') };
  await assert.rejects(kg(kgRoutes({ versions: [kgLyr('1')], files: { 1: krc } })).find(W), code(ERR.UNSUPPORTED_FORMAT));
  await assert.rejects(kg(kgRoutes({ versions: [kgLyr('1')], files: { 1: { ...krc, fmt: 'lrc' } } })).find(W), code(ERR.UNSUPPORTED_FORMAT));
  const bad = { status: 200, fmt: 'lrc', content: 'abc' };
  await assert.rejects(kg(kgRoutes({ versions: [kgLyr('1')], files: { 1: bad } })).find(W), code(ERR.DECODING_ERROR));
  assert.equal((await kg(kgRoutes({ files: { 2: bad } })).find(W)).syncLevel, 'line_level', 'la version officielle abîmée laisse la place à l’autre');
});

test('Kugou : aucune version, clé refusée, erreur du service, réseau', async () => {
  await assert.rejects(kg(kgRoutes({ versions: [] })).find(W), code(ERR.LYRICS_NOT_AVAILABLE));
  await assert.rejects(kg(kgRoutes({ versions: [kgLyr('1')], files: { 1: { status: 403, info: 'Bad Accesskey', content: '' } } })).find(W), code(ERR.LYRICS_NOT_AVAILABLE));
  await assert.rejects(kg(net([[/./, text({ status: 0, errcode: 152 })]])).find(W), code(ERR.PROVIDER_UNAVAILABLE));
  await assert.rejects(kg(net([[/./, new Error('ENOTFOUND')]])).find(W), code(ERR.NETWORK_ERROR));
});

test('décodage et en-tête : base64 strict, générique retiré seulement au début, duos gardés', () => {
  const fail = (c, m) => Object.assign(new Error(m), { code: c });
  assert.equal(decodeText(b64('晴天 ♪ é'), fail), '晴天 ♪ é');
  assert.equal(decodeText('', fail), '');
  assert.throws(() => decodeText('abcde', fail), code(ERR.DECODING_ERROR));
  const L = (...t) => t.map((x, i) => ({ timeMs: i * 1000, endMs: i * 1000 + 900, text: x }));
  const names = (l) => l.map((x) => x.text);
  assert.deepEqual(names(dropHeader(L('晴天 - 周杰伦 (Jay Chou)', '词：周杰伦', '录音工程：杨瑞代', '男：故事的小黄花', '吉他：飘着'), { title: '晴天' })), ['男：故事的小黄花', '吉他：飘着']);
  assert.deepEqual(names(dropHeader(L('Love - that is all', 'Guitar：X', 'Hey'), { title: 'Night Drive' })), ['Love - that is all', 'Guitar：X', 'Hey'], 'une phrase avec un tiret n’est pas un en-tête');
});

test('requêtes : mentions inutiles retirées, remix gardé, forme sans accents pour les recherches strictes', () => {
  assert.deepEqual(queriesOf({ title: 'Night Drive - Remastered 2011' }, ['Aurora Lane']), ['Night Drive Aurora Lane', 'Night Drive']);
  assert.deepEqual(queriesOf({ title: 'Night Drive (with Milo Grey)' }, ['Aurora Lane'])[0], 'Night Drive Aurora Lane');
  assert.deepEqual(queriesOf({ title: 'Night Drive (Club Remix)' }, ['Aurora Lane'])[0], 'Night Drive (Club Remix) Aurora Lane');
  assert.deepEqual(queriesOf({ title: 'Déjà Été' }, ['Élodie'], { unaccented: true }), ['Déjà Été Élodie', 'Deja Ete Elodie', 'Deja Ete']);
  assert.deepEqual(queriesOf({ title: 'がんばれ' }, [], { unaccented: true }), ['がんばれ'], 'les signes japonais ne sont pas des accents');
});

test('correspondance douteuse : on continue à chercher, elle ne sert qu’en dernier recours', async () => {
  const weak = { ...res('lrclib', 'line_level'), confidence: 0.65 }, sure = { ...res('qq', 'line_level'), confidence: 0.99 };
  const run = (second) => createLyricsManager({ providers: [fakeProvider('lyrics-finder', weak), fakeProvider('qq', second)], order: ['lyrics-finder', 'qq'], cache: createLyricsCache() }).get(W);
  assert.equal((await run(sure)).providerId, 'qq');
  assert.equal((await run(null)).providerId, 'lyrics-finder');
  assert.equal((await run({ ...sure, syncLevel: 'plain' })).providerId, 'qq', 'le bon morceau sans heures vaut mieux que le mauvais synchronisé');
});

test('quatre sources : le mot à mot gagne, une source en panne ne bloque pas les autres, cache par source', async () => {
  const ORDER = ['netease', 'lyrics-finder', 'qq', 'kugou'];
  const ne = fakeProvider('netease', res('netease', 'word_level')), none = (id, c) => ({ id, find: async () => { throw Object.assign(new Error(c), { code: c }); } });
  const fq = qqRoutes(LRC), fk = kgRoutes();
  const all = createLyricsManager({ providers: [ne, none('lyrics-finder', ERR.NETWORK_ERROR), qq(fq), kg(fk)], order: ORDER, cache: createLyricsCache() });
  assert.equal((await all.get(W)).providerId, 'netease');
  assert.equal(fq.calls.length + fk.calls.length, 0, 'NetEase suffit : QQ et Kugou ne sont pas appelés');
  assert.deepEqual((await all.sources(W)).map((s) => [s.id, s.available, s.syncLevel]), [['netease', true, 'word_level'], ['lyrics-finder', null, null], ['qq', true, 'line_level'], ['kugou', true, 'line_level']]);
  const before = fq.calls.length;
  const chosen = await all.get(W, { provider: 'qq' });
  assert.deepEqual([chosen.providerId, chosen.lines.length, fq.calls.length], ['qq', 3, before], 'choix à la main : servi par le cache');

  const fb = createLyricsManager({ providers: [none('netease', ERR.TRACK_NOT_FOUND), fakeProvider('lyrics-finder', res('lrclib', 'plain')), qq(net([[/./, text('', 500)]])), kg(kgRoutes())], order: ORDER, cache: createLyricsCache() });
  assert.equal((await fb.get(W)).providerId, 'kugou', 'QQ en panne, LRCLIB sans heures → Kugou');
});

test('YRC : les mots collés reprennent les espaces du LRC, sans toucher au minutage', () => {
  const yrc = parseYrc('[1000,2000](1000,400,0)on (1400,400,0)sait(1800,400,0)comment (2200,800,0)faire\n[4000,900](4000,400,0)sans(4400,500,0)rapport');
  const before = yrc.map((l) => l.words.map((w) => [w.timeMs, w.endMs]));
  respace(yrc, parseLrc('[00:01.00]on sait comment faire\n[00:04.00]autre chose').lines);
  assert.deepEqual(yrc[0].words.map((w) => w.text), ['on ', 'sait ', 'comment ', 'faire']);
  assert.equal(yrc[0].text, 'on sait comment faire');
  assert.equal(yrc[1].text, 'sansrapport');
  assert.deepEqual(yrc.map((l) => l.words.map((w) => [w.timeMs, w.endMs])), before);
});
