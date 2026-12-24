// Effetti sonori sintetizzati al volo (niente file audio da scaricare).

let ctx = null;
let master = null;
let muted = false;

const IOS = typeof navigator !== 'undefined' && (/iPhone|iPod|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
// app Fotone per iPhone (cartella ios/): vibrazioni vere chieste al telefono
const NATIVE = typeof window !== 'undefined' ? window.webkit?.messageHandlers?.fotone || null : null;
function native(p) {
  try { NATIVE.postMessage({ p }); } catch (e) {}
}

// iPhone col silenzioso: di solito Safari zittisce i suoni della pagina. Dicendo a Safari che è
// "riproduzione" (come un video) i suoni si sentono anche col tasto del silenzioso.
// Su iOS più vecchi (senza audioSession) basta tenere in riproduzione un <audio> muto.
let keepAlive = null;
function soundEvenIfSilent() {
  try {
    if (navigator.audioSession) {
      if (navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback';
      return;
    }
    if (!IOS) return;
    if (!keepAlive) {
      keepAlive = document.createElement('audio');
      keepAlive.setAttribute('x-webkit-airplay', 'deny');
      keepAlive.setAttribute('playsinline', '');
      keepAlive.preload = 'auto';
      keepAlive.loop = true;
      keepAlive.src = silentWav();
    }
    if (keepAlive.paused) keepAlive.play().catch(() => {});
  } catch (e) {}
}
// mezzo secondo di silenzio in WAV, creato qui (niente file da scaricare)
function silentWav() {
  const rate = 8000, n = 4000, b = new Uint8Array(44 + n), v = new DataView(b.buffer);
  const str = (o, t) => [...t].forEach((c, i) => b[o + i] = c.charCodeAt(0));
  str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate, true);
  v.setUint16(32, 1, true); v.setUint16(34, 8, true); str(36, 'data'); v.setUint32(40, n, true);
  b.fill(128, 44);
  let bin = '';
  b.forEach(x => bin += String.fromCharCode(x));
  return 'data:audio/wav;base64,' + btoa(bin);
}

export function unlockAudio() {
  soundEvenIfSilent();
  try {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      master = ctx.createGain();
      master.gain.value = 0.55;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
  } catch (e) {}
}

export function setMuted(m) {
  muted = m;
}

function tone({ type = 'square', f0 = 440, f1 = null, dur = 0.15, vol = 0.3, delay = 0, attack = 0.005 }) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise({ dur = 0.3, vol = 0.25, delay = 0, hp = 800, lp = 0, decay = 1 }) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + delay;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  const s = ctx.createBufferSource();
  s.buffer = buf;
  let node = s;
  if (hp) { const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp; node.connect(f); node = f; }
  if (lp) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp; node.connect(f); node = f; }
  const g = ctx.createGain();
  g.gain.value = vol;
  node.connect(g).connect(master);
  s.start(t);
}

// clic metallico breve
function click(delay = 0, f = 2400, vol = 0.25) {
  noise({ dur: 0.035, vol, delay, hp: f, decay: 3 });
  tone({ type: 'square', f0: f / 3, f1: f / 6, dur: 0.03, vol: vol * 0.4, delay });
}

