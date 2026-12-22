// MASSIVE CAMARAS · banco de caras por distancia (Fase 3, prueba con hardware)
//
// Pasa la señal alta de la cámara por EL MISMO camino que el servicio:
// RT-DETR (persona) → zona de la cabeza → lupa ampliada a 640 → YuNet →
// calidad → SFace. Mide, a cada distancia, cuántas veces se ve la cara, de
// cuántos px, con qué calidad y si se reconoce a la persona correcta.
//
//   1. Enrolar (a ~1,5 m, de frente, quieto, 15 s):
//        node hil/medir-caras.mjs --camara c230 --persona ana --enrolar
//   2. Medir (en la marca del suelo, mirando a la cámara, 30 s):
//        node hil/medir-caras.mjs --camara c230 --persona ana --distancia 3
//      Persona SIN registrar (todo parecido por encima del umbral es falso):
//        node hil/medir-caras.mjs --camara c230 --persona d1 --desconocido --distancia 5
//   3. Resumen con los objetivos (95 % a 3 m, 90 % a 4 m, falsas ≤ 1 %):
//        node hil/medir-caras.mjs --resumen [--umbral 0.363,0.55]
//
// Opciones: --seg N (15 al enrolar, 30 al medir), --cpu,
//   --con <gorra|lentes|lentes-sol|mascarilla> (o varios con +): qué lleva puesto.
//
// DATOS BIOMÉTRICOS: las huellas de referencia quedan en
// mediciones/referencias.json, solo en esta PC (mediciones/ está fuera de
// git). Las muestras (mediciones/caras.jsonl) guardan números, no huellas ni
// imágenes. Al terminar la campaña: node hil/medir-caras.mjs --borrar-referencias

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ort from 'onnxruntime-node';
import { Lupa, zonaCabeza, recortar, deLupa, LADO } from '../reconocimiento/lupa.mjs';
import { Rostros } from '../reconocimiento/rostros.mjs';
import { calidadCara } from '../reconocimiento/calidad.mjs';
import { reducir } from '../deteccion.mjs';
import { ocultarClaves } from './rtsp.mjs';
import { anchoNativo, a1920, evaluarHuella, clasificarMuestra, elegirReferencias, resumir, veredicto,
         comprobarPersona, Decisiones, resumirDesconocidos, enEscena, leerCon, MUESTRAS_MIN } from './caras.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(RAIZ, 'mediciones');
const REFS = path.join(DIR, 'referencias.json');
const MUESTRAS = path.join(DIR, 'caras.jsonl');
const arg = (n, def = null) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : def; };
const bandera = n => process.argv.includes(n);
const binario = n => fs.existsSync(path.join(RAIZ, `${n}.exe`)) ? path.join(RAIZ, `${n}.exe`) : n;
const leerJSON = (f, def) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : def);

const cfg = leerJSON(path.join(RAIZ, 'servicio.config.json'), {});
const cfgR = cfg.rostros || {};
const CARA_MIN = 40;          // como el servicio: menos que esto en la lupa no es cara útil
const UMBRAL_PERSONA = 0.5;   // como el servicio para contar
const VID = { w: 640, h: 360 };   // coordenadas del «vídeo bajo», como el servicio

