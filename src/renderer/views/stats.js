// Statistiques d'écoute : les artistes et les titres de chaque semaine, classés, avec leur série dans le top 10.
import { esc, fmtTotal, plural, THUMB } from '../core/dom.js';
import { fmtNum, tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon } from '../ui/icons.js';
import { art, emptyState, pageHead } from '../ui/media.js';
import { openMenu, openMenuAt } from '../ui/overlays.js';
import { openArtist } from '../ui/artists.js';
import { artistPhoto, knownPhoto } from '../state/photos.js';
import { dayKey } from '../state/recap.js';
import { mondayOf, shiftWeek, weekName, weeksOf, weekStats } from '../state/stats.js';
import { shareImage } from '../shell/share.js';
import { recapCard } from '../ui/share-card.js';
import { combine, listen, playTransient, setPage } from './common.js';

const SHOWN = 50; // lignes affichées d'un coup
let tab = 'artists'; // onglet gardé pendant la session

const photoOf = (a) => { const p = knownPhoto(a.name); return p?.square || p?.wide || a.cover || ''; };
const playable = (e) => ctx.lib.has(e.id) || !!e.track.stream;
const counts = (r) => `${plural(r.plays, 'écoute', 'écoutes')} · ${plural(r.artists.length, 'artiste', 'artistes')} · ${plural(r.tracks.length, 'titre', 'titres')}`;

function headline(week, n) {
  const now = mondayOf(dayKey(new Date())), v = { n: `<em>${n}</em>` };
  if (week === now) return tr('Tu as écouté {n} cette semaine', v);
  return week === shiftWeek(now, -1) ? tr('Tu as écouté {n} la semaine dernière', v) : tr('Tu as écouté {n} cette semaine-là', v);
}

