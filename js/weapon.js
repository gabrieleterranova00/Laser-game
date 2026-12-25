// Arma in prima persona: posizione (fianco / mira), rinculo, fiammata,
// bossoli, scintille, fumo, traccianti e animazione di ricarica.
import { ART, MAG, SHELLS } from './weapon-art.js?v=64';
import { sfx } from './audio.js?v=64';
import { WEAPONS } from './data.js?v=64';

let uidc = 0;
// il bossolo della pompa che salta fuori è quello della foto
const shellImg = new Image();
shellImg.src = 'img/pompa-cartuccia.webp';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const out = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
const seg = (p, a, b) => clamp((p - a) / (b - a), 0, 1);
const SIGHT = [200, 52]; // punto di mira nella vista posteriore (su 400x400)
// rettangolo con gli angoli arrotondati (roundRect manca nei browser vecchi)
const rrect = (ctx, x, y, w, h, r) => (ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h));

// Rinculo di ogni arma (molle smorzate): lift = quanto sale (frazione della grandezza dell'arma),
// pitch = quanto si alza la bocca (gradi), back = quanto viene verso di te, roll = quanto ruota,
// yaw = spostamento di lato, f = rapidità della molla (Hz), z = smorzamento.
// flash = grandezza della fiammata, adsIn / adsOut = millisecondi per mirare / tornare al fianco.
const REC = {
  impulso: { lift: 0.06, pitch: 11, back: 0.05, roll: 3, yaw: 0.012, f: 7.5, z: 0.5, flash: 0.065, adsIn: 170, adsOut: 140 },
  raffica: { lift: 0.025, pitch: 5, back: 0.025, roll: 1.8, yaw: 0.01, f: 11, z: 0.55, flash: 0.04, adsIn: 180, adsOut: 140 },
  cecchino: { lift: 0.11, pitch: 17, back: 0.07, roll: 4, yaw: 0.02, f: 4.5, z: 0.5, flash: 0.075, adsIn: 300, adsOut: 180 },
  pompa: { lift: 0.1, pitch: 15, back: 0.085, roll: 4.5, yaw: 0.02, f: 5, z: 0.5, flash: 0.08, adsIn: 220, adsOut: 160 },
};

export class WeaponView {
  constructor(host) {
    this.el = document.createElement('div');
    this.el.className = 'gun';
    this.scopeEl = document.createElement('div');
    this.scopeEl.className = 'scope';
    this.scopeEl.innerHTML = '<i></i>';
    host.appendChild(this.el);
    host.appendChild(this.scopeEl);
    this.key = null;
    this.ads = 0;
    this.adsOn = false;
    // molle del rinculo: y = su, p = bocca in alto, z = verso di te, r = rotazione, x = di lato
    this.sp = { y: { x: 0, v: 0 }, p: { x: 0, v: 0 }, z: { x: 0, v: 0 }, r: { x: 0, v: 0 }, x: { x: 0, v: 0 } };
    this.adsP = 0;
    this.adsDir = 0;
    // l'arma ha un peso: girando il telefono resta un attimo indietro
    this.lookT = { x: 0, y: 0 };
    this.lookO = { x: 0, y: 0, r: 0 };
    this.flashes = [];
    this.reloadAt = 0;
    this.reloadDur = 0;
    this.reloadEv = 0;
    this.cycleAt = 0;
    this.cycleDur = 0;
    this.raise = 0;
    this.fx = [];
    this.visible = true;
    this.t = 0;
    this.last = { sx: 0, sy: 0, s: 1, r: 0, size: 0 };
    this.baseCfg = { hx: 0.3, hy: 0.62, hs: 0.62, as: 0.8, hr: -5 };
    this.cfg = { ...this.baseCfg };
    this.jerk = { x: 0, y: 0, r: 0 };
  }

  setWeapon(key, color = '#33e1c1') {
    if (this.key === key && this.color === color) return;
    this.key = key;
    this.color = color;
    this.w = WEAPONS[key];
    this.art = ART[key];
    const k = 'w' + ++uidc;
    this.el.innerHTML = `<div class="g-rear">${this.art.rear(k, color)}</div><div class="g-side">${this.art.side(k + 's', color)}</div>`;
    this.rear = this.el.firstElementChild;
    this.side = this.el.lastElementChild;
    // la fiammata ora si disegna sulla tela dietro all'arma (più realistica)
    this.mflash = this.rear.querySelector('.mflash');
    if (this.mflash) this.mflash.style.display = 'none';
    this.rec = REC[key] || REC.impulso;
    this.boltr = this.rear.querySelector('.boltr');
    // pistola con le foto: una per il fianco e una per la mira
    this.hipImg = this.rear.querySelector('.hipimg');
    this.adsImg = this.rear.querySelector('.adsimg');
    this.adsMix = -1;
    // appena presa l'arma la foto in mira è già disegnata (invisibile): alla prima mira non si inceppa
    this.primeUntil = performance.now() + 1500;
    const q = (s) => this.side.querySelector(s);
    this.parts = { mag: q('.mag'), handl: q('.handl'), newmag: q('.newmag'), slide: q('.slide'), shell: q('.shell'), left: q('.left'), box: q('.box') };
    this.cfg = { ...this.baseCfg, ...(this.art.cfg || {}) };
    this.size = 0;
    this.sideKey = '';
    this.raise = 0;
    this.reloadAt = 0;
    this.cycleAt = 0;
  }

