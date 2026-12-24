// Tests hors ligne de « Aimés mais oubliés » (src/main/library/collection-service.js) : node --test scripts/test-forgotten.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCollection } from '../src/main/library/collection-service.js';
import { createListenLog } from '../src/main/library/listen-log.js';

const DAY = 86400_000, made = [];
test.after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const ago = (n) => Date.now() - n * DAY;
const key = (at) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
async function open(data, log = null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waver-lost-')); made.push(dir);
  const file = (n) => path.join(dir, n);
  if (data != null) fs.writeFileSync(file('collection.json'), typeof data === 'string' ? data : JSON.stringify(data));
  if (log) fs.writeFileSync(file('listens.json'), JSON.stringify({ v: 1, first: 1, meta: Object.fromEntries(Object.values(log).flatMap((d) => Object.keys(d.t)).map((id) => [id, { id }])), days: log }));
  const col = createCollection({ playlistsFile: file('playlists.json'), collectionFile: file('collection.json'), listens: createListenLog({ file: file('listens.json') }) });
  await col.load();
  return { col, file };
}
const play = (id, days) => ({ id, at: ago(days), ms: 60_000, track: null });

test('du plus ancien au plus récent, seulement les coups de cœur, au-delà de 30 jours', async () => {
  const { col } = await open({ likes: ['a', 'b', 'c', 'd'], history: [play('c', 3), play('d', 29), play('a', 31), play('b', 90), play('x', 95), play('c', 100)] });
  assert.deepEqual(await col.forgotten(), ['b', 'a']);
});
test('le journal compte quand l’historique ne remonte pas assez loin', async () => {
  const { col } = await open({ likes: ['a', 'b'], history: [play('x', 1)] },
    { [key(ago(80))]: { h: {}, t: { a: [1, 1000], b: [1, 1000] } }, [key(ago(20))]: { h: {}, t: { b: [1, 1000] } } });
  assert.deepEqual(await col.forgotten(), ['a']);
});
test('jamais écouté et sans date : attend un délai complet', async () => {
  const { col } = await open({ likes: ['a'], history: [] });
  assert.deepEqual(await col.forgotten(), []);
  assert.deepEqual(await col.forgotten(Date.now() + 31 * DAY), ['a']);
});
test('aimé récemment : pas oublié, même écouté il y a longtemps ; retiré puis remis : la date repart', async () => {
  const { col } = await open({ likes: ['a'], likesSince: ago(200), history: [play('b', 90), play('a', 90)] });
  col.setLikes(['a', 'b']);
  assert.deepEqual(await col.forgotten(), ['a']);
  col.setLikes(['b']); await col.setLikes(['b', 'a']);
  assert.deepEqual(await col.forgotten(), []);
});
test('réécouter un titre le retire de la liste', async () => {
  const { col } = await open({ likes: ['a'], history: [play('a', 90)] });
  assert.deepEqual(await col.forgotten(), ['a']);
  await col.addPlay({ id: 'a', at: Date.now(), ms: 60_000 });
  assert.deepEqual(await col.forgotten(), []);
});
test('historique effacé : rien n’est oublié avant un nouveau délai', async () => {
  const { col } = await open({ likes: ['a'], likesSince: ago(300), likedAt: { a: ago(200) }, history: [play('a', 90)] });
  await col.clearHistory();
  assert.deepEqual(await col.forgotten(), []);
});
test('ouvrir la collection n’écrit rien, même si le fichier est illisible', async () => {
  const { col, file } = await open('{ abîmé');
  assert.deepEqual(await col.forgotten(), []);
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(fs.readFileSync(file('collection.json'), 'utf8'), '{ abîmé');
});
test('pas plus de 100 titres', async () => {
  const ids = Array.from({ length: 130 }, (_, i) => `t${i}`);
  const { col } = await open({ likes: ids, history: ids.map((id, i) => play(id, 70 + i)) });
  const r = await col.forgotten();
  assert.equal(r.length, 100);
  assert.equal(r[0], 't129');
});
