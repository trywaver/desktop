// Playlists prêtes à écouter, chacune avec sa pochette (ui/selection-art.js) et sa page (views/selection.js) :
//   this   « Les indispensables » d'un artiste : ses titres les plus écoutés
//   radio  un artiste et ses voisins, choisis par le moteur de Waver
//   hits   les listes de Waver : Noël, les décennies, la chanson française… (main/catalog/hits-table.js)
// Une sélection s'écrit « this:UC…:Sia », « radio:UC…:Sia » ou « hits:noel » (argument de sa page).
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';

// couleurs (c : les trois bandes ; b : fond ; i : encre) et visages des pochettes « Hits » : des artistes de la liste
const LIST = [
  { id: 'noel', faces: [['Mariah Carey', 'UCKRnq8aBOCanYlffje7HyvA'], ['Michael Bublé', 'UCJWJd67r42sByfpOe6S__zw'], ['Frank Sinatra', 'UC1zsfp3OD8qWQ0HfLbz2TXg']], c: ['#f3ead8', '#2f9a5f', '#f3ead8'], b: '#c4161f', i: '#fff8ea' },
  { id: 'a80', faces: [['Madonna', 'UCo4CrqhIV_tSOGdDWfVyCsg'], ['Michael Jackson', 'UCoIOOL7QKuBhQHVKL8y7BEQ'], ['Prince', 'UCPIZb3A7k6zLefVNtaAmvGg']], c: ['#ff5fa2', '#3fd0e0', '#ffc93c'], b: '#1c1550', i: '#ffffff' },
  { id: 'a90', faces: [['Lauryn Hill', 'UC3j9UpJkGNY9GDm3EdbEiVA'], ['Nirvana', 'UCrPe3hLA51968GwxHSZ1llw'], ['2Pac', 'UC5RrGzC-JXglhFW5NhT4r6w']], c: ['#f59a3c', '#f6e4b8', '#56b3a2'], b: '#233f8f', i: '#fff3d6' },
  { id: 'a00', faces: [['Amy Winehouse', 'UCMRsEwcN5cXdvqNP-UBup_A'], ['Eminem', 'UCedvOgsKFzcK3hA5taf3KoQ'], ['Beyoncé', 'UCoPQ_TWm8JZ5nJv4a5BzSWA']], c: ['#d5dde6', '#a5e635', '#d5dde6'], b: '#14171c', i: '#f4f8fb' },
  { id: 'a10', faces: [['Adele', 'UCRw0x9_EfawqmgDI2IgQLLg'], ['Stromae', 'UC0Jtyp9fC2lW9LaW-sDpCkw'], ['Rihanna', 'UCvWtix2TtWGe9kffqnwdaMw']], c: ['#ffb3a0', '#f7e96b', '#b7a6f5'], b: '#f05a3c', i: '#fff3e4' },
  { id: 'chanson', faces: [['Édith Piaf', 'UCcCTCPAfYzX33mBk8KUU-dQ'], ['Serge Gainsbourg', 'UCNzSA-g1Lwoxas3xCEzXBsw'], ['France Gall', 'UCtMXv7B9VCLPtFuXJk-ToTQ']], c: ['#8fb0ea', '#f5f1e8', '#f0877d'], b: '#f5f1e8', i: '#151b3a' },
  { id: 'ete', faces: [['Shakira', 'UCo6JijJGA3IvIiPsawDK3Ww'], ['Harry Styles', 'UCVacQ2t5GUZ2t_J3Ia9BynA'], ['Dua Lipa', 'UCzVb0SIXp9q9PeKCcFjsBtA']], c: ['#ff9a5a', '#ffe08a', '#62c9c4'], b: '#ffc21f', i: '#1b1405' },
  { id: 'soiree', faces: [['Lady Gaga', 'UCGKXb1syicud01CJOOFRykg'], ['ABBA', 'UCuubAXN9AYgtcmSrD0frggQ'], ['Bruno Mars', 'UCZn4r7heNOPY-C43YIywnVA']], c: ['#e08bff', '#ff8fb3', '#8fa2ff'], b: '#3b0f66', i: '#ffffff' },
];
// mots de la pochette (le grand, et celui du haut) ; titre de la page
const words = () => ({
  noel: [tr('affiche::Noël'), tr('affiche::Hits'), tr('Hits de Noël')],
  a80: [tr('affiche::80'), tr('affiche::Années'), tr('Années 80')],
  a90: [tr('affiche::90'), tr('affiche::Années'), tr('Années 90')],
  a00: [tr('affiche::2000'), tr('affiche::Années'), tr('Années 2000')],
  a10: [tr('affiche::2010'), tr('affiche::Années'), tr('Années 2010')],
  chanson: [tr('affiche::Chanson'), tr('affiche::Française'), tr('Chanson française')],
  ete: [tr('affiche::Été'), tr('affiche::Hits'), tr('Hits de l’été')],
  soiree: [tr('affiche::Soirée'), tr('affiche::Hits'), tr('Hits de soirée')],
});
const withWords = (h) => { const [word, kicker, title] = words()[h.id]; return { ...h, word, kicker, title }; };
export const hitsOf = (id) => { const h = LIST.find((x) => x.id === id); return h ? withWords(h) : null; };
/** les listes, celle de la saison devant (Noël de mi-novembre à début janvier, l'été de mi-juin à fin août) */
export function hitsLists(now = new Date()) {
  const d = (now.getMonth() + 1) * 100 + now.getDate(), first = d >= 1115 || d <= 106 ? 'noel' : d >= 615 && d <= 831 ? 'ete' : '';
  const rank = (h) => (h.id === first ? -1 : h.id === 'noel' || h.id === 'ete' ? 1 : 0);
  return [...LIST].sort((a, b) => rank(a) - rank(b)).map(withWords);
}

