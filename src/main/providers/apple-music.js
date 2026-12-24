// Apple Music, sources publiques uniquement : logos « wordmark » d'artistes (Custom Artist Wordmarks).
//
//   1. l'artiste est identifié par l'API publique iTunes Search (sans clé ni compte) → son Apple Artist ID ;
//   2. sa page publique music.apple.com/<boutique>/artist/<id> est lue : ses données SSR (balise
//      <script id="serialized-server-data">) décrivent l'en-tête de la page, dont la propriété « artistLogo »
//      quand l'artiste a un logo : { dictionary: { url: ".../image/thumb/<ressource>/{w}x{h}{c}.{f}", width, height }, cropStyle } ;
//   3. l'adresse du CDN (is1-ssl.mzstatic.com) est construite à partir de ce modèle, jamais inventée.
//
// Rien de privé : pas d'API amp-api (elle demande un jeton développeur), pas de contournement. Les pages /artist/
// sont autorisées par le robots.txt d'Apple et listées dans son sitemap. Si Apple change le format de ses pages, la
// lecture échoue proprement (« unrecognized ») au lieu de deviner.
//
// Réseau : une file par hôte (une requête à la fois, espacées), délai maximal par requête, deux nouvelles tentatives
// au plus sur une erreur passagère (réseau, 5xx), pause de 10 minutes après un refus (403, 429).

const ITUNES = 'https://itunes.apple.com/search';
const PAGE = (sf, id) => `https://music.apple.com/${sf}/artist/${id}`;
const SSR = /<script[^>]*\bid="serialized-server-data"[^>]*>([\s\S]*?)<\/script>/;
// modèle d'image du CDN d'Apple : https://isN-ssl.mzstatic.com/image/thumb/<ressource>/{w}x{h}{c}.{f}
const TEMPLATE = /^https:\/\/is\d{1,2}-ssl\.mzstatic\.com\/image\/thumb\/([A-Za-z0-9_\-.%/]{6,400})\/\{w\}x\{h\}\{c\}\.\{f\}$/;
const RESOURCE = /^[A-Za-z0-9_\-.%/]{6,400}$/;
const STOREFRONT = /^[a-z]{2}$/;
const ID = /^\d{1,12}$/;

const MAX_PAGE = 12 * 1024 * 1024; // une page d'artiste pèse ~0,8 Mo ; au-delà, ce n'est pas une page normale
const MAX_IMAGE = 8 * 1024 * 1024;
const PAUSE_MS = 10 * 60 * 1000;
const RETRIES = 2;

// Erreur réseau typée : kind = 'http' | 'timeout' | 'network' | 'paused' | 'invalid' (réponse inattendue)
export class AppleError extends Error {
  constructor(kind, message, status = 0) { super(message); this.kind = kind; this.status = status; }
}

// comparaison des noms : minuscules, sans accents, « & » = « and », ponctuation ignorée
export const normName = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/\$/g, 's').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const bare = (s) => normName(s).replace(/^the /, '');

// File d'attente d'un hôte : au plus `concurrency` requêtes à la fois, `gapMs` entre deux départs.
function createGate({ gapMs, concurrency = 1 }) {
  let active = 0, last = 0;
  const waiting = [];
  const pump = () => {
    if (active >= concurrency || !waiting.length) return;
    const wait = Math.max(0, last + gapMs - Date.now());
    if (wait > 0) { setTimeout(pump, wait); return; }
    const job = waiting.shift();
    active++; last = Date.now();
    job.run().then(job.resolve, job.reject).finally(() => { active--; pump(); });
    pump();
  };
  return (run) => new Promise((resolve, reject) => { waiting.push({ run, resolve, reject }); pump(); });
}

