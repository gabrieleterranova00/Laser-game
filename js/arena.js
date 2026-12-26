// Arena 3D: si gioca da soli contro i soldati in un capannone dove si cammina con l'analogico.
// L'arena prende il posto del video della fotocamera (vedi Camera.virtual): riconoscimento delle
// persone, hitbox, armi e danni sono gli stessi delle partite vere, perché guardano questa immagine
// come guarderebbero la stanza. Ci si gira col telefono (giroscopio); senza, si trascina il dito.

import { sfx } from './audio.js?v=67';
import { rotMatrix } from './drones.js?v=67';
import { HUMAN_MAX, WEAPONS, HEAD_MULT } from './data.js?v=67';

const DEG = Math.PI / 180;
// gradi inquadrati sul lato lungo, come una fotocamera
const FOV = 62, VFOV = 2 * Math.atan(Math.tan(FOV / 2 * DEG) * 9 / 16) / DEG;
const EYE = 1.6, TALL = 1.82, WALL = 16, BODY = 0.42, SPEED = 3.6;

// ripari: centro (x, z), larghezza, profondità, altezza. x verso destra, z verso chi inizia
const OBST = [
  // davanti alla partenza
  { t: 'barriera', x: -3.2, z: 5.5, w: 3, d: .7, h: 1.15 }, { t: 'barriera', x: 3.6, z: 4.6, w: 3, d: .7, h: 1.15 },
  { t: 'sacchi', x: -8.5, z: 3, w: 3.4, d: .9, h: 1.35 }, { t: 'sacchi', x: 8.6, z: 1.6, w: 3.4, d: .9, h: 1.35 },
  // centro
  { t: 'container', x: -5.6, z: -2.6, w: 4.6, d: 2, h: 2.4 }, { t: 'cassa', x: .2, z: .2, w: 1.3, d: 1.3, h: 1.3 },
  { t: 'cassa', x: 1.55, z: .5, w: 1.2, d: 1.2, h: .75 }, { t: 'lamiera', x: 5.6, z: -3.4, w: 3.6, d: .3, h: 2.2 },
  { t: 'pilastro', x: -1.4, z: -4.8, w: 1, d: 1, h: 2.6 },
  // fondo
  { t: 'sacchi', x: 1.8, z: -7.6, w: 3.6, d: .9, h: 1.35 }, { t: 'barriera', x: -8.8, z: -7.8, w: 3, d: .7, h: 1.15 },
  { t: 'container', x: 9.4, z: -9, w: 2, d: 4.6, h: 2.4 }, { t: 'lamiera', x: -3.2, z: -10.6, w: 3.4, d: .3, h: 2.2 },
  { t: 'cassa', x: 4.6, z: -11.6, w: 1.3, d: 1.3, h: 1.3 }, { t: 'barriera', x: -11.2, z: -2.6, w: .7, d: 3, h: 1.15 },
  { t: 'pilastro', x: 11.4, z: 6.4, w: 1, d: 1, h: 2.6 }, { t: 'cassa', x: -11, z: 9.4, w: 1.4, d: 1.4, h: 1.3 },
];
// dove si fermano i soldati (c: accanto a un riparo, ci si può accucciare)
const NODES = [
  [-3.2, 4.4, 1], [3.6, 3.5, 1], [-8.5, 1.9, 1], [8.6, .5, 1], [-5.6, -4.2, 1], [-2.6, -2.2], [.2, -1.1, 1], [2.7, -.6],
  [5.6, -4.2, 1], [3.2, -3.6], [8.4, -3.4], [-1.4, -5.9, 1], [1.8, -8.7, 1], [-8.8, -8.8, 1], [-6.2, -8], [8, -10.4, 1],
  [-3.2, -11.5, 1], [.8, -11], [4.6, -12.8, 1], [-12.4, -2.6, 1], [-11.6, 3.6], [11.8, -3], [12.4, 4.8], [-9, -12.6], [11, -13],
  [0, -13.4], [-7, 6.6], [7, 7.6], [0, 2.4], [-12.8, 7],
].map(([x, z, c]) => ({ x, z, c: !!c }));

