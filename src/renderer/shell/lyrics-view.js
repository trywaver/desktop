// Affichage des paroles : LRC synchronisé (remplissage mot à mot) ou texte brut.
//
// Changement de ligne : la colonne est replacée tout de suite, puis chaque ligne visible rejoint sa nouvelle place avec
// un ressort (Web Animations sur « translate », confié au compositeur). La ligne chantée part la première, les suivantes
// la rejoignent en vague. Les déplacements d'une même ligne s'additionnent : une ligne rattrapée par la suivante en plein
// mouvement garde sa position ET sa vitesse, elle ne repart jamais à l'arrêt (voir #push).
// Éclairage des mots : le chemin de la lumière est calculé une fois, quand la ligne commence (#arm), puis joué par la
// carte graphique à la cadence de l'écran (#launch). À chaque image, l'interface n'a plus qu'à regarder l'heure.
// Mot tenu longtemps : ses lettres gonflent et s'éclairent l'une après l'autre. Passage instrumental : trois points qui se
// remplissent jusqu'à la reprise.
import { esc } from '../core/dom.js';
import { calmSystem } from '../core/frames.js';
import { tr } from '../core/i18n.js';

export function parseLrc(text) {
  const lines = [];
  let offset = 0;
  const tagRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  for (const raw of text.split(/\r?\n/)) {
    const off = /^\[offset:\s*([+-]?\d+)\]/i.exec(raw);
    if (off) { offset = parseInt(off[1], 10) / 1000; continue; }
    const times = [];
    let m, last = 0;
    tagRe.lastIndex = 0;
    while ((m = tagRe.exec(raw)) && m.index === last) {
      const frac = m[3] ? parseInt(m[3], 10) / Math.pow(10, m[3].length) : 0;
      times.push(parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + frac);
      last = tagRe.lastIndex;
    }
    if (!times.length) continue;
    const body = raw.slice(last);
    const content = body.replace(/<\d+:\d+(?:\.\d+)?>/g, '').trim();
    // LRC « enrichi » : <mm:ss.xx> devant chaque mot donne le vrai minutage mot par mot (une seule heure de ligne)
    let words = null;
    const parts = body.split(/<(\d+):(\d+(?:\.\d+)?)>/);
    if (times.length === 1 && parts.length > 4) {
      words = parts[0].trim() ? [{ t: null, text: parts[0] }] : [];
      for (let k = 1; k < parts.length; k += 3) words.push({ t: Math.max(0, parseInt(parts[k], 10) * 60 + parseFloat(parts[k + 1]) - offset), text: parts[k + 2] || '' });
    }
    for (const t of times) lines.push({ t: Math.max(0, t - offset), text: content, words });
  }
  return lines.sort((a, b) => a.t - b.t);
}

// Durée « chantée » d'une ligne, plafonnée pour qu'un long passage instrumental n'étire pas les mots
const lineSpan = (l) => Math.max(0.35, Math.min(l.end - l.t, 0.5 + Math.max(1, l.text.length) * 0.085));

const still = () => document.body.classList.contains('reduce-motion') || calmSystem();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Ressort commun à toutes les lignes : ce qu'il reste à parcourir (1 → 0) t secondes après le départ. Il arrive vite,
// dépasse d'un cheveu (1,5 %) et se pose en une seconde.
const OMEGA = 9.4, ZETA = 0.8, REST = 1;
const WD = OMEGA * Math.sqrt(1 - ZETA * ZETA);
const spring = (t) => (t <= 0 ? 1 : t >= REST ? 0 : Math.exp(-ZETA * OMEGA * t) * (Math.cos(WD * t) + ((ZETA * OMEGA) / WD) * Math.sin(WD * t)));
// retard de la k-ième ligne après celle qui mène (s) : 50 ms, puis des écarts de plus en plus courts, 0,35 s au plus
const wave = (k) => 0.35 * (1 - Math.pow(0.855, Math.max(0, k)));
const clock = () => (document.timeline.currentTime ?? performance.now()) / 1000;

