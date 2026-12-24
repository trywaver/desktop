// Moteur de recommandations (main/catalog/recommend-service.js, taste-engine.js, artist-graph.js), sans réseau, avec un
// catalogue factice : premier lancement, goûts déclarés, écoutes, diversité, titres passés, « Pas intéressé », hors ligne.
// node --test scripts/test-recommend.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRecommender, separate } from '../src/main/catalog/recommend-service.js';
import { createTaste } from '../src/main/library/taste-service.js';
import { GENRES, tableGenres, fromCatalog } from '../src/main/catalog/genre-table.js';
import { normName, primaryKey, songKey, splitArtists, TAKE } from '../src/main/catalog/track-util.js';
import { createSelections } from '../src/main/catalog/selections.js';
import { HITS } from '../src/main/catalog/hits-table.js';

const DAY = 86400_000;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'waver-reco-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let nth = 0;
const file = (n) => path.join(tmp, `${++nth}-${n}.json`);

// Catalogue factice : les artistes de la table, chacun lié à ceux de ses genres et à deux inconnus (« Ami de X ») ; douze titres chacun
const people = new Map();
for (const g of GENRES.values()) for (const a of g.artists) people.set(a.key, { name: a.name, id: a.id, g: g.id });
const song = (name, id, i) => ({ id: `yt_${normName(name).replace(/ /g, '-')}_${i}`, kind: 'stream', stream: true, title: `${name} titre ${i}`, artist: name, artists: [{ name, id }], duration: 200, cover: 'x.jpg' });
function page(name) {
  const p = people.get(normName(name));
  const base = p || { name, id: `UC${normName(name).replace(/[^a-z0-9]/g, '').padEnd(22, '0').slice(0, 22)}`, g: people.get(normName(String(name).replace(/^(?:Ami|Cousin) de /, '')))?.g };
  const peers = base.g ? GENRES.get(base.g).artists.filter((a) => a.key !== normName(base.name)).slice(0, 8).map((a) => ({ name: a.name, browseId: a.id })) : [];
  const unknown = p ? ['Ami', 'Cousin'].map((w) => ({ name: `${w} de ${p.name}`, browseId: '' })) : [];
  return { name: base.name, browseId: base.id, avatar: null, related: [...peers.slice(0, 3), ...unknown, ...peers.slice(3)], top: Array.from({ length: 5 }, (_, i) => song(base.name, base.id, i)), songsId: `VL${base.name}`,
    singles: [{ browseId: `MPRE-${base.name}`, title: `Single de ${base.name}`, year: new Date().getFullYear() }], albums: [] };
}
function setup({ history = [], likes = [], tracks = [], declared = null, files = {}, online = true } = {}) {
  const calls = { artist: 0, forbidden: 0 }, state = { online };
  const refuse = async () => { calls.forbidden++; return []; };
  const catalog = {
    async artist(name) { calls.artist++; if (!state.online) throw new Error('hors ligne'); return /^Inconnu/.test(name) ? null : page(name); },
    async artistSongs(id) { if (!state.online) throw new Error('hors ligne'); const n = id.slice(2), p = people.get(normName(n)); return Array.from({ length: 12 }, (_, i) => song(n, p?.id || page(n).browseId, i)); },
    remember() {}, imageUrl: () => '', imageName: () => null, radio: refuse, related: refuse, discoverRow: refuse,
  };
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const library = { get: (id) => byId.get(id) || null, snapshot: () => ({ tracks: [...byId.values()] }) };
  const collection = { get: () => ({ likes, history }) };
  const taste = createTaste({ file: files.taste || file('taste') });
  const f = { reco: files.reco || file('reco'), graph: files.graph || file('graph') };
  const updates = [];
  const r = createRecommender({ catalog, collection, library, taste, file: f.reco, graphFile: f.graph, onUpdate: (d) => updates.push(d) });
  const ready = async () => { if (declared) await taste.set(declared); return r; };
  // attend la fin du calcul (mix et rubriques compris)
  const done = async () => { for (let i = 0; i < 400; i++) { const d = await r.get(); if (!d.pending) return d; await new Promise((x) => setTimeout(x, 10)); } throw new Error('calcul trop long'); };
  return { r, taste, ready, done, calls, state, updates, files: f, history, likes };
}
const play = (name, i, daysAgo, ms = 195_000) => { const p = people.get(normName(name)), t = song(p.name, p.id, i); return { id: t.id, at: Date.now() - daysAgo * DAY, ms, track: t }; };
const genresOfTracks = (list) => list.map((t) => people.get(primaryKey(t).replace(/^(?:ami|cousin) de /, ''))?.g);
const perArtist = (list) => Math.max(...[...list.reduce((m, t) => m.set(primaryKey(t), (m.get(primaryKey(t)) || 0) + 1), new Map()).values()]);

