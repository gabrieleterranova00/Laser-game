// Thread a parte per il riconoscimento delle persone: mentre qui si calcola, il gioco
// (animazioni, tocchi, suoni) continua fluido.
// Messaggi: { t: 'load', opts } · { t: 'frame' | 'shoot', id, bmp, g, px, py, tol } · { t: 'reset' }
// Risposte: { t: 'state', person, pose, delegate } · { t: 'done', id, kind, ms, shot, diag, xray, snap, dbg }
import { SagomaEngine } from './sagoma.js?v=31';

let eng = null;

function state() {
  self.postMessage({ t: 'state', person: eng.personState, pose: eng.poseState, delegate: eng.delegate });
}

self.onmessage = e => {
  const d = e.data;
  if (d.t === 'load') {
    if (eng) { state(); return; }
    try {
      if (typeof OffscreenCanvas === 'undefined') throw new Error('no OffscreenCanvas');
      // controllo che si possa davvero disegnare (Safari vecchi hanno OffscreenCanvas senza 2D)
      if (!new OffscreenCanvas(4, 4).getContext('2d')) throw new Error('no 2d');
    } catch (err) {
      self.postMessage({ t: 'state', person: 'failed', pose: 'failed', fatal: String(err && err.message || err) });
      return;
    }
    eng = new SagomaEngine({ ...d.opts, module: true, canvas: (w, h) => new OffscreenCanvas(w, h) });
    eng.onState = state;
    eng.load();
    return;
  }
  // fotogrammi, spari e azzeramenti in coda; uno sparo passa davanti ai fotogrammi in attesa
  queue.push(d);
  pump();
};

const queue = [];
let busy = false;
// lascia arrivare i messaggi in attesa (uno sparo appena toccato) tra un pezzo di calcolo e l'altro
const breathe = () => new Promise(r => setTimeout(r, 0));
const shotWaiting = () => queue.some(q => q.t === 'shoot');

async function pump() {
  if (busy) return;
  busy = true;
  try {
    while (queue.length) {
      let i = queue.findIndex(q => q.t === 'shoot');
      if (i < 0) i = 0;
      const d = queue.splice(i, 1)[0];
      await run(d);
    }
  } finally {
    busy = false;
  }
}

async function run(d) {
  if (d.t === 'reset') { if (eng) eng.reset(); return; }
  const t0 = performance.now();
  let shot = null, diag = null, xray = null, steps = 0, cut = false;
  try {
    if (eng) {
      if (d.t === 'frame') {
        const it = eng.frameSteps(d.bmp, d.g, t0, 2);
        while (!it.next().done) {
          steps++;
          await breathe();
          // è arrivato uno sparo: il resto del fotogramma si salta (lo sparo guarda un'immagine
          // più nuova e ricalcola lui chi è sotto il mirino)
          if (shotWaiting()) { cut = true; it.return(); break; }
        }
      } else if (d.t === 'shoot') {
        shot = eng.shoot(d.bmp, d.g, d.px, d.py, d.tol, t0);
        diag = eng.diag;
        if (d.xray) xray = eng.xray(performance.now());
      }
    }
  } catch (err) {
    console.warn('sagoma', err);
  }
  try { d.bmp && d.bmp.close(); } catch (err) {}
  const t1 = performance.now();
  self.postMessage({ t: 'done', id: d.id, kind: d.t, ms: t1 - t0, steps, cut, shot, diag, xray, snap: eng ? eng.snapshot(t1) : [], dbg: d.t === 'shoot' && eng ? eng.shotDbg : undefined, fastWhy: d.t === 'shoot' && eng ? eng.fastWhy : undefined }, xray ? [xray.data.buffer] : []);
}
