// Arena: si gioca da soli contro soldati disegnati in un capannone. L'arena prende il posto del video
// della fotocamera (vedi Camera.virtual): riconoscimento delle persone, hitbox, armi e danni sono gli
// stessi delle partite vere, perché guardano questa immagine come guarderebbero la stanza.
// Ti giri col telefono (giroscopio); senza giroscopio si trascina il dito.

import { sfx } from './audio.js?v=59';
import { rotMatrix } from './drones.js?v=59';
import { HUMAN_MAX, WEAPONS, HEAD_MULT } from './data.js?v=59';

const DEG = Math.PI / 180;
// un pannello (una foto) copre 60°: 1080 pixel, dal 12% dell'altezza della foto in giù
const PAN = 60, IW = 1080, IH = 1690, Y0 = 12, PPD = IW / PAN;
// gradi inquadrati sul lato lungo, come una fotocamera
const FOV = 62;
const px = x => x / 100 * IW, py = y => (y - Y0) / (100 - Y0) * IH;
// altezza a cui guarda il telefono tenuto dritto (parte della foto)
const LEVEL = py(60);

// Le tre scene, in percentuali della foto. h: quanto è alta una persona con i piedi a quell'altezza;
// covers: ripari (y = a che profondità stanno i piedi del riparo); nodes: dove si fermano i soldati
// (c = dietro un riparo; g = zona, si corre solo dentro la stessa)
const SCENES = {
  a: {
    h: y => 0.64 * (y - 50),
    covers: [
      { y: 62.7, p: [55, 54.3, 66, 54.3, 66, 62.8, 55, 62.5] },
      { y: 63, p: [68, 59, 84, 60, 84, 63.5, 67.5, 62.7] },
      { y: 66, p: [11.8, 55.5, 18.6, 55.2, 26, 55.2, 26, 61, 25.5, 65, 20, 66, 12, 66.5] },
      { y: 66.5, p: [26, 60.7, 43.5, 62.3, 45, 67, 40.5, 67.4, 26.5, 65.3] },
      { y: 68.7, p: [52, 63.2, 72, 65, 71, 69.5, 50.5, 68.5] },
      { y: 73, p: [60, 68, 63, 67.8, 63, 66.8, 67.3, 67, 71, 68, 71.8, 63.7, 74, 63.4, 91.8, 64.8, 90.3, 75, 71, 72.6, 60, 72] },
      { y: 78, p: [0, 67.7, 6, 67.2, 16, 67, 22, 69, 31, 69.5, 37, 71, 37, 72, 26, 73.5, 26, 75, 15, 78, 0, 78] },
      { y: 90, p: [26, 73.6, 44, 69.8, 49.5, 70.3, 52, 74, 61, 75, 61, 77.5, 64, 81, 63.5, 84, 52, 90, 30, 93, 26, 85] },
    ],
    nodes: [{ x: 34, y: 64.4, c: 1 }, { x: 57, y: 66.6, c: 1 }, { x: 76, y: 61.9, c: 1 }, { x: 47.5, y: 66 }, { x: 48, y: 69 }],
  },
  b: {
    h: y => 0.32 * (y - 34),
    covers: [
      { y: 53.7, p: [25, 47.8, 30.5, 47.5, 30.8, 50.8, 39.5, 50.2, 39.5, 53, 31, 53.7, 25, 54] },
      { y: 57.5, p: [39.7, 49, 45.3, 49, 45.5, 53, 51, 53, 57.5, 54.2, 57.5, 57.8, 50, 58.3, 45.5, 56.7, 35, 56.8, 35, 53.5, 39.5, 53.3] },
      { y: 62.8, p: [22.2, 57, 26.3, 57, 26.4, 58, 31, 57.8, 39, 58, 41.5, 60, 42.3, 62, 30, 63, 22.5, 63.3] },
      { y: 66, p: [0, 45, 14, 47, 16, 50, 21.3, 50.5, 21.8, 63, 8.5, 65.3, 8, 69, 0, 69.5] },
      { y: 76, p: [34, 71, 38, 69.5, 43, 70, 45, 75.5, 41, 77, 34, 74] },
      { y: 78, p: [60.3, 50.3, 64.5, 50.5, 75, 51, 84, 48, 88, 48.3, 100, 50, 100, 90, 75, 80, 74, 78, 54, 71.5, 50.7, 70.5, 51, 63.5, 57.5, 63.3, 60.3, 60] },
      { y: 95, p: [13.5, 64.6, 18.3, 64.4, 18.5, 66.5, 28.5, 71, 31, 70, 34, 70.6, 34.3, 73, 52, 81, 58, 80.3, 60.3, 82, 60.3, 100, 15, 100, 15.5, 82] },
    ],
    nodes: [{ x: 33, y: 61.2, c: 1 }, { x: 50, y: 56.2, c: 1 }, { x: 37, y: 55.9, c: 1 }, { x: 47.5, y: 64 }, { x: 46.5, y: 69 }, { x: 25.5, y: 73, c: 1 }, { x: 40, y: 74.5, c: 1 }],
  },
  c: {
    h: y => 0.22 * (y - 25),
    covers: [
      { y: 55.5, p: [81.5, 52.5, 85, 51, 90.5, 52, 90, 55, 82, 55.8] },
      { y: 58, p: [35.5, 57, 38, 55.4, 43.5, 56, 43.5, 59, 41, 59, 36, 58] },
      { y: 61.5, p: [43.5, 53.4, 53.2, 55.4, 53.7, 61.5, 50.5, 62.2, 45, 61.5, 42, 60.3, 42, 57.4, 43.5, 57.2] },
      { y: 65.3, p: [86, 59.7, 90.5, 59.2, 95, 59.8, 94.5, 64.5, 91, 65.5, 85.7, 65.3] },
      { y: 65.5, p: [59.7, 57.1, 71, 59.4, 71, 66.3, 69, 66.5, 58.7, 64] },
      { y: 68, p: [71, 55, 90, 58.7, 85, 63, 74, 69, 71, 67] },
      { y: 70, p: [24.3, 57.3, 33, 60.5, 43, 63.3, 44, 69.7, 41.5, 70, 40, 71.5, 33, 73.3, 31, 72.8, 31.3, 69.8, 33, 68.7, 23, 64.5, 23, 62.5, 24.5, 62] },
      { y: 78, p: [6, 72.6, 22.2, 68.3, 23.8, 76.5, 18, 78.5] },
      { y: 82, p: [49.7, 75.3, 61.5, 70, 71, 66.1, 73, 68.5, 75.5, 68.5, 83, 71, 82, 76, 75, 78, 58, 84, 48.5, 79.8] },
    ],
    nodes: [{ x: 48, y: 58.6, c: 1 }, { x: 64.5, y: 63.4, c: 1 }, { x: 37, y: 65.6, c: 1 }, { x: 55, y: 67 }, { x: 49, y: 71 }, { x: 65, y: 76, c: 1 }, { x: 90, y: 64.4, c: 1, g: 1 }, { x: 89, y: 74, g: 1 }],
  },
};
// tutto intorno: le tre scene, poi le stesse allo specchio
const RING = [['a', 0], ['b', 0], ['c', 0], ['a', 1], ['b', 1], ['c', 1]];