  setVisible(v) {
    this.visible = v;
    this.el.style.display = v ? '' : 'none';
    if (!v) this.scopeEl.classList.remove('on');
  }

  setAds(on) { this.adsOn = !!on; }
  get adsMs() { return this.rec ? this.rec.adsIn : 180; }

  // velocità con cui giri il telefono (gradi al secondo: x = verso destra, y = verso il basso)
  look(x, y) {
    this.lookT.x = x;
    this.lookT.y = y;
  }

  // spostamento in alto della visuale per il colpo (pixel), per far sobbalzare anche l'immagine
  get punch() { return this.sp.y.x * (this.size || 0) * 0.12; }

  kickSpring(ch, amp) {
    const R = this.rec;
    // con questa velocità iniziale la molla arriva a circa "amp" in un paio di fotogrammi;
    // con tanti colpi di fila si somma, ma fino a un limite (l'arma non vola via)
    const add = amp * 2 * Math.PI * R.f * 1.83;
    const cap = Math.abs(add) * 2.2;
    this.sp[ch].v = clamp(this.sp[ch].v + add, -cap, cap);
  }
  get reloading() { return this.reloadAt > 0; }
  get scoped() { return !!(this.w && this.w.scope && this.ads > 0.85 && !this.reloading); }

  // spari: hit = colpito qualcuno (scintille sul bersaglio), tx/ty = punto colpito
  fire(now, { hit = false, tx, ty } = {}) {
    const w = this.w;
    if (!w) return;
    const a = this.ads;
    const R = this.rec;
    // mirando il rinculo è più contenuto e il mirino torna preciso al centro
    const k = 1 - a * 0.45;
    const rnd = (x) => x * (0.85 + Math.random() * 0.3);
    this.kickSpring('y', rnd(R.lift) * k);
    this.kickSpring('p', rnd(R.pitch) * k);
    this.kickSpring('z', rnd(R.back) * k);
    this.kickSpring('r', R.roll * k * (Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random() * 0.5));
    this.kickSpring('x', R.yaw * k * (Math.random() * 2 - 1));
    // dentro il cannocchiale il proiettile parte da sotto il centro, non dalla cima della foto
    const m = this.pt((a > 0.85 && this.art.adsMuzzle) || this.art.muzzle);
    if (!m) return;
    const W = this.W, H = this.H;
    const sc = this.last.size / 400;
    // fiammata: punte irregolari, nucleo bianco e bagliore (diversa a ogni colpo)
    if (!this.scoped) {
      const n = 4 + (Math.random() * 2 | 0);
      const sp = [];
      for (let i = 0; i < n; i++) sp.push({ a: (i / n) * Math.PI * 2 + (Math.random() - 0.5) * 0.9, l: 0.9 + Math.random() * 0.9, w: 0.32 + Math.random() * 0.2 });
      const fr = this.last.size * R.flash * (1 - a * 0.3) * (0.85 + Math.random() * 0.35);
      // un po' sopra la bocca: così si vede oltre il carrello
      this.flashes.push({ x: m.x, y: m.y - fr * 0.3, r: fr, sp, rot: Math.random() * Math.PI, age: 0, life: w.auto ? 0.045 : 0.06 });
    }
    // qualche brace piccola dalla bocca (poche: tante sembrano fuochi d'artificio)
    const n = this.scoped ? 0 : w.pump ? 5 : w.auto ? 1 : 2;
    for (let i = 0; i < n; i++) {
      const ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.4;
      const sp = (160 + Math.random() * 260) * sc * 2;
      this.fx.push({ t: 'spark', x: m.x, y: m.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 0.06 + Math.random() * 0.08, age: 0, thin: true });
    }
    // fumo
    for (let i = 0; i < (this.scoped ? 0 : w.pump || w.scope ? 4 : 2); i++) {
      this.fx.push({ t: 'smoke', x: m.x + (Math.random() - 0.5) * 20 * sc, y: m.y, vx: (Math.random() - 0.5) * 40, vy: -30 - Math.random() * 40, r: 18 * sc + Math.random() * 14, life: 0.7 + Math.random() * 0.5, age: 0 });
    }
    // tracciante verso il punto di mira (pallettoni sparsi per la pompa)
    const cx = tx ?? W / 2, cy = ty ?? H / 2;
    const pel = w.pump ? 7 : 1;
    const tr = [];
    for (let i = 0; i < pel; i++) {
      const sp = w.pump ? Math.min(W, H) * 0.07 : 0;
      const ex = cx + (Math.random() - 0.5) * 2 * sp, ey = cy + (Math.random() - 0.5) * 2 * sp;
      const f = { t: 'tracer', x0: m.x, y0: m.y, x1: ex, y1: ey, life: 0.09, age: 0, hit };
      this.fx.push(f);
      tr.push(f);
    }
    // bossolo (la pompa e il cecchino lo espellono quando riarmi)
    if (w.pump || w.bolt) {
      this.cycleAt = now + 160;
      this.cycleDur = w.pump ? 520 : 760;
      this.cycleEj = false;
      w.pump ? sfx.pump(0.18) : sfx.bolt(0.2);
    } else this.eject();
    return tr;
  }

