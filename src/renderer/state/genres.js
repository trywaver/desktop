// Noms des genres du moteur de recommandations (main/catalog/genre-table.js), dans la langue de Waver. Une fonction et non
// une table : à l'accueil, la langue peut changer pendant que ce module est déjà chargé (shell/onboarding.js).
import { tr, getLang } from '../core/i18n.js';

const names = () => ({
  pop: tr('Pop'), rap: tr('Rap'), 'hip-hop': tr('Hip-hop'), 'rap-fr': tr('Rap français'), rnb: tr('R&B'), rock: tr('Rock'),
  'alternative-rock': tr('Rock alternatif'), indie: tr('Indé'), 'indie-pop': tr('Indie pop'), electronic: tr('Électro'), house: tr('House'), techno: tr('Techno'),
  metal: tr('Metal'), 'heavy-metal': tr('Heavy metal'), 'hard-rock': tr('Hard rock'), grunge: tr('Grunge'), punk: tr('Punk'), 'post-punk': tr('Post-punk'),
  emo: tr('Emo'), shoegaze: tr('Shoegaze'), soul: tr('Soul'), funk: tr('Funk'), jazz: tr('Jazz'), blues: tr('Blues'), classical: tr('Classique'),
  soundtrack: tr('Musiques de films'), folk: tr('Folk'), country: tr('Country'), reggae: tr('Reggae'), afro: tr('Afro'), latin: tr('Latino'),
  'french-pop': tr('Pop française'), kpop: tr('K-pop'), jpop: tr('J-pop'), ambient: tr('Ambient'), 'drum-and-bass': tr('Drum and bass'), bossa: tr('Bossa nova'),
});
let cache = { lang: '', list: null };
const table = () => (cache.lang === getLang() && cache.list ? cache.list : (cache = { lang: getLang(), list: names() }).list);

/** nom d'un genre ; '' s'il n'existe pas */
export const genreName = (id) => table()[id] || '';
/** tous les genres, dans l'ordre d'affichage */
export const genreIds = () => Object.keys(table());
