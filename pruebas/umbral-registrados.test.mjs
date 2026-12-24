// Riesgo detectado en la auditoría Fase 0: las personas REGISTRADAS se dan por
// reconocidas con coseno ≥ 0.363 (servicio.config.ejemplo.json → rostros.umbral),
// mientras que los visitantes exigen 0.55. Y se buscan antes que los visitantes.
//
// En este mismo proyecto ya se midió que personas DISTINTAS llegan más alto:
//   - servicio.mjs (comentario de extraFlojas): «una cara borrosa de un
//     desconocido llegó a dar 0,43 contra la de otro».
//   - TAREAS.md: en la tienda, otra persona hasta 0.64; en ChokePoint hasta 0.56.
//
// Estas pruebas describen el comportamiento que queremos. Van como `todo`
// (se ejecutan y se informan, pero no rompen `npm test`) hasta que se decida
// el umbral nuevo con datos de la Tapo C230: cambiar un umbral sin evidencia
// está prohibido por las reglas del proyecto.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { clasificar } from '../reconocimiento/identificaciones.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(fs.readFileSync(path.join(RAIZ, 'servicio.config.ejemplo.json'), 'utf8'));
const UMBRAL = cfg.rostros?.umbral;
const MARGEN = cfg.rostros?.margenDuda ?? 0.08;     // el mismo valor por defecto que servicio.mjs
const PENDIENTE = 'pendiente de decisión: umbral de registrados calibrado con la C230 (Fase 3)';

// Decidido el 24-dic-2026 con datos de la C230: 0.5 (docs/camera-calibration.md).
test('un parecido ya medido entre personas distintas (0.43) no confirma a un registrado', () => {
  assert.notEqual(clasificar(0.43, UMBRAL, MARGEN), 'reconocida');
});

test('el umbral de registrados no es más permisivo que el de visitantes', { todo: PENDIENTE }, () => {
  assert.ok(UMBRAL >= cfg.rostros.umbralVisitante, `registrados ${UMBRAL} < visitantes ${cfg.rostros.umbralVisitante}`);
});

// Lo que sí se cumple hoy y no debe romperse al cambiar el umbral.
test('clasificar: por encima del umbral reconoce, en el margen pregunta, por debajo nada', () => {
  assert.equal(clasificar(UMBRAL + 0.01, UMBRAL, MARGEN), 'reconocida');
  assert.equal(clasificar(UMBRAL - MARGEN / 2, UMBRAL, MARGEN), 'pendiente');
  assert.equal(clasificar(UMBRAL - MARGEN - 0.01, UMBRAL, MARGEN), null);
  assert.equal(clasificar(null, UMBRAL, MARGEN), null);
});
