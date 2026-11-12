// Prueba del filtro de objetos quietos.
//
//   node test-quietos.mjs
//
// El problema real: el detector de personas puntúa entre 0,2 y 0,5 cosas con
// silueta de cuerpo (un montón de ropa, una mochila) y de vez en cuando roza el
// umbral, así que el rastreador abre una pista que dura para siempre y el panel
// la dibuja como si fuera alguien.
//
// Lo que hay que demostrar son DOS cosas, y la segunda es la que se rompe con
// facilidad: que el objeto se descarte, y que una persona quieta NO se descarte.
// Un filtro que quita la ropa pero también al que trabaja sentado es peor que
// no tener filtro.

import { Tracker, suprimirDuplicados } from './tracker.mjs';

let fallos = 0;
const ok = (c, t, x = '') => { console.log(`  ${c ? 'OK   ' : 'FALLA'} ${t}${x ? '  ' + x : ''}`); if (!c) fallos++; };

const FPS = 5, DT = 1 / FPS, UMBRAL = 0.5;

/** Un trozo de escena: cada fotograma da una detección con `score(f)` en la caja `caja(f)`. */
function simular({ segundos, score, caja, op = {} }) {
  const t = new Tracker({ alto: UMBRAL, bajo: 0.2, iouMin: 0.15, segPerdido: 2, ...op });
  const n = Math.round(segundos * FPS);
  const log = [];
  for (let f = 0; f < n; f++) {
    const pistas = t.actualizar([{ score: score(f), caja: caja(f) }], DT);
    // Lo mismo que hace servicio.mjs para decidir qué es «persona».
    const firmes = pistas.filter(p => p.score >= UMBRAL && !p.objeto);
    log.push({ pistas: pistas.length, firmes: firmes.length, objetos: pistas.filter(p => p.objeto).length });
  }
  return { t, log, ultimo: log[log.length - 1] };
}

// Temblor de la caja: el detector nunca da exactamente los mismos píxeles.
const tiembla = (f, a = 2) => Math.sin(f * 1.7) * a;

console.log('\nUna bolsa o ropa en el piso (quieta, confianza baja y fluctuante)');
{
  // Arranca en 0,55 —por eso se abre la pista— y el resto del tiempo duda.
  const ciclo = [0.55, 0.35, 0.42, 0.3, 0.48, 0.28, 0.4, 0.33];
  const r = simular({
    segundos: 10,
    score: f => ciclo[f % ciclo.length],
    caja: f => ({ x: 400 + tiembla(f), y: 300 + tiembla(f + 3), w: 70, h: 60 }),
  });
  ok(r.ultimo.pistas === 1, 'el rastreador sí abre la pista (así es hoy)', `pistas=${r.ultimo.pistas}`);
  ok(r.ultimo.objetos === 1, 'se marca como objeto');
  ok(r.ultimo.firmes === 0, 'no cuenta como persona');
  ok(r.t.objetos === 1, 'el contador de objetos lo refleja', `objetos=${r.t.objetos}`);
  ok(r.log[Math.round(1.5 * FPS)].objetos === 0, 'no se juzga sin historia: en el primer segundo y medio todavía no es objeto');
  // Y sin el filtro, el comportamiento anterior: esa pista seguiría contando cuando roza el umbral.
  const sin = simular({
    segundos: 10, op: { filtroQuietos: false },
    score: f => ciclo[f % ciclo.length],
    caja: f => ({ x: 400 + tiembla(f), y: 300 + tiembla(f + 3), w: 70, h: 60 }),
  });
  ok(sin.ultimo.objetos === 0, 'con filtroQuietos:false no se marca nada (se puede apagar)');
}

console.log('\nUna persona que camina (se mueve, confianza media)');
{
  const r = simular({
    segundos: 8,
    score: () => 0.6,
    caja: f => ({ x: 50 + f * 10, y: 200, w: 60, h: 160 }),
  });
  ok(r.ultimo.objetos === 0, 'no es objeto');
  ok(r.ultimo.firmes === 1, 'cuenta como persona');
}

console.log('\nUna persona sentada frente a la pantalla (quieta, confianza alta)');
{
  const r = simular({
    segundos: 20,
    score: f => 0.78 + Math.sin(f) * 0.06,
    caja: f => ({ x: 300 + tiembla(f, 3), y: 180 + tiembla(f + 2, 3), w: 120, h: 170 }),
  });
  ok(r.ultimo.objetos === 0, 'NO es objeto aunque no se mueva');
  ok(r.ultimo.firmes === 1, 'sigue contando como persona', `firmes=${r.ultimo.firmes}`);
}

console.log('\nUna persona parada con confianza media-alta (0,68) esperando en la puerta');
{
  const r = simular({
    segundos: 20,
    score: f => 0.68 + Math.sin(f * 2) * 0.05,
    caja: f => ({ x: 500 + tiembla(f), y: 150, w: 90, h: 200 }),
  });
  ok(r.ultimo.objetos === 0 && r.ultimo.firmes === 1, 'tampoco se descarta');
}

