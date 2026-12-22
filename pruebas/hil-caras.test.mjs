// Banco de caras por distancia (Fase 3): las cuentas, sin cámara ni modelos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anchoNativo, a1920, coseno, evaluarHuella, clasificarMuestra, elegirReferencias, resumir, veredicto, OBJETIVOS,
         comprobarPersona, Decisiones, resumirDesconocidos, enEscena, leerCon }
  from '../hil/caras.mjs';

const unit = v => { const n = Math.hypot(...v); return Float32Array.from(v, x => x / n); };

test('anchoNativo: px de la cara en la señal alta, deshaciendo la ampliación de la lupa', () => {
  // la lupa amplió ×4 (escala = px de lupa por px alto): 320 px en la lupa = 80 reales
  assert.equal(anchoNativo({ x: 0, y: 0, w: 320, h: 400 }, { escala: 4 }), 80);
});

test('a1920: el mismo ancho expresado a 1920 de ancho, como anchoRealMin del servicio', () => {
  assert.equal(a1920(120, 2880), 80);
  assert.equal(a1920(80, 1920), 80);
});

test('coseno de huellas normalizadas', () => {
  assert.equal(coseno(unit([1, 0]), unit([1, 0])), 1);
  assert.ok(Math.abs(coseno(unit([1, 0]), unit([0, 1]))) < 1e-9);
});

test('evaluarHuella: reconocida si su referencia supera el umbral y gana a las demás', () => {
  const refs = { ana: [unit([1, 0, 0])], beto: [unit([0, 1, 0])] };
  const e = evaluarHuella(unit([0.9, 0.2, 0.1]), 'ana', refs, 0.55);
  assert.equal(e.reconocida, true);
  assert.equal(e.falsa, false);
  assert.equal(e.otro, 'beto');
  assert.ok(e.simPropia > 0.9 && e.simOtro < 0.3);
});

test('evaluarHuella: si otra persona se parece más y supera el umbral, es identificación FALSA', () => {
  const refs = { ana: [unit([1, 0, 0])], beto: [unit([0, 1, 0])] };
  const e = evaluarHuella(unit([0.5, 0.85, 0]), 'ana', refs, 0.363);
  assert.equal(e.reconocida, false);
  assert.equal(e.falsa, true);
});

test('evaluarHuella: por debajo del umbral es desconocida (válido), ni reconocida ni falsa', () => {
  const refs = { ana: [unit([1, 0, 0])], beto: [unit([0, 1, 0])] };
  const e = evaluarHuella(unit([0.3, 0.3, 0.9]), 'ana', refs, 0.55);
  assert.equal(e.reconocida, false);
  assert.equal(e.falsa, false);
});

test('evaluarHuella usa la MEJOR de las tomas de referencia (como el servicio)', () => {
  const refs = { ana: [unit([0, 0, 1]), unit([1, 0, 0])] };
  assert.equal(evaluarHuella(unit([1, 0, 0]), 'ana', refs, 0.55).simPropia, 1);
});

test('elegirReferencias: solo tomas de buena calidad, las más frontales primero', () => {
  const t = (frontal, ok, id) => ({ huella: unit([id, 1]), calidad: { ok, frontal }, score: 0.9, id });
  const r = elegirReferencias([t(0.6, true, 1), t(0.9, false, 2), t(0.95, true, 3), t(0.8, true, 4)], 2);
  assert.equal(r.length, 2);
  assert.deepEqual(r, [unit([3, 1]), unit([4, 1])]);
});

test('elegirReferencias con menos de 3 tomas buenas: error claro (no se enrola con poco)', () => {
  const t = { huella: unit([1, 1]), calidad: { ok: true, frontal: 0.9 }, score: 0.9 };
  assert.throws(() => elegirReferencias([t, t]), /3 tomas buenas/);
});

const m = (o) => ({ distancia: 3, persona: 'ana', personas: 1, cara: true, ancho: 90, calidadOk: true,
                    motivos: [], simPropia: 0.7, reconocida: true, falsa: false, ...o });

test('resumir agrupa por distancia y calcula tasas sobre los fotogramas con la persona', () => {
  const r = resumir([
    m({}), m({}), m({ reconocida: false, simPropia: 0.4 }),
    m({ cara: false, ancho: null, calidadOk: false, simPropia: null, reconocida: false }),
    m({ personas: 2 }),                                       // descartado: no se sabe quién es quién
    m({ distancia: 5, ancho: 50, falsa: true, reconocida: false, calidadOk: false, motivos: ['movida'] }),
  ]);
  const d3 = r.find(x => x.distancia === 3);
  assert.equal(d3.fotogramas, 4);
  assert.equal(d3.descartadosVarias, 1);
  assert.equal(d3.pctCara, 75);
  assert.equal(d3.pctReconocida, 50);
  assert.equal(d3.pctFalsa, 0);
  assert.equal(d3.anchoMediana, 90);
  const d5 = r.find(x => x.distancia === 5);
  assert.equal(d5.pctFalsa, 100);
  assert.deepEqual(d5.motivos, { movida: 1 });
});

