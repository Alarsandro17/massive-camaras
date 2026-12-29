// MASSIVE CAMARAS · servicio de conteo headless con API para terceros
//
//   node servicio.mjs
//
// Sin navegador, sin interfaz. Lee RTSP, detecta, sigue, cuenta y publica
// una API que cualquier aplicación externa puede consumir.
//
//   Cámara RTSP ──ffmpeg──► frames crudos ──RT-DETR (WebGPU)──► tracker
//                                                                  │
//                                        línea de conteo ◄─────────┘
//                                                │
//                          API REST + SSE + webhooks ──► app de terceros

import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ort from 'onnxruntime-node';
import { Tracker, LineaConteo } from './tracker.mjs';
import { describir } from './apariencia.mjs';
import { Nube } from './nube/nube.mjs';
import { Transmision } from './nube/transmision.mjs';
import { Rostros, MejorCara, aLetterbox, deLetterbox, UMBRAL_COSENO } from './reconocimiento/rostros.mjs';
import { Lupa, zonaCabeza, recortar, deLupa } from './reconocimiento/lupa.mjs';
import { Registro } from './reconocimiento/registro.mjs';
import { decodificarImagen, fotoALetterbox, elegirCara } from './reconocimiento/foto.mjs';
import { Identificaciones, clasificarCara, dudaVigente, avisoIdentidad } from './reconocimiento/identificaciones.mjs';
import { alTerminar } from './procesos.mjs';
import { RegistroDisco } from './registro-disco.mjs';
import { Visitantes } from './reconocimiento/visitantes.mjs';
import { calidadCara, caraDescubierta, DESCUBIERTA_MIN } from './reconocimiento/calidad.mjs';
import { soltarIdentidad, revisarContinuidad, mismoNombreEnEscena, tocaMirar, revisarCruces, alTaparse, devolverTapada, tocaDecidirYa, bastanParaNuevo, mismaVisita as esMismaVisita } from './reconocimiento/continuidad.mjs';
import { descriptorRopa, Cuerpos, diaLocal } from './reconocimiento/ropa.mjs';
import { Actividad } from './actividad.mjs';
import { Caras } from './reconocimiento/caras.mjs';
import { Capturas } from './capturas.mjs';
import { Clips } from './clips.mjs';
import { aprenderMac, buscarCamara, cambiarHost } from './buscar-camara.mjs';
import { Medios, validar, guardarConfig, respaldar, publica, sinClave, rutaEntrada, hijas360, filtro360 } from './gestion.mjs';
import { servidor as servidorRtmp, urlEntrada, hostValido, puertoValido } from './entrada-rtmp.mjs';
import { leerTam, reducir } from './deteccion.mjs';
import { hostEscucha, politicaCors } from './api-seguridad.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
// SERVICIO_CONFIG existe para poder probar con otra configuración (sin nube,
// con otro puerto) sin tocar la de verdad. En uso normal no se define.
const RUTA_CFG = process.env.SERVICIO_CONFIG || path.join(AQUI, 'servicio.config.json');
const cfg = JSON.parse(fs.readFileSync(RUTA_CFG, 'utf8'));

const LADO = 640;
// Lo de la ventana, también en disco (registros/, junto a la configuración).
// Se apaga con "registro": { "activo": false }.
if (cfg.registro?.activo ?? true) {
  new RegistroDisco({ carpeta: path.join(path.dirname(path.resolve(RUTA_CFG)), 'registros'), dias: cfg.registro?.dias ?? 14 })
    .engancharA(console);
}
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// Un error suelto (una promesa sin catch en una petición, un temporizador) no
// puede tumbar el conteo: nadie vuelve a arrancar el servicio solo. Se anota
// con su traza y se sigue. Sin esto, Node cierra el proceso entero.
process.on('unhandledRejection', e => log('ERROR sin capturar (promesa):', e?.stack || e));
process.on('uncaughtException', e => log('ERROR sin capturar:', e?.stack || e));
// Principio, latido y final: si falta el final, el proceso no se cerró por las
// buenas (apagón, pantalla azul), y el último latido dice hasta cuándo vivió.
log(`== servicio iniciado (proceso ${process.pid})`);
process.on('exit', c => log(`== servicio terminado (código ${c})`));
setInterval(() => {
  const cams = [...camaras].map(([id, e]) => `${id} ${e.estado} ${e.fps} fps`).join(', ') || 'sin cámaras';
  log(`latido · ${cams} · memoria ${Math.round(process.memoryUsage().rss / 1e6)} MB`);
}, 5 * 60000).unref();

// ---------------------------------------------------------------- estado
const camaras = new Map();     // id -> {cfg, tracker, linea, ultimaDet, fps, estado, arrancada}
const eventos = [];            // histórico en memoria
let seq = 0;
const oyentes = new Set();     // conexiones SSE de eventos
const mirones = new Set();     // conexiones SSE de pistas en vivo (visor)

// --- reconocimiento facial (opcional, se apaga poniendo activo:false) ---
const cfgRostros = cfg.rostros || {};
const rostros = cfgRostros.activo ? new Rostros({
  dir: path.join(AQUI, 'modelos'),
  proveedores: cfgRostros.proveedores || ['cpu'],
  umbralCara: cfgRostros.umbralCara ?? 0.7,
}) : null;
// Historial de identificaciones, con las dudosas que esperan confirmación.
const identificaciones = cfgRostros.activo
  ? new Identificaciones(path.join(AQUI, cfgRostros.historial || 'reconocimiento/identificaciones.json'))
  : null;
// Cuánto por debajo del umbral se pregunta en vez de descartar.
const MARGEN_DUDA = cfgRostros.margenDuda ?? 0.08;
const CARA_LIBRE = cfgRostros.descubiertaMin ?? DESCUBIERTA_MIN;
const UMBRAL_TAPADA = cfgRostros.umbralTapada ?? 0.6;
// Personas sin nombre: cada cara nueva recibe un número y se la reconoce si vuelve.
const visitantes = cfgRostros.activo && cfgRostros.visitantes !== false
  ? new Visitantes(path.join(AQUI, 'reconocimiento/visitantes.json'), { dias: cfgRostros.visitantesDias ?? 14, umbralRepetido: cfgRostros.umbralRepetido ?? 0.45 })
  : null;
// Las fotos que una ficha o el historial siguen enseñando no se borran por
// llegar al máximo (solo al caducar). Medido: 130-390 caras nuevas al día con
// un tope de 600; sin esto, en dos días los visitantes se quedaban sin foto.
const fotosEnUso = () => {
  const s = visitantes?.archivos() ?? new Set();
  for (const a of identificaciones?.archivos() ?? []) s.add(a);
  return s;
};
// guardarFotos: false reconoce igual, pero no deja ninguna imagen de personas en
// el disco (las capturas y las grabaciones tienen su propio interruptor).
const GUARDAR_FOTOS = cfgRostros.activo && cfgRostros.guardarFotos !== false;
if (cfgRostros.activo && !GUARDAR_FOTOS) log('fotos de caras y cuerpos: no se guardan (rostros.guardarFotos: false)');
// Recortes de la cara (el «zoom» del rostro), en su propio almacén.
const caras = GUARDAR_FOTOS ? new Caras({
  dir: path.join(AQUI, 'caras'),
  ffmpeg: path.join(AQUI, 'ffmpeg.exe'),
  dias: cfgRostros.visitantesDias ?? 14,
  maximo: cfgRostros.carasMax ?? 3000,
  enUso: fotosEnUso,
}) : null;
// Fotos de cuerpo entero (cara + ropa hasta el pantalón), en su propio almacén.
const cuerpos = GUARDAR_FOTOS ? new Cuerpos({
  dir: path.join(AQUI, 'cuerpos'),
  ffmpeg: path.join(AQUI, 'ffmpeg.exe'),
  dias: cfgRostros.visitantesDias ?? 14,
  enUso: fotosEnUso,
}) : null;
// Desempate por la ropa: cara al menos así de parecida (por debajo del umbral
// normal) Y la misma ropa que llevaba hoy alguien ya visto.
const REBAJA_ROPA = cfgRostros.rebajaRopa ?? 0.1;
const ROPA_MISMA = cfgRostros.ropaMisma ?? 0.88;
// Reaparece: la misma persona que el rastreador perdió hace como mucho estos
// segundos, a esta distancia (fracción del ancho/alto de la imagen) de donde
// se le vio por última vez. Sin esto salían dos visitantes de una persona.
const SEG_REAPARECE = cfgRostros.segReaparece ?? 90;
const DIST_REAPARECE = cfgRostros.distReaparece ?? 0.3;
// Si vuelve MUY pronto (el rastreador lo perdió un momento), basta una ropa
// parecida: el recorte arrastra fondo y gente de al lado y baja la nota
// aunque sea la misma persona (154/155: 12 s, ropa 0.64).
const SEG_REAPARECE_CORTO = cfgRostros.segReapareceCorto ?? 15;
const ROPA_REAPARECE_CORTO = cfgRostros.ropaReapareceCorto ?? 0.6;
// Mientras la persona sigue en cámara, cada cuánto se mira si hay una cara
// mejor que la guardada.
// Mientras la persona sigue en cámara se le siguen tomando caras: una cada
// MS_MEJORA, hasta TOMAS_PISTA buenas. Con ellas se afina su ficha y se
// comprueba si en realidad era otro visitante ya conocido.
const MS_MEJORA = (cfgRostros.segMejora ?? 2) * 1000;
const TOMAS_PISTA = cfgRostros.tomasPorPaso ?? 8;

const coseno = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

// Restos de visitantes que ya no existen (olvidados a mano, o podados por no
// volver): su historial también se va. Los ids de visitante empiezan por «v».
if (identificaciones && visitantes) {
  const n = identificaciones.olvidarDe(id => /^v\d+$/.test(id || '') && !visitantes.obtener(id));
  if (n) console.log(`historial: ${n} entrada(s) de visitantes que ya no existen, borradas`);
  const m = identificaciones.compactar(visitantes.segVisita);
  if (m) console.log(`historial: ${m} entrada(s) repetidas de la misma visita, juntadas`);
}

// Ancho mínimo de la cara (px, en el letterbox de 640) para identificar. Con
// menos, la huella es floja y confunde a unos con otros.
const CARA_MIN = cfgRostros.caraMin ?? 40;
// Cada cuánto se vuelve a mirar a alguien cuya cara aún no sirve.
const MS_REINTENTO = 1500;
// Se decide quién es con varias tomas de la misma pista, no con la primera:
// una sola cara de lado o tapada basta para confundir a dos personas.
const N_MUESTRAS = cfgRostros.muestras ?? 3;          // tomas que se reúnen
const MS_MUESTRAS = cfgRostros.msMuestras ?? 3000;     // o lo que haya en este tiempo
/** Media de huellas normalizadas, vuelta a normalizar. */
function promedio(hs) {
  const m = new Float32Array(hs[0].length);
  for (const v of hs) for (let i = 0; i < m.length; i++) m[i] += v[i];
  let n = 0; for (let i = 0; i < m.length; i++) n += m[i] * m[i];
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < m.length; i++) m[i] /= n;
  return m;
}
const DEPURAR_CALIDAD = !!cfgRostros.depurarCalidad;
// Ancho mínimo de la cara en px de una imagen de 1920 de ancho. Medido en la
// cámara panda (10-dic-2026): a 4 m la cara mide 80–86 px. Más lejos no se
// identifica: la cara es tan chica que provoca duplicados y mezclas.
const ANCHO_REAL_MIN = cfgRostros.anchoRealMin ?? 80;
// Diagnóstico: avisa si el proceso se queda bloqueado (la lupa se corta si
// no lee su tubería en 10 s).
if (DEPURAR_CALIDAD) { let t = Date.now(); setInterval(() => { const d = Date.now() - t - 500; t = Date.now(); if (d > 1500) log(`bucle bloqueado ${(d / 1000).toFixed(1)} s`); }, 500).unref(); }

const registro = cfgRostros.activo
  ? new Registro(path.join(AQUI, cfgRostros.archivo || 'reconocimiento/personas.json'))
  : null;

// --- gestión de cámaras en caliente ---
// Dónde ofrece MediaMTX su RTSP. De aquí lee el servicio cada cámara y de aquí
// se alimenta la ruta pública de una cámara RTMP.
const RTSP_BASE = (cfg.medios?.rtsp || 'rtsp://localhost:8554').replace(/\/$/, '');
// Dónde recibe MediaMTX el RTMP. Las vistas de una cámara 360 se publican aquí
// desde el propio aparato, así que es siempre la propia máquina.
const RTMP_BASE = (cfg.medios?.rtmp || 'rtmp://127.0.0.1:1935').replace(/\/$/, '');
const medios = new Medios({
  api: cfg.medios?.api || 'http://localhost:9997',
  usuario: cfg.medios?.usuario || 'backend',
  clave: cfg.medios?.clave || '',
  rtsp: RTSP_BASE,
});

// ---------------------------------------------------------------- cámara 360
// Un ffmpeg por vista: lee la 360 de MediaMTX, la aplana con v360 y publica el
// resultado en la ruta RTMP de la cámara hija. Si se cae, se reintenta solo.
const giros = new Map();   // id de la hija -> { proc, parando }

function pararGiro(id) {
  const g = giros.get(id);
  if (!g) return;
  g.parando = true;
  try { g.proc?.kill(); } catch {}
  giros.delete(id);
}

function iniciarGiro(padre, hija) {
  pararGiro(hija.id);
  const g = { parando: false, proc: null };
  giros.set(hija.id, g);
  const lanzar = () => {
    const ff = spawn(path.join(AQUI, 'ffmpeg.exe'), [
      '-hide_banner', '-loglevel', 'error',
      '-rtsp_transport', 'tcp', '-i', `${RTSP_BASE}/${padre.id}`,
      '-an',
      // 10 fps de salida: es lo que se VE en el panel; el análisis toma los
      // suyos (5) de esta misma ruta.
      '-vf', filtro360(padre.vista360, hija.parte.yaw) + ',fps=10',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency',
      '-pix_fmt', 'yuv420p', '-g', '20', '-b:v', '700k',
      '-f', 'flv', `${RTMP_BASE}/${rutaEntrada(hija)}`,
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    ff.stderr.on('data', d => { const t = String(d).trim(); if (t) log(hija.id, 'giro 360:', t.slice(0, 110)); });
    ff.on('error', e => log(hija.id, 'giro 360: no se pudo lanzar ffmpeg:', e.message));
    alTerminar(ff, () => { if (!g.parando) setTimeout(() => { if (!g.parando) lanzar(); }, 5000); });
    g.proc = ff;
  };
  lanzar();
}

/** Las hijas de una cámara 360, tal como están guardadas. */
const hijasDe = id => (cfg.camaras || []).filter(x => x.grupo === id);

/**
 * Detiene el bucle de una cámara y suelta todo lo suyo.
 *
 * Importa matar el ffmpeg explícitamente: si no, queda vivo chupando la
 * cámara y el siguiente que intente abrirla se encuentra la puerta cerrada.
 * Y hay que quitar el reintento antes, o al morir el proceso el `on close`
 * la vuelve a levantar.
 */
function pararCamara(id) {
  const e = camaras.get(id);
  if (!e) return false;
  e.parando = true;
  try { e.proc?.kill(); } catch {}
  e.lupa?.detener();
  clips?.cerrarTodoDe?.(id);
  camaras.delete(id);
  log(`cámara ${id} detenida`);
  return true;
}

// --- momentos de detección (opcional; apagado deja de guardar imágenes) ---
const cfgCap = cfg.capturas || {};
const capturas = cfgCap.activo ? new Capturas({
  dir: path.join(AQUI, cfgCap.carpeta || 'capturas'),
  ffmpeg: path.join(AQUI, 'ffmpeg.exe'),
  ancho: cfg.camaras?.[0]?.ancho || 640,
  alto: cfg.camaras?.[0]?.alto || 360,
  maximo: cfgCap.maximo ?? 200,
  dias: cfgCap.dias ?? 7,
  calidad: cfgCap.calidad ?? 6,
}) : null;

// --- clips de movimiento (opcional, misma regla que las capturas) ---
const cfgClips = cfg.clips || {};
const clips = cfgClips.activo ? new Clips({
  dir: path.join(AQUI, cfgClips.carpeta || 'clips'),
  ffmpeg: path.join(AQUI, 'ffmpeg.exe'),
  ancho: cfg.camaras?.[0]?.ancho || 640,
  alto: cfg.camaras?.[0]?.alto || 360,
  fps: cfg.camaras?.[0]?.fps || 5,
  colaSeg: cfgClips.colaSeg ?? 2,
  rematSeg: cfgClips.rematSeg ?? 3,
  maxSeg: cfgClips.maxSeg ?? 20,
  maximo: cfgClips.maximo ?? 60,
  dias: cfgClips.dias ?? 7,
  crf: cfgClips.crf ?? 26,
}) : null;

// --- actividad: tramos con gente, para la línea de tiempo de la grabación ---
const actividad = new Actividad(path.join(AQUI, 'grabaciones', 'actividad.json'));

// --- capa nube (opcional: si no hay config, todo sigue funcionando local) ---
const nube = new Nube(cfg.supabase || {});
const video = new Transmision({
  ffmpeg: path.join(AQUI, 'ffmpeg.exe'),
  destino: cfg.transmision?.destino,
  verUrl: cfg.transmision?.verUrl,
  graciaSeg: cfg.transmision?.graciaSeg ?? 30,
  onEstado: (cam, estado, url) => nube.estadoVideo(cam, estado, url),
});

function emitir(ev) {
  ev.seq = ++seq;
  ev.ts = new Date().toISOString();
  eventos.push(ev);
  if (eventos.length > 5000) eventos.shift();

  nube.evento(ev);   // se encola y reintenta si no hay internet

  const linea = `event: ${ev.tipo}\ndata: ${JSON.stringify(ev)}\n\n`;
  for (const r of oyentes) { try { r.write(linea); } catch {} }

  for (const url of cfg.webhooks || []) {
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Sentry-Event': ev.tipo },
      body: JSON.stringify(ev),
    }).catch(e => log('webhook falló:', url, e.message));
  }
}

