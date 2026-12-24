// MASSIVE CAMARAS · historial de identificaciones, con las dudosas por confirmar
//
// Cada vez que alguien cruza la línea y se le ve la cara, el sistema compara su
// huella con las personas registradas. Hasta ahora había dos resultados: «es X»
// o nada. Faltaba el tercero, el más útil para mejorar: «se parece a X, pero no
// lo bastante». Esos casos quedan aquí PENDIENTES para que una persona decida.
//
//   reconocida  similitud ≥ umbral: el sistema está seguro, no pide nada
//   pendiente   un poco por debajo: se pregunta «¿es X?»
//   confirmada  alguien dijo que sí (o que era otra persona registrada)
//   rechazada   alguien dijo que no era nadie registrado
//
// Confirmar AÑADE esa cara como una toma más de la persona. Es la forma
// barata de que el sistema aprenda: la próxima vez, con esa luz y ese ángulo,
// ya la reconoce solo.
//
// Cada entrada apunta a la imagen del momento (capturas) y al clip donde se
// ve a la persona (clips), para poder decidir viendo y no a ciegas.
//
// PRIVACIDAD. La huella de una pendiente se guarda solo mientras está
// pendiente: al resolverla, o pasa al registro (confirmada) o se borra
// (rechazada). Las imágenes no se guardan aquí, solo el nombre del archivo.
// Todo se queda en el aparato y se poda solo, como las capturas.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const ESTADOS = ['reconocida', 'pendiente', 'confirmada', 'rechazada', 'visitante'];

export class Identificaciones {
  /**
   * @param {string} archivo  JSON donde persistir
   * @param {object} op
   * @param {number} op.maximo  entradas que se conservan (def. 300)
   * @param {number} op.dias    antigüedad máxima (def. 7)
   */
  constructor(archivo, { maximo = 5000, dias = 7 } = {}) {
    this.archivo = archivo;
    this.maximo = maximo;
    this.dias = dias;
    this.items = [];
    try { this.items = JSON.parse(fs.readFileSync(archivo, 'utf8')).items || []; }
    catch { /* no existe todavía: vacío, es lo correcto */ }
    this._podar();
  }

