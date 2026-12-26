import { Net } from './net.js?v=69';
import { Host, loadSavedHost, clearSavedHost } from './host.js?v=69';
import { Camera } from './camera.js?v=69';
import { Vision, NO_EYE } from './detect.js?v=69';
import { Drones } from './drones.js?v=69';
import { Arena } from './arena.js?v=69';
import { WeaponView } from './weapon.js?v=69';
import { Chi } from './chi.js?v=69';
import { Abiti, clothes, remember, pick } from './abiti.js?v=69';
import { Geo, makeKeys, seal } from './geo.js?v=69';
import { RoomSense, prepareRooms, roomOverlap } from './rooms.js?v=69';
import { Defuser } from './defuser.js?v=69';
import { sfx, buzz, haptic, hapticSurface, unlockAudio } from './audio.js?v=69';
import {
  WEAPONS, GADGETS, DROPS, MODES, MARKER_COLORS, TEAM_COLORS, TEAM_NAMES, ZOMBIE_COLOR, MAX_PLAYERS, BOMB, DM_TIME, teamMode,
  headDamage, weaponDamage, esc, uid, roomCode, fmtTime,
} from './data.js?v=69';

// gli elementi fissi si cercano una volta sola (il gioco li usa a ogni fotogramma)
const found = new Map();
const $ = s => {
  const c = found.get(s);
  if (c && c.isConnected) return c;
  const e = document.querySelector(s);
  if (e && /^#[\w-]+$/.test(s)) found.set(s, e);
  return e;
};
const setTxt = (e, t) => { if (e.textContent !== t) e.textContent = t; };
const $$ = s => [...document.querySelectorAll(s)];

const store = {
  get(k, d) { try { const v = localStorage.getItem('fotone:' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('fotone:' + k, JSON.stringify(v)); } catch (e) {} },
};

const A = {
  sw: { on: false }, // invito a scorrere per togliere le barre di Safari (iPhone)
  pid: store.get('pid', null),
  name: store.get('name', ''),
  lo: store.get('lo', { w: 'impulso', g: ['scudo', 'cura'] }),
  room: null,
  net: null,
  host: null,
  isHost: false,
  S: null,
  offset: 0,
  lastStateAt: 0,
  view: 'home',
  camMode: null,
  firing: false,
  lastShot: 0,
  lastEmpty: 0,
  ammo: 0,
  ammoW: null,
  reloadUntil: 0,
  frozenUntil: 0,
  lowWarned: false,
  shots: 0,
  shotsRound: -1,
  localCd: {},
  ads: false,
  rot: 0,
  hitPt: null,
  hitPts: {},
  dmgNums: new Map(),
  aimHeld: null,
  boardOpen: false,
  lastJoinAsk: 0,
  hb: null,
  wl: null,
  lastCount: null,
  deadKey: '',
  printSize: 1,
  roomData: {},
  roomsPub: new Set(),
  scan: null,
  plant: null,
};
if (!A.pid) { A.pid = uid(); store.set('pid', A.pid); }
if (!WEAPONS[A.lo.w]) A.lo.w = 'impulso';
A.lo.g = (A.lo.g || []).filter(g => GADGETS[g]).slice(0, 2);
window.__F = A;

const cam = new Camera($('#cam'));
const vision = new Vision(cam);
const canvas = $('#overlay');
const ctx = canvas.getContext('2d');
const fxCanvas = $('#fx');
const fctx = fxCanvas.getContext('2d');
// Le due tele sono grandi quanto lo schermo: si puliscono (e il telefono le ricopia) solo se nel
// fotogramma prima ci si è disegnato qualcosa
for (const c of [ctx, fctx]) for (const m of ['fill', 'stroke', 'fillRect', 'strokeRect', 'drawImage', 'fillText', 'strokeText']) {
  const o = c[m];
  c[m] = function (...a) { c.used = true; return o.apply(c, a); };
}
const geo = new Geo();
const gun = new WeaponView($('#gunhost'));
const roomSense = new RoomSense(cam);
const defuser = new Defuser(cam);
const dropView = new Defuser(cam, { drop: true });
A.dbg = { roomSense, defuser, dropView, vision, fire: (...a) => fire(...a) };
let drones = null;

// ---------------------------------------------------------------- utilità
function show(v) {
  const changed = A.view !== v;
  A.view = v;
  $$('.view').forEach(el => el.classList.toggle('on', el.id === 'v-' + v));
  document.body.dataset.view = v;
  if (v !== 'game') swipeOff();
  if (changed) window.scrollTo(0, 0);
  updateRot();
}

let toastT = 0;
function toast(msg, ms = 2400) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('on'), ms);
}

function modal(title, bodyHtml, buttons) {
  return new Promise(res => {
    $('#modal-title').textContent = title;
    $('#modal-body').innerHTML = bodyHtml;
    const box = $('#modal-btns');
    box.innerHTML = '';
    buttons.forEach((b, i) => {
      const el = document.createElement('button');
      el.className = 'btn' + (b.primary ? ' primary' : '');
      el.textContent = b.label;
      el.onclick = () => { $('#modal').hidden = true; res(b.value ?? i); };
      box.appendChild(el);
    });
    $('#modal').hidden = false;
  });
}

function busy(text) {
  $('#busy').hidden = !text;
  if (text) $('#busy-text').textContent = text;
}

const waitFor = (fn, ms) => new Promise(res => {
  const t0 = Date.now();
  const iv = setInterval(() => {
    if (fn()) { clearInterval(iv); res(true); }
    else if (Date.now() - t0 > ms) { clearInterval(iv); res(false); }
  }, 100);
});

const me = () => A.S?.players.find(p => p.id === A.pid);
const P = id => A.S?.players.find(p => p.id === id);
const hostNow = () => Date.now() + A.offset;
const icon = id => `<svg><use href="#i-${id}"/></svg>`;
const pts = n => `${n} ${n === 1 ? 'punto' : 'punti'}`;

function pColor(p) {
  if (!p) return '#888';
  const st = A.S?.settings;
  if (st?.mode === 'zombie' && p.zombie) return ZOMBIE_COLOR;
  if (teamMode(st?.mode)) return TEAM_COLORS[p.team];
  return MARKER_COLORS[p.mk] || '#888';
}

function canHurt(a, b) {
  if (!a || !b || a.id === b.id) return false;
  const st = A.S.settings;
  if (teamMode(st.mode) && a.team === b.team && !st.ff) return false;
  if (st.mode === 'zombie' && a.zombie === b.zombie) return false;
  return true;
}

const isActive = p => p && p.inGame && !p.dead && !p.out;

function rank(list) {
  return [...list].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || b.dmg - a.dmg);
}

function joinUrl(code) {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  const b = new URLSearchParams(location.search).get('broker');
  u.searchParams.set('r', code);
  if (b) u.searchParams.set('broker', b);
  return u.toString();
}

function setUrlRoom(code) {
  const u = new URL(location.href);
  if (code) u.searchParams.set('r', code); else u.searchParams.delete('r');
  history.replaceState(null, '', u.toString());
}

function askName(inputSel) {
  const v = ($(inputSel)?.value || '').trim().slice(0, 16);
  if (v) { A.name = v; store.set('name', v); return true; }
  toast('Scrivi prima il tuo nome');
  $(inputSel)?.focus();
  return false;
}

// ---------------------------------------------------------------- stanza
async function enterRoom(code, asHost, opts = {}) {
  await leaveRoom(true);
  A.room = code;
  chi.reset();
  clothLoad();
  A.isHost = asHost;
  document.body.classList.toggle('is-host', asHost);
  setUrlRoom(code);
  busy(asHost ? 'Creo la stanza…' : `Entro nella stanza ${code}…`);
  A.net = new Net(code, A.pid, onNet);
  A.net.onStatus = updateNetDot;
  try {
    await A.net.connect();
  } catch (e) {
    busy(false);
    A.net.close();
    A.net = null;
    A.room = null;
    setUrlRoom(null);
    await modal('Niente connessione', '<p>Non riesco a collegarmi al server di gioco. Controlla che il telefono sia connesso a Internet e riprova.</p>', [{ label: 'Ok', primary: true }]);
    show('home');
    return false;
  }
  if (asHost) {
    A.host = new Host({
      room: code, pid: A.pid, name: A.name, saved: opts.saved,
      publish: (sub, obj, retain) => A.net && A.net.pub(sub, obj, retain),
      onState: s => onState(s),
      onEvents: l => onEvents(l),
    });
    if (opts.saved) {
      const mine = A.host.P(A.pid);
      if (mine) mine.name = A.name || mine.name;
    }
    syncRooms();
  } else {
    send({ t: 'join', name: A.name, spec: !!opts.spec, manual: true });
    A.lastJoinAsk = Date.now();
    const ok = await waitFor(() => me(), 9000);
    if (!ok) {
      busy(false);
      const found = !!A.S;
      await leaveRoom(true);
      await modal(found ? 'La stanza non risponde' : 'Stanza non trovata',
        found ? '<p>La stanza esiste ma chi l’ha creata non risponde. Controlla che abbia la pagina aperta e la connessione attiva.</p>'
          : `<p>Non trovo la stanza <b>${esc(code)}</b>. Controlla il codice e che chi l’ha creata abbia ancora la pagina aperta.</p>`,
        [{ label: 'Ok', primary: true }]);
      show('join');
      return false;
    }
  }
  busy(false);
  clearInterval(A.hb);
  A.hb = setInterval(heartbeat, 2000);
  if (A.S?.phase === 'lobby') show('lobby');
  return true;
}

function heartbeat() {
  if (!A.room) return;
  const round = A.S?.round;
  send({ t: 'hb', shots: A.shotsRound === round ? A.shots : 0, round });
  if (!A.isHost && A.S && !me() && Date.now() - A.lastJoinAsk > 3000) {
    A.lastJoinAsk = Date.now();
    send({ t: 'join', name: A.name });
  }
  updateNetDot();
}

async function leaveRoom(silent) {
  clearInterval(A.hb);
  if (A.camMode) exitCamera();
  if (A.net) {
    if (!A.isHost) send({ t: 'leave' });
    if (A.isHost) {
      A.net.pub('e', { t: 'ev', list: [{ t: 'closed' }] });
      A.net.clearRetained('s');
      for (const id of A.roomsPub) A.net.clearRetained('room/' + id);
    }
    const n = A.net;
    setTimeout(() => n.close(), 300);
  }
  if (A.host) { A.host.stop(); clearSavedHost(); }
  A.net = null;
  A.host = null;
  A.isHost = false;
  A.S = null;
  A.room = null;
  A.qrFor = null;
  A.roomData = {};
  A.roomsPub = new Set();
  A.roomKey = null;
  document.body.classList.remove('is-host');
  setUrlRoom(null);
  if (!silent) show('home');
}

function send(m) {
  m.pid = A.pid;
  if (A.isHost && A.host) A.host.handle(m);
  else if (A.net) A.net.pub('c', m);
}

function onNet(sub, m) {
  if (sub === 's') {
    if (A.isHost || m.room !== A.room) return;
    if (A.S && m.created === A.S.created && m.v <= A.S.v) return;
    if (Date.now() - m.hostNow > 6 * 3600 * 1000) return;
    onState(m);
  } else if (sub === 'e') {
    if (A.isHost || !Array.isArray(m.list)) return;
    onEvents(m.list);
  } else if (sub === 'c' && (m.t === 'sig' || m.t === 'sigreq')) {
    clothNet(m);
  } else if (sub === 'c' && m.t === 'dir') {
    if (m.pid !== A.pid) dirIn(m);
  } else if (sub === 'c') {
    if (m.t === 'scan') clothNet(m);
    if (A.isHost && A.host) A.host.handle(m);
    else if (m.t === 'hit' && m.target === A.pid) hurtEarly(m);
  } else if (sub.startsWith('room/')) {
    // impronte di una stanza scansionata dall'host
    if (A.isHost || m.t !== 'room' || typeof m.id !== 'string' || !Array.isArray(m.vecs)) return;
    const vecs = m.vecs.filter(v => typeof v === 'string' && v.length < 4000).slice(0, 60);
    if (vecs.length) A.roomData[m.id] = { id: m.id, name: String(m.name || '').slice(0, 24), vecs };
  }
}

// ---------------------------------------------------------------- stanze della casa (modalità Assalto)
// Le scansioni restano su questo telefono (le fa l'host). Nello stato va solo l'elenco;
// le impronte viaggiano su un canale a parte e restano sul server finché la stanza è aperta.
const SCAN_MS = 12000, SCAN_EVERY = 400, ROOM_MAX_VECS = 40;
const myRooms = () => store.get('rooms', []).filter(r => r && r.id && Array.isArray(r.vecs));

function syncRooms(force) {
  if (!A.isHost || !A.host) return;
  const list = myRooms();
  A.roomData = {};
  for (const r of list) A.roomData[r.id] = r;
  const meta = list.map(r => ({ id: r.id, name: r.name, n: r.vecs.length }));
  const cur = A.S?.rooms || [];
  if (JSON.stringify(cur) !== JSON.stringify(meta)) send({ t: 'rooms', rooms: meta });
  if (!A.net || A.S?.settings.mode !== 'bomba') return;
  for (const r of list) {
    const key = r.id + ':' + r.vecs.length;
    if (!force && A.roomsPub.has(r.id) && A.roomsPubKey?.[r.id] === key) continue;
    A.net.pub('room/' + r.id, { t: 'room', id: r.id, name: r.name, vecs: r.vecs }, true);
    A.roomsPub.add(r.id);
    (A.roomsPubKey ||= {})[r.id] = key;
  }
}

function saveRooms(list) {
  store.set('rooms', list);
  syncRooms();
}

function deleteRoom(id) {
  saveRooms(myRooms().filter(r => r.id !== id));
  if (A.net && A.roomsPub.has(id)) { A.net.clearRetained('room/' + id); A.roomsPub.delete(id); }
}

async function startScan(addTo) {
  let name;
  const list = myRooms();
  if (addTo) {
    const r = list.find(x => x.id === addTo);
    if (!r) return;
    name = r.name;
  } else {
    if (list.length >= 12) { toast('Massimo 12 stanze'); return; }
    const ok = await modal('Nuova stanza', `<p>Come si chiama la stanza che vuoi scansionare?</p>
      <input id="room-name" maxlength="20" placeholder="Es. Cucina, Salotto, Camera di Luca" autocomplete="off">`,
      [{ label: 'Annulla', value: 0 }, { label: 'Avanti', primary: true, value: 1 }]);
    name = ($('#room-name')?.value || '').trim().slice(0, 20);
    if (!ok) return;
    if (!name) { toast('Scrivi il nome della stanza'); return; }
    if (list.some(r => r.name.toLowerCase() === name.toLowerCase())) { toast('C’è già una stanza con questo nome'); return; }
  }
  askMotion();
  A.scan = { name, addTo: addTo || null, vecs: [], state: 'load', t0: 0, last: 0 };
  renderScan();
  await enterCamera('scan');
  const ok = await roomSense.load();
  if (!A.scan || A.camMode !== 'scan') return;
  A.scan.state = ok ? 'ready' : 'failed';
  renderScan();
}

function renderScan() {
  const sc = A.scan;
  if (!sc) return;
  const left = sc.state === 'run' ? Math.max(0, Math.ceil((SCAN_MS - (performance.now() - sc.t0)) / 1000)) : 0;
  const key = sc.state + left;
  if (A._scanKey === key) return;
  A._scanKey = key;
  let txt, btn = '';
  if (sc.state === 'load') txt = 'Preparo il riconoscimento delle stanze…';
  else if (sc.state === 'failed') txt = 'Non riesco a caricare il riconoscimento delle stanze. Controlla la connessione a Internet e riprova.';
  else if (sc.state === 'ready') {
    txt = `<b>${esc(sc.name)}</b>${sc.addTo ? ' · aggiungo altre inquadrature' : ''}<br>Quando premi Inizia, cammina piano per la stanza tenendo il telefono all’altezza del petto: inquadra tutte le pareti, i mobili e le porte, da più punti. Dura ${SCAN_MS / 1000} secondi.`;
    btn = '<button class="btn primary" data-act="scan-go">Inizia</button>';
  } else txt = `<b>${esc(sc.name)}</b><br>Continua a girare per la stanza… ${left}`;
  $('#scan-text').innerHTML = txt;
  $('#scan-go').innerHTML = btn;
}

function scanStep(now) {
  const sc = A.scan;
  if (!sc || sc.state !== 'run') return;
  const p = Math.min(1, (now - sc.t0) / SCAN_MS);
  $('#scan-bar').style.width = (p * 100).toFixed(1) + '%';
  if (now - sc.last >= SCAN_EVERY) {
    sc.last = now;
    const v = roomSense.capture();
    if (v) { sc.vecs.push(v); sfx.tick(false); }
  }
  renderScan();
  if (p >= 1) finishScan();
}

// tiene al massimo n impronte, prese in modo uniforme
function thin(vecs, n) {
  if (vecs.length <= n) return vecs;
  const out = [];
  for (let i = 0; i < n; i++) out.push(vecs[Math.floor((i * vecs.length) / n)]);
  return out;
}

async function finishScan() {
  const sc = A.scan;
  A.scan = null;
  exitCamera();
  show('lobby');
  renderLobby();
  if (sc.vecs.length < 8) {
    modal('Scansione non riuscita', '<p>La fotocamera non ha visto abbastanza. Riprova con più luce.</p>', [{ label: 'Ok', primary: true }]);
    return;
  }
  const list = myRooms();
  let room;
  if (sc.addTo) {
    room = list.find(r => r.id === sc.addTo);
    if (!room) return;
    // le nuove inquadrature valgono quanto le vecchie
    room.vecs = [...thin(room.vecs, ROOM_MAX_VECS / 2), ...thin(sc.vecs, ROOM_MAX_VECS / 2)];
  } else {
    room = { id: uid().slice(0, 8), name: sc.name, vecs: thin(sc.vecs, ROOM_MAX_VECS) };
    list.push(room);
  }
  saveRooms(list);
  sfx.hitConfirm();
  // avvisa se somiglia troppo a un'altra stanza
  const prep = prepareRooms(list);
  const me0 = prep.find(r => r.id === room.id);
  let worst = null;
  for (const o of prep) {
    if (o.id === room.id) continue;
    const rel = Math.max(roomOverlap(me0, o), roomOverlap(o, me0)) / Math.max(0.05, Math.min(me0.within, o.within));
    if (!worst || rel > worst.rel) worst = { name: o.name, rel };
  }
  renderLobby();
  if (worst && worst.rel > 0.92) {
    modal('Stanze simili', `<p><b>${esc(room.name)}</b> somiglia molto a <b>${esc(worst.name)}</b>: il gioco potrebbe confonderle.</p><p>Prova con “Prova la mira”: in alto vedi in che stanza ti trova. Se sbaglia, tocca “Migliora” e inquadra le cose che le distinguono.</p>`, [{ label: 'Ok', primary: true }]);
  } else toast(`Stanza “${room.name}” salvata`);
}

// Il riconoscimento della stanza in partita (e nella prova)
function roomTick(now) {
  const s = A.S;
  if (!s || s.settings.mode !== 'bomba' || !(s.rooms || []).length) return;
  if (!A.roomCheckAt || now - A.roomCheckAt > 1000) {
    A.roomCheckAt = now;
    if (A.isHost) for (const r of myRooms()) A.roomData[r.id] = r;
    const list = s.rooms.map(r => A.roomData[r.id]).filter(Boolean);
    const key = list.map(r => r.id + ':' + r.vecs.length).join(',');
    if (A.roomKey !== key) { A.roomKey = key; roomSense.setRooms(list); }
    if (roomSense.state === 'off') roomSense.load();
  }
  roomSense.step(now);
}

// si può controllare la stanza? (se no, si gioca sulla fiducia)
function roomCheckable(id) {
  const st = A.S?.settings;
  return !!(st && st.roomCheck !== false && roomSense.state !== 'failed' && roomSense.has(id));
}
function inRoom(id) {
  return !roomCheckable(id) || roomSense.isIn(id);
}
const roomName = id => (A.S?.rooms || []).find(r => r.id === id)?.name || '?';

function updateNetDot() {
  const d = $('#net-dot');
  if (!d) return;
  const ok = A.net && A.net.connected;
  const stale = !A.isHost && A.S && Date.now() - A.lastStateAt > 10000;
  d.className = 'net-dot ' + (!ok ? 'bad' : stale ? '' : 'ok');
  d.title = !ok ? 'Connessione persa' : stale ? 'L’host non risponde' : 'Connesso';
}

// ---------------------------------------------------------------- stato
function onState(s) {
  const prev = A.S;
  A.S = s;
  A.lastStateAt = Date.now();
  A.offset = A.isHost ? 0 : s.hostNow - Date.now();
  vision.setPlayers(s.players, A.pid);
  const ph = s.phase;

  if (ph === 'lobby') {
    if (A.camMode === 'game') exitCamera();
    if (!A.camMode && A.view !== 'print') show('lobby');
    renderLobby();
  } else if (ph === 'countdown' || ph === 'play') {
    if (A.camMode !== 'game') enterGame();
  } else if (ph === 'end') {
    const key = s.round + ':' + s.endedAt;
    if (A.endKey !== key) {
      A.endKey = key;
      finishGame(!!prev && prev.phase === 'play');
    } else if (A.view === 'end') renderEnd(false);
  }
  if (A.boardOpen) renderBoard();
}

// Prova con "Hitbox" acceso: perché il colpo non è entrato
const XRAY_WHY = {
  noperson: 'Nessuna persona trovata in quel punto',
  noshape: 'Persona trovata ma sagoma non calcolata',
  outside: 'Fuori dalla sagoma',
  covered: 'Coperto: lì c’è un oggetto, non il corpo',
  timeout: 'Calcolo troppo lento: non deciso',
  loading: 'Riconoscimento non ancora pronto',
  nocam: 'Fotocamera non pronta',
};
const XRAY_COL = [null, [255, 77, 94], [255, 150, 60], [51, 225, 120], [255, 220, 64], [80, 165, 255], [170, 215, 255]];

const NOHIT = {
  nobody: 'Non è un giocatore',
  cloth: 'Non vedo i vestiti',
  dead: 'È già eliminato',
  ally: 'È un alleato!',
  mypos: 'Aspetto la tua posizione GPS…',
  compass: 'Bussola non disponibile',
};

