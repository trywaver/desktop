// Importer : recréer une playlist depuis un lien ou un fichier, ou ajouter des dossiers locaux.
// Les imports tournent en tâche de fond (state/imports.js) : la page montre ceux en cours et le compte rendu des
// derniers, avec les titres qui n'ont pas pu être retrouvés.
import { $, esc, plural, THUMB } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon } from '../ui/icons.js';
import { toast, openModal, closeModal } from '../ui/overlays.js';
import { mosaic, pageHead, sectionHead } from '../ui/media.js';
import { openLink } from '../shell/links.js';
import { imports } from '../state/imports.js';
import { listen, combine } from './common.js';

const SERVICES = ['Waver', 'Apple Music', 'Spotify', 'YouTube', 'Deezer', 'SoundCloud'];
const SHOWN = 100; // titres manquants affichés d'un coup
const WHY = {
  notfound: () => tr('introuvable en ligne'), gone: () => tr('vidéo retirée ou privée'), stopped: () => tr('pas encore cherché'), download: () => tr('téléchargement impossible'),
};

// ---- import en cours ----
const stepText = (p) => ({
  queued: () => tr('En attente'), reading: () => tr('Lecture de la playlist…'), waiting: () => tr('Pas de connexion : l’import reprendra tout seul'), saving: () => tr('Enregistrement…'),
  downloading: () => tr('Téléchargement : {done} / {total}', { done: p.done, total: p.total }),
}[p.state] || (() => `${p.done} / ${p.total}${p.title ? ` · ${p.title}` : ''}`))();
const isWait = (p) => !p.total || ['queued', 'reading', 'saving'].includes(p.state);
function activeCard(p) {
  return `<article class="imp" data-imp="${p.id}" data-state="${p.state}">
    <div class="imp-head"><div class="imp-t"><b>${esc(p.name || tr('Nouvelle playlist'))}</b><small class="num">${esc(stepText(p))}</small></div>
      <div class="imp-acts">${p.total && p.done ? `<button class="btn ghost" data-imp-stop="keep">${tr('Garder et arrêter')}</button>` : ''}<button class="btn ghost" data-imp-stop="drop">${tr('Annuler')}</button></div></div>
    <div class="import-bar${isWait(p) ? ' wait' : ''}"><i style="--p:${p.total ? (p.done / p.total) * 100 : 0}%"></i></div></article>`;
}

// ---- compte rendu ----
function reportCard(r) {
  const pl = ctx.col.playlist(r.playlistId), n = r.missing.length;
  const facts = [plural(r.ids.length, 'titre importé', 'titres importés'), n && plural(n, 'manquant', 'manquants'), r.duplicates && plural(r.duplicates, 'doublon regroupé', 'doublons regroupés')].filter(Boolean);
  // le service n'a pas tout montré : on le dit, avec la façon d'avoir la suite
  const cut = r.limited ? tr('Spotify ne montre que les {n} premiers titres d’une playlist. Pour l’avoir en entier, exporte-la en CSV puis importe le fichier.', { n: r.limited })
    : r.announced > r.total ? tr('La page du service n’a donné que {n} titres sur {total}. Pour l’avoir en entier, exporte-la en CSV puis importe le fichier.', { n: r.total, total: r.announced }) : '';
  const again = r.missing.some((m) => m.why !== 'gone');
  return `<article class="imp done" data-imp="${r.id}">
    <div class="imp-head">${pl ? `<span class="imp-art">${mosaic(ctx.col.playlistCovers(pl), pl.name, THUMB)}</span>` : ''}<div class="imp-t"><b>${esc(pl?.name || r.name)}</b><small>${facts.join(' · ')}</small></div>
      <div class="imp-acts">${again ? `<button class="btn ghost" data-imp-retry>${icon('refresh')}${tr('Réessayer')}</button>` : ''}${pl ? `<button class="btn" data-go="playlist" data-arg="${esc(pl.id)}">${tr('Ouvrir')}</button>` : ''}<button class="icon-btn sm" data-imp-forget title="${tr('Retirer de la liste')}">${icon('close')}</button></div></div>
    ${cut ? `<p class="imp-note">${icon('info')}<span>${cut}</span></p>` : ''}
    ${n ? `<details class="imp-miss"><summary>${icon('chevR')}${plural(n, 'titre manquant', 'titres manquants')}</summary><ol>${missingRows(r, SHOWN)}</ol></details>` : ''}</article>`;
}
const missingRows = (r, max) => r.missing.slice(0, max).map((m) => `<li><span class="num">${m.n}</span><span class="imp-mt"><b>${esc(m.title)}</b><small>${[m.artist && esc(m.artist), WHY[m.why]?.()].filter(Boolean).join(' · ')}</small></span><button class="icon-btn xs" data-imp-search="${esc(`${m.title} ${m.artist}`.trim())}" title="${tr('Rechercher')}">${icon('search')}</button></li>`).join('')
  + (r.missing.length > max ? `<li class="more"><button class="text-btn" data-imp-all>${tr('Tout afficher')}</button></li>` : '');