/**
 * Publica las cajas del frame recién procesado a quien esté mirando el vídeo.
 *
 * Va por un canal aparte del de eventos a propósito. Los eventos son pocos y
 * valiosos — se guardan, se reintentan, se mandan a webhooks. Las cajas son
 * muchas (5 por segundo y cámara) y desechables: la de hace un segundo no
 * le importa a nadie. Mezclarlas obligaría a cada consumidor de la API a
 * filtrar un chorro que no pidió, y llenaría el histórico de ruido.
 *
 * Solo se calculan si hay alguien suscrito, así que el coste es cero cuando
 * nadie tiene el visor abierto, que es casi siempre.
 */
function emitirPistas(camaraId, ancho, alto, pistas, identidades, umbral) {
  if (!mirones.size) return;

  const cajas = pistas.map(p => ({
    id: p.id,
    // Normalizadas 0-1: el panel dibuja sobre un <video> cuyo tamaño en
    // pantalla no conocemos ni queremos conocer.
    x: p.caja.x / ancho, y: p.caja.y / alto,
    w: p.caja.w / ancho, h: p.caja.h / alto,
    score: +p.score.toFixed(2),
    // Velocidad en anchos de pantalla por segundo. Con esto el panel puede
    // mover la caja entre una actualización y la siguiente en vez de
    // dejarla clavada: a 3,5 fps reales llega una cada 285 ms, y en ese
    // rato una persona andando recorre media caja.
    vx: +(p.vx / ancho).toFixed(4),
    vy: +(p.vy / alto).toFixed(4),
    // El rastreador conserva pistas flojas a propósito —es lo que evita
    // perder a alguien que pasa un momento por detrás de una columna— pero
    // esas NO son personas contadas. Mandamos las dos clases y marcamos
    // cuáles son firmes: verlas flojas ayuda a entender qué está mirando el
    // modelo, contarlas sería mentir. Sin esta marca el panel decía «4
    // personas» con la sala vacía.
    firme: p.score >= umbral && !p.objeto,
    nombre: identidades?.get(p.id) || null,
  }));

  const linea = `event: pistas\ndata: ${JSON.stringify(
    { camara: camaraId, ts: Date.now(), cajas })}\n\n`;
  for (const r of mirones) { try { r.write(linea); } catch {} }
}

// ---------------------------------------------------------------- modelo
let sesion = null;

async function cargarModelo() {
  const t0 = Date.now();
  // WebGPU es ~6x más rápido que CPU aquí (53 ms frente a 290 ms medidos).
  // Si no está disponible, cae a CPU: más lento pero funciona igual.
  // Cada uno puede ser un nombre o { name: 'dml', deviceId: 1 } para elegir tarjeta.
  for (const ep of cfg.proveedores || ['webgpu', 'cpu']) {
    const nombre = ep.name ? ep.name + (ep.deviceId != null ? ` (tarjeta ${ep.deviceId})` : '') : ep;
    try {
      sesion = await ort.InferenceSession.create(path.join(AQUI, cfg.modelo), {
        executionProviders: [ep], graphOptimizationLevel: 'all',
      });
      log(`modelo cargado con ${nombre} en ${Date.now() - t0} ms`);
      return ep;
    } catch (e) { log(`proveedor ${nombre} no disponible: ${String(e.message).slice(0, 70)}`); }
  }
  throw new Error('ningún proveedor de ejecución pudo cargar el modelo');
}

const etiquetas = JSON.parse(fs.readFileSync(path.join(AQUI, 'modelos/config.json'), 'utf8')).id2label;
const ID_PERSONA = Number(Object.entries(etiquetas).find(([, v]) => v === 'person')[0]);

/** RGB plano (HWC uint8) -> tensor CHW float32 normalizado a [0,1]. */
const bufs = new Map();   // uno por tamaño de entrada
function aTensor(rgb, w, h) {
  let buf = bufs.get(`${w}x${h}`);
  if (!buf) bufs.set(`${w}x${h}`, buf = new Float32Array(3 * w * h));
  const plano = w * h;
  for (let i = 0; i < plano; i++) {
    const j = i * 3;
    buf[i] = rgb[j] / 255;
    buf[plano + i] = rgb[j + 1] / 255;
    buf[plano * 2 + i] = rgb[j + 2] / 255;
  }
  return new ort.Tensor('float32', buf, [1, 3, h, w]);
}

/** Tamaño de entrada del detector (deteccion.tam; ver deteccion.mjs). */
let avisoTam = false;
function tamDeteccion() {
  const t = cfg.deteccion?.tam, tam = leerTam(t);
  if (t && !tam && !avisoTam) {
    avisoTam = true;
    log(`deteccion.tam "${t}" no vale (AxH, múltiplos de 32, de 320 a 1920): uso ${LADO}x${LADO}`);
  }
  return tam ?? { w: LADO, h: LADO };
}

async function detectar(rgb, ancho, alto, umbral, w = LADO, h = LADO) {
  const t0 = process.hrtime.bigint();
  const out = await sesion.run({ pixel_values: aTensor(rgb, w, h) });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;

  const lg = out.logits.data, bx = out.pred_boxes.data;
  const nQ = out.logits.dims[1], nC = out.logits.dims[2];
  const dets = [];
  for (let q = 0; q < nQ; q++) {
    // Solo nos interesa la clase persona: evita recorrer las 80 clases.
    const s = 1 / (1 + Math.exp(-lg[q * nC + ID_PERSONA]));
    if (s < umbral) continue;
    const o = q * 4;
    const cx = bx[o], cy = bx[o + 1], w = bx[o + 2], h = bx[o + 3];
    dets.push({
      score: +s.toFixed(3),
      caja: { x: (cx - w / 2) * ancho, y: (cy - h / 2) * alto, w: w * ancho, h: h * alto },
    });
  }
  return { dets, ms };
}

// ------------------------------------------------------- reconocimiento
/** Cada cuántos frames de conteo miramos caras. */
const saltoCaras = (c) =>
  Math.max(1, Math.round((c.fps || 5) / (cfgRostros.fpsCaras || 2)));

/**
 * ¿Quién es la pista que acaba de cruzar?
 *
 * Devuelve null sin ruido en los tres casos normales: no se vio la cara (iba
 * de espaldas), ya se identificó antes, o no se parece a nadie del registro.
 * Que no haya coincidencia NO es un error: la mayoría de la gente que pasa
 * por un lobby no está dada de alta, y así debe ser.
 */
async function identificarPista(est, c, pista, cara, frame, pistas, lb = est.lb) {
  // UNA vez por persona, en cuanto se le ve bien la cara, y con la huella
  // sacada del MISMO fotograma en que se detectó esa cara.
  //
  // Antes se identificaba al cruzar la línea, con la mejor cara guardada de un
  // fotograma anterior pero recortada del letterbox ACTUAL: si la persona se
  // había movido, la huella salía de un recorte desplazado y no se parecía a
  // nadie. Además, quien no cruzaba nunca recibía identidad.
  //
  //   1. ¿Es alguien registrado?       → persona, o «por confirmar» si duda
  //   2. Si no, ¿es un visitante visto?  → el mismo número de antes
  //   3. Si no                          → visitante nuevo
  const ts = new Date().toISOString();
  const umbral = cfgRostros.umbral ?? UMBRAL_COSENO;

  // --- 1. Reunir tomas. Cada pasada suma una; se decide al tener
  // N_MUESTRAS o al pasar MS_MUESTRAS desde la primera (quien cruza rápido
  // no deja tres). Se guarda aparte la mejor para la foto y el recorte.
  // Sin `cara` se decide con las tomas ya guardadas (ver tocaDecidirYa): sirve para
  // reconocer a alguien, no para dar un número nuevo ni plantear una duda.
  const porTiempo = !cara;
  let m = est.muestras.get(pista.id);
  if (porTiempo) {
    m.mirada = true;
    const r = await decidirPista(est, c, pista, pistas, m, ts, umbral, true);
    if (r && r.tipo !== 'espera') return r;
    est.muestras.set(pista.id, m);       // se guardan para sumarlas a la próxima
    return { tipo: 'espera', pronto: true };
  }
  let h0;
  try { h0 = await rostros.huella(lb, cara); }
  catch (e) { log('reconocimiento falló:', e.message); return { tipo: 'espera' }; }
  const q0 = calidadCara(lb, LADO, cara, cfgRostros.calidad);
  if (!m) { m = { lista: [], desde: Date.now(), mejor: null }; est.muestras.set(pista.id, m); }
  m.lista.push({ h: h0, ok: q0.ok, score: cara.score });
  m.pista = { ...pista };              // por si se va antes de decidir
  const punt = cara.caja.w * (q0.frontal || 0.5) * (q0.ok ? 2 : 1);
  if (!m.mejor || punt > m.mejor.punt)
    m.mejor = { punt, lb: Uint8Array.from(lb), cara, frame: Buffer.from(frame), caja: { ...pista.caja },
                // El cuerpo del MISMO instante que esta cara (de la señal alta si
                // la hay). Si se recortara al decidir, segundos después, la pista
                // pudo pasar a otra persona: cara de una y cuerpo de otra.
                cuerpo: recorteCuerpo(est, c, pista.caja, frame) };
  // Con 2 buenas ya se decide: quien sale del cuadro tras dos tomas buenas
  // nunca daba la tercera y su pista moría sin decidir (medido 10-dic-2026).
  const nBuenas = m.lista.filter(x => x.ok).length;
  if (m.lista.length < N_MUESTRAS && nBuenas < 2 && Date.now() - m.desde < MS_MUESTRAS) {
    if (DEPURAR_CALIDAD) log(`${c.id}: pista #${pista.id} toma ${m.lista.length}/${N_MUESTRAS}${q0.ok ? '' : ' (floja: ' + q0.motivos.join(', ') + ')'}`);
    return { tipo: 'espera', pronto: true };
  }
  return decidirPista(est, c, pista, pistas, m, ts, umbral, false);
}

/**
 * Decide quién es una pista con las tomas reunidas en `m`.
 * `alIrse`: el rastreador ya la soltó y no habrá más tomas.
 */
