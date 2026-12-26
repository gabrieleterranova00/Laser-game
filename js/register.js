// Quanto si è spostata la scena tra due immagini (colpo immediato): miniature in bianco e nero di
// quello che si vede sullo schermo, confrontate a varie distanze (correlazione), dalla più piccola
// alla più grande. Serve a portare la sagoma calcolata su un'immagine di un attimo fa dove la
// persona è adesso sullo schermo, anche se nel frattempo il telefono si è mosso.

// Miniatura: luminosità media di ogni quadratino 2×2 dell'immagine (RGBA, larga w, alta h)
export function lumaHalf(d, w, h) {
  const tw = w >> 1, th = h >> 1, L = new Float32Array(tw * th);
  for (let y = 0; y < th; y++) {
    const r0 = (2 * y) * w * 4, r1 = r0 + w * 4;
    for (let x = 0; x < tw; x++) {
      const a = r0 + 8 * x, b = r1 + 8 * x;
      L[y * tw + x] = (d[a] * 0.299 + d[a + 1] * 0.587 + d[a + 2] * 0.114 +
        d[a + 4] * 0.299 + d[a + 5] * 0.587 + d[a + 6] * 0.114 +
        d[b] * 0.299 + d[b + 1] * 0.587 + d[b + 2] * 0.114 +
        d[b + 4] * 0.299 + d[b + 5] * 0.587 + d[b + 6] * 0.114) * 0.25;
    }
  }
  return { L, w: tw, h: th };
}

const half = T => T.half || (T.half = down({ L: T.L, w: T.w, h: T.h }));
// metà larghezza e metà altezza (media di 2×2), anche dei pesi
function down(T) {
  const w = T.w >> 1, h = T.h >> 1, L = new Float32Array(w * h), W = T.W ? new Float32Array(w * h) : null;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = 2 * y * T.w + 2 * x, j = i + T.w;
    L[y * w + x] = (T.L[i] + T.L[i + 1] + T.L[j] + T.L[j + 1]) * 0.25;
    if (W) W[y * w + x] = (T.W[i] + T.W[i + 1] + T.W[j] + T.W[j + 1]) * 0.25;
  }
  return { L, W, w, h };
}

// il rettangolo dove i pesi non sono zero: fuori non c'è niente da sommare (una persona copre una piccola
// parte della miniatura: si fa molto meno lavoro e il risultato è lo stesso)
function extent({ W, w, h }) {
  if (!W) return { x0: 0, x1: w, y0: 0, y1: h };
  let x0 = w, x1 = 0, y0 = h, y1 = 0;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (W[i]) { if (x < x0) x0 = x; if (x >= x1) x1 = x + 1; if (y < y0) y0 = y; y1 = y + 1; }
  return { x0, x1, y0, y1 };
}

// correlazione tra a e b spostata di (ox, oy) (il punto x di a è in x + ox in b), solo dove si
// sovrappongono, pesata (W di a: le persone contano poco, si muovono per conto loro)
function ncc(a, b, ox, oy) {
  const V = a.V || (a.V = extent(a));
  const x0 = Math.max(V.x0, -ox), x1 = Math.min(V.x1, b.w - ox), y0 = Math.max(V.y0, -oy), y1 = Math.min(V.y1, b.h - oy);
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  const A = a.L, B = b.L, W = a.W;
  for (let y = y0; y < y1; y++) {
    let i = y * a.w + x0, j = (y + oy) * b.w + x0 + ox;
    for (let x = x0; x < x1; x++, i++, j++) {
      const w = W ? W[i] : 1;
      if (!w) continue;
      const p = A[i], q = B[j];
      n += w; sa += w * p; sb += w * q; saa += w * p * p; sbb += w * q * q; sab += w * p * q;
    }
  }
  if (n <= 0) return { c: -1, n: 0 };
  const va = saa - sa * sa / n, vb = sbb - sb * sb / n;
  if (va <= 1e-6 || vb <= 1e-6) return { c: -1, n };
  return { c: (sab - sa * sb / n) / Math.sqrt(va * vb), n };
}

