// Comprobación mínima de sintaxis de todos los módulos (sin instalar un linter):
// `node --check` sobre cada .mjs/.js del proyecto. Atrapa un archivo roto antes
// de arrancar el servicio en el hotel.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FUERA = new Set(['node_modules', '.git', 'grabaciones', 'capturas', 'clips', 'caras', 'cuerpos', 'respaldos', 'banco']);

function archivos(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!FUERA.has(e.name)) out.push(...archivos(path.join(dir, e.name))); }
    else if (/\.(mjs|js)$/.test(e.name)) out.push(path.join(dir, e.name));
  }
  return out;
}

test('todos los módulos pasan node --check', () => {
  const rotos = [];
  for (const f of archivos(RAIZ)) {
    const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
    if (r.status !== 0) rotos.push(`${path.relative(RAIZ, f)}: ${r.stderr.trim().split('\n').slice(0, 4).join(' | ')}`);
  }
  assert.deepEqual(rotos, []);
});