// fogli dei soldati (piedi, testa e bocca dell'arma in parti della cella)
const RUN = { w: 300, h: 393, n: 8, foot: 0.965, top: 0.1, cx: 0.46 };
const AIM = { w: 450, h: 590, n: 1, foot: 0.955, top: 0.097, cx: 0.5, mx: 0.85, my: 0.226 };

const rnd = (a, b) => a + Math.random() * (b - a);
const wrap = d => ((d + 540) % 360 + 360) % 360 - 180;

// raggio contro un parallelepipedo appoggiato a terra: a che distanza lo tocca (Infinity: mai)
function rayBox(o, d, b, pad = 0) {
  let t0 = 0, t1 = Infinity;
  const lim = [[b.x - b.w / 2 - pad, b.x + b.w / 2 + pad], [-pad, b.h + pad], [b.z - b.d / 2 - pad, b.z + b.d / 2 + pad]];
  for (let i = 0; i < 3; i++) {
    const [a, c] = lim[i];
    if (Math.abs(d[i]) < 1e-9) { if (o[i] < a || o[i] > c) return Infinity; continue; }
    let u = (a - o[i]) / d[i], v = (c - o[i]) / d[i];
    if (u > v) [u, v] = [v, u];
    t0 = Math.max(t0, u); t1 = Math.min(t1, v);
    if (t0 > t1) return Infinity;
  }
  return t0;
}
const firstHit = (o, d) => OBST.reduce((m, b) => Math.min(m, rayBox(o, d, b)), Infinity);
// c'è una linea libera tra due punti (x, y, z)?
function sees(a, b) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d);
  return firstHit(a, d.map(v => v / l)) > l - .05;
}
// si può correre dritti da un punto all'altro?
const clear = (a, b) => { const l = Math.hypot(b.x - a.x, b.z - a.z) || 1e-3, o = [a.x, .5, a.z], d = [(b.x - a.x) / l, 0, (b.z - a.z) / l]; return !OBST.some(q => rayBox(o, d, q, .25) < l); };
const blocked = (x, z) => Math.abs(x) > WALL - .8 || Math.abs(z) > WALL - .8 || OBST.some(b => Math.abs(x - b.x) < b.w / 2 + BODY && Math.abs(z - b.z) < b.d / 2 + BODY);

let assets = null;
function load() {
  if (assets) return assets;
  const img = (n, e = 'webp') => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = `img/${n}.${e}?v=67`; });
  const names = ['muro-a', 'muro-b', 'muro-c', 'pavimento', 'cemento', 'sacchi', 'container', 'lamiera', 'legno', 'tetto'];
  assets = Promise.all([import('../vendor/three.module.min.js'), img('soldato-corre'), img('soldato-mira'), ...names.map(n => img('3d-' + n))]).then(([T, run, aim, ...ims]) => {
    // forma dei soldati (dove sono pieni), per sapere chi c'è sotto il mirino
    const mask = im => { const k = document.createElement('canvas'); k.width = im.naturalWidth; k.height = im.naturalHeight; const x = k.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0); const d = x.getImageData(0, 0, k.width, k.height).data, m = new Uint8Array(k.width * k.height); for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3] > 110 ? 1 : 0; return { m, w: k.width }; };
    const world = new World(T, Object.fromEntries(names.map((n, i) => [n, ims[i]])), run, aim);
    return { T, world, mRun: mask(run), mAim: mask(aim) };
  });
  assets.catch(() => { assets = null; });
  return assets;
}

