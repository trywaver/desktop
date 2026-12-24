// L'arrière-plan de la page : les couleurs de la pochette, en fluide, comme le plein écran de Waver. Six couleurs dérivent et
// se mélangent sans jamais repasser par la même image ; la souris ou le doigt les entraîne, un appui fait partir une onde.
// Dessiné par la carte graphique en petite taille (aucun détail fin), arrêté quand l'onglet est caché. Sans WebGL, ou si
// c'est le processeur qui dessinerait : les mêmes couleurs, floues, qui glissent doucement (link.css).
const N = 48;
const canvas = (w = N, h = w) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const load = (url) => new Promise((ok, no) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = no; i.src = url; });
const named = (c, name) => Object.assign(c, { className: name });
const soft = (v) => Math.sin(Math.PI * Math.max(0, Math.min(1, v))) ** 2; // 0 aux bords, 1 au milieu
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

// une image, ou quatre en carré → ses points
function read(images) {
  const g = canvas().getContext('2d', { willReadFrequently: true }), many = images.length >= 4, side = many ? N / 2 : N;
  g.imageSmoothingQuality = 'high';
  images.slice(0, many ? 4 : 1).forEach((i, k) => {
    const s = Math.min(i.naturalWidth, i.naturalHeight) * 0.86; // sans les bandes noires de certaines miniatures
    g.drawImage(i, (i.naturalWidth - s) / 2, (i.naturalHeight - s) / 2, s, s, (k % 2) * side, (k >> 1) * side, side, side);
  });
  return g.getImageData(0, 0, N, N).data;
}
// les points, très flous : trois listes de N × N valeurs
function blur(px) {
  const weights = Array.from({ length: 13 }, (_, i) => Math.exp(-((i - 6) ** 2) / 22)), total = weights.reduce((a, b) => a + b), at = (v) => Math.max(0, Math.min(N - 1, v));
  return [0, 1, 2].map((c) => {
    let v = Float32Array.from({ length: N * N }, (_, i) => px[i * 4 + c]);
    for (const [dx, dy] of [[1, 0], [0, 1]]) v = v.map((_, i) => weights.reduce((sum, w, k) => sum + w * v[at((i % N) + dx * (k - 6)) + N * at(((i / N) | 0) + dy * (k - 6))], 0) / total);
    return v;
  });
}
// ces couleurs, plus vives, jamais plus claires que « light » (le texte passe devant), avec une transparence par point
function paint([r, g, b], light, alpha) {
  const c = canvas(), ctx = c.getContext('2d'), out = ctx.createImageData(N, N);
  for (let i = 0; i < N * N; i++) {
    const y = 0.3 * r[i] + 0.59 * g[i] + 0.11 * b[i], k = Math.min(1, light / Math.max(1, y));
    [r, g, b].forEach((v, n) => { out.data[i * 4 + n] = Math.max(0, (y + (v[i] - y) * 1.7) * k); });
    out.data[i * 4 + 3] = 255 * alpha((i % N) / (N - 1), ((i / N) | 0) / (N - 1));
  }
  ctx.putImageData(out, 0, 0);
  return c;
}

