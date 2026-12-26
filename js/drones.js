// Allenamento da soli: droni virtuali che volano intorno a te.
// Con il giroscopio i droni restano "fermi nella stanza" e devi girarti per trovarli;
// senza giroscopio (computer) si muovono sullo schermo e li colpisci toccandoli.

import { sfx, buzz } from './audio.js?v=69';
import { weaponDamage } from './data.js?v=69';

const DEG = Math.PI / 180;

// I tipi di drone. hp: vita · size: grandezza · sp: velocità · dmg: danno del suo colpo
const KINDS = {
  scout: { hp: 60, size: 0.8, sp: 1.5, dmg: 8, pts: 100, col: '#35d6f0', shell: ['#e9eef4', '#93a1b3', '#3c4858'] },
  guardia: { hp: 100, size: 1, sp: 1, dmg: 12, pts: 150, col: '#ff8a3c', shell: ['#8d99a8', '#4b5665', '#1e2631'] },
  corazzato: { hp: 200, size: 1.3, sp: 0.6, dmg: 18, pts: 300, col: '#ff3b5c', shell: ['#77705f', '#3f3b33', '#191714'] },
};
// punti critici: l'occhio (danni doppi, e gli blocca lo sparo) e i due motori (una volta e mezza; a metà
// della vita del motore si rompe e il drone rallenta)
const EYE = { x: 0, y: 0.12, r: 0.34, k: 2 }, MOTOR = { x: 1.22, y: -0.34, rx: 0.62, ry: 0.3, k: 1.5, hp: 0.35 };

