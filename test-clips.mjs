// Prueba de los clips de movimiento.
//
//   node test-clips.mjs
//
// Lo que de verdad puede fallar: que el mp4 no sea reproducible, que el
// clip no incluya la cola previa, que un pasillo con gente continua grabe
// sin fin, y que la memoria crezca con la duración del episodio.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Clips, moda } from './clips.mjs';

const AQUI = path.dirname(new URL(import.meta.url).pathname.slice(1));
const FFMPEG = path.join(AQUI, 'ffmpeg.exe');
const LADO = 640;

let fallos = 0;
const ok = (c, txt, extra = '') => {
  console.log(`  ${c ? 'OK  ' : 'FALLA'}  ${txt}${extra ? '  ' + extra : ''}`);
  if (!c) fallos++;
};
const esperar = ms => new Promise(r => setTimeout(r, ms));

// Frame con un degradado que cambia con n, para que el vídeo no sea estático.
function frame(n) {
  const b = Buffer.alloc(LADO * LADO * 3);
  for (let y = 0; y < LADO; y += 1)
    for (let x = 0; x < LADO; x += 1) {
      const o = (y * LADO + x) * 3;
      b[o] = (x + n * 7) & 255; b[o + 1] = (y + n * 3) & 255; b[o + 2] = (n * 11) & 255;
    }
  return b;
}
const conGente = [{ id: 1, caja: { x: 10, y: 10, w: 50, h: 100 } }];
const vacio = [];

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clips-'));
console.log('\nClips de movimiento\n');

const c = new Clips({
  dir, ffmpeg: FFMPEG, ancho: 640, alto: 360, fps: 5,
  colaSeg: 2, rematSeg: 1, maxSeg: 10, maximo: 20, dias: 7,
});

// --- 1. sin gente no se abre nada ---------------------------------------
for (let i = 0; i < 15; i++) c.frame('lobby', frame(i), vacio, { nombre: 'Lobby' });
ok(c.listar().length === 0, 'sin gente no se graba nada');
ok(c.porCamara.get('lobby').anillo.length === 10,
   'el anillo previo se mantiene acotado', `${c.porCamara.get('lobby').anillo.length} frames (tope 10)`);

// --- 2. aparece gente: se abre y se incluye la cola previa ---------------
for (let i = 0; i < 10; i++) c.frame('lobby', frame(100 + i), conGente, { nombre: 'Lobby' });
const e = c.porCamara.get('lobby');
ok(!!e.ff, 'con gente se abre un clip');
// 10 de cola (el frame que abrió el clip incluido) + 9 posteriores = 19.
ok(e.frames === 19, 'el clip arranca con la cola previa dentro',
   `${e.frames} frames, 10 de ellos de antes`);
ok(e.anillo.length === 0, 'el anillo se vacía al abrir (no se duplica memoria)');

// --- 3. se va la gente: se cierra tras la calma --------------------------
for (let i = 0; i < 8; i++) c.frame('lobby', frame(200 + i), vacio, { nombre: 'Lobby' });
ok(!c.porCamara.get('lobby').ff, 'tras la calma el clip se cierra');
ok(c.listar().length === 1, 'queda anotado en el índice');

await esperar(3000);   // ffmpeg finaliza el mp4

const anotado = c.listar()[0];
ok(anotado.listo === true, 'se marca como listo cuando ffmpeg termina');
ok(anotado.motivo === 'calma', 'el motivo del cierre es la calma', anotado.motivo);
ok(anotado.personas === 1, 'anota cuánta gente hubo como mucho');

const p = path.join(dir, anotado.archivo);
ok(fs.existsSync(p), 'el mp4 está en disco');
if (fs.existsSync(p)) {
  const b = fs.readFileSync(p);
  // Un mp4 empieza con un box ftyp en los bytes 4-8.
  ok(b.slice(4, 8).toString() === 'ftyp', 'es un mp4 válido');
  ok(b.length > 3000, 'tiene contenido', `${(b.length / 1024).toFixed(1)} KB`);
  // faststart mueve el índice (moov) al principio: sin él, el navegador
  // tiene que bajar el archivo entero antes de empezar a reproducir.
  const cab = b.slice(0, 2048).toString('latin1');
  ok(cab.includes('moov'), 'el índice está al principio (faststart)');
}

