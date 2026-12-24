// La ropa ayuda, pero no decide. El 24-dic-2026 una cara nítida con parecido 0,12
// recibió el ID de otra persona por llevar ropa parecida, y el servicio aprendió
// esa cara ajena. Huellas inventadas con el parecido exacto que se quiere probar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Visitantes } from '../reconocimiento/visitantes.mjs';
import { diaLocal } from '../reconocimiento/ropa.mjs';

const ROPA = { sup: [0.9, 0.1, 0, 0], inf: [0, 0, 1, 0] };
const parecida = s => { const h = new Float32Array(128); h[0] = s; h[1] = Math.sqrt(1 - s * s); return h; };
const conVisitante = f => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-ropa-'));
  try {
    const vs = new Visitantes(path.join(dir, 'v.json'));
    f(vs, vs.nuevo(parecida(1), { ropa: ROPA, caraTam: 120 }).id);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};
const reaparece = (vs, id, s, buena) => vs.reaparecido([{ id }], ROPA, diaLocal(), parecida(s), buena)?.visitante.id ?? null;

test('misma ropa y cara nítida que no se parece: es otra persona', () => conVisitante((vs, id) => {
  for (const s of [0.12, 0.3, 0.44]) assert.equal(reaparece(vs, id, s, true), null, String(s));
  assert.equal(reaparece(vs, id, 0.46, true), id);
}));

test('con cara borrosa o de perfil la ropa sigue sirviendo para no duplicar', () => conVisitante((vs, id) => {
  assert.equal(reaparece(vs, id, 0.12, false), id);
}));

test('la misma pista no hereda el ID si la cara nítida es de otro', () => conVisitante((vs, id) => {
  assert.equal(vs.mismaPista(id, parecida(0.18), true), null);
  assert.equal(vs.mismaPista(id, parecida(0.46), true).visitante.id, id);
  assert.equal(vs.mismaPista(id, parecida(0.18), false).visitante.id, id);
  assert.equal(vs.mismaPista('v99', parecida(1), true), null);
}));

test('un ID dado por la ropa no aprende caras hasta que la cara lo confirma', () => conVisitante((vs, id) => {
  assert.equal(vs.trasRopa(id, parecida(0.12), 0.55), 'suelta');
  assert.equal(vs.trasRopa(id, parecida(0.5), 0.55), 'espera');
  assert.equal(vs.trasRopa(id, parecida(0.6), 0.55), 'confirma');
}));
