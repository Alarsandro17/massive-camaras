// Envío de video a la nube, BAJO DEMANDA.
//
// Por qué bajo demanda y no continuo: una cámara emitiendo 24/7 son ~320 GB
// al mes de subida desde el hotel, y ancho de banda que pagas en el servidor.
// Nadie mira una cámara el 99 % del tiempo. Con este esquema el video sale
// solo mientras hay alguien delante de la pantalla, y se apaga solo.
//
//   dashboard pide ver  ─►  Supabase.video_solicitado = true
//                              │ (el aparato lo sondea)
//   aparato arranca ffmpeg ────┴─►  RTMPS  ─►  servidor de medios  ─►  WebRTC
//
// Se conecta SALIENDO del hotel: sin abrir puertos, sin IP fija, sin DDNS.

import { spawn } from 'node:child_process';
import path from 'node:path';
import { alTerminar } from '../procesos.mjs';

export class Transmision {
  /**
   * @param {object} op
   * @param {string} op.ffmpeg     ruta a ffmpeg.exe
   * @param {string} op.destino    plantilla RTMP(S), con {ruta} y {clave}
   *                               ej. 'rtmps://medios.tudominio.com:443/live/{ruta}?key={clave}'
   * @param {string} op.verUrl     plantilla de la URL de reproducción, con {ruta}
   * @param {number} op.graciaSeg  segundos que sigue emitiendo tras dejar de pedirse
   * @param {function} op.onEstado (camaraId, estado, url) => void
   */
  constructor(op) {
    this.ffmpeg = op.ffmpeg;
    this.destino = op.destino || '';
    this.verUrl = op.verUrl || '';
    this.graciaSeg = op.graciaSeg ?? 30;
    this.onEstado = op.onEstado || (() => {});
    this.activa = !!this.destino;
    this._emisiones = new Map();   // camaraId -> {proc, apagado, ruta}
  }

  /** @param {string} camaraId  @param {string} origen RTSP local  @param {string} clave */
  arrancar(camaraId, origen, clave) {
    if (!this.activa) return;
    const e = this._emisiones.get(camaraId);
    if (e) {                        // ya emite: solo cancelamos el apagado
      clearTimeout(e.apagado);
      e.apagado = null;
      return;
    }

    const ruta = camaraId;
    const destino = this.destino.replace('{ruta}', ruta).replace('{clave}', clave || '');
    const url = this.verUrl.replace('{ruta}', ruta);

    this.onEstado(camaraId, 'arrancando', null);

    const lanzar = () => {
      // -c copy: reempaqueta sin recodificar. Consumo de CPU casi nulo, así
      // que emitir no le quita capacidad a la inferencia, que es lo crítico.
      const p = spawn(this.ffmpeg, [
        '-hide_banner', '-loglevel', 'warning',
        '-rtsp_transport', 'tcp',
        '-i', origen,
        '-an', '-c:v', 'copy',
        '-f', 'flv', destino,
      ]);

      p.stderr.on('data', d => {
        const t = d.toString().trim();
        if (t) console.log(`[video ${camaraId}]`, t.slice(0, 120));
      });
      // Sin manejador, un fallo al lanzar ffmpeg tumbaba el proceso entero.
      p.on('error', e => console.log(`[video ${camaraId}] no se pudo lanzar ffmpeg: ${e.message}`));

      alTerminar(p, code => {
        const act = this._emisiones.get(camaraId);
        if (!act || act.parando) return;         // cierre pedido: no reintentar
        console.log(`[video ${camaraId}] cortó (${code}); reintentando en 5 s`);
        act.reintento = setTimeout(() => { act.proc = lanzar(); }, 5000);
      });

      return p;
    };

    this._emisiones.set(camaraId, { proc: lanzar(), apagado: null, ruta, parando: false });
    this.onEstado(camaraId, 'emitiendo', url);
    console.log(`[video ${camaraId}] emitiendo hacia ${destino.replace(/key=.*/, 'key=***')}`);
  }

  /**
   * No corta al instante: espera `graciaSeg`. Evita que recargar la página
   * apague y encienda el envío una y otra vez.
   */
  parar(camaraId) {
    const e = this._emisiones.get(camaraId);
    if (!e || e.apagado) return;
    e.apagado = setTimeout(() => this._cortar(camaraId), this.graciaSeg * 1000);
    console.log(`[video ${camaraId}] nadie mirando; corte en ${this.graciaSeg} s`);
  }

  _cortar(camaraId) {
    const e = this._emisiones.get(camaraId);
    if (!e) return;
    e.parando = true;
    clearTimeout(e.reintento);
    try { e.proc?.kill('SIGKILL'); } catch {}
    this._emisiones.delete(camaraId);
    this.onEstado(camaraId, 'parado', null);
    console.log(`[video ${camaraId}] detenido`);
  }

  pararTodo() { for (const id of [...this._emisiones.keys()]) this._cortar(id); }

  get emitiendo() { return [...this._emisiones.keys()]; }
}