function onEvents(list) {
  const m = me();
  for (const e of list) {
    const by = P(e.by), to = P(e.to);
    switch (e.t) {
      case 'hit':
        if (e.to === A.pid) { A.plant = null; if (!hurtSeen(e.by)) hurt(e.dmg, !!e.head); }
        if (e.by === A.pid) {
          // già mostrato subito allo sparo: qui si corregge solo il numero, se diverso
          if (optimDone(e)) break;
          sfx.hitConfirm(!!e.head);
          if (!(performance.now() - (A.hitBuzzAt || 0) < 600)) hitHaptic(!!e.head);
          const hp = A.hitPts[e.to] || A.hitPts['?'];
          const pt = hp && performance.now() - hp.at < 2000 ? hp : null;
          showDmg(e.to, e.dmg, pt, !!e.head);
          hitAnim(e.head ? 'head' : 'hit', pt);
        }
        break;
      case 'nohit':
        if (e.to === A.pid) noHit(e.why);
        break;
      case 'blocked':
        if (e.by === A.pid) { optimUndo(e.to); popMsg('Ha lo scudo!', '#9cc8ff'); }
        if (e.to === A.pid) sfx.blocked();
        break;
      case 'kill':
        addFeed(`<b style="color:${pColor(by)}">${esc(by?.name)}</b>${icon('teschio')}<b style="color:${pColor(to)}">${esc(to?.name)}</b>${e.out ? ' <span class="muted">fuori</span>' : ''}`, e.by === A.pid || e.to === A.pid);
        if (e.by === A.pid) { sfx.kill(); hitAnim('kill'); popMsg(`Eliminato ${to?.name || ''}!`, '#fff'); haptic('kill'); }
        if (e.to === A.pid) { sfx.die(); haptic('die'); }
        break;
      case 'infect':
        addFeed(`<b style="color:${ZOMBIE_COLOR}">${esc(to?.name)}</b> è diventato zombie`, e.to === A.pid);
        if (e.to === A.pid) { A.infected = true; setTimeout(() => sfx.infect(), 500); }
        break;
      case 'gad':
        if (e.g === 'flash') {
          addFeed(`<b>${esc(by?.name)}</b> ha usato Accecante`, e.by === A.pid);
          if (A.camMode === 'game' && m && m.inGame && e.by !== A.pid && canHurt(by, m)) doFlash();
        }
        if (e.by === A.pid && e.g === 'scudo') sfx.shield();
        break;
      case 'drop':
        if (A.camMode === 'game') { sfx.drop(); buzz([30, 30, 30]); }
        break;
      case 'dropTaken':
        addFeed(`<b>${esc(by?.name)}</b> ha preso la cassa: ${esc(DROPS[e.kind] || '')}`, e.by === A.pid);
        if (e.by === A.pid) { sfx.gadget(); popMsg(DROPS[e.kind] || 'Preso!', '#ffc940'); }
        break;
      case 'respawn':
        if (e.who === A.pid) { A.infected = false; sfx.beep(true); popMsg(me()?.zombie ? 'Ora sei uno zombie!' : 'Di nuovo in gioco!', me()?.zombie ? ZOMBIE_COLOR : '#33e1c1'); }
        break;
      case 'go':
        if (A.camMode === 'game') sfx.beep(true);
        if (A.camMode === 'game' && A.S?.bomb?.carrier === A.pid) setTimeout(() => popMsg('Hai tu il disinnescatore!', '#ffc940'), 900);
        break;
      case 'attack':
        if (A.camMode === 'game') {
          sfx.beep(true);
          buzz([60, 40, 60]);
          const r = bombRole();
          popMsg(r === 'def' ? 'Arrivano gli attaccanti!' : r === 'att' ? 'All’attacco!' : 'Si parte!', '#fff');
        }
        break;
      case 'planted':
        addFeed(`<b style="color:${pColor(by)}">${esc(by?.name)}</b> ha piazzato il disinnescatore`, e.by === A.pid);
        if (A.camMode === 'game') {
          sfx.arm();
          buzz([100, 60, 100, 60, 100]);
          popMsg(bombRole() === 'def' ? 'Disinnescatore piazzato: distruggetelo!' : 'Disinnescatore piazzato!', '#ff4d5e');
        }
        break;
      case 'dhit':
        if (e.by === A.pid) popMsg(e.hp > 0 ? `Disinnescatore ${Math.round((e.hp / (A.S?.bomb?.max || BOMB.hp)) * 100)}%` : 'Distrutto!', '#ffc940');
        break;
      case 'carrier':
        addFeed(`<b style="color:${pColor(to)}">${esc(to?.name)}</b> ${e.pick ? 'ha raccolto' : 'ha'} il disinnescatore`, e.to === A.pid);
        if (e.to === A.pid && A.camMode === 'game') { popMsg(e.pick ? 'Hai raccolto il disinnescatore!' : 'Ora hai tu il disinnescatore!', '#ffc940'); buzz([50, 50, 50]); sfx.gadget(); }
        break;
      case 'bombDrop':
        addFeed(`<b style="color:${pColor(by)}">${esc(by?.name)}</b> ha perso il disinnescatore${e.room ? ' in ' + esc(roomName(e.room)) : ''}`, e.by === A.pid);
        if (A.camMode === 'game' && bombRole() === 'att' && isActive(me())) {
          sfx.tick(true);
          buzz([80, 60, 80]);
          popMsg(e.room ? `Disinnescatore a terra in ${roomName(e.room)}!` : 'Disinnescatore a terra: raccoglietelo!', '#ffc940');
        }
        break;
      case 'closed':
        if (!A.isHost && A.room) {
          leaveRoom(true).then(() => { show('home'); modal('Stanza chiusa', '<p>Chi aveva creato la partita ha chiuso la stanza.</p>', [{ label: 'Ok', primary: true }]); });
        }
        break;
      case 'unknown':
        if (e.who === A.pid && !A.isHost) { A.lastJoinAsk = Date.now(); send({ t: 'join', name: A.name }); }
        break;
      case 'kicked':
        if (e.who === A.pid && !A.isHost && A.room) {
          leaveRoom(true).then(() => { show('home'); modal('Sei fuori dalla stanza', '<p>Chi ha creato la partita ti ha tolto dalla stanza. Se è stato un errore, rientra con il codice.</p>', [{ label: 'Ok', primary: true }]); });
        }
        break;
    }
  }
}

