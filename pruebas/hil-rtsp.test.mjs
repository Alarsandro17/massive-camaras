// Unitarias de hil/rtsp.mjs: las cuentas de la medición de la señal RTSP.
// No necesitan cámara: trabajan sobre lo que devolvería ffprobe.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ocultarClaves, fraccion, resumenVideo, estadisticaPaquetes, pixelesCara,
         estadisticaLlegadas, erroresDecodificacion, avisoImagen } from '../hil/rtsp.mjs';

// ------------------------------------------------------------ ocultarClaves
test('oculta la contraseña de una URL RTSP y deja el usuario y la IP', () => {
  assert.equal(ocultarClaves('rtsp://camara01:S3cr3t!@192.168.18.150:554/stream1'),
               'rtsp://camara01:***@192.168.18.150:554/stream1');
});

test('oculta todas las claves dentro de un texto (mensajes de ffmpeg)', () => {
  const t = 'Input #0, rtsp, from \'rtsp://u:p1@1.2.3.4/stream1\':\nerror rtsp://v:p2@5.6.7.8/stream2';
  const r = ocultarClaves(t);
  assert.ok(!r.includes('p1') && !r.includes('p2'), r);
  assert.match(r, /rtsp:\/\/u:\*\*\*@1\.2\.3\.4/);
});

test('una contraseña con @ también queda oculta', () => {
  const r = ocultarClaves('rtsp://user:a@b@192.168.18.150/stream1');
  assert.equal(r, 'rtsp://user:***@192.168.18.150/stream1');
});

test('sin credenciales el texto no cambia', () => {
  assert.equal(ocultarClaves('rtsp://192.168.18.150:554/stream2'), 'rtsp://192.168.18.150:554/stream2');
});

// ----------------------------------------------------------------- fraccion
test('fraccion lee los fps de ffprobe', () => {
  assert.equal(fraccion('15/1'), 15);
  assert.equal(fraccion('30000/1001').toFixed(2), '29.97');
  assert.equal(fraccion('0/0'), null);
  assert.equal(fraccion(undefined), null);
});

// ------------------------------------------------------------- resumenVideo
test('resumenVideo toma la pista de vídeo de ffprobe -show_streams', () => {
  const json = { streams: [
    { codec_type: 'audio', codec_name: 'pcm_alaw' },
    { codec_type: 'video', codec_name: 'h264', profile: 'Main', width: 2880, height: 1620,
      pix_fmt: 'yuvj420p', r_frame_rate: '15/1', avg_frame_rate: '15/1' },
  ] };
  assert.deepEqual(resumenVideo(json), {
    codec: 'h264', perfil: 'Main', ancho: 2880, alto: 1620, pixFmt: 'yuvj420p', fpsNominal: 15,
  });
});

test('resumenVideo sin pista de vídeo devuelve null', () => {
  assert.equal(resumenVideo({ streams: [{ codec_type: 'audio' }] }), null);
  assert.equal(resumenVideo({}), null);
});

// ------------------------------------------------------ estadisticaPaquetes
/** n paquetes a `fps`, un fotograma clave cada `gop`, de `bytes` cada uno. */
function paquetes(n, fps, { gop = 30, bytes = 10000, quitar = [] } = {}) {
  const out = [];
  for (let i = 0; i < n; i++) {
    if (quitar.includes(i)) continue;
    out.push({ pts_time: (i / fps).toFixed(6), size: String(bytes), flags: i % gop === 0 ? 'K__' : '___' });
  }
  return out;
}

test('estadística de un flujo limpio: fps, kbps, GOP y sin huecos', () => {
  const e = estadisticaPaquetes(paquetes(151, 15, { gop: 30, bytes: 10000 }));
  assert.equal(e.fotogramas, 151);
  assert.equal(e.duracionSeg.toFixed(1), '10.0');
  assert.equal(e.fpsEfectivo.toFixed(1), '15.1');           // 151 fotogramas en 10 s
  assert.equal(Math.round(e.kbps), Math.round(151 * 10000 * 8 / 10 / 1000));
  assert.equal(e.gopSeg.toFixed(1), '2.0');
  assert.equal(e.huecos, 0);
});

