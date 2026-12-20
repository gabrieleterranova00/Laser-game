// Dati condivisi: armi, gadget, colori, modalità.

export const WEAPONS = {
  impulso: { name: 'Impulso', desc: 'Equilibrato, va bene per tutto', dmg: 20, rate: 340, heat: 13, tol: 1.15 },
  raffica: { name: 'Raffica', desc: 'Tieni premuto: tanti colpi leggeri', dmg: 8, rate: 125, heat: 6, tol: 1.0, auto: true },
  cecchino: { name: 'Cecchino', desc: 'Colpo potente con lo zoom', dmg: 55, rate: 1400, heat: 38, tol: 0.85, zoom: 2.2 },
  pompa: { name: 'Pompa', desc: 'Devastante da vicino, debole da lontano', dmg: 40, rate: 900, heat: 28, tol: 1.9, close: true },
};

export const GADGETS = {
  scudo: { name: 'Scudo', desc: 'Invulnerabile per 5 secondi', cd: 40 },
  cura: { name: 'Medikit', desc: 'Recuperi 50 punti vita', cd: 45 },
  potenza: { name: 'Sovraccarico', desc: 'Danni doppi per 8 secondi', cd: 50 },
  flash: { name: 'Accecante', desc: 'Acceca i nemici per 2,5 secondi', cd: 60 },
  gelo: { name: 'Gelo', desc: 'Niente surriscaldamento per 6 secondi', cd: 30 },
};

export const DROPS = {
  cura: 'Vita piena',
  scudo: 'Scudo da 8 secondi',
  potenza: 'Danni doppi per 10 secondi',
  vita: 'Una vita in più',
};

export const MODES = {
  ffa: { name: 'Tutti contro tutti', desc: 'Ognuno per sé. Vince chi resta in piedi o chi fa più punti.' },
  team: { name: 'A squadre', desc: 'Rossi contro Blu. Vince la squadra che elimina l’altra o fa più punti.' },
  zombie: { name: 'Zombie', desc: 'Uno parte zombie. Chi viene eliminato diventa zombie. Gli umani devono resistere fino alla fine.' },
};

// Colore del bersaglio n° 1..8
export const MARKER_COLORS = ['#ff4d5e', '#3c8dff', '#2fd98f', '#ffc940', '#b06bff', '#ff8a3d', '#35d6f0', '#ff6fc1'];
export const TEAM_COLORS = ['#ff4d5e', '#3c8dff'];
export const TEAM_NAMES = ['Rossi', 'Blu'];
export const ZOMBIE_COLOR = '#8fe14b';

export const MAX_PLAYERS = 8;

export const DEFAULT_SETTINGS = {
  mode: 'ffa',
  det: 'marker',
  lives: 3,
  time: 300,
  resp: 8,
  ff: false,
  drops: true,
  target: 0,
  hostPlays: true,
};

// Danno della pompa in base a quanto è grande il bersaglio nell’inquadratura
export function weaponDamage(wKey, r) {
  const w = WEAPONS[wKey] || WEAPONS.impulso;
  if (!w.close) return w.dmg;
  if (r >= 0.16) return w.dmg;
  if (r >= 0.09) return Math.round(w.dmg * 0.6);
  return Math.round(w.dmg * 0.3);
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function uid() {
  const a = new Uint8Array(8);
  crypto.getRandomValues(a);
  return Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPRSTUVWXZ';
export function roomCode() {
  let s = '';
  const a = new Uint8Array(4);
  crypto.getRandomValues(a);
  for (const b of a) s += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return s;
}

export function fmtTime(ms) {
  if (ms < 0) ms = 0;
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
