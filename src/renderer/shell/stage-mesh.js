// Fond du lecteur plein écran : un dégradé fluide des couleurs de la pochette (et non la pochette floutée).
// Jusqu'à six points colorés dérivent lentement ; chaque pixel mélange leurs couleurs selon sa distance à
// chacun (dans l'espace linéaire : pas de zones ternes entre deux couleurs), sur un plan qui ondule doucement.
// Rendu WebGL à mi-résolution (le dégradé n'a aucun détail fin), tramé pour qu'aucun palier ne se voie,
// arrêté dès que le lecteur est fermé. Sans WebGL : null (l'ancien fond reste).
import { steadyFrame } from '../core/frames.js';

const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
const FRAG = `precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform vec3 uCol[6];
uniform vec2 uPos[6];
uniform float uW[6];
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float k = uRes.x / uRes.y;
  vec2 p = vec2(uv.x * k, uv.y);
  float t = uTime;
  // le plan ondule fort et vite, en deux passes (la seconde déforme la première) : des volutes qui ne se
  // répètent jamais (fréquences sans rapport simple entre elles)
  p += 0.17 * vec2(sin(p.y * 2.3 + t * 0.93) + 0.55 * sin(p.y * 4.1 - t * 1.31 + p.x * 1.7),
                   cos(p.x * 2.0 - t * 0.81) + 0.55 * cos(p.x * 3.6 + t * 1.13 - p.y * 1.3));
  p += 0.07 * vec2(sin(p.y * 5.3 + t * 1.73 + p.x), cos(p.x * 4.7 - t * 1.57 - p.y));
  vec3 acc = vec3(0.0);
  float sum = 0.0;
  for (int i = 0; i < 6; i++) {
    vec2 d = p - vec2(uPos[i].x * k, uPos[i].y);
    float w = uW[i] / pow(dot(d, d) + 0.035, 1.5);
    acc += w * uCol[i];
    sum += w;
  }
  vec3 col = acc / max(sum, 1e-6);
  // vagues de lumière qui traversent l'écran en diagonale
  col *= 1.0 + 0.10 * sin(dot(p, vec2(2.6, 1.7)) * 2.2 - t * 1.6) * sin(dot(p, vec2(-1.3, 2.1)) * 1.7 + t * 1.1);
  col *= mix(0.82, 1.0, smoothstep(1.3, 0.35, length((uv - 0.5) * vec2(1.0, 1.15))));
  col = pow(col, vec3(1.0 / 2.2));
  col += (hash(gl_FragCoord.xy + fract(t * 7.0) * 61.0) - 0.5) * (2.0 / 255.0);
  gl_FragColor = vec4(col, 1.0);
}`;

// trajectoires (périodes de 8 à 20 s), chacune dans sa région de l'écran : [x, y, ampX, ampY, vitX, vitY, phase]
const PATHS = [
  [0.22, 0.72, 0.16, 0.12, 0.071, 0.053, 0.0],
  [0.78, 0.30, 0.15, 0.14, 0.059, 0.083, 1.7],
  [0.70, 0.82, 0.18, 0.10, 0.047, 0.067, 3.1],
  [0.25, 0.20, 0.14, 0.15, 0.089, 0.041, 4.4],
  [0.50, 0.50, 0.22, 0.18, 0.037, 0.061, 2.3],
  [0.92, 0.62, 0.10, 0.20, 0.064, 0.044, 5.2],
];
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const DEFAULT = [[40, 44, 52], [24, 26, 32], [58, 62, 72], [30, 32, 40], [46, 50, 60]].map((c, i) => ({ rgb: c, w: i ? 0.15 : 0.4 }));

/** list : [{ rgb: [r, g, b] (sRGB 0-255), w: part de la pochette 0-1 }], de la plus présente à la moins présente */
function toPoints(list) {
  const src = list?.length ? list : DEFAULT;
  // la couleur dominante occupe aussi le 6e point (plus de place) ; poids = présence, adoucie
  return PATHS.map((_, i) => {
    const c = src[i < src.length ? i : 0];
    const w = i >= src.length && i !== PATHS.length - 1 ? 0 : 0.15 + c.w; // un détail de la pochette reste un détail
    return { col: c.rgb.map(lin), w };
  });
}

