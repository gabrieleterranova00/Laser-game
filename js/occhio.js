// L'occhio, lato gioco (vedi occhio-worker.js). Quando il telefono ce la fa sostituisce la vecchia
// catena di riconoscitori per decidere i colpi:
//  - guarda di continuo intorno al mirino: da qui il colpo immediato e il disegno delle sagome;
//  - guarda l'immagine esatta di ogni sparo: è lei che conferma o annulla.
// Il riconoscimento completo (sagoma-worker) resta, più lento, per sapere chi ha il telefono in mano,
// dov'è la testa e di che colore è vestito.

import { remember } from './abiti.js?v=69';
import { rgbToLab } from './sagoma.js?v=69';

// errore del confronto delle miniature (pixel della miniatura), come in detect.js
const regErr = c => 0.15 + 0.6 * Math.max(0, 1 - c);

// Android: la scheda grafica non regge insieme il riconoscimento e lo schermo (10 fotogrammi al secondo,
// 300 ms a sguardo). Lì guarda il modello piccolo, sul processore. (?occhio=gpu: come sugli altri; ?leggero: per prova)
const QS = new URLSearchParams(location.search);
export const LITE = QS.has('leggero') || (/Android/i.test(navigator.userAgent) && !QS.get('occhio'));

// ogni quanto guarda (ms): mentre si mira o si spara, e altrimenti (il telefono scalda meno)
const HOT_MS = 45, COOL_MS = 110;
// ritagli, come parte del lato corto dello schermo: a turno per lo sguardo di sempre, tutti per lo sparo
const TURNS = [0.6, 1, 0.4], SHOT = [0.6, 0.4, 1];
// per quanto vale una sagoma: colpo immediato, disegno
const KEEP_MS = 420;
// le stesse soglie di occhio-worker.js
const [SURE, YES, ALSO] = LITE ? [0.7, 0.5, 0.3] : [0.8, 0.6, 0.4];
// uno sparo su cui l'occhio dice no aspetta ancora un attimo le immagini subito prima e dopo
const SLOW_MS = 260, HEAD_MS = 400, SAID_MS = 500;
// scheda grafica lenta (ms a sguardo): uno sparo alla volta, e un po' di respiro tra uno sguardo e l'altro
const CPU_MAX_MS = 900, TIRED_MS = 70, HELD_MS = 900;
const TAP_MS = 7;
const NEAR_MS = 260, WAIT_MS = 340, GIVEUP_MS = 2500;
// quello che si sa di una persona dal riconoscimento completo
const WHO_MS = 4000;

const inter = (a, b) => { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > 0 && h > 0 ? w * h : 0; };
// quanto due riquadri sono la stessa persona (uno può essere tagliato dal ritaglio)
const same = (a, b) => inter(a, b) / Math.max(1, Math.min(a.w * a.h, b.w * b.h));

// il modello: si scarica una volta sola, poi resta sul telefono
// (a mezza precisione se il telefono la sa fare; se così non parte, quello intero)
const STORE = 'fotone-occhio-3', MB = { m16b: 20.35e6, m32: 20.35e6, v320: 11.08e6, v256: 11.06e6 };
const MODELS = { half: ['m16b', 'm32'], full: ['m32'] };

// A che punto era l'occhio, scritto sul telefono: se la pagina si chiude da sola (memoria finita) nessun
// errore arriva mai, e alla riapertura questa è l'unica traccia
const TRACE = 'fotone:occhio-traccia', BLOCK = 'fotone:occhio-no', VER = new URL(import.meta.url).search;
const trace = s => { try { if (s) localStorage.setItem(TRACE, s); else localStorage.removeItem(TRACE); } catch (e) {} };

