// Chi è chi, senza registrare niente. La fotocamera vede "una persona": quale giocatore sia lo dicono i
// telefoni. Ognuno manda agli altri verso dove guarda e in che direzioni vede persone; se io vedo qualcuno
// verso nord e il telefono di Marco guarda verso sud e vede una persona proprio lì, quello è Marco.
// Una prova da sola vale poco (al chiuso la bussola sbaglia anche di 20-30 gradi), quindi si sommano,
// persona per persona: ognuna si ritrova dall'aspetto, imparato da solo mentre si gioca.
// Il colpo non aspetta mai: si risponde subito con quello che si sa.
import { colorDist } from './sagoma.js?v=66';

const RAD = Math.PI / 180;
export const adiff = (a, b) => ((a - b) % 360 + 540) % 360 - 180;
const bell = (d, s) => Math.exp(-d * d / (2 * s * s)) / (s * 2.5066);
const SAME = 16;       // colori così vicini: stessa persona
const STEP_MS = 500;   // ogni quanto una prova nuova conta davvero (quelle attaccate dicono la stessa cosa)
const FADE = 0.985;    // le prove vecchie pesano sempre meno: un errore si corregge
const OLD_MS = 1600;   // una direzione più vecchia di così non dice niente

// quanto due aspetti (elenchi di colori, dall'alto in basso) sono diversi
export function lookDist(a, b) {
  const one = (p, q) => { let s = 0; for (const u of p) s += Math.min(...q.map(v => colorDist(u, v))); return s / p.length; };
  return (one(a, b) + one(b, a)) / 2;
}

// pesi delle prove (scelti con le partite simulate)
export const K = { step: 1, now: 1.5, max: 12, tip: 4, tipAt: 0.65, tel: 1 };

export class Chi {
  constructor() { this.reset(); }

  reset() { this.dirs = new Map(); this.men = []; this.n = 0; this.tips = new Map(); }

  // direzione arrivata dal telefono di un giocatore: h dove guarda, s in che direzioni vede persone
  dir(pid, h, s, now) {
    if (!Number.isFinite(h)) return;
    this.dirs.set(pid, { h, s: Array.isArray(s) ? s.filter(Number.isFinite).slice(0, 4) : [], at: now });
  }

  // Un altro telefono è sicuro che il giocatore id ha questo aspetto
  tip(from, id, labs, now) {
    if (!Array.isArray(labs) || !labs.length || labs.length > 12 || !labs.every(l => Array.isArray(l) && l.length === 3 && l.every(Number.isFinite))) return;
    this.tips.set(from + '|' + id, { from, id, labs, at: now });
  }

  // chi conosco con sicurezza, da dire agli altri (solo quello che ho visto io, non quello che mi hanno detto)
  known(ids, now) {
    const out = [];
    for (const c of this.men) {
      const labs = Object.values(c.ex)[0];
      if (!labs || now - c.at > 60000) continue;
      const p = this.probs(c, null, ids, now, true), k = p.reduce((x, v, i) => v > p[x] ? i : x, 0);
      if (p[k] > K.tipAt && (c.L[ids[k]] || 0) > 1) out.push({ id: ids[k], labs: labs.map(l => l.map(Math.round)), p: p[k] });
    }
    return out.sort((a, b) => b.p - a.p).slice(0, 4);
  }

  tipped(m, i, now) {
    let s = 0;
    if (m) for (const t of this.tips.values()) if (t.id === i && now - t.at < 120000) { const d = this.far(m, t.labs); s += K.tip * Math.exp(-d * d / 200); }
    return Math.min(5, s);
  }

