// Paroles — lecture des formats réellement rencontrés, sortie normalisée en millisecondes.
//   LRC          [mm:ss.xx]ligne            (plusieurs heures par ligne possibles, [offset:±ms])
//   LRC enrichi  [mm:ss.xx]<mm:ss.xx>mot <mm:ss.xx>mot …
//   YRC NetEase  [débutMs,duréeMs](débutMs,duréeMs,0)mot(…)mot …   + lignes JSON {"t":…,"c":[…]} (crédits)
// Rien n'est inventé : une ligne sans minutage par mot reste une ligne.
import { ERR, LyricsError } from './types.js';

const LINE_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const WORD_TAG = /<(\d{1,3}):(\d{1,2}(?:\.\d{1,3})?)>/;
const toMs = (m, s, frac) => (Number(m) * 60 + Number(s)) * 1000 + (frac ? Math.round(Number('0.' + frac) * 1000) : 0);

// crédits glissés dans les paroles (« 作词 : X », « Producer: Y ») : ce ne sont pas des paroles
const CREDIT = /^\s*(?:作词|作詞|作曲|编曲|編曲|制作人|製作人|监制|監製|混音|母带|录音|錄音|和声|和聲|吉他|贝斯|鼓|键盘|弦乐|出品|发行|發行|企划|策划|统筹|OP|SP|producer|produced by|composer|composed by|lyricist|lyrics by|written by|writer|arranger|arranged by|mix(?:ed|ing)?(?: by)?|master(?:ed|ing)?(?: by)?|vocals? by|recorded by)\s*[:：]/i;
export const isCredit = (text) => CREDIT.test(text || '');

/**
 * LRC classique ou enrichi.
 * @returns {{ lines: import('./types.js').TimedLine[], untimed: string[] }}
 */
export function parseLrc(text) {
  if (typeof text !== 'string') throw new LyricsError(ERR.PARSING_ERROR, 'LRC : texte attendu');
  let offset = 0;
  const lines = [], untimed = [];
  for (const raw of text.split(/\r?\n/)) {
    const off = /^\[offset:\s*([+-]?\d+)\]/i.exec(raw);
    if (off) { offset = parseInt(off[1], 10); continue; }
    if (/^\[[a-z]+:.*\]\s*$/i.test(raw)) continue; // [ar:…] [ti:…] [by:…]
    const times = [];
    let m, last = 0;
    LINE_TAG.lastIndex = 0;
    while ((m = LINE_TAG.exec(raw)) && m.index === last) { times.push(toMs(m[1], m[2], m[3])); last = LINE_TAG.lastIndex; }
    const body = raw.slice(last);
    if (!times.length) { if (raw.trim() && !raw.trim().startsWith('{')) untimed.push(raw.trim()); continue; }
    // mots minutés (LRC enrichi) : seulement si la ligne a UNE heure et au moins deux balises de mot
    let words;
    const parts = body.split(new RegExp(WORD_TAG.source));
    if (times.length === 1 && parts.length > 4) {
      words = [];
      for (let k = 1; k < parts.length; k += 3) words.push({ timeMs: toMs(parts[k], parts[k + 1].split('.')[0], parts[k + 1].split('.')[1]), endMs: NaN, text: parts[k + 2] || '' });
      // un mot vide en fin de ligne = l'heure de fin du dernier mot
      for (let k = 0; k < words.length; k++) words[k].endMs = words[k + 1]?.timeMs ?? NaN;
      words = words.filter((w) => w.text !== '');
    }
    const content = body.replace(new RegExp(WORD_TAG.source, 'g'), '').trim();
    for (const t of times) lines.push({ timeMs: Math.max(0, t - offset), endMs: NaN, text: content, words: words?.map((w) => ({ ...w, timeMs: Math.max(0, w.timeMs - offset), endMs: w.endMs - offset })) });
  }
  return { lines: normalizeLines(lines), untimed };
}

/**
 * YRC de NetEase : minutage réel ligne ET mot (ou syllabe).
 * @returns {import('./types.js').TimedLine[]}
 */
export function parseYrc(text) {
  if (typeof text !== 'string') throw new LyricsError(ERR.PARSING_ERROR, 'YRC : texte attendu');
  const lines = [];
  for (const raw of text.split(/\r?\n/)) {
    const head = /^\[(\d+),(\d+)\]/.exec(raw);
    if (!head) continue; // lignes JSON de crédits, vides…
    const start = Number(head[1]), dur = Number(head[2]);
    const words = [];
    const body = raw.slice(head[0].length);
    // découpe sur les balises (début,durée,0) : le texte d'un mot peut lui-même contenir des parenthèses
    const parts = body.split(/\((\d+),(\d+),-?\d+\)/);
    for (let k = 1; k + 2 < parts.length + 1; k += 3) words.push({ timeMs: Number(parts[k]), endMs: Number(parts[k]) + Number(parts[k + 1]), text: parts[k + 2] ?? '' });
    const textOf = words.length ? words.map((w) => w.text).join('') : body;
    lines.push({ timeMs: start, endMs: start + dur, text: textOf.trim(), words: words.length ? words : undefined });
  }
  if (!lines.length && text.trim() && !text.trim().startsWith('{')) throw new LyricsError(ERR.UNSUPPORTED_FORMAT, 'YRC : aucune ligne reconnue');
  return normalizeLines(lines);
}

