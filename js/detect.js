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

import { SagomaEngine, mpLoad as mpLoadAt, rgbToLab, colorDist, chroma, median, sampleColor, bodyFrame, holdsPhone, PHONE_GRACE } from './sagoma.js?v=33';
import { lumaHalf, register as regImg, bodyWeights } from './register.js?v=33';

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
// Colpo immediato: le mappe dei colpi valgono al massimo per questo tempo dall'immagine da cui
// vengono; più vecchie il colpo aspetta il calcolo sull'immagine dello sparo
export const MAX_MAP_AGE_MS = +q.get('maxage') || 1200;
// ...e fino a questo tempo se si è misurato quanto si è spostata l'immagine nel frattempo
// (confronto delle miniature): lì il telefono che si muove non conta più, conta solo la persona
export const REG_MAX_AGE_MS = +q.get('regage') || 2500;
const NO_QUICK = q.has('noquick');
// ?noreg: senza il confronto delle miniature (come prima: tempo massimo corto, giroscopio)
const NO_REG = q.has('noreg');
// miniature larghe così (pixel)
const TW = 96;
// errore del confronto delle miniature (pixel della miniatura): poco se le due immagini combaciano
// bene (c vicino a 1), di più se combaciano meno
const regErr = c => 0.15 + 0.6 * Math.max(0, 1 - c);
// spostamento del riquadro di una persona tra due immagini (senza la soglia del tremolio), contando
// solo i lati non tagliati dal bordo dello schermo (W × H): il riquadro di chi esce in parte dallo
// schermo si accorcia, non si sposta. null se in una direzione sono tagliati tutti e due i lati
function rawShift(a, b, W, H) {
  const same = (p, q) => Math.abs(p - q) < Math.max(p, q) * 0.15;
  const cut = (lo, len, max) => { const e = Math.max(6, max * 0.015); return [lo <= e, lo + len >= max - e]; };
  const one = (a0, al, b0, bl, max, center) => {
    const [aL, aR] = cut(a0, al, max), [bL, bR] = cut(b0, bl, max);
    const lo = !aL && !bL, hi = !aR && !bR, dL = b0 - a0, dR = b0 + bl - a0 - al;
    if (lo && hi) return same(al, bl) ? (dL + dR) / 2 : center ? (Math.abs(dL) < Math.abs(dR) ? dL : dR) : dL;
    // tagliato da una parte: vale il lato intero, se il riquadro non è cambiato troppo
    if (Math.abs(bl - al) > Math.max(al, bl) * 0.3) return null;
    return lo ? dL : hi ? dR : null;
  };
  const dx = one(a.x, a.w, b.x, b.w, W, true), dy = one(a.y, a.h, b.y, b.h, H, false);
  return dx == null || dy == null ? null : { dx, dy };
}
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
    // mappe dei colpi dell'ultima immagine calcolata (colpo immediato)
    this.live = null;
    // le ultime immagini mandate al calcolo: ora di cattura, miniatura, zoom, giroscopio
    this.frames = [];
    // persone delle mappe: dove erano (per la velocità rispetto alla scena)
    this.trk = new Map();
    this.regCache = new Map();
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
      this.live = null;
      this.frames = [];
      this.trk.clear();
      this.regCache.clear();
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
      const w = new Worker(new URL('./sagoma-worker.js?v=33' + dq + (q.get('lag') ? '&lag=' + q.get('lag') : ''), import.meta.url), { type: 'module' });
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
    if (d.live && !(this.live && this.live.cap > d.live.cap)) this.setLive(d.live);
    const r = this.sgShots.get(d.id);
    if (r) { this.sgShots.delete(d.id); r(d); }
  }

  // manda un fotogramma al thread a parte (l'immagine passa senza copiarla)
  async sgPost(msg) {
    const g = this.cam.geom();
    // ora dell'immagine (le mappe dei colpi che tornano valgono per questo istante)
    msg.cap = performance.now();
    this.keepFrame(msg.cap, g);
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
      const g = this.cam.geom();
      // la miniatura della stessa immagine che il calcolo guarda (prima: dopo il video è già avanti)
      this.keepFrame(now, g);
      const n = this.eng.frame(this.cam.video, g, now, 1);
      if (!n) this.frames.pop();
      if (n) {
        this.mlMs = this.mlMs * 0.8 + (performance.now() - t0) * 0.2;
        this.setLive({ list: this.eng.liveMaps(now), cap: now, turn: g.turn || 0, rv: g.rv, k: g.k, rot: g.rot, at: performance.now() });
      }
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

  // ---- colpo immediato ----

  // Miniatura in bianco e nero di quello che si vede adesso sullo schermo (larga TW pixel), con lo
  // zoom k (per confrontarla con un'immagine presa con un altro zoom)
  thumbNow(g, k = g.k) {
    if (NO_REG || NO_QUICK) return null;
    const v = this.cam.video;
    if (!v || !v.videoWidth || !g.W || !g.H) return null;
    const w = TW * 2, s = w / g.W, h = Math.max(24, Math.round(g.H * s / 2) * 2);
    let c = this._tcan;
    if (!c) { c = this._tcan = document.createElement('canvas'); this._tctx = c.getContext('2d', { willReadFrequently: true }); }
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const x = this._tctx;
    try {
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.fillStyle = '#000';
      x.fillRect(0, 0, w, h);
      x.translate(w / 2, h / 2);
      x.rotate(-g.rot * Math.PI / 180);
      x.scale(k * s, k * s);
      x.drawImage(v, -g.vw / 2, -g.vh / 2, g.vw, g.vh);
      const T = lumaHalf(x.getImageData(0, 0, w, h).data, w, h);
      // s: pixel della miniatura per pixel dello schermo
      T.s = s / 2; T.k = k; T.rot = g.rot;
      return T;
    } catch (e) {
      return null;
    }
  }

  // ogni immagine mandata al calcolo: quando è stata presa, la sua miniatura, zoom e giroscopio
  keepFrame(cap, g) {
    this.frames.push({ cap, T: this.thumbNow(g), k: g.k, rot: g.rot, turn: g.turn || 0, rv: g.rv || null, W: g.W, H: g.H });
    if (this.frames.length > 24) this.frames.shift();
  }

  frameAt(cap) {
    if (cap == null) return null;
    for (let i = this.frames.length - 1; i >= 0; i--) if (Math.abs(this.frames[i].cap - cap) < 3) return this.frames[i];
    return null;
  }

  // quanto si è spostata la scena dalla miniatura A alla B (pixel dello schermo), senza contare dove
  // ci sono le persone (items: celle del corpo delle mappe, vedi bodyWeights): { dx, dy, c } o { fail }
  reg(A, B, items) {
    const W = bodyWeights(A, items, A.s);
    const r = regImg({ ...A, W }, B);
    return r.fail ? r : { dx: r.dx / A.s, dy: r.dy / A.s, c: r.c };
  }

  // tra due immagini mandate al calcolo (stesso zoom e verso)
  shiftBetween(A, B, items) {
    if (!A.T || !B.T || A.rot !== B.rot || Math.abs(A.k - B.k) > A.k * 0.01 || A.T.w !== B.T.w || A.T.h !== B.T.h) return null;
    const key = A.cap + '|' + B.cap;
    if (this.regCache.has(key)) return this.regCache.get(key);
    const r = this.reg(A.T, B.T, items);
    this.regCache.set(key, r);
    if (this.regCache.size > 64) this.regCache.delete(this.regCache.keys().next().value);
    return r;
  }

  // Quanto si muoveva l'immagine (il telefono) quando è stata presa F: confronto con l'immagine
  // mandata prima (pixel dello schermo al ms), o null se non si sa
  camVel(F, items) {
    if (F.vcamDone) return F.vcam;
    let P = null;
    for (let i = this.frames.length - 1; i >= 0; i--) { const q = this.frames[i]; if (q.cap < F.cap - 30 && q.T) { P = q; break; } }
    if (!P || F.cap - P.cap > 500) return null;
    const r = this.shiftBetween(P, F, items);
    if (!r) return null;
    F.vcamDone = true;
    F.vcam = r.fail ? null : { x: r.dx / (F.cap - P.cap), y: r.dy / (F.cap - P.cap), dt: F.cap - P.cap, c: r.c };
    return F.vcam;
  }

  // Nuove mappe dei colpi. Per ogni persona: quanto si muove rispetto alla scena (non rispetto allo
  // schermo: il telefono che si muove sposta tutto, e quello lo misura il confronto delle miniature).
  // Velocità dal riquadro di adesso e da quello di qualche immagine fa (fino a 0,7 s: così il
  // tremolio del rilevatore pesa poco), tolto lo spostamento della scena tra le due immagini
  setLive(L) {
    this.live = L;
    const now = performance.now();
    for (const m of L.list) {
      if (m.cap == null) m.cap = L.cap - (m.age || 0);
      if (m.boxCap == null) m.boxCap = L.cap - (m.seen || 0);
      const F = this.frameAt(m.boxCap);
      let o = this.trk.get(m.id);
      if (!o) { o = { obs: [], vr: null, vrAt: 0, at: now }; this.trk.set(m.id, o); }
      o.at = now;
      if (!F || o.obs.some(b => b.F === F)) continue;
      o.obs.push({ box: m.box, F });
      while (o.obs.length > 2 && F.cap - o.obs[0].F.cap > 700) o.obs.shift();
      if (o.obs.length > 8) o.obs.shift();
      const a = o.obs[0], dt = F.cap - a.F.cap;
      if (a.F === F || dt < 80 || dt > 1500) continue;
      // senza i corpi: com'erano adesso e, per questa persona, dov'era allora
      const pad = F.T ? 1.5 / F.T.s : 12;
      const S = this.shiftBetween(a.F, F, L.list.map(q => ({ m: q, pad, offs: q === m ? [{ dx: 0, dy: 0 }, { dx: a.box.x - m.box.x, dy: a.box.y - m.box.y }] : [{ dx: 0, dy: 0 }] })));
      if (!S || S.fail) continue;
      const d = rawShift(a.box, m.box, F.W, F.H);
      if (!d) continue;
      let ex = d.dx - S.dx, ey = d.dy - S.dy;
      // sotto il tremolio del rilevatore: ferma
      if (Math.abs(ex) < Math.max(4, m.box.w * 0.12)) ex = 0;
      if (Math.abs(ey) < Math.max(8, m.box.h * 0.12)) ey = 0;
      o.vr = { x: ex / dt, y: ey / dt };
      o.vrAt = now;
    }
    for (const [id, o] of this.trk) if (now - o.at > 4000) this.trk.delete(id);
  }

  // Colpo immediato: il punto (px, py) dello schermo è su una persona secondo le ultime sagome
  // calcolate? Ognuna portata dove è adesso: spostata di quanto si è spostata la scena (confronto
  // delle miniature: il telefono che si muove o trema) e di quanto si muove la persona rispetto
  // alla scena; con lo zoom di adesso (MIRA). Il punto vale solo se anche all'incertezza di
  // distanza tutto intorno è corpo. Non vale se l'immagine è troppo vecchia, se non si ritrova
  // (telefono girato) o se la persona si muove troppo per prevederlo: lì decide il calcolo
  // sull'immagine dello sparo (un attimo dopo).
  // Risposta: { aim, ageMs, map, ... } se colpisce, { stale } se non si può dire subito o lì non c'è
  // nessuno ('none').
  quickHit(px, py) {
    if (this.mode !== 'sagoma' || NO_QUICK) return { stale: 'off' };
    const V = this.liveView(true);
    if (!V) return { stale: 'nomap' };
    let stale = null;
    // prima le persone più grandi (più vicine), come allo sparo
    const list = [...V.list].sort((a, b) => b.m.box.w * b.m.box.h - a.m.box.w * a.m.box.h);
    const cell = (m, x, y) => {
      const c = Math.floor(x / m.step), r = Math.floor(y / m.step);
      return c < 0 || r < 0 || c >= m.cols || r >= m.rows ? 0 : m.data[r * m.cols + c];
    };
    for (const it of list) {
      const { m, dx, dy, u, z } = it;
      // il punto nell'immagine della mappa (con il suo zoom), meno lo spostamento fino ad adesso
      const x = V.C.x + (px - V.C.x) * z - dx - m.x0, y = V.C.y + (py - V.C.y) * z - dy - m.y0;
      const v = cell(m, x, y);
      if (!v) continue;
      // una persona più vicina copre il punto ma non si può dire subito: decide il calcolo preciso
      // (non passo a chi le sta dietro)
      if (it.stale) { stale = it.stale; break; }
      // incertezza (persona che si muove, errore del confronto, sagoma di riserva): vale solo se
      // anche a quella distanza tutto intorno è corpo; sul bordo decide il calcolo preciso
      if (u > 1 && ![[u, 0], [-u, 0], [0, u], [0, -u]].every(([ex, ey]) => cell(m, x + ex, y + ey))) { stale = 'edge'; break; }
      return { aim: { pid: null, track: m.id, head: v === 2, player: m.player, verdict: m.verdict, r: m.r, labs: m.labs, how: 'quick' }, ageMs: Math.round(it.age), map: m, dx, dy, z, u, reg: it.reg, seg: it.seg, still: it.still, why: it.why };
    }
    return { stale: stale || 'none', ageMs: Math.round(V.age0), why: V.list.map(it => it.why).join(' ') };
  }

  // Le mappe dei colpi come sono adesso: per ognuna età (ms dall'immagine da cui viene), zoom (z:
  // il punto dello schermo di adesso va portato nell'immagine della mappa), spostamento fino ad
  // adesso (dx, dy: scena più persona), incertezza u (pixel) e se non vale più (stale: 'old'
  // troppo vecchia, 'turn' telefono girato e immagine non ritrovata, 'moving' la persona si muove
  // troppo per prevederlo, 'zoom' telefono capovolto).
  // fresh: confronto con l'immagine di adesso (allo sparo); se no va bene quello di poco fa (disegno)
  liveView(fresh = false) {
    const L = this.live;
    if (!L || !L.list) return null;
    const g = this.cam.geom(), now = performance.now();
    const C = { x: g.W / 2, y: g.H / 2 };
    const f = Math.max(g.vw, g.vh) * 0.74 * g.k;
    const thumbs = new Map();
    const thumbK = k => { if (!thumbs.has(k)) thumbs.set(k, this.thumbNow(g, k)); return thumbs.get(k); };
    const regNow = this.regNow || (this.regNow = new Map());
    for (const [k, r] of regNow) if (now - r.at > 1000) regNow.delete(k);
    const list = L.list.map(m => {
      const mc = m.cap != null ? m.cap : L.cap - (m.age || 0);
      const F = this.frameAt(mc) || { cap: mc, T: null, k: L.k, rot: L.rot, turn: L.turn || 0, rv: L.rv || null };
      const age = now - F.cap, bw = m.box.w, bh = m.box.h;
      if (F.rot !== g.rot) return { m, age, dx: 0, dy: 0, z: 1, u: 0, stale: 'zoom', why: 'verso' };
      const z = F.k / g.k;
      // quanto si muove la persona rispetto alla scena (misurata tra le immagini); se non si sa
      // ancora, ferma ma con l'incertezza della sua velocità sullo schermo
      const o = this.trk.get(m.id);
      const vr = o && o.vr && now - o.vrAt < 1500 ? o.vr : null;
      // quanto si è spostata la scena dall'immagine della mappa ad adesso
      let S = null;
      // senza i corpi delle persone: dove erano e dove possono essere adesso
      const items = F.T ? L.list.map(q => {
        const qo = this.trk.get(q.id), qv = qo && qo.vr && now - qo.vrAt < 1500 ? qo.vr : { x: q.vx || 0, y: q.vy || 0 };
        const qa = now - (q.cap != null ? q.cap : L.cap);
        return { m: q, pad: 1.5 / F.T.s + 0.5 * Math.hypot(qv.x, qv.y) * qa, offs: [{ dx: 0, dy: 0 }, { dx: qv.x * qa, dy: qv.y * qa }] };
      }) : null;
      if (F.T) {
        const key = F.cap + '|' + F.k;
        const c = regNow.get(key);
        // (allo sparo una volta sola per immagine: più mappe vengono spesso dalla stessa)
        if (c && (fresh ? c.at === now : now - c.at < 120)) S = c.S;
        else {
          const T = thumbK(F.k);
          if (T) {
            S = this.reg(F.T, T, items);
            regNow.set(key, { S, at: now });
          }
        }
      }
      const reg = S && !S.fail ? S : null;
      // (a) come prima: la persona continua a muoversi sullo schermo come quando è stata vista
      // (velocità del suo riquadro), al massimo mezza persona, sotto il tremolio del rilevatore niente
      const lim = Math.max(bw, bh) * 0.5, vs = { x: m.vx || 0, y: m.vy || 0 };
      let ax = vs.x * age, ay = vs.y * age;
      const la = Math.hypot(ax, ay);
      if (la > lim) { ax *= lim / la; ay *= lim / la; }
      if (Math.abs(ax) < Math.max(4, bw * 0.12)) ax = 0;
      if (Math.abs(ay) < Math.max(8, bh * 0.12)) ay = 0;
      const ua = Math.hypot(vs.x, vs.y) * age * 0.35;
      // quanti pixel si è spostata l'immagine per il telefono che gira (giroscopio: rotazione netta,
      // se c'è; se no quanto ha girato in tutto)
      const gyro = !!(F.rv && g.rv);
      const dg = gyro ? Math.hypot(g.rv[0] - F.rv[0], g.rv[1] - F.rv[1], (g.rv[2] - F.rv[2]) * 0.6) : Math.max(0, (g.turn || 0) - (F.turn || 0));
      const turnPx = f * dg * Math.PI / 180;
      let dx = ax, dy = ay, u = ua + turnPx * 0.5, sp = Math.hypot(vs.x, vs.y);
      if (reg) {
        const er = regErr(reg.c) / F.T.s;
        // quanto si muoveva il telefono quando è stata presa l'immagine della mappa
        const vc = this.camVel(F, items);
        // (a) "come sullo schermo" (chi corre seguito col telefono, o telefono e persona fermi):
        // sbaglia di quanto il telefono si è mosso in modo diverso da allora (misurato)
        // (meno l'errore delle misure: quella di adesso e quella della velocità, allungata fino ad adesso)
        const eCam = vc ? Math.max(0, Math.hypot(reg.dx - vc.x * age, reg.dy - vc.y * age) - er - regErr(vc.c) / F.T.s * (1 + age / vc.dt)) : null;
        // (b) "rispetto alla scena" (chi è fermo o cammina e il telefono si muove): la scena si è
        // spostata di reg (misurato), la persona di quanto si muove lei: velocità misurata tra
        // le immagini, o quella sullo schermo meno quella del telefono
        // (il riquadro di chi esce in parte dallo schermo si accorcia invece di spostarsi: lì la sua
        // velocità sullo schermo non vale)
        const ce = Math.max(6, 0.015 * Math.max(g.W, g.H)), b = m.box;
        const cutX = b.x <= ce || b.x + b.w >= g.W - ce, cutY = b.y <= ce || b.y + b.h >= g.H - ce;
        // prima la velocità misurata tra le immagini (su più tempo: il tremolio del rilevatore pesa
        // poco), se no quella sullo schermo meno quella del telefono
        const axis = (cut, s1, c1, r1) => r1 != null ? r1 : !cut && vc ? s1 - c1 : null;
        const pvx = axis(cutX, vs.x, vc ? vc.x : 0, vr ? vr.x : null), pvy = axis(cutY, vs.y, vc ? vc.y : 0, vr ? vr.y : null);
        const known = pvx != null && pvy != null;
        const pv = { x: pvx || 0, y: pvy || 0 };
        let px2 = pv.x * age, py2 = pv.y * age;
        const lb = Math.hypot(px2, py2), lim2 = Math.max(bw, bh) * 1.5;
        if (lb > lim2) { px2 *= lim2 / lb; py2 *= lim2 / lb; }
        // sotto il tremolio del rilevatore: ferma
        if (Math.abs(px2) < Math.max(4, bw * 0.12)) px2 = 0;
        if (Math.abs(py2) < Math.max(8, bh * 0.12)) py2 = 0;
        const bx = reg.dx + px2, by = reg.dy + py2, dis = Math.hypot(bx - ax, by - ay);
        const uA = cutX || cutY ? Infinity : ua + (eCam != null ? eCam : dis) + er;
        const uB = (known ? Math.hypot(pv.x, pv.y) * age * 0.3 : ua + dis) + er;
        if (uA < uB) u = uA;
        else { dx = bx; dy = by; u = uB; sp = Math.hypot(pv.x, pv.y); }
      }
      // né confronto né giroscopio: non si sa quanto si è mosso il telefono; conto una mano che si
      // muove piano (30 pixel al secondo)
      if (!reg && !gyro) u += 0.03 * age;
      // la sagoma calcolata su un'immagine e su quella dopo non combacia mai al pixel (lo scheletro
      // tremola): un piccolo margine dal bordo; la sagoma di riserva (segmentatore, senza scheletro)
      // può sbordare un po' su quello che la persona tocca: un margine più grande
      const seg = !m.posed;
      u += seg ? Math.max(2, 0.05 * Math.min(bw, bh)) : Math.max(1.5, 0.03 * Math.min(bw, bh));
      // immagine non ritrovata: il telefono si è mosso molto (o la scena è cambiata); quanto lo dice
      // il giroscopio, se c'è; senza decide il calcolo preciso
      const lost = S && S.fail === 'lost' && !gyro;
      // senza confronto delle miniature vale solo una sagoma di una persona vista da poco quando
      // la mappa è stata fatta (come prima): una più vecchia può essere di prima di un movimento
      // del telefono che il giroscopio non ha visto
      const late = !reg && L.cap - Math.max(m.boxCap != null ? m.boxCap : -1e9, mc) > 400;
      const maxAge = reg ? REG_MAX_AGE_MS : MAX_MAP_AGE_MS;
      const stale = age > maxAge || late ? 'old' : lost && age > 120 ? 'turn' : u > Math.max(4, Math.min(bw, bh) * 0.25) ? (!reg && turnPx * 0.5 > ua ? 'turn' : 'moving') : null;
      return { m, age, dx, dy, z, u, stale, seg, reg: reg ? +reg.c.toFixed(2) : null, still: !!vr && !vr.x && !vr.y,
        why: `${m.id}:${Math.round(age)}ms ${reg ? 'reg' + reg.c.toFixed(2) + ' ' + Math.round(reg.dx) + ',' + Math.round(reg.dy) : S ? S.fail + (S.tw != null ? ' w' + S.tw.toFixed(2) : S.sd != null ? ' sd' + S.sd.toFixed(1) : '') : F.T ? '?' : 'noT'} v${vr ? 'r' : 's'}${(sp * 1000).toFixed(0)}${!reg ? ' g' + (gyro ? dg.toFixed(1) : '-') : ''} u${u.toFixed(1)}${stale ? ' ' + stale : ''}` };
    });
    const age0 = now - L.cap;
    return { age0, C, list };
  }

  // Sparo: la risposta arriva un attimo dopo (il calcolo si fa sull'immagine di questo istante).
  // info (facoltativo) si riempie con il perché (diag), il tempo (ms) e, se info.xray, la griglia
  // di dove entrano i colpi
  shoot(px, py, tol = 1, info = {}) {
    if (this.mode !== 'sagoma') return Promise.resolve(this.hitAt(px, py, tol));
    const t0 = performance.now();
    if (!this.cam.ready || this.loading || this.sgPerson !== 'ready') { info.diag = 'loading'; return Promise.resolve(null); }
    if (this.eng) {
      // nel thread principale il calcolo blocca tutto: prima lascio disegnare il fotogramma con lo
      // sparo e il colpo immediato (dopo il prossimo disegno), poi calcolo
      return new Promise(res => requestAnimationFrame(() => setTimeout(() => {
        const g = this.cam.geom(), t1 = performance.now();
        this.keepFrame(t1, g);
        const shot = this.eng.shoot(this.cam.video, g, px, py, tol, t1);
        info.diag = this.eng.diag;
        info.inferMs = performance.now() - t1;
        if (info.xray) info.grid = this.eng.xray(performance.now());
        this.setLive({ list: this.eng.liveMaps(t1), cap: t1, turn: g.turn || 0, rv: g.rv, k: g.k, rot: g.rot, at: performance.now() });
        info.ms = performance.now() - t0;
        res(shot);
      }, 0)));
    }
    return new Promise(res => {
      const id = ++this.reqId;
      const done = d => {
        info.ms = performance.now() - t0;
        info.inferMs = d ? d.ms : null;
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
