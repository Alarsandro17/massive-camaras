// Seguimiento multi-objeto al estilo ByteTrack, más línea de conteo.
//
// Con un añadido sobre el ByteTrack original: re-identificación por el color
// de la ropa. ByteTrack solo mira posición y solape, así que una oclusión de
// un segundo le hace perder la pista y crear otra con id nuevo — y para el
// conteo eso es una persona que nunca existió. Ver apariencia.mjs.
//
// POR QUÉ HACE FALTA: un detector dice "hay 2 personas en este frame".
// No dice si son las MISMAS dos del frame anterior. Sin eso no se puede contar:
// solo se puede saber cuántas hay ahora mismo.
//
// La idea central de ByteTrack: NO tirar las detecciones de baja confianza.
// Se asocian primero las de alta confianza, y con las sobrantes de baja
// confianza se rescatan las pistas que quedaron sin pareja. Es lo que salva
// a una persona parcialmente tapada, que es justo cuando el detector duda.

import { parecido, mezclar } from './apariencia.mjs';

/** Intersección sobre unión de dos cajas {x,y,w,h}. */
function iou(a, b) {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (!inter) return 0;
  return inter / (a.w * a.h + b.w * b.h - inter);
}

const centro = c => ({ x: c.x + c.w / 2, y: c.y + c.h / 2 });

/**
 * Quita las detecciones repetidas de una misma persona.
 *
 * POR QUÉ. RT-DETR se anuncia sin supresión de no-máximos, y con confianza alta
 * es verdad. Pero el rastreador escucha también las detecciones flojas (desde
 * 0,2), y ahí el modelo da varias cajas para la misma persona: una ancha que
 * abarca el sofá, otra estrecha del torso, otra intermedia. Medido con una
 * persona sentada en penumbra: 4 pistas con el centro en el mismo punto y el
 * panel diciendo «4 personas».
 *
 * El IoU no las caza: una caja estrecha dentro de una ancha se solapa poco en
 * proporción a la suma de las dos. Lo que las delata es la CONTENCIÓN: cuánto
 * de la caja pequeña cae dentro de la grande.
 *
 * Se queda la de más confianza. Riesgo aceptado: dos personas, una casi
 * entera detrás de otra, pueden quedar en una; para eso el umbral es alto.
 */
export function suprimirDuplicados(dets, { iouMax = 0.5, contencionMax = 0.8 } = {}) {
  const orden = [...dets].sort((a, b) => b.score - a.score);
  const quedan = [];
  for (const d of orden) {
    const repetida = quedan.some(k => {
      const x1 = Math.max(d.caja.x, k.caja.x), y1 = Math.max(d.caja.y, k.caja.y);
      const x2 = Math.min(d.caja.x + d.caja.w, k.caja.x + k.caja.w);
      const y2 = Math.min(d.caja.y + d.caja.h, k.caja.y + k.caja.h);
      const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
      if (!inter) return false;
      const menor = Math.min(d.caja.w * d.caja.h, k.caja.w * k.caja.h);
      return inter / menor >= contencionMax || iou(d.caja, k.caja) >= iouMax;
    });
    if (!repetida) quedan.push(d);
  }
  return quedan;
}

/**
 * Punto por el que se cuenta un cruce: los pies, no el centro de la caja.
 *
 * POR QUÉ. El detector no siempre dibuja a la persona entera. A veces, el
 * mismo frame siguiente, devuelve una tira estrecha —medio cuerpo, un brazo
 * contra el fondo— para la misma persona. Medido en la cámara real: la caja
 * de una pista pasó de ocupar el 48 % del ancho al 16 %.
 *
 * El centro de la caja se mueve con ese error: si la caja se estrecha por un
 * lado, el centro salta hacia el otro. Ese salto cruzaba la línea y producía
 * cuatro cruces falsos en un segundo, la misma persona yendo y volviendo.
 *
 * OJO, Y ESTO IMPORTA: los pies NO arreglan ese caso. Para una línea
 * vertical lo que decide el lado es la x, y la x de los pies es la misma
 * que la del centro — ambas son `x + w/2`. Medido: el salto es idéntico,
 * 106 px en los dos. Lo que arregla el temblor de ancho es la confirmación
 * temporal de más abajo, no este punto.
 *
 * Entonces, ¿para qué los pies? Porque son el punto físicamente correcto
 * cuando la línea es horizontal o diagonal, que es el caso de un pasillo:
 * lo que cruza un umbral son los pies, no el pecho. Contando por el centro
 * la persona se cuenta media profundidad de cuerpo antes de haber pasado.
 */
