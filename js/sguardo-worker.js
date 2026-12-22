// Secondo thread, piccolo: tiene fresca la sagoma di chi è sotto il mirino. Il riconoscimento
// completo (sagoma-worker.js: ricerca, scheletri, secondo parere) su un telefono caldo può metterci
// anche un secondo; qui gira solo il segmentatore, molto più leggero, sulla persona già trovata, e
// non deve aspettare l'altro.
// Messaggi: { t: 'load', opts } · { t: 'look', id, bmp, g, cap, q } (q: vedi SagomaEngine.refresh)
// Risposte: { t: 'state', seg } · { t: 'look', id, cap, ms, map }
import { SagomaEngine } from './sagoma.js?v=35';

let eng = null;
const queue = [];
let busy = false;

self.onmessage = e => {
  const d = e.data;
  if (d.t === 'load') {
    try {
      if (!new OffscreenCanvas(4, 4).getContext('2d')) throw new Error('no 2d');
      eng = new SagomaEngine({ ...d.opts, module: true, canvas: (w, h) => new OffscreenCanvas(w, h) });
      eng.loadSeg().then(() => self.postMessage({ t: 'state', seg: eng.segState }));
    } catch (err) {
      self.postMessage({ t: 'state', seg: 'failed' });
    }
    return;
  }
  queue.push(d);
  if (!busy) run();
};

async function run() {
  busy = true;
  while (queue.length) {
    // prima gli spari (il più nuovo), poi l'aggiornamento di sempre
    let i = queue.length - 1;
    while (i > 0 && !queue[i].shot) i--;
    const d = queue.splice(i, 1)[0];
    const t0 = performance.now();
    let map = null;
    try { map = eng.refresh(d.bmp, d.g, d.q); } catch (err) { console.warn('sguardo', err); }
    try { d.bmp.close(); } catch (err) {}
    self.postMessage({ t: 'look', id: d.id, cap: d.cap, ms: performance.now() - t0, map }, map ? [map.data.buffer] : []);
    // lascia arrivare gli spari appena fatti
    if (queue.length) await new Promise(r => setTimeout(r, 0));
  }
  busy = false;
}
