// Prueba del historial de identificaciones y las dudas por confirmar.
//
//   node test-identificaciones.mjs
//
// Trabaja en una carpeta temporal: no toca ni el registro de personas real ni
// el historial real.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Identificaciones, clasificar, publica } from './reconocimiento/identificaciones.mjs';
import { Registro } from './reconocimiento/registro.mjs';

let fallos = 0;
const ok = (c, t, x = '') => { console.log(`  ${c ? 'OK   ' : 'FALLA'} ${t}${x ? '  ' + x : ''}`); if (!c) fallos++; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ident-'));

/** Huella unitaria de 128 dimensiones, como SFace. */
function huella(semilla) {
  const v = new Float32Array(128);
  for (let i = 0; i < 128; i++) v[i] = Math.sin(semilla * 13.7 + i * 0.91);
  const n = Math.hypot(...v);
  return v.map(x => x / n);
}
/** Una huella con un parecido coseno ≈ `s` a `base`. */
function parecida(base, s, semilla = 99) {
  const otra = huella(semilla);
  // Gram-Schmidt: la parte de `otra` perpendicular a `base`.
  let d = 0; for (let i = 0; i < 128; i++) d += otra[i] * base[i];
  const perp = otra.map((x, i) => x - d * base[i]);
  const np = Math.hypot(...perp);
  return base.map((x, i) => s * x + Math.sqrt(1 - s * s) * perp[i] / np);
}

console.log('\nFranjas de similitud (umbral 0,363, margen 0,08)');
ok(clasificar(0.50, 0.363, 0.08) === 'reconocida', '0,50 → reconocida');
ok(clasificar(0.363, 0.363, 0.08) === 'reconocida', 'justo en el umbral → reconocida');
ok(clasificar(0.31, 0.363, 0.08) === 'pendiente', '0,31 → por confirmar');
ok(clasificar(0.283, 0.363, 0.08) === 'pendiente', 'en el borde inferior del margen → por confirmar');
ok(clasificar(0.25, 0.363, 0.08) === null, '0,25 → no es nadie (no se pregunta)');
ok(clasificar(undefined, 0.363, 0.08) === null, 'sin comparación → nada');

console.log('\nHistorial');
const hist = new Identificaciones(path.join(dir, 'ident.json'));
const h1 = huella(1);
const a = hist.agregar({ camara: 'panda', nombreCamara: 'Sala', pista: 3, estado: 'pendiente',
  candidato: { id: 'ana', nombre: 'Ana' }, similitud: 0.31, umbral: 0.363, huella: h1,
  captura: 'panda-x.jpg', clip: 'panda-x.mp4' });
const b = hist.agregar({ camara: 'panda', estado: 'reconocida', candidato: { id: 'ana', nombre: 'Ana' },
  similitud: 0.52, umbral: 0.363, huella: h1 });
ok(!('huella' in a) && !('huella' in b), 'lo que ve el panel nunca lleva la huella');
ok(hist.obtener(a.id).huella?.length === 128, 'la pendiente guarda su huella (hace falta para confirmar)');
ok(hist.obtener(b.id).huella === null, 'una reconocida no guarda huella: no hace falta');
ok(hist.pendientes === 1, 'cuenta una pendiente');
ok(hist.listar({ estado: 'pendiente' }).length === 1 && hist.listar().length === 2, 'filtra por estado');
ok(hist.listar()[0].id === b.id, 'lo más reciente primero');
ok(a.captura === 'panda-x.jpg' && a.clip === 'panda-x.mp4', 'enlaza la foto del cruce y el clip');

const reabierto = new Identificaciones(path.join(dir, 'ident.json'));
ok(reabierto.pendientes === 1 && reabierto.obtener(a.id).huella?.length === 128, 'sobrevive a un reinicio');

console.log('\nConfirmar: la cara pasa al registro como una toma más');
const reg = new Registro(path.join(dir, 'personas.json'));
const base = huella(7);
reg.alta('ana', 'Ana', base);
// Una cara de Ana en mala luz: se parece 0,31, por debajo del umbral.
const mala = parecida(base, 0.31);
const antes = reg.identificar(mala, 0.363);
ok(antes === null, 'antes de confirmar, esa cara no se reconoce sola');
ok(Math.abs(reg.candidato(mala).similitud - 0.31) < 0.01, 'pero el candidato es Ana con ~0,31', String(reg.candidato(mala).similitud));
const it = hist.agregar({ camara: 'panda', estado: 'pendiente', candidato: { id: 'ana', nombre: 'Ana' },
  similitud: 0.31, umbral: 0.363, huella: mala });
// Lo mismo que hace la ruta POST /api/v1/identificaciones/:id {accion:'confirmar'}
const p = reg.persona('ana');
const toma = reg.alta(p.id, p.nombre, Float32Array.from(hist.obtener(it.id).huella));
const r = hist.resolver(it.id, 'confirmada', p);
ok(toma.tomas === 2, 'Ana pasa a tener 2 tomas');
ok(r.estado === 'confirmada' && r.asignada?.id === 'ana', 'queda confirmada y asignada');
ok(hist.obtener(it.id).huella === null, 'la huella sale del historial (ya está en el registro)');
const despues = reg.identificar(parecida(base, 0.31, 99), 0.363);
ok(despues?.id === 'ana', 'esa misma cara ahora se reconoce sola', String(despues?.similitud));
let error = '';
try { hist.resolver(it.id, 'rechazada'); } catch (e) { error = e.message; }
ok(/ya se resolvió/.test(error), 'no se puede resolver dos veces');

console.log('\nRechazar: se descarta la huella');
const z = hist.agregar({ camara: 'panda', estado: 'pendiente', candidato: { id: 'ana', nombre: 'Ana' },
  similitud: 0.29, umbral: 0.363, huella: huella(5) });
const rz = hist.resolver(z.id, 'rechazada');
ok(rz.estado === 'rechazada' && hist.obtener(z.id).huella === null, 'queda rechazada y sin huella');
ok(reg.persona('ana').tomas === 2, 'rechazar no toca el registro');

console.log('\nPoda');
const viejo = new Identificaciones(path.join(dir, 'viejo.json'), { maximo: 3, dias: 7 });
for (let k = 0; k < 5; k++) viejo.agregar({ camara: 'x', estado: 'reconocida', candidato: { id: 'a', nombre: 'A' }, similitud: 0.5, umbral: 0.363 });
ok(viejo.listar({ n: 99 }).length === 3, 'se queda con las últimas `maximo`');
viejo.agregar({ ts: new Date(Date.now() - 9 * 86400000).toISOString(), camara: 'x', estado: 'pendiente',
  candidato: { id: 'a', nombre: 'A' }, similitud: 0.3, umbral: 0.363, huella: huella(3) });
ok(viejo.pendientes === 0, 'una duda de hace 9 días se borra, con su huella');

fs.rmSync(dir, { recursive: true, force: true });
console.log(fallos ? `\n${fallos} comprobación(es) fallaron.\n` : '\nTodo bien.\n');
process.exit(fallos ? 1 : 0);