async function decidirPista(est, c, pista, pistas, m, ts, umbral, porTiempo, alIrse = false) {
  est.muestras.delete(pista.id);

  // --- 2. Una huella de todas. Las buenas mandan; si ninguna lo es, con lo
  // que haya se puede reconocer a alguien conocido, pero no dar de alta.
  const buenas = m.lista.filter(x => x.ok);
  const usar = buenas.length ? buenas : m.lista;
  let h = promedio(usar.map(x => x.h));
  // Fuera las que no se parecen al resto: el rastreador pudo cruzar a dos.
  const coherentes = usar.filter(x => coseno(x.h, h) >= umbral);
  if (coherentes.length && coherentes.length < usar.length) h = promedio(coherentes.map(x => x.h));
  if (DEPURAR_CALIDAD) log(`${c.id}: pista #${pista.id} decide con ${coherentes.length || usar.length} de ${m.lista.length} tomas (${buenas.length} buenas)`);
  const { lb, cara, frame } = m.mejor;
  // La ropa en el mismo instante que la mejor cara.
  // La ropa, del mismo recorte que la mejor cara.
  const rc = m.mejor.cuerpo;
  const ropa = rc ? descriptorRopa(rc.rgb, rc.ancho, rc.alto, rc.caja) : null;
  let porRopa = false;

  // Quién era esta pista antes de retirarle el nombre (ver continuidad.mjs).
  const previo = est.previo.get(pista.id);
  let r = null, hallado = null;
  // Tapada, solo se busca entre los registrados: un ID automático sería de cualquiera.
  const libre = caraDescubierta(m.lista.map(x => x.score), CARA_LIBRE);
  // Con solo tomas flojas se pide más parecido: una cara borrosa de un
  // desconocido llegó a dar 0,43 contra la de otro.
  const uVis = (cfgRostros.umbralVisitante ?? umbral) + (buenas.length ? 0 : (cfgRostros.extraFlojas ?? 0.08));
  if (registro?.tamano) {
    const mejor = registro.candidato(h);
    const estado = clasificarCara(mejor?.similitud, { umbral, margen: MARGEN_DUDA, libre, umbralTapada: UMBRAL_TAPADA });
    if (estado) r = { tipo: estado === 'reconocida' ? 'persona' : 'pendiente', estado,
                      id: mejor.id, nombre: mejor.nombre, similitud: mejor.similitud };
    if (porTiempo && r?.tipo === 'pendiente') return { tipo: 'espera' };
    // Dos a la vez con el mismo nombre: se lo queda quien más se parece. La otra
    // sigue sin nombre y se la vuelve a mirar.
    const rival = r && mismoNombreEnEscena(est, pistas, pista.id, r);
    if (r && !dudaVigente(r, libre ? visitantes?.buscar(h, uVis) : null, rival)) r = null;
    if (r && rival) {
      const cede = alIrse || r.similitud <= rival.similitud;
      log(`${c.id}: las pistas #${pista.id} (${r.similitud}) y #${rival.pista} (${rival.similitud}) no pueden ser ${r.nombre} a la vez; se retira de la #${cede ? pista.id : rival.pista}`);
      if (cede) return { tipo: 'espera' };
      soltarIdentidad(est, rival.pista, { perdida: true });
    }
  }
  const vuelta = !r && !libre ? devolverTapada(est, pistas, pista.id) : null;
  if (vuelta) {
    log(`${c.id}: pista #${pista.id} con la cara tapada y sin haberla perdido de vista: sigue siendo ${vuelta.nombre}`);
    vuelta.ultMejora = Date.now();
    return vuelta;
  }
  if (!r && visitantes && !libre) {
    if (DEPURAR_CALIDAD) log(`${c.id}: pista #${pista.id} con la cara tapada: sin ID automático`);
    return { tipo: 'espera' };
  }
  if (!r && visitantes) {
    hallado = visitantes.buscar(h, uVis);
    // Y cada toma buena por separado: una de frente puede reconocerle aunque
    // el promedio (con otra de lado) no llegue. Medido con ChokePoint (25
    // personas que vuelven otro día): 23/25 → 25/25, sin confundir a nadie.
    for (const x of buenas) {
      const y = visitantes.buscar(x.h, uVis);
      if (y && (!hallado || y.similitud > hallado.similitud)) hallado = y;
    }
    // La cara sola no alcanza: ¿se parece algo a alguien visto HOY con la misma ropa?
    if (!hallado && ropa) {
      const pr = visitantes.buscarPorRopa(h, uVis - REBAJA_ROPA, ropa, diaLocal(), ROPA_MISMA);
      if (pr) {
        hallado = pr; porRopa = true;
        log(`${c.id}: pista #${pista.id} → ${Visitantes.rotulo(pr.visitante)} por cara ${pr.similitud.toFixed(2)} + misma ropa hoy ${pr.ropa.toFixed(2)}`);
      }
    }
    // ¿Es quien el rastreador acaba de perder? Misma cámara, se le dejó de
    // ver hace poco, cerca de donde está ahora, con la misma ropa hoy y sin
    // estar ahora en la imagen (dos a la vez son dos personas).
    if (!hallado && ropa && est.vistosVis?.size) {
      const ahora = Date.now(), anc = c.ancho || 640, alt = c.alto || 360;
      const cx = (pista.caja.x + pista.caja.w / 2) / anc, cy = (pista.caja.y + pista.caja.h / 2) / alt;
      const enEscena = new Set([...est.ident.values()].filter(x => x?.tipo === 'visitante').map(x => x.id));
      const recientes = [...est.vistosVis.entries()]
        .filter(([id, u]) => !enEscena.has(id) && ahora - u.t <= SEG_REAPARECE * 1000 &&
                             Math.hypot(u.cx - cx, u.cy - cy) <= DIST_REAPARECE)
        .map(([id, u]) => ({ id, t: u.t }));
      let ra = recientes.length ? visitantes.reaparecido(recientes, ropa, diaLocal(), h, buenas.length > 0, ROPA_MISMA) : null;
      if (!ra) {
        const pronto = recientes.filter(x => ahora - x.t <= SEG_REAPARECE_CORTO * 1000);
        if (pronto.length) ra = visitantes.reaparecido(pronto, ropa, diaLocal(), h, buenas.length > 0, ROPA_REAPARECE_CORTO);
      }
      if (ra) {
        hallado = ra; porRopa = true;
        log(`${c.id}: pista #${pista.id} → ${Visitantes.rotulo(ra.visitante)}: reaparece en el mismo sitio con la misma ropa (${ra.ropa.toFixed(2)}, cara ${ra.similitud.toFixed(2)})`);
      }
    }
    // Misma pista que ya era un visitante: sin otro candidato, sigue siéndolo.
    // Solo si nunca se le perdió de vista: si no, puede ser otra persona.
    if (!hallado && previo?.tipo === 'visitante' && !previo.perdida) {
      hallado = visitantes.mismaPista(previo.id, h, buenas.length > 0);
      if (hallado) {
        porRopa = true;
        log(`${c.id}: pista #${pista.id} → ${Visitantes.rotulo(hallado.visitante)}: la misma pista, sin otro candidato (cara ${hallado.similitud.toFixed(2)})`);
      }
    }
    // Dos a la vista con el mismo ID: se lo queda quien más se parece.
    const rival = hallado && mismoNombreEnEscena(est, pistas, pista.id, { id: hallado.visitante.id });
    if (rival) {
      const cede = alIrse || porRopa || hallado.similitud <= rival.similitud;
      log(`${c.id}: las pistas #${pista.id} (${hallado.similitud}) y #${rival.pista} (${rival.similitud}) no pueden ser ${Visitantes.rotulo(hallado.visitante)} a la vez; se retira de la #${cede ? pista.id : rival.pista}`);
      if (cede) return { tipo: 'espera' };
      soltarIdentidad(est, rival.pista, { perdida: true });
    }
    // Con una mala toma no se da de alta a nadie: se reconoce a quien ya se
    // conoce, pero un visitante NUEVO solo nace de una cara buena. Si no, se
    // espera a la siguiente (la pista se vuelve a mirar en un momento).
    if (!hallado && (porTiempo || !buenas.length)) {
      if (DEPURAR_CALIDAD) log(`${c.id}: pista #${pista.id} sin identificar todavía (${porTiempo ? 'falta otra toma' : 'ninguna toma buena'})`);
      return { tipo: 'espera' };
    }
    // Con pocas tomas buenas se guardan y se espera otra: cada una vuelve a buscarle
    // entre los conocidos antes de darle un número nuevo.
    if (!hallado) {
      const iguales = buenas.filter(x => coherentes.includes(x));
      if (!bastanParaNuevo(iguales.length, alIrse)) {
        if (DEPURAR_CALIDAD) log(`${c.id}: pista #${pista.id} aún sin número nuevo (${iguales.length} tomas buenas)`);
        if (alIrse) return { tipo: 'espera' };
        m.lista = iguales.length ? iguales : buenas.slice(-1);
        est.muestras.set(pista.id, m);
        return { tipo: 'espera', pronto: true };
      }
    }
    r = { tipo: 'visitante', estado: 'visitante', nuevo: !hallado, similitud: hallado?.similitud ?? null };
  }
  if (!r) return null;

  // La foto del momento: para poder ver a quién se refiere cada identificación.
  const anc = c.ancho || 640, alt = c.alto || 360;
  const captura = capturas ? capturas.guardar(frame, {
    camara: c.id, nombre: c.nombre, ts, sentido: 'aparece', pista: pista.id,
    persona: r.tipo === 'persona' ? r.id : null, personaNombre: r.tipo === 'persona' ? r.nombre : null,
    aforo: est.linea.entradas - est.linea.salidas,
    cajas: pistas.map(p => ({ id: p.id, cruza: p.id === pista.id,
      x: p.caja.x / anc, y: p.caja.y / alt, w: p.caja.w / anc, h: p.caja.h / alt })),
  }) : null;

  // El zoom de la cara: recortada del mismo letterbox en que se detectó.
  const caraArchivo = caras?.guardar(lb, cara.caja, { camara: c.id, pista: pista.id, ts }) ?? null;
  const clip = clips?.enCurso?.(c.id) ?? null;

  let mismaVisita = false;
  if (r.tipo === 'visitante') {
    const vecesAntes = hallado?.visitante.veces ?? 0;
    const cuerpo = rc && cuerpos ? cuerpos.guardar(rc.rgb, rc.ancho, rc.alto, rc.caja, { camara: c.id, pista: pista.id, ts }) : null;
    const meta = { ts, camara: c.id, captura, cara: caraArchivo, caraTam: cara.caja.w, clip, ropa, cuerpo,
                   // Reconocido gracias a la ropa: cuenta la visita, pero su cara no se aprende.
                   aprender: !porRopa && buenas.length > 0 && (hallado?.similitud ?? 1) >= Math.min(cfgRostros.umbralAprender ?? 0.55,
                     // A quien ya se confirmó a mano se le aprende también al nivel confirmado.
                     hallado?.visitante.minConfirmado != null ? hallado.visitante.minConfirmado + 0.02 : 1) };
    const v = hallado
      ? visitantes.visto(hallado.visitante.id, h, hallado.similitud, meta)
      : visitantes.nuevo(h, meta);
    r.id = v.id; r.nombre = Visitantes.rotulo(v); r.veces = v.veces;
    // El rastreador la perdió un instante y la reencontró: misma visita.
    mismaVisita = !!hallado && v.veces === vecesAntes;
  }

  if (r.tipo !== 'visitante') mismaVisita = esMismaVisita(previo, r);

  // Una entrada de historial por visita, no una cada vez que el rastreador
  // reencuentra a la misma persona (medido: 59 seguidas del mismo visitante).
  const item = mismaVisita
    ? identificaciones?.ultimaDe(r.id)
    : identificaciones?.agregar({
    ts, camara: c.id, nombreCamara: c.nombre, pista: pista.id,
    estado: r.estado, candidato: { id: r.id, nombre: r.nombre },
    similitud: r.similitud, umbral, veces: r.veces, nuevo: r.nuevo,
    huella: r.estado === 'pendiente' ? h : null,     // solo la duda la necesita
    captura, cara: caraArchivo, clip,
  });

  // Solo en memoria: para poder mejorar la toma mientras siga en cámara y
  // comprobar que sigue siendo la misma persona.
  r.itemId = item?.id ?? null;
  r.porRopa = porRopa;
  r.h0 = h;
  r.tomas = [h];
  r.caraTam = cara.caja.w;
  r.ultMejora = Date.now();
  est.ident.set(pista.id, r);
  if (libre && !porRopa) est.cruzadas?.delete(pista.id);
  est.previo.delete(pista.id);
  // La etiqueta que el panel pone sobre la caja en vivo.
  est.identidades.set(pista.id, r.tipo === 'pendiente' ? `¿${r.nombre}?` : r.nombre);

  const aviso = avisoIdentidad({ camara: c, pista: pista.id, r, itemId: r.itemId, mismaVisita });
  if (aviso) emitir(aviso);

  if (r.tipo === 'pendiente') {
    log(`${c.id}: ¿es ${r.nombre}? (${r.similitud}, umbral ${umbral}) · por confirmar`);
  } else if (r.tipo === 'persona') {
    log(`${c.id}: ${r.nombre} (${r.similitud})`);
  } else {
    log(`${c.id}: ${r.nombre} · ${r.nuevo ? 'nuevo' : `visto ${r.veces} veces (${r.similitud})`}`);
  }
  return r;
}

/**
 * La persona sigue en cámara: si ahora se le ve la cara bastante más grande
 * que en la toma guardada, se guarda el nuevo recorte y, si es un visitante,
 * se suma su huella. Alguien que se queda un rato quieto acaba con una buena
 * toma, que es la que hace falta para ponerle nombre.
 *
 * Antes de sumar nada se comprueba que sea la MISMA persona que se identificó
 * al principio: si el rastreador confundió a dos, sumar la huella mezclaría
 * caras de gente distinta. Si no coincide, se olvida la identidad de esa pista
 * y se la vuelve a identificar desde cero.
 */
async function mejorarToma(est, c, p, r, carasFrame) {
  const toca = tocaMirar(r, Date.now(), MS_MEJORA, TOMAS_PISTA);
  if (!toca) return;
  r.ultMejora = Date.now();
  if (r.tipo !== 'visitante' && r.tipo !== 'persona') return;

  // La cara de ahora: de la lupa si hay señal alta; si no, de la señal baja.
  const t = await caraDePista(est, c, p, carasFrame);
  if (!t) return;
  const q = calidadCara(t.lb, LADO, t.cara, cfgRostros.calidad);
  if (!q.ok) return;                                         // solo tomas buenas

  let h;
  try { h = await rostros.huella(t.lb, t.cara); } catch { return; }
  const umbral = cfgRostros.umbral ?? UMBRAL_COSENO;
  // ¿Sigue siendo la misma persona? Contra lo que ya se sabe de ESTA pista.
  r.tomas ??= [r.h0];
  const s = coseno(h, promedio(r.tomas));
  const tapada = t.cara.score < CARA_LIBRE;
  if (s < umbral && tapada) {
    const yaTapada = r.tapada;
    const que = alTaparse(est, p.id, r, registro?.tamano ? registro.identificar(h, Math.max(umbral, UMBRAL_TAPADA)) : null);
    if (que === 'conserva') {
      if (!yaTapada) log(`${c.id}: la pista #${p.id} se tapó la cara (${s.toFixed(2)}); conserva ${r.nombre} mientras no se la pierda de vista`);
      return;                            // y de esta cara no se aprende
    }
  }
  if (s >= umbral && !tapada) { r.tapada = false; est.cruzadas?.delete(p.id); }   // confirmada por la cara
  if (s < umbral) {
    log(`${c.id}: la pista #${p.id} ya no parece ${r.nombre} (${s.toFixed(2)}); se vuelve a identificar`);
    // Se recuerda quién era: si al volver a mirar la cara no apunta a OTRO
    // conocido, sigue siendo el mismo (el rastreador no la perdió; solo
    // cambió la cara, p. ej. la primera toma era de perfil). Antes nacía un
    // visitante nuevo de la misma pista (160 → 161).
    soltarIdentidad(est, p.id);
    return;
  }
  if (toca === 'vigilar') return;       // sigue siendo la misma; no hace falta más
  if (r.tipo === 'visitante' && t.cara.score < CARA_LIBRE) return;   // tapada: no se aprende
  // El ID se lo dio la ropa: antes de aprender esta cara, tiene que ser la suya.
  if (r.tipo === 'visitante' && r.porRopa && visitantes) {
    const que = visitantes.trasRopa(r.id, h, cfgRostros.umbralAprender ?? 0.55);
    if (que === 'suelta') {
      log(`${c.id}: la pista #${p.id} tenía ${r.nombre} por la ropa, pero su cara es de otra persona; se vuelve a identificar`);
      soltarIdentidad(est, p.id, { perdida: true });
    }
    if (que !== 'confirma') return;
    r.porRopa = false;
  }
  r.tomas.push(h);

  const ts = new Date().toISOString();
  const mayor = t.cara.caja.w > (r.caraTam ?? 0);
  const caraArchivo = mayor ? caras?.guardar(t.lb, t.cara.caja, { camara: c.id, pista: p.id, ts }) ?? null : null;
  if (r.tipo === 'visitante')
    visitantes?.mejorar(r.id, h, s, { ts, cara: caraArchivo, caraTam: mayor ? t.cara.caja.w : 0, clip: clips?.enCurso?.(c.id) ?? null });
  if (mayor) {
    if (r.itemId && caraArchivo) identificaciones?.actualizarCara(r.itemId, caraArchivo);
    r.caraTam = t.cara.caja.w;
  }

  // ¿Era en realidad otro visitante? Con varias tomas la huella es más fiable
  // que la primera decisión. Solo se corrige a quien NACIÓ en esta pista (un
  // visitante nuevo que resultó repetido): a uno ya conocido no se le toca.
  if (r.tipo === 'visitante' && r.nuevo && visitantes && r.tomas.length >= 3) {
    const prom = promedio(r.tomas);
    const uVis = cfgRostros.umbralVisitante ?? umbral;
    const otro = visitantes.buscar(prom, uVis, r.id);
    // buscar ya exige el umbral (el propio de cada visitante) y salta a los
    // marcados como «no es el mismo».
    if (otro) {
      const d = fusionarVisitantes(r.id, otro.visitante.id);
      if (d) {
        log(`${c.id}: pista #${p.id} era ${Visitantes.rotulo(d)} (${otro.similitud.toFixed(2)} con ${r.tomas.length} tomas); el nuevo número se une a él`);
        r.id = d.id; r.nombre = Visitantes.rotulo(d); r.nuevo = false; r.veces = d.veces;
      }
    }
  }
}

/**
 * Copia el trozo del fotograma donde está la persona (con margen), de la
 * señal alta si está fresca. Solo ese trozo: copiar el fotograma alto entero
 * en cada toma serían 6 MB.
 * Devuelve { rgb, ancho, alto, caja } con la caja en coordenadas del trozo.
 */
