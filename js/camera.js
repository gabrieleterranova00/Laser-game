// Fotocamera posteriore a tutto schermo, con zoom digitale e conversione
// tra coordinate del video e coordinate dello schermo.

export class Camera {
  constructor(video) {
    this.video = video;
    this.stream = null;
    this.zoom = 1;
    this.error = null;
  }

  get ready() {
    return !!this.stream && this.video.videoWidth > 0;
  }

  async start() {
    if (this.ready) return true;
    this.error = null;
    if (!navigator.mediaDevices?.getUserMedia) {
      this.error = 'Questo browser non permette di usare la fotocamera. Apri il gioco con Safari (iPhone) o Chrome (Android).';
      return false;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
      });
    } catch (e) {
      this.error = e && e.name === 'NotAllowedError'
        ? 'Hai negato il permesso della fotocamera. Riattivalo dalle impostazioni del browser e ricarica la pagina.'
        : 'Non riesco ad aprire la fotocamera (' + (e && e.name || 'errore') + ').';
      return false;
    }
    const v = this.video;
    v.setAttribute('playsinline', '');
    v.muted = true;
    v.srcObject = this.stream;
    try { await v.play(); } catch (e) {}
    for (let i = 0; i < 50 && !v.videoWidth; i++) await new Promise(r => setTimeout(r, 100));
    this.stream.getVideoTracks()[0]?.addEventListener('ended', () => { this.stream = null; });
    return this.ready;
  }

  stop() {
    if (this.stream) this.stream.getTracks().forEach(t => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }

  setZoom(z) {
    this.zoom = z;
    this.video.style.transform = z !== 1 ? `scale(${z})` : '';
  }

  // Geometria di "object-fit: cover": il centro dello schermo è il centro del video.
  geom() {
    const v = this.video;
    const W = v.clientWidth || innerWidth;
    const H = v.clientHeight || innerHeight;
    const vw = v.videoWidth || 1;
    const vh = v.videoHeight || 1;
    const k = Math.max(W / vw, H / vh) * this.zoom;
    return { W, H, vw, vh, k };
  }

  toScreen(x, y, g = this.geom()) {
    return { x: g.W / 2 + (x - g.vw / 2) * g.k, y: g.H / 2 + (y - g.vh / 2) * g.k };
  }

  toVideo(sx, sy, g = this.geom()) {
    return { x: g.vw / 2 + (sx - g.W / 2) / g.k, y: g.vh / 2 + (sy - g.H / 2) / g.k };
  }
}
