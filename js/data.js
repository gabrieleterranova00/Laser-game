// Dati condivisi: armi, gadget, colori, modalità.

// Armi a proiettili. Le chiavi restano quelle di prima per compatibilità.
// mag: colpi nel caricatore · reload: secondi di ricarica · ads: zoom mirando · tol: tolleranza mira
export const WEAPONS = {
  impulso: { name: 'Pistola', desc: 'Precisa e veloce da ricaricare', dmg: 20, rate: 260, mag: 20, reload: 1.6, ads: 1.35, tol: 1.15, kick: 0.55, spread: 0.05 },
  raffica: { name: 'Mitra', desc: 'Tieni premuto: tanti colpi leggeri', dmg: 9, rate: 105, mag: 50, reload: 2.1, ads: 1.3, tol: 1.0, kick: 0.22, auto: true, spread: 0.07, adsSpread: 0.015 },
  cecchino: { name: 'Cecchino', desc: 'Un colpo potente, mira col cannocchiale', dmg: 165, headDmg: 350, bdmg: 55, rate: 1300, mag: 8, reload: 2.6, ads: 2.6, tol: 0.95, hipTol: 0.75, kick: 1, bolt: true, scope: true, spread: 0.17 },
  pompa: { name: 'Pompa', desc: 'Devastante da vicino, debole da lontano', dmg: 200, bdmg: 40, rate: 850, mag: 10, reload: 2.4, ads: 1.25, tol: 1.9, kick: 1, close: true, pump: true, spread: 0.06 },
};

export const GADGETS = {
  scudo: { name: 'Scudo', desc: 'Invulnerabile per 5 secondi', cd: 40 },
  cura: { name: 'Medikit', desc: 'Recuperi metà della vita', cd: 45 },
  potenza: { name: 'Perforanti', desc: 'Proiettili con danni doppi per 8 secondi', cd: 50 },
  flash: { name: 'Flashbang', desc: 'Acceca i nemici per 2,5 secondi', cd: 60 },
  gelo: { name: 'Nastro', desc: 'Caricatore pieno e colpi infiniti per 6 secondi', cd: 35 },
};

export const DROPS = {
  cura: 'Vita piena',
  scudo: 'Scudo da 8 secondi',
  potenza: 'Proiettili perforanti per 10 secondi',
};

export const MODES = {
  dm: { name: 'Death match', desc: 'Ognuno per sé per 10 minuti: chi viene eliminato rientra dopo 5 secondi. Vince chi fa più eliminazioni, con la classifica finale.' },
  ffa: { name: 'Tutti contro tutti', desc: 'Ognuno per sé, una vita a testa. Vince l’ultimo che resta in piedi.' },
  team: { name: 'A squadre', desc: 'Rossi contro Blu, una vita a testa: niente rientro. Vince la squadra che elimina tutta l’altra.' },
  zombie: { name: 'Zombie', desc: 'Uno parte zombie. Chi viene eliminato diventa zombie. Gli umani devono resistere fino alla fine.' },
  bomba: { name: 'Assalto', desc: 'Attaccanti contro difensori, una vita a testa. Esce a caso una stanza da difendere: i difensori hanno 10 secondi per andarci. Un attaccante ha il disinnescatore e deve piazzarlo lì (se viene eliminato, il disinnescatore resta a terra e un compagno deve raccoglierlo); poi i difensori hanno 20 secondi per distruggerlo.' },
};

// Modalità Assalto: tempi (secondi) e resistenza del disinnescatore
export const BOMB = { setup: 10, plant: 3, pick: 1.5, fuse: 20, hp: 160 };
export const teamMode = (mode) => mode === 'team' || mode === 'bomba';

// Vita di partenza, e rientro (Death match e zombie)
export const HUMAN_MAX = 400, ZOMBIE_MAX = 280, RESPAWN = 5, DM_TIME = 600;

// Colore del bersaglio n° 1..8
export const MARKER_COLORS = ['#ff4d5e', '#3c8dff', '#2fd98f', '#ffc940', '#b06bff', '#ff8a3d', '#35d6f0', '#ff6fc1'];
export const TEAM_COLORS = ['#ff4d5e', '#3c8dff'];
export const TEAM_NAMES = ['Rossi', 'Blu'];
export const ZOMBIE_COLOR = '#8fe14b';

export const MAX_PLAYERS = 8;

export const DEFAULT_SETTINGS = {
  mode: 'ffa',
  det: 'sagoma',
  phoneCheck: true,
  time: 300,
  ff: false,
  drops: true,
  hostPlays: true,
  roomCheck: true,
};

// Colpo in testa: danno × 1,5
export const HEAD_MULT = 1.5;

// Danno della pompa in base a quanto è grande il bersaglio nell’inquadratura
export function headDamage(wKey, dmg) {
  return WEAPONS[wKey]?.headDmg || Math.round(dmg * HEAD_MULT);
}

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
