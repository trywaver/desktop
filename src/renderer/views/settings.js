// Réglages : une fenêtre avec catégories (général, apparence, accueil, bibliothèque, son, Discord, raccourcis, à propos).
import { esc, fmtTime } from '../core/dom.js';
import { tr, tIn, LANGS, getLang, locale } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon, waverMark } from '../ui/icons.js';
import { toast, openModal, closeModal, confirmBox } from '../ui/overlays.js';
import { defaultRows, isDefaultRows } from '../state/settings.js';
import { art, avatarInner } from '../ui/media.js';
import { themeCards, markTheme } from '../ui/theme-cards.js';
import { createTastePicker } from '../ui/taste-picker.js';
import { taste } from '../state/taste.js';


let appInfo = null;
const LYRICS = { min: 28, max: 56 };
const SHORTCUTS = [
  [[tr('Espace')], tr('Lecture / pause')], [['Ctrl', 'K'], tr('Tout faire')], [['Ctrl', 'F'], tr('Rechercher')],
  [['←', '→'], tr('Reculer / avancer de 5 s')], [['Ctrl', '←'], tr('Titre précédent')],
  [['Ctrl', '→'], tr('Titre suivant')], [['↑', '↓'], tr('Volume')],
  [['L'], tr('Paroles')], [['Q'], tr('File d’attente')],
  [['F'], tr('Plein écran')], [['F11'], tr('Masquer la barre des tâches')], [['M'], tr('Couper le son')],
  [['S'], tr('Aléatoire')], [['R'], tr('Répétition')],
];

// version de Discord (d'après sa réponse) : Discord, PTB, Canary, ou une autre appli (Vesktop, arRPC…)
const DC_CLIENT = { stable: 'Discord', ptb: 'Discord PTB', canary: 'Discord Canary' };
const clientName = (c) => DC_CLIENT[c] || tr('Autre appli Discord');
const DC_TEXT = {
  connected: (u) => (u?.name ? tr('Connecté en tant que {name}', { name: `<b>${esc(u.name)}</b>` }) + (u.client ? ` · ${esc(clientName(u.client))}` : '') : tr('Connecté')),
  connecting: () => tr('Connexion à Discord…'),
  closed: () => tr('Discord n’est pas ouvert sur ce PC : Waver réessaie toutes les 15 secondes'),
  missing: () => tr('Le Discord choisi n’est pas ouvert : Waver réessaie toutes les 15 secondes'),
  error: () => tr('Discord a refusé la connexion : vérifie l’ID de l’application'),
  badid: () => tr('ID d’application invalide'),
};
function statusHtml() {
  const now = ctx.discord?.state?.status, st = DC_TEXT[now] ? now : 'connecting';
  return `<span class="dc-dot ${st}"></span>${DC_TEXT[st](ctx.discord?.state?.user)}`;
}
// Compte Discord où afficher la présence : « Automatique » (le premier Discord ouvert) ou un compte précis.
// Un compte ouvert dans deux Discord (Discord et Canary) n'a qu'une ligne : la présence va sur le compte.
let dcFound = null; // Discord ouverts trouvés à la dernière recherche (null : recherche en cours)
function targetsHtml() {
  const s = ctx.settings, cur = s.get('discordTarget') || '', st = ctx.discord?.state;
  const usedId = st?.status === 'connected' ? st.user?.id : '';
  const item = (val, ico, title, sub, name = '') => `<button class="dc-target${cur === val ? ' on' : ''}" data-dc-target="${esc(val)}" data-name="${esc(name)}" role="radio" aria-checked="${cur === val}">
      ${ico}<span class="dc-t-txt"><b>${title}</b><small>${sub}</small></span><span class="dc-t-check">${icon('check')}</span></button>`;
  const avatar = (name, off, photo = '') => `<span class="dc-t-ico${off ? ' off' : ''}${photo ? ' photo' : ''}">${photo ? art(photo, { name, round: true }) : esc((name || '?').trim().charAt(0).toUpperCase() || '?')}</span>`;
  const accounts = new Map();
  for (const d of dcFound || []) {
    if (!d?.user?.id) continue;
    const a = accounts.get(d.user.id) || { user: d.user, clients: [] };
    if (!a.clients.includes(clientName(d.client))) a.clients.push(clientName(d.client));
    accounts.set(d.user.id, a);
  }
  let html = item('', `<span class="dc-t-ico auto">${icon('sparkle')}</span>`, tr('Automatique'), tr('Le premier Discord ouvert sur ce PC'));
  for (const [id, a] of accounts) {
    const sub = [a.user.username && a.user.username !== a.user.name ? `@${esc(a.user.username)}` : '', esc(a.clients.join(', ')),
      id === usedId ? `<span class="dc-t-live">${tr('utilisé en ce moment')}</span>` : ''].filter(Boolean).join(' · ');
    html += item(id, avatar(a.user.name, false, a.user.photo), esc(a.user.name || a.user.username), sub, a.user.name || a.user.username);
  }
  // compte choisi dont le Discord est fermé : il reste visible (et choisi)
  if (cur && !accounts.has(cur) && dcFound) html += item(cur, avatar(s.get('discordTargetName'), true), esc(s.get('discordTargetName') || tr('Compte choisi')), tr('Ce Discord n’est pas ouvert'), s.get('discordTargetName'));
  if (!dcFound) html += `<p class="sg-hint dc-t-note">${tr('Recherche des Discord ouverts…')}</p>`;
  else if (!accounts.size) html += `<p class="sg-hint dc-t-note">${tr('Aucun Discord ouvert sur ce PC')}</p>`;
  return html;
}

