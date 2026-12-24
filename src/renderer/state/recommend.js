// Recommandations côté interface : « Pour toi », « À découvrir » et les Daily Mix, calculés par le processus principal
// (main/catalog/recommend-service.js). On garde la dernière version reçue ; le calcul du jour arrive par
// onUpdated, sans bloquer l'accueil.
import { Emitter } from '../core/emitter.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { genreName } from './genres.js';

// Titre d'une rubrique tirée des goûts (accueil, Explorer)
export const rowTitle = (r) => (!r ? '' : r.kind === 'because' ? (r.liked ? tr('Parce que tu aimes {artist}', { artist: r.artist }) : tr('Parce que tu écoutes {artist}', { artist: r.artist }))
  : tr('Nouveautés de tes artistes'));
// Raison d'une recommandation, en quelques mots (« Proche de Deftones ») ; '' si Waver n'en a pas gardé
export function whyText(id) {
  const w = recommend.data?.whys?.[id];
  if (!w) return '';
  if (w.own) return tr('Un de tes artistes');
  if (w.artist) return tr('Proche de {artist}', { artist: w.artist });
  if (w.back) return tr('Aimé, puis laissé de côté');
  const genre = genreName(w.genre);
  return !genre ? '' : w.near ? tr('Voisin de ton style : {genre}', { genre }) : tr('Ton style : {style}', { style: genre });
}

const isStream = (t) => !!t && (t.kind === 'stream' || t.stream);

class RecommendStore extends Emitter {
  data = null;
  #loading = null;

  load(force = false) {
    if (this.#loading && !force) return this.#loading;
    this.#loading = ctx.api.recommend.get(force)
      .then((d) => this.set(d))
      .catch(() => this.set(this.data || { picks: [], mixes: [], cold: false, failed: true }))
      .finally(() => { this.#loading = null; });
    return this.#loading;
  }
  get loading() { return !!this.#loading || !!this.data?.pending; }

  set(d) {
    if (!d) return;
    this.data = d;
    // titres de passage : lisibles et enregistrables sans être dans la bibliothèque
    ctx.lib.addTransient([...(d.picks || []), ...(d.discover || [])].filter(isStream));
    for (const m of d.mixes || []) ctx.lib.addTransient((m.tracks || []).filter(isStream));
    for (const r of d.rows || []) ctx.lib.addTransient((r.tracks || []).filter(isStream));
    this.emit('change', d);
  }

  get picks() { return (this.data?.picks || []).filter((t) => ctx.lib.has(t.id)).map((t) => ctx.lib.get(t.id)); }
  // « À découvrir » : un titre par artiste, tous jamais écoutés
  get discover() { return (this.data?.discover || []).filter((t) => ctx.lib.has(t.id)).map((t) => ctx.lib.get(t.id)); }
  get mixes() { return this.data?.mixes || []; }
  // radios proposées : { name, id, with: [{ name, id }] }, artistes préférés d'abord
  get radios() { return this.data?.radios || []; }
  // rubriques de l'accueil d'après les goûts : { kind: because | news, artist, tracks | releases }
  get rows() { return this.data?.rows || []; }
  rowTracks(r) { return (r?.tracks || []).filter((t) => ctx.lib.has(t.id)).map((t) => ctx.lib.get(t.id)); }
  // « Pas intéressé » : ce titre, ou tout son artiste (whole), sort des recommandations
  dislike(t, whole = false) {
    return ctx.api.recommend.dislike({ title: t.title, artist: t.artist, whole }).then((d) => this.set(d));
  }
  mix(id) { return this.mixes.find((m) => m.id === id) || null; }
  // titres d'un mix encore lisibles (un fichier local supprimé depuis disparaît)
  mixIds(m) { return (m?.tracks || []).map((t) => t.id).filter((id) => ctx.lib.has(id)); }
}

export const recommend = new RecommendStore();