const pies = c => ({ x: c.x + c.w / 2, y: c.y + c.h });

// Segundos sin verse a partir de los cuales una pista deja de mostrarse y, si
// vuelve, sale marcada como `reaparecida` (ver reconocimiento/continuidad.mjs).
const SEG_VISTA = 0.5;

/** Emparejamiento voraz por IoU: suficiente y mucho más simple que Hungarian. */
function emparejar(pistas, dets, iouMin) {
  const pares = [];
  for (let i = 0; i < pistas.length; i++)
    for (let j = 0; j < dets.length; j++) {
      const v = iou(pistas[i].caja, dets[j].caja);
      if (v >= iouMin) pares.push({ i, j, v });
    }
  pares.sort((a, b) => b.v - a.v);

  const usadaP = new Set(), usadaD = new Set(), match = [];
  for (const p of pares) {
    if (usadaP.has(p.i) || usadaD.has(p.j)) continue;
    usadaP.add(p.i); usadaD.add(p.j);
    match.push(p);
  }
  return {
    match,
    pistasLibres: pistas.map((_, i) => i).filter(i => !usadaP.has(i)),
    detsLibres: dets.map((_, j) => j).filter(j => !usadaD.has(j)),
  };
}

export class Tracker {
  /**
   * @param {object} op
   * @param {number} op.alto        confianza para iniciar una pista nueva (def. 0.5)
   * @param {number} op.bajo        confianza mínima para rescatar una pista (def. 0.2)
   * @param {number} op.iouMin      solape mínimo para considerar que es la misma persona (def. 0.15)
   * @param {number} op.segPerdido  segundos sin verla antes de darla por ida (def. 2)
   * @param {number} op.minAciertos  detecciones seguidas antes de confirmarla (def. 2)
   * @param {number} op.parecidoMin  parecido de ropa para dar dos vistas por la
   *   misma persona (def. 0.55). Subirlo = menos confusiones entre gente
   *   distinta, pero más ids partidos; bajarlo, al revés.
   * @param {boolean} op.filtroQuietos  marcar como OBJETO a lo que no se mueve y
   *   nunca da confianza de persona (def. true). Ver _esObjeto.
   * @param {number} op.segQuieto  segundos de vida antes de poder dar a una pista
   *   por quieta (def. 3).
   * @param {number} op.scoreQuieto  confianza media por debajo de la cual una pista
   *   QUIETA se da por objeto (def. 0.6). Una persona sentada o parada puntúa
   *   por encima; una bolsa o un montón de ropa, no.
   * @param {number} op.segMemoria   cuánto se recuerda a una pista perdida para
   *   poder resucitarla (def. 8 s). Es la ventana en la que alguien puede
   *   quedar tapado y volver siendo el mismo.
   */
  constructor(op = {}) {
    this.alto = op.alto ?? 0.5;
    this.bajo = op.bajo ?? 0.2;
    this.iouMin = op.iouMin ?? 0.15;
    this.segPerdido = op.segPerdido ?? 2;
    this.minAciertos = op.minAciertos ?? 2;
    this.parecidoMin = op.parecidoMin ?? 0.55;
    this.segMemoria = op.segMemoria ?? 8;
    this.filtroQuietos = op.filtroQuietos ?? true;
    this.segQuieto = op.segQuieto ?? 3;
    this.scoreQuieto = op.scoreQuieto ?? 0.6;
    this.objetos = 0;         // cuántas pistas se están dando por objeto ahora
    // Duplicados: ver suprimirDuplicados. null lo apaga.
    this.duplicados = op.duplicados === null ? null
      : { iouMax: 0.5, contencionMax: 0.8, ...(op.duplicados || {}) };
    this.pistas = [];
    this.memoria = [];        // pistas retiradas que aún podrían volver
    this.resucitadas = 0;     // cuántas veces evitamos inventar una persona
    this._sig = 1;
  }