  // il colpo ha preso qualcuno (lo si sa un attimo dopo lo sparo): scintille sul bersaglio
  confirm(tracers) {
    for (const f of tracers || []) {
      if (f.done) this.impact(f.x1, f.y1, true);
      else f.hit = true;
    }
  }

  eject() {
    const p = this.pt(this.art.port);
    if (!p) return;
    const sc = this.last.size / 400;
    this.fx.push({
      t: 'case', x: p.x, y: p.y, vx: (380 + Math.random() * 260) * sc * 1.6, vy: -(420 + Math.random() * 260) * sc * 1.6,
      rot: Math.random() * 6, vr: 14 + Math.random() * 16, life: 0.9, age: 0, shell: !!this.w.pump, big: !!this.w.scope, sc,
    });
    sfx.casing();
  }

  // Dove arriva il proiettile: è LONTANO (nella stanza), quindi l'effetto è piccolo e si disegna
  // dietro all'arma: se il punto è dietro alla pistola, la pistola lo copre.
  impact(x, y, hit) {
    this.fx.push({ t: 'puff', x, y, hit, r: hit ? 7 : 10, life: hit ? 0.16 : 0.4, age: 0 });
    for (let i = 0; i < (hit ? 5 : 3); i++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = (hit ? 50 : 25) + Math.random() * (hit ? 90 : 50);
      this.fx.push({ t: hit ? 'spark' : 'dust', x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 30, life: 0.12 + Math.random() * 0.14, age: 0, small: true });
    }
  }

  startReload(now, ms) {
    this.reloadAt = now;
    this.reloadDur = ms;
    this.reloadEv = 0;
    this.cycleAt = 0;
  }

  cancelReload() {
    this.reloadAt = 0;
  }

  // punto della vista posteriore (coordinate 400x400) -> schermo
  pt([x, y]) {
    const L = this.last;
    if (!L.size) return null;
    const k = (L.size / 400) * L.s;
    const dx = (x - SIGHT[0]) * k, dy = (y - SIGHT[1]) * k;
    const c = Math.cos(L.r), s = Math.sin(L.r);
    return { x: L.sx + dx * c - dy * s, y: L.sy + dx * s + dy * c };
  }

