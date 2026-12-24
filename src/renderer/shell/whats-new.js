// « Quoi de neuf » : les nouveautés de la version, affichées une fois après une mise à jour.
// Les notes vivent ici, avec le code : ajoute une entrée en tête de NOTES (id = date de la version, aaaa-mm-jj) avant
// de construire. Au démarrage, les entrées plus récentes que la dernière vue (réglage « whatsNewSeen ») s'affichent ;
// une première installation ne montre rien (boot.js marque le premier lancement), tout est simplement noté comme vu.
// Toujours consultables depuis Réglages → À propos.
import { ctx } from '../context.js';
import { esc } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { icon } from '../ui/icons.js';
import { openModal, closeModal } from '../ui/overlays.js';

// textes calculés à l'affichage (dans la langue de l'interface)
// (deux versions le même jour : suffixe b, c… — l'ordre des id reste celui des versions)
const NOTES = () => [
  {
    id: '2026-12-24b',
    items: [
      ['heart', tr('Rain devient Waver : nouveau nom, nouveau logo, et tu gardes tout.')],
      ['sparkle', tr('Waver est plus léger au repos et en pause : moins de processeur et de mémoire.')],
      ['check', tr('Si l’affichage plante, Waver le relance tout seul et la musique reprend.')],
    ],
  },
  {
    id: '2026-12-23',
    items: [
      ['heart', tr('Aimés mais oubliés : une playlist avec tes coups de cœur pas écoutés depuis un mois, sur l’accueil dès qu’il y en a cinq.')],
    ],
  },
  {
    id: '2026-12-22c',
    items: [
      ['list', tr('Playlists : fais-les glisser dans la barre de gauche pour les ranger dans l’ordre que tu veux.')],
      ['check', tr('Le mini-lecteur reste visible devant les applications en plein écran.')],
    ],
  },
  {
    id: '2026-12-22b',
    items: [
      ['check', tr('Moteur de l’application mis à jour, pour ta sécurité.')],
    ],
  },
  {
    id: '2026-12-22',
    items: [
      ['sparkle', tr('Pages plus légères en mémoire : les pochettes des cartes sont chargées à la bonne taille.')],
      ['check', tr('Radio d’un artiste : plus jamais deux titres du même artiste à la suite.')],
    ],
  },
  {
    id: '2026-12-21b',
    items: [
      ['waveform', tr('Statistiques d’écoute : tes artistes et tes titres de chaque semaine, à ouvrir depuis l’accueil ou l’historique.')],
      ['link', tr('Présence Discord : choisis les boutons affichés sous la carte, et leur texte. Dans Réglages, Discord.')],
      ['check', tr('Page Importer : la pochette d’une playlist importée ne couvre plus la page.')],
    ],
  },
  {
    id: '2026-12-20',
    items: [
      ['heart', tr('Tes goûts : choisis tes styles et tes artistes, Waver compose ses propres sélections avec, sur ton ordinateur.')],
      ['sparkle', tr('Nouvelles sélections : Les indispensables et la Radio d’un artiste, et les Hits par époque ou par ambiance. Chacune est une vraie playlist.')],
      ['user', tr('Pages d’artistes refaites : sorties populaires à filtrer, clips, concerts, et le bouton Suivre.')],
      ['expand', tr('Les clips se regardent dans Waver, en grand, avec leur liste.')],
      ['import', tr('Import de longues playlists, plus de 1 000 titres : en arrière-plan, repris après une coupure, avec la liste des titres manquants.')],
      ['check', tr('Coups de cœur : retirer ou remettre un titre ne coupe plus jamais la lecture.')],
    ],
  },
  {
    id: '2026-12-17',
    items: [
      ['share', tr('Partager : un album, une playlist, un artiste ou un titre devient un lien, qui s’ouvre dans Waver.')],
      ['palette', tr('Nouveau thème Waver : bleu nuit, aux couleurs du nouveau logo. Dans Réglages, Apparence.')],
      ['sparkle', tr('Ctrl+K : tout faire au clavier. Une page, un titre, une playlist, un thème, un réglage.')],
      ['lyrics', tr('Partage tes paroles préférées : choisis quelques lignes, Waver en fait une image.')],
      ['disc', tr('Page Son : choisis la transition entre les titres, sans blanc, en fondu ou en mix DJ.')],
      ['clock', tr('Bilan du mois : il s’ouvre après un mois d’écoute, avec une image à partager.')],
      ['monitor', tr('Plein écran : la barre des tâches disparaît quand Waver est agrandi. Un bouton et F11 pour changer.')],
      ['expand', tr('Plein écran : les paroles en très grand, et une nouvelle barre de lecture.')],
      ['lyrics', tr('Le bouton Paroles les masque : la pochette se place au centre. Touche L aussi.')],
      ['sparkle', tr('Paroles plus vivantes : les lignes glissent avec un vrai ressort, et les mots tenus s’illuminent lettre par lettre.')],
    ],
  },
  {
    id: '2026-12-16',
    items: [
      ['bars', tr('Titre en cours : un nouvel indicateur dans les listes, cinq barres qui suivent vraiment la musique.')],
      ['heart', tr('Explorer : les deux grandes affiches viennent de tes goûts, et de ce qu’écoutent les fans de tes artistes.')],
      ['sparkle', tr('Discord : le logo de Waver et ses symboles en blanc, sans fond.')],
    ],
  },
  {
    id: '2026-12-15',
    items: [
      ['sparkle', tr('Deux thèmes, noir et blanc. En noir, toute la bordure de la fenêtre est noire ; en blanc, la page ressort nettement sur son cadre.')],
      ['lyrics', tr('Paroles : à chaque changement de ligne, le texte glisse d’un seul mouvement fluide.')],
      ['import', tr('Nouvel écran de bienvenue, avec l’import d’une playlist dès le départ (à revoir dans Réglages → Général).')],
      ['check', tr('L’icône de Waver est de retour dans la barre des tâches, et elle y reste.')],
    ],
  },
  {
    id: '2026-12-13c',
    items: [
      ['drop', tr('Nouvelle bannière d’accueil : une vague de lumière floue, bleu nuit, qui ondule et s’accorde à chaque thème.')],
      ['sparkle', tr('Daily Mix : nouvelles pochettes, la photo de l’artiste en trame de points, une couleur par mix.')],
      ['check', tr('Survol des cartes plus doux : rien ne bouge, la carte s’éclaire et le bouton lecture apparaît sous la pochette.')],
    ],
  },
  {
    id: '2026-12-13b',
    items: [
      ['sparkle', tr('Waver cherche tout seul le logo d’un artiste quand tu ouvres sa page ou que tu l’écoutes, même s’il a des homonymes.')],
      ['check', tr('Sur cet ordinateur : tout sélectionner (Ctrl+A) puis tout retirer d’un coup (Suppr).')],
      ['sparkle', tr('Présence Discord : un titre rangé dans « Unknown Album » montre sa propre image, plus une pochette vide.')],
      ['check', tr('Waver se lance avec Windows, réduit, sans passer devant tes fenêtres (à couper dans Réglages → Général).')],
    ],
  },
  {
    id: '2026-12-13',
    items: [
      ['sparkle', tr('Logos d’artistes : Waver détecte, vérifie et enregistre le logo officiel d’un artiste, affiché à la place de son nom.')],
      ['download', tr('Sauvegarde et restauration de toutes tes données dans un seul fichier (Réglages → À propos).')],
    ],
  },
];
export const LATEST = NOTES()[0].id; // calculé : ajouter une entrée à NOTES suffit