  /**
   * @param {Array} dets  [{score, caja:{x,y,w,h}}]
   * @param {number} dt   segundos desde la última llamada
   * @returns {Array} pistas confirmadas [{id, caja, score, estela}]
   */
  actualizar(dets, dt) {
    if (this.duplicados) dets = suprimirDuplicados(dets, this.duplicados);
    // 1. Predicción: mueve cada caja según su velocidad. A pocos FPS esto es
    //    lo que mantiene el solape, porque la persona se desplaza bastante
    //    entre una inferencia y la siguiente.
    for (const p of this.pistas) {
      p.caja = { ...p.caja, x: p.caja.x + p.vx * dt, y: p.caja.y + p.vy * dt };
      p.sinVer += dt;
      p.edad = (p.edad ?? 0) + dt;
      p.reaparecida = false;
    }

    const altas = dets.filter(d => d.score >= this.alto);
    const bajas = dets.filter(d => d.score < this.alto && d.score >= this.bajo);

    // 2. Primera pasada: pistas contra detecciones de ALTA confianza.
    const r1 = emparejar(this.pistas, altas, this.iouMin);
    for (const m of r1.match) this._asignar(this.pistas[m.i], altas[m.j], dt);

    // 3. Segunda pasada — el truco de ByteTrack: las pistas que quedaron
    //    huérfanas se intentan rescatar con detecciones de BAJA confianza.
    const huerfanas = r1.pistasLibres.map(i => this.pistas[i]);
    const r2 = emparejar(huerfanas, bajas, this.iouMin * 0.7);
    for (const m of r2.match) this._asignar(huerfanas[m.i], bajas[m.j], dt);

    // 3b. Tercera pasada, por COLOR DE ROPA. Aquí llegan las pistas que el
    //     solape no pudo casar: la persona dio un salto grande, o estuvo
    //     tapada y la caja reapareció desplazada. El solape vale 0 y ByteTrack
    //     se rinde; el color todavía la reconoce.
    //
    //     Exigimos cercanía además del parecido: sin ese freno, dos personas
    //     con la misma chaqueta en extremos opuestos del cuadro se cruzarían
    //     las pistas.
    const aunLibres = huerfanas.filter(p => p.sinVer > 0);
    const detsLibres = r1.detsLibres.map(j => altas[j])
      .concat(r2.detsLibres.map(j => bajas[j]));
    if (aunLibres.length && detsLibres.length) {
      const cands = [];
      for (let i = 0; i < aunLibres.length; i++) {
        const p = aunLibres[i];
        if (!p.ropa) continue;
        for (let j = 0; j < detsLibres.length; j++) {
          const d = detsLibres[j];
          if (!d.ropa) continue;
          if (!this._cerca(p, d, dt)) continue;
          const v = parecido(p.ropa, d.ropa);
          if (v >= this.parecidoMin) cands.push({ i, j, v });
        }
      }
      cands.sort((a, b) => b.v - a.v);
      const uP = new Set(), uD = new Set();
      for (const c of cands) {
        if (uP.has(c.i) || uD.has(c.j)) continue;
        uP.add(c.i); uD.add(c.j);
        this._asignar(aunLibres[c.i], detsLibres[c.j], dt);
      }
      for (let j = 0; j < detsLibres.length; j++) if (!uD.has(j)) detsLibres[j]._libre = true;
      for (let j = 0; j < detsLibres.length; j++) if (uD.has(j)) detsLibres[j]._libre = false;
    } else {
      for (const d of detsLibres) d._libre = true;
    }

    // 4. Lo que sigue sin pareja es gente nueva… o alguien que volvió.
    for (const d of detsLibres) {
      if (d._libre === false) continue;
      if (d.score < this.alto) continue;        // solo alta confianza abre pista

      const vuelto = this._recordar(d);
      if (vuelto) {
        // Misma persona: recuperamos su id, su lado de la línea y su cuenta.
        vuelto.caja = { ...d.caja };
        vuelto.score = d.score;
        vuelto.sinVer = 0;
        vuelto.reaparecida = true;
        vuelto.cortada = false;
        vuelto.aciertos++;
        vuelto.confirmada = true;
        vuelto.ropa = mezclar(vuelto.ropa, d.ropa);
        this.pistas.push(vuelto);
        this.resucitadas++;
        continue;
      }

      this.pistas.push({
        id: this._sig++,
        caja: { ...d.caja },
        score: d.score,
        vx: 0, vy: 0,
        aciertos: 1,
        sinVer: 0,
        nacido: 0,
        edad: 0,
        scoreMed: d.score,
        objeto: false,
        estela: [centro(d.caja)],
        ropa: d.ropa ? Float32Array.from(d.ropa) : null,
        confirmada: this.minAciertos <= 1,
      });
    }

    // 5. Las que llevan mucho sin aparecer salen de la lista activa, pero no
    //    se olvidan del todo: pasan a la memoria por si vuelven.
    const siguen = [];
    for (const p of this.pistas) {
      if (p.sinVer <= this.segPerdido) { siguen.push(p); continue; }
      if (p.ropa && p.confirmada) { p.enMemoria = 0; this.memoria.push(p); }
    }
    this.pistas = siguen;

    for (const m of this.memoria) m.enMemoria += dt;
    this.memoria = this.memoria.filter(m => m.enMemoria <= this.segMemoria);

    const salida = this.pistas.filter(p => p.confirmada && p.sinVer < SEG_VISTA);
    this.objetos = 0;
    for (const p of salida) { p.objeto = this._esObjeto(p); if (p.objeto) this.objetos++; }
    return salida;
  }

