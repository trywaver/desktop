// Passage de Rain à Waver, sans rien perdre (src/main/old-name.js) : node --test scripts/test-old-name.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pickDataDir, importOldSettings } from '../src/main/old-name.js';
import { sideFile, oldSideFile, readSide } from '../src/main/library/side-file.js';
import { parseLink, shortId } from '../src/renderer/core/share-link.js';

function tmp(t) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'waver-nom-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; }
const used = (dir) => fs.mkdirSync(path.join(dir, 'Local Storage'), { recursive: true });

test('dossier de données : celui de Rain s’il a servi, sinon celui de Waver', (t) => {
  const d = tmp(t), rain = path.join(d, 'Rain'), waver = path.join(d, 'Waver');
  assert.equal(pickDataDir(d, waver), waver, 'nouvelle installation');
  fs.mkdirSync(waver); // dossier vide créé par Electron au démarrage
  used(rain);
  assert.equal(pickDataDir(d, waver), rain);
  used(waver);
  assert.equal(pickDataDir(d, waver), waver, 'Waver déjà utilisé : on n’en change plus');
});

test('réglages de Rain : repris une seule fois, sans écraser une restauration en attente', async (t) => {
  const d = tmp(t), file = path.join(d, 'restore-local.json');
  let reads = 0;
  const old = async () => { reads++; return { 'rain:settings': '{"theme":"rain","v":7}', 'rain:eq': '1', autre: 'x' }; };
  used(d);
  assert.equal(await importOldSettings(d, old), 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { 'waver:settings': '{"theme":"waver","v":7}', 'waver:eq': '1' });
  fs.rmSync(file);
  assert.equal(await importOldSettings(d, old), 0);
  assert.ok(!fs.existsSync(file) && reads === 1);

  const e = tmp(t);
  used(e);
  fs.writeFileSync(path.join(e, 'restore-local.json'), '{"waver:eq":"2"}');
  await importOldSettings(e, old);
  assert.equal(fs.readFileSync(path.join(e, 'restore-local.json'), 'utf8'), '{"waver:eq":"2"}');
});

test('lecture des anciens réglages en échec : réessayée au lancement suivant', async (t) => {
  const d = tmp(t);
  used(d);
  await assert.rejects(importOldSettings(d, async () => { throw new Error('page'); }));
  assert.equal(await importOldSettings(d, async () => ({ 'rain:eq': '1' })), 1);
});

test('fichier compagnon : l’ancien nom est lu, le nouveau passe devant', async (t) => {
  const f = path.join(tmp(t), 'a.mp3');
  fs.writeFileSync(oldSideFile(f), '{"title":"ancien"}');
  assert.equal((await readSide(f)).title, 'ancien');
  fs.writeFileSync(sideFile(f), '{"title":"nouveau"}');
  assert.equal((await readSide(f)).title, 'nouveau');
});

test('liens : rain:// et waver:// ouvrent la même chose', () => {
  for (const s of ['rain', 'waver']) {
    assert.equal(parseLink(`${s}://open/track?id=dQw4w9WgXcQ`).items[0].id, 'dQw4w9WgXcQ');
    assert.equal(shortId(`${s}://open/Abc1234`), 'Abc1234');
  }
});