// fogli dei soldati (piedi, testa e bocca dell'arma in parti della cella)
const RUN = { w: 300, h: 393, n: 8, foot: 0.965, top: 0.1, cx: 0.46, step: 78 };
const AIM = { w: 450, h: 590, foot: 0.955, top: 0.097, cx: 0.5, mx: 0.85, my: 0.226 };

const rnd = (a, b) => a + Math.random() * (b - a);
const wrap = d => ((d + 540) % 360 + 360) % 360 - 180;
const inPoly = (p, x, y) => { let c = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if ((p[i + 1] > y) !== (p[j + 1] > y) && x < (p[j] - p[i]) * (y - p[i + 1]) / (p[j + 1] - p[i + 1]) + p[i]) c = !c; return c; };

let assets = null;
function load() {
  if (assets) return assets;
  const img = n => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = `img/${n}.webp?v=59`; });
  assets = Promise.all(['arena-a', 'arena-b', 'arena-c', 'soldato-corre', 'soldato-mira'].map(img)).then(([a, b, c, run, aim]) => {
    // forma dei soldati (dove sono pieni), per sapere chi c'è sotto il mirino
    const mask = im => { const k = document.createElement('canvas'); k.width = im.naturalWidth; k.height = im.naturalHeight; const x = k.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0); const d = x.getImageData(0, 0, k.width, k.height).data, m = new Uint8Array(k.width * k.height); for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3] > 110 ? 1 : 0; return m; };
    return { a, b, c, run, aim, mRun: mask(run), mAim: mask(aim) };
  });
  assets.catch(() => { assets = null; });
  return assets;
}

