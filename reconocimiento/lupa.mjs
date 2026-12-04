// Lupa: caras desde la señal de ALTA resolución de la cámara.
//
// El conteo y la grabación van con la señal baja (stream2, 640×360): basta
// para ver personas y ocupa poco. Pero en 640×360 una cara a unos metros mide
// ~45 px, y con eso la huella de SFace sale floja (la misma persona parece
// otra). La lupa lee además la señal alta (stream1) a pocos fps, guarda solo
// el último fotograma, y para cada persona que hay que identificar recorta su
// cabeza de ahí y la amplía a 640×640, que es lo que come YuNet. La cara sale
// así 2-3 veces más grande, con detalle de verdad.
//
// Si la señal alta no llega (cámara sin stream1, caída, o fotograma viejo),
// el servicio sigue como antes, con el letterbox de la baja.

import { spawn } from 'node:child_process';

export const LADO = 640;

export class Lupa {
  /**
   * @param {object} op
   * @param {string} op.ffmpeg   ruta a ffmpeg
   * @param {string} op.url      RTSP de la señal alta (con credenciales)
   * @param {number} op.ancho    ancho al que se decodifica (alto por proporción)
   * @param {number} op.alto
   * @param {number} [op.fps]    fotogramas por segundo que se guardan
   * @param {Function} [op.log]
   */
  constructor({ ffmpeg, url, ancho = 1920, alto = 1080, fps = 3, log = () => {} }) {
    Object.assign(this, { ffmpeg, url, ancho, alto, fps, log });
    this.ultimo = null;          // { rgb, ts }
    this.parando = false;
    this.ff = null;
  }

  iniciar() {
    if (this.ff || this.parando) return;
    const tam = this.ancho * this.alto * 3;
    const ff = this.ff = spawn(this.ffmpeg, [
      '-hide_banner', '-loglevel', 'error',
      '-rtsp_transport', 'tcp', '-timeout', '10000000', '-i', this.url,
      '-an', '-vf', `fps=${this.fps},scale=${this.ancho}:${this.alto}`,
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
    ]);
    // Dos búferes que se alternan: el que se lee nunca es el que se escribe.
    const bufs = [Buffer.alloc(tam), Buffer.alloc(tam)];
    let cual = 0, lleno = 0;
    ff.stdout.on('data', trozo => {
      let o = 0;
      while (o < trozo.length) {
        const n = Math.min(tam - lleno, trozo.length - o);
        trozo.copy(bufs[cual], lleno, o, o + n);
        lleno += n; o += n;
        if (lleno === tam) {
          if (this.fallos) { this.log(`lupa: señal alta de vuelta tras ${this.fallos} intento(s)`); this.fallos = 0; }
          this.ultimo = { rgb: bufs[cual], ts: Date.now() };
          cual ^= 1; lleno = 0;
        }
      }
    });
    let err = '';
    ff.stderr.on('data', d => { err = (err + d).slice(-300); });
    ff.on('error', e => { err = e.message; });   // sin esto, un fallo al lanzar tumbaba el proceso
    ff.on('close', code => {
      this.ff = null; this.ultimo = null;
      if (this.parando) return;
      // Con la cámara apagada esto se repetía cada 15 s toda la noche: se
      // avisa del primer corte y luego cada 40 intentos (~10 min).
      this.fallos = (this.fallos || 0) + 1;
      if (this.fallos === 1 || this.fallos % 40 === 0)
        this.log(`lupa: señal alta cortada (${code})${err ? ': ' + err.trim().split('\n').pop().slice(0, 100) : ''}; reintento cada 15 s (intento ${this.fallos})`);
      err = '';
      setTimeout(() => this.iniciar(), 15000);
    });
  }

  detener() { this.parando = true; this.ff?.kill('SIGKILL'); this.ff = null; this.ultimo = null; }

  /** El último fotograma alto, si es reciente. */
  fresco(maxMs = 1500) {
    return this.ultimo && Date.now() - this.ultimo.ts <= maxMs ? this.ultimo : null;
  }
}

/**
 * Zona de la cabeza de una persona, en coordenadas del vídeo bajo: la parte
 * de arriba de su caja, cuadrada y con margen. Las cajas de personas se cortan
 * a veces por arriba, así que se sube un poco.
 */
export function zonaCabeza(caja, anchoVid, altoVid) {
  const lado = Math.max(caja.w * 1.1, Math.min(caja.h * 0.55, caja.w * 1.8), 24);
  const cx = caja.x + caja.w / 2;
  let x = cx - lado / 2, y = caja.y - lado * 0.15;
  x = Math.max(0, Math.min(anchoVid - lado, x));
  y = Math.max(0, Math.min(altoVid - lado, y));
  return { x, y, w: Math.min(lado, anchoVid), h: Math.min(lado, altoVid) };
}

/**
 * Recorta `zona` (coordenadas del vídeo bajo) del fotograma alto y la escribe
 * ampliada en `destino` (640×640, RGB) arriba a la izquierda, con negro en lo
 * que sobre. Bilineal. Devuelve cómo volver a coordenadas del vídeo bajo.
 */
export function recortar(alto, anchoA, altoA, zona, anchoVid, altoVid, destino) {
  const kx = anchoA / anchoVid, ky = altoA / altoVid;
  const zx = zona.x * kx, zy = zona.y * ky, zw = zona.w * kx, zh = zona.h * ky;
  const escala = Math.min(LADO / zw, LADO / zh);      // px de destino por px alto
  const w = Math.min(LADO, Math.round(zw * escala)), h = Math.min(LADO, Math.round(zh * escala));
  destino.fill(0);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(altoA - 1.001, zy + (y + 0.5) / escala - 0.5);
    const y0 = Math.max(0, sy | 0), fy = Math.max(0, sy - y0), y1 = Math.min(altoA - 1, y0 + 1);
    for (let x = 0; x < w; x++) {
      const sx = Math.min(anchoA - 1.001, zx + (x + 0.5) / escala - 0.5);
      const x0 = Math.max(0, sx | 0), fx = Math.max(0, sx - x0), x1 = Math.min(anchoA - 1, x0 + 1);
      const a = (y0 * anchoA + x0) * 3, b = (y0 * anchoA + x1) * 3;
      const c = (y1 * anchoA + x0) * 3, d = (y1 * anchoA + x1) * 3;
      const o = (y * LADO + x) * 3;
      for (let k = 0; k < 3; k++) {
        const top = alto[a + k] + (alto[b + k] - alto[a + k]) * fx;
        const bot = alto[c + k] + (alto[d + k] - alto[c + k]) * fx;
        destino[o + k] = top + (bot - top) * fy;
      }
    }
  }
  // px de destino → px del vídeo bajo
  // escala = px de la lupa por px de la señal alta (lo que de verdad hay de detalle)
  return { x: zona.x, y: zona.y, k: 1 / (escala * kx), ky: 1 / (escala * ky), aumento: escala * kx, escala };
}

/** Caja de la lupa → coordenadas del vídeo bajo. */
export function deLupa(caja, info) {
  return { x: info.x + caja.x * info.k, y: info.y + caja.y * info.ky, w: caja.w * info.k, h: caja.h * info.ky };
}
