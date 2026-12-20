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

const q = new URLSearchParams(location.search);
const MP_VER = '1.3.0';
const MP_BASE = q.get('mp') || `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}`;
const MP_MODEL = q.get('mpmodel') || 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite';
const POSE_KIND = q.get('pose') === 'lite' ? 'lite' : 'full';
const POSE_MODEL = q.get('posemodel') || `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${POSE_KIND}/float16/1/pose_landmarker_${POSE_KIND}.task`;
// quanto resta "giocatore" una persona dopo l'ultima volta che l'ho vista col telefono in mano
export const PHONE_GRACE = 2500;
const CROP = 256;
// ?cpu=1: niente scheda grafica (se su qualche telefono il riconoscimento dà problemi)
const FIRST = q.get('cpu') ? 'CPU' : 'GPU';

let mpLoading = null;
function mpLoad() {
  if (!mpLoading) {
    mpLoading = (async () => {
      const mp = await import(`${MP_BASE}/vision_bundle.mjs`);
      const fs = await mp.FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
      return { mp, fs };
    })();
    mpLoading.catch(() => { mpLoading = null; });
  }
  return mpLoading;
}

// punti del corpo (MediaPipe Pose)
const NOSE = 0, EAR_L = 7, EAR_R = 8, SH_L = 11, SH_R = 12, EL_L = 13, EL_R = 14, WR_L = 15, WR_R = 16;
const HIP_L = 23, HIP_R = 24, KN_L = 25, KN_R = 26, AN_L = 27, AN_R = 28;
const BONES = [
  [SH_L, EL_L, 0.17], [EL_L, WR_L, 0.14], [SH_R, EL_R, 0.17], [EL_R, WR_R, 0.14],
  [HIP_L, KN_L, 0.22], [KN_L, AN_L, 0.17], [HIP_R, KN_R, 0.22], [KN_R, AN_R, 0.17],
];
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function segDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

// La sagoma copre il punto (x, y) dello schermo, con tolleranza r pixel?
function onMask(P, x, y, r) {
  const m = P.mask;
  if (!m) return null;
  const k = m.w / P.side;
  for (let i = 0; i < 9; i++) {
    const a = i * Math.PI / 4;
    const mx = Math.round((x - P.x0) * k + (i ? Math.cos(a) * r * k : 0));
    const my = Math.round((y - P.y0) * k + (i ? Math.sin(a) * r * k : 0));
    if (mx >= 0 && my >= 0 && mx < m.w && my < m.h && m.data[my * m.w + mx]) return true;
  }
  return false;
}

// Tutte e due le mani si vedono sulla sagoma (non sono nascoste da qualcosa)?
function handsSeen(P) {
  if (!P.mask) return true;
  const { lm, fr } = P;
  const hand = (w, p, i, t) => ({ x: (lm[w].x + lm[p].x + lm[i].x + lm[t].x) / 4, y: (lm[w].y + lm[p].y + lm[i].y + lm[t].y) / 4 });
  const r = fr.T * 0.04;
  if (![hand(15, 17, 19, 21), hand(16, 18, 20, 22)].every(h => onMask(P, h.x, h.y, r))) return false;
  // e anche gli avambracci (gomito, metà, polso): se sono coperti, le mani sono immaginate
  return [[EL_L, WR_L], [EL_R, WR_R]].every(([e, w]) => [0, 0.5, 1].every(t => onMask(P, lm[e].x + (lm[w].x - lm[e].x) * t, lm[e].y + (lm[w].y - lm[e].y) * t, r)));
}

// sagoma come immagine nera (trasparente fuori dal corpo), per coprire una persona nel ritaglio
function maskCanvas(m) {
  if (m.cv) return m.cv;
  const cv = document.createElement('canvas');
  cv.width = m.w;
  cv.height = m.h;
  const x = cv.getContext('2d');
  const id = x.createImageData(m.w, m.h);
  for (let i = 0; i < m.data.length; i++) id.data[i * 4 + 3] = m.data[i] ? 255 : 0;
  x.putImageData(id, 0, 0);
  // un filo più grande, per non lasciare i bordi
  x.globalCompositeOperation = 'source-over';
  x.filter = 'blur(2px)';
  x.drawImage(cv, 0, 0);
  m.cv = cv;
  return cv;
}

