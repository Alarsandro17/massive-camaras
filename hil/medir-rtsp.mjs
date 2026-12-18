// MASSIVE CAMARAS · mide la señal RTSP de una cámara real (prueba con hardware)
//
//   $env:CAMERA_RTSP_URL = "rtsp://<cuenta>:<clave>@<IP>:554/stream1"
//   node hil/medir-rtsp.mjs [--seg 60] [--ambos] [--salida mediciones/c230.json]
//
// o, con la cámara ya puesta en servicio.config.json:
//
//   node hil/medir-rtsp.mjs --camara c230 --ambos
//
// Mide, por cada señal: códec, resolución y fps que anuncia la cámara;
// fotogramas que llegan de verdad, bitrate, fotograma clave, huecos (pérdidas
// o retenciones por el Wi-Fi), errores al decodificar y lo que tarda en
// contestar. --ambos mide también stream2.
//
// La contraseña NUNCA se imprime ni se guarda: todo pasa por ocultarClaves().
// No guarda imágenes: solo números.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ocultarClaves, resumenVideo, estadisticaPaquetes, estadisticaLlegadas, erroresDecodificacion, avisoImagen } from './rtsp.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (n, def = null) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : def; };
const bandera = n => process.argv.includes(n);

/** ffprobe/ffmpeg del repo (los trae INSTALAR.ps1) o, si no están, los del PATH. */
const binario = n => fs.existsSync(path.join(RAIZ, `${n}.exe`)) ? path.join(RAIZ, `${n}.exe`) : n;

function urlBase() {
  const id = arg('--camara');
  if (id) {
    const cfg = JSON.parse(fs.readFileSync(path.join(RAIZ, 'servicio.config.json'), 'utf8'));
    const c = (cfg.camaras || []).find(x => x.id === id);
    if (!c) throw new Error(`no hay cámara "${id}" en servicio.config.json`);
    const u = c.rtspCamara || c.rtsp;
    if (!/^rtsp:\/\//.test(u)) throw new Error(`la cámara "${id}" no tiene una dirección rtsp:// directa`);
    return u;
  }
  const u = process.env.CAMERA_RTSP_URL;
  if (!u) throw new Error('falta la cámara: define CAMERA_RTSP_URL o usa --camara <id>');
  return u;
}

/** Ejecuta y devuelve {codigo, salida, errores, ms}, con las claves ocultas en los errores. */
function ejecutar(bin, args, limiteMs) {
  return new Promise(ok => {
    const t0 = Date.now();
    const p = spawn(bin, args, { windowsHide: true });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    const t = setTimeout(() => p.kill(), limiteMs);
    p.on('error', e => { clearTimeout(t); ok({ codigo: -1, salida: '', errores: ocultarClaves(e.message), ms: Date.now() - t0 }); });
    p.on('close', c => { clearTimeout(t); ok({ codigo: c, salida: out, errores: ocultarClaves(err), ms: Date.now() - t0 }); });
  });
}

const red = (x, d = 1) => (x == null ? x : +x.toFixed(d));
const RTSP = ['-rtsp_transport', 'tcp', '-timeout', '10000000'];

async function medir(url, seg) {
  const r = { url: ocultarClaves(url) };

  // 1. Qué anuncia la cámara, y cuánto tarda en contestar.
  const info = await ejecutar(binario('ffprobe'), ['-v', 'error', ...RTSP, '-i', url, '-show_streams', '-of', 'json'], 30_000);
  r.respuestaMs = info.ms;
  if (info.codigo !== 0) { r.error = info.errores.trim().split('\n').pop(); return r; }
  r.anuncia = resumenVideo(JSON.parse(info.salida));

  // 2. Paquetes durante `seg` segundos: bitrate y fotograma clave. (Los
  // huecos NO se miden aquí: las marcas de tiempo de la Tapo saltan atrás.)
  const paq = await ejecutar(binario('ffprobe'), ['-v', 'error', ...RTSP, '-i', url, '-select_streams', 'v:0',
    '-show_entries', 'packet=pts_time,size,flags', '-of', 'json', '-read_intervals', `%+${seg}`], (seg + 40) * 1000);
  let paquetes = [];
  try { paquetes = JSON.parse(paq.salida).packets || []; } catch { /* salida cortada */ }
  const ep = estadisticaPaquetes(paquetes);
  r.paquetes = ep && { fotogramas: ep.fotogramas, fpsPorMarcas: red(ep.fpsEfectivo, 2), kbps: red(ep.kbps, 1), gopSeg: red(ep.gopSeg, 2) };
  r.aviso = avisoImagen(r.anuncia, ep);

  // 3. Decodificar como lo hace el servicio y apuntar con el reloj de la PC
  // cuándo llega cada fotograma: fps reales, parones y fotogramas dañados.
  r.reloj = await llegadas(url, seg);
  return r;
}

/** Decodifica `seg` segundos y devuelve la estadística de llegadas y los errores del decodificador. */
function llegadas(url, seg) {
  return new Promise(ok => {
    const ANCHO = 64, ALTO = 36, TAM = ANCHO * ALTO;
    const p = spawn(binario('ffmpeg'), ['-hide_banner', '-v', 'error', ...RTSP, '-i', url, '-t', String(seg), '-an',
      '-fps_mode', 'passthrough', '-vf', `scale=${ANCHO}:${ALTO}`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { windowsHide: true });
    const tiempos = [];
    let lleno = 0, err = '';
    p.stdout.on('data', d => {
      lleno += d.length;
      while (lleno >= TAM) { tiempos.push(performance.now()); lleno -= TAM; }
    });
    p.stderr.on('data', d => { err += d; });
    const t = setTimeout(() => p.kill(), (seg + 40) * 1000);
    p.on('close', () => {
      clearTimeout(t);
      // Los primeros 2 s llegan en ráfaga (lo que la cámara tenía guardado): fuera.
      const desde = (tiempos[0] ?? 0) + 2000;
      const e = estadisticaLlegadas(tiempos.filter(x => x >= desde));
      const lineas = ocultarClaves(err).split('\n').filter(l => l.trim());
      ok({
        ...(e && { fotogramas: e.fotogramas, fps: red(e.fpsReloj, 2), intervaloNormalMs: red(e.intervaloNormalMs, 1),
                   huecos: e.huecos, peorHuecoMs: red(e.peorHuecoMs, 0) }),
        erroresDecodificador: erroresDecodificacion(lineas),
        ejemploError: lineas.find(l => /^\s*\[(h264|hevc|h265)\s@/i.test(l)) ?? null,
      });
    });
  });
}

try {
  const seg = Number(arg('--seg', '60'));
  const base = urlBase();
  const urls = [base];
  if (bandera('--ambos')) urls.push(base.replace(/stream1(\b|$)/, 'stream2$1'));

  const informe = { fecha: new Date().toISOString(), segundosPorSenal: seg, senales: [] };
  for (const u of urls) {
    console.log(`midiendo ${ocultarClaves(u)} durante ${seg} s...`);
    const m = await medir(u, seg);
    informe.senales.push(m);
  }
  const texto = JSON.stringify(informe, null, 2);
  console.log(texto);
  const salida = arg('--salida');
  if (salida) {
    fs.mkdirSync(path.dirname(path.resolve(salida)), { recursive: true });
    fs.writeFileSync(salida, texto);
    console.log(`guardado en ${salida}`);
  }
} catch (e) {
  console.error('ERROR:', ocultarClaves(e.message));
  process.exit(1);
}