test('veredicto contra los objetivos: 95 % a 3 m, 90 % a 4 m, falsas ≤ 1 %', () => {
  assert.deepEqual(OBJETIVOS, { 3: 95, 4: 90, falsasMax: 1 });
  assert.equal(veredicto({ distancia: 3, pctReconocida: 96, pctFalsa: 0, fotogramas: 60 }).cumple, true);
  assert.equal(veredicto({ distancia: 3, pctReconocida: 94, pctFalsa: 0, fotogramas: 60 }).cumple, false);
  assert.equal(veredicto({ distancia: 4, pctReconocida: 91, pctFalsa: 2, fotogramas: 60 }).cumple, false);
  assert.equal(veredicto({ distancia: 5, pctReconocida: 10, pctFalsa: 0, fotogramas: 60 }).cumple, null);  // sin objetivo
});

test('veredicto con pocas muestras no decide (no se declara cumplido con 5 fotogramas)', () => {
  const v = veredicto({ distancia: 3, pctReconocida: 100, pctFalsa: 0, fotogramas: 5 });
  assert.equal(v.cumple, null);
  assert.match(v.nota, /muestras/);
});

test('clasificarMuestra: la misma medición con otro umbral, sin volver a grabar', () => {
  assert.deepEqual(clasificarMuestra(0.45, 0.2, 0.363), { reconocida: true, falsa: false });
  assert.deepEqual(clasificarMuestra(0.45, 0.2, 0.55), { reconocida: false, falsa: false });
  assert.deepEqual(clasificarMuestra(0.30, 0.40, 0.363), { reconocida: false, falsa: true });
  assert.deepEqual(clasificarMuestra(null, null, 0.363), { reconocida: false, falsa: false });   // sin cara
});

// Medido el 22-dic-2026 con UNA sola persona enrolada: el resumen decía
// «CUMPLE, 0 % falsas» sin haber con quién confundirla.
test('resumir: sin otra persona enrolada, las falsas quedan como NO medidas', () => {
  assert.equal(resumir([m({ simOtro: null })])[0].falsasMedidas, false);
  assert.equal(resumir([m({ simOtro: 0.2 })])[0].falsasMedidas, true);
});

test('veredicto: no da por cumplido el objetivo si las falsas no se midieron', () => {
  const v = veredicto({ distancia: 3, pctReconocida: 100, pctFalsa: 0, falsasMedidas: false, fotogramas: 93 });
  assert.equal(v.cumple, null);
  assert.match(v.nota, /falsas sin medir/);
  // pero si ni siquiera reconoce lo suficiente, ya no cumple
  assert.equal(veredicto({ distancia: 3, pctReconocida: 80, pctFalsa: 0, falsasMedidas: false, fotogramas: 93 }).cumple, false);
});

test('evaluarHuella: da el parecido con CADA registro, para comparar registros con una sola toma', () => {
  const refs = { ana: [unit([1, 0, 0])], beto: [unit([0, 1, 0]), unit([0, 0, 1])], vacio: [] };
  const { sims } = evaluarHuella(unit([0.6, 0, 0.8]), 'ana', refs, 0.363);
  assert.deepEqual(Object.keys(sims), ['ana', 'beto']);
  assert.ok(Math.abs(sims.ana - 0.6) < 1e-6 && Math.abs(sims.beto - 0.8) < 1e-6);
});

// ------------------------------------------------ personas SIN registrar
const refsAB = { ana: [unit([1, 0, 0])], beto: [unit([0, 1, 0])] };

test('comprobarPersona: un desconocido no puede estar registrado, y hace falta alguien con quien confundirlo', () => {
  assert.doesNotThrow(() => comprobarPersona('d1', refsAB, { desconocido: true }));
  assert.throws(() => comprobarPersona('ana', refsAB, { desconocido: true }), /ya está registrada/);
  assert.throws(() => comprobarPersona('d1', {}, { desconocido: true }), /nadie registrado/);
  assert.throws(() => comprobarPersona('d1', refsAB, {}), /no está enrolada/);
  assert.doesNotThrow(() => comprobarPersona('ana', refsAB, {}));
});