export const selectionArg = (kind, a) => (kind === 'hits' ? `hits:${a.id}` : `${kind}:${a.id || a.browseId || ''}:${a.name}`);
/** « radio:UC…:Sia » → { kind, id, name } ; null si l'argument n'est pas une sélection */
export function parseSelection(arg) {
  const s = String(arg || ''), hits = /^hits:(\w+)$/.exec(s);
  if (hits) return hitsOf(hits[1]) ? { kind: 'hits', id: hits[1], name: '' } : null;
  // l'identifiant d'un profil SoundCloud contient lui-même un deux-points (« sc:nom »)
  const m = /^(this|radio):((?:UC[\w-]{22}|sc:[\w-]{1,100})?):(.+)$/s.exec(s);
  return m ? { kind: m[1], id: m[2], name: m[3] } : null;
}
export const selectionTitle = (s) => (s.kind === 'hits' ? hitsOf(s.id).title : s.kind === 'radio' ? tr('Radio {artist}', { artist: s.name }) : tr('{name} : les indispensables', { name: s.name }));
/** « Avec Adele, Dua Lipa, Katy Perry et bien d'autres » */
export const withNames = (list) => (list?.length > 1 ? tr('Avec {names} et bien d’autres', { names: list.map((a) => a.name || a[0]).join(', ') }) : '');

const loaded = new Map(); // argument → { day, data } ou la demande en cours
const day = () => new Date().toDateString();
/** les titres d'une sélection : { tracks, with? } ; null si rien n'a répondu. again : une autre sélection (radio) */
export function loadSelection(arg, again = false) {
  const s = parseSelection(arg), hit = loaded.get(arg);
  if (!s) return Promise.resolve(null);
  if (hit && hit.day === day() && !again) return hit.job;
  const api = ctx.api.selections;
  const job = (s.kind === 'hits' ? api.hits(s.id) : s.kind === 'radio' ? api.radio(s.name, s.id, again) : api.essentials(s.name, s.id)).catch(() => null).then((d) => {
    if (!d?.tracks?.length) { if (loaded.get(arg)?.job === job) loaded.delete(arg); return null; }
    ctx.lib.addTransient(d.tracks.filter((t) => t.kind === 'stream' || t.stream));
    return d;
  });
  loaded.set(arg, { day: day(), job });
  if (loaded.size > 40) loaded.delete(loaded.keys().next().value);
  return job;
}
