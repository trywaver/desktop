// Imports de playlists (main/catalog/import-jobs.js, providers/import, providers/youtube/pick-song.js), sans réseau :
// longues listes, ordre, doublons, titres introuvables, coupures, reprise après fermeture, fichiers.
// node --test scripts/test-imports.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createImportJobs } from '../src/main/catalog/import-jobs.js';
import { parseTrackFile, decodeText } from '../src/main/providers/import/track-file.js';
import { readPlaylistLink } from '../src/main/providers/import/link-import.js';
import { pickSong } from '../src/main/providers/youtube/pick-song.js';

const vid = (n) => String(n).padStart(11, '0');
const tick = (ms = 1) => new Promise((r) => { const t = setTimeout(r, ms); if (ms > 1e5) t.unref(); });
// bibliothèque, catalogue et recherche factices ; « retrouve » le titre n° n sous l'identifiant n
function setup({ list, match, file = null } = {}) {
  const stored = new Map(), calls = { add: 0, match: 0, now: 0, max: 0 };
  const toTrack = (e) => ({ kind: 'stream', stream: true, id: `yt_${e.providerId}`, title: e.title, artist: e.artist, url: `u/${e.providerId}` });
  const library = { get: (id) => stored.get(id) || null, findByUrl: () => null, async addStreams(l) { calls.add++; for (const t of l) stored.set(t.id, t); return l.map((t) => t.id); } };
  const known = new Map();
  const catalog = { toTrack: (e) => { const t = toTrack(e); known.set(t.id, t); return t; }, known: (id) => known.get(id) || null, remember: (l) => l.forEach((t) => known.set(t.id, t)), readLink: async () => list() };
  const youtube = { async match(item) {
    calls.match++; calls.now++; calls.max = Math.max(calls.max, calls.now);
    try { await tick(item.slow ?? Math.random() * 2); return await match(item); } finally { calls.now--; }
  } };
  const seen = [], ended = [];
  const jobs = createImportJobs({ catalog, library, youtube, imports: {}, file, waits: [0.02], onProgress: (p) => seen.push(p), onFinished: (r) => ended.push(r) });
  return { jobs, stored, calls, seen, ended };
}
const songs = (n) => Array.from({ length: n }, (_, i) => ({ title: `Titre ${i}`, artist: `Artiste ${i % 40}`, i }));
const found = (item) => ({ providerId: vid(item.i), title: 'x', artist: 'y' });

test('2 500 titres : tous importés, dans l’ordre, en un seul enregistrement, 6 recherches à la fois au plus', async () => {
  const s = setup({ list: () => ({ name: 'Longue', service: 'deezer', items: songs(2500) }), match: found });
  const r = await s.jobs.importLink('https://x/1', 'stream');
  assert.equal(r.ok, true);
  assert.deepEqual(r.ids, songs(2500).map((t) => `yt_${vid(t.i)}`));
  assert.deepEqual([r.total, r.missing.length, r.duplicates, s.calls.add, s.calls.max], [2500, 0, 0, 1, 6]);
  assert.equal(s.stored.get(`yt_${vid(7)}`).title, 'Titre 7'); // le titre de la playlist, pas celui du catalogue
  const steps = s.seen.filter((p) => p.state === 'matching').map((p) => p.done);
  assert.ok(steps.every((d, i) => !i || d >= steps[i - 1]) && steps.at(-1) === 2500);
});

test('doublons regroupés, introuvables listés avec leur place et leur raison', async () => {
  const items = [...songs(5), { ...songs(5)[1] }, { title: 'Perdu', artist: 'Personne', lost: true }];
  const s = setup({ list: () => ({ name: 'P', items }), match: (i) => (i.lost ? null : found(i)) });
  const r = await s.jobs.importLink('https://x/1', 'stream');
  assert.deepEqual([r.ids.length, r.duplicates], [5, 1]);
  assert.deepEqual(r.missing, [{ n: 7, title: 'Perdu', artist: 'Personne', why: 'notfound' }]);
});

test('liste déjà lisible (YouTube) : aucune recherche, les vidéos retirées sont signalées', async () => {
  const entries = songs(1200).map((t) => ({ providerId: vid(t.i), title: t.title, artist: t.artist, ...(t.i === 3 ? { gone: true } : {}) }));
  const s = setup({ list: () => ({ name: 'YT', service: 'youtube', entries }), match: () => { throw new Error('ne doit pas chercher'); } });
  const r = await s.jobs.importLink('https://x/1', 'stream');
  assert.deepEqual([r.ids.length, s.calls.match, r.missing.map((m) => [m.n, m.why])], [1199, 0, [[4, 'gone']]]);
});

