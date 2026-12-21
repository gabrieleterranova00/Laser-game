// Thread a parte per il riconoscimento delle persone: mentre qui si calcola, il gioco
// (animazioni, tocchi, suoni) continua fluido.
// Messaggi: { t: 'load', opts } · { t: 'frame' | 'shoot', id, bmp, g, px, py, tol } · { t: 'reset' }
// Risposte: { t: 'state', person, pose, delegate } · { t: 'done', id, kind, ms, shot, diag, xray, snap, dbg, live }
// live: mappe dei colpi di ogni persona (per il colpo immediato nel thread principale)
import { SagomaEngine } from './sagoma.js?v=34';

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
// per le prove: telefono lento (ogni calcolo dura almeno lag ms in più)
const LAG = +new URL(import.meta.url).searchParams.get('lag') || 0;
// istante in cui il motore ha preso in carico ogni immagine (t0) → ora della sua cattura nel thread
// principale (cap): ogni mappa dice da quale immagine viene la sagoma e da quale il riquadro
const caps = [];
const capOf = t => { for (let i = caps.length - 1; i >= 0; i--) if (Math.abs(caps[i].t0 - t) < 3) return caps[i].cap; return null; };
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
  if (LAG && d.t !== 'reset') await new Promise(r => setTimeout(r, LAG));
  const t0 = performance.now();
  if (d.cap != null) { caps.push({ t0, cap: d.cap }); if (caps.length > 40) caps.shift(); }
  let shot = null, diag = null, xray = null, steps = 0, cut = false, maps = null, mapMs = 0;
  if (eng) eng.tm = {};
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
        // le sagome di adesso per il colpo immediato (se arriva uno sparo, prima lo sparo)
        // (età misurata dall'immagine: t0 è l'istante in cui il motore l'ha presa in carico)
        if (!cut && !shotWaiting()) { const tm = performance.now(); maps = eng.liveMaps(t0); mapMs = performance.now() - tm; }
      } else if (d.t === 'shoot') {
        // dove sono le persone in questa immagine secondo il colpo immediato (per cercarle lì)
        eng.hint = d.hint && d.hint.length ? new Map(d.hint.map(h => [h.id, h])) : null;
        shot = eng.shoot(d.bmp, d.g, d.px, d.py, d.tol, t0);
        diag = eng.diag;
        eng.hint = null;
        if (d.xray) xray = eng.xray(performance.now());
        // dopo lo sparo le sagome sono le più fresche (calcolate sull'immagine dello sparo)
        const tm = performance.now();
        maps = eng.liveMaps(t0);
        mapMs = performance.now() - tm;
      }
    }
  } catch (err) {
    console.warn('sagoma', err);
  }
  try { d.bmp && d.bmp.close(); } catch (err) {}
  // da quale immagine viene la sagoma (cap) e da quale il riquadro (boxCap) di ogni mappa
  if (maps) for (const m of maps) { m.cap = capOf(t0 - m.age); m.boxCap = capOf(t0 - m.seen); }
  const t1 = performance.now();
  // le mappe valgono per l'immagine catturata in cap (ora del thread principale), con quella
  // rotazione del telefono (turn), quello zoom (k) e quel verso (rot)
  const live = maps ? { list: maps, cap: d.cap, turn: d.g.turn || 0, rv: d.g.rv, k: d.g.k, rot: d.g.rot, at: t1 } : null;
  self.postMessage({ t: 'done', id: d.id, kind: d.t, ms: t1 - t0, mapMs, steps, cut, live, shot, diag, xray, snap: eng ? eng.snapshot(t1) : [], dbg: d.t === 'shoot' && eng ? eng.shotDbg : undefined, fastWhy: d.t === 'shoot' && eng ? eng.fastWhy : undefined, tm: eng ? eng.tm : null }, xray ? [xray.data.buffer] : []);
}