// il capannone (si costruisce una volta sola)
class World {
  constructor(T, ims, run, aim) {
    this.T = T;
    const gl = this.gl = document.createElement('canvas');
    this.r = new T.WebGLRenderer({ canvas: gl, antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    this.r.setPixelRatio(1);
    this.r.setSize(1280, 720, false);
    const scene = this.scene = new T.Scene();
    scene.background = new T.Color(0x1b1916);
    scene.fog = new T.Fog(0x3a352d, 16, 52);
    this.cam = new T.PerspectiveCamera(VFOV, 16 / 9, .1, 90);
    this.cam.rotation.order = 'YXZ';
    const tex = (im, rx = 1, ry = 1) => { const t = new T.Texture(im); t.colorSpace = T.SRGBColorSpace; t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 4; t.needsUpdate = true; return t; };
    this.run = tex(run); this.aim = tex(aim);
    scene.add(new T.HemisphereLight(0xfff2dc, 0x4a4236, 1.7));
    const sun = new T.DirectionalLight(0xffe2b0, 1.5); sun.position.set(-6, 12, 5); scene.add(sun);
    const lamp = (x, y, z, col, i) => { const l = new T.PointLight(col, i, 14, 1.6); l.position.set(x, y, z); scene.add(l); const s = new T.Mesh(new T.SphereGeometry(.12, 10, 8), new T.MeshBasicMaterial({ color: col })); s.position.set(x, y, z); scene.add(s); };
    lamp(-13, 3.4, -13, 0xff4030, 14); lamp(13, 3.4, -13, 0xff4030, 14); lamp(-13, 3.4, 6, 0xffc070, 10); lamp(13, 3.4, 6, 0xffc070, 10);

    const mat = (name, rx, ry, extra) => new T.MeshLambertMaterial({ map: tex(ims[name], rx, ry), ...extra });
    const add = (geo, m, x, y, z, ry = 0) => { const q = new T.Mesh(geo, m); q.position.set(x, y, z); q.rotation.y = ry; scene.add(q); return q; };
    const box = (w, h, d, m, x, y, z) => add(new T.BoxGeometry(w, h, d), m, x, y, z);
    const flat = (w, h, m) => { const q = add(new T.PlaneGeometry(w, h), m, 0, 0, 0); return q; };

    const floor = flat(WALL * 2, WALL * 2, mat('pavimento', 8, 8)); floor.rotation.x = -Math.PI / 2;
    // pareti: le tue foto, due per lato (la seconda allo specchio, così non si vede la giuntura)
    const sides = [[0, -WALL, 0, 'muro-a'], [WALL, 0, -Math.PI / 2, 'muro-b'], [0, WALL, Math.PI, 'muro-c'], [-WALL, 0, Math.PI / 2, 'muro-b']];
    for (const [x, z, ry, n] of sides) for (const k of [-1, 1]) {
      const m = new T.MeshBasicMaterial({ map: tex(ims[n]), color: 0xd8d2c8, side: T.DoubleSide, fog: false });
      const q = add(new T.PlaneGeometry(WALL, 12), m, x + Math.cos(ry) * k * WALL / 2, 6, z - Math.sin(ry) * k * WALL / 2, ry);
      q.scale.x = k;
    }
    const roof = flat(WALL * 2, WALL * 2, new T.MeshBasicMaterial({ map: tex(ims.tetto, 3, 6), fog: false })); roof.rotation.x = Math.PI / 2; roof.position.y = 12;
    // travi, pilastri e ballatoio
    const iron = new T.MeshLambertMaterial({ color: 0x3b3630 }), rail = new T.MeshLambertMaterial({ color: 0x9a7a2a });
    for (let z = -12; z <= 12; z += 6) { box(WALL * 2, .35, .25, iron, 0, 9.6, z); box(WALL * 2, .14, .14, iron, 0, 8.6, z); for (let x = -14; x <= 14; x += 4) box(.1, 1, .1, iron, x, 9.1, z); }
    for (const s of [-1, 1]) {
      for (let z = -15; z <= 15; z += 7.5) box(.35, 9.6, .35, iron, s * 14.6, 4.8, z);
      for (let x = -14.6; x <= 14.6; x += 7.3) box(.35, 9.6, .35, iron, x, 4.8, s * 14.6);
      box(1.6, .18, 30, iron, s * 15, 3.9, 0); box(30, .18, 1.6, iron, 0, 3.9, s * 15);
      box(.07, .07, 30, rail, s * 14.25, 4.95, 0); box(30, .07, .07, rail, 0, 4.95, s * 14.25);
      for (let v = -14; v <= 14; v += 2) { box(.05, 1, .05, rail, s * 14.25, 4.45, v); box(.05, 1, .05, rail, v, 4.45, s * 14.25); }
    }
    // ombre a terra e ripari
    const shade = new T.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: .34, depthWrite: false });
    const M = { cemento: mat('cemento', 2, 1), sacchi: mat('sacchi', 1, 1), container: mat('container', 2, 1), lamiera: mat('lamiera', 2, 1.6), legno: mat('legno', 1, 1) };
    const bag = new T.SphereGeometry(.5, 12, 8);
    for (const b of OBST) {
      const sh = add(new T.PlaneGeometry(b.w + .5, b.d + .5), shade, b.x + .15, .012, b.z - .1); sh.rotation.x = -Math.PI / 2;
      if (b.t === 'barriera') {
        box(b.w, b.h * .72, b.d * .62, M.cemento, b.x, b.h * .64, b.z);
        box(b.w, b.h * .28, b.d, M.cemento, b.x, b.h * .14, b.z);
      } else if (b.t === 'sacchi') {
        const rows = 5, rh = b.h / rows, n = Math.round(b.w / .62);
        for (let j = 0; j < rows; j++) for (let i = 0; i < n; i++) {
          const w = b.w / n;
          for (const k of [-1, 1]) { const q = add(bag, M.sacchi, b.x - b.w / 2 + w * (i + .5) + (j % 2 ? .1 : -.1), rh * (j + .5), b.z + k * b.d * .22, rnd(-.12, .12)); q.scale.set(w * 1.12, rh * 1.25, b.d * .6); }
        }
      } else if (b.t === 'container') {
        box(b.w, b.h, b.d, M.container, b.x, b.h / 2, b.z);
        for (const y of [.06, b.h - .06]) box(b.w + .06, .12, b.d + .06, iron, b.x, y, b.z);
      } else if (b.t === 'lamiera') {
        box(b.w, b.h, b.d, M.lamiera, b.x, b.h / 2, b.z);
        for (const k of [-1, 1]) box(.16, b.h, .5, iron, b.x + k * b.w / 2.3, b.h / 2, b.z);
      } else if (b.t === 'pilastro') box(b.w, b.h, b.d, M.cemento, b.x, b.h / 2, b.z);
      else box(b.w, b.h, b.d, M.legno, b.x, b.h / 2, b.z);
    }
    // cose a terra: gomme, barili, bersagli di legno
    const tire = new T.TorusGeometry(.34, .14, 10, 18), rubber = new T.MeshLambertMaterial({ color: 0x1c1b1a });
    for (const [x, z, n] of [[-13.6, -13.4, 4], [13.2, 11.8, 3], [6.8, -13.8, 3], [-13.8, 1.2, 2]]) for (let i = 0; i < n; i++) add(tire, rubber, x, .14 + i * .27, z).rotation.x = Math.PI / 2;
    const drum = new T.CylinderGeometry(.34, .34, .95, 16), paint = new T.MeshLambertMaterial({ color: 0x4d5238 });
    for (const [x, z] of [[13.8, -.6], [13.1, -1.1], [-13.9, -9], [10.6, 12.9]]) add(drum, paint, x, .48, z);
  }