test('réseau coupé : l’import attend puis reprend, sans rien déclarer introuvable', async () => {
  let down = 25;
  const s = setup({ list: () => ({ name: 'P', items: songs(80) }), match: (i) => { if (i.i >= 20 && down-- > 0) throw new Error('net::ERR_INTERNET_DISCONNECTED'); return found(i); } });
  const r = await s.jobs.importLink('https://x/1', 'stream');
  assert.deepEqual([r.ids.length, r.missing.length], [80, 0]);
  assert.ok(s.seen.some((p) => p.state === 'waiting'));
});

test('arrêt en gardant : ce qui est trouvé est importé, le reste se reprend et se range à sa place', async () => {
  const s = setup({ list: () => ({ name: 'P', items: songs(200).map((t) => ({ ...t, slow: 2 })) }), match: found });
  const job = s.jobs.importLink('https://x/1', 'stream');
  while (!s.seen.some((p) => p.done >= 30)) await tick();
  const id = (await s.jobs.state()).active[0].id;
  assert.equal(s.jobs.stop(id, true), true);
  const r = await job;
  assert.ok(r.ok && r.ids.length >= 30 && r.ids.length < 200, String(r.ids.length));
  assert.equal(r.missing.length + r.ids.length, 200);
  assert.equal(r.missing[0].why, 'stopped');
  assert.equal(s.jobs.claim(id), true);
  assert.equal(s.jobs.claim(id), false); // une seule playlist
  s.jobs.link(id, 'abc');
  const again = await s.jobs.retry(id);
  assert.deepEqual([again.ids.length, again.missing.length, again.playlistId], [200, 0, 'abc']);
  assert.deepEqual(again.ids, songs(200).map((t) => `yt_${vid(t.i)}`));
});

test('annulation : rien n’est enregistré, rien n’est gardé', async () => {
  const s = setup({ list: () => ({ name: 'P', items: songs(200).map((t) => ({ ...t, slow: 2 })) }), match: found });
  const job = s.jobs.importLink('https://x/1', 'stream');
  while (!s.seen.some((p) => p.done >= 10)) await tick();
  s.jobs.stop((await s.jobs.state()).active[0].id, false);
  const r = await job;
  assert.deepEqual([r.ok, r.canceled, s.stored.size, s.ended.length], [false, true, 0, 0]);
  assert.deepEqual(await s.jobs.state(), { active: [], unclaimed: [], reports: [] });
});

