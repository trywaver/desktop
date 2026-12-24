// Plantage de l'interface : rechargement et trace.  npm run test:crash
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCrashGuard } from '../src/main/crash-guard.js';

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waver-crash-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'plantages.json');
  const app = Object.assign(new EventEmitter(), { getAppMetrics: () => [{ type: 'GPU', memory: { privateBytes: 2048 } }] });
  const s = { time: 0, calls: [], app, file };
  s.guard = createCrashGuard({ app, file, build: 'b1', context: () => ({ minimized: true }), onReload: (o) => s.calls.push(o.first ? 'premier' : 'suivant'), now: () => s.time, wait: (f) => f() });
  s.page = (url = 'waver://app/index.html') => ({ getURL: () => url, isDestroyed: () => false, reload: () => s.calls.push('recharge') });
  s.crash = (wc = s.page(), reason = 'crashed') => app.emit('render-process-gone', {}, wc, { reason, exitCode: 5 });
  s.read = async () => { await s.guard.saved(); return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : []; };
  return s;
}

test('l’interface plante : page rechargée, plantage noté', async (t) => {
  const s = setup(t);
  s.time = 10 * 60_000;
  s.crash();
  assert.deepEqual(s.calls, ['premier', 'recharge']);
  const [l] = await s.read();
  assert.deepEqual([l.page, l.reason, l.code, l.reload, l.build, l.minutes, l.minimized], ['main', 'crashed', 5, true, 'b1', 10, true]);
  assert.deepEqual(l.processes, [{ type: 'GPU', MB: 2 }]);
});
test('plantages à répétition : trois rechargements en cinq minutes, puis plus rien', async (t) => {
  const s = setup(t);
  for (let i = 0; i < 5; i++) s.crash();
  assert.deepEqual(s.calls, ['premier', 'recharge', 'suivant', 'recharge', 'suivant', 'recharge']);
  assert.deepEqual((await s.read()).map((l) => l.reload), [true, true, true, false, false]);
  s.time = 6 * 60_000;
  s.crash();
  assert.deepEqual(s.calls.slice(6), ['premier', 'recharge'], 'de nouveau après cinq minutes');
});
test('le mini-lecteur plante : il est rechargé, la musique n’est pas touchée', (t) => {
  const s = setup(t);
  s.crash(s.page('waver://app/mini.html'));
  assert.deepEqual(s.calls, ['recharge']);
});
test('fermeture normale ou Waver qui se quitte : rien', async (t) => {
  const s = setup(t);
  s.crash(s.page(), 'clean-exit');
  s.app.emit('before-quit');
  s.crash(s.page(), 'killed');
  assert.deepEqual(s.calls, []);
  assert.deepEqual(await s.read(), []);
});
test('carte graphique : notée, rien à recharger ; trente lignes gardées', async (t) => {
  const s = setup(t);
  for (let i = 0; i < 34; i++) s.app.emit('child-process-gone', {}, { type: 'GPU', reason: 'crashed', exitCode: i });
  const list = await s.read();
  assert.deepEqual(s.calls, []);
  assert.deepEqual([list.length, list[0].code, list.at(-1).code, list[0].process], [30, 4, 33, 'GPU']);
});
