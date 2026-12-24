// Una cara tapada no recibe ID automático. El 24-dic-2026, con gorra, lentes y
// mascarilla, una persona recibió un número nuevo que después se unió al de otra
// (0,53 entre las dos, tapadas). La seguridad del detector delata la mascarilla.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { caraDescubierta } from '../reconocimiento/calidad.mjs';

test('medianas medidas con la C230: descubierta, gorra y lentes de sol pasan', () => {
  for (const s of [0.935, 0.938, 0.928]) assert.equal(caraDescubierta([s, s, s]), true, String(s));
});

test('con mascarilla, o con lentes y mascarilla, no', () => {
  for (const s of [0.883, 0.869]) assert.equal(caraDescubierta([s, s]), false, String(s));
});

test('decide la mayoría de las tomas, no una suelta', () => {
  assert.equal(caraDescubierta([0.87, 0.93, 0.86]), false);
  assert.equal(caraDescubierta([0.93, 0.87, 0.94]), true);
  assert.equal(caraDescubierta([0.87, 0.94]), false, 'empate: manda la peor');
  assert.equal(caraDescubierta([]), false);
});

test('el corte se puede ajustar en cada instalación', () => {
  assert.equal(caraDescubierta([0.87], 0.85), true);
});
