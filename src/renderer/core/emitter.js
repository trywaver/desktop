// Émetteur d'événements minimal, partagé par le moteur, le lecteur et les stores.
export class Emitter {
  #map = new Map();
  on(type, fn) {
    if (!this.#map.has(type)) this.#map.set(type, new Set());
    this.#map.get(type).add(fn);
    return () => this.#map.get(type)?.delete(fn);
  }
  // Les écouteurs présents au départ de l'annonce, et eux seuls : un écouteur qui se retire et en pose un autre (une page
  // qui se redessine) ajoutait sans fin un nouvel écouteur à l'ensemble en cours de lecture, et Waver se figeait.
  emit(type, detail) {
    const set = this.#map.get(type);
    if (!set?.size) return;
    for (const fn of [...set]) {
      if (!set.has(fn)) continue; // retiré entre-temps par un autre écouteur
      try { fn(detail); } catch (e) { console.error(`[${type}]`, e); }
    }
  }
}