  // Quanto è più probabile quello che dice il telefono di pid se la persona che vedo verso b è lui.
  // Se le vedo il telefono in mano (tel) è girata verso di me: allora la direzione dice molto di più
  odds(pid, b, now, tel) {
    const q = this.dirs.get(pid);
    if (!q || b == null || now - q.at > OLD_MS) return 1;
    const back = b + 180, d = adiff(q.h, back);
    let r = tel && K.tel ? 0.85 * 360 * bell(d, 40) + 0.15 : 0.55 * 360 * bell(d, 32) + 0.45;
    if (Math.abs(d) < 30) r *= q.s.length ? 0.2 + 1.6 * Math.exp(-(Math.min(...q.s.map(v => Math.abs(adiff(v, back)))) ** 2) / (2 * 20 * 20)) : 0.45;
    return r;
  }

  // Quanto è lontano un aspetto da quelli della persona m (da vicino e da lontano si vedono pezzi diversi
  // del corpo: ne ricordo uno per inquadratura)
  far(m, labs) { let d = 99; for (const k in m.ex) d = Math.min(d, lookDist(labs, m.ex[k])); return d; }

  // la persona con questo aspetto (key: la stessa di poco fa, seguita sullo schermo)
  find(labs, key, now) {
    let c = key != null ? this.men.find(m => m.key === key && now - m.at < 3000) : null;
    if (!c && labs && labs.length) {
      let bd = SAME;
      for (const m of this.men) { const d = this.far(m, labs); if (d < bd) { bd = d; c = m; } }
    }
    return c || null;
  }

  // Vista una persona verso b (null senza bussola). tel: le si vede il telefono in mano; ids: gli altri
  // giocatori in partita
  see({ labs, view = 1, key, b, tel, ids }, now) {
    let c = this.find(labs, key, now);
    if (!c) {
      if (!labs || !labs.length) return null;
      c = { id: ++this.n, ex: {}, L: {}, step: 0 };
      this.men.push(c);
      if (this.men.length > 14) this.men.splice(this.men.reduce((k, m, i) => m.at < this.men[k].at ? i : k, 0), 1);
    }
    c.key = key; c.at = now;
    const e = c.ex[view];
    if (labs && labs.length) c.ex[view] = !e || e.length !== labs.length ? labs.map(l => l.slice()) : e.map((l, i) => l.map((v, k) => v + (labs[i][k] - v) * 0.1));
    if (now - c.step >= STEP_MS) {
      c.step = now;
      for (const i of ids) c.L[i] = Math.max(-K.max, Math.min(K.max, (c.L[i] || 0) * FADE + K.step * Math.log(this.odds(i, b, now, tel))));
    }
    return c;
  }

  // La probabilità di ogni giocatore di essere la persona c vista verso b. Ognuno è una persona sola: chi
  // è già riconosciuto in un'altra vista poco fa conta meno qui
  probs(c, b, ids, now, mine = false) {
    const rows = [c, ...this.men.filter(m => m !== c && c && now - m.at < 60000)];
    let P = rows.map((m, k) => ids.map(i => Math.exp(((m && m.L[i]) || 0) + (mine ? 0 : this.tipped(m, i, now)) + (k ? 0 : K.now * Math.log(this.odds(i, b, now))))));
    const norm = r => { const s = r.reduce((x, y) => x + y, 0); return r.map(v => v / s); };
    P = P.map(norm);
    if (c) for (let n = 0; n < 8; n++) {
      const sum = ids.map((_, i) => P.reduce((x, r) => x + r[i], 0));
      P = P.map(r => norm(r.map((v, i) => v / Math.max(1, sum[i]))));
    }
    return P[0];
  }

  // Chi è: il più probabile tra ids, sempre uno
  who({ labs, key, b, ids }, now) {
    if (!ids.length) return null;
    const c = this.find(labs, key, now), p = this.probs(c, b, ids, now);
    let k = p.reduce((x, v, i) => v > p[x] ? i : x, 0);
    // in una raffica non si cambia idea per un soffio
    const o = c ? ids.indexOf(c.pick) : -1;
    if (o >= 0 && p[o] * 1.6 >= p[k]) k = o;
    if (c) c.pick = ids[k];
    return { id: ids[k], p: p[k], c };
  }
}
