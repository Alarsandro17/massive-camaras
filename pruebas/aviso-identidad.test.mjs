// Reconocer a alguien se avisa (nube, webhooks, panel) aunque no cruce la línea
// de conteo: el sistema del hotel necesita saber a quién se vio y dónde.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { avisoIdentidad } from '../reconocimiento/identificaciones.mjs';
import { Nube } from '../nube/nube.mjs';

const c = { id: 'c230', nombre: 'Tapo C230' };
const persona = { tipo: 'persona', id: 'p1', nombre: 'Ana', similitud: 0.68, h0: new Float32Array(128), tomas: [new Float32Array(128)] };
const de = (r, o = {}) => avisoIdentidad({ camara: c, pista: 7, r, itemId: 'abc', mismaVisita: false, ...o });

test('una persona reconocida genera un aviso con quién, dónde y parecido', () => {
  assert.deepEqual(de(persona), {
    tipo: 'persona_reconocida', camara: 'c230', nombre: 'Tapo C230', pista: 7,
    persona: 'p1', personaNombre: 'Ana', similitud: 0.68, datos: { identificacion: 'abc' },
  });
});

test('la misma visita no se avisa dos veces', () => {
  assert.equal(de(persona, { mismaVisita: true }), null);
  assert.equal(de({ ...persona, tipo: 'pendiente' }, { mismaVisita: true }), null);
});

test('una duda se avisa como duda, nunca como reconocida', () => {
  assert.equal(de({ ...persona, tipo: 'pendiente', similitud: 0.33 }).tipo, 'identidad_dudosa');
});

test('un visitante sin registrar no se avisa', () => {
  assert.equal(de({ tipo: 'visitante', id: 'v3', nombre: 'Visitante 3', similitud: 0.7 }), null);
});

test('a Supabase llega el nombre y la hora, nunca la huella', async () => {
  const filas = [];
  const s = http.createServer((q, r) => { let t = ''; q.on('data', d => t += d).on('end', () => { filas.push(...JSON.parse(t)); r.writeHead(201).end(); }); });
  await new Promise(ok => s.listen(0, '127.0.0.1', ok));
  try {
    const nube = new Nube({ url: `http://127.0.0.1:${s.address().port}`, serviceKey: 'x', hotelId: 'hotel-a' });
    nube.evento({ ...de(persona), ts: '2026-12-22T22:23:38.872Z' });
    for (let i = 0; i < 50 && !filas.length; i++) await new Promise(r => setTimeout(r, 20));
    assert.equal(filas.length, 1);
    const f = filas[0];
    assert.deepEqual([f.hotel_id, f.camara_id, f.tipo, f.persona, f.persona_nombre, f.similitud, f.ts, f.sentido],
      ['hotel-a', 'c230', 'persona_reconocida', 'p1', 'Ana', 0.68, '2026-12-22T22:23:38.872Z', null]);
    assert.doesNotMatch(JSON.stringify(f), /h0|tomas|huella/);
  } finally { s.closeAllConnections(); s.close(); }
});
