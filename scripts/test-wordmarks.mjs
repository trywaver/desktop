// Tests hors ligne du détecteur de logos d'artistes (aucune requête réseau : Apple est simulé).
//   node scripts/test-wordmarks.mjs
// Couvre : vérification des images (formats, transparence, faux logos), lecture des pages Apple Music,
// erreurs réseau (nouvelles tentatives, délai, pause après un refus), homonymes, logos déjà fournis avec Waver,
// absence de téléchargement en double, enregistrement, validation visuelle, analyse de bibliothèque, redémarrage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sniff, webpInfo, pngInfo, analyzePixels, verdict } from '../src/main/wordmarks/image-check.js';
import { createAppleMusic, parseArtistPage, logoUrl, normName, AppleError } from '../src/main/providers/apple-music.js';
import { createWordmarkService } from '../src/main/wordmarks/wordmark-service.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUNDLED = path.join(ROOT, 'src/renderer/assets/wordmarks');
const manifest = JSON.parse(fs.readFileSync(path.join(BUNDLED, 'manifest.json'), 'utf8'));
const taylor = manifest.items.find((e) => e.key === 'taylor-swift');

// ---------- fabriques d'images ----------
let salt = 0;
function webp(w, h, { alpha = true, animated = false, size = 64 } = {}) {
  const extra = Buffer.alloc(size, ++salt % 251); // contenu unique : un SHA-256 différent à chaque image
  const head = Buffer.alloc(30);
  head.write('RIFF', 0, 'ascii'); head.write('WEBP', 8, 'ascii'); head.write('VP8X', 12, 'ascii');
  head.writeUInt32LE(10, 16);
  head[20] = (alpha ? 0x10 : 0) | (animated ? 0x02 : 0);
  head.writeUIntLE(w - 1, 24, 3); head.writeUIntLE(h - 1, 27, 3);
  const chunk = Buffer.alloc(8); chunk.write('ALPH', 0, 'ascii'); chunk.writeUInt32LE(size, 4);
  const buf = Buffer.concat([head, chunk, extra]);
  buf.writeUInt32LE(buf.length - 8, 4);
  return buf;
}
function png(w, h, colorType = 6) {
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0); ihdr.write('IHDR', 4, 'ascii'); ihdr.writeUInt32BE(w, 8); ihdr.writeUInt32BE(h, 12);
  ihdr[16] = 8; ihdr[17] = colorType;
  const iend = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr, Buffer.alloc(4), iend]);
}
// pixels BGRA prémultipliés (comme nativeImage.toBitmap())
function bitmap(w, h, paint) {
  const b = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = paint(x, y); if (!p) continue;
    const [r, g, bl, a] = p, i = (y * w + x) * 4;
    b[i] = Math.round(bl * a / 255); b[i + 1] = Math.round(g * a / 255); b[i + 2] = Math.round(r * a / 255); b[i + 3] = a;
  }
  return b;
}
const W = 600, H = 150;
const PIX = {
  // lettres : 8 jambages blancs sur fond transparent
  letters: () => bitmap(W, H, (x, y) => (y >= 30 && y < 120 && x >= 40 && x < 560 && (x - 40) % 65 < 38 ? [255, 255, 255, 255] : null)),
  // photo : opaque partout, mille couleurs
  photo: () => bitmap(W, H, (x, y) => [(x * 7) % 256, (y * 13) % 256, (x * y) % 256, 255]),
  // plaque opaque avec des lettres évidées
  plate: () => bitmap(W, H, (x, y) => (y >= 30 && y < 120 && x >= 40 && x < 560 && (x - 40) % 65 < 38 ? null : [20, 20, 30, 255])),
  // forme pleine multicolore détourée (photo détourée)
  blob: () => bitmap(W, H, (x, y) => (((x - 300) / 200) ** 2 + ((y - 75) / 60) ** 2 <= 1 ? [(x * 3) % 256, 255 - (x % 256), (y * 5) % 256, 255] : null)),
  empty: () => bitmap(W, H, () => null),
};
const analyze = (kind) => analyzePixels(PIX[kind](), W, H);
const goodStored = () => webpInfo(webp(1200, 300));