// Aperçu de la carte que tes amis voient sur ton profil. Le processus principal construit l'activité exactement
// comme pour Discord ; ici on l'affiche, avec les images de Waver (assets/discord) par nom.
const DC_IMG = (name) => `<img src="assets/discord/${name}.svg" alt="">`;
const DC_NAMES = ['waver', 'play', 'pause', 'note', 'cd'];
let dcUploaded = null; // images de Waver déjà déposées dans l'application Discord (null : pas encore su)
let dcReady = null;    // images de Waver que Discord peut afficher (déposées ou en ligne)
async function previewHtml() {
  const s = ctx.settings, p = ctx.player, t = p.current;
  const verb = s.get('discordType') === 'playing' ? tr('Joue à') : tr('Écoute');
  const me = ctx.discord?.state?.status === 'connected' ? ctx.discord.state.user : null;
  const face = me?.photo ? `<span class="dc-avatar photo">${art(me.photo, { name: me.name, round: true })}</span>` : `<span class="dc-avatar">${waverMark({ size: 18 })}</span>`;
  const member = (label) => `<div class="dc-member">${face}<div><b>${me?.name ? esc(me.name) : tr('Toi')}</b><small>${verb} <b>${esc(label)}</b></small></div></div>`;
  if (!t) {
    return member('Waver') + `<div class="dc-card"><div class="dc-kicker">${verb} Waver</div><div class="dc-body">
      <div class="dc-artw"><div class="dc-art">${DC_IMG('waver')}</div></div>
      <div class="dc-txt"><b>${tr('Aucun titre en cours')}</b><span>${tr('Lance un titre pour voir l’aperçu')}</span></div></div></div>`;
  }
  const r = await ctx.api.discord.preview({
    id: t.id, title: t.title, artist: t.artist, album: t.album, duration: p.duration, time: p.time, playing: p.playing,
  }, { hasCover: !!t.cover, online: !!t.stream }).catch(() => null);
  if (!r) return '';
  dcUploaded = r.uploaded;
  dcReady = r.ready;
  const a = r.activity, as = a.assets || {};
  const label = s.get('discordType') === 'playing' ? 'Waver' : { 0: 'Waver', 1: a.state, 2: a.details }[a.status_display_type] || 'Waver';
  const large = as.large_image === 'cover' ? art(t.cover, { name: t.title }) : as.large_image ? DC_IMG(as.large_image) : '';
  // bulle : image de Waver par nom, ou photo de l'artiste (adresse web, affichée via le cache des pochettes)
  const bubble = /^https:/.test(as.small_image || '') ? art(r.bubble, { name: t.artist, round: true }) : DC_IMG(as.small_image);
  const small = as.small_image ? `<span class="dc-small" title="${esc(as.small_text || '')}">${bubble}</span>` : '';
  const dur = p.duration, cur = Math.min(p.time, dur || 0);
  let time = '';
  if (a.timestamps?.end && dur) time = `<div class="dc-time num"><span>${fmtTime(cur)}</span><div class="dc-bar"><i style="width:${(cur / dur) * 100}%"></i></div><span>${fmtTime(dur)}</span></div>`;
  else if (a.timestamps?.start) time = `<div class="dc-time num"><span>${tr('{t} écoulées', { t: fmtTime((Date.now() - a.timestamps.start) / 1000) })}</span></div>`;
  return member(label) + `<div class="dc-card${r.hidden ? ' hidden' : ''}">
      <div class="dc-kicker">${verb} Waver</div>
      <div class="dc-body">
        ${large || small ? `<div class="dc-artw"><div class="dc-art"${as.large_text ? ` title="${esc(as.large_text)}"` : ''}>${large}</div>${small}</div>` : ''}
        <div class="dc-txt">
          ${a.details ? `<b>${esc(a.details)}</b>` : ''}
          ${a.state ? `<span>${esc(a.state)}</span>` : ''}
          ${as.large_text ? `<span>${esc(as.large_text)}</span>` : ''}
          ${time}
        </div>
      </div>
      ${(a.buttons || []).map((b) => `<span class="dc-btn">${esc(b.label)}</span>`).join('')}
    </div>
    ${r.hidden ? `<p class="dc-hidden">${tr('En pause : rien n’est affiché.')}</p>`
      : r.ready?.length < DC_NAMES.length ? `<p class="dc-hidden">${tr('Le logo et la petite bulle apparaîtront dès que les images de Waver seront en ligne (voir Images).')}</p>` : ''}`;
}
// Discord n'affiche que des images en ligne : celles de Waver apparaissent une fois déposées dans l'application
// Discord (ou en ligne). Jamais d'emoji à la place : sans image, la carte s'en passe.
// Images en place : rien à faire, les boutons pour le Developer Portal ne servent qu'au créateur de l'appli
const imagesOk = () => !!(dcReady && DC_NAMES.every((n) => dcReady.includes(n)));
function imagesNote() {
  if (dcUploaded && DC_NAMES.every((n) => dcUploaded.includes(n))) return `<span class="dc-ok">${icon('check')}${tr('Images de Waver présentes dans ton application Discord')}</span>`;
  if (dcReady && DC_NAMES.every((n) => dcReady.includes(n))) return `<span class="dc-ok">${icon('check')}${tr('Images de Waver en ligne : tes amis voient le logo et la bulle')}</span>`;
  return tr('Discord n’affiche que des images en ligne. Pour que tes amis voient le logo de Waver et la petite bulle : Developer Portal → ton application → Rich Presence → Art Assets, dépose les 5 images PNG du dossier en gardant leur nom (waver, play, pause, note, cd). Waver les repère tout seul.');
}

function parseRows(text) {
  const rows = String(text).split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 12).map((l) => {
    const [a, ...b] = l.split('|');
    const query = (b.length ? b.join('|') : a).trim();
    return { title: a.trim() || query, query };
  }).filter((r) => r.query);
  return rows.length ? rows : defaultRows();
}

// ================= Fenêtre des Réglages =================
// Une fenêtre au-dessus de l'appli : catégories à gauche (avec une pastille qui glisse), contenu à droite.
const PANES = {
  general: { icon: 'user', name: tr('Général'), sub: tr('Langue, pseudo et premier lancement') },
  look: { icon: 'palette', name: tr('Apparence'), sub: tr('Thème, fond d’écran, listes et animations') },
  stage: { icon: 'monitor', name: tr('Plein écran'), sub: tr('Paroles, fond et fenêtre') },
  mini: { icon: 'mini', name: tr('Mini-lecteur'), sub: tr('Une petite fenêtre qui reste au-dessus des autres') },
  taste: { icon: 'heart', name: tr('Tes goûts'), sub: tr('Ce que tu aimes, pour des recommandations qui te ressemblent') },
  home: { icon: 'home', name: tr('Accueil'), sub: tr('Ce que Waver te propose en ouvrant l’appli') },
  library: { icon: 'folder', name: tr('Bibliothèque'), sub: tr('Tes dossiers et tes imports') },
  sound: { icon: 'sliders', name: tr('Son'), sub: tr('Lecture, qualité et sortie audio') },
  discord: { icon: 'discord', name: 'Discord', sub: tr('Montre à tes amis ce que tu écoutes') },
  keys: { icon: 'keyboard', name: tr('Raccourcis'), sub: tr('Tout piloter au clavier') },
  about: { icon: 'info', name: tr('À propos'), sub: tr('Version et réinitialisation') },
};
/** les pages des réglages, pour la palette Ctrl+K */
export const settingsPanes = () => Object.entries(PANES).map(([id, p]) => ({ id, ...p }));
let lastPane = 'general';