export function createStageMesh(canvas, { isActive, still, onLost }) {
  let gl;
  try { gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' }); } catch { gl = null; }
  if (!gl) return null;
  const shader = (type, code) => { const s = gl.createShader(type); gl.shaderSource(s, code); gl.compileShader(s); return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null; };
  const vs = shader(gl.VERTEX_SHADER, VERT), fs = shader(gl.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); // un triangle couvre l'écran
  const aLoc = gl.getAttribLocation(prog, 'a');
  gl.enableVertexAttribArray(aLoc);
  gl.vertexAttribPointer(aLoc, 2, gl.FLOAT, false, 0, 0);
  const u = Object.fromEntries(['uRes', 'uTime', 'uCol', 'uPos', 'uW'].map((n) => [n, gl.getUniformLocation(prog, n)]));

  let lost = false;
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; onLost?.(); });

  // fondu entre deux palettes (changement de titre) : 1,4 s, courbe douce
  let from = toPoints(null), to = from, mixStart = 0;
  const MIX = 1400;
  const cols = new Float32Array(18), pos = new Float32Array(12), ws = new Float32Array(6);
  const t0 = performance.now();
  let raf = 0, fresh = true;
  // taille à l'écran, tenue à jour par l'observateur : la lire à chaque image forçait un calcul de mise en page
  let cw = 0, ch = 0;
  const measure = () => { cw = canvas.clientWidth; ch = canvas.clientHeight; };
  new ResizeObserver(measure).observe(canvas);

  function draw(now) {
    const s = 0.5 * Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(cw * s)), h = Math.max(1, Math.round(ch * s));
    // changer la taille du canevas arrête l'interface 60 à 70 ms : sous 10 % d'écart (barre des tâches masquée à l'ouverture),
    // le dégradé, flou par nature, est simplement étiré
    if (Math.abs(canvas.width - w) > w * 0.1 || Math.abs(canvas.height - h) > h * 0.1) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, canvas.width, canvas.height);
    const m = Math.min(1, (now - mixStart) / MIX), e = m * m * (3 - 2 * m);
    const t = still() ? 20 : (now - t0) / 1000;
    for (let i = 0; i < PATHS.length; i++) {
      const [x, y, ax, ay, fx, fy, ph] = PATHS[i], a = from[i].col, b = to[i].col;
      pos[i * 2] = x + ax * 1.5 * Math.sin(t * fx * 6.2832 * 1.1 + ph);
      pos[i * 2 + 1] = y + ay * 1.5 * Math.cos(t * fy * 6.2832 * 1.1 + ph * 1.3);
      for (let c = 0; c < 3; c++) cols[i * 3 + c] = a[c] + (b[c] - a[c]) * e;
      ws[i] = from[i].w + (to[i].w - from[i].w) * e;
    }
    gl.uniform2f(u.uRes, canvas.width, canvas.height);
    gl.uniform1f(u.uTime, t);
    gl.uniform3fv(u.uCol, cols);
    gl.uniform2fv(u.uPos, pos);
    gl.uniform1fv(u.uW, ws);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return m < 1;
  }
  function frame(now) {
    raf = 0;
    if (lost || !isActive() || !cw) return;
    let mixing = true;
    if (fresh || steadyFrame(now)) { fresh = false; mixing = draw(now); } // jusqu'à 60 images/s : le mouvement est rapide
    if (!still() || mixing) raf = requestAnimationFrame(frame);
  }
  const wake = () => { if (lost) return; if (!cw) measure(); if (!raf) raf = requestAnimationFrame(frame); };

  return {
    /** Nouvelle palette (fondu depuis les couleurs affichées). */
    setColors(list) {
      const now = performance.now(), m = Math.min(1, (now - mixStart) / MIX), e = m * m * (3 - 2 * m);
      // part de l'état affiché à l'instant (un changement de titre en plein fondu ne saute pas)
      from = from.map((p, i) => ({ col: p.col.map((v, c) => v + (to[i].col[c] - v) * e), w: p.w + (to[i].w - p.w) * e }));
      to = toPoints(list);
      mixStart = now;
      fresh = true;
      wake();
    },
    wake,
    /** Premier dessin fait à l'avance (core/warm.js) : la carte graphique finit de préparer le dégradé à ce moment-là. */
    warm() { if (lost) return; if (!cw) measure(); if (cw) draw(performance.now()); },
  };
}