// ---------------------------------------------------------------- sala d'attesa
function renderLobby() {
  const s = A.S;
  if (!s) return;
  const m = me();
  const st = s.settings;
  $('#room-code').textContent = s.room;
  if (A.qrFor !== s.room) {
    A.qrFor = s.room;
    try {
      const qr = qrcode(0, 'M');
      qr.addData(joinUrl(s.room));
      qr.make();
      $('#qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    } catch (e) { $('#qr').textContent = ''; }
  }
  updateNetDot();

  const playing = s.players.filter(p => !p.spec);
  $('#pl-count').textContent = `${playing.length}/${MAX_PLAYERS}`;
  $('#players').innerHTML = s.players.map(p => {
    const isMe = p.id === A.pid;
    const isHostP = p.id === s.hostPid;
    let badge;
    if (p.spec) badge = `<span class="badge empty">${icon('board')}</span>`;
    else if (st.det === 'sagoma') badge = `<span class="badge" style="--c:${teamMode(st.mode) ? TEAM_COLORS[p.team] : '#33e1c1'}">${esc((p.name || '?').slice(0, 1).toUpperCase())}</span>`;
    else if (st.det === 'gps') badge = p.gps ? `<span class="badge" style="--c:${p.gps <= 20 ? '#33e1c1' : '#ffc940'}" title="GPS ±${p.gps} m">${icon('gps')}</span>` : `<span class="badge empty">${icon('gps')}</span>`;
    else badge = `<span class="badge" style="--c:${MARKER_COLORS[p.mk]}">${p.mk + 1}</span>`;
    const tags = [isMe ? 'tu' : '', isHostP ? 'host' : '', p.spec ? 'arbitro' : WEAPONS[p.lo.w]?.name].filter(Boolean).join(' · ');
    const team = teamMode(st.mode) && !p.spec ? `<span class="pill t${p.team}">${TEAM_NAMES[p.team]}</span>` : '';
    const ready = p.spec ? '' : isHostP ? '' : p.ready ? '<span class="pill ok">Pronto</span>' : '<span class="pill">In attesa</span>';
    const off = !p.on ? '<span class="pill warn">Offline</span>' : '';
    const kick = A.isHost && !isMe ? `<button class="icon-btn kick" data-act="kick" data-who="${esc(p.id)}" aria-label="Togli ${esc(p.name)}">${icon('x')}</button>` : '';
    // la scansione dei vestiti la fa un altro: ognuno inquadra i compagni
    const sc = st.det !== 'sagoma' || p.spec ? '' : isMe ? (p.sc ? '<span class="pill ok">Vestiti ✓</span>' : '<span class="pill warn">Vestiti ✗</span>')
      : `<button class="btn scanb${p.sc ? '' : ' primary'}" data-act="cloth-scan" data-who="${esc(p.id)}">${p.sc ? 'Vestiti ✓' : 'Scansiona'}</button>`;
    return `<li class="pl${isMe ? ' me' : ''}${p.on ? '' : ' off'}">${badge}<span class="nm">${esc(p.name)}<small>${esc(tags)}</small></span>${team}${sc}${off || ready}${kick}</li>`;
  }).join('');

  renderMySetup();
  vision.preload(st.det);
  if (A.isHost) {
    if (st.mode === 'bomba') syncRooms();
    renderHostSettings();
  }

  // pulsante principale
  const btn = $('#btn-main');
  const others = playing.filter(p => p.id !== s.hostPid && p.on);
  const readyN = others.filter(p => p.ready).length;
  if (A.isHost) {
    btn.textContent = 'Avvia la partita';
    btn.disabled = !playing.some(p => p.on);
    btn.classList.add('primary');
    $('#lobby-status').textContent = playing.length < 2
      ? 'Aspetta che entrino gli altri (puoi anche provare da solo).'
      : `${playing.length} giocatori · ${readyN} su ${others.length} pronti`;
  } else if (m && m.spec) {
    btn.textContent = 'Aspettiamo l’inizio…';
    btn.disabled = true;
    $('#lobby-status').textContent = 'Sei l’arbitro: durante la partita vedrai la classifica in diretta.';
  } else {
    btn.disabled = !m;
    btn.textContent = m && m.ready ? 'Pronto! (tocca per annullare)' : 'Sono pronto';
    btn.classList.toggle('primary', !(m && m.ready));
    const h = P(s.hostPid);
    $('#lobby-status').textContent = `Quando tutti sono pronti, ${h ? h.name : 'l’host'} avvia la partita.`;
  }
}

function renderMySetup() {
  const s = A.S;
  const m = me();
  const box = $('#my-setup');
  if (!m) { box.innerHTML = '<p class="muted">Mi sto collegando…</p>'; return; }
  const st = s.settings;
  if (m.spec) {
    box.innerHTML = `<h3>Fai l’arbitro</h3><p class="muted">Non giochi: vedrai la classifica, la vita di tutti e chi elimina chi.</p>
      ${A.isHost ? '' : '<button class="btn" data-act="spec" data-val="0">Voglio giocare anch’io</button>'}`;
    return;
  }
  let h = '<h3>Il tuo equipaggiamento</h3>';
  if (teamMode(st.mode)) {
    h += `<h4>Squadra</h4><div class="seg teams">${TEAM_NAMES.map((n, i) => `<button data-act="team" data-team="${i}" class="${m.team === i ? 'on' : ''}">${n}</button>`).join('')}</div>`;
    if (st.mode === 'bomba') {
      const d = (s.round + 1) % 2;
      h += `<p class="hint">Nella prossima partita difendono i <b style="color:${TEAM_COLORS[d]}">${TEAM_NAMES[d]}</b> e attaccano i <b style="color:${TEAM_COLORS[1 - d]}">${TEAM_NAMES[1 - d]}</b>: a ogni partita si scambiano. ${s.rooms && s.rooms.length ? `Stanze in gioco: ${esc(s.rooms.map(r => r.name).join(', '))}.` : 'L’host deve ancora scansionare le stanze.'}</p>`;
    }
  }
  if (st.det === 'sagoma') {
    h += `<h4>Come ti riconoscono</h4><p class="hint">Dai vestiti: un compagno tocca Scansiona accanto al tuo nome e ti inquadra, davanti e di spalle. Chi non è scansionato non conta come giocatore. In testa il colpo fa più danno.</p>`;
  } else if (st.det === 'marker') {
    const taken = new Set(s.players.filter(p => p.id !== m.id).map(p => p.mk));
    h += `<h4>Il tuo bersaglio</h4><div class="nums">${MARKER_COLORS.map((c, i) => `<button style="--c:${c}" data-act="mk" data-mk="${i}" class="${m.mk === i ? 'on' : ''}" ${taken.has(i) ? 'disabled' : ''} aria-label="Bersaglio ${i + 1}">${i + 1}</button>`).join('')}</div>
      <p class="hint">Attacca sul petto e sulla schiena il foglio con il numero ${m.mk + 1}. <button class="btn sm" data-act="print">${icon('print')}Stampa i bersagli</button></p>`;
  } else if (st.det === 'gps') {
    h += `<h4>Posizione e bussola</h4><div id="gps-st" class="gps-st">${gpsStatusHtml()}</div>
      <p class="hint">I colpi contano solo sulle persone che hanno il telefono in partita in quella direzione: chi non gioca non prende danni. Funziona all’aperto (al chiuso il GPS non è preciso).</p>`;
  }
  h += `<h4>Arma</h4><div class="picks">${Object.entries(WEAPONS).map(([k, w]) => `
    <button class="pick${A.lo.w === k ? ' on' : ''}" data-act="weapon" data-w="${k}">
      <b>${w.name}</b><span>${w.desc}</span>
      <span class="stats-mini">Danno<i style="--w:${Math.round(Math.sqrt(w.dmg / 200) * 100)}%"></i>Velocità<i style="--w:${Math.min(100, Math.round(Math.sqrt(105 / w.rate) * 100))}%"></i>Colpi<i style="--w:${Math.round((w.mag / 50) * 100)}%"></i></span>
    </button>`).join('')}</div>`;
  h += `<h4>Gadget: scegline 2</h4><div class="gad-picks">${Object.entries(GADGETS).map(([k, g]) => `
    <button class="gad-pick${A.lo.g.includes(k) ? ' on' : ''}" data-act="gadget" data-g="${k}">${icon(k)}<span><b>${g.name}</b><span>${g.desc}</span></span></button>`).join('')}</div>`;
  h += `<h4>Prima di iniziare</h4><button class="btn" data-act="practice">${icon('mira')}Prova la mira</button>`;
  if (!A.isHost) h += ` <button class="btn" data-act="spec" data-val="1">Faccio l’arbitro</button>`;
  box.innerHTML = h;
}

function seg(key, opts, cur, disabled = []) {
  return `<div class="seg">${opts.map(([v, l]) => `<button data-set="${key}" data-val="${v}" class="${String(cur) === String(v) ? 'on' : ''}" ${disabled.includes(v) ? 'disabled' : ''}>${l}</button>`).join('')}</div>`;
}

function renderHostSettings() {
  const st = A.S.settings;
  const z = st.mode === 'zombie';
  const bomba = st.mode === 'bomba';
  let h = '<h3>Impostazioni della partita</h3>';
  h += `<h4>Modalità</h4>${seg('mode', Object.entries(MODES).map(([k, m]) => [k, m.name]), st.mode)}<p class="mode-desc">${MODES[st.mode].desc}</p>`;
  if (bomba) h += roomsHtml();
  // niente più bersagli stampati o magliette: si riconosce la sagoma
  if (st.det !== 'sagoma' && !A._detFix) { A._detFix = true; setSetting('det', 'sagoma'); }
  if (st.mode === 'dm') h += '<h4>Durata</h4><p class="hint">10 minuti, rientro dopo 5 secondi.</p>';
  else h += `<h4>${bomba ? 'Tempo per piazzare il disinnescatore' : 'Durata'}</h4>${seg('time', [[180, '3 min'], [300, '5 min'], [600, '10 min'], [0, 'Senza limite']], st.time, z || bomba ? [0] : [])}`;
  const tg = (key, label, sub, on) => `<label class="toggle-row"><span>${label}<small>${sub}</small></span><input type="checkbox" class="sw" data-tog="${key}" ${on ? 'checked' : ''}></label>`;
  h += '<h4>Extra</h4>';
  if (bomba) h += tg('roomCheck', 'Controllo della stanza', 'Il disinnescatore si piazza (e si vede) solo nella stanza giusta. Spento: vale la parola dei giocatori', st.roomCheck !== false);
  if (teamMode(st.mode)) h += tg('ff', 'Fuoco amico', 'Si possono colpire i compagni', st.ff);
  h += tg('drops', 'Casse di rifornimento', 'Ogni tanto arriva un bonus: lo prende chi tocca per primo', st.drops);
  h += tg('hostPlays', 'Gioco anch’io', 'Se lo spegni, questo telefono fa da arbitro e mostra la classifica', st.hostPlays);
  if ((z || bomba) && st.time === 0) h += `<p class="warnbox">In modalità ${bomba ? 'Assalto' : 'zombie'} serve un limite di tempo.</p>`;
  $('#host-settings').innerHTML = h;
}

function roomsHtml() {
  const list = myRooms();
  let h = '<h4>Stanze della casa</h4>';
  if (list.length) {
    h += `<ul class="rooms">${list.map(r => `<li><span class="nm">${esc(r.name)}<small>${r.vecs.length} inquadrature</small></span>
      <button class="btn sm" data-act="room-add" data-id="${esc(r.id)}">Migliora</button>
      <button class="icon-btn kick" data-act="room-del" data-id="${esc(r.id)}" aria-label="Elimina ${esc(r.name)}">${icon('x')}</button></li>`).join('')}</ul>`;
  } else h += '<p class="hint">Nessuna stanza ancora.</p>';
  h += `<button class="btn${list.length < 2 ? ' primary' : ''}" data-act="room-scan">${icon('mira')}Scansiona una stanza</button>`;
  h += `<p class="hint">Scansiona tutte le stanze dove giocate (almeno 2: anche corridoio e ingresso), così il gioco capisce dove sei. La stanza da difendere esce a caso tra queste. Con “Prova la mira” vedi in alto in che stanza ti trova.</p>`;
  return h;
}

function setSetting(key, val) {
  const n = {};
  n[key] = val;
  if (key === 'mode' && (val === 'zombie' || val === 'bomba') && A.S.settings.time === 0) n.time = 300;
  send({ t: 'settings', settings: n });
}

function saveLoadout() {
  store.set('lo', A.lo);
  send({ t: 'set', lo: A.lo });
}

async function mainButton() {
  const s = A.S;
  if (!s) return;
  const m = me();
  if (A.isHost) {
    const ps = s.players.filter(p => !p.spec && p.on);
    const notReady = ps.filter(p => p.id !== s.hostPid && !p.ready);
    const noSc = s.settings.det === 'sagoma' && ps.length > 1 ? ps.filter(p => !p.sc) : [];
    const noGps = s.settings.det === 'gps' ? ps.filter(p => !p.gps) : [];
    if (s.settings.mode === 'bomba' && myRooms().length < 2) {
      await modal('Servono le stanze', '<p>Per giocare ad Assalto scansiona prima almeno 2 stanze della casa: le trovi qui sotto, in “Stanze della casa”.</p>', [{ label: 'Ok', primary: true }]);
      return;
    }
    if (noSc.length) {
      const r = await modal('Vestiti da scansionare', `<p>${esc(nameList(noSc))}: vestiti non ancora scansionati. Finché manca qualcuno, un colpo su un estraneo può contare come colpo su di lui.</p>`, [{ label: 'Aspetto', value: 0 }, { label: 'Avvia lo stesso', primary: true, value: 1 }]);
      if (!r) return;
    }
    if (noGps.length) {
      const r = await modal('Posizione mancante', `<p>Non ho ancora la posizione GPS di ${esc(noGps.map(p => p.name).join(', '))}: finché non arriva nessuno potrà colpirlo. Controllate di aver dato il permesso alla posizione e di essere all’aperto.</p>`, [{ label: 'Aspetto', value: 0 }, { label: 'Avvia lo stesso', primary: true, value: 1 }]);
      if (!r) return;
    } else if (notReady.length) {
      const r = await modal('Non tutti sono pronti', `<p>${esc(nameList(notReady))} ${notReady.length > 1 ? 'non hanno ancora detto di essere pronti' : 'non ha ancora detto di essere pronto'}.</p>`, [{ label: 'Aspetto', value: 0 }, { label: 'Avvia lo stesso', primary: true, value: 1 }]);
      if (!r) return;
    }
    unlockAudio();
    if (s.settings.mode === 'bomba') syncRooms(true);
    send({ t: 'start' });
  } else if (m && !m.spec) {
    unlockAudio();
    send({ t: 'set', ready: !m.ready, lo: A.lo });
    if (!m.ready) cam.start();
  }
}

// ---------------------------------------------------------------- fotocamera e partita
function curWeapon() {
  if (A.camMode === 'game') return me()?.lo.w || 'impulso';
  return A.test || A.camMode === 'arena' ? A.testW || 'impulso' : A.lo.w;
}
function curGadgets() {
  if (A.camMode === 'game') return me()?.lo.g || [];
  return A.lo.g;
}

async function enterCamera(mode) {
  A.camMode = mode;
  show('game');
  const g = $('#v-game');
  g.className = 'view on mode-' + mode;
  A.firing = false;
  A.frozenUntil = 0;
  A.localCd = {};
  A.ammoW = null;
  A.aimHeld = null;
  A.hitPts = {};
  A.camEpoch = (A.camEpoch || 0) + 1;
  A.camAt = performance.now();
  A.camOk = false;
  A.xray = null;
  A.xs = { n: 0, hit: 0, ms: 0 };
  for (const id of ['#btn-xray', '#btn-info', '#btn-assist']) $(id).hidden = mode !== 'practice' && mode !== 'arena';
  $('#btn-tgun').hidden = !A.test && mode !== 'arena';
  $('#btn-tgun').textContent = WEAPONS[curWeapon()].name;
  $('#btn-xray').classList.toggle('on', !!A.xrayOn);
  $('#btn-xray').setAttribute('aria-pressed', String(!!A.xrayOn));
  gameTip();
  A.dmgNums.forEach(d => d.el.remove());
  A.dmgNums.clear();
  $('#vignette').className = '';
  setAds(false);
  A.boardOpen = false;
  A.deadKey = '';
  A.lastCount = null;
  A.infected = false;
  A._lv = A._ch = A._drop = A._sc = null;
  $('#board').classList.remove('on');
  $('#dead').classList.remove('on');
  $('#countdown').classList.remove('on');
  $('#scan').classList.toggle('on', mode === 'scan' || mode === 'abiti');
  $('#scan-bar').style.width = '0%';
  A._scanKey = null;
  g.classList.toggle('calibrating', mode === 'scan' || mode === 'abiti');
  A.plant = null;
  A._bomb = null;
  A.boomSec = null;
  roomSense.reset();
  defuser.hide();
  dropView.hide();
  $('#feed').innerHTML = '';
  $('#chips').innerHTML = '';
  $('#drop').classList.remove('on');
  $('#btn-board').style.display = mode === 'game' ? '' : 'none';
  syncWeapon();
  gun.setVisible(mode !== 'scan' && mode !== 'abiti');
  renderGads();
  wake(true);
  startLoop();
  const spectator = mode === 'game' && !isActiveParticipant();
  if (spectator) {
    g.classList.add('spectate');
    openBoard(true);
    return;
  }
  if (mode === 'arena') cam.virtual(arena.cv);
  const ok = await cam.start();
  g.classList.toggle('no-cam', !ok);
  if (!ok && mode !== 'solo') {
    $('#dead').innerHTML = `<div class="box"><h2>Fotocamera</h2><p>${esc(cam.error || 'Fotocamera non disponibile.')}</p></div>`;
    $('#dead').classList.add('on');
  }
  if (mode === 'game') vision.setMode(A.S.settings.det);
  if (mode === 'practice') vision.setMode(A.S?.settings.det || 'sagoma');
  if (mode === 'arena' || mode === 'abiti') vision.setMode('sagoma');
}

// "Gabri", "Gabri e Sofia", "Gabri, Sofia e Luca"
function nameList(list) {
  const n = list.map(p => p.name);
  return n.length > 1 ? n.slice(0, -1).join(', ') + ' e ' + n[n.length - 1] : n.join('');
}

function isActiveParticipant() {
  const m = me();
  return !!(m && m.inGame);
}

function exitCamera() {
  A.camMode = null;
  A.scan = null;
  A.cl = null;
  vision.slow = false;
  A.slowN = 0;
  A.plant = null;
  defuser.hide();
  dropView.hide();
  A.firing = false;
  setAds(false);
  stopLoop();
  cam.stop();
  if (drones) { drones.stop(); drones = null; }
  if (arena) { arena.stop(); arena = null; }
  wake(false);
  $('#v-game').className = 'view';
}

function enterGame() {
  A.shots = 0;
  A.shotsRound = A.S.round;
  enterCamera('game');
}

function finishGame(fromPlay) {
  const wasGame = A.camMode === 'game';
  if (wasGame && fromPlay !== false) {
    $('#countdown').innerHTML = '<span style="font-size:18vmin">Fine!</span>';
    $('#countdown').classList.add('on');
    setTimeout(() => {
      if (A.S?.phase !== 'end') return;
      exitCamera();
      show('end');
      renderEnd(true);
    }, 1600);
  } else {
    if (A.camMode) exitCamera();
    show('end');
    renderEnd(false);
  }
  heartbeat();
}

let rafId = 0;
let lastT = 0;
function startLoop() {
  cancelAnimationFrame(rafId);
  lastT = performance.now();
  rafId = requestAnimationFrame(loop);
}
function stopLoop() {
  cancelAnimationFrame(rafId);
  rafId = 0;
}

function loop(t) {
  if (!A.camMode) return;
  rafId = requestAnimationFrame(loop);
  checkViewport();
  const dt = Math.min(0.05, (t - lastT) / 1000);
  if (DEBUG) debugFps(t);
  lastT = t;
  const W = canvas.clientWidth, H = canvas.clientHeight;
  const dpr = Math.min(vision.slow ? 1 : ANDROID ? 1 : 1.5, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (ctx.used) { ctx.used = false; ctx.clearRect(0, 0, W, H); }
  if (fxCanvas.width !== canvas.width || fxCanvas.height !== canvas.height) {
    fxCanvas.width = canvas.width;
    fxCanvas.height = canvas.height;
  }
  fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (fctx.used) { fctx.used = false; fctx.clearRect(0, 0, W, H); }
  const now = performance.now();
  // fotogrammi al secondo per la riga Info, aggiornati una volta ogni 2 secondi
  A.fpsN = (A.fpsN || 0) + 1;
  if (now - (A.fpsAt || 0) > 2000) { A.fps = A.fpsAt ? A.fpsN * 1000 / (now - A.fpsAt) : 0; A.fpsN = 0; A.fpsAt = now;
    // telefono che non sta dietro (due misure di fila): effetti più leggeri, fino all'uscita
    A.slowN = A.fps && A.fps < 27 && !vision.loading && !document.hidden ? (A.slowN || 0) + 1 : 0;
    if (A.slowN >= 2) vision.slow = true; }
  // l'arena si disegna prima di tutto: il riconoscimento guarda il fotogramma di adesso
  if (A.camMode === 'arena' && arena && arena.im) {
    if (!vision.loading) arena.go();
    arena.frame(dt);
    if (arena.running) arena.arrows(ctx, W, H, now);
  }
  drawXray(now);
  optimStep(now);
  swipeStep(now);
  syncWeapon();
  const w = WEAPONS[curWeapon()];
  if (A.reloadUntil && now >= A.reloadUntil) {
    A.reloadUntil = 0;
    A.ammo = w.mag;
    A.lowWarned = false;
    if (A.aimHeld != null) setAds(true);
  }

  if (cam.ready) A.camOk = true;
  else if (A.camOk && !cam.starting && now - camTry > 3000 && document.visibilityState === 'visible') camBack();
  if (A.camMode === 'solo') {
    if (drones) drones.frame(dt, ctx, W, H);
  } else if (A.camMode === 'scan') {
    if (cam.ready) scanStep(now);
  } else if (cam.ready && !$('#v-game').classList.contains('spectate')) {
    vision.step();
    roomTick(now);
    clothTick(now);
    if (A.camMode === 'abiti') clothStep(now);
  }
  if (A.camMode === 'game') bombFrame(now, W, H);
  A.inLoop = true;
  if (A.firing && w.auto) fire();
  A.inLoop = false;
  const g = $('#v-game');
  gun.setVisible(A.camMode !== 'scan' && A.camMode !== 'abiti' && !g.classList.contains('spectate') && !g.classList.contains('dead'));
  gun.update(now, W, H, dt);
  // dietro all'arma: traccianti, punto d'arrivo e fiammata; davanti: i bossoli
  gun.drawFx(ctx, dt, false);
  gun.drawFlash(ctx, dt);
  gun.drawFx(fctx, dt, true);
  // il colpo fa sobbalzare un poco anche l'immagine
  const pu = Math.round(gun.punch * 2) / 2;
  if (pu !== A.punch) { A.punch = pu; cam.video.style.translate = pu ? `0 ${-pu}px` : ''; }
  g.classList.toggle('ads', A.ads);
  g.classList.toggle('reloading', !!A.reloadUntil);
  g.classList.toggle('scoped', gun.scoped);
  renderHud();
}

// ---------------------------------------------------------------- sempre in orizzontale
// Se lo schermo resta in verticale (iPhone col blocco rotazione, o telefono girato) giriamo noi
// il gioco di 90°: dal verso in cui tieni il telefono capiamo da che parte.
let wantRot = 90, rotCand = 0, rotCandAt = 0, lastSW = 0, lastSH = 0;
// Misure vere dello schermo: un elemento fisso a tutto schermo. (innerWidth/innerHeight su iPhone
// cambiano se Safari ingrandisce o rimpicciolisce la pagina, e subito dopo una rotazione a volte
// sono ancora quelle vecchie: da lì veniva il gioco "rimpicciolito".)
const vpEl = $('#vp-probe');
function vpSize() {
  const w = vpEl && vpEl.clientWidth, h = vpEl && vpEl.clientHeight;
  return w && h ? { w, h } : { w: document.documentElement.clientWidth || innerWidth, h: innerHeight };
}
function updateRot() {
  const { w: sw, h: sh } = vpSize();
  if (sw !== lastSW || sh !== lastSH) {
    lastSW = sw;
    lastSH = sh;
    document.documentElement.style.setProperty('--sw', sw + 'px');
    document.documentElement.style.setProperty('--sh', sh + 'px');
  }
  const rot = A.view === 'game' && sh > sw ? wantRot : 0;
  if (rot === A.rot) return;
  A.rot = rot;
  document.body.classList.toggle('rot90', rot === 90);
  document.body.classList.toggle('rotm90', rot === -90);
  cam.setRot(rot);
  // i tasti si sono spostati sotto le dita: niente mitra o mira rimasti premuti
  letGo();
}
window.addEventListener('resize', updateRot);
window.addEventListener('orientationchange', () => { updateRot(); setTimeout(updateRot, 300); setTimeout(updateRot, 900); });
if (window.visualViewport) visualViewport.addEventListener('resize', () => { updateRot(); fixZoom(); });

// Se Safari ha ingrandito o rimpicciolito la pagina (succede girando il telefono), la rimetto
// subito a grandezza normale: in partita lo schermo deve restare fermo.
const vpMeta = document.querySelector('meta[name="viewport"]');
const VP_CONTENT = vpMeta ? vpMeta.content : '';
let zoomFixAt = 0;
function fixZoom() {
  const vv = window.visualViewport;
  if (!vv || !vpMeta || !A.camMode || Math.abs(vv.scale - 1) < 0.02) return;
  const now = performance.now();
  if (now - zoomFixAt < 700) return;
  zoomFixAt = now;
  vpMeta.content = 'width=device-width, initial-scale=1.0, minimum-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover';
  setTimeout(() => { vpMeta.content = VP_CONTENT; }, 60);
  // pagina scorsa apposta per togliere le barre di Safari: tornando in cima ricomparirebbero
  if (!document.documentElement.classList.contains('fs-swipe')) window.scrollTo(0, 0);
}
// controllo a ogni fotogramma (costa niente): se le misure sono cambiate, sistemo subito
function checkViewport() {
  const { w, h } = vpSize();
  if (w !== lastSW || h !== lastSH) updateRot();
  fixZoom();
}
window.addEventListener('deviceorientation', e => {
  if (e.beta == null || e.gamma == null) return;
  // quanto il bordo destro del telefono (in verticale) punta verso l'alto
  const ux = -Math.cos(e.beta * Math.PI / 180) * Math.sin(e.gamma * Math.PI / 180);
  const c = ux > 0.6 ? 90 : ux < -0.6 ? -90 : 0;
  const now = performance.now();
  if (!c || c === wantRot) { rotCand = 0; return; }
  if (c !== rotCand) { rotCand = c; rotCandAt = now; return; }
  if (now - rotCandAt > 350) { wantRot = c; rotCand = 0; updateRot(); }
});
// Peso dell'arma: quanto velocemente giri il telefono (giroscopio). Tenendolo in orizzontale,
// girarsi a destra/sinistra è una rotazione attorno al lato corto del telefono, guardare su/giù
// attorno al lato lungo; il segno dipende da che parte è girato.
let motionT = 0;
window.addEventListener('devicemotion', e => {
  if (!A.camMode) return;
  const rr = e.rotationRate;
  if (!rr || rr.beta == null || rr.gamma == null) return;
  // gradi girati in totale: se tra un controllo e l'altro sono tanti, quello che vedo è un'altra scena
  const t = performance.now();
  const dt = motionT ? Math.min(0.1, (t - motionT) / 1000) : 0;
  motionT = t;
  cam.turn = (cam.turn || 0) + Math.hypot(rr.alpha || 0, rr.beta, rr.gamma) * dt;
  // e quanto ha girato davvero (con il segno, attorno ai tre assi): il tremolio della mano va
  // avanti e indietro e qui si annulla
  const rv = cam.rv || (cam.rv = [0, 0, 0]);
  rv[0] += (rr.alpha || 0) * dt; rv[1] += rr.beta * dt; rv[2] += rr.gamma * dt;
  let s = 0;
  if (A.rot) s = A.rot === 90 ? 1 : -1;
  else {
    const ang = screen.orientation ? screen.orientation.angle : window.orientation;
    s = ang === 90 ? 1 : ang === 270 || ang === -90 ? -1 : 0;
  }
  if (s) gun.look(-s * rr.beta, s * rr.gamma);
});
let motionAsked = false;
function askMotion() {
  geo.listenCompass();
  if (motionAsked) return;
  motionAsked = true;
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      DeviceOrientationEvent.requestPermission().catch(() => {});
    }
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      DeviceMotionEvent.requestPermission().catch(() => {});
    }
  } catch (e) {}
}
function toGame(e) {
  const sw = lastSW || innerWidth, sh = lastSH || innerHeight;
  if (A.rot === 90) return { x: e.clientY, y: sw - e.clientX };
  if (A.rot === -90) return { x: sh - e.clientY, y: e.clientX };
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

// arma in mano: cambia disegno e caricatore se cambia l'arma
function syncWeapon() {
  const wk = curWeapon();
  const m = A.camMode === 'game' ? me() : null;
  gun.setWeapon(wk, m ? pColor(m) : '#33e1c1');
  if (A.ammoW !== wk) {
    A.ammoW = wk;
    A.ammo = WEAPONS[wk].mag;
    A.reloadUntil = 0;
    A.lowWarned = false;
    gun.cancelReload();
    setAds(A.aimHeld != null);
  }
}

// Mirando l'immagine si ingrandisce; su Android molto meno (in casa, a un metro, non si vedeva più
// l’avversario). Cannocchiale e pompa (il suo danno dipende da quanto è grande la persona) uguali per tutti
const ANDROID = /Android/i.test(navigator.userAgent);
const adsZoom = w => ANDROID && !w.bolt && !w.close ? 1 + (w.ads - 1) * 0.35 : w.ads;
function setAds(on) {
  const w = WEAPONS[curWeapon()] || WEAPONS.impulso;
  on = !!on && !!A.camMode;
  A.ads = on;
  gun.setAds(on);
  // lo zoom dell'immagine va di pari passo con l'arma che sale al viso
  cam.video.style.transition = `transform ${on ? gun.adsMs : 150}ms cubic-bezier(.65,0,.35,1), filter .3s`;
  cam.setZoom(on ? adsZoom(w) : 1);
  $('#btn-aim').classList.toggle('on', on);
}

function startReload(byTap = false) {
  const w = WEAPONS[curWeapon()];
  if (A.reloadUntil || A.ammo >= w.mag) return;
  if (!canShoot()) return;
  const now = performance.now();
  A.reloadUntil = now + w.reload * 1000;
  A.firing = A.firing && w.auto ? A.firing : false;
  setAds(false);
  gun.startReload(now, w.reload * 1000);
  buzz(15, byTap);
}

// Telefono in orizzontale e a tutto schermo, da solo, al primo tocco (dove il browser lo permette:
// Android, iPad). Il browser lo concede solo durante un tocco vero: lo chiedo a ogni tocco finché
// non è fatto (anche dopo che si è usciti con il gesto Indietro).
let fsBusy = false;
async function goLandscape() {
  // iPhone: Safari non lo permette (vedi sotto), inutile chiederlo a ogni tocco
  if (fsBusy || IS_NATIVE || /iPhone|iPod/.test(navigator.userAgent)) return;
  const d = document.documentElement;
  const req = d.requestFullscreen || d.webkitRequestFullscreen;
  const full = !!(document.fullscreenElement || document.webkitFullscreenElement);
  if (full && /^landscape/.test(screen.orientation?.type || '')) return;
  if (!req && !screen.orientation?.lock) return;
  fsBusy = true;
  try { if (!full && req) await req.call(d, { navigationUI: 'hide' }); } catch (e) {}
  try { await screen.orientation?.lock?.('landscape'); } catch (e) {}
  fsBusy = false;
}

// iPhone: in una scheda di Safari una pagina web non può nascondere le barre di Safari né quella
// con ora e batteria. Aggiunto alla schermata Home, Fotone si apre come un'app senza barra
// dell'indirizzo; e se il telefono è davvero in orizzontale (blocco rotazione tolto), iOS
// nasconde anche ora e batteria.
const IS_IOS = /iPhone|iPod|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// IS_NATIVE: dentro l'app Fotone per iPhone (cartella ios/), già a schermo intero e in orizzontale
const IS_NATIVE = !!window.webkit?.messageHandlers?.fotone || /FotoneApp/.test(navigator.userAgent);
const IS_APP = IS_NATIVE || navigator.standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
function onceEvery(key, ms) {
  try {
    const t = +localStorage.getItem(key) || 0;
    if (t && Date.now() - t < ms) return false;
    localStorage.setItem(key, String(Date.now()));
  } catch (e) {}
  return true;
}
function fullGuide() {
  return modal('Gioca a schermo intero', `
    <ol class="fs-steps">
      <li>In Safari tocca <b><svg><use href="#i-share"/></svg>Condividi</b>. Su iOS 26 lo trovi nel menu <b>···</b> accanto all’indirizzo.</li>
      <li>Scegli <b>Aggiungi alla schermata Home</b> (se non lo vedi scorri o tocca <b>Altro</b>), lascia attivo <b>Apri come app web</b> e tocca <b>Aggiungi</b>.</li>
      <li>Da ora apri Fotone dalla sua <b>icona</b>: niente barra dell’indirizzo e niente tasti di Safari.</li>
      <li>Per far sparire anche <b>ora e batteria</b> togli il <b>blocco rotazione</b><svg><use href="#i-rotlock"/></svg>dal Centro di Controllo.</li>
    </ol>
    <p class="fine">Dall’app entri nelle partite con “Entra con un codice”: il QR apre Safari.</p>`,
  [{ label: 'Ho capito', primary: true }]);
}
// un consiglio solo, al massimo una volta al giorno, qualche secondo dopo l'inizio
function gameTip() {
  if (!IS_IOS) return;
  const ep = A.camEpoch;
  setTimeout(() => {
    if (A.camEpoch !== ep || A.view !== 'game') return;
    if (!IS_APP) {
      // in orizzontale ci pensa l'invito a scorrere (le barre spariscono): il consiglio serve col gioco girato
      if (A.sw.on || (SWIPE_OK && !A.rot)) return;
      if (onceEvery('fotone-tip-app', 864e5)) toast('Per giocare senza le barre di Safari: nella home tocca “Schermo intero”', 5000);
    } else if (A.rot && onceEvery('fotone-tip-rot', 864e5)) {
      toast('Per nascondere ora e batteria togli il blocco rotazione dal Centro di Controllo', 5000);
    }
  }, 2500);
}

// iPhone in Safari: tutto schermo vero non si può, ma in orizzontale Safari nasconde le sue barre
// quando si scorre la pagina col dito. In partita, se le barre si vedono, la pagina diventa
// scorrevole sotto il gioco (che resta fermo) e un invito chiede di scorrere in su una volta; poi
// il gioco blocca ogni scorrimento (touch-action), quindi le barre restano nascoste. Se su questo
// iPhone non funziona (ha scorso ma le barre restano) non lo chiede più e mostra la guida per la Home.
const SWIPE_OK = /iPhone|iPod/.test(navigator.userAgent) && !IS_APP;
function barsShown() {
  const s = Math.min(screen.width || 0, screen.height || 0);
  const { w, h } = vpSize();
  return s > 0 && w > h && h < s * 0.9;
}
function swipeOff() {
  if (!A.sw) return;
  A.sw.on = false;
  $('#swipe-up').hidden = true;
  document.documentElement.classList.remove('fs-swipe');
}
function swipeBlocked(now) {
  if (now < (A.sw.skipUntil || 0)) return true;
  try { return +localStorage.getItem('fotone-swipe-ko') > Date.now() - 30 * 864e5; } catch (e) { return false; }
}
function swipeStep(now) {
  const S = A.sw;
  if (!SWIPE_OK) return;
  if (A.view !== 'game' || A.rot || !$('#modal').hidden) {
    if (S.on) { S.on = false; $('#swipe-up').hidden = true; }
    if (A.view !== 'game' || A.rot) document.documentElement.classList.remove('fs-swipe');
    return;
  }
  if (!S.on) {
    // le barre si vedono da un attimo (non mentre si stanno ancora muovendo)
    if (!barsShown()) { S.barsAt = 0; return; }
    if (!S.barsAt) S.barsAt = now;
    if (now - S.barsAt < 700 || now - (A.camAt || 0) < 900 || swipeBlocked(now)) return;
    S.on = true;
    S.y0 = scrollY;
    S.movedAt = 0;
    document.documentElement.classList.add('fs-swipe');
    $('#swipe-up').hidden = false;
    return;
  }
  if (!barsShown()) { S.on = false; S.barsAt = 0; $('#swipe-up').hidden = true; return; }
  if (!S.movedAt && Math.abs(scrollY - S.y0) > 20) S.movedAt = now;
  if (S.movedAt && now - S.movedAt > 1600) {
    try { localStorage.setItem('fotone-swipe-ko', String(Date.now())); } catch (e) {}
    swipeOff();
    fullGuide();
  }
}
$('#swipe-skip').addEventListener('click', () => { A.sw.skipUntil = performance.now() + 15 * 60e3; swipeOff(); });

// Come nel gioco vero: nessun riquadro e nessuno scheletro sulle persone, mai. Il riconoscimento
// del corpo serve solo a decidere i colpi e non si vede.
const DEBUG = new URLSearchParams(location.search).has('debug');
// ?hitbox: il disegno delle sagome usate dal colpo (modalità Hitbox) anche in partita, per le prove
const DBG_HITBOX = new URLSearchParams(location.search).has('hitbox');
// ?debug=1: fotogrammi al secondo, tempo del riconoscimento, misure dello schermo (per le foto di prova)
const dbgEl = DEBUG ? Object.assign(document.createElement('div'), { id: 'perf-info' }) : null;
if (dbgEl) $('#v-game').appendChild(dbgEl);
let dbgN = 0, dbgAt = 0;
function debugFps(t) {
  dbgN++;
  if (t - dbgAt < 500) return;
  const fps = dbgN * 1000 / (t - dbgAt);
  dbgN = 0;
  dbgAt = t;
  const vv = window.visualViewport;
  const v = cam.video;
  const del = vision.eng ? vision.eng.delegate : vision.sg.delegate;
  dbgEl.textContent = `${Math.round(fps)} fps · riconoscimento ${Math.round(vision.mlMs)} ms, ${vision.mlFps.toFixed(1)}/s (${vision.sg.where || '-'}${del ? ' ' + del : ''}) · persone ${vision.tracks.length} (sagoma ${vision.tracks.filter(t => t.pose && t.pose.mask).length}/${vision.tracks.filter(t => t.pose).length}, riserva ${vision.tracks.filter(t => t.seg).length}) · schermo ${lastSW}×${lastSH} zoom ${vv ? vv.scale.toFixed(2) : '?'} · video ${v.videoWidth}×${v.videoHeight} · rot ${A.rot}`;
}

function hitAnim(cls, pt) {
  const r = $('#reticle');
  if (pt) A.hitPt = pt;
  const q = A.hitPt;
  r.style.left = q ? q.x + 'px' : '';
  r.style.top = q ? q.y + 'px' : '';
  r.classList.remove('hit', 'kill', 'head');
  void r.offsetWidth;
  r.classList.add(cls);
}

let popT = 0;
function popMsg(text, color) {
  const p = $('#pop');
  p.textContent = text;
  p.style.color = color || '#fff';
  p.classList.remove('on');
  void p.offsetWidth;
  p.classList.add('on');
  clearTimeout(popT);
  popT = setTimeout(() => p.classList.remove('on'), 1150);
}

// Numero del danno nel punto colpito: si somma finché continui a colpire la stessa persona
function showDmg(key, dmg, pt, head) {
  const now = performance.now();
  const W = canvas.clientWidth, H = canvas.clientHeight;
  const q = pt || { x: W / 2, y: H / 2 };
  let d = A.dmgNums.get(key);
  if (!d || now - d.at > 1800) {
    if (d) d.el.remove();
    const el = document.createElement('div');
    el.className = 'dmgnum';
    $('#hud').appendChild(el);
    d = { el, sum: 0, at: now };
    A.dmgNums.set(key, d);
  }
  d.sum += dmg;
  d.at = now;
  d.el.textContent = String(Math.round(d.sum));
  d.el.classList.toggle('head', !!head);
  d.el.style.left = Math.max(30, Math.min(W - 30, q.x + 16)) + 'px';
  d.el.style.top = Math.max(40, q.y - 26) + 'px';
  d.el.classList.remove('on');
  void d.el.offsetWidth;
  d.el.classList.add('on');
  clearTimeout(d.tm);
  d.tm = setTimeout(() => {
    d.el.remove();
    if (A.dmgNums.get(key) === d) A.dmgNums.delete(key);
  }, 1900);
}

// Messaggio quando colpisci qualcuno che non conta (non troppo spesso)
function noHit(why) {
  const now = performance.now();
  if (now - (A.noHitAt || 0) < 1300) return;
  A.noHitAt = now;
  popMsg(NOHIT[why] || 'Non è un giocatore', why === 'ally' ? '#33e1c1' : '#c9d2dc');
}

function addFeed(html, mine) {
  const f = $('#feed');
  const d = document.createElement('div');
  d.innerHTML = html;
  if (mine) d.className = 'me';
  f.prepend(d);
  while (f.children.length > 4) f.lastChild.remove();
  setTimeout(() => d.remove(), 6000);
}

// I bordi rossi di quando ti colpiscono: subito al massimo, poi sfumano. Più danno, più forti; una
// raffica li riaccende ogni volta senza farli spegnere in mezzo
let hurtAn = null;
function hurtFx(k = 0.8) {
  const old = hurtAn;
  const top = Math.max(0.6, Math.min(1, k));
  hurtAn = $('#hurtfx').animate([{ opacity: top }, { opacity: top, offset: 0.16 }, { opacity: top * 0.45, offset: 0.5 }, { opacity: 0 }], { duration: 620, easing: 'linear' });
  if (old) old.cancel();
}
// Arena: un arco rosso intorno al centro dice da che parte ti hanno sparato (0 = davanti)
let fromAn = null;
function hurtFrom(deg) {
  const e = $('#hurtdir'), old = fromAn;
  e.style.transform = `rotate(${deg.toFixed(0)}deg)`;
  fromAn = e.animate([{ opacity: 0.95 }, { opacity: 0.95, offset: 0.4 }, { opacity: 0 }], { duration: 1100, easing: 'linear' });
  if (old) old.cancel();
}
// Colpito: prima i bordi, poi suono e vibrazione
function hurt(dmg, head) {
  hurtFx(0.6 + dmg / 80 + (head ? 0.2 : 0));
  sfx.hurt();
  haptic('hurt');
}
// Il messaggio di chi ti ha colpito arriva a tutta la stanza: i bordi partono da lì, senza aspettare che
// il telefono che ospita lo rimandi indietro. Vita e punti li decide sempre lui
const early = new Map();
function hurtEarly(m) {
  const a = P(m.pid), b = me(), s = A.S;
  if (A.isHost || A.camMode !== 'game' || !s || s.phase !== 'play' || !a || !b || !isActive(a) || !isActive(b) || !canHurt(a, b)) return;
  if (b.shieldUntil > hostNow() || (s.bomb && s.bomb.phase === 'setup')) return;
  const L = (early.get(m.pid) || []).filter(t => performance.now() - t < 1500);
  L.push(performance.now());
  early.set(m.pid, L);
  hurt(weaponDamage(m.w || a.lo.w, Number.isFinite(m.r) ? m.r : 0.1) || 20, m.head === true);
}
// già mostrato (il messaggio dell'host è la conferma dello stesso colpo)?
function hurtSeen(by) {
  const L = (early.get(by) || []).filter(t => performance.now() - t < 1500);
  const y = L.length > 0;
  L.shift();
  early.set(by, L);
  return y;
}

function doFlash() {
  const f = $('#flash');
  f.classList.remove('on');
  void f.offsetWidth;
  f.classList.add('on');
  sfx.flash();
  buzz(300);
  setTimeout(() => f.classList.remove('on'), 2700);
}

function canShoot() {
  if (A.camMode === 'practice') return cam.ready;
  if (A.camMode === 'solo') return !!(drones && drones.running);
  if (A.camMode === 'arena') return !!(arena && arena.running);
  if (A.camMode !== 'game') return false;
  if (A.S?.bomb && A.S.bomb.phase === 'setup') return false;
  return A.S?.phase === 'play' && isActive(me());
}

// manual = colpo dato col dito (ogni tocco spara subito, anche tre tocchi in un decimo di secondo);
// altrimenti è il mitra tenuto premuto, che spara alla sua cadenza. Fucile a pompa e cecchino
// devono riarmare tra un colpo e l'altro.
function fire(tap, manual = false) {
  if (!canShoot()) return;
  const now = performance.now();
  const wk = curWeapon();
  const w = WEAPONS[wk];
  const gap = manual && !w.pump && !w.bolt ? 20 : w.rate;
  if (now - A.lastShot < gap) return;
  if (A.reloadUntil) return;
  const inf = A.frozenUntil > Date.now();
  if (A.ammo <= 0 && !inf) {
    if (now - A.lastEmpty > 300) { A.lastEmpty = now; sfx.empty(); }
    startReload();
    return;
  }
  // il mitra tenuto premuto recupera il ritardo del fotogramma: stessa cadenza su tutti i telefoni,
  // fluidi o no (prima 8,5 colpi al secondo a 60 fps e 7,5 a 30, invece dei 9,5 dell'arma)
  A.lastShot = !manual && w.auto && now - A.lastShot < w.rate * 2 ? A.lastShot + w.rate : now;
  A.shots++;
  if (!inf) A.ammo--;
  if (A.ammo <= Math.ceil(w.mag * 0.25) && A.ammo > 0 && !A.lowWarned) { A.lowWarned = true; sfx.lowAmmo(); }
  sfx.shot(wk);
  haptic(w.kick >= 1 ? 'shotHeavy' : 'shot', manual && oneFinger());

  // senza mirare i colpi vanno un po' a caso intorno al centro; mirando vanno dritti
  // (misure prese all'ultimo fotogramma: chiederle adesso farebbe rifare i conti di tutta la pagina)
  const W = gun.W || canvas.clientWidth, H = gun.H || canvas.clientHeight;
  let px = W / 2, py = H / 2;
  if (tap) { px = tap.x; py = tap.y; }
  else {
    const sp = (A.ads ? w.adsSpread || 0 : w.spread) * Math.min(W, H);
    const an = Math.random() * Math.PI * 2, rr = sp * Math.sqrt(Math.random());
    px += Math.cos(an) * rr;
    py += Math.sin(an) * rr;
  }
  // mira assistita (se accesa): solo in MIRA, per un soffio, verso il corpo più vicino al mirino
  if (!tap && A.ads && A.assistOn && vision.mode === 'sagoma') { const s = vision.assist(px, py, assistR()); if (s) { px = s.x; py = s.y; } }
  const tol = !A.ads && w.hipTol ? w.hipTol : w.tol;
  const pt = { x: px, y: py };

  let hit = false;
  let t = null, aim = null;
  if (A.camMode === 'game' && defuser.hit(pt, tol)) {
    // colpo al disinnescatore: conta solo quello
    gun.fire(now, { hit: true, tx: px, ty: py });
    send({ t: 'dhit' });
    hitAnim('hit', pt);
    sfx.hitConfirm();
    if (A.ammo <= 0 && !inf) setTimeout(() => { if (!A.reloadUntil && A.ammo <= 0) startReload(); }, Math.min(400, w.rate + 120));
    return;
  }
  const autoReload = () => {
    // dopo l'ultimo colpo la ricarica parte da sola
    if (A.ammo <= 0 && !inf) setTimeout(() => { if (!A.reloadUntil && A.ammo <= 0) startReload(); }, Math.min(400, w.rate + 120));
  };
  if (A.camMode !== 'solo' && vision.mode === 'sagoma') {
    // Colpo immediato: sparo, suono, bossolo e rinculo partono adesso; chi hai preso si decide
    // adesso sulle sagome dell'ultima immagine già calcolata (spostate di quanto la persona si
    // muove). Il calcolo preciso sull'immagine di questo istante (thread a parte) arriva dopo e
    // conferma, corregge testa/corpo o, solo se dimostra che il colpo era fuori, lo annulla.
    const tracers = gun.fire(now, { hit: false, tx: px, ty: py });
    autoReload();
    const inAt = A.inAt && A.inAt <= now && now - A.inAt < 250 ? A.inAt : now;
    A.inAt = 0;
    const shot = { px, py, pt, wk, now, inAt, tracers, camMode: A.camMode, epoch: A.camEpoch, shown: null };
    if (A.camMode === 'arena') shot.who = arena.at(px, py);
    // Telefono che ci mette tanto a decidere: prima si vede lo sparo, e il conto si fa subito dopo che
    // il fotogramma è uscito, sull'immagine di ADESSO messa da parte. Chi è veloce fa tutto subito
    const later = vision.eyeOn && cam.ready && vision.tapLate();
    const hold = later ? vision.holdNow() : null, t0 = performance.now();
    const q = later ? null : vision.quickHit(px, py);
    let spent = performance.now() - now;
    shot.q = q;
    if (q && q.aim) sagomaFirst(q.aim, shot);
    // la griglia del calcolo preciso serve solo nella prova con Hitbox (nel Test basta il disegno dal vivo)
    const info = { xray: A.xrayOn && A.camMode === 'practice' && !A.test, hold };
    shot.info = info;
    info.shown = !!shot.shown;
    info.aimR = shot.shown ? shot.shown.aim.r : null;
    // risposta rapida (un calcolo piccolo sull'immagine dello sparo): il colpo si vede appena arriva,
    // poi il calcolo preciso lo conferma o lo annulla come quello immediato
    info.onEarly = aim => {
      if (shot.shown || shot.final || A.camMode !== shot.camMode || A.camEpoch !== shot.epoch) return;
      sagomaFirst(aim, shot);
      if (shot.shown) { shot.late = true; shot.early = true; }
    };
    shotTiming(shot);
    // con Hitbox acceso: il punto esatto del colpo e chi l'ha deciso
    if (hitboxOn()) A.xray = { img: null, step: 6, at: now, x: px, y: py, hit: !!shot.shown, how: shot.shown ? 'subito' : q && q.stale ? 'attendo il calcolo (' + (STALE_TXT[q.stale] || q.stale) + ')' : 'attendo il calcolo', shot };
    const t1 = performance.now();
    const answer = vision.shoot(px, py, tol, info);
    spent = (later ? t0 - now : spent) + performance.now() - t1;
    shot.after = later;
    if (later) afterPaint(() => {
      const t2 = performance.now();
      if (!shot.final && !shot.shown && A.camMode === shot.camMode && A.camEpoch === shot.epoch) {
        const q = shot.q = vision.quickAt(px, py, hold);
        if (q && q.aim) sagomaFirst(q.aim, shot);
        const X = A.xray;
        if (X && X.shot === shot) { X.hit = !!shot.shown; X.how = shot.shown ? 'subito' : 'attendo il calcolo'; }
      }
      for (const l of hold.L) void l.t.T;
      vision.tapTook(spent + performance.now() - t2);
    });
    else if (vision.eyeOn) vision.tapTook(spent);
    answer.then(a => {
      if (info.xray) xrayShow(info, shot);
      sagomaResult(a, shot);
      if (A.test || A.camMode === 'arena') testStat(a, info, shot);
      shotLog(a, info, shot);
    }, () => {});
    return;
  }
  if (A.camMode === 'solo') {
    hit = drones.fire(tol, pt, !!tap, wk);
  } else if (vision.mode === 'gps') {
    aim = vision.hitAt(px, py, tol);
    hit = !!aim;
  } else {
    aim = vision.hitAt(px, py, tol);
    t = aim && aim.pid ? P(aim.pid) : null;
    if (t && A.camMode === 'practice') hit = true;
    else if (t && isActive(t) && canHurt(me(), t)) hit = true;
  }
  gun.fire(now, { hit: !!hit, tx: px, ty: py });
  autoReload();

  if (A.camMode === 'solo') {
    if (hit) {
      showDmg(hit.id, hit.dmg, pt, hit.crit);
      hitAnim(hit.kill ? 'kill' : hit.crit ? 'head' : 'hit', pt);
      sfx.hitConfirm(hit.crit);
      if (hit.broke) popMsg('Motore distrutto', '#ffc940');
      if (hit.kill) haptic('kill'); else hitHaptic(hit.crit);
    }
    return;
  }
  if (vision.mode === 'gps') {
    if (!aim) return;
    A.hitPts['?'] = { x: px, y: py, at: now };
    const sh = shotDir(px, aim.box);
    if (A.camMode === 'practice') {
      hitAnim('hit', pt);
      sfx.hitConfirm();
      hitHaptic(false);
      popMsg(sh.h === null ? 'Persona colpita' : `Persona colpita · verso ${dirName(sh.h)}`, '#fff');
      return;
    }
    if (sh.h === null) { popMsg(NOHIT.compass, '#ffc940'); return; }
    // chi è lo decide l'host con le posizioni dei telefoni
    send({ t: 'gshot', w: wk, r: aim.r, h: Math.round(sh.h * 10) / 10, d: sh.d });
    return;
  }
  if (!t) return;
  if (A.camMode === 'practice') {
    hitAnim('hit', pt);
    sfx.hitConfirm();
    hitHaptic(false);
    popMsg(`Colpito: ${t.name}`, pColor(t));
    return;
  }
  if (!isActive(t)) return;
  if (!canHurt(me(), t)) { popMsg('È un alleato!', '#33e1c1'); return; }
  A.hitPts[t.id] = { x: px, y: py, at: now };
  send({ t: 'hit', target: t.id, w: wk, r: aim.r });
  hitAnim('hit', pt);
  hitHaptic(false);
}

// Colpo immediato (nello stesso fotogramma del tocco): se la sagoma sotto il mirino conta, il colpo
// si vede subito (segno, suono, vibrazione, numero del danno)
function sagomaFirst(aim, s) {
  const who = whoIsIt(aim, s);
  // chi si vede che non gioca, un alleato, uno già eliminato: decide il calcolo preciso
  if (!who.t && who.why !== 'alone') return;
  s.shown = hitShow(aim, s, who);
  if (!s.shown) return;
  s.shownAt = performance.now();
  // in partita il danno parte con la conferma del calcolo preciso; se tarda troppo (raffica su un
  // telefono lento) parte comunque con questo colpo
  if (A.camMode === 'game' || A.camMode === 'arena') setTimeout(() => { if (s.shown && !s.shown.done && !s.shown.undone) hitCommit(s.shown, s.shown.aim, s); }, COMMIT_MS);
}
const COMMIT_MS = 900;

// mostra un colpo andato a segno; null se in partita non conta (nessun avversario lì)
function hitShow(aim, s, who) {
  const t = who.t || null;
  const pt = s.pt;
  if (A.camMode === 'practice') {
    gun.confirm(s.tracers);
    hitAnim(aim.head ? 'head' : 'hit', pt);
    sfx.hitConfirm(aim.head);
    hitHaptic(aim.head);
    const key = t ? t.id : A.test ? 'p' + aim.track : 'prova';
    const dmg = predictDmg(null, s.wk, aim);
    showDmg(key, dmg, pt, aim.head);
    const where = aim.how === 'phone' ? 'sul telefono' : aim.head ? 'in testa' : '';
    popMsg(A.test ? `Persona colpita${where ? ' ' + where : ''}` : t ? `${where ? 'Colpito ' + where : 'Colpito'}: ${t.name}` : `Giocatore colpito${where ? ' ' + where : ''}`, t ? pColor(t) : '#fff');
    return { t, key, dmg, head: !!aim.head, aim, who };
  }
  if (A.camMode === 'arena' ? !t || t.dead || !arena.running : !t || !isActive(t) || !canHurt(me(), t) || !isActive(me())) return null;
  gun.confirm(s.tracers);
  hitAnim(aim.head ? 'head' : 'hit', pt);
  hitHaptic(aim.head);
  // colpo e danno si vedono subito (calcolati qui come li calcola l'host); quando arriva la conferma
  // dell'host si corregge il numero se serve, se non arriva (scudo, già eliminato) si toglie
  sfx.hitConfirm(aim.head);
  const o = optimHit(t, s.wk, aim, pt);
  A.hitPts[t.id] = { x: s.px, y: s.py, at: s.now };
  return { t, key: t.id, dmg: o.dmg, head: o.head, aim, who, o };
}

// il colpo vale: in partita parte il danno, subito
function hitCommit(sh, aim, s) {
  if (sh.done || sh.undone) return;
  sh.done = true;
  if (A.camMode === 'practice') return;
  const t = sh.t, o = sh.o;
  if (A.camMode === 'arena') { arenaHit(t, o, s); return; }
  if (A.camMode !== s.camMode || A.camEpoch !== s.epoch || !isActive(me())) { optimUndo(t.id, o); return; }
  A.hitPts[t.id] = { x: s.px, y: s.py, at: s.now };
  o.sentAt = performance.now();
  send({ t: 'hit', target: t.id, w: s.wk, r: aim.r, head: !!aim.head });
}

// il calcolo preciso ha dimostrato che il colpo immediato era fuori: tolgo il numero
function hitRetract(sh, why) {
  if (sh.done && A.camMode !== 'practice') return false;
  if (sh.undone) return false;
  sh.undone = true;
  if (sh.o) optimUndo(sh.t.id, sh.o);
  else undoDmg(sh.key, sh.dmg);
  A.noHitAt = performance.now();
  popMsg(`Annullato: ${why === 'covered' ? 'coperto da un oggetto' : why === 'nohuman' ? 'non è una persona' : 'fuori dalla sagoma'}`, '#c9d2dc');
  return true;
}

// Risultato del calcolo preciso sull'immagine dello sparo (arriva un attimo dopo)
function sagomaResult(aim, s) {
  // nel frattempo sei uscito dalla partita o dalla prova
  if (A.camMode !== s.camMode || A.camEpoch !== s.epoch) return;
  const sh = s.shown;
  const diag = s.info ? s.info.diag : null;
  s.final = aim ? 'hit' : 'miss';
  if (!sh) {
    // niente colpo immediato: decide il calcolo preciso (come prima)
    if (!aim) return;
    const who = whoIsIt(aim, s);
    if (!who.t && who.why !== 'alone') { noHit(who.why); return; }
    const x = hitShow(aim, s, who);
    if (!x) {
      const t = who.t;
      noHit(t && !isActive(t) ? 'dead' : t && !canHurt(me(), t) ? 'ally' : 'nobody');
      return;
    }
    s.shown = x;
    s.shownAt = performance.now();
    s.late = true;
    hitCommit(x, aim, s);
    return;
  }
  if (sh.undone) return;
  // confermato dalla sentinella, che non distingue la testa: vale quella del colpo già mostrato
  if (aim && aim.how === 'scout') aim = { ...sh.aim, ...(aim.track ? { track: aim.track, verdict: aim.verdict, player: aim.player } : {}) };
  if (aim) {
    const who = whoIsIt(aim, s);
    const t = who.t || null;
    const same = sh.t ? !!t && t.id === sh.t.id : !t && who.why === 'alone';
    if (same) {
      // stessa persona: valgono testa/corpo e distanza del calcolo preciso
      if (!sh.done) {
        const dmg = predictDmg(sh.t, s.wk, aim, sh.o);
        if (dmg !== sh.dmg) {
          fixDmg(sh.key, dmg - sh.dmg, aim.head);
          sh.dmg = dmg;
          if (sh.o) { sh.o.dmg = dmg; sh.o.head = !!aim.head; }
          if (aim.head && !sh.head) hitAnim('head', s.pt);
        }
        sh.head = !!aim.head;
        sh.aim = aim;
      }
      hitCommit(sh, aim, s);
      return;
    }
    // il calcolo preciso dice che è un'altra persona: rifaccio il colpo su quella
    if (sh.done) return;
    hitRetract(sh, 'outside');
    A.noHitAt = 0;
    s.shown = null;
    sagomaResult(aim, s);
    return;
  }
  // il calcolo preciso non trova il colpo. Annullo solo se lo dimostra: la persona c'è e il punto
  // è fuori dalla sua sagoma, o lì davanti c'è un oggetto; oppure non c'è nessuno e la sagoma usata
  // era vecchia (la persona può essersi spostata). Altrimenti (rilevatore che sull'immagine dello
  // sparo non vede, calcolo troppo lento) il colpo immediato resta
  // (una sagoma di una persona ferma, ritrovata nell'immagine di adesso col confronto delle
  // miniature, resta buona più a lungo)
  const q = s.q || {};
  // l'occhio guarda l'immagine dello sparo in tre inquadrature e quelle subito vicine: se dice
  // "nessuno" è una smentita
  const old = s.info.by === 'occhio' || !s.early && q.ageMs > (q.reg != null && q.still ? STILL_KEEP_MS : STALE_KEEP_MS);
  // la sagoma di riserva (senza scheletro) vale solo se il calcolo preciso non la smentisce: se
  // trova la persona ma non riesce a darle una sagoma lì, si annulla
  if (diag === 'outside' || diag === 'covered' || diag === 'nohuman' || (q.seg && diag === 'noshape') || (diag === 'noperson' && old)) {
    if (hitRetract(sh, diag)) { s.final = 'undone'; return; }
  }
  s.final = 'hit';
  hitCommit(sh, sh.aim, s);
}
// sagoma usata dal colpo immediato più vecchia di così: se poi lì non si trova nessuno, si annulla
const STALE_KEEP_MS = 350;
const STILL_KEEP_MS = 1500;

// danno di un colpo come lo calcola l'host (in partita anche con potenziamenti e vita rimasta)
function predictDmg(t, wk, aim, skip) {
  let dmg = weaponDamage(wk, aim.r);
  if (aim.head) dmg = headDamage(wk, dmg);
  if (!t) return dmg;
  const m = me();
  if (A.camMode === 'arena' ? arena.odUntil > performance.now() : m && m.odUntil > hostNow()) dmg *= 2;
  if (A.camMode !== 'arena' && A.S && A.S.settings.mode === 'zombie' && m && m.zombie) dmg = Math.round(dmg * 1.25);
  // non più della vita che gli resta (contando i colpi non ancora confermati)
  const left = (t.hp ?? Infinity) - optim.filter(q => q.to === t.id && q !== skip).reduce((a, q) => a + q.dmg, 0);
  return Math.max(0, Math.min(dmg, left));
}

// Danni mostrati allo sparo, in attesa della conferma dell'host (uno per colpo, in ordine)
const optim = [];
function optimHit(t, wk, aim, pt) {
  const dmg = predictDmg(t, wk, aim);
  const o = { to: t.id, dmg, head: !!aim.head, at: performance.now(), sentAt: 0, epoch: A.camEpoch };
  optim.push(o);
  if (dmg > 0) showDmg(t.id, dmg, pt, aim.head);
  return o;
}
// conferma dell'host per un mio colpo: true se era già stato mostrato
function optimDone(e) {
  const i = optim.findIndex(q => q.to === e.to);
  if (i < 0) return false;
  const o = optim.splice(i, 1)[0];
  if (e.dmg !== o.dmg) fixDmg(e.to, e.dmg - o.dmg, !!e.head);
  return true;
}
// il colpo non è valso: tolgo il numero (o, se non si sa quale, il più vecchio per quella persona)
function optimUndo(to, o) {
  const i = o ? optim.indexOf(o) : optim.findIndex(q => q.to === to);
  if (i < 0) return;
  const q = optim.splice(i, 1)[0];
  if (q.dmg > 0) undoDmg(to, q.dmg);
}
// colpi mandati all'host senza risposta: non sono valsi
function optimStep(now) {
  for (let i = optim.length - 1; i >= 0; i--) {
    const o = optim[i];
    if (o.epoch !== A.camEpoch) { optim.splice(i, 1); continue; }
    if (o.sentAt && now - o.sentAt > 3000) optimUndo(o.to, o);
    else if (!o.sentAt && now - o.at > 3200) optimUndo(o.to, o);
  }
}
// corregge il numero già mostrato (senza farlo saltare di nuovo)
function fixDmg(key, diff, head) {
  const d = A.dmgNums.get(key);
  if (!d) return;
  d.sum = Math.max(0, d.sum + diff);
  d.el.textContent = String(Math.round(d.sum));
  if (head) d.el.classList.add('head');
}

function undoDmg(key, dmg) {
  const d = A.dmgNums.get(key);
  if (!d) return;
  d.sum -= dmg;
  if (d.sum <= 0) { d.el.remove(); A.dmgNums.delete(key); clearTimeout(d.tm); return; }
  d.el.textContent = String(Math.round(d.sum));
}

// Prova con "Hitbox": per un attimo si vede dove entravano i colpi in quell'istante (verde = corpo,
// giallo = testa) e, se il colpo non è entrato, il perché
function xrayShow(info, s) {
  if (A.camMode !== s.camMode || A.camEpoch !== s.epoch) return;
  const ms = Math.round(info.ms || 0);
  A.xs.n++;
  if (info.diag === 'hit') A.xs.hit++;
  A.xs.ms = A.xs.n === 1 ? ms : Math.round(A.xs.ms * 0.7 + ms * 0.3);
  let img = null;
  const gr = info.grid;
  if (gr && gr.cols && gr.rows) {
    img = document.createElement('canvas');
    img.width = gr.cols;
    img.height = gr.rows;
    const x = img.getContext('2d');
    const d = x.createImageData(gr.cols, gr.rows);
    for (let i = 0; i < gr.data.length; i++) {
      const v = gr.data[i];
      const c = v ? (v % 2 ? XRAY_COL[3] : XRAY_COL[4]) : null;
      if (!c) continue;
      d.data[i * 4] = c[0]; d.data[i * 4 + 1] = c[1]; d.data[i * 4 + 2] = c[2]; d.data[i * 4 + 3] = 255;
    }
    x.putImageData(d, 0, 0);
  }
  A.xray = { img, step: gr ? gr.step : 6, at: performance.now(), x: s.px, y: s.py, hit: info.diag === 'hit', shot: s, how: A.xray && A.xray.shot === s ? A.xray.how : null };
  if (info.diag && info.diag !== 'hit') popMsg(`${XRAY_WHY[info.diag] || 'Mancato'} · ${ms} ms`, '#ffc940');
}

// Test della hitbox: quanti colpi sono entrati, quanto ci ha messo l'ultimo e, se non è entrato, perché
function startTest() {
  A.test = true;
  A.ts = { n: 0, hit: 0, ms: 0 };
  askMotion();
  enterCamera('practice');
}
function testStat(a, info, s) {
  if (A.camMode !== s.camMode || A.camEpoch !== s.epoch) return;
  const T = shotTimes(s, info);
  A.ts.n++;
  if (s.final === 'hit') A.ts.hit++;
  // colpo: dal tocco a quando il colpo si vede sullo schermo (subito, o quando arriva il calcolo)
  A.ts.ms = T.inputToHitMs != null ? T.inputToHitMs : T.totalMs;
  A.ts.src = s.shown && !s.late ? 'subito' : 'calcolo';
  A.ts.img = T.detectorAgeMs;
  A.ts.calc = T.inferenceMs;
  A.ts.why = s.q && s.q.stale ? s.q.stale : null;
  // deciso con le sagome arrivate dopo (sparo in coda) invece che dal calcolo sulla sua immagine
  A.ts.by = s.early ? 'rapido' : info.by || null;
  // quanti calcoli: ricerche di persone + scheletri + secondi pareri
  A.ts.nc = info.tm ? [info.tm.detN || 0, info.tm.poseN || 0, info.tm.verN || 0].join('+') : null;
  // con Hitbox acceso il perché lo dice già il disegno
  if (s.final === 'miss' && !hitboxOn() && A.infoOn) popMsg(`${XRAY_WHY[info.diag] || 'Mancato'} · ${T.totalMs} ms`, '#ffc940');
}

// la sentinella nell'ultimo sparo: dallo sparo alla risposta (rilevatore + secondo parere + segmentatore)
function scoutTxt() {
  if (vision.eyeOn) return '';
  const c = vision.scLast;
  return c ? ` · sentinella ${c.ms} ms (${c.T.map((t, i) => t - (c.T[i - 1] || 0)).join('+')})` : '';
}

// Tempi di uno sparo (ms): inputToShotMs tocco → fotogramma con lo sparo (suono, fiammata, rinculo
// e, se la sagoma era lì, il colpo); inputToHitMs tocco → colpo a segno visibile; detectorAgeMs età
// dell'immagine da cui viene la sagoma usata subito; inferenceMs calcolo preciso nel thread a parte;
// totalMs tocco → risposta del calcolo preciso (coda compresa)
function shotTimes(s, info) {
  const r = v => v == null ? null : Math.round(v);
  return {
    inputToShotMs: r(s.shotMs),
    inputToHitMs: s.shown ? r(s.late || s.after ? s.shownAt - s.inAt : s.shotMs) : null,
    detectorAgeMs: s.q && s.q.ageMs != null ? r(s.q.ageMs) : null,
    inferenceMs: r(info.inferMs),
    totalMs: r(performance.now() - s.inAt),
  };
}
// dopo che il prossimo fotogramma (o questo, se lo si sta già preparando) è uscito sullo schermo
const paintQ = [], paintCh = new MessageChannel();
paintCh.port1.onmessage = () => { const f = paintQ.shift(); if (f) f(); };
function afterPaint(f) {
  const go = () => { paintQ.push(f); paintCh.port2.postMessage(0); };
  if (A.inLoop) go(); else requestAnimationFrame(go);
}
function shotTiming(s) {
  s.shotMs = performance.now() - s.inAt;
  requestAnimationFrame(() => { s.shotMs = performance.now() - s.inAt; });
}
// una riga per sparo nella console (e gli ultimi 50 in window.fotoneShots, per le prove)
const shotHist = [];
function shotLog(a, info, s) {
  const T = shotTimes(s, info);
  const q = s.q || {};
  const row = { at: Math.round(s.inAt), ...T, quick: q.aim ? (q.aim.head ? 'testa' : 'corpo') : q.stale && q.stale !== 'none' ? 'attesa:' + q.stale : 'nessuno', why: q.why || null, reg: q.reg != null ? q.reg : null, final: s.final || '-', late: !!s.late, diag: info.diag || null, how: a ? a.how : null, by: s.early ? 'rapido' : info.by || null, body: q.body != null ? q.body : null, saw: info.saw || null, head: a ? !!a.head : null };
  shotHist.push(row);
  if (shotHist.length > 50) shotHist.shift();
  window.fotoneShots = shotHist;
  console.log(`[sparo] inputToShotMs=${T.inputToShotMs} detectorAgeMs=${T.detectorAgeMs} inferenceMs=${T.inferenceMs} totalMs=${T.totalMs} subito=${row.quick} finale=${row.final}${s.late ? ' (dal calcolo)' : ''} diag=${row.diag}`);
  // il segno del colpo con Hitbox acceso dice com'è finita
  const X = A.xray;
  if (X && X.shot === s) { X.hit = s.final === 'hit'; X.how = s.final === 'undone' ? 'annullato dal calcolo' : s.final === 'hit' ? (s.late ? 'dal calcolo' : 'subito, confermato') : (XRAY_WHY[info.diag] || 'mancato'); }
}

// quanto lontano arriva la mira assistita: il 6% del lato corto dello schermo
const assistR = () => 0.06 * Math.min(canvas.clientWidth, canvas.clientHeight);
// ...e dove sta portando il colpo: un cerchietto che si sposta morbido
function drawAssist() {
  if (!A.ads || !A.assistOn || A.reloadUntil || vision.mode !== 'sagoma' || !canShoot()) { A.snap = null; return; }
  const c = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 }, s = vision.assist(c.x, c.y, assistR());
  if (!s && !A.snap) return;
  const p = A.snap || (A.snap = { ...c, a: 0 }), to = s || c;
  p.x += (to.x - p.x) * 0.35;
  p.y += (to.y - p.y) * 0.35;
  p.a += ((s ? 1 : 0) - p.a) * 0.25;
  if (!s && p.a < 0.05) { A.snap = null; return; }
  ctx.save();
  ctx.globalAlpha = p.a;
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#33e1c1';
  ctx.beginPath();
  ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function hitboxOn() {
  return vision.mode === 'sagoma' && ((A.xrayOn && (A.camMode === 'practice' || A.camMode === 'arena')) || (DBG_HITBOX && A.camMode === 'game'));
}
const STALE_TXT = { nohu: 'non sembra una persona', old: 'immagine vecchia', turn: 'telefono girato', moving: 'si muove', edge: 'sul bordo', seg: 'sagoma di riserva', zoom: 'telefono capovolto', nomap: 'nessuna sagoma ancora', none: 'nessuna sagoma lì', off: 'spento' };

// Modalità Hitbox: le sagome esatte che usa il colpo immediato, ognuna dove si prevede che sia
// adesso (spostata di quanto la persona si muove): celle (verde corpo, giallo testa), riquadro della persona, margine ammesso
// (tratteggio), cerchio della testa, età dell'immagine. Sbiadite se non valgono più (troppo
// vecchie, telefono girato): lì il colpo aspetta il calcolo preciso
// (12 tele riusate a turno: una nuova per ogni sagoma, venti al secondo, riempiva la memoria dell'iPhone)
const liveImgs = [];
let liveN = 0;
function liveImg(m) {
  const old = liveImgs.find(q => q.m === m);
  if (old) return old.c;
  const q = liveImgs[liveN % 12] || (liveImgs[liveN % 12] = { c: document.createElement('canvas') }), c = q.c;
  liveN++;
  q.m = m;
  if (c.width < m.cols || c.height < m.rows) { c.width = Math.max(c.width === 300 ? 0 : c.width, m.cols, 80); c.height = Math.max(c.height === 150 ? 0 : c.height, m.rows, 80); }
  const x = c.getContext('2d');
  x.clearRect(0, 0, c.width, c.height);
  const d = x.createImageData(m.cols, m.rows);
  const body = XRAY_COL[3];
  for (let i = 0; i < m.data.length; i++) {
    const v = m.data[i];
    if (!v) continue;
    const col = v === 2 ? XRAY_COL[4] : body;
    d.data[i * 4] = col[0]; d.data[i * 4 + 1] = col[1]; d.data[i * 4 + 2] = col[2]; d.data[i * 4 + 3] = 255;
  }
  x.putImageData(d, 0, 0);
  return c;
}
// il riquadro disegnato si muove morbido (i colpi usano sempre la sagoma vera, senza ritardo)
function calmBox(m) {
  const M = m.man, b = m.box;
  if (!M) return b;
  if (M.drawn !== m) {
    const p = M.calm;
    M.calm = p && Math.abs(b.h - p.h) < p.h * 0.3 && Math.abs(b.w - p.w) < p.w * 0.4 ? { x: p.x + (b.x - p.x) * 0.6, y: p.y + (b.y - p.y) * 0.6, w: p.w + (b.w - p.w) * 0.4, h: p.h + (b.h - p.h) * 0.4 } : { ...b };
    M.drawn = m;
  }
  return M.calm;
}
function drawLive() {
  if (!hitboxOn()) return;
  const V = vision.liveView();
  if (!V) return;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.font = '600 10px system-ui, sans-serif';
  ctx.lineWidth = 1.5;
  for (const it of V.list) {
    if (it.alt) continue;
    const m = it.m, ox = it.dx, oy = it.dy, b = calmBox(m);
    // la mappa è nell'immagine da cui viene (con il suo zoom): la porto allo zoom di adesso
    ctx.save();
    if (it.z !== 1) { ctx.translate(V.C.x, V.C.y); ctx.scale(1 / it.z, 1 / it.z); ctx.translate(-V.C.x, -V.C.y); }
    ctx.globalAlpha = it.stale ? 0.16 : 0.42;
    ctx.drawImage(liveImg(m), 0, 0, m.cols, m.rows, m.x0 + ox, m.y0 + oy, m.cols * m.step, m.rows * m.step);
    ctx.globalAlpha = it.stale ? 0.45 : 0.95;
    ctx.strokeStyle = it.stale ? '#9aa4ae' : '#fff';
    // una sagoma che non vale più resta solo un'ombra: niente riquadro né scritte
    if (it.stale) { ctx.restore(); continue; }
    ctx.strokeRect(b.x + ox, b.y + oy, b.w, b.h);
    if (m.head) {
      ctx.strokeStyle = '#ffdc40';
      ctx.beginPath();
      ctx.arc(m.head.x + ox, m.head.y + oy, m.head.r, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (!A.infoOn) { ctx.restore(); continue; }
    ctx.fillStyle = '#fff';
    const lab = `${m.posed ? 'sagoma' : 'riserva'} ${Math.round(it.age)} ms${it.reg != null ? ' · ritrovata' : ox || oy ? ' · prevista' : ''}`;
    ctx.fillText(lab, b.x + ox, Math.max(10, b.y + oy - 4));
    ctx.restore();
  }
  ctx.restore();
}

function drawXray(now) {
  drawAssist();
  drawLive();
  const X = A.xray;
  if (!X || !hitboxOn()) return;
  const age = now - X.at;
  if (age > 1800) { A.xray = null; return; }
  const fade = age < 1200 ? 1 : 1 - (age - 1200) / 600;
  ctx.save();
  if (X.img) {
    ctx.globalAlpha = 0.5 * fade;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(X.img, 0, 0, X.img.width * X.step, X.img.height * X.step);
  }
  ctx.globalAlpha = fade;
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = X.hit ? '#33e178' : '#fff';
  ctx.beginPath();
  ctx.arc(X.x, X.y, 9, 0, Math.PI * 2);
  ctx.moveTo(X.x - 15, X.y); ctx.lineTo(X.x - 5, X.y);
  ctx.moveTo(X.x + 5, X.y); ctx.lineTo(X.x + 15, X.y);
  ctx.moveTo(X.x, X.y - 15); ctx.lineTo(X.x, X.y - 5);
  ctx.moveTo(X.x, X.y + 5); ctx.lineTo(X.x, X.y + 15);
  ctx.stroke();
  // il punto esatto del colpo (un pixel) e chi l'ha deciso
  ctx.fillStyle = X.hit ? '#33e178' : '#fff';
  ctx.fillRect(X.x - 1, X.y - 1, 2, 2);
  if (X.how && A.infoOn) {
    ctx.font = '600 10px system-ui, sans-serif';
    ctx.fillText(X.how, X.x + 12, X.y + 24);
  }
  ctx.restore();
}

// vibrazione forte quando colpisci qualcuno (una sola volta, anche se poi arriva la conferma dell'host)
function hitHaptic(head) {
  A.hitBuzzAt = performance.now();
  haptic(head ? 'head' : 'hit');
}

// Chi è la persona colpita? Lo dicono i vestiti scansionati prima della partita: chi non è vestito
// come un giocatore non prende danno e non ne fa prendere a nessuno.
function whoIsIt(aim, shot) {
  // arena: il riconoscimento ha detto che lì c'è una persona; quale soldato è lo sa il disegno
  if (A.camMode === 'arena') return shot.who ? (shot.who.s.dead ? { why: 'dead' } : { t: shot.who.s }) : { why: 'nobody' };
  const s = A.S, m = me();
  // test della hitbox: vale chiunque
  if (!s || A.test) return { why: 'alone' };
  // chi è nel mirino vale sempre: di spalle o da lontano il telefono in mano non si vede
  const practice = A.camMode === 'practice';
  const others = s.players.filter(p => p.id !== A.pid && !p.spec && (practice ? p.on : p.inGame && !p.out));
  const foes = practice ? others : others.filter(p => isActive(p) && canHurt(m, p));
  const scanned = others.filter(p => p.sc), bare = foes.filter(p => !p.sc);
  if (scanned.length) {
    const t0 = performance.now(), mem = aim.man || clothMem(aim, shot), w = clothDb.who(mem, scanned.map(p => p.id), A.pid, t0);
    if (w && w.id) {
      let id = w.id;
      // due vestiti quasi uguali: tra loro decide da che parte guardano i telefoni
      if (w.near.length) id = chi.who({ labs: aim.labs, key: aim.track, b: shotDir(aim.x != null ? aim.x : cam.geom().W / 2).h, ids: [w.id, ...w.near] }, t0).id;
      const t = others.find(p => p.id === id);
      return practice || !isActive(t) || canHurt(m, t) ? { t } : { why: 'ally' };
    }
    // nessuno di quelli scansionati: può essere solo chi non si è fatto scansionare
    if (!bare.length) return { why: w ? 'nobody' : 'cloth' };
    if (bare.length === 1) return { t: bare[0] };
    foes.splice(0, foes.length, ...bare);
  }
  const now = performance.now(), seen = { labs: aim.labs, key: aim.track, b: shotDir(aim.x != null ? aim.x : cam.geom().W / 2).h, ids: others.map(p => p.id) };
  if (foes.length && others.length > 1) {
    // uno già eliminato che aspetta di rientrare, se è sicuro; se no l'avversario più probabile, subito
    const down = practice ? [] : others.filter(p => !isActive(p) && canHurt(m, p));
    if (down.length) { const v = chi.who({ ...seen, ids: [...foes, ...down].map(p => p.id) }, now), t = down.find(p => p.id === v.id); if (t && v.p > 0.9) return { t }; }
    const w = chi.who({ ...seen, ids: foes.map(p => p.id) }, now);
    if (practice && w.p < 0.8 && foes.length > 1) return { why: 'alone' };
    return { t: foes.find(p => p.id === w.id) };
  }
  if (foes.length === 1) return { t: foes[0] };
  // l'avversario c'è ma è appena stato eliminato (aspetta di rientrare): lo dico, non "non gioca"
  if (!foes.length) return { why: practice ? 'alone' : others.some(p => !isActive(p) && canHurt(m, p)) ? 'dead' : 'nobody' };
  return { why: 'nobody' };
}

// ---- vestiti (vedi abiti.js)
const clothDb = new Abiti(), CLOTH_KEY = 'fotone-abiti';
function clothSave() { try { localStorage.setItem(CLOTH_KEY, JSON.stringify({ room: A.room, at: Date.now(), list: clothDb.dump() })); } catch (e) {} }
function clothLoad() {
  clothDb.clear();
  try { const o = JSON.parse(localStorage.getItem(CLOTH_KEY) || 'null'); if (o && o.room === A.room && Date.now() - o.at < 12 * 3600e3) for (const q of o.list) clothDb.put(q.who, q.by, q.ver, q.v); } catch (e) {}
}
// scan: qualcuno ha scansionato un giocatore; sigreq: a un telefono manca una scansione; sig: la risposta dell'host
function clothNet(m) {
  if (m.t === 'sigreq') {
    if (A.isHost && A.net) for (const q of clothDb.dump()) if (q.who === m.who) A.net.pub('c', { t: 'sig', pid: A.pid, ...q });
    return;
  }
  if (!A.S || !P(m.who) || typeof m.ver !== 'string') return;
  if (clothDb.put(m.who, m.t === 'sig' && typeof m.by === 'string' ? m.by : m.pid, m.ver, m.v)) clothSave();
}
const clothAsk = new Map();
setInterval(() => {
  if (!A.S || A.isHost || !A.net) return;
  for (const p of A.S.players) if (p.sc && !clothDb.has(p.id) && Date.now() - (clothAsk.get(p.id) || 0) > 4000) { clothAsk.set(p.id, Date.now()); A.net.pub('c', { t: 'sigreq', pid: A.pid, who: p.id }); }
}, 1000);

// Coi riconoscitori classici i vestiti si leggono qui, quattro volte al secondo (l'occhio lo fa da sé)
const clothMems = new Map(), clothCv = document.createElement('canvas');
let clothAt = 0;
function clothTick(now) {
  if (vision.eyeOn || vision.mode !== 'sagoma' || now - clothAt < (vision.slow ? 600 : 250)) return;
  clothAt = now;
  for (const [k, q] of clothMems) if (now - q.at > 5000) clothMems.delete(k);
  const V = vision.liveView();
  if (!V) return;
  const g = cam.geom(), S = 160;
  if (clothCv.width !== S) clothCv.width = clothCv.height = S;
  const x = clothCv.getContext('2d', { willReadFrequently: true });
  for (const it of V.list.filter(i => !i.stale && !i.alt && i.m.hu !== false && !i.m.scout).slice(0, 4)) {
    const m = it.m, sx = c => V.C.x + (m.x0 + c * m.step + it.dx - V.C.x) / it.z, sy = r => V.C.y + (m.y0 + r * m.step + it.dy - V.C.y) / it.z;
    const X = sx(0), Y = sy(0), W = sx(m.cols) - X, H = sy(m.rows) - Y, s = S / Math.max(W, H);
    if (!(W > 8 && H > 16)) continue;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.translate((g.W / 2 - X) * s, (g.H / 2 - Y) * s);
    x.rotate(-g.rot * Math.PI / 180);
    x.scale(g.k * s, g.k * s);
    try { x.drawImage(cam.video, -g.vw / 2, -g.vh / 2, g.vw, g.vh); } catch (e) { return; }
    const z = m.step / it.z * s, c = clothes(m.data, m.cols, m.rows, Y < 3, x.getImageData(0, 0, S, S).data, S, S, (a, b) => ({ x: a * z, y: b * z }), z);
    const mem = clothMems.get(m.id) || {};
    clothMems.set(m.id, mem);
    Object.assign(mem, { at: now, box: { x: X, y: Y, w: W, h: H } });
    remember(mem, c, now, !!m.player);
  }
}
function clothMem(aim, shot) {
  const m = clothMems.get(aim.track);
  if (m || !shot) return m || null;
  const now = performance.now();
  return [...clothMems.values()].filter(q => now - q.at < 900 && shot.px > q.box.x && shot.px < q.box.x + q.box.w && shot.py > q.box.y && shot.py < q.box.y + q.box.h).sort((a, b) => a.box.w * a.box.h - b.box.w * b.box.h)[0] || null;
}

// ---- scansione di un giocatore: davanti, poi di spalle
const CLOTH_N = 8;
async function startCloth(who) {
  const p = P(who);
  if (!p) return;
  askMotion();
  A.cl = { who, name: p.name, state: 'load', got: [[], []], side: 0, last: 0, t0: 0 };
  clothUi();
  await enterCamera('abiti');
}
function clothGo() { if (A.cl && A.cl.state === 'ready') { Object.assign(A.cl, { state: 'run', t0: performance.now() }); sfx.beep(false); clothUi(); } }
function clothUi() {
  const c = A.cl;
  if (!c) return;
  const n = `<b>${esc(c.name)}</b>`, left = c.state === 'turn' ? Math.max(1, Math.ceil((c.turnAt - performance.now()) / 1000)) : 0;
  const key = [c.state, c.side, left, c.lost].join();
  if (A._scanKey === key) return;
  A._scanKey = key;
  $('#scan-text').innerHTML = c.state === 'load' ? 'Carico il riconoscimento delle persone…'
    : c.state === 'ready' ? `Inquadra ${n} a 2 metri, dalla testa alle ginocchia, al centro. In giro non devono esserci altri vicino a lui.`
      : c.state === 'turn' ? `${n}, girati di spalle… ${left}`
        : c.lost ? `Non vedo ${n}: tienilo al centro, con la testa in vista.` : `${n} ${c.side ? 'di spalle' : 'davanti'}: tieni fermo…`;
  $('#scan-go').innerHTML = c.state === 'ready' ? '<button class="btn primary" data-act="cloth-go">Inizia</button>' : '';
}
function clothStep(now) {
  const c = A.cl;
  if (!c) return;
  if (c.state === 'load' && !vision.loading && cam.ready) c.state = 'ready';
  if (c.state === 'turn' && now > c.turnAt) { c.state = 'run'; c.side = 1; c.t0 = now; }
  if (c.state === 'run') {
    // la persona al centro dello schermo (la più grande)
    const g = cam.geom(), mid = b => b && b.x < g.W * 0.55 && b.x + b.w > g.W * 0.45 && b.y < g.H * 0.6 && b.y + b.h > g.H * 0.4;
    const L = vision.eyeOn ? vision.eyeMaps.filter(m => now - m.cap < 700).map(m => ({ mem: m.man, box: m.box })) : [...clothMems.values()].filter(q => now - q.at < 700).map(q => ({ mem: q, box: q.box }));
    const q = L.filter(o => mid(o.box)).sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h)[0], h = q && (q.mem.H || []).at(-1), got = c.got[c.side];
    // con la testa in vista il busto si trova bene; se proprio non si riconosce, dopo 5 secondi va bene lo stesso
    if (h && h.at > Math.max(c.last, c.t0) + 150 && (h.head || now - Math.max(c.t0, c.last) > 5000)) { got.push(h.L); c.last = h.at; sfx.tick(false); }
    c.lost = now - Math.max(c.t0, c.last) > 2000;
    $('#scan-bar').style.width = ((c.side * CLOTH_N + got.length) / (2 * CLOTH_N) * 100).toFixed(0) + '%';
    if (got.length >= CLOTH_N) {
      if (!c.side) { c.state = 'turn'; c.turnAt = now + 4000; sfx.beep(true); } else { clothDone(c); return; }
    }
  }
  clothUi();
}
async function clothDone(c) {
  exitCamera();
  show('lobby');
  const m = { t: 'scan', who: c.who, ver: uid().slice(0, 8), v: [...pick(c.got[0], 3), ...pick(c.got[1], 3)] };
  clothDb.put(m.who, A.pid, m.ver, m.v);
  clothSave();
  // tutti i telefoni la ricevono; l'host segna che c'è
  if (A.isHost && A.net) A.net.pub('c', { ...m, pid: A.pid });
  send(m);
  sfx.hitConfirm();
  renderLobby();
  const s = A.S, tw = s ? clothDb.twins(c.who, s.players.filter(p => !p.spec).map(p => p.id), A.pid).map(i => P(i)).filter(Boolean) : [];
  if (tw.length) modal('Vestiti troppo simili', `<p>${esc(c.name)} è vestito quasi come ${esc(tw.map(p => p.name).join(', '))}: il gioco può confonderli. Meglio se uno dei due cambia maglia.</p>`, [{ label: 'Ok', primary: true }]);
  else toast(`Vestiti di ${c.name} registrati`);
}

// ---- chi è chi (vedi chi.js): ogni telefono dice agli altri dove guarda e in che direzioni vede persone
const chi = new Chi();
function dirIn(m) {
  const now = performance.now();
  if (!A.S || !A.S.players.some(p => p.id === m.pid)) return;
  chi.dir(m.pid, m.h, m.s, now);
  if (Array.isArray(m.k)) for (const q of m.k.slice(0, 4)) if (q && typeof q.id === 'string' && q.id !== A.pid) chi.tip(m.pid, q.id, q.labs, now);
}
let dirAt = 0, dirH = null, dirN = 0, tipAt = 0;
function dirTick() {
  const s = A.S;
  if (!s || A.test || s.settings.det !== 'sagoma' || !cam.ready || (A.camMode !== 'game' && A.camMode !== 'practice')) return;
  const others = s.players.filter(p => p.id !== A.pid && !p.spec && p.on);
  if (!others.length) return;
  const now = performance.now(), ids = others.map(p => p.id), hd = geo.heading, dirs = [];
  // le persone che vedo adesso (con l'occhio: l'inquadratura migliore di ognuna)
  const best = new Map();
  for (const m of vision.eyeSolo ? vision.eyeMaps : vision.tracks || []) { const b = best.get(m.id); if (!b || (m.side || 0) > (b.side || 0)) best.set(m.id, m); }
  for (const m of best.values()) {
    if (!m.box || (m.cap && now - m.cap > 600)) continue;
    const b = shotDir(m.box.x + m.box.w / 2).h;
    if (b !== null) dirs.push(Math.round(b));
    chi.see({ labs: m.cut && m.cut.t ? null : m.labs, view: m.side || 1, key: m.id, b, tel: m.tel > 0 || m.player, ids }, now);
  }
  // in due non serve dirsi niente
  if (others.length < 2 || !A.net || (hd === null && !dirs.length)) return;
  const tip = now - tipAt > 2000;
  if (!tip && now - dirAt < 900 && dirH !== null && hd !== null && Math.abs((hd - dirH + 540) % 360 - 180) < 5 && dirN === dirs.length) return;
  const m = { t: 'dir', pid: A.pid, h: hd === null ? null : Math.round(hd), s: dirs.slice(0, 4) };
  if (tip) { tipAt = now; const k = chi.known(ids, now); if (k.length) m.k = k.map(q => ({ id: q.id, labs: q.labs })); }
  dirAt = now; dirH = hd; dirN = dirs.length;
  A.net.pub('c', m);
}
setInterval(dirTick, 300);

// direzione (gradi da nord) del punto colpito e distanza stimata dall'altezza della persona
function shotDir(px, box) {
  const g = cam.geom();
  const f = Math.max(g.vw, g.vh) * 0.74 * g.k; // focale in pixel dello schermo (campo visivo ~68°)
  const hd = geo.heading;
  const h = hd === null ? null : (hd + Math.atan((px - g.W / 2) / f) * 180 / Math.PI + 360) % 360;
  let d = null;
  if (box && box.y > 4 && box.y + box.h < g.H - 4 && box.h > 10) d = Math.round((1.7 * f / box.h) * 10) / 10;
  return { h, d };
}

const DIRS = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ovest', 'ovest', 'nord-ovest'];
function dirName(h) {
  return `${DIRS[Math.round(h / 45) % 8]} (${Math.round(h)}°)`;
}

// ---------------------------------------------------------------- posizione (metodo "Persone + posizione")
function gpsWanted() {
  const s = A.S, m = me();
  return !!(A.room && s && s.settings.det === 'gps' && m && !m.spec);
}

function gpsStatusHtml() {
  const f = geo.fresh;
  let pos;
  if (geo.err === 'denied') pos = '<b class="bad">negata</b> · dai il permesso alla posizione per questo sito nelle impostazioni del browser';
  else if (geo.err === 'nosupport') pos = '<b class="bad">non disponibile</b> su questo telefono';
  else if (!f) pos = '<b class="warn">la sto cercando…</b>';
  else if (f.ac <= 20) pos = `<b class="ok">ok</b> · precisione ${Math.round(f.ac)} m`;
  else pos = `<b class="warn">poco precisa</b> · ${Math.round(f.ac)} m: vai all’aperto`;
  const hd = geo.heading;
  const comp = hd === null ? '<b class="warn">alza il telefono e muovilo un po’</b>' : `<b class="ok">ok</b> · la fotocamera guarda verso ${dirName(hd)}`;
  const btn = geo.err || !f || hd === null ? `<button class="btn sm" data-act="gps">${icon('gps')}Attiva posizione e bussola</button>` : '';
  return `<div>Posizione: ${pos}</div><div>Bussola: ${comp}</div>${btn}`;
}

let gpsLastSend = 0;
async function gpsTick() {
  if (!gpsWanted()) { if (geo.on) geo.stop(); return; }
  if (!geo.on && geo.err !== 'denied' && geo.err !== 'nosupport') geo.start();
  const el = $('#gps-st');
  if (el) el.innerHTML = gpsStatusHtml();
  const f = geo.fresh;
  if (!f) return;
  const now = Date.now();
  if (now - gpsLastSend < (A.S.phase === 'play' ? 900 : 2500)) return;
  gpsLastSend = now;
  const v = { la: f.la, lo: f.lo, ac: Math.round(f.ac * 10) / 10 };
  if (A.isHost) { send({ t: 'pos', me: v }); return; }
  if (!A.S.hk || !A.net) return;
  try {
    if (!A.keys) A.keys = makeKeys();
    const keys = await A.keys;
    if (!keys) return;
    send({ t: 'pos', ...(await seal(keys, A.S.hk, v)) });
  } catch (e) {}
}
setInterval(gpsTick, 500);

function renderGads() {
  const gs = curGadgets();
  const show = A.camMode === 'game' || A.camMode === 'solo' || A.camMode === 'arena';
  $('#gads').innerHTML = show ? gs.map((g, i) => `<button class="gad" data-gad="${i}" aria-label="${GADGETS[g].name}"><div class="cd"></div>${icon(g)}<span class="t"></span></button>`).join('') : '';
}

function useGadget(i) {
  const gk = curGadgets()[i];
  if (!gk) return;
  const now = Date.now();
  if ((A.localCd[gk] || 0) > now) return;
  if (A.camMode === 'game' && !(A.S?.phase === 'play' && isActive(me()))) return;
  if (A.camMode === 'solo' && !(drones && drones.running)) return;
  if (A.camMode === 'arena' && !(arena && arena.running)) return;
  A.localCd[gk] = now + GADGETS[gk].cd * 1000;
  if (gk === 'gelo') { A.frozenUntil = now + 6000; A.ammo = WEAPONS[curWeapon()].mag; A.reloadUntil = 0; gun.cancelReload(); if (A.aimHeld != null) setAds(true); }
  sfx.gadget();
  buzz(40);
  if (A.camMode === 'arena') { arena.gadget(gk); if (gk === 'scudo') sfx.shield(); popMsg(GADGETS[gk].name, '#33e1c1'); return; }
  if (A.camMode === 'solo') { drones.gadget(gk); popMsg(GADGETS[gk].name, '#33e1c1'); return; }
  send({ t: 'gad', g: gk });
  if (gk !== 'scudo') popMsg(GADGETS[gk].name, '#33e1c1');
}

// cambia uno stile solo se è diverso (scrivere gli stili a ogni fotogramma rallenta il telefono)
function setSty(el, prop, val) {
  const c = el._sty || (el._sty = {});
  if (c[prop] === val) return;
  c[prop] = val;
  if (prop.startsWith('--')) el.style.setProperty(prop, val);
  else el.style[prop] = val;
}

// la riga coi numeri del Test (e dell'arena)
function testChip() {
  const t = A.ts || { n: 0 };
  return `<span class="chip xray">${A.camMode === 'arena' ? 'Arena' : 'Test'} v${APP_VERSION} · ${Math.round(A.fps || 0)} fps · ${esc(vision.eyeTxt)}${A.xrayOn ? '<i style="background:#33e178"></i>corpo<i style="background:#ffdc40"></i>testa' : ''}${t.n ? ` · presi ${t.hit}/${t.n} · colpo ${t.ms} ms${t.src === 'subito' ? '' : (t.by === 'occhio' ? ' (occhio' : t.by === 'rapido' ? ' (controllo rapido' : t.by === 'mappa' ? ' (sagoma appena arrivata' : ' (dal calcolo') + (t.why ? ': ' + (STALE_TXT[t.why] || t.why) : '') + ')'}${t.img != null ? ` · immagine ${t.img} ms` : ''}${t.calc != null ? ` · calcolo ${t.calc} ms${t.nc ? ' (' + t.nc + ')' : ''}` : ''}${scoutTxt()}` : ''}</span>`;
}

function renderHud() {
  const s = A.S;
  const g = $('#v-game');
  const now = Date.now();
  const hn = hostNow();
  const wk = curWeapon();

  // munizioni
  const w = WEAPONS[wk];
  const inf = A.frozenUntil > now;
  const an = inf ? '∞' : String(A.ammo);
  if ($('#ammo-n').textContent !== an) $('#ammo-n').textContent = an;
  const am = '/' + w.mag;
  if ($('#ammo-m').textContent !== am) $('#ammo-m').textContent = am;
  if ($('#ammo-w').textContent !== w.name) $('#ammo-w').textContent = w.name;
  const low = !inf && A.ammo <= Math.ceil(w.mag * 0.25);
  $('#ammo').classList.toggle('low', low);
  $('#ammo').classList.toggle('inf', inf);
  let warn = '';
  if (A.reloadUntil) warn = 'RICARICA…';
  else if (!inf && A.ammo <= 0) warn = 'RICARICA';
  else if (low) warn = 'POCHI COLPI';
  const aw = $('#ammo-warn');
  if (aw.textContent !== warn) { aw.textContent = warn; aw.classList.toggle('empty', warn !== 'POCHI COLPI'); }
  const rb = $('#btn-reload');
  rb.classList.toggle('loading', !!A.reloadUntil);
  rb.classList.toggle('need', !A.reloadUntil && low);
  setSty(rb, '--p', A.reloadUntil ? (1 - Math.max(0, A.reloadUntil - performance.now()) / (w.reload * 1000)).toFixed(3) : '0');
  $('#fire').classList.toggle('cold', !!A.reloadUntil || !canShoot());

  // gadget
  const gs = curGadgets();
  $$('#gads .gad').forEach((b, i) => {
    const gk = gs[i];
    const left = Math.max(0, (A.localCd[gk] || 0) - now);
    const cd = GADGETS[gk].cd * 1000;
    b.classList.toggle('wait', left > 0);
    setSty(b.querySelector('.cd'), 'transform', `scaleY(${(left / cd).toFixed(3)})`);
    const txt = left > 0 ? String(Math.ceil(left / 1000)) : '';
    const t = b.querySelector('.t');
    if (t.textContent !== txt) t.textContent = txt;
  });

  if (A.camMode === 'solo') return;
  if (A.camMode === 'arena') { arenaHud(); return; }
  if (A.camMode !== 'game' || !s) {
    setTxt($('#timer'), '');
    setTxt($('#score'), '');
    A._sc = null;
    setSty($('#hp-fill'), '--hp', '100');
    setTxt($('#hp-num'), '100');
    if (A._lv !== '') { A._lv = ''; $('#lives').innerHTML = ''; }
    if (A.camMode === 'practice' && vision.mode === 'sagoma' && (vision.loading || vision.sgPose === 'failed')) {
      const ch = `<span class="chip">${vision.loading ? 'Carico il riconoscimento delle persone…' + (vision.eyeDown != null ? ` ${vision.eyeDown}% (solo la prima volta)` : '') : 'Riconoscimento del corpo non disponibile: conta il riquadro della persona'}</span>`;
      if (A._ch !== ch) { A._ch = ch; $('#chips').innerHTML = ch; }
    } else if (A.camMode === 'practice' && !A.infoOn && (A.test || A.xrayOn)) {
      if (A._ch) { A._ch = ''; $('#chips').innerHTML = ''; }
    } else if (A.camMode === 'practice' && A.test) {
      const ch = testChip();
      if (A._ch !== ch) { A._ch = ch; $('#chips').innerHTML = ch; }
    } else if (A.camMode === 'practice' && A.xrayOn) {
      const xs = A.xs || { n: 0 };
      const ch = `<span class="chip xray">Hitbox<i style="background:#33e178"></i>corpo<i style="background:#ffdc40"></i>testa${xs.n ? ` · sul corpo ${xs.hit}/${xs.n} · ${xs.ms} ms` : ''}</span>`;
      if (A._ch !== ch) { A._ch = ch; $('#chips').innerHTML = ch; }
    } else if (A.camMode === 'practice' && s?.settings.mode === 'bomba') {
      // nella prova si vede in che stanza ti trova (per controllare le scansioni)
      const b = roomSense.best;
      const t = !(s.rooms || []).length ? 'Nessuna stanza scansionata'
        : roomSense.state === 'failed' ? 'Riconoscimento stanze non disponibile'
          : roomSense.state !== 'ready' ? 'Carico il riconoscimento stanze…'
            : roomSense.current ? `Sei in: ${esc(roomName(roomSense.current))}` : 'Stanza: non so';
      const ch = `<span class="chip room">${icon('casa')}${t}${b ? ` <small>${esc(b.name)} ${Math.round(b.s * 100)}%</small>` : ''}</span>`;
      if (A._ch !== ch) { A._ch = ch; $('#chips').innerHTML = ch; }
    } else if (A._ch) { A._ch = ''; $('#chips').innerHTML = ''; }
    renderBomb(s, null, hn);
    return;
  }
  const m = me();
  const st = s.settings;

  // tempo
  let tt = '';
  if (s.phase === 'countdown') tt = st.mode === 'dm' ? fmtTime(DM_TIME * 1000) : st.time ? fmtTime(st.time * 1000) : '';
  else if (s.endsAt) tt = fmtTime(s.endsAt - hn);
  const tm = $('#timer');
  if (tm.textContent !== tt) tm.textContent = tt;
  tm.classList.toggle('hurry', !!s.endsAt && s.endsAt - hn < 30000);

  // conto alla rovescia
  const cd = $('#countdown');
  if (s.phase === 'countdown') {
    const n = Math.ceil((s.startAt - hn) / 1000);
    if (n !== A.lastCount) {
      A.lastCount = n;
      if (n > 0 && n <= 5) {
        cd.innerHTML = `<span>${n}</span>`;
        cd.classList.add('on');
        sfx.beep(false);
      }
    }
  } else if (A.lastCount !== null && s.phase === 'play') {
    A.lastCount = null;
    cd.innerHTML = '<span style="font-size:20vmin">Via!</span>';
    setTimeout(() => { if (A.S?.phase === 'play') cd.classList.remove('on'); }, 700);
  }

  // punteggio
  const ps = s.players.filter(p => p.inGame);
  let sc = '';
  if (teamMode(st.mode)) {
    const k = [0, 1].map(t => ps.filter(p => p.team === t).reduce((n, p) => n + p.kills, 0));
    sc = `<span style="color:${TEAM_COLORS[0]}">${k[0]}</span> – <span style="color:${TEAM_COLORS[1]}">${k[1]}</span>`;
  } else if (st.mode === 'zombie') {
    sc = `Umani ${ps.filter(p => !p.zombie).length}`;
  } else if (m && m.inGame) sc = pts(m.kills);
  if (A._sc !== sc) { A._sc = sc; $('#score').innerHTML = sc; }

  if (!m || !m.inGame) { renderBomb(s, null, hn); return; }

  // vita
  const hpf = $('#hp-fill');
  setSty(hpf, '--hp', String(Math.max(0, (m.hp / m.max) * 100)));
  hpf.classList.toggle('low', m.hp / m.max <= 0.3);
  hpf.classList.toggle('shield', m.shieldUntil > hn);
  $('#vignette').classList.toggle('low', s.phase === 'play' && !m.dead && m.hp > 0 && m.hp / m.max <= 0.3);
  const hpn = String(Math.max(0, m.hp));
  if ($('#hp-num').textContent !== hpn) $('#hp-num').textContent = hpn;
  const lv = st.mode === 'zombie' && m.zombie ? '<span class="inf">zombie</span>' : '';
  if (A._lv !== lv) { A._lv = lv; $('#lives').innerHTML = lv; }

  // stati
  const chips = [];
  if (teamMode(st.mode)) chips.push(`<span class="chip team${m.team}">${TEAM_NAMES[m.team]}</span>`);
  if (st.mode === 'zombie') chips.push(m.zombie ? `<span class="chip zombie">${icon('teschio')}Zombie</span>` : '<span class="chip">Umano</span>');
  if (m.shieldUntil > hn) chips.push(`<span class="chip scudo">${icon('scudo')}${Math.ceil((m.shieldUntil - hn) / 1000)}</span>`);
  if (m.odUntil > hn) chips.push(`<span class="chip potenza">${icon('potenza')}×2 ${Math.ceil((m.odUntil - hn) / 1000)}</span>`);
  if (A.frozenUntil > now) chips.push(`<span class="chip gelo">${icon('gelo')}${Math.ceil((A.frozenUntil - now) / 1000)}</span>`);
  if (st.det === 'gps') {
    const f = geo.fresh;
    if (!f) chips.push('<span class="chip" style="color:#ffc940">Niente GPS</span>');
    else if (f.ac > 20) chips.push(`<span class="chip" style="color:#ffc940">GPS ±${Math.round(f.ac)} m</span>`);
    if (geo.heading === null) chips.push('<span class="chip" style="color:#ffc940">Niente bussola</span>');
  }
  if (vision.mode === 'sagoma' && vision.loading) chips.push('<span class="chip">Carico il riconoscimento delle persone…</span>');
  if (!A.isHost && Date.now() - A.lastStateAt > 8000) chips.push('<span class="chip" style="color:#ff6b81">L’host non risponde</span>');
  const ch = chips.join('');
  if (A._ch !== ch) { A._ch = ch; $('#chips').innerHTML = ch; }
  g.classList.toggle('zombie', st.mode === 'zombie' && m.zombie && !m.dead);
  renderBomb(s, m, hn);

  // cassa
  const drop = $('#drop');
  const showDrop = s.phase === 'play' && s.drop && isActive(m) && s.drop.until > hn;
  if (showDrop) {
    const key = s.drop.id + Math.ceil((s.drop.until - hn) / 1000);
    if (A._drop !== key) {
      A._drop = key;
      drop.innerHTML = `<button data-act="claim">${icon('cassa')}<span>Cassa: ${esc(DROPS[s.drop.kind])}<small>Toccala per prima! ${Math.ceil((s.drop.until - hn) / 1000)} s</small></span></button>`;
    }
    drop.classList.add('on');
  } else if (drop.classList.contains('on')) { drop.classList.remove('on'); A._drop = ''; }

  // eliminato
  const dead = $('#dead');
  const isDead = s.phase === 'play' && (m.dead || m.out);
  g.classList.toggle('dead', isDead);
  if (isDead) {
    const killer = P(m.killer);
    let key, html;
    if (m.out) {
      key = 'out';
      html = `<div class="box"><h2>Sei fuori!</h2><p>${killer ? `Ti ha eliminato <b style="color:${pColor(killer)}">${esc(killer.name)}</b>. ` : ''}Hai una vita sola: guarda come va a finire.</p><button class="btn" data-act="board">${icon('board')}Classifica</button></div>`;
    } else {
      const n = Math.max(0, Math.ceil((m.respAt - hn) / 1000));
      key = 'd' + n + m.killer;
      html = `<div class="box"><h2>${A.infected ? 'Sei diventato zombie!' : 'Eliminato!'}</h2>
        <p>${killer ? `Da <b style="color:${pColor(killer)}">${esc(killer.name)}</b>` : ''}</p><div class="n">${n}</div><p>Torna alla tua base e aspetta.</p></div>`;
    }
    if (A.deadKey !== key) { A.deadKey = key; dead.innerHTML = html; }
    dead.classList.add('on');
  } else if (A.deadKey) {
    A.deadKey = '';
    dead.classList.remove('on');
  }
}

// ---------------------------------------------------------------- modalità Assalto in partita
function bombRole() {
  const B = A.S?.bomb, m = me();
  if (!B || !m || !m.inGame) return null;
  return m.team === B.def ? 'def' : 'att';
}

// cosa può fare adesso questo attaccante col pulsante: piazzare, raccogliere o niente
function bombAction() {
  const s = A.S, B = s?.bomb, m = me();
  if (A.camMode !== 'game' || !B || s.phase !== 'play' || B.phase !== 'attack' || !isActive(m) || m.team === B.def) return null;
  if (B.carrier === A.pid) return 'plant';
  if (!B.carrier && B.drop) return 'pick';
  return null;
}

// il disinnescatore a terra si vede nella stanza dove è caduto (o ovunque, se non si sa quale)
const dropHere = B => !!(B.drop && (!B.drop.room || inRoom(B.drop.room)));

function actionReady(kind) {
  const B = A.S?.bomb;
  if (!kind || bombAction() !== kind) return false;
  if (kind === 'plant') return inRoom(B.room);
  return dropHere(B) && dropView.inView(canvas.clientWidth, canvas.clientHeight);
}

function bombFrame(now, W, H) {
  const s = A.S, B = s?.bomb;
  if (!B) { defuser.hide(); dropView.hide(); return; }
  const hn = hostNow();
  // il disinnescatore lo vedono i difensori arrivati nella stanza giusta
  const showDef = s.phase === 'play' && B.phase === 'planted' && bombRole() === 'def' && isActive(me()) && inRoom(B.room);
  if (showDef) {
    defuser.show();
    defuser.frame(ctx, W, H, now, Math.ceil((B.boomAt - hn) / 1000), B.hp / B.max);
  } else defuser.hide();
  // quello caduto a terra lo vedono gli attaccanti nella stanza dove è caduto
  if (bombAction() === 'pick' && dropHere(B)) {
    dropView.show();
    dropView.frame(ctx, W, H, now, 0, 1);
  } else dropView.hide();
  // chi lo porta dice all'host in che stanza è (così se cade si sa dove)
  if (B.carrier === A.pid && B.phase === 'attack' && roomSense.current && (roomSense.current !== A.whereSent || now - (A.whereAt || 0) > 2000)) {
    A.whereSent = roomSense.current;
    A.whereAt = now;
    send({ t: 'where', room: roomSense.current });
  }
  // piazzare o raccogliere: si tiene premuto per qualche secondo
  if (A.plant) {
    const kind = A.plant.kind;
    if (!actionReady(kind)) {
      A.plant = null;
      popMsg(kind === 'plant' ? 'Piazzamento interrotto' : 'Non l’hai raccolto', '#ffc940');
    } else {
      const p = (now - A.plant.t0) / ((kind === 'plant' ? BOMB.plant : BOMB.pick) * 1000);
      const k = Math.floor(p * 6);
      if (k !== A.plant.k) { A.plant.k = k; sfx.tick(false); buzz(15); }
      if (p >= 1) {
        A.plant = null;
        send({ t: kind === 'plant' ? 'plant' : 'pickup' });
      }
    }
  }
  // bip sempre più fitti mentre il disinnescatore lavora
  if (s.phase === 'play' && B.phase === 'planted') {
    const sec = Math.ceil((B.boomAt - hn) / 1000);
    if (sec !== A.boomSec) { A.boomSec = sec; if (sec > 0) sfx.tick(sec <= 5); }
  }
}

function renderBomb(s, m, hn) {
  const el = $('#bomb'), pb = $('#btn-plant');
  const B = s?.bomb;
  if (!B || A.camMode !== 'game' || !m || !m.inGame || (s.phase !== 'play' && s.phase !== 'countdown')) {
    if (A._bomb !== '') { A._bomb = ''; el.innerHTML = ''; el.className = 'bomb'; $('#v-game').classList.remove('has-bomb'); }
    pb.classList.remove('on');
    return;
  }
  const role = m.team === B.def ? 'def' : 'att';
  const room = `<b>${esc(B.name)}</b>`;
  const carrier = P(B.carrier);
  let cls = 'bomb on ' + role, html = '';
  if (s.phase === 'countdown') {
    html = role === 'def' ? `Difendete: ${room}` : `Attaccate: ${room}`;
  } else if (B.phase === 'setup') {
    const n = Math.max(0, Math.ceil((B.setupEnds - hn) / 1000));
    html = role === 'def' ? `Correte in ${room}! <span class="n">${n}</span>` : `I difensori si posizionano… <span class="n">${n}</span>`;
  } else if (B.phase === 'attack') {
    const dr = B.drop ? (B.drop.room ? `in <b>${esc(B.drop.name)}</b>` : `dove è caduto <b>${esc(P(B.drop.by)?.name || '?')}</b>`) : '';
    if (role === 'def') html = B.drop ? `Difendete ${room} · disinnescatore a terra ${dr}` : `Difendete ${room}`;
    else if (B.carrier === A.pid) html = `Piazza il disinnescatore in ${room}`;
    else if (B.drop) html = `Disinnescatore a terra ${dr}: raccoglietelo!`;
    else html = carrier ? `Scorta <b>${esc(carrier.name)}</b> in ${room}` : `Andate in ${room}`;
  } else if (B.phase === 'planted') {
    cls += ' armed';
    const n = Math.max(0, Math.ceil((B.boomAt - hn) / 1000));
    html = role === 'def' ? `Distruggete il disinnescatore in ${room} <span class="n">${n}</span>` : `Piazzato! Difendetelo <span class="n">${n}</span>`;
  }
  let where = '';
  if (s.phase === 'play' && isActive(m)) {
    if (roomCheckable(B.room)) {
      const cur = roomSense.current;
      where = cur ? `Sei in: ${esc(roomName(cur))}` : roomSense.state === 'ready' ? 'Stanza: non so' : 'Riconosco la stanza…';
    } else if (s.settings.roomCheck !== false) where = 'Stanza non verificabile: vale la parola';
  }
  const key = cls + html + where;
  if (A._bomb !== key) {
    A._bomb = key;
    el.className = cls;
    $('#v-game').classList.add('has-bomb');
    el.innerHTML = `<div class="bt">${html}</div>${where ? `<small>${icon('casa')}${where}</small>` : ''}`;
  }
  const kind = bombAction();
  pb.classList.toggle('on', !!kind);
  if (kind) {
    const ok = actionReady(kind);
    pb.classList.toggle('ready', ok);
    const p = A.plant ? Math.min(1, (performance.now() - A.plant.t0) / ((A.plant.kind === 'plant' ? BOMB.plant : BOMB.pick) * 1000)) : 0;
    pb.style.setProperty('--p', p.toFixed(3));
    let lbl;
    if (A.plant) lbl = 'TIENI PREMUTO…';
    else if (kind === 'plant') lbl = ok ? 'PIAZZA' : `VAI IN ${B.name.toUpperCase()}`;
    else lbl = ok ? 'RACCOGLI' : dropHere(B) ? 'INQUADRALO' : `VAI IN ${B.drop.name.toUpperCase()}`;
    const sp = pb.querySelector('span');
    if (sp.textContent !== lbl) sp.textContent = lbl;
  }
}

function openBoard(on) {
  A.boardOpen = on;
  $('#board').classList.toggle('on', on);
  if (on) renderBoard();
}

function renderBoard() {
  const s = A.S;
  if (!s) return;
  const st = s.settings;
  const ps = rank(s.players.filter(p => p.inGame));
  const spectator = $('#v-game').classList.contains('spectate');
  const hn = hostNow();
  let h = `<div class="board-inner"><div class="board-head"><h2>Classifica</h2><span class="bt">${s.endsAt ? fmtTime(s.endsAt - hn) : ''}</span>
    ${spectator ? `<button class="icon-btn glass" data-act="exit" aria-label="Esci">${icon('x')}</button>` : `<button class="icon-btn glass" data-act="board-close" aria-label="Chiudi">${icon('x')}</button>`}</div>`;
  if (s.phase === 'countdown') h += `<p class="muted">La partita inizia tra ${Math.max(0, Math.ceil((s.startAt - hn) / 1000))} secondi…</p>`;
  if (s.bomb) {
    const B = s.bomb;
    const ph = { setup: 'i difensori si posizionano', attack: 'gli attaccanti cercano di piazzare', planted: `disinnescatore piazzato (${Math.round((B.hp / B.max) * 100)}%)`, done: 'finita' }[B.phase] || '';
    h += `<p class="muted">Stanza: <b>${esc(B.name)}</b> · difendono i <b style="color:${TEAM_COLORS[B.def]}">${TEAM_NAMES[B.def]}</b> · ${ph}${B.carrier && B.phase === 'attack' ? ` · disinnescatore: ${esc(P(B.carrier)?.name || '?')}` : ''}${B.drop && B.phase === 'attack' ? ` · disinnescatore a terra${B.drop.name ? ' in ' + esc(B.drop.name) : ''}` : ''}</p>`;
  }
  if (teamMode(st.mode)) {
    const k = [0, 1].map(t => ps.filter(p => p.team === t).reduce((n, p) => n + p.kills, 0));
    h += `<div class="team-tot"><div class="t0">${TEAM_NAMES[0]}<b>${k[0]}</b></div><div class="t1">${TEAM_NAMES[1]}<b>${k[1]}</b></div></div>`;
  } else if (st.mode === 'zombie') {
    h += `<div class="team-tot"><div class="h">Umani<b>${ps.filter(p => !p.zombie).length}</b></div><div class="z">Zombie<b>${ps.filter(p => p.zombie).length}</b></div></div>`;
  }
  h += '<div class="brow hd"><span>#</span><span>Giocatore</span><span style="text-align:center">Punti</span><span style="text-align:center">Morti</span><span>Vita</span></div>';
  h += ps.map((p, i) => {
    const status = p.out ? '<span class="muted">fuori</span>' : p.dead ? `<span class="muted">rientra ${Math.max(0, Math.ceil((p.respAt - hn) / 1000))}s</span>` : `<div class="minihp"><i style="width:${Math.max(0, (p.hp / p.max) * 100)}%;background:${pColor(p)}"></i></div>`;
    return `<div class="brow${p.dead || p.out ? ' dead' : ''}${p.id === A.pid ? ' me' : ''}"><span class="pos">${i + 1}</span><span class="nm"><i style="--c:${pColor(p)}"></i>${esc(p.name)}${p.on ? '' : ' <span class="muted">(offline)</span>'}</span><span class="k">${p.kills}</span><span class="k">${p.deaths}</span><span>${status}</span></div>`;
  }).join('');
  if (A.isHost && (s.phase === 'play' || s.phase === 'countdown')) h += `<p style="margin-top:16px"><button class="btn" data-act="stop-game">Termina la partita adesso</button></p>`;
  h += '</div>';
  $('#board').innerHTML = h;
}
setInterval(() => { if (A.boardOpen && A.camMode === 'game') renderBoard(); }, 500);

// ---------------------------------------------------------------- risultati
function winnerText(s) {
  const w = s.winner || { type: 'draw' };
  if (w.type === 'player') { const p = P(w.id); return { t: `Vince ${p ? p.name : '?'}!`, c: pColor(p) }; }
  if (w.type === 'team') return { t: `Vincono i ${TEAM_NAMES[w.team]}!`, c: TEAM_COLORS[w.team] };
  if (w.type === 'humans') return { t: 'Gli umani resistono!', c: '#ffffff' };
  if (w.type === 'zombies') return { t: 'Vincono gli zombie!', c: ZOMBIE_COLOR };
  return { t: 'Pareggio!', c: '#ffffff' };
}

function bombWhy(s) {
  const w = s.winner, B = s.bomb;
  if (!w || !w.why || !B) return '';
  const by = P(w.by);
  switch (w.why) {
    case 'boom': return `Il disinnescatore piazzato da ${by ? by.name : '?'} in ${B.name} ha finito il suo lavoro: vincono gli attaccanti.`;
    case 'destroyed': return `${by ? by.name : '?'} ha distrutto il disinnescatore in ${B.name}: vincono i difensori.`;
    case 'time': return `Tempo scaduto: il disinnescatore non è stato piazzato in ${B.name}.`;
    case 'elim': return w.team === B.def ? 'Gli attaccanti sono stati tutti eliminati.' : 'I difensori sono stati tutti eliminati.';
  }
  return '';
}

function iWon(s) {
  const m = me();
  const w = s.winner;
  if (!m || !m.inGame || !w) return null;
  if (w.type === 'player') return w.id === m.id;
  if (w.type === 'team') return m.team === w.team;
  if (w.type === 'humans') return !m.zombie;
  if (w.type === 'zombies') return m.zombie;
  return null;
}

function renderEnd(fresh) {
  const s = A.S;
  if (!s) return;
  const ps = rank(s.players.filter(p => p.inGame));
  // tutti contro tutti a una vita: primo è chi è rimasto in piedi
  if (s.settings.mode === 'ffa' && s.winner?.type === 'player') ps.sort((a, b) => (b.id === s.winner.id) - (a.id === s.winner.id));
  const wt = winnerText(s);
  const won = iWon(s);
  if (fresh) { if (won) sfx.win(); else if (won === false) sfx.lose(); }
  const m = me();
  const myPos = m ? ps.findIndex(p => p.id === m.id) + 1 : 0;
  const why = bombWhy(s);
  $('#end-head').innerHTML = `<p class="sub">${esc(MODES[s.settings.mode].name)} · partita finita</p><h1 style="color:${wt.c}">${esc(wt.t)}</h1>${why ? `<p class="why">${esc(why)}</p>` : ''}
    ${m && m.inGame ? `<p class="me-res">${won ? 'Hai vinto!' : won === false ? 'Sarà per la prossima!' : ''} ${(s.settings.mode === 'ffa' || s.settings.mode === 'dm') && myPos ? `Posizione: ${myPos}°` : ''}</p>` : ''}`;
  const top = [ps[1], ps[0], ps[2]];
  $('#podium').innerHTML = teamMode(s.settings.mode)
    ? [0, 1].map(t => { const k = ps.filter(p => p.team === t).reduce((n, p) => n + p.kills, 0); return `<div class="pod"><span class="who" style="color:${TEAM_COLORS[t]}">${TEAM_NAMES[t]}</span><div class="blk" style="height:${s.winner?.team === t ? 130 : 90}px;background:${TEAM_COLORS[t]}">${k}</div><span class="k">eliminazioni</span></div>`; }).join('')
    : top.map((p, i) => p ? `<div class="pod p${[2, 1, 3][i]}"><span class="who">${esc(p.name)}</span><div class="blk">${[2, 1, 3][i]}</div><span class="k">${pts(p.kills)}</span></div>` : '<div></div>').join('');
  $('#podium').style.gridTemplateColumns = teamMode(s.settings.mode) ? 'repeat(2,minmax(0,1fr))' : '';
  $('#stats').innerHTML = `<thead><tr><th>Giocatore</th><th>Punti</th><th>Morti</th><th>Precisione</th><th>Danni</th></tr></thead><tbody>${ps.map((p, i) => `
    <tr class="${p.id === A.pid ? 'me' : ''}"><td>${teamMode(s.settings.mode) ? '' : `${i + 1}° `}<span style="color:${pColor(p)}">■</span> ${esc(p.name)}</td><td>${p.kills}</td><td>${p.deaths}</td><td>${p.shots ? Math.round((p.hits / Math.max(p.shots, p.hits)) * 100) + '%' : '–'}</td><td>${p.dmg}</td></tr>`).join('')}</tbody>`;
  const aw = [];
  const acc = ps.filter(p => p.shots >= 5).sort((a, b) => b.hits / b.shots - a.hits / a.shots)[0];
  if (acc && acc.hits) aw.push(['Mira d’acciaio', acc.name, `${Math.round((acc.hits / Math.max(acc.shots, acc.hits)) * 100)}% dei colpi a segno`]);
  const dm = [...ps].sort((a, b) => b.dmg - a.dmg)[0];
  if (dm && dm.dmg) aw.push(['Distruttore', dm.name, `${dm.dmg} danni inflitti`]);
  if (ps.length >= 2) { const sv = [...ps].sort((a, b) => a.deaths - b.deaths || b.kills - a.kills)[0]; aw.push(['Inafferrabile', sv.name, sv.deaths === 0 ? 'mai eliminato' : `eliminato solo ${sv.deaths} ${sv.deaths === 1 ? 'volta' : 'volte'}`]); }
  const tr = [...ps].sort((a, b) => b.shots - a.shots)[0];
  if (tr && tr.shots >= 10) aw.push(['Grilletto facile', tr.name, `${tr.shots} colpi sparati`]);
  $('#awards').innerHTML = aw.map(([t, n, d]) => `<div class="award"><b>${esc(t)}</b><span>${esc(n)}</span><small>${esc(d)}</small></div>`).join('');
  $('#end-btns').innerHTML = A.isHost
    ? '<button class="btn primary big" data-act="rematch">Rivincita: torna alla sala</button><button class="btn big" data-act="leave">Chiudi la stanza</button>'
    : '<p class="muted" style="text-align:center">Quando l’host sceglie la rivincita, tornerai nella sala d’attesa.</p><button class="btn big" data-act="leave">Esci dalla stanza</button>';
}

// ---------------------------------------------------------------- allenamento con i droni
async function startSolo() {
  unlockAudio();
  const d = new Drones({
    cam,
    onHud: h => {
      setSty($('#hp-fill'), '--hp', String(h.hp));
      $('#hp-fill').classList.toggle('low', h.hp <= 30);
      $('#hp-fill').classList.toggle('shield', drones && drones.shieldUntil > performance.now());
      setTxt($('#hp-num'), String(h.hp));
      const sc = `${h.score}`;
      if ($('#score').textContent !== sc) $('#score').textContent = sc;
      const tt = `Ondata ${h.wave}`;
      if ($('#timer').textContent !== tt) $('#timer').textContent = tt;
      if (A._lv !== '') { A._lv = ''; $('#lives').innerHTML = ''; }
      const hint = h.gyro ? '' : '<span class="chip">Tocca i droni per colpirli</span>';
      if (A._ch !== hint) { A._ch = hint; $('#chips').innerHTML = hint; }
    },
    onHurt: () => {
      hurtFx(0.9);
    },
    onEnd: async res => {
      const best = Math.max(store.get('best', 0), res.score);
      const isRec = res.score >= best && res.score > 0;
      store.set('best', best);
      sfx.lose();
      const r = await modal(isRec ? 'Nuovo record!' : 'Ti hanno abbattuto',
        `<p>Sei arrivato all’ondata <b>${res.wave}</b> e hai distrutto <b>${res.kills}</b> droni.</p><p style="font:700 34px var(--disp)">${res.score} punti</p><p class="muted">Record: ${best}</p>`,
        [{ label: 'Menu', value: 0 }, { label: 'Riprova', primary: true, value: 1 }]);
      exitCamera();
      if (r) startSolo(); else show('home');
    },
  });
  await d.askPermission();
  drones = d;
  A._ch = null;
  await enterCamera('solo');
  await d.start();
}

// ---------------------------------------------------------------- arena: da soli contro i soldati
let arena = null;
async function startArena() {
  if (A.camMode) return;
  unlockAudio();
  askMotion();
  A.testW = A.testW || A.lo.w;
  A.ts = { n: 0, hit: 0, ms: 0 };
  const a = arena = new Arena({
    cam,
    onHurt: (dmg, head, s) => { hurt(dmg, head); hurtFrom(arena.bearing(s)); },
    onWave: n => { sfx.beep(true); popMsg(`Ondata ${n}`, '#ffc940'); },
    onEnd: async r => {
      sfx.die();
      haptic('die');
      letGo();
      const old = store.get('arenaBest', 0), best = Math.max(old, r.kills), T = A.ts;
      store.set('arenaBest', best);
      const again = await modal(r.kills > old ? 'Nuovo record!' : 'Ti hanno eliminato',
        `<p style="font:700 34px var(--disp)">${r.kills} ${r.kills === 1 ? 'soldato' : 'soldati'}</p><p>Ondata <b>${r.wave}</b> · ${r.dmg} danni inflitti${T.n ? ` · ${Math.round(T.hit / T.n * 100)}% dei colpi a segno` : ''}</p><p class="muted">Record: ${best}</p>`,
        [{ label: 'Menu', value: 0 }, { label: 'Riprova', primary: true, value: 1 }]);
      if (arena !== a) return;
      exitCamera();
      if (again) startArena(); else show('home');
    },
  });
  A._ch = null;
  A.localCd = {};
  const load = a.start().then(() => true, () => false);
  await enterCamera('arena');
  if (!await load && arena === a) { exitCamera(); show('home'); modal('Arena', '<p>Non riesco ad avviare l’arena. Controlla la connessione e riprova.</p>', [{ label: 'Ok', primary: true, value: 1 }]); }
}
// il colpo vale: la vita del soldato scende come quella di un giocatore
function arenaHit(t, o, s) {
  const i = optim.indexOf(o);
  if (i >= 0) optim.splice(i, 1);
  const real = A.camMode === s.camMode && A.camEpoch === s.epoch ? arena.hit(t, o.dmg) : 0;
  if (real !== o.dmg) { if (real) fixDmg(t.id, real - o.dmg, o.head); else undoDmg(t.id, o.dmg); }
  if (real && t.dead) { sfx.kill(); hitAnim('kill'); popMsg('Soldato eliminato!', '#fff'); haptic('kill'); }
}
function arenaHud() {
  const a = arena;
  if (!a || a.hp == null) return;
  const f = $('#hp-fill'), low = a.hp / a.max <= 0.3;
  setSty(f, '--hp', String(Math.max(0, a.hp / a.max * 100)));
  f.classList.toggle('low', low);
  f.classList.toggle('shield', a.shieldUntil > performance.now());
  $('#vignette').classList.toggle('low', low && a.running);
  const put = (id, v) => { const e = $(id); if (e.textContent !== v) e.textContent = v; };
  put('#hp-num', String(Math.max(0, a.hp)));
  put('#score', `${a.kills} eliminati`);
  put('#timer', a.wave ? `Ondata ${a.wave}` : 'Preparati…');
  if (A._lv !== '') { A._lv = ''; $('#lives').innerHTML = ''; }
  const ch = vision.loading ? `<span class="chip">Carico il riconoscimento delle persone…${vision.eyeDown != null ? ` ${vision.eyeDown}% (solo la prima volta)` : ''}</span>`
    : !a.wave ? `<span class="chip">${a.gyro ? 'Cammina con l’analogico, girati col telefono' : 'Cammina con l’analogico, trascina il dito per girarti'}</span>` : A.infoOn ? testChip() : '';
  if (A._ch !== ch) { A._ch = ch; $('#chips').innerHTML = ch; }
}

// ---------------------------------------------------------------- stampa bersagli
// Bersaglio senza bordo bianco extra: il riquadro nero riempie il foglio (si vede da più lontano)
function markerSVG(id) {
  const code = AR.DICTIONARIES[FOTONE_DICT].codeList[id].toString(2).padStart(16, '0');
  let cells = '';
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) if (code[y * 4 + x] === '1') cells += `<rect x="${x + 1}" y="${y + 1}" width="1" height="1"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-0.25 -0.25 6.5 6.5" shape-rendering="crispEdges"><rect x="-0.25" y="-0.25" width="6.5" height="6.5" fill="#fff"/><rect width="6" height="6" fill="#000"/><g fill="#fff">${cells}</g></svg>`;
}

function renderPrint() {
  let list;
  const s = A.S;
  if (s && s.settings.det === 'marker' && s.players.some(p => !p.spec)) {
    list = s.players.filter(p => !p.spec).sort((a, b) => a.mk - b.mk).map(p => ({ mk: p.mk, name: p.name }));
  } else {
    list = Array.from({ length: 8 }, (_, i) => ({ mk: i, name: '' }));
  }
  const two = $('#print-two').checked;
  const half = A.printSize === 2;
  const sheets = [];
  for (const it of list) {
    for (let c = 0; c < (two ? 2 : 1); c++) {
      sheets.push(`<div class="sheet${half ? ' half' : ''}" style="--c:${MARKER_COLORS[it.mk]}">
        <div class="top"><span class="num">${it.mk + 1}</span><span class="who">${esc(it.name || 'Giocatore ' + (it.mk + 1))}</span><span>${two ? (c ? 'schiena' : 'petto') : ''}</span></div>
        <div class="mk">${markerSVG(it.mk)}</div>
        <div class="foot">Fotone · tieni il foglio piatto e il riquadro nero ben visibile</div></div>`);
    }
  }
  $('#sheets').innerHTML = sheets.join('');
}

function openPrint() {
  A.printFrom = A.view;
  show('print');
  renderPrint();
}

// ---------------------------------------------------------------- schermo sempre acceso
async function wake(on) {
  try {
    if (on && 'wakeLock' in navigator && !A.wl) {
      A.wl = await navigator.wakeLock.request('screen');
      A.wl.addEventListener('release', () => { A.wl = null; });
    } else if (!on && A.wl) {
      await A.wl.release();
      A.wl = null;
    }
  } catch (e) {}
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && A.camMode) { wake(true); vision.eyeForget(); camBack(); }
  else letGo();
});
window.addEventListener('blur', () => letGo());
window.addEventListener('pagehide', () => letGo());
// Molla FUOCO e MIRA: quando il telefono gira o arriva un'altra app, il "dito alzato" può non arrivare mai
function letGo() {
  if (stickId !== null) stickUp();
  A.firing = false;
  A.firePid = A.aimHeld = null;
  touchesDown.clear();
  $('#fire').classList.remove('down');
  if (A.ads) setAds(false);
}
// la fotocamera si è fermata (altra app, chiamata, schermo spento): la riaccendo appena si torna
let camTry = 0;
async function camBack() {
  const ep = A.camEpoch;
  if (!A.camMode || $('#v-game').classList.contains('spectate') || cam.denied) return;
  camTry = performance.now();
  const ok = await cam.resume();
  if (A.camEpoch !== ep || !A.camMode) return;
  $('#v-game').classList.toggle('no-cam', !ok);
}

