// Réglages de l'interface. Volontairement resserrés autour de l'identité Waver :
// plus de choix de police / grain / arrondi / thème « béton » (Waver 1.x), qui diluaient le produit.
import { prefs } from '../core/prefs.js';
import { Emitter } from '../core/emitter.js';
import { getLang } from '../core/i18n.js';

// Rubriques de l'accueil par défaut, selon la langue (une recherche YouTube Music par rubrique)
const ROWS = {
  fr: [
    { title: 'En ce moment', query: 'Top 100 Songs France' },
    { title: 'Top monde', query: 'Top 100 Songs Global' },
    { title: 'Rap français', query: 'rap français 2026 playlist' },
    { title: 'Nouveautés', query: 'new music friday playlist' },
    { title: 'Chill', query: 'chill vibes playlist' },
  ],
  en: [
    { title: 'Trending now', query: 'Top 100 Songs Global' },
    { title: 'US charts', query: 'Top 100 Songs USA' },
    { title: 'Hip-hop', query: 'hip hop 2026 playlist' },
    { title: 'New releases', query: 'new music friday playlist' },
    { title: 'Chill', query: 'chill vibes playlist' },
  ],
  ru: [
    { title: 'Сейчас в тренде', query: 'Top 100 Songs Russia' },
    { title: 'Мировой топ', query: 'Top 100 Songs Global' },
    { title: 'Русский рэп', query: 'русский рэп 2026 плейлист' },
    { title: 'Новинки', query: 'new music friday playlist' },
    { title: 'Чилл', query: 'chill vibes playlist' },
  ],
};
export const defaultRows = (lang = getLang()) => ROWS[lang] || ROWS.en;
// rubriques jamais modifiées (celles d'une des langues) : elles peuvent suivre un changement de langue
export const isDefaultRows = (rows) => Object.values(ROWS).some((d) => JSON.stringify(d) === JSON.stringify(rows));

// Les thèmes de Waver, et leur nom à traduire : Béton (noir), Waver (bleu nuit) et Blanc. Les clés sont celles des versions
// précédentes (réglages et sauvegardes) ; « nuit » et « brume », retirés, deviennent Béton à la lecture.
export const THEMES = { beton: 'Béton', waver: 'Waver', papier: 'Blanc' };
const themeOf = (k) => (Object.hasOwn(THEMES, k) ? k : 'beton');

// Ambiance de pochette et accent suivant la pochette ont été retirés en 2.0
// (voir docs/DESIGN.md) : la couleur d'état reste stable ; la pochette ne colore que le plein écran.
const DEFAULTS = {
  // langue de l'interface (fr · en · ru ; vide : celle du système), pseudo, photo de profil, écran de bienvenue déjà vu
  lang: '', pseudo: '', avatar: '', onboarded: false,
  // la croix de la fenêtre réduit Waver au lieu de le quitter : la musique continue (Ctrl+Q pour quitter)
  closeMinimizes: true,
  theme: 'beton',         // beton · waver · papier (THEMES ci-dessus)
  density: 'comfort',
  lyricsSize: 42,
  reduceMotion: false,
  hideTaskbar: true,      // plein écran : fenêtre agrandie, il couvre aussi la barre des tâches (shell/stage.js)
  cover3d: true,          // plein écran : pochette qui flotte et s'incline vers la souris (shell/stage-cover3d.js)
  whatsNewSeen: '',       // dernière entrée de « Quoi de neuf » vue (shell/whats-new.js)
  sort: 'artist',
  // tri par liste (playlists, albums, coups de cœur, historique) : { type: mode } ; vide = ordre naturel
  listSort: {},
  importMode: 'stream',
  homeRows: defaultRows(),
  // plein écran : flou de la pochette (px), paroles hors ligne chantée légèrement floutées (effet de profondeur)
  stageBlur: 60, lyricsFocus: true,
  // fond d'écran perso : image, transparence de l'appli par-dessus (%), flou (px), assombrissement (%)
  wall: '', wallGlass: 40, wallBlur: 24, wallDim: 25,
  // pochettes Waver (Daily Mix, collections, playlists) recolorées dans la teinte du fond d'écran
  wallSync: false,
  // mini-lecteur : paroles affichées, toujours au premier plan, ouverture automatique quand Waver est réduit
  miniLyrics: true, miniOnTop: true, miniAuto: false,
  // présence Discord, toujours active (réglages de la carte inspirés de Music Presence)
  discordId: '1577981223861485651',
  discordType: 'listening',   // listening : « Écoute » · playing : « Joue à »
  discordStatus: 'title',     // texte du statut : title · artist · name (Waver)
  discordCover: true,
  discordTime: true,
  discordAlbum: true,
  discordPaused: false,
  discordLocal: true,
  // informations sur la musique
  discordOneLine: true,       // titre et artiste sur une seule ligne (l'album dessous)
  discordArtistAlbum: false,  // artiste et album sur une seule ligne
  discordSwap: false,         // artiste avant le titre
  discordBy: false,           // « par » devant l'artiste
  discordOnAlbum: false,      // « sur » devant l'album
  discordAlbumNoArtist: true, // l'album remplace un artiste manquant
  discordHideInfo: false,     // ne rien dire du morceau
  // média en pause
  discordPauseIcon: true,     // bulle « pause »
  discordFreeze: true,        // barre de progression figée
  discordPausedFor: false,    // durée depuis la pause
  // images
  discordSmall: 'artist',     // petite bulle : logo · artist (photo) · state · note · cd · none
  discordFallback: 'logo',    // pochette manquante : logo · note · cd · none
  // boutons sous la carte : affichés ou non, texte personnalisé ('' : celui de Waver) ; leurs liens sont fixes
  discordBtnSite: true,
  discordBtnSiteText: '',
  discordBtnCommunity: true,
  discordBtnCommunityText: '',
  // compte
  discordTarget: '',          // ID du compte Discord où afficher la présence ('' : le premier Discord ouvert)
  discordTargetName: '',      // son nom, pour l'afficher même quand ce Discord est fermé
  v: 7,
};
const isDiscord = (k) => k.startsWith('discord');
const KEEP = ['lang', 'pseudo', 'avatar', 'onboarded', 'whatsNewSeen'];

