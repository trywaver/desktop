// Pages d'artistes sans titres populaires (YouTube Music), sans réseau : où Waver va chercher leurs sons.
// node --test scripts/test-artists.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// covers.js importe « electron », absent hors de l'application : remplacé par un module vide
registerHooks({
  resolve: (s, c, next) => (s === 'electron' ? { url: 'data:text/javascript,export const nativeImage={},net={},app={};', shortCircuit: true } : next(s, c)),
});
const { createYouTubeProvider } = await import('../src/main/providers/youtube/index.js');
const { createCatalog } = await import('../src/main/catalog/catalog-service.js');

const ID = `UC${'a'.repeat(22)}`, CHANNEL = `UC${'c'.repeat(22)}`, vid = (n) => `video${String(n).padStart(6, '0')}`;
const runs = (...parts) => ({ runs: parts.map((p) => (typeof p === 'string' ? { text: p } : p)) });
const link = (text, browseId, pageType) => ({ text, navigationEndpoint: { browseEndpoint: { browseId, browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType } } } } });
const artistLink = (text, id = ID) => link(text, id, 'MUSIC_PAGE_TYPE_ARTIST');
const col = (...parts) => ({ musicResponsiveListItemFlexColumnRenderer: { text: runs(...parts) } });
const song = (n, title, by, length = '3:00') => ({ musicResponsiveListItemRenderer: { playlistItemData: { videoId: vid(n) }, flexColumns: [col(title), col(by, ' • ', length)] } });
const clip = (n, title, by, views = '702 k vues') => ({ musicTwoRowItemRenderer: { title: runs(title), subtitle: runs(by, ' • ', views), navigationEndpoint: { watchEndpoint: { videoId: vid(n) } } } });
const single = (id, title) => ({ musicTwoRowItemRenderer: { title: runs(link(title, id, 'MUSIC_PAGE_TYPE_ALBUM')), subtitle: runs('2024'), navigationEndpoint: link('', id, 'MUSIC_PAGE_TYPE_ALBUM').navigationEndpoint } });
const carousel = (title, contents, more) => ({ musicCarouselShelfRenderer: { header: { musicCarouselShelfBasicHeaderRenderer: { title: runs(more ? link(title, more, 'MUSIC_PAGE_TYPE_PLAYLIST') : title) } }, contents } });
const top = (...contents) => ({ musicShelfRenderer: { title: runs('Top des titres'), contents } });
const page = (name, sections, header = 'musicImmersiveHeaderRenderer') => ({
  header: { [header]: { title: runs(name) } },
  contents: { singleColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content: { sectionListRenderer: { contents: sections } } } }] } } });
const album = (title, ...tracks) => ({ header: { musicDetailHeaderRenderer: { title: runs(title), subtitle: runs('Single', ' • ', artistLink('Nils Frost'), ' • ', '2024') } }, contents: { musicShelfRenderer: { contents: tracks } } });

// faux YouTube Music : browse par identifiant (une liste = une réponse par appel), search par filtre
function waver({ browse = {}, search = () => ({}), ytdlp = {} }) {
  const asked = [];
  const fetch = async (url, { body }) => {
    const q = JSON.parse(body), found = /\/search/.test(url) ? search(q) : browse[q.browseId];
    asked.push(q.browseId || `search:${q.query}`);
    const json = Array.isArray(found) ? (found.length > 1 ? found.shift() : found[0]) : found;
    return { ok: !!json, status: json ? 200 : 404, json: async () => json };
  };
  const youtube = createYouTubeProvider({ fetch, ytdlp: { search: async () => [], listPlaylist: async () => { throw new Error('non'); }, ...ytdlp }, covers: {} });
  return { asked, catalog: createCatalog({ providers: { youtube, web: { ownsTrackId: () => false } }, discoverFile: '' }) };
}
const names = (list) => list.map((t) => `${t.artist} - ${t.title}`);

test('artiste avec ses titres : une seule requête, rien ne change', async () => {
  const { catalog, asked } = waver({ browse: { [ID]: page('Nils Frost', [top(song(1, 'Givre', artistLink('Nils Frost'))), carousel('Vidéos', [clip(2, 'Nils Frost - Givre (Clip)', 'Nils Frost')])]) } });
  const d = await catalog.artist('Nils Frost', ID);
  assert.deepEqual([names(d.top), d.songsId, asked.length], [['Nils Frost - Givre'], '', 1]);
});

