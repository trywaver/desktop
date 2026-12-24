// Relie chaque logo fourni (src/renderer/assets/wordmarks/*.webp) à son artiste Apple Music et écrit manifest.json.
// Un logo n'est rattaché à un Apple Artist ID que si la ressource artistLogo de cet artiste, téléchargée dans la même
// déclinaison (1200×400 WebP), a exactement le même contenu (SHA-256) que le fichier fourni : aucune supposition.
//   node scripts/wordmarks-manifest.mjs          (réseau : iTunes Search + pages publiques music.apple.com, ~3 min)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createAppleMusic, logoUrl } from '../src/main/providers/apple-music.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'src', 'renderer', 'assets', 'wordmarks');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

// clé du fichier → noms à essayer (les fichiers dont la clé réunit plusieurs artistes : chacun est essayé)
const NAMES = {
  'a-ap-rocky': ['A$AP Rocky'], 'ariana-grande': ['Ariana Grande'], ashe: ['Ashe'], 'ayra-starr': ['Ayra Starr'],
  'blake-shelton': ['Blake Shelton'], bouss: ['Bouss'], bts: ['BTS'], 'cole-swindell': ['Cole Swindell'], 'dean-martin': ['Dean Martin'],
  'disiz-theodora': ['Disiz', 'Theodora'], 'elton-john': ['Elton John'], feid: ['Feid'], fola: ['Fola'], 'jason-aldean': ['Jason Aldean'],
  jul: ['JuL'], 'justice-sza-king-gizzard-the-lizard-wizard-tame-impala': ['Justice', 'Tame Impala', 'King Gizzard & The Lizard Wizard', 'SZA'],
  'justin-quiles': ['Justin Quiles'], 'katy-perry': ['Katy Perry'], kygo: ['Kygo'], lagui: ['Lagui'], 'lana-del-rey': ['Lana Del Rey'],
  'le-crime-tk': ['Le Crime', 'TK'], 'leto-aya-nakamura': ['Leto', 'Aya Nakamura'], 'mauvais-djo': ['Mauvais Djo'], metallica: ['Metallica'],
  'michael-buble': ['Michael Bublé'], 'nicky-jam': ['Nicky Jam'], 'olivia-dean': ['Olivia Dean'], 'olivia-rodrigo': ['Olivia Rodrigo'],
  queen: ['Queen'], 'rauw-alejandro': ['Rauw Alejandro'], rnboi: ['RnBoi'], sch: ['SCH'], sdm: ['SDM'], sza: ['SZA'],
  'tate-mcrae': ['Tate McRae'], 'taylor-swift': ['Taylor Swift'], 'whiskey-myers': ['Whiskey Myers'], 'zach-bryan': ['Zach Bryan'],
};

const apple = createAppleMusic({ fetch, userAgent: `Waver/${pkg.version} (lecteur de musique de bureau)` });
const logos = new Map(); // ArtistID → { resource, sha, … } (une page n'est lue qu'une fois)
async function logoOf(c) {
  if (logos.has(c.artistId)) return logos.get(c.artistId);
  const page = await apple.artistLogo(c.artistId, { storefront: c.storefront });
  let out = { state: page.state, name: page.name };
  if (page.state === 'found') {
    const { buf } = await apple.fetchImage(logoUrl(page.logo, 1200, 400, 'webp'));
    out = { ...out, resource: page.logo.resource, sha: sha(buf), width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
  }
  logos.set(c.artistId, out);
  return out;
}

const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.webp')).sort();
const items = [];
for (const file of files) {
  const key = file.replace(/\.webp$/, '');
  const local = sha(fs.readFileSync(path.join(DIR, file)));
  const entry = { key, file, sha256: local, artistId: null, name: null, label: (NAMES[key] || [])[0] || null, aliases: [], resource: null, width: 0, height: 0, verifiedAt: null, note: '' };
  const tried = [];
  for (const name of NAMES[key] || [key.replace(/-/g, ' ')]) {
    const r = await apple.searchArtists(name).catch((e) => ({ error: e.message, candidates: [] }));
    if (r.error) { tried.push(`${name}: ${r.error}`); continue; }
    const exact = r.candidates.filter((c) => c.match === 'exact');
    for (const c of exact) {
      const l = await logoOf(c).catch((e) => ({ state: 'error', error: e.message }));
      tried.push(`${c.name} (${c.artistId}) : ${l.state}${l.sha ? (l.sha === local ? ' = identique' : ' ≠ différent') : ''}`);
      if (l.sha === local) {
        Object.assign(entry, { artistId: c.artistId, name: l.name || c.name, resource: l.resource, width: l.width, height: l.height, verifiedAt: new Date().toISOString().slice(0, 10) });
        if (normalize(name) !== normalize(entry.name)) entry.aliases.push(name);
        break;
      }
    }
    if (entry.artistId) break;
  }
  if (!entry.artistId) entry.note = `Aucun artiste Apple Music n'a exactement cette image (${tried.join(' ; ') || 'aucun essai'})`;
  else delete entry.note;
  items.push(entry);
  console.log(`${entry.artistId ? '✓' : '✗'} ${key.padEnd(30)} ${entry.artistId ? `${entry.name} · ${entry.artistId}` : entry.note}`);
}
function normalize(s) { return String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }

fs.writeFileSync(path.join(DIR, 'manifest.json'), JSON.stringify({
  v: 1,
  note: 'Logos fournis avec Waver : chaque fichier est rattaché à un Apple Artist ID seulement si sa ressource artistLogo (1200x400bb.webp) a le même SHA-256. Généré par scripts/wordmarks-manifest.mjs.',
  items,
}, null, 1) + '\n');
console.log(`\n${items.filter((i) => i.artistId).length} / ${items.length} logos rattachés à un artiste → manifest.json`);