export class Arena {
  constructor({ cam, onHurt, onWave, onEnd }) {
    Object.assign(this, { cam, onHurt, onWave, onEnd });
    this.cv = document.createElement('canvas');
    this.cv.width = 1280; this.cv.height = 720;
    this.x = this.cv.getContext('2d', { alpha: false });
    this.yaw = 0; this.pitch = 0; this.roll = 0;
    this.running = false; this.gyro = false; this.ori = null;
    this.sol = []; this.boxes = [];
    this.onOri = e => {
      if (e.alpha == null || e.beta == null) return;
      this.ori = [e.alpha, e.beta, e.gamma || 0];
      this.gyro = true;
    };
  }

  async start() {
    const im = await load();
    if (this.gone) return;
    this.im = im;
    window.addEventListener('deviceorientation', this.onOri);
    this.hp = this.max = HUMAN_MAX;
    this.kills = this.wave = this.queue = this.dmg = 0;
    this.shieldUntil = this.odUntil = this.blindUntil = 0;
    this.sol = [];
    this.yaw0 = null;
    this.nextAt = Infinity;
    this.running = true;
    this.draw(performance.now());
  }

  // si comincia quando il riconoscimento è pronto
  go() { if (this.nextAt === Infinity) this.nextAt = performance.now() + 1800; }

  stop() {
    this.gone = true;
    this.running = false;
    window.removeEventListener('deviceorientation', this.onOri);
  }

  drag(dx, dy) {
    if (this.gyro) return;
    const k = FOV / Math.max(innerWidth, innerHeight);
    this.yaw -= dx * k;
    this.pitch = Math.max(-25, Math.min(22, this.pitch + dy * k));
  }

  look() {
    if (!this.ori) return;
    const R = rotMatrix(...this.ori);
    const f = [-R[2], -R[5], -R[8]];
    const az = Math.atan2(f[0], f[1]) / DEG, el = Math.asin(Math.max(-1, Math.min(1, f[2]))) / DEG;
    const ang = (((screen.orientation && screen.orientation.angle) || window.orientation || 0) + (this.cam.rot || 0)) * DEG;
    // il "su" del mondo visto sullo schermo: l'orizzonte resta dritto se inclini il telefono
    const rl = Math.atan2(R[6] * Math.cos(ang) - R[7] * Math.sin(ang), R[6] * Math.sin(ang) + R[7] * Math.cos(ang)) / DEG;
    if (this.yaw0 == null) { this.yaw0 = az; this.roll = 0; }
    this.yaw = az - this.yaw0;
    this.pitch = el;
    if (Math.abs(el) < 60) this.roll = Math.max(-35, Math.min(35, rl));
  }

  // ---- soldati
  spot(p, i) { return this.sol.some(s => !s.dead && s.pan === p && (s.to === i || s.node === i)); }

