// Las pruebas que ya existían (test-*.mjs en la raíz), ejecutadas desde el
// runner de Node sin reescribirlas: cada una es un script que imprime sus
// comprobaciones y termina con código 0 si todo pasó. Aquí solo se exige ese 0.
//
// Las que necesitan binarios que no van en git (ffmpeg.exe, mediamtx.exe; los
// trae INSTALAR.ps1) se marcan como OMITIDAS con el motivo, no como aprobadas.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hay = f => fs.existsSync(path.join(RAIZ, f));

const HEREDADAS = [
  { archivo: 'test-apariencia.mjs' },
  { archivo: 'test-deteccion.mjs' },
  { archivo: 'test-identificaciones.mjs' },
  { archivo: 'test-linea.mjs' },
  { archivo: 'test-quietos.mjs' },
  { archivo: 'test-reid.mjs' },
  { archivo: 'test-capturas.mjs', necesita: ['ffmpeg.exe'] },
  { archivo: 'test-clips.mjs', necesita: ['ffmpeg.exe'] },
  { archivo: 'test-entrada-rtmp.mjs', necesita: ['ffmpeg.exe', 'mediamtx.exe'] },
];

for (const { archivo, necesita = [] } of HEREDADAS) {
  const faltan = necesita.filter(f => !hay(f));
  const skip = faltan.length ? `falta ${faltan.join(' y ')} (ejecuta INSTALAR.ps1)` : false;
  test(`heredada: ${archivo}`, { skip, timeout: 180_000 }, () => {
    const r = spawnSync(process.execPath, [archivo], { cwd: RAIZ, encoding: 'utf8', timeout: 170_000 });
    const salida = `${r.stdout}\n${r.stderr}`.trim().split('\n').slice(-15).join('\n');
    assert.equal(r.status, 0, `${archivo} terminó con código ${r.status}:\n${salida}`);
  });
}