  /**
   * ¿Esta pista es un objeto y no una persona?
   *
   * POR QUÉ. El detector de personas se equivoca con cosas que tienen silueta de
   * cuerpo: un montón de ropa, una mochila, un abrigo colgado. Esas detecciones
   * puntúan entre 0,2 y 0,5 y de vez en cuando rozan el umbral, y entonces el
   * rastreador las abre como pista. Medido con la cámara de un celular: dos
   * «dudosas» fijas sobre la ropa del piso, durante todo el rato.
   *
   * Lo que las delata no es una cosa sola, son dos juntas:
   *  - NO SE MUEVEN: la caja se queda en el mismo sitio. Una persona, aunque esté
   *    parada, se balancea, gira o cambia de caja; pero una persona quieta SÍ
   *    existe (alguien sentado frente a una pantalla), así que esto solo no basta.
   *  - NUNCA CONVENCEN: su confianza media es baja. Una persona sentada o parada
   *    puntúa alto de forma sostenida.
   *
   * Si faltara la segunda condición, quien se queda esperando en la puerta o
   * trabaja sentado dejaría de contar como persona. Si faltara la primera, una
   * persona a contraluz con confianza baja pero moviéndose se perdería.
   *
   * Una pista que se mueve deja de ser objeto sola: no hay que "desmarcarla".
   */
  _esObjeto(p) {
    if (!this.filtroQuietos) return false;
    if ((p.edad ?? 0) < this.segQuieto || p.estela.length < 8) return false;   // sin historia, no se juzga
    if (p.scoreMed >= this.scoreQuieto) return false;                           // convence: es persona

    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const c of p.estela) {
      if (c.x < x0) x0 = c.x; if (c.x > x1) x1 = c.x;
      if (c.y < y0) y0 = c.y; if (c.y > y1) y1 = c.y;
    }
    const recorrido = Math.hypot(x1 - x0, y1 - y0);
    // Relativo al tamaño de la caja: 20 px son mucho para alguien lejano y nada
    // para alguien cerca.
    return recorrido < 0.35 * Math.max(p.caja.w, p.caja.h);
  }

  /** ¿La detección cae donde esa pista podría haber llegado? */
  _cerca(p, d, dt) {
    const a = centro(p.caja), b = centro(d.caja);
    // Margen generoso: la caja predicha ya lleva la velocidad aplicada, y
    // tras una oclusión la persona pudo cambiar de paso.
    const alcance = Math.max(p.caja.w, 60) * 2 + Math.abs(p.vx) * dt;
    return Math.hypot(b.x - a.x, b.y - a.y) <= alcance;
  }

  /** Busca en la memoria a alguien con esta misma ropa. */
  _recordar(d) {
    if (!d.ropa) return null;
    let mejor = null, mejorV = this.parecidoMin;
    for (const m of this.memoria) {
      const v = parecido(m.ropa, d.ropa);
      if (v > mejorV) { mejorV = v; mejor = m; }
    }
    if (!mejor) return null;
    this.memoria.splice(this.memoria.indexOf(mejor), 1);
    return mejor;
  }

  _asignar(p, d, dt) {
    const antes = centro(p.caja), ahora = centro(d.caja);
    if (dt > 0) {
      // Velocidad suavizada: sin el suavizado, un salto del detector
      // dispara la predicción y la pista se va por su cuenta.
      p.vx = p.vx * 0.5 + ((ahora.x - antes.x) / dt) * 0.5;
      p.vy = p.vy * 0.5 + ((ahora.y - antes.y) / dt) * 0.5;
    }
    p.caja = { ...d.caja };
    p.score = d.score;
    // Media móvil: una detección suelta que roza el umbral no cambia el juicio.
    p.scoreMed = p.scoreMed == null ? d.score : p.scoreMed * 0.85 + d.score * 0.15;
    p.aciertos++;
    // Se dejó de ver un rato: el número de pista sigue, pero puede ser otra
    // persona. Se descuenta dt para que un equipo lento, que tarda más de
    // SEG_VISTA entre fotogramas seguidos, no cuente como pérdida.
    p.reaparecida = !!p.cortada || p.sinVer - dt >= SEG_VISTA;
    p.cortada = false;
    p.sinVer = 0;
    if (p.aciertos >= this.minAciertos) p.confirmada = true;
    // Promedio móvil: un frame a contraluz no debe reescribir la referencia.
    p.ropa = mezclar(p.ropa, d.ropa);
    p.estela.push(ahora);
    if (p.estela.length > 40) p.estela.shift();
  }

  /**
   * La señal se cortó: no se sabe cuánto tiempo pasó ni quién hay ahora. Las
   * pistas se conservan para el conteo, pero al volver salen `reaparecida`.
   */
  interrumpir() { for (const p of this.pistas) p.cortada = true; }

  reiniciar() {
    // Los números no vuelven a empezar: quien use el número de pista como clave
    // (la identidad, por ejemplo) se la daría a la siguiente persona.
    this.pistas = []; this.memoria = []; this.resucitadas = 0;
  }
}

