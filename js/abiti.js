// I vestiti dei giocatori: prima della partita ognuno si fa scansionare (davanti e di spalle) e un
// colpo vale solo su chi è vestito come un giocatore scansionato. Di ogni persona si conta quanti
// punti del busto hanno ogni colore (istogramma in Lab); due persone si confrontano da quanto si
// sovrappongono i conteggi. Soglie misurate su 13 persone vere riprese giocando.
const NL = 12, NA = 16, NB = 16, SIZE = NL * NA * NB, AB = 48;
export const SAME = 38;      // sotto: è vestito come lui (scansione fatta da questo telefono)
const OTHER = 5;             // scansione di un altro telefono: la fotocamera vede i colori un po' diversi
const PHONE = 8;             // un po' più larghi con chi si vede tenere un telefono in mano
const KEEP_MS = 4000;        // vestiti coperti per un attimo: resta quello di prima
const FRESH_MS = 2500;

const LIN = new Float32Array(256).map((_, c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
const f = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
function bin(r, g, b) {
  const R = LIN[r], G = LIN[g], B = LIN[b];
  const x = f((R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047), y = f(R * 0.2126 + G * 0.7152 + B * 0.0722), z = f((R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883);
  const q = (v, n) => Math.max(0, Math.min(n - 1, Math.floor(v * n)));
  return (q((116 * y - 16) / 100, NL) * NA + q((500 * (x - y) + AB) / (2 * AB), NA)) * NB + q((200 * (y - z) + AB) / (2 * AB), NB);
}

// Dove sta il busto (righe della sagoma). Con la testa in vista si misura da lei
function torso(data, cols, rows, cutTop) {
  const ws = [];
  let top = -1;
  const all = { a: cutTop ? 0.1 : 0.25, b: 0.6 };
  for (let j = 0; j < rows; j++) {
    let a = -1, b = -1;
    for (let i = 0; i < cols; i++) if (data[j * cols + i]) { if (a < 0) a = i; b = i; }
    if (a < 0) { if (top < 0) continue; break; }
    if (top < 0) top = j;
    if (cutTop) break;
    ws.push(b - a + 1);
    const n = ws.length;
    if (n < 3) continue;
    const s = ws.slice(Math.floor(n * 0.25), Math.ceil(n * 0.8)).sort((p, q) => p - q), hw = s[s.length >> 1];
    if (n > hw * 2.6 + 1) break;
    if (n >= hw * 0.85 && ws[n - 1] >= hw * 1.4) { const r = hw * 0.64; return { a: top + r * 2.4, b: top + r * 6, head: true }; }
  }
  if (top < 0) return null;
  return { a: top + all.a * (rows - top), b: top + all.b * (rows - top), head: false };
}

// Colori del busto. data: la sagoma (cols × rows celle); pix: immagine RGBA larga w e alta h;
// at(c, r): il punto dell'immagine dove comincia la cella; z: quanti pixel è grande
export function clothes(data, cols, rows, cutTop, pix, w, h, at, z) {
  const T = torso(data, cols, rows, cutTop);
  if (!T) return null;
  const r0 = Math.max(1, Math.floor(T.a)), r1 = Math.min(rows - 2, Math.ceil(T.b)), cells = [];
  // solo le celle con corpo tutto intorno: sul bordo c'è un po' di sfondo
  for (let r = r0; r <= r1; r++) for (let c = 1; c < cols - 1; c++) { const i = r * cols + c; if (data[i] && data[i - 1] && data[i + 1] && data[i - cols] && data[i + cols]) cells.push(c, r); }
  const per = Math.max(1, Math.round(z)), tot = cells.length / 2 * per * per, step = Math.max(1, Math.floor(tot / 1500)), H = new Map();
  let n = 0, k = 0;
  for (let q = 0; q < cells.length; q += 2) {
    const p = at(cells[q], cells[q + 1]);
    for (let y = 0; y < per; y++) for (let x = 0; x < per; x++) {
      if (k++ % step) continue;
      const X = Math.floor(p.x + x), Y = Math.floor(p.y + y);
      if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
      const i = (Y * w + X) * 4, b = bin(pix[i], pix[i + 1], pix[i + 2]);
      H.set(b, (H.get(b) || 0) + 1); n++;
    }
  }
  if (n < 120) return null;
  // in millesimi, solo i colori che contano: [colore, quanto, colore, quanto…]
  const L = [...H].map(([b, v]) => [b, Math.round(v / n * 1000)]).filter(e => e[1] > 1).sort((p, q) => q[1] - p[1]).slice(0, 90).flat();
  return { L, head: T.head };
}

const G1 = s => { const k = []; for (let i = -3; i <= 3; i++) k.push(Math.exp(-i * i / (2 * s * s))); const t = k.reduce((a, b) => a + b); return k.map(v => v / t); };
const KL = G1(1.6), KA = G1(1);
// da elenco di colori a radice dell'istogramma sfumato (la luce cambia un po' i colori)
export function spread(L) {
  let A = new Float32Array(SIZE);
  for (let i = 0; i + 1 < L.length; i += 2) A[L[i]] += L[i + 1];
  for (const [st, n, K] of [[NA * NB, NL, KL], [NB, NA, KA], [1, NB, KA]]) {
    const B = new Float32Array(SIZE);
    for (let i = 0; i < SIZE; i++) { const v = A[i]; if (!v) continue; const p = Math.floor(i / st) % n; for (let d = -3; d <= 3; d++) if (p + d >= 0 && p + d < n) B[i + d * st] += v * K[d + 3]; }
    A = B;
  }
  let s = 0;
  for (const v of A) s += v;
  return A.map(v => Math.sqrt(v / (s || 1)));
}
export function apart(a, b) { let s = 0; for (let i = 0; i < SIZE; i++) s += a[i] * b[i]; return 100 * Math.sqrt(Math.max(0, 1 - s)); }

// n elementi presi in modo uniforme
export const pick = (v, n) => v.length <= n ? v : Array.from({ length: n }, (_, i) => v[Math.floor((i + 0.5) * v.length / n)]);

const okList = L => Array.isArray(L) && L.length >= 2 && L.length <= 180 && L.length % 2 === 0 && L.every((v, i) => Number.isInteger(v) && v >= 0 && v < (i % 2 ? 1001 : SIZE));
export const okScan = v => Array.isArray(v) && v.length > 0 && v.length <= 8 && v.every(okList);

// Tutte le scansioni della stanza
export class Abiti {
  constructor() { this.clear(); }
  clear() { this.of = new Map(); }

  // la scansione di who fatta dal telefono by: v elenco di inquadrature
  put(who, by, ver, v) {
    if (!okScan(v)) return false;
    let o = this.of.get(who);
    if (!o) this.of.set(who, o = { sets: new Map() });
    const S = v.map(spread), m = new Float32Array(SIZE);
    for (const s of S) for (let i = 0; i < SIZE; i++) m[i] += s[i] * s[i] / S.length;
    o.sets.delete(by);
    o.sets.set(by, { v, ver, S: [...S, m.map(Math.sqrt)] });
    while (o.sets.size > 3) o.sets.delete(o.sets.keys().next().value);
    o.ver = ver;
    return true;
  }
  has(who) { return this.of.has(who); }
  // le inquadrature con cui confrontare: quelle di questo telefono se ci sono (stessa fotocamera)
  refs(who, me) { const o = this.of.get(who); if (!o) return []; const mine = o.sets.get(me); return mine ? mine.S : [...o.sets.values()].flatMap(q => q.S); }
  dist(who, me, H) { let s = 0; const R = this.refs(who, me); for (const h of H) s += Math.min(...R.map(r => apart(h, r))); return s / H.length; }

  // Quale tra gli id è la persona vista? mem: quello che si ricorda di lei (H: le ultime viste).
  // { id, d, near: altri quasi uguali } | { no: true, d } nessuno di loro | null vestiti mai visti
  who(mem, ids, me, now) {
    if (!mem) return null;
    const last = (mem.H || []).filter(q => now - q.at < FRESH_MS).slice(-4), old = mem.who && now - mem.whoAt < KEEP_MS && ids.includes(mem.who) ? mem.who : null;
    if (!last.length) return old ? { id: old, near: [] } : null;
    const H = last.map(q => q.S || (q.S = spread(q.L))), T = SAME + (last.some(q => q.tel) ? PHONE : 0), ex = id => this.of.get(id).sets.has(me) ? 0 : OTHER;
    const r = ids.filter(i => this.has(i)).map(id => ({ id, d: this.dist(id, me, H) - ex(id) - (id === old ? 5 : 0) })).sort((a, b) => a.d - b.d);
    mem.d = r.length ? r[0].d : null;
    if (!r.length || r[0].d >= T) { mem.who = null; return { no: true, d: mem.d }; }
    mem.who = r[0].id; mem.whoAt = now;
    return { id: r[0].id, d: r[0].d, near: r.slice(1).filter(q => q.d < T && q.d - r[0].d < 5).map(q => q.id) };
  }

  // i giocatori vestiti quasi come who
  twins(who, ids, me) { const R = this.refs(who, me); return R.length ? ids.filter(i => i !== who && this.has(i) && this.refs(i, me).reduce((s, h) => Math.min(s, ...R.map(r => apart(h, r))), 99) < SAME * 0.8) : []; }
  dump() { return [...this.of].flatMap(([who, o]) => [...o.sets].map(([by, q]) => ({ who, by, ver: q.ver, v: q.v }))); }
}

export function remember(mem, c, at, tel) {
  if (!c) return;
  (mem.H || (mem.H = [])).push({ L: c.L, head: c.head, at, tel });
  if (mem.H.length > 6) mem.H.shift();
}
