// No heredar la identidad después de perder el seguimiento.
//
// El rastreador reconoce por la ropa a quien vuelve tras una oclusión: sirve
// para contar, no para decir QUIÉN es. Dos empleados con el mismo uniforme
// comparten número de pista, así que el nombre tiene que volver a salir de la
// cara. Aquí se prueba con el rastreador de verdad y ropa pintada.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Tracker } from '../tracker.mjs';
import { describir } from '../apariencia.mjs';
import { soltarIdentidad, revisarContinuidad, mismaVisita, tocaMirar } from '../reconocimiento/continuidad.mjs';

const W = 640, H = 360, DT = 0.2;
const UNIFORME = { torso: [200, 40, 40], piernas: [40, 60, 190] };

/** Una persona de uniforme en la posición x, como la entrega el detector. */
function persona(x) {
  const f = new Uint8Array(W * H * 3).fill(60);
  const caja = { x, y: 80, w: 70, h: 190 };
  for (let y = 80; y < 270; y++) for (let i = x; i < x + 70; i++) {
    if (i < 0 || i >= W) continue;
    const t = (y - 80) / 190, o = (y * W + i) * 3;
    const c = t < 0.18 ? [200, 170, 150] : t < 0.58 ? UNIFORME.torso : UNIFORME.piernas;
    f[o] = c[0]; f[o + 1] = c[1]; f[o + 2] = c[2];
  }
  return { score: 0.9, caja, ropa: describir(f, W, H, caja) };
}

const escena = () => ({ ident: new Map(), identidades: new Map(), muestras: new Map(), previo: new Map() });

/** Rastreador con «p1» ya identificada en x=200. */
function conP1(op = {}) {
  const tr = new Tracker({ alto: 0.5, bajo: 0.2, iouMin: 0.15, segPerdido: 2, ...op });
  const est = escena();
  let pistas = [];
  for (let i = 0; i < 6; i++) { pistas = tr.actualizar([persona(200)], DT); revisarContinuidad(est, pistas); }
  const id = pistas[0].id;
  est.ident.set(id, { tipo: 'persona', id: 'p1', nombre: 'Ana' });
  est.identidades.set(id, 'Ana');
  est.muestras.set(id, { lista: [{}] });
  const paso = (dets, dt = DT) => { pistas = tr.actualizar(dets, dt); revisarContinuidad(est, pistas); return pistas; };
  return { tr, est, id, paso };
}

test('otra persona con el mismo uniforme NO hereda el nombre al aparecer', () => {
  const { est, id, paso } = conP1();
  for (let i = 0; i < 15; i++) paso([]);              // 3 s sin verla
  const [q] = paso([persona(420)]);
  assert.equal(q.id, id, 'el conteo sigue tratándola como la misma pista');
  assert.equal(est.ident.has(id), false, 'sin mirar la cara no hay identidad');
  assert.equal(est.identidades.has(id), false, 'ni nombre en el visor');
  assert.equal(est.muestras.has(id), false, 'ni tomas de la persona anterior');
});

test('perderla de vista menos de los 2 s del rastreador también obliga a mirar la cara', () => {
  const { est, id, paso } = conP1();
  for (let i = 0; i < 5; i++) paso([]);               // 1 s
  const [q] = paso([persona(210)]);
  assert.equal(q.id, id);
  assert.equal(est.ident.has(id), false);
});

test('un parpadeo del detector no borra la identidad', () => {
  const { est, id, paso } = conP1();
  paso([]);                                           // un fotograma perdido
  paso([persona(205)]);
  assert.equal(est.ident.get(id)?.id, 'p1');
  assert.equal(est.identidades.get(id), 'Ana');
});

test('con el equipo lento (1,5 s por fotograma) y seguimiento continuo se conserva', () => {
  const { est, id, paso } = conP1();
  for (let i = 0; i < 4; i++) paso([persona(200)], 1.5);
  assert.equal(est.ident.get(id)?.id, 'p1');
});

test('tras un corte de la cámara no se conserva la identidad', () => {
  const { tr, est, id, paso } = conP1();
  tr.interrumpir();                                   // ffmpeg se cerró; vuelve con dt = 0
  const [q] = paso([persona(200)], 0);
  assert.equal(q.id, id);
  assert.equal(est.ident.has(id), false);
});

test('el corte se nota una sola vez: después puede volver a identificarse', () => {
  const { tr, est, id, paso } = conP1();
  tr.interrumpir();
  paso([persona(200)], 0);
  est.ident.set(id, { tipo: 'persona', id: 'p1', nombre: 'Ana' });
  paso([persona(200)]);
  assert.equal(est.ident.get(id)?.id, 'p1');
});

test('un visitante perdido deja anotado quién era, marcado como perdido', () => {
  const est = escena();
  est.ident.set(7, { tipo: 'visitante', id: 'v12', nombre: 'Visitante 12' });
  soltarIdentidad(est, 7, { perdida: true });
  assert.deepEqual(est.previo.get(7), { tipo: 'visitante', id: 'v12', perdida: true });
});

test('a quien se olvidó a mano no se le vuelve a identificar por salir y volver', () => {
  const est = escena();
  est.ident.set(7, { tipo: 'nada' });
  soltarIdentidad(est, 7, { perdida: true });
  assert.deepEqual(est.ident.get(7), { tipo: 'nada' });
});

test('perderse dos veces antes de mostrar la cara no borra quién era', () => {
  const est = escena();
  est.ident.set(7, { tipo: 'persona', id: 'p1' });
  soltarIdentidad(est, 7, { perdida: true });
  est.ident.set(7, { tipo: 'espera', hasta: 0 });
  soltarIdentidad(est, 7, { perdida: true });
  assert.equal(est.previo.get(7)?.id, 'p1');
  assert.equal(est.ident.has(7), false);
});

test('mismaVisita: la cara confirma a la misma persona, no se repite en el historial', () => {
  const previo = { tipo: 'persona', id: 'p1', perdida: true };
  assert.equal(mismaVisita(previo, { tipo: 'persona', id: 'p1' }), true);
  assert.equal(mismaVisita(previo, { tipo: 'persona', id: 'p2' }), false, 'otra persona es otra entrada');
  assert.equal(mismaVisita(previo, { tipo: 'pendiente', id: 'p1' }), false, 'una duda es otra entrada');
  assert.equal(mismaVisita(undefined, { tipo: 'persona', id: 'p1' }), false);
});

test('reiniciar el conteo no reutiliza números de pista (heredarían la identidad)', () => {
  const { tr, id, paso } = conP1();
  tr.reiniciar();
  let pistas = [];
  for (let i = 0; i < 3; i++) pistas = paso([persona(420)]);
  assert.equal(pistas.length, 1);
  assert.notEqual(pistas[0].id, id);
});

// Con las tomas completas se dejaba de mirar: si después el rastreador cambiaba
// de persona en un cruce, el nombre se quedaba en la equivocada.
test('con las tomas completas se sigue comprobando la cara, pero sin aprender', () => {
  const r = n => ({ ultMejora: 1000, tomas: Array(n) });
  assert.equal(tocaMirar(r(3), 2900, 2000, 8), null, 'aún no toca');
  assert.equal(tocaMirar(r(3), 3000, 2000, 8), 'aprender');
  assert.equal(tocaMirar(r(8), 3000, 2000, 8), null, 'completa: se mira con menos frecuencia');
  assert.equal(tocaMirar(r(8), 5000, 2000, 8), 'vigilar');
  assert.equal(tocaMirar({ ultMejora: 1000 }, 3000, 2000, 8), 'aprender');
});
