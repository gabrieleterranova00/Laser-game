// Motore della "sagoma": trova le persone nell'immagine, il loro scheletro e la sagoma esatta
// (solo i pixel del corpo che si vedono), e dice se un colpo prende il corpo.
// Gira in un thread a parte (sagoma-worker.js), così il gioco resta fluido mentre calcola;
// se il telefono non lo permette, gira nel thread principale (detect.js).
// Non usa mai "document": le tele (canvas) le crea la funzione opts.canvas(w, h).

// quanto resta "giocatore" una persona dopo l'ultima volta che l'ho vista col telefono in mano
export const PHONE_GRACE = 1500;
// Chi è stato riconosciuto come giocatore resta giocatore finché lo seguo senza perderlo e ha
// gli stessi vestiti (anche se abbassa il telefono per un attimo, si gira o corre)
export const PLAYER_KEEP = 12000;
// se il telefono di chi gioca gira più di così tra un controllo e l'altro, la scena è cambiata:
// le persone che vedo adesso le ricontrollo da capo (non "ereditano" il telefono di chi c'era prima)
const TURN_RESET = 20;
const CROP = 256;
const SEG_THR = +(typeof location !== 'undefined' && new URLSearchParams(location.search).get('segthr')) || 0.7;
// secondo parere allo sparo: un altro modello (riconosce persone ma anche divani, sedie, tavoli) deve
// dire che nel punto colpito c'è una persona almeno con questa sicurezza (0..1)
const VER_PERSON = 15;
const VER_Q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new Map();
const VER_THR = +VER_Q.get('verthr') || 0.1;
// la testa vista dal modello della posa vale anche se il secondo parere è molto incerto (chi si
// sporge da una porta mostra solo quella, e il secondo modello lì spesso non è sicuro), ma non se
// dice proprio "nessuno" (una testa immaginata dietro un muro)
const VER_HEAD = VER_Q.has('verhead') ? +VER_Q.get('verhead') : 0.005;
// da lontano il ritaglio stretto sulla persona viene ingrandito e sfocato: meglio guardare un po' di
// ambiente intorno (lato minimo del ritaglio, in frazione dell'altezza dello schermo)
// seconda possibilità (fuori dalla sagoma dello scheletro): quanto deve essere sicuro il secondo parere
const VER_TWO = +VER_Q.get('vertwo') || 0.5;
// persona trovata ma senza sagoma (se ne vede un pezzo): il secondo parere da solo, ma sicuro
const VER_BOX = +VER_Q.get('verbox') || 0.75;
const VER_BOX_SCORE = 0.35;
const VER_MIN = VER_Q.has('vermin') ? +VER_Q.get('vermin') : 0;
// se il secondo modello vede "persona" in meno di questa parte del riquadro, non la sta vedendo
// affatto (immagine buia, rumorosa, persona minuscola): allora il suo parere non conta
const VER_BLIND = VER_Q.has('verblind') ? +VER_Q.get('verblind') : 0.12;
const VER_FURN = [9, 11, 18];
const VER_LEV = VER_Q.has('verlev') ? +VER_Q.get('verlev') : 0;
// quanto deve essere sicuro il rilevatore per la sentinella (poi servono anche gli altri due)
const SCOUT_SCORE = +VER_Q.get('scoutmin') || 0.35;
// ...e per mostrare già il colpo appena anche il segmentatore è d'accordo
const SCOUT_SURE = 0.45;
// ...e per fidarsi del solo secondo parere quando il segmentatore non vede il corpo
const SCOUT_DARK = 0.5, VER_ALONE = 0.85;
// ...e sotto quanto il secondo parere dice proprio di no
const SCOUT_NO = 0.1;
// È davvero una persona? Rilevatore, scheletro e segmentatore a volte prendono per persona un peluche, un
// volante, un vestito appeso: il secondo parere quasi mai. Una sagoma è "provata" se lui ne riconosce
// almeno HU_PART; contano le ultime HU_N volte (più sì che no), al massimo di HU_KEEP ms fa
const HU_PART = +VER_Q.get('hupart') || 0.3, HU_N = 5, HU_KEEP = 8000;
// ogni quanto riguardare: chi non è ancora provato, chi sembra proprio non esserlo, chi lo è già
const HU_NEW_MS = 150, HU_BAD_MS = 600, HU_OLD_MS = 2500;
const NO_HU = VER_Q.has('nohu');
const SCAN_MS = 120; // ogni quanto cerco le persone
// Lente sul mirino: oltre all'immagine intera, il rilevatore guarda ingrandita la zona dove si spara
// (lati in frazioni del lato corto dello schermo). Chi è lontano nell'immagine intera è alto pochi
// pixel e il modello non lo vede; ingrandito sì.
// per le prove: ?nomv=1 niente posizione prevista, ?noshift=1 sagome mai spostate, ?nofast=1 allo
// sparo sempre la ricerca completa (senza la via veloce)
const DBG_NOMV = VER_Q.has('nomv'), DBG_NOSHIFT = VER_Q.has('noshift'), DBG_NOFAST = VER_Q.has('nofast');
// per le prove: telefono lento (ogni modello dura slow volte tanto)
const DBG_SLOW = +VER_Q.get('slow') || 1;
// allo sparo al massimo tanti scheletri; agli altri riquadri basta il segmentatore (vedi shotPose)
const SHOT_POSES = 4;
const DBG_NOBLACK = typeof location !== 'undefined' && new URLSearchParams(location.search).has('noblack');
const ZOOMS = typeof location !== 'undefined' && new URLSearchParams(location.search).has('nolens') ? [] : [1, 0.4];
const ZIN = 320; // l'immagine che il rilevatore guarda (efficientdet lite0)
const POSE_MS = 100; // ogni quanto aggiorno lo scheletro di ognuno
// per quanto la sagoma di una persona serve a coprirla nei ritagli degli altri (ms): con tante persone
// (e la lente sul mirino) lo scheletro di ognuno si aggiorna più di rado, e senza coprirla il vicino
// si confonde (le sue mani sembrano coperte e non si capisce più se tiene il telefono)
const MASK_KEEP = 1600;
// mappe del colpo immediato: una sagoma calcolata fino a tanto fa vale ancora se il riquadro della
// persona trovato adesso è grande uguale e quasi nello stesso posto
const POSE_CARRY_MS = +VER_Q.get('carry') || 6000;

const mpCache = new Map();
// module = true nel thread a parte (lì il codice di MediaPipe si carica come modulo)
export function mpLoad(base, module = false) {
  const key = base + (module ? '#m' : '');
  let p = mpCache.get(key);
  if (!p) {
    p = (async () => {
      const mp = await import(`${base}/vision_bundle.mjs`);
      const fs = await mp.FilesetResolver.forVisionTasks(`${base}/wasm`, module);
      return { mp, fs };
    })();
    p.catch(() => mpCache.delete(key));
    mpCache.set(key, p);
  }
  return p;
}

