// Logos d'artistes : le détecteur Apple Music Custom Artist Wordmarks, dans Waver.
//   Recherche d'un artiste → identification (iTunes Search, Apple Artist ID, homonymes) → détection de artistLogo
//   sur sa page publique → aperçu vérifié → « Télécharger et enregistrer ». Plus : ta bibliothèque de logos (les tiens
//   et ceux fournis avec Waver), l'analyse des artistes de ta bibliothèque, et l'historique des recherches.
// Tout le travail réseau se fait dans le processus principal (wordmarks/wordmark-service.js) ; ici on affiche.
import { esc } from '../core/dom.js';
import { tr, locale } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon } from '../ui/icons.js';
import { toast } from '../ui/overlays.js';
import { pageHead, sectionHead } from '../ui/media.js';
import { artistsOf } from '../ui/artists.js';
import { wordmarkIndex, normName } from '../ui/wordmark.js';
import { listen, combine } from './common.js';

// état gardé entre deux visites de la page (une détection continue si on navigue ailleurs)
const state = { query: '', search: null, chosen: null, result: null, busy: false, step: '', bg: 'dark', filter: 'all', error: '' };
let paintAll = () => {};

// Statuts affichés tels quels (codes du détecteur), expliqués au survol
const BADGES = {
  found: ['CUSTOM FOUND', 'found'], downloaded: ['DOWNLOADED', 'downloaded'], not_found: ['NOT FOUND', 'none'],
  unverified: ['UNVERIFIED', 'warn'], error: ['ERROR', 'error'],
  ambiguous: ['UNVERIFIED', 'warn'], no_match: ['NOT FOUND', 'none'], identified: ['UNVERIFIED', 'warn'],
};
const badgeTip = () => ({
  found: tr('Logo détecté et vérifié'), downloaded: tr('Logo enregistré sur cet ordinateur'), not_found: tr('Recherche faite : pas de logo officiel pour cet artiste'),
  unverified: tr('Résultat impossible à confirmer'), error: tr('Erreur technique (réseau ou délai dépassé)'),
  ambiguous: tr('Plusieurs artistes portent ce nom'), no_match: tr('Aucun artiste de ce nom'), identified: tr('Artiste identifié'),
});
const badge = (status) => {
  const [label, cls] = BADGES[status] || BADGES.unverified;
  return `<span class="wm-badge ${cls}" title="${esc(badgeTip()[status] || '')}">${label}</span>`;
};
const STEPS = [['search', () => tr('Identification')], ['page', () => tr('Recherche du logo')], ['image', () => tr('Téléchargement de l’image')], ['verify', () => tr('Vérification')], ['save', () => tr('Enregistrement')]];
const when = (t) => (t ? new Date(t).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const pendingUrl = (r) => `waver://app/wordmark/pending/${r.artistId}.webp?v=${String(r.logo?.sha256 || '').slice(0, 10)}`;

// image du logo pour un résultat : aperçu en attente, fichier enregistré, ou logo fourni avec Waver
function logoUrlOf(r) {
  if (!r) return '';
  if ((r.status === 'found' || r.status === 'unverified') && r.staged) return pendingUrl(r);
  if (r.status === 'downloaded') {
    const items = wordmarkIndex().items || [];
    const it = items.find((x) => x.source === 'user' && x.artistId === r.artistId)
      || items.find((x) => x.source === 'bundled' && (x.key === r.bundled || (x.artistId && x.artistId === r.artistId)));
    return it?.url || '';
  }
  return '';
}

function stepsHtml() {
  if (!state.busy) return '';
  const k = STEPS.findIndex(([s]) => s === state.step);
  return `<div class="wm-steps" role="progressbar" aria-valuemin="0" aria-valuemax="${STEPS.length}" aria-valuenow="${Math.max(0, k)}">${STEPS.map(([s, label], i) => `<span class="wm-step${i < k ? ' done' : i === k ? ' on' : ''}">${i < k ? icon('check') : '<i></i>'}${label()}</span>`).join('')}</div>`;
}

function candidateRow(c, primary = false) {
  const local = c.local === 'user' ? `<span class="wm-tag">${tr('Enregistré')}</span>` : c.local === 'bundled' ? `<span class="wm-tag">${tr('Fourni avec Waver')}</span>` : '';
  return `<div class="wm-cand"><div class="wm-cand-txt"><b>${esc(c.name)}</b><small>${[c.genre ? esc(c.genre) : '', c.match !== 'exact' ? tr('nom proche') : ''].filter(Boolean).join(' · ')}</small></div>
    ${local}<button class="btn${primary ? ' primary' : ''}" data-detect="${esc(c.artistId)}">${icon('sparkle')}${tr('Détecter')}</button></div>`;
}

function resultHtml() {
  const s = state.search, r = state.result, c = state.chosen;
  if (state.error) return `<div class="wm-card"><div class="wm-card-head">${badge('error')}<b>${esc(state.error)}</b></div></div>`;
  if (!s && !r) return '';
  if (s?.error && !r) {
    return `<div class="wm-card"><div class="wm-card-head">${badge('error')}<b>${tr('Recherche impossible')}</b></div><p class="wm-why">${tr('Vérifie ta connexion, puis réessaie dans quelques minutes.')}</p>
      <div class="wm-acts"><button class="btn" data-again>${icon('refresh')}${tr('Réessayer')}</button></div></div>`;
  }
  // homonymes, ou aucun nom identique : on laisse choisir, sans deviner
  if (s && !r && !state.busy) {
    if (!s.candidates.length) return `<div class="wm-card"><div class="wm-card-head">${badge('no_match')}<b>${tr('Aucun artiste « {q} » trouvé', { q: esc(s.query) })}</b></div></div>`;
    const exact = s.candidates.filter((x) => x.match === 'exact');
    const head = s.ambiguous
      ? `${badge('ambiguous')}<b>${tr('{n} artistes portent ce nom : choisis le bon', { n: exact.length })}</b>`
      : `${badge('no_match')}<b>${tr('Aucun artiste ne porte exactement ce nom. Artistes proches :')}</b>`;
    return `<div class="wm-card"><div class="wm-card-head">${head}</div><div class="wm-cands">${(s.ambiguous ? exact : s.candidates.slice(0, 6)).map((x) => candidateRow(x)).join('')}</div></div>`;
  }
  if (!c) return '';
  const sub = [c.genre ? esc(c.genre) : '', s?.ambiguous ? tr('choisi parmi des homonymes') : ''].filter(Boolean).join(' · ');
  const head = `<div class="wm-ident">
      <div><span class="wm-kicker">${tr('Artiste identifié')}</span><b class="wm-name">${esc(r?.name || c.name)}</b>${sub ? `<small>${sub}</small>` : ''}</div>
    </div>`;
  if (state.busy) return `<div class="wm-card">${head}${stepsHtml()}</div>`;
  if (!r) return `<div class="wm-card">${head}</div>`;
  const url = logoUrlOf(r);
  const preview = url ? `<div class="wm-preview bg-${state.bg}${r.tone === 'dark' ? ' dark-ink' : ''}"><img src="${esc(url)}" alt="${esc(r.name || c.name)}"></div>
      <div class="wm-bgs" role="radiogroup" aria-label="${tr('Fond de l’aperçu')}">${[['dark', tr('Sombre')], ['light', tr('Clair')], ['check', tr('Damier')]].map(([k, l]) => `<button class="wm-bg ${k}${state.bg === k ? ' on' : ''}" data-bg="${k}" title="${l}" aria-label="${l}"></button>`).join('')}</div>` : '';
  const again = `<button class="btn ghost" data-redetect>${icon('refresh')}${tr('Relancer la détection')}</button>`;
  // pas de détails techniques (source, adresse, mesures) : le statut et l'aperçu suffisent
  const why = r.status === 'error' ? `<p class="wm-why">${tr('Vérifie ta connexion, puis réessaie dans quelques minutes.')}</p>` : '';
  let acts = '';
  if (r.status === 'found') acts = `<button class="btn primary" data-save>${icon('download')}${tr('Télécharger et enregistrer')}</button>${again}`;
  else if (r.status === 'unverified' && r.staged && r.verification?.level === 'suspect') acts = `<button class="btn primary" data-valid="1">${icon('check')}${tr('C’est bien son logo')}</button><button class="btn" data-valid="0">${icon('close')}${tr('Ce n’est pas un logo')}</button>${again}`;
  else if (r.status === 'downloaded') {
    const mine = (wordmarkIndex().items || []).some((x) => x.source === 'user' && x.artistId === r.artistId);
    acts = `<button class="btn" data-open-artist="${esc(r.name || c.name)}">${icon('user')}${tr('Voir la page de l’artiste')}</button>${mine ? `<button class="btn ghost" data-remove="${esc(r.artistId)}">${icon('trash')}${tr('Retirer')}</button>` : ''}${again}`;
  } else acts = again;
  return `<div class="wm-card">${head}
    <div class="wm-res"><div class="wm-card-head">${badge(r.status)}<b>${esc(statusTitle(r))}</b></div>${why}
      ${preview}
      <div class="wm-acts">${acts}</div></div></div>`;
}
function statusTitle(r) {
  if (r.status === 'found') return tr('Logo officiel trouvé et vérifié');
  if (r.status === 'downloaded') return r.bundled ? tr('Déjà fourni avec Waver : rien à télécharger') : tr('Enregistré dans ta bibliothèque de logos');
  if (r.status === 'not_found') return tr('Pas de logo officiel pour cet artiste');
  if (r.status === 'unverified') return r.staged ? tr('Logo trouvé, à confirmer') : tr('Impossible de confirmer');
  return tr('La détection a échoué');
}

function gridHtml() {
  const items = (wordmarkIndex().items || []).filter((it) => state.filter === 'all' || (state.filter === 'user' ? it.source === 'user' : it.source === 'bundled'));
  if (!items.length) return `<p class="wm-empty">${state.filter === 'user' ? tr('Aucun logo enregistré pour l’instant : cherche un artiste ci-dessus.') : tr('Aucun logo.')}</p>`;
  // nom affiché : celui de l'artiste dans Waver (étiquette du manifeste pour les logos fournis), sinon celui d'Apple
  const shown = (it) => it.label || it.name || it.key;
  return `<div class="wm-grid">${items.map((it) => `<article class="wm-tile${it.tone === 'dark' ? ' dark-ink' : ''}">
      <div class="wm-tile-art"><img src="${esc(it.url)}" alt="${esc(shown(it))}" loading="lazy"></div>
      <div class="wm-tile-meta"><b>${esc(shown(it))}</b>
        <small>${it.source === 'user' ? tr('Enregistré le {d}', { d: esc(when(it.savedAt)) }) : tr('Fourni avec Waver')}</small></div>
      <div class="wm-tile-acts">
        ${it.label || it.name ? `<button class="icon-btn sm" data-open-artist="${esc(it.label || it.name)}" title="${tr('Voir la page de l’artiste')}">${icon('user')}</button>` : ''}
        ${it.artistId ? `<button class="icon-btn sm" data-recheck="${esc(it.artistId)}" data-name="${esc(it.name)}" title="${tr('Relancer la détection')}">${icon('refresh')}</button>` : ''}
        ${it.source === 'user' ? `<button class="icon-btn sm" data-remove="${esc(it.artistId)}" title="${tr('Retirer')}">${icon('trash')}</button>` : ''}
      </div></article>`).join('')}</div>`;
}

function scanHtml() {
  const sc = ctx.wmSnap?.scan || {};
  if (sc.running) {
    const pct = sc.total ? Math.round((sc.done / sc.total) * 100) : 0;
    return `<div class="import-status"><span class="num">${tr('{done} / {total} artistes · {cur}', { done: sc.done, total: sc.total, cur: esc(sc.current || '') })}</span>
      <div class="import-bar"><i style="--p:${pct}%"></i></div></div><div class="wm-acts"><button class="btn ghost" data-scan-stop>${icon('close')}${tr('Arrêter')}</button></div>`;
  }
  const done = sc.total ? `<p class="wm-why">${tr('Dernière analyse : {n} sur {total} artistes, {found} nouveaux logos', { n: sc.done, total: sc.total, found: sc.found || 0 })}</p>` : '';
  return `${done}<div class="wm-acts"><button class="btn" data-scan>${icon('sparkle')}${tr('Analyser mes artistes')}</button></div>`;
}

function historyHtml() {
  const h = ctx.wmSnap?.history || [];
  if (!h.length) return `<p class="wm-empty">${tr('Aucune recherche pour l’instant.')}</p>`;
  return `<div class="wm-hist">${h.slice(0, 20).map((e) => `<button class="wm-hrow" data-q="${esc(e.q || e.name || '')}">
      <span class="wm-hq">${esc(e.q || e.name || '')}</span>${e.name && normName(e.name) !== normName(e.q) ? `<span class="wm-hn">→ ${esc(e.name)}</span>` : ''}
      ${badge(e.status)}<span class="wm-ht num">${esc(when(e.at))}</span></button>`).join('')}</div>`;
}

// artistes de ta bibliothèque, du plus présent au moins présent (les titres à plusieurs artistes comptent pour chacun)
function libraryArtists() {
  const count = new Map();
  for (const t of ctx.lib.tracks) for (const a of artistsOf(t)) if (a.name && !/^(artiste inconnu|unknown artist)$/i.test(a.name)) count.set(a.name, (count.get(a.name) || 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 80).map(([n]) => n);
}

async function runSearch(q) {
  q = String(q || '').trim();
  if (!q || state.busy) return;
  Object.assign(state, { query: q, search: null, chosen: null, result: null, busy: true, step: 'search', error: '' });
  paintAll();
  let r;
  try { r = await ctx.api.wordmarks.search(q); } catch (e) { r = { query: q, candidates: [], error: { message: String(e.message || e) } }; }
  state.search = r;
  state.busy = false;
  if (!r.error && r.best && !r.ambiguous) return runDetect(r.best);
  paintAll();
}
async function runDetect(c, force = false) {
  if (!c || (state.busy && state.chosen?.artistId !== c.artistId)) return;
  Object.assign(state, { chosen: c, result: null, busy: true, step: 'page', error: '' });
  paintAll();
  try {
    state.result = await ctx.api.wordmarks.detect({ artistId: c.artistId, name: c.name, storefront: c.storefront || 'us', force, q: state.query });
  } catch (e) { state.result = { artistId: c.artistId, name: c.name, status: 'error', reason: String(e.message || e) }; }
  state.busy = false;
  paintAll();
}

export function renderWordmarks(view, arg) {
  ctx.page = { ids: [] };
  view.innerHTML = `
    ${pageHead(tr('Logos d’artistes'), { sub: tr('Les logos officiels des artistes, détectés, vérifiés, puis gardés sur ton ordinateur.') })}
    <div class="form wm-page">
      <section class="form-section">
        <form class="import-input" id="wmForm" autocomplete="off">
          <label class="import-field">${icon('search')}<input id="wmQuery" type="search" placeholder="${esc(tr('Nom d’un artiste…'))}" spellcheck="false" value="${esc(state.query)}"></label>
          <button class="btn primary" id="wmGo" type="submit">${tr('Rechercher')}</button>
        </form>
        <div id="wmResult"></div>
      </section>
      <section class="form-section">
        ${sectionHead(tr('Ta bibliothèque de logos'), `<div class="seg wm-filter">${[['all', tr('Tous')], ['user', tr('Enregistrés')], ['bundled', tr('Fournis')]].map(([k, l]) => `<button data-filter="${k}" class="${state.filter === k ? 'on' : ''}">${l}</button>`).join('')}</div>`)}
        <p class="wm-count" id="wmCount"></p>
        <div id="wmGrid"></div>
      </section>
      <section class="form-section">
        ${sectionHead(tr('Analyse de ta bibliothèque'))}
        <p class="wm-lead">${tr('Cherche le logo de chaque artiste de ta bibliothèque, un par un, à un rythme raisonnable. Seuls les artistes identifiés sans ambiguïté et les logos vérifiés sont enregistrés.')}</p>
        <div id="wmScan"></div>
      </section>
      <section class="form-section">
        ${sectionHead(tr('Historique des recherches'), `<button class="text-btn" data-clear-history>${tr('Effacer')}</button>`)}
        <div id="wmHistory"></div>
      </section>
    </div>
    <p class="fine-print">${icon('info')}${tr('Les logos restent la propriété des artistes et de leurs ayants droit : Waver les garde pour ton usage personnel, dans ton dossier de données.')}</p>`;
  const $ = (s) => view.querySelector(s);

  paintAll = () => {
    if (!view.isConnected || !$('#wmResult')) return;
    $('#wmResult').innerHTML = resultHtml();
    const items = wordmarkIndex().items || [];
    const user = items.filter((x) => x.source === 'user').length, pack = items.length - user;
    $('#wmCount').textContent = tr('{user} enregistrés · {pack} fournis avec Waver', { user, pack });
    $('#wmGrid').innerHTML = gridHtml();
    $('#wmScan').innerHTML = scanHtml();
    $('#wmHistory').innerHTML = historyHtml();
    $('#wmGo').disabled = state.busy;
  };
  const paintStep = () => { const card = $('#wmResult .wm-card'); const st = card?.querySelector('.wm-steps'); if (st) st.outerHTML = stepsHtml(); };
  paintAll();

  const onSubmit = (e) => { e.preventDefault(); runSearch($('#wmQuery').value); };
  const onClick = async (e) => {
    const t = (sel) => e.target.closest(sel);
    let b;
    if ((b = t('[data-detect]'))) { const c = state.search?.candidates.find((x) => x.artistId === b.dataset.detect); if (c) runDetect(c); return; }
    if (t('[data-again]')) { runSearch(state.query); return; }
    if (t('[data-redetect]')) { runDetect(state.chosen, true); return; }
    if ((b = t('[data-recheck]'))) {
      view.scrollTo({ top: 0, behavior: ctx.settings.get('reduceMotion') ? 'auto' : 'smooth' });
      Object.assign(state, { query: b.dataset.name || '', search: null });
      const q = $('#wmQuery'); if (q) q.value = state.query;
      runDetect({ artistId: b.dataset.recheck, name: b.dataset.name || '' }, true);
      return;
    }
    if (t('[data-save]')) {
      b = t('[data-save]'); b.disabled = true; state.busy = true; state.step = 'save'; paintAll();
      const r = await ctx.api.wordmarks.save(state.result.artistId);
      state.busy = false;
      if (r?.ok) { state.result = r.check; toast(tr('Logo enregistré : {name}', { name: r.check.name }), { icon: 'check' }); } else toast(r?.error || tr('Enregistrement impossible'), { icon: 'warning' });
      paintAll();
      return;
    }
    if ((b = t('[data-valid]'))) {
      const r = await ctx.api.wordmarks.validate(state.result.artistId, b.dataset.valid === '1');
      if (r?.ok) state.result = r.check; else toast(r?.error || tr('Action impossible'), { icon: 'warning' });
      paintAll();
      return;
    }
    if ((b = t('[data-remove]'))) {
      await ctx.api.wordmarks.remove(b.dataset.remove);
      if (state.result?.artistId === b.dataset.remove) state.result = null;
      toast(tr('Logo retiré'));
      return;
    }
    if ((b = t('[data-open-artist]'))) { ctx.router.go('artist', b.dataset.openArtist); return; }
    if ((b = t('[data-bg]'))) { state.bg = b.dataset.bg; paintAll(); return; }
    if ((b = t('[data-filter]'))) { state.filter = b.dataset.filter; view.querySelectorAll('[data-filter]').forEach((x) => x.classList.toggle('on', x === b)); $('#wmGrid').innerHTML = gridHtml(); return; }
    if (t('[data-scan]')) {
      const names = libraryArtists();
      if (!names.length) { toast(tr('Ta bibliothèque est vide')); return; }
      const sc = await ctx.api.wordmarks.scan(names);
      if (sc && !sc.running && !sc.total) toast(tr('Tous tes artistes ont déjà été analysés'), { icon: 'check' });
      return;
    }
    if (t('[data-scan-stop]')) { ctx.api.wordmarks.cancelScan(); toast(tr('L’analyse s’arrête après l’artiste en cours')); return; }
    if (t('[data-clear-history]')) { await ctx.api.wordmarks.clearHistory(); return; }
    if ((b = t('[data-q]'))) { const q = $('#wmQuery'); if (q) q.value = b.dataset.q; view.scrollTo({ top: 0 }); runSearch(b.dataset.q); }
  };
  const offs = [
    ctx.api.wordmarks.onProgress((p) => {
      if (!state.busy || !p?.step || p.step === 'done') return;
      if (p.artistId && state.chosen && p.artistId !== state.chosen.artistId) return; // progression d'une autre détection (analyse)
      if (!p.artistId && p.q && normName(p.q) !== normName(state.query)) return;
      state.step = p.step;
      paintStep();
    }),
  ];
  const onIndex = () => paintAll();
  ctx.wmListeners.add(onIndex);

  if (arg && String(arg).trim() && normName(arg) !== normName(state.query)) {
    const q = String(arg).trim();
    $('#wmQuery').value = q;
    runSearch(q);
  } else if (!state.query) requestAnimationFrame(() => $('#wmQuery')?.focus());

  return combine(listen($('#wmForm'), 'submit', onSubmit), listen(view, 'click', onClick), ...offs, () => { ctx.wmListeners.delete(onIndex); paintAll = () => {}; });
}