// ---------- 1. vérification des images ----------
test('sniff et en-têtes : WebP réel fourni, PNG, JPEG, fichier tronqué', () => {
  const real = fs.readFileSync(path.join(BUNDLED, 'taylor-swift.webp'));
  const info = webpInfo(real);
  assert.equal(sniff(real), 'webp');
  assert.equal(info.alpha, true);
  assert.deepEqual([info.width, info.height], [taylor.width, taylor.height]);
  assert.equal(info.truncated, false);
  assert.equal(webpInfo(real.subarray(0, real.length - 100)).truncated, true);
  assert.equal(sniff(Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array(20).fill(0)])), 'jpeg');
  assert.deepEqual(pngInfo(png(600, 150)), { format: 'png', width: 600, height: 150, bitDepth: 8, colorType: 6, alpha: true });
  assert.equal(pngInfo(png(600, 150, 2)).alpha, false); // RVB sans transparence
  assert.equal(webpInfo(webp(10, 10, { alpha: false })).alpha, false);
});

test('verdict : un vrai logo typographique est valide', () => {
  const v = verdict({ stored: goodStored(), analysis: { alpha: true }, metrics: analyze('letters'), expected: { width: 1200, height: 300 } });
  assert.equal(v.level, 'valid', v.reasons.join(', '));
});

test('verdict : photo, plaque opaque, image vide et fichier tronqué sont écartés', () => {
  const ex = { width: 1200, height: 300 };
  const photo = verdict({ stored: goodStored(), analysis: { alpha: true }, metrics: analyze('photo'), expected: ex });
  assert.equal(photo.level, 'invalid'); assert.match(photo.reasons.join(), /opaque/);
  const plate = verdict({ stored: goodStored(), analysis: { alpha: true }, metrics: analyze('plate'), expected: ex });
  assert.equal(plate.level, 'invalid'); assert.match(plate.reasons.join(), /fond opaque/);
  const empty = verdict({ stored: goodStored(), analysis: { alpha: true }, metrics: analyze('empty'), expected: ex });
  assert.equal(empty.level, 'invalid'); assert.match(empty.reasons.join(), /vide/);
  const cut = verdict({ stored: { ...goodStored(), truncated: true }, analysis: { alpha: true }, metrics: analyze('letters'), expected: ex });
  assert.equal(cut.level, 'invalid'); assert.match(cut.reasons.join(), /tronqué/);
});

test('verdict : sans alpha, mauvais format ou mauvaises proportions → écarté ; photo détourée → doute', () => {
  const m = analyze('letters');
  assert.equal(verdict({ stored: webpInfo(webp(1200, 300, { alpha: false })), analysis: { alpha: true }, metrics: m, expected: { width: 1200, height: 300 } }).level, 'invalid');
  assert.equal(verdict({ stored: { format: 'jpeg', width: 1200, height: 300 }, analysis: { alpha: true }, metrics: m }).level, 'invalid');
  assert.equal(verdict({ stored: goodStored(), analysis: { alpha: true }, metrics: m, expected: { width: 1000, height: 500 } }).level, 'invalid');
  const blob = verdict({ stored: goodStored(), analysis: { alpha: true }, metrics: analyze('blob'), expected: { width: 1200, height: 300 } });
  assert.equal(blob.level, 'suspect'); assert.match(blob.reasons.join(), /couleurs/);
});

test('verdict : un logo recadré au ras des lettres (coins touchés) reste valide', () => {
  // cas réel de Nirvana / SDM : lettres jusqu'aux coins, mais l'essentiel des bords reste transparent
  const m = analyzePixels(bitmap(W, H, (x, y) => ((x % 75) < 40 ? [250, 190, 30, 255] : null)), W, H);
  assert.ok(m.corners.filter((c) => c > 200).length >= 2);
  assert.equal(verdict({ stored: goodStored(), analysis: { alpha: true }, metrics: m, expected: { width: 1200, height: 300 } }).level, 'valid');
});

// ---------- 2. lecture des pages Apple Music ----------
const TEMPLATE = (res) => `https://is1-ssl.mzstatic.com/image/thumb/${res}/{w}x{h}{c}.{f}`;
function pageHtml(id, artistLogo, { kind = 'ArtistDetailPageIntent', pageId = id } = {}) {
  const item = { id, title: 'Test Artist' };
  if (artistLogo !== undefined) item.artistLogo = artistLogo;
  const data = { data: [{ intent: { $kind: kind, contentDescriptor: { identifiers: { storeAdamID: pageId } } }, data: { sections: [{ itemKind: 'artistDetailHeader', items: [item] }] } }] };
  return `<!doctype html><html><body><script type="application/json" id="serialized-server-data">${JSON.stringify(data)}</script></body></html>`;
}
const LOGO = (res, w = 1200, h = 300) => ({ dictionary: { url: TEMPLATE(res), width: w, height: h, bgColor: 'ffffff', textColor1: '000000' }, cropStyle: 'bb' });

