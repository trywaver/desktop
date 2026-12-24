// Navigation : route courante, historique (précédent / suivant), rendu des vues.
// Une vue est un module exportant render(view, arg) → éventuelle fonction de nettoyage.
import { Emitter } from './core/emitter.js';
import { TrackList } from './ui/tracklist.js';
import { settings } from './state/settings.js';

export class Router extends Emitter {
  constructor(viewEl, views) {
    super();
    this.view = viewEl;
    this.views = views;
    this.route = { name: 'home', arg: null };
    this.back = [];
    this.forward = [];
    this.cleanup = null;
  }

  go(name, arg = null, { replace = false } = {}) {
    if (this.modalRoutes?.[name]) return this.modalRoutes[name](arg);
    if (!replace && (this.route.name !== name || this.route.arg !== arg)) {
      this.back.push({ ...this.route, scroll: this.view.scrollTop });
      this.forward = [];
    }
    this.route = { name, arg };
    this.nav = 'push';
    this.#transition(() => this.render());
  }
  goBack() {
    const prev = this.back.pop();
    if (!prev) return;
    this.forward.push({ ...this.route, scroll: this.view.scrollTop });
    this.route = { name: prev.name, arg: prev.arg };
    this.nav = 'back';
    this.#transition(() => this.render({ scroll: prev.scroll }));
  }
  goForward() {
    const next = this.forward.pop();
    if (!next) return;
    this.back.push({ ...this.route, scroll: this.view.scrollTop });
    this.route = { name: next.name, arg: next.arg };
    this.nav = 'push';
    this.#transition(() => this.render({ scroll: next.scroll }));
  }
  is(name, arg) { return this.route.name === name && (arg === undefined || this.route.arg === arg); }

  // Re-rendu en place (données changées) : garde la position de défilement
  refresh() { this.render({ scroll: this.view.scrollTop, quiet: true }); }

  render({ scroll = 0, quiet = false } = {}) {
    this.cleanup?.();
    this.cleanup = null;
    TrackList.destroyAll();
    // un re-rendu silencieux (frappe dans la recherche, données mises à jour) ne rejoue pas l'entrée
    if (quiet) this.view.classList.remove('enter');
    else if (!settings.get('reduceMotion')) {
      // sens de la navigation : en avant la page monte en petite cascade, en arrière elle revient d'un fondu (shell.css).
      // Posé avant le contenu : tous ses blocs sont neufs, leur entrée part toute seule. Posé après, comme avant, il
      // faisait recalculer une deuxième fois le style et la mise en page de toute la page.
      this.view.dataset.nav = this.nav || 'push';
      this.view.classList.add('enter');
      // l'entrée ne vaut que pour l'arrivée : ce qui est réécrit ensuite (résultats de recherche à chaque lettre…) ne se rejoue pas
      clearTimeout(this.enterTimer);
      this.enterTimer = setTimeout(() => this.view.classList.remove('enter'), 600);
    }
    const v = this.views[this.route.name] || this.views.home;
    const out = v(this.view, this.route.arg);
    if (typeof out === 'function') this.cleanup = out;
    this.view.scrollTop = scroll;
    TrackList.renderAll();
    this.quiet = quiet; // les écouteurs savent si c'était une navigation ou un simple re-rendu
    this.emit('change', this.route);
  }

  // Apparition douce de la nouvelle page (classe .enter) ; pas de View Transitions API,
  // qui capturerait aussi le lecteur et la barre latérale.
  #transition(update) { update(); }
}