// I droni si disegnano una volta sola in memoria; in partita si copiano (gradienti e bagliori rifatti a
// ogni fotogramma costavano tanto ai telefoni lenti)
const PX = 96, art = {};
function sheet(w, h, f) { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.translate(w / 2, h / 2); x.scale(PX, PX); x.lineJoin = x.lineCap = 'round'; f(x); return c; }
function glow(col) {
  return art[col] || (art[col] = sheet(PX * 2, PX * 2, x => { const g = x.createRadialGradient(0, 0, 0, 0, 0, 1); g.addColorStop(0, '#fff'); g.addColorStop(0.18, col); g.addColorStop(0.45, col + '66'); g.addColorStop(1, col + '00'); x.fillStyle = g; x.fillRect(-1, -1, 2, 2); }));
}
function poly(x, p) { x.beginPath(); p.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.closePath(); }
// la scocca (senza eliche e senza la luce dell'occhio, che si muovono)
function body(kind) {
  if (art[kind]) return art[kind];
  const K = KINDS[kind], [hi, mid, lo] = K.shell, big = kind === 'corazzato', small = kind === 'scout';
  const paint = x => {
    const metal = (y0, y1) => { const g = x.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, hi); g.addColorStop(0.5, mid); g.addColorStop(1, lo); return g; };
    x.strokeStyle = '#0b0f15'; x.lineWidth = 0.045;
    // bracci
    for (const s of [-1, 1]) {
      poly(x, [[s * 0.35, -0.22], [s * 1.2, -0.3], [s * 1.2, -0.12], [s * 0.4, 0.12]]);
      x.fillStyle = metal(-0.4, 0.15); x.fill(); x.stroke();
      // motore: anello esterno e mozzo
      x.beginPath(); x.ellipse(s * MOTOR.x, MOTOR.y, 0.66, 0.24, 0, 0, 7); x.fillStyle = 'rgba(8,12,18,.5)'; x.fill();
      x.lineWidth = 0.1; x.strokeStyle = lo; x.stroke(); x.lineWidth = 0.035; x.strokeStyle = hi; x.stroke();
      x.strokeStyle = '#0b0f15'; x.lineWidth = 0.045;
      x.beginPath(); x.rect(s * MOTOR.x - 0.1, MOTOR.y - 0.16, 0.2, 0.42); x.fillStyle = metal(-0.5, 0.1); x.fill(); x.stroke();
      x.fillStyle = K.col; x.fillRect(s * MOTOR.x - 0.1, MOTOR.y + 0.16, 0.2, 0.05);
      // cannoncini sotto
      if (!small) { x.beginPath(); x.rect(s * 0.52 - 0.07, 0.4, 0.14, big ? 0.52 : 0.38); x.fillStyle = metal(0.3, 0.9); x.fill(); x.stroke(); }
    }
    // antenna
    x.beginPath(); x.moveTo(0.3, -0.62); x.lineTo(0.46, -1); x.lineWidth = 0.05; x.stroke(); x.fillStyle = K.col; x.beginPath(); x.arc(0.46, -1, 0.06, 0, 7); x.fill(); x.lineWidth = 0.045;
    // corpo a scudo
    poly(x, small ? [[-0.52, -0.55], [0.52, -0.55], [0.8, 0], [0.42, 0.62], [-0.42, 0.62], [-0.8, 0]] : [[-0.6, -0.68], [0.6, -0.68], [0.9, -0.12], [0.72, 0.5], [0.3, 0.84], [-0.3, 0.84], [-0.72, 0.5], [-0.9, -0.12]]);
    x.fillStyle = metal(-0.7, 0.85); x.fill(); x.stroke();
    // lastra sopra, prese d'aria, righe colorate
    poly(x, [[-0.46, -0.6], [0.46, -0.6], [0.56, -0.3], [-0.56, -0.3]]); x.fillStyle = 'rgba(255,255,255,.14)'; x.fill();
    x.fillStyle = K.col; for (const s of [-1, 1]) { poly(x, [[s * 0.6, -0.2], [s * 0.76, -0.1], [s * 0.62, 0.34], [s * 0.5, 0.3]]); x.fill(); }
    x.strokeStyle = 'rgba(0,0,0,.55)'; x.lineWidth = 0.035; for (const y of [-0.5, -0.42, -0.34]) { x.beginPath(); x.moveTo(-0.24, y); x.lineTo(0.24, y); x.stroke(); }
    if (big) { x.fillStyle = metal(-0.9, -0.5); x.strokeStyle = '#0b0f15'; x.lineWidth = 0.045; for (const s of [-1, 1]) { poly(x, [[s * 0.2, -0.86], [s * 0.74, -0.74], [s * 1, -0.2], [s * 0.8, -0.16], [s * 0.56, -0.58], [s * 0.2, -0.66]]); x.fill(); x.stroke(); } }
    // sede dell'occhio
    x.beginPath(); x.arc(0, EYE.y, 0.42, 0, 7); x.fillStyle = '#0a0e14'; x.fill(); x.lineWidth = 0.06; x.strokeStyle = hi; x.stroke();
    x.beginPath(); x.arc(0, EYE.y, 0.3, 0, 7); x.lineWidth = 0.03; x.strokeStyle = K.col; x.stroke();
  };
  const n = sheet(PX * 4, PX * 2.4, paint);
  // la stessa forma tutta bianca: il lampo quando lo colpisci
  const w = sheet(PX * 4, PX * 2.4, x => { x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(n, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = '#fff'; x.fillRect(0, 0, n.width, n.height); x.restore(); });
  return art[kind] = { n, w };
}
const blade = () => art.blade || (art.blade = sheet(PX * 1.3, PX * 0.6, x => { x.scale(1, 0.34); const g = x.createRadialGradient(0, 0, 0.05, 0, 0, 0.6); g.addColorStop(0, 'rgba(210,225,240,.15)'); g.addColorStop(1, 'rgba(220,235,250,.4)'); x.beginPath(); x.arc(0, 0, 0.6, 0, 7); x.fillStyle = g; x.fill(); x.fillStyle = 'rgba(25,32,42,.75)'; x.fillRect(-0.58, -0.09, 1.16, 0.18); }));
const puff = () => art.puff || (art.puff = sheet(PX, PX, x => { const g = x.createRadialGradient(0, 0, 0, 0, 0, 0.5); g.addColorStop(0, 'rgba(70,72,78,.6)'); g.addColorStop(1, 'rgba(70,72,78,0)'); x.fillStyle = g; x.fillRect(-0.5, -0.5, 1, 1); }));

