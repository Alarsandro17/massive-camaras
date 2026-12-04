// MASSIVE CAMARAS · actividad: en qué momentos hubo gente delante de cada cámara
//
// La grabación continua de 24 h guarda TODO el vídeo, pero nadie quiere
// mirarse un día entero. Esto anota los tramos con personas (inicio, fin y
// cuántas como mucho) para dibujarlos sobre la línea de tiempo del panel y
// saltar directo a ellos. Son pocos bytes: un tramo por episodio, no uno
// por fotograma.

import fs from 'node:fs';
import path from 'node:path';

export class Actividad {
  /**
   * @param {string} archivo
   * @param {object} op
   * @param {number} op.horas      se conservan estas horas (def. 24, como el vídeo)
   * @param {number} op.segHueco   un hueco sin gente más corto que esto no corta el tramo
   */
  constructor(archivo, { horas = 168, segHueco = 4, segUnirVisita = 120, segUnirGente = 20 } = {}) {
    this.archivo = archivo;
    // Al LEER se juntan tramos separados por huecos cortos: el rastreador
    // pierde a alguien un instante al moverse y lo reencuentra segundos
    // después, y eso no es otra visita. Se hace al leer (no al guardar) para
    // que sirva también con lo ya anotado y se pueda ajustar sin perder nada.
    this.segUnirVisita = segUnirVisita;
    this.segUnirGente = segUnirGente;
    this.horas = horas;
    this.segHueco = segHueco;
    this.tramos = [];              // cerrados: {camara, ini, fin, max}
    this.abiertos = new Map();     // camara -> {ini, ult, max}
    this._sucio = false;
    try { this.tramos = JSON.parse(fs.readFileSync(archivo, 'utf8')).tramos || []; } catch {}
    this._podar();
    // Guardar cada pocos segundos, no en cada fotograma.
    this._t = setInterval(() => this._volcar(), 10000);
    this._t.unref?.();
  }

  /** Se llama en cada fotograma analizado con cuántas personas hay. */
  observar(camara, personas, ahora = Date.now()) {
    const a = this.abiertos.get(camara);
    if (personas > 0) {
      if (a && ahora - a.ult <= this.segHueco * 1000) { a.ult = ahora; a.max = Math.max(a.max, personas); return; }
      if (a) this._cerrar(camara, a);
      this.abiertos.set(camara, { ini: ahora, ult: ahora, max: personas });
    } else if (a && ahora - a.ult > this.segHueco * 1000) {
      this._cerrar(camara, a);
    }
  }

  /**
   * Lo mismo, pero por visitante: «v3 estuvo en panda de 15:02 a 15:07». Así
   * desde un visitante se llega a cada momento en que se le vio. Se guarda
   * con la clave «camara|visitante».
   */
  observarVisitantes(camara, ids, ahora = Date.now()) {
    const pref = camara + '|';
    for (const id of ids) this.observar(pref + id, 1, ahora);
    for (const k of [...this.abiertos.keys()])
      if (k.startsWith(pref) && !ids.has(k.slice(pref.length))) this.observar(k, 0, ahora);
  }

  /** Todas las apariciones de un visitante, en cualquier cámara, lo último primero. */
  apariciones(visitante) {
    const suf = '|' + visitante;
    const r = this.tramos.filter(t => t.camara.endsWith(suf))
      .map(t => ({ camara: t.camara.slice(0, -suf.length), ini: t.ini, fin: t.fin }));
    for (const [k, a] of this.abiertos)
      if (k.endsWith(suf)) r.push({ camara: k.slice(0, -suf.length), ini: new Date(a.ini).toISOString(), fin: new Date(a.ult).toISOString(), enCurso: true });
    return unirHuecos(r, this.segUnirVisita * 1000, x => x.camara)
      .sort((x, y) => Date.parse(y.ini) - Date.parse(x.ini));
  }

  /** Al unir dos visitantes, las apariciones del repetido pasan al otro. */
  renombrarVisitante(de, a) {
    for (const t of this.tramos) if (t.camara.endsWith('|' + de)) { t.camara = t.camara.slice(0, -de.length) + a; this._sucio = true; }
  }

  _cerrar(camara, a) {
    this.abiertos.delete(camara);
    // Un destello de un fotograma no es actividad: al menos 1 s.
    if (a.ult - a.ini < 1000) return;
    this.tramos.push({ camara, ini: new Date(a.ini).toISOString(), fin: new Date(a.ult).toISOString(), max: a.max });
    this._sucio = true;
  }

  _podar() {
    const lim = Date.now() - this.horas * 3600000;
    const antes = this.tramos.length;
    this.tramos = this.tramos.filter(t => Date.parse(t.fin) >= lim);
    if (this.tramos.length !== antes) this._sucio = true;
  }

  _volcar() {
    this._podar();
    if (!this._sucio) return;
    // Corre en un temporizador: un fallo de disco aquí (lleno, antivirus con
    // el archivo cogido) no puede tumbar el servicio. Se reintenta en 10 s.
    try {
      fs.mkdirSync(path.dirname(this.archivo), { recursive: true });
      const tmp = this.archivo + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, tramos: this.tramos }));
      fs.renameSync(tmp, this.archivo);
      this._sucio = false;
    } catch { /* sigue sucio: el siguiente volcado lo intenta otra vez */ }
  }

  /** Tramos de una cámara entre dos instantes, incluido el que sigue abierto. */
  listar(camara, desde, hasta = Date.now()) {
    const d = Date.parse(desde), h = typeof hasta === 'number' ? hasta : Date.parse(hasta);
    const r = this.tramos.filter(t => t.camara === camara && Date.parse(t.fin) >= d && Date.parse(t.ini) <= h)
      .map(({ ini, fin, max }) => ({ ini, fin, max }));
    const a = this.abiertos.get(camara);
    if (a) r.push({ ini: new Date(a.ini).toISOString(), fin: new Date(a.ult).toISOString(), max: a.max, enCurso: true });
    return unirHuecos(r, this.segUnirGente * 1000, () => '');
  }

  cerrarTodo() {
    for (const [c, a] of this.abiertos) this._cerrar(c, a);
    this._volcar();
    clearInterval(this._t);
  }
}

/** Junta tramos del mismo grupo cuyo hueco entre uno y el siguiente es <= ms. */
export function unirHuecos(tramos, ms, grupo) {
  const s = [...tramos].sort((a, b) => Date.parse(a.ini) - Date.parse(b.ini));
  const ult = new Map(), out = [];
  for (const t of s) {
    const g = grupo(t), p = ult.get(g);
    if (p && Date.parse(t.ini) - Date.parse(p.fin) <= ms) {
      if (Date.parse(t.fin) > Date.parse(p.fin)) p.fin = t.fin;
      if (t.max) p.max = Math.max(p.max || 0, t.max);
      if (t.enCurso) p.enCurso = true;
      continue;
    }
    const c = { ...t }; ult.set(g, c); out.push(c);
  }
  return out;
}