  // un soldato: un cartellone sempre girato verso chi guarda, con la sua ombra
  soldier() {
    const T = this.T, run = this.run.clone(), aim = this.aim.clone();
    run.needsUpdate = aim.needsUpdate = true;
    const g = new T.Group();
    g.rotation.order = 'YXZ';
    const geo = new T.PlaneGeometry(1, 1); geo.translate(0, .5, 0);
    const mat = new T.MeshBasicMaterial({ map: aim, alphaTest: .5, side: T.DoubleSide, color: 0xd6d0c4 });
    const mesh = new T.Mesh(geo, mat);
    g.add(mesh);
    const sh = new T.Mesh(new T.CircleGeometry(.38, 20), new T.MeshBasicMaterial({ color: 0, transparent: true, opacity: .42, depthWrite: false }));
    sh.rotation.x = -Math.PI / 2; sh.position.y = .02;
    if (!this.glow) { const k = document.createElement('canvas'); k.width = k.height = 64; const x = k.getContext('2d'), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, '#fffbe6'); gr.addColorStop(.3, 'rgba(255,205,90,.95)'); gr.addColorStop(1, 'rgba(255,120,20,0)'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); this.glow = new T.CanvasTexture(k); }
    const flash = new T.Sprite(new T.SpriteMaterial({ map: this.glow, blending: T.AdditiveBlending, depthWrite: false, transparent: true }));
    flash.scale.set(.5, .5, 1); flash.visible = false;
    this.scene.add(g, sh, flash);
    return { g, mesh, mat, run, aim, sh, flash };
  }

  remove(v) { this.scene.remove(v.g, v.sh, v.flash); v.mesh.geometry.dispose(); v.mat.dispose(); v.run.dispose(); v.aim.dispose(); }
}