const failText = (f) => (navigator.onLine ? (f.error && !/^HTTP (?!40[0-4]|410)|fetch|ENOTFOUND/i.test(f.error) ? tr('Waver n’a pas pu lire ce lien. Vérifie que la playlist est publique, puis réessaie.') : tr('Le service n’a pas répondu. Réessaie dans un moment.')) : tr('Vérifie ta connexion, puis réessaie.'));
function listHtml() {
  return (imports.failed ? `<p class="imp-note bad" role="alert">${icon('warning')}<span>${failText(imports.failed)}</span></p>` : '')
    + [...imports.active.values()].map(activeCard).join('') + imports.reports.map(reportCard).join('');
}

// Fichier à plusieurs playlists (données Spotify) : lesquelles ?
async function pickLists(r) {
  if (r.canceled) return;
  if (r.error) return toast(r.error === 'empty' ? tr('Aucun titre reconnu dans ce fichier') : r.error === 'format' ? tr('Format de fichier non pris en charge') : tr('Fichier illisible'), { icon: 'warning' });
  if (r.lists.length === 1) return void imports.lists(r.token, [0]);
  const card = openModal(`<h2>${tr('Quelles playlists importer ?')}</h2>
    <div class="pick-lists">${r.lists.map((l, i) => `<label><input type="checkbox" value="${i}" checked><b>${esc(l.name)}</b><small>${plural(l.count, 'titre', 'titres')}</small></label>`).join('')}</div>
    <div class="modal-foot"><button class="btn ghost" data-m="none">${tr('Tout décocher')}</button><button class="btn primary" data-m="ok">${tr('Importer')}</button></div>`);
  card.onclick = (e) => {
    const m = e.target.closest('[data-m]')?.dataset.m, boxes = [...card.querySelectorAll('input')];
    if (m === 'none') { const on = boxes.every((b) => !b.checked); boxes.forEach((b) => { b.checked = on; }); e.target.textContent = on ? tr('Tout décocher') : tr('Tout cocher'); }
    if (m === 'ok') { const ids = boxes.filter((b) => b.checked).map((b) => +b.value); closeModal(); if (ids.length) imports.lists(r.token, ids); }
  };
  return undefined;
}
/** liste de titres déposée dans la fenêtre (shell/input.js) */
export async function importFile(file) { ctx.router.go('import'); await pickLists(await ctx.api.imports.readFile(file)); }

async function start(url) {
  if (openLink(url)) return; // lien de partage de Waver
  if (!url) return;
  const input = $('#importUrl');
  if (input) input.value = '';
  const r = await imports.link(url);
  if (!r?.ok && !r?.canceled && !r?.busy && $('#importUrl') && !$('#importUrl').value) $('#importUrl').value = url;
}