  update(now, W, H, dt) {
    this.W = W;
    this.H = H;
    this.t += dt;
    if (!this.w || !this.visible) return;
    const size = Math.round(Math.min(H * 1.08, W * 0.6));
    if (size !== this.size) {
      this.size = size;
      this.rear.style.width = this.rear.style.height = size + 'px';
      this.rear.style.transformOrigin = `${size / 2}px ${size * 0.13}px`;
    }
    // vista laterale: il disegno è grande quanto l'arma, la foto quanto lo schermo (il braccio entra dal bordo)
    const photo = !!this.art.photo;
    const vb = this.art.sideVB || [520, 360];
    const sw = photo ? H * 0.95 * vb[0] / vb[1] : size * 0.95, sh = sw * vb[1] / vb[0];
    const sk = `${Math.round(sw)}x${Math.round(sh)}`;
    if (sk !== this.sideKey) {
      this.sideKey = sk;
      this.side.style.width = Math.round(sw) + 'px';
      this.side.style.height = Math.round(sh) + 'px';
      this.side.style.transformOrigin = photo ? '0 100%' : '50% 50%';
    }

    // ricarica
    let rp = -1;
    if (this.reloadAt) {
      rp = (now - this.reloadAt) / this.reloadDur;
      if (rp >= 1) { this.reloadAt = 0; rp = -1; }
    }
    // mira: passaggio a tempo fisso (niente coda lenta alla fine), più lento col cecchino
    const R = this.rec;
    const adsT = this.adsOn && rp < 0 ? 1 : 0;
    // andando in mira parte subito e rallenta alla fine; tornando al fianco si stacca subito dal viso
    // (curve diverse: se cambi idea a metà, riparto dal punto in cui è l'arma)
    const prevP = this.adsP;
    if (adsT !== this.adsDir) {
      this.adsDir = adsT;
      this.adsP = adsT ? 1 - Math.cbrt(1 - this.ads) : Math.cbrt(this.ads);
    }
    this.adsP = clamp(this.adsP + (adsT ? 1 : -1) * dt * 1000 / (adsT ? R.adsIn : R.adsOut), 0, 1);
    this.ads = adsT ? 1 - Math.pow(1 - this.adsP, 3) : Math.pow(this.adsP, 3);
    // arrivando in mira l'arma si "appoggia": piccolo assestamento
    if (prevP < 1 && this.adsP === 1) { this.sp.y.v -= 0.01 * 2 * Math.PI * R.f; this.sp.p.v -= 1.2 * 2 * Math.PI * R.f; }
    this.raise += (1 - this.raise) * Math.min(1, dt * 7);

    // molle del rinculo (passi piccoli per restare stabili anche a pochi fotogrammi al secondo)
    const om = 2 * Math.PI * R.f, ze = R.z;
    const steps = Math.max(1, Math.ceil(dt * 240));
    const h = dt / steps;
    for (const ch in this.sp) {
      const q = this.sp[ch];
      for (let i = 0; i < steps; i++) { q.v += (-om * om * q.x - 2 * ze * om * q.v) * h; q.x += q.v * h; }
    }
    // peso dell'arma: resta indietro quando giri il telefono
    const lk = 1 - this.ads * 0.65;
    const lim = size * 0.07;
    const ltx = clamp(-this.lookT.x * size * 0.0009, -lim, lim) * lk;
    const lty = clamp(-this.lookT.y * size * 0.0009, -lim, lim) * lk;
    const ltr = clamp(-this.lookT.x * 0.025, -3.5, 3.5) * lk;
    const lf = Math.min(1, dt * 9);
    this.lookO.x += (ltx - this.lookO.x) * lf;
    this.lookO.y += (lty - this.lookO.y) * lf;
    this.lookO.r += (ltr - this.lookO.r) * lf;
    this.lookT.x *= Math.exp(-dt * 6);
    this.lookT.y *= Math.exp(-dt * 6);

    const a = this.ads;
    // respiro: a fianco un dondolio, in mira un piccolo otto quasi fermo
    const breath = Math.sin(this.t * 1.6) * (1 - a * 0.85);
    const sway = Math.sin(this.t * 0.8) * (1 - a * 0.85);
    // posizione a fianco: in basso a destra del centro; in mira: mirino al centro
    const C = this.cfg;
    const hipX = W / 2 + H * C.hx, hipY = H * C.hy;
    let sx = hipX + (W / 2 - hipX) * a + sway * size * 0.012 + this.lookO.x;
    let sy = hipY + (H / 2 - hipY) * a + breath * size * 0.01 + this.lookO.y;
    let s = C.hs + (C.as - C.hs) * a;
    let r = (C.hr * (1 - a) + this.lookO.r) * Math.PI / 180;
    // durante il passaggio l'arma fa un piccolo arco e ruota un po', come portata su con le braccia
    const arc = Math.sin(Math.PI * this.adsP);
    sy += arc * size * 0.028;
    r += arc * -3.5 * Math.PI / 180;
    // rinculo
    const S = this.sp;
    sy -= S.y.x * size;
    sx += S.x.x * size;
    s *= 1 + S.z.x;
    r += S.r.x * Math.PI / 180;
    const pitch = S.p.x;
    // estrazione all'inizio
    sy += (1 - this.raise) * size * 0.9;

    // riarmo pompa / otturatore
    let cyc = 0;
    if (this.cycleAt && now >= this.cycleAt) {
      const cp = (now - this.cycleAt) / this.cycleDur;
      if (cp >= 1) this.cycleAt = 0;
      else {
        cyc = Math.sin(Math.PI * cp);
        if (!this.cycleEj && cp > 0.45) { this.cycleEj = true; this.eject(); }
      }
    }
    sy += cyc * size * 0.05;
    r += cyc * 7 * Math.PI / 180;
    if (this.boltr) this.boltr.setAttribute('transform', `translate(${cyc * 30} ${cyc * 10})`);

    // fasi della ricarica: la vista posteriore esce, quella laterale entra
    let rearOff = 0, sideOn = 0;
    if (rp >= 0) {
      rearOff = rp < 0.88 ? out(seg(rp, 0, 0.12)) : 1 - out(seg(rp, 0.88, 1));
      sideOn = rp < 0.86 ? out(seg(rp, 0.08, 0.2)) : 1 - out(seg(rp, 0.82, 0.92));
      if (this.parts.box) this.animReloadBox(rp); else if (this.art.shells && photo) this.animReloadShells(rp); else if (photo) this.animReloadPhoto(rp); else this.animReload(rp);
    }
    sy += rearOff * size * 0.95;
    r += rearOff * 22 * Math.PI / 180;

    this.last = { sx, sy, s, r, size };
    const tx = sx - size / 2, ty = sy - size * 0.13;
    // la bocca che si alza è una rotazione in 3D attorno alle mani (in basso)
    const pv = (size * 0.72).toFixed(1);
    this.rear.style.transform = `translate(${tx.toFixed(1)}px,${ty.toFixed(1)}px) rotate(${(r * 180 / Math.PI).toFixed(2)}deg) scale(${s.toFixed(3)}) translateY(${pv}px) perspective(${(size * 2.2).toFixed(0)}px) rotateX(${(-pitch).toFixed(2)}deg) translateY(-${pv}px)`;
    this.rear.style.visibility = rearOff > 0.98 ? 'hidden' : '';
    if (this.adsImg) {
      // la foto in mira entra sopra quella a fianco, che resta piena finché l'altra non la copre
      // tutta: così a metà strada la pistola non diventa trasparente
      const mix = Math.max(now < this.primeUntil ? 0.004 : 0, Math.round(clamp((a - 0.35) / 0.3, 0, 1) * 20) / 20);
      if (mix !== this.adsMix) {
        this.adsMix = mix;
        this.adsImg.style.opacity = mix;
        this.hipImg.style.opacity = mix >= 1 ? 0 : 1;
      }
    }

    if (sideOn > 0.001 && photo) {
      // la foto resta attaccata al bordo sinistro e in basso: entra ruotando dalla spalla
      const J = this.jerk;
      const wob = Math.sin(rp * Math.PI * 5) * 0.6;
      const left = Math.min(0, W * 0.55 - (MAG.cx / vb[0]) * sw) + J.x * sw;
      const top = H - sh * 0.97 + (1 - sideOn) * sh * 1.05 + J.y * sh;
      this.side.style.transform = `translate(${left.toFixed(1)}px,${top.toFixed(1)}px) rotate(${(wob + (1 - sideOn) * 14 + J.r).toFixed(2)}deg)`;
      this.side.style.visibility = '';
    } else if (sideOn > 0.001) {
      const wob = Math.sin(rp * Math.PI * 6) * 1.2;
      const cx = W / 2 + size * 0.04, cy = H - 2 - sh * 0.5 + (1 - sideOn) * sh * 1.3;
      this.side.style.transform = `translate(${(cx - sw / 2).toFixed(1)}px,${(cy - sh / 2).toFixed(1)}px) rotate(${(-8 + wob - (1 - sideOn) * 25).toFixed(2)}deg)`;
      this.side.style.visibility = '';
    } else this.side.style.visibility = 'hidden';

    // col cannocchiale in foto la mira è la foto stessa
    const ring = this.scoped && !this.art.photo;
    this.scopeEl.classList.toggle('on', ring);
    this.el.classList.toggle('scoped', ring);
  }