const group = (title, body, i, extra = '') => `<div class="sg" style="--i:${i}">${title ? `<div class="sg-t"><span>${title}</span>${extra}</div>` : ''}${body}</div>`;
const row = (title, sub, control) => `<div class="sr"><div class="sr-t"><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</div><div class="sr-c">${control}</div></div>`;
const sw = (key, label) => `<button class="switch${ctx.settings.get(key) ? ' on' : ''}" data-toggle="${key}" role="switch" aria-checked="${!!ctx.settings.get(key)}" aria-label="${label}"></button>`;
const seg = (key, opts) => `<div class="seg">${Object.entries(opts).map(([k, v]) => `<button data-set="${key}" data-val="${k}" class="${ctx.settings.get(key) === k ? 'on' : ''}">${v}</button>`).join('')}</div>`;
// bouton de la carte Discord : son texte (vide : celui de Waver) et son interrupteur ; le lien n'est pas modifiable
const dcButton = (key, label, name) => `<div class="dc-btn-ctl"><input class="input" data-dc-label="${key}Text" maxlength="32" value="${esc(ctx.settings.get(`${key}Text`) || '')}" placeholder="${esc(label)}" aria-label="${esc(tr('Texte du bouton « {name} »', { name }))}" spellcheck="false" autocomplete="off"${ctx.settings.get(key) ? '' : ' disabled'}>${sw(key, name)}</div>`;
// une icône manquante dans icons.js ne casse rien : on retombe sur une icône générique
const UNITS = { lyricsSize: ' px', wallBlur: ' px', wallGlass: ' %', wallDim: ' %', stageBlur: ' px' };
const slider = (key, min, max, step, label) => {
  const v = ctx.settings.get(key);
  return `<div class="sl"><input type="range" class="rng" data-range="${key}" min="${min}" max="${max}" step="${step}" value="${v}" style="--p:${(v - min) / (max - min)}" aria-label="${label}"><output class="num">${v}${UNITS[key] || ''}</output></div>`;
};
const ico = (name) => (name === 'discord' ? '<img class="ico ico-img" src="assets/discord.png" alt="">' : icon(name));

