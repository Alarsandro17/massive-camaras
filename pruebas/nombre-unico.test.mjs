// Nadie está dos veces en la misma imagen. El 24-dic-2026 el servicio llamó `p1`
// a dos personas a la vez (0,40 y 0,59): al menos una estaba mal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mismoNombreEnEscena } from '../reconocimiento/continuidad.mjs';

const p1 = s => ({ tipo: 'persona', id: 'p1', nombre: 'Ana', similitud: s });
const est = (...ids) => ({ ident: new Map(ids) });
const ve = (...ids) => ids.map(id => ({ id, sinVer: 0 }));

test('si otra persona a la vista ya tiene ese nombre, se dice cuál', () => {
  assert.deepEqual(mismoNombreEnEscena(est([24, p1(0.59)]), ve(19, 24), 19, p1(0.4)), { pista: 24, similitud: 0.59 });
});

test('no estorba: otra persona, la misma pista, o alguien que ya no se ve', () => {
  const otra = { ...p1(0.9), id: 'p2' };
  assert.equal(mismoNombreEnEscena(est([24, otra]), ve(19, 24), 19, p1(0.6)), null);
  assert.equal(mismoNombreEnEscena(est([19, p1(0.6)]), ve(19), 19, p1(0.6)), null);
  assert.equal(mismoNombreEnEscena(est([24, p1(0.6)]), ve(19), 19, p1(0.6)), null);
  // Se le perdió hace un instante: puede ser ella misma con otro número de pista.
  assert.equal(mismoNombreEnEscena(est([24, p1(0.6)]), [{ id: 19, sinVer: 0 }, { id: 24, sinVer: 0.4 }], 19, p1(0.6)), null);
});

test('una duda en la otra pista no reserva el nombre', () => {
  assert.equal(mismoNombreEnEscena(est([24, { ...p1(0.45), tipo: 'pendiente' }]), ve(19, 24), 19, p1(0.6)), null);
});

test('tampoco dos personas a la vista con el mismo ID automático', () => {
  const v = s => ({ tipo: 'visitante', id: 'v1', nombre: 'Visitante 1', similitud: s });
  assert.deepEqual(mismoNombreEnEscena(est([24, v(0.6)]), ve(19, 24), 19, v(0.7)), { pista: 24, similitud: 0.6 });
  // Recién creado: es su propia cara, nadie se le parece más.
  assert.equal(mismoNombreEnEscena(est([24, v(null)]), ve(19, 24), 19, v(0.7)).similitud, 1);
});
