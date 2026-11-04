// MASSIVE CAMARAS · momentos de detección
//
// QUÉ GUARDA: una imagen del frame en el instante en que alguien cruza la
// línea, más la caja de quien cruzó. Sirve para contestar la pregunta que
// un hotel hace siempre delante de un número raro: «¿y esto qué fue?».
//
// POR QUÉ ESTÁ SEPARADO DEL RESTO: esto es lo único del sistema que guarda
// imágenes de personas identificables. El conteo no las guarda, el
// reconocimiento guarda vectores y no fotos. Al aislarlo aquí, apagar esta
// pieza — `capturas.activo: false` — devuelve el producto a no almacenar
// ninguna imagen, y eso es una propiedad que conviene poder demostrar.
//
// DÓNDE VIVEN: en el disco del aparato, en el hotel. NO suben a Supabase.
// A la nube siguen yendo solo id, nombre y similitud, como hasta ahora.
// Que la imagen no salga del local es lo que mantiene esto dentro de lo
// que un hotel ya hace con su CCTV, en vez de convertirlo en una cesión de
// datos a un tercero.
//
// CUÁNTO DURAN: se podan por número y por días. El plazo corto no es una
// limitación técnica sino el punto: la Ley 29733 pide que el dato no se
// conserve más de lo necesario para su finalidad, y la finalidad aquí es
// revisar un conteo dudoso, cosa que se hace en días, no en meses.

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const LADO = 640;

export class Capturas {
  /**
   * @param {object} op
   * @param {string}  op.dir       carpeta donde se escriben los .jpg
   * @param {string}  op.ffmpeg    ruta al ejecutable de ffmpeg
   * @param {number}  op.ancho     ancho real del vídeo (para deshacer el aplastado)
   * @param {number}  op.alto      alto real del vídeo
   * @param {number}  op.maximo    cuántas capturas se conservan como mucho
   * @param {number}  op.dias      antigüedad máxima, en días
   * @param {number}  op.calidad   2 (mejor) a 31 (peor), escala de ffmpeg
   */
  constructor(op = {}) {
    this.dir     = op.dir;
    this.ffmpeg  = op.ffmpeg;
    this.ancho   = op.ancho  || 640;
    this.alto    = op.alto   || 360;
    this.maximo  = op.maximo || 200;
    this.dias    = op.dias   || 7;
    this.calidad = op.calidad || 6;

    this.indice = [];        // más reciente primero
    this.enCurso = 0;
    this.descartadas = 0;

    fs.mkdirSync(this.dir, { recursive: true });
    this._cargarIndice();
    this.podar();
  }

  get archivoIndice() { return path.join(this.dir, 'indice.json'); }

  _cargarIndice() {
    try {
      const x = JSON.parse(fs.readFileSync(this.archivoIndice, 'utf8'));
      if (Array.isArray(x)) this.indice = x;
    } catch { /* primera vez, o índice corrupto: se reconstruye solo */ }
  }

  _guardarIndice() {
    // Escritura atómica: si el aparato se va de luz a mitad, el índice
    // anterior sigue entero en vez de quedar truncado.
    const tmp = this.archivoIndice + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify(this.indice));
      fs.renameSync(tmp, this.archivoIndice);
    } catch { /* el disco puede estar lleno; no es motivo para tirar el servicio */ }
  }

  /**
   * Guarda el frame como JPEG.
   *
   * El frame llega aplastado a 640x640, que es como lo quiere el detector;
   * aquí lo devolvemos a su proporción real, porque una imagen deformada es
   * inútil para que una persona juzgue lo que pasó.
   *
   * No esperamos a que termine: el bucle de la cámara tiene que seguir a su
   * ritmo. Si ya hay dos codificaciones en vuelo, esta se descarta — perder
   * una captura es muchísimo mejor que atascar el conteo.
   *
   * @param {Buffer} rgb  frame RGB24 de 640x640
   * @param {object} meta {camara, nombre, sentido, pista, persona, personaNombre, aforo, cajas}
   * @returns {string|null} nombre del archivo, o null si se descartó
   */
  guardar(rgb, meta) {
    if (this.enCurso >= 2) { this.descartadas++; return null; }

    const ts = meta.ts || new Date().toISOString();
    const archivo = `${meta.camara}-${ts.replace(/[:.]/g, '-')}-p${meta.pista}.jpg`;
    const destino = path.join(this.dir, archivo);

    this.enCurso++;
    const ff = spawn(this.ffmpeg, [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${LADO}x${LADO}`, '-i', '-',
      '-vf', `scale=${this.ancho}:${this.alto}`,
      '-frames:v', '1', '-q:v', String(this.calidad),
      '-y', destino,
    ]);

    ff.on('close', () => { this.enCurso--; });
    ff.on('error', () => { this.enCurso--; });
    ff.stdin.on('error', () => { /* ffmpeg murió antes de tiempo */ });
    ff.stdin.end(rgb);

    // La caja se guarda normalizada (0-1), no en píxeles: así el panel la
    // dibuja igual sea cual sea el tamaño al que muestre la miniatura.
    this.indice.unshift({
      archivo, ts,
      camara: meta.camara, nombre: meta.nombre,
      sentido: meta.sentido, pista: meta.pista,
      persona: meta.persona ?? null,
      personaNombre: meta.personaNombre ?? null,
      aforo: meta.aforo ?? null,
      cajas: meta.cajas || [],
    });

    this.podar();
    this._guardarIndice();
    return archivo;
  }

  /** Borra lo que sobra por número y lo que caducó por fecha. */
  podar() {
    const limite = Date.now() - this.dias * 86400_000;
    const sobran = [];

    // Por antigüedad.
    this.indice = this.indice.filter(e => {
      if (Date.parse(e.ts) >= limite) return true;
      sobran.push(e.archivo); return false;
    });
    // Por número.
    if (this.indice.length > this.maximo) {
      for (const e of this.indice.slice(this.maximo)) sobran.push(e.archivo);
      this.indice = this.indice.slice(0, this.maximo);
    }

    for (const a of sobran) {
      try { fs.unlinkSync(path.join(this.dir, a)); } catch { /* ya no estaba */ }
    }
    return sobran.length;
  }

  /** Las n más recientes, opcionalmente de una sola cámara. */
  listar(n = 24, camara = null) {
    const x = camara ? this.indice.filter(e => e.camara === camara) : this.indice;
    return x.slice(0, n);
  }

  /** Ruta en disco de una captura, o null si el nombre no es uno de los nuestros. */
  ruta(archivo) {
    // Comprobamos contra el índice en vez de validar el nombre con una
    // expresión: así un nombre como "..\\..\\algo" no tiene por dónde
    // colarse, porque sencillamente no está en la lista.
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
    this._guardarIndice();
    return n;
  }
}
