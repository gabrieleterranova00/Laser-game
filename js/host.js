// L'arbitro della partita. Gira sul telefono di chi ha creato la stanza:
// riceve i colpi dichiarati dai giocatori, controlla che siano validi,
// aggiorna vita e punti e manda lo stato a tutti.

import { WEAPONS, GADGETS, DEFAULT_SETTINGS, MAX_PLAYERS, weaponDamage, BOMB, teamMode, HEAD_MULT } from './data.js?v=45';
import { makeKeys, open, matchShot } from './geo.js?v=45';

const ZOMBIE_MAX = 70;
const HUMAN_MAX = 100;
const SAVE_KEY = 'fotone:host';

const clampInt = (v, lo, hi, def) => {
  v = Math.round(Number(v));
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def;
};
const rand = (a, b) => a + Math.random() * (b - a);
// precisione del GPS a scalini (così lo stato non cambia di continuo)
const gpsBucket = (ac) => [3, 5, 10, 20, 40, 60].find(x => ac <= x) || 99;

export class Host {
  constructor({ room, pid, name, publish, onState, onEvents, saved }) {
    this.room = room;
    this.pid = pid;
    this.publish = publish;
    this.onState = onState;
    this.onEvents = onEvents;
    this.events = [];
    // tolti dall'host: non rientrano da soli (solo se rientrano loro col codice)
    this.kicked = new Set();
    this.dirty = false;
    this.lastPub = 0;
    this.nextDropAt = 0;
    if (saved && saved.room === room) {
      this.state = saved;
    } else {
      this.state = {
        v: 0,
        room,
        created: Date.now(),
        hostPid: pid,
        phase: 'lobby',
        settings: { ...DEFAULT_SETTINGS },
        players: [],
        startAt: 0,
        endsAt: 0,
        winner: null,
        drop: null,
        round: 0,
      };
      this.addPlayer(pid, name, false);
    }
    // posizioni GPS dei giocatori: solo in memoria, mai nello stato condiviso
    this.pos = new Map();
    this.keys = null;
    makeKeys().then((k) => { if (k) { this.keys = k; this.state.hk = k.pub; this.mark(); } }).catch(() => {});
    this.timer = setInterval(() => this.tick(), 200);
    this.flush(true);
  }

  stop() {
    clearInterval(this.timer);
  }

  P(id) {
    return this.state.players.find(p => p.id === id);
  }

  participants() {
    return this.state.players.filter(p => p.inGame);
  }

  active(p) {
    return p && p.inGame && !p.dead && !p.out;
  }

  addPlayer(id, name, spec) {
    const s = this.state;
    const used = new Set(s.players.map(p => p.mk));
    let mk = 0;
    while (used.has(mk)) mk++;
    const t0 = s.players.filter(p => p.team === 0).length;
    const t1 = s.players.filter(p => p.team === 1).length;
    const p = {
      id,
      name: String(name || 'Giocatore').slice(0, 16),
      mk,
      team: t0 <= t1 ? 0 : 1,
      col: null,
      lo: { w: 'impulso', g: ['scudo', 'cura'] },
      ready: false,
      on: true,
      seen: Date.now(),
      spec: !!spec,
      inGame: false,
      hp: HUMAN_MAX,
      max: HUMAN_MAX,
      lives: 0,
      dead: false,
      out: false,
      respAt: 0,
      kills: 0,
      deaths: 0,
      dmg: 0,
      hits: 0,
      shots: 0,
      shieldUntil: 0,
      odUntil: 0,
      zombie: false,
      gcd: {},
      killer: null,
    };
    s.players.push(p);
    return p;
  }

  emit(ev) {
    ev.at = Date.now();
    this.events.push(ev);
    this.dirty = true;
  }

  mark() {
    this.dirty = true;
  }

