// Albums complets (providers/youtube/innertube.js), sans réseau : réponses de même structure que YouTube Music.
// node --test scripts/test-albums.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createInnerTube } from '../src/main/providers/youtube/innertube.js';

const vid = (n) => `VIDEO${String(n).padStart(6, '0')}`;
const badge = [{ musicInlineBadgeRenderer: { icon: { iconType: 'MUSIC_EXPLICIT_BADGE' } } }];
const nav = (browseId, pageType) => ({ browseEndpoint: { browseId, browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType } } } });
const CH = 'UC' + 'a'.repeat(22), OTHER = 'UC' + 'b'.repeat(22);
const runs = (text, navigationEndpoint) => ({ runs: [{ text, ...(navigationEndpoint ? { navigationEndpoint } : {}) }] });
const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const row = ([title, id, sec, explicit = true], extra = []) => ({ musicResponsiveListItemRenderer: {
  playlistItemData: { videoId: id }, ...(explicit ? { badges: badge } : {}),
  flexColumns: [runs(title), { runs: extra }].map((text) => ({ musicResponsiveListItemFlexColumnRenderer: { text } })),
  fixedColumns: [{ musicResponsiveListItemFixedColumnRenderer: { text: runs(mmss(sec)) } }],
} });
const album = ({ title, tracks, versions = [], channel = CH, explicit = true }) => ({
  header: { musicResponsiveHeaderRenderer: { title: runs(title), subtitle: runs('Album • 2025'), straplineTextOne: runs(channel === CH ? 'Aurora Lane' : 'Someone Else', nav(channel, 'MUSIC_PAGE_TYPE_ARTIST')), secondSubtitle: runs(`${tracks.length} titres`), ...(explicit ? { subtitleBadge: badge } : {}) } },
  shelf: { musicShelfRenderer: { contents: tracks.map((t) => row(t)) } },
  carousel: versions.map(([id, name, exp = true]) => ({ musicTwoRowItemRenderer: { title: runs(name), navigationEndpoint: nav(id, 'MUSIC_PAGE_TYPE_ALBUM'), subtitle: runs('Album • Aurora Lane'), ...(exp ? { subtitleBadges: badge } : {}) } })),
});
const hit = (title, id, sec) => row([title, id, sec], [{ text: 'Aurora Lane', navigationEndpoint: nav(CH, 'MUSIC_PAGE_TYPE_ARTIST') }, { text: ' • ' }, { text: 'Night Drive', navigationEndpoint: nav('MPREb_short000', 'MUSIC_PAGE_TYPE_ALBUM') }]);
function tube(pages, search = {}) {
  const calls = [];
  const it = createInnerTube(async (url, o) => {
    const b = JSON.parse(o.body), key = b.browseId || b.query;
    calls.push(key);
    const json = b.browseId ? pages[b.browseId] : (Object.entries(search).find(([q]) => b.query.startsWith(q))?.[1] || {});
    return { ok: !!json, status: json ? 200 : 404, json: async () => json };
  });
  return { it, calls };
}
const SHORT = 'MPREb_short000', LONG = 'MPREb_long0000', DELUXE = 'MPREb_deluxe00', CLEAN = 'MPREb_clean000';
const short = [['Trois', vid(3), 180], ['Quatre (avec Milo)', vid(4), 200]];
const long = [['Un', vid(11), 150], ['Deux', vid(12), 160], ['Trois', vid(13), 180], ['Quatre', vid(14), 201]];

test('version plus complète du même nom : tous les titres, dans son ordre, identifiants connus gardés', async () => {
  const { it, calls } = tube({
    [SHORT]: album({ title: 'Night Drive', tracks: short, versions: [[LONG, 'NIGHT DRIVE'], [DELUXE, 'Night Drive (Deluxe)'], [CLEAN, 'Night Drive', false]] }),
    [LONG]: album({ title: 'Night Drive', tracks: long }),
  });
  const al = await it.album(SHORT);
  assert.deepEqual(al.tracks.map((t) => [t.title, t.id]), [['Un', vid(11)], ['Deux', vid(12)], ['Trois', vid(3)], ['Quatre (avec Milo)', vid(4)]]);
  assert.equal(al.browseId, SHORT);
  assert.ok(al.tracks.every((t) => t.albumId === SHORT));
  assert.deepEqual(calls, [SHORT, LONG], 'ni la Deluxe ni la version censurée ne sont chargées');
});

test('jamais un autre album : artiste différent, titres manquants, version censurée, version en panne', async () => {
  const page = (versions) => album({ title: 'Night Drive', tracks: short, versions });
  for (const other of [
    album({ title: 'Night Drive', tracks: long, channel: OTHER }),
    album({ title: 'Night Drive', tracks: [long[0], long[1], ['Autre', vid(15), 90]] }),
    album({ title: 'Night Drive', tracks: long.map((t) => [...t, false]) }),
    undefined,
  ]) {
    const { it } = tube({ [SHORT]: page([[LONG, 'Night Drive']]), [LONG]: other });
    assert.deepEqual((await it.album(SHORT)).tracks.map((t) => t.id), [vid(3), vid(4)]);
  }
});

test('deux pistes avec la même vidéo : la bonne vidéo est retrouvée, sinon le doublon est retiré', async () => {
  const tracks = [['Un', vid(1), 150], ['Deux', vid(2), 269], ['Trois', vid(2), 292]];
  const pages = { [SHORT]: album({ title: 'Night Drive', tracks }) };
  const fixed = tube(pages, { Deux: { a: [hit('Deux', vid(20), 100), hit('Deux', vid(21), 269)] }, Trois: { a: [hit('Trois (Live)', vid(30), 292), hit('Trois', vid(31), 292)] } });
  assert.deepEqual((await fixed.it.album(SHORT)).tracks.map((t) => [t.title, t.id]), [['Un', vid(1)], ['Deux', vid(21)], ['Trois', vid(31)]]);
  const lost = tube(pages);
  assert.deepEqual((await lost.it.album(SHORT)).tracks.map((t) => t.title), ['Un', 'Deux']);
});

test('album normal : une seule requête, rien ne change', async () => {
  const { it, calls } = tube({ [SHORT]: album({ title: 'Night Drive', tracks: long }) });
  assert.equal((await it.album(SHORT)).tracks.length, 4);
  assert.deepEqual(calls, [SHORT]);
});
