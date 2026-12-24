// Vue côté interface de la bibliothèque : index des titres, albums, artistes, recherche locale.
// Contient aussi les titres « de passage » (accueil, recherche, radio) : lisibles sans être enregistrés.
import { Emitter } from '../core/emitter.js';
import { norm, cmp } from '../core/dom.js';
import { tr } from '../core/i18n.js';

// Titres sans artiste ou sans album : le nom de remplacement est enregistré dans la langue de l'époque ;
// on l'affiche dans celle de Waver (sans toucher aux données du processus principal)
const UNKNOWN_ARTIST = new Set(['Artiste inconnu', 'Unknown artist', 'Неизвестный исполнитель']);
const UNKNOWN_ALBUM = new Set(['Album inconnu', 'Unknown album', 'Неизвестный альбом']);
function localize(t) {
  if (UNKNOWN_ARTIST.has(t.artist)) t.artist = tr('Artiste inconnu');
  if (UNKNOWN_ARTIST.has(t.albumArtist)) t.albumArtist = tr('Artiste inconnu');
  if (UNKNOWN_ALBUM.has(t.album)) t.album = tr('Album inconnu');
  return t;
}

const byTrackNo = (a, b) => (a.disc - b.disc) || (a.trackNo - b.trackNo) || cmp(a.title, b.title);
export const albumKey = (t) => `${t.albumArtist || t.artist}\u0001${t.album}`;
export const isStream = (t) => !!t && (t.kind === 'stream' || t.stream || /^(yt|st)_/.test(t.id));

export class LibraryStore extends Emitter {
  constructor() {
    super();
    this.tracks = [];
    this.byId = new Map();
    this.saved = new Set();
    this.transient = new Map();
    this.folders = [];
    this.albums = [];
    this.albumByKey = new Map();
    this.artists = [];
    this.artistByName = new Map();
  }

  get = (id) => this.byId.get(id) || null;
  has = (id) => this.byId.has(id);
  isSaved = (id) => this.saved.has(id);
  isTransient = (id) => this.transient.has(id) && !this.saved.has(id);
  get localTracks() { return this.tracks.filter((t) => !isStream(t)); }

  setSnapshot(snap) {
    this.folders = snap.folders || [];
    this.tracks = snap.tracks || [];
    this.byId = new Map(this.tracks.map((t) => [t.id, t]));
    this.saved = new Set(this.byId.keys());
    for (const [id, t] of this.transient) { if (this.saved.has(id)) this.transient.delete(id); else this.byId.set(id, t); }
    for (const t of this.tracks) { localize(t); t._s = norm(`${t.title} ${t.artist} ${t.album} ${t.albumArtist}`); }
    this.#index();
    this.emit('change');
  }

  addTransient(list) {
    let added = false;
    for (const t of list || []) {
      if (!t?.id) continue;
      if (this.saved.has(t.id)) { const s = this.byId.get(t.id); if (s && !s.duration && t.duration) s.duration = t.duration; continue; }
      localize(t);
      const old = this.transient.get(t.id);
      if (old?.duration && !t.duration) t.duration = old.duration; // une liste plus ancienne ne fait pas perdre la durée
      this.transient.set(t.id, t); this.byId.set(t.id, t); added = true;
    }
    if (added) this.emit('transient');
  }

  #index() {
    const albums = new Map(), artists = new Map();
    for (const t of this.tracks) {
      const key = albumKey(t);
      let al = albums.get(key);
      if (!al) albums.set(key, (al = { key, name: t.album, artist: t.albumArtist || t.artist, year: t.year, cover: null, ids: [], added: 0, stream: true }));
      al.ids.push(t.id);
      if (!al.cover && t.cover) al.cover = t.cover;
      if (t.year && !al.year) al.year = t.year;
      if (!isStream(t)) al.stream = false;
      al.added = Math.max(al.added, t.mtime || 0);

      let ar = artists.get(t.artist);
      if (!ar) artists.set(t.artist, (ar = { name: t.artist, ids: [], cover: null, albums: new Set() }));
      ar.ids.push(t.id);
      ar.albums.add(key);
      if (!ar.cover && t.cover) ar.cover = t.cover;
    }
    for (const al of albums.values()) al.ids.sort((x, y) => byTrackNo(this.byId.get(x), this.byId.get(y)));
    for (const ar of artists.values()) ar.ids.sort((x, y) => { const a = this.byId.get(x), b = this.byId.get(y); return cmp(a.album, b.album) || byTrackNo(a, b); });
    this.albums = [...albums.values()].sort((a, b) => cmp(a.name, b.name));
    this.albumByKey = albums;
    this.artists = [...artists.values()].sort((a, b) => cmp(a.name, b.name));
    this.artistByName = artists;
  }

  sorted(mode = 'artist', list = this.tracks) {
    const by = {
      title: (a, b) => cmp(a.title, b.title),
      artist: (a, b) => cmp(a.artist, b.artist) || cmp(a.album, b.album) || byTrackNo(a, b),
      album: (a, b) => cmp(a.album, b.album) || byTrackNo(a, b),
      recent: (a, b) => (b.mtime || 0) - (a.mtime || 0),
      year: (a, b) => (b.year || 0) - (a.year || 0) || cmp(a.album, b.album) || byTrackNo(a, b),
      duration: (a, b) => (b.duration || 0) - (a.duration || 0),
    }[mode] || ((a, b) => cmp(a.title, b.title));
    return [...list].sort(by).map((t) => t.id);
  }

  search(query) {
    const terms = norm(query).split(/\s+/).filter(Boolean);
    const match = (s) => terms.every((t) => s.includes(t));
    return {
      tracks: this.tracks.filter((t) => match(t._s)).map((t) => t.id),
      albums: this.albums.filter((a) => match(norm(`${a.name} ${a.artist}`))).slice(0, 12),
      artists: this.artists.filter((a) => match(norm(a.name))).slice(0, 12),
    };
  }

  // durée totale ; 0 si elle n'est pas connue pour presque tous les titres (un total serait faux)
  knownDuration(ids) { const n = ids.filter((id) => this.byId.get(id)?.duration).length; return n >= ids.length * 0.95 ? this.duration(ids) : 0; }
  duration(ids) { return ids.reduce((s, id) => s + (this.byId.get(id)?.duration || 0), 0); }
}
