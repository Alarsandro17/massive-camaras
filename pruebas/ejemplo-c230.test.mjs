// Quien clona el proyecto arranca con servicio.config.ejemplo.json: tiene que traer lo que
// se midió con la Tapo C230, no lo de otra cámara (docs/camera-calibration.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const texto = fs.readFileSync(new URL('../servicio.config.ejemplo.json', import.meta.url), 'utf8');
const cfg = JSON.parse(texto.replace(/^\uFEFF/, ''));
const [cam] = cfg.camaras;

test('una sola conexión directa a la cámara: lo demás se lee de MediaMTX', () => {
  assert.match(cam.rtspCamara, /^rtsp:\/\/USUARIO:CLAVE@IP_DE_LA_CAMARA:554\/stream1$/);
  assert.equal(cam.rtsp, `rtsp://127.0.0.1:8554/${cam.id}`);
  assert.equal(cam.rtspAnalisis, `rtsp://127.0.0.1:8554/${cam.id}`);
});

test('las caras se miran en 3K, como en las mediciones', () => {
  assert.deepEqual(cam.analisis, { ancho: 2880, alto: 1620, fps: 3 });
});

test('usa la combinación que llegó a 5 fps; con 1280x736 y WebGPU daba 1,5', () => {
  assert.equal(cfg.proveedores[0], 'dml');
  assert.ok(cfg.proveedores.includes('cpu'), 'sin tarjeta gráfica también debe funcionar');
  assert.equal(cfg.deteccion.tam, '640x640');
});