// Misure del corpo in pixel dello schermo: spalle, bacino, lunghezza del busto, testa.
export function bodyFrame(lm) {
  const S = mid(lm[SH_L], lm[SH_R]);
  const Hp = mid(lm[HIP_L], lm[HIP_R]);
  const sw = dist(lm[SH_L], lm[SH_R]);
  const T = Math.max(dist(S, Hp), sw * 1.25, 1);
  const earsOk = Math.min(lm[EAR_L].v, lm[EAR_R].v) > 0.25;
  const hc = earsOk ? mid(lm[EAR_L], lm[EAR_R]) : lm[NOSE];
  const head = { x: hc.x, y: hc.y - T * 0.03, r: Math.max(T * 0.24, earsOk ? dist(lm[EAR_L], lm[EAR_R]) * 0.8 : 0) };
  return { S, Hp, T, sw, head };
}

// Tiene il telefono davanti a sé con due mani, come chi gioca? (in orizzontale, all'altezza
// di petto/viso). Chi ha le braccia giù, il telefono in tasca o all'orecchio non conta.
export function holdsPhone(lm, f = bodyFrame(lm)) {
  const { S, T } = f;
  const a = lm[WR_L], b = lm[WR_R];
  const ea = lm[EL_L], eb = lm[EL_R];
  const W = mid(a, b);
  // le due mani vicine (tengono lo stesso telefono): centro della mano = polso + dita
  const hand = (w, p, i, t) => ({ x: (lm[w].x + lm[p].x + lm[i].x + lm[t].x) / 4, y: (lm[w].y + lm[p].y + lm[i].y + lm[t].y) / 4 });
  const together = dist(a, b) < T * 0.55 && dist(hand(15, 17, 19, 21), hand(16, 18, 20, 22)) < T * 0.5;
  // all'altezza del petto o più su (mani giunte in vita o braccia giù non valgono)
  const rel = (W.y - S.y) / T; // 0 = spalle, 1 = bacino
  const relNose = (W.y - lm[NOSE].y) / T;
  const raised = rel < 0.42 && relNose > -0.4;
  // avambracci alzati (non penzolano lungo i fianchi)
  const forearms = (a.y < ea.y + T * 0.12) || (b.y < eb.y + T * 0.12);
  const front = Math.abs(W.x - S.x) < T * 0.95;
  // braccia conserte: i polsi sono incrociati rispetto alle spalle
  const shx = lm[SH_L].x - lm[SH_R].x;
  const crossed = Math.abs(shx) > T * 0.3 && (a.x - b.x) * shx < 0 && Math.abs(a.x - b.x) > T * 0.22;
  // visto di fronte, tutte e due le braccia piegate verso il centro (o puntate verso di me):
  // chi indica o allarga le braccia ha un braccio teso di lato
  let bent = true;
  if (Math.abs(shx) > T * 0.45) {
    for (const [sh, el, wr] of [[SH_L, EL_L, WR_L], [SH_R, EL_R, WR_R]]) {
      const medial = Math.abs(lm[wr].x - S.x) < Math.abs(lm[el].x - S.x) + T * 0.05;
      const short = dist(lm[wr], lm[el]) < dist(lm[el], lm[sh]) * 0.6;
      if (!medial && !short) bent = false;
    }
  }
  return together && raised && forearms && front && !crossed && bent;
}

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
    this.poseModel = null;
    this.poseState = 'off';
    this.ccan = document.createElement('canvas');
    this.ccan.width = CROP;
    this.ccan.height = CROP;
    this.cctx = this.ccan.getContext('2d');
    this.tracks = [];
    this.trackN = 0;
    this.lastTs = 0;
    this.fps = 0;
  }

  setMode(mode) {
    this.mode = mode;
    if (mode === 'marker') this.startWorker();
    if (mode === 'color' || mode === 'gps' || mode === 'sagoma') this.loadPerson();
    if (mode === 'sagoma') this.loadPose();
    this.tracks = [];
  }

  // carica i modelli in anticipo (in sala d'attesa), così in partita sono già pronti
  preload(mode) {
    if (mode === 'sagoma') { this.loadPerson(); this.loadPose(); }
  }

  get loading() {
    return this.mode === 'sagoma' && (this.personState === 'loading' || this.poseState === 'loading' || this.poseState === 'off');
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
      const { mp, fs } = await mpLoad();
      const opts = d => ({
        baseOptions: { modelAssetPath: MP_MODEL, delegate: d },
        runningMode: 'VIDEO',
        scoreThreshold: 0.22, // negli altri metodi poi tengo solo quelli sopra 0.35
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

  async loadPose() {
    if (this.poseState !== 'off') return;
    this.poseState = 'loading';
    try {
      const { mp, fs } = await mpLoad();
      const opts = d => ({
        baseOptions: { modelAssetPath: POSE_MODEL, delegate: d },
        runningMode: 'IMAGE',
        numPoses: 2,
        minPoseDetectionConfidence: 0.3,
        minPosePresenceConfidence: 0.3,
        outputSegmentationMasks: true,
      });
      try {
        this.poseModel = await mp.PoseLandmarker.createFromOptions(fs, opts(FIRST));
      } catch (e) {
        this.poseModel = await mp.PoseLandmarker.createFromOptions(fs, opts('CPU'));
      }
      this.poseState = 'ready';
    } catch (e) {
      console.warn('pose model', e);
      this.poseState = 'failed';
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
    } else if (this.mode === 'sagoma') {
      // al massimo un calcolo per fotogramma, così il gioco resta fluido
      if (this.personState !== 'ready') return;
      if (now - this.personsAt > 140) { this.scanPersons(now); return; }
      if (this.poseState !== 'ready') return;
      let t = null;
      for (const tr of this.tracks) if (now - tr.poseAt > 110 && now - tr.seenAt < 300 && (!t || tr.poseAt < t.poseAt)) t = tr;
      if (t) this.poseTrack(t, now);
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
        .filter(b => b.s >= 0.35 || this.mode === 'sagoma');
    } catch (e) { this.persons = []; }
    this.personsAt = now;
    if (this.mode === 'sagoma') this.matchTracks(now);
  }

  // Segue le persone da un fotogramma all'altro, per ricordare chi aveva il telefono in mano.
  matchTracks(now) {
    const used = new Set();
    for (const b of [...this.persons].sort((x, y) => y.s - x.s)) {
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      let best = null, bd = Infinity;
      for (const tr of this.tracks) {
        if (used.has(tr)) continue;
        const o = tr.box;
        const d = Math.hypot(o.x + o.w / 2 - cx, o.y + o.h / 2 - cy) / Math.max(b.w, b.h, o.w, o.h);
        if (d < 0.6 && d < bd) { bd = d; best = tr; }
      }
      if (best) {
        best.box = b;
        best.seenAt = now;
        best.score = Math.max(b.s, best.score * 0.8);
        used.add(best);
      } else {
        const tr = { id: ++this.trackN, box: b, seenAt: now, poseAt: 0, pose: null, phoneAt: 0, score: b.s, noPose: 0, hist: [] };
        this.tracks.push(tr);
        used.add(tr);
      }
    }
    this.tracks = this.tracks.filter(tr => now - tr.seenAt < 800);
  }

  // Una persona "vera": riquadro sicuro, oppure confermata dallo scheletro
  solid(tr) {
    return !!tr.pose || (tr.score >= 0.4 && !this.dupOf(tr));
  }

  // lo stesso corpo trovato due volte (es. un riquadro solo sulla testa): tengo quello con lo scheletro
  dupOf(tr) {
    const b = tr.box, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    return this.tracks.some(o => o !== tr && o.pose && cx > o.box.x && cx < o.box.x + o.box.w && cy > o.box.y && cy < o.box.y + o.box.h && o.box.w * o.box.h > b.w * b.h);
  }

  // Scheletro e sagoma di una persona: ritaglio la sua zona alla risoluzione piena della fotocamera.
  poseTrack(tr, now) {
    tr.poseAt = now;
    const b = tr.box;
    const boxRoi = { cx: b.x + b.w / 2, cy: b.y + b.h / 2, side: Math.max(b.w, b.h) * 1.22 };
    // guardo dove era il corpo un attimo fa (così lo seguo anche se si gira), altrimenti il riquadro
    const last = tr.pose && now - tr.pose.at < 450 ? tr.pose : null;
    const boxHead = { x: b.x + b.w / 2, y: b.y + Math.min(b.h, b.w * 2.6) * 0.1 };
    let P = this.poseIn(last ? last.roi : boxRoi, now, last ? last.fr.head : boxHead, tr);
    if (!P && last) P = this.poseIn(boxRoi, now, boxHead, tr);
    // il ritaglio non conteneva tutto il corpo (es. riquadro solo sulla testa): riprovo su tutto il corpo.
    // Se lì non c'è nessuno, lo scheletro di prima era inventato.
    if (P && !P.fits) P = this.poseIn(P.roi, now, P.fr.head, tr);
    // deve essere la persona di questa traccia, non quella accanto: la testa o il busto nel riquadro
    if (P) {
      const inBox = q => q.x > b.x - b.w * 0.25 && q.x < b.x + b.w * 1.25 && q.y > b.y - b.h * 0.25 && q.y < b.y + b.h * 1.25;
      if (!inBox(P.fr.head) && !inBox(P.fr.S)) P = null;
    }
    if (!P) {
      // un fotogramma storto capita (persona mezza coperta): tengo per un attimo l'ultima sagoma buona
      if (!tr.pose || now - tr.pose.at > 350) tr.pose = null;
      tr.noPose++;
      return;
    }
    tr.noPose = 0;
    tr.pose = P;
    // giocatore solo se lo vedo col telefono in mano in almeno 2 delle ultime 4 volte
    // (un gesto veloce, come indicare, non basta)
    // le mani devono vedersi davvero sulla sagoma: se sono dietro un muro o un divano il modello
    // le immagina, e non posso dire che tiene il telefono
    tr.hist = [...(tr.hist || []).slice(-3), holdsPhone(P.lm, P.fr) && handsSeen(P)];
    if (tr.hist.filter(Boolean).length >= 2) tr.phoneAt = now;
    // un'altra traccia con la stessa testa è la stessa persona: resta quella col riquadro più grande
    const twin = this.tracks.find(o => o !== tr && o.pose && dist(o.pose.fr.head, P.fr.head) < Math.max(P.fr.head.r, o.pose.fr.head.r) * 1.2);
    if (twin) {
      const keep = twin.box.w * twin.box.h > b.w * b.h ? twin : tr;
      const drop = keep === tr ? twin : tr;
      keep.phoneAt = Math.max(keep.phoneAt, drop.phoneAt);
      if (keep === twin) twin.hist = tr.hist;
      if (keep === twin) { twin.pose = P; twin.poseAt = now; }
      this.tracks = this.tracks.filter(o => o !== drop);
    }
  }

  // Scheletro e sagoma nella zona quadrata roi (coordinate dello schermo), alla risoluzione piena.
  // Se nel ritaglio ci sono due persone, prendo quella con la testa più vicina a want.
  // Le altre persone già riconosciute le copro di nero, così il modello non confonde i vicini.
  poseIn(roi, now, want, tr) {
    const g = this.cam.geom();
    const side = roi.side;
    const x0 = roi.cx - side / 2, y0 = roi.cy - side / 2;
    const s2 = CROP / side;
    const c = this.cctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#000';
    c.fillRect(0, 0, CROP, CROP);
    c.translate((g.W / 2 - x0) * s2, (g.H / 2 - y0) * s2);
    c.rotate(-g.rot * Math.PI / 180);
    c.scale(g.k * s2, g.k * s2);
    c.drawImage(this.cam.video, -g.vw / 2, -g.vh / 2);
    c.setTransform(1, 0, 0, 1, 0, 0);
    for (const o of this.tracks) {
      const q = o.pose;
      if (o === tr || !q || !q.mask || now - q.at > 500) continue;
      if (q.x0 > x0 + side || q.x0 + q.side < x0 || q.y0 > y0 + side || q.y0 + q.side < y0) continue;
      c.drawImage(maskCanvas(q.mask), (q.x0 - x0) * s2, (q.y0 - y0) * s2, q.side * s2, q.side * s2);
    }
    let res = null;
    try {
      res = this.poseModel.detect(this.ccan);
      const all = (res.landmarks || []).map(l => {
        const lm = l.map(p => ({ x: x0 + p.x * side, y: y0 + p.y * side, v: p.visibility ?? 1 }));
        return { lm, fr: bodyFrame(lm) };
      });
      if (!all.length) return null;
      let k = 0;
      if (want && all.length > 1) all.forEach((c, i) => { if (dist(c.fr.head, want) < dist(all[k].fr.head, want)) k = i; });
      const { lm, fr } = all[k];
      // dove sta tutto il corpo (anche i punti stimati fuori dal ritaglio)
      let bx0 = Infinity, by0 = fr.head.y - fr.head.r * 1.3, bx1 = -Infinity, by1 = -Infinity;
      for (const p of lm) { bx0 = Math.min(bx0, p.x); bx1 = Math.max(bx1, p.x); by0 = Math.min(by0, p.y); by1 = Math.max(by1, p.y); }
      const bw = bx1 - bx0, bh = by1 - by0;
      const bb = { x: bx0 - bw * 0.08, y: by0, w: bw * 1.16, h: bh * 1.04 };
      const nroi = { cx: bx0 + bw / 2, cy: by0 + bh / 2, side: Math.max(bw, bh) * 1.2 };
      const m = side * 0.03;
      const fits = bx0 > x0 - m && bx1 < x0 + side + m && by0 > y0 - m && by1 < y0 + side + m && nroi.side > side * 0.55;
      let mask = null;
      const mk = res.segmentationMasks && res.segmentationMasks[k];
      if (mk) {
        try {
          const f = mk.getAsFloat32Array();
          const data = new Uint8Array(f.length);
          for (let i = 0; i < f.length; i++) data[i] = f[i] > 0.5 ? 1 : 0;
          mask = { w: mk.width, h: mk.height, data };
        } catch (e) { mask = null; }
      }
      // quanto le mani sono avanti rispetto alle spalle (metri, stima 3D del modello)
      let wl;
      const fwd = (wl = res.worldLandmarks && res.worldLandmarks[k]) ? (wl[SH_L].z + wl[SH_R].z) / 2 - (wl[WR_L].z + wl[WR_R].z) / 2 : null;
      return { lm, fr, mask, x0, y0, side, at: now, fwd, bb, roi: nroi, fits };
    } catch (e) {
      return null;
    } finally {
      try { res && res.close && res.close(); } catch (e) {}
    }
  }

  // Il punto (px, py) è sul corpo? null = no; altrimenti { head } (testa = colpo critico).
  // Conta solo la parte del corpo che si VEDE (la sagoma): se è dietro un divano o sporge solo la
  // testa da un angolo, il divano e il muro non valgono. Niente colpi "a occhio" sul riquadro.
  bodyHit(tr, px, py, tol) {
    const P = tr.pose;
    const b = tr.box;
    if (!P) {
      // solo se il modello della sagoma non si è proprio caricato: centro del riquadro
      if (this.poseState !== 'failed') return null;
      if (px < b.x + b.w * 0.25 || px > b.x + b.w * 0.75 || py < b.y || py > b.y + b.h) return null;
      return { head: py < b.y + b.h * 0.12 };
    }
    // zona ammessa: il riquadro della persona; lo scheletro può allargarla solo se il corpo intero
    // è stato visto bene (non da vicinissimo, dove il modello tende a inventare)
    const G = this.cam.geom();
    const inB = (q, m) => px > q.x - q.w * m && px < q.x + q.w * (1 + m) && py > q.y - q.h * m && py < q.y + q.h * (1 + m);
    if (!inB(b, 0.06) && !(P.fits && b.h < G.H * 0.6 && inB(P.bb, 0.02))) return null;
    const { lm, fr, mask } = P;
    const T = fr.T;
    const pt = { x: px, y: py };
    // tolleranza piccolissima: un paio di pixel, per i bordi sfumati della sagoma
    const slack = Math.max(1.5, T * 0.02 * tol);
    let on = false;
    if (mask) {
      on = onMask(P, px, py, slack);
    } else {
      // niente sagoma (raro): scheletro sottile, solo i punti che il modello vede bene
      const ok = i => lm[i].v > 0.75;
      if (ok(SH_L) && ok(SH_R) && ok(HIP_L) && ok(HIP_R) && segDist(pt, fr.S, fr.Hp) < Math.max(fr.sw * 0.4, T * 0.2)) on = true;
      else for (const [i, j, r] of BONES) if (ok(i) && ok(j) && segDist(pt, lm[i], lm[j]) < T * r * 0.45) { on = true; break; }
      if (!on && ok(EAR_L) && ok(EAR_R) && dist(pt, fr.head) < fr.head.r * 0.8) on = true;
    }
    if (!on) return null;
    // testa: dentro la sagoma e nel cerchio della testa
    return { head: dist(pt, fr.head) < fr.head.r * 1.05 };
  }

  // Colore dei vestiti sul busto (per capire chi è tra più avversari)
  torsoColors(tr, g) {
    const P = tr.pose;
    const pts = [];
    if (P) {
      const { S, Hp, T } = P.fr;
      const ax = Hp.x - S.x, ay = Hp.y - S.y;
      const nx = -ay / (T || 1), ny = ax / (T || 1);
      for (const [f, o] of [[0.55, 0], [0.4, 0.22], [0.4, -0.22], [0.75, 0]]) pts.push({ x: S.x + ax * f + nx * T * o, y: S.y + ay * f + ny * T * o, r: T * 0.09 });
    } else {
      const b = tr.box;
      pts.push({ x: b.x + b.w / 2, y: b.y + b.h * 0.35, r: b.w * 0.1 });
    }
    return pts.map(p => {
      const v = this.cam.toVideo(p.x, p.y, g);
      return this.sample(v.x, v.y, Math.max(3, p.r / g.k)).lab;
    });
  }

  // Solo per le prove (?debug=1): scheletri, verde = telefono in mano
  drawDebug(ctx) {
    const now = performance.now();
    for (const tr of this.tracks) {
      const pl = now - tr.phoneAt < PHONE_GRACE;
      ctx.strokeStyle = pl ? 'rgba(47,217,143,.9)' : 'rgba(255,255,255,.5)';
      ctx.lineWidth = 2;
      if (!tr.pose) { const b = tr.box; ctx.strokeRect(b.x, b.y, b.w, b.h); continue; }
      const { lm, fr } = tr.pose;
      ctx.beginPath();
      for (const [i, j] of [[SH_L, SH_R], [HIP_L, HIP_R], [SH_L, HIP_L], [SH_R, HIP_R], ...BONES]) { ctx.moveTo(lm[i].x, lm[i].y); ctx.lineTo(lm[j].x, lm[j].y); }
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(fr.head.x, fr.head.y, fr.head.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = pl ? '#2fd98f' : '#ff6b81';
      for (const i of [WR_L, WR_R]) { ctx.beginPath(); ctx.arc(lm[i].x, lm[i].y, 5, 0, Math.PI * 2); ctx.fill(); }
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
    if (this.mode === 'sagoma') {
      if (this.personState !== 'ready' || this.loading) return null;
      // al momento dello sparo guardo di nuovo: le persone si muovono
      if (now - this.personsAt > 70) this.scanPersons(now);
      const cands = this.tracks
        .filter(tr => now - tr.seenAt < 260 && (this.poseState === 'ready' || tr.score >= 0.35))
        .filter(tr => [tr.box, tr.pose && now - tr.pose.at < 450 ? tr.pose.bb : null].some(b => b && px > b.x - b.w * 0.12 && px < b.x + b.w * 1.12 && py > b.y - b.h * 0.05 && py < b.y + b.h * 1.03))
        .sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h);
      for (const tr of cands) {
        if (this.poseState === 'ready' && now - tr.poseAt > 60) this.poseTrack(tr, now);
        // appena comparso: guardo un'altra volta per decidere se ha il telefono in mano
        if (this.poseState === 'ready' && tr.pose && tr.hist.length < 2) this.poseTrack(tr, now + 1);
        if (!tr.pose && !this.solid(tr)) continue;
        const h = this.bodyHit(tr, px, py, tol);
        if (!h) continue;
        // se lo scheletro non si può calcolare (modello non caricato), non posso controllare il telefono
        const player = this.poseState === 'failed' || now - tr.phoneAt < PHONE_GRACE;
        return { pid: null, track: tr.id, head: h.head, player, r: (tr.box.h / g.H) * 0.4, labs: this.torsoColors(tr, g) };
      }
      return null;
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
