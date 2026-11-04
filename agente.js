// SENTRY · Camera Agent
// Detección de personas en el cliente. Sin UI, sin dependencias más que MediaPipe.
// Emite eventos de intervalo (entrada / salida), no de frame.
//
//   const ag = new CameraAgent({ onEvento: e => console.log(e) });
//   await ag.iniciar();
//   ...
//   ag.detener();

import { ObjectDetector, FilesetResolver }
  from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

const WASM   = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODELO = "https://storage.googleapis.com/mediapipe-models/object_detector/" +
               "efficientdet_lite0/float32/1/efficientdet_lite0.tflite";

const FRAMES_ENTRADA = 2;      // frames seguidos para declarar presencia
const CAIDA_UMBRAL   = 0.15;   // histéresis: cuánto baja el umbral una vez dentro

export class CameraAgent {

  /**
   * @param {object} op
   * @param {number}   op.fps        inferencias por segundo        (def. 5)
   * @param {number}   op.umbral     confianza mínima de entrada    (def. 0.5)
   * @param {number}   op.gracia     segundos vacíos para cerrar    (def. 3)
   * @param {number}   op.ancho      resolución solicitada          (def. 1280)
   * @param {string}   op.deviceId   cámara concreta, o null
   * @param {boolean}  op.snapshot   adjuntar JPEG en la entrada    (def. true)
   * @param {function} op.onEvento   ({tipo, ts, personas, confianza, duracion, jpeg})
   * @param {function} op.onError
   */
  constructor(op = {}) {
    this.fps      = op.fps      ?? 5;
    this.umbral   = op.umbral   ?? 0.5;
    this.gracia   = op.gracia   ?? 3;
    this.ancho    = op.ancho    ?? 1280;
    this.deviceId = op.deviceId ?? null;
    this.snapshot = op.snapshot !== false;
    this.onEvento = op.onEvento ?? (e => console.log('[agente]', e));
    this.onError  = op.onError  ?? (e => console.error('[agente]', e));

    // El agente es dueño de su propio <video>: quien lo usa no aporta markup.
    // La fuente puede ser la webcam (por defecto) o un <video> que ya esté
    // reproduciendo otra cosa: un stream RTSP relevado, HLS, WebRTC…
    // Al detector le da igual de dónde salen los píxeles.
    this.videoExterno = op.videoExterno ?? null;
    this.video = this.videoExterno || document.createElement('video');
    this.video.autoplay = true;
    this.video.muted = true;
    this.video.playsInline = true;

    this.activo = false;
    this.delegado = null;
    this._reset();
  }

  _reset() {
    this._presencia = false;
    this._con = 0; this._sin = 0;
    this._t0 = 0; this._confMax = 0; this._pico = 0;
    this._ultima = 0;
  }

  async iniciar() {
    // Con fuente externa no hay cámara que abrir: solo esperar a que haya imagen.
    if (this.videoExterno) await this._esperarImagen();
    else await this._abrirCamara();
    await this._cargarModelo();
    this.activo = true;
    this._reset();
    requestAnimationFrame(() => this._bucle());
    return { ancho: this.video.videoWidth, alto: this.video.videoHeight, delegado: this.delegado };
  }

  detener() {
    this.activo = false;
    // Solo apagamos el stream si es NUESTRO. Una fuente externa la gestiona quien la creó.
    if (!this.videoExterno) this.stream?.getTracks().forEach(t => t.stop());
    this._reset();
  }

  /** Estado actual sin esperar a un evento. */
  get estado() {
    return {
      presencia: this._presencia,
      personas: this._pico,
      desde: this._presencia ? this._t0 : null,
    };
  }

  // ---------------------------------------------------------------- interno

