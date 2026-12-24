// Égaliseur compact (façon Liner) : s'ouvre sous son bouton, dans la barre du lecteur. Préréglages rangés par
// onglets, 10 curseurs verticaux, EQ automatique, réglages enregistrés (Perso). Le préampli se règle
// tout seul d'après la courbe.
import { $, esc } from '../core/dom.js';
import { tr } from '../core/i18n.js';
import { ctx } from '../context.js';
import { icon } from '../ui/icons.js';
import { EQ_BANDS, EQ_PRESETS, EQ_TABS as TABS, autoPreamp } from '../engine/eq.js';
import { toast, promptText } from '../ui/overlays.js';

const RANGE = 12;
const W = 304;
const fmt = (v) => (v > 0 ? `+${v}` : `${v}`).replace('.', tr(','));
const hz = (f) => (f >= 1000 ? `${f / 1000}k` : `${f}`);
const pos = (v) => ((RANGE - v) / (2 * RANGE)).toFixed(4);

// EQ automatique : nom du style reconnu (engine/auto-eq.js)
const STYLE_NAMES = {
  neutral: () => tr('Neutre'), rap: () => tr('Rap'), trap: () => tr('Trap'), rnb: () => tr('R&B'), pop: () => tr('Pop'),
  electro: () => tr('Électro'), rock: () => tr('Rock'), metal: () => tr('Metal'), afro: () => tr('Afro'), jazz: () => tr('Jazz'),
  cinema: () => tr('Cinéma'), acoustic: () => tr('Acoustique'), chill: () => tr('Chill'), vocal: () => tr('Voix'),
};
function autoInfo() {
  const p = ctx.player;
  if (!p.cfg.autoEq) return tr('Une courbe adaptée au style de chaque morceau : rap, rock, jazz, électro…');
  const st = p.autoState;
  if (!p.current) return tr('Lance un titre : son style sera reconnu');
  if (!st || st.pending) return tr('Recherche du style…');
  if (st.from === 'none') return tr('Style inconnu : courbe neutre');
  const name = (STYLE_NAMES[st.id] || STYLE_NAMES.neutral)();
  return st.genre && st.genre.toLowerCase() !== name.toLowerCase() ? `${esc(name)} <span class="eq-auto-genre">· ${esc(st.genre)}</span>` : esc(name);
}

