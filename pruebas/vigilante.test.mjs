// El sistema corre sin ventanas que alguien pueda cerrar, y lo que se cae vuelve solo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

test('vigila los tres programas', () => {
  assert.deepEqual(PARTES.map(p => p.nombre), ['medios', 'servicio', 'panel']);
});

test('APAGAR.cmd cierra lo de su carpeta y no toca lo de otra', { skip: process.platform !== 'win32' }, async () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'mc apagar '));
  const abiertos = [];
  const abre = (carpeta, nombre) => new Promise(ok => {
    fs.mkdirSync(path.join(raiz, carpeta, path.dirname(nombre)), { recursive: true });
    const f = path.join(raiz, carpeta, nombre);
    fs.writeFileSync(f, 'setTimeout(() => {}, 60000); console.log("ya");');
    const p = spawn(process.execPath, [f], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    p.fin = new Promise(r => p.on('exit', () => r(true)));
    abiertos.push(p); p.stdout.once('data', () => ok(p));
  });
  try {
    const mios = await Promise.all(['vigilante.mjs', 'servicio.mjs', 'panel/servir.js'].map(n => abre('hotel (1)', n)));
    const ajeno = await abre('otro', 'servicio.mjs');
    for (const n of ['APAGAR.cmd', 'APAGAR.ps1']) fs.copyFileSync(new URL('../' + n, import.meta.url), path.join(raiz, 'hotel (1)', n));
    execFileSync('cmd.exe', ['/d', '/c', '.\\APAGAR.cmd', 'callado'], { cwd: path.join(raiz, 'hotel (1)'), windowsHide: true, stdio: 'ignore' });
    assert.deepEqual(await Promise.all(mios.map(p => Promise.race([p.fin, new Promise(r => setTimeout(r, 3000, false))]))), [true, true, true]);
    assert.equal(ajeno.exitCode, null, 'el de otra carpeta sigue vivo');
  } finally {
    for (const p of abiertos) p.kill();
    await Promise.all(abiertos.map(p => p.fin));
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});