test('premier lancement sans aucun goût : rien n\'est inventé', async () => {
  const s = setup(); await s.ready();
  const d = await s.done();
  assert.equal(d.cold, true);
  assert.deepEqual([d.picks.length, d.discover.length, d.mixes.length, d.rows.length], [0, 0, 0, 0]);
  assert.equal(s.calls.artist, 0);
});

test('genres et artistes choisis : une première sélection cohérente, sans radio ni liste de YouTube', async () => {
  const s = setup({ declared: { genres: [{ id: 'alternative-rock', level: 2 }, { id: 'heavy-metal', level: 2 }], artists: [{ name: 'Arctic Monkeys', level: 2 }, { name: 'Skid Row', level: 2 }] } });
  await s.ready();
  const d = await s.done();
  assert.equal(d.cold, false);
  assert.ok(d.picks.length >= 20, `${d.picks.length} titres`);
  assert.ok(d.discover.length >= 12, `${d.discover.length} découvertes`);
  assert.equal(s.calls.forbidden, 0);
  const near = new Set(['alternative-rock', 'heavy-metal', ...Object.keys(GENRES.get('alternative-rock').near), ...Object.keys(GENRES.get('heavy-metal').near)]);
  for (const t of [...d.picks, ...d.discover]) assert.ok(splitArtists(t).some((a) => [...near].some((g) => tableGenres(normName(a.name)).includes(g))) || /^(?:Ami|Cousin) de/.test(t.artist), `hors sujet : ${t.title}`);
  // chaque titre a sa raison
  for (const t of [...d.picks, ...d.discover]) assert.ok(d.whys[t.id], `sans raison : ${t.title}`);
});

test('« Pour toi » ne tourne pas en rond : deux titres au plus par artiste, des nouveaux et des connus', async () => {
  const s = setup({ history: [...Array(12)].flatMap((_, i) => [play('Deftones', i % 4, i), play('Korn', i % 3, i)]) });
  await s.ready();
  const d = await s.done();
  assert.ok(perArtist(d.picks) <= 2);
  const known = new Set(['deftones', 'korn']);
  const fresh = d.picks.filter((t) => !known.has(primaryKey(t)));
  assert.ok(fresh.length >= d.picks.length / 2, `${fresh.length} nouveaux sur ${d.picks.length}`);
  // déjà écoutés : jamais proposés comme découverte
  const heard = new Set(s.history.map((h) => songKey(h.track)));
  for (const t of [...d.picks, ...d.discover]) assert.ok(!heard.has(songKey(t)), `déjà écouté : ${t.title}`);
});

test('« À découvrir » : seulement des artistes jamais écoutés, un titre chacun', async () => {
  const s = setup({ history: [...Array(10)].map((_, i) => play('Miles Davis', i % 5, i)) });
  await s.ready();
  const d = await s.done();
  assert.ok(d.discover.length >= 8);
  assert.equal(perArtist(d.discover), 1);
  assert.ok(!d.discover.some((t) => primaryKey(t) === 'miles davis'));
  assert.ok(genresOfTracks(d.discover).filter((g) => g === 'jazz').length >= d.discover.length * 0.5);
});