export function rotMatrix(alpha, beta, gamma) {
  const x = beta * DEG, y = gamma * DEG, z = alpha * DEG;
  const cX = Math.cos(x), cY = Math.cos(y), cZ = Math.cos(z);
  const sX = Math.sin(x), sY = Math.sin(y), sZ = Math.sin(z);
  return [
    cZ * cY - sZ * sX * sY, -cX * sZ, cY * sZ * sX + cZ * sY,
    cY * sZ + cZ * sX * sY, cZ * cX, sZ * sY - cZ * cY * sX,
    -cX * sY, sX, cX * cY,
  ];
}

export const dirOf = (az, el) => [Math.cos(el) * Math.sin(az), Math.cos(el) * Math.cos(az), Math.sin(el)];

export class Drones {
  constructor({ cam, onHud, onHurt, onEnd }) {
    this.cam = cam;
    this.onHud = onHud;
    this.onHurt = onHurt;
    this.onEnd = onEnd;
    this.ori = null;
    this.gyro = false;
    this.drones = [];
    this.fx = [];
    this.running = false;
    this.onOri = e => {
      if (e.alpha == null && e.beta == null) return;
      this.ori = { a: e.alpha || 0, b: e.beta || 0, g: e.gamma || 0 };
      this.gyro = true;
    };
  }

