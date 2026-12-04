// MASSIVE CAMARAS · recortes de cara (el «zoom» del rostro)
//
// La foto del momento es el fotograma entero: sirve para ver el contexto, pero
// la cara ocupa unos pocos píxeles y cuesta reconocer a quién se refiere. Para
// poner nombre a un visitante o confirmar una duda, lo útil es la cara en
// grande. Esto guarda un recorte cuadrado de la cara, con un poco de margen.
//
// Va en un almacén propio y no con las capturas: las capturas se podan a las
// 200, y la cara de un visitante tiene que durar lo que dura su ficha.
//
// Son imágenes de la cara de personas: dato biométrico. Se quedan en el aparato,
// se podan solas y la carpeta está fuera del repositorio (.gitignore).

import { spawn } from 'node:child_process';
import path from 'node:path';
import { Almacen } from '../almacen.mjs';

const LADO = 640;      // el letterbox donde se detectan las caras

export class Caras extends Almacen {
  /**
   * @param {object} op
   * @param {string} op.dir     carpeta de los .jpg
   * @param {string} op.ffmpeg  ruta al ejecutable
   * @param {number} op.maximo  cuántas se conservan (def. 600)
   * @param {number} op.dias    antigüedad máxima (def. 14, lo mismo que un visitante)
   * @param {number} op.lado    tamaño del recorte en px (def. 192)
   * @param {() => Set<string>} [op.enUso]  recortes que no se borran por número
   */
  constructor(op = {}) {
    super(op.dir, op.maximo ?? 600, op.dias ?? 14, { enUso: op.enUso });
    this.ffmpeg = op.ffmpeg;
    this.lado = op.lado ?? 192;
    this.enCurso = 0;
  }

  /**
   * Guarda el recorte de una cara. No espera a que termine.
   * @param {Uint8Array} lb   letterbox RGB24 640x640 en el que se detectó la cara
   * @param {{x,y,w,h}} caja  la cara, en coordenadas de ese letterbox
   * @param {object} meta     {camara, pista, ts}
   * @returns {string|null}   nombre del archivo, o null si se descartó
   */
  guardar(lb, caja, meta = {}) {
    if (this.enCurso >= 2) { this.descartados++; return null; }
    const r = recuadro(caja);
    if (!r) return null;
    const ts = meta.ts || new Date().toISOString();
    const archivo = `${meta.camara}-${ts.replace(/[:.]/g, '-')}-p${meta.pista}-cara.jpg`;

    this.enCurso++;
    const ff = spawn(this.ffmpeg, [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${LADO}x${LADO}`, '-i', '-',
      '-vf', `crop=${r.l}:${r.l}:${r.x}:${r.y},scale=${this.lado}:${this.lado}:flags=lanczos`,
      '-frames:v', '1', '-q:v', '4',
      '-y', path.join(this.dir, archivo),
    ]);
    ff.on('close', () => { this.enCurso--; });
    ff.on('error', () => { this.enCurso--; });
    ff.stdin.on('error', () => {});
    // Copia: el letterbox de la cámara se reescribe en la siguiente pasada.
    ff.stdin.end(Buffer.from(lb));

    this.anotar({ archivo, ts, camara: meta.camara ?? null, pista: meta.pista ?? null, tam: Math.round(caja.w) });
    return archivo;
  }
}

/**
 * El cuadrado que se recorta: la cara con un 40 % de margen (pelo, barbilla),
 * centrado en ella y metido dentro de la imagen.
 */
export function recuadro(caja) {
  if (!caja || caja.w < 8 || caja.h < 8) return null;
  const cx = caja.x + caja.w / 2, cy = caja.y + caja.h / 2;
  const l = Math.min(LADO, Math.round(Math.max(caja.w, caja.h) * 1.4));
  const x = Math.round(Math.min(LADO - l, Math.max(0, cx - l / 2)));
  const y = Math.round(Math.min(LADO - l, Math.max(0, cy - l / 2)));
  return { x, y, l };
}