class Settings extends Emitter {
  constructor() {
    super();
    const saved = prefs.get('settings', {});
    this.values = { ...DEFAULTS };
    // reprise des réglages précédents qui ont encore un sens
    for (const k of Object.keys(DEFAULTS)) if (k in saved && k !== 'v') this.values[k] = saved[k];
    if (!saved.v || saved.v < 5) {
      this.values.lyricsSize = DEFAULTS.lyricsSize;
    }
    this.values.theme = themeOf(this.values.theme);
    if (!Array.isArray(this.values.homeRows) || !this.values.homeRows.length) this.values.homeRows = defaultRows();
    // l'interrupteur de la présence n'existe plus : qui l'avait éteinte apparaît sur Discord sans ses titres
    if (saved.discordOn === false) this.values.discordHideInfo = true;
    // la carte garde toujours au moins un bouton (views/settings.js empêche d'éteindre le dernier)
    if (!this.values.discordBtnSite && !this.values.discordBtnCommunity) this.values.discordBtnSite = true;
    // ancienne application Discord (Waver 2.0.1, sans images) → celle de Waver, avec le logo et les bulles
    if (this.values.discordId === '1577770047294677002') this.values.discordId = DEFAULTS.discordId;
    // 2.1 : interface agrandie, paroles plus grandes
    if (saved.v === 5) this.values.lyricsSize = Math.min(56, Math.max(28, Math.round((saved.lyricsSize || 30) * 1.3)));
    this.values.v = 7;
    this.#save();
  }
  get(k) { return this.values[k]; }
  set(k, v) {
    if (this.values[k] === v) return;
    this.values[k] = v;
    this.#save();
    this.emit('change', k);
  }
  // « Réinitialiser l'apparence » ne touche ni à la présence Discord, ni à la langue et au pseudo
  reset() {
    const keep = Object.fromEntries(Object.entries(this.values).filter(([k]) => isDiscord(k) || KEEP.includes(k)));
    this.values = { ...DEFAULTS, homeRows: defaultRows(), ...keep }; this.#save(); this.emit('change', '*');
  }
  // « Rétablir par défaut » de la présence Discord : la carte redevient celle de départ ; le compte Discord
  // choisi est gardé. Un seul événement (une clé de la présence) : la présence est
  // renvoyée une fois avec tous les réglages, au lieu d'une fois par réglage (Discord limite les mises à jour).
  resetDiscord() {
    const keep = new Set(['discordTarget', 'discordTargetName']);
    for (const k of Object.keys(DEFAULTS)) if (isDiscord(k) && !keep.has(k)) this.values[k] = DEFAULTS[k];
    this.#save(); this.emit('change', 'discordType');
  }
  #save() { prefs.set('settings', this.values); }
}

export const settings = new Settings();