function recorteCuerpo(est, c, cajaBaja, frame) {
  const anc = c.ancho || 640, alt = c.alto || 360;
  const alta = est.lupa?.fresco();
  const src = alta ? alta.rgb : frame, W = alta ? est.lupa.ancho : anc, H = alta ? est.lupa.alto : alt;
  const kx = W / anc, ky = H / alt;
  const b = { x: cajaBaja.x * kx, y: cajaBaja.y * ky, w: cajaBaja.w * kx, h: cajaBaja.h * ky };
  const mx = b.w * 0.15, my = b.h * 0.06;
  const x0 = Math.max(0, Math.floor(b.x - mx)), y0 = Math.max(0, Math.floor(b.y - my));
  const x1 = Math.min(W, Math.ceil(b.x + b.w + mx)), y1 = Math.min(H, Math.ceil(b.y + b.h + my));
  const w = x1 - x0, h = y1 - y0;
  if (w < 8 || h < 16) return null;
  const rgb = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) src.copy ? src.copy(rgb, y * w * 3, ((y0 + y) * W + x0) * 3, ((y0 + y) * W + x1) * 3)
                                       : rgb.set(src.subarray(((y0 + y) * W + x0) * 3, ((y0 + y) * W + x1) * 3), y * w * 3);
  return { rgb, ancho: w, alto: h, caja: { x: b.x - x0, y: b.y - y0, w: b.w, h: b.h } };
}

/**
 * Grabación mixta. La baja (`<id>-baja`) se graba siempre; la alta, en trozos
 * de 1 min, y aquí se borran los trozos en los que no hubo nadie. Se deja un
 * margen alrededor de cada tramo con gente (antes y después), así el vídeo en
 * alta empieza un poco antes de que aparezca la persona.
 * Solo se tocan trozos ya cerrados (más de 3 min) y de cámaras que graban.
 */
const MARGEN_ALTA_MS = (cfg.grabacion?.margenAltaSeg ?? 30) * 1000;
function podarAlta() {
  const base = path.join(AQUI, 'grabaciones');
  for (const c of cfg.camaras) {
    if (c.grabar === false) continue;
    const dir = path.join(base, c.id);
    let archivos;
    try { archivos = fs.readdirSync(dir).filter(n => n.endsWith('.mp4')); } catch { continue; }
    // Solo desde que existe la copia baja: lo grabado antes no tiene otra copia.
    let desdeBaja = Infinity;
    try {
      for (const n of fs.readdirSync(path.join(base, c.id + '-baja'))) {
        const mb = n.match(/^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/);
        if (mb) desdeBaja = Math.min(desdeBaja, new Date(+mb[1], +mb[2] - 1, +mb[3], +mb[4], +mb[5], +mb[6]).getTime());
      }
    } catch { continue; }
    const ahora = Date.now();
    const tramos = actividad.listar(c.id, new Date(ahora - 8 * 86400000).toISOString())
      .map(t => ({ ini: Date.parse(t.ini) - MARGEN_ALTA_MS, fin: Date.parse(t.fin) + MARGEN_ALTA_MS }));
    let borrados = 0, libres = 0;
    for (const n of archivos) {
      const p = path.join(dir, n);
      let st; try { st = fs.statSync(p); } catch { continue; }
      if (ahora - st.mtimeMs < 3 * 60000) continue;               // aún se escribe
      // Inicio desde el nombre (2026-12-04_10-27-51-979238), en hora local.
      const m = n.match(/^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/);
      if (!m) continue;
      const ini = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
      const fin = st.mtimeMs;
      if (ini < desdeBaja + 60000) continue;                      // sin copia baja
      if (tramos.some(t => t.fin >= ini && t.ini <= fin)) continue;  // hubo gente
      try { fs.unlinkSync(p); borrados++; libres += st.size; } catch {}
    }
    if (borrados) log(`grabación ${c.id}: ${borrados} trozo(s) en alta sin gente borrados (${(libres / 1e6).toFixed(0)} MB); la baja sigue completa`);
  }
}

/**
 * Comprueba que MediaMTX siga teniendo las rutas de cada cámara y, si falta
 * alguna, las vuelve a declarar. Solo avisa cuando cambia el motivo del
 * fallo, para no llenar el registro mientras MediaMTX está caído.
 */
let avisoRutas = '';
async function vigilarRutas() {
  for (const c of (cfg.camaras || []).filter(x => x.rtspCamara || x.origen === 'rtmp')) {
    try {
      const falta = !(await medios.configurada(c.id)) ||
                    (c.grabar !== false && !(await medios.configurada(`${c.id}-baja`)));
      if (falta) {
        await medios.declarar(c);
        log(`${c.id}: MediaMTX había perdido su ruta (¿se reinició?); declarada de nuevo`);
      }
      avisoRutas = '';
    } catch (e) {
      if (e.message !== avisoRutas) log(`no se pudo comprobar la ruta de ${c.id} en MediaMTX: ${e.message}`);
      avisoRutas = e.message;
    }
  }
}

/**
 * El router puede dar otra dirección a una cámara tras cualquier corte. Mientras
 * funciona se aprende su identificador de red; si se cae, se busca ese mismo
 * aparato en la red y se sigue con su dirección nueva, sin que nadie toque nada.
 */
async function aprenderCamaras() {
  for (const c of (cfg.camaras || []).filter(x => x.rtspCamara && !x.mac && camaras.get(x.id)?.estado === 'activa')) {
    const mac = await aprenderMac(c.rtspCamara);
    if (!mac) continue;
    c.mac = mac;
    guardarConfig(RUTA_CFG, cfg);
    log(`${c.id}: identificador de red aprendido; si cambia de dirección se la buscará`);
  }
}

const buscando = new Set();
async function relocalizar(c) {
  if (!c.rtspCamara || !c.mac || buscando.has(c.id)) return;
  buscando.add(c.id);
  try {
    const ip = await buscarCamara({ url: c.rtspCamara, mac: c.mac });
    // Mientras se buscaba pudieron editarla o borrarla desde el panel.
    if (!ip || !cfg.camaras.includes(c)) return;
    c.rtspCamara = cambiarHost(c.rtspCamara, ip);
    await medios.declarar(c);
    guardarConfig(RUTA_CFG, cfg);
    log(`${c.id}: la cámara cambió de dirección; ahora está en ${ip}`);
  } catch (e) { log(`${c.id}: no se pudo buscar la cámara: ${e.message}`); }
  finally { buscando.delete(c.id); }
}

/** La cara de la pista `p` en este momento: { cara, lb } o null. */
async function caraDePista(est, c, p, carasFrame) {
  const alta = est.lupa?.fresco();
  if (alta) {
    const anc = c.ancho || 640, alt = c.alto || 360;
    const info = recortar(alta.rgb, est.lupa.ancho, est.lupa.alto, zonaCabeza(p.caja, anc, alt), anc, alt, est.lbLupa);
    const enLupa = await rostros.detectar(est.lbLupa);
    const cara = enLupa.filter(f => { const cv = deLupa(f.caja, info);
                                      return f.caja.w >= CARA_MIN && centroDentro(cv, p.caja) && caraPlausible(cv, p.caja, f.puntos, f.caja.w) && esSuya(cv, p, est.pistasAhora); })
                       .sort((a, b) => b.caja.w - a.caja.w)[0];
    if (cara) { cara.paso = info.escala; return { cara, lb: est.lbLupa }; }
  }
  const cara = carasFrame.find(f => { const cv = deLetterbox(f.caja, est.lbInfo);
                                      return f.caja.w >= CARA_MIN && centroDentro(cv, p.caja) && caraPlausible(cv, p.caja, f.puntos, f.caja.w) && esSuya(cv, p, est.pistasAhora); });
  return cara ? { cara, lb: est.lb } : null;
}

/**
 * Une el visitante `origen` al `destino` y lo refleja en todo: historial,
 * actividad y quien esté ahora en cámara. Lo usan el panel («Sí, es la
 * misma») y la corrección automática de arriba.
 */
function fusionarVisitantes(origen, destino) {
  const d = visitantes?.unir(origen, destino);
  if (!d) return null;
  const rot = Visitantes.rotulo(d);
  const n = identificaciones?.reasignar(origen, d.id, rot) ?? 0;
  actividad.renombrarVisitante(origen, d.id);
  for (const e of camaras.values())
    if (e.vistosVis?.has(origen)) { e.vistosVis.set(d.id, e.vistosVis.get(origen)); e.vistosVis.delete(origen); }
  for (const e of camaras.values()) if (e.vistosVis?.has(origen)) { e.vistosVis.set(d.id, e.vistosVis.get(origen)); e.vistosVis.delete(origen); }
  for (const e of camaras.values())
    for (const [k, x] of e.ident)
      if (x.tipo === 'visitante' && (x.id === origen || x.id === d.id)) { x.id = d.id; x.nombre = rot; e.identidades.set(k, rot); }
  log(`visitante ${origen} unido a ${d.id} (${d.tomas} tomas, ${n} entrada(s) de historial)`);
  return d;
}

/** ¿El centro de la caja `a` cae dentro de la caja `b`? */
/**
 * ¿Puede ser de verdad la cara de esta persona? YuNet a veces ve «caras» en
 * el estampado de un polo o en una nuca (medido: un polo turquesa de espaldas
 * se dio de alta como visitante y luego «se parecía» a medio mundo). Una cara
 * real está arriba en la caja de la persona, no ocupa todo su ancho, y tiene
 * los ojos por encima de la nariz y la nariz por encima de la boca.
 * `cv` = caja de la cara en coordenadas del vídeo; `pts` = sus 5 puntos en
 * las coordenadas en que se detectó (solo se usa su orden, no su escala).
 */
/**
 * ¿Es la cara de `p` o la de alguien pegado a ella? Un niño delante de su
 * madre: la caja del niño contiene también la cara de la madre, y esa cara
 * acababa siendo «del niño» (Visitante 129 y 130: la misma mujer, dos números).
 * La cara es de la pista cuya cabeza esperada (arriba al centro de su caja)
 * queda más cerca, medido en anchos de caja.
 */
function esSuya(cv, p, pistas) {
  if (!pistas?.length) return true;
  const fx = cv.x + cv.w / 2, fy = cv.y + cv.h / 2;
  const lejania = q => Math.hypot(fx - (q.caja.x + q.caja.w / 2), fy - (q.caja.y + q.caja.w * 0.35)) / Math.max(q.caja.w, 1);
  const mia = lejania(p);
  return !pistas.some(q => q.id !== p.id && centroDentro(cv, q.caja) && lejania(q) < mia * 0.8);
}

function caraPlausible(cv, persona, pts, ancho) {
  const cy = cv.y + cv.h / 2;
  // Arriba: el centro de la cara en el 40 % superior (la caja se corta a veces por arriba).
  if (cy > persona.y + persona.h * 0.4) return false;
  if (cv.w > persona.w * 0.8) return false;
  if (pts?.length >= 5) {
    const [od, oi, nariz, bd, bi] = pts;
    const ojos = (od[1] + oi[1]) / 2, boca = (bd[1] + bi[1]) / 2;
    if (!(ojos < nariz[1] && nariz[1] < boca)) return false;
    // Ojos separados lo normal: ni pegados ni en los bordes.
    const sep = Math.abs(oi[0] - od[0]) / ancho;
    if (sep < 0.2 || sep > 0.75) return false;
  }
  return true;
}

const centroDentro = (a, b) => {
  const x = a.x + a.w / 2, y = a.y + a.h / 2;
  return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
};

/** Alta desde la cámara: la persona se pone delante y se registra en vivo. */
async function altaDesdeCamara(est, id, nombre, extra) {
  if (!rostros?.activo) throw new Error('reconocimiento facial desactivado');
  if (!est.rgbUltimo) throw new Error('aún no hay imagen de esa cámara');

  const lb = new Uint8Array(LADO * LADO * 3);
  aLetterbox(est.rgbUltimo, est.cfg.alto || 360, est.cfg.ancho || 640, lb);
  const caras = await rostros.detectar(lb);
  if (!caras.length) throw new Error('no se ve ninguna cara: acércate y mira a la cámara');

  // La más grande: la persona que se está dando de alta es la que está cerca.
  caras.sort((a, b) => b.caja.w * b.caja.h - a.caja.w * a.caja.h);
  const h = await rostros.huella(lb, caras[0]);
  return { ...registro.alta(id, nombre, h, extra), confianzaCara: caras[0].score };
}

/** Alta desde una foto subida: la foto se lee en memoria y se descarta, solo queda la huella. */
async function altaDesdeFoto(id, nombre, imagen, extra) {
  if (!rostros?.activo) throw new Error('reconocimiento facial desactivado');
  const lb = await fotoALetterbox(decodificarImagen(imagen), path.join(AQUI, 'ffmpeg.exe'));
  const cara = elegirCara(await rostros.detectar(lb));
  const h = await rostros.huella(lb, cara);
  return { ...registro.alta(id, nombre, h, extra), confianzaCara: cara.score };
}

