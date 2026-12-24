// MASSIVE CAMARAS · reconocimiento facial
//
//   YuNet (detecta caras)  ──►  alineado  ──►  SFace (huella de 128 números)
//
// Ambos modelos son de OpenCV Zoo, licencia Apache 2.0: se pueden vender.
// NO usamos InsightFace (buffalo_l, antelopev2): sus pesos son solo para
// investigación, no comerciales. Es la misma trampa que Ultralytics con AGPL,
// en otro envase, y es el error que comete casi todo tutorial de internet.
//
// PRIVACIDAD POR DISEÑO: aquí no se guarda ninguna foto. Lo único que sale de
// este módulo es un vector de 128 números del que no se puede reconstruir la
// cara. Esa decisión es la que hace defendible el sistema frente a la Ley 29733.

import ort from 'onnxruntime-node';
import path from 'node:path';

const LADO = 640;          // tamaño del frame, que coincide con la entrada de YuNet
const CARA = 112;          // tamaño que espera SFace
const ESTRIDOS = [8, 16, 32];

// Plantilla canónica de 5 puntos (estándar ArcFace, en píxeles sobre 112x112).
// El orden coincide con el que devuelve YuNet: ojo derecho, ojo izquierdo,
// nariz, comisura derecha, comisura izquierda.
const PLANTILLA = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];

// Umbral de coseno recomendado por OpenCV para SFace. Por encima = misma persona.
export const UMBRAL_COSENO = 0.363;

export class Rostros {
  /**
   * @param {object} op
   * @param {string} op.dir        carpeta de modelos
   * @param {string[]} op.proveedores  ['cpu'] o ['webgpu','cpu']
   * @param {number} op.umbralCara confianza mínima de detección de cara
   *
   * IMPORTANTE: el frame debe llegar SIN deformar, con bandas negras si hace
   * falta (letterbox). Medido sobre una cara real:
   *
   *   frame en proporción real  -> relación ojos/ojos-boca = 0.864
   *   frame aplastado a 640x640 -> relación = 1.408   (plantilla: 0.866)
   *
   * Y no es solo el alineado: con el frame aplastado la propia caja que estima
   * YuNet se va al doble de alto, porque la red nunca vio caras estiradas.
   * Por eso no vale corregir el aspecto después; hay que no deformar.
   * Usa `aLetterbox()` para preparar el frame.
   */
  constructor(op = {}) {
    this.dir = op.dir || 'modelos';
    this.proveedores = op.proveedores || ['cpu'];
    this.umbralCara = op.umbralCara ?? 0.7;
    this.yunet = null;
    this.sface = null;
    this.activo = false;
    // Reutilizamos los búferes: esto corre muchas veces por segundo y
    // reservar memoria en cada llamada dispara el recolector de basura.
    this._bufDet = new Float32Array(3 * LADO * LADO);
    this._bufCara = new Float32Array(3 * CARA * CARA);
  }

  async cargar() {
    const abrir = async (archivo) => {
      for (const ep of this.proveedores) {
        try {
          return await ort.InferenceSession.create(path.join(this.dir, archivo), {
            executionProviders: [ep], graphOptimizationLevel: 'all', logSeverityLevel: 3,
            // Por defecto ONNX Runtime usa todos los hilos y los deja girando en
            // vacío entre pasadas: 17 núcleos de 24 ocupados (medido 22-dic-2026)
            // y el doble de lento. Así, 0,1 núcleos y la misma salida.
            intraOpNumThreads: 4, extra: { session: { intra_op: { allow_spinning: '0' } } },
          });
        } catch { /* probamos el siguiente proveedor */ }
      }
      throw new Error(`no se pudo cargar ${archivo}`);
    };
    this.yunet = await abrir('yunet.onnx');
    this.sface = await abrir('sface.onnx');
    this.activo = true;
    return this;
  }

