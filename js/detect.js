// Chi ho nel mirino?
//  - "sagoma" (quello normale): il telefono riconosce il corpo intero delle persone (testa, busto,
//    braccia e gambe) e conta solo chi tiene il telefono in mano davanti a sé, come chi gioca.
//    Chi sia, tra più avversari, lo dice il colore dei vestiti registrato prima della partita.
// Metodi vecchi, rimasti per compatibilità:
//  - "marker": ognuno porta un bersaglio stampato con un codice;
//  - "color": ognuno indossa una maglietta di colore diverso, registrata prima della partita.
//    Se il modello di riconoscimento delle persone si carica, il colpo conta solo se
//    il mirino è sopra una persona (così il divano rosso non vale come "il cugino rosso").
//  - "gps": basta colpire una persona; chi sia lo decide l'host con la posizione dei telefoni
//    (chi non gioca non ha un telefono in partita in quella direzione, quindi non conta).

import { SagomaEngine, mpLoad as mpLoadAt, rgbToLab, colorDist, chroma, median, sampleColor, bodyFrame, holdsPhone, PHONE_GRACE } from './sagoma.js?v=31';

export { rgbToLab, colorDist, chroma, bodyFrame, holdsPhone, PHONE_GRACE };

const q = new URLSearchParams(location.search);
const MP_VER = '1.3.0';
const MP_BASE = q.get('mp') || `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}`;
const MP_MODEL = q.get('mpmodel') || 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite';
const poseUrl = kind => `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${kind}/float16/1/pose_landmarker_${kind}.task`;
const POSE_KIND = q.get('pose') === 'lite' ? 'lite' : 'full';
const POSE_MODEL = q.get('posemodel') || poseUrl(POSE_KIND);
// ?cpu=1: niente scheda grafica (se su qualche telefono il riconoscimento dà problemi)
const FIRST = q.get('cpu') ? 'CPU' : 'GPU';
// ?noworker=1: riconoscimento nel thread principale (per confronto)
const NO_WORKER = q.has('noworker');
// sagoma di riserva quando lo scheletro non si trova (?noseg=1 per provare senza)
const SEG_MODEL = q.has('noseg') ? null : 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite';
// secondo parere allo sparo: riconosce le persone ma anche divani, sedie e tavoli (?nover=1 per provare senza)
const VER_MODEL = q.has('nover') ? null : 'https://storage.googleapis.com/mediapipe-models/image_segmenter/deeplab_v3/float32/1/deeplab_v3.tflite';
const SG_OPTS = { base: MP_BASE, personModel: MP_MODEL, poseModel: POSE_MODEL, poseLite: q.get('posemodel') ? null : poseUrl('lite'), segModel: SEG_MODEL, verModel: VER_MODEL, first: FIRST };
const mpLoad = () => mpLoadAt(MP_BASE);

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
    this.small.width = this.small.height = 24;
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
    this.lastTs = 0;
    this.fps = 0;
    // sagoma: nel thread a parte (sgW) oppure, se non si può, qui (eng)
    this.sgW = null;
    this.eng = null;
    this.sg = { person: 'off', pose: 'off', delegate: null, where: '' };
    this.sgBusy = false;
    this.sgSent = 0;
    this.sgShots = new Map();
    this.snap = [];
    this.mlMs = 0;
    this.mlFps = 0;
    this._mlAt = 0;
  }

  setMode(mode) {
    this.mode = mode;
    if (mode === 'marker') this.startWorker();
    if (mode === 'color' || mode === 'gps') this.loadPerson();
    if (mode === 'sagoma') {
      this.startSagoma();
      if (this.sgW) this.sgW.postMessage({ t: 'reset' });
      if (this.eng) this.eng.reset();
      this.snap = [];
    }
  }

  // carica i modelli in anticipo (in sala d'attesa), così in partita sono già pronti
  preload(mode) {
    if (mode === 'sagoma') this.startSagoma();
  }

  get sgPerson() { return this.eng ? this.eng.personState : this.sg.person; }
  get sgPose() { return this.eng ? this.eng.poseState : this.sg.pose; }

  get loading() {
    if (this.mode !== 'sagoma') return false;
    const a = this.sgPerson, b = this.sgPose;
    return a === 'off' || a === 'loading' || b === 'off' || b === 'loading';
  }

  // persone seguite dal riconoscimento della sagoma (riquadro, scheletro, giocatore sì/no)
  get tracks() { return this.snap; }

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

  // ---- sagoma ----
  startSagoma() {
    if (this.sgW || this.eng) return;
    if (NO_WORKER || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') {
      this.sagomaHere();
      return;
    }
    try {
      // le opzioni per le prove (?nofast, ?nomv, ?noshift) arrivano anche al thread a parte
      const q = new URLSearchParams(location.search), dq = ['nofast', 'nomv', 'noshift'].filter(k => q.has(k)).map(k => '&' + k).join('');
      const w = new Worker(new URL('./sagoma-worker.js?v=31' + dq, import.meta.url), { type: 'module' });
      w.onmessage = e => this.onSagoma(e.data);
      w.onerror = e => { console.warn('sagoma worker', e && e.message); this.sagomaHere(); };
      w.postMessage({ t: 'load', opts: SG_OPTS });
      this.sgW = w;
      this.sg.where = 'worker';
    } catch (e) {
      this.sagomaHere();
    }
  }

  // Il thread a parte non va (telefono vecchio): calcolo qui, un pezzo per fotogramma.
  sagomaHere() {
    if (this.eng) return;
    if (this.sgW) { try { this.sgW.terminate(); } catch (e) {} this.sgW = null; }
    for (const r of this.sgShots.values()) r(null);
    this.sgShots.clear();
    this.sgBusy = false;
    this.sg.where = 'main';
    this.eng = new SagomaEngine({ ...SG_OPTS, module: false, canvas: (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; } });
    this.eng.load();
  }

  onSagoma(d) {
    if (d.t === 'state') {
      this.sg.person = d.person;
      this.sg.pose = d.pose;
      this.sg.delegate = d.delegate;
      // nel thread a parte non si carica niente: provo qui
      if (d.fatal || (d.person === 'failed' && d.pose === 'failed')) this.sagomaHere();
      return;
    }
    if (d.t !== 'done') return;
    if (d.kind === 'frame') {
      this.sgBusy = false;
      const now = performance.now();
      if (this._mlAt) this.mlFps = this.mlFps * 0.8 + (1000 / Math.max(1, now - this._mlAt)) * 0.2;
      this._mlAt = now;
    }
    this.mlMs = this.mlMs * 0.8 + d.ms * 0.2;
    this.snap = d.snap || [];
    const r = this.sgShots.get(d.id);
    if (r) { this.sgShots.delete(d.id); r(d); }
  }

  // manda un fotogramma al thread a parte (l'immagine passa senza copiarla)
  async sgPost(msg) {
    const g = this.cam.geom();
    let bmp;
    try {
      bmp = await createImageBitmap(this.cam.video);
    } catch (e) {
      return false;
    }
    if (!this.sgW) { bmp.close(); return false; }
    this.sgW.postMessage({ ...msg, bmp, g }, [bmp]);
    return true;
  }

  sgStep(now) {
    if (this.eng) {
      if (now - (this._engAt || 0) < 30) return;
      this._engAt = now;
      const t0 = performance.now();
      const n = this.eng.frame(this.cam.video, this.cam.geom(), now, 1);
      if (n) this.mlMs = this.mlMs * 0.8 + (performance.now() - t0) * 0.2;
      this.snap = this.eng.snapshot(now);
      return;
    }
    if (!this.sgW || this.sgPerson !== 'ready') return;
    // mentre si calcola uno sparo niente fotogrammi in coda davanti: lo sparo ha la precedenza
    if (this.sgShots.size) return;
    if (this.sgBusy && now - this.sgSent > 3000) this.sgBusy = false;
    if (this.sgBusy || now - this.sgSent < 66) return;
    this.sgBusy = true;
    this.sgSent = now;
    this.sgPost({ t: 'frame', id: ++this.reqId }).then(ok => { if (!ok) this.sgBusy = false; });
  }

  // Sparo: la risposta arriva un attimo dopo (il calcolo si fa sull'immagine di questo istante).
  // info (facoltativo) si riempie con il perché (diag), il tempo (ms) e, se info.xray, la griglia
  // di dove entrano i colpi
  shoot(px, py, tol = 1, info = {}) {
    if (this.mode !== 'sagoma') return Promise.resolve(this.hitAt(px, py, tol));
    const t0 = performance.now();
    if (!this.cam.ready || this.loading || this.sgPerson !== 'ready') { info.diag = 'loading'; return Promise.resolve(null); }
    if (this.eng) {
      const shot = this.eng.shoot(this.cam.video, this.cam.geom(), px, py, tol, performance.now());
      info.diag = this.eng.diag;
      if (info.xray) info.grid = this.eng.xray(performance.now());
      info.ms = performance.now() - t0;
      return Promise.resolve(shot);
    }
    return new Promise(res => {
      const id = ++this.reqId;
      const done = d => {
        info.ms = performance.now() - t0;
        info.diag = d ? d.diag : 'timeout';
        info.grid = d ? d.xray : null;
        res(d ? d.shot : null);
      };
      this.sgShots.set(id, done);
      this.sgPost({ t: 'shoot', id, px, py, tol, xray: !!info.xray }).then(ok => {
        if (!ok && this.sgShots.has(id)) { this.sgShots.delete(id); info.diag = 'nocam'; res(null); }
      });
      // su un telefono lento il calcolo può metterci un po': aspetto fino a 4 secondi
      setTimeout(() => { if (this.sgShots.has(id)) { this.sgShots.delete(id); done(null); } }, 4000);
    });
  }

  async loadPerson() {
    if (this.personState !== 'off') return;
    this.personState = 'loading';
    try {
      const { mp, fs } = await mpLoad();
      const opts = d => ({
        baseOptions: { modelAssetPath: MP_MODEL, delegate: d },
        runningMode: 'VIDEO',
        scoreThreshold: 0.22,
        maxResults: 6,
        categoryAllowlist: ['person'],
      });
      try {
        this.personModel = await mp.ObjectDetector.createFromOptions(fs, opts(FIRST));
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
    return sampleColor(this.sctx, this.cam.video, this.cam.video.videoWidth || 1, cx, cy, rad);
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
    } else if (this.mode === 'sagoma') {
      this.sgStep(now);
    } else if (this.personState === 'ready' && now - this.personsAt > 110) {
      this.scanPersons(now);
    }
  }

  // Trova le persone nell'immagine (riquadri in coordinate dello schermo di gioco).
  scanPersons(now) {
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
    const ts = Math.max(now, this.lastTs + 1);
    this.lastTs = ts;
    try {
      const res = this.personModel.detectForVideo(this.pcan, ts);
      this.persons = (res.detections || [])
        .map(d => ({ x: d.boundingBox.originX / sc, y: d.boundingBox.originY / sc, w: d.boundingBox.width / sc, h: d.boundingBox.height / sc, s: d.categories && d.categories[0] ? d.categories[0].score : 1 }))
        .filter(b => b.s >= 0.35);
    } catch (e) { this.persons = []; }
    this.personsAt = now;
  }

  // Chi colpisce un proiettile che arriva nel punto (px, py) dello schermo di gioco?
  hitAt(px, py, tol = 1) {
    if (!this.cam.ready || this.mode === 'sagoma') return null; // sagoma: vedi shoot()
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