// ---------------------------------------------------------------- cámara
function arrancarCamara(c) {
  const est = {
    cfg: c,
    tracker: new Tracker({
      alto: c.umbral ?? 0.5, bajo: 0.2, iouMin: 0.15, segPerdido: 2,
      // Objetos quietos con silueta de persona (ropa, mochilas). Se apaga con
      // filtroQuietos:{activo:false} en la config.
      filtroQuietos: cfg.filtroQuietos?.activo ?? true,
      segQuieto: cfg.filtroQuietos?.seg ?? 3,
      scoreQuieto: cfg.filtroQuietos?.scoreMin ?? 0.6,
    }),
    linea: new LineaConteo(c.linea?.a, c.linea?.b, c.linea?.margen,
                           c.linea?.porCaja, c.linea?.confirmar, c.umbral ?? 0.5),
    estado: 'conectando',
    fps: 0, ms: 0, personas: 0, pistas: 0,
    desde: new Date().toISOString(),
    ultimoFrame: null,
    ultimoMs: 0,           // Date.now() del último fotograma (para el vigía)
    fallos: 0,             // intentos seguidos sin imagen (espera creciente)
    erroresVistos: new Set(),  // líneas de error ya anotadas en esta caída

    // --- reconocimiento facial ---
    mejorCara: rostros ? new MejorCara() : null,
    // Búfer propio por cámara: aLetterbox escribe aquí y el contenido tiene
    // que sobrevivir hasta que se saque la huella, así que no puede compartirse.
    lb: rostros ? new Uint8Array(LADO * LADO * 3) : null,
    lbInfo: null,
    carasAhora: 0,
    reconocidos: 0,
    // Nombre de quien se identificó, por pista. Se llena al cruzar y vive
    // mientras la pista exista, para que el visor pueda rotular la caja sin
    // volver a reconocer en cada frame.
    identidades: new Map(),
    // Quién es cada pista (persona, duda o visitante). Se decide una vez.
    ident: new Map(),
    muestras: new Map(),   // tomas reunidas por pista hasta decidir quién es
    previo: new Map(),     // quién era una pista a la que se le retiró el nombre
    nFrame: 0,
    rgbUltimo: null,       // último frame crudo, para dar de alta desde la API
    // Señal alta solo para las caras (ver reconocimiento/lupa.mjs).
    lupa: rostros && c.rtspAnalisis ? new Lupa({
      ffmpeg: path.join(AQUI, 'ffmpeg.exe'), url: c.rtspAnalisis,
      ancho: c.analisis?.ancho || 1920,
      alto: c.analisis?.alto || Math.round((c.analisis?.ancho || 1920) * (c.alto || 360) / (c.ancho || 640) / 2) * 2,
      fps: c.analisis?.fps || 3, log: (...a) => log(c.id, ...a),
    }) : null,
    lbLupa: rostros && c.rtspAnalisis ? new Uint8Array(LADO * LADO * 3) : null,
  };
  est.lupa?.iniciar();
  camaras.set(c.id, est);

  const det = tamDeteccion();
  const propio = det.w !== LADO || det.h !== LADO;
  if (propio) log(`${c.id}: detección a ${det.w}x${det.h}`);

  const lanzar = () => {
    // ffmpeg decodifica y reescala a 640x640 (deformando aspecto, igual que
    // hace el preprocesador de RT-DETR) y escupe RGB crudo por stdout. Con
    // deteccion.tam, al tamaño de entrada del detector (ver tamDeteccion).
    // Fuente: RTSP normalmente, o "webcam:<nombre>" para probar y para
    // enseñar el sistema funcionando sin instalar ninguna cámara.
    // -timeout (µs): si la conexión se queda colgada sin datos, ffmpeg sale
    // a los 10 s y se reintenta, en vez de esperar para siempre.
    const entrada = c.rtsp.startsWith('webcam:')
      ? ['-f', 'dshow', '-video_size', '1280x720', '-i', `video=${c.rtsp.slice(7)}`]
      : ['-rtsp_transport', 'tcp', '-timeout', '10000000', '-fflags', '+genpts', '-i', c.rtsp];

    const ff = spawn(path.join(AQUI, 'ffmpeg.exe'), [
      '-hide_banner', '-loglevel', 'warning',
      ...entrada,
      '-an',
      '-vf', `fps=${c.fps || 5},scale=${det.w}:${det.h}`,
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
    ]);

    const tam = det.w * det.h * 3;
    let acc = Buffer.alloc(0);
    let ocupado = false, ultimo = 0;

    ff.stdout.on('data', async trozo => {
      acc = acc.length ? Buffer.concat([acc, trozo]) : trozo;
      while (acc.length >= tam) {
        const bruto = acc.subarray(0, tam);
        acc = acc.subarray(tam);

        // Si el modelo va más lento que el flujo, descartamos frames en vez
        // de encolarlos: para vigilancia siempre importa el presente.
        if (ocupado) continue;
        ocupado = true;
        try {
          const ahora = Date.now();
          const dt = ultimo ? (ahora - ultimo) / 1000 : 0;
          ultimo = ahora;

          est.tracker.alto = c.umbral ?? 0.5;
          const { dets, ms } = await detectar(bruto, c.ancho || 640, c.alto || 360, 0.2, det.w, det.h);
          // Lo demás (ropa, caras, clips, capturas) trabaja sobre 640x640.
          const frame = propio ? reducir(bruto, det.w, det.h) : bruto;

          // Color de ropa de cada detección, para que el rastreador pueda
          // reconocer a quien vuelve tras una oclusión en vez de contarla
          // como persona nueva. Las cajas vienen en coordenadas del vídeo
          // (640x360) y el frame está aplastado a 640x640: hay que escalar.
          const kx = LADO / (c.ancho || 640), ky = LADO / (c.alto || 360);
          for (const d of dets) {
            d.ropa = describir(frame, LADO, LADO, {
              x: d.caja.x * kx, y: d.caja.y * ky,
              w: d.caja.w * kx, h: d.caja.h * ky,
            });
          }

          const pistas = est.tracker.actualizar(dets, dt);
          // A quien se dejó de ver se le retira el nombre hasta verle la cara.
          for (const x of revisarContinuidad(est, pistas))
            log(`${c.id}: pista #${x.pista} se perdió de vista; ${x.nombre} se confirma otra vez por la cara`);
          for (const x of revisarCruces(est, pistas))
            log(`${c.id}: pista #${x.pista} se cruzó con otra persona con la cara tapada; se le retira ${x.nombre}`);
          // Las pistas que el sistema da por personas. El rastreador
          // conserva otras más flojas para no perder a quien pasa tras un
          // obstáculo, pero esas no son gente: ni se cuentan, ni disparan
          // una grabación.
          // Firme = confianza suficiente Y no es un objeto quieto. Los objetos ni
          // se cuentan, ni disparan un clip, ni pueden dar un cruce.
          const firmes = pistas.filter(p => p.score >= (c.umbral ?? 0.5) && !p.objeto);
          est.pistasAhora = firmes;
          actividad.observar(c.id, firmes.length);
          const visEnImagen = new Set(firmes.map(p => est.ident.get(p.id))
            .filter(r => r?.tipo === 'visitante').map(r => r.id));
          actividad.observarVisitantes(c.id, visEnImagen);
          // Dónde y cuándo se vio por última vez a cada visitante (para
          // reconocer al que reaparece) y quiénes coinciden a la vez.
          if (visitantes) {
            est.vistosVis ??= new Map();
            const t = Date.now(), anc = c.ancho || 640, alt = c.alto || 360;
            for (const p of firmes) {
              const r = est.ident.get(p.id);
              if (r?.tipo === 'visitante')
                est.vistosVis.set(r.id, { t, cx: (p.caja.x + p.caja.w / 2) / anc, cy: (p.caja.y + p.caja.h / 2) / alt });
            }
            for (const [id, u] of est.vistosVis) if (t - u.t > SEG_REAPARECE * 1000) est.vistosVis.delete(id);
            if (visEnImagen.size > 1) {
              const k = [...visEnImagen].sort().join(',');
              if (k !== est.juntosClave) { est.juntosClave = k; visitantes.juntos([...visEnImagen]); }
            }
          }
          const cruces = est.linea.revisar(pistas.filter(p => !p.objeto), c.ancho || 640, c.alto || 360);

          if (est.fallos) {
            log(`${c.id}: señal de vuelta tras ${est.fallos} intento(s)`);
            emitir({ tipo: 'camara_recuperada', camara: c.id, nombre: c.nombre });
            est.fallos = 0;
            est.erroresVistos.clear();
          }
          est.ultimoMs = Date.now();
          est.ms = Math.round(ms);
          est.fps = dt > 0 ? +(1 / dt).toFixed(1) : 0;
          // Personas = pistas firmes, no detecciones sueltas: una deteccion
          // parpadeante no es una persona mas.
          est.personas = firmes.length;
          est.pistas = pistas.length;
          est.estado = 'activa';
          est.ultimoFrame = new Date().toISOString();
          est.nFrame++;

          // El clip decide solo si abre, sigue o cierra. Se le pasa cada
          // frame, pero solo codifica mientras hay gente delante.
          //
          // Solo las pistas FIRMES cuentan como gente. Con las flojas, el
          // aparato grababa sin parar la sala vacía: tres clips seguidos de
          // veinte segundos, cerrados por tope, sin nadie delante.
          clips?.frame(c.id, frame, firmes, { nombre: c.nombre });

          // Cajas al visor, y limpieza de los nombres de pistas que ya no están.
          emitirPistas(c.id, c.ancho || 640, c.alto || 360, pistas,
                       est.identidades, c.umbral ?? 0.5);
          if (est.identidades.size) {
            // El nombre dura lo que dura la identidad: si se borrara al dejar de
            // verse un instante, la pista volvería identificada pero sin nombre.
            for (const k of est.identidades.keys())
              if (!est.ident.has(k)) est.identidades.delete(k);
          }

          // --- caras: a menos fps que el conteo -------------------------
          // No hace falta mirar la cara en cada frame. La persona está varios
          // segundos en escena y solo necesitamos UNA toma buena; a 2 fps
          // sobra, y así el detector de caras no le quita tiempo al conteo,
          // que sí tiene que ir a 5 fps para que el rastreador no pierda a
          // nadie.
          if (rostros?.activo && est.nFrame % saltoCaras(c) === 0) {
            est.rgbUltimo = Buffer.from(frame);
            est.lbInfo = aLetterbox(frame, c.alto || 360, c.ancho || 640, est.lb);
            const caras = await rostros.detectar(est.lb);
            est.carasAhora = caras.length;
            // Las caras salen en coordenadas del letterbox; las pistas viven
            // en las del vídeo original. Sin esta conversión no se cruzan.
            est.mejorCara.observar(
              caras.map(f => ({ ...f, caja: deLetterbox(f.caja, est.lbInfo) })), pistas);
            est.mejorCara.podar(pistas.map(p => p.id));

            // Identificar a cada persona en cuanto se le ve bien la cara. La
            // cara y el letterbox son de ESTE fotograma, así que la huella sale
            // bien alineada. Una sola vez por pista.
            if (registro || visitantes) {
              for (const p of pistas) {
                const ya = est.ident.get(p.id);
                if (ya && ya.tipo !== 'nada' && ya.tipo !== 'espera') { await mejorarToma(est, c, p, ya, caras); continue; }
                if (ya && !(ya.tipo === 'espera' && Date.now() >= ya.hasta)) continue;
                if (p.objeto || p.score < (c.umbral ?? 0.5)) continue;
                // Con señal alta: la cabeza recortada de ahí y ampliada.
                const alta = est.lupa?.fresco();
                if (alta) {
                  const anc = c.ancho || 640, alt = c.alto || 360;
                  const info = recortar(alta.rgb, est.lupa.ancho, est.lupa.alto,
                                        zonaCabeza(p.caja, anc, alt), anc, alt, est.lbLupa);
                  const enLupa = await rostros.detectar(est.lbLupa);
                  const caraL = enLupa.filter(f => { const cv = deLupa(f.caja, info);
                                        return f.caja.w >= CARA_MIN && centroDentro(cv, p.caja) && caraPlausible(cv, p.caja, f.puntos, f.caja.w) && esSuya(cv, p, est.pistasAhora); })
                                      .sort((a, b) => b.caja.w - a.caja.w)[0];
                  const realL = caraL ? caraL.caja.w / info.escala : 0;   // px reales en la señal alta
                  if (DEPURAR_CALIDAD) log(`${c.id}: lupa #${p.id} ×${info.aumento.toFixed(1)} → ${caraL ? Math.round(caraL.caja.w) + ' px (' + Math.round(realL) + ' reales)' : 'sin cara'}`);
                  // Más lejos que distanciaMax: no se identifica (cara chica = errores).
                  if (caraL && realL < ANCHO_REAL_MIN * est.lupa.ancho / 1920) continue;
                  if (caraL) {
                    caraL.paso = info.escala;   // para medir la nitidez a la resolución real
                    const r = await identificarPista(est, c, p, caraL, frame, pistas, est.lbLupa);
                    if (!r || r.tipo === 'espera') est.ident.set(p.id, { tipo: 'espera', hasta: Date.now() + (r?.pronto ? 0 : MS_REINTENTO) });
                    continue;
                  }
                }
                const cara = caras.find(f => { const cv = deLetterbox(f.caja, est.lbInfo);
                                  return f.caja.w >= CARA_MIN && centroDentro(cv, p.caja) && caraPlausible(cv, p.caja, f.puntos, f.caja.w) && esSuya(cv, p, est.pistasAhora); });
                if (!cara) {
                  if (tocaDecidirYa(est.muestras.get(p.id), Date.now(), MS_MUESTRAS)) {
                    const r = await identificarPista(est, c, p, null, frame, pistas);
                    if (r.tipo === 'espera') est.ident.set(p.id, { tipo: 'espera', hasta: 0 });
                  }
                  continue;
                }
                if (cara.caja.w * 1920 / (c.ancho || 640) < ANCHO_REAL_MIN) continue;
                const r = await identificarPista(est, c, p, cara, frame, pistas);
                if (!r || r.tipo === 'espera') est.ident.set(p.id, { tipo: 'espera', hasta: Date.now() + (r?.pronto ? 0 : MS_REINTENTO) });
              }
            }
          }

          // Se olvida la identidad de las pistas que el rastreador ya soltó del
          // todo (ni activas ni en su memoria de oclusiones). Mientras sigan
          // ahí, quien pasa tras una columna vuelve con la misma identidad.
          // (También si solo quedan tomas: cada una guarda dos imágenes de 1,2 MB.)
          if (est.ident.size || est.muestras.size || est.previo.size) {
            const vivas = new Set([...est.tracker.pistas, ...est.tracker.memoria].map(p => p.id));
            // Quien se fue con dos tomas buenas también recibe su número.
            for (const [k, m] of [...est.muestras])
              if (!vivas.has(k) && !est.ident.get(k)?.id && bastanParaNuevo(m.lista.filter(x => x.ok).length, true))
                await decidirPista(est, c, m.pista, est.tracker.pistas, m, new Date().toISOString(), cfgRostros.umbral ?? UMBRAL_COSENO, false, true);
            for (const k of est.ident.keys()) if (!vivas.has(k)) est.ident.delete(k);
            for (const k of est.muestras.keys()) if (!vivas.has(k)) est.muestras.delete(k);
            for (const k of est.previo.keys()) if (!vivas.has(k)) est.previo.delete(k);
          }

          for (const cr of cruces) {
            const ev = {
              tipo: 'cruce', camara: c.id, nombre: c.nombre,
              sentido: cr.sentido, pista: cr.id, confianza: cr.score,
              entradas: est.linea.entradas, salidas: est.linea.salidas,
              aforo: est.linea.entradas - est.linea.salidas,
            };

            // El cruce es el momento de identificar: una sola vez por persona,
            // no una vez por frame. Esa diferencia es la que hace que esto
            // quepa en la CPU que sobra.
            // Quién es se decidió al aparecer (identificarPista); aquí solo se
            // anota en el evento. Una duda no es una identificación.
            const ident = est.ident.get(cr.id) || null;
            const quien = ident?.tipo === 'persona' ? ident : null;
            if (ident?.tipo === 'pendiente')
              ev.dudosa = { persona: ident.id, personaNombre: ident.nombre, similitud: ident.similitud };
            if (ident?.tipo === 'visitante') { ev.visitante = ident.id; ev.visitanteAlias = ident.nombre; }
            if (quien) {
              ev.persona = quien.id;
              ev.personaNombre = quien.nombre;
              ev.similitud = quien.similitud;
              est.reconocidos++;
              est.identidades.set(cr.id, quien.nombre);
            }

            // El momento. Se guarda el frame entero, no un recorte: para
            // juzgar un conteo dudoso hace falta ver el contexto — quién más
            // había, por dónde iba. La caja de quien cruzó va aparte, en el
            // índice, y el panel la dibuja encima.
            if (capturas) {
              const anc = c.ancho || 640, alt = c.alto || 360;
              ev.captura = capturas.guardar(frame, {
                camara: c.id, nombre: c.nombre, ts: new Date().toISOString(),
                sentido: cr.sentido, pista: cr.id,
                persona: quien?.id ?? null, personaNombre: quien?.nombre ?? null,
                aforo: est.linea.entradas - est.linea.salidas,
                cajas: pistas.map(p => ({
                  id: p.id, cruza: p.id === cr.id,
                  x: p.caja.x / anc, y: p.caja.y / alt,
                  w: p.caja.w / anc, h: p.caja.h / alt,
                })),
              });
            }

            emitir(ev);
            log(`${c.id}: ${cr.sentido} (pista #${cr.id})` +
                (quien ? ` · ${quien.nombre} (${quien.similitud})` : '') +
                ` · aforo ${est.linea.entradas - est.linea.salidas}`);
          }
        } catch (e) { log(c.id, 'error:', e.message); }
        finally { ocupado = false; }
      }
    });

    // Mientras la cámara está caída, cada intento repetía las mismas tres
    // líneas de error cada 5 s (miles al día). Se anota el error del primer
    // intento y, después, solo si cambia.
    // Línea a línea: ffmpeg parte un mismo error en trozos distintos cada vez.
    ff.stderr.on('data', d => {
      for (const linea of d.toString().split(/\r?\n/)) {
        const t = linea.trim();
        if (!t) continue;
        const k = t.replace(/@ [0-9a-f]+/g, '').slice(0, 120);
        if (est.fallos && est.erroresVistos.has(k)) continue;
        est.erroresVistos.add(k);
        log(c.id, 'ffmpeg:', t.slice(0, 120));
      }
    });
    ff.on('error', e => log(c.id, 'no se pudo lanzar ffmpeg:', e.message));

    alTerminar(ff, code => {
      // Si la cámara se ha dado de baja, esto NO es una caída: es que la
      // hemos matado nosotros. Sin esta comprobación el bucle de reintento
      // la resucita cada cinco segundos para siempre.
      if (est.parando) { log(c.id, 'ffmpeg cerrado por baja de la cámara'); return; }

      est.estado = 'caida';
      est.fallos++;
      est.tracker.interrumpir();   // al volver puede haber otra persona en el mismo sitio
      // UN evento por caída, no uno por intento: antes, una noche sin cámara
      // eran miles de «camara_caida» que echaban del histórico (tope 5000)
      // a los cruces de verdad, y se mandaban todos a la nube y a los webhooks.
      if (est.fallos === 1) emitir({ tipo: 'camara_caida', camara: c.id, nombre: c.nombre, codigo: code });
      // Espera creciente: 5, 10, 20, 40, 60 s… Vuelve a 5 en cuanto hay imagen.
      const seg = Math.min(60, 5 * 2 ** (est.fallos - 1));
      if (est.fallos === 1 || est.fallos % 30 === 0)
        log(c.id, `sin imagen (ffmpeg ${code}, intento ${est.fallos}); reintento en ${seg} s`);
      // Al segundo fallo seguido, y luego cada cinco: ¿cambió de dirección?
      if (est.fallos % 5 === 2) relocalizar(c);
      setTimeout(() => { if (!est.parando) lanzar(); }, seg * 1000);
    });

    est.proc = ff;
  };

  lanzar();
  log(`cámara ${c.id} (${c.nombre}) arrancada`);
}

