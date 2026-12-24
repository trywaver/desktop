// Bilan du mois : temps d'écoute, artistes et titres, et une image à partager (shell/share.js).
import { esc, fmtTotal, plural, THUMB } from '../core/dom.js';
import { fmtNum, locale, tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon } from '../ui/icons.js';
import { art, emptyState, pageHead } from '../ui/media.js';
import { openMenuAt } from '../ui/overlays.js';
import { artistPhoto, knownPhoto } from '../state/photos.js';
import { dayName, periods, recapOf, recapOpen, recapOpensAt } from '../state/recap.js';
import { shareImage } from '../shell/share.js';
import { recapCard } from '../ui/share-card.js';
import { listen, playTransient, setPage } from './common.js';

const photoOf = (a) => { const p = knownPhoto(a.name); return p?.square || p?.wide || a.cover || ''; };
const longDate = (t) => new Date(t).toLocaleDateString(locale(), { day: 'numeric', month: 'long' });

export function renderRecap(view, arg) {
  setPage([]);
  if (!recapOpen()) {
    const at = recapOpensAt();
    view.innerHTML = pageHead(tr('Bilan du mois')) + emptyState({
      ic: 'clock', title: at ? tr('Ton bilan s’ouvre le {date}', { date: longDate(at) }) : tr('Ton bilan s’ouvrira dans un mois'),
      text: tr('Il lui faut un mois d’écoutes pour avoir quelque chose à raconter. Continue d’écouter, Waver s’occupe du reste.'),
    });
    return undefined;
  }
  let alive = true, data = null, r = null, p = null;
  view.innerHTML = pageHead(tr('Bilan du mois'));
  ctx.api.collection.listens().then((d) => { if (alive && d) { data = d; show(arg); } }, (e) => console.error('[bilan]', e));

  const playable = (e) => ctx.lib.has(e.id) || e.track.stream;
  function show(id) {
    const all = periods(data);
    p = all.find((x) => x.id === id) || all[0];
    r = recapOf(data, p);
    const artists = r.artists.slice(0, 5), tracks = r.tracks.slice(0, 5);
    const when = r.peak < 0 ? '' : new Date(2026, 0, 1, r.peak).toLocaleTimeString(locale(), { hour: 'numeric' });
    const facts = [
      r.best && [tr('Plus grosse journée'), dayName(r.best[0]), fmtTotal(r.best[1] / 1000)],
      r.peak >= 0 && [tr('Ton heure'), tr('Vers {h}', { h: when }), tr('le moment où tu écoutes le plus')],
      r.streak > 1 && [tr('Ta série'), tr('{n} d’affilée', { n: plural(r.streak, 'jour', 'jours') }), tr('avec au moins un titre')],
      r.fresh > 0 && [tr('Découvertes'), plural(r.fresh, 'titre', 'titres'), tr('écoutés pour la première fois')],
    ].filter(Boolean);
    const extra = `<button class="btn ghost" data-period aria-haspopup="menu">${esc(p.name)}${icon('chevD')}</button>
      ${r.plays ? `<button class="btn primary" data-share-recap>${icon('download')}${tr('Partager')}</button>` : ''}`;
    view.innerHTML = pageHead(tr('Bilan du mois'), { extra }) + (!r.plays
      ? emptyState({ ic: 'clock', title: tr('Rien écouté sur cette période'), text: tr('Choisis un autre mois en haut de la page.') })
      : `<section class="recap-top">
          <p class="recap-big"><b>${fmtNum(Math.round(r.ms / 60000))}</b><span>${tr('minutes de musique')}</span></p>
          <p class="recap-sub">${plural(r.plays, 'écoute', 'écoutes')} · ${plural(r.tracks.length, 'titre', 'titres')} · ${plural(r.artists.length, 'artiste', 'artistes')}</p>
        </section>
        <section class="recap-cols">
          <div><h2 class="type-section">${tr('Tes artistes')}</h2><ol class="recap-list">${artists.map((a, i) => `
            <li><button data-artist="${esc(a.name)}" data-artist-id="${esc(a.id)}"><span class="recap-n">${i + 1}</span><span class="recap-pic round" data-photo="${i}">${art(photoOf(a), { name: a.name, round: true, size: THUMB })}</span>
              <span class="recap-t"><b>${esc(a.name)}</b><small>${fmtTotal(a.ms / 1000)}</small></span></button></li>`).join('')}</ol></div>
          <div><h2 class="type-section">${tr('Tes titres')}</h2><ol class="recap-list">${tracks.map((e, i) => `
            <li><button data-play-recap="${i}"${playable(e) ? '' : ' disabled'}><span class="recap-n">${i + 1}</span><span class="recap-pic">${art(e.track.cover, { name: e.track.title, size: THUMB })}</span>
              <span class="recap-t"><b>${esc(e.track.title || tr('Titre retiré'))}</b><small>${esc(e.track.artist)}</small></span><span class="recap-c">${plural(e.n, 'écoute', 'écoutes')}</span></button></li>`).join('')}</ol></div>
        </section>
        <section class="recap-facts">${facts.map(([k, v, s]) => `<div><span>${k}</span><b>${esc(v)}</b><small>${s}</small></div>`).join('')}</section>`);
    // photos des artistes : celles qu'on n'a pas encore arrivent ensuite
    artists.forEach((a, i) => { if (!knownPhoto(a.name)) artistPhoto(a.name, a.id).then((x) => { const el = view.querySelector(`[data-photo="${i}"]`); if (alive && x && el) el.innerHTML = art(photoOf(a), { name: a.name, round: true, size: THUMB }); }); });
  }
  function share() {
    const heading = p.id === 'last' ? tr('Mes 30 derniers jours en musique') : tr('Mon bilan de musique · {month}', { month: p.name });
    shareImage(tr('Partager mon bilan'), `Waver - ${p.name}`, (canvas, format) => recapCard(canvas, {
      format, heading, big: fmtNum(Math.round(r.ms / 60000)), unit: tr('minutes'),
      sub: `${plural(r.plays, 'écoute', 'écoutes')} · ${plural(r.tracks.length, 'titre', 'titres')} · ${plural(r.artists.length, 'artiste', 'artistes')}`,
      artistsTitle: tr('Mes artistes'), tracksTitle: tr('Mes titres'),
      artists: r.artists.slice(0, 5).map((a) => ({ name: a.name, sub: fmtTotal(a.ms / 1000), photo: photoOf(a) })),
      tracks: r.tracks.slice(0, 5).map((e) => ({ name: e.track.title || '', sub: e.track.artist || '', cover: e.track.cover || '' })),
    }));
  }
  const off = listen(view, 'click', (e) => {
    const per = e.target.closest('[data-period]');
    if (per) return openMenuAt(per, periods(data).map((x) => ({ text: x.name, checked: x.id === p.id, run: () => show(x.id) })), e);
    if (e.target.closest('[data-share-recap]')) return share();
    const b = e.target.closest('[data-play-recap]');
    if (b) {
      const list = r.tracks.slice(0, 50).filter(playable), id = r.tracks[+b.dataset.playRecap].id;
      playTransient(list.map((x) => ctx.lib.get(x.id) || x.track), list.findIndex((x) => x.id === id), { type: 'recap', label: `${tr('Bilan du mois')} · ${p.name}` });
    }
    return undefined;
  });
  return () => { alive = false; off(); };
}