export const sfx = {
  shot(w) {
    if (w === 'cecchino') {
      noise({ dur: 0.06, vol: 0.6, hp: 1800, decay: 2 });
      noise({ dur: 0.7, vol: 0.55, hp: 60, lp: 1400, decay: 3 });
      tone({ type: 'sine', f0: 140, f1: 35, dur: 0.35, vol: 0.6 });
      noise({ dur: 0.5, vol: 0.12, hp: 200, lp: 900, delay: 0.18, decay: 2 });
    } else if (w === 'pompa') {
      noise({ dur: 0.45, vol: 0.7, hp: 50, lp: 2200, decay: 2.5 });
      tone({ type: 'sine', f0: 110, f1: 30, dur: 0.3, vol: 0.7 });
    } else if (w === 'raffica') {
      noise({ dur: 0.09, vol: 0.4, hp: 400, lp: 5000, decay: 2 });
      tone({ type: 'sine', f0: 180, f1: 60, dur: 0.06, vol: 0.35 });
    } else {
      noise({ dur: 0.16, vol: 0.5, hp: 300, lp: 4500, decay: 2.5 });
      tone({ type: 'sine', f0: 170, f1: 45, dur: 0.12, vol: 0.5 });
      click(0, 3000, 0.15);
    }
  },
  // sparo dei soldati dell'arena: più lontano e più cupo del proprio
  farShot() { noise({ dur: 0.12, vol: 0.2, hp: 200, lp: 2400, decay: 2 }); tone({ type: 'sine', f0: 130, f1: 50, dur: 0.08, vol: 0.16 }); },
  casing() { const d = 0.35 + Math.random() * 0.2; [0, 0.09, 0.15].forEach((x, i) => tone({ type: 'triangle', f0: 3800 + Math.random() * 900, dur: 0.05, vol: 0.06 / (i + 1), delay: d + x })); },
  pump(delay = 0.25) { noise({ dur: 0.08, vol: 0.3, hp: 900, lp: 4000, delay, decay: 2 }); click(delay + 0.03, 1600, 0.3); noise({ dur: 0.08, vol: 0.3, hp: 900, lp: 4000, delay: delay + 0.18, decay: 2 }); click(delay + 0.22, 1900, 0.35); },
  bolt(delay = 0.3) { click(delay, 1500, 0.3); noise({ dur: 0.12, vol: 0.18, hp: 1200, delay: delay + 0.05 }); click(delay + 0.22, 2100, 0.3); click(delay + 0.38, 1300, 0.35); },
  magOut() { click(0, 1400, 0.35); noise({ dur: 0.15, vol: 0.12, hp: 700, lp: 3000, delay: 0.03 }); },
  magIn() { click(0, 1100, 0.45); tone({ type: 'square', f0: 260, f1: 140, dur: 0.05, vol: 0.15 }); },
  rack() { noise({ dur: 0.07, vol: 0.25, hp: 1000, decay: 2 }); click(0.02, 2000, 0.3); click(0.14, 2600, 0.35); },
  shell() { click(0, 1200, 0.3); noise({ dur: 0.06, vol: 0.12, hp: 600, lp: 2000, delay: 0.02 }); },
  hitConfirm() { tone({ type: 'triangle', f0: 1650, dur: 0.06, vol: 0.28 }); tone({ type: 'triangle', f0: 2300, dur: 0.08, vol: 0.22, delay: 0.05 }); },
  kill() { [660, 880, 1320].forEach((f, i) => tone({ type: 'triangle', f0: f, dur: 0.18, vol: 0.3, delay: i * 0.08 })); },
  hurt() { noise({ dur: 0.12, vol: 0.35, hp: 200, lp: 1500 }); tone({ type: 'sawtooth', f0: 160, f1: 60, dur: 0.25, vol: 0.35 }); },
  die() { tone({ type: 'sawtooth', f0: 400, f1: 40, dur: 0.9, vol: 0.4 }); noise({ dur: 0.6, vol: 0.2, hp: 200 }); },
  empty() { click(0, 1800, 0.3); },
  lowAmmo() { tone({ type: 'sine', f0: 1100, dur: 0.05, vol: 0.12 }); },
  beep(hi) { tone({ type: 'sine', f0: hi ? 1320 : 660, dur: hi ? 0.5 : 0.15, vol: 0.35 }); },
  gadget() { tone({ type: 'sine', f0: 300, f1: 1200, dur: 0.3, vol: 0.3 }); },
  shield() { tone({ type: 'sine', f0: 200, f1: 600, dur: 0.5, vol: 0.25 }); tone({ type: 'sine', f0: 300, f1: 900, dur: 0.5, vol: 0.15 }); },
  blocked() { tone({ type: 'triangle', f0: 900, f1: 700, dur: 0.15, vol: 0.25 }); click(0, 3500, 0.2); },
  flash() { noise({ dur: 1.2, vol: 0.3, hp: 1500 }); tone({ type: 'sine', f0: 3200, dur: 1.5, vol: 0.12 }); },
  drop() { [523, 659, 784, 1047].forEach((f, i) => tone({ type: 'triangle', f0: f, dur: 0.15, vol: 0.25, delay: i * 0.07 })); },
  win() { [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone({ type: 'triangle', f0: f, dur: 0.25, vol: 0.3, delay: i * 0.13 })); },
  lose() { [392, 330, 262].forEach((f, i) => tone({ type: 'triangle', f0: f, dur: 0.35, vol: 0.3, delay: i * 0.2 })); },
  infect() { tone({ type: 'sawtooth', f0: 90, f1: 50, dur: 0.8, vol: 0.35 }); tone({ type: 'square', f0: 140, f1: 70, dur: 0.8, vol: 0.15 }); },
  drone() { tone({ type: 'sawtooth', f0: 880, f1: 1760, dur: 0.25, vol: 0.12 }); },
  arm() { [880, 1175, 880, 1175].forEach((f, i) => tone({ type: 'square', f0: f, dur: 0.11, vol: 0.16, delay: i * 0.13 })); },
  tick(hi) { tone({ type: 'square', f0: hi ? 2100 : 1500, dur: hi ? 0.08 : 0.05, vol: 0.14 }); },
  boom() { noise({ dur: 0.6, vol: 0.45, hp: 60, lp: 1200, decay: 2 }); tone({ type: 'sine', f0: 120, f1: 35, dur: 0.45, vol: 0.45 }); },
};