test('intensité : le genre principal domine, l\'occasionnel reste présent', async () => {
  const s = setup({ declared: { genres: [{ id: 'metal', level: 2 }, { id: 'jazz', level: 1 }] } });
  await s.ready();
  const d = await s.done(), list = [...d.picks, ...d.discover];
  const metal = list.filter((t) => splitArtists(t).some((a) => ['metal', 'heavy-metal', 'hard-rock', 'punk', 'grunge', 'alternative-rock'].some((g) => tableGenres(normName(a.name)).includes(g)) || /de /.test(a.name))).length;
  const jazz = list.filter((t) => tableGenres(primaryKey(t)).includes('jazz')).length;
  assert.ok(jazz >= 2, `${jazz} jazz`);
  assert.ok(metal > jazz, `${metal} metal, ${jazz} jazz`);
});

test('« Parce que tu écoutes X » : les voisins de X, jamais X lui-même', async () => {
  const s = setup({ history: [...Array(20)].map((_, i) => play(['Deftones', 'Miles Davis'][i % 2], i % 5, i)) });
  await s.ready();
  const d = await s.done(), rows = d.rows.filter((r) => r.kind === 'because');
  assert.ok(rows.length >= 1);
  for (const r of rows) { assert.ok(r.tracks.length >= 6); assert.ok(!r.tracks.some((t) => primaryKey(t) === normName(r.artist))); }
  assert.ok(d.rows.some((r) => r.kind === 'news' && r.releases.length >= 4) || d.rows.every((r) => r.kind !== 'news'));
});

test('Daily Mix : des groupes par ressemblance, sans mélanger metal et jazz', async () => {
  const names = ['Deftones', 'Korn', 'Slipknot', 'Miles Davis', 'John Coltrane', 'Bill Evans'].filter((n) => people.has(normName(n)));
  const s = setup({ history: [...Array(48)].map((_, i) => play(names[i % names.length], i % 5, i / 3)) });
  await s.ready();
  const d = await s.done();
  assert.ok(d.mixes.length >= 2, `${d.mixes.length} mix`);
  for (const m of d.mixes) {
    const g = new Set(m.keys.map((k) => people.get(k)?.g));
    assert.ok(!(g.has('jazz') && g.has('metal')), m.artists.join(', '));
    assert.ok(m.tracks.length >= 12);
  }
});

test('titres passés tout de suite : le titre s\'efface, puis l\'artiste', async () => {
  const s = setup({ declared: { genres: [{ id: 'metal', level: 2 }] } });
  await s.ready();
  const first = await s.done(), t = first.discover[0];
  for (let i = 0; i < 3; i++) await s.r.skip({ title: t.title, artist: t.artist });
  await s.r.get({ force: true });
  const d = await s.done();
  assert.ok(![...d.picks, ...d.discover].some((x) => primaryKey(x) === primaryKey(t)), `${t.artist} est encore proposé`);
});

test('« Pas intéressé » : tout de suite, et pour toujours', async () => {
  const files = { reco: file('reco'), graph: file('graph'), taste: file('taste') };
  const s = setup({ files, declared: { genres: [{ id: 'pop', level: 2 }] } });
  await s.ready();
  const d = await s.done(), t = d.picks[0];
  const after = await s.r.dislike({ title: t.title, artist: t.artist, whole: true });
  assert.ok(![...after.picks, ...after.discover].some((x) => primaryKey(x) === primaryKey(t)));
  await s.r.get({ force: true }); const again = await s.done();
  assert.ok(![...again.picks, ...again.discover].some((x) => primaryKey(x) === primaryKey(t)));
  await new Promise((r) => setTimeout(r, 60));
  const saved = JSON.parse(fs.readFileSync(files.reco, 'utf8'));
  assert.ok(saved.no.a[primaryKey(t)]);
});

