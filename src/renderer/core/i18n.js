// Langues de l'interface : français (le texte source), anglais, russe.
// Le texte français sert de clé : tr('Bonjour') → « Hello » en anglais, et reste « Bonjour » si une traduction
// manque (« tr » et non « t », qui désigne un titre partout dans le code). Les variables s'écrivent entre
// accolades : tr('Lecture depuis {name}', { name }).
// Un même texte français qui se traduit différemment selon l'endroit prend un contexte : tr('matin::Bonjour')
// (« Good morning ») et tr('Bonjour') (« Hello ») ; le contexte disparaît quand il n'y a pas de traduction.
// Les pluriels passent par plural(n, 'titre', 'titres') : la clé « titre|titres » donne les formes de la langue
// (une forme par catégorie : 2 en anglais, 3 en russe — 1 трек, 2 трека, 5 треков).
// La langue se choisit au premier lancement (shell/onboarding.js) ou dans Réglages ; en changer recharge l'interface.
import { prefs } from './prefs.js';

export const LANGS = [
  { id: 'fr', name: 'Français', locale: 'fr-FR' },
  { id: 'en', name: 'English', locale: 'en-US' },
  { id: 'ru', name: 'Русский', locale: 'ru-RU' },
];
// Dictionnaires chargés à la demande : au démarrage, seule la langue active est lue (loadLang ci-dessous), pour
// ne pas parser ni garder en mémoire les langues non utilisées. Le français est le texte source (pas de dictionnaire).
const DICTS = { fr: null };
const LOADERS = { en: () => import('../i18n/en.js'), ru: () => import('../i18n/ru.js') };
// mot d'accueil de chaque langue, pour le sélecteur de langue avant que son dictionnaire soit chargé
const GREETINGS = { fr: 'Bonjour', en: 'Hello', ru: 'Привет' };
export const isLang = (id) => LANGS.some((l) => l.id === id);
// charge (une fois) le dictionnaire d'une langue ; à appeler avant d'afficher des textes dans cette langue
export async function loadLang(id) {
  if (!LOADERS[id]) return null;                 // français (source) ou langue inconnue : aucun dictionnaire
  if (!DICTS[id]) DICTS[id] = (await LOADERS[id]()).default;
  return DICTS[id];
}

// langue du système (Windows) si Waver la parle, sinon l'anglais
export function detectLang() {
  for (const l of navigator.languages?.length ? navigator.languages : [navigator.language]) {
    const id = String(l || '').slice(0, 2).toLowerCase();
    if (isLang(id)) return id;
  }
  return 'en';
}

let lang = (() => { const s = prefs.get('settings', {})?.lang; return isLang(s) ? s : detectLang(); })();
document.documentElement.lang = lang;

export const getLang = () => lang;
// change la langue pour la suite (l'accueil du premier lancement) ; ailleurs, on recharge l'interface
export function setLang(id) {
  if (!isLang(id)) return;
  lang = id;
  document.documentElement.lang = id;
}
export const locale = () => LANGS.find((l) => l.id === lang).locale;

const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : s);
const bare = (src) => { const i = src.indexOf('::'); return i < 0 ? src : src.slice(i + 2); };
// traduction dans une langue donnée (l'écran de bienvenue montre chaque langue dans sa propre langue)
export function tIn(id, src, vars) {
  const d = DICTS[id];
  if (d) return fill(d[src] || bare(src), vars);
  // dictionnaire pas encore chargé : seul le mot d'accueil du sélecteur de langue est connu d'avance
  if (src === 'Bonjour' && GREETINGS[id]) return fill(GREETINGS[id], vars);
  return fill(bare(src), vars);
}
export const tr = (src, vars) => tIn(lang, src, vars);

export const fmtNum = (n) => Number(n).toLocaleString(locale());

// catégorie de pluriel : 0 = singulier, 1 = pluriel (ou « 2-4 » en russe), 2 = pluriel russe « 5 et plus »
function category(n) {
  n = Math.abs(Math.trunc(n));
  if (lang === 'ru') {
    const a = n % 10, b = n % 100;
    return a === 1 && b !== 11 ? 0 : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 1 : 2;
  }
  if (lang === 'fr') return n > 1 ? 1 : 0;
  return n === 1 ? 0 : 1;
}
// le mot seul : « titres », « tracks », « треков »
export function pluralWord(n, one, many) {
  const key = `${one}|${many}`;
  const forms = (lang === 'fr' ? key : DICTS[lang]?.[key] || key).split('|');
  return forms[Math.min(category(n), forms.length - 1)];
}
// le nombre et le mot : « 12 titres »
export const plural = (n, one, many) => `${fmtNum(n)} ${pluralWord(n, one, many)}`;

// Textes écrits en dur dans index.html (infobulles, libellés, textes) : traduits une fois au démarrage
const ATTRS = ['title', 'data-tip', 'aria-label', 'placeholder'];
export function translateStatic(root = document.body) {
  const d = DICTS[lang];
  if (!d) return;
  for (const el of root.querySelectorAll('*')) {
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (v && d[v]) el.setAttribute(a, d[v]);
    }
  }
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const s = n.nodeValue.trim();
    if (s && d[s]) n.nodeValue = n.nodeValue.replace(s, d[s]);
  }
}