test('page Apple Music : found / absent / unrecognized', () => {
  const found = parseArtistPage(pageHtml('42', LOGO('Features/v4/aa/bb/x.png')), '42');
  assert.equal(found.state, 'found');
  assert.equal(found.logo.resource, 'Features/v4/aa/bb/x.png');
  assert.equal(logoUrl(found.logo, 1200, 400, 'webp'), 'https://is1-ssl.mzstatic.com/image/thumb/Features/v4/aa/bb/x.png/1200x400bb.webp');
  assert.equal(parseArtistPage(pageHtml('42', undefined), '42').state, 'absent');
  assert.equal(parseArtistPage(pageHtml('42', null), '42').state, 'absent');
  assert.equal(parseArtistPage('<html>pas de données</html>', '42').state, 'unrecognized');
  assert.equal(parseArtistPage(pageHtml('42', LOGO('x.png'), { kind: 'AlbumDetailPageIntent' }), '42').state, 'unrecognized');
  assert.match(parseArtistPage(pageHtml('42', LOGO('abcdef.png'), { pageId: '43' }), '42').reason, /autre artiste/);
  // modèle d'adresse inattendu : hors CDN Apple, ou chemin qui remonte
  const bad = LOGO('abcdef.png'); bad.dictionary.url = 'https://example.com/image/thumb/abcdef.png/{w}x{h}{c}.{f}';
  assert.equal(parseArtistPage(pageHtml('42', bad), '42').state, 'unrecognized');
  assert.equal(parseArtistPage(pageHtml('42', LOGO('a/../../etc.png')), '42').state, 'unrecognized');
});

// ---------- 3. réseau (fetch simulé) ----------
function resp(status, body = '', type = 'application/json') {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  return { status, ok: status >= 200 && status < 300, url: '', headers: { get: (h) => (h === 'content-type' ? type : h === 'content-length' ? String(buf.length) : null) }, arrayBuffer: async () => buf };
}
const NOGAP = { itunes: 0, page: 0, cdn: 0 };
const itunes = (...names) => ({ results: names.map(([id, name, genre = 'Pop']) => ({ wrapperType: 'artist', artistId: id, artistName: name, primaryGenreName: genre, artistLinkUrl: `https://music.apple.com/us/artist/x/${id}` })) });

test('réseau : erreur passagère → 2 nouvelles tentatives puis ERROR typée', async () => {
  let calls = 0;
  const apple = createAppleMusic({ fetch: async () => { calls++; throw new TypeError('fetch failed'); }, userAgent: 'test', gaps: NOGAP });
  await assert.rejects(apple.searchArtists('X'), (e) => e instanceof AppleError && e.kind === 'network');
  assert.equal(calls, 3);
});

test('réseau : délai dépassé → timeout ; 500 puis 200 → réussite après une nouvelle tentative', async () => {
  let calls = 0;
  const slow = createAppleMusic({ fetch: async () => { calls++; throw new DOMException('signal timed out', 'TimeoutError'); }, userAgent: 'test', gaps: NOGAP });
  await assert.rejects(slow.searchArtists('X'), (e) => e.kind === 'timeout');
  assert.equal(calls, 3);
  let n = 0;
  const flaky = createAppleMusic({ fetch: async () => (++n === 1 ? resp(503) : resp(200, itunes(['1', 'X']))), userAgent: 'test', gaps: NOGAP });
  const r = await flaky.searchArtists('X');
  assert.equal(r.best.artistId, '1');
  assert.equal(n, 2);
});

test('réseau : refus 429 → pause de 10 min, plus aucune requête vers cet hôte', async () => {
  let calls = 0;
  const apple = createAppleMusic({ fetch: async () => { calls++; return resp(429); }, userAgent: 'test', gaps: NOGAP });
  await assert.rejects(apple.searchArtists('X'), (e) => e.kind === 'paused' && e.status === 429);
  await assert.rejects(apple.searchArtists('Y'), (e) => e.kind === 'paused');
  assert.equal(calls, 1);
  assert.ok(apple.pausedUntil().itunes > Date.now() + 9 * 60 * 1000);
});

