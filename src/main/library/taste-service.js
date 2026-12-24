// Goûts déclarés par l'utilisateur : artistes suivis, genres et artistes choisis à l'accueil ou dans les réglages.
// Un seul fichier (taste.json), sur cet ordinateur : ni compte, ni serveur. Les goûts *observés* (écoutes, coups de
// cœur, titres passés) restent dans collection.json et listens.json ; catalog/taste-engine.js réunit les deux.
import { readJSON, debouncedWriter } from '../core/json-store.js';

const ID = /^(?:UC[\w-]{22}|sc:[\w-]{1,100})$/;
const IMG = /^https:\/\/(?:lh3|yt3)\.(?:googleusercontent|ggpht)\.com\/|^https:\/\/i\d?\.sndcdn\.com\//;
const key = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const level = (v) => (v === 1 ? 1 : 2); // 2 : j'adore, 1 : de temps en temps

// imageUrl : nom d'image servi par waver:// → adresse d'origine ; imageName : l'inverse (le nom change à chaque lancement)
export function createTaste({ file, imageUrl = () => '', imageName = () => null, onChange = () => {} }) {
  let d = { v: 1, follows: [], genres: [], artists: [], at: 0 };
  const writer = debouncedWriter(file, () => d, 300);
  const person = (a) => {
    const name = String(a?.name || '').trim().slice(0, 200);
    if (!name) return null;
    const url = IMG.test(a.photo || '') ? a.photo : imageUrl(a.image) || '';
    return { name, id: ID.test(a.id || '') ? a.id : '', photo: IMG.test(url) ? String(url).slice(0, 500) : '' };
  };
  const people = (list, max, more) => {
    const seen = new Set(), out = [];
    for (const a of Array.isArray(list) ? list : []) {
      const p = person(a), k = key(p?.name) || p?.name;
      if (!p || seen.has(k) || out.length >= max) continue;
      seen.add(k); out.push({ ...p, ...more(a) });
    }
    return out;
  };
  const clean = (x) => ({
    v: 1, at: Number(x?.at) || 0,
    follows: people(x?.follows, 2000, (a) => ({ at: Number(a.at) || Date.now() })),
    artists: people(x?.artists, 200, (a) => ({ level: level(a.level) })),
    genres: [...new Map((Array.isArray(x?.genres) ? x.genres : []).filter((g) => /^[a-z][a-z0-9-]{1,30}$/.test(g?.id || '')).map((g) => [g.id, { id: g.id, level: level(g.level) }])).values()].slice(0, 60),
  });
  const save = (kind) => { onChange(kind); return writer.schedule(); };
  const view = (a) => ({ ...a, image: a.photo ? imageName(a.photo) : null });

  return {
    async load() { d = clean(await readJSON(file, {})); },
    raw: () => d,
    get: () => ({ ...d, follows: d.follows.map(view), artists: d.artists.map(view) }),
    async follow(a, on) {
      const p = person(a);
      if (!p) return this.get();
      const i = d.follows.findIndex((f) => (p.id && f.id ? f.id === p.id : key(f.name) === key(p.name)));
      if (!on) { if (i >= 0) d.follows.splice(i, 1); }
      else if (i < 0) d.follows.unshift({ ...p, at: Date.now() });
      else Object.assign(d.follows[i], { name: p.name, id: p.id || d.follows[i].id, photo: p.photo || d.follows[i].photo });
      await save('follow');
      return this.get();
    },
    // genres et artistes choisis (accueil, réglages) ; les artistes suivis ne changent pas
    async set({ genres, artists }) {
      d = clean({ ...d, ...(genres ? { genres } : {}), ...(artists ? { artists } : {}), at: Date.now() });
      await save('set');
      return this.get();
    },
  };
}