// ---------------------------------------------------------------- colori
export function rgbToLab(r, g, b) {
  const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const R = lin(r), G = lin(g), B = lin(b);
  const X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const Y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(X), fy = f(Y), fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

// Distanza tra colori: la luminosità pesa meno perché cambia molto con la luce.
export function colorDist(a, b) {
  const dL = (a[0] - b[0]) * 0.45;
  return Math.hypot(dL, a[1] - b[1], a[2] - b[2]);
}

// Stessi vestiti? Colori del busto presi nello stesso modo (4 punti, o 1 senza scheletro)
export function sameLook(a, b) {
  if (!a || !b || !a.length || !b.length) return false;
  if (a.length !== b.length) {
    const avg = l => [0, 1, 2].map(i => l.reduce((s, c) => s + c[i], 0) / l.length);
    return colorDist(avg(a), avg(b)) < 24;
  }
  let ok = 0;
  for (let i = 0; i < a.length; i++) if (colorDist(a[i], b[i]) < 24) ok++;
  return ok * 2 >= a.length + 1;
}

export function chroma(lab) {
  return Math.hypot(lab[1], lab[2]);
}

export const median = arr => {
  arr.sort((x, y) => x - y);
  return arr[arr.length >> 1];
};

// Unisce le persone trovate nell'immagine intera e nelle lenti: la stessa persona vista due volte
// resta una (col riquadro intero, non tagliato dal bordo della lente, e il punteggio più alto)
export function mergeDets(list) {
  const out = [];
  const area = q => q.w * q.h;
  const inter = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  for (const d of list) {
    let tw = null;
    for (const o of out) {
      if (o.c !== d.c) continue;
      const i = inter(o, d);
      const small = Math.min(area(o), area(d)), big = Math.max(area(o), area(d));
      // stesso riquadro, o uno tagliato dal bordo della lente dentro l'altro (largo almeno un terzo
      // dell'altro: un omino lontano tagliato dalla lente dentro una "persona" finta grande quanto lo
      // schermo, come un divano visto da vicino, resta lui), o (da due ingrandimenti diversi) uno
      // quasi tutto dentro l'altro e grande almeno la metà
      if (i / (area(o) + area(d) - i) > 0.5 || (d.cut && i > area(d) * 0.7 && d.w > o.w * 0.3) || (o.cut && i > area(o) * 0.7 && o.w > d.w * 0.3) ||
        (o.z !== d.z && i > small * 0.75 && small > big * 0.45)) { tw = o; break; }
    }
    if (!tw) { out.push({ ...d }); continue; }
    if ((tw.cut && !d.cut) || (!!tw.cut === !!d.cut && d.s > tw.s)) Object.assign(tw, { x: d.x, y: d.y, w: d.w, h: d.h, cut: d.cut });
    tw.s = Math.max(tw.s, d.s);
    tw.z = Math.max(tw.z, d.z);
  }
  return out;
}

// colore mediano di un cerchio dell'immagine (coordinate del video)
export function sampleColor(sctx, src, vw, cx, cy, rad) {
  const n = 24;
  const sk = (src.videoWidth || src.width || vw) / vw;
  sctx.clearRect(0, 0, n, n);
  sctx.drawImage(src, (cx - rad) * sk, (cy - rad) * sk, rad * 2 * sk, rad * 2 * sk, 0, 0, n, n);
  const d = sctx.getImageData(0, 0, n, n).data;
  const R = [], G = [], B = [];
  for (let i = 0; i < d.length; i += 4) {
    const x = (i >> 2) % n - n / 2 + 0.5, y = Math.floor((i >> 2) / n) - n / 2 + 0.5;
    if (x * x + y * y > (n / 2) * (n / 2)) continue;
    R.push(d[i]); G.push(d[i + 1]); B.push(d[i + 2]);
  }
  const r = median(R), g = median(G), b = median(B);
  return { lab: rgbToLab(r, g, b), hex: '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('') };
}

// punto dello schermo di gioco → punto del video (come Camera.toVideo, ma senza la fotocamera)
export function toVideo(sx, sy, g) {
  const a = sx - g.W / 2, b = sy - g.H / 2;
  let dx = a, dy = b;
  if (g.rot === 90) { dx = -b; dy = a; }
  if (g.rot === -90) { dx = b; dy = -a; }
  return { x: g.vw / 2 + dx / g.k, y: g.vh / 2 + dy / g.k };
}

// ---------------------------------------------------------------- corpo
// punti del corpo (MediaPipe Pose)
const NOSE = 0, EAR_L = 7, EAR_R = 8, SH_L = 11, SH_R = 12, EL_L = 13, EL_R = 14, WR_L = 15, WR_R = 16;
const HIP_L = 23, HIP_R = 24, KN_L = 25, KN_R = 26, AN_L = 27, AN_R = 28;
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
// spessore (raggio) di braccia e gambe in frazioni della lunghezza del busto
const LIMBS = [
  [11, 13, 0.11], [13, 15, 0.09], [12, 14, 0.11], [14, 16, 0.09],
  [23, 25, 0.16], [25, 27, 0.12], [24, 26, 0.16], [26, 28, 0.12],
];
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function segDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

// Il punto pt è sul corpo ricostruito dallo scheletro? (quando la sagoma non c'è)
export function skeletonBody(lm, fr, pt, slack) {
  const ok = i => lm[i].v > 0.5;
  const T = fr.T;
  // busto: quadrilatero spalle-fianchi, un po' più largo delle ossa
  if ([11, 12, 23, 24].every(ok)) {
    const q = [lm[11], lm[12], lm[24], lm[23]];
    const c = { x: (q[0].x + q[1].x + q[2].x + q[3].x) / 4, y: (q[0].y + q[1].y + q[2].y + q[3].y) / 4 };
    const poly = q.map(p => ({ x: c.x + (p.x - c.x) * 1.18, y: c.y + (p.y - c.y) * 1.08 }));
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < (b.x - a.x) * (pt.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    if (inside) return true;
  }
  for (const [i, j, r] of LIMBS) if (ok(i) && ok(j) && segDist(pt, lm[i], lm[j]) < T * r + slack) return true;
  // mani
  for (const w of [15, 16]) if (ok(w) && dist(pt, lm[w]) < T * 0.09 + slack) return true;
  // testa e collo
  if (ok(0) && dist(pt, fr.head) < fr.head.r + slack) return true;
  if (ok(0) && ok(11) && ok(12) && segDist(pt, fr.head, fr.S) < T * 0.1 + slack) return true;
  return false;
}

// La sagoma copre il punto (x, y) dello schermo, con tolleranza r pixel?
// La stessa sagoma (con lo scheletro) spostata di (dx, dy): chi si muove, se in questo fotogramma lo
// scheletro non si trova, ha la sagoma di un attimo fa portata dove il suo riquadro è adesso.
// moved = quanto è stata spostata in tutto (oltre un certo spostamento le braccia e le gambe non
// sono più dove erano: non vale più)
export function shiftPose(P, dx, dy) {
  const sh = q => ({ ...q, x: q.x + dx, y: q.y + dy });
  return {
    ...P, lm: P.lm.map(sh), fr: { ...P.fr, S: sh(P.fr.S), Hp: sh(P.fr.Hp), head: sh(P.fr.head) },
    x0: P.x0 + dx, y0: P.y0 + dy, bb: P.bb && sh(P.bb), roi: P.roi && { ...P.roi, cx: P.roi.cx + dx, cy: P.roi.cy + dy },
    box: P.box && sh(P.box), moved: (P.moved || 0) + Math.hypot(dx, dy),
  };
}
// di quanto si è spostata la persona dal riquadro a al riquadro b. Se il riquadro ha cambiato
// grandezza (tagliato dal bordo, gambe coperte, solo il busto) il centro si sposta anche se lui è
// fermo: allora vale il lato che è rimasto al suo posto (il più fermo dei due); in verticale la testa.
// Il riquadro del rilevatore trema da solo di qualche pixel anche se la persona è ferma (fino a
// 6-8 pixel, più in verticale, anche su una persona alta 25 pixel): sotto quella soglia non è un
// movimento vero e in quella direzione non sposto niente
export function boxShift(a, b) {
  if (DBG_NOSHIFT) return { dx: 0, dy: 0 };
  const same = (p, q) => Math.abs(p - q) < Math.max(p, q) * 0.15;
  const dL = b.x - a.x, dR = b.x + b.w - a.x - a.w, dT = b.y - a.y, dB = b.y + b.h - a.y - a.h;
  const dx = same(a.w, b.w) ? (dL + dR) / 2 : Math.abs(dL) < Math.abs(dR) ? dL : dR;
  const dy = same(a.h, b.h) ? (dT + dB) / 2 : dT;
  return {
    dx: Math.abs(dx) < Math.max(4, 0.12 * b.w) ? 0 : dx,
    dy: Math.abs(dy) < Math.max(8, 0.12 * b.h) ? 0 : dy,
  };
}

export function onMask(P, x, y, r) {
  const m = P.mask;
  if (!m) return null;
  const k = m.w / P.side;
  for (let i = 0; i < 9; i++) {
    const a = i * Math.PI / 4;
    const mx = Math.round((x - P.x0) * k + (i ? Math.cos(a) * r * k : 0));
    const my = Math.round((y - P.y0) * k + (i ? Math.sin(a) * r * k : 0));
    if (mx >= 0 && my >= 0 && mx < m.w && my < m.h && m.data[my * m.w + mx]) return true;
  }
  return false;
}

// La sagoma dal modello: 1 = corpo, 0 = sfondo. Con la scheda grafica certi telefoni non la
// restituiscono (errore o tutta vuota): allora null.
function readMask(mk, thr = 0.5) {
  let data = null;
  try {
    const f = mk.getAsFloat32Array();
    data = new Uint8Array(f.length);
    for (let i = 0; i < f.length; i++) data[i] = f[i] > thr ? 1 : 0;
  } catch (e) { data = null; }
  const count = d => { let n = 0; for (let i = 0; i < d.length; i += 7) n += d[i]; return n; };
  if (!data || count(data) < 8) {
    try {
      const u = mk.getAsUint8Array();
      data = new Uint8Array(u.length);
      for (let i = 0; i < u.length; i++) data[i] = u[i] > thr * 255 ? 1 : 0;
    } catch (e) { data = null; }
  }
  if (!data || count(data) < 8) return null;
  return { w: mk.width, h: mk.height, data };
}

// La sagoma sta dove lo scheletro vede bene il corpo (spalle, fianchi, busto, naso)? E non è
// tutta piena?
export function maskAgrees(P, lm, fr) {
  const m = P.mask;
  let fill = 0, n = 0;
  for (let i = 0; i < m.data.length; i += 13) { fill += m.data[i]; n++; }
  if (fill > n * 0.9) return false;
  const pts = [0, SH_L, SH_R, HIP_L, HIP_R].filter(i => lm[i].v > 0.7).map(i => lm[i]);
  if ([SH_L, SH_R, HIP_L, HIP_R].every(i => lm[i].v > 0.7)) pts.push(mid(fr.S, fr.Hp));
  if (pts.length < 3) return true;
  const r = fr.T * 0.06;
  return pts.filter(p => onMask(P, p.x, p.y, r)).length >= pts.length * 0.4;
}

// Tutte e due le mani si vedono sulla sagoma (non sono nascoste da qualcosa)?
export function handsSeen(P) {
  if (!P.mask) return true;
  const { lm, fr } = P;
  const hand = (w, p, i, t) => ({ x: (lm[w].x + lm[p].x + lm[i].x + lm[t].x) / 4, y: (lm[w].y + lm[p].y + lm[i].y + lm[t].y) / 4 });
  const r = fr.T * 0.04;
  if (![hand(15, 17, 19, 21), hand(16, 18, 20, 22)].every(h => onMask(P, h.x, h.y, r))) return false;
  // e anche gli avambracci (gomito, metà, polso): se sono coperti, le mani sono immaginate
  return [[EL_L, WR_L], [EL_R, WR_R]].every(([e, w]) => [0, 0.5, 1].every(t => onMask(P, lm[e].x + (lm[w].x - lm[e].x) * t, lm[e].y + (lm[w].y - lm[e].y) * t, r)));
}

// Misure del corpo in pixel dello schermo: spalle, bacino, lunghezza del busto, testa.
export function bodyFrame(lm) {
  const S = mid(lm[SH_L], lm[SH_R]);
  const Hp = mid(lm[HIP_L], lm[HIP_R]);
  const sw = dist(lm[SH_L], lm[SH_R]);
  const T = Math.max(dist(S, Hp), sw * 1.25, 1);
  const earsOk = Math.min(lm[EAR_L].v, lm[EAR_R].v) > 0.25;
  const hc = earsOk ? mid(lm[EAR_L], lm[EAR_R]) : lm[NOSE];
  const head = { x: hc.x, y: hc.y - T * 0.03, r: Math.max(T * 0.24, earsOk ? dist(lm[EAR_L], lm[EAR_R]) * 0.8 : 0) };
  return { S, Hp, T, sw, head };
}

// Tiene il telefono davanti a sé con due mani, come chi gioca? (in orizzontale, all'altezza
// di petto/viso). Chi ha le braccia giù, il telefono in tasca o all'orecchio non conta.
// Si vede chiaramente che NON tiene un telefono: braccia e polsi ben visibili e mani lontane tra
// loro, oppure braccia giù lungo i fianchi, oppure braccia conserte. (Mani vicine davanti al corpo,
// anche in basso, non bastano a dire di no: potrebbe tenerlo lì.)
export function clearlyNoPhone(lm, f = bodyFrame(lm)) {
  const { S, T } = f;
  const a = lm[WR_L], b = lm[WR_R], ea = lm[EL_L], eb = lm[EL_R];
  if (![a, b, ea, eb].every(p => p.v > 0.6)) return false;
  const apart = dist(a, b) > T * 0.85;
  const hanging = [[a, ea], [b, eb]].every(([w, e]) => (w.y - S.y) / T > 0.8 && w.y > e.y + T * 0.2);
  const shx = lm[SH_L].x - lm[SH_R].x;
  const crossed = Math.abs(shx) > T * 0.3 && (a.x - b.x) * shx < 0 && Math.abs(a.x - b.x) > T * 0.22;
  return apart || hanging || crossed;
}

export function holdsPhone(lm, f = bodyFrame(lm)) {
  const { S, T } = f;
  const a = lm[WR_L], b = lm[WR_R];
  const ea = lm[EL_L], eb = lm[EL_R];
  const W = mid(a, b);
  // le due mani vicine (tengono lo stesso telefono): centro della mano = polso + dita
  const hand = (w, p, i, t) => ({ x: (lm[w].x + lm[p].x + lm[i].x + lm[t].x) / 4, y: (lm[w].y + lm[p].y + lm[i].y + lm[t].y) / 4 });
  const together = dist(a, b) < T * 0.62 && dist(hand(15, 17, 19, 21), hand(16, 18, 20, 22)) < T * 0.56;
  // all'altezza del petto o più su (mani giunte in vita o braccia giù non valgono)
  const rel = (W.y - S.y) / T; // 0 = spalle, 1 = bacino
  const relNose = (W.y - lm[NOSE].y) / T;
  const raised = rel < 0.42 && relNose > -0.6;
  // avambracci alzati (non penzolano lungo i fianchi)
  const forearms = (a.y < ea.y + T * 0.12) || (b.y < eb.y + T * 0.12);
  const front = Math.abs(W.x - S.x) < T * 0.95;
  // braccia conserte: i polsi sono incrociati rispetto alle spalle
  const shx = lm[SH_L].x - lm[SH_R].x;
  const crossed = Math.abs(shx) > T * 0.3 && (a.x - b.x) * shx < 0 && Math.abs(a.x - b.x) > T * 0.22;
  // visto di fronte, tutte e due le braccia piegate verso il centro (o puntate verso di me):
  // chi indica o allarga le braccia ha un braccio teso di lato
  let bent = true;
  if (Math.abs(shx) > T * 0.45) {
    for (const [sh, el, wr] of [[SH_L, EL_L, WR_L], [SH_R, EL_R, WR_R]]) {
      const medial = Math.abs(lm[wr].x - S.x) < Math.abs(lm[el].x - S.x) + T * 0.05;
      const short = dist(lm[wr], lm[el]) < dist(lm[el], lm[sh]) * 0.6;
      if (!medial && !short) bent = false;
    }
  }
  return together && raised && forearms && front && !crossed && bent;
}

// ---------------------------------------------------------------- motore
// opts: { canvas(w, h), base, personModel, poseModel, poseLite, segModel, first: 'GPU' | 'CPU', module }
export class SagomaEngine {
  constructor(opts) {
    this.o = opts;
    this.pcan = opts.canvas(16, 16);
    this.pctx = this.pcan.getContext('2d');
    this.ccan = opts.canvas(CROP, CROP);
    this.cctx = this.ccan.getContext('2d');
    this.ocan = opts.canvas(CROP, CROP);
    this.octx = this.ocan.getContext('2d');
    this.zcan = opts.canvas(ZIN, ZIN);
    this.zctx = this.zcan.getContext('2d');
    this.zTurn = 0;
    this.small = opts.canvas(24, 24);
    this.sctx = this.small.getContext('2d', { willReadFrequently: true });
    this.personModel = null;
    this.personState = 'off';
    this.poseModel = null;
    this.poseState = 'off';
    this.segModel = null;
    this.segState = 'off';
    this.verModel = null;
    this.verState = 'off';
    // numero del fotogramma (per non rifare il secondo parere sulla stessa immagine)
    this.srcN = 0;
    // tempo speso in ogni modello (ms e quante volte), per capire dove va il tempo di uno sparo
    this.tm = {};
    // allo sparo: dove sono le persone secondo il colpo immediato (id traccia → riquadro, testa)
    this.hint = null;
    this.delegate = null;
    this.maskFails = 0;
    this.tracks = [];
    this.trackN = 0;
    this.persons = [];
    this.phones = [];
    this.personsAt = 0;
    this.lastTs = 0;
    this.src = null;
    this.g = null;
    this.onState = null;
  }

  tick(k, t0) {
    if (DBG_SLOW > 1) { const end = t0 + (performance.now() - t0) * DBG_SLOW; while (performance.now() < end); }
    this.tm[k] = (this.tm[k] || 0) + performance.now() - t0;
    this.tm[k + 'N'] = (this.tm[k + 'N'] || 0) + 1;
  }

  get loading() {
    const a = this.personState, b = this.poseState;
    return a === 'off' || a === 'loading' || b === 'off' || b === 'loading';
  }

  setState(k, v) {
    this[k] = v;
    if (this.onState) this.onState();
  }

  load() {
    return Promise.all([this.loadPerson(), this.loadPose(), this.loadSeg(), this.loadVer()]);
  }

  // Quello che serve al colpo immediato, dopo ogni fotogramma o sparo: le mappe dei colpi
  liveMaps(now) {
    return this.hitMaps(now);
  }

  // Mappa dei colpi di ogni persona com'è adesso (0 niente, 1 corpo, 2 testa), per il colpo immediato
  // nel thread principale: lì il punto del mirino si guarda in questa mappa (spostata di quanto la
  // persona si muove) senza aspettare il calcolo sull'immagine dello sparo, che poi lo conferma.
  // Senza il secondo parere (quello gira solo allo sparo).
  hitMaps(now) {
    const g = this.g;
    if (!g || this.personState !== 'ready') return [];
    const out = [];
    const grid = (x0, y0, x1, y1, test) => {
      x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(g.W, x1); y1 = Math.min(g.H, y1);
      if (x1 - x0 < 2 || y1 - y0 < 2) return null;
      const step = Math.max(3, Math.ceil(Math.max(x1 - x0, y1 - y0) / 110));
      const cols = Math.ceil((x1 - x0) / step), rows = Math.ceil((y1 - y0) / step);
      const data = new Uint8Array(cols * rows);
      let n = 0;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const v = test(x0 + (c + 0.5) * step, y0 + (r + 0.5) * step);
        if (v) { data[r * cols + c] = v; n++; }
      }
      return n ? { x0, y0, step, cols, rows, data } : null;
    };
    // appena trovate dalla ricerca, scheletro non ancora calcolato (un telefono lento ci mette un po'):
    // intanto la sagoma del segmentatore, per le due più vicine al mirino
    if (this.segState === 'ready') {
      const far = tr => Math.hypot(tr.box.x + tr.box.w / 2 - g.W / 2, tr.box.y + tr.box.h / 2 - g.H / 2) - tr.box.w / 2;
      const bare = this.tracks.filter(tr => tr.seenAt === this.personsAt && now - tr.seenAt < 5 && !tr.pose && !tr.seg && tr.score >= 0.45 && !tr.noPose && !this.dupOf(tr)).sort((a, b) => far(a) - far(b));
      for (const tr of bare.slice(0, 2)) {
        const b = tr.box, sg = this.segIn({ cx: b.x + b.w / 2, cy: b.y + b.h / 2, side: Math.max(b.w, b.h) * 1.22 }, now, tr);
        if (sg && this.segCover(sg, b) >= 0.2) { sg.box = { x: b.x, y: b.y, w: b.w, h: b.h }; tr.seg = sg; }
      }
    }
    for (const tr of this.tracks) {
      let P = tr.pose, Sg = tr.seg;
      // vista da poco: trovata dalla ricerca, o con lo scheletro o la sagoma appena calcolati (dopo
      // uno sparo la ricerca non si rifà, lo scheletro sì)
      const last = Math.max(tr.seenAt, P ? P.at : -1e9, Sg ? Sg.at : -1e9);
      // (su un telefono lento l'ultima ricerca può essere di un po' fa: quanto è vecchia la mappa lo
      // giudica il colpo immediato)
      if (now - last > 2500 || !this.hereNow(tr, this.personsAt)) continue;
      if (!P && !Sg && this.poseState !== 'failed') continue;
      const segOnly = !!(Sg && (!P || P.at < Sg.at));
      let at = segOnly ? Sg.at : P ? P.at : tr.seenAt;
      // sagoma calcolata qualche fotogramma fa, ma il riquadro trovato adesso è grande uguale e
      // quasi nello stesso posto: è ancora lei (chi sta fermo o si sposta poco), portata dove è
      // il riquadro adesso; vale come vista adesso
      const Q = segOnly ? Sg : P;
      if (Q && Q.box && tr.seenAt > Q.at && now - Q.at < POSE_CARRY_MS) {
        const b = tr.box, d = boxShift(Q.box, b), l = Math.hypot(d.dx, d.dy);
        const same = Math.abs(b.h - Q.box.h) < Q.box.h * 0.15 && Math.abs(b.w - Q.box.w) < Q.box.w * 0.2;
        if (same && (Q.moved || 0) + l <= b.h * 0.25) {
          if (l > 0.5) {
            if (segOnly) Sg = { ...Sg, x0: Sg.x0 + d.dx, y0: Sg.y0 + d.dy, moved: (Sg.moved || 0) + l };
            else P = shiftPose(P, d.dx, d.dy);
          }
          at = tr.seenAt;
        }
      }
      const bs = [tr.box, P ? P.bb : null].filter(Boolean);
      const keepP = tr.pose, keepS = tr.seg, keepV = [this.lastVer, this.lastSeen, this.lastFurn];
      tr.pose = P;
      tr.seg = Sg;
      // se allo sparo il secondo parere ha già guardato questa persona in questa immagine, vale anche
      // per la mappa (dove lui dice che non è una persona, per esempio la poltrona accanto, niente
      // colpo): così la mappa decide come il calcolo preciso
      const ver = !!(tr.ver && tr.ver.n === this.srcN && P && !segOnly && P.at >= now - 1);
      let m;
      try {
        m = grid(Math.min(...bs.map(q => q.x - q.w * 0.12)), Math.min(...bs.map(q => q.y - q.h * 0.06)),
          Math.max(...bs.map(q => q.x + q.w * 1.12)), Math.max(...bs.map(q => q.y + q.h * 1.06)),
          (x, y) => {
            const h = this.bodyHit(tr, x, y, 1);
            if (!h) return 0;
            if (ver && !h.phone && !this.verOk(tr, x, y, now, h.head || this.nearHead(tr, x, y), true, !!h.seg)) return 0;
            return h.head ? 2 : 1;
          });
      } finally {
        tr.pose = keepP;
        tr.seg = keepS;
        [this.lastVer, this.lastSeen, this.lastFurn] = keepV;
      }
      if (!m) continue;
      // seen: età del riquadro (per misurare quanto si muove la persona tra una mappa e l'altra)
      out.push({ ...m, id: tr.id, hu: this.human(tr, now), hn: this.notHuman(tr, now), box: { x: tr.box.x, y: tr.box.y, w: tr.box.w, h: tr.box.h }, posed: !!P && !segOnly, ver,
        head: P && !segOnly ? { x: P.fr.head.x, y: P.fr.head.y, r: P.fr.head.r } : null,
        vx: tr.vx || 0, vy: tr.vy || 0, age: Math.max(0, now - at), seen: Math.max(0, now - tr.seenAt),
        verdict: this.verdict(tr, now), player: this.poseState === 'failed' || this.isPlayer(tr, now),
        r: this.sizeOf(tr) * 0.4, labs: P ? this.torsoColors(tr) : null });
    }
    return out;
  }

  reset() {
    this.tracks = [];
    this.persons = [];
    this.phones = [];
    this.personsAt = 0;
    this.allAt = 0;
  }

  async loadPerson() {
    if (this.personState !== 'off') return;
    this.setState('personState', 'loading');
    try {
      const { mp, fs } = await mpLoad(this.o.base, this.o.module);
      const opts = d => ({
        baseOptions: { modelAssetPath: this.o.personModel, delegate: d },
        runningMode: 'VIDEO',
        scoreThreshold: 0.22,
        maxResults: 10,
        // anche i telefoni: chi gioca ne tiene uno in orizzontale davanti a sé
        categoryAllowlist: ['person', 'cell phone'],
      });
      try {
        this.personModel = await mp.ObjectDetector.createFromOptions(fs, opts(this.o.first));
      } catch (e) {
        if (this.o.first === 'CPU') throw e;
        this.personModel = await mp.ObjectDetector.createFromOptions(fs, opts('CPU'));
      }
      this.setState('personState', 'ready');
    } catch (e) {
      console.warn('person model', e);
      this.setState('personState', 'failed');
    }
  }

  async loadPose() {
    if (this.poseState !== 'off') return;
    this.setState('poseState', 'loading');
    try {
      const { mp, fs } = await mpLoad(this.o.base, this.o.module);
      const opts = (d, path) => this.poseOpts(d, path);
      try {
        this.poseModel = await mp.PoseLandmarker.createFromOptions(fs, opts(this.o.first, this.o.poseModel));
        this.delegate = this.o.first;
      } catch (e) {
        if (this.o.first === 'CPU') throw e;
        // senza scheda grafica il modello grande è lento: uso quello leggero
        this.poseModel = await mp.PoseLandmarker.createFromOptions(fs, opts('CPU', this.o.poseLite || this.o.poseModel));
        this.delegate = 'CPU';
      }
      this.setState('poseState', 'ready');
    } catch (e) {
      console.warn('pose model', e);
      this.setState('poseState', 'failed');
    }
  }

  // Segmentatore di persone (piccolo e veloce): la sagoma quando lo scheletro non si trova, per
  // esempio da vicino con la testa fuori dall'inquadratura o mentre ci si muove veloce.
  // Facoltativo: se non si carica resta tutto come prima.
  async loadSeg() {
    if (this.segState !== 'off' || !this.o.segModel) return;
    this.segState = 'loading';
    try {
      const { mp, fs } = await mpLoad(this.o.base, this.o.module);
      this.segModel = await mp.ImageSegmenter.createFromOptions(fs, {
        baseOptions: { modelAssetPath: this.o.segModel, delegate: 'CPU' },
        runningMode: 'IMAGE',
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      });
      this.segState = 'ready';
    } catch (e) {
      console.warn('seg model', e);
      this.segState = 'failed';
    }
  }

  // Un giro a vuoto dei modelli della sentinella: il primo calcolo è sempre il più lento, e non deve
  // toccare al primo sparo
  warmScout() {
    try {
      this.zctx.fillRect(0, 0, ZIN, ZIN);
      this.detectIn(this.zcan, performance.now(), 0, 0, 1, ZIN);
      this.cctx.fillRect(0, 0, CROP, CROP);
      for (const m of [this.segModel, this.verModel]) { const r = m.segment(this.ccan); r && r.close && r.close(); }
    } catch (e) {}
  }

  // Il secondo parere (facoltativo): se non si carica, decide la sagoma da sola come prima
  async loadVer() {
    if (this.verState !== 'off' || !this.o.verModel) return;
    this.verState = 'loading';
    try {
      const { mp, fs } = await mpLoad(this.o.base, this.o.module);
      this.verModel = await mp.ImageSegmenter.createFromOptions(fs, {
        baseOptions: { modelAssetPath: this.o.verModel, delegate: 'CPU' },
        runningMode: 'IMAGE',
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      });
      this.verState = 'ready';
    } catch (e) {
      console.warn('ver model', e);
      this.verState = 'failed';
    }
  }

  poseOpts(d, path) {
    return {
      baseOptions: { modelAssetPath: path, delegate: d },
      runningMode: 'IMAGE',
      numPoses: 2,
      minPoseDetectionConfidence: 0.3,
      minPosePresenceConfidence: 0.3,
      outputSegmentationMasks: true,
    };
  }

  // Il modello della posa passa al processore (la sagoma lì arriva sempre). Intanto resta quello di
  // prima, così il gioco non si ferma.
  async poseToCPU() {
    if (this.toCPU) return;
    this.toCPU = true;
    try {
      const { mp, fs } = await mpLoad(this.o.base, this.o.module);
      const m = await mp.PoseLandmarker.createFromOptions(fs, this.poseOpts('CPU', this.o.poseModel));
      const old = this.poseModel;
      this.poseModel = m;
      this.delegate = 'CPU';
      this.maskFails = 0;
      try { old.close(); } catch (e) {}
      this.setState('poseState', 'ready');
    } catch (e) {
      console.warn('pose cpu', e);
    }
  }

  // Un fotogramma: cerca le persone (ogni tanto) e aggiorna lo scheletro di chi è più indietro.
  // max = quanti calcoli al massimo (nel thread principale 1, così il gioco non si blocca).
  frame(src, g, now, max = 2) {
    let n = 0;
    for (const k of this.frameSteps(src, g, now, max)) n = k;
    return n;
  }

  // Lo stesso, un pezzo alla volta (ricerca delle persone, poi uno scheletro): tra un pezzo e
  // l'altro il thread a parte guarda se è arrivato uno sparo, che passa avanti (e il resto del
  // fotogramma si salta: lo sparo ha appena guardato un'immagine più nuova)
  *frameSteps(src, g, now, max = 2) {
    this.src = src;
    this.g = g;
    this.srcN++;
    let n = 0;
    if (this.personState !== 'ready') return;
    // con un calcolo solo per volta (thread principale) alterno ricerca e scheletro: se la ricerca
    // dura più del suo intervallo, lo scheletro non toccherebbe mai
    const needPose = this.poseState === 'ready' && this.tracks.some(tr => now - tr.poseAt > this.poseEvery(tr) && now - tr.seenAt < 300);
    // nel thread principale (telefoni vecchi, lenti) niente lente tra uno sparo e l'altro: la si usa
    // allo sparo, e il tempo resta allo scheletro di chi è già trovato
    if (now - this.personsAt > SCAN_MS && !(max === 1 && this.lastScan && needPose)) { yield* this.scanSteps(now, false, undefined, undefined, max > 1); n++; this.lastScan = true; yield n; }
    else this.lastScan = false;
    if (this.poseState !== 'ready') return;
    while (n < max) {
      let t = null;
      for (const tr of this.tracks) if (now - tr.poseAt > this.poseEvery(tr) && now - tr.seenAt < 300 && (!t || tr.poseAt < t.poseAt)) t = tr;
      if (!t) break;
      yield* this.poseSteps(t, now);
      n++;
      yield n;
    }
    if (this.proveOne(now)) yield n;
  }

  // Prova (secondo parere) una sola persona a fotogramma: prima chi non è ancora provato e chi è più
  // vicino al mirino. Così quando arriva lo sparo di solito si sa già se è una persona
  proveOne(now) {
    if (this.verState !== 'ready' || NO_HU) return false;
    const g = this.g;
    let best = null;
    for (const tr of this.tracks) {
      if (now - tr.seenAt > 60 && !(tr.pose && tr.pose.at >= now)) continue;
      if ((!tr.pose && !tr.seg) || !this.hereNow(tr, this.personsAt) || this.dupOf(tr)) continue;
      const H = tr.hu || [], last = H.length ? H[H.length - 1].at : -1e9, ok = this.human(tr, now);
      // (un solo sì può essere uno sbaglio, per esempio su un volante: si ricontrolla subito)
      const sure = ok && this.votes(tr, now) >= 2;
      const every = sure ? HU_OLD_MS : !ok && H.length >= 3 ? HU_BAD_MS : HU_NEW_MS;
      if (now - last < every) continue;
      const b = tr.box, k = (sure ? 2e5 : ok ? 1e5 : 0) + Math.hypot(Math.max(b.x - g.W / 2, g.W / 2 - b.x - b.w, 0), Math.max(b.y - g.H / 2, g.H / 2 - b.y - b.h, 0));
      if (!best || k < best.k) best = { k, tr };
    }
    if (!best) return false;
    this.prove(best.tr, now);
    return true;
  }

  // Quanta parte della sua sagoma è una persona anche per il secondo parere?
  prove(tr, now) {
    const V = this.verMask(tr, now);
    if (!V) return;
    const b = tr.box, x0 = Math.max(0, b.x), y0 = Math.max(0, b.y), w = Math.min(this.g.W, b.x + b.w) - x0, h = Math.min(this.g.H, b.y + b.h) - y0, N = 20;
    let n = 0, k = 0;
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const x = x0 + (c + 0.5) * w / N, y = y0 + (r + 0.5) * h / N;
      if (!this.bodyHit(tr, x, y, 1)) continue;
      n++;
      if (this.verAt(V, x, y) >= VER_TWO) k++;
    }
    if (n >= 8) this.noteHuman(tr, now, k / n >= HU_PART);
  }

  noteHuman(tr, now, ok) {
    const H = tr.hu || (tr.hu = []);
    if (H.length && now - H[H.length - 1].at < 30) { if (ok) H[H.length - 1].ok = true; return; }
    H.push({ at: now, ok });
    if (H.length > HU_N) H.shift();
  }

  // sì meno no del secondo parere, tra gli ultimi
  votes(tr, now) {
    let v = 0;
    for (const q of tr.hu || []) if (now - q.at < HU_KEEP) v += q.ok ? 1 : -1;
    return v;
  }

  // Smentita: il secondo parere ha già detto no almeno due volte più che sì (un oggetto)
  notHuman(tr, now) { return this.verState === 'ready' && !NO_HU && this.votes(tr, now) <= -2; }

  human(tr, now) {
    // (senza il secondo parere non si può provare: vale come prima)
    if (this.verState !== 'ready' || NO_HU) return true;
    return this.votes(tr, now) > 0;
  }

  // Il secondo parere su un ritaglio qualunque: { d, w, h, … } o null
  verCrop(roi, now) {
    if (this.verState !== 'ready') return null;
    const cr = this.drawCrop(roi, now, null, true);
    let res = null;
    try {
      const t0 = performance.now();
      res = this.verModel.segment(this.ccan);
      this.tick('ver', t0);
      const m = res.confidenceMasks && res.confidenceMasks[VER_PERSON];
      return m ? { d: m.getAsFloat32Array().slice(), w: m.width, h: m.height, x0: cr.x0, y0: cr.y0, side: cr.side } : null;
    } catch (e) {
      return null;
    } finally {
      try { res && res.close && res.close(); } catch (e) {}
    }
  }

  // Sagoma non ancora provata: nel punto (px, py) c'è una persona? (nel suo riquadro b, o da vicino)
  humanAt(b, px, py, now, V = null) {
    if (this.verState !== 'ready' || NO_HU) return true;
    V = V || this.verCrop({ cx: b.x + b.w / 2, cy: b.y + b.h / 2, side: Math.max(b.w, b.h) * 1.22 }, now);
    if (!V || this.verAt(V, px, py) >= VER_TWO) return true;
    V = this.verCrop({ cx: px, cy: py, side: this.g.H * 0.5 }, now);
    return !V || this.verAt(V, px, py) >= VER_TWO;
  }

  // Ogni quanto ricalcolare lo scheletro di questa persona: un riquadro dove lo scheletro non si
  // trova mai (un pezzo di persona trovato dalla lente, un manifesto) o già dentro un'altra persona
  // con lo scheletro si riprova più di rado, così il tempo va alle persone vere
  poseEvery(tr) {
    if (tr.noPose >= 3) return POSE_MS * (this.dupOf(tr) ? 8 : 4);
    return POSE_MS;
  }

  // Trova le persone nell'immagine (riquadri in coordinate dello schermo di gioco): nell'immagine
  // intera e in una lente sulla zona del mirino (cx, cy), che a ogni giro cambia ingrandimento;
  // all = tutte le lenti (allo sparo)
  // (un'immagine alla volta: tra una e l'altra il thread a parte può dare la risposta rapida a uno
  // sparo; in found le persone trovate finora in questa immagine)
  scanPersons(...a) {
    for (const _ of this.scanSteps(...a));
  }

  *scanSteps(now, all = false, cx = this.g.W / 2, cy = this.g.H / 2, lens = true) {
    // il modello vede l'immagine dritta, come la vedi tu sullo schermo (anche se il gioco è girato)
    const g = this.g;
    const sc = Math.min(1, 512 / Math.max(g.W, g.H));
    const cw = Math.round(g.W * sc), ch = Math.round(g.H * sc);
    if (this.pcan.width !== cw || this.pcan.height !== ch) { this.pcan.width = cw; this.pcan.height = ch; }
    const c = this.pctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.translate(cw / 2, ch / 2);
    c.rotate(-g.rot * Math.PI / 180);
    c.scale(g.k * sc, g.k * sc);
    c.drawImage(this.src, -g.vw / 2, -g.vh / 2, g.vw, g.vh);
    let dets = (this.detectIn(this.pcan, now, 0, 0, 1 / sc, 0) || []).map(d => ({ ...d, z: 0 }));
    this.found = dets;
    yield 'det';
    const side0 = Math.min(g.W, g.H);
    // finché non c'è nessuno da seguire si cerca uno appena sbucato: quasi sempre solo l'immagine
    // intera (una passata invece di due, lo trova prima), e la lente, per chi è lontano, un giro su tre
    const empty = !all && !this.tracks.some(tr => now - tr.seenAt < 600);
    if (lens && !all) this.idle = empty ? (this.idle || 0) + 1 : 0;
    let zs = all || !ZOOMS.length ? ZOOMS : lens && (!empty || this.idle % 3 === 0) ? [ZOOMS[this.zTurn++ % ZOOMS.length]] : [];
    // se nel punto (il mirino, o dove arriva lo sparo) c'è già una persona grande (vicina) trovata con
    // sicurezza, le lenti (per chi è piccolo e lontano) non servono: lì dietro di lei non si vede
    // nessuno, e il calcolo finisce prima. Deve essere una persona vera, seguita da poco con la sua
    // sagoma (non un mobile preso per una persona); allo sparo, che decide il colpo, il punto deve
    // essere proprio sulla sua sagoma (accanto al braccio può vedersi qualcuno lontano)
    if (zs.length) {
      const big = dets.filter(d => d.c === 'person' && d.s >= 0.5 && d.h >= g.H * 0.4 && cx > d.x && cx < d.x + d.w && cy > d.y && cy < d.y + d.h);
      const ov = (a, b) => { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > 0 && h > 0 ? w * h / (a.w * a.h + b.w * b.h - w * h) : 0; };
      const keep = Math.min(1200, Math.max(600, (this.scanGap || SCAN_MS) * 1.6));
      const shot = all === 'auto';
      if (big.length && this.tracks.some(tr => {
        const P = tr.pose && tr.pose.mask && now - tr.pose.at < keep ? tr.pose : null;
        // (dove il colpo immediato ha ritrovato la persona, se lo sa)
        const hn = this.hint && this.hint.get(tr.id), b = hn ? hn.box : tr.box;
        if (b.h < g.H * 0.35) return false;
        if (!shot) return (P || (tr.seg && now - tr.seg.at < keep)) && big.some(d => ov(d, b) > 0.3);
        // la sagoma spostata come il riquadro trovato adesso da quando è stata calcolata
        return P && P.box && big.some(d => {
          if (ov(d, b) <= 0.3) return false;
          const s = boxShift(P.box, d);
          return onMask(shiftPose(P, s.dx, s.dy), cx, cy, 0);
        });
      })) zs = [];
    }
    for (const z of zs) {
      const side = side0 * z;
      const x0 = cx - side / 2, y0 = cy - side / 2, s2 = ZIN / side;
      const zc = this.zctx;
      zc.setTransform(1, 0, 0, 1, 0, 0);
      zc.fillStyle = '#000';
      zc.fillRect(0, 0, ZIN, ZIN);
      zc.translate((g.W / 2 - x0) * s2, (g.H / 2 - y0) * s2);
      zc.rotate(-g.rot * Math.PI / 180);
      zc.scale(g.k * s2, g.k * s2);
      zc.drawImage(this.src, -g.vw / 2, -g.vh / 2, g.vw, g.vh);
      const zd = this.detectIn(this.zcan, now, x0, y0, 1 / s2, ZIN);
      if (zd) dets = dets.concat(zd.map(d => ({ ...d, z: 1 / z })));
      this.found = dets;
      yield 'det';
    }
    const all2 = mergeDets(dets);
    this.persons = all2.filter(d => d.c !== 'cell phone');
    this.phones = all2.filter(d => d.c === 'cell phone' && d.s >= 0.18);
    // ogni quanto si cercano le persone davvero (su un telefono lento molto più di SCAN_MS)
    if (this.personsAt && now > this.personsAt) this.scanGap = Math.min(3000, (this.scanGap || SCAN_MS) * 0.7 + (now - this.personsAt) * 0.3);
    this.personsAt = now;
    this.matchTracks(now);
  }

  // Rilevatore sull'immagine img; riquadri riportati sullo schermo (x0, y0 + pixel × f). edge = lato
  // della lente: un riquadro che tocca il bordo è "tagliato" (la persona continua fuori)
  detectIn(img, now, x0, y0, f, edge) {
    const ts = Math.max(now, this.lastTs + 1);
    this.lastTs = ts;
    const t0 = performance.now();
    try {
      const res = this.personModel.detectForVideo(img, ts);
      this.tick('det', t0);
      this.detMs = (this.detMs || 0) * 0.7 + (performance.now() - t0) * 0.3;
      return (res.detections || []).map(d => {
        const bb = d.boundingBox, m = edge * 0.015;
        return {
          x: x0 + bb.originX * f, y: y0 + bb.originY * f, w: bb.width * f, h: bb.height * f,
          s: d.categories && d.categories[0] ? d.categories[0].score : 1,
          c: d.categories && d.categories[0] ? d.categories[0].categoryName : 'person',
          cut: !!edge && (bb.originX < m || bb.originY < m || bb.originX + bb.width > edge - m || bb.originY + bb.height > edge - m),
        };
      });
    } catch (e) {
      return null;
    }
  }

  // Segue le persone da un fotogramma all'altro, per ricordare chi aveva il telefono in mano.
  // Mai scambiare due persone: se il telefono di chi gioca è girato di colpo, o il riquadro ha
  // cambiato grandezza di molto (uno lontano e poi uno vicinissimo), è un'altra persona.
  matchTracks(now) {
    const g = this.g;
    if (this.ev) this.ev.push('| scan ' + Math.round(now) + ' k' + (g.k || 1).toFixed(2) + ' p' + this.persons.map(b => '[' + [b.x, b.y, b.w, b.h].map(Math.round) + ']').join('') + ' tr' + this.tracks.map(t => t.id + 'k' + t.k.toFixed(2) + '@' + Math.round(now - t.seenAt)).join(','));
    const turn = g.turn || 0, k = g.k || 1;
    const used = new Set();
    // prima le coppie riquadro-persona più simili (stesso posto, stessa grandezza): un pezzo di
    // persona trovato dalla lente non deve rubare la traccia al riquadro intero della stessa persona
    const pairs = [];
    for (const b of this.persons) {
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      for (const tr of this.tracks) {
        if (turn - tr.turnAt > TURN_RESET) continue;
        const o = tr.box;
        // grandezza in pixel della fotocamera (mirando l'immagine si ingrandisce, la persona no)
        const area = (b.w * b.h) / (k * k), oArea = (o.w * o.h) / (tr.k * tr.k);
        if (area > oArea * 3 || area < oArea / 3) continue;
        // dove dovrebbe essere adesso se continua a muoversi così (chi corre fa più di mezzo corpo
        // tra un controllo e l'altro); vale la più vicina tra la posizione di prima e quella prevista
        const lim = Math.max(o.w, o.h), dtp = now - tr.seenAt;
        let mx = DBG_NOMV ? 0 : (tr.vx || 0) * dtp, my = DBG_NOMV ? 0 : (tr.vy || 0) * dtp;
        const ml = Math.hypot(mx, my);
        if (ml > lim) { mx *= lim / ml; my *= lim / ml; }
        const ocx = o.x + o.w / 2, ocy = o.y + o.h / 2;
        const d = Math.min(Math.hypot(ocx - cx, ocy - cy), Math.hypot(ocx + mx - cx, ocy + my - cy)) / Math.max(b.w, b.h, o.w, o.h);
        if (d >= 0.6) continue;
        const r = area > oArea ? area / oArea : oArea / area;
        pairs.push({ b, tr, c: d + (r - 1) * 0.15 + (b.cut ? 0.15 : 0) });
      }
    }
    pairs.sort((x, y) => x.c - y.c);
    const got = new Map();
    for (const q of pairs) if (!got.has(q.b) && !used.has(q.tr)) { got.set(q.b, q.tr); used.add(q.tr); }
    used.clear();
    for (const b of [...this.persons].sort((x, y) => y.s - x.s)) {
      const best = got.get(b) || null;
      if (best) {
        // velocità (pixel per ms), solo se lo zoom non è cambiato
        const dt = now - best.seenAt, ob = best.box;
        if (dt > 0 && dt < 700 && best.k === k) {
          const vx = (b.x + b.w / 2 - ob.x - ob.w / 2) / dt, vy = (b.y + b.h / 2 - ob.y - ob.h / 2) / dt;
          best.vx = best.vx == null ? vx : best.vx * 0.4 + vx * 0.6;
          best.vy = best.vy == null ? vy : best.vy * 0.4 + vy * 0.6;
        } else { best.vx = 0; best.vy = 0; }
        best.box = b;
        best.seenAt = now;
        best.turnAt = turn;
        best.k = k;
        best.score = Math.max(b.s, best.score * 0.8);
        used.add(best);
      } else {
        if (this.ev) this.ev.push('new ' + (this.trackN + 1) + ' [' + [b.x, b.y, b.w, b.h].map(Math.round) + '] z' + b.z + (b.cut ? 'C' : ''));
        const tr = { id: ++this.trackN, box: b, seenAt: now, turnAt: turn, k, poseAt: 0, pose: null, phoneAt: -1e9, score: b.s, noPose: 0, hist: [], phoneSeen: [], look: null, lookAt: -1e9, neg: 0, negAt: -1e9 };
        this.tracks.push(tr);
        used.add(tr);
      }
    }
    if (this.ev) for (const tr of this.tracks) if (!(now - tr.seenAt < 800 && turn - tr.turnAt <= TURN_RESET)) this.ev.push('gone ' + tr.id + ' age' + Math.round(now - tr.seenAt) + ' turn' + (turn - tr.turnAt).toFixed(1));
    // (su un telefono lento tra una ricerca e l'altra passa più tempo: la persona è la stessa)
    const lost = Math.min(2000, Math.max(800, (this.scanGap || 0) * 1.6));
    this.tracks = this.tracks.filter(tr => now - tr.seenAt < lost && turn - tr.turnAt <= TURN_RESET);
    // telefoni in mano: in orizzontale, nella parte alta del corpo, verso il centro
    for (const tr of this.tracks) {
      if (tr.seenAt !== now) continue;
      const ph = this.phoneOf(tr);
      if (!ph) continue;
      tr.phoneSeen = [...tr.phoneSeen.filter(t => now - t < 700), now];
      // visto due volte di fila (anche se lo scheletro non si trova, es. il telefono copre la faccia)
      if (tr.phoneSeen.length >= 2) {
        tr.neg = 0;
        tr.phoneAt = now;
        if (tr.pose && now - tr.pose.at < 400) { tr.look = this.torsoColors(tr); tr.lookAt = now; }
      }
    }
  }

  // Il telefono che questa persona tiene davanti a sé (in orizzontale), se lo vedo
  phoneOf(tr) {
    const b = tr.box, P = tr.pose && this.personsAt - tr.pose.at < 400 ? tr.pose : null;
    for (const p of this.phones || []) {
      if (p.w < p.h * 1.1 || p.w > b.w * 0.7) continue;
      const px = p.x + p.w / 2, py = p.y + p.h / 2;
      if (px < b.x + b.w * 0.12 || px > b.x + b.w * 0.88 || py < b.y || py > b.y + b.h * 0.62) continue;
      if (P) {
        // con lo scheletro: davanti al viso o al petto, o vicino alle mani
        const { S, T, head } = P.fr, lm = P.lm;
        const W = { x: (lm[15].x + lm[16].x) / 2, y: (lm[15].y + lm[16].y) / 2 };
        const nearHands = Math.hypot(px - W.x, py - W.y) < T * 0.7;
        const front = Math.abs(px - S.x) < T * 0.75 && py > head.y - head.r * 1.2 && py < S.y + T * 0.55;
        if (!nearHands && !front) continue;
      }
      return p;
    }
    return null;
  }

  // Una persona "vera": riquadro sicuro, oppure confermata dallo scheletro
  solid(tr) {
    return !!tr.pose || (tr.score >= 0.4 && !this.dupOf(tr));
  }

  // lo stesso corpo trovato due volte (es. un riquadro solo sulla testa): tengo quello con lo scheletro
  dupOf(tr) {
    const b = tr.box, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const inside = q => cx > q.x && cx < q.x + q.w && cy > q.y && cy < q.y + q.h && q.w * q.h > b.w * b.h;
    return this.tracks.some(o => o !== tr && o.pose && (inside(o.box) || inside(o.pose.bb)));
  }

  // Quanta parte del riquadro b copre la sagoma sg (0..1)
  segCover(sg, b) {
    let on = 0, n = 0;
    for (let i = 1; i < 10; i++) for (let j = 1; j < 10; j++) {
      n++;
      if (onMask(sg, b.x + b.w * i / 10, b.y + b.h * j / 10, 0)) on++;
    }
    return on / n;
  }

  // Scheletro e sagoma di una persona: ritaglio la sua zona alla risoluzione piena della fotocamera.
  poseTrack(tr, now) {
    for (const _ of this.poseSteps(tr, now));
  }

  // (uno scheletro alla volta)
  *poseSteps(tr, now) {
    tr.poseAt = now;
    tr.seg = null;
    // allo sparo: dove il colpo immediato ha ritrovato la persona in questa immagine (il telefono può
    // essersi spostato di molto dall'ultima ricerca): riquadro e scheletro di prima portati lì
    const hn = this.hint && this.hint.get(tr.id);
    const b = hn ? hn.box : tr.box;
    const boxRoi = { cx: b.x + b.w / 2, cy: b.y + b.h / 2, side: Math.max(b.w, b.h) * 1.22 };
    // guardo dove era il corpo un attimo fa (così lo seguo anche se si gira), altrimenti il riquadro
    // (spostato di quanto si è spostato il suo riquadro: chi corre è già più in là)
    let last = tr.pose && now - tr.pose.at < (hn ? 2500 : 450) ? tr.pose : null;
    if (last && hn && hn.head) last = shiftPose(last, hn.head.x - last.fr.head.x, hn.head.y - last.fr.head.y);
    else if (last && last.box) { const d = boxShift(last.box, b); last = shiftPose(last, d.dx, d.dy); }
    const boxHead = { x: b.x + b.w / 2, y: b.y + Math.min(b.h, b.w * 2.6) * 0.1 };
    let P = this.poseIn(last ? last.roi : boxRoi, now, last ? last.fr.head : boxHead, tr);
    if (!P && last) { yield 'pose'; P = this.poseIn(boxRoi, now, boxHead, tr); }
    // il ritaglio non conteneva tutto il corpo (es. riquadro solo sulla testa): riprovo su tutto il corpo.
    // Se lì non c'è nessuno, lo scheletro di prima era inventato.
    if (P && !P.fits) { yield 'pose'; P = this.poseIn(P.roi, now, P.fr.head, tr); }
    // deve essere la persona di questa traccia, non quella accanto: la testa o il busto nel riquadro
    if (P) {
      const inBox = q => q.x > b.x - b.w * 0.25 && q.x < b.x + b.w * 1.25 && q.y > b.y - b.h * 0.25 && q.y < b.y + b.h * 1.25;
      if (!inBox(P.fr.head) && !inBox(P.fr.S)) P = null;
    }
    if (!P) {
      // un fotogramma storto capita (persona mezza coperta): tengo per un attimo l'ultima sagoma buona,
      // portata dove è adesso il suo riquadro (se si è spostato di poco)
      if (!tr.pose || now - tr.pose.at > 350) tr.pose = null;
      else if (tr.pose.box) {
        const d = boxShift(tr.pose.box, b);
        if (Math.hypot(d.dx, d.dy) > Math.max(b.w, b.h) * 0.5) tr.pose = null;
        else if (Math.hypot(d.dx, d.dy) > 0.5) tr.pose = shiftPose(tr.pose, d.dx, d.dy);
      }
      tr.noPose++;
      // niente scheletro (da vicino, testa fuori, mosso): la sagoma la dà il segmentatore, ma solo
      // per una persona trovata con sicurezza e non già coperta da un'altra con lo scheletro; e la
      // sagoma deve riempire una buona parte del riquadro (un manifesto o un riflesso no)
      if (tr.score >= 0.4 && !this.dupOf(tr)) {
        const sg = this.segIn(boxRoi, now, tr);
        if (sg && this.segCover(sg, b) >= 0.2) { sg.box = { x: b.x, y: b.y, w: b.w, h: b.h }; tr.seg = sg; }
      }
      // sempre gli stessi vestiti di quando giocava?
      if (tr.look && now - tr.phoneAt < PLAYER_KEEP && sameLook(tr.look, this.torsoColors(tr))) tr.lookAt = now;
      return;
    }
    tr.noPose = 0;
    // scheletro sì ma sagoma no (la scheda grafica non l'ha data): la chiedo al segmentatore, nello
    // stesso ritaglio, e la tengo se combacia con lo scheletro
    if (!P.mask && this.segState === 'ready') {
      const sg = this.segIn({ cx: P.x0 + P.side / 2, cy: P.y0 + P.side / 2, side: P.side }, now, tr);
      if (sg && maskAgrees(sg, P.lm, P.fr)) P.mask = sg.mask;
    }
    // stessa persona? Il busto non può raddoppiare o dimezzarsi da un controllo all'altro
    const prev = tr.pose && now - tr.pose.at < 700 ? tr.pose : null;
    if (prev) {
      const r = (P.fr.T / (this.g.k || 1)) / (prev.fr.T / (prev.k || 1));
      if (r > 1.9 || r < 0.52) { tr.hist = []; tr.phoneAt = -1e9; tr.phoneSeen = []; tr.look = null; tr.lookAt = -1e9; tr.neg = 0; }
    }
    P.k = this.g.k || 1;
    P.box = { x: b.x, y: b.y, w: b.w, h: b.h };
    tr.pose = P;
    // giocatore solo se lo vedo col telefono in mano in almeno 2 delle ultime 4 volte
    // (un gesto veloce, come indicare, non basta)
    // le mani devono vedersi davvero sulla sagoma: se sono dietro un muro o un divano il modello
    // le immagina, e non posso dire che tiene il telefono
    // oppure il telefono stesso, visto adesso davanti a lui
    const phoneNow = tr.phoneSeen.length && now - tr.phoneSeen[tr.phoneSeen.length - 1] < 300 && !!this.phoneOf(tr);
    tr.hist = [...(tr.hist || []).slice(-3), (holdsPhone(P.lm, P.fr) && handsSeen(P)) || phoneNow];
    if (tr.hist.filter(Boolean).length >= 2) tr.phoneAt = now;
    // quante volte di fila (in fotogrammi diversi) si vede chiaramente che non ha il telefono
    // perché sì o no (per le prove): telefono in mano, telefono visto, chiaramente senza, mani visibili
    tr.why = [holdsPhone(P.lm, P.fr) ? 'H' : 'h', phoneNow ? 'T' : 't', clearlyNoPhone(P.lm, P.fr) ? 'C' : 'c', handsSeen(P) ? 'S' : 's'].join('');
    if (tr.hist[tr.hist.length - 1]) tr.neg = 0;
    else if (!phoneNow && clearlyNoPhone(P.lm, P.fr) && handsSeen(P) && now - tr.negAt > 60) { tr.neg++; tr.negAt = now; }
    // i vestiti di quando l'ho visto col telefono in mano (proprio adesso, non per i controlli di
    // prima); poi controllo che siano sempre quelli
    if (now - tr.phoneAt < PLAYER_KEEP) {
      const look = this.torsoColors(tr);
      if (tr.phoneAt === now && tr.hist[tr.hist.length - 1]) { tr.look = look; tr.lookAt = now; }
      else if (sameLook(tr.look, look)) tr.lookAt = now;
    }
    // un'altra traccia con la stessa testa è la stessa persona: resta quella col riquadro più grande
    const twin = this.tracks.find(o => o !== tr && o.pose && dist(o.pose.fr.head, P.fr.head) < Math.max(P.fr.head.r, o.pose.fr.head.r) * 1.2);
    // (resta la traccia più vecchia, con la sua storia, ma prende il riquadro più grande: prima
    // restava quella col riquadro più grande, e con la lente che trova doppioni la persona cambiava
    // traccia di continuo e perdeva i controlli già fatti)
    if (twin) {
      const keep = twin.id < tr.id ? twin : tr;
      const drop = keep === tr ? twin : tr;
      if (drop.box.w * drop.box.h > keep.box.w * keep.box.h) keep.box = drop.box;
      keep.seenAt = Math.max(keep.seenAt, drop.seenAt);
      if (drop.phoneAt > keep.phoneAt) { keep.look = drop.look; keep.lookAt = drop.lookAt; }
      keep.phoneAt = Math.max(keep.phoneAt, drop.phoneAt);
      keep.phoneSeen = [...new Set([...keep.phoneSeen, ...drop.phoneSeen])].sort((x, y) => x - y);
      // la sagoma fresca dell'altro copriva di nero proprio lui nel mio ritaglio: lo scheletro appena
      // trovato qui è inaffidabile (sagoma storta, mani "coperte"), resta quello dell'altro
      const covered = twin.pose !== P && twin.pose.mask && now - twin.pose.at < MASK_KEEP;
      const good = covered ? twin : tr;
      keep.neg = covered ? twin.neg : Math.max(keep.neg, drop.neg);
      keep.negAt = covered ? twin.negAt : Math.max(keep.negAt, drop.negAt);
      if (keep !== good) { keep.hist = good.hist; keep.pose = good.pose; keep.poseAt = Math.max(keep.poseAt, good.poseAt); keep.why = good.why; }
      keep.hu = [...(keep.hu || []), ...(drop.hu || [])].sort((x, y) => x.at - y.at).slice(-HU_N);
      keep.noPose = 0;
      keep.mergedInto = null;
      drop.mergedInto = keep;
      if (this.ev) this.ev.push('twin keep ' + keep.id + ' drop ' + drop.id);
      this.tracks = this.tracks.filter(o => o !== drop);
    }
  }

  // sagoma come immagine nera (trasparente fuori dal corpo), per coprire una persona nel ritaglio
  maskCanvas(m) {
    if (m.cv) return m.cv;
    const cv = this.o.canvas(m.w, m.h);
    const x = cv.getContext('2d');
    const id = x.createImageData(m.w, m.h);
    for (let i = 0; i < m.data.length; i++) id.data[i * 4 + 3] = m.data[i] ? 255 : 0;
    x.putImageData(id, 0, 0);
    // un filo più grande, per non lasciare i bordi
    x.filter = 'blur(2px)';
    x.drawImage(cv, 0, 0);
    m.cv = cv;
    return cv;
  }

  // Scheletro e sagoma nella zona quadrata roi (coordinate dello schermo), alla risoluzione piena.
  // Se nel ritaglio ci sono due persone, prendo quella con la testa più vicina a want.
  // Le altre persone già riconosciute le copro di nero, così il modello non confonde i vicini.
  // Ritaglio quadrato (roi) dell'immagine alla risoluzione piena della fotocamera, con le altre
  // persone già trovate coperte di nero
  drawCrop(roi, now, tr, bare = false) {
    const g = this.g;
    const side = roi.side;
    const x0 = roi.cx - side / 2, y0 = roi.cy - side / 2;
    const s2 = CROP / side;
    const c = this.cctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#000';
    c.fillRect(0, 0, CROP, CROP);
    c.translate((g.W / 2 - x0) * s2, (g.H / 2 - y0) * s2);
    c.rotate(-g.rot * Math.PI / 180);
    c.scale(g.k * s2, g.k * s2);
    c.drawImage(this.src, -g.vw / 2, -g.vh / 2, g.vw, g.vh);
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (bare || DBG_NOBLACK) return { x0, y0, side };
    const others = this.tracks.filter(o => {
      const q = o.pose;
      if (o === tr || !q || !q.mask || now - q.at > MASK_KEEP) return false;
      // una sagoma non freschissima vale solo se la persona è ancora lì (il suo riquadro di adesso
      // è dentro la sagoma di allora)
      if (now - q.at > 450) {
        const cx = o.box.x + o.box.w / 2, cy = o.box.y + o.box.h / 2, bb = q.bb;
        if (now - o.seenAt > 300 || cx < bb.x || cx > bb.x + bb.w || cy < bb.y || cy > bb.y + bb.h) return false;
      }
      const { dx, dy } = q.box ? boxShift(q.box, o.box) : { dx: 0, dy: 0 };
      return !(q.x0 + dx > x0 + side || q.x0 + dx + q.side < x0 || q.y0 + dy > y0 + side || q.y0 + dy + q.side < y0);
    });
    if (!others.length) return { x0, y0, side };
    // le sagome degli altri, tolta la sagoma di questa persona di un attimo fa: la sagoma del vicino
    // sborda un po' e non deve cancellare le sue mani (poi sembrerebbe che le mani non si vedano)
    const own = tr && tr.pose && tr.pose.mask && now - tr.pose.at < MASK_KEEP ? tr.pose : null;
    const o2 = own ? this.octx : c;
    if (own) { o2.setTransform(1, 0, 0, 1, 0, 0); o2.globalCompositeOperation = 'source-over'; o2.clearRect(0, 0, CROP, CROP); }
    // (ognuna spostata dove è adesso il riquadro di quella persona: chi corre è già più in là)
    for (const o of others) {
      const q = o.pose, { dx, dy } = q.box ? boxShift(q.box, o.box) : { dx: 0, dy: 0 };
      o2.drawImage(this.maskCanvas(q.mask), (q.x0 + dx - x0) * s2, (q.y0 + dy - y0) * s2, q.side * s2, q.side * s2);
    }
    if (own) {
      const { dx, dy } = own.box && tr ? boxShift(own.box, tr.box) : { dx: 0, dy: 0 };
      o2.globalCompositeOperation = 'destination-out';
      o2.drawImage(this.maskCanvas(own.mask), (own.x0 + dx - x0) * s2, (own.y0 + dy - y0) * s2, own.side * s2, own.side * s2);
      o2.globalCompositeOperation = 'source-over';
      c.drawImage(this.ocan, 0, 0);
    }
    return { x0, y0, side };
  }

  // La sagoma dal segmentatore nel ritaglio roi: { mask, x0, y0, side, at } o null
  segIn(roi, now, tr, bare = false) {
    if (this.segState !== 'ready') return null;
    const { x0, y0, side } = this.drawCrop(roi, now, tr, bare);
    let res = null;
    try {
      const t0 = performance.now();
      res = this.segModel.segment(this.ccan);
      this.tick('seg', t0);
      const mk = res.confidenceMasks && res.confidenceMasks[0];
      // soglia alta: con il mosso il segmentatore allarga un po' la sagoma sullo sfondo
      const mask = mk ? readMask(mk, SEG_THR) : null;
      if (!mask) return null;
      let fill = 0, n = 0;
      for (let i = 0; i < mask.data.length; i += 13) { fill += mask.data[i]; n++; }
      if (fill > n * 0.92) return null;
      return { mask, x0, y0, side, at: now };
    } catch (e) {
      return null;
    } finally {
      try { res && res.close && res.close(); } catch (e) {}
    }
  }

  poseIn(roi, now, want, tr) {
    this.poseC = (this.poseC || 0) + 1;
    const { x0, y0, side } = this.drawCrop(roi, now, tr);
    let res = null;
    try {
      const t0 = performance.now();
      res = this.poseModel.detect(this.ccan);
      this.tick('pose', t0);
      const all = (res.landmarks || []).map(l => {
        const lm = l.map(p => ({ x: x0 + p.x * side, y: y0 + p.y * side, v: p.visibility ?? 1 }));
        return { lm, fr: bodyFrame(lm) };
      });
      if (!all.length) return null;
      let k = 0;
      if (want && all.length > 1) all.forEach((c, i) => { if (dist(c.fr.head, want) < dist(all[k].fr.head, want)) k = i; });
      const { lm, fr } = all[k];
      // scheletro capovolto (fianchi sopra le spalle): da vicinissimo, con solo la testa nel ritaglio,
      // il modello a volte inventa il corpo all'insù, sopra la testa (sul muro, sulla poltrona).
      // Nessuno gioca a testa in giù: lo scheletro è sbagliato
      if (Math.abs(Math.atan2(fr.Hp.x - fr.S.x, fr.Hp.y - fr.S.y)) > Math.PI * 0.75) return null;
      // dove sta tutto il corpo (anche i punti stimati fuori dal ritaglio)
      let bx0 = Infinity, by0 = fr.head.y - fr.head.r * 1.3, bx1 = -Infinity, by1 = -Infinity;
      for (const p of lm) { bx0 = Math.min(bx0, p.x); bx1 = Math.max(bx1, p.x); by0 = Math.min(by0, p.y); by1 = Math.max(by1, p.y); }
      const bw = bx1 - bx0, bh = by1 - by0;
      const bb = { x: bx0 - bw * 0.08, y: by0, w: bw * 1.16, h: bh * 1.04 };
      const nroi = { cx: bx0 + bw / 2, cy: by0 + bh / 2, side: Math.max(bw, bh) * 1.2 };
      const m = side * 0.03;
      const fits = bx0 > x0 - m && bx1 < x0 + side + m && by0 > y0 - m && by1 < y0 + side + m && nroi.side > side * 0.55;
      const mk = res.segmentationMasks && res.segmentationMasks[k];
      let mask = mk ? readMask(mk) : null;
      // una sagoma che non combacia con lo scheletro (capovolta, spostata, tutta piena) è sbagliata:
      // meglio il corpo ricostruito dallo scheletro che colpi nei punti sbagliati
      if (mask && !maskAgrees({ mask, x0, y0, side }, lm, fr)) mask = null;
      // senza sagoma i colpi si possono decidere solo sullo scheletro (meno preciso): se con la
      // scheda grafica la sagoma non arriva, passo il modello al processore, dove arriva sempre
      if (mask) this.maskFails = 0;
      else if (++this.maskFails >= 3 && this.delegate === 'GPU') this.poseToCPU();
      // quanto le mani sono avanti rispetto alle spalle (metri, stima 3D del modello)
      let wl;
      const fwd = (wl = res.worldLandmarks && res.worldLandmarks[k]) ? (wl[SH_L].z + wl[SH_R].z) / 2 - (wl[WR_L].z + wl[WR_R].z) / 2 : null;
      return { lm, fr, mask, x0, y0, side, at: now, fwd, bb, roi: nroi, fits };
    } catch (e) {
      return null;
    } finally {
      try { res && res.close && res.close(); } catch (e) {}
    }
  }

  // Il punto (px, py) è sul corpo? null = no; altrimenti { head } (testa = colpo critico).
  // Conta solo la parte del corpo che si VEDE (la sagoma): se è dietro un divano o sporge solo la
  // testa da un angolo, il divano e il muro non valgono. Niente colpi "a occhio" sul riquadro.
  bodyHit(tr, px, py, tol) {
    const P = tr.pose;
    const b = tr.box;
    // il telefono che tiene davanti a sé fa parte di lui (chi gioca lo tiene davanti alla faccia)
    // e vale come un colpo in testa
    const ph = this.phoneOf(tr);
    if (ph && px > ph.x && px < ph.x + ph.w && py > ph.y && py < ph.y + ph.h) return { head: true, phone: true };
    // sagoma dal segmentatore (lo scheletro non c'era): conta il corpo che si vede, senza la testa
    // (senza scheletro non so dov'è)
    const Sg = tr.seg;
    if (Sg && (!P || P.at < Sg.at)) {
      if (px < b.x - b.w * 0.06 || px > b.x + b.w * 1.06 || py < b.y - b.h * 0.06 || py > b.y + b.h * 1.06) return null;
      return onMask(Sg, px, py, Math.max(1.5, b.h * 0.006 * tol)) ? { head: false, seg: true } : null;
    }
    if (!P) {
      // solo se il modello della sagoma non si è proprio caricato: centro del riquadro
      if (this.poseState !== 'failed') return null;
      if (px < b.x + b.w * 0.25 || px > b.x + b.w * 0.75 || py < b.y || py > b.y + b.h) return null;
      return { head: py < b.y + b.h * 0.12 };
    }
    // zona ammessa: il riquadro della persona; lo scheletro può allargarla solo se il corpo intero
    // è stato visto bene (non da vicinissimo, dove il modello tende a inventare)
    const G = this.g;
    const inB = (q, m) => px > q.x - q.w * m && px < q.x + q.w * (1 + m) && py > q.y - q.h * m && py < q.y + q.h * (1 + m);
    if (!inB(b, 0.06) && !(P.fits && b.h < G.H * 0.6 && inB(P.bb, 0.02))) return null;
    // riquadro molto più largo (o alto) dello scheletro trovato dentro: è una "persona" finta grande
    // (un divano visto da vicino) con dentro una persona vera; vale solo la zona dello scheletro
    // (la sagoma calcolata nel riquadro grande può allargarsi sul divano)
    if (P.bb && (b.w > P.bb.w * 2.5 || b.h > P.bb.h * 2.5) && !inB(P.bb, 0.1)) return null;
    const { lm, fr, mask } = P;
    const T = fr.T;
    const pt = { x: px, y: py };
    // tolleranza piccolissima: un paio di pixel, per i bordi sfumati della sagoma
    const slack = Math.max(1.5, T * 0.02 * tol);
    let on = false;
    if (mask) {
      on = onMask(P, px, py, slack);
    } else {
      // niente sagoma (raro): la ricostruisco dallo scheletro con lo spessore vero di un corpo
      // (busto pieno tra spalle e fianchi, braccia e gambe come tubi), solo dove il modello vede bene.
      // Uno scheletro alto più di due schermi e mezzo è inventato (il modello ha visto solo un pezzo
      // di chi corre lì vicino e se lo è immaginato enorme): non vale
      if (P.bb && P.bb.h > G.H * 2.5) return null;
      on = skeletonBody(lm, fr, pt, slack);
    }
    if (!on) return null;
    // testa: dentro la sagoma e nel cerchio della testa, oppure sopra il centro della testa lungo il
    // busto (fronte, capelli: il centro stimato tra le orecchie a volte è basso, verso il mento)
    const hd = fr.head, r = hd.r;
    if (dist(pt, hd) < r * 1.05) return { head: true };
    const ux = fr.S.x - fr.Hp.x, uy = fr.S.y - fr.Hp.y, ul = Math.hypot(ux, uy) || 1;
    const qx = px - hd.x, qy = py - hd.y, up = (qx * ux + qy * uy) / ul, side = Math.abs(qx * uy - qy * ux) / ul;
    return { head: up > 0 && up < r * 2 && side < r * 0.95 };
  }

  // Secondo parere sulla zona di questa persona: quanto è "persona" ogni punto secondo l'altro
  // modello (che conosce anche divani, sedie e tavoli, e non li scambia per un corpo seduto).
  // Uno per persona e per fotogramma.
  verMask(tr, now) {
    if (this.verState !== 'ready') { this.verErr = 'state ' + this.verState; return null; }
    if (tr.ver && tr.ver.n === this.srcN) return tr.ver;
    const P = tr.pose, b = tr.box;
    const roi = P ? { cx: P.x0 + P.side / 2, cy: P.y0 + P.side / 2, side: P.side } : { cx: b.x + b.w / 2, cy: b.y + b.h / 2, side: Math.max(b.w, b.h) * 1.22 };
    roi.side = Math.max(roi.side, this.g.H * VER_MIN);
    // senza coprire gli altri: qui conta solo se in quel punto c'è una persona, chiunque sia
    // (e una "persona doppia" coprirebbe proprio lui)
    const { x0, y0, side } = this.drawCrop(roi, now, tr, true);
    if (VER_LEV) this.levels();
    let res = null;
    try {
      const t0 = performance.now();
      res = this.verModel.segment(this.ccan);
      this.tick('ver', t0);
      const m = res.confidenceMasks && res.confidenceMasks[VER_PERSON];
      if (!m) { this.verErr = 'no mask ' + (res.confidenceMasks ? res.confidenceMasks.length : 'none'); return null; }
      tr.ver = { d: m.getAsFloat32Array().slice(), w: m.width, h: m.height, x0, y0, side, n: this.srcN };
      tr.ver.seen = this.verSeen(tr.ver, b);
      // il riquadro può essere sbagliato (una lente ha preso la testa con il muro sopra): quanto vede
      // la persona anche nella zona del corpo trovato dallo scheletro (dentro lo schermo)
      if (P && P.bb) {
        const G = this.g, x0b = Math.max(0, P.bb.x), y0b = Math.max(0, P.bb.y), x1b = Math.min(G.W, P.bb.x + P.bb.w), y1b = Math.min(G.H, P.bb.y + P.bb.h);
        // (solo se il riquadro e la zona dello scheletro sono diversi: se coincidono è la stessa misura)
        const q = { x: x0b, y: y0b, w: x1b - x0b, h: y1b - y0b };
        const iw = Math.min(b.x + b.w, q.x + q.w) - Math.max(b.x, q.x), ih = Math.min(b.y + b.h, q.y + q.h) - Math.max(b.y, q.y);
        const iou = iw > 0 && ih > 0 ? iw * ih / (b.w * b.h + q.w * q.h - iw * ih) : 0;
        tr.ver.seenP = q.w > 4 && q.h > 4 && iou < 0.5 ? this.verSeen(tr.ver, q) : 0;
      }
      // mobili (sedia, tavolo, divano): se il secondo modello lì vede un mobile,
      // il colpo è sul mobile anche quando la persona non la vede bene
      if (tr.ver.seen < VER_BLIND) {
        const f = new Float32Array(m.width * m.height);
        for (const k of VER_FURN) {
          const q = res.confidenceMasks[k];
          if (!q) continue;
          const a = q.getAsFloat32Array();
          for (let i = 0; i < f.length; i++) if (a[i] > f[i]) f[i] = a[i];
        }
        tr.ver.furn = f;
      }
      if (this.o.verDbg) this.o.verDbg(this.ccan, tr.ver, tr);
      return tr.ver;
    } catch (e) {
      this.verErr = String(e && e.message || e).slice(0, 200);
      return null;
    } finally {
      try { res && res.close && res.close(); } catch (e) {}
    }
  }

  // immagine buia o slavata: stendo i livelli (dal più scuro al più chiaro) prima del secondo parere
  levels() {
    const c = this.cctx, im = c.getImageData(0, 0, CROP, CROP), d = im.data, hist = new Uint32Array(256);
    for (let i = 0; i < d.length; i += 4) hist[(d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8]++;
    const n = d.length / 4;
    let lo = 0, hi = 255, a = 0;
    while (lo < 255 && (a += hist[lo]) < n * 0.01) lo++;
    a = 0; while (hi > 0 && (a += hist[hi]) < n * 0.01) hi--;
    if (hi - lo < 20 || (lo < 8 && hi > 247)) return;
    const k = 255 / (hi - lo);
    for (let i = 0; i < d.length; i += 4) { d[i] = (d[i] - lo) * k; d[i + 1] = (d[i + 1] - lo) * k; d[i + 2] = (d[i + 2] - lo) * k; }
    c.putImageData(im, 0, 0);
  }

  // quanta parte del riquadro della persona il secondo modello chiama "persona"
  verSeen(V, b) {
    const u0 = Math.max(0, Math.floor((b.x - V.x0) / V.side * V.w)), u1 = Math.min(V.w, Math.ceil((b.x + b.w - V.x0) / V.side * V.w));
    const w0 = Math.max(0, Math.floor((b.y - V.y0) / V.side * V.h)), w1 = Math.min(V.h, Math.ceil((b.y + b.h - V.y0) / V.side * V.h));
    let n = 0, k = 0;
    for (let y = w0; y < w1; y++) for (let x = u0; x < u1; x++) { n++; if (V.d[y * V.w + x] > 0.5) k++; }
    return n ? k / n : 0;
  }

  // il valore più alto nel punto e subito intorno (bordi sfumati)
  verAt(V, px, py) {
    const u = Math.floor((px - V.x0) / V.side * V.w), w = Math.floor((py - V.y0) / V.side * V.h);
    let m = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const a = u + i, c = w + j;
      if (a >= 0 && c >= 0 && a < V.w && c < V.h) m = Math.max(m, V.d[c * V.w + a]);
    }
    return m;
  }

  // vicino alla testa (capelli, nuca, collo): il secondo modello lì da lontano è spesso insicuro
  nearHead(tr, px, py) {
    const P = tr.pose;
    return !!P && dist({ x: px, y: py }, P.fr.head) < P.fr.head.r * 1.8;
  }

  // il colpo è confermato dal secondo parere? (sì anche quando il secondo modello non c'è)
  verOk(tr, px, py, now, head = false, cachedOnly = false, seg = false) {
    // il secondo modello conosce le persone in piedi o sedute: una persona sdraiata o vista storta
    // (busto lontano dalla verticale) la riconosce male, lì decide la sagoma da sola
    const P = tr.pose;
    if (P && Math.abs(Math.atan2(P.fr.Hp.x - P.fr.S.x, P.fr.Hp.y - P.fr.S.y)) > Math.PI / 4) { this.lastVer = null; return true; }
    // nel disegno della hitbox (solo per prova) non rifaccio il calcolo per ogni persona: uso quello
    // dello sparo se c'è
    if (cachedOnly && !(tr.ver && tr.ver.n === this.srcN)) return true;
    const V = this.verMask(tr, now);
    this.lastVer = V ? +this.verAt(V, px, py).toFixed(3) : null;
    this.lastSeen = V ? +V.seen.toFixed(3) : null;
    this.lastFurn = null;
    // se non vede la persona per niente (immagine buia o rumorosa) decide la sagoma dello
    // scheletro; non il segmentatore di riserva, che da solo prende anche ombre e pavimento
    // il segmentatore di riserva su una persona vicinissima (testa fuori dall'inquadratura, niente
    // scheletro) al buio fonde i vestiti scuri con lo sfondo scuro accanto: lì serve un secondo
    // parere sicuro
    const close = seg && tr.box.h > this.g.H * 0.6;
    if (!V || this.lastVer >= (close ? VER_TWO : head ? VER_HEAD : VER_THR)) return true;
    // (il secondo modello non è "cieco" se la persona la vede nella zona dello scheletro: allora il suo
    // "qui no" conta anche se il riquadro era sbagliato)
    if (V.seen >= VER_BLIND || V.seenP >= VER_BLIND || seg || !V.furn) return false;
    this.lastFurn = +this.verAt({ ...V, d: V.furn }, px, py).toFixed(3);
    return this.lastFurn < 0.3;
  }

  // Colore dei vestiti sul busto (per capire chi è tra più avversari)
  torsoColors(tr) {
    const g = this.g;
    const P = tr.pose;
    const pts = [];
    if (P) {
      const { S, Hp, T } = P.fr;
      const ax = Hp.x - S.x, ay = Hp.y - S.y;
      const nx = -ay / (T || 1), ny = ax / (T || 1);
      for (const [f, o] of [[0.55, 0], [0.4, 0.22], [0.4, -0.22], [0.75, 0]]) pts.push({ x: S.x + ax * f + nx * T * o, y: S.y + ay * f + ny * T * o, r: T * 0.09 });
    } else {
      const b = tr.box;
      pts.push({ x: b.x + b.w / 2, y: b.y + b.h * 0.35, r: b.w * 0.1 });
    }
    return pts.map(p => {
      const v = toVideo(p.x, p.y, g);
      return sampleColor(this.sctx, this.src, g.vw, v.x, v.y, Math.max(3, p.r / g.k)).lab;
    });
  }

  // Chi colpisce un proiettile che arriva nel punto (px, py) dello schermo di gioco, nell'immagine src?
  shoot(...a) {
    const it = this.shootSteps(...a);
    for (;;) { const r = it.next(); if (r.done) return r.value || null; }
  }

  // Lo stesso, un calcolo alla volta (vedi peek: la risposta rapida)
  *shootSteps(src, g, px, py, tol, now) {
    this.found = null;
    this.poseC = 0;
    this.src = src;
    this.g = g;
    this.srcN++;
    this.diag = 'loading';
    this.shotDbg = [];
    this.fastWhy = null;
    if (this.personState !== 'ready' || this.loading) return null;
    const again = now - this.allAt <= 40;
    // prima la via veloce: chi è già seguito sotto il mirino, con scheletro e sagoma ricalcolati su
    // questa immagine, senza cercare di nuovo le persone (il rilevatore di persone con tutte le
    // lenti è la parte più lenta dello sparo: due terzi del tempo)
    if (!again && this.poseState === 'ready' && !DBG_NOFAST) {
      const r = yield* this.shootIn(px, py, tol, now, true);
      if (r) return r;
    }
    // non è entrato: guardo di nuovo, con tutte le lenti puntate dove arriva il colpo
    if (!again) { yield* this.scanSteps(now, 'auto', px, py); this.allAt = now; }
    return yield* this.shootIn(px, py, tol, now, false);
  }

  // Scheletro di una persona allo sparo. Con tanti riquadri uno sopra l'altro (mobili, vestiti
  // appesi, pezzi della stessa persona) uno sparo poteva calcolarne una dozzina, più di un secondo su
  // un telefono: dopo i primi agli altri basta la sagoma del segmentatore, molto più leggera
  *shotPose(tr, now) {
    if (this.poseC < SHOT_POSES || this.segState !== 'ready') { yield* this.poseSteps(tr, now); return; }
    tr.poseAt = now;
    tr.seg = null;
    if (tr.pose && now - tr.pose.at > 350) tr.pose = null;
    if (tr.score < 0.4 || this.dupOf(tr)) return;
    const b = tr.box, sg = this.segIn({ cx: b.x + b.w / 2, cy: b.y + b.h / 2, side: Math.max(b.w, b.h) * 1.22 }, now, tr);
    if (sg && this.segCover(sg, b) >= 0.2) { sg.box = { x: b.x, y: b.y, w: b.w, h: b.h }; tr.seg = sg; }
  }

  // La sagoma di una persona già trovata, rifatta su un'immagine più nuova col solo segmentatore (vedi
  // sguardo-worker.js). q: { box: dove dovrebbe essere adesso, head, m: la sua ultima mappa dei colpi
  // calcolata bene, dx, dy: quanto si è spostata da allora, pad }. La sagoma nuova vale solo dentro
  // quella di allora portata qui e allargata di pad: il segmentatore da solo a volte prende anche il
  // mobile accanto. Risposta: la mappa (come hitMaps), o null se lì non la ritrova
  refresh(src, g, q) {
    if (this.segState !== 'ready') return null;
    this.src = src;
    this.g = g;
    const b = q.box, m = q.m;
    const sg = this.segIn({ cx: b.x + b.w / 2, cy: b.y + b.h / 2, side: Math.max(b.w, b.h) * 1.22 }, 0, null, true);
    if (!sg) return null;
    // la mappa di allora allargata di pad (prima le righe, poi le colonne)
    const st = m.step, p = Math.max(1, Math.round(q.pad / st)), cols = m.cols + 2 * p, rows = m.rows + 2 * p;
    const A = new Uint8Array(cols * rows), B = new Uint8Array(cols * rows);
    let was = 0;
    for (let r = 0; r < m.rows; r++) for (let c = 0; c < m.cols; c++) if (m.data[r * m.cols + c]) { A.fill(1, (r + p) * cols + c, (r + p) * cols + c + 2 * p + 1); was++; }
    for (let c = 0; c < cols; c++) {
      let n = 0;
      for (let r = -p; r < rows; r++) {
        if (r + p < rows) n += A[(r + p) * cols + c];
        if (r - p - 1 >= 0) n -= A[(r - p - 1) * cols + c];
        if (r >= 0 && n > 0) B[r * cols + c] = 1;
      }
    }
    const x0 = m.x0 + q.dx - p * st, y0 = m.y0 + q.dy - p * st, h = q.head;
    const data = new Uint8Array(cols * rows);
    let n = 0, out = 0;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (!B[i]) continue;
      const x = x0 + (c + 0.5) * st, y = y0 + (r + 0.5) * st;
      const old = r >= p && c >= p && r < p + m.rows && c < p + m.cols ? m.data[(r - p) * m.cols + c - p] : 0;
      if (x < 0 || y < 0 || x >= g.W || y >= g.H) { if (old) out++; continue; }
      if (!onMask(sg, x, y, 0)) continue;
      data[i] = old === 2 || (h && dist({ x, y }, h) < h.r * 1.05) ? 2 : 1;
      n++;
    }
    // deve essere proprio lei: buona parte della sagoma di allora (quella ancora sullo schermo)
    if (n < (was - out) * 0.5 || n < 12) return null;
    return { x0, y0, step: st, cols, rows, data };
  }

  // La sentinella (sguardo-worker.js): c'è una persona proprio nel punto (px, py) dello sparo? Cerca solo
  // nel quadrato alto come lo schermo lì intorno, senza aspettare il riconoscimento completo. Per un sì
  // pieno devono essere d'accordo in tre: rilevatore, segmentatore e secondo parere; la sagoma è solo
  // dove segmentatore e secondo parere coincidono. Rilevatore e secondo parere danno già un primo sì
  // (yield { yes }).
  // Risposta: { yes, … la mappa come hitMaps, senza testa } o null; this.scNo: lì di sicuro nessuno
  *scoutSteps(src, g, px, py) {
    if (this.personState !== 'ready' || this.segState !== 'ready' || this.verState !== 'ready') return null;
    this.src = src;
    this.g = g;
    const now = performance.now(), side = Math.min(g.W, g.H), x0 = px - side / 2, y0 = py - side / 2, s2 = ZIN / side;
    const zc = this.zctx;
    zc.setTransform(1, 0, 0, 1, 0, 0);
    zc.fillStyle = '#000';
    zc.fillRect(0, 0, ZIN, ZIN);
    zc.translate((g.W / 2 - x0) * s2, (g.H / 2 - y0) * s2);
    zc.rotate(-g.rot * Math.PI / 180);
    zc.scale(g.k * s2, g.k * s2);
    zc.drawImage(src, -g.vw / 2, -g.vh / 2, g.vw, g.vh);
    const off = b => Math.hypot(Math.max(b.x - px, px - b.x - b.w, 0), Math.max(b.y - py, py - b.y - b.h, 0));
    this.scNo = false;
    // tempi dei tre passi (rilevatore, secondo parere, segmentatore), per la riga del Test
    const T = this.scT = [], lap = () => T.push(Math.round(performance.now() - now));
    const D = this.detectIn(this.zcan, now, x0, y0, 1 / s2, ZIN);
    lap();
    if (!D) return null;
    const C = D.filter(d => d.c === 'person' && d.s >= SCOUT_SCORE && off(d) <= d.w * 0.04);
    // no: lì non c'è nessuno di sicuro (nessuna persona trovata, o il secondo parere dice di no)
    this.scNo = true;
    // prima chi ha il punto addosso, poi il più grande (il più vicino)
    C.sort((a, b) => (off(a) > 0) - (off(b) > 0) || b.w * b.h - a.w * a.h);
    for (const b of C.slice(0, 2)) {
      yield 'det';
      const roi = { cx: b.x + b.w / 2, cy: b.y + b.h / 2, side: Math.max(b.w, b.h) * 1.22 };
      // il punto dello sparo: anche tutto intorno deve essere corpo (sul bordo decide il calcolo)
      const e = Math.max(2, 0.03 * Math.min(b.w, b.h)), P5 = [[0, 0], [e, 0], [-e, 0], [0, e], [0, -e]];
      // prima il secondo parere, quello che non scambia gli oggetti per persone: se è d'accordo col
      // rilevatore il colpo si vede subito
      const V = this.verCrop(roi, now);
      lap();
      if (!V) { this.scNo = false; return null; }
      if (b.s >= SCOUT_SURE && P5.every(([x, y]) => this.verAt(V, px + x, py + y) >= VER_TWO)) yield { yes: b.h / g.H * 0.4 };
      let sg = this.segIn(roi, now, null, true);
      if (sg && this.segCover(sg, b) < 0.2) sg = null;
      lap();
      const segYes = !!sg && P5.every(([x, y]) => onMask(sg, px + x, py + y, 0));
      // il segmentatore a volte non vede chi è vestito scuro: se il rilevatore è sicuro, per lo sparo
      // decide il secondo parere (ma quella sagoma non si tiene)
      if (!segYes && b.s < SCOUT_DARK) continue;
      const yes = P5.every(([x, y]) => this.verAt(V, px + x, py + y) >= VER_TWO), r0 = b.h / g.H * 0.4;
      if (this.verAt(V, px, py) >= SCOUT_NO) this.scNo = false;
      if (!segYes) {
        if (P5.every(([x, y]) => this.verAt(V, px + x, py + y) >= VER_ALONE)) return { yes: r0 };
        continue;
      }
      const X0 = Math.max(0, b.x - b.w * 0.04), Y0 = Math.max(0, b.y - b.h * 0.04), X1 = Math.min(g.W, b.x + b.w * 1.04), Y1 = Math.min(g.H, b.y + b.h * 1.04);
      const step = Math.max(3, Math.ceil(Math.max(X1 - X0, Y1 - Y0) / 110)), cols = Math.ceil((X1 - X0) / step), rows = Math.ceil((Y1 - Y0) / step);
      if (cols < 1 || rows < 1) continue;
      const data = new Uint8Array(cols * rows);
      let n = 0;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const x = X0 + (c + 0.5) * step, y = Y0 + (r + 0.5) * step;
        if (onMask(sg, x, y, 0) && this.verAt(V, x, y) >= VER_TWO) { data[r * cols + c] = 1; n++; }
      }
      if (n < 12 || n < cols * rows * 0.12) continue;
      return { x0: X0, y0: Y0, step, cols, rows, data, box: { x: b.x, y: b.y, w: b.w, h: b.h }, score: b.s, r: r0, yes: yes ? r0 : 0 };
    }
    return null;
  }

  // Risposta rapida a uno sparo (un calcolo piccolo invece di cinque-dieci grandi): nel punto (px, py)
  // dell'immagine src c'è il corpo di una persona già seguita (o appena trovata in quell'immagine:
  // dets)? Guarda solo il segmentatore nel suo riquadro. Dice solo di sì, e solo se lì tutto intorno è
  // corpo; il calcolo preciso arriva dopo e conferma o annulla. Non tocca niente di quello che sta
  // facendo il motore (si può chiamare tra un passo e l'altro di un altro calcolo).
  // cap: ora della cattura, più o meno, sull'orologio di now (per sapere se un riquadro è di allora)
  peek(src, g, px, py, now, hint = null, dets = null) {
    if (this.segState !== 'ready' || this.personState !== 'ready') return null;
    const keep = [this.src, this.g];
    this.src = src;
    this.g = g;
    try {
      const has = b => px > b.x - b.w * 0.04 && px < b.x + b.w * 1.04 && py > b.y - b.h * 0.04 && py < b.y + b.h * 1.04;
      const C = [];
      if (!dets) {
        for (const tr of this.tracks) {
          const hn = hint && hint.get(tr.id);
          if (!hn && Math.abs(now - tr.seenAt) > 400) continue;
          const b = hn ? hn.box : tr.box;
          if (!has(b) || (!tr.pose && tr.score < 0.4) || this.dupOf(tr)) continue;
          C.push({ tr, b, hn });
        }
      } else {
        for (const d of dets) {
          if (d.c !== 'person' || d.s < 0.45 || !has(d)) continue;
          C.push({ tr: null, b: d, hn: null });
        }
      }
      // prima chi ha già lo scheletro (una persona vera), poi i più grandi (più vicini)
      C.sort((a, b) => (b.tr && b.tr.pose ? 1 : 0) - (a.tr && a.tr.pose ? 1 : 0) || b.b.w * b.b.h - a.b.w * a.b.h);
      for (const { tr, b, hn } of C.slice(0, 2)) {
        const sg = this.segIn({ cx: b.x + b.w / 2, cy: b.y + b.h / 2, side: Math.max(b.w, b.h) * 1.22 }, now, tr, !tr);
        if (!sg || this.segCover(sg, b) < 0.2) continue;
        const e = Math.max(2, 0.03 * Math.min(b.w, b.h));
        if (![[0, 0], [e, 0], [-e, 0], [0, e], [0, -e]].every(([x, y]) => onMask(sg, px + x, py + y, 0))) continue;
        // (mai provata come persona: decide il secondo parere in quel punto)
        if (!(tr && this.human(tr, now)) && !this.humanAt(b, px, py, now)) continue;
        // testa: se lo scheletro di un attimo fa, portato qui, dice che il punto è sulla testa
        let head = false;
        const P = tr && tr.pose;
        if (P) {
          const d = P.box ? boxShift(P.box, b) : { dx: 0, dy: 0 }, h = P.fr.head;
          head = dist({ x: px, y: py }, hn && hn.head ? hn.head : { x: h.x + d.dx, y: h.y + d.dy }) < h.r * 0.95;
        }
        return { pid: null, track: tr ? tr.id : 0, head, player: tr ? this.isPlayer(tr, now) : false, verdict: tr ? this.verdict(tr, now) : 'unknown', r: (b.h / g.H) * 0.4, labs: P ? this.torsoColors(tr) : null, how: 'peek' };
      }
      return null;
    } finally {
      [this.src, this.g] = keep;
    }
  }

  // fast = la via veloce: solo persone già seguite con lo scheletro, viste da poco (dalla ricerca o
  // con lo scheletro: durante una raffica le ricerche si fermano), il cui scheletro deve ritrovarsi
  // in questa immagine quasi dove era (se no è un'altra persona, o è scappato: decide la via completa)
  *shootIn(px, py, tol, now, fast) {
    const g = this.g;
    // "visto da poco" per la via veloce: su un telefono lento le persone si cercano più di rado
    // (lo scheletro ricalcolato adesso controlla comunque che la persona sia lì)
    const recent = Math.min(1200, Math.max(450, (this.scanGap || 0) * 1.6));
    const ready = this.poseState === 'ready';
    const cands = this.tracks
      .filter(tr => fast ? tr.pose && now - tr.pose.at < 2500 && (now - tr.seenAt < recent || now - tr.pose.at < recent || !!(this.hint && this.hint.get(tr.id))) : now - tr.seenAt < 260 && (ready || tr.score >= 0.35))
      .filter(tr => [tr.box, tr.pose && now - tr.pose.at < 450 ? tr.pose.bb : null, this.hint && this.hint.get(tr.id) ? this.hint.get(tr.id).box : null].some(b => b && px > b.x - b.w * 0.12 && px < b.x + b.w * 1.12 && py > b.y - b.h * 0.05 && py < b.y + b.h * 1.03))
      .sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h);
    // perché non è entrato (per la prova con la hitbox visibile)
    this.diag = cands.length ? 'noshape' : 'noperson';
    // perché la via veloce non è bastata (per le prove)
    if (fast) this.fastWhy = cands.length ? [] : ['nessuno ' + this.tracks.map(t => (t.pose ? Math.round(now - t.pose.at) : '-') + '/' + Math.round(now - t.seenAt)).join(' ')];
    const tried = new Set();
    // era un doppione di una persona già seguita: continuo con quella (con la sua storia)
    const follow = t => { for (let i = 0; i < 8 && t.mergedInto; i++) t = t.mergedInto; return t; };
    for (let tr of cands) {
      tr = follow(tr);
      if (tried.has(tr) || !this.tracks.includes(tr)) continue;
      const before = tr.pose;
      // (dopo la via veloce lo scheletro si ricalcola se lì non si era ritrovato: adesso il riquadro
      // è quello appena trovato)
      if (ready && (now - tr.poseAt > 40 || (!fast && tr.fastBad === now))) { yield* this.shotPose(tr, now); yield 'pose'; }
      tr = follow(tr);
      if (tried.has(tr) || !this.tracks.includes(tr)) continue;
      tried.add(tr);
      // appena comparso: guardo un'altra volta (col ritaglio centrato sullo scheletro appena trovato,
      // più preciso) per decidere se ha il telefono in mano
      if (ready && tr.pose && tr.hist.length < 2 && this.poseC < SHOT_POSES) { yield* this.poseSteps(tr, now + 1); yield 'pose'; }
      tr = follow(tr);
      if (!this.tracks.includes(tr)) continue;
      if (fast) {
        // via veloce: scheletro di questa immagine, nel riquadro della persona (lo controlla già il
        // calcolo dello scheletro) e, se l'avevo visto da poco, con la testa vicino a dove era
        const P = tr.pose;
        // (con il colpo immediato che dice dove dovrebbe essere adesso: la testa vicino a lì)
        const hn = this.hint && this.hint.get(tr.id);
        const far = P && before && (hn && hn.head ? dist(P.fr.head, hn.head) > Math.max(before.fr.T, 12) + hn.u : now - before.at < 600 && dist(P.fr.head, before.fr.head) > Math.max(before.fr.T, 12));
        if (!P || P.at < now || far) {
          tr.fastBad = now;
          this.fastWhy.push(!P || P.at < now ? 'perso' : 'spostato ' + Math.round(dist(P.fr.head, hn && hn.head ? hn.head : before.fr.head)) + '/' + Math.round(before.fr.T));
          continue;
        }
      }
      if (!tr.pose && !tr.seg && !this.solid(tr)) continue;
      // per le prove: chi ho guardato allo sparo e com'era (età della sagoma, quanto spostata)
      this.shotDbg.push({ id: tr.id, box: tr.box, here: this.hereNow(tr, now), seen: tr.seenAt === this.personsAt, pAge: tr.pose ? now - tr.pose.at : null, moved: tr.pose ? tr.pose.moved || 0 : null, mask: !!(tr.pose && tr.pose.mask), bb: tr.pose && tr.pose.bb, x0: tr.pose && tr.pose.x0, y0: tr.pose && tr.pose.y0, side: tr.pose && tr.pose.side, seg: !!tr.seg, px, py });
      if (!this.hereNow(tr, now)) { if (fast) this.fastWhy.push('qui'); continue; }
      // sagoma solo dal segmentatore in un riquadro grande (es. un divano preso per una persona),
      // ma lì dentro c'è una persona più piccola con lo scheletro: decide lei (il segmentatore nel
      // riquadro grande sborda tra le gambe e le braccia di chi corre)
      const tb = tr.box, inO = o => px > o.box.x && px < o.box.x + o.box.w && py > o.box.y && py < o.box.y + o.box.h;
      if (tr.seg && (!tr.pose || tr.pose.at < tr.seg.at) &&
        cands.some(o => o !== tr && o.pose && now - o.pose.at < 450 && o.box.w * o.box.h < tb.w * tb.h * 0.6 && inO(o))) continue;
      if (tr.pose || tr.seg) this.diag = 'outside';
      const h = this.bodyHit(tr, px, py, tol);
      if (!h) { if (fast) this.fastWhy.push('fuori'); continue; }
      // il secondo parere: lì c'è davvero una persona? (il telefono in mano no: lo trova già il
      // modello degli oggetti)
      if (!h.phone && !this.verOk(tr, px, py, now, h.head || this.nearHead(tr, px, py), false, !!h.seg)) { this.diag = 'covered'; if (fast) this.fastWhy.push('coperto'); continue; }
      // una sagoma mai provata (un peluche, un volante): vale solo se proprio lì è una persona
      if (!this.human(tr, now)) {
        const V = this.verMask(tr, now);
        this.prove(tr, now);
        if (!this.human(tr, now) && !this.humanAt(tr.box, px, py, now, V)) { this.diag = 'nohuman'; if (fast) this.fastWhy.push('non persona'); continue; }
      }
      this.diag = 'hit';
      if (tr.pose) { const f = tr.pose.fr; this.shotDbg.push({ hitOf: tr.id, ver: this.lastVer, seen: this.lastSeen, head: [f.head.x, f.head.y, f.head.r].map(Math.round), S: [f.S.x, f.S.y].map(Math.round), Hp: [f.Hp.x, f.Hp.y].map(Math.round), fits: tr.pose.fits, hint: !!(this.hint && this.hint.get(tr.id)) }); }
      // se lo scheletro non si può calcolare (modello non caricato), non posso controllare il telefono
      const player = this.poseState === 'failed' || this.isPlayer(tr, now);
      // how: con cosa si è deciso (sagoma del modello, scheletro, segmentatore, riquadro)
      const how = h.phone ? 'phone' : h.seg ? 'seg' : tr.pose ? (tr.pose.mask ? 'mask' : 'skel') : 'box';
      return { pid: null, track: tr.id, head: h.head, player, verdict: this.verdict(tr, now), r: this.sizeOf(tr) * 0.4, labs: this.torsoColors(tr), how, fast };
    }
    if (fast) return null;
    // la persona c'è (il rilevatore l'ha trovata con sicurezza) ma non se ne calcola né lo scheletro
    // né la sagoma (se ne vede solo un pezzo, da una porta socchiusa, da lontano al buio): vale se
    // il punto è dentro il suo riquadro e il secondo parere dice con sicurezza che proprio lì c'è
    // una persona (e la vede in una parte del riquadro, non in un puntino)
    if (this.diag === 'noshape' && this.verState === 'ready') {
      for (let tr of cands) {
        tr = follow(tr);
        if (!this.tracks.includes(tr) || tr.pose || tr.seg || tr.score < VER_BOX_SCORE || this.dupOf(tr) || !this.hereNow(tr, now)) continue;
        const b = tr.box;
        if (px < b.x || px > b.x + b.w || py < b.y || py > b.y + b.h) continue;
        // non chi riempie lo schermo (troppo vicino: lì il secondo modello prende per persona anche
        // la sedia o il divano su cui sta)
        if (b.w * b.h > g.W * g.H * 0.3 || b.h > g.H * 0.8) continue;
        const V = this.verMask(tr, now);
        if (!V || V.seen < 0.2 || this.verAt(V, px, py) < VER_BOX) continue;
        this.diag = 'hit';
        return { pid: null, track: tr.id, head: false, player: this.isPlayer(tr, now), verdict: this.verdict(tr, now), r: (b.h / g.H) * 0.4, labs: null, how: 'ver' };
      }
    }
    // seconda possibilità, per chi si vede poco (si sporge da una porta, dietro una tenda leggera):
    // la sagoma dello scheletro non arriva al punto, ma altri due modelli diversi (il segmentatore
    // di persone e il secondo parere) dicono tutti e due che lì c'è una persona
    if (this.diag === 'outside' && this.segState === 'ready' && this.verState === 'ready') {
      for (const tr of [...tried]) {
        const P = tr.pose, b = tr.box;
        if (!P || !this.tracks.includes(tr) || !this.hereNow(tr, now)) continue;
        if (px < b.x - b.w * 0.06 || px > b.x + b.w * 1.06 || py < b.y - b.h * 0.06 || py > b.y + b.h * 1.06) continue;
        // non sulla sagoma di un'altra persona
        if (this.tracks.some(o => o !== tr && o.pose && o.pose.mask && now - o.pose.at < 500 && onMask(o.pose, px, py, 0))) continue;
        const sg = this.segIn({ cx: P.x0 + P.side / 2, cy: P.y0 + P.side / 2, side: P.side }, now, tr);
        if (!sg || !onMask(sg, px, py, 0)) continue;
        const V = this.verMask(tr, now);
        if (!V || this.verAt(V, px, py) < VER_TWO) continue;
        this.diag = 'hit';
        const player = this.isPlayer(tr, now);
        return { pid: null, track: tr.id, head: dist({ x: px, y: py }, P.fr.head) < P.fr.head.r * 1.05, player, verdict: this.verdict(tr, now), r: this.sizeOf(tr) * 0.4, labs: this.torsoColors(tr), how: 'two' };
      }
    }
    return null;
  }

  // Altezza della persona in frazioni dello schermo (dice quanto è lontana, per il danno): il riquadro a
  // volte prende solo un pezzo (la testa, trovata dalla lente); con lo scheletro intero si sa quanto è alta
  sizeOf(tr) {
    const P = tr.pose, H = this.g.H;
    return Math.max(tr.box.h, P && P.fits && P.mask && P.bb ? Math.min(P.bb.h, H * 1.2) : 0) / H;
  }

  // La persona è dove la vedo adesso? Il suo riquadro è stato trovato nell'ultimo controllo, oppure
  // la sua sagoma è stata calcolata adesso (t). Una persona vista solo prima (chi correva è già
  // altrove) no; e nemmeno la sagoma di un attimo fa spostata troppo (braccia e gambe non sono più lì)
  hereNow(tr, t) {
    const fresh = (tr.pose && tr.pose.at >= t) || (tr.seg && tr.seg.at >= t);
    if (tr.seenAt !== this.personsAt && !fresh) return false;
    if (tr.pose && tr.pose.at < t && (tr.pose.moved || 0) > tr.box.h * 0.25 && !(tr.seg && tr.seg.at >= t)) return false;
    return true;
  }

  // Giocatore: telefono in mano visto da poco, oppure riconosciuto prima e seguito da allora
  // senza perderlo, con gli stessi vestiti
  isPlayer(tr, now) {
    const since = now - tr.phoneAt;
    return since < PHONE_GRACE || (since < PLAYER_KEEP && now - tr.lookAt < 1200);
  }

  // 'yes' = giocatore, 'no' = si è visto bene (2 volte di fila) che non ha il telefono, 'unknown' =
  // non si può dire (braccia coperte, troppo vicino, appena comparso): il colpo vale, salvo smentita
  verdict(tr, now) {
    if (this.poseState === 'failed' || this.isPlayer(tr, now)) return 'yes';
    return tr.neg >= 2 ? 'no' : 'unknown';
  }

  // Dove entrano i colpi adesso (solo per la prova con "Hitbox" acceso): griglia sullo schermo di
  // gioco, 0 = niente, 1 corpo e 2 testa di chi non gioca, 3 corpo e 4 testa di un giocatore,
  // 5 corpo e 6 testa di chi è da verificare (il colpo vale salvo smentita)
  xray(now, step = 6) {
    const g = this.g;
    if (!g) return null;
    const cols = Math.ceil(g.W / step), rows = Math.ceil(g.H / step);
    const data = new Uint8Array(cols * rows);
    for (const tr of this.tracks) {
      if (now - tr.seenAt > 400 || !this.hereNow(tr, this.personsAt)) continue;
      const v = this.verdict(tr, now);
      const base = v === 'yes' ? 2 : v === 'no' ? 0 : 4;
      const bs = [tr.box, tr.pose ? tr.pose.bb : null].filter(Boolean);
      const x0 = Math.min(...bs.map(q => q.x - q.w * 0.12)), x1 = Math.max(...bs.map(q => q.x + q.w * 1.12));
      const y0 = Math.min(...bs.map(q => q.y - q.h * 0.06)), y1 = Math.max(...bs.map(q => q.y + q.h * 1.06));
      for (let r = Math.max(0, Math.floor(y0 / step)); r < Math.min(rows, Math.ceil(y1 / step)); r++) {
        for (let c = Math.max(0, Math.floor(x0 / step)); c < Math.min(cols, Math.ceil(x1 / step)); c++) {
          const i = r * cols + c;
          if (data[i]) continue;
          const h = this.bodyHit(tr, (c + 0.5) * step, (r + 0.5) * step, 1);
          const qx = (c + 0.5) * step, qy = (r + 0.5) * step;
          if (h && (h.phone || this.verOk(tr, qx, qy, now, h.head || this.nearHead(tr, qx, qy), true, !!h.seg))) data[i] = (h.head ? 2 : 1) + base;
        }
      }
    }
    return { step, cols, rows, data };
  }

  // Quello che serve fuori (disegno di prova, test): niente sagome, solo riquadri e scheletri
  snapshot(now) {
    return this.tracks.map(tr => ({
      id: tr.id,
      box: tr.box,
      score: tr.score,
      player: this.isPlayer(tr, now),
      verdict: this.verdict(tr, now),
      neg: tr.neg,
      hu: this.human(tr, now),
      why: tr.why,
      pose: tr.pose ? { lm: tr.pose.lm, fr: tr.pose.fr, bb: tr.pose.bb, age: now - tr.pose.at, mask: !!tr.pose.mask } : null,
      seg: !!tr.seg,
    }));
  }
}