  _guardar() {
    fs.mkdirSync(path.dirname(this.archivo), { recursive: true });
    const tmp = this.archivo + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, items: this.items }, null, 1));
    fs.renameSync(tmp, this.archivo);
  }

  _podar() {
    const limite = Date.now() - this.dias * 86400000;
    // Las pendientes viejas también se van: una duda de hace una semana ya no
    // la va a resolver nadie, y su huella no debe quedarse para siempre.
    this.items = this.items.filter(i => Date.parse(i.ts) >= limite);
    if (this.items.length > this.maximo) this.items = this.items.slice(-this.maximo);
  }

  /** Registra una identificación. Devuelve la entrada pública (sin huella). */
  agregar(e) {
    const item = {
      id: crypto.randomBytes(5).toString('hex'),
      ts: e.ts || new Date().toISOString(),
      camara: e.camara, nombreCamara: e.nombreCamara ?? e.camara,
      pista: e.pista ?? null,
      estado: e.estado,
      candidato: e.candidato,                 // {id, nombre}
      similitud: e.similitud,
      umbral: e.umbral,
      // Solo las pendientes llevan huella: es lo que hace falta para poder
      // añadirla como toma si alguien confirma.
      huella: e.estado === 'pendiente' && e.huella ? Array.from(e.huella) : null,
      captura: e.captura ?? null,
      cara: e.cara ?? null,          // recorte de la cara (zoom)
      clip: e.clip ?? null,
      // Visitantes: cuántas veces se le ha visto, y si es la primera.
      ...(e.estado === 'visitante' ? { veces: e.veces ?? 1, nuevo: !!e.nuevo } : {}),
    };
    this.items.push(item);
    this._podar();
    this._guardar();
    return publica(item);
  }

  /** @param {{estado?:string, n?:number}} filtro */
  listar({ estado = null, n = 50 } = {}) {
    const lista = this.items.filter(i => !estado || i.estado === estado);
    return lista.slice(-n).reverse().map(publica);   // lo más reciente primero
  }

  get pendientes() { return this.items.filter(i => i.estado === 'pendiente').length; }

  /** Recortes de cara que el historial sigue enseñando. */
  archivos() {
    const s = new Set();
    for (const i of this.items) if (i.cara) s.add(i.cara);
    return s;
  }

  /**
   * Borra todo el rastro de alguien en el historial. Olvidar a un visitante
   * tiene que olvidarlo del todo, no solo su huella.
   * @param {(id:string) => boolean} sobra  true para los candidatos a borrar
   */
  olvidarDe(sobra) {
    const antes = this.items.length;
    this.items = this.items.filter(i => !sobra(i.candidato?.id));
    if (this.items.length !== antes) this._guardar();
    return antes - this.items.length;
  }

  /** Las entradas de `de` pasan a ser de otro candidato (al unir visitantes). */
  reasignar(de, a, nombre) {
    let n = 0;
    for (const i of this.items)
      if (i.candidato?.id === de) { i.candidato = { id: a, nombre }; n++; }
    if (n) this._guardar();
    return n;
  }

  /** La entrada más reciente de alguien, o null. */
  ultimaDe(candidatoId) {
    for (let k = this.items.length - 1; k >= 0; k--)
      if (this.items[k].candidato?.id === candidatoId) return this.items[k];
    return null;
  }

  /**
   * Deja UNA entrada de visitante por visita: si la misma persona aparece varias
   * veces en menos de `seg` segundos, es la misma visita (el rastreador la perdió
   * un instante y la reencontró). Para limpiar lo anotado antes de esta regla.
   */
  compactar(seg) {
    const ultimo = new Map(), antes = this.items.length;
    this.items = this.items.filter(i => {
      if (i.estado !== 'visitante') return true;
      const t = Date.parse(i.ts), u = ultimo.get(i.candidato.id);
      ultimo.set(i.candidato.id, t);
      return u == null || t - u > seg * 1000;
    });
    if (this.items.length !== antes) this._guardar();
    return antes - this.items.length;
  }

  /** Cambia el recorte de cara de una entrada por uno mejor, sin tocar lo demás. */
  actualizarCara(id, cara) {
    const i = this.obtener(id);
    if (!i || !cara) return;
    i.cara = cara;
    this._guardar();
  }

  /** La entrada completa, huella incluida. Solo para uso interno del aparato. */
  obtener(id) { return this.items.find(i => i.id === id) || null; }

  /**
   * Cierra una pendiente.
   * @param {string} id
   * @param {'confirmada'|'rechazada'} estado
   * @param {{id:string, nombre:string}|null} persona  a quién se asignó, si se confirmó
   */
  resolver(id, estado, persona = null) {
    const i = this.obtener(id);
    if (!i) throw new Error('identificación no encontrada');
    if (i.estado !== 'pendiente') throw new Error('esa identificación ya se resolvió');
    if (estado !== 'confirmada' && estado !== 'rechazada') throw new Error('estado no válido');
    i.estado = estado;
    i.resuelta = new Date().toISOString();
    if (persona) i.asignada = { id: persona.id, nombre: persona.nombre };
    i.huella = null;      // ya está en el registro, o ya no hace falta
    this._guardar();
    return publica(i);
  }
}

/** Lo que se le puede enseñar al panel: todo menos la huella. */
export function publica(i) {
  const { huella, ...resto } = i;
  return resto;
}

/**
 * ¿Qué hacer con una comparación?
 * @returns {'reconocida'|'pendiente'|null}
 */
export function clasificar(similitud, umbral, margen) {
  if (similitud == null) return null;
  if (similitud >= umbral) return 'reconocida';
  if (similitud >= umbral - margen) return 'pendiente';
  return null;
}

/**
 * Lo mismo, según se vea la cara. Tapada, dos personas se parecen más (medido: hasta
 * 0,48 contra quien se registró con lentes y mascarilla): se pide `umbralTapada` y no
 * se plantean dudas, que solo invitarían a confirmar a quien no es.
 */
export function clasificarCara(similitud, { umbral, margen, libre, umbralTapada }) {
  return libre ? clasificar(similitud, umbral, margen)
               : clasificar(similitud, Math.max(umbral, umbralTapada), 0);
}

/**
 * ¿Sigue en pie la duda «¿es fulano?»? No, si la cara se parece más a un visitante
 * que ya tiene número, o si fulano está a la vista en otra pista (`rival`).
 */
export function dudaVigente(r, visto, rival) {
  if (r.tipo !== 'pendiente') return true;
  return !rival && !(visto?.similitud > r.similitud);
}

/**
 * El aviso que sale al decidir quién es alguien, o null si no toca.
 * Uno por visita, y solo de registrados: una duda se avisa como duda. Lleva
 * nombre y parecido, nunca la huella (`r` sí la tiene).
 */
export function avisoIdentidad({ camara, pista, r, itemId = null, mismaVisita = false }) {
  const tipo = { persona: 'persona_reconocida', pendiente: 'identidad_dudosa' }[r.tipo];
  if (!tipo || mismaVisita) return null;
  return { tipo, camara: camara.id, nombre: camara.nombre, pista,
           persona: r.id, personaNombre: r.nombre, similitud: r.similitud,
           datos: { identificacion: itemId } };
}