  spawn(now) {
    // davanti e ai lati di dove guardi adesso (senza giroscopio più vicino)
    const reach = this.gyro ? 95 : 60, opt = [];
    RING.forEach(([k, m], p) => SCENES[k].nodes.forEach((n, i) => {
      const a = Math.abs(wrap(this.deg(p, m, n.x) - this.yaw));
      if (n.c && a < reach && !this.spot(p, i)) opt.push({ p, i, w: a < 40 ? 3 : 1 });
    }));
    if (!opt.length) return false;
    let r = Math.random() * opt.reduce((s, o) => s + o.w, 0);
    const o = opt.find(q => (r -= q.w) <= 0) || opt[0], n = SCENES[RING[o.p][0]].nodes[o.i];
    this.sol.push({
      id: 's' + (this.sid = (this.sid || 0) + 1), name: 'Soldato', pan: o.p, node: o.i, to: null, x: n.x, y: n.y,
      hp: HUMAN_MAX, max: HUMAN_MAX, st: 'hide', until: now + rnd(300, 1500), sink: 1, dir: 1, run: 0, ph: Math.random() * 9,
      dead: false, flash: 0, jolt: 0, shots: 0,
    });
    return true;
  }

  deg(p, m, x) { return (p - 0.5) * PAN + (m ? 100 - x : x) / 100 * PAN; }

  face(s) {
    // punta l'arma dalla parte di chi guarda
    const [, m] = RING[s.pan];
    const right = wrap(this.deg(s.pan, m, s.x) - this.yaw) < 0;
    s.dir = (right ? 1 : -1) * (m ? -1 : 1);
  }

  step(s, now, dt) {
    const [k] = RING[s.pan], N = SCENES[k].nodes;
    s.jolt = Math.max(0, s.jolt - dt * 5);
    if (s.dead) return;
    const n = N[s.node], blind = now < this.blindUntil;
    const set = (st, ms) => { s.st = st; s.until = now + ms; };
    // giù dietro il riparo / su
    const sink = s.st === 'hide' ? 1 : 0;
    s.sink += Math.max(-dt * 3.6, Math.min(dt * 3.6, sink - s.sink));
    if (s.st === 'run') {
      const t = N[s.to], h = SCENES[k].h(s.y), dx = t.x - s.x, dy = t.y - s.y;
      // la foto è larga 60° e alta 107°: le distanze si misurano in altezze di persona
      const d = Math.hypot(dx * PAN / 107, dy * 2), v = h * 2.1 * dt;
      s.run += dt * 13;
      if (d <= v) { s.x = t.x; s.y = t.y; s.node = s.to; s.to = null; this.face(s); set('aim', rnd(350, 800)); } else { s.x += dx * v / d; s.y += dy * v / d; s.dir = dx > 0 ? 1 : -1; }
      return;
    }
    if (now < s.until) return;
    if (s.st === 'hide') {
      if (blind) return;
      if (Math.random() < 0.3 && this.move(s)) return;
      this.face(s); set('aim', rnd(650, 1300));
    } else if (s.st === 'aim') {
      if (blind) { set('aim', 300); return; }
      s.shots = 3 + Math.floor(Math.random() * 3); set('fire', 0);
    } else if (s.st === 'fire') {
      if (s.shots-- > 0 && !blind) { this.shoot(s, now); s.until = now + WEAPONS.raffica.rate * 1.3; return; }
      if (s.bursts = (s.bursts || 0) + 1, s.bursts < 2 + (s.id.charCodeAt(1) % 2)) { set('aim', rnd(500, 1000)); return; }
      s.bursts = 0;
      if (n.c && Math.random() < 0.55) set('hide', rnd(700, 1900));
      else if (!this.move(s)) set(n.c ? 'hide' : 'aim', rnd(700, 1500));
    }
  }

  move(s) {
    const N = SCENES[RING[s.pan][0]].nodes, g = N[s.node].g;
    const o = N.map((_, i) => i).filter(i => i !== s.node && N[i].g === g && !this.spot(s.pan, i));
    if (!o.length) return false;
    s.to = o[Math.floor(Math.random() * o.length)];
    s.st = 'run';
    return true;
  }

  shoot(s, now) {
    s.flash = now + 55;
    sfx.farShot();
    if (now < this.shieldUntil || !this.running) return;
    if (Math.random() > 0.11 + Math.min(0.2, this.wave * 0.02)) return;
    const head = Math.random() < 0.1;
    const dmg = Math.min(this.hp, Math.round(WEAPONS.raffica.dmg * (head ? HEAD_MULT : 1)));
    this.hp -= dmg;
    s.seenAt = now;
    this.onHurt(dmg, head, s);
    if (this.hp <= 0) { this.running = false; this.onEnd({ kills: this.kills, wave: this.wave, dmg: this.dmg }); }
  }

