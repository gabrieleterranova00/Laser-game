// Motore della "sagoma": trova le persone nell'immagine, il loro scheletro e la sagoma esatta
// (solo i pixel del corpo che si vedono), e dice se un colpo prende il corpo.
// Gira in un thread a parte (sagoma-worker.js), così il gioco resta fluido mentre calcola;
// se il telefono non lo permette, gira nel thread principale (detect.js).
// Non usa mai "document": le tele (canvas) le crea la funzione opts.canvas(w, h).

// quanto resta "giocatore" una persona dopo l'ultima volta che l'ho vista col telefono in mano
export const PHONE_GRACE = 1500;
// Chi è stato riconosciuto come giocatore resta giocatore finché lo seguo senza perderlo e ha
// gli stessi vestiti (anche se abbassa il telefono per un attimo, si gira o corre)
export const PLAYER_KEEP = 12000;
// se il telefono di chi gioca gira più di così tra un controllo e l'altro, la scena è cambiata:
// le persone che vedo adesso le ricontrollo da capo (non "ereditano" il telefono di chi c'era prima)
const TURN_RESET = 20;
const CROP = 256;
const SEG_THR = +(typeof location !== 'undefined' && new URLSearchParams(location.search).get('segthr')) || 0.7;
const SCAN_MS = 120; // ogni quanto cerco le persone
const POSE_MS = 100; // ogni quanto aggiorno lo scheletro di ognuno

const mpCache = new Map();
// module = true nel thread a parte (lì il codice di MediaPipe si carica come modulo)
export function mpLoad(base, module = false) {
  const key = base + (module ? '#m' : '');
  let p = mpCache.get(key);
  if (!p) {
    p = (async () => {
      const mp = await import(`${base}/vision_bundle.mjs`);
      const fs = await mp.FilesetResolver.forVisionTasks(`${base}/wasm`, module);
      return { mp, fs };
    })();
    p.catch(() => mpCache.delete(key));
    mpCache.set(key, p);
  }
  return p;
}

// ---------------------------------------------------------------- colori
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

// Stessi vestiti? Colori del busto presi nello stesso modo (4 punti, o 1 senza scheletro)
export function sameLook(a, b) {
  if (!a || !b || !a.length || !b.length) return false;
  if (a.length !== b.length) {
    const avg = l => [0, 1, 2].map(i => l.reduce((s, c) => s + c[i], 0) / l.length);
    return colorDist(avg(a), avg(b)) < 24;
  }
  let ok = 0;
  for (let i = 0; i < a.length; i++) if (colorDist(a[i], b[i]) < 24) ok++;
  return ok * 2 >= a.length + 1;
}

export function chroma(lab) {
  return Math.hypot(lab[1], lab[2]);
}

export const median = arr => {
  arr.sort((x, y) => x - y);
  return arr[arr.length >> 1];
};