function paneHtml(id) {
  const s = ctx.settings, lib = ctx.lib;
  if (id === 'general') {
    const cur = getLang();
    return group(tr('Langue'), `<div class="lang-grid">${LANGS.map((l) => `<button class="lang-card${l.id === cur ? ' on' : ''}" data-lang-pick="${l.id}" lang="${l.id}">
        <span class="lc-hello">${esc(tIn(l.id, 'Bonjour'))}</span><span class="lc-name">${esc(l.name)}<span class="tc-check">${icon('check')}</span></span></button>`).join('')}</div>
        <p class="sg-hint">${tr('Changer de langue recharge l’interface de Waver.')}</p>`, 0)
      + group(tr('Profil'), row(tr('Photo de profil'), tr('En bas de la barre de gauche, à la place de l’initiale'),
        `<div class="avatar-set"><button class="avatar-prev${s.get('avatar') ? ' photo' : ''}" data-act="avatar-pick" title="${tr('Choisir une photo')}">${avatarInner(s, 22)}</button>
          <button class="btn" data-act="avatar-pick">${s.get('avatar') ? tr('Changer') : tr('Choisir une photo')}</button>
          ${s.get('avatar') ? `<button class="btn ghost" data-act="avatar-clear">${tr('Retirer')}</button>` : ''}</div>`)
        + row(tr('Pseudo'), tr('Dans le message d’accueil'),
        `<input class="input" id="pseudoInput" maxlength="24" value="${esc(s.get('pseudo') || '')}" placeholder="${esc(tr('Ton pseudo'))}" spellcheck="false" autocomplete="off">`), 1)
      + group(tr('Démarrage et fermeture'), `<div id="startupRow">${row(tr('Lancer Waver au démarrage'), tr('Waver s’ouvre réduit, prêt à jouer, sans passer devant tes fenêtres'),
          `<button class="switch" id="startupSw" role="switch" aria-checked="false" aria-label="${tr('Lancer Waver au démarrage')}" disabled></button>`)}</div>`
        + (document.body.classList.contains('mac') ? '' : row(tr('La croix réduit Waver'), tr('La musique continue. Pour quitter : Ctrl+Q, ou clic droit sur Waver dans la barre des tâches → Quitter Waver'),
          sw('closeMinimizes', tr('La croix réduit Waver')))), 2)
      + group(tr('Premier lancement'), row(tr('Revoir l’écran de bienvenue'), tr('Langue, pseudo, thème et playlists, comme au premier lancement'),
        `<button class="btn" data-act="onboarding">${icon('refresh')}${tr('Revoir')}</button>`), 3);
  }
  if (id === 'look') {
    const wall = s.get('wall');
    const wallGroup = group(tr('Fond d’écran'), `<div class="wall-set${wall ? '' : ' empty'}">
        <button class="wall-prev" id="wallPrev" title="${tr('Choisir une image (ou glisse-la ici)')}">
          <span class="wp-img"></span><span class="wp-tint"></span><span class="wp-ui"><i></i><i></i><i></i><i></i><i></i></span>
          <span class="wp-empty">${icon('plus')}<b>${tr('Choisir une image')}</b><small>${tr('ou glisse-la ici')}</small></span></button>
        <div class="wall-side">
          <div class="wall-btns"><button class="btn" data-act="wall-pick">${icon('edit')}${wall ? tr('Changer') : tr('Choisir')}</button>
            <button class="btn ghost" data-act="wall-clear"${wall ? '' : ' disabled'}>${icon('trash')}${tr('Retirer')}</button></div>
          ${row(tr('Transparence'), '', slider('wallGlass', 0, 90, 1, tr('Transparence')))}
          ${row(tr('Flou'), '', slider('wallBlur', 0, 80, 1, tr('Flou')))}
          ${row(tr('Assombrir'), '', slider('wallDim', 0, 85, 1, tr('Assombrir')))}
          ${wall ? row(tr('Pochettes aux couleurs du fond'), tr('Les pochettes Waver (Daily Mix, collections) reprennent la couleur dominante de ton fond d’écran'), sw('wallSync', tr('Pochettes aux couleurs du fond'))) : ''}
        </div></div>`, 1);
    return group(tr('Thème'), themeCards(s.get('theme')), 0)
      + wallGroup
      + group(tr('Listes'), row(tr('Densité'), tr('Hauteur des lignes de titres'), seg('density', { comfort: tr('Confortable'), compact: tr('Compacte') })), 3)
      + group(tr('Mouvement'), row(tr('Pochette 3D'), tr('En plein écran, la pochette flotte et s’incline vers la souris'), sw('cover3d', tr('Pochette 3D')))
        + row(tr('Réduire les animations'), tr('Supprime les fondus et les défilements animés'), sw('reduceMotion', tr('Réduire les animations'))), 4)
      + group(tr('Logos d’artistes'), `<button class="sg-link" data-goto="wordmarks"><span class="sg-link-ic">${ico('sparkle')}</span>
        <span><b>${tr('Logos d’artistes')}</b><small>${tr('Détecter, vérifier et enregistrer les logos officiels des artistes, affichés à la place de leur nom')}</small></span>${icon('chevR') || ''}</button>`
        + `<p class="sg-hint">${tr('Waver cherche tout seul le logo d’un artiste quand tu ouvres sa page ou que tu l’écoutes, et l’affiche dès qu’il est trouvé.')}</p>`, 5);
  }
  if (id === 'stage') {
    const size = s.get('lyricsSize');
    return group(tr('Paroles'), row(tr('Taille du texte'), '', slider('lyricsSize', LYRICS.min, LYRICS.max, 1, tr('Taille des paroles')))
        + `<div class="lyr-prev"><span class="lp-line past">${tr('On marche sans parapluie')}</span><span class="lp-line act" style="font-size:${Math.min(size, 44)}px">${tr('Sous la pluie on avance')}</span><span class="lp-line next">${tr('Et la ville s’allume')}</span></div>`
        + row(tr('Profondeur'), tr('Les lignes éloignées de celle chantée sont légèrement floutées'), sw('lyricsFocus', tr('Profondeur des paroles'))), 0)
      + group(tr('Fond'), row(tr('Flou de la pochette'), tr('Plus de flou = un fond plus doux derrière les paroles'), slider('stageBlur', 0, 120, 1, tr('Flou de la pochette'))), 1)
      + group(tr('Fenêtre'), row(tr('Masquer la barre des tâches'), tr('Quand Waver est agrandi, le plein écran la couvre, puis la rend en se fermant'), sw('hideTaskbar', tr('Masquer la barre des tâches'))), 2);
  }
  if (id === 'mini') {
    return group('', `<div class="mini-hero"><span class="mh-ic">${icon('mini')}</span><div><b>${tr('Mini-lecteur')}</b>
        <small>${tr('La pochette, les commandes et les paroles synchronisées dans une barre compacte, posée au-dessus de tes autres fenêtres.')}</small></div>
        <button class="btn" data-act="mini-open">${icon('mini')}${tr('Ouvrir le mini-lecteur')}</button></div>`, 0)
      + group(tr('Affichage'), row(tr('Paroles'), tr('La ligne chantée et la suivante, sous la barre de progression'), sw('miniLyrics', tr('Paroles du mini-lecteur')))
        + row(tr('Toujours au premier plan'), tr('Le mini-lecteur reste visible au-dessus des autres fenêtres'), sw('miniOnTop', tr('Toujours au premier plan'))), 1)
      + group(tr('Comportement'), row(tr('Ouvrir quand Waver est réduit'), tr('Le mini-lecteur apparaît quand tu réduis Waver pendant la lecture, et se ferme quand tu reviens'), sw('miniAuto', tr('Ouvrir quand Waver est réduit'))), 2);
  }
  if (id === 'taste') {
    return group(tr('Genres'), '<div data-taste="genres"></div>', 0)
      + `<div data-levels>${group(tr('Beaucoup, ou de temps en temps ?'), '<div data-taste="levels"></div>', 1)}</div>`
      + group(tr('Artistes préférés'), '<div data-taste="artists"></div>', 2)
      + group('', `<p class="sg-hint">${tr('Waver mélange ces choix avec ce que tu écoutes vraiment : plus tu écoutes, plus tes écoutes comptent. Tout reste sur cet ordinateur.')}</p>`, 3);
  }
  if (id === 'home') {
    const rowsText = s.get('homeRows').map((r) => (r.title === r.query ? r.query : `${r.title} | ${r.query}`)).join('\n');
    return group(tr('Rubriques de l’accueil'), `<textarea class="input mono" id="homeRows" rows="7" spellcheck="false">${esc(rowsText)}</textarea>
        <p class="sg-hint">${tr('Une rubrique par ligne : {format}, ou un lien de playlist YouTube.', { format: `<b>${tr('Titre | ce qu’il faut chercher')}</b>` })}</p>
        <div class="sg-actions"><button class="btn" data-act="rows-refresh">${icon('refresh')}${tr('Actualiser l’accueil')}</button><button class="btn ghost" data-act="rows-default">${tr('Rétablir par défaut')}</button></div>`, 0);
  }
  if (id === 'library') {
    const folders = lib.folders.length
      ? `<div class="folders">${lib.folders.map((f) => `<div class="folder-row">${icon('folder')}<span title="${esc(f)}">${esc(f)}</span><button class="icon-btn xs" data-rmfolder="${esc(f)}" title="${tr('Retirer ce dossier')}">${icon('close')}</button></div>`).join('')}</div>`
      : `<div class="sg-empty">${icon('folder')}<span>${tr('Aucun dossier pour l’instant.')}</span></div>`;
    return group(tr('Imports'), row(tr('Playlists importées'), tr('Mode utilisé par défaut à l’import'), seg('importMode', { stream: tr('En ligne'), download: tr('Hors ligne') })), 0)
      + group(tr('Dossiers surveillés'), `${folders}<p class="sg-hint">${tr('Waver y détecte automatiquement les nouveaux fichiers.')}</p>
        <div class="sg-actions"><button class="btn" data-action="add-folder">${icon('plus')}${tr('Ajouter un dossier')}</button>${lib.folders.length ? `<button class="btn ghost" data-act="rescan">${icon('refresh')}${tr('Réanalyser')}</button>` : ''}</div>`, 1);
  }
  if (id === 'sound') {
    return group('', `<button class="sg-link" data-goto="sound"><span class="sg-link-ic">${ico('sliders')}</span>
        <span><b>${tr('Lecture et qualité sonore')}</b><small>${tr('Transitions, traitement du son, qualité du streaming et sortie audio')}</small></span>${icon('chevR') || ''}</button>`, 0);
  }
  if (id === 'discord') {
    return group('', `<div class="dc-head"><span class="dc-logo">${ico('discord')}</span><div><b>${tr('Présence Discord')}</b><small>${tr('Ton profil affiche ce que tu écoutes, avec la pochette et le temps.')}</small></div></div>
        <div class="dc-status" id="dcStatus">${statusHtml()}</div>`, 0)
      + group(tr('Compte Discord'), `<p class="sg-hint dc-t-hint">${tr('Plusieurs Discord ouverts (Discord, PTB, Canary, Vesktop…) ? Choisis celui où tes amis verront ce que tu écoutes.')}</p>
          <div class="dc-targets" id="dcTargets" role="radiogroup" aria-label="${tr('Compte Discord')}">${targetsHtml()}</div>
          <div class="sg-actions"><button class="btn ghost" data-act="dc-scan">${icon('refresh')}${tr('Actualiser')}</button></div>`, 1)
      + group(tr('Aperçu sur ton profil'), `<div class="dc-preview" id="dcPreview"></div>`, 1)
      + group(tr('Affichage'), row(tr('Type d’activité'), tr('Le verbe affiché sur ton profil'), seg('discordType', { listening: tr('Écoute'), playing: tr('Joue à') }))
        + row(tr('Texte du statut'), tr('À côté de ton nom, dans la liste des membres'), seg('discordStatus', { title: tr('Titre'), artist: tr('Artiste'), name: 'Waver' })), 2)
      + group(tr('Informations sur la musique'),
        row(tr('Titre et artiste sur une seule ligne'), '« In the End – Linkin Park »', sw('discordOneLine', tr('Titre et artiste sur une seule ligne')))
        + row(tr('Artiste et album sur une seule ligne'), '« Linkin Park – Hybrid Theory »', sw('discordArtistAlbum', tr('Artiste et album sur une seule ligne')))
        + row(tr('Inverser le titre et l’artiste'), tr('L’artiste en premier'), sw('discordSwap', tr('Inverser le titre et l’artiste')))
        + row(tr('« par » devant l’artiste'), tr('« par Linkin Park »'), sw('discordBy', tr('par devant l’artiste')))
        + row(tr('« sur » devant l’album'), tr('« sur Hybrid Theory »'), sw('discordOnAlbum', tr('sur devant l’album')))
        + row(tr('Nom de l’album'), tr('Sous l’artiste'), sw('discordAlbum', tr('Nom de l’album')))
        + row(tr('Album si l’artiste manque'), tr('Le nom de l’album prend la place de l’artiste'), sw('discordAlbumNoArtist', tr('Album si l’artiste manque')))
        + row(tr('Progression'), tr('Barre de progression et temps'), sw('discordTime', tr('Progression')))
        + row(tr('Ne rien dire du morceau'), tr('Seulement « Écoute Waver », sans titre ni pochette'), sw('discordHideInfo', tr('Ne rien dire du morceau'))), 3)
      + group(tr('Média en pause'),
        row(tr('Rester visible en pause'), tr('Sinon la présence disparaît dès que la musique s’arrête'), sw('discordPaused', tr('Rester visible en pause')))
        + `<div class="dc-sub${s.get('discordPaused') ? '' : ' off'}" id="dcPauseOpts">`
        + row(tr('Icône de pause'), tr('Dans la petite bulle, à la place de « En pause »'), sw('discordPauseIcon', tr('Icône de pause')))
        + row(tr('Figer la barre de progression'), tr('Elle reste où tu t’es arrêté'), sw('discordFreeze', tr('Figer la barre de progression')))
        + row(tr('Temps depuis la pause'), tr('Remplace la barre : « 02:14 écoulées »'), sw('discordPausedFor', tr('Temps depuis la pause')))
        + '</div>', 4)
      + group(tr('Images'),
        row(tr('Pochette'), tr('La pochette du titre en grand'), sw('discordCover', tr('Pochette')))
        + row(tr('Petite bulle'), tr('En bas à droite de la pochette'), seg('discordSmall', { logo: 'Waver', artist: tr('Artiste'), state: tr('Lecture'), note: tr('Note'), cd: 'CD', none: tr('Aucune') }))
        + row(tr('Pochette manquante'), tr('Fichiers de ton PC, titres sans pochette'), seg('discordFallback', { logo: 'Waver', note: tr('Note'), cd: 'CD', none: tr('Aucune') }))
        + `<p class="sg-hint" id="dcImagesNote">${imagesNote()}</p>
          <div class="sg-actions" id="dcImagesActs"${imagesOk() ? ' hidden' : ''}><button class="btn ghost" data-act="dc-images">${icon('folder')}${tr('Ouvrir le dossier des images')}</button><button class="btn ghost" data-act="dc-portal">${icon('link')}${tr('Ouvrir le Developer Portal')}</button></div>`, 5)
      + group(tr('Boutons'),
        row(tr('Site de Waver'), 'tryrain.fun', dcButton('discordBtnSite', 'Download Waver', tr('Site de Waver')))
        + row(tr('Serveur Discord de Waver'), 'discord.gg/waver', dcButton('discordBtnCommunity', 'Join the Community', tr('Serveur Discord de Waver')))
        + `<p class="sg-hint">${tr('Choisis les boutons affichés sous la carte (au moins un) et leur texte (32 caractères au plus). Vide : le texte de Waver. Les liens ne changent pas.')}</p>`, 6)
      + group(tr('Partage'), row(tr('Fichiers de ton PC'), tr('Montrer leur titre. Sinon, seulement « Écoute Waver »'), sw('discordLocal', tr('Fichiers de ton PC'))), 7)
      + group(tr('Réglages par défaut'), row(tr('Rétablir la carte de départ'), tr('Titre – Artiste sur une ligne, l’album dessous, la photo de l’artiste et la progression. Le compte Discord choisi est gardé.'),
        `<button class="btn ghost" data-act="dc-default">${tr('Rétablir par défaut')}</button>`), 8);
  }
  if (id === 'keys') {
    return group('', `<div class="shortcuts">${SHORTCUTS.map(([keys, label]) => `<div><span>${label}</span><span>${keys.map((k) => `<kbd>${k}</kbd>`).join('')}</span></div>`).join('')}</div>`, 0);
  }
  return group('', `<div class="about">${waverMark({ size: 44, tile: true })}<div><b>Waver</b><small id="appVersion" class="num">${appInfo ? tr('Version {v} · Electron {e}', { v: esc(appInfo.version), e: esc(appInfo.electron) }) : '&nbsp;'}</small></div></div>`, 0)
    + group(tr('Mises à jour'), `<div id="updBox">${updateHtml()}</div><button class="text-btn" data-whats-new>${tr('Voir les nouveautés de cette version')}</button>`, 1)
    + group(tr('Tes données'), row(tr('Sauvegarder mes données'), tr('Bibliothèque, playlists, coups de cœur, historique, réglages et logos, dans un seul fichier. Les fichiers de musique n’y sont pas.'),
      `<button class="btn" data-act="backup">${tr('Sauvegarder')}</button>`)
      + row(tr('Restaurer une sauvegarde'), tr('Remplace tes données actuelles, après en avoir fait une copie, puis redémarre Waver.'),
      `<button class="btn ghost" data-act="restore">${tr('Restaurer')}</button>`), 2)
    + group(tr('Réinitialiser'), row(tr('Tout remettre par défaut'), tr('Apparence et accueil. Playlists, bibliothèque, son et Discord ne sont pas touchés.'),
      `<button class="btn danger-soft" data-act="reset">${tr('Réinitialiser')}</button>`), 2);
}

