// Prova di velocità: un solo riconoscitore (sagome di persone) sulla scheda grafica, in un thread a parte.
const V = '1.31.1', CDN = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${V}/dist/`;
const N = 320;
let ort = null, ses = null, name = '';
const cv = new OffscreenCanvas(N, N), cx = cv.getContext('2d', { willReadFrequently: true });
const buf = new Float32Array(3 * N * N);
const why = e => String((e && e.message) || e).slice(0, 160);

async function load(d) {
  if (!ort) { ort = await import(CDN + 'ort.webgpu.bundle.min.mjs'); ort.env.wasm.wasmPaths = CDN; ort.env.wasm.numThreads = 1; ort.env.logLevel = 'error'; }
  if (ses) { await ses.release(); ses = null; }
  const t0 = performance.now();
  const r = await fetch(d.url);
  if (!r.ok) throw new Error('file ' + r.status);
  const b = await r.arrayBuffer(), t1 = performance.now();
  ses = await ort.InferenceSession.create(b, { executionProviders: [d.ep], graphOptimizationLevel: 'all' });
  name = ses.inputNames[0];
  buf.fill(0.5);
  await infer();
  return { down: Math.round(t1 - t0), prep: Math.round(performance.now() - t1) };
}

async function infer() {
  const o = await ses.run({ [name]: new ort.Tensor('float32', buf, [1, 3, N, N]) });
  const A = o[ses.outputNames[0]], B = o[ses.outputNames[1]];
  return { a: A.data, n: A.dims[2], p: B.data, k: B.dims[2] };
}

// Persona nel punto centrale del ritaglio: riquadro sopra il punto e sagoma accesa proprio lì
function centre({ a, n, p, k }) {
  let best = 0, bi = -1;
  const c = k >> 1, K = k * k;
  for (let i = 0; i < n; i++) {
    const s = a[4 * n + i];
    if (s <= best || s < 0.05 || Math.abs(a[i] - N / 2) > a[2 * n + i] / 2 || Math.abs(a[n + i] - N / 2) > a[3 * n + i] / 2) continue;
    let v = 0;
    for (const [y, x] of [[c - 1, c - 1], [c - 1, c], [c, c - 1], [c, c]]) { let m = 0; for (let j = 0; j < 32; j++) m += a[(84 + j) * n + i] * p[j * K + y * k + x]; v += 1 / (1 + Math.exp(-m)); }
    if (v / 4 > 0.5) { best = s; bi = i; }
  }
  let mask = null;
  if (bi >= 0) {
    mask = new Uint8Array(K);
    const x0 = (a[bi] - a[2 * n + bi] / 2) * k / N, x1 = (a[bi] + a[2 * n + bi] / 2) * k / N, y0 = (a[n + bi] - a[3 * n + bi] / 2) * k / N, y1 = (a[n + bi] + a[3 * n + bi] / 2) * k / N;
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(k, y1); y++) for (let x = Math.max(0, Math.floor(x0)); x < Math.min(k, x1); x++) { let m = 0; for (let j = 0; j < 32; j++) m += a[(84 + j) * n + bi] * p[j * K + y * k + x]; if (m > 0) mask[y * k + x] = 1; }
  }
  return { s: best, mask, k };
}

self.onmessage = async e => {
  const d = e.data;
  try {
    if (d.t === 'load') { self.postMessage({ t: 'ready', id: d.id, ...(await load(d)) }); return; }
    const t0 = performance.now(), S = d.side;
    cx.fillStyle = '#000';
    cx.fillRect(0, 0, N, N);
    cx.drawImage(d.bmp, (d.bmp.width - S) / 2, (d.bmp.height - S) / 2, S, S, 0, 0, N, N);
    d.bmp.close();
    const q = cx.getImageData(0, 0, N, N).data, P = N * N;
    for (let i = 0, j = 0; i < P; i++, j += 4) { buf[i] = q[j] / 255; buf[P + i] = q[j + 1] / 255; buf[2 * P + i] = q[j + 2] / 255; }
    const t1 = performance.now(), o = await infer(), t2 = performance.now(), r = centre(o);
    self.postMessage({ t: 'out', id: d.id, pre: t1 - t0, gpu: t2 - t1, post: performance.now() - t2, ...r }, r.mask ? [r.mask.buffer] : []);
  } catch (err) { self.postMessage({ t: 'err', id: d.id, why: why(err) }); }
};