export function createAppleMusic({ fetch, userAgent, storefronts = ['us', 'fr'], gaps = {} }) {
  // iTunes Search limite à une vingtaine d'appels par minute : 1,5 s entre deux recherches
  const gates = {
    itunes: createGate({ gapMs: gaps.itunes ?? 1500 }),
    page: createGate({ gapMs: gaps.page ?? 1200 }),
    cdn: createGate({ gapMs: gaps.cdn ?? 250, concurrency: 2 }),
  };
  const paused = { itunes: 0, page: 0, cdn: 0 };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Une requête : file de l'hôte, délai maximal, nouvelles tentatives limitées sur les erreurs passagères
  async function request(host, url, { timeout = 15000, accept = '*/*', max = MAX_PAGE, as = 'text' } = {}) {
    const checkPause = () => {
      if (Date.now() < paused[host]) {
        throw new AppleError('paused', `Apple limite les requêtes : nouvel essai possible dans ${Math.ceil((paused[host] - Date.now()) / 60000)} min`);
      }
    };
    for (let attempt = 0; ; attempt++) {
      checkPause();
      try {
        return await gates[host](async () => {
          checkPause(); // requête déjà en file quand la pause a commencé
          let res;
          try {
            res = await fetch(url, { headers: { 'User-Agent': userAgent, Accept: accept, 'Accept-Language': 'en-US,en;q=0.8' }, signal: AbortSignal.timeout(timeout), redirect: 'follow' });
          } catch (e) {
            throw e?.name === 'TimeoutError' || e?.name === 'AbortError' ? new AppleError('timeout', `Délai dépassé (${Math.round(timeout / 1000)} s)`) : new AppleError('network', `Réseau indisponible (${e?.message || e})`);
          }
          if (res.status === 403 || res.status === 429) { paused[host] = Date.now() + PAUSE_MS; throw new AppleError('paused', `Refus d'Apple (HTTP ${res.status}) : pause de 10 minutes`, res.status); }
          if (!res.ok) throw new AppleError('http', `HTTP ${res.status}`, res.status);
          const len = Number(res.headers.get('content-length') || 0);
          if (len > max) throw new AppleError('invalid', `Réponse trop volumineuse (${len} octets)`);
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length > max) throw new AppleError('invalid', `Réponse trop volumineuse (${buf.length} octets)`);
          const type = res.headers.get('content-type') || '';
          return as === 'buffer' ? { buf, type, url: res.url || url } : { text: buf.toString('utf8'), type, url: res.url || url };
        });
      } catch (e) {
        const transient = e.kind === 'network' || e.kind === 'timeout' || (e.kind === 'http' && e.status >= 500);
        if (!transient || attempt >= RETRIES) throw e;
        await sleep(attempt ? 3000 : 1000);
      }
    }
  }

  // ---------- 1. identification : API iTunes Search ----------
  // Résultats « artiste » classés : nom identique (accents, casse, ponctuation ignorés) d'abord, puis l'ordre
  // d'iTunes (popularité). Les homonymes exacts sont signalés : l'interface laisse choisir, le mode automatique s'abstient.
  async function searchArtists(name, { limit = 10 } = {}) {
    const want = normName(name);
    if (!want) return { query: name, candidates: [], storefront: storefronts[0] };
    let last = null;
    for (const sf of storefronts) {
      const url = `${ITUNES}?${new URLSearchParams({ term: name, entity: 'musicArtist', attribute: 'artistTerm', limit: String(limit), country: sf, lang: 'en_us' })}`;
      const { text } = await request('itunes', url, { timeout: 10000, accept: 'application/json', max: 2 * 1024 * 1024 });
      let json;
      try { json = JSON.parse(text); } catch { throw new AppleError('invalid', 'Réponse iTunes illisible (JSON invalide)'); }
      if (!json || !Array.isArray(json.results)) throw new AppleError('invalid', 'Réponse iTunes inattendue');
      const candidates = json.results
        .filter((r) => r && r.wrapperType === 'artist' && ID.test(String(r.artistId || '')) && r.artistName)
        .map((r, rank) => {
          const n = normName(r.artistName);
          const match = n === want ? 'exact' : bare(r.artistName) === bare(name) ? 'exact' : n.startsWith(want) || want.startsWith(n) ? 'partial' : n.includes(want) ? 'contains' : 'other';
          return { artistId: String(r.artistId), name: String(r.artistName).slice(0, 200), genre: String(r.primaryGenreName || '').slice(0, 80), url: String(r.artistLinkUrl || '').split('?')[0].slice(0, 300), match, rank, storefront: sf };
        })
        .sort((a, b) => (a.match === 'exact' ? 0 : 1) - (b.match === 'exact' ? 0 : 1) || a.rank - b.rank);
      last = { query: name, storefront: sf, candidates };
      if (candidates.some((c) => c.match === 'exact')) break; // sinon : on essaie la boutique suivante
    }
    const exact = last.candidates.filter((c) => c.match === 'exact');
    return { ...last, exactCount: exact.length, best: exact[0] || null, ambiguous: exact.length > 1 };
  }

  // Titres d'iTunes Search : départagent des homonymes (« Prince » : quatre artistes de ce nom ; « Purple Rain » est
  // au bon). Même file et mêmes règles que la recherche d'artistes.
  async function searchSongs(term, { storefront = storefronts[0], limit = 15 } = {}) {
    const country = STOREFRONT.test(storefront) ? storefront : storefronts[0];
    const url = `${ITUNES}?${new URLSearchParams({ term, entity: 'song', limit: String(limit), country, lang: 'en_us' })}`;
    const { text } = await request('itunes', url, { timeout: 10000, accept: 'application/json', max: 2 * 1024 * 1024 });
    let json;
    try { json = JSON.parse(text); } catch { throw new AppleError('invalid', 'Réponse iTunes illisible (JSON invalide)'); }
    return (Array.isArray(json?.results) ? json.results : [])
      .filter((r) => r && r.wrapperType === 'track' && ID.test(String(r.artistId || '')) && r.trackName)
      .map((r) => ({ artistId: String(r.artistId), artistName: String(r.artistName || '').slice(0, 200), title: String(r.trackName).slice(0, 200), storefront: country }));
  }

  // ---------- 2. lecture de la page publique : artistLogo ----------
  // → { state: 'found' | 'absent' | 'unrecognized', name, artistId, storefront, pageUrl, logo?, reason? }
  //   found : en-tête de l'artiste trouvé avec un artistLogo exploitable
  //   absent : page lue et comprise, en-tête trouvé, pas d'artistLogo → NOT FOUND (vérifié)
  //   unrecognized : page reçue mais structure inconnue → impossible de conclure (UNVERIFIED)
  async function artistLogo(artistId, { storefront = storefronts[0] } = {}) {
    if (!ID.test(String(artistId))) throw new AppleError('invalid', 'Apple Artist ID invalide');
    const sf = STOREFRONT.test(storefront) ? storefront : storefronts[0];
    const pageUrl = PAGE(sf, artistId);
    const { text, type } = await request('page', pageUrl, { timeout: 20000, accept: 'text/html', max: MAX_PAGE });
    const base = { artistId: String(artistId), storefront: sf, pageUrl };
    if (!/text\/html/i.test(type)) return { ...base, state: 'unrecognized', reason: `Type de réponse inattendu (${type || 'inconnu'})` };
    return { ...base, ...parseArtistPage(text, String(artistId)) };
  }

  // ---------- 3. image du CDN ----------
  async function fetchImage(url) {
    if (!/^https:\/\/is\d{1,2}-ssl\.mzstatic\.com\/image\/thumb\//.test(url)) throw new AppleError('invalid', 'Adresse d\'image hors du CDN Apple');
    return request('cdn', url, { timeout: 20000, accept: 'image/webp,image/png,image/*', max: MAX_IMAGE, as: 'buffer' });
  }

  return { searchArtists, searchSongs, storefronts: [...storefronts], artistLogo, fetchImage, pausedUntil: () => ({ ...paused }) };
}