/**
 * Línea de conteo con banda muerta.
 *
 * El enfoque ingenuo —contar cada vez que cambia el signo del producto
 * cruzado— falla con quien se queda parado encima de la línea: la caja
 * oscila unos píxeles, el centro va y viene, y cada oscilación cuenta como
 * un paso. Medido con una persona quieta: 6 eventos en 8 segundos, y el
 * aforo llegando a valores negativos.
 *
 * No es un caso raro: en la puerta de un hotel la gente se para a esperar,
 * a saludar, a mirar el móvil.
 *
 * La solución es una banda muerta a ambos lados de la línea:
 *
 *        lado -1          │ banda │          lado +1
 *     ·········(-)········│░░░░░░░│········(+)·········
 *                         ↑       ↑
 *                     aquí dentro no se decide nada
 *
 * Un lado solo se da por bueno cuando la pista está CLARAMENTE en él, o sea
 * a más de `margen` de la línea. Cruzar de verdad te deja lejos; temblar
 * encima te deja dentro de la banda. Así una oscilación no cuenta nunca, y
 * un cruce real sigue contando una sola vez.
 */
export class LineaConteo {
  /**
   * Puntos en coordenadas NORMALIZADAS (0-1), para que no dependan de la resolución.
   * @param {number} margen  suelo de la banda, como fracción del lado menor
   *   del frame. Solo manda cuando la persona se ve muy pequeña.
   * @param {number} porCaja  la banda de verdad: fracción del ancho de la
   *   caja de esa persona. El temblor del centro de una caja escala con su
   *   tamaño —media caja que se ensancha mueve el centro un cuarto de caja—
   *   así que una banda fija se queda corta con gente cerca y es excesiva
   *   con gente lejos. Medido en la cámara real: con banda fija de 11 px y
   *   cajas de 85 px seguían colándose cruces dobles.
   */
  /**
   * @param {number} confirmar  cuántos frames seguidos tiene que verse la
   *   pista al otro lado antes de dar el cruce por bueno.
   *
   *   Esto es lo que mata el cruce falso por temblor de caja. El detector
   *   devuelve de vez en cuando una caja estrecha para la misma persona, y
   *   eso mueve el centro de golpe al otro lado: medido, 106 px. La banda
   *   muerta no lo para porque el salto es mayor que la banda.
   *
   *   Pero ese error dura uno o dos frames; una persona que cruza de verdad
   *   se queda al otro lado. Exigir permanencia distingue las dos cosas, que
   *   es algo que una sola foto no puede hacer.
   *
   *   El precio es retraso: a 5 fps, 2 frames son 0,4 s. Para un aforo de
   *   hotel es irrelevante; si alguna vez hace falta contar en el acto,
   *   bájalo a 1 y vuelve a tener el temblor.
   */
  /**
   * @param {number} minScore  confianza mínima para que una pista PUEDA
   *   contar un cruce.
   *
   *   El rastreador conserva a propósito pistas flojas: es lo que evita
   *   perder a quien pasa un momento por detrás de una columna. Pero esas
   *   pistas son candidatas, no personas, y sus cajas bailan mucho más.
   *
   *   Medido en la cámara real: once cruces en cincuenta segundos, con la
   *   sala vacía, todos de pistas con confianza entre 0,20 y 0,38. El
   *   resumen decía a la vez «0 personas ahora» y «5 pistas activas» — el
   *   conteo estaba contando lo que él mismo no consideraba gente.
   *
   *   Las pistas flojas siguen entrando, para no perder su memoria de lado
   *   si recuperan confianza; lo único que no pueden es cerrar un cruce.
   */
  constructor(a = { x: 0.5, y: 0.1 }, b = { x: 0.5, y: 0.9 },
              margen = 0.02, porCaja = 0.35, confirmar = 2, minScore = 0.5) {
    this.a = a; this.b = b;
    this.margen = margen;
    this.porCaja = porCaja;
    this.confirmar = Math.max(1, confirmar);
    this.minScore = minScore;
    this.ignorados = 0;        // cruces no contados por pista floja
    this.entradas = 0;
    this.salidas = 0;
    this._lado = new Map();   // id de pista -> último lado CONFIRMADO (fuera de la banda)
    this._pend = new Map();   // id -> {lado, n} cambio de lado aún sin confirmar
    this.ultimos = [];        // historial reciente, para la interfaz
    this.rechazados = 0;      // cruces descartados por no confirmarse
  }