// Sauvegarde / restauration (main/backup.js) : les réglages de l'interface (localStorage « waver:* ») partent avec
const localDump = () => {
  const o = {};
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith('waver:')) o[k] = localStorage.getItem(k); }
  return o;
};
async function runBackup(act) {
  const api = ctx.api.data;
  if (!api) return;
  ctx.player.saveSession?.();
  if (act === 'backup') {
    const r = await api.backup(localDump());
    if (r?.ok) toast(tr('Sauvegarde enregistrée ({n} Mo)', { n: Math.max(0.1, r.size / 1048576).toLocaleString(locale(), { maximumFractionDigits: 1 }) }), { icon: 'check' });
    else if (!r?.canceled) toast(r?.error || tr('Sauvegarde impossible'), { icon: 'warning' });
    return;
  }
  const yes = await confirmBox({
    title: tr('Restaurer une sauvegarde ?'),
    body: tr('Tes données actuelles seront remplacées par celles de la sauvegarde. Une copie de tes données actuelles est faite d’abord, puis Waver redémarre.'),
    ok: tr('Choisir le fichier…'), danger: true,
  });
  if (!yes) return;
  const r = await api.restore(localDump());
  if (r?.ok) toast(tr('Sauvegarde vérifiée : Waver redémarre pour la restaurer'), { icon: 'check' });
  else if (!r?.canceled) toast(r?.error || tr('Restauration impossible'), { icon: 'warning' });
}

