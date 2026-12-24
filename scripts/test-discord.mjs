// Présence Discord : toujours active, quels que soient les réglages.  npm run test:discord
// Un faux Discord (canal nommé local) reçoit ce que Waver envoie : le vrai n'est jamais touché.
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { buildActivity, createDiscordPresence, sanitizeOptions, DISCORD_APP_ID } from '../src/main/integrations/discord-presence.js';
import { encode } from '../src/main/integrations/discord-rpc.js';

let run = 0; // un canal par test : Windows garde l'ancien un instant
const pipe = (i) => (process.platform === 'win32' ? `\\\\.\\pipe\\waver-test-${process.pid}-${run}-${i}` : `/tmp/waver-test-${process.pid}-${run}-${i}`);
const wait = async (ok, ms = 4000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = ok(); if (v) return v; await new Promise((r) => { setTimeout(r, 20); }); } throw new Error('rien reçu'); };

async function fakeDiscord() {
  const got = [];
  run++;
  const server = net.createServer((s) => {
    let b = Buffer.alloc(0);
    s.on('error', () => {});
    s.on('data', (c) => {
      b = Buffer.concat([b, c]);
      while (b.length >= 8 && b.length >= 8 + b.readInt32LE(4)) {
        const op = b.readInt32LE(0), len = b.readInt32LE(4), msg = JSON.parse(b.subarray(8, 8 + len).toString('utf8'));
        b = b.subarray(8 + len);
        if (op === 0) { got.app = msg.client_id; s.write(encode(1, { cmd: 'DISPATCH', evt: 'READY', data: { user: { id: '123456789012345678', username: 'test' }, config: { api_endpoint: '//discord.com/api' } } })); } else got.push(msg.args.activity);
      }
    });
  });
  await new Promise((r) => { server.listen(pipe(0), r); });
  return { got, close: () => server.close() };
}
const presenceFor = () => createDiscordPresence({
  pipe, fetch: async () => ({ ok: true, json: async () => [{ name: 'waver' }, { name: 'play' }, { name: 'pause' }, { name: 'note' }, { name: 'cd' }] }),
  catalog: { providerForTrack: (id) => id.startsWith('yt_'), known: () => null, hintFor: () => '' },
  library: { get: () => null }, youtube: { findOne: async () => null, artistPhoto: async () => null },
});
const song = { id: 'yt_abcdefghijk', title: 'Chandelier', artist: 'Sia', album: '', duration: 216, time: 10, playing: true };

test('aucun réglage n’éteint la présence', async () => {
  const d = await fakeDiscord(), p = presenceFor();
  try {
    p.configure({ enabled: false, clientId: 'n’importe quoi' }); // anciens réglages, ou réglages abîmés
    p.update(song);
    const a = await wait(() => d.got.find(Boolean));
    assert.equal(d.got.app, DISCORD_APP_ID);
    assert.match(a.details, /Chandelier/);
    assert.equal(p.status.status, 'connected');
    p.update({ ...song, playing: false }); // en pause : rien
    await wait(() => d.got.at(-1) === null || d.got.at(-1) === undefined);
  } finally { p.close(); d.close(); }
});
test('« Ne rien dire du morceau » : visible, sans titre ni artiste ni image', async () => {
  const d = await fakeDiscord(), p = presenceFor();
  try {
    p.configure({ hideInfo: true });
    p.update(song);
    const a = await wait(() => d.got.find(Boolean));
    assert.doesNotMatch(JSON.stringify(a), /Chandelier|Sia|ytimg/);
    assert.equal(a.status_display_type, 0, 'la liste des membres dit « Waver »');
  } finally { p.close(); d.close(); }
});
test('fichier du PC non partagé : visible, sans son titre', async () => {
  const d = await fakeDiscord(), p = presenceFor();
  try {
    p.configure({ shareLocal: false });
    p.update({ ...song, id: 'local_1', title: 'Démo privée' });
    const a = await wait(() => d.got.find(Boolean));
    assert.doesNotMatch(JSON.stringify(a), /Démo|Sia/);
  } finally { p.close(); d.close(); }
});
test('réglages reçus : « enabled » n’existe plus', () => assert.equal('enabled' in sanitizeOptions({ enabled: false }), false));
test('boutons : choisis un par un, texte personnalisé, liens fixes', async () => {
  const song2 = { ...song, title: 'Autre' };
  const d = await fakeDiscord(), p = presenceFor();
  try {
    p.configure({ siteButton: false, communityLabel: '  Mon   serveur ', url: 'https://exemple.fr', communityUrl: 'https://exemple.fr' });
    p.update(song);
    const a = await wait(() => d.got.find(Boolean));
    assert.deepEqual(a.buttons, [{ label: 'Mon serveur', url: 'https://discord.gg/waver' }]);
  } finally { p.close(); d.close(); }
  const btn = (o) => buildActivity(song2, sanitizeOptions(o)).buttons;
  assert.deepEqual(btn({}).map((b) => b.label), ['Download Waver', 'Join the Community']);
  assert.deepEqual(btn({ siteButton: false, communityButton: false, siteLabel: 'Waver' }), [{ label: 'Waver', url: 'https://tryrain.fun' }], 'jamais sans bouton');
  assert.equal(btn({ siteLabel: 'x'.repeat(50) })[0].label.length, 32);
  assert.equal(btn({ siteLabel: 'x'.repeat(31) + '🎧' })[0].label, 'x'.repeat(31), 'emoji jamais coupé');
});