  // un colpo confermato dal riconoscimento: stessa vita e stessi danni delle partite
  hit(s, dmg) {
    if (s.dead || !this.running) return 0;
    dmg = Math.min(dmg, s.hp);
    s.hp -= dmg;
    this.dmg += dmg;
    s.jolt = 1;
    if (s.hp <= 0) {
      s.dead = true; s.deadAt = performance.now(); s.to = null;
      this.kills++;
    }
    return dmg;
  }

  gadget(g) {
    const now = performance.now();
    if (g === 'scudo') this.shieldUntil = now + 5000;
    if (g === 'cura') this.hp = Math.min(this.max, this.hp + this.max / 2);
    if (g === 'potenza') this.odUntil = now + 8000;
    if (g === 'flash') this.blindUntil = now + 2500;
  }

  frame(dt) {
    const now = performance.now();
    this.look();
    if (this.running) {
      this.sol = this.sol.filter(s => !s.dead || now - s.deadAt < 2200);
      const alive = this.sol.filter(s => !s.dead).length;
      if (!alive && !this.queue && this.nextAt !== Infinity) {
        if (!this.pause) { this.pause = true; if (this.wave) { this.nextAt = now + 3000; this.hp = Math.min(this.max, this.hp + this.max / 4); } }
        if (now >= this.nextAt) { this.pause = false; this.wave++; this.queue = Math.min(9, 2 + this.wave); this.onWave(this.wave); }
      }
      if (this.queue && alive < Math.min(4, 2 + Math.floor(this.wave / 2)) && now >= this.nextAt) { if (this.spawn(now)) this.queue--; this.nextAt = now + 900; }
      for (const s of this.sol) this.step(s, now, dt);
    }
    this.draw(now);
  }

  // ---- disegno
  draw(now) {
    const c = this.x, rot = this.cam.rot;
    // col telefono girato e lo schermo bloccato in verticale anche l'immagine è in verticale, come quella vera
    const w = rot ? 720 : 1280, h = rot ? 1280 : 720;
    if (this.cv.width !== w) { this.cv.width = w; this.cv.height = h; }
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#0c0b0a';
    c.fillRect(0, 0, w, h);
    const base = rot === 90 ? [0, 1, -1, 0] : rot === -90 ? [0, -1, 1, 0] : [1, 0, 0, 1];
    c.setTransform(...base, w / 2, h / 2);
    const k = 1280 / FOV / PPD, r = this.roll * DEG;
    c.rotate(r);
    c.scale(k, k);
    // metà inquadratura in pixel della foto, contando l'inclinazione
    const hw = (640 * Math.abs(Math.cos(r)) + 360 * Math.abs(Math.sin(r))) / k, hh = (360 * Math.abs(Math.cos(r)) + 640 * Math.abs(Math.sin(r))) / k;
    const cy = Math.max(hh, Math.min(IH - hh, LEVEL - this.pitch * PPD));
    this.view = { cy };
    this.boxes = [];
    RING.forEach(([key, m], p) => {
      const cx = wrap(p * PAN - this.yaw) * PPD;
      if (Math.abs(cx) > hw + IW / 2 + 60) return;
      c.save();
      c.translate(cx, -cy);
      if (m) c.scale(-1, 1);
      c.translate(-IW / 2, 0);
      this.panel(c, key, p, m, now);
      c.restore();
    });
    // pilastri dove una foto finisce e comincia l'altra
    for (let p = 0; p < 6; p++) {
      const x = wrap(p * PAN + PAN / 2 - this.yaw) * PPD;
      if (Math.abs(x) < hw + 60) this.pillar(c, x, -cy);
    }
  }