// ---------------------------------------------------------------- eventi
// dita appoggiate sullo schermo adesso: il "tic" del tocco vero su iPhone c'è solo con un dito
const touchesDown = new Set();
['pointerup', 'pointercancel'].forEach(ev => document.addEventListener(ev, e => touchesDown.delete(e.pointerId), { capture: true, passive: true }));
const oneFinger = () => touchesDown.size <= 1;
document.addEventListener('pointerdown', e => {
  touchesDown.add(e.pointerId);
  unlockAudio();
}, { capture: true, passive: true });
// col dito il browser dà il permesso per lo schermo intero al rilascio, non alla pressione
document.addEventListener('pointerup', e => { if (e.pointerType !== 'mouse') goLandscape(); }, { capture: true, passive: true });

document.addEventListener('click', async e => {
  const t = e.target.closest('[data-act],[data-set],[data-gad]');
  if (!t) return;
  if (t.dataset.set) {
    let v = t.dataset.val;
    if (/^\d+$/.test(v)) v = Number(v);
    setSetting(t.dataset.set, v);
    return;
  }
  if (t.dataset.gad) return;
  const act = t.dataset.act;
  switch (act) {
    case 'home': show('home'); break;
    case 'help': show('help'); break;
    case 'fullscreen': fullGuide(); break;
    case 'go-join':
      if (!askName('#in-name')) return;
      $('#in-name2').value = A.name;
      show('join');
      setTimeout(() => $('#in-code').focus(), 50);
      break;
    case 'create':
      if (!askName('#in-name')) return;
      unlockAudio();
      if (await enterRoom(roomCode(), true)) show('lobby');
      break;
    case 'join': {
      if (!askName('#in-name2')) return;
      const code = $('#in-code').value.trim().toUpperCase();
      if (!/^[A-Z]{4}$/.test(code)) { toast('Il codice è di 4 lettere'); return; }
      unlockAudio();
      await enterRoom(code, false, { spec: $('#in-spec').checked });
      break;
    }
    case 'solo': startSolo(); break;
    case 'hbtest': startTest(); break;
    case 'arena': startArena(); break;
    case 'print': openPrint(); break;
    case 'print-back': show(A.printFrom === 'lobby' && A.S ? 'lobby' : 'home'); if (A.S?.phase === 'lobby') renderLobby(); break;
    case 'do-print': window.print(); break;
    case 'share': {
      const url = joinUrl(A.room);
      if (navigator.share) {
        try { await navigator.share({ title: 'Fotone', text: `Vieni a giocare a Fotone! Codice stanza: ${A.room}`, url }); } catch (err) {}
      } else {
        try { await navigator.clipboard.writeText(url); toast('Link copiato'); } catch (err) { toast(url, 5000); }
      }
      break;
    }
    case 'copy':
      try { await navigator.clipboard.writeText(joinUrl(A.room)); toast('Link copiato'); } catch (err) { toast(joinUrl(A.room), 5000); }
      break;
    case 'leave': {
      const r = await modal(A.isHost ? 'Chiudere la stanza?' : 'Uscire dalla stanza?', A.isHost ? '<p>Tutti gli altri verranno scollegati.</p>' : '<p>Potrai rientrare con lo stesso codice.</p>', [{ label: 'Annulla', value: 0 }, { label: A.isHost ? 'Chiudi' : 'Esci', primary: true, value: 1 }]);
      if (r) await leaveRoom();
      break;
    }
    case 'main': askMotion(); mainButton(); break;
    case 'kick': {
      const who = P(t.dataset.who);
      if (!who) break;
      const ok = await modal(`Togliere ${who.name}?`, `<p>${esc(who.name)} esce dalla stanza. Potrà rientrare solo inserendo di nuovo il codice.</p>`, [{ label: 'Annulla', value: 0 }, { label: 'Togli', primary: true, value: 1 }]);
      if (ok) send({ t: 'kick', who: who.id });
      break;
    }
    case 'team': send({ t: 'set', team: Number(t.dataset.team) }); break;
    case 'mk': send({ t: 'set', mk: Number(t.dataset.mk) }); break;
    case 'spec': send({ t: 'set', spec: t.dataset.val === '1', ready: false }); break;
    case 'weapon': A.lo.w = t.dataset.w; saveLoadout(); renderMySetup(); break;
    case 'gadget': {
      const g = t.dataset.g;
      if (A.lo.g.includes(g)) A.lo.g = A.lo.g.filter(x => x !== g);
      else { A.lo.g.push(g); if (A.lo.g.length > 2) A.lo.g.shift(); }
      saveLoadout();
      renderMySetup();
      break;
    }
    case 'practice': askMotion(); enterCamera('practice'); break;
    case 'gps':
      try { if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) DeviceOrientationEvent.requestPermission().catch(() => {}); } catch (e) {}
      geo.err = null;
      geo.start();
      gpsTick();
      break;
    case 'cloth-scan': startCloth(t.dataset.who); break;
    case 'cloth-go': clothGo(); break;
    case 'room-scan': startScan(); break;
    case 'room-add': startScan(t.dataset.id); break;
    case 'room-del': {
      const r = myRooms().find(x => x.id === t.dataset.id);
      if (!r) break;
      const ok = await modal('Eliminare la stanza?', `<p>Togli <b>${esc(r.name)}</b> dalle stanze della casa?</p>`, [{ label: 'Annulla', value: 0 }, { label: 'Elimina', primary: true, value: 1 }]);
      if (ok) { deleteRoom(r.id); renderLobby(); }
      break;
    }
    case 'scan-go':
      if (A.scan && A.scan.state === 'ready' && cam.ready) {
        Object.assign(A.scan, { state: 'run', t0: performance.now(), last: 0 });
        sfx.beep(false);
        renderScan();
      } else if (!cam.ready) toast('La fotocamera non è attiva');
      break;
    case 'scan-cancel': exitCamera(); show('lobby'); renderLobby(); break;
    case 'claim': if (A.S?.drop) send({ t: 'claim', id: A.S.drop.id }); break;
    case 'board': openBoard(true); break;
    case 'board-close': openBoard(false); break;
    case 'stop-game': {
      const r = await modal('Terminare la partita?', '<p>Vince chi è in testa in questo momento.</p>', [{ label: 'Annulla', value: 0 }, { label: 'Termina', primary: true, value: 1 }]);
      if (r) send({ t: 'stopGame' });
      break;
    }
    case 'exit': case 'exit-game': exitGameButton(); break;
    case 'rematch': send({ t: 'lobby' }); break;
  }
});

