// Mises à jour : quelle version remplace laquelle.  npm run test:updates
import test from 'node:test';
import assert from 'node:assert/strict';
import { cmpVersion, isNewer } from '../src/main/update-version.js';

const own = { version: '1.0.2', build: '1.0.2-20261220-194213' };

test('même numéro : seule une construction plus récente remplace la nôtre', () => {
  assert.equal(isNewer({ version: '1.0.2', build: '1.0.2-20261218-150915' }, own), false, 'plus ancienne');
  assert.equal(isNewer({ version: '1.0.2', build: own.build }, own), false, 'la même');
  assert.equal(isNewer({ version: '1.0.2', build: '1.0.2-20261220-194214' }, own), true, 'une seconde après');
  assert.equal(isNewer({ version: '1.0.2', build: '1.0.2-20270102-080000' }, own), true, 'l’année suivante');
});
test('le numéro de version passe avant la date', () => {
  assert.equal(isNewer({ version: '1.0.3', build: '1.0.3-20261219-100000' }, own), true);
  assert.equal(isNewer({ version: '1.0.1', build: '1.0.1-20271219-100000' }, own), false);
});
test('build absent ou sans date : comportement d’avant', () => {
  assert.equal(isNewer({ version: '1.0.3' }, own), true);
  assert.equal(isNewer({ version: '1.0.2' }, own), false);
  assert.equal(isNewer({ version: '1.0.2', build: '1.0.2-20261218-150915' }, { version: '1.0.2', build: '' }), true);
});
test('ordre des versions', () => {
  const list = ['2.0.0-alpha.1', '2.0.0-alpha.10', '2.0.0-beta', '2.0.0', '2.0.1', '2.1.0'];
  for (let i = 1; i < list.length; i++) assert.ok(cmpVersion(list[i - 1], list[i]) < 0, `${list[i - 1]} < ${list[i]}`);
});
