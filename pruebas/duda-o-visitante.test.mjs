// Una duda con un registrado no puede tapar a quien ya tiene número. El
// 24-dic-2026 una cara con 0,84 contra Visitante 5 salió como «¿p1?» por 0,43.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dudaVigente } from '../reconocimiento/identificaciones.mjs';

const duda = s => ({ tipo: 'pendiente', id: 'p1', similitud: s });

test('si se parece más a un visitante conocido, no hay duda: es el visitante', () => {
  assert.equal(dudaVigente(duda(0.4311), { similitud: 0.8438 }, null), false);
});

test('si nadie más se le parece, o se le parece menos, la duda sigue', () => {
  assert.equal(dudaVigente(duda(0.45), null, null), true);
  assert.equal(dudaVigente(duda(0.49), { similitud: 0.48 }, null), true);
});

test('si el registrado está a la vista en otra pista, esta persona no puede ser él', () => {
  assert.equal(dudaVigente(duda(0.45), null, { pista: 3, similitud: 0.8 }), false);
});

test('a un registrado ya reconocido no le quita el nombre un visitante', () => {
  assert.equal(dudaVigente({ ...duda(0.6), tipo: 'persona' }, { similitud: 0.9 }, null), true);
});