async function exitGameButton() {
  if (A.test) { A.test = false; exitCamera(); show('home'); return; }
  if (A.camMode === 'practice' || A.camMode === 'scan' || A.camMode === 'abiti') { exitCamera(); show('lobby'); renderLobby(); return; }
  if (A.camMode === 'solo' || A.camMode === 'arena') { exitCamera(); show('home'); return; }
  if (A.isHost) {
    const r = await modal('Terminare la partita?', '<p>Sei l’host: se esci, la partita finisce per tutti. Vince chi è in testa adesso.</p>', [{ label: 'Annulla', value: 0 }, { label: 'Termina', primary: true, value: 1 }]);
    if (r) send({ t: 'stopGame' });
  } else {
    const r = await modal('Uscire dalla partita?', '<p>Gli altri continueranno a giocare senza di te.</p>', [{ label: 'Resto', value: 0 }, { label: 'Esco', primary: true, value: 1 }]);
    if (r) await leaveRoom();
  }
}

$('#btn-exit').addEventListener('click', exitGameButton);
$('#btn-board').addEventListener('click', () => openBoard(!A.boardOpen));
// Test hitbox: Pistola, Mitra, Pompa, Cecchino a turno (l'equipaggiamento scelto non cambia)
$('#btn-tgun').addEventListener('click', () => {
  A.testW = { impulso: 'raffica', raffica: 'pompa', pompa: 'cecchino', cecchino: 'impulso' }[A.testW || 'impulso'];
  A.firing = false;
  syncWeapon();
  $('#btn-tgun').textContent = WEAPONS[A.testW].name;
  renderHud();
});
A.xrayOn = !!store.get('xray', false);
// INFO: la riga coi numeri del Test si nasconde con un tocco; MIRA+: mira assistita (vale anche in partita)
for (const [id, k, key, def] of [['#btn-info', 'infoOn', 'info', true], ['#btn-assist', 'assistOn', 'assist', false]]) {
  A[k] = !!store.get(key, def);
  const b = $(id), upd = () => { b.classList.toggle('on', A[k]); b.setAttribute('aria-pressed', String(A[k])); };
  upd();
  b.addEventListener('click', () => {
    A[k] = !A[k];
    store.set(key, A[k]);
    upd();
    if (k === 'assistOn') popMsg(A[k] ? 'Mira assistita accesa: tieni premuto MIRA' : 'Mira assistita spenta', '#33e1c1');
    renderHud();
  });
}
$('#btn-xray').addEventListener('click', () => {
  A.xrayOn = !A.xrayOn;
  store.set('xray', A.xrayOn);
  $('#btn-xray').classList.toggle('on', A.xrayOn);
  $('#btn-xray').setAttribute('aria-pressed', String(A.xrayOn));
  if (!A.xrayOn) A.xray = null;
});
// Mira: solo finché tieni premuto il tasto, come nel gioco vero
const aimBtn = $('#btn-aim');
aimBtn.addEventListener('pointerdown', e => {
  e.preventDefault();
  try { aimBtn.setPointerCapture(e.pointerId); } catch (err) {}
  A.aimHeld = e.pointerId;
  if (!A.reloadUntil) setAds(true);
  buzz(8);
});
const aimUp = e => {
  if (A.aimHeld !== e.pointerId) return;
  A.aimHeld = null;
  setAds(false);
};
['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => aimBtn.addEventListener(ev, aimUp));
$('#btn-reload').addEventListener('pointerdown', e => {
  e.preventDefault();
  startReload(oneFinger());
});

// iPhone: la vibrazione parte solo dal tocco vero del dito (vedi audio.js). Etichette trasparenti
// sopra FUOCO, RICARICA e su tutto lo schermo (sotto i pulsanti).
const hxFire = hapticSurface($('#fire'));
hapticSurface($('#btn-reload'));
const hxScreen = hapticSurface($('#v-game'));
if (hxScreen) { hxScreen.classList.add('hx-screen'); canvas.after(hxScreen); }

$('#gads').addEventListener('pointerdown', e => {
  const b = e.target.closest('[data-gad]');
  if (b) { e.preventDefault(); useGadget(Number(b.dataset.gad)); }
});

// iPhone: toccando in fretta (o con due dita) Safari ingrandisce la pagina. Durante la partita no:
// lo schermo deve restare fermo.
// (sulle etichette della vibrazione no: il tocco deve arrivare fino in fondo, altrimenti niente "tic";
// lì il doppio tocco è già bloccato da touch-action)
const onHx = e => !!e.target.closest?.('.hx');
['#fire', '#btn-aim', '#btn-reload', '#btn-plant', '#gads', '#overlay'].forEach(sel => {
  $(sel).addEventListener('touchstart', e => { if (!onHx(e)) e.preventDefault(); }, { passive: false });
});
document.addEventListener('gesturestart', e => e.preventDefault(), { passive: false });
document.addEventListener('gesturechange', e => e.preventDefault(), { passive: false });
document.addEventListener('touchstart', e => { if (A.camMode && e.touches.length > 1) e.preventDefault(); }, { passive: false });
let lastTouchEnd = 0;
document.addEventListener('touchend', e => {
  const now = Date.now();
  if (A.camMode && now - lastTouchEnd < 400 && !onHx(e)) e.preventDefault();
  lastTouchEnd = now;
}, { passive: false });

const fireBtn = $('#fire');
fireBtn.addEventListener('pointerdown', e => {
  e.preventDefault();
  // con l'etichetta della vibrazione il dito resta già "agganciato" a lei (e il tocco deve finire lì)
  if (!hxFire) try { fireBtn.setPointerCapture(e.pointerId); } catch (err) {}
  A.firing = true;
  A.firePid = e.pointerId;
  A.inAt = e.timeStamp;
  fire(null, true);
  fireBtn.classList.add('down');
});
// (il dito di prima che si alza in ritardo non ferma la raffica di quello nuovo)
const stopFire = e => { if (A.firePid != null && e.pointerId !== A.firePid) return; A.firePid = null; A.firing = false; fireBtn.classList.remove('down'); };
['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => fireBtn.addEventListener(ev, stopFire));

const plantBtn = $('#btn-plant');
plantBtn.addEventListener('pointerdown', e => {
  e.preventDefault();
  const B = A.S?.bomb;
  const kind = bombAction();
  if (!kind || A.plant) return;
  if (!actionReady(kind)) {
    if (kind === 'plant') popMsg(`Devi essere in ${B.name}`, '#ffc940');
    else popMsg(dropHere(B) ? 'Inquadra il disinnescatore a terra' : `È a terra in ${B.drop.name}`, '#ffc940');
    buzz(60);
    return;
  }
  try { plantBtn.setPointerCapture(e.pointerId); } catch (err) {}
  A.plant = { t0: performance.now(), k: -1, kind };
});
['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => plantBtn.addEventListener(ev, () => {
  if (A.plant) { A.plant = null; popMsg('Tieni premuto fino alla fine', '#ffc940'); }
}));