test('réseau : réponse invalide, 404, image hors CDN, User-Agent honnête', async () => {
  const seen = [];
  const apple = createAppleMusic({
    fetch: async (url, opts) => { seen.push(opts.headers['User-Agent']); return url.includes('itunes') ? resp(200, '<html>oops', 'text/html') : resp(404, 'nope', 'text/html'); },
    userAgent: 'Waver/test', gaps: NOGAP,
  });
  await assert.rejects(apple.searchArtists('X'), (e) => e.kind === 'invalid');
  await assert.rejects(apple.artistLogo('42'), (e) => e.kind === 'http' && e.status === 404);
  await assert.rejects(apple.fetchImage('https://example.com/a.webp'), (e) => e.kind === 'invalid');
  await assert.rejects(apple.artistLogo('abc'), (e) => e.kind === 'invalid');
  assert.ok(seen.every((u) => u === 'Waver/test'));
});

test('identification : homonymes signalés, accents et « The » ignorés, seconde boutique', async () => {
  const urls = [];
  const apple = createAppleMusic({
    fetch: async (url) => {
      urls.push(url);
      const term = new URL(url).searchParams.get('term'), country = new URL(url).searchParams.get('country');
      if (term === 'Nirvana') return resp(200, itunes(['112018', 'Nirvana', 'Alternative'], ['256176428', 'Nirvana', 'Rock'], ['215143797', 'Nirvana (UK)']));
      if (term === 'michael buble') return resp(200, itunes(['799597', 'Michael Bublé']));
      if (term === 'Weeknd') return resp(200, itunes(['479756766', 'The Weeknd']));
      if (term === 'Bouss') return resp(200, country === 'us' ? itunes(['9', 'Boussole']) : itunes(['1471375035', 'Bouss']));
      return resp(200, { results: [] });
    }, userAgent: 'test', gaps: NOGAP,
  });
  const nir = await apple.searchArtists('Nirvana');
  assert.equal(nir.ambiguous, true); assert.equal(nir.exactCount, 2);
  assert.equal(nir.candidates[2].match, 'partial');
  assert.equal((await apple.searchArtists('michael buble')).best.artistId, '799597');
  assert.equal((await apple.searchArtists('Weeknd')).best.artistId, '479756766');
  const bouss = await apple.searchArtists('Bouss');
  assert.equal(bouss.best.artistId, '1471375035'); assert.equal(bouss.storefront, 'fr');
  assert.equal((await apple.searchArtists('zzzz')).best, null);
  assert.equal(normName('A$AP Rocky'), 'asap rocky');
  assert.ok(urls.every((u) => u.startsWith('https://itunes.apple.com/search?')));
});

// ---------- 4. service : stockage, doublons, statuts ----------
// Apple simulé au niveau du fournisseur : pages et images décrites par artiste
function fakeApple() {
  const pages = new Map(), images = new Map(), searches = new Map();
  const calls = { search: 0, page: 0, image: [] };
  return {
    calls, pages, images, searches,
    async searchArtists(q) { calls.search++; const r = searches.get(q); if (r instanceof Error) throw r; return r || { query: q, candidates: [], best: null }; },
    async artistLogo(id) {
      calls.page++; await new Promise((r) => setTimeout(r, 20));
      const p = pages.get(id); if (p instanceof Error) throw p;
      return { artistId: id, storefront: 'us', pageUrl: `https://music.apple.com/us/artist/${id}`, ...p };
    },
    async fetchImage(url) {
      calls.image.push(url);
      const res = /\/image\/thumb\/(.+)\/\d+x\d+bb\.(webp|png)$/.exec(url);
      const v = res && images.get(`${res[1]}.${res[2]}`);
      if (v instanceof Error) throw v;
      if (!v) throw new AppleError('http', 'HTTP 404', 404);
      return { buf: v, type: `image/${res[2]}`, url };
    },
  };
}
const found = (res, w = 1200, h = 300, name = 'Test Artist') => ({ state: 'found', name, logo: { template: TEMPLATE(res), resource: res, width: w, height: h, cropStyle: 'bb' } });