  // ------------------------------------------------------------ detección
  /**
   * Busca caras en un frame RGB plano de 640x640.
   * @param {Buffer|Uint8Array} rgb  HWC uint8, 640*640*3
   * @returns {Array<{caja:{x,y,w,h}, puntos:number[][], score:number}>}
   */
  async detectar(rgb) {
    // YuNet se entrenó SIN normalizar: el tensor lleva los valores 0-255 tal cual.
    // Dividir entre 255 aquí (el reflejo natural) destroza la detección.
    const plano = LADO * LADO;
    for (let i = 0; i < plano; i++) {
      const j = i * 3;
      this._bufDet[i] = rgb[j + 2];              // B  ← YuNet espera BGR
      this._bufDet[plano + i] = rgb[j + 1];      // G
      this._bufDet[plano * 2 + i] = rgb[j];      // R
    }
    const salida = await this.yunet.run({
      input: new ort.Tensor('float32', this._bufDet, [1, 3, LADO, LADO]),
    });

    const caras = [];
    for (const s of ESTRIDOS) {
      const cols = LADO / s;
      const cls = salida[`cls_${s}`].data;
      const obj = salida[`obj_${s}`].data;
      const box = salida[`bbox_${s}`].data;
      const kps = salida[`kps_${s}`].data;

      for (let i = 0; i < cls.length; i++) {
        // La confianza es la media geométrica de "hay algo" y "es una cara".
        // OpenCV recorta cada factor a [0,1] antes de la raíz; sin ese recorte
        // una activación por encima de 1 inflaría la puntuación.
        const c1 = Math.min(1, Math.max(0, cls[i]));
        const o1 = Math.min(1, Math.max(0, obj[i]));
        const score = Math.sqrt(c1 * o1);
        if (score < this.umbralCara) continue;

        const c = i % cols, r = (i / cols) | 0;
        const o = i * 4;
        const cx = (c + box[o]) * s;
        const cy = (r + box[o + 1]) * s;
        const w = Math.exp(box[o + 2]) * s;
        const h = Math.exp(box[o + 3]) * s;

        const puntos = [];
        for (let k = 0; k < 5; k++) {
          puntos.push([(c + kps[i * 10 + k * 2]) * s, (r + kps[i * 10 + k * 2 + 1]) * s]);
        }
        caras.push({ caja: { x: cx - w / 2, y: cy - h / 2, w, h }, puntos, score: +score.toFixed(3) });
      }
    }
    return nms(caras, 0.3);
  }

  // ------------------------------------------------------------ huella
  /**
   * Alinea la cara y devuelve su huella de 128 números, ya normalizada
   * para que comparar sea un simple producto escalar.
   * @returns {Float32Array} 128 valores
   */
  async huella(rgb, cara) {
    recortarAlineado(rgb, cara.puntos, this._bufCara);
    const salida = await this.sface.run({
      data: new ort.Tensor('float32', this._bufCara, [1, 3, CARA, CARA]),
    });
    const v = salida.fc1.data;
    // Normalizamos a longitud 1: así el coseno es solo v1·v2, sin divisiones.
    let n = 0;
    for (let i = 0; i < v.length; i++) n += v[i] * v[i];
    n = Math.sqrt(n) || 1;
    const out = new Float32Array(v.length);
    for (let i = 0; i < v.length; i++) out[i] = v[i] / n;
    return out;
  }

  /** Atajo: detecta la cara más grande de un recorte y devuelve su huella. */
  async huellaDeFrame(rgb, regionOpcional = null) {
    const caras = await this.detectar(rgb);
    const cand = regionOpcional ? caras.filter(c => dentro(c.caja, regionOpcional)) : caras;
    if (!cand.length) return null;
    // La más grande: es la más cercana a la cámara y la que mejor huella da.
    cand.sort((a, b) => b.caja.w * b.caja.h - a.caja.w * a.caja.h);
    return { cara: cand[0], huella: await this.huella(rgb, cand[0]) };
  }
}

// ------------------------------------------------------------------ catálogo
/**
 * Las personas dadas de alta y la búsqueda por similitud.
 *
 * Con pocos cientos de personas una comparación lineal sobra: son 128
 * multiplicaciones por persona, microsegundos. Solo haría falta un índice
 * vectorial pasando de unas decenas de miles.
 */