// toccare lo schermo spara (senza giroscopio, nell'allenamento colpisce il punto toccato)
const screenDown = e => {
  A.inAt = e.timeStamp;
  if (A.camMode === 'arena' && arena) { const p = toGame(e); lookDrag = { id: e.pointerId, ...p, moved: 0 }; return; }
  if (A.camMode === 'solo' && drones && !drones.gyro) {
    fire(toGame(e), true);
  } else if (A.camMode === 'game' || A.camMode === 'practice' || A.camMode === 'solo' || A.camMode === 'arena') {
    fire(null, true);
  }
};
// arena senza giroscopio: trascinando ci si gira, un tocco secco spara
let lookDrag = null;
document.addEventListener('pointermove', e => {
  const d = lookDrag;
  if (!d || e.pointerId !== d.id || !arena) return;
  const p = toGame(e);
  arena.drag(p.x - d.x, p.y - d.y);
  d.moved += Math.hypot(p.x - d.x, p.y - d.y);
  d.x = p.x; d.y = p.y;
});
['pointerup', 'pointercancel'].forEach(ev => document.addEventListener(ev, e => {
  const d = lookDrag;
  if (!d || e.pointerId !== d.id) return;
  lookDrag = null;
  if (ev === 'pointerup' && d.moved < 8 && A.camMode === 'arena') { A.inAt = e.timeStamp; fire(null, true); }
}));
canvas.addEventListener('pointerdown', screenDown);