// --- 4. gente continua: se corta por tope y NO se repite ------------------
// Antes, alguien sentado daba un clip idéntico cada maxSeg segundos (medido:
// 8 seguidos de una persona en el sofá). Ahora, tras el tope, se espera a que
// cambie algo: alguien nuevo, o que la escena se vacíe y vuelva alguien.
for (let i = 0; i < 130; i++) c.frame('pasillo', frame(300 + i), conGente, { nombre: 'Pasillo' });
let clipsPasillo = c.listar(99, 'pasillo');
ok(clipsPasillo.length === 1, 'la misma persona quieta da UN clip, no uno cada 10 s',
   `${clipsPasillo.length} clips`);
ok(clipsPasillo.every(x => x.motivo === 'tope'), 'se cierra por tope de duración');

const otraPersona = [...conGente, { id: 2, caja: { x: 200, y: 10, w: 50, h: 100 } }];
for (let i = 0; i < 2; i++) c.frame('pasillo', frame(490 + i), otraPersona, { nombre: 'Pasillo' });
ok(!c.porCamara.get('pasillo').ff, 'un parpadeo de 2 personas durante la pausa NO abre otro clip');
for (let i = 0; i < 6; i++) c.frame('pasillo', frame(500 + i), otraPersona, { nombre: 'Pasillo' });
ok(!!c.porCamara.get('pasillo').ff, 'si aparece alguien más y se queda, se vuelve a grabar');
for (let i = 0; i < 60; i++) c.frame('pasillo', frame(510 + i), otraPersona, { nombre: 'Pasillo' });

for (let i = 0; i < 10; i++) c.frame('pasillo', frame(600 + i), [], { nombre: 'Pasillo' });
for (let i = 0; i < 3; i++) c.frame('pasillo', frame(620 + i), conGente, { nombre: 'Pasillo' });
ok(!!c.porCamara.get('pasillo').ff, 'si la escena se vacía y vuelve la misma persona, se graba');
ok(c.porCamara.get('pasillo').anillo.length <= 10,
   'la memoria no crece con la duración del episodio');

// --- 4b. caso medido: una persona en el sofá con parpadeos del rastreador --
// Cada 10 fotogramas aparecen 2 cajas un instante (al levantar los brazos), y
// el número de pista cambia aunque sea la misma persona.
{
  const una = id => [{ id, caja: { x: 300, y: 100, w: 120, h: 180 } }];
  const dos = id => [...una(id), { id: id + 1000, caja: { x: 320, y: 90, w: 60, h: 90 } }];
  for (let i = 0; i < 52; i++) c.frame('sofa', frame(700 + i), i % 10 === 5 ? dos(7) : una(7), { nombre: 'Sofá' });
  const cs = c.listar(99, 'sofa');
  ok(cs.length === 1 && cs[0].personas === 1, 'el clip dice «1 persona», no el máximo de un parpadeo',
     `personas=${cs[0]?.personas} max=${cs[0]?.maxPersonas}`);
  ok(cs[0]?.maxPersonas === 2, 'el máximo se sigue guardando aparte');
  for (let i = 0; i < 40; i++) c.frame('sofa', frame(800 + i), una(55 + Math.floor(i / 8)), { nombre: 'Sofá' });
  ok(!c.porCamara.get('sofa').ff && c.listar(99, 'sofa').length === 1,
     'la misma cantidad de gente con otros números de pista no abre otro clip');
}
ok(moda(new Map([[1, 40], [2, 5]])) === 1 && moda(new Map([[1, 5], [2, 5]])) === 1 && moda(new Map()) === null,
   'moda: la cantidad más frecuente; ante empate, la menor');

// --- 5. apagar no deja mp4 a medias --------------------------------------
c.frame('salon', frame(1), conGente, { nombre: 'Salón' });
ok(!!c.porCamara.get('salon').ff, 'hay un clip abierto en salón');
c.cerrarTodo();
ok(!c.porCamara.get('salon').ff, 'cerrarTodo() lo cierra');
ok(c.listar(99, 'salon')[0]?.motivo === 'apagado', 'queda anotado como apagado');

// --- 6. no se puede pedir un archivo que no sea un clip ------------------
ok(c.ruta(anotado.archivo) !== null, 'un clip real se puede servir');
ok(c.ruta('../../servicio.config.json') === null, 'no se puede salir de la carpeta');

await esperar(2000);
fs.rmSync(dir, { recursive: true, force: true });
console.log(fallos ? `\n${fallos} fallo(s)\n` : '\nTodo correcto\n');
process.exit(fallos ? 1 : 0);
