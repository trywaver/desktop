// SoundCloud (providers/soundcloud, streaming/hls.js), sans réseau : recherche, profils d'artistes, écoute.
// node --test scripts/test-soundcloud.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// covers.js importe « electron », absent hors de l'application : remplacé par un module vide
registerHooks({
  resolve: (s, c, next) => (s === 'electron' ? { url: 'data:text/javascript,export const nativeImage={},net={},app={};', shortCircuit: true } : next(s, c)),
});
const { createSoundCloud, isSoundCloud, toEntry, artwork, artistSlug, parseProfile } = await import('../src/main/providers/soundcloud/index.js');
const { createCatalog } = await import('../src/main/catalog/catalog-service.js');
const { createWebProvider } = await import('../src/main/providers/web/index.js');
const { isHls, parsePlaylist, topBoxes, timescaleOf, buildSidx, openHls } = await import('../src/main/streaming/hls.js');

const info = (n, more = {}) => ({
  title: `Titre ${n}`, uploader: 'Aurora Lane', uploader_url: 'https://soundcloud.com/aurora', webpage_url: `https://soundcloud.com/aurora/t${n}`,
  url: `https://api.soundcloud.com/tracks/${n}`, duration: 100 + n, thumbnails: [{ url: 'https://i1.sndcdn.com/artworks-1-a-original.jpg' }], ...more });

// page publique d'un profil : même structure que soundcloud.com/<nom>/popular-tracks
const article = (path, title, length) => `<article class="audible" itemscope itemtype="http://schema.org/MusicRecording" itemprop="track">
  <h2 itemprop="name"><a itemprop="url" href="/${path}">${title}</a>
by <a href="/aurora">Aurora Lane</a></h2> <meta itemprop="duration" content="${length}" /></article>`;
const profile = (user, articles) => `<html><script>window.__sc_hydration = ${JSON.stringify([{ hydratable: 'geoip', data: {} }, { hydratable: 'user', data: user }])};</script>
  <article itemscope itemtype="http://schema.org/MusicGroup"><h1 itemprop="name"><a itemprop="url" href="/aurora">Aurora Lane</a></h1></article>${articles.join('\n')}</html>`;
const AURORA = {
  username: 'Aurora Lane', description: 'Bonjour ]; à tous', followers_count: 2229480, track_count: 3,
  avatar_url: 'https://i1.sndcdn.com/avatars-x-y-large.jpg', visuals: { visuals: [{ visual_url: 'https://i1.sndcdn.com/visuals-1-z-original.jpg' }] } };
const PAGE = profile(AURORA, [article('aurora/t1', 'Titre 1 &amp; demi', 'PT00H02M40S'), article('aurora/t2', 'Nils Frost - Titre 2', 'PT01H00M05S')]);

const youtube = (found = null) => ({ asked: [], trackId: (e) => `yt_${e.providerId}`, ownsTrackId: (id) => id.startsWith('yt_'), async artist(q) { this.asked.push(q); return found; } });
const YT_PAGE = { name: 'Nils Frost', browseId: `UC${'n'.repeat(22)}`, 
  top: [{ provider: 'youtube', providerId: 'nilsfrost01', title: 'Givre', artist: 'Nils Frost' }], albums: [], singles: [], related: [] };
function waver({ ytdlp = {}, pages = {}, yt = youtube() } = {}) {
  const asked = [];
  const fetchPage = async (u) => { asked.push(u); const p = pages[u.replace('https://soundcloud.com/', '')]; if (p == null) throw new Error('HTTP 404'); return p; };
  const soundcloud = createSoundCloud({ ytdlp, fetchPage });
  const web = createWebProvider({ ytdlp, soundcloud });
  return { asked, soundcloud, web, yt, catalog: createCatalog({ providers: { youtube: yt, web }, soundcloud, discoverFile: '' }) };
}

test('liens et identifiants : seul le domaine soundcloud.com est reconnu', () => {
  for (const u of ['https://soundcloud.com/a/b', 'https://m.soundcloud.com/a/sets/b', 'https://on.soundcloud.com/xyz']) assert.ok(isSoundCloud(u), u);
  for (const u of ['https://exemple.com/?u=soundcloud.com', 'https://soundcloud.com.evil.tld/a', 'file://soundcloud.com/a', 'ytsearch1:x', '']) assert.ok(!isSoundCloud(u), u);
  assert.deepEqual(['sc:aurora-lane', 'sc:../x', 'UCabc', ''].map(artistSlug), ['aurora-lane', '', '', '']);
  assert.equal(artwork('https://ailleurs.tld/x-original.jpg'), '');
});

