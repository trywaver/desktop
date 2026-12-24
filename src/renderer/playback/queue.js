// File de lecture : ordre, position, aléatoire, répétition. Modèle pur (pas d'audio, pas de DOM).
export class Queue {
  constructor({ shuffle = false, repeat = 'off' } = {}) {
    this.ids = [];
    this.index = -1;
    this.original = null; // ordre d'origine quand l'aléatoire est actif
    this.shuffle = shuffle;
    this.repeat = repeat;  // off | all | one
    this.context = null;   // d'où vient la lecture : { type, id, label }
  }
  get current() { return this.ids[this.index] ?? null; }
  get upcoming() { return this.ids.slice(this.index + 1); }
  get atEnd() { return this.index >= this.ids.length - 1; }

  set(ids, start = 0, context = null) {
    this.ids = [...ids];
    this.index = Math.max(0, Math.min(start, this.ids.length - 1));
    this.original = null;
    this.context = context;
    if (this.shuffle) this.#shuffle(this.current);
  }
  // index suivant, ou -1 (fin de file)
  nextIndex() {
    if (this.index < this.ids.length - 1) return this.index + 1;
    if (this.repeat === 'all' && this.ids.length > 1) return 0;
    return -1;
  }
  go(i) { if (i >= 0 && i < this.ids.length) { this.index = i; return true; } return false; }

  insertNext(ids) {
    this.ids.splice(this.index + 1, 0, ...ids);
    this.original?.push(...ids);
  }
  append(ids) {
    this.ids.push(...ids);
    this.original?.push(...ids);
  }
  removeAt(i) {
    if (i === this.index || i < 0 || i >= this.ids.length) return;
    const [id] = this.ids.splice(i, 1);
    if (i < this.index) this.index--;
    if (this.original) { const k = this.original.indexOf(id); if (k >= 0) this.original.splice(k, 1); }
  }
  move(from, to) {
    if (from === to) return;
    const cur = this.current;
    const [id] = this.ids.splice(from, 1);
    this.ids.splice(to > from ? to - 1 : to, 0, id);
    this.index = this.ids.indexOf(cur);
  }
  clearUpcoming() {
    this.ids = this.index >= 0 ? this.ids.slice(0, this.index + 1) : [];
    this.original = null;
  }
  // garde uniquement les titres encore connus
  retain(has) {
    const cur = this.current;
    this.ids = this.ids.filter(has);
    if (this.original) this.original = this.original.filter(has);
    this.index = cur ? this.ids.indexOf(cur) : -1;
  }

  toggleShuffle() {
    this.shuffle = !this.shuffle;
    const cur = this.current;
    if (this.shuffle && this.ids.length) this.#shuffle(cur);
    else if (!this.shuffle && this.original) {
      this.ids = this.original; this.original = null;
      this.index = cur ? this.ids.indexOf(cur) : -1;
    }
  }
  cycleRepeat() { this.repeat = { off: 'all', all: 'one', one: 'off' }[this.repeat]; }

  #shuffle(keepFirst) {
    this.original = [...this.ids];
    const rest = this.ids.filter((id) => id !== keepFirst);
    for (let i = rest.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [rest[i], rest[j]] = [rest[j], rest[i]]; }
    this.ids = keepFirst ? [keepFirst, ...rest] : rest;
    this.index = keepFirst ? 0 : -1;
  }

  serialize() { return { ids: this.ids.slice(0, 5000), index: this.index, context: this.context }; }
  restore(s, has) {
    if (!s?.ids?.length) return false;
    const cur = s.ids[s.index];
    this.ids = s.ids.filter(has);
    this.index = this.ids.indexOf(cur);
    this.context = s.context || null;
    if (this.index < 0) this.index = this.ids.length ? 0 : -1;
    if (!this.ids.length) this.context = null; // aucun titre retrouvé : cette liste n'est plus « en lecture »
    return this.index >= 0;
  }
}