  pillar(c, x, y) {
    if (!this.pil) {
      const k = this.pil = document.createElement('canvas'), w = k.width = 92, h = k.height = 512, g = k.getContext('2d');
      const gr = g.createLinearGradient(0, 0, w, 0);
      [[0, '#15130f'], [0.12, '#4b463d'], [0.2, '#2b2822'], [0.24, '#39342c'], [0.76, '#302c25'], [0.8, '#1c1a16'], [0.9, '#403b32'], [1, '#100e0c']].forEach(q => gr.addColorStop(...q));
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 900; i++) { g.fillStyle = Math.random() < 0.3 ? 'rgba(120,62,30,.16)' : 'rgba(0,0,0,.13)'; const s = Math.random() * 7; g.fillRect(Math.random() * w, Math.random() * h, s, s * (1 + Math.random() * 3)); }
      for (let i = 0; i < 4; i++) for (const q of [28, 62]) { g.fillStyle = '#14120f'; g.beginPath(); g.arc(q, 64 + i * 128, 4, 0, 7); g.fill(); g.fillStyle = '#5d564a'; g.beginPath(); g.arc(q - 1, 63 + i * 128, 2.4, 0, 7); g.fill(); }
    }
    for (let i = 0; i * 510 < IH; i++) c.drawImage(this.pil, x - 46, y + i * 510);
  }

  panel(c, key, p, m, now) {
    const S = SCENES[key], im = this.im[key];
    c.drawImage(im, 0, 0, IW, IH);
    const L = this.sol.filter(s => s.pan === p).sort((a, b) => a.y - b.y);
    L.forEach(s => {
      const b = this.soldier(c, s, S, now);
      if (b) this.boxes.push(b);
      // quello che gli sta davanti lo ricopre
      if (b) for (const v of S.covers) if (v.y > s.y) this.cover(c, v, im, b);
    });
  }

  cover(c, v, im, b) {
    const P = v.p;
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (let i = 0; i < P.length; i += 2) { const x = px(P[i]), y = py(P[i + 1]); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    x0 = Math.max(x0, b.x - 4, 0); x1 = Math.min(x1, b.x + b.w + 4, IW); y0 = Math.max(y0, b.y - 4, 0); y1 = Math.min(y1, b.y + b.h + 4, IH);
    if (x1 <= x0 || y1 <= y0) return;
    c.save();
    c.beginPath();
    for (let i = 0; i < P.length; i += 2) c.lineTo(px(P[i]), py(P[i + 1]));
    c.closePath();
    c.clip();
    const q = im.naturalWidth / IW;
    c.drawImage(im, x0 * q, y0 * q, (x1 - x0) * q, (y1 - y0) * q, x0, y0, x1 - x0, y1 - y0);
    c.restore();
  }

  soldier(c, s, S, now) {
    if (s.sink > 0.98 && !s.dead) return null;
    const run = s.st === 'run' && !s.dead, F = run ? RUN : AIM;
    const hpx = S.h(s.y) / (100 - Y0) * IH;               // altezza della persona in pixel della foto
    const H = hpx / (F.foot - F.top), W = H * F.w / F.h;
    const fx = px(s.x), fy = py(s.y);
    const fr = run ? Math.floor(s.run) % F.n : 0;
    const bob = run ? 0 : Math.sin(now / 420 + s.ph) * hpx * 0.004;
    const down = s.sink * hpx * 0.92;
    c.save();
    c.translate(fx, fy);
    // ombra a terra
    if (!s.sink) { c.fillStyle = 'rgba(0,0,0,.38)'; c.beginPath(); c.ellipse(0, 0, hpx * 0.24, hpx * 0.045, 0, 0, 7); c.fill(); }
    let fade = 1, tilt = 0;
    if (s.dead) {
      const t = Math.min(1, (now - s.deadAt) / 480);
      tilt = -s.dir * t * t * 84 * DEG;
      fade = 1 - Math.max(0, Math.min(1, (now - s.deadAt - 1400) / 700));
    } else if (s.sink) { c.beginPath(); c.rect(-W, -H * 1.5, W * 2, H * 1.5); c.clip(); }
    c.globalAlpha = fade;
    c.rotate(tilt + s.jolt * -s.dir * 0.05);
    if (now < s.flash && !run) c.translate(-s.dir * hpx * 0.012, 0);
    c.scale(s.dir, 1);
    const dx = -F.cx * W, dy = -F.foot * H + down + bob;
    c.drawImage(run ? this.im.run : this.im.aim, fr * F.w, 0, F.w, F.h, dx, dy, W, H);
    if (now < s.flash && !run) {
      const mx = dx + F.mx * W, my = dy + F.my * H, q = hpx * 0.17;
      const g = c.createRadialGradient(mx, my, 0, mx, my, q);
      g.addColorStop(0, '#fffbe6'); g.addColorStop(0.3, 'rgba(255,205,90,.95)'); g.addColorStop(1, 'rgba(255,120,20,0)');
      c.fillStyle = g; c.fillRect(mx - q, my - q, q * 2, q * 2);
    }
    c.restore();
    const wide = s.dead ? hpx : W / 2;
    return { s, fr, run, F, dx, dy, W, H, fx, fy, x: fx - wide, y: fy - H * 1.02, w: wide * 2, h: H * 1.1, m: RING[s.pan][1] };
  }

  // punto dello schermo -> chi c'è lì davvero. exact: il punto è sul corpo e non coperto
  at(sx, sy) {
    const v = this.cam.toVideo(sx, sy), rot = this.cam.rot;
    let a = v.x - this.cv.width / 2, b = v.y - this.cv.height / 2;
    if (rot === 90) [a, b] = [b, -a]; else if (rot === -90) [a, b] = [-b, a];
    const k = 1280 / FOV / PPD, r = -this.roll * DEG, x = (a * Math.cos(r) - b * Math.sin(r)) / k, y = (a * Math.sin(r) + b * Math.cos(r)) / k + this.view.cy;
    let near = null, nd = 1e9;
    for (const q of [...this.boxes].sort((m, n) => n.s.y - m.s.y)) {
      const s = q.s;
      if (s.dead) continue;
      let u = x - wrap(s.pan * PAN - this.yaw) * PPD;
      if (q.m) u = -u;
      u += IW / 2;
      const lx = ((u - q.fx) * s.dir - q.dx) / q.W, ly = (y - q.fy - q.dy) / q.H;
      const F = q.F, M = q.run ? this.im.mRun : this.im.mAim, mw = F.w * (F.n || 1);
      if (lx >= 0 && lx < 1 && ly >= 0 && ly < 1 && y <= q.fy + 6 && M[Math.floor(ly * F.h) * mw + q.fr * F.w + Math.floor(lx * F.w)]
        && !SCENES[RING[s.pan][0]].covers.some(c => c.y > s.y && inPoly(c.p, u / IW * 100, y / IH * (100 - Y0) + Y0))) return { s, exact: true, head: ly < F.top + (F.foot - F.top) * 0.15 };
      // il bordo della sagoma riconosciuta può sbordare di poco: chi è il più vicino
      const d = Math.hypot(Math.max(0, Math.abs(u - q.fx) - q.H * 0.27), Math.max(0, q.fy - q.H * 0.9 - y, y - q.fy)) / q.H;
      if (d < nd) { nd = d; near = s; }
    }
    return nd < 0.12 ? { s: near, exact: false } : null;
  }

  // frecce ai bordi: da che parte sono i soldati fuori dallo schermo (rosse quando ti colpiscono)
  arrows(ctx, W, H, now) {
    const half = FOV / 2;
    for (const s of this.sol) {
      if (s.dead || s.st === 'hide') continue;
      const a = wrap(this.deg(s.pan, RING[s.pan][1], s.x) - this.yaw);
      if (Math.abs(a) < half) continue;
      const d = a > 0 ? 1 : -1, hot = now - (s.seenAt || -1e9) < 700, x = W / 2 + d * W * 0.33, y = H * 0.42;
      ctx.fillStyle = hot ? '#ff3b52' : 'rgba(255,255,255,.6)';
      ctx.beginPath(); ctx.moveTo(x + d * 14, y); ctx.lineTo(x, y - 11); ctx.lineTo(x, y + 11); ctx.closePath(); ctx.fill();
    }
  }
}
