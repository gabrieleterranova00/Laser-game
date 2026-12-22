// Thread a parte per il riconoscimento delle persone: mentre qui si calcola, il gioco
// (animazioni, tocchi, suoni) continua fluido.
// Messaggi: { t: 'load', opts } · { t: 'frame' | 'shoot', id, bmp, g, px, py, tol } · { t: 'reset' }
// { t: 'peek', id, bmp, … } uno sparo appena fatto: risposta rapida (vedi SagomaEngine.peek), tra un passo e
// l'altro di quello che si sta calcolando; l'immagine resta qui finché arriva 'shoot' (senza bmp) o 'drop'
// Risposte: { t: 'state', person, pose, delegate } · { t: 'done', id, kind, ms, shot, diag, xray, snap, dbg, live }
// { t: 'early', id, aim, ms } risposta rapida, solo se è un sì
// live: mappe dei colpi di ogni persona (per il colpo immediato nel thread principale)
import { SagomaEngine } from './sagoma.js?v=39';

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
  if (d.t === 'peek') { kept.set(d.id, d); if (d.look) looks.push(d); pump(); return; }
  if (d.t === 'drop') { for (const id of d.ids) free(id); return; }
  // fotogrammi, spari e azzeramenti in coda; uno sparo passa davanti ai fotogrammi in attesa
  queue.push(d);
  pump();
};

