// Fotocamera posteriore a tutto schermo, con zoom digitale e conversione
// tra coordinate del video e coordinate dello schermo.

export class Camera {
  constructor(video) {
    this.video = video;
    this.stream = null;
    this.zoom = 1;
    this.rot = 0; // 90 / -90 quando il gioco è girato in orizzontale con lo schermo bloccato in verticale
    this.error = null;
  }

  get ready() {
    if (this.fake) return true;
    const t = this.stream && this.stream.getVideoTracks()[0];
    return !!t && t.readyState === 'live' && this.video.videoWidth > 0;
  }

  // Al posto della fotocamera un'immagine disegnata dal gioco (l'arena): per il resto del gioco è un
  // video come gli altri, con le stesse misure e gli stessi nomi
  virtual(cv) {
    if (this.stream) this.stop();
    this.real = this.real || this.video;
    this.frameNo = 0;
    for (const [k, f] of [['videoWidth', () => cv.width], ['videoHeight', () => cv.height]]) if (!(k in cv)) Object.defineProperty(cv, k, { get: f });
    cv.id = this.real.id;
    this.video.replaceWith(cv);
    this.video = cv;
    this.fake = true;
    this.apply();
  }

  async start() {
    if (this.ready) return true;
    if (this.starting) return this.starting;
    this.starting = this._start().finally(() => { this.starting = null; });
    return this.starting;
  }

  // Dopo un'altra app, una chiamata o lo schermo spento iOS può fermare la fotocamera o mettere in
  // pausa il video: al ritorno la riaccendo (senza richiedere il permesso se era stato negato).
  async resume() {
    if (this.fake) return true;
    if (this.denied) return false;
    const live = this.stream && this.stream.getVideoTracks().some(t => t.readyState === 'live');
    if (!live) {
      if (this.stream) this.stop();
      return this.start();
    }
    const v = this.video;
    if (v.paused) { try { await v.play(); } catch (e) {} }
    return this.ready;
  }

  async _start() {
    this.error = null;
    if (!navigator.mediaDevices?.getUserMedia) {
      this.error = 'Questo browser non permette di usare la fotocamera. Apri il gioco con Safari (iPhone) o Chrome (Android).';
      return false;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        // 1280×720 basta per riconoscere le persone e pesa meno della metà del Full HD
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
      });
    } catch (e) {
      this.denied = !!(e && e.name === 'NotAllowedError');
      this.error = e && e.name === 'NotAllowedError'
        ? 'Hai negato il permesso della fotocamera. Riattivalo dalle impostazioni del browser e ricarica la pagina.'
        : 'Non riesco ad aprire la fotocamera (' + (e && e.name || 'errore') + ').';
      return false;
    }
    const v = this.fresh();
    v.setAttribute('playsinline', '');
    v.muted = true;
    v.srcObject = this.stream;
    try { await v.play(); } catch (e) {}
    for (let i = 0; i < 50 && !v.videoWidth; i++) await new Promise(r => setTimeout(r, 100));
    this.count(v);
    this.flat();
    const st = this.stream;
    st.getVideoTracks()[0]?.addEventListener('ended', () => { if (this.stream === st) this.stream = null; });
    return this.ready;
  }

  // conta i fotogrammi arrivati dalla fotocamera (0: il browser non lo dice)
  count(v) {
    if (!v.requestVideoFrameCallback) return;
    const f = () => { if (this.video !== v) return; this.frameNo = (this.frameNo || 0) + 1; v.requestVideoFrameCallback(f); };
    v.requestVideoFrameCallback(f);
  }

  // certi Android aprono la fotocamera già ingrandita: la riporto a 1×
  flat() {
    try {
      const t = this.stream.getVideoTracks()[0], c = t.getCapabilities ? t.getCapabilities() : {}, s = t.getSettings();
      if (c.zoom && s.zoom > 1 && c.zoom.min <= 1) t.applyConstraints({ advanced: [{ zoom: 1 }] }).catch(() => {});
    } catch (e) {}
  }

  // Riaccendendo la fotocamera sullo stesso <video>, Safari a volte la disegna rimpicciolita con i bordi
  // neri (ricorda le misure di prima). A ogni accensione dopo la prima ne metto uno nuovo al suo posto
  fresh() {
    if (this.used) {
      const v = this.video.cloneNode(false);
      this.video.replaceWith(v);
      this.video = v;
    }
    this.used = true;
    return this.video;
  }

  stop() {
    if (this.fake) {
      this.video.replaceWith(this.real);
      this.video = this.real;
      this.real = null;
      this.fake = false;
      this.apply();
      return;
    }
    if (this.stream) this.stream.getTracks().forEach(t => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }

  setZoom(z) {
    this.zoom = z;
    this.apply();
  }

  // Il gioco può essere girato di 90° (schermo bloccato in verticale, telefono tenuto in orizzontale):
  // l'immagine della fotocamera invece sta fuori dal gioco e resta ferma, come una finestra.
  setRot(r) {
    if (r === this.rot) return;
    this.rot = r;
    // girando il gioco l'immagine deve cambiare subito, senza l'animazione dello zoom
    const v = this.video;
    v.style.transition = 'none';
    this.apply();
    void v.offsetWidth;
    requestAnimationFrame(() => { v.style.transition = ''; });
  }

  apply() {
    const t = [];
    if (this.zoom !== 1) t.push(`scale(${this.zoom})`);
    this.video.style.transform = t.join(' ');
  }

  // Geometria di "object-fit: cover": il centro dello schermo è il centro del video.
  // W e H sono le misure dello spazio di gioco (già girato), k i pixel di schermo per pixel di video.
  geom() {
    const v = this.video;
    const ew = v.clientWidth || innerWidth;
    const eh = v.clientHeight || innerHeight;
    const vw = v.videoWidth || 1;
    const vh = v.videoHeight || 1;
    const k = Math.max(ew / vw, eh / vh) * this.zoom;
    const rot = this.rot;
    // turn: quanti gradi ha girato il telefono finora (dal giroscopio), per capire i cambi di scena;
    // rv: la rotazione con il segno attorno ai tre assi (gradi)
    return { W: rot ? eh : ew, H: rot ? ew : eh, vw, vh, k, rot, turn: this.turn || 0, rv: this.rv ? [...this.rv] : null };
  }

  toScreen(x, y, g = this.geom()) {
    const dx = (x - g.vw / 2) * g.k, dy = (y - g.vh / 2) * g.k;
    if (g.rot === 90) return { x: g.W / 2 + dy, y: g.H / 2 - dx };
    if (g.rot === -90) return { x: g.W / 2 - dy, y: g.H / 2 + dx };
    return { x: g.W / 2 + dx, y: g.H / 2 + dy };
  }

  toVideo(sx, sy, g = this.geom()) {
    const a = sx - g.W / 2, b = sy - g.H / 2;
    let dx = a, dy = b;
    if (g.rot === 90) { dx = -b; dy = a; }
    if (g.rot === -90) { dx = b; dy = -a; }
    return { x: g.vw / 2 + dx / g.k, y: g.vh / 2 + dy / g.k };
  }
}