// Spostamento della scena da a (immagine della mappa) a b (adesso), in pixel della miniatura:
// { dx, dy, c } oppure { fail } se non si può dire con sicurezza: 'flat' (immagine uniforme o quasi
// tutta persone: non dice niente), 'lost' (non si ritrova: telefono mosso troppo, o così veloce da
// sfocare, scena cambiata), 'ambig' (due spostamenti vanno bene uguale: piastrelle, righe).
// a.W (facoltativo): peso di ogni pixel di a (0..1).
// Opzioni: rx, ry spostamento massimo nella miniatura più piccola (un quarto), min correlazione.
export function register(a, b, o = {}) {
  if (!a || !b || a.w !== b.w || a.h !== b.h || a.w < 16 || a.h < 12) return { fail: 'flat' };
  a = { L: a.L, W: a.W, w: a.w, h: a.h };
  const rx = o.rx || 7, ry = o.ry || 6, minC = o.min || 0.6, minW = o.minW != null ? o.minW : 0.2, minN = o.minN || 0.4;
  // quanta parte conta (non tutta persone) e c'è abbastanza disegno (non un muro bianco)
  let tw = 0, s = 0, ss = 0;
  for (let i = 0; i < a.L.length; i++) { const w = a.W ? a.W[i] : 1; tw += w; s += w * a.L[i]; ss += w * a.L[i] * a.L[i]; }
  if (tw < a.L.length * minW || tw < 12) return { fail: 'flat', tw: tw / a.L.length };
  const sd = Math.sqrt(Math.max(0, ss / tw - (s / tw) * (s / tw)));
  if (sd < 4) return { fail: 'flat', sd };
  // (le riduzioni dell'immagine di adesso servono a più confronti: si fanno una volta)
  const a1 = down(a), b1 = half(b), a2 = down(a1), b2 = half(b1);
  const tot2 = a2.W ? a2.W.reduce((p, q) => p + q, 0) : a2.L.length;
  // 1) miniatura più piccola: tutti gli spostamenti; tengo i migliori tre punti (massimi locali)
  const gw = 2 * rx + 1, sc = new Float32Array(gw * (2 * ry + 1)).fill(-2);
  for (let oy = -ry; oy <= ry; oy++) for (let ox = -rx; ox <= rx; ox++) {
    const r = ncc(a2, b2, ox, oy);
    if (r.n >= tot2 * minN) sc[(oy + ry) * gw + ox + rx] = r.c;
  }
  const cands = [];
  for (let oy = -ry; oy <= ry; oy++) for (let ox = -rx; ox <= rx; ox++) {
    const v = sc[(oy + ry) * gw + ox + rx];
    if (v < 0.2) continue;
    let top = true;
    for (let j = -1; j <= 1 && top; j++) for (let i = -1; i <= 1; i++) {
      if (!i && !j) continue;
      const X = ox + i, Y = oy + j;
      if (X < -rx || X > rx || Y < -ry || Y > ry) continue;
      if (sc[(Y + ry) * gw + X + rx] > v) { top = false; break; }
    }
    if (top) cands.push({ ox, oy, v });
  }
  if (!cands.length) return { fail: 'lost' };
  cands.sort((p, q) => q.v - p.v);
  // 2) ogni candidato affinato sulle miniature più grandi
  const res = [];
  const tot0 = a.W ? a.W.reduce((p, q) => p + q, 0) : a.L.length;
  for (const k of cands.slice(0, 3)) {
    let bx = 2 * k.ox, by = 2 * k.oy, bc = -2;
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
      const r = ncc(a1, b1, 2 * k.ox + i, 2 * k.oy + j);
      if (r.c > bc) { bc = r.c; bx = 2 * k.ox + i; by = 2 * k.oy + j; }
    }
    // miniatura intera: il punto migliore e i suoi vicini (per la frazione di pixel)
    const g = new Map();
    const at = (x, y) => { const key = x + ',' + y; if (!g.has(key)) { const r = ncc(a, b, x, y); g.set(key, r.n >= tot0 * minN ? r.c : -2); } return g.get(key); };
    let cx = 2 * bx, cy = 2 * by, cc = -2;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const v = at(2 * bx + i, 2 * by + j); if (v > cc) { cc = v; cx = 2 * bx + i; cy = 2 * by + j; } }
    // il migliore è sul bordo dei vicini guardati: guardo ancora un passo più in là
    for (let t = 0; t < 3; t++) {
      let nx = cx, ny = cy, nc = cc;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const v = at(cx + i, cy + j); if (v > nc) { nc = v; nx = cx + i; ny = cy + j; } }
      if (nx === cx && ny === cy) break;
      cx = nx; cy = ny; cc = nc;
    }
    const par = (m, c0, p) => { const d = m - 2 * c0 + p; return d < 0 ? Math.max(-0.5, Math.min(0.5, (m - p) / (2 * d))) : 0; };
    res.push({ dx: cx + par(at(cx - 1, cy), cc, at(cx + 1, cy)), dy: cy + par(at(cx, cy - 1), cc, at(cx, cy + 1)), c: cc, ix: cx, iy: cy });
  }
  res.sort((p, q) => q.c - p.c);
  const best = res[0];
  if (!best || best.c < minC) return { fail: 'lost' };
  // due spostamenti diversi vanno quasi ugualmente bene (piastrelle, righe): non si sa quale
  if (res.slice(1).some(r => r.c > best.c - 0.02 && Math.hypot(r.ix - best.ix, r.iy - best.iy) > 2)) return { fail: 'ambig' };
  return { dx: best.dx, dy: best.dy, c: best.c };
}