// Heure des paroles. Le lecteur annonce sa position par à-coups (mesuré : des pas de 0 à 42 ms) ; suivie telle quelle,
// elle faisait avancer les mots par saccades. Entre deux annonces, on suit l'horloge de l'écran : l'écart entre les deux
// est le plus grand des dernières 500 ms (une annonce est toujours en retard, jamais en avance), rejoint en douceur.
class Clock {
  constructor() { this.reset(); }
  reset() { this.ring = []; this.shift = null; this.audio = -1; this.heard = 0; this.at = 0; this.time = 0; this.running = false; }
  /** audio : position annoncée ; now : heure de l'image (s). Vrai si ce qui joue est à recaler (saut, pause, reprise). */
  read(audio, now, playing) {
    const fresh = this.audio < 0;
    if (audio !== this.audio) { this.audio = audio; this.heard = now; }
    if (!playing || now - this.heard > 0.25) { // en pause, ou le son attend le réseau
      const stopped = this.running, far = Math.abs(audio - this.time) > 0.06;
      this.running = false; this.shift = null; this.ring.length = 0;
      if (far) this.time = audio;
      return fresh || stopped || far;
    }
    const gap = audio - now;
    const jumped = this.shift == null || gap > this.shift + 0.08 || gap < this.shift - 0.15;
    if (jumped) { this.ring.length = 0; this.shift = null; }
    this.ring.push([now, gap]);
    while (this.ring[0][0] < now - 0.5) this.ring.shift();
    const best = Math.max(...this.ring.map((x) => x[1]));
    this.shift = this.shift == null ? best : this.shift + (best - this.shift) * Math.min(1, (now - this.at) / 0.35);
    this.at = now; this.running = true; this.time = now + this.shift;
    return jumped;
  }
}

// Chemin de la lumière sur une rangée de mots : passe par chaque mot à son heure, sans jamais reculer, et sans changer
// de vitesse d'un coup (courbe cubique monotone).
function flow(T, X) {
  const n = T.length - 1, d = [], m = [];
  for (let i = 0; i < n; i++) d.push((X[i + 1] - X[i]) / (T[i + 1] - T[i]));
  for (let i = 0; i <= n; i++) m.push(i === 0 ? d[0] : i === n ? d[n - 1] : 2 / (1 / d[i - 1] + 1 / d[i]));
  return (t) => {
    if (t <= T[0]) return X[0];
    if (t >= T[n]) return X[n];
    let i = 0;
    while (t > T[i + 1]) i++;
    const h = T[i + 1] - T[i], u = (t - T[i]) / h, v = 1 - u;
    return v * v * (1 + 2 * u) * X[i] + u * v * v * h * m[i] + u * u * (3 - 2 * u) * X[i + 1] - u * u * v * h * m[i + 1];
  };
}
const EDGE = 0.7;     // em : largeur du bord adouci de la lumière (la même que le masque de .lit, stage.css)
const LIFT = 0.05;    // em : un mot chanté se soulève d'autant
const AHEAD = 0.12;   // s : un mot est confié à la carte graphique un peu avant son tour
const CUT_MS = 540;   // une ligne quittée rejoint les autres (stage.css, .line)

const LEAD = 0.2;      // s : la ligne se met en place juste avant d'être chantée
const GAP_MIN = 3;     // s : en dessous, un blanc n'est pas un passage instrumental
const HOLD_MIN = 0.95; // s : un mot tenu au moins aussi longtemps s'anime lettre par lettre
// écritures dont les lettres peuvent être séparées (l'arabe ou l'hindi se lient : un mot coupé serait illisible)
const SPLITTABLE = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{N}\p{P}]+$/u;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u; // pas d'espaces : la ligne se coupe n'importe où

// Lignes affichées. Un blanc (ligne vide du LRC, ou fin réelle du dernier mot) ne devient trois points que s'il dure ;
// plus court, la ligne précédente reste en place jusqu'à la suivante.
function arrange(parsed) {
  const out = [];
  const gap = (t, end) => { if (end - t >= GAP_MIN) out.push({ t, end, text: '', words: null }); };
  if (parsed[0].text) gap(0, parsed[0].t);
  parsed.forEach((l, i) => {
    const next = parsed[i + 1]?.t ?? l.t + 8;
    if (!l.text) { if (i < parsed.length - 1) gap(l.t, next); return; }
    const tail = l.words?.at(-1), sungUntil = tail && !tail.text.trim() ? tail.t : null;
    out.push({ ...l, end: next });
    if (sungUntil != null && parsed[i + 1]?.text) gap(sungUntil + 0.4, next);
  });
  return out;
}