// État des mises à jour automatiques (src/main/updater.js)
function updateHtml() {
  const u = ctx.updater?.state();
  const st = u?.status || 'idle';
  const v = u?.available?.version || '';
  const pct = Math.round((u?.progress || 0) * 100);
  const text = {
    off: tr('Pas d’adresse de mise à jour dans cette version de Waver'),
    portable: tr('Version portable : les mises à jour automatiques concernent Waver installé avec Waver-Setup.exe'),
    idle: tr('Waver vérifie tout seul, en arrière-plan'),
    checking: tr('Recherche d’une nouvelle version…'),
    latest: tr('Waver est à jour'),
    downloading: tr('Téléchargement de Waver {v} : {n} %', { v, n: pct }),
    ready: tr('Waver {v} est prête : elle s’installera à la fermeture', { v }),
    installing: tr('Installation…'),
    error: tr('Vérification impossible pour l’instant'),
  }[st] || '';
  const btn = st === 'ready'
    ? `<button class="btn primary" data-act="upd-install">${tr('Redémarrer et mettre à jour')}</button>`
    : `<button class="btn" data-act="upd-check"${['checking', 'downloading', 'installing', 'off', 'portable'].includes(st) ? ' disabled' : ''}>${icon('refresh')}${tr('Rechercher')}</button>`;
  return row(tr('Mises à jour automatiques'), esc(text), btn)
    + (st === 'downloading' ? `<div class="upd-bar"><i style="width:${pct}%"></i></div>` : '');
}

function sheetHtml() {
  const nav = Object.entries(PANES).map(([k, p]) => `<button data-pane="${k}">${ico(p.icon)}<span>${p.name}</span></button>`).join('');
  return `<div class="ss">
      <aside class="ss-nav"><div class="ss-title">${tr('Réglages')}</div><nav><span class="ss-ind"></span>${nav}</nav>
        <div class="ss-ver">${waverMark({ size: 18, tile: true })}<span>Waver</span></div></aside>
      <section class="ss-body">
        <header class="ss-head"><div><h2></h2><p></p></div><button class="icon-btn ss-close" data-act="close" aria-label="${tr('Fermer')}">${icon('close')}</button></header>
        <div class="ss-scroll"></div>
      </section></div>`;
}
// la fenêtre des réglages, posée invisible après le démarrage (core/warm.js)
export function warmSettings() {
  const el = document.createElement('div');
  el.className = 'modal open warm';
  el.inert = true;
  el.innerHTML = `<div class="modal-card sheet">${sheetHtml()}</div>`;
  el.querySelector('.ss-scroll').innerHTML = `<div class="ss-pane">${paneHtml('general')}</div>`;
  el.querySelector('.ss-nav [data-pane]').classList.add('on');
  document.body.append(el);
  return () => el.remove();
}