test('une version précédente du fichier garde « Pas intéressé »', async () => {
  const files = { reco: file('reco'), graph: file('graph'), taste: file('taste') };
  fs.writeFileSync(files.reco, JSON.stringify({ version: 2, day: '2026-12-01', picks: [], mixes: [], shown: {}, no: { a: { metallica: 1 }, s: {} } }));
  const s = setup({ files, declared: { genres: [{ id: 'metal', level: 2 }, { id: 'heavy-metal', level: 2 }] } });
  await s.ready();
  const d = await s.done();
  assert.ok(d.picks.length > 10);
  assert.ok(![...d.picks, ...d.discover].some((x) => primaryKey(x) === 'metallica'));
});

test('« Autres suggestions » : une nouvelle sélection, pas la même', async () => {
  const s = setup({ declared: { genres: [{ id: 'rock', level: 2 }, { id: 'indie', level: 2 }], artists: [{ name: 'Radiohead' }] } });
  await s.ready();
  const a = await s.done(); await s.r.get({ force: true }); const b = await s.done();
  const before = new Set(a.picks.map(songKey)), same = b.picks.filter((t) => before.has(songKey(t))).length;
  assert.ok(same < b.picks.length * 0.4, `${same} sur ${b.picks.length} déjà là`);
});

test('changer ses goûts change la page ; suivre un artiste ne la bouscule pas', async () => {
  const s = setup({ declared: { genres: [{ id: 'metal', level: 2 }] } });
  await s.ready();
  const a = await s.done();
  await s.taste.follow({ name: 'Adele' }, true); s.r.tasteChanged('follow');
  await new Promise((r) => setTimeout(r, 1000));
  assert.deepEqual((await s.done()).picks.map((t) => t.id), a.picks.map((t) => t.id));
  await s.taste.set({ genres: [{ id: 'jazz', level: 2 }] }); s.r.tasteChanged('set');
  await new Promise((r) => setTimeout(r, 1000));
  const b = await s.done();
  assert.ok(b.picks.filter((t) => tableGenres(primaryKey(t)).includes('jazz')).length >= 5);
});

test('hors ligne : la sélection d\'hier reste', async () => {
  const files = { reco: file('reco'), graph: file('graph'), taste: file('taste') };
  const s = setup({ files, declared: { genres: [{ id: 'pop', level: 2 }] } });
  await s.ready();
  const a = await s.done();
  await new Promise((r) => setTimeout(r, 60));
  const saved = JSON.parse(fs.readFileSync(files.reco, 'utf8'));
  fs.writeFileSync(files.reco, JSON.stringify({ ...saved, day: '2026-01-01', mixesDay: '2026-01-01' }));
  const off = setup({ files: { ...files, graph: file('graph') }, online: false });
  await off.taste.load();
  const b = await off.done();
  assert.deepEqual(b.picks.map((t) => t.id), a.picks.map((t) => t.id));
  assert.equal(b.day, '2026-01-01');
});

test('bibliothèque pleine d\'artistes absents du catalogue : les autres suffisent, et on ne les recherche pas deux fois', async () => {
  const files = { reco: file('reco'), graph: file('graph'), taste: file('taste') };
  const tracks = [...Array(300)].map((_, i) => ({ id: `l${i}`, kind: 'local', title: `Piste ${i}`, artist: `Inconnu ${i % 30}` }));
  for (let i = 0; i < 4; i++) tracks.push({ ...song('Deftones', people.get('deftones').id, i), id: `d${i}` });
  const s = setup({ files, tracks });
  await s.ready();
  const d = await s.done();
  assert.ok(d.picks.length >= 15, `${d.picks.length} titres`);
  const first = s.calls.artist;
  await s.r.get({ force: true }); await s.done();
  assert.ok(s.calls.artist - first < first, `${s.calls.artist - first} requêtes au deuxième calcul, ${first} au premier`);
});

