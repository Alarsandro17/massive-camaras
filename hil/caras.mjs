// Banco de caras por distancia (Fase 3): las cuentas, sin cámara ni modelos.
// La captura está en hil/medir-caras.mjs; las pruebas, en pruebas/hil-caras.test.mjs.

/** Objetivos del proyecto: % de fotogramas reconocidos por distancia y tope de falsas. */
export const OBJETIVOS = { 3: 95, 4: 90, falsasMax: 1 };

/** Con menos fotogramas que esto, el veredicto no se da: sería azar. */
export const MUESTRAS_MIN = 30;

/** px de la cara en la señal alta (la lupa la amplió `info.escala` veces). */
export function anchoNativo(cajaLupa, info) {
  return cajaLupa.w / info.escala;
}

/** El mismo ancho a 1920 de ancho de imagen: la unidad de `rostros.anchoRealMin`. */
export function a1920(ancho, anchoImagen) {
  return ancho * 1920 / anchoImagen;
}

/** Coseno de dos huellas ya normalizadas (las de Rostros.huella). */
export function coseno(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

const mejor = (h, tomas) => Math.max(...tomas.map(r => coseno(h, r)));

/**
 * Compara una huella con las referencias de todos. Como el servicio, cuenta la
 * mejor toma de cada persona.
 *   reconocida: su referencia supera el umbral y gana a todas las demás.
 *   falsa:      otra persona supera el umbral y gana a la suya (error crítico).
 *   ni una ni otra: desconocida, que es un resultado válido.
 */
export function evaluarHuella(huella, persona, refs, umbral) {
  const simPropia = refs[persona]?.length ? mejor(huella, refs[persona]) : null;
  const sims = {};
  if (simPropia != null) sims[persona] = simPropia;
  let otro = null, simOtro = -1;
  for (const [id, tomas] of Object.entries(refs)) {
    if (id === persona || !tomas.length) continue;
    const s = sims[id] = mejor(huella, tomas);
    if (s > simOtro) { simOtro = s; otro = id; }
  }
  if (otro === null) simOtro = null;
  return { simPropia, simOtro, otro, sims, ...clasificarMuestra(simPropia, simOtro, umbral) };
}

/** Reconocida / falsa / ninguna con un umbral dado (null = sin cara o sin referencia). */
export function clasificarMuestra(simPropia, simOtro, umbral) {
  const propia = simPropia ?? -1, ajena = simOtro ?? -1;
  return {
    reconocida: propia >= umbral && propia > ajena,
    falsa: ajena >= umbral && ajena > propia,
  };
}

/** Las `n` mejores tomas para enrolar: solo las de buena calidad, las más frontales primero. */
export function elegirReferencias(tomas, n = 5) {
  const buenas = tomas.filter(t => t.calidad?.ok).sort((a, b) => b.calidad.frontal - a.calidad.frontal);
  if (buenas.length < 3)
    throw new Error(`solo ${buenas.length} tomas buenas: hacen falta al menos 3 tomas buenas para enrolar (de frente, con luz, quieto)`);
  return buenas.slice(0, n).map(t => t.huella);
}

const pct = (a, b) => (b ? Math.round(1000 * a / b) / 10 : null);
const cuantil = (xs, q) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))];
};

// Por distancia y, dentro de ella, primero sin nada puesto.
const porGrupo = ([a], [b]) => a.distancia - b.distancia || (a.con ?? '').localeCompare(b.con ?? '');

/**
 * Resumen por distancia y por lo que lleva puesto (`con`). Cada muestra es un fotograma:
 *   { distancia, persona, personas, cara, ancho, calidadOk, motivos, simPropia, reconocida, falsa }
 * Los fotogramas con más de una persona se descartan: no se sabe quién es quién.
 * Las tasas son sobre TODOS los fotogramas con la persona, haya cara o no.
 */
export function resumir(muestras) {
  const grupos = new Map();
  for (const x of muestras) {
    if (x.desconocido) continue;      // aparte: resumirDesconocidos
    const k = JSON.stringify([x.distancia, x.con ?? null]);
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(x);
  }
  return [...grupos.values()].sort(porGrupo).map(xs => {
    const { distancia, con = null } = xs[0];
    const validos = xs.filter(x => x.personas === 1);
    const conCara = validos.filter(x => x.cara);
    const motivos = {};
    for (const x of conCara) for (const mo of x.motivos || []) motivos[mo] = (motivos[mo] || 0) + 1;
    const sims = conCara.map(x => x.simPropia).filter(s => s != null);
    return {
      distancia, con,
      personas: [...new Set(validos.map(x => x.persona))],
      fotogramas: validos.length,
      descartadosVarias: xs.length - validos.length,
      pctCara: pct(conCara.length, validos.length),
      anchoMediana: cuantil(conCara.map(x => x.ancho), 0.5),
      anchoP10: cuantil(conCara.map(x => x.ancho), 0.1),
      pctCalidad: pct(conCara.filter(x => x.calidadOk).length, validos.length),
      simMediana: cuantil(sims, 0.5),
      simP10: cuantil(sims, 0.1),
      pctReconocida: pct(validos.filter(x => x.reconocida).length, validos.length),
      pctFalsa: pct(validos.filter(x => x.falsa).length, validos.length),
      falsasMedidas: conCara.some(x => x.simOtro != null),   // ¿había otra persona con quien confundirla?
      motivos,
    };
  });
}

