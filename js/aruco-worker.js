// Riconoscimento dei bersagli stampati, in un thread separato per non bloccare il gioco.
importScripts('../vendor/cv.js', '../vendor/aruco.js');
importScripts('markers.js');

const detector = new AR.Detector({ dictionaryName: FOTONE_DICT, maxHammingDistance: 2 });

self.onmessage = e => {
  const { id, w, h, buf } = e.data;
  let out = [];
  try {
    const markers = detector.detect({ width: w, height: h, data: new Uint8ClampedArray(buf) });
    out = markers
      .filter(m => m.id < FOTONE_COUNT)
      .map(m => ({ id: m.id, d: m.hammingDistance, c: m.corners.map(p => ({ x: p.x, y: p.y })) }));
  } catch (err) {}
  self.postMessage({ id, markers: out, buf }, [buf]);
};
