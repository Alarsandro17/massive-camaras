// Con la cara tapada se exige más para dar un nombre, y no se plantean dudas. El
// 24-dic-2026 una visitante con mascarilla salió como «¿p1?» (0,477 y 0,4435): solo
// se parecía a las tomas de p1 con lentes y mascarilla.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clasificarCara } from '../reconocimiento/identificaciones.mjs';

const op = { umbral: 0.5, margen: 0.08, umbralTapada: 0.6 };

test('tapada: lo que dio otra persona no es ni nombre ni duda', () => {
  for (const s of [0.4435, 0.477, 0.55]) assert.equal(clasificarCara(s, { ...op, libre: false }), null, String(s));
});

test('tapada: el registrado sigue saliendo (en vivo dio 0,6438)', () => {
  assert.equal(clasificarCara(0.6438, { ...op, libre: false }), 'reconocida');
});

test('descubierta: todo igual que antes', () => {
  assert.equal(clasificarCara(0.52, { ...op, libre: true }), 'reconocida');
  assert.equal(clasificarCara(0.45, { ...op, libre: true }), 'pendiente');
  assert.equal(clasificarCara(0.3, { ...op, libre: true }), null);
});

test('tapada nunca pide menos que descubierta', () => {
  assert.equal(clasificarCara(0.65, { ...op, umbral: 0.7, libre: false }), null);
});
