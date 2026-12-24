// Chargement des paroles du titre en cours, partagé par toutes les vues de paroles (et la barre des paroles).
import { ctx } from '../context.js';

export function createLyrics() {
  const views = new Set();
  let forId = null, token = 0, data = null, owner = null;
  const metaOf = (t) => ({ title: t.title, artist: t.artist, duration: t.duration });
  async function load(force = false, opts) {
    const t = ctx.player.current;
    if (!t) { forId = null; data = null; views.forEach((v) => v.set(null)); return; }
    if (!force && forId === t.id) return;
    forId = t.id;
    const tok = ++token;
    views.forEach((v) => v.loading());
    let res = null;
    try { res = await ctx.api.lyrics.get(t.id, metaOf(t), opts); } catch { /* hors ligne */ }
    if (tok !== token) return;
    data = res; owner = t.id;
    views.forEach((v) => { v.set(res); v.jump?.(ctx.player.time); });
  }
  return {
    attach(v) { views.add(v); if (forId && data !== undefined) v.set(data); },
    load,
    reset() { forId = null; },
    get data() { return data; },
    /** les paroles du titre en cours sont là */
    get ready() { return !!data?.text && owner === ctx.player.current?.id; },
    /** Source choisie à la main : 'netease', 'lyrics-finder', 'qq', 'kugou' ou 'local'. */
    choose(provider) { return load(true, { provider }); },
    /** Oublie le cache de ce titre et cherche à nouveau partout. */
    refresh() { return load(true, { refresh: true }); },
    /** « Paroles incorrectes » : écarte la source actuelle pour ce titre. */
    reject() { return data?.providerId && data.providerId !== 'local' ? load(true, { reject: data.providerId }) : Promise.resolve(); },
    /** État de chaque source pour le titre en cours. */
    async sources() {
      const t = ctx.player.current;
      if (!t) return [];
      try { return await ctx.api.lyrics.sources(t.id, metaOf(t)); } catch { return []; }
    },
  };
}