  animReload(p) {
    const P = this.parts;
    const A = this.art;
    const ev = (n, fn) => { if (!(this.reloadEv & n)) { this.reloadEv |= n; fn(); } };
    // 1) il caricatore vecchio cade
    if (P.mag) {
      const d = out(seg(p, 0.2, 0.38));
      const back = p > 0.6 ? 1 : 0; // dopo l'inserimento il caricatore "nuovo" sta nell'arma
      if (back) { P.mag.setAttribute('transform', ''); P.mag.style.opacity = 1; }
      else {
        P.mag.setAttribute('transform', `translate(${d * 40 * A.mag[0]} ${d * 330}) rotate(${d * 18} 157 244)`);
        P.mag.style.opacity = d > 0.95 ? 0 : 1;
      }
      if (p > 0.2) ev(1, () => sfx.magOut());
    }
    // 2) la mano sinistra porta il nuovo caricatore e lo inserisce
    if (P.handl) {
      let y = 330, x = 0;
      if (p < 0.36) y = 330;
      else if (p < 0.6) { const q = out(seg(p, 0.36, 0.6)); y = 330 * (1 - q); x = (1 - q) * -40; }
      else if (p < 0.66) y = 0;
      else { const q = out(seg(p, 0.66, 0.8)); y = 330 * q; }
      P.handl.setAttribute('transform', `translate(${x} ${y})`);
      if (P.newmag) {
        P.newmag.setAttribute('transform', `translate(${x} ${y})`);
        P.newmag.style.opacity = p >= 0.6 || p < 0.3 ? 0 : 1;
      }
      if (p > 0.58) ev(2, () => (A.shells ? sfx.shell() : sfx.magIn()));
    }
    // 3) carrello / otturatore / pompa
    if (P.slide) {
      const q = seg(p, 0.68, 0.8);
      const m = Math.sin(Math.PI * q);
      P.slide.setAttribute('transform', `translate(${A.slide[0] * m} ${A.slide[1] * m})`);
      if (p > 0.68) ev(4, () => (this.w.pump ? sfx.pump(0) : this.w.bolt ? sfx.bolt(0) : sfx.rack()));
    }
  }

