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

import { SagomaEngine, mpLoad as mpLoadAt, rgbToLab, colorDist, chroma, median, sampleColor, bodyFrame, holdsPhone, PHONE_GRACE } from './sagoma.js?v=69';
import { Occhio } from './occhio.js?v=69';
import { lumaHalf, register as regImg, bodyWeights, bodyOnly } from './register.js?v=69';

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
// ?nobody: senza seguire il corpo della persona nelle miniature (solo lo sfondo)
const NO_BODY = q.has('nobody');
// ?noqueue: ogni sparo calcolato per conto suo, uno dopo l'altro (come prima)
const NO_COALESCE = q.has('noqueue');
// ?nopeek: senza la risposta rapida allo sparo
const NO_PEEK = q.has('nopeek');
// spari in coda: dopo quanto (ms) si decidono con meno pretese, e dopo quanto si smette di aspettare
// ?nolook: senza il secondo thread che tiene fresca la sagoma sotto il mirino
const NO_LOOK = q.has('nolook');
// ogni quanto la rifà, e per quanto vale la sagoma completa da cui parte
// ?noscout: senza la sentinella (allo sparo cerca subito chi è appena comparso lì)
const NO_SCOUT = q.has('noscout');
// un sì della sentinella: chi è (giocatore o no) lo dice il controllo del telefono, come sempre
const SCOUT_AIM = r => ({ pid: null, track: 0, head: false, player: false, verdict: 'unknown', r, labs: null, how: 'scout' });
// quanto si aspetta al massimo il suo parere prima di chiudere un colpo
const JUDGE_MS = 700;
// ?noocchio: senza l'occhio sulla scheda grafica (come nella v44); ?occhio=n16: occhio senza scheda (prove)
// (l'occhio lavora da solo: insieme agli altri riconoscitori l'iPhone chiudeva la pagina. Gli altri si
// caricano solo se lui non parte)
export const NO_EYE = q.has('noocchio');
// quanto si aspetta che l'occhio sia pronto, e pausa del riconoscimento completo quando c'è lui
const EYE_WAIT_MS = 90000, WHO_GAP_MS = 80;
// per quanto una sagoma confermata dalla sentinella resta "provata"
const HU_MAIN_MS = 4000;
// la sagoma della sentinella decide anche gli spari di questo tempo prima o dopo
const SCOUT_NEAR_MS = 700;
// persona più bassa di un terzo dello schermo (r = altezza × 0,4): la sentinella può non vederla
const FAR_R = 0.14;
const SCOUT_KEEP_MS = 1500;
const LOOK_MS = 100, ANC_MAX_MS = 4000;
const LOOSE_MS = 350, SETTLE_MS = 700, SHOWN_MS = 1200, GIVEUP_MS = 1500;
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
    // spari: quello che il thread a parte sta calcolando (sgFly) e quelli che aspettano (sgQ)
    this.sgFly = null;
    this.sgQ = [];
    this.snap = [];
    // mappe dei colpi dell'ultima immagine calcolata (colpo immediato)
    this.live = null;
    // le ultime immagini mandate al calcolo: ora di cattura, miniatura, zoom, giroscopio
    this.frames = [];
    // persone delle mappe: dove erano (per la velocità rispetto alla scena)
    this.trk = new Map();
    this.regCache = new Map();
    // secondo thread: pronto, sagome rifatte (persona → mappa), richieste in corso
    this.lkW = null;
    this.lkOn = false;
    this.lkBusy = false;
    this.lkAt = 0;
    this.lkMs = 30;
    this.fast = new Map();
    this.lkReq = new Map();
    // sagome (id) confermate dalla sentinella → quando
    this.huIds = new Map();
    // ultime risposte della sentinella (sì/no)
    this.scVotes = [];
    // sentinella: il suo thread, pronta, ultima sagoma trovata
    this.scW = null;
    this.scOn = false;
    this.scMap = null;
    this.mlMs = 0;
    this.mlFps = 0;
    this._mlAt = 0;
    this.eyeInit();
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
      this.fast.clear();
      this.scMap = null;
      if (this.eyeW) this.eyeW.postMessage({ t: 'drop' });
      this.eyeClear();
      this.trk.clear();
      this.regCache.clear();
    }
  }

  // Mira assistita: se il mirino è a fianco di una persona (entro R pixel) il punto del suo corpo più
  // vicino, un po' dentro il bordo; null se c'è già sopra o non c'è nessuno. Decide sempre e comunque
  // l'immagine dello sparo, guardata in quel punto
  assist(px, py, R) {
    const V = this.liveView();
    if (!V) return null;
    let best = null;
    for (const it of V.list) {
      if (it.stale || it.m.hu === false) continue;
      const m = it.m, X = V.C.x + (px - V.C.x) * it.z - it.dx, Y = V.C.y + (py - V.C.y) * it.z - it.dy, q = R * it.z / m.step;
      const cx = (X - m.x0) / m.step, cy = (Y - m.y0) / m.step, in_ = Math.max(1, Math.round(Math.max(it.u, 2) / m.step));
      const at = (c, r) => c >= 0 && r >= 0 && c < m.cols && r < m.rows && m.data[r * m.cols + c];
      if (at(Math.floor(cx), Math.floor(cy))) return null;
      for (let r = Math.max(0, Math.floor(cy - q)); r <= Math.min(m.rows - 1, cy + q); r++) for (let c = Math.max(0, Math.floor(cx - q)); c <= Math.min(m.cols - 1, cx + q); c++) {
        const d = Math.hypot(c + 0.5 - cx, r + 0.5 - cy) * m.step / it.z;
        if (d > R || (best && d >= best.d) || !at(c, r) || !at(c - in_, r) || !at(c + in_, r) || !at(c, r - in_) || !at(c, r + in_)) continue;
        best = { d, x: V.C.x + (m.x0 + (c + 0.5) * m.step + it.dx - V.C.x) / it.z, y: V.C.y + (m.y0 + (r + 0.5) * m.step + it.dy - V.C.y) / it.z };
      }
    }
    return best;
  }

  // l'occhio lavora da solo, senza i riconoscitori di prima
  get eyeSolo() { return this.eyeOn && !this.sgW && !this.eng; }

  // a che punto è l'occhio, in due parole (riga del Test)
  get eyeTxt() {
    if (this.eyeOn) return `occhio${/^cpu/.test(this.eyeEp) ? ' leggero' : ''} ${Math.round(this.eyeMs)} ms`;
    if (NO_EYE) return 'occhio spento';
    if (this.eyeState === 'loading') return this.eyeDown != null ? `occhio: scarico ${this.eyeDown}%` : this.eyeWhy ? `occhio: riprovo (${this.eyeWhy})` : 'occhio: si avvia';
    return `occhio fermo: ${this.eyeWhy || '?'}`;
  }

  // carica i modelli in anticipo (in sala d'attesa), così in partita sono già pronti
  preload(mode) {
    if (mode === 'sagoma') this.startSagoma();
  }

  get sgPerson() { return this.eng ? this.eng.personState : this.sg.person; }
  get sgPose() { return this.eng ? this.eng.poseState : this.sg.pose; }

  get loading() {
    if (this.mode !== 'sagoma') return false;
    // (l'occhio la prima volta va scaricato: dopo un po' si comincia comunque, con i riconoscitori di prima)
    if (this.eyeState === 'loading') return true;
    if (this.eyeOn && !this.sgW && !this.eng) return false;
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
    if (this.sgW || this.eng || this.eyeOn || this.eyeState === 'loading') return;
    if (NO_WORKER || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') {
      this.sagomaHere();
      return;
    }
    if (NO_EYE) this.startOld(); else this.startEye();
  }

  // i riconoscitori di prima, tutti e tre
  startOld() {
    if (this.sgW || this.eng) return;
    this.startLook();
    try {
      // le opzioni per le prove (?nofast, ?nomv, ?noshift) arrivano anche al thread a parte
      const q = new URLSearchParams(location.search), dq = ['nofast', 'nomv', 'noshift', 'slow'].filter(k => q.has(k)).map(k => '&' + k + (q.get(k) ? '=' + q.get(k) : '')).join('');
      const w = new Worker(new URL('./sagoma-worker.js?v=69' + dq + (q.get('lag') ? '&lag=' + q.get('lag') : ''), import.meta.url), { type: 'module' });
      w.onmessage = e => this.onSagoma(e.data);
      w.onerror = e => { console.warn('sagoma worker', e && e.message); this.sagomaHere(); };
      this.sgW = w;
      this.sg.where = 'worker';
      w.postMessage({ t: 'load', opts: SG_OPTS });
    } catch (e) {
      this.sagomaHere();
    }
  }

  // L'occhio (vedi occhio.js). Un inciampo pulito: si prova l'altro modello, poi i riconoscitori di prima
  startEye() {
    this.eyeStart(q.get('occhio') || '', ok => {
      clearTimeout(this.eyeLimit);
      if (ok) return;
      if (!this.eyeCrash && !/niente scheda|lento|tempo/.test(this.eyeWhy) && !this.eyeTry) {
        this.eyeTry = this.eyeAlt = 1;
        this.eyeFile = null;
        setTimeout(() => this.startEye(), 1000);
        return;
      }
      this.startOld();
    });
    if (this.eyeState === 'loading') this.eyeLimit = setTimeout(() => { if (this.eyeState === 'loading') { this.eyeStop('tempo scaduto'); this.eyeWhy = 'tempo scaduto'; this.startOld(); } }, EYE_WAIT_MS);
  }

  // l'occhio si è fermato a partita in corso: si va avanti coi riconoscitori di prima
  eyeLost() { this.startOld(); }

  // Secondo thread, leggero: la sagoma sotto il mirino sempre fresca (vedi sgLook). Facoltativo
  startLook() {
    if (this.lkW || NO_LOOK || !SEG_MODEL) return;
    try {
      const w = new Worker(new URL('./sguardo-worker.js?v=69' + (q.get('slow') ? '&slow=' + q.get('slow') : ''), import.meta.url), { type: 'module' });
      w.onmessage = e => this.onLook(e.data);
      w.onerror = () => { this.lkOn = false; };
      w.postMessage({ t: 'load', opts: SG_OPTS });
      this.lkW = w;
    } catch (e) {}
    this.startScout();
  }

  // Terzo thread: la sentinella (vedi sgScout). Da sola, così chi rinfresca le sagome note non deve
  // aspettarla. Facoltativa: se non parte resta tutto come prima
  startScout() {
    if (this.scW || NO_SCOUT || !VER_MODEL) return;
    try {
      const w = new Worker(new URL('./sguardo-worker.js?v=69&sentinella' + (q.get('slow') ? '&slow=' + q.get('slow') : ''), import.meta.url), { type: 'module' });
      w.onmessage = e => { const d = e.data; if (d.t === 'state') this.scOn = !!d.scout; else this.onLook(d); };
      w.onerror = () => { this.scOn = false; };
      w.postMessage({ t: 'load', opts: SG_OPTS, scout: true });
      this.scW = w;
    } catch (e) {}
  }

  // Le mappe da usare: quelle del riconoscimento completo e quelle rifatte dopo dal secondo thread (la
  // stessa persona può averne due: vedi liveView)
  maps() {
    const L = this.live, now = performance.now(), out = [], ids = new Set(), sc = this.scMap;
    if (sc && now - sc.cap < SCOUT_KEEP_MS) out.push(sc);
    if (!L) return out;
    for (const m of L.list) {
      ids.add(m.id);
      const f = this.fast.get(m.id);
      out.push(m);
      if (f && f.cap > (m.cap != null ? m.cap : L.cap)) out.push(f);
    }
    // persa per un attimo dal riconoscimento completo ma ritrovata dal secondo thread
    for (const [id, f] of this.fast) {
      if (now - f.anc.m.cap > ANC_MAX_MS + 1.5 * this.mlMs) this.fast.delete(id);
      else if (!ids.has(id) && now - f.cap < 800) out.push(f);
    }
    return out;
  }

  // Rifà la sagoma della persona sotto il mirino (o sotto lo sparo R) sull'immagine di adesso, col
  // solo segmentatore: pochi millisecondi invece di centinaia. Parte dall'ultima sagoma calcolata bene.
  sgLook(R = null) {
    if (!this.lkOn || !this.live || this.mode !== 'sagoma') return;
    const now = performance.now();
    if (!R) {
      if (this.lkBusy && now - this.lkAt < 1500) return;
      if (now - this.lkAt < Math.max(this.slow ? 300 : LOOK_MS, this.lkMs * 2.5)) return;
    }
    const T0 = R ? this.shotTarget(R) : this.nowTarget(now);
    const V = this.liveView(true, T0);
    if (!V) return;
    const g = R ? R.g : T0.g, px = R ? R.px : g.W / 2, py = R ? R.py : g.H / 2;
    let best = null;
    for (const it of V.list) {
      if (it.alt) continue;
      const m = it.m, anc = m.anc || { m, dx: 0, dy: 0 };
      if (Math.abs(it.z - 1) > 0.01 || it.stale === 'zoom' || T0.cap - anc.m.cap > ANC_MAX_MS + 1.5 * this.mlMs) continue;
      const bw = m.box.w, bh = m.box.h, u = Math.min(it.u, 0.5 * Math.min(bw, bh));
      const box = { x: m.box.x + it.dx, y: m.box.y + it.dy, w: bw, h: bh };
      // quanto è lontano il punto dal riquadro (allargato dell'incertezza)
      const ox = Math.max(box.x - px, px - box.x - bw, 0), oy = Math.max(box.y - py, py - box.y - bh, 0), d = Math.hypot(ox, oy);
      if (d > u + (R ? 0.1 : 0.5) * bw) continue;
      const k = d - 0.001 * bw * bh / Math.max(1, g.W);
      if (!best || k < best.k) best = { k, it, m, anc, box, u };
    }
    if (!best) return;
    const { it, m, anc, box, u } = best;
    // ha già una sagoma completa, recente e ritrovata con precisione (chi sta fermo, chi è lontano):
    // quella del segmentatore sarebbe meno precisa
    if (!R && !m.anc && m.posed && !it.stale && it.age < 700 && it.u <= Math.max(3, 0.06 * Math.min(box.w, box.h))) return;
    const cap = R ? R.cap : now;
    if (!R) { this.lkBusy = true; this.lkAt = now; this.keepFrame(cap, g, T0.thumb(g.k)); }
    const dx = anc.dx + it.dx, dy = anc.dy + it.dy, A = anc.m;
    const head = m.head ? { x: m.head.x + it.dx, y: m.head.y + it.dy, r: m.head.r } : null;
    // quanto può essere cambiata la sagoma da allora: l'incertezza di dove è, braccia e gambe che si muovono
    const mn = Math.min(box.w, box.h), pad = Math.min(0.3 * mn, 0.06 * mn + 0.5 * u + 0.05 * mn * (cap - A.cap) / 1000);
    const id = ++this.reqId;
    this.lkReq.set(id, { m, A, dx, dy, box, head, R });
    if (this.lkReq.size > 40) this.lkReq.delete(this.lkReq.keys().next().value);
    const q = { box, head, dx, dy, pad, m: { x0: A.x0, y0: A.y0, step: A.step, cols: A.cols, rows: A.rows, data: A.data } };
    createImageBitmap(this.cam.video).then(bmp => this.lkW.postMessage({ t: 'look', id, cap, bmp, g, q, shot: !!R }, [bmp])).catch(() => { if (!R) this.lkBusy = false; });
  }

  // La sentinella: un thread tutto suo cerca una persona proprio dove è andato lo sparo R, sulla sua
  // immagine, mentre il riconoscimento completo fa altro (vedi SagomaEngine.scoutSteps)
  sgScout(R) {
    if (!this.scOn) return;
    const id = R.scId = ++this.reqId;
    R.scWait = true;
    this.lkReq.set(id, { scout: true, g: R.g, R });
    if (this.lkReq.size > 40) this.lkReq.delete(this.lkReq.keys().next().value);
    createImageBitmap(this.cam.video).then(bmp => this.scW.postMessage({ t: 'scout', id, cap: R.cap, bmp, g: R.g, px: R.px, py: R.py }, [bmp])).catch(() => { R.scWait = false; });
  }

  // un colpo già mostrato che il calcolo vorrebbe annullare: decide la sentinella sulla sua immagine
  sgJudge(R) {
    const id = R.scId = ++this.reqId, p = R.bmpJ;
    R.bmpJ = null;
    R.scWait = true;
    this.lkReq.set(id, { scout: true, g: R.g, R, judge: true });
    p.then(bmp => this.scW.postMessage({ t: 'scout', id, cap: R.cap, bmp, g: R.g, px: R.px, py: R.py, judge: true }, [bmp])).catch(() => { R.over = true; R.finish(R.heldD); });
  }

  onScout(d, r) {
    const R = r.R;
    // per la riga del Test: dallo sparo alla risposta, e i tre passi (quello che manca è attesa)
    if (d.T) this.scLast = { ms: Math.round(performance.now() - R.t0), T: d.T.slice(), judge: !!r.judge };
    if (d.yes) {
      // rilevatore e segmentatore d'accordo in quel punto dell'immagine dello sparo: il colpo si vede
      if (!R.end && !R.shown) { R.shown = true; R.aimR = d.yes; if (R.info.onEarly) R.info.onEarly(SCOUT_AIM(d.yes), 0); }
      if (d.part) return;
      R.sure = SCOUT_AIM(d.yes);
    }
    if (d.no) R.no = true;
    // un sì solo può essere uno sbaglio e vale per il suo sparo; per tutta la raffica ne servono due,
    // su immagini diverse, senza altrettanti no
    if (d.yes || d.no) { this.scVotes.push({ at: performance.now(), cap: d.cap, ok: !!d.yes }); if (this.scVotes.length > 4) this.scVotes.shift(); }
    if (d.yes && d.map && this.scAgree()) this.markHuman(R);
    R.scWait = false;
    if (R.held && !R.end) { R.over = true; R.finish(R.heldD); }
    if (!d.map || (this.scMap && this.scMap.cap > d.cap)) return;
    const g = r.g;
    // chi è (giocatore o no) non si sa ancora: lo decide il controllo del telefono, come sempre
    this.scMap = { ...d.map, id: 'n' + d.id, scout: true, cap: d.cap, boxCap: d.cap, age: 0, seen: 0, k: g.k, rot: g.rot, posed: false, ver: false, head: null, vx: 0, vy: 0, verdict: 'unknown', player: false, labs: null };
    this.sgEarly();
    // vale anche per gli altri spari della raffica, che lei non ha guardato
    this.sgRedecide();
  }

  scAgree() {
    const V = this.scVotes.filter(v => performance.now() - v.at < SCOUT_KEEP_MS), yes = new Set(V.filter(v => v.ok).map(v => v.cap)).size;
    return yes >= 2 && yes > V.filter(v => !v.ok).length;
  }

  // La sentinella ha confermato lo sparo R: la sagoma che si conosce in quel punto è di una persona, senza
  // aspettare che la provi il riconoscimento completo (durante una raffica non ne ha il tempo)
  markHuman(R) {
    const T0 = this.shotTarget(R), V = this.live && this.liveView(true, T0), now = performance.now();
    if (!V) return;
    for (const it of V.list) {
      const m = it.m;
      if (m.scout) continue;
      const x = V.C.x + (R.px - V.C.x) * it.z - it.dx - m.x0, y = V.C.y + (R.py - V.C.y) * it.z - it.dy - m.y0, c = Math.floor(x / m.step), r = Math.floor(y / m.step);
      if (c < 0 || r < 0 || c >= m.cols || r >= m.rows || !m.data[r * m.cols + c]) continue;
      // (già smentita dal riconoscimento completo: un sì solo non basta)
      if (m.hn) continue;
      this.huIds.set(m.id, now);
      m.hu = true;
    }
    for (const [id, t] of this.huIds) if (now - t > HU_MAIN_MS) this.huIds.delete(id);
  }

  onLook(d) {
    if (d.t === 'state') { this.lkOn = d.seg === 'ready'; return; }
    const r = this.lkReq.get(d.id);
    if (!d.part) this.lkReq.delete(d.id);
    if (!r) return;
    if (r.scout) { this.onScout(d, r); return; }
    if (!r.R) this.lkBusy = false;
    this.lkMs = this.lkMs * 0.7 + d.ms * 0.3;
    if (!d.map) return;
    const { m, A, dx, dy, box, head } = r, was = this.fast.get(m.id);
    if (was && was.cap > d.cap) { if (r.R) this.sgEarly({ ...m, ...d.map, cap: d.cap, boxCap: d.cap, age: 0, seen: 0, box, head, ver: false, anc: { m: A, dx, dy } }); return; }
    this.fast.set(m.id, { ...m, ...d.map, cap: d.cap, boxCap: d.cap, age: 0, seen: 0, box, head, ver: false, anc: { m: A, dx, dy } });
    this.sgEarly();
  }

  // Spari non ancora decisi: con la sagoma rifatta adesso si può già dire di sì? Il colpo si mostra;
  // il calcolo preciso lo conferma o lo annulla. (only: guarda solo questa sagoma)
  sgEarly(only = null) {
    const live = this.live, fast = this.fast;
    for (const R of [this.sgFly, ...this.sgQ]) {
      if (!R || R.end || R.shown) continue;
      if (only) { this.live = { ...live, list: [only] }; this.fast = new Map(); }
      let q;
      try { q = this.quickAt(R.px, R.py, this.shotTarget(R), 1, true); } finally { this.live = live; this.fast = fast; }
      if (!q.aim) continue;
      if (R.no && !(q.aim.r < FAR_R)) continue;
      R.shown = true;
      R.aimR = q.aim.r;
      if (R.info.onEarly) R.info.onEarly(q.aim, 0);
    }
  }

  // Il thread a parte non va (telefono vecchio): calcolo qui, un pezzo per fotogramma.
  sagomaHere() {
    if (this.eng) return;
    if (this.sgW) { try { this.sgW.terminate(); } catch (e) {} this.sgW = null; }
    for (const R of [...this.sgQ, ...(this.sgFly ? [this.sgFly] : [])]) R.finish(null);
    this.sgQ = [];
    this.sgFly = null;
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
    // risposta rapida a uno sparo: lì c'è una persona (il calcolo preciso arriva dopo)
    if (d.t === 'early') {
      const R = this.sgFly && this.sgFly.id === d.id ? this.sgFly : this.sgQ.find(q => q.id === d.id);
      if (R && !R.end && !R.shown && !(R.no && !(d.aim.r < FAR_R))) { R.shown = true; R.aimR = d.aim.r; if (R.info.onEarly) R.info.onEarly(d.aim, d.ms); }
      return;
    }
    // sagome a metà di uno sparo (persone trovate, scheletri ancora da fare)
    if (d.t === 'live') {
      if (!(this.live && this.live.cap > d.live.cap)) { this.setLive(d.live, true); this.sgEarly(); }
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
    if (d.live) this.eyeLink(d.live);
    if (d.live && !this.eyeOn && !(this.live && this.live.cap > d.live.cap)) this.setLive(d.live, d.cut);
    if (d.kind === 'shoot') {
      const R = this.sgFly && this.sgFly.id === d.id ? this.sgFly : null;
      if (R) {
        this.sgFly = null;
        // interrotto per uno sparo più nuovo: si decide con le sagome, come quelli in coda
        if (d.cut) { R.tried = true; this.sgQ.unshift(R); } else R.finish({ ...d, by: 'calcolo' });
      }
    }
    // con le sagome nuove si decidono subito gli spari che aspettano; poi il prossimo calcolo
    this.sgRedecide();
    this.sgPump();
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
    if (this.eyeOn) this.eyeStep(now); else this.sgLook();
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
    if (this.sgFly || this.sgQ.some(q => !q.tried)) return;
    if (this.sgBusy && now - this.sgSent > 3000) this.sgBusy = false;
    // (con l'occhio il riconoscimento completo dice solo chi è ognuno: meno spesso, il telefono scalda meno)
    if (this.sgBusy || now - this.sgSent < 66) return;
    if (this.eyeOn) {
      // se i due si rubano il telefono (l'occhio rallenta) questo si fa da parte
      const e = this.eyeMs, gap = e < 80 || SG_OPTS.first === 'CPU' ? WHO_GAP_MS : e < 130 ? 250 : 700;
      if (now - this._mlAt < gap) return;
      // e non si mette davanti a uno sparo appena partito
      for (const R of this.eyeR.values()) if (R.shot && !R.end && now - R.cap < 200) return;
    }
    this.sgBusy = true;
    this.sgSent = now;
    this.sgPost({ t: 'frame', id: ++this.reqId }).then(ok => { if (!ok) this.sgBusy = false; });
  }

  // ---- colpo immediato ----

  // Miniatura in bianco e nero di quello che si vede adesso sullo schermo (larga TW pixel), con lo
  // zoom k (per confrontarla con un'immagine presa con un altro zoom)
  thumbNow(g, k = g.k, lazy = false) {
    if (NO_REG || NO_QUICK) return null;
    const v = this.cam.video;
    if (!v || !v.videoWidth || !g.W || !g.H) return lazy ? { T: null } : null;
    // leggere i pixel della fotocamera ferma il gioco finché la scheda grafica non ha finito (su certi
    // Android tanto): la miniatura dello stesso fotogramma si riusa. Dove leggerla costa molto va bene
    // anche quella di un attimo fa (meno di un fotogramma della fotocamera)
    const t0 = performance.now(), fr = this.cam.frameNo, P = this.lastThumb;
    if (P && P.k === k && P.rot === g.rot && P.W === g.W && P.H === g.H && P.v === v && ((fr && P.fr === fr && t0 - P.at < 60) || (this.thumbMs > 12 && t0 - P.at < 30))) return lazy ? P : P.T;
    const w = TW * 2, s = w / g.W, h = Math.max(24, Math.round(g.H * s / 2) * 2);
    let c = this._tcan;
    if (!c) { c = this._tcan = document.createElement('canvas'); this._tctx = c.getContext('2d', { willReadFrequently: true }); }
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const x = this._tctx;
    const draw = x => {
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.fillStyle = '#000';
      x.fillRect(0, 0, w, h);
      x.translate(w / 2, h / 2);
      x.rotate(-g.rot * Math.PI / 180);
      x.scale(k * s, k * s);
      x.drawImage(v, -g.vw / 2, -g.vh / 2, g.vw, g.vh);
    };
    // sparo su un telefono lento: qui si copia solo l'immagine di questo istante (la scheda grafica lo fa
    // al volo); i pixel si leggono dopo, quando lo sparo è già sullo schermo
    if (lazy) {
      const G = (this.grabs || (this.grabs = [])).pop() || document.createElement('canvas');
      if (G.width !== w || G.height !== h) { G.width = w; G.height = h; }
      try { draw(G.getContext('2d', { alpha: false })); } catch (e) { return { T: null }; }
      const n = this.thumbN = (this.thumbN || 0) + 1;
      let T;
      const L = { k, rot: g.rot, W: g.W, H: g.H, v, fr, at: t0, get T() {
        if (T !== undefined) return T;
        T = null;
        if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
        try { x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(G, 0, 0); T = lumaHalf(x.getImageData(0, 0, w, h).data, w, h); T.s = s / 2; T.k = k; T.rot = g.rot; T.n = n; } catch (e) {}
        self.grabs.push(G);
        return T;
      } }, self = this;
      return this.lastThumb = L;
    }
    try {
      draw(x);
      const T = lumaHalf(x.getImageData(0, 0, w, h).data, w, h);
      // s: pixel della miniatura per pixel dello schermo
      T.s = s / 2; T.k = k; T.rot = g.rot; T.n = this.thumbN = (this.thumbN || 0) + 1;
      const t1 = performance.now();
      this.thumbMs = (this.thumbMs || 0) * 0.8 + (t1 - t0) * 0.2;
      this.lastThumb = { T, k, rot: g.rot, W: g.W, H: g.H, v, fr, at: t0 };
      return T;
    } catch (e) {
      return null;
    }
  }

  // ogni immagine mandata al calcolo: quando è stata presa, la sua miniatura, zoom e giroscopio
  // (L: miniatura copiata ma non ancora letta, vedi thumbNow)
  keepFrame(cap, g, L = null) {
    const F = { cap, k: g.k, rot: g.rot, turn: g.turn || 0, rv: g.rv || null, W: g.W, H: g.H };
    if (L) Object.defineProperty(F, 'T', { get: () => L.T }); else F.T = this.thumbNow(g);
    this.frames.push(F);
    if (this.frames.length > 48) this.frames.shift();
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
  setLive(L, cut = false) {
    // calcolo interrotto a metà: chi non è ancora stato ricalcolato resta con la sagoma di prima
    if (cut && this.live) {
      const hit = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.3 * Math.min(a.w, b.w) && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.3 * Math.min(a.h, b.h);
      L.list = [...L.list, ...this.live.list.filter(m => L.cap - m.cap < REG_MAX_AGE_MS && !L.list.some(n => n.id === m.id || hit(n.box, m.box)))];
    }
    this.live = L;
    const now = performance.now();
    // la prova che è una persona vale anche per la sagoma rifatta dal secondo thread
    for (const m of L.list) { if (m.hn) this.huIds.delete(m.id); if (!m.hu && now - (this.huIds.get(m.id) || -1e9) < HU_MAIN_MS) m.hu = true; const f = this.fast.get(m.id); if (f) { f.hu = m.hu; f.hn = m.hn; } }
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
    return this.quickAt(px, py, null);
  }

  // L'istante dello sparo messo da parte: immagine, zoom e verso di adesso. Le sagome si confrontano con
  // questo anche un fotogramma dopo, come se si facesse subito
  holdNow() {
    const g = this.cam.geom(), cap = performance.now(), L = [];
    for (const k of [g.k, ...this.eyeMaps.map(m => (this.frameAt(m.cap) || m).k)]) if (!L.some(q => Math.abs(q.k - k) <= k * 0.01)) L.push({ k, t: this.thumbNow(g, k, true) });
    return { cap, k: g.k, rot: g.rot, rv: g.rv || null, turn: g.turn || 0, g, key: 'h' + cap, L,
      thumb: k => { const q = L.find(q => Math.abs(q.k - k) <= k * 0.01); return q ? q.t.T : null; } };
  }

  // La sentinella non sa chi è: se in quel punto c'è una persona già seguita, si sa anche se ha il telefono
  withWho(aim, px, py) {
    const t = (this.snap || []).find(t => t.box && px > t.box.x && px < t.box.x + t.box.w && py > t.box.y && py < t.box.y + t.box.h);
    return t ? { ...aim, track: t.id, verdict: t.verdict || 'unknown', player: t.verdict === 'yes' } : aim;
  }

  // Lo stesso per l'istante T0 (vedi shotTarget: uno sparo in coda, deciso quando arrivano sagome
  // più nuove). Se lì non c'è nessuno, clear dice che non c'è nessuna persona nemmeno vicino (le
  // sagome sono di un attimo prima o dopo e nessun riquadro è lì): lo sparo in coda è a vuoto
  // early: solo per mostrare il colpo (poi il calcolo preciso lo conferma o lo annulla)
  // loose (sparo che aspetta da un po'): 1 va bene anche una sagoma senza secondo parere, 2 anche
  // vicino al bordo
  quickAt(px, py, T0, loose = 0, early = false) {
    if (this.mode !== 'sagoma' || NO_QUICK) return { stale: 'off' };
    if (this.eyeOn) return this.eyeQuick(px, py, T0);
    const V = this.liveView(true, T0);
    if (!V) return { stale: 'nomap' };
    let stale = null, wait = null;
    // prima le persone più grandi (più vicine), come allo sparo
    const list = V.list.filter(it => !it.alt && !it.m.scout).sort((a, b) => b.m.box.w * b.m.box.h - a.m.box.w * a.m.box.h);
    for (const it of V.list) if (it.alt && !it.stale && !it.m.scout) { const i = list.findIndex(q => q.m.id === it.m.id); if (i >= 0) list.splice(i + 1, 0, it); }
    const cell = (m, x, y) => {
      const c = Math.floor(x / m.step), r = Math.floor(y / m.step);
      return c < 0 || r < 0 || c >= m.cols || r >= m.rows ? 0 : m.data[r * m.cols + c];
    };
    const at = it => ({ x: V.C.x + (px - V.C.x) * it.z - it.dx - it.m.x0, y: V.C.y + (py - V.C.y) * it.z - it.dy - it.m.y0 });
    // dove sono le persone in questa immagine secondo il confronto delle miniature: il calcolo
    // preciso dello sparo cerca lo scheletro lì (il telefono può essersi spostato di molto)
    if (!T0) this.hint = { at: performance.now(), list: V.list.filter(it => !it.alt && !it.m.scout && (it.reg != null || it.body != null) && Math.abs(it.z - 1) < 0.01 && it.u < Math.max(it.m.box.w, it.m.box.h)).map(it => {
      const b = it.m.box, h = it.m.head;
      return { id: it.m.id, u: it.u, box: { x: b.x + it.dx, y: b.y + it.dy, w: b.w, h: b.h }, head: h ? { x: h.x + it.dx, y: h.y + it.dy } : null };
    }) };
    // una mappa vecchia di una persona che ha anche una mappa molto più nuova (stessa persona seguita
    // due volte, o ritrovata): vale quella nuova
    const box = it => ({ x: it.m.box.x + it.dx, y: it.m.box.y + it.dy, w: it.m.box.w, h: it.m.box.h });
    const iou = (a, b) => { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > 0 && h > 0 ? w * h / (a.w * a.h + b.w * b.h - w * h) : 0; };
    const old = new Set(list.filter(it => !it.alt && list.some(o => o !== it && !o.alt && Math.abs(o.age) + 300 < Math.abs(it.age) && iou(box(o), box(it)) > 0.3)));
    for (const it of list) {
      if (old.has(it)) continue;
      // non deciso con la prima sagoma di questa persona: provo con l'altra; di un'altra persona no
      if (wait != null && !(it.alt && it.m.id === wait)) break;
      const alt = !it.alt && list.some(q => q.alt && q.m.id === it.m.id);
      const undecided = why => { if (!stale) stale = why; if (alt) wait = it.m.id; return !alt; };
      const { m, dx, dy, u, z } = it;
      // il punto nell'immagine della mappa (con il suo zoom), meno lo spostamento fino ad adesso
      const { x, y } = at(it);
      const v = cell(m, x, y);
      if (!v) continue;
      // una persona più vicina copre il punto ma non si può dire subito: decide il calcolo preciso
      // (non passo a chi le sta dietro)
      // (non provata come persona: forse un oggetto, non nasconde chi c'è dietro)
      if (it.stale === 'nohu') { stale = stale || 'nohu'; continue; }
      if (it.stale) { if (undecided(it.stale)) break; continue; }
      // incertezza (persona che si muove, errore del confronto, sagoma di riserva): vale solo se
      // anche a quella distanza tutto intorno è corpo; sul bordo decide il calcolo preciso
      const um = it.seg && T0 ? u * 2 : loose === 2 && Math.abs(it.age) < 700 ? u * 0.5 : u;
      if (um > 1 && ![[um, 0], [-um, 0], [0, um], [0, -um]].every(([ex, ey]) => cell(m, x + ex, y + ey))) { if (undecided('edge')) break; continue; }
      // uno sparo in coda si decide con la mappa solo se lì ha guardato anche il secondo parere
      // (mappa di un'immagine di sparo): se no niente colpo immediato di riserva, decide il calcolo
      // (la sagoma di riserva, senza scheletro, a volte prende anche il mobile accanto: non decide)
      if (T0 && !m.ver && (!loose || (it.seg && !early))) { if (undecided('unver')) break; continue; }
      return { aim: { pid: null, track: m.id, head: v === 2, player: m.player, verdict: m.verdict, r: m.r, labs: m.labs, how: 'quick' }, ageMs: Math.round(it.age), map: m, dx, dy, z, u, reg: it.reg, body: it.body, seg: it.seg, still: it.still, why: it.why };
    }
    // le sagome che si conoscono non dicono di sì: la sentinella ha visto qualcuno lì? (per uno sparo
    // in coda no: lì ha già guardato, o sta guardando, proprio la sua immagine)
    let seen = false;
    // (una cosa che il riconoscimento completo ha già smentito più volte lì: lo sbaglio è della sentinella)
    const denied = V.list.some(it => { if (!it.m.hn || it.m.hu) return false; const { x, y } = at(it); return cell(it.m, x, y); });
    for (const it of V.list) {
      if (!it.m.scout || it.alt || it.stale) continue;
      const { x, y } = at(it), m = it.m, u = it.u;
      if (!cell(m, x, y) || (u > 1 && ![[u, 0], [-u, 0], [0, u], [0, -u]].every(([ex, ey]) => cell(m, x + ex, y + ey)))) continue;
      if (denied) { seen = true; continue; }
      if (T0) {
        seen = true;
        // uno sparo vicino della stessa raffica: tre riconoscitori d'accordo su quella sagoma bastano
        if (T0.no || Math.abs(it.age) > SCOUT_NEAR_MS || !this.scAgree()) continue;
      }
      return { aim: this.withWho(SCOUT_AIM(m.r), px, py), ageMs: Math.round(it.age), map: m, dx: it.dx, dy: it.dy, z: it.z, u, reg: it.reg, body: it.body, seg: true, still: it.still, why: it.why };
    }
    let clear = false;
    if (T0 && !seen && !stale && Math.abs(V.age0) < 600) {
      // a vuoto se ogni sagoma è lontana dal punto (più della sua incertezza e di un margine) e nessun
      // riquadro di persona trovata è lì (anche senza sagoma)
      clear = list.every(it => {
        if (it.stale && it.stale !== 'old') return false;
        const { x, y } = at(it), m = it.m;
        const D = Math.max(24, 2 * it.u + 0.1 * Math.min(m.box.w, m.box.h)), st = m.step;
        if (x < -D || y < -D || x > m.cols * st + D || y > m.rows * st + D) return true;
        for (let yy = y - D; yy <= y + D; yy += st) for (let xx = x - D; xx <= x + D; xx += st) if (cell(m, xx, yy)) return false;
        return true;
      }) && !(this.snap || []).some(t => { const b = t.box, mx = b.w * 0.2 + 20, my = b.h * 0.1 + 20; return px > b.x - mx && px < b.x + b.w + mx && py > b.y - my && py < b.y + b.h + my; });
    }
    return { stale: stale || 'none', clear, ageMs: Math.round(V.age0), why: V.list.map(it => it.why).join(' ') };
  }

  // Le mappe si guardano per l'istante di adesso (lo schermo di adesso, allo sparo o per il disegno)...
  nowTarget(now) {
    const g = this.cam.geom(), thumbs = new Map();
    return { cap: now, k: g.k, rot: g.rot, rv: g.rv || null, turn: g.turn || 0, g, key: null,
      thumb: k => { if (!thumbs.has(k)) thumbs.set(k, this.thumbNow(g, k)); return thumbs.get(k); } };
  }

  // ...o per l'immagine presa allo sparo R (sparo in coda), con la sua miniatura
  shotTarget(R) {
    const F = R.F;
    return { cap: F.cap, k: F.k, rot: F.rot, rv: F.rv, turn: F.turn, g: R.g, no: R.no, key: 's' + F.cap,
      thumb: k => F.T && Math.abs(k - F.k) <= F.k * 0.01 ? F.T : null };
  }

  // Dove è finito il corpo della persona della mappa m dalla miniatura A (immagine della mappa) alla
  // B: confronto solo i pixel del suo corpo. { dx, dy, c } in pixel dello schermo, o { fail }
  regBody(A, B, m) {
    const { W, n } = bodyOnly(A, m, A.s);
    if (n < 60) return { fail: 'small', n };
    // (da vicino il telefono che si muove sposta la persona di molto, e una parte esce dallo schermo)
    const r = regImg({ ...A, W }, B, { minW: 0, min: 0.75, rx: 9, ry: 8, minN: 0.3 });
    return r.fail ? r : { dx: r.dx / A.s, dy: r.dy / A.s, c: r.c, n };
  }

  // Le mappe dei colpi come sono adesso (o all'istante T0): per ognuna età (ms dall'immagine da cui
  // viene; negativa se l'immagine è dopo T0), zoom (z: il punto dello schermo va portato
  // nell'immagine della mappa), spostamento fino a T0 (dx, dy: scena più persona), incertezza u
  // (pixel) e se non vale più (stale: 'old' troppo vecchia, 'turn' telefono girato e immagine non
  // ritrovata, 'moving' la persona si muove troppo per prevederlo, 'zoom' telefono capovolto).
  // Tre modi di prevedere dove è la persona, vale quello più sicuro: (a) come si muoveva sullo
  // schermo, (b) la scena spostata (confronto dello sfondo) più quanto si muove lei rispetto alla
  // scena, (c) il suo corpo ritrovato nella miniatura (confronto solo del corpo: telefono e persona
  // insieme, anche da vicino quando lo sfondo quasi non si vede).
  // fresh: confronto con l'immagine di adesso (allo sparo); se no va bene quello di poco fa (disegno)
  liveView(fresh = false, T0 = null) {
    if (this.eyeOn) return this.eyeView(T0);
    // (la sentinella può aver trovato qualcuno prima del primo riconoscimento completo)
    const L = this.live || (this.scMap ? { list: [], cap: this.scMap.cap, k: this.scMap.k, rot: this.scMap.rot, turn: 0, rv: null } : null);
    if (!L || !L.list) return null;
    const now = performance.now();
    T0 = T0 || this.nowTarget(now);
    const g = T0.g;
    const C = { x: g.W / 2, y: g.H / 2 };
    const f = Math.max(g.vw, g.vh) * 0.74 * g.k;
    const regNow = this.regNow || (this.regNow = new Map());
    for (const [k, r] of regNow) if (now - r.at > 3000) regNow.delete(k);
    // confronti delle miniature: allo sparo una volta sola per immagine (più mappe vengono spesso
    // dalla stessa); per il disegno va bene quello di poco fa; un'immagine tenuta non cambia
    const memo = (key, make) => {
      const c = regNow.get(key);
      if (c && (T0.key || key[0] === 'T' || (fresh ? c.at === now : now - c.at < 120))) return c.v;
      const v = make();
      regNow.set(key, { v, at: now });
      return v;
    };
    const maps = this.maps();
    const list = maps.map(m => {
      const mc = m.cap != null ? m.cap : L.cap - (m.age || 0);
      const F = this.frameAt(mc) || { cap: mc, T: null, k: L.k, rot: L.rot, turn: L.turn || 0, rv: L.rv || null };
      const age = T0.cap - F.cap, aage = Math.abs(age), bw = m.box.w, bh = m.box.h;
      if (F.rot !== T0.rot) return { m, age, dx: 0, dy: 0, z: 1, u: 0, stale: 'zoom', why: 'verso' };
      const z = F.k / T0.k;
      // quanto si muove la persona rispetto alla scena (misurata tra le immagini); se non si sa
      // ancora, ferma ma con l'incertezza della sua velocità sullo schermo
      const o = this.trk.get(m.id);
      const vr = o && o.vr && now - o.vrAt < 1500 ? o.vr : null;
      // quanto si è spostata la scena dall'immagine della mappa a T0
      let S = null;
      // senza i corpi delle persone: dove erano e dove possono essere a T0
      const items = F.T ? maps.map(q => {
        const qo = this.trk.get(q.id), qv = qo && qo.vr && now - qo.vrAt < 1500 ? qo.vr : { x: q.vx || 0, y: q.vy || 0 };
        const qa = T0.cap - (q.cap != null ? q.cap : L.cap);
        return { m: q, pad: 1.5 / F.T.s + 0.5 * Math.hypot(qv.x, qv.y) * Math.abs(qa), offs: [{ dx: 0, dy: 0 }, { dx: qv.x * qa, dy: qv.y * qa }] };
      }) : null;
      const T = F.T ? T0.thumb(F.k) : null;
      // stesse due miniature, stesso confronto: non si rifà (sparo, sentinella e raffica usano le stesse).
      // Per il disegno va bene anche quello di poco fa
      const kb = `${T && (fresh || T0.key) ? 'T' + T.n : T0.key || 'now'}|${L.cap}|${F.cap}|${F.k}`;
      if (T) S = memo(kb, () => this.reg(F.T, T, items));
      const reg = S && !S.fail ? S : null;
      // (c) il corpo della persona ritrovato nella miniatura di T0
      const Bd = T && !NO_BODY ? memo(kb + '|b' + m.id, () => this.regBody(F.T, T, m)) : null;
      const body = Bd && !Bd.fail ? Bd : null;
      // (a) come prima: la persona continua a muoversi sullo schermo come quando è stata vista
      // (velocità del suo riquadro), al massimo mezza persona, sotto il tremolio del rilevatore niente
      const lim = Math.max(bw, bh) * 0.5, vs = { x: m.vx || 0, y: m.vy || 0 };
      let ax = vs.x * age, ay = vs.y * age;
      const la = Math.hypot(ax, ay);
      if (la > lim) { ax *= lim / la; ay *= lim / la; }
      if (Math.abs(ax) < Math.max(4, bw * 0.12)) ax = 0;
      if (Math.abs(ay) < Math.max(8, bh * 0.12)) ay = 0;
      const ua = Math.hypot(vs.x, vs.y) * aage * 0.35;
      // quanti pixel si è spostata l'immagine per il telefono che gira (giroscopio: rotazione netta,
      // se c'è; se no quanto ha girato in tutto)
      const gyro = !!(F.rv && T0.rv);
      const dg = gyro ? Math.hypot(T0.rv[0] - F.rv[0], T0.rv[1] - F.rv[1], (T0.rv[2] - F.rv[2]) * 0.6) : Math.abs((T0.turn || 0) - (F.turn || 0));
      const turnPx = f * dg * Math.PI / 180;
      let dx = ax, dy = ay, u = ua + turnPx * 0.5, sp = Math.hypot(vs.x, vs.y), by = 'a';
      // (c) il corpo ritrovato: sbaglia di quanto la persona cambia forma nel frattempo (braccia e
      // gambe che si muovono, si avvicina o si allontana): tanto più quanto più si è spostata
      // (e un confronto che combacia meno può aver trovato il posto sbagliato)
      // (chi sta fermo cambia poco forma in un attimo: il margine per la forma cresce col tempo)
      const uC = body ? regErr(body.c) / F.T.s + 0.12 * Math.hypot(body.dx, body.dy) + (0.005 + 0.015 * Math.min(1, aage / 700) + 0.3 * (1 - body.c)) * Math.min(bw, bh) : Infinity;
      // una previsione che il corpo ritrovato smentisce (la persona si è mossa in un altro modo) non vale
      const against = (x, y, uu) => body && Math.hypot(x - body.dx, y - body.dy) > uu + uC + 6;
      if (body && against(ax, ay, u)) u = Infinity;
      if (reg) {
        const er = regErr(reg.c) / F.T.s;
        // quanto si muoveva il telefono quando è stata presa l'immagine della mappa
        const vc = this.camVel(F, items);
        // (a) "come sullo schermo" (chi corre seguito col telefono, o telefono e persona fermi):
        // sbaglia di quanto il telefono si è mosso in modo diverso da allora (misurato)
        // (meno l'errore delle misure: quella di adesso e quella della velocità, allungata fino ad adesso)
        const eCam = vc ? Math.max(0, Math.hypot(reg.dx - vc.x * age, reg.dy - vc.y * age) - er - regErr(vc.c) / F.T.s * (1 + aage / vc.dt)) : null;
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
        const bx = reg.dx + px2, byy = reg.dy + py2, dis = Math.hypot(bx - ax, byy - ay);
        let uA = cutX || cutY ? Infinity : ua + (eCam != null ? eCam : dis) + er;
        // (chi era fermo può essersi mosso: un ventesimo della sua larghezza al secondo dopo il primo
        // quarto di secondo; se non si sa come si muove, può camminare: un quarto. Se il suo corpo
        // ritrovato nella miniatura è proprio lì, non si è mosso in modo diverso: niente margine in più)
        const grow = (known ? 0.05 : 0.25) * Math.min(bw, bh) * Math.max(0, aage - 250) / 1000;
        const sure = body && Math.hypot(bx - body.dx, byy - body.dy) <= uC * 0.5 + 2;
        let uB = (known ? Math.hypot(pv.x, pv.y) * aage * 0.3 : ua + dis) + (sure ? 0 : grow) + er;
        if (against(ax, ay, uA)) uA = Infinity;
        if (against(bx, byy, uB)) uB = Infinity;
        if (uA < uB) u = uA;
        else { dx = bx; dy = byy; u = uB; sp = Math.hypot(pv.x, pv.y); by = 'b'; }
      }
      if (uC < u) { dx = body.dx; dy = body.dy; u = uC; by = 'c'; }
      // né confronto né giroscopio: non si sa quanto si è mosso il telefono; conto una mano che si
      // muove piano (30 pixel al secondo)
      if (!reg && !body && !gyro) u += 0.03 * aage;
      // la sagoma calcolata su un'immagine e su quella dopo non combacia mai al pixel (lo scheletro
      // tremola): un piccolo margine dal bordo; la sagoma di riserva (segmentatore, senza scheletro)
      // può sbordare un po' su quello che la persona tocca: un margine più grande
      const seg = !m.posed;
      u += seg ? Math.max(2, 0.05 * Math.min(bw, bh)) : Math.max(1.5, 0.03 * Math.min(bw, bh));
      // immagine non ritrovata: il telefono si è mosso molto (o la scena è cambiata); quanto lo dice
      // il giroscopio, se c'è; senza decide il calcolo preciso
      const lost = !body && S && S.fail === 'lost' && !gyro;
      // senza confronto delle miniature vale solo una sagoma di una persona vista da poco quando
      // la mappa è stata fatta (come prima): una più vecchia può essere di prima di un movimento
      // del telefono che il giroscopio non ha visto
      const late = !reg && !body && L.cap - Math.max(m.boxCap != null ? m.boxCap : -1e9, mc) > 400;
      const maxAge = reg || body ? REG_MAX_AGE_MS : MAX_MAP_AGE_MS;
      const stale = !m.hu && !m.scout ? 'nohu' : aage > maxAge || late ? 'old' : lost && aage > 120 ? 'turn' : u > Math.max(4, Math.min(bw, bh) * 0.25) ? (!reg && !body && turnPx * 0.5 > ua ? 'turn' : 'moving') : null;
      return { m, age, dx, dy, z, u, stale, seg, reg: reg ? +reg.c.toFixed(2) : null, body: body ? +body.c.toFixed(2) : null, still: !!vr && !vr.x && !vr.y,
        why: `${m.id}:${Math.round(age)}ms ${reg ? 'reg' + reg.c.toFixed(2) + ' ' + Math.round(reg.dx) + ',' + Math.round(reg.dy) : S ? S.fail + (S.tw != null ? ' w' + S.tw.toFixed(2) : S.sd != null ? ' sd' + S.sd.toFixed(1) : '') : F.T ? '?' : 'noT'} ${body ? 'c' + body.c.toFixed(2) + ' ' + Math.round(body.dx) + ',' + Math.round(body.dy) : Bd ? 'c:' + Bd.fail : ''} v${vr ? 'r' : 's'}${(sp * 1000).toFixed(0)}${!reg && !body ? ' g' + (gyro ? dg.toFixed(1) : '-') : ''} ${by} u${u.toFixed(1)}${stale ? ' ' + stale : ''}` };
    });
    // due sagome della stessa persona: quella completa se è recente e ritrovata con precisione, se no
    // quella rifatta dal secondo thread; l'altra (alt) resta come seconda possibilità per il colpo
    for (const f of list) {
      if (!f.m.anc) continue;
      const o = list.find(q => q !== f && q.m.id === f.m.id && !q.m.anc);
      if (!o) continue;
      const good = !o.stale && o.m.posed && Math.abs(o.age) < 700 && o.u <= Math.max(3, 0.06 * Math.min(o.m.box.w, o.m.box.h));
      (good ? f : o).alt = true;
    }
    // la sagoma della sentinella serve finché il riconoscimento completo non ha la sua di quella persona
    for (const f of list) {
      if (!f.m.scout || f.alt) continue;
      const b = f.m.box, bx = b.x + f.dx, by = b.y + f.dy;
      if (list.some(o => { if (o.m.scout || o.stale || o.alt) return false; const q = o.m.box, w = Math.min(bx + b.w, q.x + o.dx + q.w) - Math.max(bx, q.x + o.dx), h = Math.min(by + b.h, q.y + o.dy + q.h) - Math.max(by, q.y + o.dy); return w > 0 && h > 0 && w * h > 0.4 * Math.min(b.w * b.h, q.w * q.h); })) f.alt = true;
    }
    const age0 = T0.cap - L.cap;
    return { age0, C, list };
  }

  // Sparo: la risposta arriva un attimo dopo (il calcolo si fa sull'immagine di questo istante).
  // info (facoltativo) si riempie con il perché (diag), il tempo (ms) e, se info.xray, la griglia
  // di dove entrano i colpi
  shoot(px, py, tol = 1, info = {}) {
    if (this.mode !== 'sagoma') return Promise.resolve(this.hitAt(px, py, tol));
    const t0 = performance.now();
    if (this.eyeOn && this.cam.ready) return this.eyeShoot(px, py, info);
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
        info.tm = null;
        if (info.xray) info.grid = this.eng.xray(performance.now());
        this.setLive({ list: this.eng.liveMaps(t1), cap: t1, turn: g.turn || 0, rv: g.rv, k: g.k, rot: g.rot, at: performance.now() });
        info.ms = performance.now() - t0;
        res(shot);
      }, 0)));
    }
    return new Promise(res => {
      // l'immagine di questo istante (e la sua miniatura): il calcolo preciso guarda questa
      const g = this.cam.geom(), cap = performance.now();
      this.keepFrame(cap, g);
      const F = this.frames[this.frames.length - 1];
      let bmpP;
      try { bmpP = createImageBitmap(this.cam.video).catch(() => null); } catch (e) { bmpP = Promise.resolve(null); }
      const hint = this.hint && cap - this.hint.at < 60 ? this.hint.list : null;
      const R = { id: ++this.reqId, px, py, tol, info, cap, F, g, bmpP, t0, xray: !!info.xray, end: false, fut: false, hint };
      // colpo già mostrato (subito sulle mappe, o dalla risposta rapida): resta solo da confermare
      R.shown = !!info.shown;
      R.aimR = info.aimR;
      // già mostrato: se il calcolo dirà di no, la sentinella riguarda questa immagine
      if (R.shown && this.scOn) try { R.bmpJ = createImageBitmap(this.cam.video).catch(() => null); } catch (e) {}
      R.drop = () => {
        if (R.sent) { if (this.sgW) this.sgW.postMessage({ t: 'drop', ids: [R.id] }); return; }
        R.bmpP.then(b => { try { b && !R.sent && b.close(); } catch (e) {} });
      };
      // by: chi l'ha deciso ('calcolo' su questa immagine, 'mappa' con le sagome calcolate nel frattempo)
      R.finish = d => {
        if (R.end) return;
        // La sentinella ha guardato la stessa immagine dello sparo con altri occhi: solo il calcolo
        // preciso su quell'immagine, se ha preso qualcuno, può fare a meno di lei
        const hit = !!(d && d.shot);
        if (!hit || d.by !== 'calcolo') {
          if (!R.sure && !R.no && !R.over && this.scOn && (R.scWait || (!hit && R.bmpJ))) {
            // il suo parere sta arrivando: il colpo intanto si vede, si chiude quando lei risponde
            if (hit && !R.shown) { R.shown = true; R.aimR = d.shot.r; if (info.onEarly) info.onEarly(d.shot, 0); }
            if (!R.held) {
              R.held = true;
              if (!R.scWait) this.sgJudge(R);
              setTimeout(() => { R.over = true; R.finish(R.heldD); }, JUDGE_MS);
            }
            R.heldD = d;
            return;
          }
          // il suo sì (tre modelli d'accordo proprio in quel punto) vale anche contro un no
          // (se lì c'è una persona già seguita, si sa anche se ha il telefono)
          if (R.sure) R.sure = this.withWho(R.sure, px, py);
          if (R.sure && !hit) d = { ms: null, ...(d || {}), shot: R.sure, diag: 'hit', by: 'sentinella' };
          // il suo no ferma i colpi presi con sagome di altre immagini (non chi è lontano e piccolo:
          // quello lei può non vederlo)
          else if (R.no && (hit || R.shown) && !((hit ? d.shot.r : R.aimR) < FAR_R)) d = { ms: null, ...(d || {}), shot: null, diag: 'outside', by: 'sentinella' };
        }
        R.end = true;
        if (R.scWait && this.scW) this.scW.postMessage({ t: 'drop', id: R.scId });
        if (R.bmpJ) { R.bmpJ.then(b => { try { b && b.close(); } catch (e) {} }); R.bmpJ = null; }
        info.ms = performance.now() - t0;
        info.inferMs = d ? d.ms : null;
        info.tm = d ? d.tm : null;
        info.diag = d ? d.diag : 'timeout';
        info.grid = d ? d.xray : null;
        info.by = d ? d.by : null;
        res(d ? d.shot : null);
      };
      this.sgQ.push(R);
      // l'immagine va subito al thread a parte: se il colpo non è già deciso, la risposta rapida
      // arriva tra un passo e l'altro di quello che sta calcolando
      bmpP.then(b => {
        if (R.end || !b || !this.sgW) { if (R.end && b) try { b.close(); } catch (e) {} return; }
        R.sent = true;
        this.sgW.postMessage({ t: 'peek', id: R.id, px, py, tol, xray: R.xray, hint, cap, bmp: b, g, look: !R.shown && !NO_PEEK }, [b]);
      });
      // non ancora deciso: la sentinella e, se lì c'è una sagoma nota, il secondo thread
      if (!R.shown) { this.sgScout(R); this.sgLook(R); }
      this.sgPump();
      // chi non è ancora deciso dopo un po' si decide con quello che c'è, senza aspettare il suo turno
      for (const ms of [LOOSE_MS, SETTLE_MS, SHOWN_MS, GIVEUP_MS]) setTimeout(() => { if (!R.end) { this.sgSettle(); this.sgPump(); } }, ms + 5);
      // su un telefono lento il calcolo può metterci un po': aspetto fino a 4 secondi
      setTimeout(() => {
        if (R.end) return;
        this.sgQ = this.sgQ.filter(q => q !== R);
        R.drop();
        R.finish(null);
        if (this.sgFly === R) { this.sgFly = null; this.sgPump(); }
      }, 4000);
    });
  }

  // Manda al thread a parte il prossimo sparo da calcolare: uno solo alla volta e sempre il più nuovo
  // tra quelli non ancora decisi, con la sua immagine: le sagome che tornano sono sempre fresche (per
  // il colpo immediato dei prossimi spari) e decidono quelli prima. Mai uno dopo l'altro: su un
  // telefono caldo un calcolo dura anche un secondo, e una raffica in fila finiva dopo quattro.
  sgPump() {
    if (this.sgFly || !this.sgW) return;
    let R = this.sgQ[0];
    if (!NO_COALESCE) {
      const todo = this.sgQ.filter(q => !q.tried), open = todo.filter(q => !q.shown);
      R = open.length ? open[open.length - 1] : todo[todo.length - 1];
    }
    if (!R) return;
    this.sgQ = this.sgQ.filter(q => q !== R);
    this.sgFly = R;
    R.bmpP.then(bmp => {
      if (this.sgFly !== R) return;
      if (!bmp || !this.sgW) {
        this.sgFly = null;
        R.finish({ shot: null, diag: 'nocam', ms: null, by: 'calcolo' });
        this.sgPump();
        return;
      }
      // (l'immagine il thread a parte ce l'ha già)
      this.sgW.postMessage({ t: 'shoot', id: R.id, shown: R.shown, px: R.px, py: R.py, tol: R.tol, xray: R.xray, hint: R.hint, cap: R.cap, g: R.g, hu: [...this.huIds].filter(([, t]) => performance.now() - t < HU_MAIN_MS).map(([id]) => id) });
    });
  }

  // Gli spari che aspettano il calcolo: con le sagome appena arrivate (di un'immagine di un attimo
  // prima o dopo lo sparo, portate dove erano allo sparo) si decidono adesso, senza aspettare
  sgRedecide() {
    if (!this.sgQ.length || !this.live || NO_QUICK || NO_COALESCE) return;
    this.sgSettle();
    this.sgEarly();
  }

  // Decide gli spari in coda che si possono decidere. Più passa il tempo, meno si pretende: all'inizio
  // solo sagome controllate anche dal secondo parere, dopo LOOSE_MS qualunque sagoma, dopo SETTLE_MS
  // con metà margine dal bordo. Un colpo già mostrato e non smentito a quel punto vale.
  sgSettle() {
    if (NO_COALESCE) return;
    const now = performance.now();
    this.sgQ = this.sgQ.filter(R => {
      if (R.end) return false;
      const age = now - R.t0, loose = age >= SETTLE_MS ? 2 : age >= LOOSE_MS ? 1 : 0;
      const q = this.live && !NO_QUICK ? this.quickAt(R.px, R.py, this.shotTarget(R), loose) : {};
      if (q.aim) R.finish({ shot: { ...q.aim, how: 'mappa' }, diag: 'hit', ms: null, by: 'mappa' });
      else if (q.clear) R.finish({ shot: null, diag: 'noperson', ms: null, by: 'mappa' });
      // già mostrato, nessuna smentita: vale
      else if (age >= SHOWN_MS && R.shown) R.finish({ shot: null, diag: 'hit', ms: null, by: 'mappa' });
      else if (age >= GIVEUP_MS) R.finish({ shot: null, diag: this.live && Math.abs(this.live.cap - R.cap) < 1500 ? 'noperson' : 'timeout', ms: null, by: 'mappa' });
      else return true;
      R.drop();
      return false;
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

// l'occhio sulla scheda grafica: le sue funzioni stanno in occhio.js
Object.defineProperties(Vision.prototype, Object.getOwnPropertyDescriptors(Occhio));