export const Occhio = {
  // stato: 'off' | 'loading' | 'ready' | 'failed'
  eyeInit() {
    this.eyeState = 'off';
    this.eyeW = null;
    this.eyeWhy = '';
    this.eyeMs = 0;
    this.eyeEp = '';
    this.eyeDown = null;
    this.eyeClear();
    // la volta scorsa la pagina si è chiusa mentre l'occhio lavorava: stavolta si gioca senza
    this.eyeCrash = '';
    this.eyeStage = '';
    try { this.eyeCrash = localStorage.getItem(TRACE) || ''; } catch (e) {}
    trace('');
    // e così finché non esce una versione nuova (?occhio la riprova lo stesso)
    try {
      if (this.eyeCrash) localStorage.setItem(BLOCK, VER + '|' + this.eyeCrash);
      const [v, w] = (localStorage.getItem(BLOCK) || '').split('|');
      if (v === VER && !new URLSearchParams(location.search).has('occhio')) this.eyeCrash = w;
    } catch (e) {}
    // uscire o cambiare app non è un crash
    addEventListener('pagehide', () => trace(''));
    addEventListener('pageshow', () => trace(this.eyeStage));
    document.addEventListener('visibilitychange', () => trace(document.hidden ? '' : this.eyeStage));
  },
  eyeNote(s) { this.eyeStage = s; if (!document.hidden) trace(s); },
  // Scarica il modello giusto per questo telefono, già dalla schermata iniziale. Restituisce il nome
  eyeFetch() {
    if (this.eyeFile) return this.eyeFile;
    this.eyeFile = (async () => {
      const a = LITE ? null : navigator.gpu && await navigator.gpu.requestAdapter();
      if (!a && !LITE) throw new Error('niente scheda grafica');
      const L = LITE ? ['v320', 'v256'] : a.features.has('shader-f16') ? MODELS.half : MODELS.full, m = L[(this.eyeAlt || 0) % L.length], url = new URL(`../models/${m}.onnx`, import.meta.url).href;
      let c = null;
      try { caches.delete('fotone-occhio-2'); c = await caches.open(STORE); if (await c.match(url)) return m; } catch (e) { return m; }
      this.eyeDown = 0;
      const r = await fetch(url);
      if (!r.ok) throw new Error('file ' + r.status);
      const rd = r.body.getReader(), parts = [];
      for (let n = 0; ;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; this.eyeDown = Math.min(99, Math.round(n / MB[m] * 100)); }
      this.eyeDown = null;
      try { await c.put(url, new Response(new Blob(parts))); } catch (e) {}
      return m;
    })();
    this.eyeFile.catch(() => { this.eyeFile = null; this.eyeDown = null; });
    return this.eyeFile;
  },
  eyeClear() {
    this.eyeMaps = [];
    this.eyeMen = [];
    this.eyeR = new Map();
    this.eyeBusy = 0;
    this.eyeAt = 0;
    this.eyeTurn = 0;
    this.eyeHotAt = 0;
    this.eyeBad = 0;
    this.eyeLast = [];
    this.eyeGood = 0;
    this.eyeCut = 0;
    this.eyeWho = new Map();
  },
  get eyeOn() { return this.eyeState === 'ready'; },

  // wasm: solo per le prove (senza scheda grafica); done(ok) quando si sa se funziona
  eyeStart(wasm, done) {
    if (this.eyeState === 'loading' || this.eyeState === 'ready') return;
    if (wasm === 'gpu') wasm = '';
    this.eyeState = 'loading';
    this.eyeLooks = 0;
    this.eyeMax = wasm ? +new URLSearchParams(location.search).get('occhiomax') || Infinity : LITE ? CPU_MAX_MS : SLOW_MS;
    const end = (ok, why) => { if (this.eyeState !== 'loading') return; this.eyeState = ok ? 'ready' : 'failed'; this.eyeWhy = why || ''; if (ok) this.eyeNote('appena acceso'); else this.eyeStop(why); done(ok); };
    try {
      if (this.eyeCrash) { end(false, `pagina chiusa: ${this.eyeCrash}`); return; }
      if (!wasm && !LITE && !navigator.gpu) { end(false, 'niente scheda grafica'); return; }
      const w = this.eyeW = new Worker(new URL('./occhio-worker.js?v=69', import.meta.url), { type: 'module' });
      w.onmessage = e => { const d = e.data; if (d.t === 'state') { this.eyeEp = d.ep || ''; end(d.ok, d.why); } else this.eyeSeen(d); };
      w.onerror = e => { if (this.eyeState === 'loading') end(false, (e && e.message) || 'thread'); else this.eyeFail((e && e.message) || 'thread'); };
      this.eyeNote('scarico');
      if (wasm) { this.eyeNote('avvio ' + wasm); w.postMessage({ t: 'load', wasm }); }
      else this.eyeFetch().then(model => { if (this.eyeW !== w) return; this.eyeNote('avvio ' + model); w.postMessage({ t: 'load', model, cpu: LITE }); }, e => end(false, String((e && e.message) || e)));
    } catch (e) { end(false, String(e && e.message)); }
  },
  eyeStop(why) {
    if (why) console.warn('occhio', why);
    this.eyeState = 'failed';
    this.eyeNote('');
    if (this.eyeW) { try { this.eyeW.terminate(); } catch (e) {} this.eyeW = null; }
    for (const R of this.eyeR.values()) if (R.finish) R.finish(null, 'timeout');
    this.eyeR.clear();
  },
  // smette di rispondere (il telefono ha tolto la scheda grafica alla pagina): lo faccio ripartire, e
  // intanto si torna ai riconoscitori di prima
  eyeFail(why) {
    this.eyeStop(why);
    this.eyeClear();
    this.eyeState = 'off';
    this.eyeWhy = why;
    this.eyeAgain = (this.eyeAgain || 0) + 1;
    this.eyeLost();
  },

  // le sagome di adesso non valgono più (gli spari già partiti restano: hanno la loro immagine)
  eyeForget() {
    this.eyeMaps = [];
    this.eyeMen = [];
    this.eyeCut = performance.now();
  },

  // I ritagli quadrati intorno al punto, 320×320 l'uno, in fila su una striscia: al thread va solo questa
  // (0,4 MB a ritaglio invece dei 3,7 dell'immagine intera, venti volte al secondo)
  async eyeStrip({ g, px, py, sides }) {
    const k = sides.length > 1 ? 'eyeCvS' : 'eyeCvL', w = 320 * sides.length;
    const c = this[k] || (this[k] = document.createElement('canvas'));
    if (c.width !== w || c.height !== 320) { c.width = w; c.height = 320; }
    const x = c.getContext('2d', { alpha: false });
    sides.forEach((f, i) => {
      const s = 320 / (f * Math.min(g.W, g.H));
      x.save();
      x.beginPath();
      x.rect(i * 320, 0, 320, 320);
      x.clip();
      x.fillStyle = '#000';
      x.fillRect(i * 320, 0, 320, 320);
      x.translate(i * 320 + (g.W / 2 - px) * s + 160, (g.H / 2 - py) * s + 160);
      x.rotate(-g.rot * Math.PI / 180);
      x.scale(g.k * s, g.k * s);
      try { x.drawImage(this.cam.video, -g.vw / 2, -g.vh / 2, g.vw, g.vh); } finally { x.restore(); }
    });
    return createImageBitmap(c);
  },

  eyeSend(m) {
    const h = m.hold, g = m.g = h ? h.g : this.cam.geom(), id = m.id = ++this.reqId;
    m.cap = h ? h.cap : performance.now();
    this.keepFrame(m.cap, g, h && h.L[0].t);
    m.F = this.frames[this.frames.length - 1];
    if (m.px == null) { m.px = g.W / 2; m.py = g.H / 2; }
    this.eyeR.set(id, m);
    this.eyeStrip(m).then(bmp => {
      if (!this.eyeW || m.end) { bmp.close(); return; }
      // Raffica su un telefono lento: tre sguardi a proiettile farebbero una fila di secondi. Se uno sparo
      // è già al lavoro questo aspetta con la sua immagine: o lo decidono le sagome dell'immagine vicina
      // (riportate al suo istante), o tocca a lui appena la scheda si libera
      if (m.shot && this.eyeMs > TIRED_MS && [...this.eyeR.values()].some(q => q !== m && q.shot && !q.done && q.sent)) {
        m.done = true;
        m.held = bmp;
        setTimeout(() => { if (m.held) m.finish(null, 'noperson'); }, HELD_MS);
        return;
      }
      this.eyePost(m, bmp);
    }).catch(() => { this.eyeR.delete(id); if (m.finish) m.finish(null, 'nocam'); else this.eyeBusy = 0; });
    return m;
  },

  eyePost(m, bmp) {
    m.sent = true;
    this.eyeW.postMessage({ t: 'look', id: m.id, cap: m.cap, bmp, g: m.g, px: m.px, py: m.py, sides: m.sides, shot: !!m.shot }, [bmp]);
  },
  // il prossimo sparo in attesa: il più nuovo (le sue sagome servono anche ai prossimi)
  eyeNext() {
    if (!this.eyeW || [...this.eyeR.values()].some(q => q.shot && q.sent && !q.done)) return;
    const m = [...this.eyeR.values()].filter(q => q.held && !q.end).sort((a, b) => b.cap - a.cap)[0];
    if (!m) return;
    const bmp = m.held;
    m.held = null;
    m.done = false;
    this.eyePost(m, bmp);
  },

  eyeStep(now) {
    if (document.hidden) { this.eyeBusy = 0; return; }
    // schermo girato, barre di Safari comparse o fotocamera riaccesa: le sagome di prima sono fuori posto
    const v = this.cam.video, sz = `${v.clientWidth}x${v.clientHeight}x${v.videoWidth}x${v.videoHeight}x${this.cam.rot}`;
    if (sz !== this.eyeSz) { this.eyeSz = sz; this.eyeSzAt = now; this.eyeForget(); }
    if (this.eyeBusy) {
      if (now - this.eyeBusy > 4000) this.eyeFail('non risponde');
      return;
    }
    // durante una raffica bastano le immagini degli spari
    for (const R of this.eyeR.values()) if (R.shot && !R.done) return;
    // (sul processore basta poco: lo schermo non lo usa)
    if (this.eyeMs > TIRED_MS && now - (this.eyeDoneAt || 0) < (LITE ? 25 : this.eyeMs * 0.8)) return;
    if (now - this.eyeAt < (this.cam.zoom > 1.05 || now - this.eyeHotAt < 2500 ? HOT_MS : COOL_MS)) return;
    this.eyeAt = this.eyeBusy = now;
    this.eyeSend({ sides: [TURNS[this.eyeTurn++ % TURNS.length]] });
  },

  eyeSeen(d) {
    const R = this.eyeR.get(d.id);
    if (d.t === 'err') {
      this.eyeR.delete(d.id);
      if (!R) return;
      if (R.finish) R.finish(null, 'timeout'); else this.eyeBusy = 0;
      this.eyeNext();
      if (d.why !== 'saltato' && ++this.eyeBad >= 3) this.eyeFail(d.why);
      return;
    }
    if (!R) { this.eyeNext(); return; }
    this.eyeBad = 0;
    if (++this.eyeLooks === 1 || this.eyeLooks % 20 === 0) this.eyeNote(`dopo ${this.eyeLooks} sguardi`);
    // scheda grafica lenta: i riconoscitori di prima fanno meglio, e non si riprova
    if (this.eyeLast.push(d.ms) > 15) {
      this.eyeLast.shift();
      if ([...this.eyeLast].sort((a, b) => a - b)[7] > this.eyeMax) { this.eyeAgain = 9; this.eyeFail('lento'); return; }
    }
    this.eyeMs = this.eyeMs ? this.eyeMs * 0.85 + d.ms * 0.15 : d.ms;
    if (d.last) this.eyeDoneAt = performance.now();
    if (d.last) { if (!R.shot) { this.eyeR.delete(d.id); this.eyeBusy = 0; } else R.done = true; }
    // va bene da un pezzo: i riavvii di prima non contano più
    if (this.eyeAgain && this.eyeAgain < 9 && ++this.eyeGood > 150) this.eyeAgain = 0;
    if (!R.shot && R.cap < this.eyeCut) return;
    const now = performance.now(), g = R.g;
    R.ms = (R.ms || 0) + d.ms;
    const maps = d.men.map(m => {
      const M = this.eyeMan(m, d, R);
      // stessa regola degli spari (vedi SURE in occhio-worker.js), con le inquadrature di poco fa
      M.said = (M.said || []).filter(q => q.side !== d.side && d.cap - q.cap < SAID_MS);
      const o = Math.max(0, ...M.said.map(q => q.s));
      M.said.push({ side: d.side, s: m.s, cap: d.cap });
      if (m.s >= YES) remember(M, m.wear, d.cap, m.tel > 0);
      return { sure: m.s >= SURE || (Math.max(m.s, o) >= YES && o >= ALSO), ...m.map, cols12: m.cols, tel: m.tel || 0, id: M.id, man: M, score: m.s, box: m.box, cut: m.cut, side: d.side, cap: d.cap, k: g.k, rot: g.rot, posed: true, hu: true, verdict: 'unknown', player: false, labs: null, r: 0 };
    });
    for (const m of maps) this.eyeInfo(m, g);
    this.eyeMaps = this.eyeMaps.filter(m => now - m.cap < KEEP_MS && !(m.side === d.side && m.cap <= d.cap)).concat(maps.filter(m => m.sure));
    if (R.shot && !R.end) {
      R.near = R.near || d.near;
      if (d.hit >= 0) { const m = maps[d.hit]; R.saw = `sparo ${d.side} ${Math.round(m.score * 100)}% [${[m.box.x, m.box.y, m.box.w, m.box.h].map(Math.round)}]`; }
      if (d.hit >= 0) R.finish(this.eyeAim(maps[d.hit], R.px, R.py), 'hit');
      else if (d.last) {
        // il colpo già mostrato, o niente nelle immagini vicine: è finita
        const w = () => { if (!R.end) R.finish(null, R.near ? 'outside' : 'noperson'); };
        if (R.near) w(); else setTimeout(w, Math.max(0, WAIT_MS - (now - R.cap)));
      }
    }
    // gli spari su cui l'occhio non ha visto nessuno: nelle immagini subito prima o dopo c'è?
    for (const q of this.eyeR.values()) if (q.shot && q.done && !q.end && !q.near) {
      const a = this.eyeQuick(q.px, q.py, this.eyeT(q), NEAR_MS);
      if (a.aim) { q.saw = `vicina ${a.map.side} ${Math.round(a.map.score * 100)}% ${a.why}`; q.finish(a.aim, 'hit'); }
    }
    this.eyeNext();
  },

  // la stessa persona da un'immagine all'altra (e da un ritaglio all'altro)
  eyeMan(m, d, R) {
    let best = null;
    for (const M of this.eyeMen) {
      if (d.cap - M.cap > 900) continue;
      const k = same(M.box, m.box) - 0.0004 * Math.abs(d.cap - M.cap);
      if (k > 0.3 && !(M.capId === d.id + '|' + d.side) && (!best || k > best.k)) best = { k, M };
    }
    const M = best ? best.M : { id: 'o' + (this.eyeN = (this.eyeN || 0) + 1), hist: [], full: 0 };
    if (!best) this.eyeMen.push(M);
    M.capId = d.id + '|' + d.side;
    M.cap = d.cap;
    // il riquadro intero (non tagliato dal ritaglio) vale di più, se è recente
    if (d.side >= 1 || !(m.cut.t || m.cut.b || m.cut.l || m.cut.r) || !(d.cap - M.full < 600)) { M.box = m.box; if (d.side >= 1 || !(m.cut.t || m.cut.b)) { M.full = d.cap; M.h = m.box.h / R.g.k; } }
    M.hist.push({ cap: d.cap, box: m.box, k: R.g.k });
    if (M.hist.length > 24) M.hist.shift();
    this.eyeMen = this.eyeMen.filter(q => d.cap - q.cap < 3000);
    return M;
  },

  // Il riconoscimento completo ha finito un'immagine: chi è ognuna delle persone che vede l'occhio
  eyeLink(L) {
    const now = performance.now();
    for (const t of L.list) this.eyeWho.set(t.id, { ...t, data: null, at: now, imgCap: t.boxCap != null ? t.boxCap : L.cap - (t.seen || 0), k: L.k });
    for (const [id, w] of this.eyeWho) if (now - w.at > WHO_MS) this.eyeWho.delete(id);
    for (const M of this.eyeMen) {
      let best = null;
      for (const t of L.list) {
        const cap = t.boxCap != null ? t.boxCap : L.cap - (t.seen || 0);
        let h = null;
        for (const q of M.hist) if (!h || Math.abs(q.cap - cap) < Math.abs(h.cap - cap)) h = q;
        if (!h || Math.abs(h.cap - cap) > 250 || Math.abs(h.k - L.k) > L.k * 0.02) continue;
        const s = same(h.box, t.box);
        if (s > 0.45 && (!best || s > best.s)) best = { s, id: t.id };
      }
      if (best) { M.link = best.id; M.linkAt = now; }
      else if (now - (M.linkAt || 0) > 2500) M.link = null;
    }
  },

  // verdetto sul telefono, maglia, testa e grandezza di una sagoma dell'occhio
  eyeInfo(m, g) {
    const M = m.man, w = M.link != null ? this.eyeWho.get(M.link) : null, t = M.link != null ? (this.snap || []).find(q => q.id === M.link) : null;
    m.id = M.id;
    m.track = M.link != null ? M.link : 0;
    m.verdict = t ? t.verdict || 'unknown' : 'unknown';
    m.player = m.verdict === 'yes';
    m.labs = w ? w.labs : null;
    m.r = Math.max(m.box.h, performance.now() - (M.full || 0) < 1500 ? M.h * g.k : 0, t && t.box ? Math.min(t.box.h, g.H * 1.2) : 0) / g.H * 0.4;
    m.head = this.eyeHead(m, w, g);
    if (m.head) M.hd = { ...m.head, cap: m.cap, k: g.k, box: m.box, cut: m.cut };
    else if (M.hd && m.cap - M.hd.cap < HEAD_MS && Math.abs(M.hd.k - g.k) < g.k * 0.02) {
      // la cima è fuori dal ritaglio stretto (o si legge male): la testa sta dov'era nell'inquadratura di
      // poco fa, spostata quanto si sono spostati i lati del corpo visibili in tutte e due
      const h = M.hd, a = h.box, b = m.box, mv = [];
      if (!h.cut.l && !m.cut.l) mv.push(b.x - a.x);
      if (!h.cut.r && !m.cut.r) mv.push(b.x + b.w - a.x - a.w);
      const dx = mv.length ? mv.reduce((x, y) => x + y, 0) / mv.length : 0;
      const dy = !h.cut.t && !m.cut.t ? b.y - a.y : 0;
      if (Math.abs(dx) < h.r * 2 && Math.abs(dy) < h.r) m.head = { x: h.x + dx, y: h.y + dy, r: h.r };
    }
    if (!m.labs) {
      // il busto cambia un po' da un'inquadratura all'altra: valgono i colori delle ultime tre
      const L = M.lab || (M.lab = {}), v = this.eyeLabs(m);
      if (v) L[m.side] = { v, cap: m.cap };
      const all = Object.values(L).filter(q => m.cap - q.cap < 1500).flatMap(q => q.v);
      m.labs = all.length ? all : null;
    }
    if (m.head) {
      const { x, y, r } = m.head;
      for (let j = 0; j < m.rows; j++) for (let i = 0; i < m.cols; i++) if (m.data[j * m.cols + i] && Math.hypot(m.x0 + (i + 0.5) * m.step - x, m.y0 + (j + 0.5) * m.step - y) <= r) m.data[j * m.cols + i] = 2;
    }
  },

  // La testa: grande come la vede il riconoscimento completo, in cima alla sagoma di adesso. Senza (o
  // se la cima è fuori dal ritaglio) si riconosce dalla forma: più stretta delle spalle
  eyeHead(m, w, g) {
    if (m.cut.t) return null;
    const row = j => { let a = -1, b = -1; for (let i = 0; i < m.cols; i++) if (m.data[j * m.cols + i]) { if (a < 0) a = i; b = i; } return a < 0 ? null : { a, b, w: b - a + 1 }; };
    let top = 0;
    while (top < m.rows && !row(top)) top++;
    if (top >= m.rows - 3) return null;
    let r = null;
    if (w && w.head && w.head.r && w.box) r = w.head.r * (g.k / w.k);
    if (r) {
      // la persona intera può essere cambiata di grandezza: tra metà e doppio di quello che dice la forma
      const n = Math.max(2, Math.round(r / m.step)), q = row(Math.min(m.rows - 1, top + n));
      if (!q || q.w * m.step > r * 5) return null;
      let sx = 0, sn = 0;
      for (let j = top; j < Math.min(m.rows, top + n); j++) { const o = row(j); if (o) { sx += (o.a + o.b + 1) / 2; sn++; } }
      return sn ? { x: m.x0 + sx / sn * m.step, y: m.y0 + top * m.step + r, r } : null;
    }
    // Senza misure si riconosce dalla forma: una colonna larga hw che di colpo si allarga nelle spalle.
    // Va bene a ogni distanza, anche col viso che riempie lo schermo
    const ws = [];
    for (let j = top; j < m.rows; j++) {
      const o = row(j);
      if (!o) break;
      ws.push(o);
      const n = ws.length;
      if (n < 5) continue;
      const hw = ws.slice(Math.floor(n * 0.25), Math.ceil(n * 0.8)).map(q => q.w).sort((a, b) => a - b)[Math.floor((Math.ceil(n * 0.8) - Math.floor(n * 0.25)) / 2)];
      if (n > hw * 2.6 + 2) return null;
      const next = row(Math.min(m.rows - 1, j + Math.max(1, Math.round(hw * 0.25))));
      if (n < hw * 0.85 || o.w < hw * 1.3 || !next || next.w < hw * 1.45) continue;
      const c = ws[Math.floor(n * 0.45)];
      return { x: m.x0 + (c.a + c.b + 1) / 2 * m.step, y: m.y0 + (top + hw * 0.62) * m.step, r: hw * 0.64 * m.step };
    }
    return null;
  },

  // Il colore dei vestiti: le fasce sotto la testa, dove sta il busto
  eyeLabs(m) {
    if (!m.cols12) return null;
    const H = m.rows * m.step, h = m.head, y = h ? [h.y + h.r * 1.5 - m.y0, h.y + h.r * 4 - m.y0] : m.cut.t ? [H * 0.1, H * 0.5] : m.cut.b ? [H * 0.45, H * 0.9] : [H * 0.22, H * 0.45];
    const L = m.cols12.map((c, i) => ({ c, y: (i + 0.5) / 12 * H })).filter(q => q.c && q.y >= y[0] && q.y <= y[1]).map(q => rgbToLab(...q.c));
    return L.length ? L : null;
  },

  eyeAim(m, x, y) {
    const h = m.head;
    return { pid: null, track: m.track || m.id, head: !!h && Math.hypot(x - h.x, y - h.y) <= h.r, player: m.player, verdict: m.verdict, r: m.r, labs: m.labs, how: 'occhio', man: m.man };
  },

  eyeT(R) {
    const F = R.F;
    return { cap: F.cap, k: F.k, rot: F.rot, rv: F.rv, turn: F.turn, g: R.g, key: 's' + F.cap, thumb: k => F.T && Math.abs(k - F.k) <= F.k * 0.01 ? F.T : null };
  },

  // Come liveView, con le sagome dell'occhio: ognuna portata all'istante T0. Sono di pochi centesimi
  // di secondo prima: basta ritrovare il corpo (o la scena) nella miniatura; niente previsioni
  eyeView(T0) {
    const { C, item } = this.eyeItems(T0), list = this.eyeMaps.map(item);
    // nel disegno una sagoma sola per persona: la più completa tra le più fresche
    for (const a of list) a.alt = list.some(b => b !== a && b.m.id === a.m.id && !b.stale && (b.m.side > a.m.side || a.stale)) || list.some(b => b !== a && !b.stale && b.m.id !== a.m.id && a.age - b.age > 100 && inter(a.m.box, b.m.box) > 0.7 * Math.max(a.m.box.w * a.m.box.h, b.m.box.w * b.m.box.h));
    return { age0: list.length ? Math.min(...list.map(i => Math.abs(i.age))) : 1e9, C, list };
  },
  eyeItems(T0) {
    const now = performance.now();
    T0 = T0 || this.nowTarget(now);
    const g = T0.g, C = { x: g.W / 2, y: g.H / 2 }, memo = this.regNow || (this.regNow = new Map());
    for (const [k, r] of memo) if (now - r.at > 1500) memo.delete(k);
    const reg = (key, make) => { const c = memo.get(key); if (c && (T0.key || key[0] === 'T' || now - c.at < 40)) return c.v; const v = make(); memo.set(key, { v, at: now }); return v; };
    const f = Math.max(g.vw, g.vh) * 0.74 * g.k;
    const item = m => {
      const F = this.frameAt(m.cap) || { cap: m.cap, T: null, k: m.k, rot: m.rot, turn: 0, rv: null }, age = T0.cap - m.cap, aa = Math.abs(age), mn = Math.min(m.box.w, m.box.h);
      const out = (dx, dy, u, stale, by, S, B) => ({ m, age, dx, dy, z: F.k / T0.k, u, stale, seg: false, reg: S ? +S.c.toFixed(2) : null, body: B ? +B.c.toFixed(2) : null, still: false, why: `${m.id}:${Math.round(age)}ms ${by} u${u.toFixed(1)}${stale ? ' ' + stale : ''}` });
      if (F.rot !== T0.rot) return out(0, 0, 0, 'zoom', 'verso');
      if (aa > KEEP_MS + 150) return out(0, 0, 0, 'old', 'vecchia');
      if (aa < 4) return out(0, 0, 0, null, 'esatta');
      const T = F.T ? T0.thumb(F.k) : null, key = `${T ? 'T' + T.n : T0.key || 'now'}|${m.cap}|${F.k}`;
      const B0 = T ? reg(`${key}|${m.id}|${m.side}`, () => this.regBody(F.T, T, m)) : null, B = B0 && !B0.fail ? B0 : null;
      // chi si muove rispetto alla scena: fino a un quarto della sua larghezza al secondo
      const walk = 0.25 * mn * aa / 1000;
      if (B && B.c >= 0.75) return out(B.dx, B.dy, regErr(B.c) / F.T.s + 0.05 * Math.hypot(B.dx, B.dy) + 0.2 * walk, null, 'corpo', null, B);
      // (il confronto di tutta la scena serve solo se il corpo non si ritrova)
      const S0 = T ? reg(key, () => this.reg(F.T, T, this.eyeMaps.filter(q => Math.abs(q.cap - m.cap) < 200 && Math.abs(q.k - F.k) < F.k * 0.01).map(q => ({ m: q, pad: 2 / F.T.s, offs: [{ dx: 0, dy: 0 }] })))) : null, S = S0 && !S0.fail ? S0 : null;
      if (S) { const u = regErr(S.c) / F.T.s + 0.05 * Math.hypot(S.dx, S.dy) + walk; return out(S.dx, S.dy, u, u > mn * 0.25 ? 'moving' : null, 'scena', S, null); }
      const gy = F.rv && T0.rv, dg = gy ? Math.hypot(T0.rv[0] - F.rv[0], T0.rv[1] - F.rv[1]) : Math.abs((T0.turn || 0) - (F.turn || 0)), u = f * dg * Math.PI / 180 + (gy ? 0 : 0.05 * aa) + walk;
      return out(0, 0, u, u > mn * 0.2 ? 'turn' : null, 'ferma', null, null);
    };
    return { cap: T0.cap, C, item };
  },

  // Il punto è addosso a qualcuno? Decide la sagoma più vicina nel tempo che lo dice. maxAge: età massima
  eyeQuick(px, py, T0 = null, maxAge = KEEP_MS) {
    // una sagoma alla volta, dalla più vicina nel tempo: appena una lo dice le altre non servono
    const V = this.eyeItems(T0), ages = m => Math.abs(V.cap - m.cap), seen = [];
    let stale = null;
    for (const m of [...this.eyeMaps].sort((a, b) => ages(a) - ages(b))) {
      if (ages(m) > maxAge) break;
      const it = V.item(m), x = V.C.x + (px - V.C.x) * it.z - it.dx, y = V.C.y + (py - V.C.y) * it.z - it.dy;
      seen.push(it.why);
      const cell = (a, b) => { const c = Math.floor((a - m.x0) / m.step), r = Math.floor((b - m.y0) / m.step); return c < 0 || r < 0 || c >= m.cols || r >= m.rows ? 0 : m.data[r * m.cols + c]; };
      const v = cell(x, y);
      if (!v) continue;
      if (it.stale) { stale = stale || it.stale; continue; }
      // sul bordo decide l'immagine dello sparo
      const u = Math.max(it.u, m.step);
      if (![[u, 0], [-u, 0], [0, u], [0, -u]].every(([a, b]) => cell(x + a, y + b))) { stale = stale || 'edge'; continue; }
      return { aim: { ...this.eyeAim(m, x, y), head: v === 2 }, ageMs: Math.round(Math.abs(it.age)), map: m, dx: it.dx, dy: it.dy, z: it.z, u: it.u, reg: it.reg, body: it.body, seg: false, still: false, why: it.why };
    }
    return { stale: stale || (this.eyeMaps.length || this.eyeAt ? 'none' : 'nomap'), ageMs: this.eyeMaps.length ? Math.round(Math.min(...this.eyeMaps.map(ages))) : null, why: seen.join(' ') };
  },

  // Quanto pesano i conti di uno sparo su questo telefono (ms, media): sopra TAP_MS si fanno dopo aver
  // mostrato lo sparo. Sugli Android si parte già così
  tapTook(ms) { this.tapMs = (this.tapMs == null ? ms : this.tapMs * 0.7 + ms * 0.3); this.tapSlow = this.tapMs > (this.tapSlow ? TAP_MS * 0.6 : TAP_MS); },
  tapLate() { return this.tapSlow == null ? LITE : this.tapSlow; },

  eyeShoot(px, py, info) {
    this.eyeHotAt = performance.now();
    return new Promise(res => {
      const t0 = performance.now(), R = { shot: true, sides: SHOT, px, py, hold: info.hold || null };
      R.finish = (aim, diag) => {
        if (R.end) return;
        R.end = true;
        this.eyeR.delete(R.id);
        if (R.held) { try { R.held.close(); } catch (e) {} R.held = null; }
        info.ms = performance.now() - t0;
        info.inferMs = R.ms || null;
        info.diag = aim ? 'hit' : diag;
        info.by = 'occhio';
        info.saw = R.saw || null;
        res(aim);
      };
      this.eyeSend(R);
      setTimeout(() => R.finish(null, 'timeout'), GIVEUP_MS);
    });
  },
};
