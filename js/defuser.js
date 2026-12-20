// Il disinnescatore piazzato dagli attaccanti, come lo vede un difensore
// (o, con drop, quello caduto a terra che gli attaccanti devono raccogliere).
// Con il giroscopio resta fermo in un punto della stanza (ti devi girare per trovarlo);
// senza, si muove piano sullo schermo (quello a terra sta fermo).

import { rotMatrix, dirOf } from './drones.js?v=16';

const DEG = Math.PI / 180;

export class Defuser {
  constructor(cam, opts = {}) {
    this.cam = cam;
    this.drop = !!opts.drop;
    this.ori = null;
    this.on = false;
    this.scr = null;
    this.onOri = e => {
      if (e.alpha == null && e.beta == null) return;
      this.ori = { a: e.alpha || 0, b: e.beta || 0, g: e.gamma || 0 };
    };
  }

  show() {
    if (this.on) return;
    this.on = true;
    this.az = null;
    this.t0 = performance.now();
    window.addEventListener('deviceorientation', this.onOri);
  }

  hide() {
    if (!this.on) return;
    this.on = false;
    this.scr = null;
    window.removeEventListener('deviceorientation', this.onOri);
  }

  frameInfo(W, H) {
    const g = this.cam.ready ? this.cam.geom() : null;
    const f = g ? ((Math.max(g.vw, g.vh) / 2) / Math.tan(34 * DEG)) * g.k : H / (2 * Math.tan(30 * DEG));
    const R = this.ori ? rotMatrix(this.ori.a, this.ori.b, this.ori.g) : null;
    const ang = (((screen.orientation && screen.orientation.angle) || window.orientation || 0) + (this.cam.rot || 0)) * DEG;
    return { W, H, f, R, right: [Math.cos(ang), -Math.sin(ang), 0], up: [Math.sin(ang), Math.cos(ang), 0], fw: R ? [-R[2], -R[5], -R[8]] : [0, 1, 0] };
  }

  project(d, fi) {
    const R = fi.R;
    const dd = [R[0] * d[0] + R[3] * d[1] + R[6] * d[2], R[1] * d[0] + R[4] * d[1] + R[7] * d[2], R[2] * d[0] + R[5] * d[1] + R[8] * d[2]];
    const x = dd[0] * fi.right[0] + dd[1] * fi.right[1];
    const y = dd[0] * fi.up[0] + dd[1] * fi.up[1];
    const z = -dd[2];
    if (z < 0.08) return { vis: false, dx: x, dy: y };
    return { x: fi.W / 2 + (fi.f * x) / z, y: fi.H / 2 - (fi.f * y) / z, vis: true, dx: x, dy: y };
  }

  // disegna e ricorda dov'è sullo schermo; secs = secondi che restano, k = vita rimasta (0..1)
  frame(ctx, W, H, now, secs, k) {
    if (!this.on) return;
    const fi = this.frameInfo(W, H);
    let p, rad;
    if (fi.R) {
      if (this.az == null) {
        // compare un po' di lato rispetto a dove guardi, all'altezza di un mobile
        this.az = Math.atan2(fi.fw[0], fi.fw[1]) + (Math.random() < 0.5 ? -1 : 1) * (25 + Math.random() * 35) * DEG;
        this.el = (this.drop ? -32 + Math.random() * 10 : -12 + Math.random() * 10) * DEG;
      }
      p = this.project(dirOf(this.az + (this.drop ? 0 : Math.sin(now / 1300) * 1.5 * DEG), this.el), fi);
      rad = Math.max(34, fi.f * 0.11);
    } else if (this.drop) {
      p = { x: W * 0.34, y: H * 0.66, vis: true };
      rad = Math.max(30, Math.min(W, H) * 0.1);
    } else {
      const t = (now - this.t0) / 1000;
      p = { x: W * (0.5 + 0.3 * Math.sin(t * 0.55)), y: H * (0.42 + 0.12 * Math.sin(t * 0.9 + 1)), vis: true };
      rad = Math.max(34, Math.min(W, H) * 0.12);
    }
    if (!p.vis || p.x < -rad || p.x > W + rad || p.y < -rad || p.y > H + rad) {
      this.scr = null;
      this.arrow(ctx, W, H, p, now);
      return;
    }
    this.scr = { x: p.x, y: p.y, r: rad };
    this.draw(ctx, p.x, p.y, rad, now, secs, k);
  }