// ---------------------------------------------------------------- API
const json = (res, obj, cod = 200) => {
  // CORS no va aquí: lo pone atender() según el origen (api-seguridad.mjs).
  res.writeHead(cod, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj, null, 2));
};

/**
 * Sirve un mp4 con soporte de Range.
 *
 * Hace falta de verdad: sin responder 206 a las peticiones parciales, el
 * <video> de Chrome no deja mover la barra de reproducción, y en algunos
 * casos ni arranca — pide los últimos bytes para leer el índice y, si
 * recibe el archivo entero con un 200, se rinde.
 */
function servirVideo(req, res, p) {
  let tam;
  try { tam = fs.statSync(p).size; }
  catch { return json(res, { error: 'clip no encontrado' }, 404); }

  const cab = {
    'Content-Type': 'video/mp4',
    'Accept-Ranges': 'bytes',
    // Un clip nunca cambia, pero caduca al podarse: se cachea un rato.
    'Cache-Control': 'private, max-age=600',
  };

  const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (!r) {
    res.writeHead(200, { ...cab, 'Content-Length': tam });
    return fs.createReadStream(p).pipe(res);
  }

  // "bytes=-500" significa los últimos 500, no "desde el principio hasta 500".
  let ini, fin;
  if (r[1] === '') { fin = tam - 1; ini = Math.max(0, tam - Number(r[2])); }
  else { ini = Number(r[1]); fin = r[2] === '' ? tam - 1 : Math.min(Number(r[2]), tam - 1); }

  if (ini > fin || ini >= tam) {
    res.writeHead(416, { ...cab, 'Content-Range': `bytes */${tam}` });
    return res.end();
  }

  res.writeHead(206, {
    ...cab,
    'Content-Range': `bytes ${ini}-${fin}/${tam}`,
    'Content-Length': fin - ini + 1,
  });
  fs.createReadStream(p, { start: ini, end: fin }).pipe(res);
}

/**
 * Lee el cuerpo de una petición como texto.
 *
 * Con tope: sin él, cualquiera puede mandar un flujo sin fin y el aparato
 * se queda sin memoria. 100 KB sobran para la configuración de una cámara.
 */
function leerCuerpo(req, tope = 1e5) {
  return new Promise((ok, mal) => {
    // Acumulamos BYTES y decodificamos al final, no trozo a trozo. Una "ó"
    // ocupa dos bytes y puede quedar partida entre dos trozos de red;
    // decodificando cada trozo por separado sale un rombo negro. Pasó con
    // "Recepción" al dar de alta una cámara.
    const trozos = [];
    let largo = 0;
    req.on('data', d => {
      largo += d.length;
      if (largo > tope) { req.destroy(); return mal(new Error('cuerpo demasiado grande')); }
      trozos.push(d);
    });
    req.on('end', () => ok(Buffer.concat(trozos).toString('utf8') || '{}'));
    req.on('error', mal);
  });
}

/**
 * Todo lo que hay que escribir en la cámara: servidor, puerto, ruta y la
 * dirección completa. `servidor` trae además las alternativas (IP pública, IP
 * de la red) para que el panel deje elegir cuál enseñar.
 */
async function datosEntrada(c) {
  const srv = await servidorRtmp(cfg.entradaRtmp || {});
  const ruta = rutaEntrada(c);
  return {
    id: c.id, host: srv.host, puerto: srv.puerto, ruta,
    url: urlEntrada(srv.host, srv.puerto, ruta),
    servidor: srv,
    estado: await medios.estadoEntrada(c),
  };
}

function autorizado(req) {
  if (!cfg.apiKey) return true;
  const h = req.headers['x-api-key'] || (req.headers.authorization || '').replace(/^Bearer /, '');
  return h === cfg.apiKey;
}

const resumen = (id, e) => ({
  id, nombre: e.cfg.nombre, estado: e.estado,
  entradas: e.linea.entradas, salidas: e.linea.salidas,
  aforo: e.linea.entradas - e.linea.salidas,
  personasAhora: e.personas, pistasActivas: e.pistas,
  fps: e.fps, msInferencia: e.ms,
  ultimoFrame: e.ultimoFrame, desde: e.desde,
  // Cuántas veces el color de ropa evitó inventar una persona nueva tras
  // una oclusión. Si sube mucho, la escena tiene obstáculos y conviene
  // recolocar la cámara; si está en cero con gente cruzando, el umbral de
  // parecido está demasiado alto.
  reidentificadas: e.tracker.resucitadas,
  ...(rostros?.activo ? { carasAhora: e.carasAhora, reconocidos: e.reconocidos } : {}),
});