export class LyricsView {
  /** playing : dit si le son avance (les animations s'arrêtent avec lui). */
  constructor(el, onSeek, playing = () => true) {
    this.el = el;
    this.onSeek = onSeek;
    this.playing = playing;
    this.clock = new Clock();
    this.plan = [];       // ce qu'il reste à éclairer dans la ligne chantée
    this.stale = false;   // largeur changée : les mesures de la ligne sont à refaire
    new ResizeObserver(() => { this.stale = true; }).observe(el);
    this.lines = []; this.nodes = []; this.words = [];
    this.active = -1;
    this.userScrollUntil = 0;
    this.motion = new Map(); // ligne → { parts: déplacements en cours, anim }
    el.addEventListener('wheel', () => { this.userScrollUntil = performance.now() + 3000; this.away = true; }, { passive: true });
    el.addEventListener('click', (e) => {
      const n = e.target.closest('.line[data-i]');
      if (n && this.synced) { this.userScrollUntil = 0; this.onSeek(this.lines[+n.dataset.i].t); }
    });
  }

  loading() { this.#reset(); this.el.className = this.#cls('loading'); this.el.innerHTML = '<div class="lyr-msg"><span class="spinner"></span></div>'; this.onState?.('loading'); }

  set(data) {
    this.#reset();
    if (!data?.text) {
      this.el.className = this.#cls('none');
      this.el.innerHTML = `<div class="lyr-msg"><b>${tr('Pas de paroles pour ce titre')}</b><span>${tr('Waver les cherche en ligne automatiquement. Pour tes fichiers, place un <code>.lrc</code> du même nom à côté du morceau.')}</span></div>`;
      this.onState?.('none');
      return false;
    }
    const parsed = parseLrc(data.text);
    if (parsed.length) {
      this.synced = true;
      this.fresh = true;
      this.lines = arrange(parsed);
      this.el.className = this.#cls('synced');
      this.el.innerHTML = `<div class="lyr-pad"></div>${this.lines.map((l, i) => this.#line(l, i)).join('')}<div class="lyr-pad"></div>`;
      this.nodes = [...this.el.querySelectorAll('.line')];
      this.words = this.nodes.map((n) => {
        const ws = [...n.querySelectorAll('.w:not(.l), .held')];
        const total = ws.reduce((t, w) => t + w.textContent.length, 0) || 1;
        let acc = 0;
        return ws.map((el) => {
          const a = acc / total; acc += el.textContent.length;
          return { el, a, b: acc / total, t: el.dataset.t ? +el.dataset.t : null, e: +el.dataset.e || 0, letters: el.classList.contains('held') ? [...el.children] : null };
        });
      });
    } else {
      this.el.className = this.#cls('plain');
      // texte brut : strophes séparées, lignes qui apparaissent en cascade
      this.el.innerHTML = `<div class="lyr-top"></div>${data.text.trim().split(/\r?\n/).map((l, i) => (l.trim()
        ? `<div class="line" style="--i:${Math.min(i, 24)}">${esc(l.trim())}</div>`
        : '<div class="stanza"></div>')).join('')}<div class="lyr-end"></div>`;
      this.el.scrollTop = 0;
    }
    this.onState?.(this.synced ? 'synced' : 'plain');
    return true;
  }
  #line(l, i) {
    if (!l.text) return `<div class="line gap" data-i="${i}"><span class="dots"><i class="dot"></i><i class="dot"></i><i class="dot"></i></span></div>`;
    // chœurs : une parenthèse en fin de ligne passe dessous, en petit ; une ligne entière entre parenthèses est petite
    const spans = (s) => s.split(/(\s+)/).map((w) => (/^\s+$/.test(w) ? w : `<span class="w">${esc(w)}</span>`)).join('');
    if (l.words) {
      // minutage réel : chaque mot porte son début et sa fin (début du mot suivant, ou 1,2 s au plus)
      const parts = l.words.map((w, k) => {
        const t0 = w.t ?? l.t, t1 = Math.max(t0 + 0.05, l.words[k + 1]?.t ?? Math.min(l.end, t0 + 1.2));
        const core = w.text.trim(), lead = w.text.match(/^\s*/)[0], trail = core ? w.text.match(/\s*$/)[0] : '';
        if (!core) return { lead, html: '', trail: '' };
        const time = `data-t="${t0.toFixed(3)}" data-e="${t1.toFixed(3)}"`, chars = [...core];
        const held = t1 - t0 >= HOLD_MIN && chars.length > 1 && chars.length <= 9 && SPLITTABLE.test(core);
        return { lead, trail, html: held
          ? `<span class="held" ${time}>${chars.map((c) => `<span class="w l" data-c="${esc(c)}">${esc(c)}</span>`).join('')}</span>`
          : `<span class="w" ${time}>${esc(core)}</span>` };
      });
      // syllabes d'un même mot (pas d'espace entre elles) : tenues ensemble, une ligne trop longue ne les sépare pas
      // (au-delà de 22 lettres ce n'est plus un mot : la ligne doit pouvoir se couper)
      let html = '';
      for (let k = 0; k < parts.length; k++) {
        let run = parts[k].html, n = 1, len = l.words[k].text.length;
        html += parts[k].lead;
        while (!parts[k].trail && parts[k + 1]?.html && !parts[k + 1].lead && !CJK.test(l.words[k].text) && (len += l.words[k + 1].text.length) <= 22) { run += parts[++k].html; n++; }
        html += (n > 1 ? `<span class="keep">${run}</span>` : run) + parts[k].trail;
      }
      return `<div class="line" data-i="${i}">${html}</div>`;
    }
    const bg = /^(.*\S)\s*(\([^()]+\))$/.exec(l.text);
    const aside = /^\([^()]+\)$/.test(l.text);
    const words = bg ? `${spans(bg[1])} <span class="bgv">${spans(bg[2])}</span>` : spans(l.text);
    return `<div class="line${aside ? ' aside' : ''}" data-i="${i}">${words}</div>`;
  }
  #cls(state) { return `lyrics${this.el.classList.contains('compact') ? ' compact' : ''} ${state}`; }
  #reset() { this.active = -1; this.lines = []; this.words = []; this.nodes = []; this.synced = false; this.away = false; this.motion.clear(); this.plan = []; this.clock.reset(); }

