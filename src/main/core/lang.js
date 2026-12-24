// Langue de l'interface, côté processus principal : titres des boîtes de dialogue et langue des réponses de
// YouTube Music. L'interface l'envoie à son démarrage (window.waver.app.setLang) ; français par défaut.
const LANGS = ['fr', 'en', 'ru'];
let lang = 'fr';

export const getLang = () => lang;
export function setLang(l) { if (LANGS.includes(l)) lang = l; }

// noms donnés aux titres sans artiste, selon la langue de l'interface au moment où on les a vus
export const UNKNOWN_ARTIST = ['Artiste inconnu', 'Unknown artist', 'Неизвестный исполнитель'];

const TEXT = {
  'Ajouter un dossier de musique': { en: 'Add a music folder', ru: 'Добавить папку с музыкой' },
  'Choisir une image': { en: 'Choose an image', ru: 'Выбрать изображение' },
  'Choisir une image de fond': { en: 'Choose a background image', ru: 'Выбрать фоновое изображение' },
  'Choisir une liste de titres': { en: 'Choose a track list', ru: 'Выбрать список треков' },
  'Liste de titres': { en: 'Track list', ru: 'Список треков' },
  Images: { en: 'Images', ru: 'Изображения' },
  'Quitter Waver': { en: 'Quit Waver', ru: 'Выйти из Waver' },
  'Ferme Waver et arrête la musique': { en: 'Closes Waver and stops the music', ru: 'Закрывает Waver и останавливает музыку' },
  'Sauvegarde Waver': { en: 'Waver backup', ru: 'Резервная копия Waver' },
  'Enregistrer l’image': { en: 'Save image', ru: 'Сохранить изображение' },
  'Sauvegarder mes données': { en: 'Back up my data', ru: 'Сохранить мои данные' },
  'Restaurer une sauvegarde': { en: 'Restore a backup', ru: 'Восстановить из копии' },
};
export const mt = (s) => TEXT[s]?.[lang] || s;
