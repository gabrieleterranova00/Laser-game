// Secondo thread, piccolo: tiene fresca la sagoma di chi è sotto il mirino. Il riconoscimento
// completo (sagoma-worker.js: ricerca, scheletri, secondo parere) su un telefono caldo può metterci
// anche un secondo; qui gira solo il segmentatore, molto più leggero, sulla persona già trovata, e
// non deve aspettare l'altro.
// Un'altra copia (load con scout) fa la sentinella: a ogni sparo non ancora deciso cerca chi c'è proprio
// lì (SagomaEngine.scoutSteps), senza aspettare il riconoscimento completo.
// Messaggi: { t: 'scout', id, bmp, g, cap, px, py, judge } → { t: 'scout', id, cap, map, yes, no, part }
// Messaggi: { t: 'load', opts } · { t: 'look', id, bmp, g, cap, q } (q: vedi SagomaEngine.refresh)
// Risposte: { t: 'state', seg } · { t: 'look', id, cap, ms, map }
import { SagomaEngine } from './sagoma.js?v=42';

let eng = null;
const queue = [];
let busy = false;

self.onmessage = e => {
  const d = e.data;
  if (d.t === 'load') {
    try {
      if (!new OffscreenCanvas(4, 4).getContext('2d')) throw new Error('no 2d');
      // (la sentinella sul processore: la scheda grafica è già del riconoscimento completo, e lì i due si
      // aspetterebbero a vicenda)
      eng = new SagomaEngine({ ...d.opts, ...(d.scout ? { first: 'CPU' } : {}), module: true, canvas: (w, h) => new OffscreenCanvas(w, h) });
      const st = () => self.postMessage({ t: 'state', seg: eng.segState, scout: eng.segState === 'ready' && eng.personState === 'ready' && eng.verState === 'ready' });
      // (in un thread i modelli vanno creati tutti insieme: dopo il primo il motore non si ricarica.
      // La sentinella è facoltativa: se i suoi non si caricano resta tutto come prima)
      Promise.all([eng.loadSeg().then(st), ...(d.scout ? [eng.loadPerson(), eng.loadVer()] : [])]).then(() => { if (d.scout && eng.personState === 'ready' && eng.verState === 'ready') eng.warmScout(); st(); });
    } catch (err) {
      self.postMessage({ t: 'state', seg: 'failed' });
    }
    return;
  }
  // una ricerca per uno sparo più nuovo sostituisce quella di prima (la sua sagoma vale anche per
  // gli spari di un attimo fa)
  if (d.t === 'scout' && !d.judge) for (let i = queue.length - 1; i >= 0; i--) if (queue[i].t === 'scout' && !queue[i].judge) { const o = queue.splice(i, 1)[0]; try { o.bmp.close(); } catch (err) {} self.postMessage({ t: 'scout', id: o.id, cap: o.cap, map: null }); }
  queue.push(d);
  if (!busy) run();
};

function look(d) {
  const t0 = performance.now();
  let map = null;
  try { map = eng.refresh(d.bmp, d.g, d.q); } catch (err) { console.warn('sguardo', err); }
  try { d.bmp.close(); } catch (err) {}
  self.postMessage({ t: 'look', id: d.id, cap: d.cap, ms: performance.now() - t0, map }, map ? [map.data.buffer] : []);
}

async function run() {
  busy = true;
  while (queue.length) {
    // prima gli spari (il più nuovo), poi l'aggiornamento di sempre
    let i = queue.length - 1;
    while (i > 0 && !queue[i].shot) i--;
    const d = queue.splice(i, 1)[0];
    let map = null, no = false;
    if (d.t === 'scout') {
      try {
        const it = eng.scoutSteps(d.bmp, d.g, d.px, d.py);
        for (;;) {
          const r = it.next();
          if (r.done) { map = r.value || null; no = eng.scNo && !(map && map.yes); break; }
          // primo sì per lo sparo (rilevatore e segmentatore): il colpo si può già vedere
          if (r.value.yes) self.postMessage({ t: 'scout', id: d.id, cap: d.cap, part: true, yes: r.value.yes, T: eng.scT });
          await new Promise(q => setTimeout(q, 0));
        }
      } catch (err) { console.warn('sentinella', err); }
      try { d.bmp.close(); } catch (err) {}
      self.postMessage({ t: 'scout', id: d.id, cap: d.cap, map: map && map.data ? map : null, yes: map ? map.yes : 0, no, T: eng.scT }, map && map.data ? [map.data.buffer] : []);
      continue;
    }
    look(d);
    // lascia arrivare gli spari appena fatti
    if (queue.length) await new Promise(r => setTimeout(r, 0));
  }
  busy = false;
}