// l'analogico dell'arena: il pollice sinistro cammina, il resto dello schermo gira lo sguardo
const stickEl = $('#stick');
let stickId = null;
function stickAt(e) {
  const r = stickEl.getBoundingClientRect(), c = toGame({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }), p = toGame(e), R = r.width * 0.36;
  let x = (p.x - c.x) / R, y = (c.y - p.y) / R;
  const l = Math.hypot(x, y);
  if (l > 1) { x /= l; y /= l; }
  if (arena) arena.stick = { x, y };
  stickEl.firstElementChild.style.transform = `translate(${x * R}px, ${-y * R}px)`;
}
function stickUp(e) {
  if (e && e.pointerId !== stickId) return;
  stickId = null;
  if (arena) arena.stick = { x: 0, y: 0 };
  stickEl.firstElementChild.style.transform = '';
}
stickEl.addEventListener('pointerdown', e => { e.preventDefault(); stickId = e.pointerId; try { stickEl.setPointerCapture(e.pointerId); } catch (err) {} stickAt(e); });
stickEl.addEventListener('pointermove', e => { if (e.pointerId === stickId) stickAt(e); });
['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => stickEl.addEventListener(ev, stickUp));
// col computer: W A S D o le frecce
const keys = new Set();
const KEYS = { w: [0, 1], s: [0, -1], a: [-1, 0], d: [1, 0], arrowup: [0, 1], arrowdown: [0, -1], arrowleft: [-1, 0], arrowright: [1, 0] };
function keyStick(e, on) {
  const k = e.key.toLowerCase();
  if (!KEYS[k] || A.camMode !== 'arena' || !arena) return;
  keys[on ? 'add' : 'delete'](k);
  arena.stick = [...keys].reduce((a, q) => ({ x: a.x + KEYS[q][0], y: a.y + KEYS[q][1] }), { x: 0, y: 0 });
}
window.addEventListener('keydown', e => keyStick(e, true));
window.addEventListener('keyup', e => keyStick(e, false));
if (hxScreen) hxScreen.addEventListener('pointerdown', screenDown);

$('#print-size').addEventListener('click', e => {
  const b = e.target.closest('[data-size]');
  if (!b) return;
  A.printSize = Number(b.dataset.size);
  $$('#print-size button').forEach(x => x.classList.toggle('on', x === b));
  renderPrint();
});
$('#print-two').addEventListener('change', renderPrint);

$('#host-settings').addEventListener('change', e => {
  const t = e.target.closest('[data-tog]');
  if (t) setSetting(t.dataset.tog, t.checked);
});

$('#in-code').addEventListener('input', e => {
  e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
});
$('#in-code').addEventListener('keydown', e => { if (e.key === 'Enter') $('[data-act="join"]').click(); });
['#in-name', '#in-name2'].forEach(s => $(s).addEventListener('change', e => {
  const v = e.target.value.trim().slice(0, 16);
  if (v) { A.name = v; store.set('name', v); }
}));

window.addEventListener('beforeunload', () => {
  if (A.net && !A.isHost) send({ t: 'leave' });
});

// ---------------------------------------------------------------- versione
// Il telefono tiene in memoria la pagina per un po': se online c'è una versione più nuova, la
// ricarico con un indirizzo diverso, così arriva quella giusta. Mai durante una partita.
const APP_VERSION = 69;
async function checkUpdate() {
  if (A.camMode || A.room) return;
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    const { v } = await r.json();
    if (!(v > APP_VERSION)) return;
    const u = new URL(location.href);
    if (u.searchParams.get('v') === String(v)) return; // già provato: niente giri infiniti
    u.searchParams.set('v', v);
    location.replace(u.toString());
  } catch (e) {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && A.view === 'home') checkUpdate(); });
{
  const ver = $('#app-ver');
  if (ver) ver.textContent = 'Versione ' + APP_VERSION + (vision.eyeCrash ? ` · riconoscimento classico (quello veloce ha chiuso la pagina ${vision.eyeCrash})` : '');
  if (IS_IOS && !IS_APP) $('#btn-full').hidden = false;
}

// ---------------------------------------------------------------- avvio
(async function init() {
  checkUpdate();
  // il modello dell'occhio si scarica già dalla schermata iniziale: in partita è pronto subito
  if (!NO_EYE && !vision.eyeCrash) setTimeout(() => vision.eyeFetch().catch(() => {}), 1200);
  $('#in-name').value = A.name;
  $('#in-name2').value = A.name;
  const code = (new URLSearchParams(location.search).get('r') || '').toUpperCase();
  if (/^[A-Z]{4}$/.test(code)) {
    const saved = loadSavedHost();
    if (saved && saved.room === code && saved.pid === A.pid) {
      if (await enterRoom(code, true, { saved: saved.state })) {
        if (A.S?.phase === 'lobby') show('lobby');
      }
      return;
    }
    $('#in-code').value = code;
    show('join');
    if (A.name) await enterRoom(code, false);
    return;
  }
  show('home');
  if (IS_IOS && !IS_APP) {
    // la prima volta su iPhone spiego subito come togliere le barre
    if (onceEvery('fotone-fs-guide', Infinity)) setTimeout(() => { if (A.view === 'home' && $('#modal').hidden) fullGuide(); }, 700);
  }
})();
