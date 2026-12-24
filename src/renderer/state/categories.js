// Catégories d'« Explorer » et de la recherche : une recherche YouTube Music par catégorie (catalog.discover,
// mise en cache 12 h par le processus principal) et une teinte pour sa tuile en trame de points.
import { tr } from '../core/i18n.js';

export const CATEGORIES = [
  { id: 'hits', title: tr('Hits du moment'), query: 'Top 100 Songs Global', h: 350, s: 62, chart: true, place: 'Global', flag: ['#d92b3a', '#f27a84', '#fde3e5'] },
  { id: 'rapfr', title: tr('Rap francophone'), query: 'rap français 2026 playlist', h: 222, s: 64 },
  { id: 'rapus', title: tr('Rap US'), query: 'US rap hits 2026 playlist', h: 205, s: 58 },
  { id: 'pop', title: tr('Pop'), query: 'pop hits 2026 playlist', h: 326, s: 58 },
  { id: 'popfr', title: tr('Pop française'), query: 'pop française 2026 playlist', h: 290, s: 46 },
  { id: 'rnb', title: tr('R&B'), query: 'r&b hits 2026 playlist', h: 262, s: 48 },
  { id: 'electro', title: tr('Électro'), query: 'electronic dance hits 2026 playlist', h: 186, s: 60 },
  { id: 'alt', title: tr('Alternative'), query: 'alternative indie hits playlist', h: 46, s: 62 },
  { id: 'rock', title: tr('Rock'), query: 'rock classics playlist', h: 8, s: 56 },
  { id: 'afro', title: tr('Afro'), query: 'afrobeats hits 2026 playlist', h: 28, s: 66 },
  { id: 'latino', title: tr('Latino'), query: 'reggaeton latino hits 2026 playlist', h: 14, s: 64 },
  { id: 'kpop', title: tr('K-pop'), query: 'k-pop hits 2026 playlist', h: 312, s: 52 },
  { id: 'chill', title: tr('Chill'), query: 'chill vibes playlist', h: 168, s: 42 },
  { id: 'games', title: tr('Jeux vidéo'), query: 'video game soundtrack playlist', h: 240, s: 44 },
  { id: 'party', title: tr('Soirée'), query: 'party hits playlist', h: 338, s: 60 },
  { id: 'jazz', title: tr('Jazz'), query: 'jazz classics playlist', h: 36, s: 46 },
];
// « Top 100 du jour » (Explorer) : les classements YouTube Music par pays. Pochette : le nom du pays et une grille de
// carrés aux couleurs de son drapeau (ui/mix-cover.js → chartArt).
export const CHARTS = [
  { id: 'top-fr', place: 'France', query: 'Top 100 Songs France', h: 230, s: 60, flag: ['#d7263d', '#f3efef', '#1b2f8c'] },
  { id: 'top-global', place: 'Global', query: 'Top 100 Songs Global', h: 350, s: 62, flag: ['#d92b3a', '#f27a84', '#fde3e5'] },
  { id: 'top-us', place: 'United States', query: 'Top 100 Songs United States', h: 228, s: 58, flag: ['#26348f', '#f1eef0', '#c0283b'] },
  { id: 'top-gb', place: 'United Kingdom', query: 'Top 100 Songs United Kingdom', h: 226, s: 58, flag: ['#0b2a6f', '#f3f1f1', '#c8102e'] },
  { id: 'top-es', place: 'España', query: 'Top 100 Songs Spain', h: 24, s: 80, flag: ['#c8102e', '#ef7d00', '#ffd23f'] },
  { id: 'top-it', place: 'Italia', query: 'Top 100 Songs Italy', h: 140, s: 50, flag: ['#c8102e', '#f4f2ee', '#0b8a3e'] },
  { id: 'top-de', place: 'Deutschland', query: 'Top 100 Songs Germany', h: 45, s: 80, flag: ['#1a1a1a', '#d00000', '#ffce00'] },
].map((c) => ({ ...c, chart: true, title: tr('Top 100 : {place}', { place: c.place }) }));
export const category = (id) => CATEGORIES.find((c) => c.id === id) || CHARTS.find((c) => c.id === id) || null;
