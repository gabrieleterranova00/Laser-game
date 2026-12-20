// Chi ho nel mirino? Due metodi:
//  - "marker": ognuno porta un bersaglio stampato con un codice (preciso, consigliato);
//  - "color": ognuno indossa una maglietta di colore diverso, registrata prima della partita.
//    Se il modello di riconoscimento delle persone si carica, il colpo conta solo se
//    il mirino è sopra una persona (così il divano rosso non vale come "il cugino rosso").
//  - "gps": basta colpire una persona; chi sia lo decide l'host con la posizione dei telefoni
//    (chi non gioca non ha un telefono in partita in quella direzione, quindi non conta).

const q = new URLSearchParams(location.search);
const MP_VER = '1.3.0';
const MP_BASE = q.get('mp') || `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}`;
const MP_MODEL = q.get('mpmodel') || 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite';

export function rgbToLab(r, g, b) {
  const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const R = lin(r), G = lin(g), B = lin(b);
  const X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const Y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(X), fy = f(Y), fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

// Distanza tra colori: la luminosità pesa meno perché cambia molto con la luce.
export function colorDist(a, b) {
  const dL = (a[0] - b[0]) * 0.45;
  return Math.hypot(dL, a[1] - b[1], a[2] - b[2]);
}

export function chroma(lab) {
  return Math.hypot(lab[1], lab[2]);
}

const median = arr => {
  arr.sort((x, y) => x - y);
  return arr[arr.length >> 1];
};

export class Vision {
  constructor(cam) {
    this.cam = cam;
    this.mode = 'marker';
    this.players = [];
    this.me = null;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.pcan = document.createElement('canvas');
    this.pctx = this.pcan.getContext('2d');
    this.small = document.createElement('canvas');
    this.sctx = this.small.getContext('2d', { willReadFrequently: true });
    this.worker = null;
    this.busy = false;
    this.pending = null;
    this.reqId = 0;
    this.lastSent = 0;
    this.marks = [];
    this.prevMarks = [];
    this.marksAt = 0;
    this.persons = [];
    this.personsAt = 0;
    this.personModel = null;
    this.personState = 'off';
    this.fps = 0;
  }

  setMode(mode) {
    this.mode = mode;
    if (mode === 'marker') this.startWorker();
    if (mode === 'color' || mode === 'gps') this.loadPerson();
  }

  setPlayers(players, me) {
    this.players = players;
    this.me = me;
  }

  startWorker() {
    if (this.worker) return;
    this.worker = new Worker('js/aruco-worker.js');
    this.worker.onmessage = e => this.onMarkers(e.data);
    this.worker.onerror = () => { this.busy = false; };
  }

  async loadPerson() {
    if (this.personState !== 'off') return;
    this.personState = 'loading';
    try {
      const mp = await import(`${MP_BASE}/vision_bundle.mjs`);
      const fs = await mp.FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
      const opts = d => ({
        baseOptions: { modelAssetPath: MP_MODEL, delegate: d },
        runningMode: 'VIDEO',
        scoreThreshold: 0.35,
        maxResults: 6,
        categoryAllowlist: ['person'],
      });
      try {
        this.personModel = await mp.ObjectDetector.createFromOptions(fs, opts('GPU'));
      } catch (e) {
        this.personModel = await mp.ObjectDetector.createFromOptions(fs, opts('CPU'));
      }
      this.personState = 'ready';
    } catch (e) {
      console.warn('person model', e);
      this.personState = 'failed';
    }
  }

  // ---- bersagli stampati ----
  sendFrame(now) {
    const v = this.cam.video;
    const g = this.cam.geom();
    const m = Math.min(g.vw, g.vh);
    // zona centrale alla risoluzione piena (ingrandita se si usa lo zoom): così si vede più lontano
    const side = Math.min(m * 0.95 / this.cam.zoom, 560);
    const sx = g.vw / 2 - side / 2;
    const sy = g.vh / 2 - side / 2;
    const scale = Math.min(1.5, 600 / side);
    const w = Math.max(16, Math.round(side * scale));
    if (this.canvas.width !== w) { this.canvas.width = w; this.canvas.height = w; }
    this.ctx.drawImage(v, sx, sy, side, side, 0, 0, w, w);
    const img = this.ctx.getImageData(0, 0, w, w);
    this.busy = true;
    this.lastSent = now;
    this.pending = { id: ++this.reqId, sx, sy, scale, m, t: now };
    this.worker.postMessage({ id: this.reqId, w, h: w, buf: img.data.buffer }, [img.data.buffer]);
  }

  onMarkers(d) {
    this.busy = false;
    const p = this.pending;
    if (!p || d.id !== p.id) return;
    const now = performance.now();
    this.fps = this.fps * 0.8 + (1000 / Math.max(1, now - (this._lastDone || now - 100))) * 0.2;
    this._lastDone = now;
    const list = [];
    for (const mk of d.markers) {
      const pts = mk.c.map(c => ({ x: p.sx + c.x / p.scale, y: p.sy + c.y / p.scale }));
      const cx = pts.reduce((n, c) => n + c.x, 0) / 4;
      const cy = pts.reduce((n, c) => n + c.y, 0) / 4;
      let s = 0;
      for (let i = 0; i < 4; i++) s += Math.hypot(pts[i].x - pts[(i + 1) % 4].x, pts[i].y - pts[(i + 1) % 4].y);
      s /= 4;
      // un bit sbagliato è accettato solo se lo stesso bersaglio era lì anche un attimo prima
      if (mk.d > 0 && !this.prevMarks.some(o => o.mk === mk.id && Math.hypot(o.c.x - cx, o.c.y - cy) < s)) continue;
      list.push({ mk: mk.id, pts, c: { x: cx, y: cy }, s, r: s / p.m });
    }
    this.prevMarks = list.length ? list : this.prevMarks.filter(() => now - this.marksAt < 300);
    this.marks = list;
    this.marksAt = now;
  }

  // ---- colori ----
  sample(cx, cy, rad) {
    const v = this.cam.video;
    const n = 24;
    if (this.small.width !== n) { this.small.width = n; this.small.height = n; }
    this.sctx.drawImage(v, cx - rad, cy - rad, rad * 2, rad * 2, 0, 0, n, n);
    const d = this.sctx.getImageData(0, 0, n, n).data;
    const R = [], G = [], B = [];
    for (let i = 0; i < d.length; i += 4) {
      const x = (i >> 2) % n - n / 2 + 0.5, y = Math.floor((i >> 2) / n) - n / 2 + 0.5;
      if (x * x + y * y > (n / 2) * (n / 2)) continue;
      R.push(d[i]); G.push(d[i + 1]); B.push(d[i + 2]);
    }
    const r = median(R), g = median(G), b = median(B);
    return { lab: rgbToLab(r, g, b), hex: '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('') };
  }

  async calibrate(frames = 12) {
    const labs = [];
    let hex = '#888888';
    for (let i = 0; i < frames; i++) {
      const g = this.cam.geom();
      const rad = Math.min(g.vw, g.vh) * 0.09;
      const s = this.sample(g.vw / 2, g.vh / 2, rad);
      labs.push(s.lab);
      hex = s.hex;
      await new Promise(r => setTimeout(r, 70));
    }
    const lab = [0, 1, 2].map(k => median(labs.map(l => l[k])));
    return { lab, hex };
  }

  // ---- ciclo: aggiorna bersagli e persone viste dalla fotocamera ----
  step() {
    const now = performance.now();
    if (!this.cam.ready) return;
    if (this.mode === 'marker') {
      if (this.worker && !this.busy && now - this.lastSent > 55) this.sendFrame(now);
      if (this.busy && now - this.lastSent > 1500) this.busy = false;
      if (now - this.marksAt > 260) this.marks = [];
    } else if (this.personState === 'ready' && now - this.personsAt > 110) {
      // il modello vede l'immagine dritta, come la vedi tu sullo schermo (anche se il gioco è girato)
      const g = this.cam.geom();
      const sc = Math.min(1, 512 / Math.max(g.W, g.H));
      const cw = Math.round(g.W * sc), ch = Math.round(g.H * sc);
      if (this.pcan.width !== cw || this.pcan.height !== ch) { this.pcan.width = cw; this.pcan.height = ch; }
      const c = this.pctx;
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.translate(cw / 2, ch / 2);
      c.rotate(-g.rot * Math.PI / 180);
      c.scale(g.k * sc, g.k * sc);
      c.drawImage(this.cam.video, -g.vw / 2, -g.vh / 2);
      try {
        const res = this.personModel.detectForVideo(this.pcan, now);
        this.persons = (res.detections || []).map(d => ({ x: d.boundingBox.originX / sc, y: d.boundingBox.originY / sc, w: d.boundingBox.width / sc, h: d.boundingBox.height / sc }));
      } catch (e) { this.persons = []; }
      this.personsAt = now;
    }
  }

  // Chi colpisce un proiettile che arriva nel punto (px, py) dello schermo di gioco?
  hitAt(px, py, tol = 1) {
    if (!this.cam.ready) return null;
    const g = this.cam.geom();
    const now = performance.now();
    if (this.mode === 'marker') {
      if (now - this.marksAt > 260) return null;
      let best = Infinity, aim = null;
      for (const m of this.marks) {
        const c = this.cam.toScreen(m.c.x, m.c.y, g);
        const s = m.s * g.k;
        // il foglio è sul petto: vale anche un po' sopra (spalle) e parecchio sotto (pancia)
        const inX = Math.abs(px - c.x) < s * tol;
        const inY = py > c.y - s * tol * 1.2 && py < c.y + s * tol * 1.9;
        if (!inX || !inY) continue;
        const d = Math.hypot(px - c.x, py - c.y);
        if (d < best) {
          best = d;
          const p = this.players.find(pl => pl.mk === m.mk);
          aim = { pid: p ? p.id : null, mk: m.mk, r: m.r };
        }
      }
      return aim;
    }
    if (this.mode === 'gps') {
      // senza modello delle persone conta solo la direzione (lo controlla l'host)
      if (this.personState === 'failed') return { pid: null, box: null, r: 0.1 };
      if (this.personState !== 'ready') return null;
      const b = this.persons.find(q => px > q.x - q.w * 0.08 && px < q.x + q.w * 1.08 && py > q.y && py < q.y + q.h);
      return b ? { pid: null, box: b, r: (b.h / g.H) * 0.4 } : null;
    }
    let box = null;
    if (this.personState === 'ready') {
      box = this.persons.find(b => px > b.x - b.w * 0.08 && px < b.x + b.w * 1.08 && py > b.y && py < b.y + b.h);
      if (!box) return null;
    }
    const v = this.cam.toVideo(px, py, g);
    const rad = Math.max(4, (Math.min(g.vw, g.vh) * 0.022) / this.cam.zoom * (0.7 + tol * 0.3));
    const smp = this.sample(v.x, v.y, rad);
    const cands = this.players
      .filter(p => p.id !== this.me && p.col)
      .map(p => ({ p, d: colorDist(smp.lab, p.col.lab) }))
      .sort((a, b) => a.d - b.d);
    const lim = 22 + tol * 4;
    if (cands[0] && cands[0].d < lim && (!cands[1] || cands[1].d - cands[0].d > 4)) {
      return { pid: cands[0].p.id, mk: null, r: box ? (box.h / g.H) * 0.4 : 0.1, box };
    }
    return null;
  }
}
