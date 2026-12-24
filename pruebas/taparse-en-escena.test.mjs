// Quien se tapa delante de la cámara conserva su ID mientras no se le pierda de
// vista ni se junte con otra persona. El 24-dic-2026 Visitante 4 (0,78) se puso
// lentes y mascarilla sin moverse y once segundos después era solo «#1».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alTaparse, revisarCruces, revisarContinuidad, mismoNombreEnEscena } from '../reconocimiento/continuidad.mjs';

const caja = (x, w = 100) => ({ x, y: 100, w, h: 200 });
const pista = (id, x, mas = {}) => ({ id, caja: caja(x), sinVer: 0, ...mas });
const v4 = (mas = {}) => ({ tipo: 'visitante', id: 'v4', nombre: 'Visitante 4', similitud: 0.78, ...mas });
const p1 = () => ({ tipo: 'persona', id: 'p1', nombre: 'p1', similitud: 0.72 });
function escena(ident) {
  return { ident: new Map(ident), identidades: new Map(ident.map(([k, r]) => [k, r.nombre])), muestras: new Map(), previo: new Map() };
}

test('se tapa sin que nadie se le acerque: conserva el ID', () => {
  const r = v4(), est = escena([[1, r], [2, p1()]]);
  assert.deepEqual(revisarCruces(est, [pista(1, 0), pista(2, 105)]), [], 'lado a lado no es cruzarse');
  assert.equal(alTaparse(est, 1, r, null), 'conserva');
  assert.equal(r.tapada, true);
});

test('tapada se cruza con otra persona: se le retira', () => {
  const est = escena([[1, v4({ tapada: true })], [2, p1()]]);
  assert.deepEqual(revisarCruces(est, [pista(1, 0), pista(2, 50)]), [{ pista: 1, nombre: 'Visitante 4' }]);
  assert.equal(est.ident.has(1), false);
  assert.equal(est.ident.has(2), true, 'a quien se le ve la cara no se le toca');
  assert.equal(est.previo.get(1).perdida, true);
});

test('se cruzó antes de taparse y su cara no volvió a confirmarla: se suelta', () => {
  const r = v4(), est = escena([[1, r], [2, p1()]]);
  revisarCruces(est, [pista(1, 0), pista(2, 50)]);
  revisarCruces(est, [pista(1, 0), pista(2, 400)]);
  assert.equal(alTaparse(est, 1, r, null), 'suelta');
});

test('si la cara la confirmó después del cruce, vuelve a conservar', () => {
  const r = v4(), est = escena([[1, r], [2, p1()]]);
  revisarCruces(est, [pista(1, 0), pista(2, 50)]);
  est.cruzadas.delete(1);                 // lo hace el servicio al confirmarla por la cara
  assert.equal(alTaparse(est, 1, r, null), 'conserva');
});

test('si tapada se parece a otro registrado, se suelta', () => {
  const r = v4(), est = escena([[1, r]]);
  assert.equal(alTaparse(est, 1, r, { id: 'p1', similitud: 0.65 }), 'suelta');
  assert.equal(alTaparse(est, 1, p1(), { id: 'p1', similitud: 0.65 }), 'conserva');
});

test('si sale de la imagen tapada, al volver no lo hereda', () => {
  const est = escena([[1, v4({ tapada: true })]]);
  assert.equal(revisarContinuidad(est, [pista(1, 0, { reaparecida: true })]).length, 1);
  assert.equal(est.ident.has(1), false);
});

test('un ID conservado a ciegas cede ante quien lo tiene por la cara', () => {
  const est = escena([[1, v4({ tapada: true })]]);
  assert.equal(mismoNombreEnEscena(est, [pista(1, 0), pista(2, 400)], 2, { id: 'v4' }).similitud, 0);
});

test('una pista que ya no existe no deja su cruce apuntado', () => {
  const est = escena([[1, v4()], [2, p1()]]);
  revisarCruces(est, [pista(1, 0), pista(2, 50)]);
  revisarCruces(est, [pista(2, 50)]);
  assert.equal(est.cruzadas.has(1), false);
});