export function renderImport(view) {
  ctx.page = { ids: [] };
  const mode = ctx.settings.get('importMode');
  const choice = (k, title, text) => `<button class="choice${mode === k ? ' on' : ''}" data-mode="${k}" role="radio" aria-checked="${mode === k}"><b>${title}</b><span>${text}</span></button>`;
  view.innerHTML = `
    ${pageHead(tr('Importer'), { sub: tr('Recrée une playlist dans ta bibliothèque, à partir de son lien ou d’un fichier.') })}
    <div class="form">
      <section class="form-section">
        <div class="import-input">
          <label class="import-field">${icon('link')}<input id="importUrl" type="url" placeholder="https://…" autocomplete="off" spellcheck="false"></label>
          <button class="btn primary" id="importGo">${tr('Importer')}</button>
          <button class="btn" id="importFile">${icon('list')}${tr('Depuis un fichier')}</button>
        </div>
        <p class="import-services">${tr('Liens acceptés : {list}.', { list: SERVICES.join(', ') })} ${tr('Fichiers : CSV, JSON, M3U, TXT.')}</p>
        <div id="imports" aria-live="polite">${listHtml()}</div>
      </section>

      <section class="form-section">
        ${sectionHead(tr('Mode d’import'))}
        <div class="choices" role="radiogroup">
          ${choice('stream', tr('En ligne'), tr('Les titres sont ajoutés à ta bibliothèque et lus en streaming. Rien n’est stocké sur le disque.'))}
          ${choice('download', tr('Hors ligne'), tr('Chaque titre est téléchargé dans ton dossier Waver pour être écouté sans connexion.'))}
        </div>
      </section>

      <section class="form-section">
        ${sectionHead(tr('Fichiers de ton ordinateur'))}
        <div class="set-row"><div class="set-main"><div><b>${tr('Dossiers de musique')}</b>
          <small>${tr('MP3, FLAC, ALAC, AAC, OGG, Opus, WAV, AIFF. Pochettes et tags sont lus automatiquement ; tu peux aussi glisser un dossier dans la fenêtre.')}</small></div>
          <button class="btn" data-action="add-folder">${icon('plus')}${tr('Ajouter un dossier')}</button></div></div>
      </section>
    </div>
    <p class="fine-print">${icon('info')}${tr('La recherche et la lecture en ligne s’appuient aujourd’hui sur des services tiers (YouTube Music via yt-dlp). Respecte les conditions d’utilisation de ces services et les droits des artistes.')}</p>`;

  const input = $('#importUrl');
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') start(input.value.trim()); });
  // avancement : seuls le texte et la barre changent ; la liste n'est refaite que si un import commence, finit ou change d'étape
  const host = $('#imports');
  const redraw = () => { const open = [...host.querySelectorAll('details[open]')].map((d) => d.closest('[data-imp]').dataset.imp); host.innerHTML = listHtml(); for (const id of open) host.querySelector(`[data-imp="${id}"] details`)?.setAttribute('open', ''); };
  const step = (p) => {
    const el = host.querySelector(`[data-imp="${p.id}"]:not(.done)`);
    if (!el || el.dataset.state !== p.state || !el.querySelector('[data-imp-stop="keep"]') !== !(p.total && p.done)) return redraw();
    el.querySelector('small').textContent = stepText(p);
    el.querySelector('.import-bar i').style.setProperty('--p', `${p.total ? (p.done / p.total) * 100 : 0}%`);
  };
  return combine(imports.on('change', redraw), imports.on('progress', step), listen(view, 'click', async (e) => {
    if (e.target.closest('#importGo')) return start(input.value.trim());
    if (e.target.closest('#importFile')) return pickLists(await ctx.api.imports.openFile());
    const id = e.target.closest('[data-imp]')?.dataset.imp;
    if (id) {
      const stop = e.target.closest('[data-imp-stop]')?.dataset.impStop, q = e.target.closest('[data-imp-search]')?.dataset.impSearch;
      if (stop) return imports.stop(id, stop === 'keep');
      if (q) return ctx.actions.search(q);
      if (e.target.closest('[data-imp-retry]')) return imports.retry(id);
      if (e.target.closest('[data-imp-forget]')) return imports.forget(id);
      if (e.target.closest('[data-imp-all]')) { e.target.closest('ol').innerHTML = missingRows(imports.reports.find((r) => r.id === id), Infinity); return undefined; }
    }
    const m = e.target.closest('[data-mode]');
    if (m) {
      ctx.settings.set('importMode', m.dataset.mode);
      view.querySelectorAll('[data-mode]').forEach((b) => { const on = b === m; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
    }
  }));
}
