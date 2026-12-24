// Noms des Daily Mix : le style de musique de chaque mix (« Rap FR », « Rock », « Alternative »…), comme les playlists
// sur mesure d'Apple Music, à la place de « Daily Mix 1, 2, 3 ».
// Le genre de ses quatre artistes principaux vient du service des genres déjà utilisé par l'EQ automatique (catalogue
// iTunes, gardé sur disque, souvent déjà connu) : le style le plus fréquent l'emporte. Calculé dès que les mix arrivent
// (au démarrage), sans attendre l'accueil : la première carte affichée porte déjà son nom. Le rap est partagé entre
// « Rap FR » et « Rap US » d'après les artistes des deux rubriques du catalogue. Deux mix du même style : le second
// prend son deuxième style, sinon un numéro (« Rap 2 »). Sans genre connu (hors ligne), le mix garde « Daily Mix n ».
// Les noms sont gardés dans les préférences, par mix et par jour : ils ne changent pas d'un affichage à l'autre.
import { ctx } from '../context.js';
import { prefs } from '../core/prefs.js';
import { norm } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { artistsOf } from '../ui/artists.js';
import { CATEGORIES } from './categories.js';
import { recommend } from './recommend.js';

const LABEL = {
  rap: () => tr('Rap'), rapfr: () => tr('Rap FR'), rapus: () => tr('Rap US'), drill: () => tr('Drill'),
  kpop: () => tr('K-pop'), rnb: () => tr('R&B'), afro: () => tr('Afro'), latino: () => tr('Latino'), reggae: () => tr('Reggae'),
  metal: () => tr('Metal'), punk: () => tr('Punk'), alt: () => tr('Alternative'), rock: () => tr('Rock'), electro: () => tr('Électro'),
  jazz: () => tr('Jazz'), blues: () => tr('Blues'), classic: () => tr('Classique'), folk: () => tr('Folk'), country: () => tr('Country'),
  ost: () => tr('Bandes originales'), chill: () => tr('Chill'), popfr: () => tr('Pop française'), pop: () => tr('Pop'),
};
// genre du catalogue (« Hip-Hop/Rap », « Alternative », « R&B/Soul », « French Pop »…) → style ; l'ordre compte
const STYLES = [
  [/drill/i, 'drill'], [/rap|hip-?hop|trap/i, 'rap'], [/k-?pop/i, 'kpop'], [/r&b|soul|funk/i, 'rnb'], [/afro|african/i, 'afro'],
  [/latin|reggaeton|urbano/i, 'latino'], [/reggae|dancehall/i, 'reggae'], [/metal/i, 'metal'], [/punk/i, 'punk'],
  [/alternative|indie/i, 'alt'], [/rock/i, 'rock'], [/dance|electr|house|techno|trance|dubstep|drum/i, 'electro'], [/jazz/i, 'jazz'],
  [/blues/i, 'blues'], [/classi/i, 'classic'], [/singer|songwriter|folk|americana/i, 'folk'], [/country/i, 'country'],
  [/soundtrack|film|bande/i, 'ost'], [/ambient|new age|lo-?fi|chill|easy/i, 'chill'], [/french pop|variété|chanson/i, 'popfr'], [/pop/i, 'pop'],
];
const styleOf = (g) => (g ? STYLES.find(([re]) => re.test(g))?.[1] || '' : '');

let names = prefs.get('mixNames', {});
const keyOf = (m) => `${m.id}|${m.day || ''}|${m.lead?.name || ''}`;

/** nom affiché d'un mix : son style s'il est connu, sinon « Daily Mix n » */
export function mixName(m) {
  const e = names[keyOf(m)];
  return e && LABEL[e.id] ? `${LABEL[e.id]()}${e.n > 1 ? ` ${e.n}` : ''}` : tr('Daily Mix {n}', { n: m.n || 1 });
}

