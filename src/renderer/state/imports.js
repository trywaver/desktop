// Imports de playlists côté interface : avancement, comptes rendus, et création des playlists. Le travail se fait dans le
// processus principal (main/catalog/import-jobs.js) ; on peut écouter, chercher, changer de page ou fermer Waver pendant.
import { Emitter } from '../core/emitter.js';
import { ctx } from '../context.js';
import { tr } from '../core/i18n.js';
import { plural } from '../core/dom.js';
import { toast } from '../ui/overlays.js';

class ImportStore extends Emitter {
  active = new Map(); // id → dernier avancement reçu
  reports = [];       // imports terminés, le plus récent d'abord
  failed = null;      // { url, error } : dernier lien qui n'a pas pu être lu

  // une fois la collection chargée : on suit les imports, et on reprend ceux qui ont fini sans nous (écran de bienvenue,
  // import repris au lancement)
  async init() {
    const { api } = ctx;
    api.imports.onProgress((p) => this.#progress(p));
    api.imports.onFinished((r) => this.#receive(r));
    const s = await api.imports.state().catch(() => null);
    if (!s) return;
    for (const p of s.active) this.active.set(p.id, p);
    this.reports = s.reports;
    for (const r of s.unclaimed) await this.#receive(r);
    this.#status();
    this.emit('change');
  }

  #progress(p) {
    if (['done', 'error', 'canceled'].includes(p.state)) this.active.delete(p.id); else this.active.set(p.id, p);
    this.#status();
    this.emit('progress', p);
  }
  // pastille d'état, visible depuis toutes les pages
  #status() {
    const p = [...this.active.values()].find((x) => x.state !== 'queued');
    const text = !p ? '' : p.state === 'waiting' ? tr('Import en pause : pas de connexion')
      : p.total && ['matching', 'downloading'].includes(p.state) ? tr('Import de ta playlist : {done} / {total}', { done: p.done, total: p.total }) : tr('Lecture de la playlist…');
    if (text || this.told) ctx.actions.setStatus(text);
    this.told = !!text;
  }

  // Un import est fini : sa playlist est créée, ou complétée si c'était un nouvel essai des titres manquants
  async #receive(r) {
    if (!r?.ok || !await ctx.api.imports.claim(r.id)) return;
    ctx.lib.setSnapshot(await ctx.api.library.get());
    let pl = r.playlistId ? ctx.col.playlist(r.playlistId) : null, added = r.ids.length;
    if (pl) {
      const have = new Set(pl.ids), ids = [...pl.ids];
      let at = -1;
      added = 0;
      for (const id of r.ids) { if (have.has(id)) at = ids.indexOf(id); else { ids.splice(++at, 0, id); added++; } } // à la place qu'il a dans la liste d'origine
      if (added) ctx.col.updatePlaylist(pl, { ids });
    } else {
      pl = ctx.col.createPlaylist(r.name || tr('Playlist importée'), r.ids);
      r.playlistId = pl.id;
      ctx.api.imports.linkPlaylist(r.id, pl.id);
    }
    this.reports = [r, ...this.reports.filter((x) => x.id !== r.id)].slice(0, 12);
    this.emit('change');
    const { id, name } = pl;
    toast(added ? `« ${name} » — ${plural(added, 'titre', 'titres')}` : tr('Aucun nouveau titre retrouvé'), { icon: added ? 'check' : 'warning', action: ctx.router.is('playlist', id) ? null : { text: tr('Ouvrir'), run: () => ctx.router.go('playlist', id) } });
  }

  async link(url) {
    this.failed = null;
    const r = await ctx.api.imports.link(url, ctx.settings.get('importMode'));
    if (r?.busy) toast(tr('Cette playlist est déjà en cours d’import'), { icon: 'info' });
    else if (!r?.ok && !r?.canceled) { this.failed = { url, error: r?.error || '' }; this.emit('change'); }
    return r;
  }
  lists(token, which) { return ctx.api.imports.lists(token, which, ctx.settings.get('importMode')); }
  stop(id, keep) { return ctx.api.imports.stop(id, keep); }
  retry(id) { this.reports = this.reports.filter((r) => r.id !== id); this.emit('change'); return ctx.api.imports.retry(id); }
  forget(id) { this.reports = this.reports.filter((r) => r.id !== id); this.emit('change'); ctx.api.imports.forget(id); }
}
export const imports = new ImportStore();
