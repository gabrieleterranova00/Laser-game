// Riconoscimento delle stanze, per la modalità Assalto.
// L'host "scansiona" ogni stanza: mentre gira su sé stesso il telefono salva una ventina di
// impronte di quello che vede (vettori del modello MobileNet di MediaPipe, non foto).
// In partita ogni telefono confronta quello che inquadra con le impronte e capisce in che stanza è.

const q = new URLSearchParams(location.search);
const MP_VER = '1.3.0';
const MP_BASE = q.get('mp') || `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}`;
const EMB_MODEL = q.get('embmodel') || 'https://storage.googleapis.com/mediapipe-models/image_embedder/mobilenet_v3_small/float32/1/mobilenet_v3_small.tflite';

// ---- impronte compatte: 1 byte per numero, in base64 ----
export function packVec(v) {
  let m = 1e-9;
  for (let i = 0; i < v.length; i++) m = Math.max(m, Math.abs(v[i]));
  const b = new Uint8Array(v.length);
  for (let i = 0; i < v.length; i++) b[i] = (Math.round((v[i] / m) * 127) + 256) & 255;
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s);
}

export function unpackVec(s) {
  const raw = atob(s);
  const v = new Float32Array(raw.length);
  let n = 0;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    v[i] = c > 127 ? c - 256 : c;
    n += v[i] * v[i];
  }
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}

const dot = (a, b) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};
// somiglianza con una stanza: media delle 3 impronte più vicine
// (skip: salta le impronte vicine a quella n° skip, che durante la scansione sono quasi uguali)
function roomSim(v, vecs, skip = -1) {
  const sims = [];
  for (let i = 0; i < vecs.length; i++) if (skip < 0 || Math.abs(i - skip) > 2) sims.push(dot(v, vecs[i]));
  sims.sort((a, b) => b - a);
  const k = Math.min(3, sims.length);
  let s = 0;
  for (let i = 0; i < k; i++) s += sims[i];
  return k ? s / k : 0;
}

// Prepara le stanze: per ognuna calcola quanto si somigliano tra loro le sue impronte
// (serve per capire quando "assomiglia abbastanza").
export function prepareRooms(list) {
  return list.map(r => {
    const vecs = r.vecs.map(unpackVec);
    let w = 0;
    for (let i = 0; i < vecs.length; i++) w += roomSim(vecs[i], vecs, i);
    return { id: r.id, name: r.name, vecs, within: vecs.length > 6 ? w / vecs.length : 0.8 };
  });
}

// Punteggi di un'immagine rispetto a tutte le stanze, dal più alto
export function scoreRooms(v, rooms) {
  return rooms.map(r => ({ id: r.id, name: r.name, s: roomSim(v, r.vecs), within: r.within })).sort((a, b) => b.s - a.s);
}

// Quanto due stanze scansionate si somigliano (per avvisare se sono troppo uguali)
export function roomOverlap(a, b) {
  let s = 0;
  for (const v of a.vecs) s += roomSim(v, b.vecs);
  return a.vecs.length ? s / a.vecs.length : 0;
}

export class RoomSense {
  constructor(cam) {
    this.cam = cam;
    this.state = 'off';
    this.model = null;
    this.rooms = [];
    this.votes = [];
    this.current = null; // id della stanza in cui sei (null = non so)
    this.best = null; // ultimo punteggio migliore, per mostrarlo
    this.lastAt = 0;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
  }

  async load() {
    if (this.state !== 'off' && this.state !== 'failed') return this.state === 'ready';
    if (this.loading) return this.loading;
    this.state = 'loading';
    this.loading = (async () => {
      try {
        const mp = await import(`${MP_BASE}/vision_bundle.mjs`);
        const fs = await mp.FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
        const opts = d => ({ baseOptions: { modelAssetPath: EMB_MODEL, delegate: d }, runningMode: 'IMAGE', l2Normalize: true });
        try {
          this.model = await mp.ImageEmbedder.createFromOptions(fs, opts('GPU'));
        } catch (e) {
          this.model = await mp.ImageEmbedder.createFromOptions(fs, opts('CPU'));
        }
        this.state = 'ready';
      } catch (e) {
        console.warn('room model', e);
        this.state = 'failed';
      }
      this.loading = null;
      return this.state === 'ready';
    })();
    return this.loading;
  }

  // impronta di quello che vede ora la fotocamera (dritto, come sullo schermo, senza lo zoom della mira)
  frameVec() {
    if (this.state !== 'ready' || !this.cam.ready) return null;
    const g = this.cam.geom();
    const sc = 256 / Math.max(g.W, g.H);
    const cw = Math.round(g.W * sc), ch = Math.round(g.H * sc);
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
    const c = this.ctx;
    const k = (g.k / (this.cam.zoom || 1)) * sc;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.translate(cw / 2, ch / 2);
    c.rotate((-g.rot * Math.PI) / 180);
    c.scale(k, k);
    c.drawImage(this.cam.video, -g.vw / 2, -g.vh / 2);
    try {
      const r = this.model.embed(this.canvas);
      const e = r.embeddings && r.embeddings[0];
      return e && e.floatEmbedding ? Float32Array.from(e.floatEmbedding) : null;
    } catch (e) {
      return null;
    }
  }

  capture() {
    const v = this.frameVec();
    return v ? packVec(v) : null;
  }

  setRooms(list) {
    this.rooms = prepareRooms(list);
    this.votes = [];
    this.current = null;
    this.best = null;
  }

  // da chiamare spesso: ogni mezzo secondo guarda la stanza e vota; vale la stanza con più voti
  step(now) {
    if (this.state !== 'ready' || !this.rooms.length || now - this.lastAt < 450) return;
    this.lastAt = now;
    const v = this.frameVec();
    if (!v) return;
    const sc = scoreRooms(v, this.rooms);
    const b = sc[0], s2 = sc[1] ? sc[1].s : 0;
    this.best = b;
    // deve somigliare abbastanza alla stanza e più che alle altre
    const ok = b.s > Math.max(0.35, b.within * 0.75) && b.s - s2 > 0.015;
    this.votes.push(ok ? b.id : null);
    if (this.votes.length > 5) this.votes.shift();
    const count = {};
    for (const id of this.votes) if (id) count[id] = (count[id] || 0) + 1;
    let cur = null;
    for (const [id, n] of Object.entries(count)) if (n >= 3) cur = id;
    this.current = cur;
  }

  // per piazzare o vedere il disinnescatore basta che la stanza sia uscita in 2 degli ultimi 5 sguardi
  isIn(id) {
    let n = 0;
    for (const v of this.votes) if (v === id) n++;
    return n >= 2;
  }

  has(id) {
    return this.rooms.some(r => r.id === id);
  }

  reset() {
    this.votes = [];
    this.current = null;
    this.best = null;
  }
}