// async porque la gestión de cámaras habla con MediaMTX y hay que esperar
// su respuesta antes de contestar al panel. Quien lo llama (el servidor, más
// abajo) recoge cualquier error y contesta 500 en vez de dejarlo suelto.
async function atender(req, res) {
  const url = new URL(req.url, 'http://x');
  const ruta = url.pathname;

  // Solo el panel puede usar la API desde un navegador (ver api-seguridad.mjs).
  // Una web ajena abierta en esta PC recibe 403 antes de tocar nada.
  const cors = politicaCors(req.headers.origin, cfg);
  if (!cors.permitido)
    return json(res, { error: 'origen no permitido: añádelo a origenesPanel en servicio.config.json' }, 403);
  for (const [k, v] of Object.entries(cors.cabeceras)) res.setHeader(k, v);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  if (ruta === '/api/v1/salud') return json(res, { ok: true, camaras: camaras.size, eventos: eventos.length });
  if (!autorizado(req)) return json(res, { error: 'no autorizado: falta cabecera X-API-Key' }, 401);

  // --- Línea de tiempo: tramos con gente y visitantes de una cámara ------
  const mact = ruta.match(/^\/api\/v1\/camaras\/([^/]+)\/actividad$/);
  if (mact && req.method === 'GET') {
    const id = decodeURIComponent(mact[1]);
    const desde = url.searchParams.get('desde') || new Date(Date.now() - 7 * 86400000).toISOString();
    const d = Date.parse(desde);
    // La línea de tiempo cubre 7 días: con solo las 300 últimas, los días
    // anteriores salían sin las marcas de quién pasó.
    const marcas = (identificaciones?.listar({ n: 3000 }) || [])
      .filter(i => i.camara === id && Date.parse(i.ts) >= d)
      .map(i => ({ ts: i.ts, nombre: i.candidato?.nombre, cara: i.cara }));
    return json(res, { camara: id, desde, ahora: new Date().toISOString(),
                       tramos: actividad.listar(id, desde), marcas,
                       reproduccion: `http://${req.headers.host?.split(':')[0] || 'localhost'}:9996` });
  }

  // --- Estado de todas las cámaras ---
  if (ruta === '/api/v1/camaras')
    return json(res, { camaras: [...camaras.entries()].map(([id, e]) => resumen(id, e)) });

  // --- Una cámara ---
  const m = ruta.match(/^\/api\/v1\/camaras\/([^/]+)$/);
  if (m) {
    const e = camaras.get(m[1]);
    return e ? json(res, resumen(m[1], e)) : json(res, { error: 'cámara no encontrada' }, 404);
  }

  // --- Configuración de las cámaras (para la pantalla de gestión) -------
  // Va aparte de /api/v1/camaras, que devuelve ESTADO. Aquí va lo que se
  // puede editar, y nunca la contraseña RTSP.
  if (ruta === '/api/v1/config/camaras' && req.method === 'GET') {
    const lista = await Promise.all((cfg.camaras || []).map(async c => ({
      ...publica(c),
      enLinea: (await medios.estado(c.id)).enLinea,
      analizando: camaras.get(c.id)?.estado === 'activa',
      // Una cámara que envía puede estar bien y aun así sin llegar nada:
      // todavía no se escribió su dirección en ella. El panel necesita
      // distinguir «esperando a la cámara» de «se cayó».
      ...(c.origen === 'rtmp' ? { entrada: await medios.estadoEntrada(c) } : {}),
    })));
    return json(res, { camaras: lista });
  }

  // --- Servidor al que envían las cámaras RTMP --------------------------
  //
  // Lo que se le dice a la cámara que escriba en su campo «servidor». GET lo
  // propone (el guardado, o si no hay, la IP pública y la de la red local);
  // PUT guarda el nombre elegido para que no haya que proponerlo cada vez.
  if (ruta === '/api/v1/config/servidor-rtmp' && req.method === 'GET')
    return json(res, await servidorRtmp(cfg.entradaRtmp || {}));

  if (ruta === '/api/v1/config/servidor-rtmp' && req.method === 'PUT') {
    let cuerpo;
    try { cuerpo = JSON.parse(await leerCuerpo(req)); }
    catch { return json(res, { error: 'cuerpo JSON no válido' }, 400); }

    const host = String(cuerpo.host ?? '').trim();
    // Vacío es válido: «olvida el nombre y vuelve a proponer uno».
    if (host && !hostValido(host))
      return json(res, { error: 'El servidor debe ser un nombre de dominio (camaras.midominio.pe) o una IP (200.1.2.3), sin rtmp:// ni puerto.' }, 400);
    const puerto = cuerpo.puerto == null || cuerpo.puerto === '' ? 1935 : Number(cuerpo.puerto);
    if (!puertoValido(puerto))
      return json(res, { error: 'El puerto debe estar entre 1 y 65535.' }, 400);

    respaldar(RUTA_CFG);
    cfg.entradaRtmp = { ...(cfg.entradaRtmp || {}), host, puerto };
    guardarConfig(RUTA_CFG, cfg);
    log(`servidor RTMP guardado: ${host || '(sin nombre: se propone uno)'}:${puerto}`);
    return json(res, { ok: true, ...(await servidorRtmp(cfg.entradaRtmp)) });
  }

  // --- Alta de cámara ---
  if (ruta === '/api/v1/config/camaras' && req.method === 'POST') {
    let cuerpo;
    try { cuerpo = JSON.parse(await leerCuerpo(req)); }
    catch { return json(res, { error: 'cuerpo JSON no válido' }, 400); }

    const v = validar(cuerpo, cfg.camaras || [], null, { rtspBase: RTSP_BASE });
    if (!v.ok) return json(res, { error: v.error }, 400);
    const esRtmp = v.cam.origen === 'rtmp';
    const es360 = !!v.cam.vista360;
    const hijas = es360 ? hijas360(v.cam, RTSP_BASE) : [];

    try {
      // Primero MediaMTX: si la cámara no responde o la clave está mal,
      // queremos enterarnos AHORA y no guardar una cámara que no funciona.
      await medios.declarar(v.cam);

      // Una RTSP se prueba abriéndola. Una RTMP no se puede probar: no hay
      // nada que abrir hasta que la cámara empiece a enviar, y eso pasa
      // cuando alguien teclea la dirección en ella, que es DESPUÉS de este
      // alta. Por eso aquí no se espera ni se avisa de «sin imagen»: el panel
      // enseña la dirección y se queda mirando si llega.
      let est = { enLinea: false };
      if (!esRtmp) {
        // Le damos un momento a que abra el flujo, para poder decirle al
        // usuario si la cámara contestó o no.
        await new Promise(r => setTimeout(r, 2500));
        est = await medios.estado(v.cam.id);
      }

      for (const h of hijas) await medios.declarar(h);

      respaldar(RUTA_CFG);
      cfg.camaras = [...(cfg.camaras || []), v.cam, ...hijas];
      guardarConfig(RUTA_CFG, cfg);

      if (es360) {
        // La madre solo recibe: lo que se analiza y se ve son las 4 vistas.
        for (const h of hijas) {
          arrancarCamara(h);
          nube.registrar(h.id, h.nombre, h.ubicacion);
          iniciarGiro(v.cam, h);
        }
        log(`cámara 360 ${v.cam.id}: 4 vistas (${v.cam.vista360.tipo}, giro ${v.cam.vista360.giro}°)`);
      } else {
        arrancarCamara(v.cam);
        nube.registrar(v.cam.id, v.cam.nombre, v.cam.ubicacion);
      }
      emitir({ tipo: 'camara_anadida', camara: v.cam.id, nombre: v.cam.nombre });
      log(`cámara ${v.cam.id} añadida · ${esRtmp
        ? 'RTMP, espera a que la cámara envíe'
        : sinClave(v.cam.rtspCamara)}`);

      return json(res, {
        ok: true, camara: publica(v.cam), enLinea: est.enLinea,
        ...(es360 ? { hijas: hijas.map(publica) } : {}),
        ...(esRtmp ? { entrada: await datosEntrada(v.cam) } : {}),
        aviso: (esRtmp || est.enLinea) ? null
          : 'La cámara quedó guardada pero todavía no llega imagen. Revisa la dirección, el usuario y la contraseña.',
      }, 201);
    } catch (e) {
      try { await medios.quitar(v.cam); } catch {}   // no dejar basura
      for (const h of hijas) { try { await medios.quitar(h); } catch {} }
      return json(res, { error: e.message }, 502);
    }
  }

  // --- Datos de conexión de una cámara RTMP -----------------------------
  //
  // Mismo criterio que la dirección RTSP: la clave de entrada da acceso, así
  // que va en un endpoint propio y solo se pide cuando alguien la mira. El
  // panel pregunta por el ESTADO (que no lleva clave) cada pocos segundos
  // mientras espera a la cámara; los datos completos se piden una vez.
  const men = ruta.match(/^\/api\/v1\/config\/camaras\/([^/]+)\/entrada(\/estado)?$/);
  if (men && req.method === 'GET') {
    const c = (cfg.camaras || []).find(x => x.id === men[1]);
    if (!c) return json(res, { error: 'cámara no encontrada' }, 404);
    if (c.origen !== 'rtmp') return json(res, { error: 'esta cámara no es de tipo RTMP' }, 400);
    if (men[2]) return json(res, await medios.estadoEntrada(c));
    log(`datos de conexión RTMP de ${c.id} mostrados en el panel`);
    return json(res, await datosEntrada(c));
  }

  // --- La dirección RTSP completa, con usuario y contraseña ------------
  //
  // Va en un endpoint propio y no en el listado a propósito. El listado lo
  // pide el panel solo, cada vez que refresca; esto solo se pide cuando
  // alguien pulsa "Mostrar". Así la contraseña no circula por la red una
  // vez por minuto para que nadie la mire.
  //
  // Es la configuración del dueño del sistema, en su propia máquina, así
  // que puede verla. Lo que no debe es verla sin pedirla.
  const mrt = ruta.match(/^\/api\/v1\/config\/camaras\/([^/]+)\/rtsp$/);
  if (mrt && req.method === 'GET') {
    const c = (cfg.camaras || []).find(x => x.id === mrt[1]);
    if (!c) return json(res, { error: 'cámara no encontrada' }, 404);
    if (c.origen === 'rtmp')
      return json(res, { error: 'esta cámara envía por RTMP: sus datos de conexión están en …/entrada' }, 400);
    // Queda constancia de cuándo se mostró una credencial.
    log(`dirección RTSP de ${c.id} mostrada en el panel`);
    return json(res, { id: c.id, rtsp: c.rtspCamara || c.rtsp });
  }

  // --- Edición y baja ---
  const mcfg = ruta.match(/^\/api\/v1\/config\/camaras\/([^/]+)$/);
  if (mcfg && req.method === 'PUT') {
    const id = mcfg[1];
    const i = (cfg.camaras || []).findIndex(c => c.id === id);
    if (i < 0) return json(res, { error: 'cámara no encontrada' }, 404);

    let cuerpo;
    try { cuerpo = JSON.parse(await leerCuerpo(req)); }
    catch { return json(res, { error: 'cuerpo JSON no válido' }, 400); }

    const v = validar({ ...cuerpo, id }, cfg.camaras, id, { rtspBase: RTSP_BASE });
    if (!v.ok) return json(res, { error: v.error }, 400);

    try {
      const previa = cfg.camaras[i];
      await medios.declarar(v.cam);

      // Clave nueva: la ruta con la clave vieja se borra, y con ella se
      // corta a quien siguiera enviando con ella. Es el objetivo de
      // renovarla: echar a una cámara que ya no debe estar.
      const claveNueva = v.cam.origen === 'rtmp' && previa.claveEntrada !== v.cam.claveEntrada;
      if (claveNueva) await medios.quitarRuta(rutaEntrada(previa));

      respaldar(RUTA_CFG);
      cfg.camaras[i] = v.cam;
      guardarConfig(RUTA_CFG, cfg);

      pararCamara(id);
      if (v.cam.vista360) { /* la madre no se analiza */ }
      else {
        arrancarCamara(v.cam);
        nube.registrar(v.cam.id, v.cam.nombre, v.cam.ubicacion);
      }
      if (v.cam.grupo) {
        const padre = cfg.camaras.find(x => x.id === v.cam.grupo);
        if (padre) iniciarGiro(padre, v.cam);
      }
      emitir({ tipo: 'camara_editada', camara: id, nombre: v.cam.nombre });
      if (claveNueva) log(`cámara ${id}: clave de entrada RTMP renovada`);
      return json(res, { ok: true, camara: publica(v.cam),
                         ...(claveNueva ? { entrada: await datosEntrada(v.cam) } : {}) });
    } catch (e) { return json(res, { error: e.message }, 502); }
  }

  if (mcfg && req.method === 'DELETE') {
    const id = mcfg[1];
    const i = (cfg.camaras || []).findIndex(c => c.id === id);

    // Una cámara puede existir en la nube y no aquí: quedó de una
    // instalación anterior, de una prueba, o de un aparato que se cambió.
    // El panel la enseña porque lee de la nube, así que tiene que poder
    // quitarla. Antes esto devolvía 404 y la fila se quedaba para siempre
    // sin manera de borrarla desde ningún sitio.
    if (i < 0) {
      await nube.borrarCamara?.(id);
      emitir({ tipo: 'camara_borrada', camara: id, nombre: id, huerfana: true });
      log(`cámara ${id} borrada solo de la nube (no estaba en este aparato)`);
      return json(res, { ok: true, huerfana: true });
    }

    // Una 360 son una madre y cuatro hijas que no tienen sentido por separado:
    // quitar una vista dejaría las otras sin su cámara. Se quitan todas.
    const objetivo = cfg.camaras[i];
    const raiz = objetivo.grupo || objetivo.id;
    const grupo = cfg.camaras.filter(x => x.id === raiz || x.grupo === raiz);
    if (grupo.length > 1) {
      for (const g of grupo) {
        pararGiro(g.id); pararCamara(g.id);
        try { await medios.quitar(g); } catch (e) { log('MediaMTX:', e.message); }
      }
      respaldar(RUTA_CFG);
      const ids = new Set(grupo.map(g => g.id));
      cfg.camaras = cfg.camaras.filter(x => !ids.has(x.id));
      guardarConfig(RUTA_CFG, cfg);
      for (const g of grupo) {
        nube.borrarCamara?.(g.id);
        emitir({ tipo: 'camara_borrada', camara: g.id, nombre: g.nombre });
      }
      log(`cámara 360 ${raiz} dada de baja (${grupo.length} cámaras)`);
      return json(res, { ok: true, quitadas: [...ids] });
    }

    pararCamara(id);
    // La cámara entera, no solo el id: una RTMP tiene también su ruta de entrada.
    try { await medios.quitar(cfg.camaras[i]); } catch (e) { log('MediaMTX:', e.message); }

    respaldar(RUTA_CFG);
    const [fuera] = cfg.camaras.splice(i, 1);
    guardarConfig(RUTA_CFG, cfg);

    // La fila en la nube se borra también, o el panel seguiría enseñando
    // una cámara que ya no existe. Los EVENTOS que generó se quedan: son
    // el histórico de aforo del hotel y no dejan de ser ciertos porque la
    // cámara se haya quitado.
    nube.borrarCamara?.(id);
    emitir({ tipo: 'camara_borrada', camara: id, nombre: fuera.nombre });
    log(`cámara ${id} dada de baja`);
    return json(res, { ok: true });
  }

  // --- Reiniciar contadores de una cámara ---
  const mr = ruta.match(/^\/api\/v1\/camaras\/([^/]+)\/reiniciar$/);
  if (mr && req.method === 'POST') {
    const e = camaras.get(mr[1]);
    if (!e) return json(res, { error: 'cámara no encontrada' }, 404);
    e.linea.reiniciar(); e.tracker.reiniciar();
    emitir({ tipo: 'contadores_reiniciados', camara: mr[1] });
    return json(res, { ok: true });
  }

  // --- Eventos: ?desde=<seq>&camara=&tipo=&limite= ---
  if (ruta === '/api/v1/eventos') {
    const desde = Number(url.searchParams.get('desde') || 0);
    const cam = url.searchParams.get('camara');
    const tipo = url.searchParams.get('tipo');
    const lim = Math.min(Number(url.searchParams.get('limite') || 200), 1000);
    let lista = eventos.filter(e => e.seq > desde);
    if (cam) lista = lista.filter(e => e.camara === cam);
    if (tipo) lista = lista.filter(e => e.tipo === tipo);
    return json(res, { ultimoSeq: seq, eventos: lista.slice(-lim) });
  }

  // --- Totales agregados ---
  if (ruta === '/api/v1/conteos') {
    const t = [...camaras.entries()].map(([id, e]) => ({
      camara: id, nombre: e.cfg.nombre,
      entradas: e.linea.entradas, salidas: e.linea.salidas,
      aforo: e.linea.entradas - e.linea.salidas,
    }));
    return json(res, {
      porCamara: t,
      total: {
        entradas: t.reduce((a, b) => a + b.entradas, 0),
        salidas: t.reduce((a, b) => a + b.salidas, 0),
        aforo: t.reduce((a, b) => a + b.aforo, 0),
      },
    });
  }

  // --- Personas registradas ---
  if (ruta === '/api/v1/personas' && req.method === 'GET')
    return json(res, registro
      ? { activo: true, personas: registro.lista() }
      : { activo: false, personas: [], nota: 'reconocimiento facial desactivado en la config' });

  // Alta en vivo: la persona se pone delante de la cámara y se registra.
  // Es mucho más práctico que subir fotos, y evita que el aparato tenga que
  // recibir y almacenar imágenes de nadie.
  if (ruta === '/api/v1/personas' && req.method === 'POST') {
    let cuerpo = '';
    req.on('data', d => { cuerpo += d; if (cuerpo.length > 1e5) req.destroy(); });
    req.on('end', async () => {
      try {
        const { camara, id, nombre, rol } = JSON.parse(cuerpo || '{}');
        if (!id || !nombre) return json(res, { error: 'faltan id y nombre' }, 400);
        const est = camaras.get(camara);
        if (!est) return json(res, { error: 'cámara no encontrada' }, 404);
        const p = await altaDesdeCamara(est, id, nombre, rol ? { rol } : {});
        emitir({ tipo: 'persona_registrada', camara, persona: id, personaNombre: nombre });
        json(res, { ok: true, persona: p });
      } catch (e) { json(res, { error: e.message }, 400); }
    });
    return;
  }

  // --- Visitantes: personas sin nombre que el sistema reconoce -----------
  if (ruta === '/api/v1/visitantes' && req.method === 'GET') {
    if (!visitantes) return json(res, { activo: false, visitantes: [] });
    // «Hoy» en la hora de la máquina, que es la del local.
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    return json(res, { activo: true, dias: visitantes.dias,
                       hoy: visitantes.resumen(hoy.toISOString()),
                       visitantes: visitantes.listar(Math.min(300, Number(url.searchParams.get('n')) || 60)) });
  }

  const mvis = ruta.match(/^\/api\/v1\/visitantes\/(v\d+)(\/guardar)?$/);
  const mapa = ruta.match(/^\/api\/v1\/visitantes\/(v\d+)\/apariciones$/);
  if (mapa && req.method === 'GET')
    return json(res, { visitante: mapa[1], apariciones: actividad.apariciones(mapa[1]) });
  // Candidatos a ser la misma persona, para confirmarlo a mano.
  const mpar = ruta.match(/^\/api\/v1\/visitantes\/(v\d+)\/parecidos$/);
  if (mpar && req.method === 'GET') {
    if (!visitantes) return json(res, { error: 'reconocimiento desactivado' }, 400);
    const p = visitantes.parecidos(mpar[1], 6);
    if (!p) return json(res, { error: 'ese visitante ya no está' }, 404);
    return json(res, { visitante: mpar[1], parecidos: p });
  }
  const mdis = ruta.match(/^\/api\/v1\/visitantes\/(v\d+)\/distinto$/);
  if (mdis && req.method === 'POST') {
    if (!visitantes) return json(res, { error: 'reconocimiento desactivado' }, 400);
    try {
      const { con } = JSON.parse(await leerCuerpo(req));
      if (!visitantes.distinto(mdis[1], String(con || ''))) return json(res, { error: 'no se encontró alguno de los dos visitantes' }, 404);
      log(`visitantes ${mdis[1]} y ${con} marcados como personas distintas`);
      return json(res, { ok: true });
    } catch (e) { return json(res, { error: e.message }, 400); }
  }
  const munir = ruta.match(/^\/api\/v1\/visitantes\/(v\d+)\/unir$/);
  // «Es el mismo que…»: une un visitante con otro desde el panel.
  if (munir && req.method === 'POST') {
    if (!visitantes) return json(res, { error: 'reconocimiento desactivado' }, 400);
    try {
      const { con } = JSON.parse(await leerCuerpo(req));
      const d = fusionarVisitantes(munir[1], String(con || ''));
      if (!d) return json(res, { error: 'no se encontró alguno de los dos visitantes' }, 404);
      return json(res, { ok: true, visitante: d });
    } catch (e) { return json(res, { error: e.message }, 400); }
  }
  // Guardar el rostro: el visitante pasa a ser una persona registrada, con
  // todas sus huellas como tomas, y desde entonces se le reconoce por su nombre.
  if (mvis && mvis[2] && req.method === 'POST') {
    if (!visitantes || !registro) return json(res, { error: 'reconocimiento desactivado' }, 400);
    try {
      const { nombre, rol } = JSON.parse(await leerCuerpo(req));
      const v = visitantes.obtener(mvis[1]);
      if (!v) return json(res, { error: 'ese visitante ya no está (se olvida a quien no vuelve)' }, 404);
      const n = String(nombre || '').trim();
      if (!n) return json(res, { error: 'falta el nombre' }, 400);
      const pid = n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
      if (!pid) return json(res, { error: 'el nombre necesita letras o números' }, 400);
      if (registro.persona(pid))
        return json(res, { error: `ya hay una persona registrada como «${n}»; distingue el nombre (por ejemplo con el apellido)` }, 409);

      let p;
      for (const h of v.huellas) p = registro.alta(pid, n, h, rol ? { rol } : {});
      // Su historial pasa a la persona. Si se quedara a nombre del visitante,
      // el siguiente arranque lo borraría (limpia el de visitantes que ya no existen).
      identificaciones?.reasignar(v.id, pid, n);
      actividad.renombrarVisitante(v.id, pid);
      visitantes.olvidar(v.id);
      // Quien esté ahora mismo en cámara con ese número pasa a tener nombre.
      for (const e of camaras.values())
        for (const [k, x] of e.ident)
          if (x.tipo === 'visitante' && x.id === v.id) {
            e.ident.set(k, { ...x, tipo: 'persona', estado: 'reconocida', id: pid, nombre: n });
            e.identidades.set(k, n);
          }
      emitir({ tipo: 'persona_registrada', persona: pid, personaNombre: n, origen: 'visitante' });
      log(`${v.alias} guardado como «${n}» (${p.tomas} tomas)`);
      return json(res, { ok: true, persona: p });
    } catch (e) { return json(res, { error: e.message }, 400); }
  }

  if (mvis && !mvis[2] && req.method === 'PUT') {
    if (!visitantes) return json(res, { error: 'reconocimiento desactivado' }, 400);
    try {
      const { etiqueta } = JSON.parse(await leerCuerpo(req));
      const v = visitantes.etiquetar(mvis[1], etiqueta);
      if (!v) return json(res, { error: 'visitante no encontrado' }, 404);
      // Quien esté ahora en cámara con ese número muestra la etiqueta nueva.
      const rot = Visitantes.rotulo(v);
      for (const e of camaras.values())
        for (const [k, x] of e.ident)
          if (x.tipo === 'visitante' && x.id === v.id) { x.nombre = rot; e.identidades.set(k, rot); }
      return json(res, { ok: true, visitante: v });
    } catch (e) { return json(res, { error: e.message }, 400); }
  }

  if (mvis && !mvis[2] && req.method === 'DELETE') {
    if (!visitantes) return json(res, { error: 'reconocimiento desactivado' }, 400);
    const ok = visitantes.olvidar(mvis[1]);
    // Su rastro en el historial también: olvidar es olvidar del todo.
    const borradas = identificaciones?.olvidarDe(id => id === mvis[1]) ?? 0;
    // Si ahora mismo está en cámara: fuera la etiqueta, y no se le vuelve a dar
    // de alta en esta pasada (si era un falso «visitante», volvería a nacer).
    for (const e of camaras.values())
      for (const [k, x] of e.ident)
        if (x.tipo === 'visitante' && x.id === mvis[1]) { e.ident.set(k, { tipo: 'nada' }); e.identidades.delete(k); }
    return json(res, ok ? { ok: true, historialBorrado: borradas } : { error: 'visitante no encontrado' }, ok ? 200 : 404);
  }

  // --- Identificaciones: el historial y las dudas por confirmar ----------
  if (ruta === '/api/v1/identificaciones' && req.method === 'GET') {
    if (!identificaciones) return json(res, { activo: false, items: [], pendientes: 0 });
    const estado = url.searchParams.get('estado') || null;
    const n = Math.min(200, Number(url.searchParams.get('n')) || 50);
    return json(res, { activo: true, pendientes: identificaciones.pendientes,
                       margen: MARGEN_DUDA, items: identificaciones.listar({ estado, n }) });
  }

  // Resolver una duda: «sí es X», «es otra persona registrada» o «no es nadie».
  const mid = ruta.match(/^\/api\/v1\/identificaciones\/([0-9a-f]+)$/);
  if (mid && req.method === 'POST') {
    if (!identificaciones || !registro) return json(res, { error: 'reconocimiento desactivado' }, 400);
    try {
      const { accion, persona } = JSON.parse(await leerCuerpo(req));
      const it = identificaciones.obtener(mid[1]);
      if (!it) return json(res, { error: 'identificación no encontrada' }, 404);
      if (it.estado !== 'pendiente') return json(res, { error: 'esa identificación ya se resolvió' }, 409);

      if (accion === 'rechazar') {
        const r = identificaciones.resolver(it.id, 'rechazada');
        log(`identificación ${it.id} rechazada (no era ${it.candidato.nombre})`);
        return json(res, { ok: true, identificacion: r });
      }

      // confirmar = es el candidato; otra = es otra persona registrada
      const pid = accion === 'confirmar' ? it.candidato.id : persona;
      const p = registro.persona(pid);
      if (!p) return json(res, { error: 'esa persona no está registrada' }, 400);
      if (!it.huella) return json(res, { error: 'la huella de esa identificación ya no está' }, 409);

      // La cara de la duda pasa a ser una toma más de esa persona: así aprende.
      const toma = registro.alta(p.id, p.nombre, Float32Array.from(it.huella), p.rol ? { rol: p.rol } : {});
      const r = identificaciones.resolver(it.id, 'confirmada', p);
      emitir({ tipo: 'identidad_confirmada', identificacion: it.id, persona: p.id, personaNombre: p.nombre });
      log(`identificación ${it.id} confirmada: ${p.nombre} (ahora ${toma.tomas} tomas)`);
      return json(res, { ok: true, identificacion: r, persona: toma });
    } catch (e) { return json(res, { error: e.message }, 400); }
  }

  // Alta con foto subida. La imagen llega en base64 dentro del JSON (el panel la
  // reduce antes de enviarla), se usa y se descarta.
  if (ruta === '/api/v1/personas/foto' && req.method === 'POST') {
    try {
      const { id, nombre, rol, imagen } = JSON.parse(await leerCuerpo(req, 8e6));
      if (!id || !nombre) return json(res, { error: 'faltan id y nombre' }, 400);
      const p = await altaDesdeFoto(id, nombre, imagen, rol ? { rol } : {});
      emitir({ tipo: 'persona_registrada', persona: id, personaNombre: nombre, origen: 'foto' });
      log(`persona ${id} registrada con foto (${p.tomas} toma${p.tomas === 1 ? '' : 's'})`);
      return json(res, { ok: true, persona: p });
    } catch (e) { return json(res, { error: e.message }, 400); }
  }

  const mp = ruta.match(/^\/api\/v1\/personas\/([^/]+)$/);
  if (mp && req.method === 'DELETE') {
    if (!registro) return json(res, { error: 'reconocimiento desactivado' }, 400);
    const ok = registro.baja(mp[1]);
    if (ok) emitir({ tipo: 'persona_borrada', persona: mp[1] });
    return json(res, ok ? { ok: true } : { error: 'persona no encontrada' }, ok ? 200 : 404);
  }

  // --- Flujo en vivo (SSE) ---
  // --- momentos de detección -------------------------------------------
  if (ruta === '/api/v1/capturas' && req.method === 'GET') {
    if (!capturas) return json(res, { activo: false, capturas: [] });
    return json(res, {
      activo: true,
      retencion: { maximo: capturas.maximo, dias: capturas.dias },
      descartadas: capturas.descartadas,
      capturas: capturas.listar(
        Number(url.searchParams.get('n')) || 24,
        url.searchParams.get('camara')),
    });
  }

  if (ruta === '/api/v1/capturas' && req.method === 'DELETE') {
    if (!capturas) return json(res, { error: 'capturas desactivadas' }, 404);
    const n = capturas.vaciar();
    emitir({ tipo: 'capturas_borradas', cuantas: n });
    return json(res, { borradas: n });
  }

  // --- fotos de cuerpo entero ---
  const mcue = ruta.match(/^\/api\/v1\/cuerpos\/(.+)$/);
  if (mcue && req.method === 'GET') {
    const p = cuerpos?.ruta(decodeURIComponent(mcue[1]));
    if (!p) return json(res, { error: 'foto no encontrada' }, 404);
    try {
      const img = fs.readFileSync(p);
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': img.length,
        'Cache-Control': 'private, max-age=600' });
      return res.end(img);
    } catch { return json(res, { error: 'foto no encontrada' }, 404); }
  }

  // --- recortes de cara ---
  const mcar = ruta.match(/^\/api\/v1\/caras\/(.+)$/);
  if (mcar && req.method === 'GET') {
    const p = caras?.ruta(decodeURIComponent(mcar[1]));
    if (!p) return json(res, { error: 'cara no encontrada' }, 404);
    try {
      const img = fs.readFileSync(p);
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': img.length,
        'Cache-Control': 'private, max-age=600' });
      return res.end(img);
    } catch { return json(res, { error: 'cara no encontrada' }, 404); }
  }

  const mc = ruta.match(/^\/api\/v1\/capturas\/(.+)$/);
  if (mc && req.method === 'GET') {
    const p = capturas?.ruta(decodeURIComponent(mc[1]));
    if (!p) return json(res, { error: 'captura no encontrada' }, 404);
    try {
      const img = fs.readFileSync(p);
      res.writeHead(200, {
        'Content-Type': 'image/jpeg', 'Content-Length': img.length,
        // Una captura nunca cambia, pero caduca: la cacheamos un rato y no
        // para siempre, porque el archivo se borra al podar.
        'Cache-Control': 'private, max-age=600',
      });
      return res.end(img);
    } catch { return json(res, { error: 'captura no encontrada' }, 404); }
  }

  // --- clips de movimiento ----------------------------------------------
  if (ruta === '/api/v1/clips' && req.method === 'GET') {
    if (!clips) return json(res, { activo: false, clips: [] });
    return json(res, {
      activo: true,
      retencion: { maximo: clips.maximo, dias: clips.dias },
      clips: clips.listar(
        Number(url.searchParams.get('n')) || 12,
        url.searchParams.get('camara')),
    });
  }

  if (ruta === '/api/v1/clips' && req.method === 'DELETE') {
    if (!clips) return json(res, { error: 'clips desactivados' }, 404);
    clips.cerrarTodo();
    const n = clips.vaciar();
    emitir({ tipo: 'clips_borrados', cuantos: n });
    return json(res, { borrados: n });
  }

  const mv = ruta.match(/^\/api\/v1\/clips\/(.+)$/);
  if (mv && req.method === 'GET') {
    const p = clips?.ruta(decodeURIComponent(mv[1]));
    if (!p) return json(res, { error: 'clip no encontrado' }, 404);
    return servirVideo(req, res, p);
  }

  // --- cajas en vivo, para dibujar sobre el vídeo ------------------------
  if (ruta === '/api/v1/pistas') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    mirones.add(res);
    const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 20000);
    req.on('close', () => { clearInterval(ping); mirones.delete(res); });
    return;
  }

  if (ruta === '/api/v1/stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    res.write(`event: estado\ndata: ${JSON.stringify({ camaras: [...camaras.entries()].map(([i, e]) => resumen(i, e)) })}\n\n`);
    oyentes.add(res);
    const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 20000);
    req.on('close', () => { clearInterval(ping); oyentes.delete(res); });
    return;
  }

  json(res, { error: 'ruta no encontrada', rutas: [
    'GET  /api/v1/salud', 'GET  /api/v1/camaras', 'GET  /api/v1/camaras/:id',
    'POST /api/v1/camaras/:id/reiniciar', 'GET  /api/v1/eventos?desde=&camara=&tipo=',
    'GET  /api/v1/conteos', 'GET  /api/v1/stream (SSE)',
    'GET  /api/v1/pistas (SSE, cajas en vivo)',
    'GET  /api/v1/capturas?n=&camara=', 'GET  /api/v1/capturas/:archivo',
    'DELETE /api/v1/capturas',
    'GET  /api/v1/clips?n=&camara=', 'GET  /api/v1/clips/:archivo',
    'DELETE /api/v1/clips',
    'GET  /api/v1/personas', 'POST /api/v1/personas {camara,id,nombre,rol}',
    'DELETE /api/v1/personas/:id',
  ] }, 404);
}