test('titre : le profil n’est donné que si le compte est bien celui de l’artiste', () => {
  const a = toEntry(info(1)), b = toEntry(info(2, { title: 'Nils Frost - Autre' }));
  assert.deepEqual([a.artist, a.artists, a.thumb], ['Aurora Lane', [{ name: 'Aurora Lane', id: 'sc:aurora' }], 'https://i1.sndcdn.com/artworks-1-a-t500x500.jpg']);
  assert.deepEqual([b.artist, b.title, b.artists], ['Nils Frost', 'Autre', undefined]);
});

test('recherche : adresse publique du titre, extraits de 30 s et doublons écartés, premiers résultats avant la fin', async () => {
  const items = [info(1), info(1), info(2, { duration: 30 }), ...Array.from({ length: 10 }, (_, k) => info(k + 3))];
  let asked, first;
  const { catalog } = waver({ ytdlp: { details: async (target, args, on) => { asked = [target, args]; items.forEach(on); return { items }; } } });
  const { items: found } = await catalog.searchSoundCloud('Aurora', (l) => { first = l; });
  assert.match(asked[0], /^scsearch\d+:Aurora$/);
  assert.ok(asked[1].includes('--flat-playlist'));
  assert.deepEqual([found.length, first.length], [11, 8]);
  assert.deepEqual([found[0].url, found[0].service, found[0].artists[0].id], ['https://soundcloud.com/aurora/t1', 'soundcloud', 'sc:aurora']);
  assert.equal(catalog.known(found[0].id).url, found[0].url);
});

test('profil : compte, images et titres lus dans la page', async () => {
  const { user, tracks } = parseProfile(PAGE);
  assert.equal(user.description, AURORA.description);
  assert.deepEqual(tracks.map((t) => [t.title, t.duration]), [['Titre 1 & demi', 160], ['Nils Frost - Titre 2', 3605]]);
  assert.deepEqual(parseProfile('<html>Erreur</html>'), { user: null, tracks: [] });

  const { catalog, yt } = waver({ pages: { 'aurora/popular-tracks': PAGE } });
  const d = await catalog.artist('Aurora Lane', 'sc:aurora');
  assert.deepEqual([d.name, d.browseId, d.songsId, d.top.length, yt.asked.length], ['Aurora Lane', 'sc:aurora', 'sc:aurora', 2, 0]);
  assert.match(d.subscribers, /^2,2\sM$/);
  assert.equal(catalog.imageUrl(d.avatar), 'https://i1.sndcdn.com/avatars-x-y-t500x500.jpg');
  assert.equal(catalog.imageUrl(d.banner), 'https://i1.sndcdn.com/visuals-1-z-t2480x520.jpg');
  assert.equal((await catalog.artist('Aurora Lane', 'sc:absent')), null);
});

test('profil : compte d’un autre nom → YouTube Music d’abord, le compte en dernier recours', async () => {
  const pages = { 'aurora/popular-tracks': PAGE };
  assert.equal((await waver({ pages, yt: youtube(YT_PAGE) }).catalog.artist('Nils Frost', 'sc:aurora')).browseId, YT_PAGE.browseId);
  assert.equal((await waver({ pages }).catalog.artist('Nils Frost', 'sc:aurora')).browseId, 'sc:aurora');
  // un artiste de YouTube Music qui ne porte pas ce nom non plus ne vaut pas mieux que le compte
  assert.equal((await waver({ pages, yt: youtube(YT_PAGE) }).catalog.artist('Inconnue', 'sc:aurora')).browseId, 'sc:aurora');
});

test('profil : une page YouTube Music sans aucun son ne passe pas devant le compte ; onglet « Titres » en secours', async () => {
  const pages = { 'aurora/popular-tracks': PAGE }, empty = { ...YT_PAGE, top: [], videos: [] };
  assert.equal((await waver({ pages, yt: youtube(empty) }).catalog.artist('Nils Frost', 'sc:aurora')).browseId, 'sc:aurora');
  // un compte qui a des sons ne laisse pas sa place à une simple chaîne YouTube du même nom
  const yt = youtube();
  await waver({ pages, yt }).catalog.artist('Nils Frost', 'sc:aurora');
  assert.equal(yt.asked[0].channels, false);
  // « Populaires » vide, ou sans réponse
  for (const popular of [profile(AURORA, []), null]) {
    const d = await waver({ pages: { 'aurora/popular-tracks': popular, 'aurora/tracks': PAGE } }).catalog.artist('Aurora Lane', 'sc:aurora');
    assert.deepEqual([d.top.length, d.songsId], [2, 'sc:aurora']);
  }
});

