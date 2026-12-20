// Posizione (GPS) e bussola, per il metodo "Persone + posizione".
// Ogni telefono manda la sua posizione solo all'host, cifrata: i server MQTT sono
// pubblici e chiunque potrebbe leggere i messaggi, quindi le coordinate non
// viaggiano mai in chiaro. L'host le tiene in memoria e non le mostra a nessuno.

const R_EARTH = 6371000;
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;
export const wrap360 = (a) => ((a % 360) + 360) % 360;
// differenza tra due direzioni, da 0 a 180 gradi
export const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

// distanza (m) e direzione (gradi da nord, in senso orario) da a verso b
export function geoDelta(a, b) {
  const dy = rad(b.la - a.la) * R_EARTH;
  const dx = rad(b.lo - a.lo) * R_EARTH * Math.cos(rad((a.la + b.la) / 2));
  return { dist: Math.hypot(dx, dy), brg: wrap360(deg(Math.atan2(dx, dy))) };
}

// Direzione in cui guarda la fotocamera posteriore, dagli angoli del telefono
// (alpha rispetto al nord). Formula della specifica W3C DeviceOrientation.
export function cameraHeading(alpha, beta, gamma) {
  const x = rad(beta || 0), y = rad(gamma || 0), z = rad(alpha || 0);
  const cX = Math.cos(x), cY = Math.cos(y), cZ = Math.cos(z);
  const sX = Math.sin(x), sY = Math.sin(y), sZ = Math.sin(z);
  const vx = -cZ * sY - sZ * sX * cY;
  const vy = -sZ * sY + cZ * sX * cY;
  if (Math.hypot(vx, vy) < 0.25) return null; // fotocamera verso il cielo o il pavimento
  return wrap360(deg(Math.atan2(vx, vy)));
}

// Il colpo dice all'host: ho colpito una persona in questa direzione, a circa questa distanza.
// Chi ha il telefono in gioco da quella parte? (null se nessuno)
export function matchShot(from, shot, cands) {
  let best = null;
  for (const c of cands) {
    const { dist, brg } = geoDelta(from, c.pos);
    const acc = Math.min(from.ac, 60) + Math.min(c.pos.ac, 60);
    // tolleranza: errore della bussola + quanto "balla" il GPS visto da quella distanza
    const tol = Math.min(70, 16 + deg(Math.atan2(acc, Math.max(dist, 1))) * 0.8);
    const diff = angDiff(brg, shot.h);
    if (diff > tol) continue;
    let dPen = 0;
    if (shot.d > 0) {
      // la persona inquadrata sembra a shot.d metri: scarta telefoni molto più lontani o molto più vicini
      if (dist - acc > shot.d * 3 + 8) continue;
      if ((dist + acc) * 3 + 6 < shot.d) continue;
      dPen = Math.min(1, Math.abs(Math.log((dist + 2) / (shot.d + 2)))) * 0.4;
    }
    const score = diff / tol + dPen;
    if (!best || score < best.score) best = { ...c, score, dist, diff, tol };
  }
  return best;
}

// ---- cifratura: ECDH (P-256) tra ogni giocatore e l'host, poi AES-GCM ----
const subtle = () => globalThis.crypto && globalThis.crypto.subtle;
const b64 = (buf) => {
  const u = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s);
};
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function makeKeys() {
  if (!subtle()) return null;
  const kp = await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
  const pub = b64(await subtle().exportKey('raw', kp.publicKey));
  return { priv: kp.privateKey, pub, cache: new Map() };
}

export async function sharedKey(keys, otherPub) {
  let k = keys.cache.get(otherPub);
  if (!k) {
    k = (async () => {
      const pk = await subtle().importKey('raw', unb64(otherPub), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
      return subtle().deriveKey({ name: 'ECDH', public: pk }, keys.priv, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    })();
    keys.cache.set(otherPub, k);
    if (keys.cache.size > 40) keys.cache.delete(keys.cache.keys().next().value);
  }
  return k;
}

export async function seal(keys, otherPub, obj) {
  const key = await sharedKey(keys, otherPub);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
  return { k: keys.pub, iv: b64(iv), c: b64(ct) };
}

export async function open(keys, msg) {
  const key = await sharedKey(keys, msg.k);
  const pt = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(msg.iv) }, key, unb64(msg.c));
  return JSON.parse(new TextDecoder().decode(pt));
}

