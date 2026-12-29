// La identidad no sobrevive a una pérdida de seguimiento.
//
// El rastreador reencuentra por la ropa a quien vuelve tras taparse o salir un
// momento. Sirve para contar (no inventa una persona nueva), pero no dice QUIÉN
// es: dos empleados con el mismo uniforme comparten número de pista. Por eso,
// cuando el rastreador marca una pista como `reaparecida`, su nombre se retira
// y solo vuelve si la cara lo confirma.
//
// `est` es el estado de una cámara en servicio.mjs: ident, identidades,
// muestras y previo, todos Map por número de pista.

/**
 * Retira la identidad de una pista y recuerda quién era en `est.previo`.
 * @param {boolean} op.perdida  true si se dejó de ver a la persona. Entonces lo
 *   recordado NO sirve para ponerle nombre, solo para no repetir el historial.
 * @returns {object|null} la identidad retirada
 */
export function soltarIdentidad(est, id, { perdida = false } = {}) {
  const r = est.ident.get(id);
  // «nada»: se le olvidó a mano desde el panel. Salir y volver no lo deshace.
  if (r?.tipo === 'nada') return null;
  est.ident.delete(id);
  est.identidades.delete(id);
  est.muestras.delete(id);      // eran tomas de quien estaba antes
  if (r?.id) est.previo.set(id, { tipo: r.tipo, id: r.id, perdida, ...(perdida ? {} : { r }) });
  else if (perdida && est.previo.has(id)) est.previo.get(id).perdida = true;
  return r?.id ? r : null;
}

/**
 * Llamar en cada fotograma, justo después de actualizar el rastreador.
 * @returns {Array<{pista:number, nombre:string}>} a quién se le retiró el nombre
 */
export function revisarContinuidad(est, pistas) {
  const retiradas = [];
  for (const p of pistas) {
    if (!p.reaparecida) continue;
    const r = soltarIdentidad(est, p.id, { perdida: true });
    if (r) retiradas.push({ pista: p.id, nombre: r.nombre });
  }
  return retiradas;
}

/** ¿La cara confirmó a la misma persona de antes? Entonces es la misma visita. */
export function mismaVisita(previo, r) {
  return !!previo && previo.id === r.id && previo.tipo === r.tipo;
}

/**
 * Nadie está dos veces en la misma imagen: ¿otra persona que se está viendo AHORA
 * ya tiene el nombre de `r`? Las pistas que no se ven en este fotograma no
 * cuentan: puede ser la misma persona, con otro número.
 * @returns {{pista:number, similitud:number}|null}
 */
export function mismoNombreEnEscena(est, pistas, id, r) {
  for (const p of pistas) {
    const x = p.id === id || p.sinVer > 0 ? null : est.ident.get(p.id);
    if ((x?.tipo === 'persona' || x?.tipo === 'visitante') && x.id === r.id)
      // Conservado con la cara tapada: cede ante quien la enseña. Sin parecido: nació de su cara.
      return { pista: p.id, similitud: x.tapada ? 0 : x.similitud ?? 1 };
  }
  return null;
}

/**
 * ¿Toca volver a mirar la cara de alguien ya identificado? Hasta `max` tomas se
 * aprende de ella cada `ms`. Después solo se vigila, la mitad de veces: hay que
 * seguir comprobando que el rastreador no cambió de persona.
 * @returns {'aprender'|'vigilar'|null}
 */
export function tocaMirar(r, ahora, ms, max) {
  const completa = (r.tomas?.length ?? 0) >= max;
  if (ahora - r.ultMejora < (completa ? ms * 2 : ms)) return null;
  return completa ? 'vigilar' : 'aprender';
}

/** Parte de la caja más pequeña que se tapan dos personas para darlas por cruzadas. */
const CRUCE = 0.2;

function seCruzan(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 && w * h > CRUCE * Math.min(a.w * a.h, b.w * b.h);
}

/**
 * Al cruzarse dos personas el rastreador puede cambiarlas de número. Se apuntan en
 * `est.cruzadas` hasta que la cara las confirme, y a quien iba tapado se le retira
 * el ID ya: no hay cara con la que comprobarlo. Llamar en cada fotograma.
 * @returns {Array<{pista:number, nombre:string}>} a quién se le retiró
 */
export function revisarCruces(est, pistas) {
  est.cruzadas ??= new Set();
  const vivas = new Set(pistas.map(p => p.id));
  for (const id of est.cruzadas) if (!vivas.has(id)) est.cruzadas.delete(id);
  const gente = pistas.filter(p => !p.objeto);
  gente.forEach((a, i) => {
    for (const b of gente.slice(i + 1))
      if (seCruzan(a.caja, b.caja)) est.cruzadas.add(a.id).add(b.id);
  });
  const retiradas = [];
  for (const id of est.cruzadas) {
    if (!est.ident.get(id)?.tapada) continue;
    const r = soltarIdentidad(est, id, { perdida: true });
    if (r) retiradas.push({ pista: id, nombre: r.nombre });
  }
  return retiradas;
}

/**
 * La cara de una pista ya identificada dejó de coincidir porque se la tapó. Si no se
 * ha cruzado con nadie desde que se la confirmó, sigue siendo la misma persona.
 * @param {{id:string}|null} registrado  a quién se parece tapada, con su propio mínimo
 * @returns {'conserva'|'suelta'}
 */
export function alTaparse(est, id, r, registrado) {
  if (est.cruzadas?.has(id) || (registrado && registrado.id !== r.id)) return 'suelta';
  r.tapada = true;
  return 'conserva';
}

/**
 * A veces una toma de una cara tapada pasa por descubierta y le quita el nombre. Si
 * al volver a mirarla está tapada, nunca se la perdió de vista ni se cruzó con nadie,
 * es la misma persona: se le devuelve.
 * @returns {object|null} la identidad devuelta
 */
export function devolverTapada(est, pistas, id) {
  const antes = est.previo.get(id), r = antes?.r;
  if (!r || antes.perdida || (r.tipo !== 'persona' && r.tipo !== 'visitante')) return null;
  if (est.cruzadas?.has(id) || mismoNombreEnEscena(est, pistas, id, r)) return null;
  r.tapada = true;
  est.ident.set(id, r);
  est.identidades.set(id, r.nombre);
  est.previo.delete(id);
  return r;
}

/**
 * ¿Hay tomas guardadas que ya no conviene hacer esperar? Quien da una buena y baja la
 * cara no daba otra, y se quedaba sin nombre. `m.mirada`: ya se intentó con esas.
 */
export function tocaDecidirYa(m, ahora, ms) {
  if (!m || m.mirada || ahora - m.desde < ms) return false;
  return m.lista.length >= 2 || m.lista.some(x => x.ok);
}

/**
 * ¿Hay tomas buenas bastantes para darle un número NUEVO? Con pocas, la misma persona
 * no se reconoce al volver y recibe otro. Quien se va (`alIrse`) ya no dará una tercera.
 */
export function bastanParaNuevo(buenas, alIrse) {
  return buenas >= (alIrse ? 2 : 3);
}