test('artiste inconnu de YouTube Music : son compte SoundCloud, sinon les titres à son nom, jamais un titre qui le cite', async () => {
  const search = (...found) => ({ details: async (_t, _a, on) => { found.forEach(on); return { items: found }; } });
  const other = (n, title) => info(n, { title, uploader: 'Label', uploader_url: 'https://soundcloud.com/label' });
  const pages = { 'aurora/popular-tracks': PAGE };
  assert.equal((await waver({ pages, ytdlp: search(other(7, 'Aurora Lane - Seule'), info(1)) }).catalog.findArtist('aurora lane')).browseId, 'sc:aurora');
  const d = await waver({ ytdlp: search(other(7, 'Aurora Lane - Seule'), other(8, 'Label - Aurora Lane remix')) }).catalog.findArtist('Aurora Lane');
  assert.deepEqual([d.name, d.browseId, d.top.map((t) => t.title)], ['Aurora Lane', '', ['Seule']]);
  assert.equal(await waver({ ytdlp: search(other(8, 'Label - Aurora Lane remix')) }).catalog.findArtist('Aurora Lane'), null);
});

test('tous les titres : durée des derniers reprise de la page, titre déjà connu gardé complet', async () => {
  const entries = [3, 2, 1].map((n) => ({ url: `https://soundcloud.com/aurora/t${n}`, title: `Titre ${n}`, uploader: '', duration: 0 }));
  const calls = [];
  const { catalog } = waver({
    ytdlp: { listPlaylist: async (u) => { calls.push(u); return { title: 'x', entries }; }, details: async (_t, _a, on) => { on(info(1)); return { items: [1] }; } },
    pages: { 'aurora/popular-tracks': PAGE, 'aurora/tracks': profile(AURORA, [article('aurora/t2', 'Titre 2', 'PT00H03M00S')]) },
  });
  await catalog.searchSoundCloud('Aurora');
  const songs = await catalog.artistSongs('sc:aurora');
  assert.deepEqual(calls, ['https://soundcloud.com/aurora/tracks']);
  assert.deepEqual(songs.map((t) => [t.title, t.duration, !!t.thumb, t.artist]), [['Titre 3', 0, false, 'Aurora Lane'], ['Titre 2', 180, false, 'Aurora Lane'], ['Titre 1', 101, true, 'Aurora Lane']]);

  // yt-dlp n'a rien donné : au moins les titres de la page
  const half = waver({ ytdlp: { listPlaylist: async () => { throw new Error('HTTP Error 403'); } }, pages: { 'aurora/popular-tracks': PAGE, 'aurora/tracks': PAGE } });
  assert.equal((await half.catalog.artistSongs('sc:aurora')).length, 2);
});

test('pochette : demandée à SoundCloud quand on n’a que l’adresse du titre', async () => {
  const page = 'https://soundcloud.com/aurora/t1';
  const { web } = waver({ pages: { [`oembed?format=json&url=${encodeURIComponent(page)}`]: JSON.stringify({ thumbnail_url: 'https://i1.sndcdn.com/artworks-9-b-t500x500.jpg' }) } });
  const [c] = web.coverCandidates('st_0', '', page);
  assert.equal(await c.find(), 'https://i1.sndcdn.com/artworks-9-b-t500x500.jpg');
  assert.deepEqual(web.coverCandidates('st_0', '', 'https://label.bandcamp.com/track/x'), []);
});

test('écoute : un titre SoundCloud passe par SoundCloud, sans extraits ; refus expliqués, autres sites inchangés', async () => {
  const calls = [], errors = { t2: 'This video is DRM protected', t3: 'Unable to download JSON metadata: HTTP Error 404: Not Found' };
  const { web } = waver({ ytdlp: { directUrl: async (u, q, o) => { calls.push(o?.format); const e = errors[u.split('/').pop()]; if (e) throw new Error(`ERROR: [soundcloud] ${e}`); return 'https://flux'; } } });
  await web.resolveStream('https://soundcloud.com/aurora/t1', 'max');
  await web.resolveStream('https://label.bandcamp.com/track/x', 'max');
  assert.match(calls[0], /format_id!\*=preview/);
  assert.equal(calls[1], undefined);
  await assert.rejects(web.resolveStream('https://soundcloud.com/aurora/t2', 'max'), { code: 'locked' });
  await assert.rejects(web.resolveStream('https://soundcloud.com/aurora/t3', 'max'), { code: 'gone' });
});

