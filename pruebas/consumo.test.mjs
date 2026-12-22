// El detector de caras corre un par de veces por segundo, todo el día. Entre una
// pasada y otra tiene que soltar el procesador: si no, el resto del servicio se
// queda sin turno, deja de leer el vídeo y MediaMTX lo desconecta.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Rostros } from '../reconocimiento/rostros.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('buscar caras 4 veces por segundo ocupa menos de un núcleo', async () => {
  const r = await new Rostros({ dir: path.join(RAIZ, 'modelos') }).cargar();
  const foto = new Uint8Array(640 * 640 * 3).map((_, i) => i * 7919 % 255);
  for (let i = 0; i < 3; i++) await r.detectar(foto);       // calentar
  const cpu = process.cpuUsage(), t = Date.now();
  for (let i = 0; i < 10; i++) { await r.detectar(foto); await new Promise(ok => setTimeout(ok, 230)); }
  const { user, system } = process.cpuUsage(cpu);
  const nucleos = (user + system) / 1000 / (Date.now() - t);
  assert.ok(nucleos < 1, `ocupa ${nucleos.toFixed(1)} núcleos`);
});
