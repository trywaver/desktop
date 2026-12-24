// Nettoyage des titres YouTube : « Artiste - Titre (Official Video) » → { title: 'Titre', artist: 'Artiste' }.
const NOISE = /\s*[([](?:official|offici[ae]l+e?|clip|lyrics?|paroles|audio|video|vid[ée]o|visuali[sz]er|music video|hd|hq|4k|explicit|remastered \d{4})[^)\]]*[)\]]/gi;

export function cleanMeta(title, uploader) {
  const topic = /\s-\s*Topic$/i.test(uploader || '');
  let artist = String(uploader || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').replace(/\s*Official$/i, '').trim();
  let t = String(title || '').replace(NOISE, '')
    .replace(/\s*(?:\||\/\/|[-–—])\s*(?:lyrics?|paroles|lyric video|audio|official.*|clip.*|visuali[sz]er|hd|4k)\s*$/i, '')
    .replace(/\s{2,}/g, ' ').trim();
  if (!topic) {
    const m = t.match(/^(.+?)\s+[-–—|]\s+(.+)$/);
    if (m) { artist = m[1].trim(); t = m[2].trim(); }
  }
  return { title: t || String(title || ''), artist: artist || 'Artiste inconnu' };
}

const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const sameName = (a, b) => !!plain(a) && plain(a) === plain(b);

// Identifiant vidéo à partir d'une URL ou d'un id brut
export function youtubeId(s) {
  const str = String(s || '');
  if (/^[A-Za-z0-9_-]{11}$/.test(str)) return str;
  const m = str.match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

// Titres YouTube de Waver 1.x pas encore nettoyés (repérés par cleanV) : nettoyés une fois.
export function tidyLegacyTrack(t) {
  if (t.cleanV === 2) return false;
  t.cleanV = 2;
  const noisy = /official|lyrics?|paroles|\bvid[ée]o\b|\bclip\b|\baudio\b|visuali[sz]er|\|/i.test(t.title || '')
    || /\s-\s*Topic$|VEVO$/i.test(t.artist || '') || t.album === 'YouTube';
  if (noisy) Object.assign(t, cleanMeta(t.title, t.artist));
  if (!t.album || t.album === 'YouTube' || t.album === 'Singles') t.album = t.title;
  return true;
}
