// El registro del servicio en disco: registros/servicio-AAAA-MM-DD.log
//
// Lo mismo que sale en la ventana, para saber qué pasó cuando la ventana ya no
// está. Solo texto: ni imágenes ni huellas. Las claves de las URL se tapan.

import fs from 'node:fs';
import path from 'node:path';
import { format } from 'node:util';
import { ocultarClaves } from './hil/rtsp.mjs';

const NOMBRE = /^servicio-(\d{4}-\d{2}-\d{2})\.log$/;
const dos = n => String(n).padStart(2, '0');
const dia = d => `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
const hora = d => `${dos(d.getHours())}:${dos(d.getMinutes())}:${dos(d.getSeconds())}`;
const limpiar = t => ocultarClaves(t).replace(/\b(key|clave|token|apikey)=[^&\s'"]+/gi, '$1=***');

export class RegistroDisco {
  constructor({ carpeta, dias = 14, maxBytes = 20e6, ahora = () => new Date() }) {
    Object.assign(this, { carpeta, dias, maxBytes, ahora });
    this.dia = null; this.bytes = 0;
  }

  /** Escribe al momento (sin búfer): lo último antes de un apagón es lo que importa. */
  linea(...a) {
    // Un disco lleno o una carpeta sin permiso no pueden parar el conteo.
    try {
      const t = this.ahora(), d = dia(t);
      if (d !== this.dia) this._abrir(d, t);
      if (this.bytes >= this.maxBytes) return;
      let s = `${d} ${hora(t)} ${limpiar(format(...a))}\n`;
      this.bytes += Buffer.byteLength(s);
      if (this.bytes >= this.maxBytes) s += `${d} ${hora(t)} tope de tamaño del día: no se anota más hasta mañana\n`;
      fs.appendFileSync(this.archivo, s);
    } catch {}
  }

  _abrir(d, t) {
    fs.mkdirSync(this.carpeta, { recursive: true });
    this.dia = d;
    this.archivo = path.join(this.carpeta, `servicio-${d}.log`);
    try { this.bytes = fs.statSync(this.archivo).size; } catch { this.bytes = 0; }
    const limite = dia(new Date(t.getFullYear(), t.getMonth(), t.getDate() - this.dias));
    for (const f of fs.readdirSync(this.carpeta)) {
      const m = f.match(NOMBRE);
      if (m && m[1] < limite) fs.rmSync(path.join(this.carpeta, f), { force: true });
    }
  }

  /** Todo lo que se escriba en `consola` va además al disco. */
  engancharA(consola) {
    for (const k of ['log', 'warn', 'error']) {
      const original = consola[k].bind(consola);
      consola[k] = (...a) => { original(...a); this.linea(...a); };
    }
    return this;
  }
}
