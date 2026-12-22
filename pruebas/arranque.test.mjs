// Arranque automático: qué tarea de Windows se crearía. Con -Simular no toca nada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('la tarea abre ESTA carpeta al iniciar sesión, también con batería', { skip: process.platform !== 'win32' }, () => {
  const t = JSON.parse(execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
    path.join(RAIZ, 'ARRANQUE-AUTOMATICO.ps1'), '-Simular'], { encoding: 'utf8' }));
  assert.equal(t.nombre, 'MASSIVE CAMARAS');
  assert.match(t.argumentos, /ARRANCAR-TODO\.cmd/);
  assert.match(t.argumentos, / auto\b/);
  assert.equal(path.resolve(t.carpeta).toLowerCase(), RAIZ.toLowerCase());
  assert.match(t.disparador, /Logon/);
  assert.ok(t.usuario, 'solo para el usuario que lo activa');
  assert.equal(t.nivel, 'Limited');
  assert.equal(t.noArrancaConBateria, false);
  assert.equal(t.seParaConBateria, false);
  assert.equal(t.limite, 'PT0S');                 // sin límite: por defecto lo cierra a los 3 días
  assert.ok(t.prioridad >= 4 && t.prioridad <= 6, 'prioridad normal; la de fábrica (7) es baja');
});