export class Catalogo {
  constructor() {
    this.personas = new Map();   // id -> {id, nombre, rol, huellas:[Float32Array], alta}
  }

  /** Varias huellas por persona mejoran mucho el acierto (distintos ángulos). */
  registrar(id, nombre, huella, extra = {}) {
    const p = this.personas.get(id) || { id, nombre, huellas: [], alta: new Date().toISOString(), ...extra };
    p.nombre = nombre;
    p.huellas.push(huella instanceof Float32Array ? huella : Float32Array.from(huella));
    // Tope por persona: cinco tomas sin nada, cinco con mascarilla y cinco con lentes y mascarilla.
    if (p.huellas.length > 15) p.huellas.shift();
    this.personas.set(id, p);
    return p;
  }

  olvidar(id) { return this.personas.delete(id); }

  /**
   * @returns {{id,nombre,similitud}|null}  null si nadie supera el umbral
   */
  buscar(huella, umbral = UMBRAL_COSENO) {
    let mejor = null;
    for (const p of this.personas.values()) {
      for (const h of p.huellas) {
        let s = 0;
        for (let i = 0; i < huella.length; i++) s += huella[i] * h[i];
        if (s > (mejor?.similitud ?? -Infinity)) mejor = { id: p.id, nombre: p.nombre, similitud: s };
      }
    }
    if (!mejor || mejor.similitud < umbral) return null;
    mejor.similitud = +mejor.similitud.toFixed(4);
    return mejor;
  }

  get tamano() { return this.personas.size; }

  /** Para guardar en disco o en la nube. Solo vectores, nunca imágenes. */
  aJSON() {
    return [...this.personas.values()].map(p => ({
      id: p.id, nombre: p.nombre, rol: p.rol, alta: p.alta,
      huellas: p.huellas.map(h => Array.from(h)),
    }));
  }

  desdeJSON(filas) {
    this.personas.clear();
    for (const f of filas || []) {
      this.personas.set(f.id, {
        ...f, huellas: (f.huellas || []).map(h => Float32Array.from(h)),
      });
    }
    return this;
  }
}

// ------------------------------------------------------------------ pistas
/**
 * Guarda la MEJOR cara de cada pista mientras la persona está en escena,
 * y la entrega una sola vez cuando cruza o cuando se pierde.
 *
 * Esta clase es la que hace que el reconocimiento sea barato: sin ella habría
 * que sacar la huella en cada frame (5 veces por segundo y por persona);
 * con ella, una vez por persona. Es la diferencia entre 2 y 4 cámaras por
 * aparato, y son unas pocas líneas.
 */
export class MejorCara {
  constructor() { this.porPista = new Map(); }

  /** Llamar en cada frame, con las caras detectadas y las pistas activas. */
  observar(caras, pistas) {
    for (const p of pistas) {
      // Buscamos la cara que cae dentro de la caja de esta persona.
      let mejor = null;
      for (const c of caras) {
        if (!dentro(c.caja, p.caja)) continue;
        const area = c.caja.w * c.caja.h;
        if (!mejor || area > mejor.area) mejor = { cara: c, area };
      }
      if (!mejor) continue;

      const prev = this.porPista.get(p.id);
      // Nos quedamos con la cara más grande vista: es la más nítida.
      if (!prev || mejor.area > prev.area) {
        this.porPista.set(p.id, { area: mejor.area, cara: mejor.cara, usada: false });
      }
    }
  }

  /** La mejor cara de una pista, o null si no se vio ninguna o ya se usó. */
  tomar(pistaId) {
    const e = this.porPista.get(pistaId);
    if (!e || e.usada) return null;
    e.usada = true;
    return e.cara;
  }

  soltar(pistaId) { this.porPista.delete(pistaId); }

  /** Limpieza: las pistas que ya no existen no deben acumularse en memoria. */
  podar(idsVivos) {
    const vivos = new Set(idsVivos);
    for (const id of this.porPista.keys()) if (!vivos.has(id)) this.porPista.delete(id);
  }
}

