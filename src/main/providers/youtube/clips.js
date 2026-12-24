// Clips d'un artiste : seulement ce que YouTube Music marque comme vidéo officielle (OMV). Les mises en ligne de fans,
// les montages et les copies (UGC) sont écartés, comme les vidéos qui ne sont qu'une image fixe avec le son.
import { sameName } from './clean-meta.js';

const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// mentions qui ne disent rien de plus qu'« officiel » : retirées du titre
const NOISE = /\s*[([](?:official|offici[ae]l+e?|clip(?: officiel)?|music video|vid[ée]o(?: officielle| clip)?|hd|hq|4k|uhd|explicit|lyrics?|paroles|visuali[sz]er)(?:\s+(?:music|video|vid[ée]o|clip|version|hd|4k|lyrics?|visuali[sz]er))*[)\]]/gi;
const TAIL = /\s*(?:\||[-–—])\s*(?:official(?: music)? video|clip officiel|music video)\s*$/i;
// pas un clip : son seul, extrait, bande-annonce, album entier
const NOT_CLIP = /[([|\-–—]\s*(?:official |pseudo )?audio(?: only| officiel)?\s*[)\]]?\s*$|\b(?:teaser|trailer|snippet|crossfade|full album|album complet|pre-?order)\b|クロスフェード/i;
const LYRIC = /\blyrics?\b|\bparoles\b|リリック/i, VISUAL = /visuali[sz]er/i;

/** vidéos brutes ({ id, title, artist, plays, duration, kind }) → clips : { id, title, artist, views, duration, type } ; type : '' | 'lyrics' | 'visualizer' */
export function pickClips(list, name) {
  const ids = new Set(), titles = new Set(), out = [];
  for (const v of list || []) {
    if (v.kind !== 'OMV' || ids.has(v.id) || NOT_CLIP.test(v.title)) continue;
    const type = VISUAL.test(v.title) ? 'visualizer' : LYRIC.test(v.title) ? 'lyrics' : '';
    let title = String(v.title).replace(NOISE, '').replace(TAIL, '').replace(/\s{2,}/g, ' ').trim();
    // « Sia - Chandelier » : le nom est déjà écrit dessous
    const m = /^(.{1,80}?)\s+[-–—]\s+(.+)$/.exec(title);
    if (m && (sameName(m[1], name) || sameName(m[1], v.artist))) title = m[2].trim();
    // deux mises en ligne officielles du même clip : la première (la plus vue) suffit
    const key = `${plain(title)}|${type}`;
    if (!title || titles.has(key)) continue;
    ids.add(v.id); titles.add(key);
    out.push({ id: v.id, title, artist: v.artist || name, views: v.plays || '', duration: v.duration || 0, type });
  }
  return out;
}