export function openSettings(pane = lastPane) {
  const card = openModal(sheetHtml(), { cls: 'sheet', onClose: () => cleanup() });
  document.querySelector('.nav-item[data-route="settings"]')?.classList.add('active');

  const s = ctx.settings;
  const show = (id, animate = true) => {
    lastPane = PANES[id] ? id : 'general';
    const P = PANES[lastPane];
    card.querySelectorAll('.ss-nav [data-pane]').forEach((b) => b.classList.toggle('on', b.dataset.pane === lastPane));
    moveInd(animate);
    const head = card.querySelector('.ss-head');
    head.querySelector('h2').textContent = P.name;
    head.querySelector('p').textContent = P.sub;
    const sc = card.querySelector('.ss-scroll');
    sc.innerHTML = `<div class="ss-pane${animate && !s.get('reduceMotion') ? ' in' : ''}">${paneHtml(lastPane)}</div>`;
    sc.scrollTop = 0;
    if (animate && !s.get('reduceMotion')) { head.classList.remove('in'); void head.offsetWidth; head.classList.add('in'); }
    sc.querySelectorAll('.seg').forEach((g) => placeSeg(g, true));
    if (lastPane === 'discord') { refreshDiscord(); scanDiscords(); }
    if (lastPane === 'general') refreshStartup();
    if (lastPane === 'taste') mountTastes(sc);
  };
  // « Tes goûts » : enregistrés à chaque changement ; les recommandations se refont en tâche de fond
  function mountTastes(sc) {
    const box = (k) => sc.querySelector(`[data-taste="${k}"]`);
    let count = -1;
    const levels = () => {
      if (picker.genres === count) return;
      count = picker.genres;
      sc.querySelector('[data-levels]').hidden = count < 2;
      picker.mountLevels(box('levels'));
      box('levels').querySelectorAll('.seg').forEach((g) => placeSeg(g, true));
    };
    const picker = createTastePicker({ api: ctx.api, genres: taste.data.genres, artists: taste.data.artists, suggestions: 18,
      onChange: (v) => { taste.set(v); levels(); box('levels').querySelectorAll('.seg').forEach((g) => placeSeg(g)); } });
    picker.mountGenres(box('genres')); levels(); picker.mountArtists(box('artists'));
  }
  // « Lancer Waver au démarrage » : l'état réel (registre de Windows), relu à chaque ouverture du volet
  const paintStartup = (st) => {
    const rowEl = card.querySelector('#startupRow'), su = card.querySelector('#startupSw');
    if (!rowEl || !su) return;
    if (!st?.supported) { rowEl.remove(); return; }
    su.disabled = false;
    su.classList.toggle('on', !!st.on);
    su.setAttribute('aria-checked', String(!!st.on));
  };
  const refreshStartup = () => ctx.api.app.startup?.().then(paintStartup, () => paintStartup(null));
  const moveInd = (animate) => {
    const ind = card.querySelector('.ss-ind'), on = card.querySelector('.ss-nav [data-pane].on');
    if (!ind || !on) return;
    ind.classList.toggle('still', !animate);
    ind.style.transform = `translateY(${on.offsetTop}px)`;
    ind.style.height = `${on.offsetHeight}px`;
  };
  // pastille qui glisse sous l'option choisie des sélecteurs
  const placeSeg = (g, still) => {
    let ind = g.querySelector(':scope > .seg-ind');
    if (!ind) { g.classList.add('has-ind'); g.insertAdjacentHTML('afterbegin', '<span class="seg-ind"></span>'); ind = g.firstElementChild; }
    const on = g.querySelector(':scope > button.on');
    ind.classList.toggle('still', !!still);
    ind.style.opacity = on ? '1' : '0';
    if (!on) return;
    Object.assign(ind.style, { width: `${on.offsetWidth}px`, height: `${on.offsetHeight}px`, top: `${on.offsetTop}px`, transform: `translateX(${on.offsetLeft}px)` });
    if (still) requestAnimationFrame(() => ind.classList.remove('still'));
  };

  card.onclick = async (e) => {
    const pb = e.target.closest('[data-pane]');
    if (pb) { if (pb.dataset.pane !== lastPane) show(pb.dataset.pane); return; }
    const su = e.target.closest('#startupSw');
    if (su) {
      su.disabled = true;
      const st = await ctx.api.app.setStartup(!su.classList.contains('on'));
      paintStartup(st);
      toast(st.on ? tr('Waver se lancera au démarrage') : tr('Waver ne se lancera plus au démarrage'), { icon: 'check' });
      return;
    }
    const dataAct = e.target.closest('[data-act="backup"], [data-act="restore"]')?.dataset.act;
    if (dataAct) { runBackup(dataAct); return; }
    if (e.target.closest('[data-whats-new]')) { import('../shell/whats-new.js').then((m) => m.showWhatsNew({ all: true })); return; }
    const t = e.target.closest('[data-toggle]');
    // dernier bouton de la carte Discord : il reste allumé
    const other = { discordBtnSite: 'discordBtnCommunity', discordBtnCommunity: 'discordBtnSite' }[t?.dataset.toggle];
    if (other && s.get(t.dataset.toggle) && !s.get(other)) { toast(tr('Garde au moins un bouton sur ta carte'), { icon: 'info' }); return; }
    if (t) { const k = t.dataset.toggle; s.set(k, !s.get(k)); t.classList.toggle('on', s.get(k)); t.setAttribute('aria-checked', s.get(k)); return; }
    const sg = e.target.closest('[data-set]');
    if (sg) {
      s.set(sg.dataset.set, sg.dataset.val);
      sg.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === sg));
      requestAnimationFrame(() => placeSeg(sg.parentElement));
      return;
    }
    const th = e.target.closest('[data-theme-pick]');
    if (th) { s.set('theme', th.dataset.themePick); markTheme(card, s.get('theme')); return; }
    const lg = e.target.closest('[data-lang-pick]');
    if (lg) { if (lg.dataset.langPick !== getLang()) switchLang(lg.dataset.langPick); return; }
    const dt = e.target.closest('[data-dc-target]');
    if (dt) {
      // le nom d'abord : le changement de compte (qui relance la connexion) le trouve déjà à jour
      s.set('discordTargetName', dt.dataset.dcTarget ? dt.dataset.name || '' : '');
      s.set('discordTarget', dt.dataset.dcTarget);
      paintTargets();
      return;
    }
    const go = e.target.closest('[data-goto]');
    if (go) { closeModal(); ctx.router.go(go.dataset.goto); return; }
    if (e.target.closest('[data-action="add-folder"]')) { closeModal(); return; } // l'ajout est géré par l'action globale
    const rm = e.target.closest('[data-rmfolder]');
    if (rm) { ctx.lib.setSnapshot(await ctx.api.library.removeFolder(rm.dataset.rmfolder)); show('library', false); return; }
    const actEl = e.target.closest('[data-act]'), act = actEl?.dataset.act;
    if (!act && e.target.closest('#wallPrev')) { const c = await ctx.api.wallpaper.pick(); if (c) setWall(c); return; }
    if (act === 'close') closeModal();
    else if (act === 'wall-pick') { const c = await ctx.api.wallpaper.pick(); if (c) setWall(c); }
    else if (act === 'avatar-pick') { const c = await ctx.api.covers.pick(); if (c) { s.set('avatar', c); show('general', false); toast(tr('Photo de profil mise à jour'), { icon: 'check' }); } }
    else if (act === 'avatar-clear') { s.set('avatar', ''); show('general', false); toast(tr('Photo de profil retirée')); }
    else if (act === 'wall-clear') { s.set('wall', ''); show('look', false); toast(tr('Fond d’écran retiré')); }
    else if (act === 'rescan') { ctx.actions.setStatus(tr('Analyse…')); ctx.lib.setSnapshot(await ctx.api.library.rescan()); ctx.actions.setStatus(''); toast(tr('Bibliothèque à jour'), { icon: 'check' }); show('library', false); }
    else if (act === 'rows-default') { s.set('homeRows', defaultRows()); show('home', false); toast(tr('Rubriques par défaut')); }
    else if (act === 'mini-open') { closeModal(); window.waver?.mini?.toggle(); }
    else if (act === 'onboarding') { s.set('onboarded', false); location.reload(); }
    else if (act === 'rows-refresh') { closeModal(); ctx.actions.refreshHome(); }
    else if (act === 'dc-images') ctx.api.discord.openImages();
    else if (act === 'dc-portal') ctx.api.discord.openPortal();
    else if (act === 'dc-scan') scanDiscords(true);
    else if (act === 'dc-default') { s.resetDiscord(); show('discord', false); toast(tr('Présence Discord remise par défaut'), { icon: 'check' }); }
    else if (act === 'upd-check') { actEl.disabled = true; await ctx.updater?.check(); }
    else if (act === 'upd-install') { actEl.disabled = true; actEl.textContent = tr('Redémarrage…'); await ctx.updater?.install(); }
    else if (act === 'reset') {
      // confirmation dans le bouton (une 2e fenêtre remplacerait celle-ci)
      if (!actEl.classList.contains('confirm')) { actEl.classList.add('confirm'); actEl.textContent = tr('Confirmer ?'); setTimeout(() => { if (actEl.isConnected) { actEl.classList.remove('confirm'); actEl.textContent = tr('Réinitialiser'); } }, 3000); return; }
      s.reset(); ctx.router.refresh(); show('about', false); toast(tr('Réglages remis par défaut'), { icon: 'check' });
    }
  };
  card.onchange = (e) => {
    if (e.target.id === 'homeRows') { s.set('homeRows', parseRows(e.target.value)); toast(tr('Rubriques enregistrées')); }
    const lb = e.target.dataset.dcLabel;
    if (lb) { e.target.value = e.target.value.replace(/\s+/g, ' ').trim(); s.set(lb, e.target.value); }
    if (e.target.id === 'pseudoInput') {
      const v = e.target.value.replace(/\s+/g, ' ').trim().slice(0, 24);
      e.target.value = v;
      if (v !== (s.get('pseudo') || '')) { s.set('pseudo', v); if (ctx.router.is('home')) ctx.router.refresh(); toast(v ? tr('Salut, {name}', { name: v }) : tr('Pseudo retiré'), { icon: 'check' }); }
    }
  };
  card.oninput = (e) => {
    const k = e.target.dataset.range;
    if (!k) return;
    const v = parseFloat(e.target.value);
    s.set(k, v);
    e.target.style.setProperty('--p', (v - e.target.min) / (e.target.max - e.target.min));
    e.target.nextElementSibling.textContent = `${v}${UNITS[k] || ''}`;
    const pv = card.querySelector('.lyr-prev .act'); if (pv && k === 'lyricsSize') pv.style.fontSize = `${Math.min(v, 44)}px`;
  };

  // la partie Discord suit les réglages, la connexion et la lecture
  let dcSeq = 0, scanSeq = 0;
  // liste des comptes : redessinée seulement quand elle change (garde le focus clavier pendant la lecture)
  const paintTargets = () => {
    const el = card.querySelector('#dcTargets'), html = targetsHtml();
    if (el && el._html !== html) { el.innerHTML = html; el._html = html; }
  };
  // Discord ouverts sur le PC ; fresh : on repart d'une liste vide (bouton « Actualiser »)
  const scanDiscords = async (fresh = false) => {
    if (!ctx.api.discord?.scan) return;
    const my = ++scanSeq;
    if (fresh || !dcFound) { dcFound = null; paintTargets(); }
    let list = [];
    try { list = await ctx.api.discord.scan(); } catch { /* aucun Discord */ }
    if (my !== scanSeq || !card.isConnected) return;
    dcFound = Array.isArray(list) ? list : [];
    // nom du compte choisi tenu à jour : il reste affiché quand son Discord est fermé
    const cur = s.get('discordTarget'), hit = cur && dcFound.find((d) => d.user?.id === cur);
    if (hit) s.set('discordTargetName', hit.user.name || hit.user.username || '');
    paintTargets();
  };
  const refreshDiscord = async () => {
    const st = card.querySelector('#dcStatus'), pv = card.querySelector('#dcPreview');
    if (st) st.innerHTML = statusHtml();
    paintTargets();
    card.querySelector('#dcPauseOpts')?.classList.toggle('off', !s.get('discordPaused'));
    card.querySelectorAll('[data-dc-label]').forEach((el) => { el.disabled = !s.get(el.dataset.dcLabel.replace(/Text$/, '')); });
    if (!pv) return;
    const my = ++dcSeq, html = await previewHtml();
    if (my !== dcSeq || !pv.isConnected) return; // un aperçu plus récent est en route
    pv.innerHTML = html;
    const note = card.querySelector('#dcImagesNote');
    if (note) note.innerHTML = imagesNote();
    card.querySelector('#dcImagesActs')?.toggleAttribute('hidden', imagesOk());
  };
  const offs = [
    ctx.updater?.onChange(() => { const b = card.querySelector('#updBox'); if (b) b.innerHTML = updateHtml(); }),
    s.on('change', (k) => { if (k.startsWith('discord')) refreshDiscord(); }),
    ctx.discord?.onStatus(refreshDiscord),
    // un Discord ouvert depuis la dernière recherche : la liste le rattrape
    ctx.discord?.onStatus((st) => {
      if (lastPane === 'discord' && st?.status === 'connected' && dcFound && !dcFound.some((d) => d.user?.id === st.user?.id)) scanDiscords();
    }),
    ctx.player.on('track', refreshDiscord), ctx.player.on('state', refreshDiscord),
  ];
  let tick = 0;
  offs.push(ctx.player.on('time', () => {
    const bar = card.querySelector('.dc-bar i'), now = card.querySelector('.dc-time span');
    if (!bar || ++tick % 4) return;
    const d = ctx.player.duration, t = Math.min(ctx.player.time, d);
    bar.style.width = `${(t / d) * 100}%`; now.textContent = fmtTime(t);
  }));
  const setWall = (c) => { s.set('wall', c); show('look', false); toast(tr('Fond d’écran appliqué'), { icon: 'check' }); };
  // glisser une image sur l'aperçu du fond d'écran
  card.addEventListener('dragover', (e) => { const p = e.target.closest('#wallPrev'); if (!p) return; e.preventDefault(); e.stopPropagation(); p.classList.add('drag'); });
  card.addEventListener('dragleave', (e) => e.target.closest('#wallPrev')?.classList.remove('drag'));
  card.addEventListener('drop', async (e) => {
    const p = e.target.closest('#wallPrev'); if (!p) return;
    e.preventDefault(); e.stopPropagation(); p.classList.remove('drag');
    const f = e.dataTransfer.files?.[0], file = f && ctx.api.pathForFile(f);
    const c = file ? await ctx.api.wallpaper.fromPath(file) : null;
    if (c) setWall(c); else toast(tr('Image illisible'));
  });
  const onResize = () => { moveInd(false); card.querySelectorAll('.seg.has-ind').forEach((g) => placeSeg(g, true)); };
  window.addEventListener('resize', onResize);
  function cleanup() {
    offs.forEach((f) => f?.());
    window.removeEventListener('resize', onResize);
    document.querySelector('.nav-item[data-route="settings"]')?.classList.remove('active');
  }

  (appInfo ? Promise.resolve(appInfo) : ctx.api.app.info()).then((i) => {
    appInfo = i;
    const el = card.querySelector('#appVersion');
    if (el) el.textContent = tr('Version {v} · Electron {e}', { v: i.version, e: i.electron });
  }).catch(() => {});

  show(PANES[pane] ? pane : 'general', false);
  requestAnimationFrame(() => onResize());
}

// Changer de langue : les rubriques de l'accueil restées par défaut suivent la langue, puis l'interface se recharge
// (tous les textes, y compris ceux calculés au chargement des modules, sont refaits dans la nouvelle langue).
function switchLang(id) {
  const s = ctx.settings;
  if (isDefaultRows(s.get('homeRows'))) s.set('homeRows', defaultRows(id));
  s.set('lang', id);
  ctx.player.saveSession?.();
  document.body.classList.add('lang-switch');
  setTimeout(() => location.reload(), 180);
}

// Ancienne page « Réglages » : ouvre la fenêtre et laisse la page précédente en place
export function renderSettings() { openSettings(); }