// les écritures différées de l'index (300 ms) doivent finir avant d'effacer le dossier temporaire
const cleanup = async (dir) => { await new Promise((r) => setTimeout(r, 450)); await fsp.rm(dir, { recursive: true, force: true }); };

async function makeService(dir) {
  const apple = fakeApple();
  const decoded = new Map(); // tampon PNG → pixels (rôle de nativeImage)
  const updates = [];
  const svc = createWordmarkService({
    apple, dir: () => dir, bundledDir: BUNDLED,
    decodePng: (buf) => decoded.get(buf.toString('base64')) || null,
    onUpdate: (s) => updates.push(s),
  });
  const addImages = (res, { stored = webp(1200, 300), kind = 'letters' } = {}) => {
    const check = png(W, H);
    check.write(res.slice(0, 8).padEnd(8, '_'), check.length - 16, 'latin1'); // un PNG différent par ressource
    decoded.set(check.toString('base64'), { bitmap: PIX[kind](), width: W, height: H });
    apple.images.set(`${res}.webp`, stored);
    apple.images.set(`${res}.png`, check);
    return stored;
  };
  return { svc, apple, addImages, updates };
}

test('service : artiste déjà parmi les 39 → DOWNLOADED sans aucun téléchargement', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'waver-wm-'));
  try {
    const { svc, apple } = await makeService(dir);
    apple.pages.set(taylor.artistId, found(taylor.resource, taylor.width, taylor.height, 'Taylor Swift'));
    const r = await svc.detect({ artistId: taylor.artistId, name: 'Taylor Swift' });
    assert.equal(r.status, 'downloaded'); assert.equal(r.bundled, 'taylor-swift');
    assert.equal(apple.calls.image.length, 0);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'pending')), []);
  } finally { await cleanup(dir); }
});

test('service : même image qu\'un logo fourni sous une autre adresse → DOWNLOADED, rien de stocké', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'waver-wm-'));
  try {
    const { svc, apple, addImages } = await makeService(dir);
    apple.pages.set('555', found('Features/v4/new/address.png', taylor.width, taylor.height));
    addImages('Features/v4/new/address.png', { stored: fs.readFileSync(path.join(BUNDLED, 'taylor-swift.webp')) });
    const r = await svc.detect({ artistId: '555', name: 'Copie' });
    assert.equal(r.status, 'downloaded'); assert.match(r.reason, /contenu identique/);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'pending')), []);
  } finally { await cleanup(dir); }
});

test('service : logo inédit → CUSTOM FOUND, enregistrement, pas de doublon, retrait', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'waver-wm-'));
  try {
    const { svc, apple, addImages } = await makeService(dir);
    apple.pages.set('1031397873', found('Features/v4/e1/c3/dua.png', 1200, 300, 'Dua Lipa'));
    const stored = addImages('Features/v4/e1/c3/dua.png');
    // deux demandes simultanées : une seule détection
    const [a, b] = await Promise.all([svc.detect({ artistId: '1031397873', name: 'Dua Lipa' }), svc.detect({ artistId: '1031397873', name: 'Dua Lipa' })]);
    assert.equal(a, b); assert.equal(a.status, 'found', a.reason);
    assert.equal(apple.calls.page, 1); assert.equal(apple.calls.image.length, 2);
    assert.ok(apple.calls.image[0].endsWith('/Features/v4/e1/c3/dua.png/1200x400bb.webp'));
    assert.ok(fs.existsSync(path.join(dir, 'pending/1031397873.webp')));
    // enregistrement : fichier déplacé (pas retéléchargé), métadonnées complètes
    const saved = await svc.save('1031397873');
    assert.equal(saved.status, 'downloaded');
    assert.equal(apple.calls.image.length, 2);
    assert.deepEqual(fs.readFileSync(path.join(dir, '1031397873.webp')), stored);
    assert.ok(!fs.existsSync(path.join(dir, 'pending/1031397873.webp')));
    const snap = await svc.list();
    const item = snap.items.find((i) => i.source === 'user');
    for (const k of ['artistId', 'name', 'cdnUrl', 'file', 'savedAt', 'fetchedAt', 'width', 'height', 'format', 'sha256', 'verification']) assert.ok(item[k], k);
    assert.equal(item.url, `waver://app/wordmark/1031397873.webp?v=${item.sha256.slice(0, 10)}`);
    assert.equal(snap.names[normName('Dua Lipa')], '1031397873');
    // l'index est écrit tout de suite après l'enregistrement
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')).items['1031397873']);
    // relance forcée : même ressource → DOWNLOADED, aucun téléchargement
    const again = await svc.detect({ artistId: '1031397873', name: 'Dua Lipa', force: true });
    assert.equal(again.status, 'downloaded');
    assert.equal(apple.calls.image.length, 2);
    assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith('.webp')).length, 1);
    // redémarrage : un nouveau service relit l'index
    const { svc: svc2 } = await makeService(dir);
    assert.ok((await svc2.list()).items.some((i) => i.artistId === '1031397873' && i.source === 'user'));
    // retrait
    await svc2.remove('1031397873');
    assert.ok(!fs.existsSync(path.join(dir, '1031397873.webp')));
  } finally { await cleanup(dir); }
});

