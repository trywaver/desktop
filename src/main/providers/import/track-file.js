// Listes de titres dans un fichier : la seule façon d'avoir en entier une longue playlist d'un service qui n'en montre
// que le début (la page publique de Spotify s'arrête à 100 titres). On y lit « titre + artiste » (et la durée si elle y
// est) ; la correspondance audio est cherchée ensuite, comme pour un lien.
//   CSV, TSV     Exportify, TuneMyMusic, Soundiiz, tableur : colonnes reconnues par leur nom
//   JSON         « Télécharger tes données » de Spotify (Playlist1.json, YourLibrary.json)
//   M3U, M3U8    lignes #EXTINF:durée,Artiste - Titre
//   TXT          une ligne par titre, « Artiste - Titre »
import path from 'node:path';

export const FILE_EXT = ['csv', 'tsv', 'txt', 'json', 'm3u', 'm3u8'];
const MAX_ITEMS = 20000;
const clean = (s) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
const plain = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Lignes d'un CSV : guillemets doublés, retours à la ligne entre guillemets
function rows(text, sep) {
  const out = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim())) out.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) out.push(row);
  return out;
}

const COLUMNS = {
  title: [/^(track|song) (name|title)$/, /^(title|titre|track|song|name|nom|morceau|chanson|название|трек)$/],
  artist: [/^(track )?artist (name|names)( s)?$/, /^(artists?|artistes?|creator|исполнитель)( name| names)?( s)?$/],
  duration: [/^(track )?(duration|duree|length|time)( ms| s| sec| seconds)?$/],
};
const column = (head, list) => { for (const re of list) { const i = head.findIndex((h) => re.test(h)); if (i >= 0) return i; } return -1; };
// « 213000 » (ms), « 213 » (s), « 3:33 »
function seconds(v, head) {
  const s = String(v ?? '').trim();
  if (/^\d+(?::\d{1,2}){1,2}$/.test(s)) return s.split(':').reduce((a, x) => a * 60 + Number(x), 0);
  const n = Number(s);
  if (!(n > 0)) return 0;
  return Math.round(/ms/.test(head) || n > 20000 ? n / 1000 : n);
}

function csv(text, name) {
  const first = text.slice(0, text.search(/[\r\n]/) + 1 || text.length);
  const sep = ['\t', ';', ','].map((c) => [first.split(c).length, c]).sort((a, b) => b[0] - a[0])[0][1];
  const all = rows(text, sep), head = (all[0] || []).map(plain);
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([k, l]) => [k, column(head, l)]));
  if (at.title < 0) return [];
  // un export de plusieurs playlists dans un seul fichier (TuneMyMusic, Soundiiz) : une liste par nom
  const group = head.findIndex((h) => /^playlist( name)?$/.test(h)), lists = new Map();
  for (const r of all.slice(1)) {
    const title = clean(r[at.title]);
    if (!title) continue;
    const key = (group >= 0 && clean(r[group])) || name;
    if (!lists.has(key)) lists.set(key, []);
    lists.get(key).push({ title, artist: lead(at.artist >= 0 ? r[at.artist] : ''), duration: at.duration >= 0 ? seconds(r[at.duration], head[at.duration]) : 0 });
  }
  return [...lists].map(([n, items]) => ({ name: n, items }));
}
// artistes séparés par « ; » (Exportify récent) ou « , » : le premier suffit pour chercher
const lead = (s) => clean(String(s ?? '').split(/;|, /)[0]);

function json(text, name) {
  let j;
  try { j = JSON.parse(text); } catch { return []; }
  const song = (t) => ({ title: clean(t?.trackName ?? t?.track ?? t?.title ?? t?.name), artist: lead(t?.artistName ?? t?.artist ?? (Array.isArray(t?.artists) ? t.artists[0]?.name ?? t.artists[0] : '')), duration: 0 });
  const list = (n, l) => ({ name: clean(n) || name, items: (Array.isArray(l) ? l : []).map(song).filter((t) => t.title) });
  if (Array.isArray(j?.playlists)) return j.playlists.map((p) => list(p?.name, (p?.items || p?.tracks || []).map((i) => i?.track ?? i)));
  if (Array.isArray(j?.tracks)) return [list(j.name || name, j.tracks)];
  return Array.isArray(j) ? [list(name, j)] : [];
}

// « Artiste - Titre » (« 12. Artiste – Titre » d'une liste numérotée)
function line(s) {
  const t = clean(s).replace(/^\d{1,5}[.)]\s+/, '');
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(t);
  return m ? { artist: clean(m[1]), title: clean(m[2]), duration: 0 } : { artist: '', title: t, duration: 0 };
}
function m3u(text, name) {
  const items = [];
  for (const m of text.matchAll(/^#EXTINF:\s*(-?\d+)[^,\r\n]*,(.+)$/gm)) { const t = line(m[2]); if (t.title) items.push({ ...t, duration: Math.max(0, Number(m[1])) }); }
  return [{ name: clean(/^#PLAYLIST:(.+)$/m.exec(text)?.[1]) || name, items }];
}
const txt = (text, name) => [{ name, items: text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#')).map(line).filter((t) => t.title) }];

/** Contenu d'un fichier → [{ name, items: [{ title, artist, duration }] }] ; liste vide si rien n'y ressemble à des titres */
export function parseTrackFile(filename, content) {
  const ext = path.extname(filename).slice(1).toLowerCase(), name = clean(path.basename(filename, path.extname(filename)).replace(/_+/g, ' ')) || 'Playlist';
  const text = String(content).replace(/^\ufeff/, '');
  let lists = ext === 'json' ? json(text, name) : /^m3u8?$/.test(ext) ? m3u(text, name) : /^(csv|tsv)$/.test(ext) ? csv(text, name) : [];
  if (ext === 'txt') { lists = /\t/.test(text) ? csv(text, name) : []; if (!lists.length) lists = txt(text, name); }
  return lists.map((l) => ({ ...l, service: 'file', items: l.items.slice(0, MAX_ITEMS) })).filter((l) => l.items.length);
}
// texte d'un fichier : UTF-8, sinon UTF-16 (tableurs) ou Windows-1252
export function decodeText(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); }
}
