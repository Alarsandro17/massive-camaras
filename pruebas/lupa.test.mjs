// La lupa lee la señal alta con ffmpeg y la baja a `fps` con el filtro fps.
//
// Medido con la Tapo C230 (18-dic-2026, 30 s): con las marcas de tiempo de la
// cámara (que saltan hacia atrás) llegaban los 90 fotogramas, pero a tirones:
// 16-24 intervalos de más de 600 ms (hasta 789 ms) y 28-29 de menos de 150 ms.
// La lupa recorta la cabeza con la caja de la señal baja de AHORA sobre ese
// fotograma alto: con 0,8 s de retraso, alguien caminando ya avanzó ~1 m.
// Usando el reloj de llegada: 209-464 ms, sin tirones.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { argsLupa } from '../reconocimiento/lupa.mjs';

const op = { url: 'rtsp://localhost:8554/c230', fps: 3, ancho: 2880, alto: 1620 };

test('la lupa usa el reloj de llegada como marca de tiempo, ANTES de -i', () => {
  const a = argsLupa(op);
  const w = a.indexOf('-use_wallclock_as_timestamps');
  assert.ok(w >= 0, 'falta -use_wallclock_as_timestamps');
  assert.equal(a[w + 1], '1');
  assert.ok(w < a.indexOf('-i'), 'tiene que ir antes de -i (es opción de entrada)');
});

test('la lupa sigue pidiendo RTSP por TCP, con timeout, y escala a la resolución de análisis', () => {
  const a = argsLupa(op);
  assert.equal(a[a.indexOf('-rtsp_transport') + 1], 'tcp');
  assert.equal(a[a.indexOf('-timeout') + 1], '10000000');
  assert.equal(a[a.indexOf('-i') + 1], op.url);
  assert.equal(a[a.indexOf('-vf') + 1], 'fps=3,scale=2880:1620');
  assert.deepEqual(a.slice(-5), ['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
});