test('service : artiste sans logo → NOT FOUND (page lue) ; page incomprise → UNVERIFIED', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'waver-wm-'));
  try {
    const { svc, apple } = await makeService(dir);
    apple.pages.set('1065981054', { state: 'absent', name: 'Billie Eilish', reason: 'Aucune propriété artistLogo' });
    apple.pages.set('77', { state: 'unrecognized', reason: 'Données SSR absentes' });
    assert.equal((await svc.detect({ artistId: '1065981054' })).status, 'not_found');
    assert.equal((await svc.detect({ artistId: '77' })).status, 'unverified');
    assert.equal(apple.calls.image.length, 0);
    await assert.rejects(svc.save('1065981054'));
  } finally { await cleanup(dir); }
});

test('service : erreur réseau → ERROR (pas NOT FOUND), mise en cache courte, relance possible', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'waver-wm-'));
  try {
    const { svc, apple, addImages } = await makeService(dir);
    apple.pages.set('88', new AppleError('network', 'Réseau indisponible'));
    const r = await svc.detect({ artistId: '88', name: 'Hors ligne' });
    assert.equal(r.status, 'error'); assert.equal(r.errorKind, 'network');
    assert.equal((await svc.detect({ artistId: '88' })).cached, true); // pas de nouvelle requête tout de suite
    assert.equal(apple.calls.page, 1);
    // réseau revenu : la relance (force) aboutit
    apple.pages.set('88', found('Features/v4/back/online.png'));
    addImages('Features/v4/back/online.png');
    assert.equal((await svc.detect({ artistId: '88', force: true })).status, 'found');
    // image : erreur CDN → ERROR
    apple.pages.set('89', found('Features/v4/cdn/down.png'));
    apple.images.set('Features/v4/cdn/down.png.webp', new AppleError('timeout', 'Délai dépassé (20 s)'));
    const c = await svc.detect({ artistId: '89' });
    assert.equal(c.status, 'error'); assert.equal(c.errorKind, 'timeout');
    assert.equal((await svc.list()).history.find((h) => h.artistId === '88' && h.status === 'error') !== undefined, true);
  } finally { await cleanup(dir); }
});

test('service : ressources invalides → ERROR ou écartées, jamais enregistrables', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'waver-wm-'));
  try {
    const { svc, apple, addImages } = await makeService(dir);
    // fichier JPEG à la place du WebP : erreur technique
    apple.pages.set('90', found('Features/v4/bad/jpeg.png'));
    addImages('Features/v4/bad/jpeg.png', { stored: Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array(60).fill(1)]) });
    const j = await svc.detect({ artistId: '90' });
    assert.equal(j.status, 'error'); assert.match(j.reason, /inutilisable/);
    // photo opaque : écartée (UNVERIFIED, niveau invalid), ni enregistrable ni validable
    apple.pages.set('91', found('Features/v4/bad/photo.png'));
    addImages('Features/v4/bad/photo.png', { kind: 'photo' });
    const p = await svc.detect({ artistId: '91' });
    assert.equal(p.status, 'unverified'); assert.equal(p.verification.level, 'invalid');
    await assert.rejects(svc.save('91'), /pas vérifié/);
    await assert.rejects(svc.validate('91', true));
    // proportions différentes de celles annoncées
    apple.pages.set('92', found('Features/v4/bad/ratio.png', 1200, 600));
    addImages('Features/v4/bad/ratio.png');
    assert.equal((await svc.detect({ artistId: '92' })).verification.level, 'invalid');
    assert.equal((await svc.list()).items.filter((i) => i.source === 'user').length, 0);
  } finally { await cleanup(dir); }
});