  /** audio : position annoncée par le lecteur, à chaque image. */
  update(audio) {
    if (!this.synced) return;
    const moved = this.clock.read(audio, clock(), this.playing()), time = this.clock.time;
    const L = this.lines;
    let lo = 0, hi = L.length - 1, idx = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (L[mid].t <= time + LEAD) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
    if (idx !== this.active) this.#changeLine(idx);
    else if (moved || this.stale) this.#arm();
    // trois secondes après un défilement à la main, la colonne revient d'elle-même à la ligne chantée
    if (this.away && this.clock.running && performance.now() >= this.userScrollUntil) this.#recentre(this.#tops());
    this.#play(time);
  }

  /** Repositionne immédiatement (vue qui vient d'apparaître) ; les lignes arrivent en vague si elles sont nouvelles. */
  jump(time, { reveal = false } = {}) {
    if (!this.synced) return;
    this.#disarm();
    this.nodes[this.active]?.classList.remove('active');
    this.active = -1;
    this.clock.reset();
    this.userScrollUntil = 0;
    this.update(time);
    if (this.active < 0) this.el.scrollTop = 0;
    if ((reveal || this.fresh) && this.el.clientHeight) this.#reveal(0.045, 46);
    this.fresh = false;
  }
  /** Décalage des paroles changé : l'heure est à reprendre de zéro. */
  resync() { this.clock.reset(); }

  #changeLine(idx) {
    const prev = this.active, tops = this.#tops();
    this.active = idx;
    if (prev >= 0) {
      // les mots soulevés se reposent avec la ligne : leur hauteur s'ajoute à son trajet
      if (this.plan.some((it) => it.sung && it.lifts)) tops[prev] -= LIFT * this.size;
      this.#disarm(true);
      this.nodes[prev].classList.remove('active');
    }
    for (let i = Math.max(0, Math.min(prev, idx)), to = Math.max(prev, idx); i <= to; i++) this.nodes[i]?.classList.toggle('past', i < idx);
    const node = this.nodes[idx];
    if (!node) return;
    node.classList.add('active');
    if (!this.el.clientHeight) { this.stale = true; return; }
    this.#arm();
    if (performance.now() < this.userScrollUntil) return;
    if (prev < 0 || still()) { this.#settle(); this.el.scrollTop = this.#topOf(idx); this.away = false; } else this.#recentre(tops);
  }

