// Allenamento da soli: droni virtuali che volano intorno a te.
// Con il giroscopio i droni restano "fermi nella stanza" e devi girarti per trovarli;
// senza giroscopio (computer) si muovono sullo schermo e li colpisci toccandoli.

import { sfx, buzz } from './audio.js?v=32';

const DEG = Math.PI / 180;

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
    const n = Math.min(2 + this.wave, 8);
    const az0 = Math.atan2(fi.fw[0], fi.fw[1]);
    const sp = 1 + this.wave * 0.12;
    for (let i = 0; i < n; i++) {
      const d = {
        id: Math.random(),
        az: az0 + (Math.random() * 2 - 1) * (this.gyro ? 110 : 40) * DEG,
        el: (Math.random() * 30 - 5) * DEG,
        vaz: (Math.random() < 0.5 ? -1 : 1) * (0.08 + Math.random() * 0.18) * sp,
        ph: Math.random() * 6,
        hp: this.wave >= 4 && Math.random() < 0.35 ? 2 : 1,
        nextAtk: 3 + Math.random() * 6 / sp,
        charge: 0,
        sx: Math.random(), sy: 0.2 + Math.random() * 0.5,
        vx: (Math.random() * 2 - 1) * 0.12 * sp, vy: (Math.random() * 2 - 1) * 0.08 * sp,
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

  // colpo nel punto pt dello schermo (centro, punto sparso se non miri, o punto toccato)
  fire(tol = 1, pt = null, tap = false) {
    if (!this.running) return false;
    const fi = this.last;
    if (!fi) return false;
    let best = null, bd = Infinity;
    for (const d of this.drones) {
      if (!d.scr || !d.scr.vis) continue;
      const px = pt ? pt.x : fi.W / 2, py = pt ? pt.y : fi.H / 2;
      const dist = Math.hypot(d.scr.x - px, d.scr.y - py);
      const lim = d.rad * (tap ? 1.4 : 1.25 * tol);
      if (dist < lim && dist < bd) { bd = dist; best = d; }
    }
    if (!best) return false;
    best.hp -= performance.now() < this.odUntil ? 2 : 1;
    if (best.hp <= 0) {
      this.drones = this.drones.filter(d => d !== best);
      this.kills++;
      this.score += 100 + Math.round(best.charge * 100) + this.wave * 10;
      this.fx.push({ x: best.scr.x, y: best.scr.y, t: performance.now(), r: best.rad });
      sfx.boom();
      if (!this.drones.length) this.waveAt = performance.now() + 2200;
    } else {
      best.charge = 0;
      best.nextAtk += 2;
    }
    return true;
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
        d.rad = Math.max(18, fi.f * 0.07);
      } else {
        d.sx += d.vx * dt; d.sy += d.vy * dt;
        if (d.sx < 0.08 || d.sx > 0.92) d.vx *= -1;
        if (d.sy < 0.15 || d.sy > 0.7) d.vy *= -1;
        d.sx = Math.min(0.92, Math.max(0.08, d.sx));
        d.sy = Math.min(0.7, Math.max(0.15, d.sy));
        d.scr = { x: d.sx * W, y: d.sy * H + Math.sin(now / 700 + d.ph) * 8, vis: true };
        d.rad = Math.max(22, Math.min(W, H) * 0.07);
      }
      // attacco
      if (d.charge > 0) {
        d.charge += dt / 2.4;
        if (d.charge >= 1) {
          d.charge = 0;
          d.nextAtk = 3 + Math.random() * 5 / (1 + this.wave * 0.1);
          if (now < this.shieldUntil) { sfx.blocked(); continue; }
          this.hp -= 12;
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
    this.fx = this.fx.filter(e => now - e.t < 500);
    for (const e of this.fx) {
      const k = (now - e.t) / 500;
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.r * (1 + k * 2), 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255,210,80,${1 - k})`;
      ctx.lineWidth = 6 * (1 - k) + 1;
      ctx.stroke();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        ctx.fillStyle = `rgba(255,120,60,${1 - k})`;
        ctx.fillRect(e.x + Math.cos(a) * e.r * k * 2.4 - 3, e.y + Math.sin(a) * e.r * k * 2.4 - 3, 6, 6);
      }
    }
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
    ctx.save();
    ctx.translate(x, y);
    // bracci e rotori
    ctx.strokeStyle = '#2b3442';
    ctx.lineWidth = r * 0.16;
    ctx.lineCap = 'round';
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(s * r * 1.25, -r * 0.45);
      ctx.stroke();
      ctx.save();
      ctx.translate(s * r * 1.25, -r * 0.5);
      ctx.scale(1, 0.28);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.62, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(200,220,240,.35)';
      ctx.fill();
      ctx.rotate(d.spin * s);
      ctx.fillStyle = 'rgba(30,40,50,.8)';
      ctx.fillRect(-r * 0.6, -r * 0.07, r * 1.2, r * 0.14);
      ctx.restore();
    }
    // corpo
    const g = ctx.createRadialGradient(-r * 0.3, -r * 0.35, r * 0.1, 0, 0, r);
    g.addColorStop(0, '#f2f5f8');
    g.addColorStop(0.55, '#a9b6c6');
    g.addColorStop(1, '#4a5768');
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.8, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#1d2430';
    ctx.stroke();
    // occhio
    const charging = d.charge > 0;
    const pulse = charging ? 0.6 + 0.4 * Math.sin(now / (60 - d.charge * 40)) : 1;
    ctx.beginPath();
    ctx.arc(0, r * 0.08, r * 0.36, 0, Math.PI * 2);
    ctx.fillStyle = '#111821';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, r * 0.08, r * 0.22, 0, Math.PI * 2);
    ctx.fillStyle = charging ? `rgba(255,${Math.round(60 * pulse)},70,1)` : '#35d6f0';
    ctx.shadowColor = charging ? '#ff3355' : '#35d6f0';
    ctx.shadowBlur = 18 * pulse;
    ctx.fill();
    ctx.shadowBlur = 0;
    if (d.hp > 1) {
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.95, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffc940';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    if (charging) {
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.15, -Math.PI / 2, -Math.PI / 2 + d.charge * Math.PI * 2);
      ctx.strokeStyle = '#ff3355';
      ctx.lineWidth = 5;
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