test('suite de la file : proche du dernier titre, sans les artistes écartés', async () => {
  const s = setup({ history: [play('Adele', 0, 1)] });
  await s.ready(); await s.done();
  await s.r.dislike({ artist: 'Korn', whole: true });
  const seed = song('Deftones', people.get('deftones').id, 0);
  const radio = [song('Korn', people.get('korn').id, 1), song('Adele', people.get('adele').id, 2), seed];
  const list = await s.r.next(seed, radio);
  assert.ok(list.length >= 15);
  assert.ok(!list.some((t) => primaryKey(t) === 'korn'));
  assert.ok(!list.some((t) => songKey(t) === songKey(seed)));
  assert.ok(genresOfTracks(list.slice(0, 10)).filter((g) => g === people.get('deftones').g).length >= 5);
});

test('radio d\'un artiste : lui d\'abord, puis ses voisins, dont ceux annoncés sur la pochette', async () => {
  const s = setup({ history: [...Array(8)].map((_, i) => play('Deftones', i % 4, i)) }); await s.ready(); await s.done();
  const a = await s.r.radio('Deftones');
  assert.ok(a.tracks.length >= 40, `${a.tracks.length} titres`);
  assert.equal(primaryKey(a.tracks[0]), 'deftones');
  const mine = a.tracks.filter((t) => primaryKey(t) === 'deftones').length;
  assert.ok(mine >= 5 && mine <= 12, `${mine} titres de l'artiste`);
  assert.equal(a.with.length, 3);
  for (const w of a.with) assert.ok(a.tracks.some((t) => primaryKey(t) === normName(w.name)), `${w.name} annoncé, absent`);
  a.tracks.forEach((t, i) => assert.ok(!i || primaryKey(t) !== primaryKey(a.tracks[i - 1]), 'deux fois de suite le même artiste'));
  assert.equal(new Set(a.tracks.map(songKey)).size, a.tracks.length);
  assert.equal((await s.r.radio('Deftones')).tracks, a.tracks); // la même toute la journée
  const b = await s.r.radio('Deftones', '', true);
  assert.ok(b.tracks.filter((t) => a.tracks.some((x) => x.id === t.id)).length < a.tracks.length * 0.8, 'nouvelle sélection trop proche');
  // un artiste écarté disparaît aussi des radios
  await s.r.dislike({ artist: a.with[0].name, whole: true });
  const c = await s.r.radio('Deftones');
  assert.ok(!c.tracks.some((t) => primaryKey(t) === normName(a.with[0].name)) && !c.with.some((w) => w.name === a.with[0].name));
  assert.equal(await s.r.radio('Inconnu total'), null);
  assert.equal(s.calls.forbidden, 0);
});

test('radio : jamais deux fois de suite le même artiste, quel que soit le tirage', () => {
  let n = 7; const rnd = (m) => { n = (n * 48271) % 2147483647; return n % m; };
  for (let round = 0; round < 3000; round++) {
    const list = Array.from({ length: 2 + rnd(48) }, (_, i) => ({ key: 'abcdefgh'[rnd(2 + rnd(7))], i })), before = [...list];
    separate(list);
    assert.equal(list[0], before[0]); // celui qui ouvre reste le premier
    list.forEach((c, i) => assert.ok(!i || c.key !== list[i - 1].key));
    assert.equal(new Set(list).size, list.length); // rien en double
    const count = {}; for (const c of before) count[c.key] = (count[c.key] || 0) + 1;
    if (Math.max(...Object.values(count)) <= before.length / 4) assert.equal(list.length, before.length); // mélange varié : rien de perdu
  }
});

