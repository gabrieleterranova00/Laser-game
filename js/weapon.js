// Arma in prima persona: posizione (fianco / mira), rinculo, fiammata,
// bossoli, scintille, fumo, traccianti e animazione di ricarica.
import { ART, MAG } from './weapon-art.js?v=14';
import { sfx } from './audio.js?v=14';
import { WEAPONS } from './data.js?v=14';

let uidc = 0;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const out = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
const seg = (p, a, b) => clamp((p - a) / (b - a), 0, 1);
const SIGHT = [200, 52]; // punto di mira nella vista posteriore (su 400x400)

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
    this.kick = 0;
    this.kickRoll = 0;
    this.flashUntil = 0;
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
    this.mflash = this.rear.querySelector('.mflash');
    this.boltr = this.rear.querySelector('.boltr');
    // pistola con le foto: una per il fianco e una per la mira
    this.hipImg = this.rear.querySelector('.hipimg');
    this.adsImg = this.rear.querySelector('.adsimg');
    this.adsMix = -1;
    const q = (s) => this.side.querySelector(s);
    this.parts = { mag: q('.mag'), handl: q('.handl'), newmag: q('.newmag'), slide: q('.slide') };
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
  get reloading() { return this.reloadAt > 0; }
  get scoped() { return !!(this.w && this.w.scope && this.ads > 0.85 && !this.reloading); }

  // spari: hit = colpito qualcuno (scintille sul bersaglio), tx/ty = punto colpito
  fire(now, { hit = false, tx, ty } = {}) {
    const w = this.w;
    if (!w) return;
    const a = this.ads;
    this.kick = Math.min(1.6, this.kick + w.kick * (1 - a * 0.35));
    this.kickRoll = (Math.random() - 0.5) * (w.auto ? 5 : 3);
    this.flashUntil = now + (w.auto ? 40 : 55);
    if (this.mflash) this.mflash.setAttribute('transform', this.mflash.getAttribute('transform').replace(/rotate\([^)]*\)/, '') + ` rotate(${Math.random() * 360})`);
    const m = this.pt(this.art.muzzle);
    if (!m) return;
    const W = this.W, H = this.H;
    const sc = this.last.size / 400;
    // scintille dalla bocca
    const n = w.pump ? 14 : w.auto ? 5 : 9;
    for (let i = 0; i < n; i++) {
      const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.6;
      const sp = (250 + Math.random() * 550) * sc * 2.2;
      this.fx.push({ t: 'spark', x: m.x, y: m.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 0.12 + Math.random() * 0.15, age: 0 });
    }
    // fumo
    for (let i = 0; i < (w.pump || w.scope ? 4 : 2); i++) {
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

  impact(x, y, hit) {
    for (let i = 0; i < (hit ? 14 : 6); i++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = (hit ? 160 : 70) + Math.random() * 220;
      this.fx.push({ t: hit ? 'spark' : 'dust', x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 60, life: 0.18 + Math.random() * 0.2, age: 0 });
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
    const adsT = this.adsOn && rp < 0 ? 1 : 0;
    this.ads += (adsT - this.ads) * Math.min(1, dt * 11);
    if (Math.abs(adsT - this.ads) < 0.002) this.ads = adsT;
    this.kick *= Math.exp(-dt * (this.w.auto ? 16 : 11));
    this.raise += (1 - this.raise) * Math.min(1, dt * 7);

    const a = ease(this.ads);
    const breath = Math.sin(this.t * 1.6) * (1 - a * 0.8);
    const sway = Math.sin(this.t * 0.8) * (1 - a * 0.8);
    // posizione a fianco: in basso a destra del centro; in mira: mirino al centro
    const C = this.cfg;
    const hipX = W / 2 + H * C.hx, hipY = H * C.hy;
    let sx = hipX + (W / 2 - hipX) * a + sway * size * 0.012;
    let sy = hipY + (H / 2 - hipY) * a + breath * size * 0.01;
    let s = C.hs + (C.as - C.hs) * a;
    let r = (C.hr * (1 - a)) * Math.PI / 180;
    // rinculo: su, verso di me (più grande) e un po' ruotato
    const k = this.kick;
    sy -= k * size * (0.07 - a * 0.025);
    s *= 1 + k * 0.06;
    r += (k * this.kickRoll) * Math.PI / 180;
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
      if (photo) this.animReloadPhoto(rp); else this.animReload(rp);
    }
    sy += rearOff * size * 0.95;
    r += rearOff * 22 * Math.PI / 180;

    this.last = { sx, sy, s, r, size };
    const tx = sx - size / 2, ty = sy - size * 0.13;
    this.rear.style.transform = `translate(${tx.toFixed(1)}px,${ty.toFixed(1)}px) rotate(${(r * 180 / Math.PI).toFixed(2)}deg) scale(${s.toFixed(3)})`;
    this.rear.style.visibility = rearOff > 0.98 ? 'hidden' : '';
    if (this.adsImg) {
      const mix = Math.round(clamp((a - 0.3) / 0.4, 0, 1) * 20) / 20;
      if (mix !== this.adsMix) {
        this.adsMix = mix;
        this.adsImg.setAttribute('opacity', mix);
        this.hipImg.setAttribute('opacity', 1 - mix);
      }
    }
    if (this.mflash) this.mflash.style.opacity = now < this.flashUntil && !this.scoped ? 1 : 0;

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

    this.scopeEl.classList.toggle('on', this.scoped);
    this.el.classList.toggle('scoped', this.scoped);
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

  // effetti disegnati sulla tela sopra la camera
  drawFx(ctx, dt) {
    const keep = [];
    const g = 2200;
    for (const f of this.fx) {
      f.age += dt;
      if (f.age > f.life) continue;
      keep.push(f);
      const k = f.age / f.life;
      if (f.t === 'spark' || f.t === 'dust') {
        f.vy += (f.t === 'dust' ? 300 : 900) * dt;
        const x0 = f.x, y0 = f.y;
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        ctx.strokeStyle = f.t === 'dust' ? `rgba(200,190,170,${0.6 * (1 - k)})` : `rgba(255,${180 - k * 90 | 0},60,${1 - k})`;
        ctx.lineWidth = f.t === 'dust' ? 3 : 2;
        ctx.beginPath();
        ctx.moveTo(x0 - f.vx * 0.02, y0 - f.vy * 0.02);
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
        const a = clamp(k * 1.3, 0, 1), b = clamp(k * 1.3 - 0.35, 0, 1);
        const xa = f.x0 + (f.x1 - f.x0) * a, ya = f.y0 + (f.y1 - f.y0) * a;
        const xb = f.x0 + (f.x1 - f.x0) * b, yb = f.y0 + (f.y1 - f.y0) * b;
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(255,210,120,.35)';
        ctx.lineWidth = 7 * (1 - a) + 2;
        ctx.beginPath(); ctx.moveTo(xb, yb); ctx.lineTo(xa, ya); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,250,220,.95)';
        ctx.lineWidth = 2.5 * (1 - a) + 1;
        ctx.beginPath(); ctx.moveTo(xb, yb); ctx.lineTo(xa, ya); ctx.stroke();
        if (!f.done && a >= 1) { f.done = true; this.impact(f.x1, f.y1, f.hit); }
      } else if (f.t === 'case') {
        f.vy += g * f.sc * dt;
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.rot += f.vr * dt;
        const L = (f.shell ? 30 : f.big ? 30 : 17) * f.sc * 1.6, T = (f.shell ? 11 : f.big ? 8 : 7) * f.sc * 1.6;
        ctx.save();
        ctx.translate(f.x, f.y);
        ctx.rotate(f.rot);
        ctx.globalAlpha = 1 - Math.max(0, k - 0.7) / 0.3;
        if (f.shell) {
          ctx.fillStyle = '#c8323a'; ctx.fillRect(-L / 2, -T / 2, L * 0.7, T);
          ctx.fillStyle = '#d9b25a'; ctx.fillRect(L * 0.2, -T / 2, L * 0.3, T);
        } else {
          const gr = ctx.createLinearGradient(0, -T / 2, 0, T / 2);
          gr.addColorStop(0, '#fff1b8'); gr.addColorStop(0.4, '#e0b04a'); gr.addColorStop(1, '#8a6420');
          ctx.fillStyle = gr;
          ctx.fillRect(-L / 2, -T / 2, L, T);
          ctx.fillStyle = '#6d4e18';
          ctx.fillRect(L / 2 - T * 0.4, -T / 2, T * 0.4, T);
        }
        ctx.restore();
      }
    }
    this.fx = keep.length > 300 ? keep.slice(-300) : keep;
  }
}
