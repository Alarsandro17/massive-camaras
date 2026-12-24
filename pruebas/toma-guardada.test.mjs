// Una toma buena no se queda esperando a otra que no llega. El 24-dic-2026 p1 se
// descubrió, dio una toma buena y bajó la cara: siguió sin nombre 55 segundos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tocaDecidirYa } from '../reconocimiento/continuidad.mjs';

const T = 1_000_000, MS = 3000;
const m = (oks, mas = {}) => ({ lista: oks.map(ok => ({ ok })), desde: T, ...mas });

test('con una toma buena y el tiempo cumplido, se decide', () => {
  assert.equal(tocaDecidirYa(m([true]), T + 3000, MS), true);
  assert.equal(tocaDecidirYa(m([true]), T + 2999, MS), false);
});

test('una sola toma floja no basta; dos sí, como hasta ahora', () => {
  assert.equal(tocaDecidirYa(m([false]), T + 9000, MS), false);
  assert.equal(tocaDecidirYa(m([false, false]), T + 9000, MS), true);
});

test('si ya se intentó con esas tomas, no se repite hasta que llegue otra', () => {
  assert.equal(tocaDecidirYa(m([true], { mirada: true }), T + 9000, MS), false);
});

test('sin tomas no hay nada que decidir', () => {
  assert.equal(tocaDecidirYa(undefined, T, MS), false);
  assert.equal(tocaDecidirYa(m([]), T + 9000, MS), false);
});
