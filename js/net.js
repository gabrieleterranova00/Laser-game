// Rete: tutti i telefoni di una stanza si parlano tramite broker MQTT pubblici.
// Ci si collega a più broker insieme e si scartano i messaggi doppi:
// se uno non risponde, la partita continua sugli altri.

const DEFAULT_BROKERS = [
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://broker.emqx.io:8084/mqtt',
  'wss://test.mosquitto.org:8081',
];

const PREFIX = 'fotone1';

function brokerList() {
  const q = new URLSearchParams(location.search).get('broker');
  return q ? q.split(',') : DEFAULT_BROKERS;
}

export class Net {
  constructor(room, myId, onMsg) {
    this.room = room;
    this.myId = myId;
    this.onMsg = onMsg;
    this.clients = [];
    this.seen = new Map();
    this.seq = 0;
    this.onStatus = () => {};
  }

  get connected() {
    return this.clients.some(c => c.connected);
  }

  topic(sub) {
    return `${PREFIX}/${this.room}/${sub}`;
  }

  connect(timeout = 12000) {
    return new Promise((resolve, reject) => {
      let done = false;
      const urls = brokerList();
      let failed = 0;
      const timer = setTimeout(() => {
        if (!done) { done = true; reject(new Error('timeout')); }
      }, timeout);
      for (const url of urls) {
        let c;
        try {
          c = mqtt.connect(url, {
            clientId: 'f_' + this.myId.slice(0, 8) + '_' + Math.random().toString(36).slice(2, 7),
            keepalive: 20,
            reconnectPeriod: 2500,
            connectTimeout: 9000,
            clean: true,
          });
        } catch (e) {
          failed++;
          continue;
        }
        c.on('connect', () => {
          c.subscribe(this.topic('#'), { qos: 0 });
          this.onStatus(this.connected);
          if (!done) { done = true; clearTimeout(timer); resolve(); }
        });
        c.on('close', () => this.onStatus(this.connected));
        c.on('offline', () => this.onStatus(this.connected));
        c.on('error', () => {});
        c.on('message', (topic, payload) => this.receive(topic, payload));
        this.clients.push(c);
      }
      if (failed === urls.length) { done = true; clearTimeout(timer); reject(new Error('mqtt')); }
    });
  }

  receive(topic, payload) {
    if (!payload || !payload.length) return;
    let m;
    try { m = JSON.parse(new TextDecoder().decode(payload)); } catch (e) { return; }
    if (!m || !m._id) return;
    if (this.seen.has(m._id)) return;
    this.seen.set(m._id, Date.now());
    if (this.seen.size > 600) {
      const cut = Date.now() - 60000;
      for (const [k, t] of this.seen) if (t < cut) this.seen.delete(k);
    }
    const sub = topic.slice(this.topic('').length);
    this.onMsg(sub, m);
  }

  pub(sub, obj, retain = false) {
    const m = { ...obj, _id: this.myId.slice(0, 6) + (++this.seq) + Math.random().toString(36).slice(2, 5), _f: this.myId };
    this.seen.set(m._id, Date.now());
    const data = JSON.stringify(m);
    for (const c of this.clients) {
      if (c.connected) c.publish(this.topic(sub), data, { qos: 0, retain });
    }
  }

  clearRetained(sub) {
    for (const c of this.clients) {
      if (c.connected) c.publish(this.topic(sub), '', { qos: 0, retain: true });
    }
  }

  close() {
    for (const c of this.clients) {
      try { c.end(true); } catch (e) {}
    }
    this.clients = [];
  }
}
