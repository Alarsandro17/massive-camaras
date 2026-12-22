// El registro del servicio en disco: lo que queda cuando la ventana ya no está.
//
// 22-dic-2026: el servicio se apagó dos veces (una por una pantalla azul) y no
// quedó ni una línea de lo que estaba haciendo: solo salía en su ventana negra.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RegistroDisco } from '../registro-disco.mjs';

const carpeta = t => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-reg-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return path.join(d, 'registros');
};
const leer = (d, f) => fs.readFileSync(path.join(d, f), 'utf8');

test('cada línea queda en el archivo del día, con fecha y hora local', t => {
  const d = carpeta(t);
  const r = new RegistroDisco({ carpeta: d, ahora: () => new Date(2026, 11, 22, 23, 5, 7) });
  r.linea('cámara c230', 'arrancada');
  assert.equal(leer(d, 'servicio-2026-12-22.log'), '2026-12-22 23:05:07 cámara c230 arrancada\n');
});

test('al pasar la medianoche empieza otro archivo', t => {
  const d = carpeta(t);
  let h = new Date(2026, 11, 22, 23, 59, 59);
  const r = new RegistroDisco({ carpeta: d, ahora: () => h });
  r.linea('uno'); h = new Date(2026, 11, 23, 0, 0, 1); r.linea('dos');
  assert.deepEqual(fs.readdirSync(d).sort(), ['servicio-2026-12-22.log', 'servicio-2026-12-23.log']);
});

test('las claves de las URL no llegan al disco', t => {
  const d = carpeta(t);
  const r = new RegistroDisco({ carpeta: d, ahora: () => new Date(2026, 11, 22) });
  r.linea('ffmpeg: rtsp://camara01:S3cr3t@o!@192.168.1.5:554/stream1 falló', new Error('rtmp://x/y?key=OTRA123&a=1'));
  const s = leer(d, 'servicio-2026-12-22.log');
  assert.doesNotMatch(s, /S3cr3t|o!@|OTRA123/);
  assert.match(s, /192\.168\.1\.5:554\/stream1 falló/);
});

test('borra solo SUS archivos de más de N días', t => {
  const d = carpeta(t);
  fs.mkdirSync(d, { recursive: true });
  for (const f of ['servicio-2026-12-01.log', 'servicio-2026-12-20.log', 'notas.txt', 'servicio-viejo.log']) fs.writeFileSync(path.join(d, f), 'x');
  new RegistroDisco({ carpeta: d, dias: 14, ahora: () => new Date(2026, 11, 22) }).linea('hola');
  assert.deepEqual(fs.readdirSync(d).sort(),
    ['notas.txt', 'servicio-2026-12-20.log', 'servicio-2026-12-22.log', 'servicio-viejo.log']);
});

test('un día con demasiadas líneas no llena el disco, y lo dice', t => {
  const d = carpeta(t);
  const op = { carpeta: d, maxBytes: 1000, ahora: () => new Date(2026, 11, 22) };
  const r = new RegistroDisco(op);
  for (let i = 0; i < 200; i++) r.linea('relleno', i);
  new RegistroDisco(op).linea('tras reiniciar');            // el tope cuenta lo ya escrito
  const s = leer(d, 'servicio-2026-12-22.log');
  assert.ok(s.length < 1200, `${s.length} bytes`);
  assert.equal(s.match(/tope/g).length, 1);
});

test('si no se puede escribir, el servicio sigue', t => {
  const d = carpeta(t);
  fs.writeFileSync(d, 'esto es un archivo, no una carpeta');
  assert.doesNotThrow(() => new RegistroDisco({ carpeta: d }).linea('hola'));
});

test('lo que se escribe en la consola va también al disco', t => {
  const d = carpeta(t);
  const vistas = [];
  const consola = { log: (...a) => vistas.push(a), warn() {}, error: (...a) => vistas.push(a) };
  new RegistroDisco({ carpeta: d, ahora: () => new Date(2026, 11, 22) }).engancharA(consola);
  consola.log('12:00:01', 'hola'); consola.error('mal');
  assert.deepEqual(vistas, [['12:00:01', 'hola'], ['mal']]);
  assert.match(leer(d, 'servicio-2026-12-22.log'), /hola\n.*mal\n/);
});
