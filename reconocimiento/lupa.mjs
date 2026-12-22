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

import { Worker } from 'node:worker_threads';

export const LADO = 640;

/**
 * Orden de ffmpeg de la lupa. `-use_wallclock_as_timestamps 1`: las marcas de
 * tiempo de la Tapo saltan hacia atrás y el filtro fps=3 entregaba a tirones
 * (hasta 789 ms entre fotogramas y ráfagas de 9 ms, medido 18-dic-2026). Con
 * el reloj de llegada: 209-464 ms, parejo. Ver pruebas/lupa.test.mjs.
 */
export function argsLupa({ url, fps, ancho, alto }) {
  return ['-hide_banner', '-loglevel', 'error', '-rtsp_transport', 'tcp', '-timeout', '10000000',
    '-use_wallclock_as_timestamps', '1',
    '-i', url, '-an', '-vf', `fps=${fps},scale=${ancho}:${alto}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'];
}

// La tubería de ffmpeg se lee en un HILO PROPIO. En el hilo principal, con
// el reconocimiento ocupándolo, los datos de la tubería se recogían tarde:
// ffmpeg se quedaba esperando (0 % de CPU, medido 10-dic-2026), MediaMTX lo
// desconectaba a los 10 s («write ... i/o timeout») y la lupa se cortaba cada
// 1-2 min. El hilo copia cada fotograma a memoria compartida (dos búferes
// alternos) y publica cuál es el último y cuándo llegó.
const HILO = `
const { workerData: w, parentPort } = require('node:worker_threads');
const { spawn } = require('node:child_process');
const tam = w.ancho * w.alto * 3;
const bufs = [new Uint8Array(w.sab0), new Uint8Array(w.sab1)];
const est = new Float64Array(w.sabEst);          // [0] cuál, [1] ts (0 = ninguno)
let ff = null, parando = false, fallos = 0, alTerminar;
function iniciar() {
  if (ff || parando) return;
  ff = spawn(w.ffmpeg, w.args);
  let cual = 0, lleno = 0, err = '';
  ff.stdout.on('data', t => {
    let o = 0;
    while (o < t.length) {
      const n = Math.min(tam - lleno, t.length - o);
      bufs[cual].set(t.subarray(o, o + n), lleno); lleno += n; o += n;
      if (lleno === tam) {
        if (fallos) { parentPort.postMessage({ vuelta: fallos }); fallos = 0; }
        est[0] = cual; est[1] = Date.now(); cual ^= 1; lleno = 0;
      }
    }
  });
  ff.stderr.on('data', d => { err = (err + d).slice(-300); });
  ff.on('error', e => { err = e.message; });
  alTerminar(ff, code => {
    ff = null; est[1] = 0;
    if (parando) return;
    fallos++;
    parentPort.postMessage({ corte: fallos, code, err: err.trim().split('\\n').pop().slice(0, 100) }); err = '';
    setTimeout(iniciar, 15000);
  });
}
parentPort.on('message', m => { if (m === 'parar') { parando = true; ff?.kill('SIGKILL'); process.exit(0); } });
import(w.procesos).then(m => { alTerminar = m.alTerminar; iniciar(); });
`;

export class Lupa {
  constructor({ ffmpeg, url, ancho = 1920, alto = 1080, fps = 3, log = () => {} }) {
    Object.assign(this, { ffmpeg, url, ancho, alto, fps, log });
    this.parando = false;
    this.hilo = null;
  }

  iniciar() {
    if (this.hilo || this.parando) return;
    const tam = this.ancho * this.alto * 3;
    const sab0 = new SharedArrayBuffer(tam), sab1 = new SharedArrayBuffer(tam), sabEst = new SharedArrayBuffer(16);
    this.bufs = [Buffer.from(sab0), Buffer.from(sab1)];
    this.est = new Float64Array(sabEst);
    const h = this.hilo = new Worker(HILO, { eval: true, workerData: {
      procesos: new URL('../procesos.mjs', import.meta.url).href,
      ffmpeg: this.ffmpeg, args: argsLupa(this), ancho: this.ancho, alto: this.alto, sab0, sab1, sabEst } });
    h.on('message', m => {
      if (m.vuelta) this.log(`lupa: señal alta de vuelta tras ${m.vuelta} intento(s)`);
      // Con la cámara apagada se repetiría cada 15 s: el primero y cada 40.
      if (m.corte && (m.corte === 1 || m.corte % 40 === 0))
        this.log(`lupa: señal alta cortada (${m.code})${m.err ? ': ' + m.err : ''}; reintento cada 15 s (intento ${m.corte})`);
    });
    h.on('error', e => this.log('lupa: el hilo falló:', e.message));
    h.on('exit', () => { this.hilo = null; if (!this.parando) setTimeout(() => this.iniciar(), 15000); });
  }

  detener() { this.parando = true; this.hilo?.postMessage('parar'); this.hilo = null; }

  /** El último fotograma alto, si es reciente. */
  fresco(maxMs = 1500) {
    if (!this.est) return null;
    const ts = this.est[1];
    return ts && Date.now() - ts <= maxMs ? { rgb: this.bufs[this.est[0]], ts } : null;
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
