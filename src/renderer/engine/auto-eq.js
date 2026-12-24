// EQ automatique : le style d'un morceau → une courbe d'égaliseur faite pour lui.
// Le style vient, dans l'ordre :
//   1. des mots du titre qui ne trompent pas (lo-fi, slowed + reverb, drill, phonk, acoustique…) ;
//   2. du genre écrit dans le fichier (tags ID3, Vorbis, MP4) ;
//   3. du genre donné par le catalogue en ligne (processus principal : main/providers/genres.js) ;
//   4. sinon, égaliseur à plat.
// Les courbes sont douces (+4 dB au plus, des creux de 1,5 dB) : elles corrigent ce qu'un style demande en
// général (le grave d'un rap, la voix d'une chanson, l'air d'un morceau électro) sans refaire le mix.
// 10 bandes, dans l'ordre de EQ_BANDS : 32, 64, 125, 250, 500, 1k, 2k, 4k, 8k, 16k Hz.

export const AUTO_CURVES = {
  neutral: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  // un grave plein sous le kick et la basse, des bas-médiums allégés, la voix et les cymbales dégagées
  rap: [3, 3, 1.5, 0, -1, -0.5, 0.5, 1.5, 1.5, 1.5],
  // la 808 qui descend très bas, plus d'air pour les charleys rapides
  trap: [4, 3.5, 1, -0.5, -1.5, -0.5, 0.5, 1.5, 2, 2],
  // un grave rond et chaud, une voix douce, un aigu soyeux
  rnb: [2.5, 3, 2, 0.5, -0.5, -0.5, 0.5, 1, 1.5, 1.5],
  // un léger « sourire » : un peu de corps, de la présence et de l'éclat
  pop: [1, 1.5, 0.5, -0.5, -0.5, 0.5, 1, 1.5, 1.5, 2],
  // le kick et la sub-basse en avant, des synthés qui brillent
  electro: [4, 3, 0.5, -0.5, -1.5, -0.5, 0.5, 1.5, 2.5, 3],
  // des guitares qui mordent (2–4 kHz), une batterie qui frappe, moins de boue vers 500 Hz
  rock: [2.5, 2, 0.5, -0.5, -1, 0, 1.5, 2, 2, 1.5],
  // le même esprit, plus serré : moins de bas-médium, l'attaque des guitares et de la grosse caisse
  metal: [2.5, 2, 0, -1, -1.5, -0.5, 1, 2, 2, 1],
  // afrobeats, reggaeton, dancehall : les percussions et la basse qui font danser
  afro: [3, 3, 1.5, 0, -0.5, 0, 0.5, 1, 1.5, 2],
  // jazz et blues : presque neutre, un peu de chaleur et d'air
  jazz: [1.5, 1, 0.5, 0, 0, 0, 0.5, 1, 1, 1],
  // classique, musiques de films et de jeux : la dynamique intacte, un peu d'ampleur et de brillance
  cinema: [1, 0.5, 0, 0, 0, 0, 0, 0.5, 1, 1.5],
  // guitare-voix, folk, country : le corps des cordes et la présence de la voix
  acoustic: [1, 1, 0.5, 0, 0, 0.5, 1, 1.5, 1.5, 1],
  // lo-fi, chill, ambient : chaud et doux, le souffle et les aigus durs adoucis
  chill: [2, 2, 1, 0.5, 0, -0.5, -0.5, -0.5, -1, -1],
  // voix parlée, chanson : les paroles devant, moins de grave
  vocal: [-1, -0.5, 0, 0.5, 1, 1.5, 1.5, 1, 0.5, 0],
};

// genre (texte libre : « Hip-Hop/Rap », « R&B/Soul », « French Pop »…) → style. L'ordre compte : « Alternative
// Rap » est du rap, « Pop/Rock » du rock, « Vocal Jazz » du jazz.
const GENRES = [
  ['chill', /lo-?fi|chill|ambient|downtempo|new age|relax|sleep|meditation|study/],
  ['trap', /drill|trap|phonk/],
  ['rap', /hip-?hop|\brap|grime/],
  ['rnb', /r&b|r ?n ?b|rhythm and blues|soul|funk|disco|motown/],
  ['afro', /afro|amapiano|latin|latino|reggaeton|urbano|reggae|dancehall|brazil|bachata|salsa|kompa|zouk|cumbia|baile|kizomba|coup[eé]-d[eé]cal[eé]|\bra[iï](?![a-z])|africa|africain/],
  ['metal', /metal|hardcore|deathcore/],
  ['rock', /rock|alternative|indie|punk|grunge|emo\b|shoegaze/],
  ['electro', /dance|electro|electronic|house|techno|trance|\bedm\b|dubstep|drum ?(&|and|n) ?bass|\bdnb\b|hardstyle|garage|club|synthwave/],
  ['jazz', /jazz|blues|swing|bossa/],
  ['cinema', /classical|classique|opera|op[eé]ra|orchestr|soundtrack|score|anime|video game|jeux? vid[eé]o|instrumental|cin[eé]ma|film|musical/],
  ['acoustic', /singer|songwriter|folk|country|acoustic|acoustique|americana|bluegrass/],
  ['vocal', /spoken|comedy|podcast|audiobook|livre audio|chanson|gospel|christian|cabaret/],
  ['pop', /pop|vari[eé]t[eé]|french|schlager|children|holiday|christmas|no[eë]l|world|kpop/],
];
export function styleFromGenre(genre) {
  const g = String(genre || '').toLowerCase();
  if (!g) return null;
  for (const [id, re] of GENRES) if (re.test(g)) return id;
  return null;
}

// mots du titre, de l'album ou de l'artiste qui disent le style mieux que le genre de l'artiste
// (« lofi » chez un artiste classé rap, une version acoustique d'un titre pop…)
const WORDS = [
  ['chill', /\blo-?fi\b|\bslowed\b|\breverb\b|\bchillhop\b|\bsleep music\b|\bstudy beats?\b/],
  ['trap', /\bdrill\b|\bphonk\b|\btrap\b|\btype beat\b/],
  ['acoustic', /\bacoustic\b|\bacoustique\b|\bunplugged\b|\bpiano version\b|\bversion piano\b|\bguitare[- ]voix\b/],
  ['electro', /\bnightcore\b|\bextended mix\b|\bclub mix\b|\boriginal mix\b/],
  ['cinema', /\bost\b|\bsoundtrack\b|\bbande originale\b|\boriginal score\b|\borchestral\b/],
  ['vocal', /\bpodcast\b|\binterview\b|\baudiobook\b|\blivre audio\b/],
];
export function styleFromWords(...texts) {
  const s = texts.filter(Boolean).join(' ').toLowerCase();
  if (!s) return null;
  for (const [id, re] of WORDS) if (re.test(s)) return id;
  return null;
}

// Style d'un titre. online : le genre donné par le catalogue en ligne ({ genre }), ou null.
// Renvoie { id, from: 'words' | 'tag' | 'catalog' | 'none', genre }
export function autoStyle(track, online = null) {
  if (!track) return { id: 'neutral', from: 'none', genre: '' };
  const words = styleFromWords(track.title, track.album, track.artist);
  if (words) return { id: words, from: 'words', genre: '' };
  const tag = styleFromGenre(track.genre);
  if (tag) return { id: tag, from: 'tag', genre: track.genre };
  const cat = styleFromGenre(online?.genre);
  if (cat) return { id: cat, from: 'catalog', genre: online.genre };
  return { id: 'neutral', from: 'none', genre: online?.genre || track.genre || '' };
}