test('rien que des vidéos : elles servent de classement, nom et titre remis à leur place', async () => {
  const { catalog } = waver({ browse: {
    [ID]: page('Nils Frost', [carousel('Vidéos', [clip(1, 'NILS FROST - GIVRE (CLIP)', 'Une chaîne'), clip(2, 'Dégel - Nils Frost', 'Une autre')], 'VLPLvideos')]),
    VLPLvideos: { contents: [song(1, 'NILS FROST - GIVRE (CLIP)', 'Une chaîne', '4:08'), song(2, 'Dégel - Nils Frost', 'Une autre'), song(3, 'Nils Frost - Banquise', 'Une chaîne')] },
  } });
  const d = await catalog.artist('Nils Frost', ID);
  assert.deepEqual(names(d.top), ['NILS FROST - GIVRE', 'Nils Frost - Dégel']);
  const songs = await catalog.artistSongs(d.songsId);
  assert.deepEqual([names(songs), songs[0].duration], [['NILS FROST - GIVRE', 'Nils Frost - Dégel', 'Nils Frost - Banquise'], 248]);
});

test('rien que des singles : leurs titres, puis ceux de la recherche (sans les homonymes), puis les clips sans doublon', async () => {
  const other = `UC${'h'.repeat(22)}`;
  const { catalog } = waver({
    browse: {
      [ID]: page('Nils Frost', [carousel('Singles et EP', [single('MPREb_un', 'Givre')]), carousel('Vidéos', [clip(8, 'Nils Frost - Givre (Clip)', 'Nils Frost'), clip(9, 'Nils Frost - En concert', 'Nils Frost')])]),
      MPREb_un: album('Givre', song(1, 'Givre', artistLink('Nils Frost'))),
    },
    search: () => ({ contents: [song(2, 'Banquise', artistLink('Nils Frost')), song(3, 'Autre Nils', artistLink('Nils Frost', other))] }),
  });
  const d = await catalog.artist('Nils Frost', ID);
  assert.equal(d.top.length, 0);
  assert.deepEqual(names(await catalog.artistSongs(d.songsId)), ['Nils Frost - Givre', 'Nils Frost - Banquise', 'Nils Frost - En concert']);
});

test('rubrique des titres oubliée par YouTube Music : la page est relue une fois', async () => {
  const empty = page('Nils Frost', [carousel('Singles et EP', [single('MPREb_un', 'Givre')])]);
  const { catalog, asked } = waver({ browse: { [ID]: [empty, page('Nils Frost', [top(song(1, 'Givre', artistLink('Nils Frost')))])] } });
  assert.deepEqual([names((await catalog.artist('Nils Frost', ID)).top), asked], [['Nils Frost - Givre'], [ID, ID]]);
});

test('simple chaîne (beatmaker) : trouvée par son nom exact, ses titres sont à son nom', async () => {
  const search = ({ params }) => (params ? {} : { contents: [song(1, 'x', link('Nils Beats 2', ID, 'MUSIC_PAGE_TYPE_USER_CHANNEL')), song(2, 'y', link('Nils Beats', CHANNEL, 'MUSIC_PAGE_TYPE_USER_CHANNEL'))] });
  const browse = { [CHANNEL]: page('Nils Beats', [carousel('Vidéos', [clip(1, '[FREE] Drill Type Beat - "Neige"', 'Nils Beats')])], 'musicVisualHeaderRenderer') };
  const ytdlp = { listPlaylist: async (url) => ({ title: 'x', entries: [1, 2].map((n) => ({ id: vid(n), title: n === 1 ? '[FREE] Drill Type Beat - "Neige"' : 'Verglas', uploader: url.split('/')[4], duration: 100 + n })) }) };
  const { catalog } = waver({ browse, search, ytdlp });
  const d = await catalog.artist('Nils Beats', null);
  assert.deepEqual([d.browseId, names(d.top)], [CHANNEL, ['Nils Beats - [FREE] Drill Type Beat - "Neige"']]);
  assert.deepEqual((await catalog.artistSongs(d.songsId)).map((t) => [t.artist, t.title, t.duration]), [['Nils Beats', '[FREE] Drill Type Beat - "Neige"', 101], ['Nils Beats', 'Verglas', 102]]);
  assert.equal(await catalog.artist('Inconnu au bataillon', null), null);
});