const queue = [];
let blind = false; // l'ultimo sparo è stato interrotto senza trovare nessuna sagoma
const CUT_MS = 450, LONG_MS = 800;
let busy = false;
// spari di cui ho già l'immagine (kept) e quelli che aspettano la risposta rapida (looks)
const kept = new Map(), looks = [];
function free(id) {
  const d = kept.get(id);
  if (!d) return;
  kept.delete(id);
  const i = looks.indexOf(d);
  if (i >= 0) looks.splice(i, 1);
  try { d.bmp && d.bmp.close(); } catch (e) {}
}
function look(d, dets) {
  if (!eng || d.early || !d.bmp) return;
  const t = performance.now();
  let aim = null;
  // l'ora dell'immagine sull'orologio di qui (i due orologi non hanno la stessa partenza)
  try { aim = eng.peek(d.bmp, d.g, d.px, d.py, (caps.length ? caps[caps.length - 1].t0 - caps[caps.length - 1].cap + d.cap : t), d.hint && d.hint.length ? new Map(d.hint.map(h => [h.id, h])) : null, dets); } catch (e) { console.warn('peek', e); }
  if (!aim) return;
  d.early = true;
  self.postMessage({ t: 'early', id: d.id, aim, ms: performance.now() - t });
}
function doLooks() { while (looks.length) look(looks.pop(), null); }
// per le prove: senza la sagoma subito per chi è appena comparso
const NO_EARLY = new URL(import.meta.url).searchParams.has('noearly');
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
    while (queue.length || looks.length) {
      doLooks();
      if (!queue.length) break;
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
  // la cattura arriva prima con la richiesta rapida
  if (d.t === 'shoot' && !d.bmp) { const k = kept.get(d.id); if (k) { kept.delete(d.id); d = { ...k, ...d, bmp: k.bmp }; const i = looks.indexOf(k); if (i >= 0) looks.splice(i, 1); } }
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
        for (let r = it.next(); !r.done; r = it.next()) {
          steps++;
          // dopo ogni passata di ricerca (immagine intera, lente): chi è appena comparso ha la sagoma subito
          if (r.value === 'det' && !NO_EARLY) {
            const E = eng.earlyMaps(t0);
            for (const m of E) { m.cap = capOf(t0 - m.age); m.boxCap = capOf(t0 - m.seen); }
            if (E.length) self.postMessage({ t: 'live', live: { list: E, cap: d.cap, turn: d.g.turn || 0, rv: d.g.rv, k: d.g.k, rot: d.g.rot, at: performance.now() } });
          }
          await breathe();
          doLooks();
          // è arrivato uno sparo: il resto del fotogramma si salta (lo sparo guarda un'immagine
          // più nuova e ricalcola lui chi è sotto il mirino)
          if (shotWaiting()) { cut = true; it.return(); break; }
        }
        // le sagome di adesso per il colpo immediato (se arriva uno sparo, prima lo sparo)
        // (età misurata dall'immagine: t0 è l'istante in cui il motore l'ha presa in carico)
        // (interrotto dopo la ricerca delle persone: quelle trovate finora valgono lo stesso)
        if (cut ? eng.personsAt === t0 : !shotWaiting()) { const tm = performance.now(); maps = eng.liveMaps(t0); mapMs = performance.now() - tm; }
      } else if (d.t === 'shoot') {
        // dove sono le persone in questa immagine secondo il colpo immediato (per cercarle lì)
        eng.hint = d.hint && d.hint.length ? new Map(d.hint.map(h => [h.id, h])) : null;
        const it = eng.shootSteps(d.bmp, d.g, d.px, d.py, d.tol, t0);
        let seen = null, half = false;
        for (;;) {
          const r = it.next();
          if (r.done) { shot = r.value || null; break; }
          steps++;
          await breathe();
          doLooks();
          // cercate le persone, mancano gli scheletri: le sagome che ci sono servono già (il colpo
          // immediato dei prossimi spari, il secondo thread che le tiene fresche)
          if (!half && eng.personsAt === t0) {
            half = true;
            const L = eng.liveMaps(t0);
            for (const m of L) { m.cap = capOf(t0 - m.age); m.boxCap = capOf(t0 - m.seen); }
            if (L.length) self.postMessage({ t: 'live', live: { list: L, cap: d.cap, turn: d.g.turn || 0, rv: d.g.rv, k: d.g.k, rot: d.g.rot, at: performance.now() } });
          }
          // sta durando troppo e c'è già uno sparo più nuovo da decidere: smetto qui, passo a quello
          // (le sagome calcolate finora valgono; questo si decide con quelle)
          // (o dura da un pezzo e si spara ancora: le sagome per i prossimi colpi invecchiano)
          const el = performance.now() - t0;
          // ma non due volte di fila senza aver trovato nessuno: prima o poi bisogna trovarlo
          if ((d.shown || !blind) && el > (d.shown ? 60 : Math.max(CUT_MS, (eng.detMs || 0) * 3)) && [...kept.values()].some(k => k.cap > d.cap && (k.look && !k.early || el > Math.max(LONG_MS, (eng.detMs || 0) * 5)))) { cut = true; break; }
          // persone appena trovate in questa immagine: la risposta rapida anche per questo sparo,
          // senza aspettare le altre ricerche e gli scheletri
          if (d.look && !d.early && eng.found && eng.found !== seen) { const old = seen || []; seen = eng.found; look(d, seen.filter(q => !old.includes(q))); }
        }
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
  if (d.t === 'shoot') blind = cut && !(maps && maps.length);
  const t1 = performance.now();
  // le mappe valgono per l'immagine catturata in cap (ora del thread principale), con quella
  // rotazione del telefono (turn), quello zoom (k) e quel verso (rot)
  const live = maps ? { list: maps, cap: d.cap, turn: d.g.turn || 0, rv: d.g.rv, k: d.g.k, rot: d.g.rot, at: t1 } : null;
  self.postMessage({ t: 'done', id: d.id, kind: d.t, ms: t1 - t0, mapMs, steps, cut, live, shot, diag, xray, snap: eng ? eng.snapshot(t1) : [], dbg: d.t === 'shoot' && eng ? eng.shotDbg : undefined, fastWhy: d.t === 'shoot' && eng ? eng.fastWhy : undefined, tm: eng ? eng.tm : null }, xray ? [xray.data.buffer] : []);
}
