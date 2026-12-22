// Un lector de vídeo (ffmpeg) que termina tiene que notarse SIEMPRE.
//
// 22-dic-2026, en la instalación real: el ffmpeg principal terminó y el
// servicio estuvo 3,5 min ciego, diciendo «activa» y «se reconecta» cada 10 s.
// En Windows, dos procesos lanzados a la vez desde hilos distintos (la cámara y
// la lupa) pueden heredar las tuberías del otro. Entonces 'close', que espera a
// que nadie tenga la tubería, no llega mientras viva el otro proceso.
//
// Aquí se reproduce sin carreras: el hijo deja un nieto con sus tuberías.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { alTerminar } from '../procesos.mjs';

const espera = ms => new Promise(r => setTimeout(r, ms));
const NIETO = `
  const n = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 20000)'],
    { stdio: ['ignore', 'inherit', 'inherit'], detached: true });
  n.unref(); process.stdout.write(String(n.pid), () => process.exit(7));`;

test('avisa del fin aunque otro proceso conserve sus tuberías', async () => {
  const p = spawn(process.execPath, ['-e', NIETO]);
  let nieto = '', cerrado = false;
  p.stdout.on('data', d => { nieto += d; });
  p.on('close', () => { cerrado = true; });
  try {
    const avisos = [];
    alTerminar(p, codigo => avisos.push({ codigo, cerrado }));
    for (let i = 0; i < 100 && !avisos.length; i++) await espera(50);
    assert.deepEqual(avisos, [{ codigo: 7, cerrado: false }],
      'debe avisar con el nieto todavía agarrado a la tubería');
    await espera(300);
    assert.equal(avisos.length, 1, 'el cierre posterior no puede contar como otra caída');
    assert.ok(p.stdout.destroyed && p.stderr.destroyed, 'las tuberías huérfanas se sueltan');
  } finally { try { process.kill(+nieto); } catch {} }
});

test('avisa una sola vez en un final normal', async () => {
  const codigos = [];
  const p = spawn(process.execPath, ['-e', 'process.exit(3)']);
  p.stdout.resume(); p.stderr.resume();
  alTerminar(p, c => codigos.push(c));
  await new Promise(r => p.on('close', r));
  await espera(50);
  assert.deepEqual(codigos, [3]);
});

test('avisa una sola vez si el programa ni siquiera existe', async () => {
  let veces = 0;
  const p = spawn('no-existe-este-programa.exe', []);
  p.on('error', () => {});
  alTerminar(p, () => veces++);
  await espera(500);
  assert.equal(veces, 1);
});

test('lo último que escribió antes de morir no se pierde', async () => {
  let err = '';
  const p = spawn(process.execPath, ['-e', "process.stderr.write('causa del fallo', () => process.exit(1))"]);
  p.stdout.resume();
  p.stderr.on('data', d => { err += d; });
  await new Promise(r => alTerminar(p, r));
  assert.equal(err, 'causa del fallo');
});

test('la lupa avisa del corte cuando su lector termina', async () => {
  // node no entiende las opciones de ffmpeg y sale enseguida: un lector que muere.
  const { Lupa } = await import('../reconocimiento/lupa.mjs');
  const avisos = [];
  const l = new Lupa({ ffmpeg: process.execPath, url: 'rtsp://127.0.0.1:1/x', ancho: 64, alto: 64, log: t => avisos.push(t) });
  l.iniciar();
  try {
    for (let i = 0; i < 100 && !avisos.length; i++) await espera(50);
    assert.match(avisos[0] || 'sin aviso', /señal alta cortada/);
  } finally { l.detener(); }
});

test('ningún lector que se reintenta solo depende de «close» a secas', async () => {
  const { readFileSync } = await import('node:fs');
  for (const f of ['servicio.mjs', 'reconocimiento/lupa.mjs', 'nube/transmision.mjs']) {
    const t = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    assert.doesNotMatch(t, /\b(ff|p)\.on\('close'/, f);
    assert.match(t, /alTerminar\((ff|p), /, f);
  }
});