// artistes des rubriques Rap FR et Rap US (catalogue, en cache côté principal)
const rapSets = {};
function rapArtists(id) {
  const c = CATEGORIES.find((x) => x.id === id);
  return (rapSets[id] ||= ctx.api.catalog.discover(c.query).catch(() => null)
    .then((r) => new Set((r?.items || []).flatMap((t) => artistsOf(t).map((a) => norm(a.name))))));
}
async function rapSide(m) {
  const mine = new Set((m.tracks || []).flatMap((t) => artistsOf(t).map((a) => norm(a.name))));
  const [fr, us] = await Promise.all([rapArtists('rapfr'), rapArtists('rapus')]);
  const f = [...mine].filter((a) => fr.has(a)).length, u = [...mine].filter((a) => us.has(a)).length;
  return f > u ? 'rapfr' : u > f ? 'rapus' : 'rap';
}
// les quatre artistes principaux d'un mix
const leadsOf = (m) => [...new Set([m.lead?.name, ...(m.artists || []), ...(m.tracks || []).map((t) => artistsOf(t)[0]?.name)].filter(Boolean))].slice(0, 4);
// styles du mix, du plus fréquent au moins fréquent ; `ask` : genre d'un artiste (une requête par artiste)
async function rank(m, leads, ask) {
  const res = await Promise.all(leads.map(ask));
  const count = new Map();
  for (const r of res) { const s = styleOf(r?.genre); if (s) count.set(s, (count.get(s) || 0) + 1); }
  const list = [...count].sort((a, b) => b[1] - a[1]).map(([s]) => s);
  if (list[0] === 'rap') list[0] = await rapSide(m);
  return list;
}

let running = null;
/** nomme les mix qui n'ont pas encore de nom (en arrière-plan) ; vrai si un nom a changé */
export function nameMixes(mixes) {
  if (!mixes?.length || mixes.every((m) => names[keyOf(m)])) return Promise.resolve(false);
  return (running ||= (async () => {
    // les artistes sont demandés à tour de rôle (le premier de chaque mix, puis le deuxième…) : chaque mix a vite ses
    // réponses ; les rubriques rap partent en même temps
    const lists = mixes.map(leadsOf), asked = new Map();
    const ask = (name) => {
      if (!asked.has(name)) asked.set(name, ctx.api.genre.artist(name).catch(() => null));
      return asked.get(name);
    };
    for (let k = 0; k < 4; k++) for (const l of lists) if (l[k]) ask(l[k]);
    rapArtists('rapfr'); rapArtists('rapus');
    const ranked = await Promise.all(mixes.map((m, i) => rank(m, lists[i], ask).catch(() => [])));
    const out = {}, used = new Map();
    mixes.forEach((m, i) => {
      const list = ranked[i];
      if (!list.length) return;
      const id = list.find((s) => !used.has(s)) || list[0];
      const n = (used.get(id) || 0) + 1;
      used.set(id, n);
      out[keyOf(m)] = { id, n };
    });
    if (!Object.keys(out).length) return false;
    names = out;
    prefs.set('mixNames', names);
    return true;
  })().finally(() => { running = null; }));
}

// rubrique du catalogue du style le plus écouté (celui du premier mix nommé), pour « Ton style » de l'accueil
const STYLE_CAT = { rapfr: 'rapfr', rapus: 'rapus', rap: 'rapus', drill: 'rapus', pop: 'pop', popfr: 'popfr', rnb: 'rnb', electro: 'electro', alt: 'alt', rock: 'rock', punk: 'rock', metal: 'rock', afro: 'afro', latino: 'latino', kpop: 'kpop', chill: 'chill', jazz: 'jazz' };
export function topStyle() {
  for (const m of recommend.mixes) {
    const id = STYLE_CAT[names[keyOf(m)]?.id];
    if (id) return CATEGORIES.find((c) => c.id === id) || null;
  }
  return null;
}

// ---- au démarrage et à chaque nouveau calcul des mix : on nomme, puis on prévient l'accueil ----
const subs = new Set();
/** appelé quand des mix viennent de recevoir leur nom ; renvoie de quoi se désabonner */
export function onMixNames(fn) { subs.add(fn); return () => { subs.delete(fn); }; }
const run = () => nameMixes(recommend.mixes).then((changed) => { if (changed) for (const fn of subs) fn(); }).catch(() => {});
recommend.on('change', run);
setTimeout(run, 0);
