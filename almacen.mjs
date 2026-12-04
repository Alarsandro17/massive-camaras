// MASSIVE CAMARAS · almacén de medios con caducidad
//
// La parte que comparten las capturas (una imagen por cruce) y los clips
// (un vídeo corto por episodio de movimiento): un índice en disco, una
// poda por número y por días, y la regla de que solo se sirve lo que está
// en el índice.
//
// Está extraído aquí en vez de copiado en los dos porque la poda es
// justamente la pieza que no conviene que diverja: si un día las imágenes
// se borran a los 7 días y los vídeos a los 90 porque alguien tocó uno y
// no el otro, el producto deja de poder afirmar cuánto conserva.

import fs from 'node:fs';
import path from 'node:path';

export class Almacen {
  /**
   * @param {string} dir     carpeta de los archivos
   * @param {number} maximo  cuántos se conservan como mucho
   * @param {number} dias    antigüedad máxima
   * @param {object} [op]
   * @param {() => Set<string>} [op.enUso]  archivos que algo sigue enseñando
   *   (la cara de un visitante, la de una entrada del historial). Esos no se
   *   borran por pasar del máximo, solo al caducar por fecha.
   */
  constructor(dir, maximo, dias, { enUso = null } = {}) {
    this.dir = dir;
    this.maximo = maximo;
    this.dias = dias;
    this.enUso = enUso;
    this.indice = [];        // más reciente primero
    this.descartados = 0;    // no se pudieron grabar por carga

    fs.mkdirSync(this.dir, { recursive: true });
    this._cargar();
    this.podar();
  }

  get archivoIndice() { return path.join(this.dir, 'indice.json'); }

  _cargar() {
    try {
      const x = JSON.parse(fs.readFileSync(this.archivoIndice, 'utf8'));
      if (Array.isArray(x)) this.indice = x;
    } catch { /* primera vez, o índice corrupto: se reconstruye solo */ }
  }

  _escribir() {
    // Escritura atómica: si el aparato se va de luz a mitad, el índice
    // anterior sigue entero en vez de quedar truncado.
    const tmp = this.archivoIndice + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify(this.indice));
      fs.renameSync(tmp, this.archivoIndice);
    } catch { /* el disco puede estar lleno; no es motivo para tirar el servicio */ }
  }

  /** Mete una entrada nueva al principio, poda y guarda. */
  anotar(entrada) {
    this.indice.unshift(entrada);
    this.podar();
    this._escribir();
    return entrada;
  }

  /** Borra lo que sobra por número y lo que caducó por fecha. */
  podar() {
    const limite = Date.now() - this.dias * 86400_000;
    const sobran = [];

    this.indice = this.indice.filter(e => {
      if (Date.parse(e.ts) >= limite) return true;
      sobran.push(e.archivo); return false;
    });
    if (this.indice.length > this.maximo) {
      // Por número se van primero los más viejos, pero nunca uno en uso:
      // borrarlo dejaba la ficha de un visitante con la foto rota.
      let usados = null;
      try { usados = this.enUso?.() || null; } catch { usados = null; }
      const quedan = [];
      this.indice.forEach((e, i) => {
        if (i < this.maximo || usados?.has(e.archivo)) quedan.push(e);
        else sobran.push(e.archivo);
      });
      this.indice = quedan;
    }

    for (const a of sobran) {
      try { fs.unlinkSync(path.join(this.dir, a)); } catch { /* ya no estaba */ }
    }
    return sobran.length;
  }

  /** Los n más recientes, opcionalmente de una sola cámara. */
  listar(n = 24, camara = null) {
    const x = camara ? this.indice.filter(e => e.camara === camara) : this.indice;
    return x.slice(0, n);
  }

  /**
   * Ruta en disco de un archivo, o null.
   *
   * Comprobamos contra el índice en vez de validar el nombre con una
   * expresión: así un nombre como "../../servicio.config.json" no tiene
   * por dónde colarse, porque sencillamente no está en la lista.
   */
  ruta(archivo) {
    return this.indice.some(e => e.archivo === archivo)
      ? path.join(this.dir, archivo)
      : null;
  }

  /** Borra todo. Para la opción «olvidar» del panel. */
  vaciar() {
    const n = this.indice.length;
    for (const e of this.indice) {
      try { fs.unlinkSync(path.join(this.dir, e.archivo)); } catch {}
    }
    this.indice = [];
    this._escribir();
    return n;
  }
}
