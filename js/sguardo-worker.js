// Secondo thread, piccolo: tiene fresca la sagoma di chi è sotto il mirino. Il riconoscimento
// completo (sagoma-worker.js: ricerca, scheletri, secondo parere) su un telefono caldo può metterci
// anche un secondo; qui gira solo il segmentatore, molto più leggero, sulla persona già trovata, e
// non deve aspettare l'altro.
// È anche la sentinella: quando sotto il mirino non c'è nessuna sagoma nota, cerca lì chi è appena
// comparso (SagomaEngine.scoutSteps), senza aspettare il riconoscimento completo.
// Messaggi: { t: 'scout', id, bmp, g, cap, px, py, shot } → { t: 'scout', id, cap, ms, map }
// Messaggi: { t: 'load', opts } · { t: 'look', id, bmp, g, cap, q } (q: vedi SagomaEngine.refresh)
// Risposte: { t: 'state', seg } · { t: 'look', id, cap, ms, map }
import { SagomaEngine } from './sagoma.js?v=40';

let eng = null;
const queue = [];
let busy = false;

self.onmessage = e => {
  const d = e.data;
  if (d.t === 'load') {
    try {
      if (!new OffscreenCanvas(4, 4).getContext('2d')) throw new Error('no 2d');
      eng = new SagomaEngine({ ...d.opts, module: true, canvas: (w, h) => new OffscreenCanvas(w, h) });
      const st = () => self.postMessage({ t: 'state', seg: eng.segState, scout: eng.segState === 'ready' && eng.personState === 'ready' && eng.verState === 'ready' });
      // (in un thread i modelli vanno creati tutti insieme: dopo il primo il motore non si ricarica.
      // La sentinella è facoltativa: se i suoi non si caricano resta tutto come prima)
      Promise.all([eng.loadSeg().then(st), ...(d.noScout ? [] : [eng.loadPerson(), eng.loadVer()])]).then(st);
    } catch (err) {
      self.postMessage({ t: 'state', seg: 'failed' });
    }
    return;
  }
  // una ricerca per uno sparo più nuovo sostituisce quella di prima (la sua sagoma vale anche per
  // gli spari di un attimo fa)
  if (d.t === 'scout' && !d.judge) for (let i = queue.length - 1; i >= 0; i--) if (queue[i].t === 'scout' && !queue[i].judge) { const o = queue.splice(i, 1)[0]; try { o.bmp.close(); } catch (err) {} self.postMessage({ t: 'scout', id: o.id, cap: o.cap, ms: 0, map: null }); }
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
    const t0 = performance.now();
    let map = null, no = false;
    if (d.t === 'scout') {
      try {
        const it = eng.scoutSteps(d.bmp, d.g, d.px, d.py, d.shot);
        for (;;) {
          const r = it.next();
          if (r.done) { map = r.value || null; no = !!d.shot && eng.scNo && !(map && map.yes); break; }
          // primo sì per lo sparo (rilevatore e segmentatore): il colpo si può già vedere
          if (d.shot && r.value.yes) self.postMessage({ t: 'scout', id: d.id, cap: d.cap, part: true, yes: r.value.yes });
          await new Promise(q => setTimeout(q, 0));
          // intanto le sagome note da rinfrescare (pochi millisecondi) non aspettano la fine
          for (let k = queue.length - 1; k >= 0; k--) if (queue[k].t === 'look') look(queue.splice(k, 1)[0]);
          // è arrivato uno sparo: la ricerca di sempre lascia il posto
          if (!d.shot && queue.some(q => q.shot)) { it.return(); break; }
        }
      } catch (err) { console.warn('sentinella', err); }
      try { d.bmp.close(); } catch (err) {}
      self.postMessage({ t: 'scout', id: d.id, cap: d.cap, ms: performance.now() - t0, map: map && map.data ? map : null, yes: map ? map.yes : 0, no, why: eng.scWhy, T: eng.scT }, map && map.data ? [map.data.buffer] : []);
      continue;
    }
    look(d);
    // lascia arrivare gli spari appena fatti
    if (queue.length) await new Promise(r => setTimeout(r, 0));
  }
  busy = false;
}