function html(entries, version) {
  const list = entries.flatMap((e) => e.items)
    .map(([ic, text]) => `<li>${icon(ic) || icon('sparkle')}<span>${esc(text)}</span></li>`).join('');
  return `<div class="wn">
      <span class="wn-kicker">${esc(version ? tr('Waver {v}', { v: version }) : 'Waver')}</span>
      <h2>${tr('Quoi de neuf')}</h2>
      <ul class="wn-list">${list}</ul>
      <div class="modal-foot"><button class="btn primary" data-wn="ok">${tr('C’est parti')}</button></div>
    </div>`;
}

// all : tout montrer (depuis les Réglages) ; sinon seulement les nouveautés pas encore vues
export async function showWhatsNew({ all = false } = {}) {
  const notes = NOTES();
  const seen = ctx.settings.get('whatsNewSeen') || '';
  const fresh = all ? notes.slice(0, 3) : notes.filter((n) => n.id > seen).slice(0, 3);
  ctx.settings.set('whatsNewSeen', LATEST);
  if (!fresh.length) return false;
  let version = '';
  try { version = (await ctx.api.update?.state?.())?.version || ''; } catch { /* sans numéro */ }
  const card = openModal(html(fresh, version), { cls: 'wn-card' });
  card.onclick = (e) => { if (e.target.closest('[data-wn]')) closeModal(); };
  return true;
}

// au démarrage : rien après une première installation, les nouveautés après une mise à jour
export function initWhatsNew() {
  let first = false;
  try { first = sessionStorage.getItem('waver:first-run') === '1'; sessionStorage.removeItem('waver:first-run'); } catch { /* pas de stockage */ }
  if (first) { ctx.settings.set('whatsNewSeen', LATEST); return; }
  if ((ctx.settings.get('whatsNewSeen') || '') >= LATEST) return;
  setTimeout(() => { if (!document.querySelector('#modal.open')) showWhatsNew(); }, 1200); // une fois l'interface posée
}