  // Ricarica con le foto: il caricatore scivola fuori e cade, la mano sinistra porta quello nuovo,
  // lo infila, lo spinge dentro con un colpo e la pistola viene riarmata con uno scatto.
  animReloadPhoto(p) {
    const P = this.parts;
    const L = MAG.len;
    const ev = (n, fn) => { if (!(this.reloadEv & n)) { this.reloadEv |= n; fn(); } };
    const J = { x: 0, y: 0, r: 0 };
    // 1) caricatore vecchio: esce lungo l'impugnatura e poi cade
    let my = 0, mx = 0, mr = 0, mo = 1;
    if (p < 0.6) {
      const a = seg(p, 0.18, 0.27), b = seg(p, 0.27, 0.44);
      my = L * a * a + 620 * b * b;
      mx = -50 * b;
      mr = -28 * b;
      if (p >= 0.44) mo = 0;
      if (p > 0.18) ev(1, () => sfx.magOut());
    } else {
      // 3) quello nuovo, lasciato dalla mano, entra fino in fondo
      const c = seg(p, 0.6, 0.64);
      my = (L - 110) * (1 - c * c);
      if (p > 0.6) ev(2, () => sfx.magIn());
      // colpo sul fondo del caricatore: la pistola sobbalza
      const k = Math.sin(Math.PI * seg(p, 0.62, 0.7));
      J.y += k * 0.012;
      J.r += k * 1.2;
    }
    if (P.mag) {
      P.mag.setAttribute('transform', `translate(${mx.toFixed(1)} ${my.toFixed(1)}) rotate(${mr.toFixed(1)} ${MAG.cx} ${MAG.cy})`);
      P.mag.style.opacity = mo;
    }
    // 2) mano sinistra col caricatore nuovo
    if (P.handl) {
      let hx = -170, hy = L + 520, hr = -16, ho = 1;
      if (p < 0.34) ho = 0;
      else if (p < 0.52) {
        const q = out(seg(p, 0.34, 0.52));
        hx = -170 * (1 - q); hy = L + 520 - 510 * q; hr = -16 * (1 - q);
      } else if (p < 0.6) {
        const q = ease(seg(p, 0.52, 0.6));
        hx = 0; hy = L + 10 - 120 * q; hr = 0;
      } else {
        // la mano lascia il caricatore e va giù veloce
        const q = seg(p, 0.6, 0.7);
        hx = -60 * q; hy = L - 110 + 560 * q * q; hr = -10 * q;
        ho = 1 - seg(p, 0.6, 0.64);
      }
      P.handl.setAttribute('transform', `translate(${hx.toFixed(1)} ${hy.toFixed(1)}) rotate(${hr.toFixed(1)} ${MAG.cx} 420)`);
      P.handl.style.opacity = ho;
    }
    // pistola alzata e inclinata verso la mano, così si vede il caricatore che entra
    const pose = ease(seg(p, 0.22, 0.36)) * (1 - ease(seg(p, 0.64, 0.76)));
    J.y -= pose * 0.11;
    J.r -= pose * 7;
    // 4) riarmo: scatto all'indietro e in su
    const r = seg(p, 0.7, 0.8);
    if (r > 0) {
      const k = Math.sin(Math.PI * r);
      J.x -= k * 0.02;
      J.r -= k * 5;
      ev(4, () => sfx.rack());
    }
    this.jerk = J;
  }