export class Arena {
  constructor({ cam, onHurt, onWave, onEnd }) {
    Object.assign(this, { cam, onHurt, onWave, onEnd });
    this.cv = document.createElement('canvas');
    this.cv.width = 1280; this.cv.height = 720;
    this.x = this.cv.getContext('2d', { alpha: false });
    this.yaw = 0; this.pitch = 0; this.roll = 0; this.turn = 0;
    this.pos = { x: 0, z: 11 };
    this.stick = { x: 0, y: 0 };
    this.running = false; this.gyro = false; this.ori = null;
    this.sol = [];
    this.onOri = e => {
      if (e.alpha == null || e.beta == null) return;
      this.ori = [e.alpha, e.beta, e.gamma || 0];
      this.gyro = true;
    };
  }

  async start() {
    const im = await load();
    if (this.gone) return;
    window.addEventListener('deviceorientation', this.onOri);
    this.hp = this.max = HUMAN_MAX;
    this.kills = this.wave = this.queue = this.dmg = 0;
    this.shieldUntil = this.odUntil = this.blindUntil = 0;
    this.yaw0 = null;
    this.nextAt = Infinity;
    this.running = true;
    this.im = im;
    this.draw(performance.now());
  }

  // si comincia quando il riconoscimento è pronto
  go() { if (this.nextAt === Infinity) this.nextAt = performance.now() + 1800; }

  stop() {
    this.gone = true;
    this.running = false;
    window.removeEventListener('deviceorientation', this.onOri);
    this.sol.forEach(s => this.im.world.remove(s.v));
    this.sol = [];
  }

  // dito trascinato sullo schermo: ci si gira (col giroscopio si aggiunge a quello del telefono)
  drag(dx, dy) {
    // con lo zoom si gira meno: l'immagine segue il dito anche nel cannocchiale
    const k = FOV / Math.max(innerWidth, innerHeight) / Math.max(1, this.cam.zoom || 1);
    this.turn -= dx * k;
    if (!this.gyro) { this.yaw = this.turn; this.pitch = Math.max(-28, Math.min(28, this.pitch + dy * k)); }
  }

  // da che parte sta un soldato rispetto a dove guardi (gradi: 0 davanti, 90 a destra)
  bearing(s) { return Math.atan2(s.x - this.pos.x, -(s.z - this.pos.z)) / DEG - this.yaw; }

  look() {
    if (!this.ori) return;
    const R = rotMatrix(...this.ori);
    const f = [-R[2], -R[5], -R[8]];
    const az = Math.atan2(f[0], f[1]) / DEG, el = Math.asin(Math.max(-1, Math.min(1, f[2]))) / DEG;
    const ang = (((screen.orientation && screen.orientation.angle) || window.orientation || 0) + (this.cam.rot || 0)) * DEG;
    // il "su" del mondo visto sullo schermo: l'orizzonte resta dritto se inclini il telefono
    const rl = Math.atan2(R[6] * Math.cos(ang) - R[7] * Math.sin(ang), R[6] * Math.sin(ang) + R[7] * Math.cos(ang)) / DEG;
    if (this.yaw0 == null) { this.yaw0 = az; this.roll = 0; }
    this.yaw = az - this.yaw0 + this.turn;
    this.pitch = el;
    if (Math.abs(el) < 60) this.roll = Math.max(-35, Math.min(35, rl));
  }