test('radios proposées : celles des artistes écoutés ou choisis', async () => {
  const s = setup({ history: [...Array(8)].flatMap((_, i) => [play('Deftones', i % 4, i), play('Korn', i % 3, i)]) }); await s.ready();
  const d = await s.done();
  assert.deepEqual(new Set(d.radios.slice(0, 2).map((x) => normName(x.name))), new Set(['deftones', 'korn']));
  for (const x of d.radios) assert.ok(x.with.length >= 2 && x.with.every((w) => w.id && w.name !== x.name));
  const cold = setup(); await cold.ready();
  assert.deepEqual((await cold.done()).radios, []);
});

test('« Les indispensables » : ses titres à lui, une fois chacun, sans version live', async () => {
  const t = (id, title, artist = 'Sia') => ({ id, title, artist, artists: [{ name: artist, id: artist === 'Sia' ? 'UCsia' : '' }], kind: 'stream' });
  const catalog = { async artist() { return { name: 'Sia', browseId: 'UCsia', songsId: 'VL1', top: [t('1', 'Chandelier'), t('2', 'Titanium', 'David Guetta')] }; }, async artistSongs() { return [t('3', 'Chandelier (Live)'), t('4', 'Chandelier'), t('5', 'Snowman'), t('6', 'Cheap Thrills (Sped Up)'), t('7', 'Live Forever')]; } };
  catalog.withDurations = async (l) => l;
  const r = await createSelections({ catalog, recommend: {} }).essentials('Sia');
  assert.deepEqual(r.tracks.map((x) => x.id), ['1', '5', '7']);
  assert.equal(await createSelections({ catalog: { artist: async () => null }, recommend: {} }).essentials('X'), null);
});

test('versions : « Live Forever » n\'est pas un concert', () => {
  for (const x of ['Live Forever', 'Live and Let Die', 'Session']) assert.ok(!TAKE.test(x), x);
  for (const x of ['Zombie (Live)', 'Creep - Live at Pinkpop', 'T.I.A - A COLORS SHOW', 'One Love (Acoustic)', 'Faded [Remix]', 'Hello Live at the BBC']) assert.ok(TAKE.test(x), x);
});

test('listes « Hits » : complètes, sans doublon, artistes des pochettes présents', async () => {
  assert.equal(HITS.size, 8);
  // artistes nommés et photographiés sur les pochettes (renderer/state/selections.js)
  const src = fs.readFileSync(new URL('../src/renderer/state/selections.js', import.meta.url), 'utf8');
  const faces = new Map([...src.matchAll(/id: '(\w+)', faces: \[(.+?)\]\]/g)].map((m) => [m[1], [...m[2].matchAll(/\['((?:[^'\\]|\\.)+)', '(UC[\w-]{22})'/g)].map((x) => [x[1].replace(/\\'/g, "'"), x[2]])]));
  assert.deepEqual([...faces.keys()].sort(), [...HITS.keys()].sort());
  for (const [id, list] of HITS) {
    assert.ok(list.length >= 30, id);
    assert.equal(new Set(list.map((t) => t.providerId)).size, list.length, `doublon dans ${id}`);
    for (const t of list) assert.ok(/^[\w-]{11}$/.test(t.providerId) && t.title && t.artist && t.duration > 60 && /^https:\/\/yt3\.googleusercontent\.com\/\S+$/.test(t.thumb), t.title);
    assert.equal(faces.get(id).length, 3, id);
    for (const [name, aid] of faces.get(id)) assert.ok(list.some((t) => t.artists.some((a) => a.id === aid)), `${name} absent de ${id}`);
  }
});

test('table des genres : identifiants et voisinages valides, genres du catalogue reconnus', () => {
  for (const g of GENRES.values()) {
    assert.ok(g.artists.length >= 12, g.id);
    for (const k of Object.keys(g.near)) assert.ok(GENRES.has(k), `${g.id} → ${k}`);
    for (const a of g.artists) assert.match(a.id, /^UC[\w-]{22}$/);
  }
  assert.equal(fromCatalog('Alternative'), 'alternative-rock');
  assert.equal(fromCatalog('Genre inconnu du monde'), '');
});
