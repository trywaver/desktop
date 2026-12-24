// Son : traitements de lecture, qualité du streaming et sortie audio. L'égaliseur est dans la barre du lecteur
// (shell/eq-pop.js).
import { $, $$, esc } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon } from '../ui/icons.js';
import { toast } from '../ui/overlays.js';
import { listOutputs, canChooseOutput } from '../shell/dock.js';
import { pageHead, sectionHead } from '../ui/media.js';
import { listen, combine } from './common.js';

const comma = (s) => String(s).replace('.', tr(','));

// qualité du streaming : ce que donne réellement chaque réglage (flux YouTube : Opus 251, AAC 140, Opus 249)
const QUALITIES = [
  ['max', tr('Maximale'), '160 kb/s · Opus', '48 kHz'],
  ['standard', tr('Standard'), '128 kb/s · AAC', `${comma('44.1')} kHz`],
  ['eco', tr('Économie'), '50 kb/s · Opus', '48 kHz'],
];

// ce qui se passe entre deux titres : un seul choix à la fois, chacun dit ce qu'il fait (aussi dans Ctrl+K)
export const transitions = () => [
  ['off', tr('Aucune'), tr('Chaque titre se termine avant que le suivant commence. Un court silence peut s’entendre.')],
  ['gapless', tr('Sans blanc'), tr('Le titre suivant démarre à l’instant exact où le précédent finit, sans silence ni mélange.')],
  ['crossfade', tr('Fondu'), tr('Les titres se chevauchent en fondu. Les pistes qui se suivent dans un album restent sans blanc.')],
  ['dj', tr('Mix DJ'), tr('Les rythmes sont alignés et les basses échangées. Les pistes qui se suivent dans un album restent sans blanc.')],
];

export function renderSound(view) {
  const { player } = ctx;
  const c = player.cfg;
  ctx.page = { ids: [] };
  const sw = (key) => `<button class="switch${player.audioOn(key) ? ' on' : ''}" data-snd="${key}" role="switch" aria-checked="${player.audioOn(key)}"></button>`;
  // curseur qui dépend d'un choix : il n'apparaît que quand il sert
  const range = (key, name, min, max, step, shown) => `<div class="set-reveal${shown ? ' open' : ''}" data-reveal="${key}"${shown ? '' : ' inert'}><div><div class="rng-row"><span>${name}</span>
    <input type="range" class="rng" data-rng="${key}" min="${min}" max="${max}" step="${step}" value="${c[key]}" style="--p:${(c[key] - min) / (max - min)}" aria-label="${name}"><output data-out="${key}">${OUT[key](c[key])}</output></div></div></div>`;
  const row = (key, title, sub, extra = '') => `<div class="set-row" data-row="${key}">
    <div class="set-main"><div><b>${title}</b><small>${sub}</small></div>${sw(key)}</div>${extra}</div>`;
  const width = c.width ?? 1, links = transitions();

  view.innerHTML = `
    ${pageHead(tr('Son'), { sub: tr('Tout s’applique en direct, sans couper la musique.') })}
    <div class="form snd">
      <section class="form-section">
        ${sectionHead(tr('Lecture'))}
        <div class="set-row" data-row="transition">
          <div class="set-main"><div><b>${tr('Transition entre les titres')}</b><small class="tr-sub">${links.map(([k, , sub]) => `<span data-tr-sub="${k}">${sub}</span>`).join('')}</small></div>
            <div class="seg tseg" role="radiogroup" aria-label="${tr('Transition entre les titres')}">${links.map(([k, name]) => `<button data-tr="${k}" role="radio">${name}</button>`).join('')}</div></div>
          ${range('xfade', tr('Durée du fondu'), 1, 12, 1, c.transition === 'crossfade')}
        </div>
        ${row('softPause', tr('Fondu à la pause'), tr('Le son s’éteint et revient en douceur au lieu d’être coupé net.'))}
        ${row('autoplay', tr('Lecture automatique'), tr('Quand la file est terminée, Waver continue avec des titres similaires.'))}
      </section>

      <section class="form-section">
        ${sectionHead(tr('Traitement du son'))}
        ${row('normalize', tr('Normalisation du volume'), tr('Tous les titres sont joués au même niveau sonore.'))}
        ${row('limiter', tr('Protection anti-saturation'), tr('Un limiteur retient les crêtes pour que le son ne sature jamais. Sans elle, le volume peut monter jusqu’à 200 %, au risque de saturer.'))}
        ${row('enhancer', tr('Rehausseur'), tr('Plus de clarté dans les aigus et un peu plus de corps dans le grave.'), range('enhance', tr('Intensité'), 0.05, 1, 0.05, c.enhancer))}
        <div class="set-row" data-row="width">
          <div class="set-main"><div><b>${tr('Largeur stéréo')}</b><small>${tr('100 % : le mix d’origine. Au-delà, une scène plus large, à écouter au casque.')}</small></div>
            <output class="wid-val num" id="widthOut">${Math.round(width * 100)} %</output></div>
          <div class="set-extra"><div class="rng-row"><span>${tr('Mono')}</span>
            <input type="range" class="rng" data-rng="width" min="0" max="2" step="0.05" value="${width}" style="--p:${width / 2}" title="${tr('Double-clic : 100 %')}"><span>${tr('Très large')}</span></div></div>
        </div>
      </section>

      <section class="form-section">
        ${sectionHead(tr('Qualité et sortie'))}
        <div class="set-row"><div class="set-main"><div><b>${tr('Qualité du streaming')}</b><small>${tr('Débit et fréquence d’échantillonnage des titres en ligne.')}</small></div>
          <div class="seg qseg" role="radiogroup" aria-label="${tr('Qualité du streaming')}">${QUALITIES.map(([k, name, rate, fmt]) => `<button data-q="${k}" role="radio" aria-checked="${c.quality === k}" class="${c.quality === k ? 'on' : ''}" title="${fmt}"><b>${name}</b><small class="num">${rate}</small></button>`).join('')}</div></div></div>
        <div class="set-row" id="sinkRow"><div class="set-main"><div><b>${tr('Sortie audio')}</b><small>${tr('Casque, enceinte, carte son — sans changer le réglage du système.')}</small></div>
          <div class="sel-wrap"><select id="sinkSel" class="select"></select>${icon('chevD')}</div></div></div>
        <p class="note">${icon('info')}${tr('Le moteur actuel rééchantillonne vers la fréquence de ta sortie : la lecture bit-perfect viendra avec le moteur natif.')}</p>
      </section>
    </div>`;

  const off = wireControls(view);
  sync();
  fillOutputs();
  return combine(off, player.on('audio', sync));
}