// ------------------------------------------------------------------ resumen
function imprimirResumen() {
  if (!fs.existsSync(MUESTRAS)) throw new Error(`no hay muestras todavía (${path.relative(RAIZ, MUESTRAS)})`);
  const todas = fs.readFileSync(MUESTRAS, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  const umbrales = String(arg('--umbral', `${cfgR.umbral ?? 0.363},${cfgR.umbralVisitante ?? 0.55}`)).split(',').map(Number);
  const anchoImg = todas[0]?.anchoImagen || 2880;
  const corte = (cfgR.anchoRealMin ?? 80) * anchoImg / 1920;
  console.log(`${todas.length} fotogramas de ${new Set(todas.map(x => x.persona)).size} persona(s).`);
  imprimirDesconocidos(todas, umbrales);
  console.log(`Corte actual del servicio: anchoRealMin ${cfgR.anchoRealMin ?? 80} → caras < ${Math.round(corte)} px reales a ${anchoImg} no se identifican.\n`);
  for (const u of umbrales) {
    console.log(`── umbral ${u}`);
    const xs = todas.map(x => ({ ...x, ...clasificarMuestra(x.simPropia, x.simOtro, u) }));
    for (const r of resumir(xs)) {
      const v = veredicto(r);
      const marca = v.cumple === true ? 'CUMPLE' : v.cumple === false ? 'NO CUMPLE' : '—';
      console.log(`  ${r.distancia} m${r.con ? ' con ' + r.con : ''}  [${r.personas.join(', ')}]  ${r.fotogramas} fot.  cara ${r.pctCara} %  ` +
        `ancho ${r.anchoMediana != null ? Math.round(r.anchoMediana) : '—'} px (p10 ${r.anchoP10 != null ? Math.round(r.anchoP10) : '—'}, ` +
        `${r.anchoMediana != null ? Math.round(a1920(r.anchoMediana, anchoImg)) : '—'} a 1920)  calidad ${r.pctCalidad} %  ` +
        `sim ${r.simMediana?.toFixed(3) ?? '—'} (p10 ${r.simP10?.toFixed(3) ?? '—'})  ` +
        `reconocida ${r.pctReconocida} %  falsas ${r.falsasMedidas ? r.pctFalsa + ' %' : 'sin medir'}  → ${marca}: ${v.nota}` +
        (r.anchoMediana != null && r.anchoMediana < corte ? `  ⚠ el servicio la corta (anchoRealMin)` : '') +
        (Object.keys(r.motivos).length ? `\n        motivos de mala calidad: ${JSON.stringify(r.motivos)}` : ''));
    }
  }
}

function imprimirDesconocidos(muestras, umbrales) {
  for (const r of resumirDesconocidos(muestras, umbrales)) {
    console.log(`  DESCONOCIDOS a ${r.distancia} m${r.con ? ' con ' + r.con : ''}  [${r.personas.join(', ')}]  ${r.conCara} con cara de ${r.fotogramas} fot., ${r.decisiones} decisiones` +
      `  ancho ${r.anchoMediana ?? '—'} px  parecido mediana ${r.simMediana?.toFixed(3) ?? '—'}, máx. ${r.simMax?.toFixed(3) ?? '—'}${r.otroMax ? ` (con ${r.otroMax})` : ''}, máx. al decidir ${r.decMax?.toFixed(3) ?? '—'}` +
      (r.conCara < MUESTRAS_MIN ? `  ⚠ menos de ${MUESTRAS_MIN} con cara: no alcanza para concluir` : ''));
    for (const u of r.umbrales)
      console.log(`     umbral ${u.umbral}: ${u.falsas} fotogramas falsos (${u.pctFalsas ?? '—'} %) · al decidir: ${u.decFalsas} falsas, ${u.decDudas} dudas «¿es X?»`);
  }
}

// ------------------------------------------------------------------ captura
function urlCamara() {
  const id = arg('--camara');
  if (id) {
    const c = (cfg.camaras || []).find(x => x.id === id);
    if (!c) throw new Error(`no hay cámara "${id}" en servicio.config.json`);
    return { id, url: c.rtspCamara || c.rtspAnalisis || c.rtsp, ancho: c.analisis?.ancho || 2880, alto: c.analisis?.alto || 1620 };
  }
  if (!process.env.CAMERA_RTSP_URL) throw new Error('falta la cámara: --camara <id> o CAMERA_RTSP_URL');
  return { id: 'env', url: process.env.CAMERA_RTSP_URL, ancho: Number(arg('--ancho', 2880)), alto: Number(arg('--alto', 1620)) };
}

async function detectorPersonas(proveedores) {
  const etiquetas = JSON.parse(fs.readFileSync(path.join(RAIZ, 'modelos/config.json'), 'utf8')).id2label;
  const ID = Number(Object.entries(etiquetas).find(([, v]) => v === 'person')[0]);
  let s = null;
  for (const ep of proveedores) {
    try { s = await ort.InferenceSession.create(path.join(RAIZ, cfg.modelo || 'modelos/rtdetr.onnx'), { executionProviders: [ep], graphOptimizationLevel: 'all', logSeverityLevel: 3 }); break; }
    catch { /* siguiente */ }
  }
  if (!s) throw new Error('no se pudo cargar el detector de personas');
  const buf = new Float32Array(3 * LADO * LADO);
  return async rgb640 => {
    const p = LADO * LADO;
    for (let i = 0; i < p; i++) { const j = i * 3; buf[i] = rgb640[j] / 255; buf[p + i] = rgb640[j + 1] / 255; buf[2 * p + i] = rgb640[j + 2] / 255; }
    const out = await s.run({ pixel_values: new ort.Tensor('float32', buf, [1, 3, LADO, LADO]) });
    const lg = out.logits.data, bx = out.pred_boxes.data, nQ = out.logits.dims[1], nC = out.logits.dims[2];
    const d = [];
    for (let q = 0; q < nQ; q++) {
      const sc = 1 / (1 + Math.exp(-lg[q * nC + ID]));
      if (sc < UMBRAL_PERSONA) continue;
      const o = q * 4, w = bx[o + 2], h = bx[o + 3];
      d.push({ score: sc, caja: { x: (bx[o] - w / 2) * VID.w, y: (bx[o + 1] - h / 2) * VID.h, w: w * VID.w, h: h * VID.h } });
    }
    return d;
  };
}

const centroDentro = (c, p) => { const x = c.x + c.w / 2, y = c.y + c.h / 2; return x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h; };

async function capturar() {
  const persona = arg('--persona');
  if (!persona || !/^[\w-]{1,30}$/.test(persona)) throw new Error('--persona <alias> (letras, números, - o _; no uses nombres reales)');
  const enrolar = bandera('--enrolar');
  const desconocido = bandera('--desconocido');
  if (enrolar && desconocido) throw new Error('--enrolar y --desconocido no van juntos');
  const distancia = enrolar ? null : Number(arg('--distancia'));
  if (!enrolar && !(distancia > 0)) throw new Error('--distancia <metros> (o --enrolar)');
  const con = leerCon(arg('--con'));
  if (enrolar && con) throw new Error('se enrola con la cara descubierta, sin --con');
  const seg = Number(arg('--seg', enrolar ? 15 : 30));
  const cam = urlCamara();
  const proveedores = bandera('--cpu') ? ['cpu'] : (cfg.proveedores || ['webgpu', 'cpu']);
  const umbral = cfgR.umbral ?? 0.363;

  const refs = leerJSON(REFS, {});
  const refsF = Object.fromEntries(Object.entries(refs).map(([k, v]) => [k, v.map(h => Float32Array.from(h))]));
  if (!enrolar) comprobarPersona(persona, refsF, { desconocido });
  const decisiones = new Decisiones(refsF);

  console.log(`cargando modelos (${proveedores.map(p => p.name ? `${p.name} ${p.deviceId}` : p).join(', ')})...`);
  const personas = await detectorPersonas(proveedores);
  const rostros = await new Rostros({ dir: path.join(RAIZ, 'modelos'), proveedores: cfgR.proveedores || ['cpu'], umbralCara: cfgR.umbralCara ?? 0.7 }).cargar();

  // La primera inferencia en DirectML tarda segundos: que no se coma la medición.
  await personas(Buffer.alloc(LADO * LADO * 3));
  await rostros.detectar(Buffer.alloc(LADO * LADO * 3));

  const lupa = new Lupa({ ffmpeg: binario('ffmpeg'), url: cam.url, ancho: cam.ancho, alto: cam.alto, fps: 3,
                          log: (...a) => console.log(ocultarClaves(a.join(' '))) });
  lupa.iniciar();
  console.log(`conectando a ${ocultarClaves(cam.url)}...`);
  for (let i = 0; i < 300 && !lupa.fresco(); i++) await new Promise(r => setTimeout(r, 100));
  if (!lupa.fresco()) { lupa.detener(); throw new Error('la cámara no entrega imagen en 30 s'); }
  console.log(enrolar ? `ENROLANDO a ${persona}: de frente, quieto, a ~1,5 m, ${seg} s` : `MIDIENDO a ${persona} a ${distancia} m${con ? ` con ${con}` : ''} durante ${seg} s`);

  const dest = Buffer.alloc(LADO * LADO * 3);
  const tomas = [], muestras = [];
  let ultimoTs = 0;
  const fin = Date.now() + seg * 1000;
  while (Date.now() < fin) {
    const f = lupa.fresco();
    if (!f || f.ts === ultimoTs) { await new Promise(r => setTimeout(r, 30)); continue; }
    ultimoTs = f.ts;
    const alto = Buffer.from(f.rgb);                       // copia: el hilo escribe encima
    const ps = enEscena(await personas(reducir(alto, cam.ancho, cam.alto, LADO)), VID.h);
    const m = { fecha: new Date().toISOString(), camara: cam.id, anchoImagen: cam.ancho, persona, distancia, ...(con ? { con } : {}), ...(desconocido ? { desconocido } : {}),
                personas: ps.length, cara: false, ancho: null, score: null, calidadOk: false, motivos: [],
                frontal: null, brillo: null, nitidez: null, simPropia: null, simOtro: null, otro: null };
    if (ps.length === 1) {
      const p = ps[0];
      const info = recortar(alto, cam.ancho, cam.alto, zonaCabeza(p.caja, VID.w, VID.h), VID.w, VID.h, dest);
      const cara = (await rostros.detectar(dest))
        .filter(c => c.caja.w >= CARA_MIN && centroDentro(deLupa(c.caja, info), p.caja))
        .sort((a, b) => b.caja.w - a.caja.w)[0];
      if (cara) {
        cara.paso = info.escala;
        const q = calidadCara(dest, LADO, cara, cfgR.calidad);
        const huella = await rostros.huella(dest, cara);
        Object.assign(m, { cara: true, ancho: +anchoNativo(cara.caja, info).toFixed(1), score: cara.score,
                           calidadOk: q.ok, motivos: q.motivos, frontal: q.frontal, brillo: q.brillo, nitidez: q.nitidez });
        if (enrolar) tomas.push({ huella, calidad: q, score: cara.score });
        else {
          const e = evaluarHuella(huella, persona, refsF, umbral);
          const dec = decisiones.toma(huella, q.ok);
          if (dec) m.decision = Object.fromEntries(Object.entries(dec).map(([k, v]) => [k, +v.toFixed(4)]));
          Object.assign(m, { simPropia: e.simPropia == null ? null : +e.simPropia.toFixed(4), simOtro: e.simOtro == null ? null : +e.simOtro.toFixed(4), otro: e.otro,
                             sims: Object.fromEntries(Object.entries(e.sims).map(([k, v]) => [k, +v.toFixed(4)])) });
        }
      }
    }
    muestras.push(m);
    console.log(`  ${m.personas} pers. · ${m.cara ? `cara ${Math.round(m.ancho)} px, ${m.calidadOk ? 'buena' : m.motivos.join('/')}` : 'sin cara'}` +
                (m.simPropia != null ? ` · sim ${m.simPropia.toFixed(3)}${m.otro ? ` (otro ${m.simOtro.toFixed(3)})` : ''}`
                  : m.simOtro != null ? ` · se parece a ${m.otro} ${m.simOtro.toFixed(3)}` : ''));
  }
  lupa.detener();
  if (!muestras.length) throw new Error('no llegó ningún fotograma durante la medición');

  fs.mkdirSync(DIR, { recursive: true });
  if (enrolar) {
    const elegidas = elegirReferencias(tomas, 5);
    refs[persona] = elegidas.map(h => Array.from(h, x => +x.toFixed(6)));
    fs.writeFileSync(REFS, JSON.stringify(refs));
    console.log(`\n${persona} enrolada con ${elegidas.length} tomas buenas de ${tomas.length} con cara (${muestras.length} fotogramas).`);
    console.log(`Ancho de cara al enrolar: mediana ${Math.round(med(muestras.filter(x => x.cara).map(x => x.ancho)))} px.`);
  } else {
    fs.appendFileSync(MUESTRAS, muestras.map(x => JSON.stringify(x)).join('\n') + '\n');
    console.log(`\n${muestras.length} fotogramas guardados en ${path.relative(RAIZ, MUESTRAS)}.`);
    if (desconocido) return imprimirDesconocidos(muestras, [umbral, 0.4, 0.45, 0.5, 0.55]);
    const r = resumir(muestras.map(x => ({ ...x, ...clasificarMuestra(x.simPropia, x.simOtro, umbral) })))[0];
    console.log(`Esta toma: cara ${r.pctCara} %, ancho ${r.anchoMediana} px, reconocida ${r.pctReconocida} % (umbral ${umbral}). ${veredicto(r).nota}`);
  }
}
const med = xs => { const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1] ?? NaN; };

try {
  if (bandera('--borrar-referencias')) {
    if (fs.existsSync(REFS)) fs.rmSync(REFS);
    console.log('referencias biométricas borradas');
  } else if (bandera('--resumen')) imprimirResumen();
  else await capturar();
  process.exit(0);
} catch (e) {
  console.error('ERROR:', ocultarClaves(e.message));
  process.exit(1);
}
