// Présence Discord : transforme « ce que Waver joue » en activité Discord, selon les réglages
// (sur le modèle de Music Presence) : texte des lignes, pochette, petite image, progression, pause, fichiers du PC.
import { createDiscordRpc } from './discord-rpc.js';
import { UNKNOWN_ARTIST } from '../core/lang.js';

export const DISCORD_APP_ID = '1577981223861485651'; // application Discord « Waver » (avec les 5 images de Waver)
const LEGACY_APP_IDS = ['1577770047294677002']; // ancienne application (Waver 2.0.1), sans images : remplacée
const STATUS_DISPLAY = { name: 0, artist: 1, title: 2 }; // ce que la liste des membres affiche après « Écoute »
// La présence est toujours active : aucun réglage ne l'éteint, ils ne changent que ce que dit la carte.
export const PRESENCE_DEFAULTS = {
  clientId: DISCORD_APP_ID, activity: 'listening', statusDisplay: 'title', lang: 'fr',
  target: '', // compte Discord où afficher la présence ('' : le premier Discord ouvert sur le PC)
  // informations sur la musique
  titleArtistLine: true, artistAlbumLine: false, swap: false, prefixBy: false, prefixOn: false,
  showAlbum: true, albumIfNoArtist: true, showTime: true, hideInfo: false,
  // média en pause
  showPaused: false, pauseIcon: true, freezePaused: true, pausedSince: false,
  // images et partage
  showCover: true, smallImage: 'artist', fallbackImage: 'logo', shareLocal: true,
  // boutons : affichés ou non, et leur texte ('' : celui de Waver). Leurs liens sont fixes, aucun réglage ne les change.
  siteButton: true, siteLabel: '', communityButton: true, communityLabel: '',
};
// textes de la carte, dans la langue de Waver (« par » / « sur » devant l'artiste et l'album)
const LABELS = {
  fr: { by: 'par {x}', on: 'sur {x}', paused: 'En pause', playing: 'En lecture', unknown: 'Artiste inconnu' },
  en: { by: 'by {x}', on: 'on {x}', paused: 'Paused', playing: 'Playing', unknown: 'Unknown artist' },
  ru: { by: 'исп. {x}', on: 'альбом {x}', paused: 'На паузе', playing: 'Играет', unknown: 'Неизвестный исполнитель' },
};
const label = (opts) => LABELS[opts.lang] || LABELS.fr;
const SMALL = ['logo', 'artist', 'state', 'note', 'cd', 'none'];
const FALLBACK = ['logo', 'note', 'cd', 'none'];

// Images de Waver (SVG : src/renderer/assets/discord ; PNG 1024 px à déposer : community/discord/assets/presence). Discord n'affiche que des images en ligne :
// une image déposée dans l'application Discord (Developer Portal → Rich Presence → Art Assets, sous ce nom)
// est envoyée par son nom ; sinon sa copie en ligne ci-dessous. Sans l'une ni l'autre, rien (jamais d'emoji).
export const IMAGE_NAMES = ['waver', 'play', 'pause', 'note', 'cd'];
const OLD_LOGO = 'rain'; // nom du logo déjà déposé : utilisé tant que « waver » ne l'est pas
// Copies en ligne éventuelles (nom → https). Vide : les liens files.catbox.moe essayés le 2026-12-03
// s'affichaient en « ? » sur Discord. Les images se déposent donc dans l'application Discord.
export const IMAGE_URLS = {};
const RECHECK_EVERY = 60_000; // relecture des images déposées tant qu'il en manque
const FREEZE_EVERY = 6000; // barre « figée » en pause : renvoyée toutes les 6 s (Discord : 5 mises à jour / 20 s)