// valeur affichée à droite d'un curseur
const OUT = { xfade: (v) => `${v} s`, enhance: (v) => `${Math.round(v * 100)} %`, width: (v) => `${Math.round(v * 100)} %` };
// la page suit le lecteur (Ctrl+K peut changer les mêmes réglages)
const SWITCHES = ['softPause', 'autoplay', 'normalize', 'limiter', 'enhancer'];
function reveal(key, open) {
  const el = $(`[data-reveal="${key}"]`);
  if (!el) return;
  el.classList.toggle('open', open);
  el.inert = !open;
}
function sync() {
  const { player } = ctx, now = player.cfg.transition;
  SWITCHES.forEach((key) => $$(`[data-snd="${key}"]`).forEach((b) => { const on = player.audioOn(key); b.classList.toggle('on', on); b.setAttribute('aria-checked', on); }));
  $$('[data-tr]').forEach((b) => { const on = b.dataset.tr === now; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
  $$('[data-tr-sub]').forEach((x) => { const on = x.dataset.trSub === now; x.classList.toggle('on', on); x.setAttribute('aria-hidden', !on); });
  reveal('xfade', now === 'crossfade');
  reveal('enhance', player.audioOn('enhancer'));
}
function wireControls(view) {
  const { player } = ctx;
  $('#sinkSel', view).onchange = (e) => player.setAudio({ sinkId: e.target.value });
  const setRange = (inp, v) => {
    const key = inp.dataset.rng;
    inp.value = v;
    inp.style.setProperty('--p', (v - inp.min) / (inp.max - inp.min));
    const out = key === 'width' ? $('#widthOut') : $(`[data-out="${key}"]`);
    out.textContent = OUT[key](v);
    if (key === 'width') out.classList.toggle('mono', v === 0);
    player.setAudio({ [key]: v });
  };
  $$('.rng[data-rng]', view).forEach((inp) => inp.addEventListener('input', () => setRange(inp, parseFloat(inp.value))));
  $('.rng[data-rng="width"]', view).addEventListener('dblclick', (e) => setRange(e.currentTarget, 1));

  return listen(view, 'click', (e) => {
    const s = e.target.closest('[data-snd]');
    if (s) {
      const key = s.dataset.snd, on = player.toggleAudio(key);
      if (key === 'limiter') toast(on ? tr('Protection réactivée') : tr('Protection coupée : le volume peut monter jusqu’à 200 %'), { icon: on ? 'check' : 'warning' });
      return;
    }
    const link = e.target.closest('[data-tr]');
    if (link) { player.setAudio({ transition: link.dataset.tr }); return; }
    const q = e.target.closest('[data-q]');
    if (q) {
      player.setAudio({ quality: q.dataset.q });
      ctx.api.stream.setQuality(q.dataset.q);
      $$('[data-q]', view).forEach((b) => { b.classList.toggle('on', b === q); b.setAttribute('aria-checked', b === q); });
      toast(tr('Appliqué dès le prochain titre'));
    }
  });
}

async function fillOutputs() {
  const sel = $('#sinkSel');
  if (!sel) return;
  if (!canChooseOutput()) { $('#sinkRow').hidden = true; return; }
  const outs = await listOutputs();
  if (ctx.player.cfg.sinkId && !outs.some((o) => o.id === ctx.player.cfg.sinkId)) ctx.player.setAudio({ sinkId: '' });
  sel.innerHTML = `<option value="">${tr('Sortie du système')}</option>`
    + outs.map((o) => `<option value="${esc(o.id)}"${o.id === ctx.player.cfg.sinkId ? ' selected' : ''}>${esc(o.name)}</option>`).join('');
}