console.log('\nUn objeto que alguien recoge y se lleva (empieza quieto y luego se mueve)');
{
  const ciclo = [0.55, 0.35, 0.42, 0.3];
  const r = simular({
    segundos: 14,
    score: f => ciclo[f % ciclo.length],
    // 8 s quieto, después se desplaza: la pista sigue siendo la misma.
    caja: f => f < 8 * FPS
      ? { x: 400 + tiembla(f), y: 300, w: 70, h: 60 }
      : { x: 400 + (f - 8 * FPS) * 25, y: 300, w: 70, h: 60 },
  });
  const antes = r.log[7 * FPS];
  ok(antes.objetos === 1, 'mientras está quieto es objeto');
  ok(r.ultimo.objetos === 0, 'cuando se mueve deja de serlo solo (no hay que desmarcarlo)', `objetos=${r.ultimo.objetos}`);
}

console.log('\nLímite conocido y a propósito');
{
  // Una persona quieta Y con confianza media por debajo del umbral se parece
  // demasiado a un objeto: el filtro se queda del lado de no contarla. Es el
  // precio de no tener bolsas «de pie» en el panel. Subir/bajar scoreMin lo mueve.
  const r = simular({
    segundos: 12,
    score: f => 0.5 + Math.sin(f * 2) * 0.03,
    caja: f => ({ x: 300 + tiembla(f), y: 200, w: 80, h: 150 }),
  });
  ok(r.ultimo.objetos === 1, 'quieta con confianza ~0,5 se trata como objeto', `objetos=${r.ultimo.objetos}`);
  const afinado = simular({
    segundos: 12, op: { scoreQuieto: 0.45 },
    score: f => 0.5 + Math.sin(f * 2) * 0.03,
    caja: f => ({ x: 300 + tiembla(f), y: 200, w: 80, h: 150 }),
  });
  ok(afinado.ultimo.objetos === 0, 'bajando scoreMin a 0,45 esa misma persona sí cuenta');
}

console.log('\nDuplicados de una misma persona (caso medido: persona sentada en penumbra)');
{
  // Las 4 cajas reales, en proporción del cuadro 640x360: ancha con sofá, torso, intermedia, estrecha.
  const W = 640, H = 360;
  const caja = (cx, cy, w, h) => ({ x: (cx - w / 2) * W, y: (cy - h / 2) * H, w: w * W, h: h * H });
  const dets = [
    { score: 0.78, caja: caja(0.57, 0.56, 0.57, 0.66) },
    { score: 0.79, caja: caja(0.62, 0.64, 0.19, 0.52) },
    { score: 0.66, caja: caja(0.56, 0.66, 0.42, 0.66) },
    { score: 0.74, caja: caja(0.59, 0.66, 0.21, 0.66) },
  ];
  const q = suprimirDuplicados(dets);
  ok(q.length === 1, 'las 4 cajas de la misma persona quedan en 1', `quedan=${q.length}`);
  ok(q[0].score === 0.79, 'se queda la de más confianza');

  const dos = suprimirDuplicados([
    { score: 0.8, caja: { x: 100, y: 100, w: 80, h: 200 } },
    { score: 0.7, caja: { x: 200, y: 100, w: 80, h: 200 } },
  ]);
  ok(dos.length === 2, 'dos personas lado a lado siguen siendo dos');

  const cruce = suprimirDuplicados([
    { score: 0.8, caja: { x: 100, y: 100, w: 80, h: 200 } },
    { score: 0.7, caja: { x: 150, y: 110, w: 80, h: 200 } },
  ]);
  ok(cruce.length === 2, 'dos personas que se cruzan con medio cuerpo solapado siguen siendo dos');

  // Con el rastreador entero: 10 s de esas 4 cajas → 1 pista.
  const t = new Tracker({ alto: 0.5, bajo: 0.2, iouMin: 0.15, segPerdido: 2 });
  let pistas = [];
  for (let f = 0; f < 50; f++) pistas = t.actualizar(dets.map(d => ({ ...d, caja: { ...d.caja } })), 0.2);
  ok(pistas.length === 1, 'el rastreador abre una sola pista', `pistas=${pistas.length}`);
  const sin = new Tracker({ alto: 0.5, bajo: 0.2, iouMin: 0.15, segPerdido: 2, duplicados: null });
  let p2 = [];
  for (let f = 0; f < 50; f++) p2 = sin.actualizar(dets.map(d => ({ ...d, caja: { ...d.caja } })), 0.2);
  ok(p2.length > 1, 'sin el filtro se reproduce el fallo medido', `pistas=${p2.length}`);
}

console.log(fallos ? `\n${fallos} comprobación(es) fallaron.\n` : '\nTodo bien.\n');
process.exit(fallos ? 1 : 0);