export function renderStats(view) {
  setPage([]);
  let alive = true, data = null, weeks = [], week = '', r = null, all = false;
  const title = tr('Statistiques d’écoute');
  view.innerHTML = pageHead(title);
  const eye = new IntersectionObserver((seen) => {
    for (const { isIntersecting, target } of seen) {
      if (!isIntersecting) continue;
      eye.unobserve(target);
      const a = r.artists[+target.dataset.photo];
      artistPhoto(a.name, a.id).then((x) => { if (alive && x && target.isConnected) target.innerHTML = art(photoOf(a), { name: a.name, round: true, size: THUMB }); });
    }
  }, { rootMargin: '200px' });

  ctx.api.collection.listens().then((d) => {
    if (!alive) return;
    data = d; weeks = d ? weeksOf(d) : [];
    if (weeks.length) return go(weeks[0]);
    view.innerHTML = pageHead(title) + emptyState({ ic: 'clock', title: tr('Rien pour l’instant'), text: tr('Écoute quelques titres : tes artistes et tes titres de la semaine apparaîtront ici.') });
    return undefined;
  }).catch((e) => console.error('[stats]', e));

  function go(w) { week = w; all = false; r = weekStats(data, w); draw(); }

  const streak = (e) => (e.weeks > 1 ? ` · <b>${plural(e.weeks, 'semaine', 'semaines')}</b> ${tr('d’affilée dans le top 10')}` : '');
  const artistRow = (a, i) => `<li><button class="stats-row" data-artist="${esc(a.name)}" data-artist-id="${esc(a.id)}"><span class="recap-n">${i + 1}</span>
      <span class="recap-pic round"${knownPhoto(a.name) ? '' : ` data-photo="${i}"`}>${art(photoOf(a), { name: a.name, round: true, size: THUMB })}</span>
      <span class="recap-t"><b>${esc(a.name)}</b><small>${fmtTotal(a.ms / 1000)}${streak(a)}</small></span></button>`;
  const trackRow = (e, i) => `<li><button class="stats-row" data-play-stat="${i}"${playable(e) ? '' : ' disabled'}><span class="recap-n">${i + 1}</span>
      <span class="recap-pic">${art(e.track.cover, { name: e.track.title, size: THUMB })}</span>
      <span class="recap-t"><b>${esc(e.track.title || tr('Titre retiré'))}</b><small>${esc(e.track.artist)}${streak(e)}</small></span><span class="recap-c">${plural(e.n, 'écoute', 'écoutes')}</span></button>`;
  const more = (e, i) => `${tab === 'artists' || playable(e) ? `<button class="icon-btn sm" data-stat-more="${i}" title="${tr('Plus d’options')}" aria-label="${tr('Plus d’options')}">${icon('more')}</button>` : ''}</li>`;

  function draw() {
    const list = r[tab], at = weeks.indexOf(week), shown = all ? list : list.slice(0, SHOWN);
    const step = (to, ic, text) => `<button class="icon-btn sm" data-week="${weeks[to] || ''}" title="${text}" aria-label="${text}"${weeks[to] ? '' : ' disabled'}>${icon(ic)}</button>`;
    const seg = (id, text) => `<button data-tab="${id}" role="radio" aria-checked="${tab === id}" class="${tab === id ? 'on' : ''}">${text}</button>`;
    const n = tab === 'artists' ? plural(list.length, 'artiste', 'artistes') : plural(list.length, 'titre', 'titres');
    eye.disconnect();
    view.innerHTML = pageHead(title, { extra: `<button class="btn primary" data-share-stats>${icon('download')}${tr('Partager')}</button>` }) + `
      <div class="stats-bar"><div class="seg" role="radiogroup" aria-label="${title}">${seg('artists', tr('Artistes'))}${seg('tracks', tr('Titres'))}</div>
        <div class="stats-week">${step(at + 1, 'chevL', tr('Semaine précédente'))}<button class="btn ghost" data-weeks aria-haspopup="menu">${esc(weekName(week))}${icon('chevD')}</button>${step(at - 1, 'chevR', tr('Semaine suivante'))}</div></div>
      <section class="stats-top"><h2>${headline(week, n)}</h2><p class="recap-sub">${tr('{time} d’écoute', { time: fmtTotal(r.ms / 1000) })} · ${counts(r)}</p></section>
      <ol class="stats-list">${shown.map((e, i) => (tab === 'artists' ? artistRow : trackRow)(e, i) + more(e, i)).join('')}</ol>
      ${list.length > shown.length ? `<button class="btn ghost" data-stats-all>${tr('Tout afficher')}</button>` : ''}`;
    view.querySelectorAll('[data-photo]').forEach((el) => eye.observe(el));
  }

  // lit des titres de la semaine, à partir de l'un d'eux
  function play(entries, id) {
    const list = entries.filter(playable);
    playTransient(list.map((x) => ctx.lib.get(x.id) || x.track), Math.max(0, list.findIndex((x) => x.id === id)), { type: 'stats', label: `${title} · ${weekName(week)}` });
  }
  function menu(at, i) {
    const x = r[tab][i];
    if (!x) return;
    if (tab === 'tracks') {
      if (!playable(x)) return;
      if (!ctx.lib.has(x.id)) ctx.lib.addTransient([x.track]);
      ctx.actions.trackMenu(at, [x.id]);
      return;
    }
    const own = r.tracks.filter((t) => (t.track.artists?.[0]?.name || t.track.artist) === x.name);
    openMenu(at, [
      own.some(playable) && { icon: 'play', text: tr('Lire ses titres de la semaine'), run: () => play(own) },
      { icon: 'user', text: tr('Aller à l’artiste'), run: () => openArtist(x.name, x.id) },
    ].filter(Boolean));
  }
  function share() {
    shareImage(tr('Partager ma semaine'), `Waver - ${weekName(week)}`, (canvas, format) => recapCard(canvas, {
      format, heading: tr('Ma semaine en musique · {week}', { week: weekName(week) }), big: fmtNum(Math.round(r.ms / 60000)), unit: tr('minutes'), sub: counts(r),
      artistsTitle: tr('Mes artistes'), tracksTitle: tr('Mes titres'),
      artists: r.artists.slice(0, 5).map((a) => ({ name: a.name, sub: fmtTotal(a.ms / 1000), photo: photoOf(a) })),
      tracks: r.tracks.slice(0, 5).map((e) => ({ name: e.track.title || '', sub: e.track.artist || '', cover: e.track.cover || '' })),
    }));
  }

  const off = combine(listen(view, 'click', (e) => {
    const on = (sel) => e.target.closest(sel);
    if (on('[data-tab]')) { tab = on('[data-tab]').dataset.tab; all = false; draw(); view.querySelector('[data-tab].on')?.focus({ preventScroll: true }); }
    else if (on('[data-week]')) go(on('[data-week]').dataset.week);
    else if (on('[data-weeks]')) openMenuAt(on('[data-weeks]'), weeks.map((w) => ({ text: weekName(w), checked: w === week, run: () => go(w) })), e);
    else if (on('[data-share-stats]')) share();
    else if (on('[data-stats-all]')) { all = true; draw(); }
    else if (on('[data-stat-more]')) { e.stopPropagation(); menu(e, +on('[data-stat-more]').dataset.statMore); }
    else if (on('[data-play-stat]')) play(r.tracks.slice(0, 200), r.tracks[+on('[data-play-stat]').dataset.playStat].id);
  }), listen(view, 'contextmenu', (e) => {
    const row = e.target.closest('.stats-list li');
    if (row) { e.preventDefault(); menu(e, [...row.parentElement.children].indexOf(row)); }
  }));
  return () => { alive = false; eye.disconnect(); off(); };
}
