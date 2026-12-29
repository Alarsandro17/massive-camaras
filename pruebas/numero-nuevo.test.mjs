// Un número nuevo no nace de una o dos tomas sueltas: la misma persona acababa con
// varios números. Con huellas reales (8 visitantes, 24 al 29-dic-2026), nacer y volver
// con 2 tomas la reconoce el 84 % de las veces; con 3, el 98 %.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bastanParaNuevo } from '../reconocimiento/continuidad.mjs';

test('mientras siga a la vista, un número nuevo espera a tener tres tomas buenas', () => {
  assert.equal(bastanParaNuevo(1, false), false);
  assert.equal(bastanParaNuevo(2, false), false);
  assert.equal(bastanParaNuevo(3, false), true);
});

test('quien se va con dos tomas buenas también recibe su número', () => {
  assert.equal(bastanParaNuevo(2, true), true);
});

test('con una sola toma no nace un número, tampoco al irse', () => {
  assert.equal(bastanParaNuevo(1, true), false);
  assert.equal(bastanParaNuevo(0, true), false);
});

test('la configuración de ejemplo no descarta una cara a 3 y 4 m en la C230', () => {
  // Medido el 22-dic-2026: la cara mide 67 px a 3 m y 48 px a 4 m (a 1920 de ancho).
  const texto = fs.readFileSync(new URL('../servicio.config.ejemplo.json', import.meta.url), 'utf8');
  const { rostros } = JSON.parse(texto.replace(/^\uFEFF/, ''));
  assert.ok(rostros.anchoRealMin <= 48, `anchoRealMin ${rostros.anchoRealMin}`);
});