// ---- flux HLS servi comme un seul fichier (streaming/hls.js) ----
const box = (type, body = Buffer.alloc(0)) => { const h = Buffer.alloc(8); h.writeUInt32BE(8 + body.length, 0); h.write(type, 4, 'latin1'); return Buffer.concat([h, body]); };
const mdhd = Buffer.alloc(24); mdhd.writeUInt32BE(44100, 12);
const INIT = Buffer.concat([box('ftyp', Buffer.alloc(20)), box('moov', box('mdhd', mdhd))]);
const SEGS = [700, 900, 500].map((n, k) => Buffer.concat([box('styp', Buffer.alloc(16)), box('sidx', Buffer.alloc(44)), box('moof', Buffer.alloc(300, k + 1)), box('mdat', Buffer.alloc(n, k + 7))]));
const LIST = (sig) => ['#EXTM3U', '#EXT-X-VERSION:7', `#EXT-X-MAP:URI="init.mp4?${sig}"`, ...SEGS.flatMap((_, k) => ['#EXTINF:10.0,', `d${k}.m4s?${sig}`]), '#EXT-X-ENDLIST'].join('\n');
function cdn() {
  const state = { valid: 'a' };
  state.fetch = async (u, { headers = {} } = {}) => {
    const { pathname, search } = new URL(u);
    if (search !== `?${state.valid}`) return new Response(null, { status: 403 });
    if (pathname.endsWith('.m3u8')) return new Response(LIST(state.valid));
    if (pathname === '/init.mp4') return new Response(INIT);
    const b = SEGS[+pathname[2]], [, s, e] = /bytes=(\d+)-(\d+)/.exec(headers.Range), end = Math.min(+e, b.length - 1);
    return new Response(b.subarray(+s, end + 1), { status: 206, headers: { 'content-range': `bytes ${s}-${end}/${b.length}` } });
  };
  return state;
}
const readAll = async (stream) => Buffer.from(await new Response(stream).arrayBuffer());

test('HLS : liste lue, flux chiffré refusé', () => {
  assert.ok(isHls('https://x.tld/a/playlist.m3u8?sig=1'));
  assert.ok(!isHls('https://x.tld/a.mp3?u=playlist.m3u8'));
  const pl = parsePlaylist(LIST('a'), 'https://x.tld/p.m3u8');
  assert.deepEqual([pl.init, pl.segments.length, pl.segments[2]], ['https://x.tld/init.mp4?a', 3, { url: 'https://x.tld/d2.m4s?a', duration: 10 }]);
  assert.throws(() => parsePlaylist(LIST('a').replace('#EXTINF', '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x"\n#EXTINF'), 'https://x.tld/'), { code: 'locked' });
  assert.throws(() => parsePlaylist('<html>', 'https://x.tld/'));
  assert.equal(timescaleOf(INIT), 44100);
  assert.equal(buildSidx([{ size: 10, duration: 1 }], 44100).length, 52);
});

test('HLS : fichier virtuel exact, quelle que soit la plage demandée ; index juste', async () => {
  const hls = await openHls('https://x.tld/p.m3u8?a', { fetch: cdn().fetch });
  const all = await readAll(hls.stream(0, hls.total - 1));
  assert.equal(all.length, hls.total);
  const boxes = topBoxes(all);
  assert.deepEqual(boxes.map((b) => b.type), ['ftyp', 'moov', 'sidx', ...SEGS.flatMap(() => ['styp', 'free', 'moof', 'mdat'])]);
  // chaque entrée de l'index tombe sur un « moof », et la dernière à la fin du fichier
  const idx = boxes[2];
  let at = idx.at + idx.size + Number(all.readBigUInt64BE(idx.at + 28));
  for (let k = 0; k < 3; k++) {
    assert.equal(all.toString('latin1', at + 4, at + 8), 'moof');
    assert.equal(all.readUInt32BE(idx.at + 44 + k * 12), 441000);
    at += all.readUInt32BE(idx.at + 40 + k * 12);
  }
  assert.equal(at, hls.total);
  for (const [s, e] of [[0, 0], [5, 60], [INIT.length - 3, INIT.length + 200], [1300, 1301], [400, hls.total - 1], [hls.total - 1, hls.total - 1], [1200, 2500]]) {
    const fresh = await openHls('https://x.tld/p.m3u8?a', { fetch: cdn().fetch });
    assert.ok((await readAll(fresh.stream(s, e))).equals(all.subarray(s, e + 1)), `${s}-${e}`);
  }
});

test('HLS : adresses expirées en cours de lecture → redemandées une fois, sans trou', async () => {
  const net = cdn();
  let renewed = 0;
  const hls = await openHls('https://x.tld/p.m3u8?a', { fetch: net.fetch, renew: async () => { renewed++; return 'https://x.tld/p.m3u8?b'; } });
  net.valid = 'b';
  const all = await readAll(hls.stream(0, hls.total - 1));
  assert.deepEqual([all.length, renewed], [hls.total, 1]);
  net.valid = 'c';
  const dead = await openHls('https://x.tld/p.m3u8?c', { fetch: net.fetch });
  net.valid = 'd';
  await assert.rejects(readAll(dead.stream(0, dead.total - 1)));
});