  // ---------- éclairage de la ligne chantée ----------
  // Prépare la ligne : mesure ses mots une fois, trace le chemin de la lumière sur chaque rangée, et en tire pour chaque
  // mot l'heure où elle y entre, celle où elle en sort et sa vitesse entre les deux.
  #arm() {
    this.#disarm();
    this.stale = false;
    const line = this.lines[this.active], node = this.nodes[this.active];
    if (!line || !node || !this.el.clientHeight) return;
    if (!line.text) {
      // passage instrumental : les points se remplissent l'un après l'autre, puis s'effacent juste avant la reprise
      const end = line.end - LEAD - 0.35, third = Math.max(0.2, end - line.t) / 3;
      this.gapEnd = end;
      [...node.querySelectorAll('.dot')].forEach((el, k) => this.plan.push({ el, kind: 'dot', t0: line.t + k * third, t1: line.t + (k + 1) * third }));
      return;
    }
    const ws = this.words[this.active];
    if (!ws.length) return;
    const size = this.size = parseFloat(getComputedStyle(node).fontSize), edge = EDGE * size;
    // vrai minutage mot par mot quand la source le donne ; sinon l'éclairage est réparti selon la longueur des mots
    const span = lineSpan(line), rows = [];
    let top = NaN;
    for (const w of ws) {
      const b = w.el.getBoundingClientRect();
      if (!(Math.abs(b.top - top) < size * 0.4)) { rows.push([]); top = b.top; }
      rows.at(-1).push({ w, x: b.left, r: b.right, t: w.t ?? line.t + w.a * span, e: w.t != null ? w.e : line.t + w.b * span });
    }
    for (const row of rows) {
      const last = row.at(-1), rtl = row.length > 1 && last.x < row[0].x; // écriture de droite à gauche : chemin en miroir
      if (rtl) for (const u of row) [u.x, u.r] = [-u.r, -u.x];
      const T = [...row.map((u) => u.t), last.e], X = [...row.map((u) => u.x), last.r + edge / 2];
      X[0] -= edge / 2;
      for (let i = 1; i < T.length; i++) { T[i] = Math.max(T[i], T[i - 1] + 0.03); X[i] = Math.max(X[i], X[i - 1] + 0.5); }
      const at = flow(T, X), from = T[0], to = T.at(-1);
      const when = (x) => { let a = from, z = to; for (let i = 0; i < 18; i++) { const c = (a + z) / 2; if (at(c) < x) a = c; else z = c; } return (a + z) / 2; };
      row.forEach((u, i) => {
        if (u.w.letters) {
          // mot tenu : la lumière passe d'une lettre à l'autre, chacune met deux temps à s'allumer
          const n = u.w.letters.length, dur = T[i + 1] - T[i], beat = dur / (n + 1);
          u.w.letters.forEach((el, k) => this.plan.push({ el, kind: 'letter', lifts: true, t0: T[i] + k * beat, t1: T[i] + (k + 2) * beat, swell: { k, n, dur } }));
          return;
        }
        const a = u.x - edge / 2, b = u.r + edge / 2, t0 = i ? when(a) : from, t1 = Math.max(t0 + 0.04, i === row.length - 1 ? to : when(b));
        const count = clamp(Math.ceil((t1 - t0) * 50), 6, 60);
        const path = Array.from({ length: count + 1 }, (_, j) => (j === 0 ? 0 : j === count ? 1 : +clamp((at(t0 + ((t1 - t0) * j) / count) - a) / (b - a), 0, 1).toFixed(4)));
        this.plan.push({ el: u.w.el, kind: 'word', lifts: true, t0, t1, rtl, way: b - a, easing: `linear(${path.join(', ')})` });
      });
    }
  }

  // à chaque image : confie les mots dont le tour approche, range ceux qui sont finis
  #play(time) {
    for (const it of this.plan) {
      if (it.done) continue;
      if (!it.anims) {
        if (time < it.t0 - AHEAD) continue;
        if (time >= it.t1) { it.el.classList.add('sung'); it.sung = it.done = true; continue; } // déjà passé (saut dans le morceau)
        this.#launch(it, time);
      } else if (!it.sung && time >= it.t1 + 0.01) {
        it.el.classList.add('sung'); it.sung = true;
        it.lit?.remove();
      }
      if (it.sung && time >= it.until) { it.anims.forEach((a) => a.cancel()); it.done = true; }
    }
    const line = this.lines[this.active];
    if (line && !line.text) this.nodes[this.active].classList.toggle('out', time >= this.gapEnd);
  }

  // La lumière est une copie blanche du mot, vue à travers une fenêtre au bord adouci. La fenêtre glisse, la copie recule
  // d'autant : le mot ne bouge pas, seul le bord avance. Deux « transform », donc aucune peinture.
  #launch(it, time) {
    const { el } = it, calm = still(), dur = it.t1 - it.t0;
    it.anims = []; it.loose = []; it.until = it.t1;
    const run = (target, frames, from, seconds, options = {}) => {
      const a = target.animate(frames, { duration: seconds * 1000, fill: 'both', ...options });
      if (this.clock.running) a.startTime = (clock() + from - time) * 1000;
      else { a.pause(); a.currentTime = (time - from) * 1000; }
      return a;
    };
    if (it.kind === 'dot') { it.anims.push(run(el, [{ opacity: 0.28 }, { opacity: 1 }], it.t0, dur)); return; }
    const text = el.textContent, lit = it.lit = document.createElement('span');
    lit.className = `lit${it.kind === 'letter' ? ' whole' : it.rtl ? ' rtl' : ''}`;
    lit.setAttribute('aria-hidden', 'true');
    const copy = lit.appendChild(document.createElement('span'));
    copy.textContent = text;
    el.append(lit);
    if (it.kind === 'letter') it.anims.push(run(lit, [{ opacity: 0 }, { opacity: 1 }], it.t0, dur));
    else {
      const far = (it.rtl ? it.way : -it.way).toFixed(2), path = { easing: it.easing };
      it.anims.push(
        run(lit, [{ transform: `translateX(${far}px)` }, { transform: 'translateX(0px)' }], it.t0, dur, path),
        run(copy, [{ transform: `translateX(${-far}px)` }, { transform: 'translateX(0px)' }], it.t0, dur, path),
      );
    }
    if (calm) return;
    // le mot se soulève pendant qu'il est chanté
    const rise = clamp(dur + 0.25, 0.5, 1.8);
    it.until = Math.max(it.t1, it.t0 + rise);
    it.anims.push(run(el, [{ transform: 'translateY(0)' }, { transform: `translateY(-${LIFT}em)` }], it.t0, rise, { easing: 'cubic-bezier(.3, .1, .3, 1)' }));
    if (!it.swell) return;
    // mot tenu : chaque lettre gonfle, s'écarte un peu de ses voisines et s'éclaire à son tour, puis se repose
    const { k, n, dur: whole } = it.swell, amp = clamp(0.45 + (whole - HOLD_MIN) / 2.4, 0.45, 1), long = Math.max(0.9, whole * 1.15), start = it.t0;
    const up = 'cubic-bezier(.25, .5, .35, 1)', down = 'cubic-bezier(.4, 0, .3, 1)', x = (k - (n - 1) / 2) * 0.026 * amp;
    it.loose.push(
      run(el, [
        { scale: 1, translate: '0 0', easing: up },
        { scale: 1 + 0.11 * amp, translate: `${x.toFixed(3)}em ${(-0.045 * amp).toFixed(3)}em`, offset: 0.4, easing: down },
        { scale: 1, translate: '0 0' },
      ], start, long, { fill: 'none' }),
      run(el, [{ opacity: 0, easing: up }, { opacity: 0.85 * amp, offset: 0.42, easing: down }, { opacity: 0 }], start, long, { fill: 'none', pseudoElement: '::after' }),
    );
  }

  // Retire l'éclairage de la ligne. leaving : la ligne est quittée, ce qui est en cours s'éteint en douceur avec elle
  // (un mot coupé rejoint les autres sans s'allumer d'un coup, une lettre gonflée finit son mouvement).
  #disarm(leaving = false) {
    for (const it of this.plan) {
      const { el, lit } = it;
      el.classList.remove('sung');
      it.anims?.forEach((a) => { if (!leaving || it.sung || a.effect.target === el) a.cancel(); else a.pause(); });
      if (!leaving || it.kind === 'dot') { it.loose?.forEach((a) => a.cancel()); lit?.remove(); continue; }
      if (it.sung) continue;
      el.classList.add('cut');
      lit?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: CUT_MS, fill: 'forwards', composite: 'replace' });
      setTimeout(() => { el.classList.remove('cut'); lit?.remove(); }, CUT_MS);
    }
    this.plan = [];
  }

  // ---------- mouvement des lignes ----------
  // place de chaque ligne à l'écran, sans les animations en cours
  #tops() { const s = this.el.scrollTop; return this.nodes.map((n) => n.offsetTop - s); }
  #topOf(idx) { return Math.max(0, this.nodes[idx].offsetTop - this.el.clientHeight * (this.el.classList.contains('compact') ? 0.34 : 0.38)); }

  // amène la ligne chantée à sa place ; tops : où étaient les lignes avant le changement
  #recentre(tops) {
    this.away = false;
    const { el, nodes, active: idx } = this;
    if (!nodes[idx]) return;
    const h = el.clientHeight;
    el.scrollTop = this.#topOf(idx);
    const after = this.#tops(), shift = tops[idx] - after[idx];
    // saut plus grand que la colonne (recherche dans le morceau) : rien à relier, les lignes arrivent en vague
    if (Math.abs(shift) > h) { this.#settle(); this.#reveal(0.025, Math.sign(shift) * 70); return; }
    const now = clock(), down = shift >= 0; // le texte monte : les lignes du dessous suivent ; en arrière, celles du dessus
    const gap = (this.lines[idx + 1]?.t ?? Infinity) - this.lines[idx].t;
    const rate = clamp(1 / Math.max(0.01, gap), 1, 1.8); // couplet rapide : le même ressort, plus nerveux
    for (let i = 0; i < nodes.length; i++) {
      const size = nodes[i].offsetHeight, seen = (y) => y + size > -40 && y < h + 40;
      if (seen(tops[i]) || seen(after[i])) this.#push(nodes[i], tops[i] - after[i], now + wave(down ? i - idx : idx - i) / rate, rate);
    }
  }

  // Ajoute un déplacement à une ligne : dy, l'écart qui la sépare de sa nouvelle place ; at, l'heure du départ.
  // Un ressort est linéaire : la somme des ressorts en cours est exactement le mouvement d'un ressort dont on change la
  // cible en route. La somme est échantillonnée une fois, puis jouée d'un trait par le compositeur.
  #push(node, dy, at, rate = 1) {
    const now = clock(), m = this.motion.get(node);
    const parts = (m?.parts || []).filter((p) => (now - p.at) * p.rate < REST);
    if (Math.abs(dy) >= 0.5) parts.push({ dy, at, rate });
    if (!parts.length) return;
    const total = Math.max(...parts.map((p) => p.at + REST / p.rate)) - now;
    const count = clamp(Math.ceil(total * 60), 8, 110), at0 = (j) => now + (total * j) / count;
    const ys = Array.from({ length: count + 1 }, (_, j) => (j === count ? 0 : parts.reduce((y, p) => y + p.dy * spring((at0(j) - p.at) * p.rate), 0)));
    const peak = ys.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0);
    if (Math.abs(peak) < 0.5) return;
    const anim = node.animate([{ translate: `0 ${peak.toFixed(2)}px` }, { translate: '0 0' }], {
      duration: total * 1000, easing: `linear(${ys.map((y) => +(1 - y / peak).toFixed(4)).join(', ')})`,
    });
    if (document.timeline.currentTime != null) anim.startTime = document.timeline.currentTime;
    m?.anim.cancel();
    this.motion.set(node, { parts, anim });
    anim.onfinish = () => { if (this.motion.get(node)?.anim === anim) this.motion.delete(node); };
  }
  // arrivée en vague des lignes visibles, de haut en bas (step : s entre deux lignes ; dy : d'où elles viennent, en px)
  #reveal(step, dy) {
    if (still()) return;
    const { el, nodes } = this, h = el.clientHeight, now = clock();
    let k = 0;
    const tops = this.#tops();
    for (let i = 0; i < nodes.length && tops[i] < h; i++) {
      const size = nodes[i].offsetHeight;
      if (!size || tops[i] + size <= 0) continue;
      const delay = Math.min(k++, 12) * step;
      this.#push(nodes[i], dy, now + delay);
      nodes[i].animate([{ opacity: 0, offset: 0 }], { duration: 420, delay: delay * 1000, easing: 'cubic-bezier(.23, 1, .32, 1)', fill: 'backwards' });
    }
  }
  #settle() {
    for (const m of this.motion.values()) m.anim.cancel();
    this.motion.clear();
  }
}
