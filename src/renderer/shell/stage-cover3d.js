// Pochette 3D du lecteur plein écran : elle flotte doucement d'elle-même, s'incline vers le pointeur au survol,
// avec un reflet qui glisse à sa surface et une ombre portée qui se décale à l'opposé ; à la pause, elle recule
// un peu (comme Apple Music). Tout passe par des ressorts physiques : chaque mouvement part de l'état réel,
// on peut l'interrompre à tout moment, rien ne saute.
// Performances : seules transform et opacity changent (le compositeur s'en charge, aucune peinture) ; l'ombre
// est une couche floutée une fois pour toutes qui se déplace ; la boucle ne tourne que lecteur ouvert. Au repos, le
// flottement (moins de 3 px par seconde au bord) avance avec le fond et la pluie (core/frames.js) ; dès que le pointeur
// s'en mêle ou qu'un ressort travaille, chaque image de l'écran compte.
import { steadyFrame } from '../core/frames.js';

const MAX_TILT = 11;   // degrés d'inclinaison au bord de la pochette
const IDLE = 2.4;      // amplitude du flottement au repos (degrés)
const CALM = 2.6;      // degrés/s : le flottement reste dessous (1,7 au plus), un retour de survol passe au-dessus

// ressort amorti (raideur, amortissement relatif) : léger dépassement, jamais de rebond visible
function spring(k = 140, zeta = 0.82) {
  const c = 2 * Math.sqrt(k) * zeta;
  return {
    v: 0, vel: 0, to: 0,
    step(dt) { const a = -k * (this.v - this.to) - c * this.vel; this.vel += a * dt; this.v += this.vel * dt; },
    set(x) { this.v = this.to = x; this.vel = 0; },
    get idle() { return Math.abs(this.v - this.to) < 1e-4 && Math.abs(this.vel) < 1e-3; },
  };
}

export function createCover3d({ area, tilt, glare, shadow, isActive, still, playing }) {
  const rx = spring(), ry = spring(), lift = spring(170, 0.9), press = spring(120, 0.86), idleAmp = spring(30, 1);
  const all = [rx, ry, lift, press, idleAmp];
  let raf = 0, last = 0, t0 = performance.now(), hover = false, px = 0, py = 0, rect = null;
  let frozen = true, idleTimer = 0; // figée de la fermeture à la prochaine ouverture (l'animation de fermeture mesure sa place)

  const glareBox = glare.parentElement;
  // seulement le flottement : ni survol, ni soulèvement, ni recul de pause en cours
  const floating = () => !frozen && !hover && lift.idle && press.idle && press.to === (playing() ? 0 : 1) && Math.abs(rx.vel) + Math.abs(ry.vel) < CALM;

  function write() {
    const s = 1 + lift.v * 0.025 - press.v * 0.055;
    tilt.style.transform = `perspective(1300px) rotateX(${rx.v.toFixed(3)}deg) rotateY(${ry.v.toFixed(3)}deg) scale(${s.toFixed(4)})`;
    // reflet : à l'opposé de l'inclinaison, plus visible au survol
    glare.style.transform = `translate(${(-ry.v / MAX_TILT * 22).toFixed(2)}%, ${(rx.v / MAX_TILT * 22).toFixed(2)}%)`;
    glareBox.style.opacity = (0.12 + lift.v * 0.75).toFixed(3);
    // ombre : se décale à l'opposé de la pochette, s'éloigne quand elle se soulève, se resserre à la pause
    shadow.style.transform = `translate(${(-ry.v * 1.5).toFixed(2)}px, ${(rx.v * 1.5 + 10 + lift.v * 8).toFixed(2)}px) scale(${(1 - press.v * 0.07 + lift.v * 0.03).toFixed(4)})`;
    shadow.style.opacity = (0.62 + lift.v * 0.18 - press.v * 0.22).toFixed(3);
  }

  function frame(now) {
    raf = 0;
    if (!isActive() || still()) return;
    if (floating() && !steadyFrame(now)) { raf = requestAnimationFrame(frame); return; }
    const dt = Math.min(1 / 30, (now - last) / 1000 || 1 / 60);
    last = now;
    const t = (now - t0) / 1000;
    press.to = frozen || playing() || now - t0 < 450 ? 0 : 1;
    if (frozen) {
      rx.to = ry.to = lift.to = 0;
    } else if (hover) {
      ry.to = px * MAX_TILT;
      rx.to = -py * MAX_TILT;
    } else {
      // flottement lent, sur deux fréquences sans rapport simple : jamais deux fois le même mouvement
      rx.to = idleAmp.v * IDLE * Math.sin(t * 0.47) * 0.8;
      ry.to = idleAmp.v * IDLE * Math.sin(t * 0.31 + 1.3);
    }
    // deux demi-pas : stable même quand une image saute
    for (let i = 0; i < 2; i++) for (const s of all) s.step(dt / 2);
    write();
    raf = requestAnimationFrame(frame);
  }
  const wake = () => { if (!raf && !still()) { last = performance.now(); raf = requestAnimationFrame(frame); } };

  const measure = () => { rect = area.getBoundingClientRect(); };
  area.addEventListener('pointerenter', () => { measure(); wake(); });
  area.addEventListener('pointermove', (e) => {
    if (still()) return;
    if (!rect) measure();
    const nx = (e.clientX - rect.left) / rect.width * 2 - 1, ny = (e.clientY - rect.top) / rect.height * 2 - 1;
    // un peu de marge autour de la pochette : l'inclinaison commence avant d'y entrer
    hover = Math.abs(nx) <= 1.12 && Math.abs(ny) <= 1.12;
    px = Math.max(-1, Math.min(1, nx));
    py = Math.max(-1, Math.min(1, ny));
    lift.to = hover && !frozen ? 1 : 0;
    wake();
  });
  area.addEventListener('pointerleave', () => { hover = false; lift.to = 0; rect = null; });
  addEventListener('resize', () => { rect = null; });

  return {
    /** Remet la pochette à plat et à sa taille, tout de suite : l'animation d'ouverture et de fermeture mesure sa
     *  place à cet instant (une pochette inclinée ou réduite fausserait le trajet). */
    reset() {
      all.forEach((s) => s.set(0));
      hover = false;
      frozen = true;
      clearTimeout(idleTimer);
      if (still()) {
        // sans transition : la place mesurée juste après doit déjà être la bonne
        tilt.style.transition = 'none';
        tilt.style.transform = ''; glareBox.style.opacity = ''; shadow.style.transform = ''; shadow.style.opacity = '';
        void tilt.offsetWidth;
        tilt.style.transition = '';
      }
      else write();
    },
    /** Ouverture : démarre la boucle ; le flottement (et le recul si en pause) arrive en douceur après l'ouverture. */
    start() {
      frozen = false;
      if (still()) return this.sync();
      t0 = performance.now();
      idleTimer = setTimeout(() => { idleAmp.to = 1; }, 450);
      wake();
    },
    /** La pochette change de place (paroles masquées ou affichées) : sa position est à remesurer. */
    moved() { rect = null; hover = false; lift.to = 0; },
    /** Lecture / pause (mouvement réduit : pas de boucle, simple changement de taille). */
    sync() {
      if (still()) { tilt.style.transform = playing() ? '' : 'scale(.945)'; return; }
      wake();
    },
  };
}