test('Decisiones: como el servicio, decide con 2 tomas buenas y promedia solo las buenas', () => {
  const d = new Decisiones(refsAB);
  assert.equal(d.toma(unit([0, 0, 1]), false), null);          // floja: aún no
  assert.equal(d.toma(unit([1, 0, 0]), true), null);           // 1 buena
  const r = d.toma(unit([1, 0, 0]), true);                     // 2 buenas: decide
  assert.equal(r.ana, 1, 'la floja no entra en el promedio');
  assert.equal(r.beto, 0);
  assert.equal(d.toma(unit([1, 0, 0]), true), null, 'empieza otra decisión de cero');
});

test('Decisiones: con 3 tomas flojas también decide, porque el servicio lo hace', () => {
  const d = new Decisiones(refsAB);
  d.toma(unit([0, 1, 0]), false); d.toma(unit([0, 1, 0]), false);
  assert.equal(d.toma(unit([0, 1, 0]), false).beto, 1);
});

const des = o => ({ distancia: 5, persona: 'd1', desconocido: true, personas: 1, cara: true, ancho: 56, calidadOk: true,
                    motivos: [], simPropia: null, simOtro: 0.2, otro: 'ana', ...o });

test('resumirDesconocidos: falsas y dudas por umbral, en fotogramas y en decisiones', () => {
  const [r] = resumirDesconocidos([
    des({}), des({ simOtro: 0.30 }), des({ simOtro: 0.40, decision: { ana: 0.38, beto: 0.1 } }),
    des({ simOtro: 0.1, decision: { ana: 0.1, beto: 0.29 } }),
    des({ cara: false, simOtro: null }), des({ personas: 2, simOtro: 0.9 }),
    m({ distancia: 5 }),                                       // registrada: no cuenta aquí
  ], [0.363, 0.45]);
  assert.equal(r.distancia, 5);
  assert.equal(r.fotogramas, 5);
  assert.equal(r.conCara, 4);
  assert.equal(r.simMax, 0.40);
  assert.equal(r.otroMax, 'ana');
  assert.equal(r.decisiones, 2);
  assert.deepEqual(r.umbrales, [
    { umbral: 0.363, falsas: 1, pctFalsas: 25, decFalsas: 1, decDudas: 1 },
    { umbral: 0.45, falsas: 0, pctFalsas: 0, decFalsas: 0, decDudas: 1 },
  ]);
});

test('resumir no mezcla desconocidos: bajarían la tasa de reconocidas sin ser un fallo', () => {
  const r = resumir([m({}), des({ distancia: 3 })]);
  assert.equal(r.length, 1);
  assert.equal(r[0].fotogramas, 1);
  assert.equal(r[0].pctReconocida, 100);
});

// 22-dic-2026: quien maneja la PC asomaba por el borde inferior (y 0,81) y la
// herramienta descartaba todos los fotogramas por «varias personas».
test('enEscena: no cuenta a quien solo asoma por la parte baja de la imagen', () => {
  const pc = { score: 0.93, caja: { x: 340, y: 291, w: 108, h: 69 } };
  const lejos = { score: 0.94, caja: { x: 320, y: 140, w: 51, h: 155 } };
  const cerca = { score: 0.95, caja: { x: 300, y: 151, w: 115, h: 208 } };
  assert.deepEqual(enEscena([pc, lejos], 360), [lejos]);
  assert.deepEqual(enEscena([lejos, cerca], 360), [lejos, cerca], 'dos de pie siguen siendo dos');
});

// Fase 6: lentes, gorra y mascarilla. Cada cosa se mide y se resume aparte.
test('resumir no mezcla lo que lleva puesto: la cara tapada va en su propio grupo', () => {
  const r = resumir([m({}), m({ con: 'mascarilla', reconocida: false }), m({ con: 'mascarilla' }), m({ con: 'gorra', distancia: 5 })]);
  assert.deepEqual(r.map(x => [x.distancia, x.con, x.fotogramas, x.pctReconocida]),
    [[3, null, 1, 100], [3, 'mascarilla', 2, 50], [5, 'gorra', 1, 100]]);
});

test('resumirDesconocidos separa también por lo que lleva puesto', () => {
  const r = resumirDesconocidos([des({ distancia: 3 }), des({ distancia: 3, con: 'mascarilla' })], [0.363]);
  assert.deepEqual(r.map(x => x.con), [null, 'mascarilla']);
});

test('--con solo admite etiquetas conocidas, y se pueden combinar', () => {
  assert.equal(leerCon(null), null);
  assert.equal(leerCon('gorra+lentes'), 'gorra+lentes');
  assert.equal(leerCon('lentes+gorra'), 'gorra+lentes');      // mismo grupo en cualquier orden
  assert.throws(() => leerCon('mascarila'), /mascarila/);
});
