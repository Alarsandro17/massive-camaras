// Una toma de una cara tapada puede pasar por descubierta y quitar el nombre. Si al
// volver a mirar está tapada, y nunca se la perdió de vista, se le devuelve. El
// 24-dic-2026 p1 se tapó, dio 0,47 en una toma y se quedó en «#1» sin haber salido.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { soltarIdentidad, devolverTapada, revisarContinuidad } from '../reconocimiento/continuidad.mjs';

const pista = (id, mas = {}) => ({ id, caja: { x: id * 300, y: 0, w: 100, h: 200 }, sinVer: 0, ...mas });
const p1 = (mas = {}) => ({ tipo: 'persona', id: 'p1', nombre: 'p1', similitud: 0.58, ...mas });
function escena(r = p1()) {
  return { ident: new Map([[1, r]]), identidades: new Map([[1, r.nombre]]), muestras: new Map(), previo: new Map() };
}

test('se le quitó por una toma y sigue a la vista: vuelve a ser quien era', () => {
  const est = escena(); soltarIdentidad(est, 1);
  const r = devolverTapada(est, [pista(1)], 1);
  assert.equal(r?.id, 'p1');
  assert.equal(r.tapada, true);
  assert.equal(est.ident.get(1), r);
  assert.equal(est.identidades.get(1), 'p1');
  assert.equal(est.previo.has(1), false);
});

test('si salió de la imagen, no', () => {
  const est = escena(); soltarIdentidad(est, 1);
  revisarContinuidad(est, [pista(1, { reaparecida: true })]);
  assert.equal(devolverTapada(est, [pista(1)], 1), null);
});

test('si se cruzó con alguien, no', () => {
  const est = escena(); soltarIdentidad(est, 1); est.cruzadas = new Set([1]);
  assert.equal(devolverTapada(est, [pista(1)], 1), null);
});

test('si otra persona a la vista ya tiene ese nombre, no', () => {
  const est = escena(); soltarIdentidad(est, 1); est.ident.set(2, p1());
  assert.equal(devolverTapada(est, [pista(1), pista(2)], 1), null);
});

test('una duda no se devuelve, ni hay nada que devolver a quien no tenía nombre', () => {
  const est = escena(p1({ tipo: 'pendiente' })); soltarIdentidad(est, 1);
  assert.equal(devolverTapada(est, [pista(1)], 1), null);
  assert.equal(devolverTapada(est, [pista(5)], 5), null);
});
