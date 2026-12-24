// Indicateur « en lecture » : cinq barres fines et centrées, à bouts ronds, qui suivent la musique.
//
// Onze fois par seconde, on lit le spectre du titre (cinq bandes, une par barre) et on donne à chaque barre sa nouvelle
// hauteur ; entre deux lectures, c'est une transition CSS sur « transform » qui fait le mouvement, donc le compositeur :
// fluide même quand l'interface travaille, et bien moins coûteux qu'une boucle d'images (docs/DESIGN.md §6).
//   en lecture            les barres montent d'un coup et redescendent plus doucement, comme un vumètre
//   en pause              elles se posent en cinq points
//   Waver en arrière-plan,
//   animations réduites   elles gardent une forme d'onde fixe
//
// Une barre étirée (scaleY) écraserait ses bouts ronds. Elle est donc faite de trois morceaux : un trait qui s'étire et
// deux bouts ronds qui s'écartent du centre. Les trois bougent du même pas : on ne voit qu'une barre.
const REST = [0, 0, 0, 0, 0];                  // hauteurs de 0 (un point) à 1 (toute la hauteur) : cinq points
const CALM = [0.36, 0.84, 0.42, 0.7, 0.32];
const FLOOR = 0.1;                             // en lecture, une barre ne descend jamais jusqu'au point
const TICK = 90;                               // ms ; la transition dure un peu plus (components.css : .np-eq i)
const FALL = 0.2;                              // descente maximale entre deux lectures
// bandes en Hz, dans l'ordre des barres : deux voisines ne bougent jamais ensemble, le grave est au centre gauche
const BANDS = [[450, 1400], [40, 140], [4500, 12000], [140, 450], [1400, 4500]];

const LEAN = [0.4, 0.56, 0.42, 0.52, 0.36];    // hauteur moyenne de chaque barre : l'ensemble garde une forme d'onde

let levels = REST;
// --d (components.css) : chemin d'un bout, du centre à l'extrémité
const line = (v) => `scaleY(${v.toFixed(3)})`;
const cap = (v, dir) => `translateY(calc(var(--d) * ${(dir * (1 - v)).toFixed(3)}))`;
const bars = () => document.querySelectorAll('.current .np-eq');
// barres vraiment à l'écran. Ligne défilée plus haut, file refermée, liste sous le plein écran : les bouger coûtait jusqu'à
// 18 % d'un cœur sans que rien ne se voie
const inSight = (eq) => {
  const r = eq.getBoundingClientRect();
  return r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth && eq.checkVisibility({ visibilityProperty: true });
};
// Hauteurs visibles à cet instant, en plein mouvement
function onScreen() {
  const eq = [...bars()].find(inSight);
  const now = eq && [...eq.children].map((b) => new DOMMatrix(getComputedStyle(b.firstElementChild).transform).d);
  return now?.every((v) => v >= 0 && v <= 1) ? now : levels;
}
// cur : la ligne est celle du titre en cours. Ses barres naissent là où l'œil les voit : une ligne redessinée (pause,
// titre suivant) ne les fait pas sauter
export function playingBars(cur = false) {
  const bar = (v) => `<b><i style="transform:${line(v)}"></i><i style="transform:${cap(v, 1)}"></i><i style="transform:${cap(v, -1)}"></i></b>`;
  return `<span class="np-bars" aria-hidden="true"><span class="np-eq">${(cur ? onScreen() : levels).map(bar).join('')}</span></span>`;
}

export function initNowBars(player) {
  const body = document.body, reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const usual = BANDS.map(() => null); // par bande : niveau habituel du titre (dB) et écart habituel autour
  let timer = 0, data = null, silent = 0, lastTime = -1;

  function paint(list = bars()) {
    for (const eq of list) levels.forEach((v, k) => {
      const [mid, top, end] = eq.children[k].children;
      mid.style.transform = line(v); top.style.transform = cap(v, 1); end.style.transform = cap(v, -1);
    });
  }

  // hauteur de chaque barre d'après le son ; null : rien à mesurer (muet, son coupé, chargement)
  function measure() {
    const m = player.meter;
    if (!m) return null;
    if (data?.length !== m.frequencyBinCount) data = new Float32Array(m.frequencyBinCount);
    m.getFloatFrequencyData(data);
    const hz = m.context.sampleRate / m.fftSize;
    let heard = false;
    const out = BANDS.map(([a, b], k) => {
      let sum = 0;
      const from = Math.max(1, Math.round(a / hz)), to = Math.min(data.length, Math.round(b / hz));
      for (let i = from; i < to; i++) sum += 10 ** (data[i] / 10);
      const db = 10 * Math.log10(sum / (to - from));
      if (!(db > -110)) return 0;
      heard = true;
      // chaque bande est jugée par rapport à ce qu'elle fait d'habitude dans ce titre (environ trois secondes) : les
      // barres vivent autant sur une ballade à faible volume que sur un titre très fort
      const u = (usual[k] ||= { db, dev: 4, n: 0 });
      const off = db - u.db, rate = Math.max(0.035, 1 / ++u.n); // au début du titre, l'habitude se prend plus vite
      u.db += off * rate; u.dev += (Math.abs(off) - u.dev) * Math.min(0.2, rate);
      return off / Math.max(1.6, u.dev);
    });
    if (!heard) return null;
    // un passage fort fait monter toutes les bandes à la fois : on en retire la moitié, sinon les cinq barres ont la même
    // hauteur et l'onde disparaît
    const all = out.reduce((a, b) => a + b, 0) / out.length;
    return out.map((v, k) => Math.max(0, Math.min(1, LEAN[k] + 0.3 * (v - all / 2))));
  }
  // son coupé pendant la lecture : une houle tranquille, pour que le titre ait toujours l'air en lecture
  const swell = (now) => BANDS.map((_, i) => 0.45 + 0.3 * Math.sin(now / 420 + i * 1.9) + 0.2 * Math.sin(now / 230 + i * 4.1));

  function tick() {
    const list = bars();
    if (!list.length) { timer = setTimeout(tick, 400); return; } // page sans le titre en cours
    let next = measure();
    if (next) silent = 0;
    else {
      const moving = player.time !== lastTime;
      silent = moving ? silent + 1 : 0;
      next = silent > 12 ? swell(performance.now()) : BANDS.map(() => 0);
    }
    lastTime = player.time;
    levels = next.map((v, i) => Math.max(FLOOR + (1 - FLOOR) * Math.max(0, v), levels[i] - FALL));
    paint([...list].filter(inSight));
    timer = setTimeout(tick, TICK);
  }

  function sync() {
    const live = player.playing && !body.classList.contains('app-idle') && !body.classList.contains('reduce-motion') && !reduced.matches;
    if (live) { if (!timer) tick(); return; }
    clearTimeout(timer); timer = 0;
    // deux images plus tard : une ligne redessinée par ce changement naît à la hauteur d'avant, puis se pose
    requestAnimationFrame(() => requestAnimationFrame(() => { if (!timer) { levels = player.playing ? CALM : REST; paint(); } }));
  }
  player.on('state', sync);
  player.on('track', () => { usual.fill(null); sync(); });
  // lecture, arrière-plan et animations réduites sont des classes de <body> (dock.js, app.js)
  new MutationObserver(sync).observe(body, { attributeFilter: ['class'] });
  reduced.addEventListener('change', sync);
  sync();
}
