// MASSIVE CAMARAS · clips cortos de los episodios de movimiento
//
// QUÉ GRABA: un vídeo de unos segundos cada vez que aparece gente en la
// escena, desde un poco ANTES de que apareciera hasta un poco después de
// que se fuera.
//
// Por qué un clip y no una foto: una imagen dice quién había; un clip dice
// qué hizo. La diferencia importa justo en los casos que llevan a mirar
// esto — un conteo que no cuadra, dos personas que entran como una, alguien
// que da media vuelta en la puerta.
//
// ========================= CÓMO EVITA COMERSE LA MEMORIA =================
//
// Lo obvio sería guardar los últimos N segundos de vídeo en un búfer y
// volcarlo al detectar movimiento. A 5 fps y 640x640 en RGB, cada frame
// pesa 1,2 MB: veinte segundos son 123 MB por cámara. No cabe.
//
// Lo que hacemos es al revés: se mantiene un anillo CORTO —solo la cola
// previa, un par de segundos— y en cuanto empieza el episodio se abre un
// ffmpeg que va codificando sobre la marcha. El vídeo crece en disco, no
// en memoria, y el consumo queda acotado por el anillo sin importar cuánto
// dure el episodio.
//
// ========================= LO MISMO QUE LAS CAPTURAS =====================
//
// Esto guarda imágenes de personas identificables. Se queda en el disco del
// aparato, no sube a la nube, se poda por número y por días, y poniendo
// `clips.activo: false` el producto vuelve a no grabar nada.

import { spawn } from 'node:child_process';
import path from 'node:path';
import { Almacen } from './almacen.mjs';

const LADO = 640;

/** La cantidad de personas que más fotogramas duró (ante empate, la menor). */
export function moda(conteos) {
  let mejor = null, n = -1;
  for (const [k, v] of [...conteos].sort((a, b) => a[0] - b[0])) if (v > n) { mejor = k; n = v; }
  return mejor;
}

export class Clips extends Almacen {
  /**
   * @param {object} op
   * @param {string} op.dir      carpeta de los .mp4
   * @param {string} op.ffmpeg   ruta al ejecutable
   * @param {number} op.ancho    ancho real del vídeo
   * @param {number} op.alto     alto real
   * @param {number} op.fps      fps a los que se procesa (y a los que sale el clip)
   * @param {number} op.colaSeg  segundos de antes que se incluyen (def. 2)
   * @param {number} op.rematSeg segundos de calma antes de cerrar (def. 3)
   * @param {number} op.maxSeg   duración máxima de un clip (def. 20)
   * @param {number} op.maximo   cuántos clips se conservan
   * @param {number} op.dias     antigüedad máxima
   * @param {number} op.crf      calidad x264: 18 muy buena, 28 pobre (def. 26)
   */
  constructor(op = {}) {
    super(op.dir, op.maximo || 60, op.dias || 7);
    this.ffmpeg   = op.ffmpeg;
    this.ancho    = op.ancho || 640;
    this.alto     = op.alto  || 360;
    this.fps      = op.fps   || 5;
    this.colaSeg  = op.colaSeg  ?? 2;
    this.rematSeg = op.rematSeg ?? 3;
    this.maxSeg   = op.maxSeg   ?? 20;
    this.crf      = op.crf      ?? 26;

    this.porCamara = new Map();   // id -> estado del anillo y del clip en curso
  }

  _estado(camaraId) {
    if (!this.porCamara.has(camaraId)) {
      this.porCamara.set(camaraId, {
        anillo: [],        // frames previos, acotado a colaSeg * fps
        ff: null,          // ffmpeg del clip en curso
        archivo: null,
        desde: null,
        frames: 0,
        sinGente: 0,       // frames seguidos sin nadie
        maxPersonas: 0,
        pistas: new Set(),
        // Tras cerrar un clip por TOPE, la escena suele ser la misma: alguien
        // sentado, esperando. Grabar otro clip igual cada 20 s no aporta nada
        // (medido: 8 clips idénticos seguidos de una persona en el sofá). En
        // pausa no se abre otro hasta que aparezca alguien NUEVO, o hasta que
        // la escena se quede vacía y vuelva alguien.
        enPausa: false,
        personasPausa: 0,  // cuánta gente había al pausar
        vacioPausa: 0,
        // Cuántos fotogramas con 1, 2, 3… personas. El clip anota la cantidad
        // MÁS FRECUENTE, no el máximo: un parpadeo del rastreador (dos cajas
        // un instante para la misma persona, al levantar los brazos) hacía
        // que casi todos los clips de una persona dijeran «2 personas».
        conteos: new Map(),
      });
    }
    return this.porCamara.get(camaraId);
  }