// ------------------------------------------------------------------ letterbox

/**
 * Convierte el frame aplastado de 640x640 (el que come RT-DETR) en uno de
 * 640x640 con proporción real y bandas negras arriba y abajo, que es lo que
 * necesita YuNet.
 *
 * Reaprovechamos el frame que ya existe en vez de pedirle a ffmpeg una segunda
 * salida: el eje que tocamos es el único que se estiró, así que comprimirlo de
 * vuelta recupera casi toda la información original y nos ahorra decodificar
 * el vídeo dos veces, que es lo caro.
 *
 * @param {Buffer|Uint8Array} rgb  frame aplastado, 640*640*3
 * @param {number} altoReal        alto del vídeo original (360 para la Tapo)
 * @param {number} anchoReal       ancho del vídeo original (640 para la Tapo)
 * @param {Uint8Array} destino     búfer reutilizable de 640*640*3
 * @returns {{banda:number, filas:number, ancho:number, alto:number}} para deshacer el mapeo
 */
export function aLetterbox(rgb, altoReal, anchoReal, destino) {
  const filas = Math.round(LADO * altoReal / anchoReal);   // 360 para 16:9
  const banda = ((LADO - filas) / 2) | 0;
  destino.fill(0);

  for (let y = 0; y < filas; y++) {
    // De vuelta al frame aplastado: la fila `y` del contenido sale de
    // estirar `filas` hasta LADO, así que muestreamos en proporción.
    const sy = y * LADO / filas;
    const y0 = Math.min(LADO - 1, sy | 0);
    const y1 = Math.min(LADO - 1, y0 + 1);
    const f = sy - y0;

    for (let x = 0; x < LADO; x++) {
      const o0 = (y0 * LADO + x) * 3, o1 = (y1 * LADO + x) * 3;
      const d = ((y + banda) * LADO + x) * 3;
      destino[d]     = rgb[o0]     * (1 - f) + rgb[o1]     * f;
      destino[d + 1] = rgb[o0 + 1] * (1 - f) + rgb[o1 + 1] * f;
      destino[d + 2] = rgb[o0 + 2] * (1 - f) + rgb[o1 + 2] * f;
    }
  }
  return { banda, filas, ancho: anchoReal, alto: altoReal };
}

/**
 * Lleva una caja del frame letterbox a las coordenadas del vídeo original,
 * que es el espacio en el que vive el rastreador. Sin este paso las caras y
 * las pistas estarían en sistemas distintos y nunca se cruzarían.
 */
export function deLetterbox(caja, info) {
  const kx = info.ancho / LADO;
  const ky = info.alto / info.filas;
  return {
    x: caja.x * kx,
    y: (caja.y - info.banda) * ky,
    w: caja.w * kx,
    h: caja.h * ky,
  };
}

// ------------------------------------------------------------------ auxiliares

/** ¿La caja `a` está mayormente dentro de `b`? */
function dentro(a, b) {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a.w * a.h) > 0.6;
}

/** Supresión de solapes. YuNet sí la necesita (RT-DETR no, por eso lo elegimos). */
function nms(caras, iouMax) {
  caras.sort((a, b) => b.score - a.score);
  const ganan = [];
  for (const c of caras) {
    let tapada = false;
    for (const g of ganan) {
      const x1 = Math.max(c.caja.x, g.caja.x), y1 = Math.max(c.caja.y, g.caja.y);
      const x2 = Math.min(c.caja.x + c.caja.w, g.caja.x + g.caja.w);
      const y2 = Math.min(c.caja.y + c.caja.h, g.caja.y + g.caja.h);
      const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
      const uni = c.caja.w * c.caja.h + g.caja.w * g.caja.h - inter;
      if (inter / uni > iouMax) { tapada = true; break; }
    }
    if (!tapada) ganan.push(c);
  }
  return ganan;
}