test('service : doute → validation visuelle (approuver = enregistrable, refuser = écarté)', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'waver-wm-'));
  try {
    const { svc, apple, addImages } = await makeService(dir);
    for (const id of ['93', '94']) { apple.pages.set(id, found(`Features/v4/blob/${id}.png`)); addImages(`Features/v4/blob/${id}.png`, { kind: 'blob' }); }
    const a = await svc.detect({ artistId: '93' });
    assert.equal(a.status, 'unverified'); assert.equal(a.verification.level, 'suspect');
    await assert.rejects(svc.save('93'));
    assert.equal((await svc.validate('93', true)).status, 'found');
    assert.equal((await svc.save('93')).status, 'downloaded');
    await svc.detect({ artistId: '94' });
    const no = await svc.validate('94', false);
    assert.equal(no.status, 'not_found');
    assert.ok(!fs.existsSync(path.join(dir, 'pending/94.webp')));
  } finally { await cleanup(dir); }
});

test('service : nom seul (analyse de bibliothèque) — homonymes jamais devinés, pause respectée', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'waver-wm-'));
  try {
    const { svc, apple, addImages } = await makeService(dir);
    const cand = (id, name, match = 'exact') => ({ artistId: id, name, match, storefront: 'us', genre: 'Rock' });
    apple.searches.set('Nirvana', { query: 'Nirvana', storefront: 'us', candidates: [cand('112018', 'Nirvana'), cand('256176428', 'Nirvana')], best: cand('112018', 'Nirvana'), ambiguous: true, exactCount: 2 });
    apple.searches.set('Taylor Swift', { query: 'Taylor Swift', storefront: 'us', candidates: [cand(taylor.artistId, 'Taylor Swift')], best: cand(taylor.artistId, 'Taylor Swift'), ambiguous: false, exactCount: 1 });
    apple.searches.set('Solo', { query: 'Solo', storefront: 'us', candidates: [cand('95', 'Solo')], best: cand('95', 'Solo'), ambiguous: false, exactCount: 1 });
    apple.pages.set('95', found('Features/v4/solo/logo.png', 1200, 300, 'Solo'));
    addImages('Features/v4/solo/logo.png');
    const nir = await svc.lookup('Nirvana');
    assert.equal(nir.status, 'unverified'); assert.equal(nir.candidates.length, 2);
    assert.equal(apple.calls.page, 0);
    assert.equal((await svc.lookup('Taylor Swift')).status, 'downloaded');
    assert.equal(apple.calls.page, 0);
    // un logo vérifié trouvé seul est enregistré directement
    assert.equal((await svc.lookup('Solo')).status, 'downloaded');
    assert.ok(fs.existsSync(path.join(dir, '95.webp')));
    // analyse : s'arrête dès qu'Apple demande une pause
    apple.searches.set('A', { query: 'A', candidates: [cand('96', 'A')], best: cand('96', 'A'), ambiguous: false, exactCount: 1 });
    apple.searches.set('B', { query: 'B', candidates: [cand('97', 'B')], best: cand('97', 'B'), ambiguous: false, exactCount: 1 });
    apple.pages.set('96', new AppleError('paused', 'Refus d\'Apple (HTTP 429)', 429));
    const pagesBefore = apple.calls.page;
    const st = await svc.scan(['Solo', 'Taylor Swift', 'A', 'B']);
    assert.equal(st.total, 2); // Solo et Taylor Swift sont déjà connus
    for (let i = 0; i < 100 && (await svc.list()).scan.running; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(apple.calls.page - pagesBefore, 1); // B n'a pas été demandé
  } finally { await cleanup(dir); }
});