// Analyse des données SSR d'une page d'artiste (fonction pure, testable sans réseau).
export function parseArtistPage(html, artistId) {
  const m = SSR.exec(String(html || ''));
  if (!m) return { state: 'unrecognized', reason: 'Données SSR absentes de la page (serialized-server-data)' };
  let data;
  try { data = JSON.parse(m[1]); } catch { return { state: 'unrecognized', reason: 'Données SSR illisibles (JSON invalide)' }; }
  const pages = Array.isArray(data?.data) ? data.data : [];
  const page = pages.find((p) => p?.intent?.$kind === 'ArtistDetailPageIntent') || null;
  if (!page) return { state: 'unrecognized', reason: 'Page d\'artiste non reconnue (ArtistDetailPageIntent absent)' };
  const pageId = String(page.intent?.contentDescriptor?.identifiers?.storeAdamID || '');
  if (pageId && pageId !== artistId) return { state: 'unrecognized', reason: `La page décrit un autre artiste (${pageId})` };
  const sections = Array.isArray(page.data?.sections) ? page.data.sections : [];
  const header = sections.find((s) => s?.itemKind === 'artistDetailHeader');
  const item = header && Array.isArray(header.items) ? header.items.find((it) => String(it?.id || it?.contentDescriptor?.identifiers?.storeAdamID || '') === artistId) || header.items[0] : null;
  if (!item) return { state: 'unrecognized', reason: 'En-tête de l\'artiste introuvable dans la page' };
  const name = String(item.title || '').slice(0, 200);
  const logo = item.artistLogo;
  if (logo == null) return { state: 'absent', name, reason: 'Aucune propriété artistLogo dans l\'en-tête de l\'artiste' };
  const d = logo.dictionary || {};
  const t = TEMPLATE.exec(String(d.url || ''));
  const width = Number(d.width) || 0, height = Number(d.height) || 0;
  if (!t || !RESOURCE.test(t[1]) || t[1].split('/').includes('..') || width < 16 || height < 16) {
    return { state: 'unrecognized', name, reason: 'artistLogo présent mais son modèle d\'adresse est inattendu' };
  }
  return {
    state: 'found', name,
    logo: {
      template: d.url, resource: t[1], width, height,
      cropStyle: /^[a-z]{2}$/.test(logo.cropStyle || '') ? logo.cropStyle : 'bb',
      bgColor: /^[0-9a-f]{6}$/i.test(d.bgColor || '') ? d.bgColor : '',
      textColor: /^[0-9a-f]{6}$/i.test(d.textColor1 || '') ? d.textColor1 : '',
    },
  };
}

// Adresse d'une déclinaison de l'image : boîte w×h (l'image y tient sans être déformée), format webp / png
export function logoUrl(logo, w, h, format) {
  const fmt = format === 'png' ? 'png' : 'webp';
  return logo.template.replace('{w}', String(Math.round(w))).replace('{h}', String(Math.round(h))).replace('{c}', logo.cropStyle || 'bb').replace('{f}', fmt);
}