const servidorApi = http.createServer(async (req, res) => {
  try { await atender(req, res); }
  catch (e) {
    // Antes un fallo aquí (MediaMTX sin contestar, un JSON roto en disco)
    // era una promesa rechazada sin dueño, y Node cerraba el servicio entero.
    log('API', req.method, String(req.url).split('?')[0], 'falló:', e?.message || e);
    if (!res.headersSent) json(res, { error: 'error interno: ' + (e?.message || e) }, 500);
    else try { res.end(); } catch {}
  }
});
// Puerto ocupado (otro servicio.mjs abierto): mejor parar que seguir sin API.
servidorApi.on('error', e => { log('la API no pudo abrirse:', e.message); process.exit(1); });
// Solo en esta PC (127.0.0.1) salvo que la config pida otra interfaz, y
// entonces con apiKey obligatoria (ver api-seguridad.mjs).
let HOST_API;
try { HOST_API = hostEscucha(cfg); }
catch (e) { log(e.message); process.exit(1); }
servidorApi.listen(cfg.puerto || 4000, HOST_API, async () => {
  log(`API escuchando en http://${HOST_API}:${cfg.puerto || 4000}/api/v1/`);
  if (cfg.apiKey) log('autenticación por X-API-Key activada');
  else log('SIN apiKey: la API solo acepta conexiones de esta misma PC.');
  // Sin modelo no hay conteo: mejor parar con el motivo a la vista que seguir
  // con la API abierta y ninguna cámara analizando.
  try { await cargarModelo(); }
  catch (e) { log('no se pudo cargar el modelo de detección:', e.message); process.exit(1); }

  if (rostros) {
    const t = Date.now();
    try {
      await rostros.cargar();
      log(`reconocimiento facial listo en ${Date.now() - t} ms · ` +
          `${registro.tamano} persona(s) registrada(s) · umbral ${cfgRostros.umbral ?? UMBRAL_COSENO}`);
    } catch (e) {
      // Que falle el reconocimiento no puede tumbar el conteo, que es lo que
      // el hotel está pagando.
      log('reconocimiento facial NO disponible:', e.message);
    }
  } else log('reconocimiento facial desactivado en la config');

  // Las rutas de MediaMTX se vuelven a declarar en cada arranque, porque
  // MediaMTX guarda en memoria lo que se le manda por API. La fuente de la
  // verdad es servicio.config.json y solo él: si fuera al revés tendríamos
  // dos ficheros que pueden contradecirse y nadie sabría cuál manda.
  //
  // Las cámaras sin `rtspCamara` son las declaradas a mano en mediamtx.yml,
  // de antes de que existiera esta pantalla. Esas no se tocan.
  // Las RTMP no tienen rtspCamara —no hay a dónde ir a buscarlas— pero sí
  // rutas que declarar: la de entrada, donde publicará la cámara.
  for (const c of cfg.camaras.filter(x => x.rtspCamara || x.origen === 'rtmp')) {
    try { await medios.declarar(c); log(`ruta de medios declarada: ${c.id}`); }
    catch (e) { log(`no se pudo declarar ${c.id} en MediaMTX: ${e.message}`); }
  }

  // MediaMTX olvida las rutas declaradas por API si se reinicia o recarga su
  // configuración; sin esto el servicio se quedaba leyendo un 404 para siempre.
  setInterval(vigilarRutas, 60000);
  setInterval(aprenderCamaras, 60000);

  // Grabación mixta: la alta solo se queda donde hubo gente.
  setInterval(podarAlta, 60000);
  setTimeout(podarAlta, 20000);

  // Vigía de cámaras: un ffmpeg vivo pero sin entregar fotogramas no se cierra
  // solo y la cámara se quedaba «activa» sin contar. Se le corta y se reconecta.
  setInterval(() => {
    for (const [id, e] of camaras)
      if (e.proc && e.estado === 'activa' && Date.now() - e.ultimoMs > 30000) {
        log(`${id}: sin fotogramas hace ${Math.round((Date.now() - e.ultimoMs) / 1000)} s; se reconecta`);
        try { e.proc.kill(); } catch {}
      }
  }, 10000);

  // La madre de una 360 solo recibe: se analizan y se ven sus cuatro vistas.
  for (const c of cfg.camaras.filter(x => !x.vista360)) arrancarCamara(c);
  for (const padre of cfg.camaras.filter(x => x.vista360))
    for (const h of hijasDe(padre.id)) iniciarGiro(padre, h);

  // ------------------------------------------------------------- nube
  if (!nube.activa) {
    log('nube desactivada (sin supabase en la config): funcionando solo en local');
    return;
  }
  log('nube activa → ' + nube.url);

  for (const c of cfg.camaras.filter(x => !x.vista360)) await nube.registrar(c.id, c.nombre, c.ubicacion);

  // Dónde se ve cada cámara. Lo publica el aparato, no lo adivina el panel:
  // el id en la base ('lobby') y la ruta en el servidor de medios
  // ('hotel-plaza-lobby') no tienen por qué coincidir, y solo el aparato
  // conoce las dos. Si no hay servidor de medios configurado, queda en null
  // y el panel simplemente no ofrece ver en vivo.
  if (cfg.mediosBase) {
    for (const c of cfg.camaras.filter(x => !x.vista360)) {
      const ruta = (c.rtsp.match(/\/([^/?]+)(?:\?|$)/) || [])[1];
      if (!ruta) continue;
      await nube.estadoVideo(c.id, 'emitiendo', `${cfg.mediosBase.replace(/\/$/, '')}/${ruta}`);
      log(`${c.id}: video en ${cfg.mediosBase}/${ruta}`);
    }
  }

  // Latido: mantiene al dashboard al día del estado de cada cámara.
  setInterval(() => {
    for (const [id, e] of camaras) {
      nube.latido(id, {
        estado: e.estado, fps: e.fps, ms: e.ms,
        personas: e.personas, pistas: e.pistas,
        entradas: e.linea.entradas, salidas: e.linea.salidas,
      });
    }
  }, cfg.supabase.latidoSeg ? cfg.supabase.latidoSeg * 1000 : 5000);

  // Transmisión bajo demanda: el dashboard pide, el aparato emite.
  if (video.activa) {
    nube.vigilarVideo((camaraId, quiere) => {
      const c = cfg.camaras.find(x => x.id === camaraId);
      if (!c) return;
      if (quiere) {
        log(`${camaraId}: solicitud de video recibida`);
        video.arrancar(camaraId, c.rtsp, c.claveTransmision || cfg.transmision.clave);
      } else {
        video.parar(camaraId);
      }
    });
    log('transmisión bajo demanda lista');
  } else {
    log('transmisión sin configurar: no hay destino de medios');
  }
});

/**
 * Cierre ordenado, en UN solo sitio. Antes había tres manejadores de Ctrl+C y
 * el último salía al instante: los mp4 de clips quedaban sin índice (ningún
 * reproductor los abre) y los ffmpeg de cámara y lupa seguían vivos en Windows,
 * con la cámara cogida, hasta matarlos a mano.
 */
let cerrando = false;
function apagar(motivo) {
  if (cerrando) return;
  cerrando = true;
  log(`cerrando… (${motivo})`);
  try { actividad.cerrarTodo(); } catch (e) { log('actividad:', e.message); }
  try { clips?.cerrarTodo(); } catch (e) { log('clips:', e.message); }
  for (const id of [...camaras.keys()]) pararCamara(id);
  for (const id of [...giros.keys()]) pararGiro(id);
  try { video.pararTodo(); } catch {}
  // Un momento para que los clips terminen de escribir su índice.
  setTimeout(() => process.exit(0), clips ? 800 : 100);
}
// SIGHUP: en Windows, cerrar la ventana con la X.
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => apagar(s));
