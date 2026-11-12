// Alta y persistencia de las personas reconocibles.
//
// Pensado para un entorno PEQUEÑO: el personal de un hotel, decenas de
// personas, no miles. Con ese tamaño la búsqueda lineal del catálogo sobra
// (128 multiplicaciones por persona, microsegundos) y un archivo JSON es
// mejor que una base de datos vectorial: se lee de un vistazo, se copia, se
// versiona y no añade otra pieza que mantener.
//
// Si algún día pasa de unos miles de personas, lo que cambia es esto, no el
// motor: el índice se sustituye por uno vectorial y lo demás sigue igual.
//
// LO QUE SE GUARDA: nombre, rol y vectores de 128 números. NUNCA fotos.
// De un vector no se reconstruye la cara, y esa es la diferencia entre
// guardar un dato biométrico tratable y guardar un archivo de imágenes
// de personas, que bajo la Ley 29733 es un problema muy distinto.

import fs from 'node:fs';
import path from 'node:path';
import { Catalogo } from './rostros.mjs';

export class Registro {
  /** @param {string} archivo  ruta del JSON donde persistir */
  constructor(archivo) {
    this.archivo = archivo;
    this.catalogo = new Catalogo();
    this.cargar();
  }

  cargar() {
    try {
      const d = JSON.parse(fs.readFileSync(this.archivo, 'utf8'));
      this.catalogo.desdeJSON(d.personas);
      return this.catalogo.tamano;
    } catch { return 0; }   // no existe todavía: catálogo vacío, es correcto
  }

  guardar() {
    fs.mkdirSync(path.dirname(this.archivo), { recursive: true });
    // Escritura atómica: si se corta la luz a mitad, el archivo bueno sigue
    // entero. Un aparato en un hotel se queda sin corriente antes o después.
    const tmp = this.archivo + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({
      version: 1,
      actualizado: new Date().toISOString(),
      personas: this.catalogo.aJSON(),
    }, null, 2));
    fs.renameSync(tmp, this.archivo);
  }

  /**
   * Da de alta a una persona a partir de una huella ya calculada.
   * Llamar varias veces con la misma id añade tomas: distintos ángulos y
   * luces mejoran bastante el acierto, y es lo que conviene hacer en el alta.
   */
  alta(id, nombre, huella, extra = {}) {
    const p = this.catalogo.registrar(id, nombre, huella, extra);
    this.guardar();
    return { id: p.id, nombre: p.nombre, rol: p.rol, tomas: p.huellas.length, alta: p.alta };
  }

  baja(id) {
    const ok = this.catalogo.olvidar(id);
    if (ok) this.guardar();
    return ok;
  }

  identificar(huella, umbral) { return this.catalogo.buscar(huella, umbral); }

  /** La persona más parecida, esté o no por encima del umbral. Para las dudas. */
  candidato(huella) { return this.catalogo.buscar(huella, -Infinity); }

  /** Una persona registrada por su id, o null. */
  persona(id) { return this.lista().find(p => p.id === id) || null; }

  lista() {
    return [...this.catalogo.personas.values()].map(p => ({
      id: p.id, nombre: p.nombre, rol: p.rol, tomas: p.huellas.length, alta: p.alta,
    }));
  }

  get tamano() { return this.catalogo.tamano; }
}