// Texte accepté par Discord : 2 à 128 caractères
const fit = (s, max = 128) => {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  if (s.length > max) s = s.slice(0, max - 1) + '…';
  return s.length === 1 ? s + ' ' : s;
};
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); // toutes les écritures (한글, кириллица…)
const bigThumb = (u) => u.replace(/=w\d+-h\d+[^?#]*$/, '=w544-h544-l90-rj');
const YT = /^yt_([A-Za-z0-9_-]{11})$/;
// Album « inconnu » (titre rangé par YouTube Music dans « Unknown Album », fichier sans balise) : sa pochette est une
// image de remplacement grise. La carte prend alors l'image du titre lui-même (miniature de sa vidéo), comme Waver.
const UNKNOWN_ALBUM = /^(unknown album|album inconnu|неизвестный альбом)$/i;
export const isUnknownAlbum = (a) => UNKNOWN_ALBUM.test(String(a || '').trim());
// miniatures de la vidéo, de la plus nette à celle qui existe toujours (16:9 sans bandes noires)
const VIDEO_THUMBS = ['hq720', 'maxresdefault', 'mqdefault'];
const join = (...parts) => parts.filter(Boolean).join(' – ');
// « A, B feat. C » → « A » (la photo de la bulle est celle du premier artiste)
const firstArtist = (a) => String(a || '').split(/\s*(?:,|&|;|\/|\s(?:feat\.?|ft\.?|featuring|x|×|et|and|vs\.?)\s)\s*/i)[0].trim();

// Texte d'un bouton : 32 caractères au plus (limite de Discord), sans couper un emoji en deux
const BUTTON_MAX = 32;
function buttonLabel(s) {
  let out = '';
  for (const c of String(s || '').replace(/\s+/g, ' ').trim()) { if (out.length + c.length > BUTTON_MAX) break; out += c; }
  return out.trim();
}

export function sanitizeOptions(o = {}) {
  const out = { ...PRESENCE_DEFAULTS };
  for (const k of Object.keys(PRESENCE_DEFAULTS)) if (typeof o[k] === typeof PRESENCE_DEFAULTS[k]) out[k] = o[k];
  if (!/^\d{15,25}$/.test(out.clientId) || LEGACY_APP_IDS.includes(out.clientId)) out.clientId = DISCORD_APP_ID;
  out.target = /^\d{15,25}$/.test(out.target) ? out.target : '';
  if (!(out.statusDisplay in STATUS_DISPLAY)) out.statusDisplay = PRESENCE_DEFAULTS.statusDisplay;
  if (!['listening', 'playing'].includes(out.activity)) out.activity = PRESENCE_DEFAULTS.activity;
  if (!SMALL.includes(out.smallImage)) out.smallImage = PRESENCE_DEFAULTS.smallImage;
  if (!FALLBACK.includes(out.fallbackImage)) out.fallbackImage = PRESENCE_DEFAULTS.fallbackImage;
  // au moins un bouton, toujours : c'est par lui que Waver se fait connaître
  if (!out.siteButton && !out.communityButton) out.siteButton = true;
  out.siteLabel = buttonLabel(out.siteLabel);
  out.communityLabel = buttonLabel(out.communityLabel);
  if (!LABELS[out.lang]) out.lang = PRESENCE_DEFAULTS.lang;
  return out;
}

// Les trois lignes de la carte Discord : details (titre), state (artiste), large_text (album, sous la pochette)
export function presenceLines(s, opts) {
  if (opts.hideInfo) return { details: '', state: '', large: '' };
  const album = s.album && norm(s.album) !== norm(s.title) ? s.album : '';
  const L = label(opts);
  const by = (x) => L.by.replace('{x}', x), on = (x) => L.on.replace('{x}', x);
  let artist = s.artist ? (opts.prefixBy ? by(s.artist) : s.artist) : '';
  let albumText = opts.showAlbum && album ? (opts.prefixOn ? on(album) : album) : '';
  // pas d'artiste : l'album prend sa place
  if (!artist && opts.albumIfNoArtist && album) { artist = opts.prefixOn ? on(album) : album; albumText = ''; }
  if (!artist && !albumText) artist = L.unknown;
  let [first, second] = opts.swap && artist ? [artist, s.title] : [s.title, artist];
  // titre et artiste sur une ligne : l'album reste le texte de la pochette (ligne sous le titre + infobulle au survol)
  if (opts.titleArtistLine) { first = join(first, second); second = ''; }
  else if (opts.artistAlbumLine && albumText) { second = join(second, albumText); albumText = ''; }
  return { details: first, state: second, large: albumText };
}

// Images : grande (pochette ou logo de remplacement) et petite bulle, par nom (waver, play, pause, note, cd),
// ou 'avatar' : la photo de l'artiste (sinon le logo)
export function presenceImages(s, opts, hasCover, hasAvatar = false) {
  const pausedIcon = !s.playing && opts.pauseIcon;
  const avatar = hasAvatar && !opts.hideInfo ? 'avatar' : 'waver';
  const byChoice = { logo: 'waver', artist: avatar, state: s.playing ? 'play' : 'pause', note: 'note', cd: 'cd', none: null }[opts.smallImage];
  const large = hasCover && !opts.hideInfo ? 'cover' : { logo: 'waver', note: 'note', cd: 'cd', none: null }[opts.fallbackImage];
  let small = pausedIcon ? 'pause' : byChoice;
  // pas deux fois la même image : si le logo remplace la pochette, la bulle montre l'état de lecture
  if (small && small === large) small = s.playing ? 'play' : 'pause';
  const L = label(opts);
  const smallText = { pause: L.paused, play: L.playing, avatar: s.artist }[small] || 'Waver';
  return { large, small, smallText };
}

// Construit l'activité Discord. s = { id, title, artist, album, duration, time, playing }
// image(nom) → clé d'image déposée ou adresse web ; pausedAt = début de la pause (ms)
// Boutons sous la carte (Discord en accepte 2, libellé de 32 caractères au plus) : le site de Waver et son serveur
export const DOWNLOAD_BUTTON = { label: 'Download Waver', url: 'https://tryrain.fun' };
export const COMMUNITY_BUTTON = { label: 'Join the Community', url: 'https://discord.gg/waver' };

export function buildActivity(s, opts, { cover = null, avatar = null, image = (n) => IMAGE_URLS[n], pausedAt = null, now = Date.now() } = {}) {
  const listening = opts.activity === 'listening';
  const lines = presenceLines(s, opts);
  const img = presenceImages(s, opts, !!(cover && opts.showCover), !!avatar);
  const a = { type: listening ? 2 : 0, instance: false };
  if (lines.details) a.details = fit(lines.details);
  const large = img.large === 'cover' ? cover.slice(0, 256) : img.large && image(img.large);
  let state = lines.state;
  // l'album passe par le texte de la pochette (affiché sous le titre, et au survol) ; sans grande image, en 2e ligne
  if (!large && lines.large && !state) state = lines.large;
  const paused = label(opts).paused;
  if (!s.playing && img.small !== 'pause') state = state ? `${paused} · ${state}` : paused;
  if (state) a.state = fit(state);
  if (listening) a.status_display_type = STATUS_DISPLAY[opts.hideInfo ? 'name' : opts.statusDisplay];

  const assets = {};
  if (large) assets.large_image = large;
  if (large && lines.large) assets.large_text = fit(lines.large);
  const small = img.small === 'avatar' ? avatar.slice(0, 256) : img.small && image(img.small);
  if (small) { assets.small_image = small; assets.small_text = fit(img.smallText); }
  if (!s.playing && img.small === 'pause' && !small) a.state = fit(state ? `${paused} · ${state}` : paused);
  if (Object.keys(assets).length) a.assets = assets;

  if (opts.showTime && s.duration > 0 && (s.playing || (opts.freezePaused && !opts.pausedSince))) {
    const start = Math.round(now - Math.max(0, s.time || 0) * 1000);
    a.timestamps = { start, end: Math.round(start + s.duration * 1000) };
  } else if (!s.playing && opts.pausedSince && pausedAt) {
    a.timestamps = { start: Math.round(pausedAt) }; // « depuis 01:12 »
  }
  const buttons = [
    opts.siteButton && { ...DOWNLOAD_BUTTON, label: opts.siteLabel || DOWNLOAD_BUTTON.label },
    opts.communityButton && { ...COMMUNITY_BUTTON, label: opts.communityLabel || COMMUNITY_BUTTON.label },
  ].filter(Boolean);
  if (buttons.length) a.buttons = buttons; // Discord refuse une liste vide (sanitizeOptions en garde toujours un)
  return a;
}

// Photo de profil Discord d'un compte, servie par waver:// (l'interface n'affiche pas d'image https directe)
function avatarUrl(u) {
  if (!/^\d{15,25}$/.test(String(u?.id || ''))) return '';
  if (u.avatar) return `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=128`;
  return `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(u.id) >> 22n) % 6n)}.png`;
}
const withPhoto = (catalog, u) => (u?.id ? { ...u, photo: catalog?.imageName?.(avatarUrl(u)) || '' } : u);

export function createDiscordPresence({ catalog, library, youtube, onStatus, pipe, fetch: fetchFn = globalThis.fetch, rpc = createDiscordRpc({ pipe, onStatus: (st) => onStatus?.({ ...st, user: withPhoto(catalog, st?.user) }) }) }) {
  let opts = { ...PRESENCE_DEFAULTS };
  // fichier du PC que l'on ne veut pas montrer : la carte dit seulement « Écoute Waver »
  const optsFor = (online) => (online || opts.shareLocal ? opts : { ...opts, hideInfo: true });
  let last = null, seq = 0, pausedAt = null, freezeTimer = 0;
  const covers = new Map();
  const avatars = new Map(); // nom d'artiste → photo (https) ou null
  const uploaded = new Map(); // ID d'application → nom de l'image → son nom sur Discord (Map)
  const checked = new Map();  // ID d'application → date de la dernière lecture de la liste

  const isOnline = (id) => !!catalog.providerForTrack(id) || !!(library.get(id) || catalog.known(id))?.stream;

  // Images déposées dans l'application Discord (liste publique, sans connexion). Tant qu'il en manque,
  // la liste est relue au plus une fois par minute : une image ajoutée dans le portail apparaît sans relancer Waver.
  function loadUploaded(id) {
    if (uploaded.get(id)?.size === IMAGE_NAMES.length) return;
    if (Date.now() - (checked.get(id) || 0) < RECHECK_EVERY) return;
    checked.set(id, Date.now());
    if (!uploaded.has(id)) uploaded.set(id, new Map());
    // le cache de Discord garde la liste 10 min : une adresse par minute pour voir tout de suite un dépôt récent
    fetchFn(`https://discord.com/api/v10/oauth2/applications/${id}/assets?m=${Math.floor(Date.now() / RECHECK_EVERY)}`, { signal: AbortSignal.timeout(8000) })
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => {
        const found = new Set((Array.isArray(list) ? list : []).map((x) => x?.name));
        const names = new Map(IMAGE_NAMES.filter((n) => found.has(n)).map((n) => [n, n]));
        if (!names.has('waver') && found.has(OLD_LOGO)) names.set('waver', OLD_LOGO);
        const before = uploaded.get(id) || new Map();
        uploaded.set(id, names);
        const changed = names.size !== before.size || [...names.keys()].some((n) => !before.has(n));
        if (changed && last && id === opts.clientId) update(last);
      })
      .catch(() => {}); // réessai une minute plus tard
  }
  const image = (name) => uploaded.get(opts.clientId)?.get(name) || IMAGE_URLS[name] || null;

  // Image du titre lui-même : la plus grande miniature de sa vidéo qui existe (YouTube répond 404 aux autres)
  async function videoThumb(vid) {
    for (const q of VIDEO_THUMBS.slice(0, -1)) {
      const u = `https://i.ytimg.com/vi/${vid}/${q}.jpg`;
      const ok = await fetchFn(u, { method: 'HEAD', signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false);
      if (ok) return u;
    }
    return `https://i.ytimg.com/vi/${vid}/${VIDEO_THUMBS.at(-1)}.jpg`;
  }

  // Discord n'affiche que des images en ligne : vraie pochette carrée (YouTube Music) sinon miniature vidéo.
  // Les fichiers du PC n'ont pas d'adresse web : pas de pochette (le logo de remplacement s'affiche).
  async function coverFor(s) {
    if (covers.has(s.id)) return covers.get(s.id);
    const t = library.get(s.id) || catalog.known(s.id);
    const thumb = t?.thumb || catalog.hintFor(s.id) || '';
    const vid = YT.exec(s.id)?.[1];
    let url = null;
    // album inconnu : pas sa pochette de remplacement, l'image du titre (seulement dans ce cas)
    if (vid && (isUnknownAlbum(s.album) || isUnknownAlbum(t?.album))) url = await videoThumb(vid);
    else if (/^https:\/\/[^/]*(googleusercontent|ggpht)\.com\//.test(thumb)) url = bigThumb(thumb);
    else if (vid) {
      const hit = await youtube.findOne({ title: s.title, artist: s.artist }).catch(() => null);
      const same = hit && (norm(hit.title) === norm(s.title) || norm(hit.title).startsWith(norm(s.title)));
      url = same && hit.thumb && !isUnknownAlbum(hit.album) ? bigThumb(hit.thumb) : `https://i.ytimg.com/vi/${vid}/mqdefault.jpg`;
    } else if (/^https:\/\//.test(thumb)) url = thumb; // SoundCloud…
    if (covers.size > 500) covers.delete(covers.keys().next().value);
    covers.set(s.id, url);
    return url;
  }

  // Photo de l'artiste pour la bulle (option « Artiste ») : YouTube Music, nom complet puis premier artiste.
  // Une seule recherche par artiste, partagée entre l'envoi à Discord et l'aperçu.
  function avatarFor(s) {
    if (opts.smallImage !== 'artist' || opts.hideInfo) return null;
    const name = String(s.artist || '').trim();
    if (!name || UNKNOWN_ARTIST.includes(name)) return null;
    // chaîne YouTube Music du premier artiste, quand le titre la connaît : la bonne photo même si la chaîne
    // porte un autre nom que le titre (« 벤자민 (Benzamin) » → chaîne « Benzamin »)
    const t = library.get(s.id) || catalog.known(s.id);
    const lead = Array.isArray(t?.artists) ? t.artists[0] : null;
    const id = /^UC[\w-]{22}$/.test(lead?.id || '') ? lead.id : '';
    const key = norm(name) && `${norm(name)}|${id}`;
    if (!key) return null;
    if (avatars.has(key)) return avatars.get(key);
    const find = (n) => Promise.resolve(youtube.artistPhoto?.(n, id)).catch(() => null);
    const p = (async () => {
      let url = await find(name);
      const first = firstArtist(name);
      if (!url && first && norm(first) !== norm(name)) url = await find(first);
      return url || null;
    })();
    if (avatars.size > 300) avatars.delete(avatars.keys().next().value);
    avatars.set(key, p);
    return p;
  }

  function trackPause(s) {
    if (!s || s.playing) pausedAt = null;
    else if (!pausedAt || last?.id !== s.id) pausedAt = Date.now();
  }

  async function update(s) {
    trackPause(s);
    loadUploaded(opts.clientId);
    last = s;
    const my = ++seq;
    clearInterval(freezeTimer); freezeTimer = 0;
    if (!s || !s.title) return rpc.setActivity(null);
    const online = isOnline(s.id), o = optsFor(online);
    if (!s.playing && !opts.showPaused) return rpc.setActivity(null);
    // pochette et photo de l'artiste en parallèle, au plus 2,5 s, pour n'envoyer qu'une mise à jour
    const late = new Promise((r) => setTimeout(() => r(null), 2500));
    const [cover, avatar] = await Promise.all([
      o.showCover && online && !o.hideInfo ? Promise.race([coverFor(s), late]) : null,
      o.hideInfo ? null : Promise.race([avatarFor(s), late]),
    ]);
    if (my !== seq) return; // un état plus récent est arrivé entre-temps
    const send = () => rpc.setActivity(buildActivity(s, o, { cover, avatar, image, pausedAt }));
    send();
    // en pause, Discord ferait avancer la barre : on la recale régulièrement à la position de pause
    if (!s.playing && opts.showTime && opts.freezePaused && !opts.pausedSince && s.duration > 0) {
      freezeTimer = setInterval(() => { if (my === seq) send(); }, FREEZE_EVERY);
    }
  }

  return {
    configure(o) {
      opts = sanitizeOptions(o);
      loadUploaded(opts.clientId);
      rpc.configure({ enabled: true, clientId: opts.clientId, target: opts.target });
      if (last) update(last);
    },
    update,
    // Aperçu de l'interface : exactement ce qui part vers Discord, avec les images par nom
    async preview(s, { hasCover = false, online = true } = {}) {
      if (!s?.title) return null;
      const hidden = !s.playing && !opts.showPaused ? 'paused' : null, o = optsFor(online);
      const avatar = o.hideInfo ? null : await Promise.race([avatarFor(s), new Promise((r) => setTimeout(() => r(null), 2500))]);
      const activity = buildActivity(s, o, { cover: hasCover && online ? 'cover' : null, avatar, image: (n) => (image(n) ? n : null), pausedAt: s.playing ? null : (pausedAt || Date.now()) });
      // bulle « photo de l'artiste » : adresse web, montrée dans l'aperçu via le cache des images
      const sm = activity.assets?.small_image || '';
      const bubble = /^https:\/\//.test(sm) ? catalog?.imageName?.(sm) || '' : '';
      return { activity, bubble, hidden, uploaded: [...(uploaded.get(opts.clientId)?.keys() || [])], ready: IMAGE_NAMES.filter((n) => image(n)) };
    },
    // Discord ouverts sur le PC (compte et version), pour choisir celui où afficher la présence
    scan: () => rpc.scan(opts.clientId).then((list) => list.map((d) => ({ ...d, user: withPhoto(catalog, d.user) }))),
    get clientId() { return opts.clientId; },
    get status() { const st = rpc.status; return { ...st, user: withPhoto(catalog, st.user) }; },
    close: () => { clearInterval(freezeTimer); rpc.close(); },
  };
}
