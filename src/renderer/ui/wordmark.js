// Logos « wordmark » d'artistes : à la place du nom en texte (page d'artiste, lecteur plein écran), quand on en a un.
//
// Aucune requête réseau ici, jamais au changement de morceau : tout vient de l'index local tenu par le processus
// principal (wordmarks/wordmark-service.js), reçu une fois au démarrage puis à chaque changement.
// Ordre de priorité :
//   1. logo vérifié associé à un Apple Artist ID — ceux enregistrés depuis « Logos d'artistes » (les plus récents)
//      puis les logos fournis avec Waver rattachés à leur artiste (assets/wordmarks/manifest.json : même SHA-256 que la
//      ressource artistLogo d'Apple). Le nom affiché est relié à l'ID par les recherches déjà faites (index.names) ou
//      par le nom de l'artiste et ses alias ;
//   2. logo fourni dont le nom de fichier correspond au nom (clé normalisée, système d'origine, ci-dessous) ;
//   3. rien : le nom en texte.
import { Emitter } from '../core/emitter.js';

// Clé historique : le nom normalisé (minuscules, sans accents, ponctuation → tirets), robuste au nettoyage des noms
// de fichiers (« A$AP Rocky » et « A_AP Rocky » donnent la même clé).
export const wordmarkKey = (name) =>
  String(name || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // enlève les accents
    .replace(/[^a-z0-9]+/g, ' ')                       // ponctuation/symboles → séparateur
    .trim()
    .replace(/\s+/g, '-');

// Les 39 logos fournis (assets/wordmarks/<clé>.webp) : disponibles dès le premier affichage, avant même l'index.
const WORDMARKS = new Set([
  'a-ap-rocky', 'ariana-grande', 'ashe', 'ayra-starr', 'blake-shelton', 'bouss', 'bts',
  'cole-swindell', 'dean-martin', 'disiz-theodora', 'elton-john', 'feid', 'fola',
  'jason-aldean', 'jul', 'justice-sza-king-gizzard-the-lizard-wizard-tame-impala',
  'justin-quiles', 'katy-perry', 'kygo', 'lagui', 'lana-del-rey', 'le-crime-tk',
  'leto-aya-nakamura', 'mauvais-djo', 'metallica', 'michael-buble', 'nicky-jam',
  'olivia-dean', 'olivia-rodrigo', 'queen', 'rauw-alejandro', 'rnboi', 'sch', 'sdm',
  'sza', 'tate-mcrae', 'taylor-swift', 'whiskey-myers', 'zach-bryan',
]);

// Même normalisation que le processus principal (providers/apple-music.js → normName) : les deux côtés doivent
// donner la même clé pour qu'un nom retrouve son Apple Artist ID.
export const normName = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/\$/g, 's').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const index = { byId: new Map(), byName: new Map(), names: {}, items: [], ready: false };
export const wordmarks = new Emitter(); // 'change' : l'index local a changé (logo enregistré, retiré…)

// Index reçu du processus principal (wordmarks:list / wordmarks:updated)
export function setWordmarkIndex(snap) {
  if (!snap || !Array.isArray(snap.items)) return;
  index.byId.clear(); index.byName.clear();
  // logos rattachés à un ID : enregistrés par toi d'abord (plus récents), puis fournis et vérifiés
  const linked = [
    ...snap.items.filter((it) => it.source === 'user' && it.artistId),
    ...snap.items.filter((it) => it.source === 'bundled' && it.artistId && it.verified !== false),
  ];
  for (const it of linked) {
    if (!index.byId.has(it.artistId)) index.byId.set(it.artistId, it);
    for (const n of [it.name, ...(it.aliases || [])]) {
      const k = normName(n);
      if (k && !index.byName.has(k)) index.byName.set(k, it);
    }
  }
  index.names = snap.names && typeof snap.names === 'object' ? snap.names : {};
  index.items = snap.items;
  index.ready = true;
  wordmarks.emit('change', snap);
}
export const wordmarkIndex = () => index;

// { url, artistId, source: 'user' | 'bundled' | 'bundled-name', tone } ou null
export function wordmarkInfo(name) {
  const k = normName(name);
  if (!k) return null;
  const id = index.names[k];
  const it = (id && index.byId.get(id)) || index.byName.get(k);
  if (it) return { url: it.url, artistId: it.artistId, source: it.source, tone: it.tone || 'light', name: it.name };
  const key = wordmarkKey(name);
  return WORDMARKS.has(key) ? { url: `waver://app/assets/wordmarks/${key}.webp`, artistId: '', source: 'bundled-name', tone: 'light', name } : null;
}

// Titre en cours : l'artiste principal (premier des artistes séparés par le catalogue, sinon avant « , » « & » « feat. »),
// puis le champ artiste complet.
const leadOf = (t) => String(t?.artist || '').split(/\s*(?:,|;|&|\s\/\s|\s(?:feat\.?|ft\.?|featuring|x|with)\s)\s*/i)[0].trim();
// artiste principal d'un titre : le premier séparé par le catalogue, sinon ce qui précède « , » « & » « feat. »…
export const leadArtist = (t) => String((Array.isArray(t?.artists) && t.artists[0]?.name) || leadOf(t) || t?.artist || '').trim();
export function wordmarkForTrack(t) {
  if (!t) return null;
  const first = Array.isArray(t.artists) && t.artists[0]?.name;
  for (const n of [first, leadOf(t), t.artist]) { const w = n && wordmarkInfo(n); if (w) return w; }
  return null;
}