  // cammina: l'analogico è riferito a dove stai guardando
  walk(dt) {
    let { x, y } = this.stick;
    const l = Math.hypot(x, y);
    if (l < .08) return;
    const v = SPEED * dt / Math.max(1, l), a = this.yaw * DEG;
    const dx = (x * Math.cos(a) + y * Math.sin(a)) * v, dz = (x * Math.sin(a) - y * Math.cos(a)) * v;
    const p = this.pos;
    // non si va addosso ai soldati: coprirebbero tutto lo schermo
    const free = (nx, nz) => !blocked(nx, nz) && !this.sol.some(s => !s.dead && Math.hypot(nx - s.x, nz - s.z) < Math.min(1.8, Math.hypot(p.x - s.x, p.z - s.z)));
    if (free(p.x + dx, p.z)) p.x += dx;
    if (free(p.x, p.z + dz)) p.z += dz;
  }

  eye() { return [this.pos.x, EYE, this.pos.z]; }
  // di quanti gradi il soldato è a destra di dove guardi
  angle(s) { return wrap(Math.atan2(s.x - this.pos.x, -(s.z - this.pos.z)) / DEG - this.yaw); }
  // da qui ti vede?
  lineOf(x, z) { return sees([x, 1.45, z], this.eye()) || sees([x, 1.45, z], [this.pos.x, 1.15, this.pos.z]); }

  // ---- soldati
  taken(i, me) { return this.sol.some(s => s !== me && !s.dead && (s.to === i || s.node === i)); }

  spawn(now) {
    const opt = [];
    NODES.forEach((n, i) => {
      const d = Math.hypot(n.x - this.pos.x, n.z - this.pos.z);
      if (d < 6 || d > 19 || this.taken(i)) return;
      const a = Math.abs(this.angle(n));
      opt.push({ i, w: (a < 45 ? 4 : a < 100 ? 2 : .4) * (this.lineOf(n.x, n.z) ? 3 : 1) * (n.c ? 1.5 : 1) });
    });
    if (!opt.length) return false;
    let r = Math.random() * opt.reduce((s, o) => s + o.w, 0);
    const o = opt.find(q => (r -= q.w) <= 0) || opt[0], n = NODES[o.i];
    this.sol.push({
      id: 's' + (this.sid = (this.sid || 0) + 1), name: 'Soldato', node: o.i, to: null, x: n.x, z: n.z,
      hp: HUMAN_MAX, max: HUMAN_MAX, st: n.c ? 'hide' : 'aim', until: now + rnd(500, 1500), sink: n.c ? 1 : 0, dir: 1, run: 0, ph: Math.random() * 9,
      dead: false, flash: 0, jolt: 0, shots: 0, v: this.im.world.soldier(),
    });
    return true;
  }

  face(s) {
    // l'arma punta verso il centro dello schermo, cioè verso di te
    s.dir = this.angle(s) < 0 ? 1 : -1;
  }

  step(s, now, dt) {
    s.jolt = Math.max(0, s.jolt - dt * 5);
    if (s.dead) return;
    const n = NODES[s.node], blind = now < this.blindUntil;
    const set = (st, ms) => { s.st = st; s.until = now + ms; };
    s.sink += Math.max(-dt * 3.6, Math.min(dt * 3.6, (s.st === 'hide' ? 1 : 0) - s.sink));
    if (s.st === 'run') {
      const t = NODES[s.to], dx = t.x - s.x, dz = t.z - s.z, d = Math.hypot(dx, dz), v = 3.3 * dt;
      s.run += dt * 13;
      if (d <= v) { s.x = t.x; s.z = t.z; s.node = s.to; s.to = null; this.face(s); set('aim', rnd(350, 800)); }
      else {
        s.x += dx * v / d; s.z += dz * v / d;
        const side = dx * Math.cos(this.yaw * DEG) + dz * Math.sin(this.yaw * DEG);
        s.dir = side > 0 ? 1 : -1;
      }
      return;
    }
    this.face(s);
    if (now < s.until) return;
    if (s.st === 'hide') {
      if (blind) return;
      if (Math.random() < .25 && this.move(s)) return;
      set('aim', rnd(650, 1300));
    } else if (s.st === 'aim') {
      if (blind) { set('aim', 300); return; }
      // non ti vede: va a cercarti
      if (!this.lineOf(s.x, s.z)) { if (!this.move(s)) set('aim', 700); return; }
      s.shots = 3 + Math.floor(Math.random() * 3); set('fire', 0);
    } else if (s.st === 'fire') {
      if (s.shots-- > 0 && !blind) { this.shoot(s, now); s.until = now + WEAPONS.raffica.rate * 1.3; return; }
      if (s.bursts = (s.bursts || 0) + 1, s.bursts < 2 + (s.id.charCodeAt(1) % 2)) { set('aim', rnd(500, 1000)); return; }
      s.bursts = 0;
      if (n.c && Math.random() < .55) set('hide', rnd(700, 1900));
      else if (!this.move(s)) set(n.c ? 'hide' : 'aim', rnd(700, 1500));
    }
  }

