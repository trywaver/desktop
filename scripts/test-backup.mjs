// Tests hors ligne de la sauvegarde / restauration (src/main/backup.js) : node --test scripts/test-backup.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createBackup, applyPendingRestore } from '../src/main/backup.js';

const made = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'waver-bk-')); made.push(d); return d; };
test.after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
function profile(dir, tag) {
  fs.mkdirSync(path.join(dir, 'wordmarks', 'pending'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'library.json'), JSON.stringify({ tracks: [tag] }));
  fs.writeFileSync(path.join(dir, 'playlists.json'), JSON.stringify({ lists: [tag] }));
  fs.writeFileSync(path.join(dir, 'stream-cache.json'), '{"cache":1}');
  fs.writeFileSync(path.join(dir, 'wordmarks', 'index.json'), JSON.stringify({ items: { 111: { name: tag } } }));
  fs.writeFileSync(path.join(dir, 'wordmarks', '111.webp'), Buffer.from(`webp-${tag}`));
  fs.writeFileSync(path.join(dir, 'wordmarks', 'pending', '222.webp'), Buffer.from('preview'));
}
const read = (dir, f) => fs.readFileSync(path.join(dir, ...f.split('/')), 'utf8');

test('sauvegarde → restauration : données, logos et réglages reviennent ; caches et aperçus exclus', async () => {
  const a = tmp(), b = tmp(), out = path.join(a, 'x.waverbackup');
  profile(a, 'A'); profile(b, 'B');
  const bk = createBackup({ dataDir: () => a, version: '2.0.0', build: 't' });
  const r = await bk.write(out, { 'waver:settings': '{"theme":"nuit"}', other: 'x', 'waver:bad key!': 'y' });
  assert.equal(r.settings, 1);
  const doc = JSON.parse(zlib.gunzipSync(fs.readFileSync(out)).toString());
  assert.deepEqual(Object.keys(doc.files).sort(), ['library.json', 'playlists.json', 'wordmarks/111.webp', 'wordmarks/index.json']);
  // restauration dans le profil B
  const bkB = createBackup({ dataDir: () => b });
  const st = await bkB.stage(out, { 'waver:settings': '{"theme":"papier"}' });
  assert.equal(st.files, 4);
  assert.ok(fs.existsSync(st.safety), 'copie des données actuelles faite avant');
  assert.equal(read(b, 'library.json'), JSON.stringify({ tracks: ['B'] }), 'rien n’est remplacé avant le redémarrage');
  const ap = applyPendingRestore(b);
  assert.deepEqual(ap, { files: 4 });
  assert.equal(read(b, 'library.json'), JSON.stringify({ tracks: ['A'] }));
  assert.equal(read(b, 'wordmarks/111.webp'), 'webp-A');
  assert.equal(read(b, 'stream-cache.json'), '{"cache":1}', 'les caches restent');
  assert.ok(!fs.existsSync(path.join(b, 'restore-pending')));
  assert.deepEqual(bkB.takeLocal(), { 'waver:settings': '{"theme":"nuit"}' });
  assert.equal(bkB.takeLocal(), null, 'réglages remis une seule fois');
  // la copie de sécurité contient bien les anciennes données de B
  const safety = JSON.parse(zlib.gunzipSync(fs.readFileSync(st.safety)).toString());
  assert.equal(safety.files['library.json'].text, JSON.stringify({ tracks: ['B'] }));
  assert.equal(safety.local['waver:settings'], '{"theme":"papier"}');
});

test('fichiers refusés : pas une sauvegarde, JSON abîmé, chemins hors du profil ignorés', async () => {
  const d = tmp(); profile(d, 'D');
  const bk = createBackup({ dataDir: () => d });
  const bad = path.join(d, 'bad.waverbackup');
  fs.writeFileSync(bad, 'pas du gzip');
  await assert.rejects(bk.stage(bad, {}), /pas une sauvegarde/);
  fs.writeFileSync(bad, zlib.gzipSync(JSON.stringify({ format: 'autre', v: 1, files: {} })));
  await assert.rejects(bk.stage(bad, {}), /pas une sauvegarde/);
  fs.writeFileSync(bad, zlib.gzipSync(JSON.stringify({ format: 'waver-backup', v: 1, files: { 'library.json': { text: '{abîmé' } } })));
  await assert.rejects(bk.stage(bad, {}), /abîmée/);
  const evil = { '../../evil.json': { text: '{}' }, 'wordmarks/../x.webp': { b64: 'AA==' }, 'C:/x.json': { text: '{}' }, 'playlists.json': { text: '{"ok":1}' } };
  fs.writeFileSync(bad, zlib.gzipSync(JSON.stringify({ format: 'waver-backup', v: 1, files: evil, local: {} })));
  const st = await bk.stage(bad, {});
  assert.equal(st.files, 1);
  applyPendingRestore(d);
  assert.equal(read(d, 'playlists.json'), '{"ok":1}');
  assert.ok(!fs.existsSync(path.join(d, '..', 'evil.json')) && !fs.existsSync(path.join(path.dirname(d), 'x.webp')));
  assert.equal(read(d, 'library.json'), JSON.stringify({ tracks: ['D'] }), 'fichier absent de la sauvegarde : gardé');
});

test('sauvegarde faite par Rain : relue, réglages et thème repris sous le nom de Waver', async () => {
  const d = tmp(), old = path.join(d, 'x.rainbackup');
  const local = { 'rain:settings': '{"theme":"rain","lang":"fr"}', 'rain:queue': '[1]' };
  fs.writeFileSync(old, zlib.gzipSync(JSON.stringify({ format: 'rain-backup', v: 1, files: { 'library.json': { text: '{"ok":1}' } }, local })));
  const bk = createBackup({ dataDir: () => d });
  await bk.stage(old, {});
  applyPendingRestore(d);
  assert.equal(read(d, 'library.json'), '{"ok":1}');
  assert.deepEqual(bk.takeLocal(), { 'waver:settings': '{"theme":"waver","lang":"fr"}', 'waver:queue': '[1]' });
});

test('dépôt interrompu (sans manifeste) : ignoré et nettoyé', () => {
  const d = tmp(); profile(d, 'E');
  fs.mkdirSync(path.join(d, 'restore-pending'), { recursive: true });
  fs.writeFileSync(path.join(d, 'restore-pending', 'library.json'), '{"x":1}');
  assert.equal(applyPendingRestore(d), null);
  assert.equal(read(d, 'library.json'), JSON.stringify({ tracks: ['E'] }));
  assert.ok(!fs.existsSync(path.join(d, 'restore-pending')));
});
