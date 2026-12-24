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
  if (r?.id) est.previo.set(id, { tipo: r.tipo, id: r.id, perdida });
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
      return { pista: p.id, similitud: x.similitud ?? 1 };   // sin parecido: el ID nació de su cara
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
