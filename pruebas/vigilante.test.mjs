// El sistema corre sin ventanas que alguien pueda cerrar, y lo que se cae vuelve solo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { mantener, PARTES } from '../vigilante.mjs';

function escenario() {
  const x = { t: 0, procesos: [], esperas: [], lineas: [] };
  x.v = mantener({
    nombre: 'servicio', log: (...a) => x.lineas.push(a.join(' ')), ahora: () => x.t,
    lanzar: () => { const p = new EventEmitter(); p.kill = () => { p.matado = true; }; x.procesos.push(p); return p; },
    espera: (f, ms) => { x.esperas.push(ms); x.sigue = f; return 0; },
  });
  return x;
}

test('si un programa se cae, vuelve a arrancar con espera creciente', () => {
  const x = escenario();
  for (let i = 0; i < 7; i++) { x.procesos.at(-1).emit('exit', 1); x.sigue(); }
  assert.equal(x.procesos.length, 8);
  assert.deepEqual(x.esperas, [2000, 4000, 8000, 16000, 32000, 60000, 60000]);
  assert.match(x.lineas[0], /servicio/);
});

test('tras un buen rato funcionando, la espera vuelve a ser corta', () => {
  const x = escenario();
  for (let i = 0; i < 4; i++) { x.procesos.at(-1).emit('exit', 1); x.sigue(); }
  x.t += 120000; x.procesos.at(-1).emit('exit', 1);
  assert.equal(x.esperas.at(-1), 2000);
});

test('un programa que no se puede abrir avisa una vez, aunque dé error y salida', () => {
  const x = escenario();
  x.procesos[0].emit('error', new Error('ENOENT')); x.procesos[0].emit('exit', -1);
  assert.equal(x.esperas.length, 1);
});

test('al apagar se cierra y no vuelve', () => {
  const x = escenario();
  x.v.parar(); x.procesos[0].emit('exit', 0);
  assert.ok(x.procesos[0].matado);
  assert.equal(x.esperas.length, 0);
});

test('con un proceso de verdad: muere y lo sustituye otro', async () => {
  const pids = [];
  const v = mantener({
    nombre: 'x', log() {}, espera: f => setTimeout(f, 20),
    lanzar: () => { const p = spawn(process.execPath, ['-e', 'setTimeout(()=>{},9000)'], { windowsHide: true, stdio: 'ignore' }); pids.push(p.pid); return p; },
  });
  process.kill(pids[0]);
  for (let i = 0; i < 100 && pids.length < 2; i++) await new Promise(r => setTimeout(r, 50));
  v.parar();
  assert.equal(pids.length, 2);
  assert.notEqual(pids[0], pids[1]);
});

test('vigila los tres programas, y arrancar cierra antes lo anterior', () => {
  assert.deepEqual(PARTES.map(p => p.nombre), ['medios', 'servicio', 'panel']);
  const leer = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  assert.match(leer('ARRANCAR-TODO.cmd'), /call .*APAGAR\.cmd/);
  const apagar = leer('APAGAR.cmd');
  assert.ok(apagar.indexOf('vigilante') < apagar.indexOf('mediamtx,ffmpeg'), 'primero el vigilante, o volvería a abrir el resto');
});