// ---- sensori del telefono ----
export class Geo {
  constructor() {
    this.fix = null; // { la, lo, ac, at }
    this.err = null; // 'denied' | 'unavailable' | 'nosupport'
    this.watchId = null;
    this.hx = 0;
    this.hy = 0;
    this.headingAt = 0;
    this.absSeen = false;
    this.ox = 0;
    this.oy = 0;
    this.offN = 0;
    this.onChange = () => {};
    this._abs = (e) => this.orient(e, true);
    this._rel = (e) => this.orient(e, false);
    this.listening = false;
  }

  get on() { return this.watchId !== null; }

  // direzione della fotocamera, già media (null se la bussola non c'è o tace da un po')
  get heading() {
    if (performance.now() - this.headingAt > 1500 || Math.hypot(this.hx, this.hy) < 0.2) return null;
    return wrap360(deg(Math.atan2(this.hx, this.hy)));
  }

  get fresh() {
    return this.fix && Date.now() - this.fix.at < 45000 ? this.fix : null;
  }

  start() {
    this.listenCompass();
    if (this.watchId !== null) return;
    if (!navigator.geolocation) { this.err = 'nosupport'; this.onChange(); return; }
    const ok = (p) => {
      this.err = null;
      this.fix = { la: p.coords.latitude, lo: p.coords.longitude, ac: Math.max(1, p.coords.accuracy || 50), at: Date.now() };
      this.onChange();
    };
    const ko = (e) => {
      if (e.code === 1) { this.err = 'denied'; this.stop(); }
      else if (!this.fresh) this.err = 'unavailable';
      this.onChange();
    };
    const opt = { enableHighAccuracy: true, maximumAge: 2000 };
    this.watchId = navigator.geolocation.watchPosition(ok, ko, opt);
    // se stai fermo il telefono non manda aggiornamenti: ogni tanto la chiedo io
    this.poll = setInterval(() => navigator.geolocation.getCurrentPosition(ok, ko, { ...opt, timeout: 15000 }), 15000);
  }

  stop() {
    if (this.watchId !== null && navigator.geolocation) navigator.geolocation.clearWatch(this.watchId);
    clearInterval(this.poll);
    this.watchId = null;
  }

  listenCompass() {
    if (this.listening) return;
    this.listening = true;
    addEventListener('deviceorientationabsolute', this._abs);
    addEventListener('deviceorientation', this._rel);
  }

  orient(e, abs) {
    if (e.alpha === null || e.alpha === undefined || e.beta === null || e.beta === undefined) return;
    let alpha = null;
    if (abs) {
      this.absSeen = true;
      alpha = e.alpha;
    } else if (typeof e.webkitCompassHeading === 'number' && e.webkitCompassHeading >= 0) {
      // iPhone: alpha parte da una direzione a caso, la bussola (webkitCompassHeading) è affidabile
      // quando il telefono è in verticale o in piano. In quei momenti misuro la differenza tra le
      // due e poi la uso anche col telefono in orizzontale, dove la bussola da sola sbaglia.
      const g = Math.abs(e.gamma || 0), b = e.beta;
      if ((g < 25 && b > 5 && b < 75) || (Math.abs(b) < 30 && g < 30)) {
        const off = rad(360 - e.webkitCompassHeading - e.alpha);
        const k = this.offN < 5 ? 0.5 : 0.08;
        this.ox += (Math.sin(off) - this.ox) * k;
        this.oy += (Math.cos(off) - this.oy) * k;
        this.offN++;
      }
      alpha = this.offN > 3 ? e.alpha + deg(Math.atan2(this.ox, this.oy)) : 360 - e.webkitCompassHeading;
    } else if (e.absolute && !this.absSeen) {
      alpha = e.alpha;
    }
    if (alpha === null) return;
    const h = cameraHeading(alpha, e.beta, e.gamma);
    if (h === null) return;
    const now = performance.now();
    const k = now - this.headingAt > 1500 ? 1 : 0.25;
    this.hx += (Math.sin(rad(h)) - this.hx) * k;
    this.hy += (Math.cos(rad(h)) - this.hy) * k;
    this.headingAt = now;
  }
}
