// RT-DETRv2 R18 sobre ONNX Runtime Web.
// Modelo: onnx-community/rtdetr_v2_r18vd-ONNX · Apache 2.0 (apto para uso comercial).
//
//   const det = await RTDetr.cargar({ umbral: 0.5 });
//   const personas = await det.detectar(video);   // [{clase, nombre, score, caja:{x,y,w,h}}]
//
// Notas de implementación que costaron depurar:
//  · do_normalize = false en el preprocesador: solo se divide entre 255.
//    NO se aplica media/desviación, aunque el config las liste. Es el error clásico.
//  · Las salidas son logits sin normalizar: hay que aplicar SIGMOIDE por clase
//    (no softmax) porque RT-DETR se entrena con focal loss.
//  · Es NMS-free por diseño: no hace falta supresión de no-máximos.
//  · pred_boxes viene en formato cxcywh NORMALIZADO a [0,1].
//  · El servidor debe enviar COOP + COEP para que WASM use varios hilos.
//    Sin eso va a un solo hilo y tarda unas 2,5 veces más.

const ORT_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/onnxruntime-web/1.29.0/';
const LADO = 640;                 // el modelo espera 640x640 fijo

function cargarORT() {
  if (window.ort) return Promise.resolve(window.ort);
  return new Promise((ok, mal) => {
    const s = document.createElement('script');
    s.src = ORT_CDN + 'ort.min.js';
    s.crossOrigin = 'anonymous';
    s.onload = () => ok(window.ort);
    s.onerror = () => mal(new Error('no se pudo cargar ONNX Runtime desde el CDN'));
    document.head.appendChild(s);
  });
}

export class RTDetr {

  /**
   * @param {object} op
   * @param {string} op.modelo   ruta al .onnx  (def. el cuantizado, más rápido)
   * @param {number} op.umbral   confianza mínima            (def. 0.5)
   * @param {string[]} op.clases nombres a conservar, o null para todas (def. ['person'])
   */
  static async cargar(op = {}) {
    const ort = await cargarORT();
    ort.env.wasm.wasmPaths = ORT_CDN;
    ort.env.wasm.simd = true;
    ort.env.wasm.numThreads = self.crossOriginIsolated
      ? Math.min(navigator.hardwareConcurrency || 4, 12)
      : 1;

    const ruta = op.modelo || '/modelos/rtdetr_q.onnx';
    const t0 = performance.now();

    // WebGPU falla en este modelo (kernel AveragePool con ceil_mode sin
    // implementar en ONNX Runtime Web), así que vamos directos a WASM.
    const ses = await ort.InferenceSession.create(ruta, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });

    const cfg = await (await fetch('/modelos/config.json')).json();
    const d = new RTDetr();
    d.ort = ort;
    d.ses = ses;
    d.etiquetas = cfg.id2label || {};
    d.umbral = op.umbral ?? 0.5;
    d.filtro = op.clases === null ? null : (op.clases || ['person']);
    d.msCarga = Math.round(performance.now() - t0);
    d.hilos = ort.env.wasm.numThreads;
    d.aislado = !!self.crossOriginIsolated;
    d.modelo = ruta.split('/').pop();

    // Lienzo reutilizable: crearlo en cada frame dispararía el recolector.
    d._c = document.createElement('canvas');
    d._c.width = d._c.height = LADO;
    d._cx = d._c.getContext('2d', { willReadFrequently: true });
    d._buf = new Float32Array(3 * LADO * LADO);

    d.ultimaInferencia = 0;
    return d;
  }

  /** @param {HTMLVideoElement|HTMLCanvasElement} fuente */
  async detectar(fuente) {
    const anchoOrig = fuente.videoWidth || fuente.width;
    const altoOrig = fuente.videoHeight || fuente.height;
    if (!anchoOrig || !altoOrig) return [];

    // --- Preprocesado ---
    // Redimensiona a 640x640 deformando la relación de aspecto: es lo que hace
    // RTDetrImageProcessor con do_pad=false, así que hay que replicarlo igual.
    this._cx.drawImage(fuente, 0, 0, LADO, LADO);
    const px = this._cx.getImageData(0, 0, LADO, LADO).data;
    const buf = this._buf, plano = LADO * LADO;
    for (let i = 0; i < plano; i++) {
      const j = i * 4;
      buf[i]             = px[j]     / 255;
      buf[plano + i]     = px[j + 1] / 255;
      buf[plano * 2 + i] = px[j + 2] / 255;
    }

    const t0 = performance.now();
    const salida = await this.ses.run({
      pixel_values: new this.ort.Tensor('float32', buf, [1, 3, LADO, LADO]),
    });
    this.ultimaInferencia = Math.round(performance.now() - t0);

    // --- Postprocesado ---
    const lg = salida.logits.data;
    const bx = salida.pred_boxes.data;
    const nConsultas = salida.logits.dims[1];   // 300
    const nClases = salida.logits.dims[2];      // 80
    const dets = [];

    for (let q = 0; q < nConsultas; q++) {
      let mejor = -Infinity, cls = -1;
      const base = q * nClases;
      for (let k = 0; k < nClases; k++) {
        const v = lg[base + k];
        if (v > mejor) { mejor = v; cls = k; }
      }
      const score = 1 / (1 + Math.exp(-mejor));   // sigmoide, no softmax
      if (score < this.umbral) continue;

      const nombre = this.etiquetas[cls] || ('clase_' + cls);
      if (this.filtro && !this.filtro.includes(nombre)) continue;

      const o = q * 4;
      const cx = bx[o], cy = bx[o + 1], w = bx[o + 2], h = bx[o + 3];
      dets.push({
        clase: cls,
        nombre,
        score: +score.toFixed(3),
        caja: {
          x: Math.round((cx - w / 2) * anchoOrig),
          y: Math.round((cy - h / 2) * altoOrig),
          w: Math.round(w * anchoOrig),
          h: Math.round(h * altoOrig),
        },
      });
    }
    return dets.sort((a, b) => b.score - a.score);
  }

  cerrar() { try { this.ses.release?.(); } catch {} }
}