  flush(force) {
    const now = Date.now();
    if (!force && !this.dirty && now - this.lastPub < 3000) return;
    if (!force && now - this.lastPub < 90 && !this.events.length) return;
    this.dirty = false;
    this.lastPub = now;
    const s = this.state;
    s.v++;
    s.hostNow = now;
    if (this.events.length) {
      const list = this.events;
      this.events = [];
      this.publish('e', { t: 'ev', list, v: s.v });
      this.onEvents(list);
    }
    this.publish('s', s, true);
    this.onState(s);
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({ room: this.room, pid: this.pid, state: s, savedAt: now }));
    } catch (e) {}
  }

  // ---- messaggi in arrivo ----
  handle(m) {
    const s = this.state;
    const now = Date.now();
    const pid = m.pid;
    if (!pid) return;
    let p = this.P(pid);
    if (p) { p.seen = now; if (!p.on) { p.on = true; this.mark(); } }

    switch (m.t) {
      case 'join': {
        if (!p && this.kicked.has(pid)) {
          if (!m.manual) { this.publish('e', { t: 'ev', list: [{ t: 'kicked', who: pid, at: now }] }); return; }
          this.kicked.delete(pid);
        }
        if (!p) {
          const playing = s.players.filter(q => !q.spec).length;
          const spec = !!m.spec || s.phase !== 'lobby' || playing >= MAX_PLAYERS;
          p = this.addPlayer(pid, m.name, spec);
          this.emit({ t: 'join', who: pid });
        } else if (m.name) {
          p.name = String(m.name).slice(0, 16);
        }
        p.on = true;
        this.flush(true);
        break;
      }
      case 'hb': {
        if (!p) { this.publish('e', { t: 'ev', list: [{ t: this.kicked.has(pid) ? 'kicked' : 'unknown', who: pid, at: now }] }); return; }
        if (Number.isFinite(m.shots) && m.round === s.round && m.shots > p.shots && s.phase !== 'lobby') { p.shots = Math.min(m.shots, 9999); this.mark(); }
        break;
      }
      case 'set': {
        if (!p || s.phase !== 'lobby') return;
        if (typeof m.name === 'string' && m.name.trim()) p.name = m.name.trim().slice(0, 16);
        if (m.team === 0 || m.team === 1) p.team = m.team;
        if (Number.isInteger(m.mk) && m.mk >= 0 && m.mk < MAX_PLAYERS && !s.players.some(q => q !== p && q.mk === m.mk)) p.mk = m.mk;
        if (m.lo && WEAPONS[m.lo.w] && Array.isArray(m.lo.g)) {
          const g = m.lo.g.filter(k => GADGETS[k]).slice(0, 2);
          p.lo = { w: m.lo.w, g };
        }
        if (typeof m.ready === 'boolean') p.ready = m.ready;
        if (m.col === null) p.col = null;
        else if (m.col && Array.isArray(m.col.lab) && m.col.lab.length === 3 && m.col.lab.every(Number.isFinite)) {
          p.col = { lab: m.col.lab.map(x => Math.round(x * 10) / 10), hex: String(m.col.hex || '#888').slice(0, 7) };
        }
        if (typeof m.spec === 'boolean' && pid !== this.pid) {
          if (!m.spec && s.players.filter(q => !q.spec).length >= MAX_PLAYERS) return;
          p.spec = m.spec;
        }
        this.mark();
        break;
      }
      case 'leave': {
        if (!p) return;
        if (s.phase === 'lobby' && pid !== this.pid) s.players = s.players.filter(q => q !== p);
        else p.on = false;
        this.mark();
        break;
      }
      case 'hit': this.onHit(p, this.P(m.target), m); break;
      case 'gshot': this.onGpsShot(p, m); break;
      case 'plant': this.onPlant(p); break;
      case 'pickup': this.onPickup(p); break;
      case 'where':
        // stanza in cui si trova chi porta il disinnescatore (resta solo qui, non va nello stato)
        if (p && s.bomb && (m.room === null || typeof m.room === 'string')) (this.where ||= new Map()).set(p.id, { room: m.room, at: now });
        break;
      case 'dhit': this.onDefuserHit(p); break;
      case 'rooms': if (pid === this.pid) this.setRooms(m.rooms); break;
      case 'pos': {
        if (!p) return;
        if (m.me && pid === this.pid) this.setPos(p, m.me);
        else if (m.c && this.keys) open(this.keys, m).then((v) => { this.setPos(p, v); this.flush(); }).catch(() => {});
        break;
      }
      case 'gad': this.onGadget(p, m.g); break;
      case 'claim': this.onClaim(p, m.id); break;
      // comandi del solo host (arrivano in locale)
      case 'settings': if (pid === this.pid) this.setSettings(m.settings); break;
      case 'start': if (pid === this.pid) this.start(); break;
      case 'lobby': if (pid === this.pid) this.toLobby(); break;
      case 'stopGame': if (pid === this.pid && s.phase !== 'lobby') this.end(this.timeWinner(), true); break;
      case 'kick':
        if (pid === this.pid && m.who !== this.pid && this.P(m.who)) {
          this.kicked.add(m.who);
          s.players = s.players.filter(q => q.id !== m.who);
          this.emit({ t: 'kicked', who: m.who });
          this.mark();
        }
        break;
    }
    this.flush();
  }

  setSettings(n) {
    const s = this.state;
    if (s.phase !== 'lobby' || !n) return;
    const o = s.settings;
    if (['ffa', 'team', 'zombie', 'bomba'].includes(n.mode)) o.mode = n.mode;
    if (['sagoma', 'marker', 'color', 'gps'].includes(n.det)) o.det = n.det;
    if (typeof n.phoneCheck === 'boolean') o.phoneCheck = n.phoneCheck;
    if (n.lives !== undefined) o.lives = clampInt(n.lives, 0, 20, 3);
    if (n.time !== undefined) o.time = clampInt(n.time, 0, 3600, 300);
    if (n.resp !== undefined) o.resp = clampInt(n.resp, 3, 60, 8);
    if (n.target !== undefined) o.target = clampInt(n.target, 0, 100, 0);
    if (typeof n.ff === 'boolean') o.ff = n.ff;
    if (typeof n.drops === 'boolean') o.drops = n.drops;
    if (typeof n.roomCheck === 'boolean') o.roomCheck = n.roomCheck;
    if (typeof n.hostPlays === 'boolean') {
      o.hostPlays = n.hostPlays;
      const me = this.P(this.pid);
      if (me) me.spec = !n.hostPlays;
    }
    this.mark();
  }

  start() {
    const s = this.state;
    if (s.phase !== 'lobby') return;
    const now = Date.now();
    const st = s.settings;
    const ps = s.players.filter(p => !p.spec && p.on);
    if (!ps.length) return;
    if (st.mode === 'bomba' && !(s.rooms && s.rooms.length)) return;
    s.round++;
    // squadre bilanciate se una è vuota
    if (teamMode(st.mode) && ps.length >= 2 && (ps.every(p => p.team === 0) || ps.every(p => p.team === 1))) {
      ps.forEach((p, i) => { p.team = i % 2; });
    }
    for (const p of s.players) {
      p.inGame = ps.includes(p);
      Object.assign(p, {
        hp: HUMAN_MAX, max: HUMAN_MAX, lives: st.lives, dead: false, out: false, respAt: 0,
        kills: 0, deaths: 0, dmg: 0, hits: 0, shots: 0, shieldUntil: 0, odUntil: 0, zombie: false, gcd: {}, killer: null, lastHit: 0,
      });
    }
    if (st.mode === 'zombie') {
      const n = ps.length >= 6 ? 2 : 1;
      const pool = [...ps];
      for (let i = 0; i < n && pool.length > 1; i++) {
        const z = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
        z.zombie = true; z.max = ZOMBIE_MAX; z.hp = ZOMBIE_MAX;
      }
    }
    s.bomb = null;
    if (st.mode === 'bomba') {
      // una vita a testa; chi difende cambia a ogni partita; stanza e portatore a caso
      for (const p of ps) p.lives = 1;
      const def = s.round % 2;
      const room = s.rooms[Math.floor(Math.random() * s.rooms.length)];
      const att = ps.filter(p => p.team !== def);
      s.bomb = {
        def, room: room.id, name: room.name, phase: 'setup', setupEnds: 0,
        carrier: att.length ? att[Math.floor(Math.random() * att.length)].id : null,
        hp: BOMB.hp, max: BOMB.hp, boomAt: 0, by: null, drop: null,
      };
      this.where = new Map();
    }
    s.phase = 'countdown';
    s.startAt = now + 5000;
    s.endsAt = 0;
    s.winner = null;
    s.drop = null;
    this.emit({ t: 'countdown' });
    this.flush(true);
  }

  toLobby() {
    const s = this.state;
    s.phase = 'lobby';
    s.bomb = null;
    s.winner = null;
    s.drop = null;
    for (const p of s.players) {
      p.ready = false;
      p.inGame = false;
      p.dead = false;
      p.out = false;
      p.zombie = false;
      p.hp = HUMAN_MAX;
      p.max = HUMAN_MAX;
    }
    if (s.settings.hostPlays === false) { const me = this.P(this.pid); if (me) me.spec = true; }
    this.emit({ t: 'lobby' });
    this.flush(true);
  }

  canHurt(a, b) {
    const st = this.state.settings;
    if (a === b) return false;
    if (teamMode(st.mode) && a.team === b.team && !st.ff) return false;
    if (st.mode === 'zombie' && a.zombie === b.zombie) return false;
    return true;
  }

  // nei 10 secondi in cui i difensori si posizionano non spara nessuno
  armed() {
    const B = this.state.bomb;
    return !(B && B.phase === 'setup');
  }

  onHit(a, b, m) {
    const s = this.state;
    const now = Date.now();
    if (s.phase !== 'play' || !this.active(a) || !this.active(b) || !this.armed()) return;
    if (!this.canHurt(a, b)) return;
    const w = WEAPONS[a.lo.w] || WEAPONS.impulso;
    // ogni tocco è un colpo (anche tanti di fila); solo pompa e cecchino devono riarmare
    if ((w.pump || w.bolt) && now - (a.lastHit || 0) < w.rate * 0.6) return;
    a.lastHit = now;
    if (b.shieldUntil > now) {
      this.emit({ t: 'blocked', by: a.id, to: b.id });
      return;
    }
    const r = Number.isFinite(m.r) ? m.r : 0.1;
    let dmg = weaponDamage(a.lo.w, r);
    const head = m.head === true;
    if (head) dmg = Math.round(dmg * HEAD_MULT);
    if (a.odUntil > now) dmg *= 2;
    if (s.settings.mode === 'zombie' && a.zombie) dmg = Math.round(dmg * 1.25);
    dmg = Math.min(dmg, b.hp);
    b.hp -= dmg;
    a.dmg += dmg;
    a.hits++;
    this.emit(head ? { t: 'hit', by: a.id, to: b.id, dmg, hp: b.hp, head: true } : { t: 'hit', by: a.id, to: b.id, dmg, hp: b.hp });
    if (b.hp <= 0) this.kill(a, b);
  }

  // ---- metodo "Persone + posizione" ----
  setPos(p, v) {
    if (!v || ![v.la, v.lo, v.ac].every(Number.isFinite) || Math.abs(v.la) > 90 || Math.abs(v.lo) > 180 || v.ac <= 0) return;
    this.pos.set(p.id, { la: v.la, lo: v.lo, ac: Math.min(v.ac, 5000), at: Date.now() });
    const g = gpsBucket(v.ac);
    if (p.gps !== g) { p.gps = g; this.mark(); }
  }

  freshPos(id) {
    const q = this.pos.get(id);
    return q && Date.now() - q.at < 12000 && q.ac <= 60 ? q : null;
  }

  // Un giocatore ha colpito una persona: è uno che gioca? Lo dice la posizione dei telefoni.
  onGpsShot(a, m) {
    const s = this.state;
    if (s.phase !== 'play' || !this.active(a)) return;
    const nope = (why, who) => this.emit({ t: 'nohit', to: a.id, why, who });
    const pa = this.freshPos(a.id);
    if (!pa) return nope('mypos');
    if (!Number.isFinite(m.h)) return nope('compass');
    const cands = s.players
      .filter(b => b !== a && b.inGame && !b.out)
      .map(b => ({ b, pos: this.freshPos(b.id) }))
      .filter(c => c.pos);
    const best = matchShot(pa, { h: m.h, d: Number.isFinite(m.d) ? m.d : 0 }, cands);
    if (!best) return nope('nobody');
    if (best.b.dead) return nope('dead', best.b.id);
    if (!this.canHurt(a, best.b)) return nope('ally', best.b.id);
    this.onHit(a, best.b, { r: m.r });
  }

  kill(a, b) {
    const s = this.state;
    const st = s.settings;
    const now = Date.now();
    b.deaths++;
    a.kills++;
    b.dead = true;
    b.killer = a.id;
    b.shieldUntil = 0;
    b.odUntil = 0;
    if (st.mode === 'zombie') {
      if (!b.zombie) {
        b.zombie = true;
        b.max = ZOMBIE_MAX;
        this.emit({ t: 'infect', by: a.id, to: b.id });
      }
      b.respAt = now + st.resp * 1000;
    } else if (st.mode === 'bomba') {
      b.lives = 0;
      b.out = true;
    } else {
      if (st.lives > 0) {
        b.lives--;
        if (b.lives <= 0) b.out = true;
      }
      if (!b.out) b.respAt = now + st.resp * 1000;
    }
    this.emit({ t: 'kill', by: a.id, to: b.id, out: b.out });
    const B = s.bomb;
    if (B && B.carrier === b.id && (B.phase === 'attack' || B.phase === 'setup')) this.dropBomb(b, now);
  }

  // il disinnescatore cade nella stanza dove si trovava chi lo portava: un compagno deve raccoglierlo
  dropBomb(b, now) {
    const s = this.state, B = s.bomb;
    const w = this.where && this.where.get(b.id);
    const r = w && now - w.at < 30000 ? (s.rooms || []).find(x => x.id === w.room) : null;
    B.carrier = null;
    B.drop = { room: r ? r.id : null, name: r ? r.name : null, by: b.id, at: now };
    this.emit({ t: 'bombDrop', by: b.id, room: B.drop.room });
    this.mark();
  }

  onPickup(a) {
    const s = this.state, B = s.bomb;
    if (s.phase !== 'play' || !B || B.phase !== 'attack' || B.carrier || !B.drop || !this.active(a) || a.team === B.def) return;
    B.carrier = a.id;
    B.drop = null;
    this.emit({ t: 'carrier', to: a.id, pick: true });
    this.mark();
  }

  // ---- modalità Assalto ----
  setRooms(list) {
    if (!Array.isArray(list)) return;
    this.state.rooms = list
      .filter(r => r && typeof r.id === 'string' && typeof r.name === 'string')
      .slice(0, 12)
      .map(r => ({ id: r.id.slice(0, 16), name: r.name.slice(0, 24), n: Number(r.n) || 0 }));
    this.mark();
  }

  onPlant(a) {
    const s = this.state;
    const B = s.bomb;
    if (s.phase !== 'play' || !B || B.phase !== 'attack' || !this.active(a) || B.carrier !== a.id) return;
    const now = Date.now();
    B.phase = 'planted';
    B.by = a.id;
    B.boomAt = now + BOMB.fuse * 1000;
    s.endsAt = B.boomAt;
    this.emit({ t: 'planted', by: a.id });
  }

  onDefuserHit(a) {
    const s = this.state;
    const B = s.bomb;
    if (s.phase !== 'play' || !B || B.phase !== 'planted' || !this.active(a) || a.team !== B.def) return;
    const now = Date.now();
    const w = WEAPONS[a.lo.w] || WEAPONS.impulso;
    if ((w.pump || w.bolt) && now - (a.lastDHit || 0) < w.rate * 0.6) return;
    a.lastDHit = now;
    a.hits++;
    let dmg = w.dmg;
    if (a.odUntil > now) dmg *= 2;
    B.hp = Math.max(0, B.hp - dmg);
    this.emit({ t: 'dhit', by: a.id, hp: B.hp });
    if (B.hp <= 0) {
      B.phase = 'done';
      this.end({ type: 'team', team: B.def, why: 'destroyed', by: a.id });
    }
  }

  onGadget(a, gk) {
    const s = this.state;
    const now = Date.now();
    const g = GADGETS[gk];
    if (s.phase !== 'play' || !g || !this.active(a) || !a.lo.g.includes(gk)) return;
    if (a.gcd[gk] && now < a.gcd[gk]) return;
    a.gcd[gk] = now + g.cd * 1000 - 800;
    if (gk === 'scudo') a.shieldUntil = now + 5000;
    if (gk === 'cura') a.hp = Math.min(a.max, a.hp + 50);
    if (gk === 'potenza') a.odUntil = now + 8000;
    this.emit({ t: 'gad', by: a.id, g: gk });
  }

  onClaim(a, id) {
    const s = this.state;
    const now = Date.now();
    if (s.phase !== 'play' || !s.drop || s.drop.id !== id || !this.active(a)) return;
    const k = s.drop.kind;
    if (k === 'cura') a.hp = a.max;
    if (k === 'scudo') a.shieldUntil = now + 8000;
    if (k === 'potenza') a.odUntil = now + 10000;
    if (k === 'vita') a.lives++;
    this.emit({ t: 'dropTaken', by: a.id, kind: k });
    s.drop = null;
    this.nextDropAt = now + rand(45000, 90000);
  }

  // ---- orologio ----
  tick() {
    const s = this.state;
    const now = Date.now();
    for (const p of s.players) {
      if (p.id !== this.pid && p.on && now - p.seen > 9000) { p.on = false; this.mark(); }
      if (p.gps && !(now - (this.pos.get(p.id)?.at || 0) < 12000)) { p.gps = 0; this.mark(); }
    }
    if (s.phase === 'countdown' && now >= s.startAt) {
      s.phase = 'play';
      s.endsAt = s.settings.time > 0 ? now + s.settings.time * 1000 : 0;
      if (s.bomb) { s.bomb.setupEnds = now + BOMB.setup * 1000; s.endsAt = s.bomb.setupEnds; }
      this.nextDropAt = now + rand(35000, 60000);
      this.emit({ t: 'go' });
    }
    if (s.phase === 'play') {
      for (const p of s.players) {
        if (p.inGame && p.dead && !p.out && now >= p.respAt) {
          p.dead = false;
          p.hp = p.max;
          p.shieldUntil = now + 2500;
          this.emit({ t: 'respawn', who: p.id });
        }
      }
      if (s.settings.drops) {
        if (s.drop && now > s.drop.until) {
          s.drop = null;
          this.nextDropAt = now + rand(40000, 80000);
          this.emit({ t: 'dropGone' });
        } else if (!s.drop && now >= this.nextDropAt && this.nextDropAt) {
          const kinds = ['cura', 'scudo', 'potenza'];
          if (s.settings.lives > 0 && s.settings.mode !== 'zombie' && s.settings.mode !== 'bomba') kinds.push('vita');
          s.drop = { id: Math.random().toString(36).slice(2, 8), kind: kinds[Math.floor(Math.random() * kinds.length)], until: now + 12000 };
          this.emit({ t: 'drop', kind: s.drop.kind });
        }
      }
      this.checkWin(now);
    }
    this.flush();
  }

  rank(list) {
    return [...list].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || b.dmg - a.dmg);
  }

  timeWinner() {
    const s = this.state;
    const ps = this.participants();
    const st = s.settings;
    if (st.mode === 'team') {
      // più eliminazioni; a pari, meno morti; poi più danni fatti (come in tutti contro tutti)
      const sum = (t, k) => ps.filter(p => p.team === t).reduce((n, p) => n + (p[k] || 0), 0);
      const sc = [0, 1].map(t => [sum(t, 'kills'), -sum(t, 'deaths'), sum(t, 'dmg')]);
      const i = sc[0].findIndex((v, j) => v !== sc[1][j]);
      if (i < 0) return { type: 'draw' };
      return { type: 'team', team: sc[0][i] > sc[1][i] ? 0 : 1 };
    }
    if (st.mode === 'zombie') {
      return ps.some(p => !p.zombie) ? { type: 'humans' } : { type: 'zombies' };
    }
    const r = this.rank(ps.filter(p => !p.out).length ? ps.filter(p => !p.out) : ps);
    if (!r.length) return { type: 'draw' };
    if (r[1] && r[0].kills === r[1].kills && r[0].deaths === r[1].deaths && r[0].dmg === r[1].dmg) return { type: 'draw' };
    return { type: 'player', id: r[0].id };
  }

  checkWin(now) {
    const s = this.state;
    const st = s.settings;
    const ps = this.participants();
    const multi = ps.length >= 2;
    if (st.mode === 'ffa') {
      if (multi && st.lives > 0) {
        const alive = ps.filter(p => !p.out);
        if (alive.length <= 1) return this.end(alive[0] ? { type: 'player', id: alive[0].id } : { type: 'draw' });
      }
      if (st.target > 0) {
        const w = ps.find(p => p.kills >= st.target);
        if (w) return this.end({ type: 'player', id: w.id });
      }
    } else if (st.mode === 'team') {
      const has = [0, 1].map(t => ps.some(p => p.team === t));
      if (has[0] && has[1]) {
        if (st.lives > 0) {
          const alive = [0, 1].filter(t => ps.some(p => p.team === t && !p.out));
          if (alive.length === 1) return this.end({ type: 'team', team: alive[0] });
          if (alive.length === 0) return this.end({ type: 'draw' });
        }
        if (st.target > 0) {
          const k = [0, 1].map(t => ps.filter(p => p.team === t).reduce((n, p) => n + p.kills, 0));
          if (k[0] >= st.target || k[1] >= st.target) return this.end({ type: 'team', team: k[0] >= st.target ? 0 : 1 });
        }
      }
    } else if (st.mode === 'zombie') {
      if (multi && !ps.some(p => !p.zombie)) return this.end({ type: 'zombies' });
    } else if (st.mode === 'bomba' && s.bomb) {
      return this.checkBomb(now, ps);
    }
    if (s.endsAt && now >= s.endsAt) this.end(this.timeWinner());
  }

  checkBomb(now, ps) {
    const s = this.state;
    const B = s.bomb;
    const def = B.def, att = 1 - def;
    // chi porta il disinnescatore si è scollegato: lo lascia cadere
    const car = B.carrier && this.P(B.carrier);
    if (car && B.phase === 'attack' && !car.on && now - (car.seen || 0) > 15000) this.dropBomb(car, now);
    if (B.phase === 'setup' && now >= B.setupEnds) {
      B.phase = 'attack';
      s.endsAt = s.settings.time > 0 ? now + s.settings.time * 1000 : 0;
      this.emit({ t: 'attack' });
    }
    const alive = (t) => ps.some(p => p.team === t && !p.out);
    const has = (t) => ps.some(p => p.team === t);
    if (has(def) && !alive(def)) return this.end({ type: 'team', team: att, why: 'elim' });
    if (B.phase === 'planted') {
      if (now >= B.boomAt) { B.phase = 'done'; return this.end({ type: 'team', team: att, why: 'boom', by: B.by }); }
      return;
    }
    if (has(att) && !alive(att)) return this.end({ type: 'team', team: def, why: 'elim' });
    if (B.phase === 'attack' && s.endsAt && now >= s.endsAt) return this.end({ type: 'team', team: def, why: 'time' });
  }

  end(winner, stopped) {
    const s = this.state;
    s.phase = 'end';
    s.winner = winner;
    s.drop = null;
    s.endedAt = Date.now();
    this.emit({ t: 'end', stopped: !!stopped });
    this.flush(true);
  }
}

export function loadSavedHost() {
  try {
    const d = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
    if (d && Date.now() - d.savedAt < 3 * 3600 * 1000) return d;
  } catch (e) {}
  return null;
}

export function clearSavedHost() {
  try { localStorage.removeItem(SAVE_KEY); } catch (e) {}
}
