// Integración: arranca servicio.mjs de verdad (sin cámaras, sin nube, sin
// reconocimiento facial) con una configuración temporal y le habla por HTTP.
// Comprueba que la API escucha solo en loopback y que el CORS ya no es «*».
//
// Necesita las dependencias instaladas (npm ci) y modelos/rtdetr.onnx, que ya
// vienen en el repositorio.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PANEL = 'http://localhost:5173';

const puertoLibre = () => new Promise((ok, mal) => {
  const s = net.createServer().once('error', mal).listen(0, '127.0.0.1', () => {
    const { port } = s.address(); s.close(() => ok(port));
  });
});

/** Arranca el servicio con `extra` mezclado en la config y espera a que la API escuche. */
async function arrancar(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-api-'));
  const puerto = await puertoLibre();
  const cfg = {
    puerto, modelo: 'modelos/rtdetr.onnx', proveedores: ['cpu'], camaras: [],
    medios: { api: 'http://127.0.0.1:1', usuario: 'x', clave: 'x' },
    rostros: { activo: false }, capturas: { activo: false }, clips: { activo: false },
    supabase: { url: '' }, transmision: { destino: '' }, webhooks: [],
    ...extra,
  };
  const ruta = path.join(dir, 'servicio.config.json');
  fs.writeFileSync(ruta, JSON.stringify(cfg));
  const proc = spawn(process.execPath, ['servicio.mjs'], {
    cwd: RAIZ, env: { ...process.env, SERVICIO_CONFIG: ruta }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let salida = '';
  const listo = new Promise((ok, mal) => {
    const t = setTimeout(() => mal(new Error('la API no arrancó en 30 s:\n' + salida)), 30_000);
    const mira = d => {
      salida += d;
      if (/API escuchando/.test(salida)) { clearTimeout(t); ok(); }
    };
    proc.stdout.on('data', mira); proc.stderr.on('data', mira);
    proc.on('exit', c => { clearTimeout(t); mal(new Error(`el servicio salió (${c}):\n${salida}`)); });
  });
  await listo;
  return { proc, puerto, dir, salida: () => salida };
}

function parar(s) {
  if (!s) return;
  s.proc.removeAllListeners('exit');
  s.proc.kill();
  fs.rmSync(s.dir, { recursive: true, force: true });
}

/** IPv4 de esta PC que no es loopback (la de la Wi-Fi o el cable), o null. */
function ipDeRed() {
  for (const lista of Object.values(os.networkInterfaces()))
    for (const i of lista || []) if (i.family === 'IPv4' && !i.internal) return i.address;
  return null;
}

const conecta = (host, puerto) => new Promise(ok => {
  const s = net.connect({ host, port: puerto });
  s.setTimeout(2000);
  s.once('connect', () => { s.destroy(); ok(true); });
  s.once('error', () => ok(false));
  s.once('timeout', () => { s.destroy(); ok(false); });
});

let sv;
before(async () => { sv = await arrancar(); });
after(() => parar(sv));

test('su registro queda en disco, junto a la configuración', () => {
  const d = path.join(sv.dir, 'registros');
  const s = fs.readFileSync(path.join(d, fs.readdirSync(d)[0]), 'utf8');
  assert.match(s, /== servicio iniciado \(proceso \d+\)/);
  assert.match(s, /API escuchando/);
});

test('responde en 127.0.0.1', async () => {
  const r = await fetch(`http://127.0.0.1:${sv.puerto}/api/v1/salud`);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).ok, true);
});

test('NO acepta conexiones por la IP de red de esta PC', { skip: ipDeRed() ? false : 'esta PC no tiene IPv4 de red' }, async () => {
  assert.equal(await conecta(ipDeRed(), sv.puerto), false);
});

test('una web ajena recibe 403 y ninguna cabecera CORS', async () => {
  const r = await fetch(`http://127.0.0.1:${sv.puerto}/api/v1/camaras`, { headers: { Origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
  assert.equal(r.headers.get('access-control-allow-origin'), null);
});

test('el panel recibe su propio origen, no «*»', async () => {
  const r = await fetch(`http://127.0.0.1:${sv.puerto}/api/v1/camaras`, { headers: { Origin: PANEL } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('access-control-allow-origin'), PANEL);
});

test('la comprobación previa (OPTIONS) del panel permite PUT y DELETE', async () => {
  const r = await fetch(`http://127.0.0.1:${sv.puerto}/api/v1/config/camaras/x`, {
    method: 'OPTIONS', headers: { Origin: PANEL, 'Access-Control-Request-Method': 'DELETE' },
  });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), PANEL);
  assert.match(r.headers.get('access-control-allow-methods') || '', /DELETE/);
});

test('sin Origin (curl, otro servidor) sigue funcionando', async () => {
  const r = await fetch(`http://127.0.0.1:${sv.puerto}/api/v1/camaras`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('access-control-allow-origin'), null);
});

test('con apiKey configurada, sin la clave responde 401 y con ella 200', async () => {
  const s2 = await arrancar({ apiKey: 'clave-de-prueba-123' });
  try {
    const sin = await fetch(`http://127.0.0.1:${s2.puerto}/api/v1/camaras`);
    assert.equal(sin.status, 401);
    const con = await fetch(`http://127.0.0.1:${s2.puerto}/api/v1/camaras`, { headers: { 'X-API-Key': 'clave-de-prueba-123' } });
    assert.equal(con.status, 200);
  } finally { parar(s2); }
});

test('pedir host de red sin apiKey: el servicio no arranca y dice por qué', { timeout: 60_000 }, async () => {
  let s;
  try { s = await arrancar({ host: '0.0.0.0' }); }
  catch (e) { assert.match(e.message, /apiKey/); return; }
  parar(s);   // arrancó: no puede quedar vivo, o el runner no termina nunca
  assert.fail('el servicio arrancó en 0.0.0.0 sin apiKey');
});

test('rostros.guardarFotos: false no abre ningún almacén de fotos de personas', async () => {
  const carpetas = ['caras', 'cuerpos'].map(d => path.join(RAIZ, d));
  const antes = carpetas.map(d => fs.existsSync(d));      // en una instalación en uso ya existen
  const s = await arrancar({ rostros: { activo: true, guardarFotos: false, proveedores: ['cpu'],
    archivo: 'reconocimiento/no-existe.json', historial: 'reconocimiento/no-existe-h.json', visitantes: false } });
  try {
    assert.deepEqual(carpetas.map(d => fs.existsSync(d)), antes);
    assert.match(s.salida(), /fotos de caras y cuerpos: no se guardan/);
  } finally { parar(s); }
});

test('un proveedor con opciones ({ name, deviceId }) se nombra bien en el registro', async () => {
  const s = await arrancar({ proveedores: [{ name: 'cpu' }] });
  try {
    for (let i = 0; i < 100 && !/modelo cargado/.test(s.salida()); i++) await new Promise(ok => setTimeout(ok, 200));
    assert.match(s.salida(), /modelo cargado con cpu en/);
  } finally { parar(s); }
});