  /** Fuente externa: espera a que el <video> tenga dimensiones reales. */
  _esperarImagen(msTope = 30000) {
    return new Promise((ok, mal) => {
      const listo = () => this.video.videoWidth > 0 && this.video.readyState >= 2;
      if (listo()) return ok();
      const t0 = Date.now();
      const t = setInterval(() => {
        if (listo()) { clearInterval(t); ok(); }
        else if (Date.now() - t0 > msTope) {
          clearInterval(t);
          mal(new Error('la fuente externa no entregó imagen en ' + (msTope / 1000) + ' s'));
        }
      }, 200);
    });
  }

  async _abrirCamara() {
    const base = { width: { ideal: this.ancho }, height: { ideal: Math.round(this.ancho * 9 / 16) } };
    if (this.deviceId) base.deviceId = { exact: this.deviceId };
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ video: base, audio: false });
    } catch (e) {
      if (e.name !== 'OverconstrainedError') throw e;
      // La cámara no da lo pedido: acepta su resolución nativa.
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: this.deviceId ? { deviceId: { exact: this.deviceId } } : true, audio: false });
    }
    this.video.srcObject = this.stream;
    await this.video.play();
  }

  async _cargarModelo() {
    const vision = await FilesetResolver.forVisionTasks(WASM);
    const crear = d => ObjectDetector.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODELO, delegate: d },
      runningMode: 'VIDEO',
      scoreThreshold: Math.max(0.1, this.umbral - CAIDA_UMBRAL),  // filtra fino arriba
      categoryAllowlist: ['person'],
    });
    try {
      this.detector = await crear('GPU');
      this.delegado = 'GPU';
    } catch {
      this.detector = await crear('CPU');   // drivers viejos o aceleración desactivada
      this.delegado = 'CPU';
    }
  }

  _bucle() {
    if (!this.activo) return;
    const t = performance.now();

    if (t - this._ultima >= 1000 / this.fps && this.video.readyState >= 2) {
      this._ultima = t;
      try {
        this._procesar(this.detector.detectForVideo(this.video, t).detections, t);
      } catch (e) { this.onError(e); }
    }
    requestAnimationFrame(() => this._bucle());
  }

  _procesar(detecciones, t) {
    // Histéresis: entrar cuesta más que mantenerse.
    const activo = this._presencia ? Math.max(0.1, this.umbral - CAIDA_UMBRAL) : this.umbral;
    const personas = detecciones.filter(d => d.categories[0].score >= activo);

    if (personas.length) {
      this._con++; this._sin = 0;
      this._confMax = Math.max(this._confMax, ...personas.map(p => p.categories[0].score));
      this._pico = Math.max(this._pico, personas.length);
    } else {
      this._sin++; this._con = 0;
    }

    // Debounce: salir exige `gracia` segundos seguidos sin nadie.
    const framesGracia = Math.max(1, Math.round(this.gracia * this.fps));

    if (!this._presencia && this._con >= FRAMES_ENTRADA) {
      this._presencia = true;
      this._t0 = t;
      this._emitir('entrada', { personas: this._pico, confianza: +this._confMax.toFixed(3) });
    } else if (this._presencia && this._sin >= framesGracia) {
      this._presencia = false;
      this._emitir('salida', {
        personas: this._pico,
        confianza: +this._confMax.toFixed(3),
        duracion: +((t - this._t0) / 1000).toFixed(1),
      });
      this._confMax = 0; this._pico = 0;
    }
  }

  async _emitir(tipo, datos) {
    const ev = { tipo, ts: new Date().toISOString(), ...datos };
    if (tipo === 'entrada' && this.snapshot) {
      try { ev.jpeg = await this._capturar(); } catch (e) { this.onError(e); }
    }
    this.onEvento(ev);
  }

  /** Frame actual a resolución nativa, como Blob JPEG. */
  _capturar(calidad = 0.85) {
    const c = document.createElement('canvas');
    c.width = this.video.videoWidth;
    c.height = this.video.videoHeight;
    c.getContext('2d').drawImage(this.video, 0, 0);
    return new Promise(r => c.toBlob(r, 'image/jpeg', calidad));
  }
}
