import { parseLink, LINK_SITE } from './share-link.js';
import { light } from './sky.js';

const TEXT = {
  en: { album: 'Album', artist: 'Artist', track: 'Track', playlist: 'Playlist', open: 'Open in Waver', get: 'Get Waver', copy: 'Copy link', done: 'Link copied',
    note: 'Nothing happens? Install or update Waver, then try again.', pc: 'Waver is a free music player for Windows. Open this link on your PC to listen.', copied: 'This playlist is long: its link was copied. If Waver doesn’t open it, paste it into Waver’s search.',
    bad: 'This link isn’t valid or is incomplete.', n: (n) => `${n} ${n > 1 ? 'tracks' : 'track'}`, rest: (n) => `and ${n} more` },
  fr: { album: 'Album', artist: 'Artiste', track: 'Titre', playlist: 'Playlist', open: 'Ouvrir dans Waver', get: 'Obtenir Waver', copy: 'Copier le lien', done: 'Lien copié',
    note: 'Rien ne s’ouvre ? Installe ou mets à jour Waver, puis réessaie.', pc: 'Waver est un lecteur de musique gratuit pour Windows. Ouvre ce lien sur ton PC pour écouter.', copied: 'Cette playlist est longue : son lien est copié. Si Waver ne l’ouvre pas, colle-le dans sa recherche.',
    bad: 'Ce lien n’est pas valide, ou il est incomplet.', n: (n) => `${n} ${n > 1 ? 'titres' : 'titre'}`, rest: (n) => `et ${n} de plus` },
  ru: { album: 'Альбом', artist: 'Исполнитель', track: 'Трек', playlist: 'Плейлист', open: 'Открыть в Waver', get: 'Скачать Waver', copy: 'Копировать ссылку', done: 'Ссылка скопирована',
    note: 'Ничего не происходит? Установи или обнови Waver и попробуй снова.', pc: 'Waver — бесплатный музыкальный плеер для Windows. Открой эту ссылку на компьютере, чтобы слушать.', copied: 'Плейлист длинный: ссылка скопирована. Если Waver её не откроет, вставь её в поиск Waver.',
    bad: 'Ссылка недействительна или неполная.', n: (n) => `Треков: ${n}`, rest: (n) => `и ещё ${n}` },
};
const lang = navigator.languages.map((l) => l.slice(0, 2)).find((l) => TEXT[l]) || 'en', T = TEXT[lang];
const $ = (id) => document.getElementById(id);
const windows = /Windows/.test(navigator.userAgent);
const FIRST = 5; // titres d'une playlist montrés sur la page
const MAX_OPEN = 1900; // au-delà, Windows ne transmet plus le lien d'un navigateur à une application

