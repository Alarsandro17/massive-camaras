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

// La forma corta de una carpeta (C:\\Users\\RUNNER~1), si Windows la tiene. En GitHub la
// temporal viene así: APAGAR no reconocía los programas y no cerraba ninguno.
const rutaCorta = d => execFileSync('cmd.exe', ['/d', '/c', `for %I in ("${d}") do @echo %~sI`],
  { windowsVerbatimArguments: true, windowsHide: true, encoding: 'utf8' }).trim();

for (const [caso, forma] of [['', d => d], [', aunque se abriera con la ruta corta de Windows', rutaCorta]])
test(`APAGAR.cmd cierra lo de su carpeta y no toca lo de otra${caso}`, { skip: process.platform !== 'win32' }, async () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'mc apagar '));
  const visto = forma(raiz);
  const abiertos = [];
  const abre = (carpeta, nombre, suelto) => new Promise(ok => {
    fs.mkdirSync(path.join(raiz, carpeta, path.dirname(nombre)), { recursive: true });
    const f = path.join(raiz, carpeta, nombre);
    fs.writeFileSync(f, 'setTimeout(() => {}, 60000); console.log("ya");');
    const p = spawn(process.execPath, [suelto ? nombre : path.join(visto, carpeta, nombre)], { cwd: path.join(raiz, carpeta), windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    p.fin = new Promise(r => p.on('exit', () => r(true)));
    abiertos.push(p); p.stdout.once('data', () => ok(p));
  });
  try {
    const mios = await Promise.all(['vigilante.mjs', 'servicio.mjs', 'panel/servir.js'].map(n => abre('hotel (1)', n)));
    const ajeno = await abre('otro', 'servicio.mjs');
    const suelto = await abre('otro', 'servicio.mjs', true);   // `node servicio.mjs`, sin ruta
    for (const n of ['APAGAR.cmd', 'APAGAR.ps1']) fs.copyFileSync(new URL('../' + n, import.meta.url), path.join(raiz, 'hotel (1)', n));
    execFileSync('cmd.exe', ['/d', '/c', '.\\APAGAR.cmd', 'callado'], { cwd: path.join(raiz, 'hotel (1)'), windowsHide: true, stdio: 'ignore' });
    assert.deepEqual(await Promise.all(mios.map(p => Promise.race([p.fin, new Promise(r => setTimeout(r, 3000, false))]))), [true, true, true]);
    assert.deepEqual([ajeno, suelto].map(p => p.exitCode ?? p.signalCode), [null, null], 'los de otra carpeta siguen vivos');
  } finally {
    for (const p of abiertos) p.kill();
    await Promise.all(abiertos.map(p => p.fin));
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});
