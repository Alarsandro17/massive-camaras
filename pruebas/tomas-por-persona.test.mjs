// Quien usa mascarilla y lentes se registra de tres formas (sin nada, con mascarilla
// y con las dos cosas), cinco tomas cada una: ninguna puede empujar fuera a otra.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Catalogo } from '../reconocimiento/rostros.mjs';

const eje = i => { const h = new Float32Array(128); h[i] = 1; return h; };

test('caben tres registros de cinco tomas y se reconoce por cualquiera', () => {
  const c = new Catalogo();
  for (let i = 0; i < 15; i++) c.registrar('p1', 'Ana', eje(i));
  for (let i = 0; i < 15; i++) assert.equal(c.buscar(eje(i), 0.5)?.id, 'p1', `toma ${i + 1}`);
});

test('la toma 16 saca a la más antigua', () => {
  const c = new Catalogo();
  for (let i = 0; i < 16; i++) c.registrar('p1', 'Ana', eje(i));
  assert.equal(c.buscar(eje(0), 0.5), null);
  assert.equal(c.buscar(eje(15), 0.5).id, 'p1');
});
