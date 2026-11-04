// Prueba del reconocimiento facial sobre un frame real de la cámara.
//
//   node reconocimiento/probar.mjs [rtsp://...]
//
// Saca un frame, busca caras, mide tiempos y comprueba que la huella de una
// misma cara consigo misma da ~1.0 (si no, el alineado o los canales están mal).

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Rostros, Catalogo, UMBRAL_COSENO, residuoAlineado, aLetterbox } from './rostros.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.join(AQUI, '..');
const LADO = 640;
const RTSP = process.argv[2] || process.env.CAM_RTSP || 'rtsp://USUARIO:CLAVE@192.168.18.33:554/stream2';

function sacarFrame(url) {
  return new Promise((ok, mal) => {
    // "webcam" usa la cámara del portátil; útil para probar sin salir del sitio.
    // Descartamos los primeros fotogramas: las webcam arrancan a oscuras
    // mientras el sensor ajusta la exposición, y una cara mal expuesta no
    // se detecta.
    const fuente = url === 'webcam'
      ? ['-f', 'dshow', '-i', 'video=Integrated Camera', '-frames:v', '15']
      : ['-rtsp_transport', 'tcp', '-i', url, '-frames:v', '1'];

    const ff = spawn(path.join(RAIZ, 'ffmpeg.exe'), [
      '-hide_banner', '-loglevel', 'error',
      ...fuente,
      '-vf', `scale=${LADO}:${LADO}`,
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
    ]);
    const trozos = [];
    ff.stdout.on('data', t => trozos.push(t));
    ff.stderr.on('data', d => process.stderr.write(d));
    ff.on('close', c => {
      const b = Buffer.concat(trozos);
      const tam = LADO * LADO * 3;
      const n = Math.floor(b.length / tam);      // fotogramas completos recibidos
      // Nos quedamos con el ÚLTIMO, que es el mejor expuesto.
      n >= 1 ? ok(b.subarray((n - 1) * tam, n * tam))
             : mal(new Error(`ffmpeg devolvió ${b.length} bytes (código ${c})`));
    });
  });
}

(async () => {
  console.log('\n  cargando modelos...');
  const t0 = Date.now();
  const r = await new Rostros({ dir: path.join(RAIZ, 'modelos'), proveedores: ['cpu'] }).cargar();
  console.log(`  listos en ${Date.now() - t0} ms\n`);

  console.log(`  sacando frame de ${RTSP === 'webcam' ? 'la webcam' : RTSP.replace(/:[^:@]+@/, ':***@')}`);
  const crudo = await sacarFrame(RTSP);
  console.log(`  frame de ${crudo.length} bytes`);

  // El frame viene aplastado a 640x640 (lo que come RT-DETR). YuNet necesita
  // proporción real: sin esto la misma cara no se reconoce ni a sí misma
  // (medido: similitud 0.28 entre los dos caminos, con umbral 0.363).
  const rgb = new Uint8Array(LADO * LADO * 3);
  const { banda } = aLetterbox(crudo, 720, 1280, rgb);
  console.log(`  proporción corregida: bandas de ${banda} px\n`);

  const t1 = process.hrtime.bigint();
  const caras = await r.detectar(rgb);
  const msDet = Number(process.hrtime.bigint() - t1) / 1e6;
  console.log(`  YuNet: ${msDet.toFixed(1)} ms · ${caras.length} cara(s)\n`);

  if (!caras.length) {
    console.log('  Ninguna cara en el frame. Ponte delante de la cámara y repite.');
    console.log('  (que el conteo de personas funcione no implica que se vea la cara:');
    console.log('   el detector de cuerpos ve de espaldas, el de caras no)\n');
    return;
  }

  for (const [i, c] of caras.entries()) {
    console.log(`  cara ${i + 1}: confianza ${c.score} · ` +
      `caja ${Math.round(c.caja.x)},${Math.round(c.caja.y)} ` +
      `${Math.round(c.caja.w)}x${Math.round(c.caja.h)} px`);
  }
  console.log('');

  // El alineado debe dejar los 5 puntos casi encima de la plantilla.
  // Un residuo grande significa que la transformación está mal calculada.
  const res = residuoAlineado(caras[0].puntos);
  console.log(`  residuo del alineado: ${res.toFixed(2)} px sobre 112 ` +
    (res < 8 ? '(correcto)' : '(alto: revisar aspecto o puntos)'));
  console.log('');

  const t2 = process.hrtime.bigint();
  const h1 = await r.huella(rgb, caras[0]);
  const msHue = Number(process.hrtime.bigint() - t2) / 1e6;
  console.log(`  SFace: ${msHue.toFixed(1)} ms · huella de ${h1.length} números`);

  // Comprobación de cordura: la misma cara contra sí misma debe dar ~1.0.
  // Si diera bajo, el alineado o el orden de canales estarían mal.
  const h2 = await r.huella(rgb, caras[0]);
  let mismo = 0;
  for (let i = 0; i < h1.length; i++) mismo += h1[i] * h2[i];
  console.log(`  misma cara consigo misma: ${mismo.toFixed(4)}  ` +
    (mismo > 0.99 ? '(correcto)' : '(MAL: revisar alineado/canales)'));

  // Y contra una huella aleatoria debe dar bajo.
  const azar = new Float32Array(128);
  let n = 0;
  for (let i = 0; i < 128; i++) { azar[i] = Math.sin(i * 12.9898) * 43758.5453 % 1; n += azar[i] * azar[i]; }
  n = Math.sqrt(n);
  for (let i = 0; i < 128; i++) azar[i] /= n;
  let ruido = 0;
  for (let i = 0; i < 128; i++) ruido += h1[i] * azar[i];
  console.log(`  contra huella aleatoria:  ${ruido.toFixed(4)}  ` +
    (Math.abs(ruido) < UMBRAL_COSENO ? '(correcto: por debajo del umbral)' : '(MAL)'));

  // Catálogo: dar de alta y volver a encontrar.
  const cat = new Catalogo();
  cat.registrar('emp-001', 'Persona de prueba', h1, { rol: 'personal' });
  const hallado = cat.buscar(h2);
  console.log(`\n  catálogo: ${cat.tamano} persona(s)`);
  console.log(`  búsqueda: ${hallado ? `${hallado.nombre} (${hallado.similitud})` : 'sin coincidencia'}`);

  console.log(`\n  coste total por persona reconocida: ${(msDet + msHue).toFixed(0)} ms`);
  console.log(`  umbral de decisión: ${UMBRAL_COSENO}\n`);
})().catch(e => { console.error('\n  ERROR:', e.message, '\n'); process.exit(1); });