  // Ricarica della pompa con le foto: le cartucce vanno dalla fila al castello una alla volta, poi
  // il colpo di pompa
  animReloadShells(p) {
    const { shell, left } = this.parts;
    const J = { x: 0, y: 0, r: 0 };
    const q = seg(p, 0.2, 0.68) * SHELLS.n;
    const i = Math.min(SHELLS.n - 1, Math.floor(q)), u = q - i;
    const going = p > 0.2 && p < 0.68;
    // le cartucce già prese spariscono dall'alto della fila
    const taken = p <= 0.2 ? 0 : p >= 0.68 ? SHELLS.n : i + 1;
    if (left) left.setAttribute('y', SHELLS.top + taken * SHELLS.step);
    if (shell) {
      const go = out(seg(u, 0, 0.72)), push = seg(u, 0.72, 1);
      const [ax, ay] = SHELLS.from, [bx, by] = SHELLS.port;
      const a = SHELLS.ang * Math.PI / 180;
      // arriva sotto il castello, poi il pollice la spinge dentro (in su, lungo la canna)
      const x = ax + (bx - ax) * go + Math.cos(a) * 26 * push;
      const y = ay + (by - ay) * go + Math.sin(a) * 26 * push + Math.sin(Math.PI * go) * 34 - 20 * push;
      shell.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${(SHELLS.ang * go).toFixed(1)})`);
      shell.setAttribute('opacity', going ? (1 - push * push).toFixed(2) : 0);
    }
    if (going && u > 0.72) {
      // un piccolo sobbalzo e il suono a ogni cartuccia che entra
      const bit = 1 << (4 + i);
      if (!(this.reloadEv & bit)) { this.reloadEv |= bit; sfx.shell(); }
      const k = Math.sin(Math.PI * seg(u, 0.72, 1));
      J.y -= k * 0.008;
      J.r -= k * 0.8;
    }
    const r = seg(p, 0.7, 0.82);
    if (r > 0) {
      const k = Math.sin(Math.PI * r);
      J.x -= k * 0.035;
      J.r -= k * 6;
      if (!(this.reloadEv & 4)) { this.reloadEv |= 4; sfx.pump(0); }
    }
    this.jerk = J;
  }

  // Ricarica del cecchino: il caricatore si sfila e cade, quello nuovo sale, scatta e si riarma
  animReloadBox(p) {
    const box = this.parts.box;
    const ev = (n, fn) => { if (!(this.reloadEv & n)) { this.reloadEv |= n; fn(); } };
    const J = { x: 0, y: 0, r: 0 };
    let x = 0, y = 0, rot = 0, op = 1;
    if (p < 0.44) {
      const a = seg(p, 0.18, 0.27), b = seg(p, 0.27, 0.44);
      y = 45 * a * a + 520 * b * b;
      x = 22 * a - 40 * b;
      rot = -30 * b;
      if (p > 0.18) ev(1, () => sfx.magOut());
    } else if (p < 0.64) {
      // fuori vista, poi sale fino al pozzetto e l'ultimo tratto entra di scatto
      const a = out(seg(p, 0.44, 0.58)), b = seg(p, 0.58, 0.64);
      y = 40 * (1 - b * b) + 380 * (1 - a);
      x = 20 * (1 - b * b) - 60 * (1 - a);
      rot = -18 * (1 - a);
      op = p < 0.45 ? 0 : 1;
    }
    if (p > 0.62) {
      ev(2, () => sfx.magIn());
      const k = Math.sin(Math.PI * seg(p, 0.62, 0.7));
      J.y -= k * 0.014;
      J.r -= k * 1.4;
    }
    const r = seg(p, 0.7, 0.82);
    if (r > 0) {
      const k = Math.sin(Math.PI * r);
      J.x -= k * 0.02;
      J.r += k * 5;
      ev(4, () => sfx.bolt(0));
    }
    box.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${rot.toFixed(1)} 568 357)`);
    box.style.opacity = op;
    this.jerk = J;
  }

  // Fiammata: si disegna sulla tela DIETRO all'arma, così il carrello la copre in parte come
  // succede davvero (la bocca è lontana, il carrello vicino a te).
  drawFlash(ctx, dt) {
    if (!this.flashes.length) return;
    const keep = [];
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const f of this.flashes) {
      f.age += dt;
      if (f.age > f.life) continue;
      keep.push(f);
      const k = f.age / f.life;
      const R = f.r * (1 + k * 0.5);
      const al = 1 - k;
      // bagliore largo (illumina un po' anche l'immagine)
      let gr = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, R * 4);
      gr.addColorStop(0, `rgba(255,180,80,${0.45 * al})`);
      gr.addColorStop(1, 'rgba(255,110,30,0)');
      ctx.fillStyle = gr;
      ctx.beginPath(); ctx.arc(f.x, f.y, R * 4, 0, Math.PI * 2); ctx.fill();
      // petali morbidi (sfumano verso la punta)
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(f.rot);
      const pg = ctx.createRadialGradient(0, 0, R * 0.2, 0, 0, R * 1.9);
      pg.addColorStop(0, `rgba(255,230,150,${0.85 * al})`);
      pg.addColorStop(0.5, `rgba(255,160,60,${0.55 * al})`);
      pg.addColorStop(1, 'rgba(255,110,30,0)');
      ctx.fillStyle = pg;
      ctx.beginPath();
      for (const q of f.sp) {
        const L = R * q.l * 1.8, wd = R * q.w;
        const c = Math.cos(q.a), sn = Math.sin(q.a);
        ctx.moveTo(-sn * wd, c * wd);
        ctx.quadraticCurveTo(c * L * 0.5 - sn * wd * 0.9, sn * L * 0.5 + c * wd * 0.9, c * L, sn * L);
        ctx.quadraticCurveTo(c * L * 0.5 + sn * wd * 0.9, sn * L * 0.5 - c * wd * 0.9, sn * wd, -c * wd);
        ctx.closePath();
      }
      ctx.fill();
      ctx.restore();
      // nucleo bianco-giallo
      gr = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, R);
      gr.addColorStop(0, `rgba(255,255,245,${al})`);
      gr.addColorStop(0.35, `rgba(255,236,160,${0.95 * al})`);
      gr.addColorStop(0.75, `rgba(255,150,40,${0.5 * al})`);
      gr.addColorStop(1, 'rgba(255,100,20,0)');
      ctx.fillStyle = gr;
      ctx.beginPath(); ctx.arc(f.x, f.y, R, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    this.flashes = keep;
  }

  // Effetti dello sparo su due tele: near = davanti all'arma (bossoli, che volano vicino a te),
  // altrimenti dietro all'arma (traccianti, punto d'arrivo, braci e fumo dalla bocca).
  drawFx(ctx, dt, near = true) {
    const keep = [];
    const g = 2200;
    for (const f of this.fx) {
      if ((f.t === 'case') !== near) { keep.push(f); continue; }
      f.age += dt;
      if (f.age > f.life) continue;
      keep.push(f);
      const k = f.age / f.life;
      if (f.t === 'puff') {
        // lampo piccolo (colpito) o sbuffo di polvere (mancato)
        const R = f.hit ? f.r * (1 - k * 0.5) : f.r * (0.4 + k);
        const gr = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, R);
        if (f.hit) { gr.addColorStop(0, `rgba(255,250,225,${1 - k})`); gr.addColorStop(0.5, `rgba(255,190,90,${0.7 * (1 - k)})`); gr.addColorStop(1, 'rgba(255,140,40,0)'); }
        else { gr.addColorStop(0, `rgba(205,198,185,${0.45 * (1 - k)})`); gr.addColorStop(1, 'rgba(205,198,185,0)'); }
        ctx.fillStyle = gr;
        ctx.beginPath(); ctx.arc(f.x, f.y, R, 0, Math.PI * 2); ctx.fill();
      } else if (f.t === 'spark' || f.t === 'dust') {
        f.vy += (f.small ? 250 : f.t === 'dust' ? 300 : 900) * dt;
        const x0 = f.x, y0 = f.y;
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        ctx.strokeStyle = f.t === 'dust' ? `rgba(200,190,170,${0.6 * (1 - k)})` : `rgba(255,${180 - k * 90 | 0},60,${1 - k})`;
        ctx.lineWidth = f.small ? (f.t === 'dust' ? 1.6 : 1.1) : f.t === 'dust' ? 3 : f.thin ? 1.4 : 2;
        const tl = f.small ? 0.03 : 0.02;
        ctx.beginPath();
        ctx.moveTo(x0 - f.vx * tl, y0 - f.vy * tl);
        ctx.lineTo(f.x, f.y);
        ctx.stroke();
      } else if (f.t === 'smoke') {
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.r += 60 * dt;
        const gr = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r);
        gr.addColorStop(0, `rgba(215,215,220,${0.2 * (1 - k)})`);
        gr.addColorStop(1, 'rgba(215,215,220,0)');
        ctx.fillStyle = gr;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      } else if (f.t === 'tracer') {
        // il proiettile si allontana: parte largo dalla bocca e si assottiglia verso il punto lontano
        // (prospettiva), e va sempre più piano sullo schermo
        const ea = (t) => 1 - Math.pow(1 - t, 2.2);
        const a = ea(clamp(k * 1.25, 0, 1)), b = ea(clamp(k * 1.25 - 0.3, 0, 1));
        const dx = f.x1 - f.x0, dy = f.y1 - f.y0;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len, ny = dx / len;
        const wd = (t) => 4.5 * (1 - t) + 0.4;
        const quad = (m) => {
          const wa = wd(a) * m, wb = wd(b) * m;
          const xa = f.x0 + dx * a, ya = f.y0 + dy * a, xb = f.x0 + dx * b, yb = f.y0 + dy * b;
          ctx.beginPath();
          ctx.moveTo(xb + nx * wb, yb + ny * wb); ctx.lineTo(xa + nx * wa, ya + ny * wa);
          ctx.lineTo(xa - nx * wa, ya - ny * wa); ctx.lineTo(xb - nx * wb, yb - ny * wb);
          ctx.closePath(); ctx.fill();
        };
        if (len > 6) {
          ctx.fillStyle = 'rgba(255,200,110,.3)'; quad(2.2);
          ctx.fillStyle = 'rgba(255,248,215,.95)'; quad(0.6);
        }
        if (!f.done && a >= 0.995) { f.done = true; this.impact(f.x1, f.y1, f.hit); }
      } else if (f.t === 'case') {
        f.vy += g * f.sc * dt;
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.rot += f.vr * dt;
        // il bossolo gira su se stesso: visto di sbieco si accorcia (sembra in 3D)
        const L0 = (f.shell ? 30 : f.big ? 30 : 17) * f.sc * 1.6, T = (f.shell ? 11 : f.big ? 8 : 7) * f.sc * 1.6;
        const L = Math.max(T * 0.9, L0 * Math.abs(Math.cos(f.rot * 0.7)));
        ctx.save();
        ctx.translate(f.x, f.y);
        ctx.rotate(f.rot);
        ctx.globalAlpha = 1 - Math.max(0, k - 0.7) / 0.3;
        const rr = Math.min(T / 2, 3 * f.sc);
        if (f.shell && shellImg.complete && shellImg.naturalWidth) {
          ctx.drawImage(shellImg, -L / 2, -T / 2, L, T);
        } else if (f.shell) {
          ctx.fillStyle = '#b8282f'; ctx.beginPath(); rrect(ctx, -L / 2, -T / 2, L * 0.72, T, rr); ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,.25)'; ctx.fillRect(-L / 2 + 2, -T / 2 + 1, L * 0.68, T * 0.22);
          const gb = ctx.createLinearGradient(0, -T / 2, 0, T / 2);
          gb.addColorStop(0, '#fbe3a0'); gb.addColorStop(0.45, '#d4a644'); gb.addColorStop(1, '#7a561a');
          ctx.fillStyle = gb; ctx.fillRect(L * 0.22, -T / 2 - 1, L * 0.28, T + 2);
        } else {
          const gr = ctx.createLinearGradient(0, -T / 2, 0, T / 2);
          gr.addColorStop(0, '#fff4c4'); gr.addColorStop(0.3, '#eabd55'); gr.addColorStop(0.7, '#b88a2c'); gr.addColorStop(1, '#6e4f17');
          ctx.fillStyle = gr;
          ctx.beginPath(); rrect(ctx, -L / 2, -T / 2, L, T, rr); ctx.fill();
          // fondello (il bordo in fondo) e bocca scura
          ctx.fillStyle = '#9c7425'; ctx.fillRect(L / 2 - T * 0.35, -T / 2 - 0.8, T * 0.35, T + 1.6);
          ctx.fillStyle = '#3a2a0c'; ctx.fillRect(-L / 2, -T * 0.32, Math.max(1, T * 0.18), T * 0.64);
        }
        ctx.restore();
      }
    }
    this.fx = keep.length > 300 ? keep.slice(-300) : keep;
  }
}
