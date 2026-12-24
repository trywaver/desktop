// Tests hors ligne des statistiques d'écoute (src/renderer/state/stats.js) : node --test scripts/test-stats.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

// le module d'interface lit la langue au chargement : le strict nécessaire du navigateur
globalThis.localStorage = { getItem: (k) => (/settings/.test(k) ? '{"lang":"fr"}' : null), setItem() {}, removeItem() {} };
globalThis.document = { documentElement: {}, addEventListener() {}, querySelector: () => null };
globalThis.window = globalThis;
globalThis.addEventListener ||= () => {};
const { mondayOf, shiftWeek, weekRange, weekName, weeksOf, weekStats } = await import('../src/renderer/state/stats.js');

const meta = (id, artist) => ({ id, title: id, artist, first: 0 });
const day = (t) => ({ h: { 20: Object.values(t).reduce((s, [, ms]) => s + ms, 0) }, t });

test('semaine : du lundi au dimanche, changement d’année et d’heure compris', () => {
  assert.equal(mondayOf('2026-12-20'), '2026-12-14');
  assert.equal(mondayOf('2026-12-21'), '2026-12-21');
  assert.deepEqual(weekRange('2026-12-28'), { from: '2026-12-28', to: '2027-01-03' });
  assert.equal(shiftWeek('2027-01-04', -1), '2026-12-28');
  assert.equal(shiftWeek('2026-03-30', -1), '2026-03-23');
  assert.match(weekName('2026-12-14', new Date(2026, 11, 21)), /^14\D+20 décembre$/);
});
test('semaines écoutées, la plus récente d’abord', () => {
  assert.deepEqual(weeksOf({ days: { '2026-12-01': {}, '2026-12-20': {}, '2026-12-14': {} } }), ['2026-12-14', '2026-11-30']);
  assert.deepEqual(weeksOf({ days: {} }), []);
});
test('classement et semaines d’affilée dans le top 10', () => {
  const data = { first: 1, meta: { a: meta('a', 'Sia'), b: meta('b', 'Katy Perry'), c: meta('c', 'Robyn') }, days: {
    '2026-11-24': day({ a: [9, 9000] }), // semaine sans Sia ensuite : la série s'arrête
    '2026-12-02': day({ b: [1, 1000] }),
    '2026-12-13': day({ a: [1, 5000], b: [1, 1000] }),
    '2026-12-14': day({ a: [2, 8000], c: [3, 2000] }),
    '2026-12-20': day({ b: [1, 3000] }),
    '2026-12-21': day({ c: [50, 99000] }), // semaine suivante : pas comptée
  } };
  const r = weekStats(data, '2026-12-14');
  assert.deepEqual(r.artists.map((x) => [x.name, x.weeks]), [['Sia', 2], ['Katy Perry', 3], ['Robyn', 1]]);
  assert.deepEqual(r.tracks.map((x) => x.id), ['c', 'a', 'b'], 'titres : par nombre d’écoutes');
  assert.equal(r.ms, 13000);
});
test('hors du top 10 : pas de série', () => {
  const t = {}, m = {};
  for (let i = 0; i < 12; i++) { t[`t${i}`] = [1, 12000 - i * 1000]; m[`t${i}`] = meta(`t${i}`, `Artiste ${i}`); }
  const r = weekStats({ first: 1, meta: m, days: { '2026-12-07': day(t), '2026-12-14': day(t) } }, '2026-12-14');
  assert.equal(r.artists.length, 12);
  assert.equal(r.artists[9].weeks, 2);
  assert.equal(r.artists[10].weeks, 0);
});
