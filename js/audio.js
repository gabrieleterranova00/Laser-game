// Effetti sonori sintetizzati al volo (niente file audio da scaricare).

let ctx = null;
let master = null;
let muted = false;

export function unlockAudio() {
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

function noise({ dur = 0.3, vol = 0.25, delay = 0, hp = 800 }) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + delay;
  const len = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const s = ctx.createBufferSource();
  s.buffer = buf;
  const f = ctx.createBiquadFilter();
  f.type = 'highpass';
  f.frequency.value = hp;
  const g = ctx.createGain();
  g.gain.value = vol;
  s.connect(f).connect(g).connect(master);
  s.start(t);
}

export const sfx = {
  shot(w) {
    if (w === 'cecchino') { tone({ type: 'sawtooth', f0: 1800, f1: 90, dur: 0.35, vol: 0.35 }); noise({ dur: 0.2, vol: 0.12, hp: 2000 }); }
    else if (w === 'pompa') { tone({ type: 'square', f0: 500, f1: 60, dur: 0.25, vol: 0.3 }); noise({ dur: 0.25, vol: 0.25, hp: 400 }); }
    else if (w === 'raffica') tone({ type: 'square', f0: 1400, f1: 500, dur: 0.07, vol: 0.18 });
    else tone({ type: 'square', f0: 1200, f1: 220, dur: 0.16, vol: 0.25 });
  },
  hitConfirm() { tone({ type: 'triangle', f0: 1650, dur: 0.08, vol: 0.3 }); tone({ type: 'triangle', f0: 2200, dur: 0.1, vol: 0.25, delay: 0.06 }); },
  kill() { [660, 880, 1320].forEach((f, i) => tone({ type: 'triangle', f0: f, dur: 0.18, vol: 0.3, delay: i * 0.08 })); },
  hurt() { tone({ type: 'sawtooth', f0: 180, f1: 60, dur: 0.3, vol: 0.4 }); },
  die() { tone({ type: 'sawtooth', f0: 400, f1: 40, dur: 0.9, vol: 0.4 }); noise({ dur: 0.6, vol: 0.2, hp: 200 }); },
  overheat() { noise({ dur: 0.7, vol: 0.2, hp: 3000 }); tone({ type: 'sine', f0: 300, f1: 150, dur: 0.4, vol: 0.2 }); },
  empty() { tone({ type: 'square', f0: 140, dur: 0.05, vol: 0.15 }); },
  beep(hi) { tone({ type: 'sine', f0: hi ? 1320 : 660, dur: hi ? 0.5 : 0.15, vol: 0.35 }); },
  gadget() { tone({ type: 'sine', f0: 300, f1: 1200, dur: 0.3, vol: 0.3 }); },
  shield() { tone({ type: 'sine', f0: 200, f1: 600, dur: 0.5, vol: 0.25 }); tone({ type: 'sine', f0: 300, f1: 900, dur: 0.5, vol: 0.15 }); },
  blocked() { tone({ type: 'triangle', f0: 900, f1: 700, dur: 0.15, vol: 0.25 }); },
  flash() { noise({ dur: 1.2, vol: 0.3, hp: 1500 }); tone({ type: 'sine', f0: 3200, dur: 1.5, vol: 0.12 }); },
  drop() { [523, 659, 784, 1047].forEach((f, i) => tone({ type: 'triangle', f0: f, dur: 0.15, vol: 0.25, delay: i * 0.07 })); },
  win() { [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone({ type: 'triangle', f0: f, dur: 0.25, vol: 0.3, delay: i * 0.13 })); },
  lose() { [392, 330, 262].forEach((f, i) => tone({ type: 'triangle', f0: f, dur: 0.35, vol: 0.3, delay: i * 0.2 })); },
  infect() { tone({ type: 'sawtooth', f0: 90, f1: 50, dur: 0.8, vol: 0.35 }); tone({ type: 'square', f0: 140, f1: 70, dur: 0.8, vol: 0.15 }); },
  drone() { tone({ type: 'sawtooth', f0: 880, f1: 1760, dur: 0.25, vol: 0.12 }); },
  boom() { noise({ dur: 0.5, vol: 0.35, hp: 150 }); tone({ type: 'sine', f0: 120, f1: 40, dur: 0.4, vol: 0.4 }); },
};

export function buzz(pattern) {
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) {}
}