test('service : homonymes départagés par leurs titres (détection automatique), jamais au hasard', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'waver-wm-'));
  try {
    const { svc, apple, addImages } = await makeService(dir);
    const cand = (id, name, sf = 'us') => ({ artistId: id, name, match: 'exact', storefront: sf, genre: 'Pop' });
    const song = (id, artistName, title) => ({ artistId: id, artistName, title });
    const prince = [cand('155814', 'Prince'), cand('1103874140', 'Prince'), cand('1694049752', 'Prince')];
    apple.searches.set('Prince', { query: 'Prince', storefront: 'us', candidates: prince, best: prince[0], ambiguous: true, exactCount: 3 });
    apple.pages.set('155814', found('Features/v4/prince/logo.png', 1200, 300, 'Prince'));
    addImages('Features/v4/prince/logo.png');
    const terms = [];
    apple.storefronts = ['us', 'fr'];
    apple.searchSongs = async (term, { storefront }) => {
      terms.push(`${storefront}:${term}`);
      if (term === 'Prince Purple Rain') return [song('659587', 'Prince & The Revolution', 'Purple Rain'), song('155814', 'Prince', 'Purple Rain (Live in Las Vegas 2007)')];
      if (term === 'Prince Shared') return [song('155814', 'Prince', 'Shared'), song('1103874140', 'Prince', 'Shared')];
      return [];
    };
    // sans titre : abstention (comme avant), aucune page lue
    assert.equal((await svc.lookup('Prince', { autoSave: false })).status, 'unverified');
    assert.equal(apple.calls.page, 0);
    // un titre que deux homonymes partagent ne tranche pas ; le suivant désigne le bon (sans « (Live …) »)
    const r = await svc.auto('Prince', { titles: ['Shared', 'Purple Rain'] });
    assert.equal(r.status, 'downloaded');
    assert.ok(fs.existsSync(path.join(dir, '155814.webp')));
    assert.deepEqual(terms, ['us:Prince Shared', 'us:Prince Purple Rain']);
    // déjà connu ensuite : plus aucune requête
    assert.equal((await svc.auto('Prince', { titles: ['Purple Rain'] })).status, 'known');
    // titres introuvables, mais un seul homonyme présent dans les réponses (seconde boutique) → lui
    const ninho = [cand('320366644', 'Ninho'), cand('1291025626', 'Ninho')];
    apple.searches.set('Ninho', { query: 'Ninho', storefront: 'us', candidates: ninho, best: ninho[0], ambiguous: true, exactCount: 2 });
    apple.pages.set('320366644', { state: 'absent', name: 'Ninho', reason: 'Aucune propriété artistLogo' });
    apple.searchSongs = async (term, { storefront }) => (storefront === 'fr' && term === 'Ninho Jefe' ? [song('320366644', 'Ninho', 'La vie qu’on mène')] : []);
    const n = await svc.lookup('Ninho', { titles: ['Jefe'] });
    assert.equal(n.status, 'not_found'); assert.equal(n.artistId, '320366644');
    // deux homonymes présents et aucun titre : personne
    const two = [cand('1', 'Twin'), cand('2', 'Twin')];
    apple.searches.set('Twin', { query: 'Twin', storefront: 'us', candidates: two, best: two[0], ambiguous: true, exactCount: 2 });
    apple.searchSongs = async () => [song('1', 'Twin', 'A'), song('2', 'Twin', 'B')];
    assert.equal((await svc.lookup('Twin', { titles: ['C'] })).status, 'unverified');
    // la même demande deux fois de suite : une seule détection
    const pagesBefore = apple.calls.page;
    apple.searches.set('Solo2', { query: 'Solo2', storefront: 'us', candidates: [cand('98', 'Solo2')], best: cand('98', 'Solo2'), ambiguous: false, exactCount: 1 });
    apple.pages.set('98', { state: 'absent', name: 'Solo2', reason: 'Aucune propriété artistLogo' });
    const both = await Promise.all([svc.auto('Solo2'), svc.auto('Solo2')]);
    assert.deepEqual(both.map((x) => x.status), ['not_found', 'not_found']);
    assert.equal(apple.calls.page - pagesBefore, 1);
  } finally { await cleanup(dir); }
});

test('manifeste : les logos fournis rattachés à un ID ont toujours le même contenu', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'waver-wm-'));
  try {
    const { svc } = await makeService(dir);
    const bundled = (await svc.list()).items.filter((i) => i.source === 'bundled');
    assert.equal(bundled.length, 39);
    assert.ok(bundled.filter((b) => b.artistId).every((b) => b.verified));
    assert.equal(new Set(bundled.filter((b) => b.artistId).map((b) => b.artistId)).size, bundled.filter((b) => b.artistId).length);
  } finally { await cleanup(dir); }
});