  // corre in un altro posto raggiungibile in linea retta, meglio se da lì ti vede
  move(s) {
    const opt = [];
    NODES.forEach((n, i) => {
      if (i === s.node || this.taken(i, s)) return;
      const d = Math.hypot(n.x - s.x, n.z - s.z);
      if (d > 11 || Math.hypot(n.x - this.pos.x, n.z - this.pos.z) < 4 || !clear(s, n)) return;
      opt.push({ i, w: (this.lineOf(n.x, n.z) ? 5 : 1) * (n.c ? 2 : 1) });
    });
    if (!opt.length) return false;
    let r = Math.random() * opt.reduce((a, o) => a + o.w, 0);
    s.to = (opt.find(q => (r -= q.w) <= 0) || opt[0]).i;
    s.st = 'run';
    return true;
  }

  shoot(s, now) {
    s.flash = now + 55;
    const from = this.bearing(s) * DEG;
    sfx.farShot(Math.sin(from), Math.max(0, 1 - Math.hypot(s.x - this.pos.x, s.z - this.pos.z) / 25));
    // dietro un riparo non ti prende
    if (now < this.shieldUntil || !this.running || !this.lineOf(s.x, s.z)) return;
    const d = Math.hypot(s.x - this.pos.x, s.z - this.pos.z), moving = Math.hypot(this.stick.x, this.stick.y) > .5;
    if (Math.random() > (.13 + Math.min(.2, this.wave * .02)) * (moving ? .6 : 1) * (d > 14 ? .7 : 1)) return;
    const head = Math.random() < .1;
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
      this.walk(dt);
      this.sol = this.sol.filter(s => { if (!s.dead || now - s.deadAt < 2200) return true; this.im.world.remove(s.v); return false; });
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
  place(s, now) {
    const v = s.v, run = s.st === 'run' && !s.dead, F = run ? RUN : AIM;
    const H = TALL / (F.foot - F.top), W = H * F.w / F.h;
    const fr = run ? Math.floor(s.run) % F.n : 0;
    const map = run ? v.run : v.aim;
    if (run) { map.repeat.set(1 / F.n, 1); map.offset.set(fr / F.n, 0); }
    v.mat.map = map;
    const face = Math.atan2(this.pos.x - s.x, this.pos.z - s.z);
    let tilt = s.jolt * s.dir * .05, sink = s.sink * TALL * .45;
    if (s.dead) {
      const t = Math.min(1, (now - s.deadAt) / 480);
      tilt = s.dir * t * t * 86 * DEG;
    }
    v.g.position.set(s.x, 0, s.z);
    v.g.rotation.set(0, face, tilt);
    v.mesh.scale.set(W * s.dir, H, 1);
    v.mesh.position.set(-(F.cx - .5) * W * s.dir, -(1 - F.foot) * H - sink + (run ? 0 : Math.sin(now / 420 + s.ph) * .007), 0);
    v.mat.color.setHex(s.jolt > .6 ? 0xff9a8a : 0xd6d0c4);
    v.sh.position.set(s.x, .02, s.z);
    v.sh.visible = !s.dead || now - s.deadAt < 1400;
    v.g.visible = !s.dead || now - s.deadAt < 1900;
    v.flash.visible = !run && !s.dead && now < s.flash;
    if (v.flash.visible) {
      const mx = (F.mx - F.cx) * W * s.dir, my = (F.foot - F.my) * H - sink;
      v.flash.position.set(s.x + Math.cos(face) * mx + Math.sin(face) * .08, my, s.z - Math.sin(face) * mx + Math.cos(face) * .08);
    }
    s.cell = { F, fr, run, H };
  }

  draw(now) {
    const c = this.x, rot = this.cam.rot, W = this.im.world;
    // col telefono girato e lo schermo bloccato in verticale anche l'immagine è in verticale, come quella vera
    const w = rot ? 720 : 1280, h = rot ? 1280 : 720;
    if (this.cv.width !== w) { this.cv.width = w; this.cv.height = h; }
    for (const s of this.sol) this.place(s, now);
    const cam = W.cam;
    cam.position.set(this.pos.x, EYE, this.pos.z);
    cam.rotation.set(Math.max(-70, Math.min(70, this.pitch)) * DEG, -this.yaw * DEG, this.roll * DEG);
    cam.updateMatrixWorld();
    W.scene.updateMatrixWorld();
    W.r.render(W.scene, cam);
    const base = rot === 90 ? [0, 1, -1, 0] : rot === -90 ? [0, -1, 1, 0] : [1, 0, 0, 1];
    c.setTransform(...base, w / 2, h / 2);
    c.drawImage(W.gl, -640, -360);
  }

  // punto dello schermo -> chi c'è lì davvero. exact: il punto è sul corpo e non coperto
  at(sx, sy) {
    const v = this.cam.toVideo(sx, sy), rot = this.cam.rot, { T, world } = this.im;
    let a = v.x - this.cv.width / 2, b = v.y - this.cv.height / 2;
    if (rot === 90) [a, b] = [b, -a]; else if (rot === -90) [a, b] = [-b, a];
    const ray = this.ray || (this.ray = new T.Raycaster());
    ray.setFromCamera(new T.Vector2(a / 640, -b / 360), world.cam);
    const o = ray.ray.origin.toArray(), d = ray.ray.direction.toArray();
    const wall = firstHit(o, d);
    let best = null, bt = wall, near = null, nd = .12;
    for (const s of this.sol) {
      if (s.dead || !s.cell) continue;
      const { F, fr, run, H } = s.cell, mask = run ? this.im.mRun : this.im.mAim;
      for (const q of ray.intersectObject(s.v.mesh, false)) {
        if (q.distance >= bt) continue;
        const px = Math.floor((fr + q.uv.x) * F.w), py = Math.floor((1 - q.uv.y) * F.h);
        if (mask.m[py * mask.w + px]) { bt = q.distance; best = { s, exact: true, head: 1 - q.uv.y < F.top + (F.foot - F.top) * .15 }; }
      }
      // il bordo della sagoma riconosciuta può sbordare di poco: chi è il più vicino, se non è coperto
      const top = TALL * (1 - .45 * s.sink);
      if (!sees(o, [s.x, top * .8, s.z])) continue;
      const P = y => { const p = new T.Vector3(s.x, y, s.z).project(world.cam); return p.z < 1 ? [p.x * 640, -p.y * 360] : null; };
      const f = P(.1), h = P(top * .92);
      if (!f || !h) continue;
      const vx = h[0] - f[0], vy = h[1] - f[1], L = Math.hypot(vx, vy) || 1;
      const t = Math.max(0, Math.min(1, ((a - f[0]) * vx + (b - f[1]) * vy) / (L * L)));
      const dist = Math.hypot(a - f[0] - vx * t, b - f[1] - vy * t) / L - .27;
      if (dist < nd) { nd = dist; near = s; }
    }
    return best || (near ? { s: near, exact: false } : null);
  }

  // frecce ai bordi: da che parte sono i soldati fuori dallo schermo (rosse quando ti colpiscono)
  arrows(ctx, W, H, now) {
    for (const s of this.sol) {
      if (s.dead) continue;
      const a = this.angle(s);
      if (Math.abs(a) < FOV / 2) continue;
      const d = a > 0 ? 1 : -1, hot = now - (s.seenAt || -1e9) < 700, x = W / 2 + d * W * 0.33, y = H * 0.42;
      ctx.fillStyle = hot ? '#ff3b52' : 'rgba(255,255,255,.6)';
      ctx.beginPath(); ctx.moveTo(x + d * 14, y); ctx.lineTo(x, y - 11); ctx.lineTo(x, y + 11); ctx.closePath(); ctx.fill();
    }
  }
}