test('Waver fermé en plein import : il continue au lancement suivant, sans tout refaire', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waver-imports-')), file = path.join(dir, 'imports.json');
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true })); // un dernier enregistrement peut arriver après le test
  try {
    const a = setup({ file, list: () => ({ name: 'Reprise', items: songs(120).map((t) => ({ ...t, slow: t.i < 60 ? 1 : 1e6 })) }), match: found });
    a.jobs.importLink('https://x/1', 'stream'); // ne finira jamais : « fermé » à 60
    while (!a.seen.some((p) => p.done >= 60)) await tick();
    for (let i = 0; i < 60 && JSON.parse(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '{}').jobs?.[0]?.done !== 60; i++) await tick(50);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const it of saved.jobs[0].items) it.slow = 0;
    fs.writeFileSync(file, JSON.stringify(saved));
    const b = setup({ file, list: () => { throw new Error('déjà lue'); }, match: found });
    assert.deepEqual((await b.jobs.state()).active.map((j) => [j.name, j.done]), [['Reprise', 60]]); // connu dès la première question
    await b.jobs.resume();
    while (!b.ended.length) await tick();
    assert.deepEqual([b.ended[0].ids.length, b.calls.match, b.ended[0].name], [120, 60, 'Reprise']);
    assert.equal((await b.jobs.state()).unclaimed.length, 1); // l'interface créera la playlist
  } finally { await tick(1700); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('liens : Deezer page par page (2 450 titres, une page en panne), Spotify signalé à 100', async () => {
  let fail = 2;
  const deezer = async (u) => {
    const q = new URL(u).searchParams;
    if (u.includes('/tracks')) {
      const at = Number(q.get('index'));
      if (at === 1300 && fail-- > 0) throw new Error('HTTP 503');
      return JSON.stringify({ data: songs(2450).slice(at, at + 100).map((t) => ({ title: t.title, duration: 200, artist: { name: t.artist } })) });
    }
    return JSON.stringify({ title: 'Grande', nb_tracks: 2450 });
  };
  const d = await readPlaylistLink('https://www.deezer.com/fr/playlist/123', deezer);
  assert.deepEqual([d.items.length, d.items[1399].title, d.announced, d.items[0].duration], [2450, 'Titre 1399', 2450, 200]);
  const embed = (n) => async () => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity: { name: 'S', trackList: songs(n).map((t) => ({ title: t.title, subtitle: 'A, B' })) } } } } } })}</script>`;
  assert.deepEqual([(await readPlaylistLink('https://open.spotify.com/playlist/abc', embed(100))).limited, (await readPlaylistLink('https://open.spotify.com/playlist/abc', embed(60))).limited], [100, 0]);
});

test('fichiers : Exportify, données Spotify, tableur, M3U, texte', () => {
  const ex = `\ufeff"Track URI","Track Name","Album Name","Artist Name(s)","Release Date","Duration (ms)"\r\n${Array.from({ length: 1500 }, (_, i) => `"spotify:track:${i}","Titre ""${i}"", suite","Al","Lead ${i};Autre","2020","213000"`).join('\r\n')}`;
  const [l] = parseTrackFile('C:/x/Mes_titres.csv', ex);
  assert.deepEqual([l.name, l.items.length, l.items[2]], ['Mes titres', 1500, { title: 'Titre "2", suite', artist: 'Lead 2', duration: 213 }]);
  const sp = parseTrackFile('Playlist1.json', JSON.stringify({ playlists: [{ name: 'A', items: [{ track: { trackName: 'T', artistName: 'R' } }, { track: null }] }, { name: 'Vide', items: [] }] }));
  assert.deepEqual(sp.map((x) => [x.name, x.items.length]), [['A', 1]]);
  assert.deepEqual(parseTrackFile('YourLibrary.json', '{"tracks":[{"artist":"R","album":"L","track":"T"}]}')[0].items, [{ title: 'T', artist: 'R', duration: 0 }]);
  assert.deepEqual(parseTrackFile('l.csv', 'Titre;Artiste;Durée\nUn;Deux;3:33')[0].items, [{ title: 'Un', artist: 'Deux', duration: 213 }]);
  assert.deepEqual(parseTrackFile('l.csv', 'Track name,Artist name,Playlist name\na,b,P1\nc,d,P2\ne,f,P1').map((x) => [x.name, x.items.length]), [['P1', 2], ['P2', 1]]);
  assert.deepEqual(parseTrackFile('l.m3u8', '#EXTM3U\n#EXTINF:213,Adele - Hello\nC:/a.mp3')[0].items, [{ artist: 'Adele', title: 'Hello', duration: 213 }]);
  assert.deepEqual(parseTrackFile('l.txt', '1. Daft Punk – One More Time\n\nSeul')[0].items.map((t) => [t.artist, t.title]), [['Daft Punk', 'One More Time'], ['', 'Seul']]);
  assert.deepEqual([parseTrackFile('x.csv', 'a,b\n1,2'), parseTrackFile('x.json', '{oups'), parseTrackFile('x.txt', '')], [[], [], []]);
  assert.equal(decodeText(Buffer.from([0x45, 0xe9])), 'Eé');
});

test('choix du morceau : la bonne version, ou rien', () => {
  const h = (title, artist, duration = 200) => ({ title, artist, duration });
  const pick = (hits, want) => { const p = pickSong(hits, want); return p && `${p.artist} — ${p.title}`; };
  assert.equal(pick([h('Hello (Live)', 'Adele'), h('Hello', 'Adele')], { title: 'Hello', artist: 'Adele' }), 'Adele — Hello');
  assert.equal(pick([h('Hello', 'Adele'), h('Hello (Live)', 'Adele')], { title: 'Hello - Live', artist: 'Adele' }), 'Adele — Hello (Live)');
  assert.equal(pick([h('Hello', 'Lionel Richie'), h('Hello', 'Adele')], { title: 'Hello', artist: 'Adele' }), 'Adele — Hello');
  assert.equal(pick([h('Bohemian Rhapsody (Remastered 2011)', 'Queen')], { title: 'Bohemian Rhapsody - 2011 Remaster', artist: 'Queen' }), 'Queen — Bohemian Rhapsody (Remastered 2011)');
  assert.equal(pick([h('Uptown Funk (feat. Bruno Mars)', 'Mark Ronson')], { title: 'Uptown Funk', artist: 'Mark Ronson' }), 'Mark Ronson — Uptown Funk (feat. Bruno Mars)');
  assert.equal(pick([h('Tout autre chose', 'Adele'), h('Hello', 'Karaoke Stars')], { title: 'Hello', artist: 'Adele' }), null);
  assert.equal(pick([h('夜に駆ける', 'YOASOBI')], { title: 'Yoru ni Kakeru', artist: 'YOASOBI' }), 'YOASOBI — 夜に駆ける');
  assert.equal(pick([h('Y.M.C.A.', 'The Village People Tribute Band'), h('YMCA (Original Version 1978)', 'Village People')], { title: 'Y.M.C.A.', artist: 'Village People' }), 'Village People — YMCA (Original Version 1978)');
  assert.equal(pick([h('Y.M.C.A.', 'The Village People Tribute Band')], { title: 'Y.M.C.A.', artist: 'Village People' }), null);
  assert.equal(pick([h('Paper Planes', 'M.I.A.')], { title: 'Paper Planes', artist: 'MIA' }), 'M.I.A. — Paper Planes');
  assert.equal(pick([], { title: 'x', artist: 'y' }), null);
});
