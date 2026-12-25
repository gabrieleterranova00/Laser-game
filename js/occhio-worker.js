// L'occhio: un solo riconoscitore di sagome (YOLO11s-seg) sulla scheda grafica, in un thread tutto suo.
// Fa da solo il lavoro di rilevatore, secondo parere e segmentatore, in poche decine di millisecondi.
// Guarda ritagli quadrati intorno al mirino: più il ritaglio è piccolo più la persona è ingrandita
// (chi è lontano, chi si vede in una fessura); quello grande serve per chi è molto vicino.
//
// Messaggi: { t: 'load', wasm } → { t: 'state', ok, ep, why }
//   { t: 'look', id, cap, bmp, g, px, py, sides, shot } → per ogni ritaglio (in bmp, già pronti in fila)
//   { t: 'seen', id, cap, shot, side, ms, men: [{ s, tel, box, cut, map, cols }], hit, near, last }
//     tel: quanto è sicuro che abbia un telefono in mano (0 = non si vede)
//     cols: il colore della persona dall'alto in basso, in 12 fasce (rgb), per ritrovare la stessa persona
//     hit: la persona (indice in men) che ha il punto addosso, -1 se nessuna; near: il punto è nel
//     riquadro di una persona ma fuori dalla sua sagoma. Uno sparo si ferma al primo ritaglio che dice sì
//   { t: 'drop' }: butta quello che aspetta
// La versione conta: con quelle dalla 1.21 in poi Safari 26 si mangia la memoria dopo qualche secondo di
// lavoro e chiude la pagina (github.com/microsoft/onnxruntime/issues/26827)
// (?occhio=m32, le prove senza scheda grafica, usa quella nuova: su più thread va solo lì)
const cdn = v => `https://cdn.jsdelivr.net/npm/onnxruntime-web@${v}/dist/`, V = '1.20.1', V_TEST = '1.31.1';
import { clothes } from './abiti.js?v=65';
// lato dell'immagine che guarda il modello (256 per quello più leggero); i ritagli arrivano sempre da SRC
const SRC = 320, NM = 32, NC = 84;
let N = SRC;
// Quando è una persona: un sì molto sicuro, oppure un sì buono e un altro discreto da un'inquadratura
// diversa. Il bracciolo di un divano o un volante visti da vicino arrivano al 73%, ma in una sola
// inquadratura; le persone vere stanno quasi tutte sopra l'80%
let SURE = 0.8, YES = 0.6, ALSO = 0.4;
let ort = null, ses = null, inp = '', dev = null, gin = null, tin = null, pix = null;
const cv = new OffscreenCanvas(N, N), cx = cv.getContext('2d', { willReadFrequently: true });
let buf = new Float32Array(3 * N * N);
// appoggi per le sagome, riusati a ogni giro
const TEL = 4 + 67, TEL_MIN = 0.25; // la riga dei telefoni nell'uscita del modello
const co = new Float32Array(NM), lay = new Float32Array(160 * 160);
const why = e => String((e && e.message) || e).slice(0, 160);

// il modello si scarica una volta sola (poi resta sul telefono)
async function file(url) {
  let c = null;
  try { c = await caches.open('fotone-occhio-3'); const h = await c.match(url); if (h) return await h.arrayBuffer(); } catch (e) {}
  const r = await fetch(url);
  if (!r.ok) throw new Error('file ' + r.status);
  if (c) try { await c.put(url, r.clone()); } catch (e) {}
  return r.arrayBuffer();
}