test('compte de sélections : sa playlist, jamais celles où il est seulement cité', async () => {
  const list = (id, by) => ({ musicTwoRowItemRenderer: { title: runs('Choix'), subtitle: runs('Playlist', ' • ', by), navigationEndpoint: { browseEndpoint: { browseId: id } } } });
  const { catalog } = waver({ browse: {
    [ID]: page('Nils Frost', [carousel('À retrouver ici', [list('VLPLcite', 'Quelqu’un')]), carousel('Playlists', [list('VLPLsienne', 'Nils Frost')])]),
    VLPLsienne: { contents: [song(1, 'Mix', 'Nils Frost')] }, VLPLcite: { contents: [song(2, 'Non', 'Autre')] },
  } });
  assert.deepEqual(names(await catalog.artistSongs((await catalog.artist('Nils Frost', ID)).songsId)), ['Nils Frost - Mix']);
});

// ---- clips, sorties et artistes suivis ----
// le module des sorties lit la langue de l'interface au chargement : page vide
globalThis.document ??= { documentElement: {}, body: {} };
globalThis.localStorage ??= { getItem: () => null, setItem() {} };
const { pickClips } = await import('../src/main/providers/youtube/clips.js');
const { allReleases, byPopularity, byYear } = await import('../src/renderer/state/releases.js');
const { createTaste } = await import('../src/main/library/taste-service.js');

test('clips : seulement les vidéos officielles, une fois chacune, titre sans le nom de l’artiste', () => {
  const v = (n, title, kind = 'OMV') => ({ id: vid(n), title, kind, artist: 'Sia', plays: '1 M', duration: 200 });
  const out = pickClips([v(1, 'Sia - Chandelier (Official Video)'), v(2, 'Sia - Chandelier (Official Video)'), v(3, 'Sia - Snowman [Official Lyric Video]'), v(4, 'Reprise de Chandelier', 'UGC')], 'Sia');
  assert.deepEqual(out.map((c) => [c.id, c.title, c.type]), [[vid(1), 'Chandelier', ''], [vid(3), 'Snowman', 'lyrics']]);
});

test('sorties : genre de chacune, et popularité d’après le rang de leurs titres', () => {
  const list = allReleases([{ browseId: 'a', title: 'Premier', year: '2001' }, { browseId: 'b', title: 'Greatest Hits', year: '2010' }],
    [{ browseId: 'c', title: 'Tube', year: '2020', type: 'Single' }, { browseId: 'd', title: 'Court', year: '2022', type: 'EP' }, { browseId: 'a', title: 'Premier' }]);
  assert.deepEqual(list.map((r) => r.browseId + r.kind), ['aalbum', 'bcompilation', 'csingle', 'dep']);
  assert.deepEqual(byPopularity(list, [{ albumId: 'c' }, { albumId: 'x', album: 'Premier' }]).map((r) => r.browseId), ['c', 'a', 'd', 'b']);
  assert.deepEqual(byYear(list).map((r) => r.browseId), ['d', 'c', 'b', 'a']);
});

test('suivre un artiste : une seule fois, gardé après un redémarrage, sans toucher aux goûts choisis', async () => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waver-gouts-')), file = path.join(dir, 'taste.json');
  const open = async () => { const t = createTaste({ file, imageUrl: () => '', imageName: () => '', onChange: () => {} }); await t.load(); return t; };
  try {
    const t = await open();
    await t.set({ genres: [{ id: 'jazz', level: 2 }], artists: [{ name: 'Miles Davis', id: ID }] });
    await t.follow({ name: 'Sia', id: CHANNEL }, true);
    await t.follow({ name: 'Sia', id: CHANNEL }, true);
    const again = (await open()).get();
    assert.deepEqual([again.follows.map((f) => f.name), again.genres.map((g) => g.id), again.artists.map((a) => a.name)], [['Sia'], ['jazz'], ['Miles Davis']]);
    await t.follow({ name: 'Sia', id: CHANNEL }, false);
    assert.deepEqual([(await open()).get().follows, (await open()).get().genres.length], [[], 1]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