  /**
   * Distancia con signo del punto a la línea, en píxeles.
   * El producto cruzado vale |AB|·d, así que dividiendo por |AB| sale la
   * distancia de verdad y no solo el lado. Es lo que permite medir la banda.
   */
  _distancia(p, ancho, alto) {
    const ax = this.a.x * ancho, ay = this.a.y * alto;
    const bx = this.b.x * ancho, by = this.b.y * alto;
    const largo = Math.hypot(bx - ax, by - ay) || 1;
    return ((bx - ax) * (p.y - ay) - (by - ay) * (p.x - ax)) / largo;
  }

  /** @param {Array} pistas resultado de Tracker.actualizar */
  revisar(pistas, ancho, alto) {
    const cruces = [];
    const vivas = new Set();
    const suelo = this.margen * Math.min(ancho, alto);

    for (const p of pistas) {
      // Se anota como viva aunque sea floja: asi conserva su memoria de lado
      // por si recupera confianza, en vez de reaparecer como pista nueva.
      vivas.add(p.id);
      if (p.score < this.minScore) { this.ignorados++; continue; }
      const d = this._distancia(pies(p.caja), ancho, alto);
      // La banda se mide contra ESTA persona: alguien cerca tiene la caja
      // grande y tiembla más en píxeles, alguien lejos tiembla menos.
      //
      // Con los pies el temblor es mucho menor que con el centro, así que
      // la banda puede ser más estrecha. Eso importa: una banda ancha no
      // solo filtra ruido, también se traga cruces de verdad cuando la
      // gente pasa muy cerca de la línea.
      const banda = Math.max(suelo, this.porCaja * p.caja.w);

      // Dentro de la banda no se decide nada: ni se cuenta, ni se cambia el
      // lado confirmado. La pista conserva el lado del que venía.
      if (Math.abs(d) <= banda) continue;

      const lado = d > 0 ? 1 : -1;
      const previo = this._lado.get(p.id);

      // Pista nueva, o que vuelve al lado donde ya estaba: nada que decidir.
      // Si `previo` era undefined apareció ya a un lado, y no sabemos de
      // dónde venía, así que se anota sin contar.
      if (previo === undefined || previo === lado) {
        this._lado.set(p.id, lado);
        this._pend.delete(p.id);
        continue;
      }

      // Cambió de lado. No se cuenta todavía: se abre un candidato y hay que
      // verlo repetido. Un salto de caja dura un frame; una persona que
      // cruzó, no.
      const pend = this._pend.get(p.id);
      const n = (pend && pend.lado === lado) ? pend.n + 1 : 1;

      if (n < this.confirmar) {
        this._pend.set(p.id, { lado, n });
        continue;
      }

      const sentido = lado > 0 ? 'entrada' : 'salida';
      if (sentido === 'entrada') this.entradas++; else this.salidas++;
      const cruce = { id: p.id, sentido, score: p.score };
      cruces.push(cruce);
      this.ultimos.unshift(cruce);
      if (this.ultimos.length > 20) this.ultimos.pop();

      this._lado.set(p.id, lado);
      this._pend.delete(p.id);
    }

    // Olvidar pistas que ya no existen, o los mapas crecen sin límite. Un
    // candidato que muere sin confirmarse era, justamente, un cruce falso.
    for (const id of [...this._lado.keys()]) if (!vivas.has(id)) this._lado.delete(id);
    for (const id of [...this._pend.keys()])
      if (!vivas.has(id)) { this._pend.delete(id); this.rechazados++; }

    return cruces;
  }

  reiniciar() {
    this.entradas = 0; this.salidas = 0;
    this._lado.clear(); this._pend.clear();
    this.ignorados = 0;
    this.ultimos = []; this.rechazados = 0;
  }
}