  /**
   * Se llama con CADA frame procesado. Decide sola si hay que abrir, seguir
   * o cerrar un clip.
   *
   * @param {string} camaraId
   * @param {Buffer} rgb      frame RGB24 de 640x640
   * @param {Array}  pistas   pistas activas en este frame
   * @param {object} meta     {nombre}
   */
  frame(camaraId, rgb, pistas, meta = {}) {
    const e = this._estado(camaraId);
    const hayGente = pistas.length > 0;

    if (!e.ff) {
      // Sin clip abierto: solo mantenemos la cola previa.
      e.anillo.push(Buffer.from(rgb));
      const tope = Math.max(1, Math.round(this.colaSeg * this.fps));
      while (e.anillo.length > tope) e.anillo.shift();

      if (e.enPausa) {
        if (!hayGente) {
          // La escena se vació un rato: lo siguiente que pase es nuevo.
          if (++e.vacioPausa >= Math.round(this.rematSeg * this.fps)) e.enPausa = false;
          return;
        }
        e.vacioPausa = 0;
        // Solo si hay MÁS gente que al pausar. Por número de pista no vale:
        // el rastreador cambia el número de la misma persona cada vez que la
        // pierde un instante, y se abría un clip igual al anterior.
        // Y durante al menos un segundo seguido: un parpadeo de 2 no basta.
        e.masGente = pistas.length > e.personasPausa ? (e.masGente || 0) + 1 : 0;
        if (e.masGente < Math.max(1, Math.round(this.fps))) return;
        e.enPausa = false; e.masGente = 0;
      }

      if (hayGente) this._abrir(camaraId, e, meta);
      return;
    }

    // Clip abierto: el frame va directo al codificador.
    this._volcar(e, rgb);
    e.frames++;
    e.maxPersonas = Math.max(e.maxPersonas, pistas.length);
    if (pistas.length) e.conteos.set(pistas.length, (e.conteos.get(pistas.length) || 0) + 1);
    for (const p of pistas) e.pistas.add(p.id);

    e.sinGente = hayGente ? 0 : e.sinGente + 1;

    // Se cierra por calma sostenida, o por tope de duración: un pasillo con
    // gente continua grabaría sin fin, y eso ni cabe en disco ni es lo que
    // se quiere — son clips de episodios, no una grabadora.
    const calma = e.sinGente >= Math.round(this.rematSeg * this.fps);
    const largo = e.frames >= Math.round(this.maxSeg * this.fps);
    if (calma || largo) this._cerrar(camaraId, e, largo ? 'tope' : 'calma');
  }

  _abrir(camaraId, e, meta) {
    const ts = new Date().toISOString();
    e.archivo = `${camaraId}-${ts.replace(/[:.]/g, '-')}.mp4`;
    e.desde = ts;
    e.frames = 0;
    e.sinGente = 0;
    e.maxPersonas = 0;
    e.conteos = new Map();
    e.pistas = new Set();
    e.nombre = meta.nombre;

    e.ff = spawn(this.ffmpeg, [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'rawvideo', '-pix_fmt', 'rgb24',
      '-s', `${LADO}x${LADO}`, '-r', String(this.fps), '-i', '-',
      // Deshacemos el aplastado del detector para que el clip se vea bien.
      '-vf', `scale=${this.ancho}:${this.alto}`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(this.crf),
      // yuv420p y faststart: sin lo primero Safari no lo reproduce, sin lo
      // segundo el navegador tiene que bajar el archivo entero para empezar.
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      '-y', path.join(this.dir, e.archivo),
    ]);
    e.ff.on('error', () => { e.ff = null; this.descartados++; });
    e.ff.stdin.on('error', () => { /* se cerró antes de tiempo */ });

    // La cola previa primero: es lo que hace que el clip empiece ANTES de
    // que la persona entrara en cuadro, en vez de con ella ya dentro.
    for (const f of e.anillo) this._volcar(e, f);
    e.frames = e.anillo.length;
    e.anillo = [];
  }

  // OJO: no llamarlo _escribir. Almacen ya tiene un _escribir() que guarda
  // el indice, y pisarlo rompe anotar() de una forma silenciosa.
  _volcar(e, rgb) {
    if (!e.ff || !e.ff.stdin.writable) return;
    // Si ffmpeg no da abasto, preferimos perder frames a que se acumulen en
    // memoria: write() devuelve false cuando el búfer está lleno.
    try { e.ff.stdin.write(rgb); } catch { /* tubería rota */ }
  }

  _cerrar(camaraId, e, motivo) {
    const ff = e.ff, archivo = e.archivo;
    const entrada = {
      archivo, ts: e.desde,
      camara: camaraId, nombre: e.nombre,
      segundos: +(e.frames / this.fps).toFixed(1),
      personas: moda(e.conteos) ?? e.maxPersonas,
      maxPersonas: e.maxPersonas,
      pistas: [...e.pistas],
      motivo,
      listo: false,        // pasa a true cuando ffmpeg cierra el fichero
    };

    e.ff = null; e.archivo = null; e.frames = 0; e.sinGente = 0;
    // Cerró por tope con gente delante: pausa hasta que cambie algo.
    if (motivo === 'tope') { e.enPausa = true; e.personasPausa = moda(e.conteos) ?? e.maxPersonas; e.vacioPausa = 0; }

    this.anotar(entrada);

    if (!ff) return;
    // El mp4 no es reproducible hasta que ffmpeg escribe el índice final.
    // Marcarlo evita que el panel ofrezca un vídeo que aún no existe.
    ff.on('close', () => {
      const x = this.indice.find(i => i.archivo === archivo);
      if (x) { x.listo = true; this._escribir(); }
    });
    try { ff.stdin.end(); } catch {}
  }

  /** Cierra lo que haya abierto. Para apagar el servicio sin dejar mp4 rotos. */
  cerrarTodo() {
    for (const [id, e] of this.porCamara) if (e.ff) this._cerrar(id, e, 'apagado');
  }

  /**
   * Lo mismo, para una sola cámara. Se usa al darla de baja: si no, su
   * clip en curso se queda a medias y sin índice, y ningún reproductor lo
   * abre. También suelta su anillo, que son varios MB de frames en RAM.
   */
  /** El archivo del clip que se está grabando ahora en esa cámara, o null. */
  enCurso(camaraId) { return this.porCamara.get(camaraId)?.archivo ?? null; }

  cerrarTodoDe(camaraId) {
    const e = this.porCamara.get(camaraId);
    if (!e) return;
    if (e.ff) this._cerrar(camaraId, e, 'apagado');
    e.anillo = [];
    this.porCamara.delete(camaraId);
  }
}