// pesi della miniatura: 1 dappertutto, poco dove ci sono le persone (rettangoli in pixel dello
// schermo; s = pixel della miniatura per pixel dello schermo)
export function weights(T, boxes, s, low = 0) {
  const W = new Float32Array(T.w * T.h).fill(1);
  for (const b of boxes) {
    const x0 = Math.max(0, Math.floor((b.x - b.w * 0.1) * s)), x1 = Math.min(T.w, Math.ceil((b.x + b.w * 1.1) * s));
    const y0 = Math.max(0, Math.floor((b.y - b.h * 0.05) * s)), y1 = Math.min(T.h, Math.ceil((b.y + b.h * 1.05) * s));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) W[y * T.w + x] = low;
  }
  return W;
}

// pesi della miniatura: 0 dove c'è il corpo di una persona (celle delle mappe dei colpi, allargate di
// pad pixel dello schermo e ripetute a ogni spostamento di offs), 1 altrove (lo sfondo, che si muove
// solo col telefono). items: [{ m: mappa, pad, offs: [{ dx, dy }] }]
export function bodyWeights(T, items, s) {
  const W = new Float32Array(T.w * T.h).fill(1);
  for (const { m, pad, offs } of items) {
    for (const o of offs) {
      for (let r = 0; r < m.rows; r++) {
        let c = 0;
        while (c < m.cols) {
          if (!m.data[r * m.cols + c]) { c++; continue; }
          const c0 = c;
          while (c < m.cols && m.data[r * m.cols + c]) c++;
          const x0 = Math.max(0, Math.floor((m.x0 + c0 * m.step + o.dx - pad) * s)), x1 = Math.min(T.w, Math.ceil((m.x0 + c * m.step + o.dx + pad) * s));
          const y0 = Math.max(0, Math.floor((m.y0 + r * m.step + o.dy - pad) * s)), y1 = Math.min(T.h, Math.ceil((m.y0 + (r + 1) * m.step + o.dy + pad) * s));
          for (let y = y0; y < y1; y++) W.fill(0, y * T.w + x0, y * T.w + Math.max(x0, x1));
        }
      }
    }
  }
  return W;
}

// pesi della miniatura: 1 solo sul corpo di una persona (celle della sua mappa dei colpi), 0 altrove:
// confrontando solo quella parte si trova quanto si è spostata lei sullo schermo (telefono e
// persona insieme). n = quanti pixel della miniatura
export function bodyOnly(T, m, s) {
  const W = new Float32Array(T.w * T.h);
  let n = 0;
  const x0 = Math.max(0, Math.floor(m.x0 * s)), x1 = Math.min(T.w, Math.ceil((m.x0 + m.cols * m.step) * s));
  const y0 = Math.max(0, Math.floor(m.y0 * s)), y1 = Math.min(T.h, Math.ceil((m.y0 + m.rows * m.step) * s));
  for (let ty = y0; ty < y1; ty++) {
    const r = Math.floor(((ty + 0.5) / s - m.y0) / m.step);
    if (r < 0 || r >= m.rows) continue;
    for (let tx = x0; tx < x1; tx++) {
      const c = Math.floor(((tx + 0.5) / s - m.x0) / m.step);
      if (c >= 0 && c < m.cols && m.data[r * m.cols + c]) { W[ty * T.w + tx] = 1; n++; }
    }
  }
  return { W, n };
}