export function initEqPop() {
  const btn = $('#eqBtn');
  if (!btn) return;
  const { player } = ctx;
  const pop = document.createElement('div');
  pop.className = 'eq-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', tr('Égaliseur'));
  document.body.append(pop);
  let tab = 'genres', dragging = false;

  const isOpen = () => pop.classList.contains('open');
  const label = (n) => (EQ_PRESETS[n] && !player.cfg.custom?.[n] ? tr(n) : n);
  const presetTab = () => {
    const p = player.cfg.preset;
    return player.cfg.custom?.[p] ? 'perso' : TABS.plus.includes(p) ? 'plus' : 'genres';
  };

  function render() {
    const c = player.cfg, g = player.eqGains;
    const names = tab === 'perso' ? Object.keys(c.custom || {}) : TABS[tab];
    const tabs = [['genres', tr('Genres')], ['plus', tr('Améliorations')], ['perso', tr('Perso')]];
    pop.innerHTML = `
      <div class="eqp-head"><div><b>${tr('Égaliseur')}</b><small>${tr('Ajuster le son bande par bande')}</small></div>
        <button class="switch${c.eqOn ? ' on' : ''}" data-eqp="on" role="switch" aria-checked="${!!c.eqOn}" aria-label="${tr('Égaliseur')}"></button></div>
      <div class="eqp-auto${c.autoEq ? ' on' : ''}">${icon('sparkle')}<div><b>${tr('EQ automatique')}</b><small>${autoInfo()}</small></div>
        <button class="switch${c.autoEq ? ' on' : ''}" data-eqp="auto" role="switch" aria-checked="${!!c.autoEq}" aria-label="${tr('EQ automatique')}"></button></div>
      <div class="eqp-tabs" role="tablist">${tabs.map(([k, t]) => `<button role="tab" data-tab="${k}" class="${k === tab ? 'on' : ''}" aria-selected="${k === tab}">${t}</button>`).join('')}</div>
      <div class="eqp-presets">${names.map((n) => `<button data-preset="${esc(n)}" class="${n === c.preset ? 'on' : ''}" title="${esc(label(n))}">${esc(label(n))}</button>`).join('')}</div>
      ${tab === 'perso' ? `<div class="eqp-tools"><button data-eqp="save">${icon('plus')}${tr('Enregistrer ce réglage')}</button>
        <button data-eqp="del" title="${tr('Supprimer ce préréglage')}" aria-label="${tr('Supprimer ce préréglage')}"${c.custom?.[c.preset] ? '' : ' disabled'}>${icon('trash')}</button></div>` : ''}
      <div class="eqp-bands${c.eqOn ? '' : ' off'}">${EQ_BANDS.map((b, i) => `<div class="eqp-band" data-band="${i}">
        <span class="num">${fmt(g[i])}</span><div class="eqp-track"><i style="--y:${pos(g[i])}"></i></div><small class="num">${hz(b.f)}</small></div>`).join('')}</div>`;
  }

  // mise à jour sur place (sans tout redessiner : un curseur peut être en train d'être tiré)
  function update() {
    if (!isOpen()) return;
    const c = player.cfg, g = player.eqGains;
    for (const [k, on] of [['on', c.eqOn], ['auto', c.autoEq]]) {
      const s = pop.querySelector(`[data-eqp="${k}"]`);
      s?.classList.toggle('on', !!on); s?.setAttribute('aria-checked', !!on);
    }
    pop.querySelector('.eqp-auto')?.classList.toggle('on', !!c.autoEq);
    const info = pop.querySelector('.eqp-auto small');
    if (info) info.innerHTML = autoInfo();
    pop.querySelector('.eqp-bands')?.classList.toggle('off', !c.eqOn);
    pop.querySelectorAll('.eqp-band').forEach((el, i) => {
      el.querySelector('span').textContent = fmt(g[i]);
      el.querySelector('i').style.setProperty('--y', pos(g[i]));
    });
    pop.querySelectorAll('[data-preset]').forEach((b) => b.classList.toggle('on', b.dataset.preset === c.preset));
    const del = pop.querySelector('[data-eqp="del"]');
    if (del) del.disabled = !c.custom?.[c.preset];
  }

  function applyPreset(name) {
    const custom = player.cfg.custom?.[name];
    const gains = custom ? custom.gains : EQ_PRESETS[name];
    if (!gains) return;
    player.leaveAutoEq();
    player.setEqAll(gains);
    player.setAudio({ preset: name, preamp: custom ? custom.preamp : autoPreamp(gains), eqOn: true });
  }
  // bande tirée à la main : l'EQ automatique s'arrête, le préréglage devient « Manuel »
  function setBand(i, v) {
    v = Math.round(Math.max(-RANGE, Math.min(RANGE, v)) * 2) / 2;
    if (v === player.eqGains[i]) return;
    player.leaveAutoEq();
    player.setEq(i, v);
    player.setAudio({ preset: 'Manuel', preamp: autoPreamp(player.eqGains), eqOn: true });
  }
  // « Perso » : la courbe actuelle sous un nom, retrouvée ici ensuite
  async function savePreset() {
    const c = player.cfg;
    const gains = [...player.eqGains], preamp = c.preamp;
    close();
    const name = await promptText({ title: tr('Enregistrer le préréglage'), value: c.custom?.[c.preset] ? c.preset : '', placeholder: tr('Nom du préréglage'), ok: tr('Enregistrer') });
    if (!name) return;
    player.leaveAutoEq();
    player.setEqAll(gains);
    player.setAudio({ custom: { ...c.custom, [name]: { gains, preamp } }, preset: name });
    toast(tr('Préréglage « {name} » enregistré', { name }), { icon: 'check' });
    open();
  }
  function deletePreset() {
    const name = player.cfg.preset, custom = { ...player.cfg.custom };
    if (!custom[name]) return;
    delete custom[name];
    player.setAudio({ custom, preset: 'Manuel' });
    render();
    toast(tr('« {name} » supprimé', { name }));
  }

  function place() {
    const r = btn.getBoundingClientRect();
    pop.style.top = `${Math.round(r.bottom + 8)}px`;
    pop.style.left = `${Math.round(Math.max(8, Math.min(innerWidth - W - 8, r.left + r.width / 2 - W / 2)))}px`;
  }
  function open() { tab = presetTab(); render(); place(); pop.classList.add('open'); btn.classList.add('on'); }
  function close() { pop.classList.remove('open'); btn.classList.remove('on'); }

  btn.addEventListener('click', (e) => { e.stopPropagation(); if (isOpen()) close(); else open(); });
  document.addEventListener('pointerdown', (e) => { if (isOpen() && !pop.contains(e.target) && !btn.contains(e.target)) close(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isOpen()) close(); });
  addEventListener('resize', () => { if (isOpen()) place(); });

  pop.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.tab) { tab = t.dataset.tab; render(); return; }
    if (t.dataset.preset != null) { applyPreset(t.dataset.preset); return; }
    const act = t.dataset.eqp;
    if (act === 'on') player.setAudio({ eqOn: !player.cfg.eqOn });
    else if (act === 'auto') player.setAutoEq(!player.cfg.autoEq);
    else if (act === 'save') savePreset();
    else if (act === 'del') deletePreset();
  });
  // curseurs : glisser (ou cliquer) sur la piste ; double-clic : 0 dB
  pop.addEventListener('pointerdown', (e) => {
    const track = e.target.closest('.eqp-track');
    if (!track) return;
    const band = track.closest('.eqp-band'), i = +band.dataset.band;
    const at = (ev) => { const r = track.getBoundingClientRect(); setBand(i, RANGE - ((ev.clientY - r.top) / r.height) * 2 * RANGE); };
    e.preventDefault();
    track.setPointerCapture(e.pointerId);
    dragging = true; band.classList.add('drag');
    at(e);
    const move = (ev) => at(ev);
    const up = () => {
      dragging = false; band.classList.remove('drag');
      track.removeEventListener('pointermove', move); track.removeEventListener('pointerup', up); track.removeEventListener('pointercancel', up);
    };
    track.addEventListener('pointermove', move); track.addEventListener('pointerup', up); track.addEventListener('pointercancel', up);
  });
  pop.addEventListener('dblclick', (e) => { const band = e.target.closest('.eqp-band'); if (band) setBand(+band.dataset.band, 0); });

  player.on('audio', update);
  player.on('autoeq', update);
  return { open, close, isOpen, get dragging() { return dragging; } };
}