  // va chiamato dentro un tocco dell'utente (iPhone chiede il permesso)
  async askPermission() {
    try {
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        const r = await DeviceOrientationEvent.requestPermission();
        if (r !== 'granted') return false;
      }
    } catch (e) { return false; }
    return true;
  }

  async start() {
    window.addEventListener('deviceorientation', this.onOri);
    this.hp = 100;
    this.score = 0;
    this.kills = 0;
    this.wave = 0;
    this.drones = [];
    this.fx = [];
    this.shieldUntil = 0;
    this.odUntil = 0;
    // disegni pronti prima della prima ondata: il primo drone non fa inceppare il gioco
    for (const k in KINDS) { body(k); glow(KINDS[k].col); }
    blade(); puff(); glow('#ffb347'); glow('#ff3355');
    this.running = true;
    this.waveAt = performance.now() + 1500;
    this.banner = { text: 'Preparati…', until: performance.now() + 1500 };
    await new Promise(r => setTimeout(r, 600));
  }

  stop() {
    this.running = false;
    window.removeEventListener('deviceorientation', this.onOri);
  }

  frameInfo(W, H) {
    const g = this.cam.ready ? this.cam.geom() : null;
    let f;
    if (g) {
      const long = Math.max(g.vw, g.vh);
      const fv = (long / 2) / Math.tan(34 * DEG);
      f = fv * g.k;
    } else {
      f = H / (2 * Math.tan(30 * DEG));
    }
    const R = this.ori ? rotMatrix(this.ori.a, this.ori.b, this.ori.g) : null;
    const ang = (((screen.orientation && screen.orientation.angle) || window.orientation || 0) + (this.cam.rot || 0)) * DEG;
    const right = [Math.cos(ang), -Math.sin(ang), 0];
    const up = [Math.sin(ang), Math.cos(ang), 0];
    const fw = R ? [-R[2], -R[5], -R[8]] : [0, 1, 0];
    return { W, H, f, R, right, up, fw };
  }

  project(d, fi) {
    const R = fi.R;
    // da mondo a telefono: R trasposta
    const dd = [R[0] * d[0] + R[3] * d[1] + R[6] * d[2], R[1] * d[0] + R[4] * d[1] + R[7] * d[2], R[2] * d[0] + R[5] * d[1] + R[8] * d[2]];
    const x = dd[0] * fi.right[0] + dd[1] * fi.right[1];
    const y = dd[0] * fi.up[0] + dd[1] * fi.up[1];
    const z = -dd[2];
    if (z < 0.08) return { x: 0, y: 0, vis: false, back: true, dx: x, dy: y };
    return { x: fi.W / 2 + (fi.f * x) / z, y: fi.H / 2 - (fi.f * y) / z, vis: true, dx: x, dy: y };
  }

  spawnWave(fi) {
    this.wave++;
    const n = Math.min(2 + Math.floor(this.wave * 0.75), 7);
    const az0 = Math.atan2(fi.fw[0], fi.fw[1]);
    const sp = 1 + this.wave * 0.12;
    for (let i = 0; i < n; i++) {
      // dalla seconda ondata le guardie, dalla quarta anche i corazzati (al massimo due)
      const q = Math.random(), kind = this.wave >= 4 && i < 2 && q < 0.6 ? 'corazzato' : this.wave >= 2 && q < 0.5 ? 'guardia' : 'scout', K = KINDS[kind];
      const d = {
        kind, K, max: K.hp, hp: K.hp, motor: [1, 1], tilt: 0, hitAt: 0, critAt: 0, bar: 1, smokeAt: 0,
        id: Math.random(),
        az: az0 + (Math.random() * 2 - 1) * (this.gyro ? 110 : 40) * DEG,
        el: (Math.random() * 30 - 5) * DEG,
        vaz: (Math.random() < 0.5 ? -1 : 1) * (0.08 + Math.random() * 0.18) * sp * K.sp,
        ph: Math.random() * 6,
        nextAtk: 3 + Math.random() * 6 / sp,
        charge: 0,
        sx: Math.random(), sy: 0.2 + Math.random() * 0.5,
        vx: (Math.random() * 2 - 1) * 0.12 * sp * K.sp, vy: (Math.random() * 2 - 1) * 0.08 * sp * K.sp,
        spin: 0,
      };
      this.drones.push(d);
    }
    this.banner = { text: `Ondata ${this.wave}`, until: performance.now() + 1600 };
    sfx.drone();
  }

  gadget(gk) {
    const now = performance.now();
    if (gk === 'scudo') this.shieldUntil = now + 5000;
    if (gk === 'cura') this.hp = Math.min(100, this.hp + 50);
    if (gk === 'potenza') this.odUntil = now + 8000;
    if (gk === 'flash') for (const d of this.drones) { d.charge = 0; d.nextAtk += 3; }
  }

  // che cosa c'è del drone in quel punto dello schermo: 'eye', 'm0', 'm1' (motori), 'body' o niente.
  // pad: margine in pixel
  part(d, px, py, pad) {
    const r = d.rad, c = Math.cos(-d.tilt), s = Math.sin(-d.tilt), X = px - d.scr.x, Y = py - d.scr.y, x = (X * c - Y * s) / r, y = (X * s + Y * c) / r, p = pad / r;
    if (Math.hypot(x - EYE.x, y - EYE.y) <= EYE.r + p * 0.5) return 'eye';
    // il corpo arriva fin dove comincia il braccio: lì in mezzo non è motore
    if (Math.abs(x) > 0.8) for (const i of [0, 1]) { const u = (x - (i ? 1 : -1) * MOTOR.x) / (MOTOR.rx + p), v = (y - MOTOR.y) / (MOTOR.ry + p); if (u * u + v * v <= 1) return 'm' + i; }
    return Math.hypot(x, y) <= 0.88 + p || (Math.abs(x) <= 1.2 && y > -0.34 - p && y < 0.05 + p) ? 'body' : null;
  }

  // colpo nel punto pt dello schermo (centro, punto sparso se non miri, o punto toccato).
  // Restituisce { id, dmg, crit, kill, broke } o false
  fire(tol = 1, pt = null, tap = false, wk = 'impulso') {
    if (!this.running) return false;
    const fi = this.last;
    if (!fi) return false;
    const now = performance.now(), px = pt ? pt.x : fi.W / 2, py = pt ? pt.y : fi.H / 2;
    let best = null, part = null, bd = Infinity;
    for (const d of this.drones) {
      if (!d.scr || !d.scr.vis) continue;
      const dist = Math.hypot(d.scr.x - px, d.scr.y - py);
      if (dist > d.rad * 2.4 + 30 || dist >= bd) continue;
      // un piccolo margine; col dito (senza giroscopio) un po' di più
      const q = this.part(d, px, py, tap ? Math.max(8, d.rad * 0.3) : 3 + 3 * tol);
      if (q) { bd = dist; best = d; part = q; }
    }
    if (!best) return false;
    const d = best, m = part === 'm0' ? 0 : part === 'm1' ? 1 : -1, alive = m >= 0 && d.motor[m] > 0;
    const base = weaponDamage(wk, d.kind === 'scout' ? 0.12 : 0.2) * (now < this.odUntil ? 2 : 1);
    const crit = part === 'eye' || alive, dmg = Math.min(d.hp, Math.round(base * (part === 'eye' ? EYE.k : alive ? MOTOR.k : 1)));
    const out = { id: d.id, dmg, crit, kill: false, broke: false };
    d.hp -= dmg;
    d.hitAt = now;
    if (crit) d.critAt = now;
    if (alive && (d.motor[m] -= dmg / (d.max * MOTOR.hp)) <= 0) {
      // motore rotto: pende da quella parte e va piano
      d.motor[m] = 0;
      out.broke = d.hp > 0;
      for (const k of ['vaz', 'vx', 'vy']) d[k] *= 0.55;
      this.boom(d.scr.x + (m ? 1 : -1) * d.rad * MOTOR.x, d.scr.y + d.rad * MOTOR.y, d.rad * 0.45, '#ffb347');
    }
    if (d.hp <= 0) {
      out.kill = true;
      this.drones = this.drones.filter(q => q !== d);
      this.kills++;
      this.score += d.K.pts + Math.round(d.charge * 100) + (crit ? 50 : 0) + this.wave * 10;
      this.boom(d.scr.x, d.scr.y, d.rad, d.K.col, true);
      sfx.boom();
      if (!this.drones.length) this.waveAt = now + 2200;
    } else if (part === 'eye' && d.charge > 0) {
      // colpito nell'occhio mentre carica: lo sparo salta
      d.charge = 0;
      d.nextAtk = 2 + Math.random() * 2;
    }
    return out;
  }

  // scoppio: bagliore, anello e (big) pezzi che volano
  boom(x, y, r, col, big = false) {
    const bits = [];
    for (let i = 0; i < (big ? 9 : 4); i++) { const a = Math.random() * 7, v = r * (2 + Math.random() * 4); bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - r * 2, a, va: (Math.random() - 0.5) * 20, l: r * (0.12 + Math.random() * 0.25) }); }
    this.fx.push({ x, y, t: performance.now(), r, col, bits, big, ms: big ? 650 : 400 });
  }

  frame(dt, ctx, W, H) {
    if (!this.running) return;
    const now = performance.now();
    const fi = this.frameInfo(W, H);
    this.last = fi;
    if (!this.drones.length && now >= this.waveAt) this.spawnWave(fi);

    for (const d of this.drones) {
      d.spin += dt * 30;
      if (this.gyro && fi.R) {
        d.az += d.vaz * dt;
        const el = d.el + Math.sin(now / 900 + d.ph) * 4 * DEG;
        d.scr = this.project(dirOf(d.az, el), fi);
        d.rad = Math.max(16, fi.f * 0.062 * d.K.size);
      } else {
        d.sx += d.vx * dt; d.sy += d.vy * dt;
        if (d.sx < 0.08 || d.sx > 0.92) d.vx *= -1;
        if (d.sy < 0.15 || d.sy > 0.7) d.vy *= -1;
        d.sx = Math.min(0.92, Math.max(0.08, d.sx));
        d.sy = Math.min(0.7, Math.max(0.15, d.sy));
        d.scr = { x: d.sx * W, y: d.sy * H + Math.sin(now / 700 + d.ph) * 8, vis: true };
        d.rad = Math.max(20, Math.min(W, H) * 0.075 * d.K.size);
      }
      // attacco
      if (d.charge > 0) {
        d.charge += dt / 2.4;
        if (d.charge >= 1) {
          d.charge = 0;
          d.nextAtk = 3 + Math.random() * 5 / (1 + this.wave * 0.1);
          if (now < this.shieldUntil) { sfx.blocked(); continue; }
          this.hp -= d.K.dmg;
          this.onHurt();
          sfx.hurt();
          buzz(150);
          if (this.hp <= 0) {
            this.hp = 0;
            this.stop();
            this.onEnd({ score: this.score, kills: this.kills, wave: this.wave });
            return;
          }
        }
      } else {
        d.nextAtk -= dt;
        if (d.nextAtk <= 0) { d.charge = 0.001; sfx.drone(); }
      }
    }

    // disegno
    for (const d of this.drones) {
      if (d.scr.vis) this.drawDrone(ctx, d.scr.x, d.scr.y, d.rad, d, now);
      else if (d.charge > 0 || !this.drones.some(o => o.scr.vis)) this.drawArrow(ctx, d, W, H, now);
    }
    this.drawFx(ctx, dt, now);
    if (this.banner && now < this.banner.until) {
      ctx.font = '700 34px "Chakra Petch", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(0,0,0,.45)';
      ctx.fillText(this.banner.text, W / 2 + 2, H * 0.3 + 2);
      ctx.fillStyle = '#fff';
      ctx.fillText(this.banner.text, W / 2, H * 0.3);
    }
    this.onHud({ hp: this.hp, score: this.score, wave: this.wave, left: this.drones.length, gyro: this.gyro });
  }

  drawDrone(ctx, x, y, r, d, now) {
    const K = d.K, B = body(d.kind), k = r / PX, charging = d.charge > 0;
    // pende quando gira e quando ha perso un motore
    const lean = (d.motor[0] > 0 ? 0 : -0.3) + (d.motor[1] > 0 ? 0 : 0.3) + Math.sin(now / 600 + d.ph) * 0.05;
    d.tilt += (lean - d.tilt) * 0.12;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(d.tilt);
    ctx.imageSmoothingQuality = 'medium';
    const put = (c, px, py, s = 1, sx = 1) => ctx.drawImage(c, px * r - c.width * k * s * sx / 2, py * r - c.height * k * s / 2, c.width * k * s * sx, c.height * k * s);
    put(B.n, 0, 0);
    // eliche: si vedono larghe e strette mentre girano
    for (const i of [0, 1]) if (d.motor[i] > 0) put(blade(), (i ? 1 : -1) * MOTOR.x, MOTOR.y - 0.12, 1, 0.55 + 0.45 * Math.abs(Math.cos(d.spin * (1.1 + i * 0.13))));
    // lampo bianco del colpo
    const f = 1 - (now - d.hitAt) / 110;
    if (f > 0) { ctx.globalAlpha = 0.75 * f; put(B.w, 0, 0); ctx.globalAlpha = 1; }
    // occhio: luce fissa, rossa e sempre più grande mentre carica
    put(glow(charging ? '#ff3355' : K.col), EYE.x, EYE.y, charging ? 0.42 + d.charge * 0.35 + 0.06 * Math.sin(now / 45) : 0.36);
    if (charging) {
      ctx.beginPath();
      ctx.arc(0, EYE.y * r, r * 0.46, -Math.PI / 2, -Math.PI / 2 + d.charge * Math.PI * 2);
      ctx.strokeStyle = '#ff3355';
      ctx.lineWidth = Math.max(3, r * 0.09);
      ctx.stroke();
    }
    ctx.restore();
    // motore rotto o quasi abbattuto: fuma
    const broken = d.motor[0] <= 0 ? -1 : d.motor[1] <= 0 ? 1 : 0;
    if ((broken || d.hp < d.max * 0.35) && now - d.smokeAt > 90) { d.smokeAt = now; this.fx.push({ smoke: true, x: x + broken * r * MOTOR.x, y: y - r * 0.3, t: now, r: r * 0.5, ms: 600 }); }
    // vita: compare appena lo colpisci; la parte chiara mostra quanto gli hai appena tolto
    const h = d.hp / d.max;
    d.bar += (h - d.bar) * 0.1;
    if (h >= 1) return;
    const w = r * 1.9, bh = Math.max(4, r * 0.1), bx = x - w / 2, by = y - r * 1.25;
    ctx.fillStyle = 'rgba(6,9,14,.75)'; ctx.fillRect(bx - 1.5, by - 1.5, w + 3, bh + 3);
    ctx.fillStyle = '#fff'; ctx.fillRect(bx, by, w * Math.max(h, d.bar), bh);
    ctx.fillStyle = h > 0.5 ? '#3ee08f' : h > 0.25 ? '#ffc940' : '#ff3b5c'; ctx.fillRect(bx, by, w * h, bh);
  }

  drawFx(ctx, dt, now) {
    if (!this.fx.length) return;
    this.fx = this.fx.filter(e => now - e.t < e.ms);
    ctx.save();
    for (const e of this.fx) {
      const k = (now - e.t) / e.ms, put = (c, r) => ctx.drawImage(c, e.x - r, e.y - r, r * 2, r * 2);
      if (e.smoke) { ctx.globalAlpha = 1 - k; e.y -= 40 * dt; put(puff(), e.r * (0.6 + k)); continue; }
      ctx.globalAlpha = 1 - k;
      put(glow('#ffb347'), e.r * (1.2 + k * 1.6));
      if (e.big && k < 0.4) { ctx.globalAlpha = 1 - k / 0.4; put(glow(e.col), e.r * 2.4 * (0.5 + k)); }
      ctx.globalAlpha = 1 - k;
      ctx.beginPath(); ctx.arc(e.x, e.y, e.r * (0.8 + k * 2), 0, 7);
      ctx.strokeStyle = e.col; ctx.lineWidth = e.r * 0.12 * (1 - k) + 0.5; ctx.stroke();
      ctx.lineWidth = Math.max(2, e.r * 0.09); ctx.strokeStyle = '#2a323e';
      ctx.beginPath();
      for (const b of e.bits) { b.vy += e.r * 14 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.a += b.va * dt; const c = Math.cos(b.a) * b.l, s = Math.sin(b.a) * b.l; ctx.moveTo(b.x - c, b.y - s); ctx.lineTo(b.x + c, b.y + s); }
      ctx.stroke();
    }
    ctx.restore();
  }

  drawArrow(ctx, d, W, H, now) {
    let dx = d.scr.dx || 0, dy = -(d.scr.dy || 0);
    if (d.scr.back && Math.hypot(dx, dy) < 0.05) dx = 1;
    const a = Math.atan2(dy, dx);
    const m = 40;
    const t = Math.min((W / 2 - m) / Math.abs(Math.cos(a) || 1e-6), (H / 2 - m) / Math.abs(Math.sin(a) || 1e-6));
    const x = W / 2 + Math.cos(a) * t, y = H / 2 + Math.sin(a) * t;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(18, 0);
    ctx.lineTo(-10, -13);
    ctx.lineTo(-4, 0);
    ctx.lineTo(-10, 13);
    ctx.closePath();
    const blink = d.charge > 0 ? 0.5 + 0.5 * Math.sin(now / 80) : 0.8;
    ctx.fillStyle = d.charge > 0 ? `rgba(255,51,85,${blink})` : 'rgba(255,255,255,.75)';
    ctx.fill();
    ctx.restore();
  }
}