async function load(d) {
  if (d.cpu) return loadCpu(d.model);
  let ep = 'webgpu', m = d.model;
  if (d.wasm) { ep = 'wasm'; m = d.wasm; } else if (!self.navigator.gpu) throw new Error('niente scheda grafica nel thread');
  const CDN = cdn(d.wasm ? V_TEST : V);
  ort = await import(CDN + 'ort.webgpu.bundle.min.mjs');
  ort.env.wasm.wasmPaths = CDN;
  ort.env.wasm.numThreads = d.wasm && self.crossOriginIsolated ? 4 : 1;
  ort.env.logLevel = 'error';
  const url = new URL(`../models/${m}.onnx`, import.meta.url).href, opt = { executionProviders: [ep], graphOptimizationLevel: 'all' };
  // Sulla scheda grafica il lavoro si registra una volta e poi si ripete uguale: a ogni giro non si crea
  // più niente (prima 200 oggetti a sguardo, troppi per la memoria dell'iPhone)
  if (!d.wasm) try {
    ses = await ort.InferenceSession.create(await file(url), { ...opt, enableGraphCapture: true, preferredOutputLocation: 'gpu-buffer' });
    dev = await ort.env.webgpu.device;
    gin = dev.createBuffer({ size: buf.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    tin = ort.Tensor.fromGpuBuffer(gin, { dataType: 'float32', dims: [1, 3, N, N] });
  } catch (e) { console.warn('occhio: senza registrazione', why(e)); tin = null; if (ses) await ses.release(); ses = null; }
  if (!ses) ses = await ort.InferenceSession.create(await file(url), opt);
  inp = ses.inputNames[0];
  buf.fill(0.5);
  // Quanto ci mette: vale il giro migliore, perché all'avvio il telefono sta ancora preparando il resto.
  // Troppo lento per servire a qualcosa: meglio i riconoscitori di prima
  let ms = 1e9;
  for (let i = 0; i < 8 && (i < 2 || ms > 120); i++) { const t = performance.now(); await infer(); if (i) ms = Math.min(ms, performance.now() - t); }
  if (!Number.isFinite((await infer()).a[0])) throw new Error('numeri sbagliati');
  if (ms > 250 && !d.wasm) throw new Error(`lento (${Math.round(ms)} ms)`);
  return `${ep}${tin ? '+' : ''} ${m} ${Math.round(ms)} ms`;
}

// Senza scheda grafica (Android): il modello piccolo sul processore, in questo thread. La scheda resta
// tutta per lo schermo. Se il telefono è lento anche così, quello con l'immagine più piccola
// (prende meno: 65 colpi buoni su 100 contro 82, quindi solo se serve davvero)
const CPU_MS = 350;
async function loadCpu(m) {
  const CDN = cdn(V_TEST);
  // il modello piccolo dà voti più bassi: con queste soglie sbaglia quanto l'altro (misurato su 190 fotogrammi veri)
  SURE = 0.7; YES = 0.5; ALSO = 0.3;
  ort = await import(CDN + 'ort.wasm.bundle.min.mjs');
  ort.env.wasm.wasmPaths = CDN;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? 2 : 1;
  ort.env.logLevel = 'error';
  let ms = 0;
  for (const name of m === 'v256' ? ['v256'] : ['v320', 'v256']) {
    if (ses) await ses.release();
    N = +name.slice(1);
    cv.width = cv.height = N;
    buf = new Float32Array(3 * N * N).fill(0.5);
    ses = await ort.InferenceSession.create(await file(new URL(`../models/${name}.onnx`, import.meta.url).href), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    inp = ses.inputNames[0];
    ms = 1e9;
    for (let i = 0; i < 5; i++) { const t = performance.now(); await infer(); if (i) ms = Math.min(ms, performance.now() - t); }
    m = name;
    if (ms < CPU_MS) break;
  }
  if (!Number.isFinite((await infer()).a[0])) throw new Error('numeri sbagliati');
  return `cpu ${m} ${Math.round(ms)} ms`;
}

async function infer() {
  if (tin) dev.queue.writeBuffer(gin, 0, buf);
  const o = await ses.run({ [inp]: tin || new ort.Tensor('float32', buf, [1, 3, N, N]) });
  const A = o[ses.outputNames[0]], B = o[ses.outputNames[1]];
  if (tin) { const [a, p] = await Promise.all([A.getData(true), B.getData(true)]); return { a, n: A.dims[2], p, k: B.dims[2] }; }
  return { a: A.data, n: A.dims[2], p: B.data, k: B.dims[2] };
}

// il ritaglio numero i (li prepara il gioco, vedi eyeSend in occhio.js)
function crop(bmp, i) {
  cx.drawImage(bmp, i * SRC, 0, SRC, SRC, 0, 0, N, N);
  const q = pix = cx.getImageData(0, 0, N, N).data, P = N * N;
  for (let i = 0, j = 0; i < P; i++, j += 4) { buf[i] = q[j] / 255; buf[P + i] = q[j + 1] / 255; buf[2 * P + i] = q[j + 2] / 255; }
}

// il colore mediano di una fascia della sagoma (solo la metà centrale: ai lati ci sono braccia e sfondo)
const BANDS = 12, mid = v => v.sort((a, b) => a - b)[v.length >> 1];
function bands(data, cols, rows, c0, r0, k) {
  const z = N / k, out = [];
  for (let b = 0; b < BANDS; b++) {
    const R = [], G = [], B = [];
    for (let r = Math.floor(b * rows / BANDS), e = Math.max(r + 1, Math.floor((b + 1) * rows / BANDS)); r < e; r++) {
      let x0 = -1, x1 = -1;
      for (let c = 0; c < cols; c++) if (data[r * cols + c]) { if (x0 < 0) x0 = c; x1 = c; }
      if (x0 < 0) continue;
      const w = (x1 - x0) / 4;
      for (let c = Math.round(x0 + w); c <= x1 - w; c++) if (data[r * cols + c]) { const i = (Math.floor((r0 + r + 0.5) * z) * N + Math.floor((c0 + c + 0.5) * z)) * 4; R.push(pix[i]); G.push(pix[i + 1]); B.push(pix[i + 2]); }
    }
    out.push(R.length > 2 ? [mid(R), mid(G), mid(B)] : null);
  }
  return out;
}

function people({ a, n, p, k }, px, py, S) {
  const C = [];
  for (let i = 0; i < n; i++) { const s = a[4 * n + i]; if (s >= ALSO) C.push({ i, s, x: a[i], y: a[n + i], w: a[2 * n + i], h: a[3 * n + i] }); }
  C.sort((u, v) => v.s - u.s);
  const K = [];
  for (const b of C) {
    if (K.length >= 6) break;
    if (K.some(q => { const w = Math.min(q.x + q.w / 2, b.x + b.w / 2) - Math.max(q.x - q.w / 2, b.x - b.w / 2), h = Math.min(q.y + q.h / 2, b.y + b.h / 2) - Math.max(q.y - q.h / 2, b.y - b.h / 2); return w > 0 && h > 0 && w * h > 0.6 * (q.w * q.h + b.w * b.h - w * h); })) continue;
    K.push(b);
  }
  // i telefoni: dallo stesso calcolo, non costano niente
  const T = [];
  for (let i = 0; i < n; i++) if (a[TEL * n + i] >= TEL_MIN) T.push({ s: a[TEL * n + i], x: a[i], y: a[n + i], w: a[2 * n + i], h: a[3 * n + i] });
  const f = k / N, f1 = N / k, st = S / k, X0 = px - S / 2, Y0 = py - S / 2, KK = k * k, men = [];
  let hit = -1, near = false;
  for (const b of K) {
    const c0 = Math.max(0, Math.floor((b.x - b.w / 2) * f)), c1 = Math.min(k, Math.ceil((b.x + b.w / 2) * f)), r0 = Math.max(0, Math.floor((b.y - b.h / 2) * f)), r1 = Math.min(k, Math.ceil((b.y + b.h / 2) * f));
    const cols = c1 - c0, rows = r1 - r0;
    if (cols < 2 || rows < 2) continue;
    const n2 = cols * rows, L = n2 <= lay.length ? lay.fill(0, 0, n2) : new Float32Array(n2), data = new Uint8Array(n2);
    for (let j = 0; j < NM; j++) co[j] = a[(NC + j) * n + b.i];
    for (let j = 0; j < NM; j++) { const v = co[j], o = j * KK; for (let r = 0; r < rows; r++) { let q = o + (r0 + r) * k + c0, t = r * cols; for (let c = 0; c < cols; c++) L[t++] += v * p[q++]; } }
    let m = 0;
    for (let i = 0; i < n2; i++) if (L[i] > 0) { data[i] = 1; m++; }
    if (m < 6) continue;
    // il punto dello sparo: le quattro celle al centro devono essere tutte corpo
    const h = k >> 1, at = (r, c) => r >= r0 && r < r1 && c >= c0 && c < c1 && data[(r - r0) * cols + c - c0];
    const on = at(h - 1, h - 1) && at(h - 1, h) && at(h, h - 1) && at(h, h);
    if (on && hit < 0) hit = men.length;
    if (b.s >= YES && c0 <= h && c1 > h - 1 && r0 <= h && r1 > h - 1) near = true;
    const e = 3;
    // ha un telefono in mano? (dentro il suo riquadro, e non grande quanto lui)
    let tel = 0;
    for (const t of T) if (t.s > tel && Math.abs(t.x - b.x) < b.w * 0.55 && Math.abs(t.y - b.y) < b.h * 0.5 && t.w < b.w * 0.8 && t.h < b.h * 0.5) tel = t.s;
    men.push({ s: b.s, tel, box: { x: X0 + (b.x - b.w / 2) * S / N, y: Y0 + (b.y - b.h / 2) * S / N, w: b.w * S / N, h: b.h * S / N },
      // lati del riquadro tagliati dal bordo del ritaglio: lì la persona continua
      cut: { l: b.x - b.w / 2 < e, r: b.x + b.w / 2 > N - e, t: b.y - b.h / 2 < e, b: b.y + b.h / 2 > N - e }, cols: bands(data, cols, rows, c0, r0, k),
      // i vestiti: tutti i colori del busto (vedi abiti.js)
      wear: clothes(data, cols, rows, b.y - b.h / 2 < e, pix, N, N, (c, r) => ({ x: (c0 + c) * f1, y: (r0 + r) * f1 }), f1),
      map: { x0: X0 + c0 * st, y0: Y0 + r0 * st, step: st, cols, rows, data } });
  }
  return { men, hit, near: near && hit < 0 };
}

const queue = [];
let busy = false;
async function run() {
  busy = true;
  while (queue.length) {
    // prima gli spari, dal più vecchio (ognuno dura poco); poi lo sguardo di sempre
    let i = queue.findIndex(d => d.shot);
    if (i < 0) i = queue.length - 1;
    const d = queue.splice(i, 1)[0];
    const sides = d.sides.slice();
    let near = false;
    const said = [];
    try {
      while (sides.length) {
        const f = sides[0], at = d.sides.length - sides.length, S = f * Math.min(d.g.W, d.g.H), t0 = performance.now();
        sides.shift();
        crop(d.bmp, at);
        const r = people(await infer(), d.px, d.py, S);
        // lo sparo: il sì di questa inquadratura da solo, o insieme a quello di una di prima
        if (d.shot && r.hit >= 0) {
          said.push(r.men[r.hit].s);
          said.sort((a, b) => b - a);
          if (!(said[0] >= SURE || (said[0] >= YES && said[1] >= ALSO))) r.hit = -1;
        }
        near = near || r.near;
        const last = !sides.length || (d.shot && r.hit >= 0);
        self.postMessage({ t: 'seen', id: d.id, cap: d.cap, shot: !!d.shot, side: f, ms: performance.now() - t0, men: r.men, hit: r.hit, near, last }, r.men.map(m => m.map.data.buffer));
        if (last) break;
      }
    } catch (e) { self.postMessage({ t: 'err', id: d.id, why: why(e) }); }
    try { d.bmp.close(); } catch (e) {}
  }
  busy = false;
}

self.onmessage = async e => {
  const d = e.data;
  if (d.t === 'load') {
    try { self.postMessage({ t: 'state', ok: true, ep: await load(d) }); } catch (err) { self.postMessage({ t: 'state', ok: false, why: why(err) }); }
    return;
  }
  if (d.t === 'drop') { for (const q of queue.splice(0)) try { q.bmp.close(); } catch (err) {} return; }
  // uno sguardo vecchio non serve più se ce n'è uno nuovo
  if (!d.shot) for (let i = queue.length - 1; i >= 0; i--) if (!queue[i].shot) { const q = queue.splice(i, 1)[0]; try { q.bmp.close(); } catch (err) {} self.postMessage({ t: 'err', id: q.id, why: 'saltato' }); }
  queue.push(d);
  if (!busy) run();
};
