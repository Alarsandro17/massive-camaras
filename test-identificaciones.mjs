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
import { Visitantes } from './reconocimiento/visitantes.mjs';

let fallos = 0;
const ok = (c, t, x = '') => { console.log(`  ${c ? 'OK   ' : 'FALLA'} ${t}${x ? '  ' + x : ''}`); if (!c) fallos++; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ident-'));

/** Huella unitaria de 128 dimensiones, como SFace. */
function huella(semilla) {
  // Pseudoaleatoria (mulberry32) y reproducible. Con senos de semillas cercanas
  // dos «caras distintas» salían parecidas entre sí, cosa que no pasa con
  // huellas reales: dos al azar de 128 dimensiones casi no se parecen.
  let a = semilla * 2654435761 >>> 0;
  const azar = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a; t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296 - 0.5;
  };
  const v = new Float32Array(128);
  for (let i = 0; i < 128; i++) v[i] = azar();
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

console.log('\nVisitantes: personas sin nombre');
{
  const vis = new Visitantes(path.join(dir, 'vis.json'));
  const cara = huella(21);
  const v1 = vis.nuevo(cara, { camara: 'panda', captura: 'a.jpg' });
  ok(v1.id === 'v1' && v1.alias === 'Visitante 1' && v1.veces === 1, 'la primera cara nueva es Visitante 1');
  ok(!('huellas' in v1) && v1.tomas === 1, 'lo público no lleva las huellas');

  // La misma persona otra vez, con otra luz (parecido 0,6).
  const otraVez = parecida(cara, 0.6, 5);
  const b = vis.buscar(otraVez, 0.363);
  ok(b?.visitante.id === 'v1', 'si vuelve, se la reconoce como Visitante 1', String(b?.similitud));
  const pronto = vis.visto('v1', otraVez, 0.95, {});   // casi idéntica: no añade huella
  ok(pronto.veces === 1, 'si el rastreador la pierde un instante y la recupera, NO es otra visita');
  const v1b = vis.visto('v1', otraVez, b.similitud, { captura: 'b.jpg', ts: new Date(Date.now() + 10 * 60000).toISOString() });
  ok(v1b.veces === 2 && v1b.captura === 'b.jpg', 'si vuelve 10 minutos después, sí cuenta como otra visita');
  ok(v1b.tomas === 2, 'una toma distinta (0,6) se añade: ayuda a reconocerla mejor');
  vis.visto('v1', parecida(cara, 0.95, 6), 0.95);
  ok(vis.obtener('v1').huellas.length === 2, 'una casi idéntica (0,95) no se añade: no aporta');
  const dudosa = vis.visto('v1', parecida(cara, 0.6, 9), 0.6, { captura: 'escena.jpg', clip: 'c.mp4', aprender: false,
    ts: new Date(Date.now() + 30 * 60000).toISOString() });
  ok(dudosa.veces === 3 && dudosa.captura === 'b.jpg' && !dudosa.clip,
     'una coincidencia dudosa cuenta la visita, pero no cambia la foto ni el clip de la ficha', `${dudosa.captura}`);

  ok(vis.buscar(huella(77), 0.363) === null, 'una cara distinta no se confunde con Visitante 1');
  const v2 = vis.nuevo(huella(77));
  ok(v2.alias === 'Visitante 2', 'la siguiente persona nueva es Visitante 2');

  const re = new Visitantes(path.join(dir, 'vis.json'));
  ok(re.tamano === 2 && re.obtener('v1').veces === 3 && re.obtener('v1').captura === 'b.jpg' &&
     re.buscar(otraVez, 0.363)?.visitante.id === 'v1', 'sobrevive a un reinicio y sigue reconociendo');
  ok(re.nuevo(huella(90)).alias === 'Visitante 3', 'la numeración continúa tras reiniciar (no reutiliza números)');

  // Guardar el rostro: las huellas pasan al registro y la persona se reconoce por su nombre.
  const reg2 = new Registro(path.join(dir, 'personas2.json'));
  let p;
  for (const h of re.obtener('v1').huellas) p = reg2.alta('carlos', 'Carlos', h);
  re.olvidar('v1');
  ok(p.tomas === 2, 'guardar pasa todas sus huellas como tomas', String(p.tomas));
  ok(reg2.identificar(parecida(cara, 0.6, 8), 0.363)?.nombre === 'Carlos', 'desde entonces se le reconoce por su nombre');
  ok(re.obtener('v1') === null, 'y deja de ser visitante');

  const viejo = new Visitantes(path.join(dir, 'vis-viejo.json'), { dias: 14 });
  viejo.nuevo(huella(3), { ts: new Date(Date.now() - 20 * 86400000).toISOString() });
  ok(new Visitantes(path.join(dir, 'vis-viejo.json'), { dias: 14 }).tamano === 0, 'se olvida a quien no vuelve en 14 días');
}

{
  // Una entrada por visita: 4 reencuentros en 2 minutos y otra visita 20 min después.
  const hc = new Identificaciones(path.join(dir, "comp.json"));
  const t0 = Date.now() - 3600000;
  for (const min of [0, 0.5, 1, 2, 22]) hc.agregar({ ts: new Date(t0 + min * 60000).toISOString(), camara: "x",
    estado: "visitante", candidato: { id: "v1", nombre: "Visitante 1" }, similitud: 0.5, umbral: 0.363 });
  hc.agregar({ ts: new Date(t0 + 60000).toISOString(), camara: "x", estado: "reconocida",
    candidato: { id: "ana", nombre: "Ana" }, similitud: 0.5, umbral: 0.363 });
  const quitadas = hc.compactar(300);
  ok(quitadas === 3 && hc.listar({ estado: "visitante" }).length === 2, "compactar deja una entrada por visita", `quitadas=${quitadas}`);
  ok(hc.listar({ estado: "reconocida" }).length === 1, "compactar no toca lo que no es de visitantes");
  ok(hc.ultimaDe("v1")?.ts === new Date(t0 + 22 * 60000).toISOString(), "ultimaDe da la más reciente");
}

console.log('\nReaparece: misma ropa, mismo sitio, segundos después');
{
  const vr = new Visitantes(path.join(dir, 'reap.json'));
  const roja = { sup: [0.9, 0.1, 0, 0], inf: [0, 0, 1, 0] }, azul = { sup: [0, 0, 0.1, 0.9], inf: [1, 0, 0, 0] };
  const ts = new Date().toISOString();
  const a = vr.nuevo(huella(500), { ts, ropa: roja, caraTam: 80 });
  const b = vr.nuevo(huella(501), { ts, ropa: azul, caraTam: 80 });
  const dia = new Date().toLocaleDateString('sv-SE');
  // Cara de perfil (no se parece) pero misma ropa: es a.
  let r = vr.reaparecido([{ id: a.id }, { id: b.id }], roja, dia, huella(502), false);
  ok(r?.visitante.id === a.id, 'cara floja + misma ropa → el que se fue', `ropa=${r?.ropa}`);
  // Otra ropa: no es nadie.
  ok(!vr.reaparecido([{ id: a.id }], azul, dia, huella(502), false), 'otra ropa → visitante nuevo');
  // Dos caras buenas que no se parecen nada: manda la cara.
  const opuesta = huella(500).map(x => -x);
  ok(!vr.reaparecido([{ id: a.id }], roja, dia, opuesta, true), 'caras buenas opuestas → no se une aunque vista igual');
  // Vistos a la vez: nunca se sugieren como repetidos.
  const c = vr.nuevo(huella(503), { ts, ropa: roja, caraTam: 80 });
  ok(vr.listar(10).find(x => x.id === c.id)?.repetido?.id === a.id, 'misma ropa y misma hora → se pregunta en el panel');
  vr.juntos([a.id, c.id]);
  ok(vr.separados(vr.obtener(a.id), vr.obtener(c.id)), 'vistos a la vez → separados');
  ok(!vr.listar(10).find(x => x.id === c.id)?.repetido, 'separados → ya no se pregunta');
  ok(!vr.buscar(huella(500), 0.5, c.id), 'separados → la corrección automática no los une');
  // Al unir, «juntos» pasa al que queda.
  vr.unir(c.id, b.id);
  ok(vr.separados(vr.obtener(a.id), vr.obtener(b.id)), 'unir conserva quién estuvo junto a quién');
}

fs.rmSync(dir, { recursive: true, force: true });
console.log(fallos ? `\n${fallos} comprobación(es) fallaron.\n` : '\nTodo bien.\n');
process.exit(fallos ? 1 : 0);