/**
 * Alineado: lleva los 5 puntos de la cara a la plantilla canónica.
 *
 * Sin esto la huella se degrada mucho, porque SFace da por hecho que los ojos
 * están siempre en el mismo sitio. Resolvemos una transformación de semejanza
 * (rotación + escala + traslación) por mínimos cuadrados; centrando ambos
 * conjuntos de puntos, sale en forma cerrada y no hace falta ni SVD ni OpenCV.
 *
 * Escribe directamente en `destino` (RGB plano, 0-255, sin normalizar).
 *
 * OJO con el orden de canales: las dos redes NO coinciden. En OpenCV, YuNet usa
 * blobFromImage(img) con swapRB=false (le llega BGR) y SFace usa
 * blobFromImage(img, 1, ..., swapRB=true) (le llega RGB). Equivocarse aquí no
 * da ningún error: solo degrada la huella en silencio, que es peor.
 */
export function transformacionSemejanza(puntos) {
  let sx = 0, sy = 0, dx = 0, dy = 0;
  for (let i = 0; i < 5; i++) {
    sx += puntos[i][0]; sy += puntos[i][1];
    dx += PLANTILLA[i][0]; dy += PLANTILLA[i][1];
  }
  sx /= 5; sy /= 5; dx /= 5; dy /= 5;

  let num1 = 0, num2 = 0, den = 0;
  for (let i = 0; i < 5; i++) {
    const px = puntos[i][0] - sx, py = puntos[i][1] - sy;
    const qx = PLANTILLA[i][0] - dx, qy = PLANTILLA[i][1] - dy;
    num1 += px * qx + py * qy;     // parte de rotación/escala
    num2 += px * qy - py * qx;
    den += px * px + py * py;
  }
  den = den || 1;
  const a = num1 / den, b = num2 / den;        // origen -> plantilla
  const tx = dx - (a * sx - b * sy);
  const ty = dy - (b * sx + a * sy);
  return { a, b, tx, ty };
}

/** Dónde caen los 5 puntos tras alinear. Sirve para comprobar el alineado. */
export function residuoAlineado(puntos) {
  const { a, b, tx, ty } = transformacionSemejanza(puntos);
  let peor = 0;
  for (let i = 0; i < 5; i++) {
    const x = puntos[i][0], y = puntos[i][1];
    const u = a * x - b * y + tx, v = b * x + a * y + ty;
    const d = Math.hypot(u - PLANTILLA[i][0], v - PLANTILLA[i][1]);
    if (d > peor) peor = d;
  }
  return peor;   // en píxeles sobre el recorte de 112x112
}

function recortarAlineado(rgb, puntos, destino) {
  const { a, b, tx, ty } = transformacionSemejanza(puntos);

  // Recorremos el destino y muestreamos el origen: así no quedan huecos.
  const det = a * a + b * b || 1;
  const plano = CARA * CARA;
  for (let v = 0; v < CARA; v++) {
    for (let u = 0; u < CARA; u++) {
      const ux = u - tx, uy = v - ty;
      const x = (a * ux + b * uy) / det;
      const y = (-b * ux + a * uy) / det;

      const i = v * CARA + u;
      if (x < 0 || y < 0 || x >= LADO - 1 || y >= LADO - 1) {
        destino[i] = destino[plano + i] = destino[plano * 2 + i] = 0;
        continue;
      }
      // Interpolación bilineal: sin ella los bordes quedan dentados y la
      // huella pierde precisión.
      const x0 = x | 0, y0 = y | 0;
      const fx = x - x0, fy = y - y0;
      const o00 = (y0 * LADO + x0) * 3, o10 = o00 + 3;
      const o01 = o00 + LADO * 3, o11 = o01 + 3;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy, w11 = fx * fy;

      for (let ch = 0; ch < 3; ch++) {
        // El origen ya es RGB y SFace quiere RGB: copiamos canal a canal.
        destino[ch * plano + i] = rgb[o00 + ch] * w00 + rgb[o10 + ch] * w10 +
                                  rgb[o01 + ch] * w01 + rgb[o11 + ch] * w11;
      }
    }
  }
}