  arrow(ctx, W, H, p, now) {
    const dx = p.vis ? p.x - W / 2 : p.dx, dy = p.vis ? p.y - H / 2 : -p.dy;
    const a = Math.atan2(dy, dx);
    const m = 46;
    const t = Math.min((W / 2 - m) / Math.max(1e-6, Math.abs(Math.cos(a))), (H / 2 - m) / Math.max(1e-6, Math.abs(Math.sin(a))));
    const x = W / 2 + Math.cos(a) * t, y = H / 2 + Math.sin(a) * t;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.globalAlpha = 0.6 + 0.4 * Math.sin(now / 160);
    ctx.fillStyle = this.drop ? '#ffc940' : '#ff4d5e';
    ctx.beginPath();
    ctx.moveTo(20, 0); ctx.lineTo(-10, -15); ctx.lineTo(-4, 0); ctx.lineTo(-10, 15);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  draw(ctx, x, y, r, now, secs, k) {
    ctx.save();
    ctx.translate(x, y);
    // alone che pulsa: rosso se è acceso, giallo se è a terra
    const pulse = 0.5 + 0.5 * Math.sin(now / (this.drop ? 400 : 140));
    const gl = ctx.createRadialGradient(0, 0, r * 0.4, 0, 0, r * 1.6);
    const gc = this.drop ? '255,201,64' : '255,60,80';
    gl.addColorStop(0, `rgba(${gc},${0.25 + 0.25 * pulse})`);
    gl.addColorStop(1, `rgba(${gc},0)`);
    ctx.fillStyle = gl;
    ctx.beginPath(); ctx.arc(0, 0, r * 1.6, 0, Math.PI * 2); ctx.fill();
    const w = r * 1.7, h = r * 1.15;
    const rr = (x0, y0, w0, h0, q) => { ctx.beginPath(); ctx.moveTo(x0 + q, y0); ctx.arcTo(x0 + w0, y0, x0 + w0, y0 + h0, q); ctx.arcTo(x0 + w0, y0 + h0, x0, y0 + h0, q); ctx.arcTo(x0, y0 + h0, x0, y0, q); ctx.arcTo(x0, y0, x0 + w0, y0, q); ctx.closePath(); };
    // antenna
    ctx.strokeStyle = '#9aa3ad'; ctx.lineWidth = r * 0.06;
    ctx.beginPath(); ctx.moveTo(w * 0.32, -h / 2); ctx.lineTo(w * 0.42, -h * 0.95); ctx.stroke();
    ctx.fillStyle = this.drop ? '#5a1520' : pulse > 0.5 ? '#ff3b54' : '#5a1520';
    ctx.beginPath(); ctx.arc(w * 0.42, -h * 0.95, r * 0.08, 0, Math.PI * 2); ctx.fill();
    if (this.drop) ctx.rotate(-0.18);
    // corpo
    rr(-w / 2, -h / 2, w, h, r * 0.18);
    ctx.fillStyle = '#23272f'; ctx.fill();
    ctx.lineWidth = r * 0.07; ctx.strokeStyle = '#ffc940'; ctx.stroke();
    // strisce di pericolo
    ctx.save();
    rr(-w / 2, h * 0.2, w, h * 0.3, r * 0.12); ctx.clip();
    for (let i = -6; i < 8; i++) {
      ctx.fillStyle = i % 2 ? '#ffc940' : '#1a1d23';
      ctx.beginPath(); ctx.moveTo(i * r * 0.22, h * 0.5); ctx.lineTo(i * r * 0.22 + r * 0.22, h * 0.5); ctx.lineTo(i * r * 0.22 + r * 0.42, h * 0.2); ctx.lineTo(i * r * 0.22 + r * 0.2, h * 0.2); ctx.fill();
    }
    ctx.restore();
    // display con i secondi
    rr(-w * 0.36, -h * 0.36, w * 0.72, h * 0.46, r * 0.08);
    ctx.fillStyle = '#12050a'; ctx.fill();
    ctx.fillStyle = this.drop ? '#6a2a33' : '#ff3b54';
    ctx.font = `700 ${Math.round(r * 0.42)}px "Chakra Petch", system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(this.drop ? '--' : String(Math.max(0, secs)).padStart(2, '0'), 0, -h * 0.13);
    if (this.drop) { ctx.restore(); return; }
    // vita
    const bw = w * 1.05;
    ctx.fillStyle = 'rgba(255,255,255,.25)';
    ctx.fillRect(-bw / 2, h / 2 + r * 0.22, bw, r * 0.12);
    ctx.fillStyle = k > 0.35 ? '#ffc940' : '#ff4d5e';
    ctx.fillRect(-bw / 2, h / 2 + r * 0.22, bw * Math.max(0, k), r * 0.12);
    ctx.restore();
  }

  // è inquadrato abbastanza al centro (per raccoglierlo)?
  inView(W, H) {
    const s = this.scr;
    if (!this.on || !s) return false;
    return Math.abs(s.x - W / 2) < W * 0.36 && Math.abs(s.y - H / 2) < H * 0.44;
  }

  // il colpo (punto sullo schermo) prende il disinnescatore?
  hit(pt, tol = 1) {
    const s = this.scr;
    if (!this.on || !s) return false;
    return Math.hypot(pt.x - s.x, pt.y - s.y) <= s.r * 1.15 * tol;
  }
}