test('un fotograma perdido cuenta como hueco y se mide su duración', () => {
  const e = estadisticaPaquetes(paquetes(150, 15, { quitar: [40, 41, 42] }));
  assert.equal(e.huecos, 1);
  assert.equal(Math.round(e.peorHuecoMs), Math.round(4 * 1000 / 15));   // 4 intervalos de 66,7 ms
});

test('paquetes desordenados (B-frames) se ordenan por tiempo antes de medir', () => {
  const p = paquetes(30, 15).reverse();
  assert.equal(estadisticaPaquetes(p).huecos, 0);
});

test('con menos de 2 paquetes no hay estadística', () => {
  assert.equal(estadisticaPaquetes([]), null);
  assert.equal(estadisticaPaquetes(paquetes(1, 15)), null);
});

// ---------------------------------------------------------------- pixelesCara
test('píxeles de una cara de 16 cm según distancia, ancho de imagen y FOV horizontal', () => {
  // f = (2880/2)/tan(37,5°) ≈ 1876,6 px  →  a 3 m: 1876,6 × 0,16 / 3 ≈ 100 px
  assert.equal(Math.round(pixelesCara({ distanciaM: 3, anchoImagen: 2880, fovHGrados: 75 })), 100);
  assert.equal(Math.round(pixelesCara({ distanciaM: 5, anchoImagen: 2880, fovHGrados: 86 })), 49);
  assert.equal(Math.round(pixelesCara({ distanciaM: 4, anchoImagen: 1920, fovHGrados: 75, caraM: 0.16 })), 50);
});

// ------------------------------------------------ medido en la C230 (18-dic)
// La Tapo manda marcas de tiempo que saltan hacia atrás (1,44 s → 1,07 s):
// los huecos se miden con el RELOJ de la PC al llegar cada fotograma, que es
// lo que de verdad vive el servicio.

test('estadisticaLlegadas: fotogramas por reloj, sin huecos si llegan parejos', () => {
  const t = Array.from({ length: 151 }, (_, i) => 1000 + i * 50);      // 20 fps durante 7,5 s
  const e = estadisticaLlegadas(t);
  assert.equal(e.fotogramas, 151);
  assert.equal(e.fpsReloj.toFixed(1), '20.1');
  assert.equal(e.huecos, 0);
  assert.equal(Math.round(e.intervaloNormalMs), 50);
});

test('estadisticaLlegadas: un parón de medio segundo es un hueco', () => {
  const t = Array.from({ length: 100 }, (_, i) => i * 50 + (i >= 60 ? 450 : 0));
  const e = estadisticaLlegadas(t);
  assert.equal(e.huecos, 1);
  assert.equal(Math.round(e.peorHuecoMs), 500);
});

test('estadisticaLlegadas con menos de 2 fotogramas: null', () => {
  assert.equal(estadisticaLlegadas([5]), null);
});

test('erroresDecodificacion ignora los avisos de marcas de tiempo del muxer y cuenta los del decodificador', () => {
  const lineas = [
    '[null @ 000001ae39a6d1c0] Application provided invalid, non monotonically increasing dts to muxer in stream 0: 11 >= 4',
    '[h264 @ 0000020a] error while decoding MB 120 45, bytestream -5',
    '[h264 @ 0000020a] concealing 2160 DC, 2160 AC, 2160 MV errors in P frame',
    '[hevc @ 0000020a] Could not find ref with POC 12',
    '',
  ];
  assert.equal(erroresDecodificacion(lineas), 3);
});

test('avisoImagen: 3K a 34 kbps (modo privacidad, imagen negra) se avisa', () => {
  const a = avisoImagen({ ancho: 2880, alto: 1620 }, { kbps: 33.74, fpsEfectivo: 20 });
  assert.match(a, /vac[ií]a|privacidad|tapad/i);
});

test('avisoImagen: 3K a 2 Mbps con escena real no avisa', () => {
  assert.equal(avisoImagen({ ancho: 2880, alto: 1620 }, { kbps: 2000, fpsEfectivo: 20 }), null);
});
