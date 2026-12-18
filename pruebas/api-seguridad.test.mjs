// Unitarias de api-seguridad.mjs: en qué interfaz escucha la API y qué
// orígenes de navegador pueden usarla.
//
// El problema (auditoría Fase 0): la API escuchaba en todas las interfaces,
// sin clave por defecto y con CORS «*». Cualquiera en la misma Wi-Fi, o
// cualquier web abierta en el navegador del aparato, podía leer la dirección
// RTSP con contraseña, ver caras y borrar visitantes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostEscucha, politicaCors, ORIGENES_PANEL } from '../api-seguridad.mjs';

// ------------------------------------------------------------- hostEscucha
test('por defecto la API escucha solo en 127.0.0.1', () => {
  assert.equal(hostEscucha({}), '127.0.0.1');
});

test('se puede pedir otra interfaz de loopback sin clave', () => {
  assert.equal(hostEscucha({ host: '::1' }), '::1');
  assert.equal(hostEscucha({ host: 'localhost' }), 'localhost');
});

test('exponer la API en la red SIN apiKey se rechaza', () => {
  assert.throws(() => hostEscucha({ host: '0.0.0.0' }), /apiKey/);
  assert.throws(() => hostEscucha({ host: '192.168.18.153', apiKey: '' }), /apiKey/);
});

test('exponer la API en la red CON apiKey se permite', () => {
  assert.equal(hostEscucha({ host: '0.0.0.0', apiKey: 'una-clave-larga' }), '0.0.0.0');
});

test('un host que no es texto se rechaza', () => {
  assert.throws(() => hostEscucha({ host: 4000 }), /host/);
});

// ------------------------------------------------------------ politicaCors
test('sin cabecera Origin (curl, otro servidor, <img>) se permite y no añade CORS', () => {
  const p = politicaCors(undefined, {});
  assert.equal(p.permitido, true);
  assert.deepEqual(p.cabeceras, {});
});

test('el panel local está permitido por defecto y se le devuelve SU origen, nunca «*»', () => {
  for (const o of ORIGENES_PANEL) {
    const p = politicaCors(o, {});
    assert.equal(p.permitido, true, o);
    assert.equal(p.cabeceras['Access-Control-Allow-Origin'], o);
    assert.equal(p.cabeceras.Vary, 'Origin');
    assert.match(p.cabeceras['Access-Control-Allow-Methods'], /DELETE/);
    assert.match(p.cabeceras['Access-Control-Allow-Headers'], /X-API-Key/);
  }
});

test('una web cualquiera NO está permitida y no recibe cabeceras CORS', () => {
  for (const o of ['https://evil.example', 'null', 'http://localhost:5174', 'http://192.168.18.20:5173']) {
    const p = politicaCors(o, {});
    assert.equal(p.permitido, false, o);
    assert.deepEqual(p.cabeceras, {}, o);
  }
});

test('origenesPanel en la config sustituye la lista por defecto (sin barra final)', () => {
  const cfg = { origenesPanel: ['https://panel.hotel.pe/'] };
  assert.equal(politicaCors('https://panel.hotel.pe', cfg).permitido, true);
  assert.equal(politicaCors('http://localhost:5173', cfg).permitido, false);
});