// Les six couleurs du fluide : des teintes qui sont vraiment sur la pochette, les vives d'abord (un gris mélangé partout rend
// tout terne), posées sur six hauteurs de lumière, du presque noir au lumineux : c'est ce relief qu'on voit couler.
// Une pochette en noir et blanc donne un fluide gris.
const LIGHTS = [0.15, 0.016, 0.085, 0.006, 0.2, 0.035];
function palette(px) {
  const pts = [];
  for (let i = 0; i < px.length; i += 4) { const c = [px[i], px[i + 1], px[i + 2]]; pts.push({ c, w: 0.04 + ((Math.max(...c) - Math.min(...c)) / 255) ** 1.5 }); }
  const far = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const mids = [pts.reduce((a, b) => (b.w > a.w ? b : a)).c];
  while (mids.length < 6) mids.push(pts.reduce((best, p) => { const d = Math.min(...mids.map((m) => far(m, p.c))) * p.w; return d > best.d ? { d, c: p.c } : best; }, { d: -1, c: mids[0] }).c);
  let sums;
  for (let n = 0; n < 8; n++) {
    sums = mids.map(() => [0, 0, 0, 0]);
    for (const { c, w } of pts) { const s = sums[mids.reduce((b, m, i) => (far(m, c) < far(mids[b], c) ? i : b), 0)]; s[0] += c[0] * w; s[1] += c[1] * w; s[2] += c[2] * w; s[3] += w; }
    sums.forEach((s, i) => { if (s[3]) mids[i] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
  }
  const chroma = (c) => (Math.max(...c) - Math.min(...c)) / Math.max(40, Math.max(...c)), all = sums.reduce((a, s) => a + s[3], 0);
  const found = mids.map((c, i) => ({ c, s: chroma(c), w: sums[i][3] / all })).sort((a, b) => b.w * (0.3 + b.s) - a.w * (0.3 + a.s));
  const vivid = found.filter((x) => x.s > 0.28 && x.w > 0.03), use = vivid.length >= 2 ? vivid : found;
  return LIGHTS.map((light, i) => {
    let v = use[i % use.length].c.map(lin);
    const y = Math.max(1e-4, luma(v));
    v = v.map((x) => Math.max(0, y + (x - y) * 1.35) / y * light); // un peu plus vive, à sa hauteur de lumière
    const top = Math.max(...v); // une teinte très pure ne peut pas être aussi claire : elle garde sa couleur
    return { c: v.map((x) => x * Math.min(1, 0.62 / top)), w: light < 0.05 ? 0.8 : 1 };
  });
}

const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
const FRAG = `precision highp float;
uniform vec2 uRes, uFrom, uPtr, uVel;
uniform float uT, uIn, uOn;
uniform vec3 uCol[6], uWave[3];
uniform vec2 uPos[6];
uniform float uW[6];
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float k = uRes.x / uRes.y, t = uT;
  vec2 A = vec2(k, 1.0) * max(1.0, inversesqrt(k)), q = uv * A, p = q; // écran en hauteur : plus de place entre les couleurs
  // le courant : la souris ou le doigt entraîne ce qui l'entoure, et y creuse un tourbillon
  vec2 m = q - uPtr * A;
  float near = exp(-dot(m, m) * 6.0);
  p -= near * (uVel + uOn * 0.95 * vec2(-m.y, m.x));
  // les ondes : un anneau qui s'élargit et s'éteint
  float ring = 0.0;
  for (int i = 0; i < 3; i++) {
    vec2 d = q - uWave[i].xy * A;
    float r = length(d), w = exp(-pow((r - uWave[i].z * 0.62) * 7.5, 2.0)) * exp(-uWave[i].z * 1.25) * step(0.0, uWave[i].z);
    p -= d / max(r, 0.02) * w * 0.2;
    ring += w;
  }
  // le plan ondule en cinq passes, chacune plus fine et déformée par la précédente : des volutes qui s'enroulent sans se
  // répéter (des vitesses sans rapport simple entre elles)
  p += 0.200 * vec2(sin(p.y * 2.3 + t * 0.71), cos(p.x * 2.0 - t * 0.63));
  p += 0.130 * vec2(sin(p.y * 4.1 - t * 0.97 + p.x * 1.7), cos(p.x * 3.6 + t * 0.83 - p.y * 1.3));
  p += 0.085 * vec2(sin(p.y * 6.7 + t * 1.13 + p.x), cos(p.x * 6.1 - t * 1.03 - p.y));
  p += 0.050 * vec2(sin(p.y * 11.3 - t * 0.89 + p.x * 3.0), cos(p.x * 9.7 + t * 1.07));
  p += 0.024 * vec2(sin(p.y * 18.1 + t * 1.21), cos(p.x * 16.3 - t * 0.95));
  vec3 acc = vec3(0.0);
  float sum = 0.0;
  for (int i = 0; i < 6; i++) {
    vec2 d = p - uPos[i] * A;
    float w = uW[i] / pow(dot(d, d) + 0.02, 2.1);
    acc += w * uCol[i];
    sum += w;
  }
  vec3 col = acc / max(sum, 1e-6);
  // une lumière en diagonale (13°, comme les barres du logo) suit les volutes
  float fold = 0.5 + 0.5 * sin(dot(p, vec2(0.974, 0.225)) * 6.4 + t * 0.8);
  col *= 0.42 + 0.95 * fold * fold + 0.5 * near * uOn + 1.2 * ring;
  col += uCol[4] * (0.10 * near * uOn + 0.42 * ring); // même dans l'ombre, le passage de la main se voit
  // à l'ouverture, les couleurs coulent depuis la pochette
  float out_ = length(q - uFrom * A) + 0.06 * sin(p.x * 7.0) + 0.06 * cos(p.y * 6.0);
  col = mix(vec3(0.0042, 0.0046, 0.0050), col, smoothstep(0.0, 0.55, uIn * (length(A) + 0.7) - out_));
  // plafond de lumière : le texte blanc reste lisible partout
  float y = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col *= 0.2 / (0.2 + max(0.0, y - 0.07));
  col = pow(max(col, 0.0), vec3(1.0 / 2.2));
  col += (hash(gl_FragCoord.xy + fract(t * 7.0) * 61.0) - 0.5) * (2.0 / 255.0);
  gl_FragColor = vec4(col, 1.0);
}`;
// trajectoire de chaque couleur, dans sa région de l'écran : [x, y, ampX, ampY, vitX, vitY, phase]
const PATHS = [
  [0.22, 0.72, 0.26, 0.20, 0.071, 0.053, 0.0], [0.78, 0.30, 0.24, 0.22, 0.059, 0.083, 1.7], [0.70, 0.82, 0.27, 0.17, 0.047, 0.067, 3.1],
  [0.25, 0.20, 0.22, 0.23, 0.089, 0.041, 4.4], [0.50, 0.50, 0.33, 0.28, 0.037, 0.061, 2.3], [0.92, 0.62, 0.18, 0.30, 0.064, 0.044, 5.2],
];

function fluid(sky, colors, cover) {
  const c = named(canvas(2), 'fluid');
  const gl = c.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true });
  if (!gl) return false;
  const prog = gl.createProgram();
  for (const [type, code] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) { const s = gl.createShader(type); gl.shaderSource(s, code); gl.compileShader(s); gl.attachShader(prog, s); }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const a = gl.getAttribLocation(prog, 'a');
  gl.enableVertexAttribArray(a);
  gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  const u = Object.fromEntries(['uRes', 'uFrom', 'uPtr', 'uVel', 'uT', 'uIn', 'uOn', 'uCol', 'uWave', 'uPos', 'uW'].map((n) => [n, gl.getUniformLocation(prog, n)]));
  gl.uniform3fv(u.uCol, colors.flatMap((x) => x.c));
  gl.uniform1fv(u.uW, colors.map((x) => x.w));

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let scale = 0.5, raf = 0, last = 0, t = 6 + Math.random() * 60, open = 0, slow = 0, lost = false;
  const ptr = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5, vx: 0, vy: 0, on: 0, seen: -1e9 }, waves = [[0, 0, -1], [0, 0, -1], [0, 0, -1]], pos = new Float32Array(12);
  let next = 0, w = 1, h = 1;

  function size() {
    w = sky.clientWidth; h = sky.clientHeight;
    const s = Math.min(scale, 900 / Math.max(w, h));
    const W = Math.max(2, Math.round(w * s)), H = Math.max(2, Math.round(h * s));
    if (Math.abs(c.width - W) > W * 0.08 || Math.abs(c.height - H) > H * 0.08) { c.width = W; c.height = H; gl.viewport(0, 0, W, H); } // la barre d'adresse d'un téléphone ne redimensionne rien
    const r = cover.getBoundingClientRect();
    gl.uniform2f(u.uFrom, (r.left + r.width / 2) / w, 1 - (r.top + r.height / 2) / h);
  }
  function draw() {
    for (let i = 0; i < 6; i++) {
      const [x, y, ax, ay, fx, fy, ph] = PATHS[i];
      pos[i * 2] = x + ax * Math.sin(t * fx * 6.2832 + ph);
      pos[i * 2 + 1] = y + ay * Math.cos(t * fy * 6.2832 + ph * 1.3);
    }
    gl.uniform2f(u.uRes, c.width, c.height);
    gl.uniform1f(u.uT, t);
    gl.uniform1f(u.uIn, 1 - (1 - open) ** 3);
    gl.uniform1f(u.uOn, ptr.on);
    gl.uniform2f(u.uPtr, ptr.x, ptr.y);
    gl.uniform2f(u.uVel, ptr.vx, ptr.vy);
    gl.uniform2fv(u.uPos, pos);
    gl.uniform3fv(u.uWave, waves.flat());
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function frame(now) {
    raf = 0;
    if (lost) return;
    const ms = now - last;
    if (ms < 14) { raf = requestAnimationFrame(frame); return; } // 60 images par seconde suffisent, même sur un écran à 144
    last = now;
    const dt = Math.min(0.05, ms / 1000); // de retour sur l'onglet : le fluide reprend où il en était
    // un appareil qui peine (moins de 25 images par seconde) : moins de points. Un téléphone en économie d'énergie est limité à
    // 30 images par seconde, un onglet caché à bien moins : rien à alléger
    if (ms < 250 && document.visibilityState === 'visible') slow = Math.max(0, slow + (ms > 40 ? 1 : -1));
    if (slow > 50 && scale > 0.25) { scale /= 1.6; slow = 0; size(); }
    t += dt;
    open = Math.min(1, open + dt / 1.9);
    // la souris a de l'inertie : le courant la suit avec retard, puis retombe tout seul
    const ease = 1 - Math.exp(-dt * 7), dx = (ptr.tx - ptr.x) * ease, dy = (ptr.ty - ptr.y) * ease, k = 1 - Math.exp(-dt * 3.2);
    ptr.x += dx; ptr.y += dy;
    const cap = (v) => Math.max(-0.5, Math.min(0.5, v));
    ptr.vx += (cap(dx * 16) - ptr.vx) * k; ptr.vy += (cap(dy * 16) - ptr.vy) * k;
    ptr.on += ((now - ptr.seen < 1600 ? 1 : 0) - ptr.on) * (1 - Math.exp(-dt * 2));
    for (const o of waves) if (o[2] >= 0) o[2] = o[2] > 4 ? -1 : o[2] + dt;
    draw();
    raf = requestAnimationFrame(frame);
  }
  const still = () => { t = 20; open = 1; ptr.on = ptr.vx = ptr.vy = 0; size(); draw(); };
  const start = () => { cancelAnimationFrame(raf); raf = 0; if (lost) return; if (calm.matches) still(); else { last = performance.now(); raf = requestAnimationFrame(frame); } };
  const move = (x, y) => { ptr.tx = x / w; ptr.ty = 1 - y / h; if (performance.now() - ptr.seen > 1600 && ptr.on < 0.05) { ptr.x = ptr.tx; ptr.y = ptr.ty; } ptr.seen = performance.now(); };
  const wave = (x, y) => { waves[next] = [x / w, 1 - y / h, 0]; next = (next + 1) % 3; };
  const quiet = { passive: true };
  addEventListener('pointermove', (e) => move(e.clientX, e.clientY), quiet);
  addEventListener('touchmove', (e) => move(e.touches[0].clientX, e.touches[0].clientY), quiet); // le doigt qui fait défiler compte aussi
  addEventListener('pointerdown', (e) => { move(e.clientX, e.clientY); wave(e.clientX, e.clientY); }, quiet);
  c.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; c.remove(); });
  calm.addEventListener('change', start);
  sky.append(c);
  new ResizeObserver(() => { size(); if (calm.matches) still(); }).observe(sky);
  size();
  start();
  return true;
}

export async function light(urls, sky, cover) {
  const px = read(await Promise.all(urls.map(load))), far = blur(px);
  sky.append(named(paint(far, 62, () => 1), 'base'));
  if (!fluid(sky, palette(px), cover)) cover.before(named(paint(far, 150, (x, y) => soft(x) * soft(y)), 'halo'));
  sky.classList.add('on');
}
