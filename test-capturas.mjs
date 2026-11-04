// Prueba de los momentos de detección.
//
//   node test-capturas.mjs
//
// Comprueba lo que de verdad puede fallar: que el JPEG se escriba y sea un
// JPEG, que la poda borre del disco y no solo del índice, que el índice
// sobreviva a un reinicio, y que no se pueda sacar del aparato un archivo
// que no sea una captura.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Capturas } from './capturas.mjs';

const AQUI = path.dirname(new URL(import.meta.url).pathname.slice(1));
const FFMPEG = path.join(AQUI, 'ffmpeg.exe');
const LADO = 640;

let fallos = 0;
const ok = (cond, txt, extra = '') => {
  console.log(`  ${cond ? 'OK  ' : 'FALLA'}  ${txt}${extra ? '  ' + extra : ''}`);
  if (!cond) fallos++;
};
const esperar = ms => new Promise(r => setTimeout(r, ms));

// Un frame sintético: franjas de color, para que el JPEG no sea uniforme y
// se note si el codificador no recibió nada.
function frameFalso() {
  const b = Buffer.alloc(LADO * LADO * 3);
  for (let y = 0; y < LADO; y++)
    for (let x = 0; x < LADO; x++) {
      const o = (y * LADO + x) * 3;
      b[o] = (x * 255 / LADO) | 0;
      b[o + 1] = (y * 255 / LADO) | 0;
      b[o + 2] = ((x ^ y) & 255);
    }
  return b;
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capturas-'));
const frame = frameFalso();
const meta = (n) => ({
  camara: 'lobby', nombre: 'Lobby', sentido: 'entrada', pista: n,
  ts: new Date(Date.now() + n).toISOString(),
  cajas: [{ id: n, cruza: true, x: 0.3, y: 0.2, w: 0.2, h: 0.5 }],
});

console.log('\nMomentos de detección\n');

// --- 1. escribe un JPEG de verdad ---------------------------------------
const c1 = new Capturas({ dir, ffmpeg: FFMPEG, ancho: 640, alto: 360 });
const archivo = c1.guardar(frame, meta(1));
ok(!!archivo, 'guardar() devuelve un nombre de archivo', archivo || '');

await esperar(2500);   // ffmpeg trabaja aparte; le damos tiempo

const p = path.join(dir, archivo);
const existe = fs.existsSync(p);
ok(existe, 'el archivo aparece en disco');

if (existe) {
  const b = fs.readFileSync(p);
  // Un JPEG empieza por FF D8 FF y termina por FF D9. Comprobarlo es más
  // útil que mirar el tamaño: un archivo truncado también pesa.
  ok(b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF, 'es un JPEG válido (cabecera)');
  ok(b[b.length - 2] === 0xFF && b[b.length - 1] === 0xD9, 'el JPEG está completo (cierre)');
  ok(b.length > 2000, 'tiene contenido', `${(b.length / 1024).toFixed(1)} KB`);
}

ok(c1.listar()[0]?.cajas?.length === 1, 'el índice guarda la caja de quien cruzó');

// --- 2. el índice sobrevive a un reinicio -------------------------------
const c2 = new Capturas({ dir, ffmpeg: FFMPEG, ancho: 640, alto: 360 });
ok(c2.listar().length === 1, 'al reiniciar, el índice se recupera del disco');

// --- 3. no se puede pedir un archivo que no sea una captura -------------
ok(c2.ruta(archivo) !== null, 'una captura real se puede servir');
ok(c2.ruta('../../servicio.config.json') === null, 'no se puede salir de la carpeta');
ok(c2.ruta('otra-cosa.jpg') === null, 'un archivo que no está en el índice se rechaza');

// --- 4. la poda borra del disco, no solo del índice ---------------------
const c3 = new Capturas({ dir, ffmpeg: FFMPEG, ancho: 640, alto: 360, maximo: 3 });
for (let i = 2; i <= 6; i++) { c3.guardar(frame, meta(i)); await esperar(400); }
await esperar(1500);

ok(c3.listar(99).length === 3, 'el índice respeta el máximo', `${c3.listar(99).length} de 3`);
const enDisco = fs.readdirSync(dir).filter(f => f.endsWith('.jpg')).length;
ok(enDisco === 3, 'el disco respeta el máximo', `${enDisco} archivos`);

// --- 5. caducidad por fecha ---------------------------------------------
const c4 = new Capturas({ dir, ffmpeg: FFMPEG, ancho: 640, alto: 360, dias: 1 });
c4.indice.push({ archivo: 'viejo.jpg', ts: new Date(Date.now() - 3 * 86400_000).toISOString() });
fs.writeFileSync(path.join(dir, 'viejo.jpg'), 'x');
c4.podar();
ok(!c4.listar(99).some(e => e.archivo === 'viejo.jpg'), 'lo caducado sale del índice');
ok(!fs.existsSync(path.join(dir, 'viejo.jpg')), 'lo caducado se borra del disco');

// --- 6. vaciar deja la carpeta limpia -----------------------------------
c4.vaciar();
ok(c4.listar(99).length === 0, 'vaciar() limpia el índice');
ok(fs.readdirSync(dir).filter(f => f.endsWith('.jpg')).length === 0,
   'vaciar() borra las imágenes');

fs.rmSync(dir, { recursive: true, force: true });
console.log(fallos ? `\n${fallos} fallo(s)\n` : '\nTodo correcto\n');
process.exit(fallos ? 1 : 0);