// image qui apparaît une fois chargée ; la première adresse qui marche. YouTube répond par une image grise de 120 px quand
// une taille manque, et « hqdefault » a deux bandes noires en haut et en bas : agrandie, elles sortent du cadre
function picture(urls) {
  const img = new Image();
  let i = 0;
  const load = () => { img.src = urls[i++]; };
  img.alt = '';
  img.decoding = 'async';
  img.onload = () => {
    if (img.naturalWidth <= 120 && i < urls.length) return load();
    img.classList.toggle('bars', /hqdefault/.test(img.src));
    img.classList.add('on');
  };
  img.onerror = () => { if (i < urls.length) load(); else img.remove(); };
  load();
  return img;
}
// le presse-papiers peut être refusé (vieux navigateur, page ouverte dans une autre application) : l'ancienne méthode, puis rien
async function clip(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* plus bas */ }
  const area = Object.assign(document.createElement('textarea'), { value: text, readOnly: true, className: 'out' });
  document.body.append(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  return ok;
}
const still = (id, size) => `https://i.ytimg.com/vi/${id}/${size}.jpg`;
const time = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
// titre et artiste d'une vidéo, que le lien ne répète pas
const about = (id) => fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`)
  .then((r) => r.json()).then((d) => ({ title: String(d.title), artist: String(d.author_name || '').replace(/ - Topic$/, '') }));

function row(it) {
  const li = document.createElement('li'), text = document.createElement('span'), b = document.createElement('b'), small = document.createElement('small');
  const fill = (d) => { b.textContent = d.title; small.textContent = d.artist; };
  fill({ title: it.title || '…', artist: it.artist || '' });
  if (!it.title) about(it.id).then(fill).catch(() => li.remove());
  text.append(b, small);
  const art = document.createElement('i');
  if (it.id) art.append(picture([still(it.id, 'mqdefault')]));
  li.append(art, text);
  return li;
}

async function show(l) {
  const list = l.kind === 'playlist', vids = (l.items || []).map((x) => x.id).filter(Boolean);
  const known = !list && (l.video || (!l.title && vids[0])) ? await about(l.video || vids[0]).catch(() => null) : null;
  const name = l.title || (l.kind === 'track' && known?.title) || T[l.kind], artist = l.artist || known?.artist || '';
  document.title = artist ? `${name} · ${artist}` : name;
  const seconds = l.kind === 'track' && l.items[0].duration;
  $('kind').textContent = seconds ? `${T[l.kind]} · ${time(seconds)}` : T[l.kind];
  $('title').textContent = name;
  $('title').className = name.length <= 11 ? 'short' : name.length > 26 ? 'long' : '';
  $('by').textContent = list ? T.n(l.items.length) : artist;
  $('by').hidden = !$('by').textContent;

  // pochette : la photo de l'artiste, la miniature de l'album ou du titre, quatre miniatures pour une playlist. Dessous,
  // l'initiale : c'est elle qu'on voit si aucune image ne vient
  const cover = $('cover'), video = l.video || vids[0], letter = document.createElement('b');
  letter.textContent = [...name][0].toUpperCase();
  cover.append(letter);
  const four = list && vids.length >= 4;
  cover.classList.toggle('four', four);
  if (four) cover.append(...vids.slice(0, 4).map((v) => picture([still(v, 'hqdefault'), still(v, 'mqdefault')])));
  else if (l.photo || video) cover.append(picture([...(l.photo ? [l.photo] : []), ...(video ? [still(video, 'maxresdefault'), still(video, 'hqdefault')] : [])]));
  const small = four ? vids.slice(0, 4).map((v) => still(v, 'mqdefault')) : l.photo ? [l.photo.replace('=w800-h800', '=w120-h120')] : video ? [still(video, 'mqdefault')] : [];
  if (small.length) light(small, $('sky'), cover).catch(() => {}); // sans ces couleurs, la page reste sombre et unie

  if (list) {
    const ol = $('list');
    ol.append(...l.items.slice(0, FIRST).map(row));
    if (l.items.length > FIRST) { const li = document.createElement('li'); li.className = 'rest'; li.textContent = T.rest(l.items.length - FIRST); ol.append(li); }
    ol.hidden = false;
  }

  $('open').textContent = T.open;
  $('get').textContent = $('site').textContent = T.get;
  $('copy').append(...[T.copy, T.done].map((t) => Object.assign(document.createElement('span'), { textContent: t })));
  $('note').textContent = windows ? T.note : T.pc;
  $('open').hidden = $('site').hidden = !windows; // Waver n'existe que sur Windows : ailleurs, « Obtenir Waver » est le bouton principal
  $('get').hidden = windows;
  const rest = location.pathname.replace(/^\/|\.html$|\/$/g, '') + location.search + location.hash;
  $('open').onclick = async () => {
    $('note').classList.remove('look');
    // une application qui s'ouvre prend la main : si la page l'a toujours deux secondes plus tard, le conseil ressort
    setTimeout(() => { if (document.hasFocus()) $('note').classList.add('look'); }, 2000);
    // rain:// et pas waver:// : c'est le seul que connaissent les Rain pas encore mis à jour, et Waver l'ouvre aussi
    if (rest.length < MAX_OPEN) { location.href = `rain://open/${rest}`; return; }
    await clip(LINK_SITE + rest);
    $('note').textContent = T.copied;
    location.href = 'rain://open/paste';
  };
  let back = 0;
  $('copy').onclick = async () => {
    if (!await clip(LINK_SITE + rest)) { $('note').textContent = LINK_SITE + rest; $('note').classList.add('look'); return; }
    clearTimeout(back);
    $('copy').classList.add('done');
    back = setTimeout(() => $('copy').classList.remove('done'), 2000);
  };
  $('main').hidden = false;
}

document.documentElement.lang = lang;
// lien court : le service a posé le lien complet dans la page (worker.mjs) ; sinon, il est dans l'adresse
const link = parseLink(document.documentElement.dataset.link || LINK_SITE + location.pathname.replace(/^\/|\.html$/g, '') + location.search + location.hash);
if (link) show(link);
else {
  const p = document.createElement('p');
  p.className = 'none';
  p.textContent = T.bad;
  document.body.append(p);
  $('site').textContent = T.get;
  $('site').hidden = false;
}
window.addEventListener('hashchange', () => location.reload());