/**
 * Le mot à mot de NetEase colle parfois deux mots (« howto ») alors que ses paroles ligne par ligne sont bien écrites.
 * Pour les lignes qui ont exactement les mêmes lettres, les espaces manquants sont repris de la version ligne par ligne ;
 * ni les lettres ni le minutage ne changent.
 * @param {import('./types.js').TimedLine[]} lines  mot à mot
 * @param {import('./types.js').TimedLine[]} ref    ligne par ligne
 */
export function respace(lines, ref) {
  const key = (t) => t.replace(/\s+/g, ''), count = (t) => t.split(/\s+/).length;
  const known = new Map(ref.filter((l) => l.text).map((l) => [key(l.text), l.text]));
  for (const l of lines) {
    const good = l.words?.length ? known.get(key(l.text)) : null;
    if (!good || count(good) <= count(l.text)) continue;
    let at = 0; // position dans la ligne bien écrite
    const words = l.words.map((w) => {
      const n = key(w.text).length;
      let end = at, seen = 0;
      while (end < good.length && (seen < n || /\s/.test(good[end]))) { if (!/\s/.test(good[end])) seen++; end++; }
      const text = good.slice(at, end);
      at = end;
      return { ...w, text };
    });
    if (key(words.map((w) => w.text).join('')) === key(l.text)) { l.words = words; l.text = good; }
  }
  return lines;
}

/**
 * Remet les lignes en ordre et rend les intervalles valides : heures numériques, ordre chronologique,
 * fin ≥ début, fin manquante = début de la ligne suivante (plafonnée), chevauchements corrigés.
 */
export function normalizeLines(lines) {
  const out = lines
    .filter((l) => Number.isFinite(l.timeMs) && l.timeMs >= 0)
    .filter((l) => !isCredit(l.text))
    .sort((a, b) => a.timeMs - b.timeMs);
  for (let i = 0; i < out.length; i++) {
    const l = out[i], next = out[i + 1]?.timeMs;
    if (!Number.isFinite(l.endMs) || l.endMs <= l.timeMs) l.endMs = Math.min(next ?? l.timeMs + 6000, l.timeMs + 10000);
    // une ligne ne déborde pas sur la suivante (sauf deux lignes à la même heure : duo, traduction)
    if (next != null && next > l.timeMs && l.endMs > next) l.endMs = next;
    if (l.words?.length) {
      const ws = l.words.filter((w) => Number.isFinite(w.timeMs)).sort((a, b) => a.timeMs - b.timeMs);
      for (let k = 0; k < ws.length; k++) {
        const w = ws[k], nextW = ws[k + 1]?.timeMs;
        if (!Number.isFinite(w.endMs) || w.endMs < w.timeMs) w.endMs = nextW ?? l.endMs;
        if (nextW != null && w.endMs > nextW) w.endMs = nextW;
      }
      // le dernier mot peut finir après la ligne annoncée : la ligne s'étend alors jusqu'à lui
      if (ws.length) l.endMs = Math.max(l.endMs, ws[ws.length - 1].endMs);
      l.words = ws.length ? ws : undefined;
    }
  }
  return out;
}

const CJK = /[぀-ヿ㐀-鿿가-힯豈-﫿]/;

/** Niveau réellement présent dans les données. */
export function syncLevelOf(lines) {
  if (!lines?.length) return 'plain';
  const timed = lines.filter((l) => l.words?.length >= 1);
  if (timed.length >= Math.max(1, lines.filter((l) => l.text).length * 0.5)) {
    // syllabes : écriture CJK (un caractère = une syllabe) ou mots coupés en plusieurs balises
    let tokens = 0, split = 0, cjk = 0;
    for (const l of timed) for (let k = 0; k < l.words.length; k++) {
      const w = l.words[k].text, next = l.words[k + 1]?.text;
      tokens++;
      if (CJK.test(w)) cjk++;
      else if (next && /\p{L}$/u.test(w) && /^\p{L}/u.test(next)) split++;
    }
    return cjk / tokens > 0.5 || split / tokens > 0.15 ? 'syllable_level' : 'word_level';
  }
  return 'line_level';
}

const pad = (n, w = 2) => String(n).padStart(w, '0');
export const fmtTime = (ms) => { const t = Math.max(0, Math.round(ms)); return `${pad(Math.floor(t / 60000))}:${pad(Math.floor(t / 1000) % 60)}.${pad(t % 1000, 3)}`; };

/**
 * Lignes normalisées → LRC lu par l'interface de Waver : enrichi (mot à mot) quand les mots ont un vrai minutage,
 * avec une ligne vide quand la musique continue sans voix (≥ 4 s, d'après les vraies heures de fin).
 */
export function toLrc(lines) {
  const out = [];
  lines.forEach((l, i) => {
    if (l.words?.length) {
      const last = l.words[l.words.length - 1];
      out.push(`[${fmtTime(l.timeMs)}]` + l.words.map((w) => `<${fmtTime(w.timeMs)}>${w.text}`).join('') + `<${fmtTime(last.endMs)}>`);
    } else out.push(`[${fmtTime(l.timeMs)}]${l.text}`);
    const next = lines[i + 1];
    if (next && l.text && next.timeMs - l.endMs >= 4000) out.push(`[${fmtTime(l.endMs)}]`);
  });
  return out.join('\n');
}

/** Tous les mots minutés, à plat (champ `words` du résultat). */
export const flatWords = (lines) => lines.flatMap((l) => l.words || []).map((w) => ({ timeMs: w.timeMs, endMs: w.endMs, text: w.text }));
