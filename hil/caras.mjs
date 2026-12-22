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

/**
 * Resumen por distancia. Cada muestra es un fotograma:
 *   { distancia, persona, personas, cara, ancho, calidadOk, motivos, simPropia, reconocida, falsa }
 * Los fotogramas con más de una persona se descartan: no se sabe quién es quién.
 * Las tasas son sobre TODOS los fotogramas con la persona, haya cara o no.
 */
export function resumir(muestras) {
  const grupos = new Map();
  for (const x of muestras) {
    if (!grupos.has(x.distancia)) grupos.set(x.distancia, []);
    grupos.get(x.distancia).push(x);
  }
  return [...grupos.entries()].sort((a, b) => a[0] - b[0]).map(([distancia, xs]) => {
    const validos = xs.filter(x => x.personas === 1);
    const conCara = validos.filter(x => x.cara);
    const motivos = {};
    for (const x of conCara) for (const mo of x.motivos || []) motivos[mo] = (motivos[mo] || 0) + 1;
    const sims = conCara.map(x => x.simPropia).filter(s => s != null);
    return {
      distancia,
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