/** ¿Cumple el objetivo esa distancia? null si no hay objetivo o pocas muestras. */
export function veredicto(r) {
  if (r.fotogramas < MUESTRAS_MIN)
    return { cumple: null, nota: `solo ${r.fotogramas} muestras (mínimo ${MUESTRAS_MIN})` };
  const falsasOk = r.pctFalsa <= OBJETIVOS.falsasMax;
  const objetivo = OBJETIVOS[r.distancia];
  if (objetivo == null)
    return { cumple: null, nota: falsasOk ? 'sin objetivo de reconocimiento' : `FALSAS ${r.pctFalsa} % > ${OBJETIVOS.falsasMax} %` };
  if (r.falsasMedidas === false && r.pctReconocida >= objetivo)
    return { cumple: null, nota: `${r.pctReconocida} % reconocida (objetivo ${objetivo} %), falsas sin medir: falta enrolar a otra persona` };
  const cumple = r.pctReconocida >= objetivo && falsasOk;
  return { cumple, nota: `${r.pctReconocida} % reconocida (objetivo ${objetivo} %), ${r.pctFalsa} % falsas (máx. ${OBJETIVOS.falsasMax} %)` };
}

// ------------------------------------------------ personas SIN registrar

/** Cuánto por debajo del umbral el servicio pregunta «¿es X?» (rostros.margenDuda). */
export const MARGEN_DUDA = 0.08;

/** Antes de medir: que el alias y los registros tengan sentido para esta prueba. */
export function comprobarPersona(persona, refs, { desconocido = false } = {}) {
  const esta = !!refs[persona]?.length;
  if (!desconocido) {
    if (!esta) throw new Error(`"${persona}" no está enrolada: primero --enrolar (o --desconocido si no debe estarlo)`);
    return;
  }
  if (esta) throw new Error(`"${persona}" ya está registrada: un desconocido necesita otro alias`);
  if (!Object.values(refs).some(t => t.length)) throw new Error('no hay nadie registrado con quien confundir a un desconocido');
}

/**
 * Agrupa tomas como identificarPista en servicio.mjs: decide con 2 buenas o 3
 * en total, sobre el promedio de las buenas (o de todas, si ninguna lo es).
 * No reproduce su límite de 3 s ni su descarte de tomas incoherentes.
 */
export class Decisiones {
  constructor(refs) { this.refs = refs; this.tomas = []; }

  /** @returns {object|null} parecido con cada registrado al decidir; null si aún no decide */
  toma(huella, buena) {
    this.tomas.push({ huella, buena });
    const buenas = this.tomas.filter(t => t.buena);
    if (buenas.length < 2 && this.tomas.length < 3) return null;
    const usar = buenas.length ? buenas : this.tomas;
    this.tomas = [];
    const h = new Float32Array(huella.length);
    for (const t of usar) for (let i = 0; i < h.length; i++) h[i] += t.huella[i];
    const n = Math.hypot(...h) || 1;
    for (let i = 0; i < h.length; i++) h[i] /= n;
    return evaluarHuella(h, null, this.refs, 0).sims;
  }
}

/**
 * Personas sin registrar, por distancia. Aquí todo parecido por encima del
 * umbral es una identificación FALSA. Las tasas son sobre los fotogramas CON
 * cara: contar los demás disimularía las falsas.
 */
export function resumirDesconocidos(muestras, umbrales) {
  const grupos = new Map();
  for (const x of muestras) {
    if (!x.desconocido || x.personas !== 1) continue;
    const k = JSON.stringify([x.distancia, x.con ?? null]);
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(x);
  }
  return [...grupos.values()].sort(porGrupo).map(xs => {
    const { distancia, con = null } = xs[0];
    const conCara = xs.filter(x => x.cara);
    const sims = conCara.map(x => x.simOtro);
    const dec = xs.filter(x => x.decision).map(x => Math.max(...Object.values(x.decision)));
    const peor = conCara.reduce((a, x) => (a && a.simOtro >= x.simOtro ? a : x), null);
    return {
      distancia, con,
      personas: [...new Set(xs.map(x => x.persona))],
      fotogramas: xs.length,
      conCara: conCara.length,
      anchoMediana: cuantil(conCara.map(x => x.ancho), 0.5),
      simMediana: cuantil(sims, 0.5),
      simMax: peor?.simOtro ?? null,
      otroMax: peor?.otro ?? null,
      decisiones: dec.length,
      decMax: dec.length ? Math.max(...dec) : null,
      umbrales: umbrales.map(umbral => {
        const falsas = sims.filter(s => s >= umbral).length;
        return { umbral, falsas, pctFalsas: pct(falsas, conCara.length),
                 decFalsas: dec.filter(s => s >= umbral).length,
                 decDudas: dec.filter(s => s < umbral && s >= umbral - MARGEN_DUDA).length };
      }),
    };
  });
}

/**
 * Quita a quien solo asoma por la parte baja de la imagen (cabeza por debajo del
 * 60 % del alto): quien maneja la PC junto a la cámara, no quien está en la marca.
 */
export function enEscena(personas, altoVid) {
  return personas.filter(p => p.caja.y < altoVid * 0.6);
}

/** Lo que se lleva puesto en la prueba («lentes-sol», «gorra+lentes»…), ordenado. */
export const PUESTO = ['gorra', 'lentes', 'lentes-sol', 'mascarilla'];
export function leerCon(texto) {
  if (!texto) return null;
  const xs = [...new Set(texto.split('+'))].sort();
  const mal = xs.find(x => !PUESTO.includes(x));
  if (mal != null) throw new Error(`--con "${mal}" no existe: ${PUESTO.join(', ')} (o varios con +)`);
  return xs.join('+');
}