// ---------------------------------------------------------------- vibrazione
// Da iOS 26.5 l'interruttore vibra solo se lo tocca davvero il dito, non se lo "clicca" il codice.
// Per questo sopra FUOCO, RICARICA e lo schermo c'è un'etichetta trasparente collegata a un
// interruttore nascosto: il tocco vero lo fa scattare e l'iPhone dà il suo "tic" (al rilascio).
let tapHaptics = false;
export function hapticSurface(host) {
  if (!IOS || NATIVE || !host) return null;
  const i = document.createElement('input');
  i.type = 'checkbox';
  i.setAttribute('switch', '');
  if (!('switch' in i) || i.switch !== true) return null;
  i.tabIndex = -1;
  i.style.cssText = 'position:absolute;width:1px;height:1px;margin:0;visibility:hidden';
  i.addEventListener('click', e => e.stopPropagation());
  const l = document.createElement('label');
  l.className = 'hx';
  l.setAttribute('aria-hidden', 'true');
  l.appendChild(i);
  host.appendChild(l);
  tapHaptics = true;
  return l;
}

// Android: navigator.vibrate (durata in millisecondi).
// iPhone: Safari non ha navigator.vibrate, ma da iOS 18 un interruttore (<input switch>) fa un
// piccolo "tic" del motore di vibrazione quando cambia: lo tocchiamo di nascosto.
// Più tic ravvicinati = vibrazione più forte.
const canVibrate = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
let sw = null;
function iosTick() {
  try {
    if (!sw) {
      sw = document.createElement('label');
      sw.setAttribute('aria-hidden', 'true');
      sw.style.display = 'none';
      const i = document.createElement('input');
      i.type = 'checkbox';
      i.setAttribute('switch', '');
      i.tabIndex = -1;
      sw.appendChild(i);
      document.head.appendChild(sw);
    }
    sw.click();
  } catch (e) {}
}
let tickT = [];
function ticks(n, gap) {
  // una vibrazione lunga sostituisce quella di prima; un tic singolo (sparo) no
  if (n > 1) { tickT.forEach(clearTimeout); tickT = []; }
  iosTick();
  for (let k = 1; k < n; k++) tickT.push(setTimeout(iosTick, k * gap));
}

// pattern Android, quanti tic su iPhone e a che distanza
const HAPTIC = {
  shot: [14, 1],
  shotHeavy: [30, 1],
  hit: [[55, 30, 45], 2, 70],
  head: [[70, 25, 70], 3, 60],
  kill: [[60, 40, 60, 40, 140], 3, 90],
  hurt: [[110], 2, 90],
  die: [[200, 100, 300], 3, 140],
};

// nell'app per iPhone: [ritardo ms, colpo "light"|"medium"|"heavy"|"rigid", forza 0…1]
const NATIVE_HAPTIC = {
  shot: [[0, 'light', 0.9]],
  shotHeavy: [[0, 'medium', 1]],
  hit: [[0, 'heavy', 1], [70, 'medium', 0.8]],
  head: [[0, 'rigid', 1], [60, 'heavy', 1], [120, 'rigid', 1]],
  kill: [[0, 'heavy', 1], [90, 'heavy', 1], [180, 'heavy', 1], [300, 'rigid', 1]],
  hurt: [[0, 'heavy', 1], [90, 'heavy', 0.7]],
  die: [[0, 'heavy', 1], [140, 'heavy', 1], [280, 'heavy', 1], [420, 'heavy', 0.7]],
};
// una vibrazione Android (ms acceso, ms spento, ...) tradotta in colpi per l'app
function pulsesOf(pattern) {
  const a = Array.isArray(pattern) ? pattern : [pattern];
  const out = [];
  let t = 0;
  a.forEach((ms, i) => {
    if (i % 2 === 0 && ms > 0) {
      const style = ms <= 20 ? 'light' : ms <= 60 ? 'medium' : 'heavy';
      for (let k = 0; k * 70 < ms && out.length < 10; k++) out.push([t + k * 70, style, 1]);
    }
    t += ms;
  });
  return out;
}

// byTap: lo sparo viene da un tocco su FUOCO o sullo schermo. Su iPhone il tic lo dà già il
// tocco vero (vedi sopra): non ne aggiungo un altro.
export function haptic(kind, byTap = false) {
  const h = HAPTIC[kind];
  if (!h) return;
  if (NATIVE) { native(NATIVE_HAPTIC[kind]); return; }
  if (canVibrate) { try { navigator.vibrate(h[0]); } catch (e) {} return; }
  if (byTap && tapHaptics) return;
  ticks(h[1], h[2] || 80);
}

export function buzz(pattern, byTap = false) {
  if (NATIVE) { native(pulsesOf(pattern)); return; }
  if (canVibrate) { try { navigator.vibrate(pattern); } catch (e) {} return; }
  if (byTap && tapHaptics) return;
  // iPhone: un tic, due se la vibrazione era lunga
  const total = Array.isArray(pattern) ? pattern.reduce((a, b) => a + b, 0) : pattern;
  ticks(total >= 150 ? 2 : 1, 90);
}