// colore mediano di un cerchio dell'immagine (coordinate del video)
export function sampleColor(sctx, src, vw, cx, cy, rad) {
  const n = 24;
  const sk = (src.videoWidth || src.width || vw) / vw;
  sctx.clearRect(0, 0, n, n);
  sctx.drawImage(src, (cx - rad) * sk, (cy - rad) * sk, rad * 2 * sk, rad * 2 * sk, 0, 0, n, n);
  const d = sctx.getImageData(0, 0, n, n).data;
  const R = [], G = [], B = [];
  for (let i = 0; i < d.length; i += 4) {
    const x = (i >> 2) % n - n / 2 + 0.5, y = Math.floor((i >> 2) / n) - n / 2 + 0.5;
    if (x * x + y * y > (n / 2) * (n / 2)) continue;
    R.push(d[i]); G.push(d[i + 1]); B.push(d[i + 2]);
  }
  const r = median(R), g = median(G), b = median(B);
  return { lab: rgbToLab(r, g, b), hex: '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('') };
}

// punto dello schermo di gioco → punto del video (come Camera.toVideo, ma senza la fotocamera)
export function toVideo(sx, sy, g) {
  const a = sx - g.W / 2, b = sy - g.H / 2;
  let dx = a, dy = b;
  if (g.rot === 90) { dx = -b; dy = a; }
  if (g.rot === -90) { dx = b; dy = -a; }
  return { x: g.vw / 2 + dx / g.k, y: g.vh / 2 + dy / g.k };
}

// ---------------------------------------------------------------- corpo
// punti del corpo (MediaPipe Pose)
const NOSE = 0, EAR_L = 7, EAR_R = 8, SH_L = 11, SH_R = 12, EL_L = 13, EL_R = 14, WR_L = 15, WR_R = 16;
const HIP_L = 23, HIP_R = 24, KN_L = 25, KN_R = 26, AN_L = 27, AN_R = 28;
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
// spessore (raggio) di braccia e gambe in frazioni della lunghezza del busto
const LIMBS = [
  [11, 13, 0.11], [13, 15, 0.09], [12, 14, 0.11], [14, 16, 0.09],
  [23, 25, 0.16], [25, 27, 0.12], [24, 26, 0.16], [26, 28, 0.12],
];
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function segDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

// Il punto pt è sul corpo ricostruito dallo scheletro? (quando la sagoma non c'è)
function skeletonBody(lm, fr, pt, slack) {
  const ok = i => lm[i].v > 0.5;
  const T = fr.T;
  // busto: quadrilatero spalle-fianchi, un po' più largo delle ossa
  if ([11, 12, 23, 24].every(ok)) {
    const q = [lm[11], lm[12], lm[24], lm[23]];
    const c = { x: (q[0].x + q[1].x + q[2].x + q[3].x) / 4, y: (q[0].y + q[1].y + q[2].y + q[3].y) / 4 };
    const poly = q.map(p => ({ x: c.x + (p.x - c.x) * 1.18, y: c.y + (p.y - c.y) * 1.08 }));
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < (b.x - a.x) * (pt.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    if (inside) return true;
  }
  for (const [i, j, r] of LIMBS) if (ok(i) && ok(j) && segDist(pt, lm[i], lm[j]) < T * r + slack) return true;
  // mani
  for (const w of [15, 16]) if (ok(w) && dist(pt, lm[w]) < T * 0.09 + slack) return true;
  // testa e collo
  if (ok(0) && dist(pt, fr.head) < fr.head.r + slack) return true;
  if (ok(0) && ok(11) && ok(12) && segDist(pt, fr.head, fr.S) < T * 0.1 + slack) return true;
  return false;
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

// La sagoma dal modello: 1 = corpo, 0 = sfondo. Con la scheda grafica certi telefoni non la
// restituiscono (errore o tutta vuota): allora null.
function readMask(mk, thr = 0.5) {
  let data = null;
  try {
    const f = mk.getAsFloat32Array();
    data = new Uint8Array(f.length);
    for (let i = 0; i < f.length; i++) data[i] = f[i] > thr ? 1 : 0;
  } catch (e) { data = null; }
  const count = d => { let n = 0; for (let i = 0; i < d.length; i += 7) n += d[i]; return n; };
  if (!data || count(data) < 8) {
    try {
      const u = mk.getAsUint8Array();
      data = new Uint8Array(u.length);
      for (let i = 0; i < u.length; i++) data[i] = u[i] > thr * 255 ? 1 : 0;
    } catch (e) { data = null; }
  }
  if (!data || count(data) < 8) return null;
  return { w: mk.width, h: mk.height, data };
}

// La sagoma sta dove lo scheletro vede bene il corpo (spalle, fianchi, busto, naso)? E non è
// tutta piena?
export function maskAgrees(P, lm, fr) {
  const m = P.mask;
  let fill = 0, n = 0;
  for (let i = 0; i < m.data.length; i += 13) { fill += m.data[i]; n++; }
  if (fill > n * 0.9) return false;
  const pts = [0, SH_L, SH_R, HIP_L, HIP_R].filter(i => lm[i].v > 0.7).map(i => lm[i]);
  if ([SH_L, SH_R, HIP_L, HIP_R].every(i => lm[i].v > 0.7)) pts.push(mid(fr.S, fr.Hp));
  if (pts.length < 3) return true;
  const r = fr.T * 0.06;
  return pts.filter(p => onMask(P, p.x, p.y, r)).length >= pts.length * 0.4;
}

// Tutte e due le mani si vedono sulla sagoma (non sono nascoste da qualcosa)?
export function handsSeen(P) {
  if (!P.mask) return true;
  const { lm, fr } = P;
  const hand = (w, p, i, t) => ({ x: (lm[w].x + lm[p].x + lm[i].x + lm[t].x) / 4, y: (lm[w].y + lm[p].y + lm[i].y + lm[t].y) / 4 });
  const r = fr.T * 0.04;
  if (![hand(15, 17, 19, 21), hand(16, 18, 20, 22)].every(h => onMask(P, h.x, h.y, r))) return false;
  // e anche gli avambracci (gomito, metà, polso): se sono coperti, le mani sono immaginate
  return [[EL_L, WR_L], [EL_R, WR_R]].every(([e, w]) => [0, 0.5, 1].every(t => onMask(P, lm[e].x + (lm[w].x - lm[e].x) * t, lm[e].y + (lm[w].y - lm[e].y) * t, r)));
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
// Si vede chiaramente che NON tiene un telefono: braccia e polsi ben visibili e mani lontane tra
// loro, oppure braccia giù lungo i fianchi, oppure braccia conserte. (Mani vicine davanti al corpo,
// anche in basso, non bastano a dire di no: potrebbe tenerlo lì.)
export function clearlyNoPhone(lm, f = bodyFrame(lm)) {
  const { S, T } = f;
  const a = lm[WR_L], b = lm[WR_R], ea = lm[EL_L], eb = lm[EL_R];
  if (![a, b, ea, eb].every(p => p.v > 0.6)) return false;
  const apart = dist(a, b) > T * 0.85;
  const hanging = [[a, ea], [b, eb]].every(([w, e]) => (w.y - S.y) / T > 0.8 && w.y > e.y + T * 0.2);
  const shx = lm[SH_L].x - lm[SH_R].x;
  const crossed = Math.abs(shx) > T * 0.3 && (a.x - b.x) * shx < 0 && Math.abs(a.x - b.x) > T * 0.22;
  return apart || hanging || crossed;
}

export function holdsPhone(lm, f = bodyFrame(lm)) {
  const { S, T } = f;
  const a = lm[WR_L], b = lm[WR_R];
  const ea = lm[EL_L], eb = lm[EL_R];
  const W = mid(a, b);
  // le due mani vicine (tengono lo stesso telefono): centro della mano = polso + dita
  const hand = (w, p, i, t) => ({ x: (lm[w].x + lm[p].x + lm[i].x + lm[t].x) / 4, y: (lm[w].y + lm[p].y + lm[i].y + lm[t].y) / 4 });
  const together = dist(a, b) < T * 0.62 && dist(hand(15, 17, 19, 21), hand(16, 18, 20, 22)) < T * 0.56;
  // all'altezza del petto o più su (mani giunte in vita o braccia giù non valgono)
  const rel = (W.y - S.y) / T; // 0 = spalle, 1 = bacino
  const relNose = (W.y - lm[NOSE].y) / T;
  const raised = rel < 0.42 && relNose > -0.6;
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

// ---------------------------------------------------------------- motore
// opts: { canvas(w, h), base, personModel, poseModel, poseLite, segModel, first: 'GPU' | 'CPU', module }
export class SagomaEngine {
  constructor(opts) {
    this.o = opts;
    this.pcan = opts.canvas(16, 16);
    this.pctx = this.pcan.getContext('2d');
    this.ccan = opts.canvas(CROP, CROP);
    this.cctx = this.ccan.getContext('2d');
    this.small = opts.canvas(24, 24);
    this.sctx = this.small.getContext('2d', { willReadFrequently: true });
    this.personModel = null;
    this.personState = 'off';
    this.poseModel = null;
    this.poseState = 'off';
    this.segModel = null;
    this.segState = 'off';
    this.delegate = null;
    this.maskFails = 0;
    this.tracks = [];
    this.trackN = 0;
    this.persons = [];
    this.phones = [];
    this.personsAt = 0;
    this.lastTs = 0;
    this.src = null;
    this.g = null;
    this.onState = null;
  }

  get loading() {
    const a = this.personState, b = this.poseState;
    return a === 'off' || a === 'loading' || b === 'off' || b === 'loading';
  }

  setState(k, v) {
    this[k] = v;
    if (this.onState) this.onState();
  }

  load() {
    return Promise.all([this.loadPerson(), this.loadPose(), this.loadSeg()]);
  }

  reset() {
    this.tracks = [];
    this.persons = [];
    this.phones = [];
    this.personsAt = 0;
  }

  async loadPerson() {
    if (this.personState !== 'off') return;
    this.setState('personState', 'loading');
    try {
      const { mp, fs } = await mpLoad(this.o.base, this.o.module);
      const opts = d => ({
        baseOptions: { modelAssetPath: this.o.personModel, delegate: d },
        runningMode: 'VIDEO',
        scoreThreshold: 0.22,
        maxResults: 10,
        // anche i telefoni: chi gioca ne tiene uno in orizzontale davanti a sé
        categoryAllowlist: ['person', 'cell phone'],
      });
      try {
        this.personModel = await mp.ObjectDetector.createFromOptions(fs, opts(this.o.first));
      } catch (e) {
        if (this.o.first === 'CPU') throw e;
        this.personModel = await mp.ObjectDetector.createFromOptions(fs, opts('CPU'));
      }
      this.setState('personState', 'ready');
    } catch (e) {
      console.warn('person model', e);
      this.setState('personState', 'failed');
    }
  }

  async loadPose() {
    if (this.poseState !== 'off') return;
    this.setState('poseState', 'loading');
    try {
      const { mp, fs } = await mpLoad(this.o.base, this.o.module);
      const opts = (d, path) => this.poseOpts(d, path);
      try {
        this.poseModel = await mp.PoseLandmarker.createFromOptions(fs, opts(this.o.first, this.o.poseModel));
        this.delegate = this.o.first;
      } catch (e) {
        if (this.o.first === 'CPU') throw e;
        // senza scheda grafica il modello grande è lento: uso quello leggero
        this.poseModel = await mp.PoseLandmarker.createFromOptions(fs, opts('CPU', this.o.poseLite || this.o.poseModel));
        this.delegate = 'CPU';
      }
      this.setState('poseState', 'ready');
    } catch (e) {
      console.warn('pose model', e);
      this.setState('poseState', 'failed');
    }
  }

  // Segmentatore di persone (piccolo e veloce): la sagoma quando lo scheletro non si trova, per
  // esempio da vicino con la testa fuori dall'inquadratura o mentre ci si muove veloce.
  // Facoltativo: se non si carica resta tutto come prima.
  async loadSeg() {
    if (this.segState !== 'off' || !this.o.segModel) return;
    this.segState = 'loading';
    try {
      const { mp, fs } = await mpLoad(this.o.base, this.o.module);
      this.segModel = await mp.ImageSegmenter.createFromOptions(fs, {
        baseOptions: { modelAssetPath: this.o.segModel, delegate: 'CPU' },
        runningMode: 'IMAGE',
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      });
      this.segState = 'ready';
    } catch (e) {
      console.warn('seg model', e);
      this.segState = 'failed';
    }
  }

  poseOpts(d, path) {
    return {
      baseOptions: { modelAssetPath: path, delegate: d },
      runningMode: 'IMAGE',
      numPoses: 2,
      minPoseDetectionConfidence: 0.3,
      minPosePresenceConfidence: 0.3,
      outputSegmentationMasks: true,
    };
  }

  // Il modello della posa passa al processore (la sagoma lì arriva sempre). Intanto resta quello di
  // prima, così il gioco non si ferma.
  async poseToCPU() {
    if (this.toCPU) return;
    this.toCPU = true;
    try {
      const { mp, fs } = await mpLoad(this.o.base, this.o.module);
      const m = await mp.PoseLandmarker.createFromOptions(fs, this.poseOpts('CPU', this.o.poseModel));
      const old = this.poseModel;
      this.poseModel = m;
      this.delegate = 'CPU';
      this.maskFails = 0;
      try { old.close(); } catch (e) {}
      this.setState('poseState', 'ready');
    } catch (e) {
      console.warn('pose cpu', e);
    }
  }

  // Un fotogramma: cerca le persone (ogni tanto) e aggiorna lo scheletro di chi è più indietro.
  // max = quanti calcoli al massimo (nel thread principale 1, così il gioco non si blocca).
  frame(src, g, now, max = 2) {
    this.src = src;
    this.g = g;
    let n = 0;
    if (this.personState !== 'ready') return 0;
    if (now - this.personsAt > SCAN_MS) { this.scanPersons(now); n++; }
    if (this.poseState !== 'ready') return n;
    while (n < max) {
      let t = null;
      for (const tr of this.tracks) if (now - tr.poseAt > POSE_MS && now - tr.seenAt < 300 && (!t || tr.poseAt < t.poseAt)) t = tr;
      if (!t) break;
      this.poseTrack(t, now);
      n++;
    }
    return n;
  }

  // Trova le persone nell'immagine (riquadri in coordinate dello schermo di gioco).
  scanPersons(now) {
    // il modello vede l'immagine dritta, come la vedi tu sullo schermo (anche se il gioco è girato)
    const g = this.g;
    const sc = Math.min(1, 512 / Math.max(g.W, g.H));
    const cw = Math.round(g.W * sc), ch = Math.round(g.H * sc);
    if (this.pcan.width !== cw || this.pcan.height !== ch) { this.pcan.width = cw; this.pcan.height = ch; }
    const c = this.pctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.translate(cw / 2, ch / 2);
    c.rotate(-g.rot * Math.PI / 180);
    c.scale(g.k * sc, g.k * sc);
    c.drawImage(this.src, -g.vw / 2, -g.vh / 2, g.vw, g.vh);
    const ts = Math.max(now, this.lastTs + 1);
    this.lastTs = ts;
    try {
      const res = this.personModel.detectForVideo(this.pcan, ts);
      const all = (res.detections || []).map(d => ({
        x: d.boundingBox.originX / sc, y: d.boundingBox.originY / sc, w: d.boundingBox.width / sc, h: d.boundingBox.height / sc,
        s: d.categories && d.categories[0] ? d.categories[0].score : 1,
        c: d.categories && d.categories[0] ? d.categories[0].categoryName : 'person',
      }));
      this.persons = all.filter(d => d.c !== 'cell phone');
      this.phones = all.filter(d => d.c === 'cell phone' && d.s >= 0.18);
    } catch (e) { this.persons = []; this.phones = []; }
    this.personsAt = now;
    this.matchTracks(now);
  }

  // Segue le persone da un fotogramma all'altro, per ricordare chi aveva il telefono in mano.
  // Mai scambiare due persone: se il telefono di chi gioca è girato di colpo, o il riquadro ha
  // cambiato grandezza di molto (uno lontano e poi uno vicinissimo), è un'altra persona.
  matchTracks(now) {
    const g = this.g;
    const turn = g.turn || 0, k = g.k || 1;
    const used = new Set();
    for (const b of [...this.persons].sort((x, y) => y.s - x.s)) {
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      let best = null, bd = Infinity;
      for (const tr of this.tracks) {
        if (used.has(tr)) continue;
        if (turn - tr.turnAt > TURN_RESET) continue;
        const o = tr.box;
        // grandezza in pixel della fotocamera (mirando l'immagine si ingrandisce, la persona no)
        const area = (b.w * b.h) / (k * k), oArea = (o.w * o.h) / (tr.k * tr.k);
        if (area > oArea * 3 || area < oArea / 3) continue;
        const d = Math.hypot(o.x + o.w / 2 - cx, o.y + o.h / 2 - cy) / Math.max(b.w, b.h, o.w, o.h);
        if (d < 0.6 && d < bd) { bd = d; best = tr; }
      }
      if (best) {
        best.box = b;
        best.seenAt = now;
        best.turnAt = turn;
        best.k = k;
        best.score = Math.max(b.s, best.score * 0.8);
        used.add(best);
      } else {
        const tr = { id: ++this.trackN, box: b, seenAt: now, turnAt: turn, k, poseAt: 0, pose: null, phoneAt: -1e9, score: b.s, noPose: 0, hist: [], phoneSeen: [], look: null, lookAt: -1e9, neg: 0, negAt: -1e9 };
        this.tracks.push(tr);
        used.add(tr);
      }
    }
    this.tracks = this.tracks.filter(tr => now - tr.seenAt < 800 && turn - tr.turnAt <= TURN_RESET);
    // telefoni in mano: in orizzontale, nella parte alta del corpo, verso il centro
    for (const tr of this.tracks) {
      if (tr.seenAt !== now) continue;
      const ph = this.phoneOf(tr);
      if (!ph) continue;
      tr.phoneSeen = [...tr.phoneSeen.filter(t => now - t < 700), now];
      // visto due volte di fila (anche se lo scheletro non si trova, es. il telefono copre la faccia)
      if (tr.phoneSeen.length >= 2) {
        tr.neg = 0;
        tr.phoneAt = now;
        if (tr.pose && now - tr.pose.at < 400) { tr.look = this.torsoColors(tr); tr.lookAt = now; }
      }
    }
  }

  // Il telefono che questa persona tiene davanti a sé (in orizzontale), se lo vedo
  phoneOf(tr) {
    const b = tr.box, P = tr.pose && this.personsAt - tr.pose.at < 400 ? tr.pose : null;
    for (const p of this.phones || []) {
      if (p.w < p.h * 1.1 || p.w > b.w * 0.7) continue;
      const px = p.x + p.w / 2, py = p.y + p.h / 2;
      if (px < b.x + b.w * 0.12 || px > b.x + b.w * 0.88 || py < b.y || py > b.y + b.h * 0.62) continue;
      if (P) {
        // con lo scheletro: davanti al viso o al petto, o vicino alle mani
        const { S, T, head } = P.fr, lm = P.lm;
        const W = { x: (lm[15].x + lm[16].x) / 2, y: (lm[15].y + lm[16].y) / 2 };
        const nearHands = Math.hypot(px - W.x, py - W.y) < T * 0.7;
        const front = Math.abs(px - S.x) < T * 0.75 && py > head.y - head.r * 1.2 && py < S.y + T * 0.55;
        if (!nearHands && !front) continue;
      }
      return p;
    }
    return null;
  }

  // Una persona "vera": riquadro sicuro, oppure confermata dallo scheletro
  solid(tr) {
    return !!tr.pose || (tr.score >= 0.4 && !this.dupOf(tr));
  }

  // lo stesso corpo trovato due volte (es. un riquadro solo sulla testa): tengo quello con lo scheletro
  dupOf(tr) {
    const b = tr.box, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const inside = q => cx > q.x && cx < q.x + q.w && cy > q.y && cy < q.y + q.h && q.w * q.h > b.w * b.h;
    return this.tracks.some(o => o !== tr && o.pose && (inside(o.box) || inside(o.pose.bb)));
  }

  // Quanta parte del riquadro b copre la sagoma sg (0..1)
  segCover(sg, b) {
    let on = 0, n = 0;
    for (let i = 1; i < 10; i++) for (let j = 1; j < 10; j++) {
      n++;
      if (onMask(sg, b.x + b.w * i / 10, b.y + b.h * j / 10, 0)) on++;
    }
    return on / n;
  }

  // Scheletro e sagoma di una persona: ritaglio la sua zona alla risoluzione piena della fotocamera.
  poseTrack(tr, now) {
    tr.poseAt = now;
    tr.seg = null;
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
      // niente scheletro (da vicino, testa fuori, mosso): la sagoma la dà il segmentatore, ma solo
      // per una persona trovata con sicurezza e non già coperta da un'altra con lo scheletro; e la
      // sagoma deve riempire una buona parte del riquadro (un manifesto o un riflesso no)
      if (tr.score >= 0.4 && !this.dupOf(tr)) {
        const sg = this.segIn(boxRoi, now, tr);
        if (sg && this.segCover(sg, b) >= 0.2) tr.seg = sg;
      }
      // sempre gli stessi vestiti di quando giocava?
      if (tr.look && now - tr.phoneAt < PLAYER_KEEP && sameLook(tr.look, this.torsoColors(tr))) tr.lookAt = now;
      return;
    }
    tr.noPose = 0;
    // scheletro sì ma sagoma no (la scheda grafica non l'ha data): la chiedo al segmentatore, nello
    // stesso ritaglio, e la tengo se combacia con lo scheletro
    if (!P.mask && this.segState === 'ready') {
      const sg = this.segIn({ cx: P.x0 + P.side / 2, cy: P.y0 + P.side / 2, side: P.side }, now, tr);
      if (sg && maskAgrees(sg, P.lm, P.fr)) P.mask = sg.mask;
    }
    // stessa persona? Il busto non può raddoppiare o dimezzarsi da un controllo all'altro
    const prev = tr.pose && now - tr.pose.at < 700 ? tr.pose : null;
    if (prev) {
      const r = (P.fr.T / (this.g.k || 1)) / (prev.fr.T / (prev.k || 1));
      if (r > 1.9 || r < 0.52) { tr.hist = []; tr.phoneAt = -1e9; tr.phoneSeen = []; tr.look = null; tr.lookAt = -1e9; tr.neg = 0; }
    }
    P.k = this.g.k || 1;
    tr.pose = P;
    // giocatore solo se lo vedo col telefono in mano in almeno 2 delle ultime 4 volte
    // (un gesto veloce, come indicare, non basta)
    // le mani devono vedersi davvero sulla sagoma: se sono dietro un muro o un divano il modello
    // le immagina, e non posso dire che tiene il telefono
    // oppure il telefono stesso, visto adesso davanti a lui
    const phoneNow = tr.phoneSeen.length && now - tr.phoneSeen[tr.phoneSeen.length - 1] < 300 && !!this.phoneOf(tr);
    tr.hist = [...(tr.hist || []).slice(-3), (holdsPhone(P.lm, P.fr) && handsSeen(P)) || phoneNow];
    if (tr.hist.filter(Boolean).length >= 2) tr.phoneAt = now;
    // quante volte di fila (in fotogrammi diversi) si vede chiaramente che non ha il telefono
    if (tr.hist[tr.hist.length - 1]) tr.neg = 0;
    else if (!phoneNow && clearlyNoPhone(P.lm, P.fr) && handsSeen(P) && now - tr.negAt > 60) { tr.neg++; tr.negAt = now; }
    // i vestiti di quando l'ho visto col telefono in mano (proprio adesso, non per i controlli di
    // prima); poi controllo che siano sempre quelli
    if (now - tr.phoneAt < PLAYER_KEEP) {
      const look = this.torsoColors(tr);
      if (tr.phoneAt === now && tr.hist[tr.hist.length - 1]) { tr.look = look; tr.lookAt = now; }
      else if (sameLook(tr.look, look)) tr.lookAt = now;
    }
    // un'altra traccia con la stessa testa è la stessa persona: resta quella col riquadro più grande
    const twin = this.tracks.find(o => o !== tr && o.pose && dist(o.pose.fr.head, P.fr.head) < Math.max(P.fr.head.r, o.pose.fr.head.r) * 1.2);
    if (twin) {
      const keep = twin.box.w * twin.box.h > b.w * b.h ? twin : tr;
      const drop = keep === tr ? twin : tr;
      if (drop.phoneAt > keep.phoneAt) { keep.look = drop.look; keep.lookAt = drop.lookAt; }
      keep.phoneAt = Math.max(keep.phoneAt, drop.phoneAt);
      keep.phoneSeen = [...new Set([...keep.phoneSeen, ...drop.phoneSeen])].sort((x, y) => x - y);
      if (keep === twin) twin.hist = tr.hist;
      if (keep === twin) { twin.pose = P; twin.poseAt = now; }
      this.tracks = this.tracks.filter(o => o !== drop);
    }
  }

  // sagoma come immagine nera (trasparente fuori dal corpo), per coprire una persona nel ritaglio
  maskCanvas(m) {
    if (m.cv) return m.cv;
    const cv = this.o.canvas(m.w, m.h);
    const x = cv.getContext('2d');
    const id = x.createImageData(m.w, m.h);
    for (let i = 0; i < m.data.length; i++) id.data[i * 4 + 3] = m.data[i] ? 255 : 0;
    x.putImageData(id, 0, 0);
    // un filo più grande, per non lasciare i bordi
    x.filter = 'blur(2px)';
    x.drawImage(cv, 0, 0);
    m.cv = cv;
    return cv;
  }

  // Scheletro e sagoma nella zona quadrata roi (coordinate dello schermo), alla risoluzione piena.
  // Se nel ritaglio ci sono due persone, prendo quella con la testa più vicina a want.
  // Le altre persone già riconosciute le copro di nero, così il modello non confonde i vicini.
  // Ritaglio quadrato (roi) dell'immagine alla risoluzione piena della fotocamera, con le altre
  // persone già trovate coperte di nero
  drawCrop(roi, now, tr) {
    const g = this.g;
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
    c.drawImage(this.src, -g.vw / 2, -g.vh / 2, g.vw, g.vh);
    c.setTransform(1, 0, 0, 1, 0, 0);
    for (const o of this.tracks) {
      const q = o.pose;
      if (o === tr || !q || !q.mask || now - q.at > 500) continue;
      if (q.x0 > x0 + side || q.x0 + q.side < x0 || q.y0 > y0 + side || q.y0 + q.side < y0) continue;
      c.drawImage(this.maskCanvas(q.mask), (q.x0 - x0) * s2, (q.y0 - y0) * s2, q.side * s2, q.side * s2);
    }
    return { x0, y0, side };
  }

  // La sagoma dal segmentatore nel ritaglio roi: { mask, x0, y0, side, at } o null
  segIn(roi, now, tr) {
    if (this.segState !== 'ready') return null;
    const { x0, y0, side } = this.drawCrop(roi, now, tr);
    let res = null;
    try {
      res = this.segModel.segment(this.ccan);
      const mk = res.confidenceMasks && res.confidenceMasks[0];
      // soglia alta: con il mosso il segmentatore allarga un po' la sagoma sullo sfondo
      const mask = mk ? readMask(mk, SEG_THR) : null;
      if (!mask) return null;
      let fill = 0, n = 0;
      for (let i = 0; i < mask.data.length; i += 13) { fill += mask.data[i]; n++; }
      if (fill > n * 0.92) return null;
      return { mask, x0, y0, side, at: now };
    } catch (e) {
      return null;
    } finally {
      try { res && res.close && res.close(); } catch (e) {}
    }
  }

  poseIn(roi, now, want, tr) {
    const { x0, y0, side } = this.drawCrop(roi, now, tr);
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
      const mk = res.segmentationMasks && res.segmentationMasks[k];
      let mask = mk ? readMask(mk) : null;
      // una sagoma che non combacia con lo scheletro (capovolta, spostata, tutta piena) è sbagliata:
      // meglio il corpo ricostruito dallo scheletro che colpi nei punti sbagliati
      if (mask && !maskAgrees({ mask, x0, y0, side }, lm, fr)) mask = null;
      // senza sagoma i colpi si possono decidere solo sullo scheletro (meno preciso): se con la
      // scheda grafica la sagoma non arriva, passo il modello al processore, dove arriva sempre
      if (mask) this.maskFails = 0;
      else if (++this.maskFails >= 3 && this.delegate === 'GPU') this.poseToCPU();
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
    // sagoma dal segmentatore (lo scheletro non c'era): conta il corpo che si vede, senza la testa
    // (senza scheletro non so dov'è)
    const Sg = tr.seg;
    if (Sg && (!P || P.at < Sg.at)) {
      if (px < b.x - b.w * 0.06 || px > b.x + b.w * 1.06 || py < b.y - b.h * 0.06 || py > b.y + b.h * 1.06) return null;
      return onMask(Sg, px, py, Math.max(1.5, b.h * 0.006 * tol)) ? { head: false, seg: true } : null;
    }
    if (!P) {
      // solo se il modello della sagoma non si è proprio caricato: centro del riquadro
      if (this.poseState !== 'failed') return null;
      if (px < b.x + b.w * 0.25 || px > b.x + b.w * 0.75 || py < b.y || py > b.y + b.h) return null;
      return { head: py < b.y + b.h * 0.12 };
    }
    // zona ammessa: il riquadro della persona; lo scheletro può allargarla solo se il corpo intero
    // è stato visto bene (non da vicinissimo, dove il modello tende a inventare)
    const G = this.g;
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
      // niente sagoma (raro): la ricostruisco dallo scheletro con lo spessore vero di un corpo
      // (busto pieno tra spalle e fianchi, braccia e gambe come tubi), solo dove il modello vede bene
      on = skeletonBody(lm, fr, pt, slack);
    }
    if (!on) return null;
    // testa: dentro la sagoma e nel cerchio della testa
    return { head: dist(pt, fr.head) < fr.head.r * 1.05 };
  }

  // Colore dei vestiti sul busto (per capire chi è tra più avversari)
  torsoColors(tr) {
    const g = this.g;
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
      const v = toVideo(p.x, p.y, g);
      return sampleColor(this.sctx, this.src, g.vw, v.x, v.y, Math.max(3, p.r / g.k)).lab;
    });
  }

  // Chi colpisce un proiettile che arriva nel punto (px, py) dello schermo di gioco, nell'immagine src?
  shoot(src, g, px, py, tol, now) {
    this.src = src;
    this.g = g;
    this.diag = 'loading';
    if (this.personState !== 'ready' || this.loading) return null;
    // al momento dello sparo guardo di nuovo: le persone si muovono
    if (now - this.personsAt > 40) this.scanPersons(now);
    const ready = this.poseState === 'ready';
    const cands = this.tracks
      .filter(tr => now - tr.seenAt < 260 && (ready || tr.score >= 0.35))
      .filter(tr => [tr.box, tr.pose && now - tr.pose.at < 450 ? tr.pose.bb : null].some(b => b && px > b.x - b.w * 0.12 && px < b.x + b.w * 1.12 && py > b.y - b.h * 0.05 && py < b.y + b.h * 1.03))
      .sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h);
    // perché non è entrato (per la prova con la hitbox visibile)
    this.diag = cands.length ? 'noshape' : 'noperson';
    for (const tr of cands) {
      if (ready && now - tr.poseAt > 40) this.poseTrack(tr, now);
      // appena comparso: guardo un'altra volta per decidere se ha il telefono in mano
      if (ready && tr.pose && tr.hist.length < 2) this.poseTrack(tr, now + 1);
      if (!tr.pose && !tr.seg && !this.solid(tr)) continue;
      if (tr.pose || tr.seg) this.diag = 'outside';
      const h = this.bodyHit(tr, px, py, tol);
      if (!h) continue;
      this.diag = 'hit';
      // se lo scheletro non si può calcolare (modello non caricato), non posso controllare il telefono
      const player = this.poseState === 'failed' || this.isPlayer(tr, now);
      return { pid: null, track: tr.id, head: h.head, player, verdict: this.verdict(tr, now), r: (tr.box.h / g.H) * 0.4, labs: this.torsoColors(tr) };
    }
    return null;
  }

  // Giocatore: telefono in mano visto da poco, oppure riconosciuto prima e seguito da allora
  // senza perderlo, con gli stessi vestiti
  isPlayer(tr, now) {
    const since = now - tr.phoneAt;
    return since < PHONE_GRACE || (since < PLAYER_KEEP && now - tr.lookAt < 1200);
  }

  // 'yes' = giocatore, 'no' = si è visto bene (2 volte di fila) che non ha il telefono, 'unknown' =
  // non si può dire (braccia coperte, troppo vicino, appena comparso): il colpo vale, salvo smentita
  verdict(tr, now) {
    if (this.poseState === 'failed' || this.isPlayer(tr, now)) return 'yes';
    return tr.neg >= 2 ? 'no' : 'unknown';
  }

  // Dove entrano i colpi adesso (solo per la prova con "Hitbox" acceso): griglia sullo schermo di
  // gioco, 0 = niente, 1 corpo e 2 testa di chi non gioca, 3 corpo e 4 testa di un giocatore,
  // 5 corpo e 6 testa di chi è da verificare (il colpo vale salvo smentita)
  xray(now, step = 6) {
    const g = this.g;
    if (!g) return null;
    const cols = Math.ceil(g.W / step), rows = Math.ceil(g.H / step);
    const data = new Uint8Array(cols * rows);
    for (const tr of this.tracks) {
      if (now - tr.seenAt > 400) continue;
      const v = this.verdict(tr, now);
      const base = v === 'yes' ? 2 : v === 'no' ? 0 : 4;
      const bs = [tr.box, tr.pose ? tr.pose.bb : null].filter(Boolean);
      const x0 = Math.min(...bs.map(q => q.x - q.w * 0.12)), x1 = Math.max(...bs.map(q => q.x + q.w * 1.12));
      const y0 = Math.min(...bs.map(q => q.y - q.h * 0.06)), y1 = Math.max(...bs.map(q => q.y + q.h * 1.06));
      for (let r = Math.max(0, Math.floor(y0 / step)); r < Math.min(rows, Math.ceil(y1 / step)); r++) {
        for (let c = Math.max(0, Math.floor(x0 / step)); c < Math.min(cols, Math.ceil(x1 / step)); c++) {
          const i = r * cols + c;
          if (data[i]) continue;
          const h = this.bodyHit(tr, (c + 0.5) * step, (r + 0.5) * step, 1);
          if (h) data[i] = (h.head ? 2 : 1) + base;
        }
      }
    }
    return { step, cols, rows, data };
  }

  // Quello che serve fuori (disegno di prova, test): niente sagome, solo riquadri e scheletri
  snapshot(now) {
    return this.tracks.map(tr => ({
      id: tr.id,
      box: tr.box,
      score: tr.score,
      player: this.isPlayer(tr, now),
      verdict: this.verdict(tr, now),
      neg: tr.neg,
      pose: tr.pose ? { lm: tr.pose.lm, fr: tr.pose.fr, bb: tr.pose.bb, age: now - tr.pose.at, mask: !!tr.pose.mask } : null,
      seg: !!tr.seg,
    }));
  }
}
